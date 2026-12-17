/**
 * Import comprehensive BHS aircraft prices from the station price-card workbooks.
 *
 * Uses the date band that covers 16 Dec 2026. One row per aircraft.
 * Airlines with more than one comprehensive price for the same aircraft are skipped.
 * When a "New" sheet exists, older sheets for that airline are ignored.
 *
 *   node import-station-bhs-price-cards.mjs
 *   node import-station-bhs-price-cards.mjs --apply
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(
  'C:/Users/shyam/Desktop/Billing/Billing-Software/api/package.json',
);
const { MongoClient } = require('mongodb');
const ExcelJS = require('exceljs');

const AS_OF = '2026-12-16';
const ROOT = 'C:/Users/shyam/OneDrive/Desktop/Billing/Price Cards';
const APPLY = process.argv.includes('--apply');

const FILES = [
  ['Price Chart-Trivendrum.xlsx', 'TRV'],
  ['Price Card_Trichy.xlsx', 'TRZ'],
  ['Price Card_Konkan.xlsx', 'GOI'],
  ['Price Card_Imphal.xlsx', 'IMF'],
  ['Price Card_Format Mohali (1).xlsx', 'IXC'],
  ['Price Card_Chennai..xlsx', 'MAA'],
  ['Price Card_ Hyderabad (1).xlsx', 'HYD'],
  ['Price Card_ Agartala.xlsx', 'IXA'],
  ['Price Card Coimbatore..xlsx', 'CJB'],
];

const CODE_ALIAS = {
  AKASA: 'QP',
  QP: 'QP',
  AIX: 'IX',
  'AIR ASIA': 'I5',
  AIRASIA: 'I5',
  FITS: 'FITS',
  AK: 'AK',
};

const DOMESTIC_CODES = new Set(['6E', 'SG', 'QP', 'IX', 'I5', 'UK', 'G8', 'AI', '9I']);

const SKIP_SHEET = /check\s*list|check\s*point|^list$|uld|bme\s*rate|aeroprime/i;
const EQUIPMENT =
  /wch|wheelchair|gpu|acu|asu|ambul|push\s*back|pushback|tow(?:ing|bar)?|toilet|water\s*(service|uplift)|pax\s*step|passenger\s*step|headset|coach|manpower|umnr|unaccompanied|deport|dcs|stationer|cooling|disinfect|uld|load\s*control|terminal\s*handling|ramp\s*handling|station\s*management|cargo\s*supervision|deep\s*clean|cabin|lounge|stretcher|\bpb\b|\bpsl\b|\bpst\b|\bptw\b|\bgpu\b|steps|towing|additional\s*staff|crew\b/i;
const NOT_COMPREHENSIVE =
  /transit|technical|\btrns\b|ramp handling|terminal handling|load control/i;

function pad(n) {
  return String(n).padStart(2, '0');
}

function ymdFromDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function cellRaw(value) {
  if (value == null) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    if (value.result != null) return cellRaw(value.result);
    if (Array.isArray(value.richText)) return value.richText.map((p) => p.text ?? '').join('');
    if (value.text != null) return String(value.text);
    if (Array.isArray(value.hyperlink) || value.hyperlink) return value.text ?? '';
  }
  return value;
}

function cellText(value) {
  const raw = cellRaw(value);
  if (raw == null) return '';
  if (raw instanceof Date) return ymdFromDate(raw);
  return String(raw).replace(/\s+/g, ' ').trim();
}

function asYmd(value) {
  const raw = cellRaw(value);
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return ymdFromDate(raw);
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    const utc = new Date(Date.UTC(1899, 11, 30) + raw * 86400000);
    return utc.toISOString().slice(0, 10);
  }
  const text = String(raw ?? '').trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return null;
}

function asPrice(value) {
  const raw = cellRaw(value);
  let n = null;
  if (typeof raw === 'number' && Number.isFinite(raw)) n = raw;
  else {
    const text = String(raw ?? '').replace(/,/g, '').trim();
    if (!text || /[a-z%]/i.test(text)) return null;
    n = Number(text);
  }
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

function prettyAircraft(token) {
  let name = String(token ?? '').toUpperCase().replace(/\s+/g, '');
  name = name.replace(/^A(\d{3})-?(\d{3})$/, 'A$1-$2');
  name = name.replace(/^B(7\d{2})-?MAX-?(\d*)$/, (_, fam, n) => `B${fam}-MAX${n}`);
  name = name.replace(/^B777-?(\d{3})$/, 'B777-$1');
  name = name.replace(/^B787-?(\d{3})$/, 'B787-$1');
  name = name.replace(/^A350-?(\d{3})$/, 'A350-$1');
  name = name.replace(/^A330-?(\d{3})$/, 'A330-$1');
  return name;
}

function normAircraft(value) {
  return prettyAircraft(value).replace(/[^A-Z0-9]/g, '');
}

function splitAircraft(label) {
  let text = String(label ?? '').replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ');
  text = text.replace(/\b(CEO|NEO|PAX|PASSENGER|FREIGHTER|RAMP|TERMINAL|HANDLING|CHARGES|AIRCRAFT|CONVERTED)\b/gi, ' ');
  const parts = text.split(/[,/]| & |&|\band\b/i).map((part) => part.trim()).filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const part of parts) {
    const compact = part.replace(/\s+/g, '').toUpperCase();
    const match = compact.match(
      /^(A\d{3}F?(?:-?\d{3})?|B7\d{2}F?(?:-?MAX-?\d+)?|B777F?(?:-?\d{3})?|B787F?(?:-?\d{3})?|B747F?(?:-?\d{3})?|A350F?(?:-?\d{3})?|A330F?(?:-?\d{3})?|ATR-?\d+|Q-?400|B789)/,
    );
    if (!match) continue;
    const name = prettyAircraft(match[1]);
    const key = normAircraft(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function baseKey(sheetName) {
  return String(sheetName)
    .trim()
    .replace(/-TV$/i, '')
    .replace(/-IC$/i, '')
    .replace(/[\s_-]*(new|old)$/i, '')
    .replace(/[\s_-]+/g, ' ')
    .trim()
    .toUpperCase();
}

function isNewSheet(sheetName) {
  return /(?:^|[\s_-])new$/i.test(sheetName) || /new$/i.test(sheetName);
}

function forwardFill(values) {
  const out = [];
  let last = '';
  for (const value of values) {
    const text = cellText(value);
    if (text) last = text;
    out.push(last);
  }
  return out;
}

function isBandLabel(text) {
  const stripped = String(text ?? '').replace(
    /A\s*\d{3}\s*F?(?:\s*-\s*\d{3})?|B\s*7\d{2}\s*F?(?:\s*-?\s*MAX\s*-?\s*\d+)?|B777\s*F?|B787\s*F?|B747\s*F?|B789|A350\s*F?(?:\s*-\s*\d{3})?|A330\s*F?(?:\s*-\s*\d{3})?|ATR\s*-?\s*\d+|Q\s*-?\s*400/gi,
    ' ',
  );
  return /weekly|per\s*month|flight\s*per\s*month|and\s*above|above\s*\d|\d+\s*[-–]\s*\d+/i.test(stripped);
}

function categoryFor(blob, aircraftName) {
  const text = String(blob ?? '');
  const cargo = /cargo|freighter/i.test(text) || /F$/i.test(String(aircraftName ?? ''));
  const intl = /international|\bint\b|\bintl\b|\binlt\b/i.test(text);
  const dom = /domestic|\bdom\b/i.test(text);
  if (cargo && dom && !intl) return 'DomCargo';
  if (cargo) return 'IntCargo';
  if (intl) return 'Int';
  if (dom) return 'Dom';
  return '';
}

function sheetCurrency(rows) {
  const blob = rows.slice(0, 25).flat().map((value) => cellText(value)).join(' ');
  return /\bUSD\b/i.test(blob) ? 'USD' : 'INR';
}

function airlineNameFrom(rows) {
  for (const row of rows.slice(0, 4)) {
    for (const value of row) {
      const text = cellText(value);
      if (!text || text.length < 3) continue;
      if (/name of airline|location|validity|from|to|remarks|starting date/i.test(text)) continue;
      if (/^[A-Z0-9]{1,4}$/.test(text)) continue;
      return text;
    }
  }
  return '';
}

function parseSheet(worksheet) {
  const rowCount = Math.min(worksheet.rowCount || 40, 80);
  const colCount = Math.min(worksheet.columnCount || 20, 40);
  const rows = [];
  for (let r = 1; r <= rowCount; r += 1) {
    const row = worksheet.getRow(r);
    const values = [];
    for (let c = 1; c <= colCount; c += 1) values.push(row.getCell(c).value);
    rows.push(values);
  }

  let headerIndex = -1;
  for (let i = 0; i < Math.min(rows.length, 12); i += 1) {
    const label = cellText(rows[i][0]);
    if (/^(from|starting date)$/i.test(label)) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex < 0) return { skip: 'no price table' };

  const header = rows[headerIndex].map((value) => cellText(value));
  const section = forwardFill(rows[headerIndex - 1] ?? []);
  const sector = forwardFill(rows[headerIndex - 2] ?? []);
  const currency = sheetCurrency(rows);
  const airlineName = airlineNameFrom(rows);

  const handlingCol = header.findIndex((text) => /type of handling/i.test(text));
  const periods = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const lead = cellText(rows[i][0]);
    if (/^s\.?\s*no|^clause/i.test(lead)) break;
    const from = asYmd(rows[i][0]);
    const to = asYmd(rows[i][1]);
    if (!from || !to) continue;
    const handling = handlingCol >= 0 ? cellText(rows[i][handlingCol]) : '';
    if (/transit|technical/i.test(handling)) continue;
    const prices = [];
    for (let c = 3; c < colCount; c += 1) prices[c] = asPrice(rows[i][c]);
    periods.push({ from, to, prices });
  }

  const columns = [];
  for (let c = 3; c < colCount; c += 1) {
    const title = header[c] || '';
    if (!title) continue;
    const sec = section[c] || '';
    const sec2 = sector[c] || '';
    const blob = `${sec2} ${sec} ${title}`;
    const aircraft = splitAircraft(title).length ? splitAircraft(title) : splitAircraft(sec);
    const equipment = EQUIPMENT.test(`${sec} ${title}`);
    const band = isBandLabel(title) || isBandLabel(sec);
    const otherHandling = NOT_COMPREHENSIVE.test(`${sec} ${title}`);
    const comprehensive =
      /comprehensive|turnaround|turn around|\btrnd\b|basic handling/i.test(blob) && !otherHandling;
    columns.push({
      c,
      title,
      section: sec,
      sector: sec2,
      aircraft,
      equipment,
      band,
      otherHandling,
      comprehensive,
      category: categoryFor(blob, aircraft[0] ?? ''),
    });
  }

  const compAircraft = columns.filter((col) => col.comprehensive && col.aircraft.length && !col.equipment);
  const compBands = columns.filter((col) => col.comprehensive && col.band && !col.aircraft.length);
  const plainAircraft = columns.filter(
    (col) => col.aircraft.length && !col.equipment && !col.otherHandling && !col.band,
  );
  const rampCols = columns.filter((col) => col.otherHandling && !col.equipment);

  let chosen = [];
  let pause = '';
  if (compAircraft.length) chosen = compAircraft;
  else if (compBands.length) pause = 'comprehensive price is split by flight count';
  else if (plainAircraft.length) chosen = plainAircraft;
  else if (rampCols.length) pause = 'only ramp, terminal, or load-control prices';
  else pause = 'no comprehensive aircraft price';

  if (!pause && chosen.length === 0) pause = 'no comprehensive aircraft price';

  const picked = [];
  if (!pause) {
    for (const col of chosen) {
      const hits = periods
        .filter((period) => period.from <= AS_OF && period.to >= AS_OF && period.prices[col.c] != null)
        .sort((a, b) => (a.from < b.from ? 1 : a.from > b.from ? -1 : 0));
      if (!hits.length) continue;
      const hit = hits[0];
      picked.push({
        title: col.title,
        aircraft: col.aircraft,
        category: col.category,
        price: hit.prices[col.c],
        from: hit.from,
        to: hit.to,
      });
    }
    if (!picked.length) pause = `no price in the band covering ${AS_OF}`;
  }

  const targets = [];
  if (!pause) {
    const seen = new Map();
    for (const col of picked) {
      for (const aircraft of col.aircraft) {
        const key = `${normAircraft(aircraft)}|${col.category}`;
        const prev = seen.get(key);
        if (prev && prev.price !== col.price) {
          pause = `more than one price for ${aircraft}${col.category ? ` (${col.category})` : ''}`;
          break;
        }
        if (!prev) {
          seen.set(key, col);
          targets.push({
            aircraftType: aircraft,
            category: col.category,
            price: col.price,
            validFrom: col.from,
            validTo: col.to,
          });
        }
      }
      if (pause) break;
    }
  }

  return {
    airlineName,
    currency,
    pause,
    targets: pause ? [] : targets,
    columns: columns.map((col) => col.title).filter(Boolean),
  };
}

function loadEnv() {
  const envPath = 'C:/Users/shyam/Desktop/Billing/Billing-Software/api/.env';
  const text = fs.readFileSync(envPath, 'utf8');
  const line = text.split(/\r?\n/).find((row) => row.startsWith('MONGO_URI='));
  if (!line) throw new Error('MONGO_URI missing');
  return line.slice('MONGO_URI='.length).trim();
}

async function readWorkbook(fileName) {
  const full = path.join(ROOT, fileName);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(full);
  return workbook;
}

function selectSheets(workbook) {
  const sheets = workbook.worksheets.filter((sheet) => !SKIP_SHEET.test(sheet.name));
  const groups = new Map();
  for (const sheet of sheets) {
    const key = baseKey(sheet.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sheet);
  }
  const chosen = [];
  const ignored = [];
  for (const [key, group] of groups) {
    const newer = group.filter((sheet) => isNewSheet(sheet.name));
    const keep = newer.length ? newer : group;
    for (const sheet of group) {
      if (keep.includes(sheet)) chosen.push({ key, sheet });
      else ignored.push(`${sheet.name} (using ${keep.map((item) => item.name).join(', ')})`);
    }
  }
  return { chosen, ignored };
}

function resolveCode(base, airlineName, customers) {
  const alias = CODE_ALIAS[base] || (base.length <= 4 ? base.replace(/\s+/g, '') : '');
  const name = String(airlineName ?? '').trim().toLowerCase();
  const byCode = customers.find((row) => row.customerCode === alias);
  if (byCode) return byCode.customerCode;
  if (name.length >= 4) {
    const byName = customers.find((row) => {
      const stored = String(row.name ?? '').trim().toLowerCase();
      return stored && (stored.includes(name) || name.includes(stored));
    });
    if (byName) return byName.customerCode;
  }
  return alias;
}

function docYmd(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function coversToday(card) {
  const from = docYmd(card.validFrom);
  const to = docYmd(card.validTo);
  return Boolean(from && to && from <= AS_OF && to >= AS_OF);
}

function defaultCategory(code, existing) {
  const cats = [...new Set(existing.map((row) => row.category).filter(Boolean))];
  if (cats.length === 1) return cats[0];
  return DOMESTIC_CODES.has(code) ? 'Dom' : 'Int';
}

async function main() {
  const uri = loadEnv();
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db('test');
  const billing = db.collection('billing');

  const report = [];
  let updated = 0;
  let inserted = 0;
  let deactivated = 0;
  let customersAdded = 0;

  for (const [fileName, stationCode] of FILES) {
    let workbook;
    try {
      workbook = await readWorkbook(fileName);
    } catch (error) {
      report.push({ stationCode, fileName, error: error.message });
      continue;
    }

    const customers = await billing
      .find({ docType: 'customer', stationCode })
      .project({ customerCode: 1, name: 1, currencyCode: 1, priceCardHandlingTypes: 1 })
      .toArray();
    const cards = await billing
      .find({
        docType: 'price_card_airline',
        stationCode,
        handlingType: 'BHS',
        active: true,
      })
      .toArray();

    const { chosen, ignored } = selectSheets(workbook);
    const stationReport = { stationCode, fileName, ignored, airlines: [] };

    for (const { key, sheet } of chosen) {
      const parsed = parseSheet(sheet);
      if (parsed.skip) parsed.pause = parsed.skip;
      const customerCode = resolveCode(key, parsed.airlineName, customers);
      const existing = cards.filter((row) => row.customerCode === customerCode);
      const entry = {
        sheet: sheet.name,
        customerCode: customerCode || key,
        airlineName: parsed.airlineName || customers.find((row) => row.customerCode === customerCode)?.name || key,
        currency: parsed.currency,
        pause: parsed.pause,
        targets: parsed.targets,
        actions: [],
      };

      if (parsed.pause || !customerCode) {
        if (!customerCode) entry.pause = entry.pause || 'could not match an airline code';
        stationReport.airlines.push(entry);
        continue;
      }

      const categoryFallback = defaultCategory(customerCode, existing);
      const planned = parsed.targets.map((target) => ({
        ...target,
        category: target.category || categoryFallback,
      }));

      const duplicate = new Map();
      let blocked = '';
      for (const row of planned) {
        const id = `${normAircraft(row.aircraftType)}|${row.category}`;
        const prev = duplicate.get(id);
        if (prev && prev.price !== row.price) {
          blocked = `more than one price for ${row.aircraftType} ${row.category}`;
          break;
        }
        duplicate.set(id, row);
      }
      if (blocked) {
        entry.pause = blocked;
        entry.targets = planned;
        stationReport.airlines.push(entry);
        continue;
      }

      const wanted = [...duplicate.values()];
      const wantedNorms = new Set(wanted.map((row) => normAircraft(row.aircraftType)));

      for (const row of wanted) {
        const same = existing.filter(
          (card) =>
            normAircraft(card.aircraftType) === normAircraft(row.aircraftType) &&
            card.category === row.category,
        );
        const current = same
          .filter((card) => coversToday(card))
          .sort((a, b) => (docYmd(a.validFrom) < docYmd(b.validFrom) ? 1 : -1));
        const card = current[0];
        if (card) {
          const samePrice = Number(card.price) === row.price;
          const sameDates = docYmd(card.validFrom) === row.validFrom && docYmd(card.validTo) === row.validTo;
          if (!samePrice || !sameDates) {
            entry.actions.push({
              op: 'update',
              id: String(card._id),
              aircraftType: card.aircraftType,
              category: card.category,
              fromPrice: card.price ?? null,
              price: row.price,
              validFrom: row.validFrom,
              validTo: row.validTo,
              previousFrom: card.validFrom,
              previousTo: card.validTo,
            });
          }
        } else {
          entry.actions.push({
            op: 'insert',
            aircraftType: row.aircraftType,
            category: row.category,
            price: row.price,
            validFrom: row.validFrom,
            validTo: row.validTo,
            currency: customers.find((item) => item.customerCode === customerCode)?.currencyCode || parsed.currency,
          });
        }
      }

      for (const card of existing) {
        const parts = splitAircraft(card.aircraftType);
        if (parts.length < 2) continue;
        const partNorms = parts.map(normAircraft);
        if (!partNorms.every((norm) => wantedNorms.has(norm))) continue;
        if (wantedNorms.has(normAircraft(card.aircraftType))) continue;
        entry.actions.push({
          op: 'deactivate-group',
          id: String(card._id),
          aircraftType: card.aircraftType,
          category: card.category,
        });
      }

      stationReport.airlines.push(entry);

      if (!APPLY) continue;

      const customer = customers.find((row) => row.customerCode === customerCode);
      if (!customer) {
        await billing.insertOne({
          docType: 'customer',
          customerCode,
          name: entry.airlineName,
          currencyCode: parsed.currency,
          stationCode,
          blocked: false,
          priceCardHandlingTypes: ['BHS', 'ADS'],
          showPanOnInvoice: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        customers.push({ customerCode, name: entry.airlineName, currencyCode: parsed.currency });
        customersAdded += 1;
      } else {
        const types = new Set(customer.priceCardHandlingTypes ?? []);
        if (!types.has('BHS') || !types.has('ADS')) {
          types.add('BHS');
          types.add('ADS');
          await billing.updateOne(
            { _id: customer._id },
            { $set: { priceCardHandlingTypes: [...types], updatedAt: new Date() } },
          );
        }
      }

      for (const action of entry.actions) {
        const from = new Date(`${action.validFrom}T00:00:00.000Z`);
        const to = new Date(`${action.validTo}T00:00:00.000Z`);
        if (action.op === 'update') {
          const card = existing.find((row) => String(row._id) === action.id);
          await billing.updateOne(
            { _id: card._id },
            {
              $set: {
                price: action.price,
                validFrom: from,
                validTo: to,
                airlineName: entry.airlineName || card.airlineName,
                updatedAt: new Date(),
              },
            },
          );
          const twin = await billing.findOne({
            docType: 'price_card_airline',
            stationCode,
            handlingType: 'ADS',
            customerCode,
            aircraftType: card.aircraftType,
            category: card.category,
            validFrom: card.validFrom,
            validTo: card.validTo,
          });
          if (twin) {
            await billing.updateOne(
              { _id: twin._id },
              {
                $set: {
                  validFrom: from,
                  validTo: to,
                  airlineName: entry.airlineName || twin.airlineName,
                  active: true,
                  updatedAt: new Date(),
                },
              },
            );
          }
          updated += 1;
        } else if (action.op === 'insert') {
          const now = new Date();
          await billing.insertOne({
            docType: 'price_card_airline',
            handlingType: 'BHS',
            customerCode,
            airlineName: entry.airlineName,
            aircraftType: action.aircraftType,
            category: action.category,
            price: action.price,
            currencyCode: action.currency || parsed.currency,
            validFrom: from,
            validTo: to,
            flightOperation: 'scheduled',
            active: true,
            openEnded: false,
            incrementalFlightsActive: false,
            stationCode,
            remarks: 'Imported from station price card',
            createdAt: now,
            updatedAt: now,
          });
          await billing.insertOne({
            docType: 'price_card_airline',
            handlingType: 'ADS',
            customerCode,
            airlineName: entry.airlineName,
            aircraftType: action.aircraftType,
            category: action.category,
            validFrom: from,
            validTo: to,
            active: true,
            stationCode,
            createdAt: now,
            updatedAt: now,
          });
          inserted += 1;
        } else if (action.op === 'deactivate-group') {
          const card = existing.find((row) => String(row._id) === action.id);
          await billing.updateOne(
            { _id: card._id },
            { $set: { active: false, updatedAt: new Date() } },
          );
          await billing.updateMany(
            {
              docType: 'price_card_airline',
              stationCode,
              handlingType: 'ADS',
              customerCode,
              aircraftType: card.aircraftType,
              category: card.category,
              validFrom: card.validFrom,
              validTo: card.validTo,
              active: true,
            },
            { $set: { active: false, updatedAt: new Date() } },
          );
          deactivated += 1;
        }
      }
    }

    report.push(stationReport);
  }

  const out = 'C:/Users/shyam/Desktop/Billing/Billing-Software/_price_card_import_report.json';
  fs.writeFileSync(out, JSON.stringify({ apply: APPLY, updated, inserted, deactivated, customersAdded, report }, null, 2));
  console.log(JSON.stringify({ apply: APPLY, updated, inserted, deactivated, customersAdded, out }, null, 2));
  await client.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
