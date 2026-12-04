/**
 * Chennai (MAA) British Airways and Oman Air SGHA annexes.
 * Figures are the amounts printed in api/data/MAA_SGHA.
 * A yearly increase is stored as a clause. The later amount is not printed, so it is not calculated.
 *
 * Usage (from api/): node scripts/seed-maa-ba-wy-sgha.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMongoUri } from '../../m-billing/server/scripts/lib/seed-catalog-from-price-card.mjs';

const require = createRequire(new URL('../package.json', import.meta.url));
const { MongoClient } = require('mongodb');

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATION = 'MAA';
const folder = join(__dirname, '../data/MAA_SGHA');

function day(iso, end = false) {
  return new Date(`${iso}T${end ? '23:59:59.999' : '00:00:00.000'}Z`);
}

function rule(serviceCode, amount, currency, uom, extra = {}) {
  const row = {
    serviceCode,
    includedForAds: true,
    alwaysChargeable: extra.free == null || extra.free === 0,
    uom,
    aircraftTypes: extra.aircraft ?? [],
    remarks: extra.remarks ?? '',
  };
  if (extra.free != null) row.freePerFlight = extra.free;
  if (extra.free != null && extra.free > 0) row.alwaysChargeable = false;
  if (currency === 'USD') row.unitPriceUSD = amount;
  else row.unitPriceINR = amount;
  return row;
}

function clause(label, body, appliesTo = ['BHS', 'ADS']) {
  return { clauseType: 'sgha', label, body, appliesTo };
}

const contracts = [
  {
    contractNumber: 'BA-MAA-SGHA',
    customerCode: 'BA',
    name: 'British Airways Plc',
    pdf: 'British Airways SGHA Signed.pdf',
    currency: 'INR',
    category: 'Int',
    aircraftTypes: ['A350', 'A380', 'B777', 'B787'],
    from: '2026-09-01',
    to: '2031-08-31',
    openEnded: false,
    coverage: 'comprehensive',
    adsCoverage: 'comprehensive',
    concessionNote:
      'Paragraph 1.2 and the additional-services note: the printed charges include the airport concession fee and exclude taxes. The basic rate is described as ramp only.',
    conditional: {
      technicalHandlingChargesPercent: 50,
      returnToRamp: 50,
      cancellationWithinHours: 12,
      cancellationWithinHoursPercent: 25,
      delayChargesPercent: 0,
      filoChargesPercent: 75,
      lifoChargesPercent: 50,
    },
    bhs: [
      { aircraft: ['A350'], category: 'Int', price: 92700, remarks: 'Basic turnaround, ramp only. Printed INR 92,700.' },
      { aircraft: ['A380'], category: 'Int', price: 115800, remarks: 'Basic turnaround, ramp only. Printed INR 1,15,800.' },
      { aircraft: ['B777'], category: 'Int', price: 92700, remarks: 'Basic turnaround, ramp only. Printed INR 92,700.' },
      { aircraft: ['B787'], category: 'Int', price: 75500, remarks: 'Basic turnaround, ramp only. Printed INR 75,500.' },
    ],
    rules: [
      rule('Wheel Chair - WCHR/S', 950, 'INR', 'Per Unit', {
        free: 13,
        remarks: '13 WCHR/S per turnaround are free on a non-cumulative basis. Additional unit INR 950. The service list also says 13 per turnaround per month, non-cumulative.',
      }),
      rule('Wheel Chair-WCHC', 1150, 'INR', 'Per Unit', { remarks: 'Printed INR 1,150 per service.' }),
      rule('VIP', 3450, 'INR', 'Per Service', { remarks: 'On request. Printed INR 3,450 per service.' }),
      rule('Ambulift', 9000, 'INR', 'Per Usage', { remarks: 'Printed INR 9,000 per service.' }),
      rule('Ground Power Unit', 7500, 'INR', 'Per Hour', { remarks: 'Printed INR 7,500 per 60 minutes.' }),
      rule('Air Conditioner Unit', 15500, 'INR', 'Per Hour', { remarks: 'Printed INR 15,500 per 60 minutes.' }),
      rule('Air Start Unit', 12600, 'INR', 'Per Start', { remarks: 'Printed INR 12,600 per start.' }),
      rule('Passenger Coach', 3200, 'INR', 'Per Trip', {
        remarks: 'Pax and crew transportation, printed INR 3,200 per trip. Six trips of each per month are free.',
      }),
      rule('Crew Coach', 3200, 'INR', 'Per Trip', {
        remarks: 'Pax and crew transportation, printed INR 3,200 per trip. Six trips of each per month are free.',
      }),
      rule('Push Back', 11500, 'INR', 'Per Push', {
        free: 1,
        remarks: 'One pushback, including wing walkers, is included. Additional service INR 11,500.',
      }),
      rule('Towing', 14500, 'INR', 'Per Tow', { remarks: 'Towing between points, one way. Printed INR 14,500.' }),
      rule('Cargo Hold Cleaning', 4000, 'INR', 'Per Flight', { remarks: 'Cargo compartment, visible debris only. Printed INR 4,000 per flight.' }),
      rule('ULD Cleaning', 1000, 'INR', 'Per Unit', { remarks: 'ULDs, visible debris only. Printed INR 1,000 per ULD.' }),
      rule('Toilet Service', 4500, 'INR', 'Per Service', { free: 1, remarks: 'One toilet service is included per flight. Additional service INR 4,500.' }),
      rule('Potable Water', 4500, 'INR', 'Per Service', { free: 1, remarks: 'One water service is included per flight. Additional service INR 4,500.' }),
      rule('LD3', 400, 'INR', 'Per Day', {
        remarks: '35 LD3 storage units per flight are included, non-cumulative. Additional LD3 INR 400 per ULD per day.',
      }),
      rule('Headset', 4500, 'INR', 'Per Service', { remarks: 'Ramp to flight-deck communication. Printed INR 4,500 per service.' }),
      rule('Pax Step Ladder', 5000, 'INR', 'Per Hour', {
        remarks: 'Included for remote-bay operations during the scheduled ground time. Beyond that, INR 5,000 per hour or part thereof per step.',
      }),
      rule('Meet and Assist', 2800, 'INR', 'Per Service', { remarks: 'International departure. Printed INR 2,800 per service.' }),
      rule('Meet and Assist', 2100, 'INR', 'Per Service', { remarks: 'International arrival. Printed INR 2,100 per service.' }),
    ],
    clauses: [
      clause('Term', 'Chennai International Airport (MAA). Effective 1 September 2026 and valid until 31 August 2031. It then continues unless either party gives 90 days written notice.'),
      clause('1.2', 'Basic turnaround, ramp only, inclusive of the airport concession and exclusive of taxes: A350 INR 92,700; A380 INR 1,15,800; B777 INR 92,700; B787 INR 75,500.'),
      clause('13.1.4', 'The rates are fixed for one year. On each anniversary every rate in the annex increases by 3.5%. The annex does not print the later amount.'),
      clause('1.3', 'A technical landing, a landing for a non-commercial purpose, or a fuel-and-go is 50% when there is no physical change of load.'),
      clause('1.4', 'Return to ramp is not charged extra when there is no physical change of load.'),
      clause('1.5', 'Return to ramp with a physical change of load is 50% of the turnaround rate.'),
      clause('1.7', 'Cancellation 12 hours or more before scheduled departure is not charged. From 6 hours up to 12 hours the charge is 25%. Less than 6 hours notice is 50%.'),
      clause('1.8', 'Live-in/ferry-out is 50%. Ferry-in/live-out is 75%.'),
      clause('1.9', 'An aircraft type that is not in the basic table is priced by agreement before the flight. No narrow-body turnaround rate is printed.'),
      clause('5', 'No extra charge for off-schedule, night, weekend, holiday, or time beyond the scheduled turnaround. An exceptional delay outside the handler’s control is agreed at actual cost.'),
      clause('6.1', 'Disbursements approved in advance are recharged at cost plus 10%.'),
      clause('Cargo transport', 'Transport of cargo between the aircraft and the primary warehouse is included in the basic handling rate.'),
    ],
  },
  {
    contractNumber: 'WY-MAA-SGHA',
    customerCode: 'WY',
    name: 'Oman Air',
    invoiceName: 'Oman Air (S.A.O.C)',
    pdf: 'Oman Air  MAA - WY Signed.pdf',
    currency: 'USD',
    category: 'Int',
    aircraftTypes: ['B737', 'A330', 'B787'],
    from: '2026-09-01',
    to: '2029-08-31',
    openEnded: false,
    coverage: 'comprehensive',
    adsCoverage: 'non_comprehensive',
    concessionNote:
      'Paragraph 1.2 says the annex prices include the current concession or royalty and exclude GST. The note under the additional-services table says those prices exclude the concession or royalty.',
    conditional: {
      technicalHandlingChargesPercent: 50,
      returnToRamp: 50,
      cancellationWithinHours: 12,
      cancellationWithinHoursPercent: 50,
      delayChargesPercent: 0,
      filoLifoChargesPercent: 75,
    },
    bhs: [
      { aircraft: ['B737'], category: 'Int', price: 675, remarks: 'B737-800, B737-900 and MAX. Printed USD 675 per flight.' },
      { aircraft: ['A330', 'B787'], category: 'Int', price: 1350, remarks: 'B787-800, B787-900, A330-200 and A330-300. Printed USD 1,350 per flight.' },
    ],
    rules: [
      rule('Wheel Chair - WCHR/S', 12, 'USD', 'Per Unit', {
        free: 6,
        remarks: 'Six WCHR or WCHS are included in basic handling. Additional unit USD 12.',
      }),
      rule('Wheel Chair-WCHC', 17, 'USD', 'Per Unit', { remarks: 'Printed USD 17 per WCHC.' }),
      rule('Ambulift', 110, 'USD', 'Per Usage', { remarks: 'Printed USD 110 per usage.' }),
      rule('Ground Power Unit', 70, 'USD', 'Per Hour', {
        aircraft: ['B737'],
        remarks: 'Narrow-body. USD 70 per hour or part thereof.',
      }),
      rule('Ground Power Unit', 105, 'USD', 'Per Hour', {
        aircraft: ['A330', 'B787'],
        remarks: 'Wide-body. USD 105 per hour or part thereof.',
      }),
      rule('Air Conditioner Unit', 100, 'USD', 'Per Hour', { remarks: 'USD 100 per hour or part thereof.' }),
      rule('Air Start Unit', 120, 'USD', 'Per Start', { remarks: 'USD 120 per start.' }),
      rule('Passenger Coach', 150, 'USD', 'Per Turnaround', { remarks: 'Printed USD 150 per turnaround.' }),
      rule('Crew Coach', 45, 'USD', 'Per Turnaround', { remarks: 'Printed USD 45 per turnaround.' }),
      rule('Push Back', 123, 'USD', 'Per Push', { free: 1, remarks: 'One pushback is included. Additional push USD 123.' }),
      rule('Towing', 180, 'USD', 'Per Tow', { remarks: 'Inter-stand tow. Printed USD 180.' }),
      rule('White Collar', 18, 'USD', 'Per Hour', { remarks: 'Additional white collar, USD 18 per staff per hour.' }),
      rule('Blue Collar', 12, 'USD', 'Per Hour', { remarks: 'Additional porter or utility hand, USD 12 per staff per hour.' }),
    ],
    clauses: [
      clause('Term', 'Chennai International Airport (MAA). Effective 1 September 2026 for three years, until 31 August 2029, unless ended with 60 days written notice.'),
      clause('1.1.2', 'Basic handling per flight, USD: B737-800, B737-900 and MAX 675; B787-800, B787-900, A330-200 and A330-300 1,350.'),
      clause('1.2', 'Paragraph 1.2 says the annex prices include the current concession or royalty and exclude GST. The note printed under the additional-services table says those prices exclude the concession or royalty.'),
      clause('1.3', 'Rates are fixed for one year. After the first anniversary they increase by 4.5% a year. The annex does not print the later amount.'),
      clause('1.4', 'A technical landing for a non-commercial purpose is 50% when there is no physical change of load.'),
      clause('1.5', 'Return to ramp is not charged extra when there is no physical change of load.'),
      clause('1.6', 'Return to ramp with a physical change of load is charged as a technical landing, 50%.'),
      clause('1.7', 'Ferry-in/live-out and live-in/ferry-out are 75% when the aircraft is empty and has no loose cargo to load or unload.'),
      clause('1.8', 'No extra charge for night, Saturday, Sunday, or legal-holiday handling.'),
      clause('1.9', 'Cancellation within 12 hours is 50%.'),
      clause('2.2.5', 'The handler retains 10% of the excess-baggage collection.'),
      clause('3.1', 'Disbursements are recharged at cost plus an accounting surcharge of 10%.'),
      clause('8.4', 'If the carrier pays in Indian rupees, the invoice is converted at the Reserve Bank of India closing rate on the last day of the billing period.'),
    ],
  },
];

const client = new MongoClient(loadMongoUri());
await client.connect();
const billing = client.db().collection('billing');
const pdfs = client.db().collection('billing_contract_pdfs');
const now = new Date();
const summary = [];

for (const item of contracts) {
  const existingCustomer = await billing.findOne({
    docType: 'customer',
    stationCode: STATION,
    customerCode: item.customerCode,
  });
  if (!existingCustomer) {
    await billing.insertOne({
      docType: 'customer',
      customerCode: item.customerCode,
      name: item.name,
      airlineInvoiceName: item.invoiceName || item.name,
      currencyCode: item.currency,
      stationCode: STATION,
      priceCardHandlingTypes: ['BHS', 'ADS'],
      blocked: false,
      active: true,
      createdAt: now,
      updatedAt: now,
    });
  } else {
    await billing.updateOne(
      { _id: existingCustomer._id, stationCode: STATION },
      {
        $set: {
          name: item.name,
          airlineInvoiceName: item.invoiceName || item.name,
          currencyCode: item.currency,
          priceCardHandlingTypes: ['BHS', 'ADS'],
          active: true,
          blocked: false,
          updatedAt: now,
        },
      },
    );
  }

  const contractFields = {
    customerCode: item.customerCode,
    stationCode: STATION,
    category: item.category,
    categories: [item.category],
    aircraftTypes: item.aircraftTypes,
    priceValidFrom: day(item.from),
    priceValidTo: day(item.to, true),
    openEnded: item.openEnded,
    status: 'active',
    adsBillingEnabled: true,
    bhsConcessionCoverage: item.coverage,
    adsConcessionCoverage: item.adsCoverage,
    bhsConcessionNote: item.concessionNote,
    conditionalCharges: item.conditional,
    clauses: item.clauses,
    adsEquipmentRules: item.rules,
    updatedAt: now,
  };
  const existing = await billing.findOne({
    docType: 'contract',
    stationCode: STATION,
    contractNumber: item.contractNumber,
  });
  let contractId;
  if (existing) {
    contractId = existing._id;
    await billing.updateOne({ _id: existing._id, stationCode: STATION }, { $set: contractFields });
  } else {
    const inserted = await billing.insertOne({
      docType: 'contract',
      contractNumber: item.contractNumber,
      createdAt: now,
      ...contractFields,
    });
    contractId = inserted.insertedId;
  }

  await billing.updateMany(
    {
      docType: 'price_card_airline',
      stationCode: STATION,
      customerCode: item.customerCode,
      handlingType: { $in: ['BHS', 'ADS'] },
      remarks: { $regex: item.contractNumber },
    },
    { $set: { active: false, updatedAt: now } },
  );

  let bhsCount = 0;
  for (const pkg of item.bhs) {
    for (const aircraftType of pkg.aircraft) {
      for (const handlingType of ['BHS', 'ADS']) {
        await billing.insertOne({
          docType: 'price_card_airline',
          handlingType,
          customerCode: item.customerCode,
          airlineName: item.name,
          validFrom: day(item.from),
          validTo: day(item.to, true),
          remarks: `${item.contractNumber}. ${pkg.remarks}`,
          aircraftType,
          category: pkg.category,
          ...(handlingType === 'BHS' ? { price: pkg.price } : {}),
          currencyCode: item.currency,
          openEnded: item.openEnded,
          flightOperation: 'scheduled',
          stationCode: STATION,
          active: true,
          createdAt: now,
          updatedAt: now,
        });
      }
      bhsCount += 1;
    }
  }

  const fileName = item.pdf;
  const data = readFileSync(join(folder, fileName));
  await pdfs.updateOne(
    { contractId },
    {
      $set: {
        contractId,
        stationCode: STATION,
        contractNumber: item.contractNumber,
        fileName,
        contentType: 'application/pdf',
        uploadedAt: now,
        data,
      },
    },
    { upsert: true },
  );
  await billing.updateOne(
    { _id: contractId },
    {
      $set: {
        contractPdfFileName: fileName,
        contractPdfContentType: 'application/pdf',
        contractPdfUploadedAt: now,
      },
    },
  );

  summary.push({
    contract: item.contractNumber,
    customer: item.customerCode,
    rules: item.rules.length,
    bhsCards: bhsCount,
    pdfBytes: data.length,
  });
}

console.log(JSON.stringify({ station: STATION, summary }, null, 2));
await client.close();
