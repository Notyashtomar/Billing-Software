/**
 * Fill Delhi ADS equipment rules for airlines 21–30 from
 * Additional Services Controler_SGHA_Ashu (2).xlsx.
 *
 * Units are the equipment-master options. A unit the sheet uses and the
 * master does not yet list is added to that equipment first.
 * Prices already on the contract are kept when the equipment matches.
 * Blank FOC is Always bill. United LD11 (Mode Basis) and United PAJ/PMA
 * (Maximum staking) are left out.
 *
 * Usage (from api/): node scripts/seed-del-ads-ashu-21-30.mjs [--apply]
 */
import { createRequire } from 'node:module';
import { loadMongoUri } from '../../m-billing/server/scripts/lib/seed-catalog-from-price-card.mjs';

const require = createRequire(new URL('../package.json', import.meta.url));
const ExcelJS = require('exceljs');
const { MongoClient } = require('mongodb');

const FILE =
  'C:/Users/shyam/OneDrive/Desktop/Billing/DEL/Additional Services Controler_SGHA_Ashu (2).xlsx';
const APPLY = process.argv.includes('--apply');

const AIRLINES = {
  'THAI AIRWAYS INTERNATIONAL PUBLIC COMPANY LIMITED': { code: 'TG', contract: 'TG-DEL-SGHA' },
  'Uzbekistan Airways': { code: 'HY', contract: 'HY-DEL-SGHA' },
  'VIRGIN ATLANTIC AIRWAYS LIMITED': { code: 'VS', contract: 'VS-DEL-SGHA' },
  'UNITED AIRLINES INC': { code: 'UA', contract: 'UA-DEL-SGHA' },
  'VIETJET AVIATION JOINT STOCK COMPANY': { code: 'VJ', contract: 'VJ-DEL-SGHA' },
  'AIRASIA X BERHAD': { code: 'AX', contract: 'AX-DEL-SGHA' },
  'Indigo Airlines': { code: '6E', contract: '6E-DEL-SGHA' },
  'EUROPEAN AIR TRANSPORT LEIPZIG GMBH': { code: 'QY', contract: 'QY-DEL-SGHA' },
  'DHL AVIATION EEMEA B.S.C. (C)': { code: 'DHL', contract: 'DHL-DEL-CARGO' },
  'DHL AIR (UK) LTD': { code: 'DAL', contract: 'DAL-DEL-CARGO' },
};

/** Excel service → equipment master item numbers. Two items means narrow and wide. */
const SERVICE_ITEMS = {
  'wchr/s': ['WCHR'],
  wchrs: ['WCHR'],
  wchr: ['WCHR'],
  wchs: ['WCHS'],
  wchc: ['WCHC'],
  amb: ['AMB'],
  ambulift: ['AMB'],
  'amb-s': ['AMB-S'],
  'amb-strectcher': ['AMB-S'],
  'ambulift-str': ['AMB-S'],
  'amb-w': ['AMB-W'],
  'amb-wheelchair': ['AMB-W'],
  gpu: ['GPU'],
  acu: ['ACU'],
  asu: ['ASU'],
  'asu-wb': ['ASU-WB'],
  ist: ['IST-NB', 'IST-WB'],
  'ist-wb': ['IST-WB'],
  'inter stand tow': ['IST-NB', 'IST-WB'],
  'interstand tow': ['IST-NB', 'IST-WB'],
  pb: ['Push Back'],
  'push-back': ['Push Back'],
  'push back': ['Push Back'],
  'pb-wb': ['PB-WB'],
  'pax-coach': ['PAX-COACH'],
  'pax coach': ['PAX-COACH'],
  'pax-coach & coach': ['P&C COACH'],
  'crew-coach': ['CREW-COACH'],
  'crew coach': ['CREW-COACH'],
  'appron & crew coach': ['P&C COACH'],
  psl: ['PSL-NB', 'PSL-WB'],
  'psl-wb': ['PSL-WB'],
  ts: ['TS'],
  'toilet service': ['TS'],
  'toilet cart': ['TS'],
  ws: ['WS'],
  'water service': ['WS'],
  'water cart': ['WC-1'],
  'potable water': ['PW'],
  'water disposal': ['WD'],
  'waste disposal': ['WD'],
  uh: ['UH'],
  'uh/portar': ['UA'],
  'adhoc uh': ['UH'],
  bc: ['BC'],
  'blue collar': ['BC'],
  wc: ['WC'],
  'white collar': ['WC'],
  supervisor: ['SUP'],
  supervision: ['SUPERVISION'],
  headset: ['HS'],
  forklift: ['FORKLIFT'],
  ballast: ['BR'],
  ld3: ['LD3'],
  'ld3 10 mode base': ['LD3'],
  ld11: ['LD11'],
  paj: ['PAJ'],
  pma: ['PMA'],
  uld: ['ULD3'],
  psa: ['PSA'],
  agent: ['PSA'],
  'adhoc agent': ['PSA'],
  'aircraft disinfection': ['CALLA'],
  disinfection: ['CALLA'],
  cleaning: ['CS'],
  'cabin cleaning': ['Cabin Cleaning'],
  'flight deck cleaning': ['FD-CLEANING'],
  'cargo compartment cleaning': ['Cargo Compartmennt Cleanning'],
  'cargo compartmennt cleanning': ['Cargo Compartmennt Cleanning'],
  'cargo/uld compartment': ['Cargo/ULD Compartment'],
  'container storage': ['Container storage'],
  'load control': ['Load Control'],
  'office helper/admin resource': ['Office helper/admin resource'],
  'other transport': ['Other transport'],
  'station management': ['SM'],
  skyboss: ['Skyboss'],
  'storage space': ['Storage Space'],
  tailstand: ['TLS'],
  'un-accompanied minor': ['MH'],
  'utility support staff': ['UA'],
  'ancilliary services': ['Ancilliary Services'],
  'excess baggage-10%': ['EBC'],
  'ebc-7% of collection': ['EBC'],
  'short tow': ['TOW-SHORT'],
  'long tow': ['TOW-LONG'],
  'other ulds': ['Other ULDs'],
  deportees: ['DEPORTEE'],
};

const FORCE_CODE = {
  'wchr/s': 'Wheel Chair - WCHR/S',
  wchrs: 'Wheel Chair - WCHR/S',
};

const UOM_PREFER = {
  ps: ['Per Service', 'Per service', 'PS'],
  ph: ['Per Hour', 'Per hour or part thereof'],
  pf: ['Per Flight', 'Per flight', 'PF'],
  pp: ['Per Push', 'Per push'],
  pst: ['Per Start-Up', 'Per start'],
  ptd: ['Per Turnaround', 'Per turnaround', 'PTD'],
  ptw: ['Per Tow', 'Per tow'],
  pu: ['Per Unit', 'Per Usage', 'Per usage', 'Per unit per use', 'Per ULD'],
  pm: ['Per Month', 'PM'],
  'per 15 min': ['Per 15 Min'],
  'per day': ['Per Day'],
  'per hour': ['Per Hour'],
  'per refill per bag': ['Per refill per bag'],
  'per service per pax': ['Per Service Per Pax', 'Per Person'],
  'per sqm rate': ['Per Sqm Rate'],
  'per staff': ['Per Staff'],
  'per staff per hour': ['Per staff per hour', 'Per Hour'],
  'per staff per turnaround': ['Per personnel per scheduled turnaround', 'Per Staff Per Turnaround'],
  'per uld per day': ['Per ULD per day'],
  'per unit': ['Per Unit'],
};

const ABBR = {
  'Per Service': 'PS',
  'Per service': 'PS',
  'Per Hour': 'PH',
  'Per Flight': 'PF',
  'Per flight': 'PF',
  'Per Push': 'PP',
  'Per Start-Up': 'PST',
  'Per start': 'PST',
  'Per Turnaround': 'PTD',
  'Per turnaround': 'PTD',
  'Per Tow': 'PT',
  'Per tow': 'PT',
  'Per Trip': 'PT',
  'Per trip (one way)': 'PT',
  'Per Unit': 'PU',
  'Per Usage': 'PU',
  'Per usage': 'PU',
  'Per Month': 'PM',
  'Per Day': 'PD',
  'Per 15 Min': 'P15',
  'Per Staff': 'PSTF',
  'Per Sqm Rate': 'PSM',
  'Per ULD per day': 'PUD',
  'Per refill per bag': 'PRB',
  'Per personnel per scheduled turnaround': 'PPT',
  'Per Staff Per Turnaround': 'PSTT',
  'Per Service Per Pax': 'PSP',
  PS: 'PS',
  PTD: 'PTD',
  PM: 'PM',
  PF: 'PF',
};

function cellText(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('').trim();
    if (value.text) return String(value.text).trim();
    if (value.result != null) return String(value.result).trim();
    return '';
  }
  return String(value).trim();
}

function identity(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function family(value) {
  const key = identity(value).replace(/ /g, '');
  if (key.includes('GPU') || key.includes('GROUNDPOWER')) return 'gpu';
  if (key.includes('ACU') || key.includes('AIRCONDITION')) return 'acu';
  if (key.includes('ASU') || key.includes('AIRSTART')) return 'asu';
  if (key.includes('WCHC')) return 'wchc';
  if (key.includes('WCHR') || key.includes('WCHS') || key.includes('WCHRS')) return 'wchr';
  if (key.includes('AMBULIFT') || key.startsWith('AMB')) return 'amb';
  if (key.includes('PUSH')) return 'push';
  if (key.includes('TAIL')) return 'tail';
  if (key.includes('BLUECOLLAR') || key === 'BC') return 'bc';
  if (key.includes('WHITECOLLAR')) return 'wc';
  if (key.includes('CREW')) return 'crew';
  if (key.includes('PAX') || key.includes('PASSENGERCOACH')) return 'pax';
  if (key.includes('TOILET') || key === 'TS') return 'ts';
  if (key.includes('POTABLE') || key.includes('WATERSERVICE') || key.includes('WATERCART') || key === 'WS') {
    return 'ws';
  }
  if (key.includes('STEP') || key.includes('PSL')) return 'psl';
  if (key.includes('PTOW') || key.includes('LONGTOW') || key.includes('TOWINGLONG')) return 'longtow';
  if (key.includes('SHORTTOW') || key.includes('TOWINGSHORT')) return 'shorttow';
  if (key.includes('INTERSTAND') || key.includes('IST') || key.includes('TOWINTER')) return 'ist';
  if (key.includes('SUPERVISOR')) return 'supervisor';
  if (key.includes('SUPERVISION')) return 'supervision';
  if (key.includes('HEADSET') || key.includes('HEADSET') || key === 'HS') return 'hs';
  return key;
}

function bodyOf(value) {
  const key = identity(value);
  if (/\bWIDE\b|\bWB\b|180KV|280KV/.test(key)) return 'wb';
  if (/\bNARROW\b|\bNB\b|90KV/.test(key)) return 'nb';
  return '';
}

function skipRow(airline, service) {
  if (airline !== 'UNITED AIRLINES INC') return false;
  const name = service.trim().toLowerCase();
  return name === 'ld11' || name === 'paj' || name === 'pma';
}

function parseFoc(raw) {
  const text = raw.trim();
  if (!text) return { free: 0, always: true, remarks: '' };
  if (/^FOC for SGT time at remote parking$/i.test(text)) {
    return { free: 0, always: false, remarks: 'FOC for SGT time. FOC for Remote Bay' };
  }
  if (/^FOC for SGT time$/i.test(text) || /^beyond SGT time$/i.test(text)) {
    return { free: 0, always: false, remarks: 'FOC for SGT time' };
  }
  if (/^FOC for Contact bay$/i.test(text)) {
    return { free: 0, always: false, remarks: 'FOC for Contact bay' };
  }
  if (/^FOC as per clause 3\.5\.1$/i.test(text)) return { free: 0, always: true, remarks: '' };
  const counted = text.match(/^(\d+)\s+(?:Per Day|PF)$/i);
  if (counted) return { free: Number(counted[1]), always: false, remarks: '' };
  if (/^15 FOC for daily operations$/i.test(text)) return { free: 15, always: false, remarks: '' };
  if (/^\d+$/.test(text)) return { free: Number(text), always: false, remarks: '' };
  return { free: 0, always: true, remarks: '', unknown: text };
}

function preferUoms(service, rawUom) {
  const key = rawUom.trim().toLowerCase();
  if (key === 'pt') {
    return /tow|ist/i.test(service)
      ? ['Per Tow', 'Per tow']
      : ['Per Trip', 'Per trip (one way)', 'Per trip one way'];
  }
  return UOM_PREFER[key] || [rawUom.trim()];
}

function uomList(master) {
  return (master?.uoms || []).map((pair) => String(pair.uom || '').trim()).filter(Boolean);
}

function pickUom(masters, preferred) {
  const options = [...new Set(masters.flatMap(uomList))];
  for (const want of preferred) {
    const found = options.find((option) => option.toLowerCase() === want.toLowerCase());
    if (found) return { uom: found, added: false };
  }
  return { uom: preferred[0], added: true };
}

function takePrice(oldRules, serviceCode) {
  const fam = family(serviceCode);
  const priced = (oldRules || []).filter((rule) => {
    const inr = Number(rule.unitPriceINR);
    const usd = Number(rule.unitPriceUSD);
    return ((Number.isFinite(inr) && inr > 0) || (Number.isFinite(usd) && usd > 0)) && family(rule.serviceCode) === fam;
  });
  if (priced.length === 0) return { unitPriceINR: null, unitPriceUSD: null };
  const newId = identity(serviceCode);
  const chosen = [...priced].sort((left, right) => {
    const score = (rule) => {
      const oldId = identity(rule.serviceCode);
      if (oldId === newId) return 0;
      let value = 10;
      const newBody = bodyOf(serviceCode);
      const oldBody = bodyOf(rule.serviceCode);
      if (newBody && oldBody && newBody !== oldBody) value += 50;
      if (!/KV/.test(newId) && /KV/.test(oldId)) value += 20;
      if (/\d/.test(String(rule.serviceCode)) && !/\d/.test(serviceCode)) value += 15;
      value += Math.abs(oldId.length - newId.length) / 100;
      return value;
    };
    return score(left) - score(right);
  })[0];
  return {
    unitPriceINR: Number(chosen.unitPriceINR) > 0 ? Number(chosen.unitPriceINR) : null,
    unitPriceUSD: Number(chosen.unitPriceUSD) > 0 ? Number(chosen.unitPriceUSD) : null,
  };
}

function cellCode(serviceKey, master) {
  if (FORCE_CODE[serviceKey]) return FORCE_CODE[serviceKey];
  return String(master.description || master.itemNo || '').trim();
}

const workbook = new ExcelJS.Workbook();
await workbook.xlsx.readFile(FILE);
const sheet = workbook.worksheets[0];
const sheetRows = [];
for (let index = 3; index <= sheet.rowCount; index += 1) {
  const row = sheet.getRow(index);
  const airline = cellText(row.getCell(1).value);
  if (!AIRLINES[airline]) continue;
  const service = cellText(row.getCell(3).value).replace(/\s+/g, ' ').trim();
  if (!service || skipRow(airline, service)) continue;
  sheetRows.push({
    airline,
    service,
    foc: cellText(row.getCell(4).value),
    uom: cellText(row.getCell(6).value),
  });
}

const client = new MongoClient(loadMongoUri());
await client.connect();
const billing = client.db().collection('billing');
const masters = await billing.find({ docType: 'equipment_master' }).toArray();
const byItem = new Map();
for (const master of masters) {
  const item = String(master.itemNo || '').trim().toLowerCase();
  const description = String(master.description || '').trim().toLowerCase();
  if (item && !byItem.has(item)) byItem.set(item, master);
  if (description && !byItem.has(description)) byItem.set(description, master);
}

if (!byItem.has('other ulds')) {
  const created = {
    docType: 'equipment_master',
    stationCode: 'GLOBAL',
    sortIndex: 10001,
    itemNo: 'OTHER-ULD',
    description: 'Other ULDs',
    unitType: 'Equipment Used',
    uoms: [{ uom: 'Per Sqm Rate', abbreviation: 'PSM' }],
  };
  if (APPLY) {
    const inserted = await billing.insertOne(created);
    created._id = inserted.insertedId;
  }
  masters.push(created);
  byItem.set('other ulds', created);
  console.log(APPLY ? 'Added equipment master: Other ULDs / Per Sqm Rate' : 'Would add equipment master: Other ULDs / Per Sqm Rate');
}

if (!byItem.has('sup') && !byItem.has('supervisor')) {
  const created = {
    docType: 'equipment_master',
    stationCode: 'GLOBAL',
    sortIndex: 10000,
    itemNo: 'SUP',
    description: 'Supervisor',
    unitType: 'Manpower',
    uoms: [{ uom: 'Per Hour', abbreviation: 'PH' }],
  };
  if (APPLY) {
    const inserted = await billing.insertOne(created);
    created._id = inserted.insertedId;
  }
  masters.push(created);
  byItem.set('sup', created);
  byItem.set('supervisor', created);
  console.log(APPLY ? 'Added equipment master: Supervisor / Per Hour' : 'Would add equipment master: Supervisor / Per Hour');
}

const uomAdds = [];
const unresolved = [];
const byAirline = new Map();

for (const row of sheetRows) {
  const serviceKey = row.service.toLowerCase();
  const items = SERVICE_ITEMS[serviceKey];
  if (!items) {
    unresolved.push(`${row.airline} | ${row.service} | ${row.uom} | ${row.foc || '(blank)'}`);
    continue;
  }
  const foc = parseFoc(row.foc);
  if (foc.unknown) {
    unresolved.push(`${row.airline} | ${row.service} | FOC ${foc.unknown}`);
    continue;
  }
  const targets = [];
  for (const item of items) {
    const master = byItem.get(item.toLowerCase());
    if (!master) {
      unresolved.push(`${row.airline} | ${row.service} | no master ${item}`);
      continue;
    }
    targets.push(master);
  }
  if (targets.length === 0) continue;
  const preferred = preferUoms(row.service, row.uom);
  const chosen = pickUom(targets, preferred);
  if (chosen.added) {
    for (const master of targets) {
      const id = identity(master.description || master.itemNo);
      const twins = masters.filter(
        (candidate) => identity(candidate.description) === id || identity(candidate.itemNo) === id,
      );
      for (const twin of twins) {
        const exists = uomList(twin).some((option) => option.toLowerCase() === chosen.uom.toLowerCase());
        if (exists) continue;
        twin.uoms = [...(twin.uoms || []), { uom: chosen.uom, abbreviation: ABBR[chosen.uom] || '' }];
        twin._uomDirty = true;
        uomAdds.push(`${twin.itemNo || '-'} ${twin.description}: ${chosen.uom}`);
      }
    }
  }
  if (!byAirline.has(row.airline)) byAirline.set(row.airline, []);
  byAirline.get(row.airline).push({
    row,
    foc,
    uom: chosen.uom,
    codes: targets.map((master) => cellCode(serviceKey, master)),
    specific: targets.length === 1,
  });
}

const report = [];
let mastersWritten = false;
for (const [airline, planned] of byAirline) {
  const meta = AIRLINES[airline];
  const contract = await billing.findOne({
    docType: 'contract',
    stationCode: 'DEL',
    status: 'active',
    contractNumber: meta.contract,
  });
  if (!contract) {
    report.push({ airline, contract: meta.contract, missing: true });
    continue;
  }
  planned.sort((a, b) => Number(a.specific) - Number(b.specific));
  const rules = new Map();
  for (const item of planned) {
    for (const serviceCode of item.codes) {
      const price = takePrice(contract.adsEquipmentRules, serviceCode);
      const wheelchair = /wch/i.test(serviceCode);
      rules.set(serviceCode, {
        serviceCode,
        includedForAds: true,
        alwaysChargeable: item.foc.always,
        freePerFlight: item.foc.free,
        ...(wheelchair
          ? { freePerFlightNb: item.foc.free, freePerFlightWb: item.foc.free }
          : {}),
        cumulativeMonthlyBasis: false,
        uom: item.uom,
        remarks: item.foc.remarks,
        unitPriceINR: price.unitPriceINR,
        unitPriceUSD: price.unitPriceUSD,
        aircraftTypes: (contract.aircraftTypes || [])
          .map((value) => String(value || '').trim().toUpperCase())
          .filter(Boolean),
      });
    }
  }
  const list = [...rules.values()].sort((a, b) => a.serviceCode.localeCompare(b.serviceCode));
  if (APPLY) {
    if (!mastersWritten) {
      for (const master of masters) {
        if (!master._id || !master._uomDirty) continue;
        await billing.updateOne({ _id: master._id }, { $set: { uoms: master.uoms } });
      }
      mastersWritten = true;
    }
    await billing.updateOne(
      { _id: contract._id },
      { $set: { adsEquipmentRules: list, adsBillingEnabled: true, updatedAt: new Date() } },
    );
  }
  report.push({
    airline,
    contract: meta.contract,
    rules: list.length,
    priced: list.filter((rule) => rule.unitPriceINR || rule.unitPriceUSD).length,
    lines: list.map(
      (rule) =>
        `${rule.serviceCode} | FOC ${rule.freePerFlight}${rule.alwaysChargeable ? ' ALWAYS' : ''} | ${rule.uom}${
          rule.remarks ? ` | ${rule.remarks}` : ''
        }${rule.unitPriceINR ? ` | INR ${rule.unitPriceINR}` : ''}${
          rule.unitPriceUSD ? ` | USD ${rule.unitPriceUSD}` : ''
        }`,
    ),
  });
}

const uniqueAdds = [...new Set(uomAdds)];
console.log(JSON.stringify({ apply: APPLY, unresolved, uomAdds: uniqueAdds, report }, null, 2));
await client.close();
