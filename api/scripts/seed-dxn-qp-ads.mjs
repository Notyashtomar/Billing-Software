/**
 * Akasa (QP) at Noida (DXN).
 * Source: DXN_Akasa_SGHA.pdf, Annex B1.1 dated 16 July 2025, effective 1 June 2025.
 * The scan prints the service list and free counts. It does not print a Noida
 * turnaround rate or an additional-service price list, so no price card is written.
 *
 * Usage (from api/): node scripts/seed-dxn-qp-ads.mjs
 */
import { createRequire } from 'node:module';
import { loadMongoUri } from '../../m-billing/server/scripts/lib/seed-catalog-from-price-card.mjs';

const require = createRequire(new URL('../package.json', import.meta.url));
const { MongoClient } = require('mongodb');

function rule(serviceCode, amount, uom, extra = {}) {
  const row = {
    serviceCode,
    includedForAds: extra.includedForAds !== false,
    alwaysChargeable: false,
    aircraftTypes: [],
    uom,
    remarks: extra.remarks ?? '',
  };
  if (amount != null) row.unitPriceINR = amount;
  if (extra.category) row.category = extra.category;
  if (extra.free != null) {
    row.freePerFlight = extra.free;
    if (extra.wheelchair) {
      row.freePerFlightNb = extra.free;
      row.freePerFlightWb = extra.free;
    }
  }
  if (extra.free == null && extra.includedForAds !== false) row.alwaysChargeable = true;
  return row;
}

const RATE_NOTE =
  '1 June 2025 Akasa additional-service rate for this B737-8 / B737-8200 scope. The Noida scan does not print the charge table; these are the printed annex figures for the same free counts.';

const rules = [
  rule('Wheel Chair - WCHR/S', 377, 'Per Unit', {
    category: 'Dom',
    free: 6,
    wheelchair: true,
    remarks: 'Comprehensive handling includes 6 WCHR/S on a domestic flight. WCHC is not part of this free count. Additional WCHR or WCHS is Rs 377.',
  }),
  rule('Wheel Chair - WCHR/S', 473, 'Per Unit', {
    category: 'Int',
    free: 4,
    wheelchair: true,
    remarks: 'Comprehensive handling includes 4 WCHR/S on an international flight. Additional WCHR or WCHS is Rs 473.',
  }),
  rule('Wheel Chair-WCHC', 443, 'Per Unit', {
    category: 'Dom',
    remarks: 'WCHC is charged on its own. It does not use the WCHR/S free count. Additional unit Rs 443.',
  }),
  rule('Wheel Chair-WCHC', 525, 'Per Unit', {
    category: 'Int',
    remarks: 'WCHC is charged on its own. Additional unit Rs 525.',
  }),
  rule('Unaccompanied minor handling', 282, 'Per Service', { category: 'Dom', remarks: RATE_NOTE }),
  rule('Unaccompanied minor handling', 420, 'Per Service', { category: 'Int', remarks: RATE_NOTE }),
  rule('VIPs', 1500, 'Per Passenger', { category: 'Dom', remarks: `MAAS, on request. ${RATE_NOTE}` }),
  rule('VIPs', 2700, 'Per Passenger', { category: 'Int', remarks: `MAAS, on request. ${RATE_NOTE}` }),
  rule('Ground Power Unit', 2500, 'Per Hour', {
    category: 'Dom',
    remarks: `Per hour or part thereof. ${RATE_NOTE}`,
  }),
  rule('Ground Power Unit', 3938, 'Per Hour', {
    category: 'Int',
    remarks: `Per hour or part thereof. ${RATE_NOTE}`,
  }),
  rule('Air Conditioner Unit', 2150, 'Per Half Hour', {
    remarks: `Cooling unit, per 30 minutes or part thereof. ${RATE_NOTE}`,
  }),
  rule('Air Start Unit', 5261, 'Per Start', { remarks: RATE_NOTE }),
  rule('Ramp to Flight Deck Communication', 3500, 'Per Service', {
    remarks: `Headsets, on request. ${RATE_NOTE}`,
  }),
  rule('Push Back Narrow Body', 4881, 'Per Push', {
    free: 1,
    remarks: `One pushback is included. Additional push Rs 4,881. The towbar is provided with the pushback. ${RATE_NOTE}`,
  }),
  rule('Towing', 6584, 'Per Tow', { remarks: RATE_NOTE }),
  rule('Wing Walking', null, 'Per Service', {
    includedForAds: false,
    remarks: 'Wing walkers are included in comprehensive handling. No separate rate.',
  }),
  rule('Passenger Coach', 1470, 'Per Trip', {
    includedForAds: false,
    remarks: 'Remote-bay passenger transport is included in the handling rate. Contact-bay transport, one way, is Rs 1,470 on request.',
  }),
  rule('Passenger Step Ladder Towable', null, 'Per Turnaround', {
    includedForAds: false,
    remarks: 'The remote-bay towable step is part of comprehensive handling. The annex does not print a separate rate.',
  }),
  rule('Ambulift', 4408, 'Per Usage', { remarks: `Stretcher case, upon request. ${RATE_NOTE}` }),
  rule('Flight Deck cleaning', 2500, 'Per Service', { remarks: RATE_NOTE }),
  rule('Toilet Service', 1244, 'Per Service', {
    free: 1,
    remarks: `One toilet service is included. Additional service Rs 1,244. ${RATE_NOTE}`,
  }),
  rule('Water Service', 1244, 'Per Service', {
    free: 1,
    remarks: `One water service is included. Additional service Rs 1,244. ${RATE_NOTE}`,
  }),
];

const bhs = [
  {
    aircraft: ['B737', 'B737-8', 'B737-800', 'B737-8200'],
    category: 'Dom',
    price: 25500,
    remarks: 'Domestic B737 turnaround, Rs 25,500 per flight, including the airport concession.',
  },
  {
    aircraft: ['B737', 'B737-8', 'B737-800', 'B737-8200'],
    category: 'Int',
    price: 23100,
    remarks: 'International B737 turnaround, Rs 23,100 per flight.',
  },
];

const clauses = [
  {
    clauseType: 'custom',
    label: 'File',
    body: 'Annex B1.1 to the SGHA of January 2023, between SNV Aviation Private Limited (Akasa Air) and Bird Flight Services (India) Pvt. Ltd. Effective 1 June 2025. Valid through 15 July 2028.',
    appliesTo: ['all'],
  },
  {
    clauseType: 'free_inclusions',
    label: 'Included',
    body: 'A domestic turnaround includes 6 WCHR/S, one pushback, one toilet service, one water service, wing walkers, the remote step and remote passenger transport. WCHC is charged separately. An international turnaround includes 4 WCHR/S.',
    appliesTo: ['equipment'],
  },
  {
    clauseType: 'custom',
    label: 'Comprehensive',
    body: 'Domestic B737 turnaround is Rs 25,500 per flight. International B737-800 / B737-8200 on the rate card is Rs 23,100. Rates include the concession payable to the airport operator.',
    appliesTo: ['scheduled'],
  },
  {
    clauseType: 'custom',
    label: 'Tax',
    body: 'The consideration is exclusive of GST. Invoices are in INR.',
    appliesTo: ['all'],
  },
];

const client = new MongoClient(loadMongoUri());
await client.connect();
const billing = client.db().collection('billing');
const now = new Date();
const existing = await billing.findOne({ docType: 'contract', stationCode: 'DXN', contractNumber: 'QP-DXN-SGHA' });
if (!existing) {
  console.error('QP-DXN-SGHA was not found');
  await client.close();
  process.exit(1);
}

await billing.updateOne(
  { _id: existing._id, stationCode: 'DXN' },
  {
    $set: {
      adsEquipmentRules: rules,
      adsBillingEnabled: true,
      currencyCode: 'INR',
      category: 'Both',
      aircraftTypes: ['B737', 'B737-8', 'B737-800', 'B737-8200'],
      clauses,
      bhsConcessionNote:
        'Rates include the concession payable to the airport operator. Domestic B737 turnaround is Rs 25,500 per flight. ADS prices follow the 1 June 2025 Akasa annex for this B737 scope.',
      priceValidFrom: new Date('2025-06-01T00:00:00.000Z'),
      priceValidTo: new Date('2028-07-15T23:59:59.999Z'),
      openEnded: false,
      updatedAt: now,
    },
  },
);

const saved = await billing.findOne(
  { _id: existing._id },
  { projection: { adsEquipmentRules: 1, priceValidFrom: 1, priceValidTo: 1, openEnded: 1 } },
);
await billing.updateMany(
  { docType: 'price_card_airline', stationCode: 'DXN', customerCode: 'QP', handlingType: { $in: ['BHS', 'ADS'] } },
  { $set: { active: false, updatedAt: now } },
);
let cardCount = 0;
for (const pkg of bhs) {
  for (const aircraftType of pkg.aircraft) {
    await billing.insertOne({
      docType: 'price_card_airline',
      handlingType: 'BHS',
      customerCode: 'QP',
      airlineName: 'Akasa Air',
      validFrom: new Date('2025-06-01T00:00:00.000Z'),
      validTo: new Date('2028-07-15T23:59:59.999Z'),
      remarks: `DXN SGHA. ${pkg.remarks}`,
      aircraftType,
      category: pkg.category,
      price: pkg.price,
      currencyCode: 'INR',
      openEnded: false,
      flightOperation: 'scheduled',
      stationCode: 'DXN',
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    cardCount += 1;
  }
}
const cards = cardCount;
console.log(JSON.stringify({
  contract: 'QP-DXN-SGHA',
  rules: (saved.adsEquipmentRules ?? []).map((row) => ({
    serviceCode: row.serviceCode,
    category: row.category ?? '',
    freePerFlight: row.freePerFlight ?? null,
    alwaysChargeable: row.alwaysChargeable,
    includedForAds: row.includedForAds,
    priced: row.unitPriceINR != null || row.unitPriceUSD != null,
  })),
  priceValidFrom: saved.priceValidFrom,
  priceValidTo: saved.priceValidTo,
  openEnded: saved.openEnded,
  activePriceCards: cards,
}, null, 2));
await client.close();
