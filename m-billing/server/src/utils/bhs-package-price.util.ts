import {
  aircraftTokenMatchesFlight,
  isClassicNarrowBody200Sibling,
  normalizeStoredFlightCategory,
  pickBestRateCardForFlight,
  rateCardAircraftTokens,
  rateCardMatchesFlightCategory,
  selectSharedIcaoRateCards,
} from './aircraft-type-match.util';
import { priceCardIsTariffCode } from './aircraft-tariff-code.util';
import type { BillingCurrency } from './billing-currency.util';

export type BhsPackagePriceRow = {
  aircraftType: string;
  category: string;
  price?: number | null;
  validFrom?: Date | string;
  /** Band / package wording when aircraftType holds the real aircraft name. */
  remarks?: string | null;
  /** Yearly increase already applied to `price` (replaces the CYI remark tag). */
  annualIncreaseApplied?: {
    contractNumber?: string | null;
    validFrom: Date | string;
    percent: number;
    steps: number;
  } | null;
  /** Missing means scheduled, so older cards keep pricing turnaround flights. */
  flightOperation?: 'scheduled' | 'additional' | null;
  incrementalFlightsActive?: boolean | null;
  incrementalPrice?: number | null;
  /** Missing or single: this card prices only aircraftType. */
  aircraftScope?: 'single' | 'multiple' | 'contract' | null;
  /** Copied through so enrichment can store bands. Not used when choosing the row. */
  conditionalRates?: Array<{
    terminal: '' | 'T1' | 'T2';
    category: 'Dom' | 'Int';
    fromCount: number;
    toCount: number | null;
    price: number;
  }> | null;
};

function compactAircraft(value: string): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** B737-800 / B737-DOM / B787-900 → B737 / B787 family token. B77F → B777F. */
export function bhsAircraftFamily(raw: string): string {
  const compact = compactAircraft(raw);
  if (compact === 'B77F' || compact === '77F' || compact === 'B777F') return 'B777F';
  const match = compact.match(/^(A3\d{2}|A380|A350|B7\d{2}|Q400|ATR\d{2,3}|CRJ\d{0,3}|E1\d{2})/);
  return match?.[1] ?? '';
}

function isAncillaryBhsLabel(label: string): boolean {
  return /PAX\s*COACH|CREW\s*COACH|WATER|DEEP\s*CLEAN|DISINFECT|HEADSET|DEPORT|ULD|CARGO\s*SUPER|CLEANING/i.test(
    label,
  );
}

function isHandlingBandLabel(label: string): boolean {
  return /FLIGHT\s*PER\s*MONTH|RAMP\s*HANDLING|COMPREHENSIVE|TERMINAL\s*HANDLING|LOAD\s*CONTROL/i.test(
    label,
  );
}

function latestPriced(rows: BhsPackagePriceRow[]): BhsPackagePriceRow {
  return [...rows].sort((a, b) => String(b.validFrom ?? '').localeCompare(String(a.validFrom ?? '')))[0];
}

function packageSearchText(entry: BhsPackagePriceRow): string {
  return `${entry.aircraftType ?? ''} ${entry.remarks ?? ''}`;
}

function isComprehensiveLabel(label: string): boolean {
  return /COMPREHENSIVE/i.test(label) && !/\bRAMP\b/i.test(label);
}

function isRampLabel(label: string): boolean {
  return /\bRAMP\b/i.test(label);
}

/** Cargo freighter cards: TRND / Turnaround is the base package; Transit/Technical are variants. */
function isTurnaroundPackageLabel(label: string): boolean {
  return (
    (/\bTRND\b/i.test(label) || /TURNAROUND/i.test(label)) &&
    !/TRANSIT|TANSIT|TRNSIT|TECHNICAL/i.test(label)
  );
}

function isVariantHandlingPackageLabel(label: string): boolean {
  return /TRANSIT|TANSIT|TRNSIT|TECHNICAL/i.test(label);
}

/** AF-style volume notes left on remarks — prefer the plain group rate for matching. */
function isFlightCountConditionLabel(label: string): boolean {
  return (
    /flight\s*(s)?\s*(less|greater|more)\s*than\s*\d+/i.test(label) ||
    /\[\s*\d+\s*[-–]\s*\d+/i.test(label) ||
    /\d+\s*[-–]\s*\d+\s*flt/i.test(label) ||
    /\d+\s*[-–]\s*above/i.test(label) ||
    /\d+\s+and\s+above/i.test(label) ||
    /\d+\s*-\s*above/i.test(label) ||
    /\b\d+\s*flt\b/i.test(label)
  );
}

/** "1-500" / "1–150". Higher bands such as 501-600 are not the base package. */
function openingVolumeBand(label: string): { to: number } | null {
  const match = label.match(/(?:^|[^\d])1\s*[-–]\s*(\d+)/);
  if (!match) return null;
  const to = Number(match[1]);
  return Number.isFinite(to) ? { to } : null;
}

function sameFlightCategory(entryCategory: string, flightCategory: string): boolean {
  return rateCardMatchesFlightCategory({ category: entryCategory }, flightCategory);
}

/**
 * Base BHS package when several rows share one aircraft (or band labels).
 * Prefers comprehensive opening band with the widest cap (Dom 1-500 ahead of
 * 1-400). Step bands stay on the card for the contract volume schedule.
 * Freighter cards: prefer TRND/Turnaround over Transit/Technical variants.
 */
function pickBaseHandlingBand(rows: BhsPackagePriceRow[], flightCategory: string): BhsPackagePriceRow {
  const flightCat = normalizeStoredFlightCategory(flightCategory);
  const exactCategory = flightCat
    ? rows.filter((entry) => normalizeStoredFlightCategory(entry.category) === flightCat)
    : [];
  const sameCategory = rows.filter((entry) => sameFlightCategory(entry.category, flightCategory));
  const pool =
    exactCategory.length > 0 ? exactCategory : sameCategory.length > 0 ? sameCategory : rows;
  const opening = pool.filter((entry) => {
    const text = packageSearchText(entry);
    if (!isComprehensiveLabel(text) || isRampLabel(text)) return false;
    return openingVolumeBand(text) != null;
  });
  if (opening.length > 0) {
    return [...opening].sort((a, b) => {
      const span =
        (openingVolumeBand(packageSearchText(b))?.to ?? 0) -
        (openingVolumeBand(packageSearchText(a))?.to ?? 0);
      if (span !== 0) return span;
      return String(b.validFrom ?? '').localeCompare(String(a.validFrom ?? ''));
    })[0];
  }
  const comprehensive = pool.filter((entry) => {
    const text = packageSearchText(entry);
    return isComprehensiveLabel(text) && !isRampLabel(text);
  });
  if (comprehensive.length > 0) return latestPriced(comprehensive);

  const turnaround = pool.filter((entry) => isTurnaroundPackageLabel(packageSearchText(entry)));
  if (turnaround.length > 0) return latestPriced(turnaround);

  const withoutFlightCountCondition = pool.filter(
    (entry) => !isFlightCountConditionLabel(packageSearchText(entry)),
  );
  if (withoutFlightCountCondition.length > 0) {
    const nonVariant = withoutFlightCountCondition.filter(
      (entry) => !isVariantHandlingPackageLabel(packageSearchText(entry)),
    );
    if (nonVariant.length > 0) return latestPriced(nonVariant);
    return latestPriced(withoutFlightCountCondition);
  }

  const nonVariant = pool.filter((entry) => !isVariantHandlingPackageLabel(packageSearchText(entry)));
  if (nonVariant.length > 0) return latestPriced(nonVariant);

  return latestPriced(pool);
}

function narrowBody200SiblingRows(
  priced: BhsPackagePriceRow[],
  flightAircraft: string,
  categoryOfFlight: string,
): BhsPackagePriceRow[] {
  const hits = priced.filter((entry) =>
    rateCardAircraftTokens(entry).some((token) =>
      isClassicNarrowBody200Sibling(flightAircraft, token),
    ),
  );
  const sameCategory = hits.filter((entry) =>
    sameFlightCategory(entry.category, categoryOfFlight),
  );
  return sameCategory.length > 0 ? sameCategory : hits;
}

function collectAircraftMatches(
  priced: BhsPackagePriceRow[],
  flightAircraft: string,
  categoryOfFlight: string,
  contractAircraft?: string[] | null,
): BhsPackagePriceRow[] {
  return priced.filter((entry) => {
    const hit = pickBestRateCardForFlight(
      [entry],
      flightAircraft,
      categoryOfFlight,
      undefined,
      contractAircraft,
    );
    return hit != null;
  });
}

/** FHR type of handling "Additional" — not a remarks mention of additional charges. */
export function isAdditionalBhsFlight(operationalData: Record<string, unknown>): boolean {
  const handling = [
    operationalData.typeOfHandling,
    operationalData.TypeofHandling,
    operationalData.typeofHandling,
    operationalData.ops,
    operationalData.opsType,
    operationalData.typeOfFlight,
    operationalData.Typeofflight,
  ]
    .map((value) => String(value ?? '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ');
  return /\badditional\b/.test(handling);
}

export function selectBhsEntriesForFlightOperation<T extends { flightOperation?: string | null }>(
  entries: T[],
  additionalFlight: boolean,
): T[] {
  const additional = entries.filter((entry) => entry.flightOperation === 'additional');
  const scheduled = entries.filter((entry) => entry.flightOperation !== 'additional');
  if (additionalFlight) return additional.length > 0 ? additional : scheduled;
  return scheduled;
}

/** BHS turnaround price lives on the price-card airline row (columns D/E), not on service rate cards. */
export function pickBhsPackagePriceEntry(
  entries: BhsPackagePriceRow[],
  flightAircraft: string,
  categoryOfFlight: string,
  tariffCode?: string | null,
  icaoOf?: (aircraftType: string) => string | null,
  contractAircraft?: string[] | null,
): BhsPackagePriceRow | null {
  const priced = entries.filter((entry) => {
    const flat = entry.price != null && Number.isFinite(Number(entry.price)) && Number(entry.price) > 0;
    const conditional = Array.isArray(entry.conditionalRates) && entry.conditionalRates.length > 0;
    return flat || conditional;
  });
  if (priced.length === 0) return null;

  if (/cargo/i.test(categoryOfFlight)) {
    const family = bhsAircraftFamily(flightAircraft);
    const freighterHits = priced.filter((entry) => {
      const compact = compactAircraft(entry.aircraftType);
      if (!compact.endsWith('F') || compact.includes('P2F')) return false;
      if (family && compact.includes(family)) return true;
      return aircraftTokenMatchesFlight(flightAircraft, entry.aircraftType);
    });
    if (freighterHits.length === 1) return freighterHits[0];
    if (freighterHits.length > 1) return pickBaseHandlingBand(freighterHits, categoryOfFlight);
  }

  const aircraftMatches = collectAircraftMatches(
    priced,
    flightAircraft,
    categoryOfFlight,
    contractAircraft,
  );
  if (aircraftMatches.length === 1) return aircraftMatches[0];
  if (aircraftMatches.length > 1) {
    return pickBaseHandlingBand(aircraftMatches, categoryOfFlight);
  }

  const ignoreCategory = priced.map((entry) => ({ ...entry, category: '' }));
  const anyCategoryMatches = collectAircraftMatches(
    ignoreCategory,
    flightAircraft,
    '',
    contractAircraft,
  );
  if (anyCategoryMatches.length === 1) {
    return (
      priced.find((entry) => entry.aircraftType === anyCategoryMatches[0].aircraftType) ??
      anyCategoryMatches[0]
    );
  }
  if (anyCategoryMatches.length > 1) {
    const restored = anyCategoryMatches.map(
      (hit) => priced.find((entry) => entry.aircraftType === hit.aircraftType) ?? hit,
    );
    return pickBaseHandlingBand(restored, categoryOfFlight);
  }

  // A321-200 and A320-200 share one rate when the airline priced only one of them.
  const sibling = narrowBody200SiblingRows(priced, flightAircraft, categoryOfFlight);
  if (sibling.length === 1) return sibling[0];
  if (sibling.length > 1) return pickBaseHandlingBand(sibling, categoryOfFlight);

  const family = bhsAircraftFamily(flightAircraft);
  if (family) {
    // A cargo flight typed "B777" is the freighter, not the passenger B777-300.
    if (/cargo/i.test(categoryOfFlight)) {
      const freighterHits = priced.filter((entry) => {
        const compact = compactAircraft(entry.aircraftType);
        return compact.includes(family) && compact.endsWith('F') && !compact.includes('P2F');
      });
      if (freighterHits.length === 1) return freighterHits[0];
      if (freighterHits.length > 1) return pickBaseHandlingBand(freighterHits, categoryOfFlight);
    }
    const familyHits = priced.filter((entry) => {
      const entryFamily = bhsAircraftFamily(entry.aircraftType);
      if (entryFamily === family) return true;
      const compact = compactAircraft(entry.aircraftType);
      // B777F contains B777, but it is its own family.
      if (!compact.includes(family) || (entryFamily && entryFamily !== family)) return false;
      return true;
    });
    if (familyHits.length === 1) return familyHits[0];
    if (familyHits.length > 1) return pickBaseHandlingBand(familyHits, categoryOfFlight);
  }

  if (icaoOf) {
    const categoryPriced = priced.filter((entry) =>
      sameFlightCategory(entry.category, categoryOfFlight),
    );
    const categoryPeers = selectSharedIcaoRateCards(categoryPriced, flightAircraft, icaoOf);
    const peers =
      categoryPeers.length > 0
        ? categoryPeers
        : selectSharedIcaoRateCards(priced, flightAircraft, icaoOf);
    if (peers.length === 1) return peers[0];
    if (peers.length > 1) return pickBaseHandlingBand(peers, categoryOfFlight);
  }

  const letter = String(tariffCode ?? '').trim().toUpperCase();
  if (/^[A-F]$/.test(letter)) {
    const codeHits = priced.filter((entry) => priceCardIsTariffCode(entry.aircraftType, letter));
    const categoryHits = codeHits.filter((entry) =>
      sameFlightCategory(entry.category, categoryOfFlight),
    );
    const pool = categoryHits.length > 0 ? categoryHits : codeHits;
    if (pool.length === 1) return pool[0];
    if (pool.length > 1) return pickBaseHandlingBand(pool, categoryOfFlight);
  }

  const handling = priced.filter(
    (entry) =>
      (isHandlingBandLabel(entry.aircraftType) || isHandlingBandLabel(entry.remarks ?? '')) &&
      !isAncillaryBhsLabel(entry.aircraftType) &&
      !isAncillaryBhsLabel(entry.remarks ?? ''),
  );
  if (handling.length > 0) return pickBaseHandlingBand(handling, categoryOfFlight);

  return null;
}

export function packagePriceFromEntry(entry: BhsPackagePriceRow | null): number | undefined {
  const price = Number(entry?.price);
  if (Number.isFinite(price) && price > 0) return price;
  const first = entry?.conditionalRates?.find((row) => Number(row.price) > 0);
  return first ? Number(first.price) : undefined;
}

export type BhsScheduledPricingBasis = 'bhs_package' | 'rate_card';

/**
 * BHS scheduled-flight unit price:
 * - USD airlines: BHS rate cards (unitPriceUSD) are authoritative; package D/E may hold stale INR.
 * - INR airlines: package turnaround price (D/E) wins when set; else rate card.
 */
export function resolveBhsScheduledUnitPrice(opts: {
  bhsPackagePrice?: number | null;
  unitPriceFromRateCard?: number | null;
  billingCurrency: BillingCurrency;
}): { unitPrice?: number; pricingBasis?: BhsScheduledPricingBasis } {
  const packagePrice =
    opts.bhsPackagePrice != null &&
    Number.isFinite(Number(opts.bhsPackagePrice)) &&
    Number(opts.bhsPackagePrice) > 0
      ? Number(opts.bhsPackagePrice)
      : undefined;
  const rateCardPrice =
    opts.unitPriceFromRateCard != null &&
    Number.isFinite(Number(opts.unitPriceFromRateCard)) &&
    Number(opts.unitPriceFromRateCard) > 0
      ? Number(opts.unitPriceFromRateCard)
      : undefined;

  if (rateCardPrice != null && opts.billingCurrency === 'USD') {
    return { unitPrice: rateCardPrice, pricingBasis: 'rate_card' };
  }
  if (packagePrice != null) {
    return { unitPrice: packagePrice, pricingBasis: 'bhs_package' };
  }
  if (rateCardPrice != null) {
    return { unitPrice: rateCardPrice, pricingBasis: 'rate_card' };
  }
  return {};
}
