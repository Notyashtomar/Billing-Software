/**
 * Give every equipment, service, and manpower its own short code from its name.
 *
 *   node scripts/recode-equipment-master.cjs
 *   node scripts/recode-equipment-master.cjs --apply
 *
 * Dry-run is the default. --apply writes the equipment master and retargets
 * contract rules, rate cards, and catalog rows whose service code is exactly
 * the old equipment code.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
require('ts-node').register({
  transpileOnly: true,
  skipProject: true,
  compilerOptions: {
    module: 'commonjs',
    moduleResolution: 'node',
    target: 'es2020',
    esModuleInterop: true,
  },
});

const { MongoClient } = require('mongodb');
const {
  normalizeEquipmentCode,
  planEquipmentMasterCodes,
} = require(path.join(
  __dirname,
  '..',
  '..',
  'm-billing',
  'server',
  'src',
  'equipment-master',
  'equipment-master-code.ts',
));

const apply = process.argv.includes('--apply');

function sentinel(id) {
  return `__EMCODE__${id}`;
}

(async () => {
  const client = new MongoClient(process.env.MONGO_URI);
  await client.connect();
  const col = client.db().collection('billing');
  const docs = await col
    .find({ docType: 'equipment_master' })
    .project({ itemNo: 1, description: 1, unitType: 1, sortIndex: 1 })
    .toArray();

  const planned = planEquipmentMasterCodes(
    docs.map((doc) => ({
      id: String(doc._id),
      description: doc.description,
      itemNo: doc.itemNo,
      sortIndex: doc.sortIndex,
    })),
  );
  const byId = new Map(docs.map((doc) => [String(doc._id), doc]));
  const codes = planned.map((row) => row.code);
  const unique = new Set(codes);
  const changed = planned.filter((row) => normalizeEquipmentCode(row.previousCode) !== row.code);
  const filled = planned.filter((row) => !String(row.previousCode ?? '').trim());
  const numbered = planned.filter((row) => {
    const match = row.code.match(/-(\d+)$/);
    if (!match) return false;
    const doc = byId.get(row.id);
    return !String(doc?.description ?? '').includes(match[1]);
  });

  console.log(
    JSON.stringify(
      {
        rows: planned.length,
        unique: unique.size,
        unchanged: planned.length - changed.length,
        changed: changed.length,
        filledBlanks: filled.length,
        numbered: numbered.length,
      },
      null,
      2,
    ),
  );

  const types = ['Service Wise', 'Manpower'];
  console.log('\nService and manpower');
  for (const row of planned) {
    const doc = byId.get(row.id);
    if (!types.includes(String(doc?.unitType ?? ''))) continue;
    console.log(`${row.previousCode || '(blank)'} -> ${row.code} | ${doc.unitType} | ${doc.description}`);
  }

  console.log('\nBlank codes');
  for (const row of filled) {
    const doc = byId.get(row.id);
    console.log(`${row.code} | ${doc?.description}`);
  }

  console.log('\nNumbered codes');
  for (const row of numbered) {
    const doc = byId.get(row.id);
    console.log(`${row.previousCode || '(blank)'} -> ${row.code} | ${doc?.description}`);
  }

  const watched = ['WCHR', 'WCHC', 'WCHS', 'PBNB', 'Push Back', 'PB-NB', 'UH', 'WS', 'GPU', 'GPU-140KV'];
  console.log('\nCodes used on many rate cards');
  for (const row of planned) {
    if (!watched.includes(row.previousCode)) continue;
    const doc = byId.get(row.id);
    console.log(`${row.previousCode} -> ${row.code} | ${doc?.description}`);
  }

  console.log('\nSample of changed codes');
  for (const row of changed.slice(0, 40)) {
    const doc = byId.get(row.id);
    console.log(`${row.previousCode || '(blank)'} -> ${row.code} | ${doc?.description}`);
  }

  const retargets = [];
  const claimedPrevious = new Set();
  for (const row of planned) {
    if (!row.previousCode || row.previousCode === row.code) continue;
    if (normalizeEquipmentCode(row.previousCode) === row.code) continue;
    if (claimedPrevious.has(row.previousCode)) continue;
    claimedPrevious.add(row.previousCode);
    retargets.push(row);
  }
  const oldCodes = [...new Set(retargets.map((row) => row.previousCode))];

  const [ruleHits, rateHits, catalogHits] = await Promise.all([
    col
      .aggregate([
        { $match: { docType: 'contract' } },
        { $unwind: '$adsEquipmentRules' },
        { $match: { 'adsEquipmentRules.serviceCode': { $in: oldCodes } } },
        { $group: { _id: '$adsEquipmentRules.serviceCode', n: { $sum: 1 } } },
        { $sort: { n: -1 } },
      ])
      .toArray(),
    col
      .aggregate([
        { $match: { docType: 'rate_card', serviceCode: { $in: oldCodes } } },
        {
          $group: {
            _id: { code: '$serviceCode', category: { $ifNull: ['$category', ''] } },
            n: { $sum: 1 },
          },
        },
        { $sort: { n: -1 } },
      ])
      .toArray(),
    col
      .aggregate([
        { $match: { docType: 'service_catalog', serviceCode: { $in: oldCodes } } },
        { $group: { _id: '$serviceCode', n: { $sum: 1 } } },
      ])
      .toArray(),
  ]);

  const ruleTotal = ruleHits.reduce((sum, row) => sum + row.n, 0);
  const rateTotal = rateHits.reduce((sum, row) => sum + row.n, 0);
  console.log(
    `\nExact code references that would move: ${retargets.length} codes, ${ruleTotal} contract rules, ${rateTotal} rate cards, ${catalogHits.length} catalog rows`,
  );
  console.log('Rate card categories', JSON.stringify(rateHits.slice(0, 25)));
  console.log('Catalog', JSON.stringify(catalogHits.slice(0, 25)));

  if (unique.size !== planned.length) {
    console.error('Refusing to write: planned codes are not unique.');
    process.exitCode = 1;
  } else if (!apply) {
    console.log('\nDry run only. Re-run with --apply to write.');
  } else {
    const ops = planned
      .filter((row) => {
        const doc = byId.get(row.id);
        return String(doc?.itemNo ?? '') !== row.code;
      })
      .map((row) => ({
        updateOne: {
          filter: { _id: byId.get(row.id)._id, docType: 'equipment_master' },
          update: { $set: { itemNo: row.code } },
        },
      }));
    if (ops.length > 0) {
      const result = await col.bulkWrite(ops, { ordered: false });
      console.log(`Equipment master updated: ${result.modifiedCount}`);
    }

    let rulesMoved = 0;
    let ratesMoved = 0;
    let catalogMoved = 0;
    let catalogSkipped = 0;
    for (const row of retargets) {
      const token = sentinel(row.id);
      const rules = await col.updateMany(
        { docType: 'contract', 'adsEquipmentRules.serviceCode': row.previousCode },
        { $set: { 'adsEquipmentRules.$[rule].serviceCode': token } },
        { arrayFilters: [{ 'rule.serviceCode': row.previousCode }] },
      );
      rulesMoved += rules.modifiedCount;

      const rates = await col.updateMany(
        { docType: 'rate_card', serviceCode: row.previousCode },
        { $set: { serviceCode: token } },
      );
      ratesMoved += rates.modifiedCount;

      try {
        const catalog = await col.updateMany(
          { docType: 'service_catalog', serviceCode: row.previousCode },
          { $set: { serviceCode: token } },
        );
        catalogMoved += catalog.modifiedCount;
      } catch (error) {
        catalogSkipped += 1;
        console.warn(`Catalog left on ${row.previousCode}: ${error.message}`);
      }
    }
    for (const row of retargets) {
      const token = sentinel(row.id);
      await col.updateMany(
        { docType: 'contract', 'adsEquipmentRules.serviceCode': token },
        { $set: { 'adsEquipmentRules.$[rule].serviceCode': row.code } },
        { arrayFilters: [{ 'rule.serviceCode': token }] },
      );
      await col.updateMany(
        { docType: 'rate_card', serviceCode: token },
        { $set: { serviceCode: row.code } },
      );
      await col.updateMany(
        { docType: 'service_catalog', serviceCode: token },
        { $set: { serviceCode: row.code } },
      );
    }
    console.log(
      `References moved. Contracts ${rulesMoved}, rate cards ${ratesMoved}, catalog ${catalogMoved}, catalog skipped ${catalogSkipped}.`,
    );

    const after = await col
      .find({ docType: 'equipment_master' })
      .project({ itemNo: 1 })
      .toArray();
    const seen = new Set();
    let blank = 0;
    let dup = 0;
    for (const doc of after) {
      const code = normalizeEquipmentCode(doc.itemNo);
      if (!code) blank += 1;
      else if (seen.has(code)) dup += 1;
      else seen.add(code);
    }
    console.log(`After write: ${after.length} rows, blank ${blank}, duplicate ${dup}.`);
    if (blank || dup) process.exitCode = 1;
  }

  await client.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
