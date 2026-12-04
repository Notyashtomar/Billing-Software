import { COLSE_TYPES, billableGroups, labelForGroup, serviceBelongsToGroup } from './catalog';
import type { SqlDatabase, SqlRow } from './db';

export type UldServiceInput = {
  groupId: string;
  code: string;
};

export type UldRateCurrency = 'INR' | 'USD';

export type UldGroupParking = {
  groupId: string;
  rate: number | null;
  currency: UldRateCurrency;
  complimentaryParking: boolean;
  complimentaryPerFlight: number | null;
};

export type UldAirlineRecord = {
  airlineCode: string;
  airlineName: string;
  services: UldServiceInput[];
  groups: UldGroupParking[];
  monthlyCharge: boolean;
  monthlyAmount: number | null;
};

type ServiceRow = SqlRow & {
  airline_code: string;
  airline_name: string;
  group_id: string;
  service_code: string;
};

type ParkingRow = SqlRow & {
  airline_code: string;
  group_id: string;
  complimentary_parking: number;
  complimentary_per_flight: number | null;
};

function asParking(row: ParkingRow): { complimentaryParking: boolean; complimentaryPerFlight: number | null } {
  const parking = Number(row.complimentary_parking) === 1;
  const perFlight = row.complimentary_per_flight == null ? null : Number(row.complimentary_per_flight);
  return {
    complimentaryParking: parking,
    complimentaryPerFlight: parking ? perFlight : null,
  };
}

function parseRate(raw: unknown, label: string): { rate: number } | { error: string } {
  const text = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim();
  if (!text) return { error: `Enter the rate for ${label}.` };
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > 99999999) {
    return { error: `Enter the rate for ${label}.` };
  }
  const cents = Math.round(value * 100);
  if (Math.abs(value * 100 - cents) > 0.001) {
    return { error: `Enter the rate for ${label} with up to 2 decimal places.` };
  }
  return { rate: cents / 100 };
}

export async function listAirlineServices(
  db: SqlDatabase,
  stationCode: string,
): Promise<UldAirlineRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT airline_code, airline_name, group_id, service_code
       FROM uld_airline_service
       WHERE station_code = ?
       ORDER BY airline_code, service_code`,
    )
    .bind(stationCode)
    .all<ServiceRow>();
  const parking = await db
    .prepare(
      `SELECT airline_code, group_id, complimentary_parking, complimentary_per_flight
       FROM uld_airline_group_parking
       WHERE station_code = ?`,
    )
    .bind(stationCode)
    .all<ParkingRow>();

  const rates = await db
    .prepare(`SELECT airline_code, group_id, rate, currency FROM uld_airline_group_rate WHERE station_code = ?`)
    .bind(stationCode)
    .all<SqlRow & { airline_code: string; group_id: string; rate: number; currency: string | null }>();
  const monthly = await db
    .prepare(`SELECT airline_code, charged, amount FROM uld_airline_monthly_charge WHERE station_code = ?`)
    .bind(stationCode)
    .all<SqlRow & { airline_code: string; charged: number; amount: number | null }>();

  const parkingByAirline = new Map<string, Map<string, ReturnType<typeof asParking>>>();
  for (const row of parking.results) {
    const code = String(row.airline_code);
    const byGroup = parkingByAirline.get(code) ?? new Map();
    byGroup.set(String(row.group_id), asParking(row));
    parkingByAirline.set(code, byGroup);
  }
  const rateByAirline = new Map<string, Map<string, { rate: number; currency: UldRateCurrency }>>();
  for (const row of rates.results) {
    const code = String(row.airline_code);
    const byGroup = rateByAirline.get(code) ?? new Map();
    byGroup.set(String(row.group_id), {
      rate: Number(row.rate),
      currency: String(row.currency ?? '').toUpperCase() === 'USD' ? 'USD' : 'INR',
    });
    rateByAirline.set(code, byGroup);
  }

  const monthlyByAirline = new Map<string, { charged: boolean; amount: number | null }>();
  for (const row of monthly.results) {
    const charged = Number(row.charged) === 1;
    const amount = row.amount == null || Number.isNaN(Number(row.amount)) ? null : Number(row.amount);
    monthlyByAirline.set(String(row.airline_code), { charged, amount: charged ? amount : null });
  }

  const byAirline = new Map<string, UldAirlineRecord>();
  for (const row of results) {
    const code = String(row.airline_code);
    let record = byAirline.get(code);
    if (!record) {
      record = {
        airlineCode: code,
        airlineName: String(row.airline_name ?? ''),
        services: [],
        groups: [],
        monthlyCharge: false,
        monthlyAmount: null,
      };
      byAirline.set(code, record);
    }
    const groupId = String(row.group_id);
    const serviceCode = groupId === 'ld11' && String(row.service_code) === 'PLA' ? 'LD11' : String(row.service_code);
    if (groupId === 'colse') {
      for (const type of COLSE_TYPES) {
        if ((type.options as readonly string[]).includes(serviceCode)) {
          record.services.push({ groupId: type.id, code: serviceCode });
        }
      }
    } else {
      record.services.push({ groupId, code: serviceCode });
    }
  }
  for (const record of byAirline.values()) {
    const groupIds = [...new Set(record.services.map((service) => service.groupId))];
    const parkingForAirline = parkingByAirline.get(record.airlineCode);
    const ratesForAirline = rateByAirline.get(record.airlineCode);
    record.groups = groupIds.map((groupId) => {
      const parking = groupId === 'containers' ? parkingForAirline?.get(groupId) : undefined;
      const rate = ratesForAirline?.get(groupId) ?? (groupId.startsWith('colse-') ? ratesForAirline?.get('colse') : undefined);
      return {
        groupId,
        rate: rate == null || Number.isNaN(rate.rate) ? null : rate.rate,
        currency: rate?.currency ?? 'INR',
        complimentaryParking: parking?.complimentaryParking ?? false,
        complimentaryPerFlight: parking?.complimentaryParking ? parking.complimentaryPerFlight : null,
      };
    });
    const charge = monthlyByAirline.get(record.airlineCode);
    record.monthlyCharge = charge?.charged ?? false;
    record.monthlyAmount = charge?.charged ? charge.amount : null;
  }
  return [...byAirline.values()];
}

export async function replaceAirlineServices(
  db: SqlDatabase,
  stationCode: string,
  record: UldAirlineRecord,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const statements = [
    db
      .prepare(`DELETE FROM uld_airline_service WHERE station_code = ? AND airline_code = ?`)
      .bind(stationCode, record.airlineCode),
    db
      .prepare(`DELETE FROM uld_airline_group_parking WHERE station_code = ? AND airline_code = ?`)
      .bind(stationCode, record.airlineCode),
    db
      .prepare(`DELETE FROM uld_airline_group_rate WHERE station_code = ? AND airline_code = ?`)
      .bind(stationCode, record.airlineCode),
    db
      .prepare(`DELETE FROM uld_airline_monthly_charge WHERE station_code = ? AND airline_code = ?`)
      .bind(stationCode, record.airlineCode),
    db
      .prepare(
        `INSERT INTO uld_airline_monthly_charge (station_code, airline_code, charged, amount, updated_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(
        stationCode,
        record.airlineCode,
        record.monthlyCharge ? 1 : 0,
        record.monthlyCharge ? record.monthlyAmount : null,
        updatedAt,
      ),
    ...record.services.map((service) =>
      db
        .prepare(
          `INSERT INTO uld_airline_service (
             station_code, airline_code, airline_name, group_id, service_code, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          stationCode,
          record.airlineCode,
          record.airlineName,
          service.groupId,
          service.code,
          updatedAt,
        ),
    ),
    ...record.groups
      .filter((group) => group.groupId === 'containers')
      .map((group) =>
        db
          .prepare(
            `INSERT INTO uld_airline_group_parking (
             station_code, airline_code, group_id, complimentary_parking, complimentary_per_flight, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            stationCode,
            record.airlineCode,
            group.groupId,
            group.complimentaryParking ? 1 : 0,
            group.complimentaryParking ? group.complimentaryPerFlight : null,
            updatedAt,
          ),
      ),
    ...record.groups
      .filter((group) => group.rate != null)
      .map((group) =>
        db
          .prepare(
            `INSERT INTO uld_airline_group_rate (
             station_code, airline_code, group_id, rate, currency, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(stationCode, record.airlineCode, group.groupId, group.rate, group.currency, updatedAt),
      ),
  ];
  await db.batch(statements);
}

export async function deleteAirlineServices(
  db: SqlDatabase,
  stationCode: string,
  airlineCode: string,
): Promise<boolean> {
  const existing = await db
    .prepare(
      `SELECT service_code FROM uld_airline_service WHERE station_code = ? AND airline_code = ? LIMIT 1`,
    )
    .bind(stationCode, airlineCode)
    .first<{ service_code: string }>();
  if (!existing) return false;
  await db.batch([
    db
      .prepare(`DELETE FROM uld_airline_service WHERE station_code = ? AND airline_code = ?`)
      .bind(stationCode, airlineCode),
    db
      .prepare(`DELETE FROM uld_airline_group_parking WHERE station_code = ? AND airline_code = ?`)
      .bind(stationCode, airlineCode),
    db
      .prepare(`DELETE FROM uld_airline_group_rate WHERE station_code = ? AND airline_code = ?`)
      .bind(stationCode, airlineCode),
    db
      .prepare(`DELETE FROM uld_airline_monthly_charge WHERE station_code = ? AND airline_code = ?`)
      .bind(stationCode, airlineCode),
  ]);
  return true;
}

export function parseAirlineRecord(body: unknown): { record: UldAirlineRecord } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Send the airline service details.' };
  const input = body as Record<string, unknown>;
  const airlineCode = String(input.airlineCode ?? '').trim().toUpperCase();
  const airlineName = String(input.airlineName ?? '').trim();
  if (!/^[A-Z0-9][A-Z0-9./-]{0,31}$/.test(airlineCode)) {
    return { error: 'Choose an airline.' };
  }
  if (airlineName.length > 160) return { error: 'Airline name is too long.' };
  if (!Array.isArray(input.services) || input.services.length === 0) {
    return { error: 'Tick at least one ULD type this airline takes.' };
  }

  const seen = new Set<string>();
  const services: UldServiceInput[] = [];
  const selectedGroups = new Set<string>();
  for (const item of input.services) {
    if (!item || typeof item !== 'object') return { error: 'One of the ULD types is incomplete.' };
    const row = item as Record<string, unknown>;
    const code = String(row.code ?? '').trim().toUpperCase();
    const groupId = String(row.groupId ?? '');
    if (!serviceBelongsToGroup(groupId, code)) {
      return { error: `${code || 'A service'} does not belong to that service group.` };
    }
    const seenKey = `${groupId}:${code}`;
    if (seen.has(seenKey)) return { error: `${code} is selected more than once.` };
    seen.add(seenKey);
    selectedGroups.add(groupId);
    services.push({ groupId, code });
  }

  const groups: UldGroupParking[] = [];
  const seenGroups = new Set<string>();
  const parkingInput = Array.isArray(input.groups) ? input.groups : [];
  for (const item of parkingInput) {
    if (!item || typeof item !== 'object') return { error: 'Complimentary parking is incomplete.' };
    const row = item as Record<string, unknown>;
    const groupId = String(row.groupId ?? '');
    const label = labelForGroup(groupId);
    if (!billableGroups().some((group) => group.id === groupId)) {
      return { error: 'Rate is set on an unknown service.' };
    }
    if (!selectedGroups.has(groupId)) continue;
    if (seenGroups.has(groupId)) return { error: `The rate for ${label} is set more than once.` };
    seenGroups.add(groupId);
    const chargeMonthly = input.monthlyCharge === true;
    let parsedRate: { rate: number } | { error: string } = { rate: 0 };
    if (!chargeMonthly) {
      parsedRate = parseRate(row.rate, label);
      if ('error' in parsedRate) return parsedRate;
    }
    let complimentaryParking = false;
    let complimentaryPerFlight: number | null = null;
    if (groupId === 'containers') {
      complimentaryParking = row.complimentaryParking === true;
      if (complimentaryParking) {
        const value = Number(row.complimentaryPerFlight);
        if (!Number.isInteger(value) || value < 0 || value > 9999) {
          return { error: 'Enter complimentary ULD parking per flight for Containers.' };
        }
        complimentaryPerFlight = value;
      }
    } else if (row.complimentaryParking === true) {
      return { error: 'Complimentary ULD parking is only for Containers.' };
    }
    const currencyText = String(row.currency ?? 'INR').trim().toUpperCase();
    if (currencyText !== 'INR' && currencyText !== 'USD') {
      return { error: `Choose INR or USD for the ${label} rate.` };
    }
    const currency: UldRateCurrency = currencyText === 'USD' ? 'USD' : 'INR';
    groups.push({
      groupId,
      rate: !chargeMonthly && 'rate' in parsedRate ? parsedRate.rate : null,
      currency,
      complimentaryParking,
      complimentaryPerFlight,
    });
  }
  for (const groupId of selectedGroups) {
    if (!seenGroups.has(groupId)) {
      const label = labelForGroup(groupId);
      return { error: input.monthlyCharge === true ? `Select ${label} again.` : `Enter the rate for ${label}.` };
    }
  }
  const monthlyCharge = input.monthlyCharge === true;
  let monthlyAmount: number | null = null;
  if (monthlyCharge) {
    const parsedAmount = parseRate(input.monthlyAmount, 'the monthly charge');
    if ('error' in parsedAmount) return { error: 'Enter the monthly charge amount.' };
    monthlyAmount = parsedAmount.rate;
  }
  return { record: { airlineCode, airlineName, services, groups, monthlyCharge, monthlyAmount } };
}
