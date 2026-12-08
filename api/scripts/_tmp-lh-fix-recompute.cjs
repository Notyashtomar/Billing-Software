const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { Types } = require('mongoose');
const { AppModule } = require('../dist/app.module');
const { BillingInvoiceDraftsService } = require('../dist/billing/services/billing-invoice-drafts.service');

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const billing = app.get(getConnectionToken()).collection('billing');
    const contract = await billing.findOne({ docType: 'contract', contractNumber: 'LH-DEL-SGHA', status: 'active' });
    const rules = (contract.adsEquipmentRules || []).map((rule) => {
      if (String(rule.serviceCode) !== 'Air Conditioner Unit') return rule;
      return { ...rule, remarks: 'Charged on request only' };
    });
    await billing.updateOne(
      { _id: contract._id },
      { $set: { adsEquipmentRules: rules, updatedAt: new Date() } },
    );
    const drafts = app.get(BillingInvoiceDraftsService);
    await drafts.recomputeFromPreparation(
      { stationCode: 'DEL', isSuperAdmin: true, allowedStationCodes: ['DEL'] },
      '6b179ea2b534cfd2b200be2f',
      { userId: 'system', userName: 'System', role: 'admin', roles: ['admin'] },
    );
    const h = await billing.findOne({ _id: new Types.ObjectId('6b179ea2b534cfd2b200be2f') });
    const lines = await billing.find({ docType: 'invoice_line', invoiceId: h._id }).sort({ lineNo: 1 }).toArray();
    console.log('sub', h.subtotalExclTax);
    for (const l of lines) {
      console.log(l.lineNo, l.description, 'qty', l.quantity, l.uom, l.unitPrice, l.sourceRef?.aircraftType, l.lineAmountExclTax);
    }
  } catch (err) {
    console.log('FAILED', err && err.message ? err.message : err);
  } finally {
    await app.close();
    process.exit(0);
  }
})();
