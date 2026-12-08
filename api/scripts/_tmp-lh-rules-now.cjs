const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { AppModule } = require('../dist/app.module');
(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const billing = app.get(getConnectionToken()).collection('billing');
    const c = await billing.findOne({ docType: 'contract', contractNumber: 'LH-DEL-SGHA', status: 'active' });
    for (const r of c.adsEquipmentRules || []) {
      if (/gpu|power|condition|amb/i.test(r.serviceCode)) {
        console.log(JSON.stringify({ code: r.serviceCode, inr: r.unitPriceINR, uom: r.uom, always: r.alwaysChargeable, foc: r.freePerFlight, rem: r.remarks }));
      }
    }
  } finally { await app.close(); process.exit(0); }
})();
