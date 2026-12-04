/**
 * One contract per station, airline and scope.
 *
 * Two contracts collide when they are for the same station and airline, are both
 * cargo or both not cargo (number ends in CARGO), share a flight sector and have
 * overlapping validity. That is the rule the contract form enforces on save
 * (contract-overlap.util). Passenger + cargo pairs are left alone.
 *
 * In each colliding group the contract the billing engine already picks for
 * today's flights is kept, with its prices, ADS rules, percentages, clauses and
 * aircraft list unchanged, so current billing does not move. Its validity is
 * widened to cover the others. Their rate cards, preparation rows and invoices
 * are pointed at it, and the other contracts are removed.
 *
 * Usage (from api/):
 *   node scripts/merge-duplicate-contracts.mjs                      plan only, writes nothing
 *   node scripts/merge-duplicate-contracts.mjs --apply              back up, then write
 *   node scripts/merge-duplicate-contracts.mjs --restore="C:\path\backup.json"
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadMongoUri } from '../../m-billing/server/scripts/lib/seed-catalog-from-price-card.mjs';

const require = createRequire(new URL('../package.json', import.meta.url));
const { MongoClient, BSON } = require('mongodb');

const APPLY = process.argv.includes('--apply');
const RESTORE = (process.argv.find((arg) => arg.startsWith('--restore=')) ?? '').slice('--restore='.length);
const SECTORS = ['Dom', 'Int', 'DomCargo', 'IntCargo'];

const day = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10));
const time = (value) => new Date(value ?? 0).getTime();
const isCargo = (contract) => /CARGO$/i.test(String(contract.contractNumber ?? '').trim());

function sectorsOf(contract) {
  const stored = (contract.categories ?? []).filter((value) => SECTORS.includes(value));
  if (stored.length > 0) return new Set(stored);
  const legacy = String(contract.category ?? '').trim();
  if (legacy === 'Dom' || legacy === 'Int') return new Set([legacy]);
  if (legacy.toLowerCase() === 'both') return new Set(['Dom', 'Int']);
  return new Set(SECTORS);
}

function collide(a, b) {
  if (isCargo(a) !== isCargo(b)) return false;
  if (!(time(a.priceValidFrom) <= time(b.priceValidTo) && time(b.priceValidFrom) <= time(a.priceValidTo))) return false;
  const sectors = sectorsOf(a);
  return [...sectorsOf(b)].some((sector) => sectors.has(sector));
}

/** Same order the engine uses: latest validity start, then last updated, then created, then id. */
function latestFirst(a, b) {
  return (
    time(b.priceValidFrom) - time(a.priceValidFrom) ||
    time(b.updatedAt) - time(a.updatedAt) ||
    time(b.createdAt) - time(a.createdAt) ||
    String(b._id).localeCompare(String(a._id))
  );
}

const rateCardKey = (card) =>
  [
    String(card.serviceCode ?? '').trim().toLowerCase(),
    String(card.aircraftType ?? '').trim().toUpperCase(),
    String(card.category ?? '').trim(),
    String(card.billingScope ?? 'inclusive'),
  ].join('|');

const client = new MongoClient(loadMongoUri());
await client.connect();
const db = client.db();
const billing = db.collection('billing');
const pdfs = db.collection('billing_contract_pdfs');
const now = new Date();

if (RESTORE) {
  const backup = BSON.EJSON.parse(fs.readFileSync(RESTORE, 'utf8'), { relaxed: false });
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      for (const group of backup.groups) {
        await billing.replaceOne({ _id: group.keeperBefore._id }, group.keeperBefore, { session });
        for (const removed of group.removed) {
          await billing.replaceOne({ _id: removed.contract._id }, removed.contract, { upsert: true, session });
          for (const card of removed.rateCards) {
            await billing.replaceOne({ _id: card._id }, card, { upsert: true, session });
          }
          if (removed.preparationIds.length) {
            await billing.updateMany(
              { _id: { $in: removed.preparationIds } },
              { $set: { 'contractMatch.contractId': String(removed.contract._id) } },
              { session },
            );
          }
          if (removed.invoiceHeaderIds.length) {
            await billing.updateMany(
              { _id: { $in: removed.invoiceHeaderIds } },
              { $set: { contractId: removed.contract._id } },
              { session },
            );
          }
        }
      }
    });
  } finally {
    await session.endSession();
  }
  console.log(`Restored ${backup.groups.length} group(s) from ${RESTORE}`);
  await client.close();
  process.exit(0);
}

const contracts = await billing.find({ docType: 'contract' }).toArray();
const byAirline = new Map();
for (const contract of contracts) {
  const key = `${contract.stationCode}|${String(contract.customerCode ?? '').trim().toUpperCase()}`;
  byAirline.set(key, [...(byAirline.get(key) ?? []), contract]);
}

console.log(APPLY ? '=== APPLYING ===' : '=== PLAN ONLY (nothing is written; add --apply to write) ===');
const problems = [];
const plans = [];

for (const [airlineKey, list] of [...byAirline.entries()].sort()) {
  if (list.length < 2) continue;
  // Group contracts that collide directly or through a third contract.
  const groupOf = new Map(list.map((contract) => [String(contract._id), String(contract._id)]));
  const find = (id) => (groupOf.get(id) === id ? id : find(groupOf.get(id)));
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      if (collide(list[i], list[j])) groupOf.set(find(String(list[i]._id)), find(String(list[j]._id)));
    }
  }
  const groups = new Map();
  for (const contract of list) {
    const root = find(String(contract._id));
    groups.set(root, [...(groups.get(root) ?? []), contract]);
  }

  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const validToday = members.filter(
      (contract) => time(contract.priceValidFrom) <= now.getTime() && time(contract.priceValidTo) >= now.getTime(),
    );
    const keeper = [...(validToday.length ? validToday : members)].sort(latestFirst)[0];
    const others = members.filter((contract) => contract !== keeper);

    const validFrom = new Date(Math.min(...members.map((contract) => time(contract.priceValidFrom))));
    const validTo = new Date(Math.max(...members.map((contract) => time(contract.priceValidTo))));
    const keeperCards = await billing.find({ docType: 'rate_card', contractId: keeper._id }).project({ serviceCode: 1, aircraftType: 1, category: 1, billingScope: 1 }).toArray();
    const keeperKeys = new Set(keeperCards.map(rateCardKey));

    const removed = [];
    for (const other of others) {
      const idText = String(other._id);
      const [rateCards, preparation, invoiceHeaders, pdfCount] = await Promise.all([
        billing.find({ docType: 'rate_card', $or: [{ contractId: other._id }, { contractId: idText }] }).toArray(),
        billing.find({ docType: 'preparation_record', 'contractMatch.contractId': idText }).project({ _id: 1 }).toArray(),
        billing.find({ docType: 'invoice_header', $or: [{ contractId: other._id }, { contractId: idText }] }).project({ _id: 1 }).toArray(),
        pdfs.countDocuments({ contractId: other._id }),
      ]);
      if (pdfCount > 0 || other.contractPdfFileName) {
        problems.push(`${other.contractNumber} has a signed PDF. Move it by hand before merging.`);
      }
      removed.push({
        contract: other,
        rateCards,
        duplicateCardIds: rateCards.filter((card) => keeperKeys.has(rateCardKey(card))).map((card) => card._id),
        preparationIds: preparation.map((row) => row._id),
        invoiceHeaderIds: invoiceHeaders.map((row) => row._id),
      });
    }

    console.log(`\n${airlineKey}`);
    console.log(`  KEEP    ${keeper.contractNumber} | ${day(keeper.priceValidFrom)} → ${day(keeper.priceValidTo)}${keeper.openEnded ? ' (open)' : ''} | ${keeperCards.length} rate cards`);
    if (day(validFrom) !== day(keeper.priceValidFrom) || day(validTo) !== day(keeper.priceValidTo)) {
      console.log(`          validity becomes ${day(validFrom)} → ${day(validTo)}`);
    }
    for (const entry of removed) {
      console.log(
        `  REMOVE  ${entry.contract.contractNumber} | ${day(entry.contract.priceValidFrom)} → ${day(entry.contract.priceValidTo)} | ` +
          `rate cards moved ${entry.rateCards.length - entry.duplicateCardIds.length}, same row already on kept contract ${entry.duplicateCardIds.length} | ` +
          `preparation rows ${entry.preparationIds.length} | invoices ${entry.invoiceHeaderIds.length}`,
      );
    }
    plans.push({ keeper, validFrom, validTo, removed });
  }
}

if (problems.length) {
  console.error(`\nNothing written:\n  ${problems.join('\n  ')}`);
  await client.close();
  process.exit(1);
}
console.log(`\nGroups to merge: ${plans.length}. Contracts to remove: ${plans.reduce((sum, plan) => sum + plan.removed.length, 0)}.`);

if (!APPLY || plans.length === 0) {
  await client.close();
  process.exit(0);
}

const backupFile = path.join(
  os.homedir(),
  'Downloads',
  `contract-merge-backup-${now.toISOString().replace(/[:.]/g, '-')}.json`,
);
fs.writeFileSync(
  backupFile,
  BSON.EJSON.stringify(
    {
      takenAt: now,
      groups: plans.map((plan) => ({
        keeperBefore: plan.keeper,
        removed: plan.removed.map(({ contract, rateCards, preparationIds, invoiceHeaderIds }) => ({
          contract,
          rateCards,
          preparationIds,
          invoiceHeaderIds,
        })),
      })),
    },
    null,
    1,
    { relaxed: false },
  ),
);
console.log(`Backup written: ${backupFile}`);

const session = client.startSession();
try {
  await session.withTransaction(async () => {
    for (const plan of plans) {
      const keeperId = plan.keeper._id;
      await billing.updateOne(
        { _id: keeperId },
        { $set: { priceValidFrom: plan.validFrom, priceValidTo: plan.validTo, updatedAt: now } },
        { session },
      );
      for (const entry of plan.removed) {
        const otherId = entry.contract._id;
        const idText = String(otherId);
        if (entry.duplicateCardIds.length) {
          await billing.deleteMany({ _id: { $in: entry.duplicateCardIds } }, { session });
        }
        await billing.updateMany(
          { docType: 'rate_card', $or: [{ contractId: otherId }, { contractId: idText }] },
          { $set: { contractId: keeperId } },
          { session },
        );
        await billing.updateMany(
          { docType: 'preparation_record', 'contractMatch.contractId': idText },
          { $set: { 'contractMatch.contractId': String(keeperId) } },
          { session },
        );
        await billing.updateMany(
          { docType: 'invoice_header', $or: [{ contractId: otherId }, { contractId: idText }] },
          { $set: { contractId: keeperId } },
          { session },
        );
        await billing.deleteOne({ _id: otherId, docType: 'contract' }, { session });
      }
    }
  });
} finally {
  await session.endSession();
}

// Nothing may still point at a removed contract.
let leftovers = 0;
for (const plan of plans) {
  for (const entry of plan.removed) {
    const otherId = entry.contract._id;
    const idText = String(otherId);
    leftovers += await billing.countDocuments({
      $or: [
        { _id: otherId },
        { docType: 'rate_card', contractId: { $in: [otherId, idText] } },
        { docType: 'preparation_record', 'contractMatch.contractId': idText },
        { docType: 'invoice_header', contractId: { $in: [otherId, idText] } },
      ],
    });
  }
}
console.log(`Merged ${plans.length} group(s). Documents still pointing at a removed contract: ${leftovers}.`);
await client.close();
process.exit(leftovers === 0 ? 0 : 1);
