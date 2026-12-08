const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { AppModule } = require('../dist/app.module');

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const billing = app.get(getConnectionToken()).collection('billing');
    const headers = await billing.find({
      docType: 'invoice_header',
      stationCode: 'DEL',
      customerCode: 'LH',
      invoiceCategory: 'ADS',
    }).sort({ billingPeriodStart: -1 }).toArray();
    for (const h of headers) {
      const lines = await billing.find({ docType: 'invoice_line', invoiceId: h._id }).sort({ lineNo: 1 }).toArray();
      console.log('\n', h.draftNumber, h.billingPeriodStart, 'sub', h.subtotalExclTax, 'lines', lines.length);
      for (const l of lines) {
        console.log(' ', l.description, 'qty', l.quantity, l.uom, l.unitPrice, l.sourceRef?.aircraftType);
      }
    }
  } finally {
    await app.close();
    process.exit(0);
  }
})();
