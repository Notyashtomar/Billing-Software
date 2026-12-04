import { ULD_SERVICE_GROUPS } from './catalog';
import type { SqlDatabase, SqlRow } from './db';

const AIRLINE_CODE = /^[A-Z0-9][A-Z0-9./-]{0,31}$/;
const GROUP_IDS = new Set<string>(ULD_SERVICE_GROUPS.map((group) => group.id));

export type UldBillMovement = {
  in: number;
  out: number;
  balance: number;
};

export type UldBillDay = {
  date: string;
  flights: number | null;
  groups: Record<string, UldBillMovement>;
};

export type UldBillAirline = {
  code: string;
  name: string;
  days: UldBillDay[];
};

type DayRow = SqlRow & {
  service_date: string;
  group_id: string;
  qty_in: number;
  qty_out: number;
  balance: number;
  flights: number | null;
};

function quantity(value: unknown, label: string): number | { error: string } {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number < -99999999 || number > 99999999) {
    return { error: `Enter a valid ${label}.` };
  }
  return Math.round(number * 100) / 100;
}

function movement(value: unknown, label: string): UldBillMovement | { error: string } {
  if (!value || typeof value !== 'object') return { error: `Enter ${label}.` };
  const row = value as { in?: unknown; out?: unknown; balance?: unknown };
  const movedIn = quantity(row.in, `${label} in`);
  if (typeof movedIn !== 'number') return movedIn;
  const movedOut = quantity(row.out, `${label} out`);
  if (typeof movedOut !== 'number') return movedOut;
  const balance = quantity(row.balance, `${label} balance`);
  if (typeof balance !== 'number') return balance;
  return { in: movedIn, out: movedOut, balance };
}

export function parseBillImport(input: unknown): { month: string; airlines: UldBillAirline[] } | { error: string } {
  if (!input || typeof input !== 'object') return { error: 'Import a workbook for the selected month.' };
  const body = input as { month?: unknown; airlines?: unknown };
  const month = String(body.month ?? '');
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: 'Choose the month this bill is for.' };
  if (!Array.isArray(body.airlines) || body.airlines.length === 0) {
    return { error: 'This workbook has no airline rows for that month.' };
  }
  const airlines: UldBillAirline[] = [];
  const seen = new Set<string>();
  for (const item of body.airlines) {
    if (!item || typeof item !== 'object') return { error: 'One of the airline sheets could not be read.' };
    const row = item as { code?: unknown; name?: unknown; days?: unknown };
    const code = String(row.code ?? '').trim().toUpperCase();
    if (!AIRLINE_CODE.test(code)) return { error: 'One sheet is not named with an airline code.' };
    if (seen.has(code)) return { error: `Airline ${code} is in the workbook more than once.` };
    seen.add(code);
    if (!Array.isArray(row.days) || row.days.length === 0) {
      return { error: `Airline ${code} has no dated rows for ${month}.` };
    }
    const days: UldBillDay[] = [];
    const dates = new Set<string>();
    for (const dayItem of row.days) {
      if (!dayItem || typeof dayItem !== 'object') return { error: `Airline ${code} has an unreadable day.` };
      const day = dayItem as { date?: unknown; flights?: unknown; groups?: unknown };
      const date = String(day.date ?? '');
      if (!date.startsWith(`${month}-`) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return { error: `Airline ${code} has a date outside ${month}.` };
      }
      if (dates.has(date)) return { error: `Airline ${code} repeats ${date}.` };
      dates.add(date);
      let flights: number | null = null;
      if (day.flights != null && day.flights !== '') {
        const parsedFlights = quantity(day.flights, 'flights');
        if (typeof parsedFlights !== 'number' || parsedFlights < 0) return { error: `Airline ${code} has an invalid flight count.` };
        flights = parsedFlights;
      }
      if (!day.groups || typeof day.groups !== 'object') return { error: `Airline ${code} is missing service quantities.` };
      const groups: Record<string, UldBillMovement> = {};
      for (const [groupId, value] of Object.entries(day.groups as Record<string, unknown>)) {
        if (!GROUP_IDS.has(groupId)) continue;
        const parsed = movement(value, groupId);
        if ('error' in parsed) return { error: `Airline ${code} has an invalid ${groupId} quantity.` };
        groups[groupId] = parsed;
      }
      if (Object.keys(groups).length === 0) return { error: `Airline ${code} has no service quantities.` };
      days.push({ date, flights, groups });
    }
    days.sort((a, b) => a.date.localeCompare(b.date));
    airlines.push({ code, name: String(row.name ?? '').trim().slice(0, 120), days });
  }
  return { month, airlines };
}

export async function replaceBillMonth(db: SqlDatabase, stationCode: string, month: string, airlines: UldBillAirline[]) {
  const updatedAt = new Date().toISOString();
  for (const airline of airlines) {
    const statements = [
      db
        .prepare(
          `DELETE FROM uld_bill_day WHERE station_code = ? AND bill_month = ? AND airline_code = ?`,
        )
        .bind(stationCode, month, airline.code),
    ];
    for (const day of airline.days) {
      for (const [groupId, group] of Object.entries(day.groups)) {
        statements.push(
          db
            .prepare(
              `INSERT INTO uld_bill_day (station_code, bill_month, airline_code, service_date, group_id, qty_in, qty_out, balance, flights, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              stationCode,
              month,
              airline.code,
              day.date,
              groupId,
              group.in,
              group.out,
              group.balance,
              groupId === 'containers' ? day.flights : null,
              updatedAt,
            ),
        );
      }
    }
    await db.batch(statements);
  }
}

export async function listBillDays(
  db: SqlDatabase,
  stationCode: string,
  month: string,
  airlineCode: string,
): Promise<UldBillDay[]> {
  const rows = await db
    .prepare(
      `SELECT service_date, group_id, qty_in, qty_out, balance, flights FROM uld_bill_day WHERE station_code = ? AND bill_month = ? AND airline_code = ? ORDER BY service_date, group_id`,
    )
    .bind(stationCode, month, airlineCode)
    .all<DayRow>();
  const byDate = new Map<string, UldBillDay>();
  for (const row of rows.results) {
    const date = String(row.service_date);
    const day = byDate.get(date) ?? { date, flights: null, groups: {} };
    if (row.group_id === 'containers' && row.flights != null) day.flights = Number(row.flights);
    day.groups[String(row.group_id)] = {
      in: Number(row.qty_in),
      out: Number(row.qty_out),
      balance: Number(row.balance),
    };
    byDate.set(date, day);
  }
  return [...byDate.values()];
}
