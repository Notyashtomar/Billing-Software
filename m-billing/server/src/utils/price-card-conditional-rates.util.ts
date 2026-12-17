import {
  bhsVolumeArrivalSortKey,
  classifyBhsVolumeScope,
  isComprehensiveBhsServiceCode,
  type BhsVolumeFlightInput,
  type BhsVolumeFlightScope,
} from './bhs-volume-schedule.util';

/** One band on a BHS rate card: terminal, domestic/international, and a flight-count range. */
export type PriceCardConditionalRate = {
  terminal: '' | 'T1' | 'T2';
  category: 'Dom' | 'Int';
  fromCount: number;
  /** Null means this count and above. */
  toCount: number | null;
  price: number;
};

export function sanitizePriceCardConditionalRates(raw: unknown): PriceCardConditionalRate[] {
  if (!Array.isArray(raw)) return [];
  const out: PriceCardConditionalRate[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const source = row as Record<string, unknown>;
    const terminalRaw = String(source.terminal ?? '').trim().toUpperCase();
    const terminal = terminalRaw === 'T1' || terminalRaw === 'T2' ? terminalRaw : '';
    const categoryRaw = String(source.category ?? '').trim();
    const category = categoryRaw === 'Dom' || categoryRaw === 'Int' ? categoryRaw : null;
    const fromCount = Math.trunc(Number(source.fromCount));
    const price = Number(source.price);
    if (!category || !Number.isFinite(fromCount) || fromCount < 1) continue;
    if (!Number.isFinite(price) || price < 0) continue;
    const toRaw = source.toCount;
    const toNumber = toRaw == null || toRaw === '' ? null : Math.trunc(Number(toRaw));
    const toCount = toNumber != null && Number.isFinite(toNumber) && toNumber >= fromCount ? toNumber : null;
    out.push({ terminal, category, fromCount, toCount, price });
  }
  return out;
}

function rateMatchesScope(rate: PriceCardConditionalRate, scope: BhsVolumeFlightScope): boolean {
  if (scope === 'domestic_t1') return rate.category === 'Dom' && rate.terminal === 'T1';
  if (scope === 'domestic_t2') return rate.category === 'Dom' && rate.terminal === 'T2';
  if (scope === 'international' || scope === 'charter_international') return rate.category === 'Int';
  if (scope === 'charter_domestic') return rate.category === 'Dom' && rate.terminal === 'T1';
  return false;
}

function bandContains(rate: PriceCardConditionalRate, monthIndex: number): boolean {
  if (monthIndex < rate.fromCount) return false;
  if (rate.toCount == null) return true;
  return monthIndex <= rate.toCount;
}

/** Narrowest matching band wins when two ranges overlap. */
export function conditionalBandForIndex(
  rates: PriceCardConditionalRate[],
  scope: BhsVolumeFlightScope | null,
  monthIndex: number,
): PriceCardConditionalRate | null {
  if (!scope || rates.length === 0 || monthIndex < 1) return null;
  let best: PriceCardConditionalRate | null = null;
  let bestSpan = Number.POSITIVE_INFINITY;
  for (const rate of rates) {
    if (!rateMatchesScope(rate, scope) || !bandContains(rate, monthIndex)) continue;
    const span = rate.toCount == null ? Number.POSITIVE_INFINITY : rate.toCount - rate.fromCount;
    if (!best || span < bestSpan) {
      best = rate;
      bestSpan = span;
    }
  }
  return best;
}

export function conditionalRateForIndex(
  rates: PriceCardConditionalRate[],
  scope: BhsVolumeFlightScope | null,
  monthIndex: number,
): number | null {
  return conditionalBandForIndex(rates, scope, monthIndex)?.price ?? null;
}

/**
 * A band that starts inside a narrower one is labelled from the next flight.
 * "600 and above" overlapping "501 to 600" prints as 601. An earlier band
 * such as "1 to 500" keeps its own start.
 */
function displayFromCount(
  band: PriceCardConditionalRate,
  rates: PriceCardConditionalRate[],
  scope: BhsVolumeFlightScope,
): number {
  const bandSpan = band.toCount == null ? Number.POSITIVE_INFINITY : band.toCount - band.fromCount;
  let from = band.fromCount;
  for (const other of rates) {
    if (other === band || other.toCount == null || !rateMatchesScope(other, scope)) continue;
    const otherSpan = other.toCount - other.fromCount;
    const coversThisStart = other.fromCount <= band.fromCount && other.toCount >= band.fromCount;
    if (otherSpan < bandSpan && coversThisStart && other.toCount + 1 > from) {
      from = other.toCount + 1;
    }
  }
  return from;
}

type ConditionalFlight = BhsVolumeFlightInput & {
  rateMatch?: { conditionalRates?: PriceCardConditionalRate[]; serviceCode?: string } | null;
};

export type ConditionalRateHit = {
  price: number;
  /** First flight number printed on the invoice line. */
  fromCount: number;
  /** Last flight number. Null only when the month total is unknown. */
  toCount: number | null;
  scope: BhsVolumeFlightScope;
  /** Flights counted in this terminal and category. The open band ends here. */
  scopeCount: number;
};

function flightCancelled(flight: ConditionalFlight): boolean {
  const snap = flight.operationalSnapshot ?? {};
  if (snap.isCancelled === true || snap.cancelled === true || snap.flightCancelled === true) {
    return true;
  }
  return (flight.validationResults ?? []).some(
    (result) => result.rule === 'not_cancelled' && result.passed === false,
  );
}

/**
 * Domestic flight whose terminal is not T1 or T2. When the card has domestic
 * bands for only one terminal, those flights join that count instead of a zero line.
 */
function singleTerminalDomesticScope(
  snap: Record<string, unknown> | null | undefined,
  rates: PriceCardConditionalRate[],
): BhsVolumeFlightScope | null {
  const category = String(
    snap?.categoryOfFlight ?? snap?.Cate_of_Flight ?? snap?.flightCategory ?? snap?.domInt ?? '',
  )
    .trim()
    .toLowerCase();
  if (!category.includes('domestic') || category.includes('international')) return null;
  const compact = category.replace(/[^a-z]/g, '');
  if (compact.includes('domint') || compact.includes('intdom')) return null;
  const terminals = new Set(
    rates.filter((rate) => rate.category === 'Dom').map((rate) => rate.terminal),
  );
  if (terminals.size !== 1) return null;
  const terminal = [...terminals][0];
  if (terminal === 'T2') return 'domestic_t2';
  if (terminal === 'T1' || terminal === '') return 'domestic_t1';
  return null;
}

function scopeForConditionalFlight(flight: ConditionalFlight): BhsVolumeFlightScope | null {
  const classified = classifyBhsVolumeScope(flight.operationalSnapshot);
  if (classified) return classified;
  return singleTerminalDomesticScope(
    flight.operationalSnapshot,
    flight.rateMatch?.conditionalRates ?? [],
  );
}

/**
 * Month position inside one terminal and category, for cards that saved conditional rates.
 * Flights with no conditional rates are ignored, so airlines on a flat price are unchanged.
 * One band is one invoice line: the price and the printed range come from the same count.
 */
export function resolveConditionalRateHits(
  flights: ConditionalFlight[],
): Map<string, ConditionalRateHit> {
  const hits = new Map<string, ConditionalRateHit>();
  const groups = new Map<string, ConditionalFlight[]>();
  for (const flight of flights) {
    const rates = flight.rateMatch?.conditionalRates;
    if (!rates || rates.length === 0) continue;
    if (flight.sourceType && flight.sourceType !== 'scheduled_flight') continue;
    if (!isComprehensiveBhsServiceCode(flight.rateMatch?.serviceCode)) continue;
    if (flightCancelled(flight)) continue;
    const scope = scopeForConditionalFlight(flight);
    if (!scope) continue;
    const list = groups.get(scope) ?? [];
    list.push(flight);
    groups.set(scope, list);
  }
  for (const [scopeKey, list] of groups) {
    const scope = scopeKey as BhsVolumeFlightScope;
    list.sort((a, b) => bhsVolumeArrivalSortKey(a).localeCompare(bhsVolumeArrivalSortKey(b)));
    list.forEach((flight, offset) => {
      const rates = flight.rateMatch?.conditionalRates ?? [];
      const band = conditionalBandForIndex(rates, scope, offset + 1);
      if (!band) return;
      const fromCount = displayFromCount(band, rates, scope);
      hits.set(flight.id, {
        price: band.price,
        fromCount,
        toCount: band.toCount == null ? list.length : band.toCount,
        scope,
        scopeCount: list.length,
      });
    });
  }
  return hits;
}

export function resolveConditionalRatePrices(
  flights: ConditionalFlight[],
): Map<string, number> {
  const hits = new Map<string, number>();
  for (const [id, hit] of resolveConditionalRateHits(flights)) hits.set(id, hit.price);
  return hits;
}
