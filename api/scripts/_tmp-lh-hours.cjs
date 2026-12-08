const { NestFactory } = require('@nestjs/core');
const { getConnectionToken } = require('@nestjs/mongoose');
const { Types } = require('mongoose');
const { AppModule } = require('../dist/app.module');

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const billing = app.get(getConnectionToken()).collection('billing');
    const h = await billing.findOne({ _id: new Types.ObjectId('6b179ea2b534cfd2b200be2f') });
    const rows = await billing.find({ _id: { $in: h.preparationRecordIds } }).toArray();
    const gpu = rows.filter((p) => /power|gpu/i.test(String(p.operationalSnapshot?.equipment_name || '')));
    const byFlight = new Map();
    for (const p of gpu) {
      const snap = p.operationalSnapshot || {};
      const id = String(p.sourceRef?.serialNo || '') + '|' + String(snap.flightDate || snap.billingDateYmd || '');
      const list = byFlight.get(id) || [];
      list.push({
        eq: snap.equipment_name,
        hrs: Number(snap.usageHours),
        rem: String(snap.remarks || '').slice(0, 60),
        ac: snap.aircraftType,
        date: snap.billingDateYmd || snap.flightDate,
        flt: p.sourceRef?.flightNo,
      });
      byFlight.set(id, list);
    }
    let over60 = 0;
    let over90 = 0;
    let over120 = 0;
    let multi = 0;
    let special = 0;
    const hours = [];
    for (const [id, list] of byFlight) {
      if (list.length > 1) multi += 1;
      for (const item of list) {
        hours.push(item.hrs);
        if (item.hrs > 1) over60 += 1;
        if (item.hrs > 1.5) over90 += 1;
        if (item.hrs > 2) over120 += 1;
        if (/bfs|gpu\s*-?\s*\d+/i.test(item.rem)) special += 1;
      }
    }
    hours.sort((a, b) => a - b);
    console.log({ flights: byFlight.size, rows: gpu.length, multi, over60, over90, over120, special });
    console.log('hour min/median/max', hours[0], hours[Math.floor(hours.length / 2)], hours[hours.length - 1]);
    console.log('multi-gpu flights:');
    for (const [id, list] of byFlight) {
      if (list.length > 1 || /bfs|gpu\s*-/i.test(list.map((i) => i.rem).join(' '))) {
        console.log(id, JSON.stringify(list));
      }
    }
  } finally {
    await app.close();
    process.exit(0);
  }
})();
