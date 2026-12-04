/**
 * End-to-end check, against the real database, of:
 *   - stepped contract terms (delay steps, cancellation windows, change of load)
 *   - the "charge unlisted ADS at the station tariff" switch
 *   - other charges (monthly charges and disbursements) billed to an invoice draft
 *   - payments received and interest on late payment
 *
 * Everything is written for a made-up airline (ZZQA) at the TEST station and
 * removed at the end. Any document that exists at TEST before the run is left alone.
 *
 * Needs a current build in dist/ (npm run build, or the dev server running).
 * Usage (from api/): node scripts/check-contract-terms-and-charges.cjs
 */
const assert = require('node:assert/strict');
const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { AppModule } = require('../dist/app.module');
const { BillingContractsService } = require('../dist/billing/services/billing-contracts.service');
const { BillingOtherChargesService } = require('../dist/billing/services/billing-other-charges.service');
const { BillingPaymentsService } = require('../dist/billing/services/billing-payments.service');
const { BillingSourceEnrichmentService } = require('../dist/billing/services/sources/billing-source-enrichment.service');

const STATION = 'TEST';
const CUSTOMER = 'ZZQA';
const ctx = { crossStation: false, stationCode: STATION };
const actor = { userId: 'e2e-contract-terms', userName: 'Contract terms check' };
const day = (iso, end = false) => new Date(`${iso}T${end ? '23:59:59.999' : '00:00:00.000'}Z`);

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const connection = app.get(getConnectionToken());
  const billing = connection.collection('billing');
  const contracts = app.get(BillingContractsService, { strict: false });
  const charges = app.get(BillingOtherChargesService, { strict: false });
  const payments = app.get(BillingPaymentsService, { strict: false });
  const enrichment = app.get(BillingSourceEnrichmentService, { strict: false });
  let failed = false;

  // Anything already at the TEST station is not ours to delete.
  const before = new Set(
    (await billing.find({ stationCode: STATION }).project({ _id: 1 }).toArray()).map((doc) => String(doc._id)),
  );
  const cleanup = async () => {
    const mine = (await billing.find({ stationCode: STATION }).project({ _id: 1 }).toArray())
      .filter((doc) => !before.has(String(doc._id)))
      .map((doc) => doc._id);
    if (mine.length === 0) return 0;
    const res = await billing.deleteMany({ _id: { $in: mine } });
    return res.deletedCount;
  };

  try {
    const now = new Date();
    const stamp = { stationCode: STATION, createdAt: now, updatedAt: now };

    await billing.insertOne({
      docType: 'customer', ...stamp, customerCode: CUSTOMER, name: 'Scratch Air', currencyCode: 'INR',
      paymentTermsCode: '15 DAYS', active: true,
    });

    // ── 1. Stepped contract terms are saved, validated and cleared ─────────────
    const contractInsert = await billing.insertOne({
      docType: 'contract', ...stamp, contractNumber: 'ZZQA-TEST-SGHA', customerCode: CUSTOMER,
      category: 'Int', categories: ['Int'], aircraftTypes: ['A320'], status: 'active',
      priceValidFrom: day('2026-01-01'), priceValidTo: day('2026-12-31', true),
      conditionalCharges: { delayChargesPercent: 10, returnToRamp: 25 },
      adsEquipmentRules: [],
    });
    const contractId = String(contractInsert.insertedId);

    await contracts.update(ctx, contractId, {
      chargeTiers: {
        delaySteps: [{ afterHours: 4, percent: 20 }, { afterHours: 2, percent: 10 }],
        cancellationWindows: [{ withinHours: 24, percent: 25 }, { withinHours: 6, percent: 100 }],
        technicalChangeOfLoadPercent: 75,
        returnToRampChangeOfLoadPercent: 60,
      },
      chargeUnlistedAdsAtTariff: true,
    }, actor);
    let saved = await billing.findOne({ _id: contractInsert.insertedId });
    assert.deepEqual(saved.chargeTiers.delaySteps, [{ afterHours: 2, percent: 10 }, { afterHours: 4, percent: 20 }], 'steps are stored lowest hours first');
    assert.deepEqual(saved.chargeTiers.cancellationWindows, [{ withinHours: 6, percent: 100 }, { withinHours: 24, percent: 25 }]);
    assert.equal(saved.chargeTiers.technicalChangeOfLoadPercent, 75);
    assert.equal(saved.chargeTiers.returnToRampChangeOfLoadPercent, 60);
    assert.equal(saved.chargeUnlistedAdsAtTariff, true);
    assert.equal(saved.conditionalCharges.delayChargesPercent, 10, 'other terms are untouched');
    assert.equal(saved.conditionalCharges.returnToRamp, 25, 'other terms are untouched');
    const read = (await contracts.findOne(ctx, contractId)).data;
    assert.equal(read.chargeTiers.delaySteps.length, 2, 'the contract read returns the steps');
    console.log('ok  stepped terms and the tariff switch are saved and read back');

    await assert.rejects(
      () => contracts.update(ctx, contractId, { chargeTiers: { delaySteps: [{ afterHours: 2, percent: 10 }, { afterHours: 2, percent: 20 }] } }, actor),
      /twice/,
    );
    saved = await billing.findOne({ _id: contractInsert.insertedId });
    assert.equal(saved.chargeTiers.delaySteps.length, 2, 'a refused save changes nothing');
    console.log('ok  a repeated step is refused and nothing is changed');

    // An edit that does not mention the stepped terms must leave them alone.
    await contracts.update(ctx, contractId, { conditionalCharges: { delayChargesPercent: 12 } }, actor);
    saved = await billing.findOne({ _id: contractInsert.insertedId });
    assert.equal(saved.chargeTiers.delaySteps.length, 2);
    assert.equal(saved.chargeUnlistedAdsAtTariff, true);
    console.log('ok  saving other terms does not erase the stepped terms');

    await contracts.update(ctx, contractId, { chargeTiers: { delaySteps: [], cancellationWindows: [] }, chargeUnlistedAdsAtTariff: false }, actor);
    saved = await billing.findOne({ _id: contractInsert.insertedId });
    assert.equal(saved.chargeTiers, undefined, 'clearing every row removes the field');
    assert.equal(saved.chargeUnlistedAdsAtTariff, false);
    console.log('ok  clearing every row removes the stepped terms');

    // ── 1b. Unlisted ADS equipment at the station tariff, through preparation pricing ──
    await billing.insertMany([
      {
        docType: 'raf_adhoc_rate', ...stamp, itemKind: 'equipment', label: 'ZZ Scratch Loader', uom: 'Per Hour',
        unitPriceINR: 9000, unitPriceUSD: 120, validFrom: day('2026-01-01'), validTo: day('2026-12-31', true),
      },
    ]);
    await billing.updateOne(
      { _id: contractInsert.insertedId },
      {
        $set: {
          adsBillingEnabled: true,
          adsEquipmentRules: [
            { serviceCode: 'ZZ Listed Unit', includedForAds: true, freePerFlight: 0, unitPriceINR: 5000, uom: 'Per Service', aircraftTypes: ['A320'] },
          ],
        },
      },
    );
    const priceAds = async (equipment) => {
      const built = await enrichment.enrich(ctx, {
        sourceType: 'ads',
        sourceRef: { serialNo: '900001', usageRowId: `900001:${equipment}` },
        operationalData: { aircraftType: 'A320', equipment_name: equipment, particular: equipment, qty: 1, categoryOfFlight: 'International' },
        customerCode: CUSTOMER,
        serviceCode: equipment,
        atdDate: '2026-10-05',
      });
      return { basis: built.rateMatch.pricingBasis, price: built.rateMatch.unitPrice, eligible: built.billingEligibility.eligible };
    };
    assert.deepEqual(await priceAds('ZZ Scratch Loader'), { basis: 'package_inclusive', price: 0, eligible: false }, 'switch off: unlisted equipment is free');
    await contracts.update(ctx, contractId, { chargeUnlistedAdsAtTariff: true }, actor);
    assert.deepEqual(await priceAds('ZZ Scratch Loader'), { basis: 'adhoc', price: 9000, eligible: true }, 'switch on: charged at the station rate');
    assert.deepEqual(await priceAds('ZZ Scratch Loader Wide'), { basis: 'package_inclusive', price: 0, eligible: false }, 'a near name is not charged');
    assert.deepEqual(await priceAds('ZZ Listed Unit'), { basis: 'rate_card', price: 5000, eligible: true }, 'listed equipment keeps its contract price');
    await contracts.update(ctx, contractId, { chargeUnlistedAdsAtTariff: false }, actor);
    assert.equal((await priceAds('ZZ Scratch Loader')).basis, 'package_inclusive', 'switch off again: free again');
    console.log('ok  unlisted ADS equipment is charged at the station rate only when the contract opts in, exact name only');

    // ── 2. Other charges ──────────────────────────────────────────────────────
    await assert.rejects(
      () => charges.create(ctx, { customerCode: 'ZZNOPE', kind: 'recurring', description: 'Rent', amount: 100, validFrom: '2026-10-01' }, actor),
      /not in Customers/,
    );
    await assert.rejects(
      () => charges.create(ctx, { customerCode: CUSTOMER, kind: 'recurring', description: 'Rent', amount: 0, validFrom: '2026-10-01' }, actor),
      /amount above 0/,
    );
    const rent = (await charges.create(ctx, {
      customerCode: CUSTOMER, kind: 'recurring', description: 'Office space rent', amount: 25000, quantity: 2,
      unit: 'Per Month', validFrom: '2026-09-01', validTo: '2026-11-30', reference: 'Annex B 3.1',
    }, actor)).data;
    const courier = (await charges.create(ctx, {
      customerCode: CUSTOMER, kind: 'disbursement', description: 'Courier of flight documents', amount: 1000,
      markupPercent: 10, validFrom: '2026-10-14', reference: 'V-221',
    }, actor)).data;

    let listed = (await charges.list(ctx, { month: '2026-10' })).data;
    assert.equal(listed.items.length, 2);
    assert.equal(listed.summary.dueCount, 2);
    assert.equal(listed.summary.dueINR, 51100, 'rent 2 x 25000 plus courier 1000 + 10%');
    assert.equal((await charges.list(ctx, { month: '2026-08' })).data.summary.dueCount, 0, 'nothing is due before the first month');
    assert.equal((await charges.list(ctx, { month: '2026-12' })).data.summary.dueCount, 1, 'only the unbilled disbursement is due after the rent ends');
    console.log('ok  charges are listed and the amount due for a month is right');

    let drafted = null;
    try {
      drafted = (await charges.generate(ctx, { month: '2026-10' }, actor)).data;
    } catch (error) {
      console.log('     generate threw:', error.message);
      throw error;
    }
    if (drafted.failed.length > 0) {
      // The station has no invoice setup, so no draft could be made. The claim must be released.
      console.log('     draft not created at TEST:', drafted.failed[0].message);
      const after = await billing.find({ docType: 'other_charge', stationCode: STATION }).toArray();
      assert.ok(after.every((row) => row.billedMonths.length === 0), 'a failed draft must leave the charges due');
      assert.equal((await charges.list(ctx, { month: '2026-10' })).data.summary.dueCount, 2);
      console.log('ok  a failed draft leaves every charge due (claim released)');
    } else {
      assert.equal(drafted.billed.length, 1);
      assert.equal(drafted.billed[0].customerCode, CUSTOMER);
      assert.equal(drafted.billed[0].charges, 2);
      assert.equal(drafted.billed[0].amount, 51100);
      const header = await billing.findOne({ docType: 'invoice_header', stationCode: STATION, customerCode: CUSTOMER });
      assert.ok(header, 'an invoice draft exists');
      assert.equal(header.subtotalExclTax, 51100, 'the draft subtotal is the charges due');
      const lines = await billing.find({ docType: 'invoice_line', invoiceId: header._id }).toArray();
      const descriptions = lines.map((line) => line.description).sort();
      console.log('     draft', header.draftNumber, '| subtotal', header.subtotalExclTax, '| lines:', descriptions.join(' ; '));
      assert.ok(descriptions.some((text) => /Office space rent/.test(text)));
      assert.ok(descriptions.some((text) => /Disbursement - Courier of flight documents \(ref V-221, cost 1000 \+ 10% handling\)/.test(text)));
      console.log('ok  billing a month creates one draft with the right lines and total');

      listed = (await charges.list(ctx, { month: '2026-10' })).data;
      assert.equal(listed.summary.dueCount, 0, 'a billed month is not due again');
      await assert.rejects(() => charges.generate(ctx, { month: '2026-10' }, actor), /No charge is due/);
      assert.equal((await charges.list(ctx, { month: '2026-11' })).data.summary.dueCount, 1, 'next month only the rent is due');
      console.log('ok  the same month cannot be billed twice; the disbursement is billed once');

      await assert.rejects(() => charges.remove(ctx, String(rent._id), actor), /kept for the record/);
      await assert.rejects(() => charges.update(ctx, String(courier._id), { amount: 2000 }, actor), /already on an invoice draft/);
      await charges.markNotBilled(ctx, String(courier._id), '2026-10', actor);
      assert.equal((await charges.list(ctx, { month: '2026-11' })).data.summary.dueCount, 2, 'marked not billed, it is due again');
      console.log('ok  billed charges are protected; marking not billed makes one due again');
    }

    await charges.update(ctx, String(rent._id), { active: false }, actor);
    assert.equal((await charges.list(ctx, { month: '2026-11' })).data.items.find((row) => String(row._id) === String(rent._id)).dueInMonth, false);
    console.log('ok  a charge that is turned off is never due');

    // ── 3. Payments and interest ──────────────────────────────────────────────
    const invoiceInsert = await billing.insertOne({
      docType: 'invoice_header', ...stamp, invoiceNumber: 'ZZQA/TEST/0001', draftNumber: 'ZZQA-D-0001',
      customerCode: CUSTOMER, customerName: 'Scratch Air', status: 'generated', cancelled: false,
      documentDate: day('2026-09-30'), currencyCode: 'INR', currencyFactor: 1,
      subtotalExclTax: 100000, taxTotal: 18000, totalInclTax: 118000,
      billingPeriodStart: day('2026-09-01'), billingPeriodEnd: day('2026-09-30', true), invoiceCategory: 'BHS',
    });
    const invoiceId = String(invoiceInsert.insertedId);
    const position = async (asOf) => {
      const res = (await payments.receivables(ctx, { from: '2026-09-01', to: '2026-09-30', asOf, interestPercent: 18, creditDays: 30 })).data;
      return { res, row: res.rows.find((item) => item.invoiceId === invoiceId) };
    };

    let { row } = await position('2026-11-14');
    assert.ok(row, 'the issued invoice is listed');
    assert.equal(row.total, 118000);
    assert.equal(row.dueDate, '2026-10-15', 'due date uses the 15 credit days from Customers, not the fallback 30');
    assert.equal(row.outstanding, 118000);
    assert.equal(row.daysOverdue, 30);
    assert.equal(row.interest, 1745.75, '118000 x 18% x 30 / 365');
    console.log('ok  an unpaid invoice shows its due date, days overdue and interest');

    await assert.rejects(() => payments.create(ctx, { invoiceId, paidOn: '2026-10-25', amount: 200000 }, actor), /more than/);
    await assert.rejects(() => payments.create(ctx, { invoiceId, paidOn: '2026-01-01', amount: 100 }, actor), /before the invoice date/);
    await assert.rejects(() => payments.create(ctx, { invoiceId, paidOn: '2026-10-25', amount: 0 }, actor), /amount received or a TDS/);
    const part = (await payments.create(ctx, { invoiceId, paidOn: '2026-10-25', amount: 60000, tdsAmount: 2000, mode: 'bank_transfer', reference: 'UTR123' }, actor)).data;
    ({ row } = await position('2026-11-14'));
    assert.equal(row.received, 60000);
    assert.equal(row.tds, 2000);
    assert.equal(row.outstanding, 56000);
    assert.equal(row.status, 'part_paid');
    // 118000 for 10 days, then 56000 for 20 days.
    assert.equal(row.interest, 1134.25);
    console.log('ok  a part payment with TDS lowers what is owed and the interest');

    await payments.create(ctx, { invoiceId, paidOn: '2026-11-04', amount: 56000 }, actor);
    ({ row } = await position('2026-12-31'));
    assert.equal(row.outstanding, 0);
    assert.equal(row.status, 'paid');
    assert.equal(row.daysOverdue, 0);
    // 118000 for 10 days, then 56000 for 10 days: interest stops when it is paid.
    assert.equal(row.interest, 858.08);
    await assert.rejects(() => payments.create(ctx, { invoiceId, paidOn: '2026-11-05', amount: 1 }, actor), /more than/);
    assert.equal((await payments.listForInvoice(ctx, invoiceId)).data.total, 2);
    console.log('ok  paid in full: interest stops on the payment date and no more can be recorded');

    await payments.remove(ctx, String(part._id));
    ({ row } = await position('2026-11-14'));
    assert.equal(row.outstanding, 62000, 'deleting a payment makes that amount unpaid again');
    const untouched = await billing.findOne({ _id: invoiceInsert.insertedId });
    assert.equal(untouched.totalInclTax, 118000);
    assert.equal(untouched.status, 'generated');
    assert.equal(untouched.remainingAmount, undefined, 'payments never edit the invoice');
    console.log('ok  deleting a payment restores the balance; the invoice itself is never changed');

    // A draft or cancelled invoice cannot take a payment and is not listed.
    await billing.updateOne({ _id: invoiceInsert.insertedId }, { $set: { status: 'draft' } });
    await assert.rejects(() => payments.create(ctx, { invoiceId, paidOn: '2026-11-05', amount: 1 }, actor), /issued invoice/);
    assert.equal((await position('2026-11-14')).row, undefined);
    await assert.rejects(() => payments.receivables(ctx, { from: '2026-12-01', to: '2026-11-01' }));
    console.log('ok  only issued invoices are listed or can take a payment');

    // Another station sees none of it.
    const other = { crossStation: false, stationCode: 'MAA' };
    assert.equal((await charges.list(other, { month: '2026-10' })).data.items.filter((item) => item.customerCode === CUSTOMER).length, 0);
    await assert.rejects(() => payments.listForInvoice(other, invoiceId));
    console.log('ok  charges and payments stay inside their own station');
  } catch (error) {
    failed = true;
    console.error('FAILED', error);
  } finally {
    const removed = await cleanup();
    const left = (await billing.find({ stationCode: STATION }).project({ _id: 1 }).toArray())
      .filter((doc) => !before.has(String(doc._id))).length;
    const strays = await billing.countDocuments({ customerCode: CUSTOMER });
    console.log(`cleanup: removed ${removed} scratch documents. Left at TEST: ${left}. Documents for ${CUSTOMER} anywhere: ${strays}`);
    await app.close();
    process.exit(failed || left > 0 || strays > 0 ? 1 : 0);
  }
})();
