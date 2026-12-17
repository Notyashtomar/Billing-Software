const STOP_WORDS = new Set([
  'A',
  'AN',
  'THE',
  'OF',
  'FOR',
  'AND',
  'OR',
  'TO',
  'WITH',
  'WITHOUT',
  'IN',
  'ON',
  'BY',
  'FROM',
  'AT',
  'PER',
  'INCLUDING',
  'WHEREVER',
  'APPLICABLE',
  'INTO',
  'OVER',
  'THAN',
  'ITS',
  'AS',
  'WITHIN',
  'SAME',
  'PROVIDED',
]);

const KNOWN_QUALIFIERS: Record<string, string> = {
  'NARROW BODY': 'NB',
  NARROWBODY: 'NB',
  NARROW: 'NB',
  'WIDE BODY': 'WB',
  WIDEBODY: 'WB',
  WIDE: 'WB',
  LONG: 'LONG',
  SHORT: 'SHORT',
};

export class EquipmentCodeConflict extends Error {
  readonly code: string;

  constructor(code: string) {
    super(
      `Code ${code} is already used. Each equipment, service, and manpower needs its own code.`,
    );
    this.name = 'EquipmentCodeConflict';
    this.code = code;
  }
}

export type EquipmentCodeSource = {
  id: string;
  description?: string | null;
  itemNo?: string | null;
  sortIndex?: number | null;
};

export type PlannedEquipmentCode = {
  id: string;
  previousCode: string;
  code: string;
};

/** Store codes in one form so "gpu" and "GPU" are the same code. */
export function normalizeEquipmentCode(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/&/g, '')
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function words(value: string): string[] {
  return value
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .split(/[^A-Z0-9]+/)
    .filter((word) => word && !STOP_WORDS.has(word));
}

function spaced(value: string): string {
  return value
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Short name in the ACU / GPU style. Empty when the description is blank. */
export function equipmentMnemonic(description: string): string {
  const trimmed = description.trim();
  if (!trimmed) return '';

  const { name, qualifiers } = extractQualifiers(trimmed);
  let base = initials(name);
  if (!base) base = initials(qualifiers.join(' '));
  if (!base) {
    base = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }
  const suffix: string[] = [];
  for (const qualifier of qualifiers) {
    const code = qualifierCode(qualifier);
    if (code && !suffix.includes(code)) suffix.push(code);
  }
  for (const number of words(name)) {
    if (/^\d+$/.test(number) && !suffix.includes(number)) suffix.push(number);
  }
  let code = suffix.length > 0 ? `${base}-${suffix.join('-')}` : base;
  if (code.length > 20) code = code.slice(0, 20).replace(/-$/, '');
  return code;
}

export function allocateEquipmentCode(description: string, taken: ReadonlySet<string>): string {
  const base = equipmentMnemonic(description) || 'ITEM';
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/**
 * Code to save for one row.
 * A typed code is kept after it is normalised. A blank code is made from the description.
 * `taken` is every other row's code, not this row's current code.
 */
export function resolveEquipmentMasterCode(
  input: { itemNo?: string | null; description?: string | null },
  taken: ReadonlySet<string>,
): string {
  const typed = normalizeEquipmentCode(input.itemNo);
  if (typed) {
    if (taken.has(typed)) throw new EquipmentCodeConflict(typed);
    return typed;
  }
  const description = String(input.description ?? '').trim();
  if (!description) return '';
  return allocateEquipmentCode(description, taken);
}

/** One new code per row, from the description, unique across the catalog. */
export function planEquipmentMasterCodes(rows: EquipmentCodeSource[]): PlannedEquipmentCode[] {
  const ordered = [...rows].sort((a, b) => {
    const sort = Number(a.sortIndex ?? 0) - Number(b.sortIndex ?? 0);
    if (sort !== 0) return sort;
    const byName = String(a.description ?? '').localeCompare(String(b.description ?? ''), undefined, {
      sensitivity: 'base',
    });
    if (byName !== 0) return byName;
    return a.id.localeCompare(b.id);
  });

  const taken = new Set<string>();
  return ordered.map((row) => {
    const description = String(row.description ?? '').trim();
    const previous = normalizeEquipmentCode(row.itemNo);
    let code = '';
    if (description) code = allocateEquipmentCode(description, taken);
    else if (previous && !taken.has(previous)) code = previous;
    else code = allocateEquipmentCode('ITEM', taken);
    taken.add(code);
    return {
      id: row.id,
      previousCode: String(row.itemNo ?? '').trim(),
      code,
    };
  });
}

function initials(value: string): string {
  return stem(words(value), value);
}

function isAcronym(word: string, original: string): boolean {
  const source = original
    .split(/[^A-Za-z0-9]+/)
    .find((token) => token.toUpperCase() === word);
  return Boolean(source && source === source.toUpperCase() && /[A-Z]/.test(source));
}

/** A number in the name stays in the code. It is not shortened to its first digit. */
function stem(list: string[], original: string): string {
  const wordsOnly = list.filter((word) => !/^\d+$/.test(word)).slice(0, 4);
  if (wordsOnly.length === 0) return '';
  if (wordsOnly.length === 1) {
    const word = wordsOnly[0];
    if (word.length <= 4 || (/\d/.test(word) && word.length <= 8)) return word;
    return word.slice(0, 3);
  }
  return wordsOnly
    .map((word) => {
      if (word.length <= 2) return word;
      if (word.length <= 4 && isAcronym(word, original)) return word;
      if (/\d/.test(word) && word.length <= 8) return word;
      return word[0];
    })
    .join('');
}

function qualifierCode(value: string): string {
  const phrase = spaced(value);
  if (!phrase) return '';
  if (KNOWN_QUALIFIERS[phrase]) return KNOWN_QUALIFIERS[phrase];
  const squashed = phrase.replace(/ /g, '');
  if (KNOWN_QUALIFIERS[squashed]) return KNOWN_QUALIFIERS[squashed];
  if (squashed.length <= 8) return squashed;
  const first = words(phrase)[0];
  if (first && KNOWN_QUALIFIERS[first]) return KNOWN_QUALIFIERS[first];
  return '';
}

function looksLikeQualifier(value: string): boolean {
  const phrase = spaced(value);
  if (!phrase) return false;
  if (KNOWN_QUALIFIERS[phrase] || KNOWN_QUALIFIERS[phrase.replace(/ /g, '')]) return true;
  if (/^\d/.test(phrase)) return true;
  const tokens = phrase.split(' ');
  return tokens.length === 1 && tokens[0].length <= 6;
}

function extractQualifiers(description: string): { name: string; qualifiers: string[] } {
  const qualifiers: string[] = [];
  let rest = description;
  for (let guard = 0; guard < 6 && /[([].+[\])]/.test(rest); guard += 1) {
    const next = rest.replace(/[(\[]([^()\]]*)[)\]]/g, (_, inner: string) => {
      if (String(inner ?? '').trim()) qualifiers.push(String(inner).trim());
      return ' ';
    });
    if (next === rest) break;
    rest = next;
  }
  const split = splitTrailingQualifiers(rest);
  qualifiers.push(...split.qualifiers);
  return { name: split.name, qualifiers };
}

function splitTrailingQualifiers(value: string): { name: string; qualifiers: string[] } {
  const parts = value
    .split(/\s*[-–—]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return { name: value, qualifiers: [] };
  const qualifiers: string[] = [];
  let end = parts.length;
  while (end > 1 && looksLikeQualifier(parts[end - 1] ?? '')) {
    qualifiers.unshift(parts[end - 1] ?? '');
    end -= 1;
  }
  if (qualifiers.length === 0 || words(parts.slice(0, end).join(' ')).length === 0) {
    return { name: value, qualifiers: [] };
  }
  return { name: parts.slice(0, end).join(' '), qualifiers };
}
