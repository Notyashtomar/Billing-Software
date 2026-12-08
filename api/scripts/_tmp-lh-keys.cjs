const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { Types } = require('mongoose');
const { AppModule } = require('../dist/app.module');

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const billing = app.get(getConnectionToken()).collection('billing');
    const h = await billing.findOne({ _id: new Types.ObjectId('6b179ea2b534cfd2b200be2f') });
    const rows = await billing.find({ _id: { $in: h.preparationRecordIds.slice(0, 5) } }).toArray();
    const gpu = await billing.findOne({
      _id: { $in: h.preparationRecordIds },
      'operationalSnapshot.equipment_name': /Ground Power Unit - Narrow Body/,
    });
    console.log('SNAP KEYS', Object.keys(gpu.operationalSnapshot || {}).sort().join(', '));
    console.log(JSON.stringify(gpu.operationalSnapshot, null, 2).slice(0, 2500));
  } finally {
    await app.close();
    process.exit(0);
  }
})();
