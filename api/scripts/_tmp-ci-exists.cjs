const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { Types } = require('mongoose');
const { AppModule } = require('../dist/app.module');

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const conn = app.get(getConnectionToken());
    const billing = conn.collection('billing');
    const id = new Types.ObjectId('6b0d289bdb46100d2451c2d7');
    const h = await billing.findOne({ _id: id });
    console.log('zero exists', Boolean(h), h && { customer: h.customerCode, sub: h.subtotalExclTax, status: h.status, station: h.stationCode, docType: h.docType });
    const ads = await billing.find({
      docType: 'invoice_header',
      stationCode: 'DEL',
      customerCode: { $in: ['CI', 'CIF'] },
      invoiceCategory: 'ADS',
      billingPeriodStart: { $gte: new Date('2026-09-01'), $lt: new Date('2026-10-01') },
    }).project({ draftNumber: 1, customerCode: 1, subtotalExclTax: 1, totalInclTax: 1, status: 1, updatedAt: 1 }).toArray();
    console.log(JSON.stringify(ads, null, 2));
  } finally {
    await app.close();
    process.exit(0);
  }
})();
