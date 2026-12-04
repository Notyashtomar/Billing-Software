/**
 * End-to-end check of the price revision and ADS unbilled services against the
 * real database. Price rows are scratch rows for a made-up airline (ZZQA) at
 * the TEST station, removed at the end. The ADS unbilled part only reads.
 *
 * Needs a current build in dist/ (npm run build, or the dev server running).
 * Usage (from api/): node scripts/check-price-revision.cjs
 */
const assert = require('node:assert/strict');
const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { AppModule } = require('../dist/app.module');
const { BillingPriceCardAirlinesService } = require('../dist/billing/services/billing-price-card-airlines.service');
const { BillingAdsUnbilledService } = require('../dist/billing/services/billing-ads-unbilled.service');

const STATION = 'TEST';
const CUSTOMER = 'ZZQA';
const ctx = { crossStation: false, stationCode: STATION };
const actor = { userId: 'e2e-price-revision', userName: 'Price revision check' };
const day = (iso, end = false) => new Date(`${iso}T${end ? '23:59:59.999' : '00:00:00.000'}Z`);
const ymd = (value) => new Date(value).toISOString().slice(0, 10);

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const connection = app.get(getConnectionToken());
  const billing = connection.collection('billing');
  const svc = app.get(BillingPriceCardAirlinesService, { strict: false });
  const unbilled = app.get(BillingAdsUnbilledService, { strict: false });
  const scratch = { stationCode: STATION, customerCode: CUSTOMER };
  let failed = false;

  const cleanup = async () => {
    const cards = await billing.deleteMany({ ...scratch, docType: 'price_card_airline' });
    const audits = await billing.deleteMany({ docType: 'audit_log', userId: actor.userId });
    const auditCol = await connection.collection('billing_audit_logs').deleteMany({ userId: actor.userId });
    return { cards: cards.deletedCount, audits: audits.deletedCount + auditCol.deletedCount };
  };

  try {
    await cleanup();
    const base = { docType: 'price_card_airline', ...scratch, airlineName: 'Scratch Air', active: true, createdAt: new Date(), updatedAt: new Date() };
    await billing.insertMany([
      {
        ...base, handlingType: 'BHS', aircraftType: 'A320', category: 'Int', price: 10000, currencyCode: 'INR',
        incrementalFlightsActive: true, incrementalPrice: 5000, flightOperation: 'scheduled',
        validFrom: day('2026-01-01'), validTo: day('2026-12-31', true),
        remarks: 'A320 CYI:ZZQA-TEST-SGHA:2026-01-01:5%x1',
        annualIncreaseApplied: { contractNumber: 'ZZQA-TEST-SGHA', validFrom: '2026-01-01', percent: 5, steps: 1 },
      },
      { ...base, handlingType: 'ADS', aircraftType: 'A320', category: 'Int', validFrom: day('2026-01-01'), validTo: day('2026-12-31', true), remarks: 'A320 CYI:ZZQA-TEST-SGHA:2026-01-01:5%x1' },
      { ...base, handlingType: 'BHS', aircraftType: 'B777', category: 'Int', price: 675, currencyCode: 'USD', flightOperation: 'scheduled', validFrom: day('2026-07-01'), validTo: day('2027-06-30', true) },
      { ...base, handlingType: 'BHS', aircraftType: 'Q400', category: 'Int', price: 8000, currencyCode: 'INR', flightOperation: 'scheduled', validFrom: day('2025-04-01'), validTo: day('2026-03-31', true) },
    ]);

    // 1. Preview writes nothing.
    const input = { customerCode: CUSTOMER, effectiveDate: '2026-07-01', percent: 4.5 };
    const preview = (await svc.previewRevision(ctx, input)).data;
    const byType = (rows) => Object.fromEntries(rows.map((row) => [row.aircraftType, row]));
    const p = byType(preview.rows);
    assert.equal(p.A320.action, 'split');
    assert.equal(p.A320.newPrice, 10450);
    assert.equal(p.B777.action, 'reprice');
    assert.equal(p.B777.newPrice, 705.38);
    assert.equal(p.Q400.action, 'skip');
    assert.deepEqual(preview.summary, { total: 3, split: 1, repriced: 1, skipped: 1 });
    assert.equal(await billing.countDocuments({ ...scratch, docType: 'price_card_airline' }), 4, 'preview must not write');
    console.log('ok  preview plans split / reprice / skip and writes nothing');

    // 2. A first preview with no percent is allowed and marks which rows can be revised.
    const blank = (await svc.previewRevision(ctx, { customerCode: CUSTOMER, effectiveDate: '2026-07-01' })).data;
    assert.equal(byType(blank.rows).A320.eligible, true);
    assert.equal(byType(blank.rows).Q400.eligible, false);
    console.log('ok  preview without a percent lists eligible rows');

    // 3. Apply with nothing to change is refused.
    await assert.rejects(() => svc.applyRevision(ctx, { customerCode: CUSTOMER, effectiveDate: '2026-07-01' }, actor));
    await assert.rejects(() => svc.applyRevision(ctx, { customerCode: CUSTOMER, effectiveDate: '2020-01-01', percent: 5 }, actor));
    assert.equal(await billing.countDocuments({ ...scratch, docType: 'price_card_airline' }), 4);
    console.log('ok  apply with no percent, or on a date no row covers, is refused');

    // 4. Apply.
    await svc.applyRevision(ctx, input, actor);
    const bhs = await billing.find({ ...scratch, docType: 'price_card_airline', handlingType: 'BHS' }).sort({ aircraftType: 1, validFrom: 1 }).toArray();
    const a320 = bhs.filter((row) => row.aircraftType === 'A320');
    assert.equal(a320.length, 2);
    assert.equal(a320[0].price, 10000);
    assert.equal(a320[0].validTo.toISOString(), '2026-06-30T23:59:59.999Z');
    assert.equal(ymd(a320[0].validFrom), '2026-01-01');
    assert.ok(a320[0].annualIncreaseApplied, 'old row keeps its yearly-increase record');
    assert.equal(a320[1].price, 10450);
    assert.equal(a320[1].validFrom.toISOString(), '2026-07-01T00:00:00.000Z');
    assert.equal(a320[1].validTo.toISOString(), '2026-12-31T23:59:59.999Z');
    assert.equal(a320[1].incrementalPrice, 5225);
    assert.equal(a320[1].remarks, 'A320');
    assert.equal(a320[1].annualIncreaseApplied, undefined);
    assert.equal(a320[1].active, true);
    assert.equal(a320[1].docType, 'price_card_airline');
    assert.equal(a320[1].stationCode, STATION);
    assert.equal(a320[1].currencyCode, 'INR');
    assert.equal(a320[1].flightOperation, 'scheduled');
    const b777 = bhs.filter((row) => row.aircraftType === 'B777');
    assert.equal(b777.length, 1);
    assert.equal(b777[0].price, 705.38);
    const q400 = bhs.filter((row) => row.aircraftType === 'Q400');
    assert.equal(q400.length, 1);
    assert.equal(q400[0].price, 8000);
    console.log('ok  apply splits the A320 row, reprices the B777 row, leaves the Q400 row');

    const ads = await billing.find({ ...scratch, docType: 'price_card_airline', handlingType: 'ADS' }).sort({ validFrom: 1 }).toArray();
    assert.equal(ads.length, 2);
    assert.equal(ads[0].validTo.toISOString(), '2026-06-30T23:59:59.999Z');
    assert.equal(ads[1].validFrom.toISOString(), '2026-07-01T00:00:00.000Z');
    assert.equal(ads[1].validTo.toISOString(), '2026-12-31T23:59:59.999Z');
    assert.equal(ads[1].active, true);
    assert.equal(ads[1].price, undefined);
    console.log('ok  the ADS twin follows the same two periods');

    // 5. The normal list endpoint still reads the rows, and no two prices overlap a day.
    const listed = (await svc.list(ctx, { handlingType: 'BHS', customerCode: CUSTOMER })).data.items;
    assert.equal(listed.length, 4);
    const overlap = a320[0].validTo.getTime() >= a320[1].validFrom.getTime();
    assert.equal(overlap, false);
    console.log('ok  rate-card list returns the rows and the two A320 periods do not overlap');

    // 6. Applying the same revision again does not split the old row a second time.
    const again = (await svc.previewRevision(ctx, input)).data;
    const againA320 = again.rows.filter((row) => row.aircraftType === 'A320');
    assert.equal(againA320.filter((row) => row.action === 'split').length, 0);
    console.log('ok  a second preview never re-splits a row that was already revised');

    // 7. A typed price and an unticked row.
    const newA320 = String(a320[1]._id);
    const typed = (await svc.applyRevision(ctx, { customerCode: CUSTOMER, effectiveDate: '2026-07-01', percent: 10, overrides: [{ id: newA320, price: 11000 }], excludeIds: [String(b777[0]._id)] }, actor)).data;
    assert.deepEqual(typed.summary, { total: 4, split: 0, repriced: 1, skipped: 3 });
    assert.equal((await billing.findOne({ _id: a320[1]._id })).price, 11000);
    assert.equal((await billing.findOne({ _id: b777[0]._id })).price, 705.38);
    console.log('ok  a typed price wins and an unticked row is left alone');

    // 8. ADS unbilled: read-only. A real station for shape, the scratch station for empty.
    const empty = (await unbilled.list(ctx, { from: '2026-11-01', to: '2026-11-30' })).data;
    assert.equal(empty.rows.length, 0);
    const maa = (await unbilled.list({ crossStation: false, stationCode: 'MAA' }, { from: '2026-10-01', to: '2026-10-31' })).data;
    const raw = await billing.countDocuments({
      docType: 'preparation_record', stationCode: 'MAA', status: { $ne: 'rejected' },
      sourceType: { $in: ['ads', 'equipment', 'manpower', 'cleaning'] }, 'rateMatch.pricingBasis': 'package_inclusive',
      billingPeriodStart: { $gte: day('2026-10-01'), $lte: day('2026-10-31', true) },
    });
    assert.equal(maa.summary.lines, raw, 'page total must equal a direct count of the rows');
    assert.ok(maa.rows.length > 0);
    const one = (await unbilled.list({ crossStation: false, stationCode: 'MAA' }, { from: '2026-10-01', to: '2026-10-31', customerCode: maa.rows[0].customerCode })).data;
    assert.ok(one.rows.every((row) => row.customerCode === maa.rows[0].customerCode));
    console.log('ok  ADS unbilled, MAA October:', JSON.stringify(maa.summary), 'direct count', raw);
    for (const row of maa.rows.slice(0, 6)) {
      console.log(`     ${row.customerCode} | ${row.particular} | ${row.uom} | lines ${row.lines} | flights ${row.flights} | ${row.status} | ${row.contractNumber ?? '-'} | rule ${row.matchedRule ?? '-'}`);
    }
    const sum = maa.rows.reduce((total, row) => total + row.lines, 0);
    assert.equal(sum, maa.summary.lines);
    await assert.rejects(() => unbilled.list(ctx, { from: '2026-12-01', to: '2026-11-01' }));
    console.log('ok  ADS unbilled totals add up and a reversed date range is refused');
  } catch (error) {
    failed = true;
    console.error('FAILED', error);
  } finally {
    const removed = await cleanup();
    const left = await billing.countDocuments({ ...scratch });
    console.log(`cleanup: removed ${removed.cards} scratch price rows and ${removed.audits} audit entries. Scratch rows left: ${left}`);
    await app.close();
    process.exit(failed || left > 0 ? 1 : 0);
  }
})();
