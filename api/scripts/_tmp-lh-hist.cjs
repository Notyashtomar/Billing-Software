const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { Types } = require('mongoose');
const { AppModule } = require('../dist/app.module');
(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const billing = app.get(getConnectionToken()).collection('billing');
    const h = await billing.findOne({ _id: new Types.ObjectId('6b179ea2b534cfd2b200be2f') });
    const rows = await billing.find({
      _id: { $in: h.preparationRecordIds },
      'operationalSnapshot.equipment_name': /power unit/i,
    }).toArray();
    const buckets = new Map();
    for (const p of rows) {
      const mins = Math.round(Number(p.operationalSnapshot.usageHours) * 60);
      const key = String(mins);
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }
    console.log('rows', rows.length);
    for (const [k, v] of [...buckets.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))) {
      console.log(k.padStart(4), 'min', v);
    }
  } finally { await app.close(); process.exit(0); }
})();
