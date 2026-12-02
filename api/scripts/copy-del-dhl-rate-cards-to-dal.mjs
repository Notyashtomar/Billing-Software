/**
 * DHL Air (DAL) at Delhi uses the same rate cards as DHL Aviation (DHL).
 * Copies every active DHL card onto DAL, and keeps an International B777F
 * card at the DHL B777 price so B777-200F cargo flights can bill.
 *
 * Usage (from api/): node scripts/copy-del-dhl-rate-cards-to-dal.mjs
 */
import { createRequire } from 'node:module';
import { loadMongoUri } from '../../m-billing/server/scripts/lib/seed-catalog-from-price-card.mjs';

const require = createRequire(new URL('../package.json', import.meta.url));
const { MongoClient } = require('mongodb');

const client = new MongoClient(loadMongoUri());
await client.connect();
const billing = client.db().collection('billing');
const now = new Date();

const source = await billing
  .find({ docType: 'price_card_airline', stationCode: 'DEL', customerCode: 'DHL', active: true })
  .toArray();
if (source.length === 0) throw new Error('No active DHL Aviation rate cards at DEL');

const b777Price = source.find(
  (row) => row.handlingType === 'BHS' && /B777/.test(String(row.aircraftType ?? '')),
)?.price;

let updated = 0;
let inserted = 0;

async function saveCopy(row, aircraftType, category) {
  const filter = {
    docType: 'price_card_airline',
    stationCode: 'DEL',
    customerCode: 'DAL',
    handlingType: row.handlingType,
    aircraftType,
    category,
  };
  const patch = {
    airlineName: 'Dhl Air (uk) Ltd',
    active: true,
    currencyCode: row.currencyCode || 'USD',
    validFrom: row.validFrom,
    validTo: row.validTo,
    remarks: row.remarks ?? aircraftType,
    updatedAt: now,
  };
  if (row.price != null) patch.price = row.price;
  if (row.flightOperation) patch.flightOperation = row.flightOperation;
  if (row.openEnded != null) patch.openEnded = row.openEnded;

  const existing = await billing.findOne(filter, { projection: { _id: 1 } });
  if (existing) {
    await billing.updateOne({ _id: existing._id }, { $set: patch });
    updated += 1;
    return;
  }
  await billing.insertOne({
    ...filter,
    ...patch,
    createdAt: now,
  });
  inserted += 1;
}

for (const row of source) {
  await saveCopy(row, row.aircraftType, row.category);
  if (row.category === 'Dom') {
    await saveCopy(row, row.aircraftType, 'Int');
  }
}

if (b777Price != null) {
  const template = source.find((row) => row.handlingType === 'BHS' && /B777/.test(String(row.aircraftType ?? '')));
  await saveCopy({ ...template, price: b777Price, handlingType: 'BHS', remarks: 'B777' }, 'B777F', 'Int');
  await saveCopy({ ...template, price: undefined, handlingType: 'ADS', remarks: 'B777' }, 'B777F', 'Int');
}

const visible = await billing
  .find(
    { docType: 'price_card_airline', stationCode: 'DEL', customerCode: 'DAL', active: true },
    { projection: { handlingType: 1, aircraftType: 1, category: 1, price: 1, currencyCode: 1 } },
  )
  .sort({ handlingType: 1, category: 1, aircraftType: 1 })
  .toArray();

console.log(JSON.stringify({ source: source.length, updated, inserted, visible }, null, 2));
await client.close();
