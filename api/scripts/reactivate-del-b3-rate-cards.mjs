/**
 * Bhutan Air (B3) at Delhi: the rate-card screen only lists active rows.
 * Every B3 card had been turned off, so the airline disappeared.
 * International rows are the ones this contract uses. Dates follow the
 * current agreement, 1 Sep 2026 through 31 Aug 2027.
 *
 * Usage (from api/): node scripts/reactivate-del-b3-rate-cards.mjs
 */
import { createRequire } from 'node:module';
import { loadMongoUri } from '../../m-billing/server/scripts/lib/seed-catalog-from-price-card.mjs';

const require = createRequire(new URL('../package.json', import.meta.url));
const { MongoClient } = require('mongodb');

const client = new MongoClient(loadMongoUri());
await client.connect();
const billing = client.db().collection('billing');
const now = new Date();
const validFrom = new Date('2026-09-01T00:00:00.000Z');
const validTo = new Date('2027-08-31T23:59:59.999Z');

const result = await billing.updateMany(
  {
    docType: 'price_card_airline',
    stationCode: 'DEL',
    customerCode: 'B3',
    category: 'Int',
  },
  {
    $set: {
      active: true,
      currencyCode: 'USD',
      validFrom,
      validTo,
      updatedAt: now,
    },
  },
);

const rows = await billing
  .find(
    { docType: 'price_card_airline', stationCode: 'DEL', customerCode: 'B3', active: true },
    {
      projection: {
        handlingType: 1,
        aircraftType: 1,
        category: 1,
        price: 1,
        currencyCode: 1,
        validFrom: 1,
        validTo: 1,
      },
    },
  )
  .sort({ handlingType: 1, aircraftType: 1 })
  .toArray();

console.log(
  JSON.stringify({ matched: result.matchedCount, modified: result.modifiedCount, visible: rows }, null, 2),
);
await client.close();
