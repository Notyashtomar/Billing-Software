/**
 * Flight type → Aircraft Master → ICAO aerodrome letter (A–F).
 * A row whose ICAO is a designator (A333) walks to a shorter parent type
 * that stores the letter. Blank ICAO uses the category code when that is a letter.
 */

export type AircraftMasterTariffRow = {
  aircraftType?: string | null;
  icaoCode?: string | null;
  categoryCode?: string | null;
  stationCode?: string | null;
  /** "Yes" on the aircraft master status column. Blank counts as active. */
  activeSecondary?: string | null;
};

const AERODROME_LETTER = /^[A-F]$/;

function compactType(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** B737-800 and 737-800 share a key; the Boeing "B" before digits is optional. */
function lookupKeys(raw: string): string[] {
  const compact = compactType(raw);
  const keys: string[] = [];
  const add = (key: string) => {
    if (key.length >= 3 && !keys.includes(key)) keys.push(key);
  };
  add(compact);
  add(compact.replace(/^B(?=\d)/, ''));
  return keys;
}

function aerodromeLetter(value: string | null | undefined): string {
  const text = String(value ?? '').trim().toUpperCase();
  return AERODROME_LETTER.test(text) ? text : '';
}

function rowLetter(row: AircraftMasterTariffRow): string {
  const icao = aerodromeLetter(row.icaoCode);
  if (icao) return icao;
  const icaoText = String(row.icaoCode ?? '').trim();
  if (icaoText) return '';
  return aerodromeLetter(row.categoryCode);
}

function stationBonus(row: AircraftMasterTariffRow, stationCode: string | undefined): number {
  const station = String(stationCode ?? '').trim().toUpperCase();
  const rowStation = String(row.stationCode ?? '').trim().toUpperCase();
  if (station && rowStation === station) return 20;
  return 0;
}

function rowIsActive(row: AircraftMasterTariffRow): boolean {
  const flag = String(row.activeSecondary ?? '').trim().toLowerCase();
  if (!flag) return true;
  return flag === 'yes' || flag === 'y' || flag === 'active' || flag === 'true' || flag === '1';
}

/**
 * ICAO value stored on Aircraft Master for this type (wake letter "C" or
 * designator "A321"). Exact type wins over a shorter parent. Blank ICAO
 * is not filled from the category code — that column is a separate field.
 */
export function resolveStoredIcaoCode(
  aircraftType: string,
  rows: AircraftMasterTariffRow[],
  stationCode?: string,
): string | null {
  const flightKeys = lookupKeys(aircraftType);
  if (flightKeys.length === 0 || rows.length === 0) return null;

  let bestCode = '';
  let bestScore = 0;
  for (const row of rows) {
    const code = String(row.icaoCode ?? '').trim().toUpperCase();
    if (!code) continue;
    const keys = lookupKeys(String(row.aircraftType ?? ''));
    for (const key of keys) {
      let score = 0;
      if (flightKeys.some((flightKey) => flightKey === key)) score = 10000 + key.length;
      else if (flightKeys.some((flightKey) => flightKey.startsWith(key) && key.length >= 4)) {
        score = 1000 + key.length;
      }
      if (score <= 0) continue;
      score += stationBonus(row, stationCode);
      if (rowIsActive(row)) score += 50;
      if (score > bestScore) {
        bestScore = score;
        bestCode = code;
      }
    }
  }
  return bestCode || null;
}

/**
 * ICAO letter for a flight type. Null when the master has no usable letter,
 * so billing keeps the existing type / family match.
 */
export function resolveAircraftTariffCode(
  flightAircraft: string,
  rows: AircraftMasterTariffRow[],
  stationCode?: string,
): string | null {
  const flightKeys = lookupKeys(flightAircraft);
  if (flightKeys.length === 0 || rows.length === 0) return null;

  let best: { row: AircraftMasterTariffRow; score: number; key: string } | null = null;
  for (const row of rows) {
    const keys = lookupKeys(String(row.aircraftType ?? ''));
    for (const key of keys) {
      let score = 0;
      if (flightKeys.some((flightKey) => flightKey === key)) score = 10000 + key.length;
      else if (flightKeys.some((flightKey) => flightKey.startsWith(key) && key.length >= 4)) {
        score = 1000 + key.length;
      }
      if (score <= 0) continue;
      score += stationBonus(row, stationCode);
      if (rowLetter(row)) score += 500;
      if (!best || score > best.score) best = { row, score, key };
    }
  }
  if (!best) return null;

  const direct = rowLetter(best.row);
  if (direct) return direct;

  const matchedKeys = lookupKeys(String(best.row.aircraftType ?? ''));
  let parentLetter = '';
  let parentScore = 0;
  for (const row of rows) {
    if (row === best.row) continue;
    const letter = rowLetter(row);
    if (!letter) continue;
    for (const key of lookupKeys(String(row.aircraftType ?? ''))) {
      const shared = matchedKeys.includes(key);
      const prefix = matchedKeys.some(
        (matched) => matched.startsWith(key) && key.length < matched.length && key.length >= 4,
      );
      if (!shared && !prefix) continue;
      const score = (shared ? 10000 : 0) + key.length + stationBonus(row, stationCode);
      if (score > parentScore) {
        parentScore = score;
        parentLetter = letter;
      }
    }
  }
  if (parentLetter) return parentLetter;

  // Family fallback: the flight says only "B777" / "B787" and the master row of
  // that name has no letter. Use the letter the family's variants agree on
  // (777-200, 777-300ER, B777-300ER … → E). Mixed families (777-8 is F) take the
  // letter carried by most variants.
  return familyLetter(flightKeys, rows);
}

function familyLetter(flightKeys: string[], rows: AircraftMasterTariffRow[]): string | null {
  const votes = new Map<string, number>();
  for (const row of rows) {
    const letter = rowLetter(row);
    if (!letter) continue;
    const rowKeys = lookupKeys(String(row.aircraftType ?? ''));
    const isVariant = rowKeys.some((key) =>
      flightKeys.some((flightKey) => key.startsWith(flightKey) && key.length > flightKey.length),
    );
    if (isVariant) votes.set(letter, (votes.get(letter) ?? 0) + 1);
  }
  let bestLetter = '';
  let bestVotes = 0;
  for (const [letter, count] of votes) {
    if (count > bestVotes) {
      bestVotes = count;
      bestLetter = letter;
    }
  }
  return bestLetter || null;
}

/** Rate-card aircraft type that is only an ICAO letter, e.g. "Code C" or "C". */
export function priceCardIsTariffCode(aircraftType: string, letter: string): boolean {
  const code = letter.trim().toUpperCase();
  if (!AERODROME_LETTER.test(code)) return false;
  const parts = aircraftType
    .split(/[/,]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const candidates = parts.length > 0 ? parts : [aircraftType];
  return candidates.some((part) => {
    const compact = compactType(part);
    return (
      compact === code ||
      compact === `CODE${code}` ||
      compact === `ICAO${code}` ||
      compact === `CAT${code}` ||
      compact === `CATEGORY${code}`
    );
  });
}
