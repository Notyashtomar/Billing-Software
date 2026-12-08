/**
 * Delhi November 2026: write each flight's equipment name as it appears in
 * DEL_NOV_EQP_DATA_2026.xls. Existing lines are renamed in place.
 * Nothing is inserted or removed, so the equipment count on a flight stays the same.
 *
 *   node scripts/reseed-del-nov-2026-equipment-names.mjs
 *   node scripts/reseed-del-nov-2026-equipment-names.mjs --apply
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { MongoClient } from 'mongodb';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const { toBillingTrackableFullName } = await import(
  '../../m-platform/server/common/billing-trackable-equipment-name.ts'
);

const WORKBOOK = path.resolve(
  process.argv.find((a) => !a.startsWith('-') && a.toLowerCase().endsWith('.xls')) ||
    'C:/Users/shyam/OneDrive/Desktop/fris/BWMS/apps/api/data/NOVEMBER_FHR_DATA/DEL_NOV_EQP_DATA_2026.xls',
);
const APPLY = process.argv.includes('--apply');

function readMongoUri() {
  const envPath = path.resolve(process.cwd(), '.env');
  const text = fs.readFileSync(envPath, 'utf8');
  const line = text.split(/\r?\n/).find((row) => row.startsWith('MONGO_URI='));
  if (!line) throw new Error('MONGO_URI missing from api/.env');
  return line.slice('MONGO_URI='.length).trim();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function padTime(raw) {
  const m = String(raw ?? '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return '';
  return `${pad2(m[1])}:${m[2]}`;
}

function ymdFromParts(day, month, year) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function ymd(raw) {
  const s = String(raw ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (m) return ymdFromParts(m[1], m[2], m[3]);
  return '';
}

function partsFromExcelSerial(n) {
  const utc = new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86400000));
  const fraction = n - Math.floor(n);
  const minutes = Math.round(fraction * 1440);
  const hh = Math.floor(minutes / 60) % 24;
  const mi = minutes % 60;
  return {
    date: ymdFromParts(utc.getUTCDate(), utc.getUTCMonth() + 1, utc.getUTCFullYear()),
    time: `${pad2(hh)}:${pad2(mi)}`,
  };
}

function splitDateTime(raw) {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return {
      date: ymdFromParts(raw.getDate(), raw.getMonth() + 1, raw.getFullYear()),
      time: `${pad2(raw.getHours())}:${pad2(raw.getMinutes())}`,
    };
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return partsFromExcelSerial(raw);
  const s = String(raw ?? '').trim();
  if (!s) return { date: '', time: '' };
  const m = s.match(
    /^(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?/,
  );
  if (m) return { date: ymd(m[1]), time: padTime(m[2] || '') };
  return { date: ymd(s), time: padTime(s) };
}

function windowKey(fromDate, fromTime, toDate, toTime) {
  const from = splitDateTime(
    fromTime && !String(fromDate ?? '').includes(':')
      ? `${fromDate} ${fromTime}`
      : fromDate,
  );
  const to = splitDateTime(
    toTime && !String(toDate ?? '').includes(':')
      ? `${toDate} ${toTime}`
      : toDate,
  );
  if (fromTime) from.time = padTime(fromTime) || from.time;
  if (toTime) to.time = padTime(toTime) || to.time;
  if (!from.date && !from.time && !to.date && !to.time) return '';
  return [from.date, from.time, to.date, to.time].join('|');
}

function family(name) {
  const text = String(name ?? '').trim().toLowerCase();
  const compact = text.replace(/[^a-z0-9]+/g, '');
  if (!compact) return '';
  if (compact.includes('groundpower') || compact.startsWith('gpu') || /\bgpu\b/.test(text)) {
    return 'gpu';
  }
  if (compact.includes('aircondition') || compact.startsWith('acu')) return 'acu';
  if (compact === 'wc' || compact === 'wcbme' || compact.includes('watercart')) return 'wc';
  return compact.replace(/bme/g, '');
}

function hasBme(name) {
  return /bme/i.test(String(name ?? ''));
}

function loadWorkbook(filePath) {
  const wb = XLSX.readFile(filePath, { cellDates: false, raw: true });
  const sheet = wb.Sheets.Sheet1 || wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  const bySerial = new Map();
  for (const row of rows) {
    const serial = Number(row['Serial Number']);
    const equipmentNo = String(row['Equipment No'] ?? '').trim();
    if (!Number.isFinite(serial) || serial <= 0 || !equipmentNo) continue;
    const from = splitDateTime(row['From Date']);
    const to = splitDateTime(row['To date'] ?? row['To Date']);
    const line = {
      name: equipmentNo,
      family: family(equipmentNo),
      window: [from.date, from.time, to.date, to.time].join('|'),
      serial,
    };
    if (!bySerial.has(serial)) bySerial.set(serial, []);
    bySerial.get(serial).push(line);
  }
  return bySerial;
}

function alignInPlace(existing, excelLines) {
  const lines = existing.map((item) =>
    item && typeof item === 'object' ? { ...item } : item,
  );
  const used = new Set();
  const renames = [];
  const unmatchedExcel = [];

  const take = (excel, index) => {
    const current = String(lines[index].equipment_name ?? '').trim();
    used.add(index);
    if (current !== excel.name) {
      lines[index].equipment_name = excel.name;
      renames.push({
        oldName: current,
        newName: excel.name,
        window: excel.window,
        family: excel.family,
      });
    }
    return true;
  };

  const find = (predicate) => {
    for (let i = 0; i < lines.length; i += 1) {
      if (used.has(i) || !lines[i] || typeof lines[i] !== 'object') continue;
      if (predicate(lines[i], i)) return i;
    }
    return -1;
  };

  for (const excel of excelLines) {
    const exact = find((line) => {
      const key = windowKey(line.from_date, line.from_time, line.to_date, line.to_time);
      return key && key === excel.window && family(line.equipment_name) === excel.family;
    });
    if (exact >= 0) {
      take(excel, exact);
      continue;
    }
    unmatchedExcel.push(excel);
  }

  const byFamily = new Map();
  for (const excel of unmatchedExcel) {
    if (!byFamily.has(excel.family)) byFamily.set(excel.family, []);
    byFamily.get(excel.family).push(excel);
  }
  const still = [];
  for (const [fam, rows] of byFamily) {
    const indexes = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (used.has(i) || !lines[i] || typeof lines[i] !== 'object') continue;
      if (family(lines[i].equipment_name) === fam) indexes.push(i);
    }
    const sameWrittenName = new Set(rows.map((row) => row.name)).size === 1;
    if (sameWrittenName && indexes.length === rows.length && rows.length > 0) {
      rows.forEach((excel, n) => take(excel, indexes[n]));
    } else {
      still.push(...rows);
    }
  }

  const waiting = [];
  const excelByWindow = new Map();
  for (const excel of still) {
    if (!excelByWindow.has(excel.window)) excelByWindow.set(excel.window, []);
    excelByWindow.get(excel.window).push(excel);
  }
  for (const [key, rows] of excelByWindow) {
    if (!key || key === '|||') {
      waiting.push(...rows);
      continue;
    }
    const indexes = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (used.has(i) || !lines[i] || typeof lines[i] !== 'object') continue;
      const lineKey = windowKey(lines[i].from_date, lines[i].from_time, lines[i].to_date, lines[i].to_time);
      if (lineKey === key) indexes.push(i);
    }
    if (indexes.length === 1 && rows.length === 1) {
      take(rows[0], indexes[0]);
    } else {
      waiting.push(...rows);
    }
  }

  const staffCodes = new Set(['bc', 'uh', 'wbc', 'wbcf']);
  const rest = [];
  const restByWindow = new Map();
  for (const excel of waiting) {
    if (staffCodes.has(excel.name.toLowerCase().replace(/[^a-z0-9]+/g, ''))) {
      rest.push(excel);
      continue;
    }
    if (!restByWindow.has(excel.window)) restByWindow.set(excel.window, []);
    restByWindow.get(excel.window).push(excel);
  }
  for (const [key, rows] of restByWindow) {
    if (!key || key === '|||') {
      rest.push(...rows);
      continue;
    }
    const indexes = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (used.has(i) || !lines[i] || typeof lines[i] !== 'object') continue;
      const lineKey = windowKey(lines[i].from_date, lines[i].from_time, lines[i].to_date, lines[i].to_time);
      if (lineKey === key) indexes.push(i);
    }
    const groups = new Map();
    for (const excel of rows) {
      const written = toBillingTrackableFullName(excel.name) || excel.name;
      if (!groups.has(written)) groups.set(written, []);
      groups.get(written).push(excel);
    }
    const takenIndexes = new Set();
    for (const [written, group] of groups) {
      const hits = indexes.filter((index) => {
        if (takenIndexes.has(index)) return false;
        const current = String(lines[index].equipment_name ?? '').trim();
        return current === written || current === group[0].name;
      });
      if (hits.length !== group.length) {
        rest.push(...group);
        continue;
      }
      group.forEach((excel, n) => {
        takenIndexes.add(hits[n]);
        take(excel, hits[n]);
      });
    }
  }

  const isBelt = (name) => {
    const compact = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    return (
      compact === 'bfl' ||
      compact === 'cbl' ||
      compact === 'conveyorbelt' ||
      compact.includes('baggagefreightloader') ||
      compact.includes('conveyorbeltloader')
    );
  };
  const beltLeft = [];
  const beltByWindow = new Map();
  for (const excel of rest) {
    if (!isBelt(excel.name) || !excel.window || excel.window === '|||') {
      beltLeft.push(excel);
      continue;
    }
    if (!beltByWindow.has(excel.window)) beltByWindow.set(excel.window, []);
    beltByWindow.get(excel.window).push(excel);
  }
  for (const [key, rows] of beltByWindow) {
    const indexes = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (used.has(i) || !lines[i] || typeof lines[i] !== 'object') continue;
      const lineKey = windowKey(lines[i].from_date, lines[i].from_time, lines[i].to_date, lines[i].to_time);
      if (lineKey === key && isBelt(lines[i].equipment_name)) indexes.push(i);
    }
    if (indexes.length === rows.length && rows.every((row) => isBelt(row.name))) {
      rows.forEach((excel, n) => take(excel, indexes[n]));
    } else {
      beltLeft.push(...rows);
    }
  }

  return { lines, renames, unmatchedExcel: beltLeft };
}

async function main() {
  if (!fs.existsSync(WORKBOOK)) throw new Error(`Workbook not found: ${WORKBOOK}`);
  const bySerial = loadWorkbook(WORKBOOK);
  const serials = [...bySerial.keys()];
  const client = new MongoClient(readMongoUri());
  await client.connect();
  const db = client.db('test');
  const summary = {
    workbook: WORKBOOK,
    apply: APPLY,
    serials: serials.length,
    excelLines: serials.reduce((n, s) => n + bySerial.get(s).length, 0),
    flightsFound: 0,
    flightsMissing: 0,
    linesBefore: 0,
    linesAfter: 0,
    renamed: 0,
    bmeWritten: 0,
    unmatchedExcel: 0,
    countChanged: 0,
    prepUpdated: 0,
    pairs: {},
    unmatchedNames: {},
  };

  try {
    for (let offset = 0; offset < serials.length; offset += 400) {
      const chunk = serials.slice(offset, offset + 400);
      const docs = await db
        .collection('fhr_collection')
        .find({
          SerialNo: { $in: chunk },
          $or: [{ stationCode: 'DEL' }, { stationCode: 'del' }, { stationCode: { $exists: false } }],
        })
        .project({ SerialNo: 1, stationCode: 1, equipmentDetails: 1 })
        .toArray();
      const found = new Set(docs.map((doc) => Number(doc.SerialNo)));
      for (const serial of chunk) if (!found.has(serial)) summary.flightsMissing += 1;

      for (const doc of docs) {
        if (doc.stationCode && String(doc.stationCode).toUpperCase() !== 'DEL') continue;
        const serial = Number(doc.SerialNo);
        const excelLines = bySerial.get(serial) || [];
        const existing = Array.isArray(doc.equipmentDetails) ? doc.equipmentDetails : [];
        summary.flightsFound += 1;
        summary.linesBefore += existing.length;
        const aligned = alignInPlace(existing, excelLines);
        summary.linesAfter += aligned.lines.length;
        if (aligned.lines.length !== existing.length) summary.countChanged += 1;
        summary.renamed += aligned.renames.length;
        summary.unmatchedExcel += aligned.unmatchedExcel.length;
        for (const row of aligned.unmatchedExcel) {
          summary.unmatchedNames[row.name] = (summary.unmatchedNames[row.name] || 0) + 1;
        }
        for (const rename of aligned.renames) {
          if (hasBme(rename.newName) && !hasBme(rename.oldName)) summary.bmeWritten += 1;
          const pair = `${rename.oldName} => ${rename.newName}`;
          summary.pairs[pair] = (summary.pairs[pair] || 0) + 1;
        }
        if (!APPLY || aligned.renames.length === 0) continue;
        await db.collection('fhr_collection').updateOne(
          { _id: doc._id },
          { $set: { equipmentDetails: aligned.lines } },
        );
        summary.prepUpdated += await renamePreparation(db, serial, aligned.renames);
      }
    }
  } finally {
    await client.close();
  }

  const topPairs = Object.entries(summary.pairs)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([pair, count]) => ({ pair, count }));
  const topUnmatched = Object.entries(summary.unmatchedNames)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([name, count]) => ({ name, count }));
  const { pairs, unmatchedNames, ...rest } = summary;
  console.log(JSON.stringify({ ...rest, topPairs, topUnmatched }, null, 2));
  if (summary.countChanged > 0) process.exitCode = 1;
}

async function renamePreparation(db, serial, renames) {
  const serialText = String(serial);
  const rows = await db
    .collection('billing')
    .find({
      docType: 'preparation_record',
      stationCode: 'DEL',
      $or: [{ 'sourceRef.serialNo': serialText }, { 'sourceRef.serialNo': serial }],
    })
    .project({ operationalSnapshot: 1 })
    .toArray();
  let updated = 0;
  const used = new Set();
  for (const rename of renames) {
    const index = rows.findIndex((row, i) => {
      if (used.has(i)) return false;
      const snap = row.operationalSnapshot || {};
      const key = windowKey(snap.from_date, snap.from_time, snap.to_date, snap.to_time);
      const name = String(snap.equipment_name || snap.equipment || '').trim();
      if (key && rename.window && key !== rename.window) return false;
      return name === rename.oldName || family(name) === rename.family;
    });
    if (index < 0) continue;
    used.add(index);
    const snap = { ...(rows[index].operationalSnapshot || {}) };
    const oldName = String(snap.equipment_name || snap.equipment || '').trim();
    snap.equipment_name = rename.newName;
    if (!snap.equipment || snap.equipment === oldName || snap.equipment === rename.oldName) {
      snap.equipment = rename.newName;
    }
    if (snap.adsParticular === oldName || snap.adsParticular === rename.oldName) {
      snap.adsParticular = rename.newName;
    }
    await db.collection('billing').updateOne(
      { _id: rows[index]._id },
      { $set: { operationalSnapshot: snap } },
    );
    updated += 1;
  }
  return updated;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
