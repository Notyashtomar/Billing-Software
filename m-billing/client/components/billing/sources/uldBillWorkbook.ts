import { groupTypes, ULD_SERVICE_GROUPS } from '../uld-master/uldServiceCatalog';

const SAVED_AIRLINE_CODE = /^[A-Z0-9][A-Z0-9./-]{0,31}$/;

export type UldBillAirline = {
  code: string;
  name: string;
  groups?: Array<{ id: string; options: string[] }>;
  complimentaryFlights?: boolean;
};

export function templateAirlinesFromMaster(
  records: Array<{
    airlineCode?: string;
    airlineName?: string;
    services?: Array<{ groupId?: string; code?: string }>;
    groups?: Array<{ groupId?: string; complimentaryParking?: boolean }>;
  }>,
): UldBillAirline[] {
  const seen = new Set<string>();
  const airlines: UldBillAirline[] = [];
  for (const record of records) {
    const code = savedAirlineCode(String(record.airlineCode ?? ''));
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const groups = ULD_SERVICE_GROUPS.flatMap((group) => {
      const types = groupTypes(group);
      const options = group.options.filter((option) =>
        (record.services ?? []).some(
          (service) =>
            service.code === option &&
            (service.groupId === group.id || types?.some((type) => type.id === service.groupId && type.options.includes(option))),
        ),
      );
      return options.length > 0 ? [{ id: group.id, options: [...options] }] : [];
    });
    const complimentaryFlights = (record.groups ?? []).some(
      (group) => group.groupId === 'containers' && group.complimentaryParking === true,
    );
    airlines.push({
      code,
      name: String(record.airlineName ?? '').trim(),
      groups,
      complimentaryFlights: complimentaryFlights && groups.some((group) => group.id === 'containers'),
    });
  }
  return airlines;
}

export type UldDayMovement = {
  in: number;
  out: number;
  balance: number;
};

export type UldImportedDay = {
  date: string;
  flights: number | null;
  groups: Record<string, UldDayMovement>;
};

export type UldGroupSummary = {
  groupId: string;
  opening: number;
  totalIn: number;
  totalOut: number;
  closing: number;
};

export type UldImportedAirline = {
  code: string;
  name: string;
  sheetName: string;
  days: UldImportedDay[];
  groups: UldGroupSummary[];
  totalFlights: number | null;
};

export type UldWorkbookImport = {
  airlines: UldImportedAirline[];
  warnings: string[];
};

const LAST_COL = 16;

const BLOCKS = [
  {
    id: 'containers',
    label: 'Containers // AKE, AVA',
    inCol: 2,
    outCol: 3,
    balanceCol: 4,
    fill: 'FFBDD7EE',
  },
  {
    id: 'pallets',
    label: 'Pallets // PMC, PAG, PAJ, PLB, PYB, PEB',
    inCol: 6,
    outCol: 7,
    balanceCol: 8,
    fill: 'FFF8CBAD',
  },
  {
    id: 'ld11',
    label: 'PLA // LD11',
    inCol: 10,
    outCol: 11,
    balanceCol: 12,
    fill: 'FFC6E0B4',
  },
  {
    id: 'colse',
    label: 'COLSE // LD3: AAP, AMP, ALF, DQF; Sq. per unit: DQF, DQP, ALP',
    inCol: 14,
    outCol: 15,
    balanceCol: 16,
    fill: 'FFD9D2E9',
  },
] as const;

type Block = {
  id: string;
  label: string;
  inCol: number;
  outCol: number;
  balanceCol: number;
  flightsCol?: number;
  fill: string;
};

const THIN = { style: 'thin' as const, color: { argb: 'FFB0B0B0' } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const NUMBER_FMT = '#,##0';

type Worksheet = {
  name: string;
  rowCount: number;
  columnCount: number;
  getRow: (index: number) => { getCell: (index: number) => { value: unknown; note?: unknown } };
};

function savedAirlineCode(value: string): string {
  const code = value.trim().toUpperCase().replace(/\s+/g, '');
  return SAVED_AIRLINE_CODE.test(code) ? code : '';
}

function noteText(note: unknown): string {
  if (typeof note === 'string') return note.trim();
  if (note && typeof note === 'object' && 'texts' in note) {
    const texts = (note as { texts?: Array<{ text?: string }> }).texts ?? [];
    return texts.map((part) => part.text ?? '').join('').trim();
  }
  return '';
}

function uniqueSheetName(code: string, used: Set<string>): string {
  const base = code.replace(/[\\/?*[\]:]/g, '-').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Airline';
  let name = base;
  let copy = 2;
  while (used.has(name.toUpperCase())) {
    const suffix = `-${copy}`;
    name = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    copy += 1;
  }
  used.add(name.toUpperCase());
  return name;
}

function cellText(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return '';
  if (typeof value === 'object') {
    const record = value as { result?: unknown; text?: string; richText?: Array<{ text?: string }> };
    if (Array.isArray(record.richText)) return record.richText.map((part) => part.text ?? '').join('').trim();
    if (typeof record.text === 'string') return record.text.trim();
    if (record.result != null && typeof record.result !== 'object') return cellText(record.result);
    return '';
  }
  return String(value).trim();
}

function numericCell(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const number = Number(value.trim());
    return value.trim() && Number.isFinite(number) ? number : null;
  }
  if (typeof value === 'object') {
    const record = value as { result?: unknown; formula?: unknown; sharedFormula?: unknown };
    if ('formula' in record || 'sharedFormula' in record) {
      return typeof record.result === 'number' && Number.isFinite(record.result) ? record.result : null;
    }
    if ('result' in record) return numericCell(record.result);
  }
  return null;
}

function cellDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const utc = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
    const year = utc.getUTCFullYear();
    const month = String(utc.getUTCMonth() + 1).padStart(2, '0');
    const day = String(utc.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const text = cellText(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (!match) return '';
  return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
}

function daysOfMonth(month: string): Date[] {
  const match = month.match(/^(\d{4})-(\d{2})$/);
  if (!match) return [];
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const count = new Date(year, monthIndex + 1, 0).getDate();
  return Array.from({ length: count }, (_, index) => new Date(year, monthIndex, index + 1));
}

function columnLetter(index: number): string {
  let n = index;
  let letter = '';
  while (n > 0) {
    const remainder = (n - 1) % 26;
    letter = String.fromCharCode(65 + remainder) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

function headerRowIndex(sheet: Worksheet): number {
  const lastRow = Math.min(sheet.rowCount || 8, 8);
  for (let row = 1; row <= lastRow; row += 1) {
    const excelRow = sheet.getRow(row);
    let hasDate = false;
    let hasIn = false;
    let hasBalance = false;
    const lastCol = Math.max(sheet.columnCount || 0, LAST_COL);
    for (let col = 1; col <= lastCol; col += 1) {
      const header = cellText(excelRow.getCell(col).value).toUpperCase();
      if (header === 'DATE' || header.startsWith('DATE ')) hasDate = true;
      if (header === 'IN' || header.startsWith('IN ')) hasIn = true;
      if (header.startsWith('BALANCE')) hasBalance = true;
    }
    if (hasDate && hasIn && hasBalance) return row;
  }
  return 0;
}

function groupIdFromLabel(label: string, fallbackIndex: number): string {
  const text = label.toUpperCase();
  if (text.includes('CONTAINER')) return 'containers';
  if (text.includes('PALL')) return 'pallets';
  if (text.includes('PLA') || text.includes('LD11')) return 'ld11';
  if (text.includes('COLSE')) return 'colse';
  return BLOCKS[fallbackIndex]?.id ?? '';
}

function isFlightsHeader(value: string): boolean {
  const header = value.toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  return header === 'NO OF FLIGHTS' || header === 'NO OF FLIGHT' || header === 'FLIGHTS';
}

function totalFlights(days: UldImportedDay[]): number | null {
  if (!days.some((day) => day.flights != null)) return null;
  return days.reduce((total, day) => total + (day.flights ?? 0), 0);
}

function detectGroups(sheet: Worksheet, headerIndex: number) {
  const header = sheet.getRow(headerIndex);
  const labels = sheet.getRow(Math.max(1, headerIndex - 1));
  const found: Array<{ groupId: string; inCol: number; outCol: number; balanceCol: number; flightsCol: number }> = [];
  const lastCol = Math.max(sheet.columnCount || 0, LAST_COL);
  for (let col = 1; col <= lastCol; col += 1) {
    const headerText = cellText(header.getCell(col).value).toUpperCase();
    if (headerText !== 'IN' && !headerText.startsWith('IN ')) continue;
    let outCol = 0;
    let balanceCol = 0;
    for (let look = col + 1; look <= Math.min(lastCol, col + 3); look += 1) {
      const next = cellText(header.getCell(look).value).toUpperCase();
      if (!outCol && (next === 'OUT' || next.startsWith('OUT '))) outCol = look;
      if (next.startsWith('BALANCE')) {
        balanceCol = look;
        break;
      }
    }
    if (!outCol || !balanceCol) continue;
    let label = '';
    for (let index = col; index <= balanceCol; index += 1) {
      label = cellText(labels.getCell(index).value);
      if (label) break;
    }
    const groupId = groupIdFromLabel(label, found.length);
    if (groupId && !found.some((group) => group.groupId === groupId)) {
      const flightsHeader = cellText(header.getCell(balanceCol + 1).value);
      const flightsCol = groupId === 'containers' && isFlightsHeader(flightsHeader) ? balanceCol + 1 : 0;
      found.push({ groupId, inCol: col, outCol, balanceCol, flightsCol });
      if (flightsCol) col = flightsCol;
    }
    col = Math.max(col, balanceCol);
  }
  return found;
}

function readSheet(sheet: Worksheet): { airline: UldImportedAirline | null; warning: string } {
  const sheetName = sheet.name.trim();
  if (sheetName.toUpperCase() === 'INSTRUCTIONS') return { airline: null, warning: '' };
  const notedCode = savedAirlineCode(noteText(sheet.getRow(1).getCell(1).note));
  const code = notedCode || savedAirlineCode(sheetName);
  if (!code) {
    const title = cellText(sheet.getRow(1).getCell(1).value);
    if (!title) return { airline: null, warning: '' };
    return { airline: null, warning: `Sheet “${sheetName}” was skipped. Name each sheet with the airline code.` };
  }

  const headers = headerRowIndex(sheet);
  if (!headers) {
    return { airline: null, warning: `Sheet “${sheetName}” has no DATE, IN, OUT, and BALANCE columns.` };
  }
  const groups = detectGroups(sheet, headers);
  if (groups.length === 0) {
    return { airline: null, warning: `Sheet “${sheetName}” has no ULD service columns.` };
  }

  const header = sheet.getRow(headers);
  let dateCol = 1;
  const lastCol = Math.max(sheet.columnCount || 0, LAST_COL);
  for (let col = 1; col <= lastCol; col += 1) {
    const text = cellText(header.getCell(col).value).toUpperCase();
    if (text === 'DATE' || text.startsWith('DATE ')) {
      dateCol = col;
      break;
    }
  }

  const openingRow = sheet.getRow(headers + 1);
  const openingDate = cellDate(openingRow.getCell(dateCol).value);
  const openingIndex = openingDate ? 0 : headers + 1;
  const firstDataRow = openingDate ? headers + 1 : headers + 2;
  const opening: Record<string, number> = {};
  if (openingIndex) {
    const row = sheet.getRow(openingIndex);
    for (const group of groups) {
      opening[group.groupId] = numericCell(row.getCell(group.balanceCol).value) ?? 0;
    }
  }

  const flightsCol = groups.find((group) => group.groupId === 'containers')?.flightsCol ?? 0;
  const running: Record<string, number> = { ...opening };
  const days: UldImportedDay[] = [];
  let blanks = 0;
  const lastRow = Math.max(sheet.rowCount || 0, firstDataRow);
  for (let rowIndex = firstDataRow; rowIndex <= lastRow; rowIndex += 1) {
    const row = sheet.getRow(rowIndex);
    const date = cellDate(row.getCell(dateCol).value);
    if (!date) {
      blanks += 1;
      if (blanks >= 5 && days.length > 0) break;
      continue;
    }
    blanks = 0;
    const dayGroups: Record<string, UldDayMovement> = {};
    for (const group of groups) {
      const movedIn = numericCell(row.getCell(group.inCol).value) ?? 0;
      const movedOut = numericCell(row.getCell(group.outCol).value) ?? 0;
      const explicit = numericCell(row.getCell(group.balanceCol).value);
      const balance = explicit ?? (running[group.groupId] ?? 0) + movedIn - movedOut;
      running[group.groupId] = balance;
      dayGroups[group.groupId] = { in: movedIn, out: movedOut, balance };
    }
    days.push({
      date,
      flights: flightsCol ? numericCell(row.getCell(flightsCol).value) ?? 0 : null,
      groups: dayGroups,
    });
  }

  const summaries: UldGroupSummary[] = groups.map((group) => {
    const totalIn = days.reduce((total, day) => total + (day.groups[group.groupId]?.in ?? 0), 0);
    const totalOut = days.reduce((total, day) => total + (day.groups[group.groupId]?.out ?? 0), 0);
    const closing = days.length ? days[days.length - 1].groups[group.groupId]?.balance ?? 0 : opening[group.groupId] ?? 0;
    return {
      groupId: group.groupId,
      opening: opening[group.groupId] ?? 0,
      totalIn,
      totalOut,
      closing,
    };
  });

  return {
    airline: {
      code,
      name: cellText(sheet.getRow(1).getCell(1).value),
      sheetName,
      days,
      groups: summaries,
      totalFlights: totalFlights(days),
    },
    warning: days.length === 0 ? `Sheet “${sheetName}” has no dated rows.` : '',
  };
}

export function parseUldWorkbook(workbook: { worksheets: Worksheet[] }): UldWorkbookImport {
  const airlines: UldImportedAirline[] = [];
  const warnings: string[] = [];
  const seen = new Map<string, UldImportedAirline>();
  for (const sheet of workbook.worksheets) {
    const parsed = readSheet(sheet);
    if (parsed.warning) warnings.push(parsed.warning);
    if (!parsed.airline) continue;
    const existing = seen.get(parsed.airline.code);
    if (existing) {
      warnings.push(`Sheet “${parsed.airline.sheetName}” repeats airline ${parsed.airline.code} and was skipped.`);
      continue;
    }
    seen.set(parsed.airline.code, parsed.airline);
    airlines.push(parsed.airline);
  }
  return { airlines, warnings };
}

export async function parseUldBillWorkbook(file: File): Promise<UldWorkbookImport> {
  const ExcelJS = await excelModule();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  return parseUldWorkbook(workbook);
}

export function groupSummary(airline: UldImportedAirline, groupId: string): UldGroupSummary | null {
  return airline.groups.find((group) => group.groupId === groupId) ?? null;
}

function summariesForDays(days: UldImportedDay[]): UldGroupSummary[] {
  const groupIds = new Set<string>();
  for (const day of days) {
    for (const groupId of Object.keys(day.groups)) groupIds.add(groupId);
  }
  return [...groupIds].map((groupId) => {
    const present = days.filter((day) => day.groups[groupId]);
    const first = present[0]?.groups[groupId];
    const last = present[present.length - 1]?.groups[groupId];
    const opening = first ? first.balance - first.in + first.out : 0;
    return {
      groupId,
      opening,
      totalIn: present.reduce((total, day) => total + day.groups[groupId].in, 0),
      totalOut: present.reduce((total, day) => total + day.groups[groupId].out, 0),
      closing: last?.balance ?? opening,
    };
  });
}

export function airlinesForMonth(airlines: UldImportedAirline[], month: string): UldImportedAirline[] {
  if (!/^\d{4}-\d{2}$/.test(month)) return [];
  return airlines.flatMap((airline) => {
    const days = airline.days.filter((day) => day.date.startsWith(`${month}-`));
    if (days.length === 0) return [];
    return [{ ...airline, days, groups: summariesForDays(days), totalFlights: totalFlights(days) }];
  });
}

export function mergeWorkbookMonths(
  current: UldImportedAirline[],
  incoming: UldImportedAirline[],
): UldImportedAirline[] {
  const monthsInFile = new Set<string>();
  for (const airline of incoming) {
    for (const day of airline.days) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day.date)) monthsInFile.add(day.date.slice(0, 7));
    }
  }
  const byCode = new Map<string, UldImportedAirline>();
  for (const airline of current) {
    const days = airline.days.filter((day) => !monthsInFile.has(day.date.slice(0, 7)));
    if (days.length === 0) continue;
    byCode.set(airline.code, { ...airline, days, groups: summariesForDays(days), totalFlights: totalFlights(days) });
  }
  for (const airline of incoming) {
    const existing = byCode.get(airline.code);
    const days = [...(existing?.days ?? []), ...airline.days].sort((a, b) => a.date.localeCompare(b.date));
    if (days.length === 0) continue;
    byCode.set(airline.code, {
      ...airline,
      name: airline.name || existing?.name || '',
      days,
      groups: summariesForDays(days),
      totalFlights: totalFlights(days),
    });
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export function buildUldBillWorkbook(
  ExcelJS: { Workbook: new () => any },
  month: string,
  airlines: UldBillAirline[],
) {
  const workbook = new ExcelJS.Workbook();
  const dates = daysOfMonth(month);
  const usedCodes = new Set<string>();
  const usedSheets = new Set<string>();
  for (const airline of airlines) {
    const code = savedAirlineCode(airline.code);
    if (!code || usedCodes.has(code)) continue;
    usedCodes.add(code);
    addAirlineSheet(workbook, code, airline.name.trim() || code, dates, blocksFor(airline), usedSheets);
  }
  return workbook;
}

function blocksFor(airline: UldBillAirline): Block[] {
  const selected = new Map((airline.groups ?? []).map((group) => [group.id, group.options]));
  const source = selected.size > 0 ? ULD_SERVICE_GROUPS.filter((group) => selected.has(group.id)) : [...ULD_SERVICE_GROUPS];
  const fullLayout = source.length === ULD_SERVICE_GROUPS.length;
  const flightsSeparatePallets =
    fullLayout && airline.complimentaryFlights === true && source.some((group) => group.id === 'containers');
  let nextColumn = 2;
  return source.map((group) => {
    const fixed = BLOCKS.find((block) => block.id === group.id) ?? BLOCKS[0];
    const options = selected.get(group.id) ?? [...group.options];
    const includeFlights = airline.complimentaryFlights === true && group.id === 'containers';
    const shift = flightsSeparatePallets && group.id !== 'containers' ? 1 : 0;
    const placed = fullLayout
      ? {
          ...fixed,
          inCol: fixed.inCol + shift,
          outCol: fixed.outCol + shift,
          balanceCol: fixed.balanceCol + shift,
          flightsCol: includeFlights ? fixed.balanceCol + 1 : undefined,
        }
      : {
          ...fixed,
          inCol: nextColumn,
          outCol: nextColumn + 1,
          balanceCol: nextColumn + 2,
          flightsCol: includeFlights ? nextColumn + 3 : undefined,
        };
    if (!fullLayout) nextColumn = (placed.flightsCol ?? placed.balanceCol) + 2;
    return {
      ...placed,
      label: `${group.label} // ${options.join(', ')}`,
    };
  });
}

function addAirlineSheet(
  workbook: { addWorksheet: (name: string) => any },
  code: string,
  name: string,
  dates: Date[],
  blocks: Block[],
  usedSheets: Set<string>,
) {
  const lastCol = blocks.reduce((max, block) => Math.max(max, block.balanceCol, block.flightsCol ?? 0), 1);
  const sheet = workbook.addWorksheet(uniqueSheetName(code, usedSheets));
  sheet.mergeCells(1, 1, 1, lastCol);
  const title = sheet.getCell(1, 1);
  title.value = name;
  title.note = code;
  title.font = { bold: true, size: 18, name: 'Calibri' };
  title.alignment = { horizontal: 'center', vertical: 'middle' };
  sheet.getRow(1).height = 28;

  for (const block of blocks) {
    const labelEnd = block.flightsCol ?? block.balanceCol;
    sheet.mergeCells(2, block.inCol, 2, labelEnd);
    const label = sheet.getCell(2, block.inCol);
    label.value = block.label;
    label.font = { bold: true, size: 11, name: 'Calibri' };
    label.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    label.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: block.fill } };
    for (let col = block.inCol; col <= labelEnd; col += 1) {
      const cell = sheet.getCell(2, col);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: block.fill } };
      cell.border = BORDER;
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    }
  }
  sheet.getRow(2).height = 36;

  const headings: Array<[number, string]> = [[1, 'DATE']];
  for (const block of blocks) {
    headings.push([block.inCol, 'IN'], [block.outCol, 'OUT'], [block.balanceCol, 'BALANCE']);
    if (block.flightsCol) headings.push([block.flightsCol, 'NO. OF FLIGHTS']);
  }
  for (const [col, heading] of headings) {
    const cell = sheet.getCell(3, col);
    cell.value = heading;
    cell.font = { bold: true, size: 11, name: 'Calibri' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    cell.border = BORDER;
    cell.alignment = { horizontal: 'center' };
  }
  for (let col = 1; col <= lastCol; col += 1) {
    const cell = sheet.getCell(3, col);
    if (!cell.border) cell.border = BORDER;
  }

  for (const block of blocks) {
    const cell = sheet.getCell(4, block.balanceCol);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: block.fill } };
    cell.border = BORDER;
    cell.numFmt = NUMBER_FMT;
    cell.alignment = { horizontal: 'center' };
  }
  for (let col = 1; col <= lastCol; col += 1) {
    const cell = sheet.getCell(4, col);
    if (!cell.border) cell.border = BORDER;
  }

  dates.forEach((date, index) => {
    const rowIndex = 5 + index;
    const previous = rowIndex - 1;
    const row = sheet.getRow(rowIndex);
    row.height = 18;
    const dateCell = row.getCell(1);
    dateCell.value = date;
    dateCell.numFmt = 'dd-mmm-yy';
    dateCell.border = BORDER;
    dateCell.alignment = { horizontal: 'center' };
    for (const block of blocks) {
      for (const col of [block.inCol, block.outCol]) {
        const cell = row.getCell(col);
        cell.border = BORDER;
        cell.numFmt = NUMBER_FMT;
        cell.alignment = { horizontal: 'center' };
      }
      const balance = row.getCell(block.balanceCol);
      const balanceLetter = columnLetter(block.balanceCol);
      const inLetter = columnLetter(block.inCol);
      const outLetter = columnLetter(block.outCol);
      balance.value = {
        formula: `${balanceLetter}${previous}+${inLetter}${rowIndex}-${outLetter}${rowIndex}`,
      };
      balance.numFmt = NUMBER_FMT;
      balance.border = BORDER;
      balance.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: block.fill } };
      balance.alignment = { horizontal: 'center' };
      if (block.flightsCol) {
        const flights = row.getCell(block.flightsCol);
        flights.border = BORDER;
        flights.numFmt = NUMBER_FMT;
        flights.alignment = { horizontal: 'center' };
        flights.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: block.fill } };
      }
    }
    for (let col = 1; col <= lastCol; col += 1) {
      const cell = row.getCell(col);
      if (!cell.border) cell.border = BORDER;
    }
  });

  sheet.getColumn(1).width = 14;
  for (let col = 2; col <= lastCol; col += 1) sheet.getColumn(col).width = 12;
  for (const block of blocks) {
    if (block.flightsCol) sheet.getColumn(block.flightsCol).width = 16;
  }
  sheet.views = [{ state: 'frozen', ySplit: 4 }];
}

async function excelModule(): Promise<{ Workbook: new () => any }> {
  const mod = await import('@/lib/dynamic-imports');
  return mod.getExcelJSModule();
}

export async function downloadUldBillTemplate(month: string, airlines: UldBillAirline[]): Promise<void> {
  const ExcelJS = await excelModule();
  const workbook = buildUldBillWorkbook(ExcelJS, month, airlines);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `ULD-bill-${month}.xlsx`;
  link.click();
  URL.revokeObjectURL(url);
}
