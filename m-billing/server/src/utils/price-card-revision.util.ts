/**
 * Dated price revision for an airline's BHS price cards.
 *
 * A card that is in force on the effective date is split: the old price ends
 * the day before, and a copy with the new price starts on the effective date.
 * A card that already starts on that date is repriced in place. Cards that
 * ended earlier or start later are left alone.
 */

export type RevisionCard = {
  id: string;
  aircraftType: string;
  category: string;
  flightOperation?: string | null;
  currencyCode?: string | null;
  price?: number | null;
  validFrom: Date | string;
  validTo: Date | string;
};

export type RevisionAction = 'split' | 'reprice' | 'skip';

export type RevisionRow = {
  id: string;
  aircraftType: string;
  category: string;
  flightOperation: string;
  currencyCode: string;
  validFrom: string;
  validTo: string;
  currentPrice: number | null;
  newPrice: number | null;
  action: RevisionAction;
  /** Why a row is skipped. Empty for split and reprice. */
  reason: string;
  /** Priced and in force on the effective date, so the user may revise it. */
  eligible: boolean;
};

export type RevisionInput = {
  /** YYYY-MM-DD. First day the new price applies. */
  effectiveDate: string;
  /** Percent change applied to every included row. Negative lowers the price. */
  percent?: number | null;
  /** New price typed for one row. Wins over the percent. */
  overrides?: Record<string, number>;
  /** Rows the user unticked. */
  excludeIds?: string[];
};

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function revisionYmd(value: Date | string | null | undefined): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  const match = String(value ?? '').match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? '';
}

/** Rupees are whole numbers. Other currencies keep two decimals. */
export function roundRevisedPrice(amount: number, currencyCode?: string | null): number {
  const currency = String(currencyCode ?? 'INR').trim().toUpperCase() || 'INR';
  const factor = currency === 'INR' ? 1 : 100;
  // The nudge keeps an exact half (95,944.5 or 705.375) rounding up despite float error.
  return Math.round((amount + 1e-9) * factor) / factor;
}

/** Last instant of the day before the effective date. */
export function dayBeforeEnd(effectiveDate: string): Date {
  return new Date(new Date(`${effectiveDate}T00:00:00.000Z`).getTime() - 1);
}

/**
 * `requireChange` is off for a first preview, where the user only wants to see
 * which rows are in force on the date before entering prices.
 */
export function revisionInputError(
  input: RevisionInput,
  opts: { requireChange?: boolean } = {},
): string | null {
  if (!YMD.test(String(input.effectiveDate ?? ''))) return 'Choose the date the new prices start.';
  if (Number.isNaN(new Date(`${input.effectiveDate}T00:00:00.000Z`).getTime())) {
    return 'Choose the date the new prices start.';
  }
  const percent = input.percent == null ? 0 : Number(input.percent);
  if (!Number.isFinite(percent)) return 'Enter the percent as a number.';
  if (percent < -90 || percent > 200) return 'The percent must be between -90 and 200.';
  const overrides = Object.values(input.overrides ?? {});
  if (overrides.some((price) => !Number.isFinite(Number(price)) || Number(price) <= 0)) {
    return 'Every new price must be greater than zero.';
  }
  if (opts.requireChange !== false && percent === 0 && overrides.length === 0) {
    return 'Enter a percent, or type a new price on at least one row.';
  }
  return null;
}

const sameSlot = (a: RevisionCard, b: RevisionCard) =>
  a.aircraftType.trim().toUpperCase() === b.aircraftType.trim().toUpperCase() &&
  String(a.category ?? '') === String(b.category ?? '') &&
  String(a.flightOperation ?? 'scheduled') === String(b.flightOperation ?? 'scheduled');

export function planPriceCardRevision(cards: RevisionCard[], input: RevisionInput): RevisionRow[] {
  const effective = input.effectiveDate;
  const percent = input.percent == null ? 0 : Number(input.percent);
  const excluded = new Set(input.excludeIds ?? []);
  const overrides = input.overrides ?? {};

  const rows = cards.map((card): RevisionRow => {
    const validFrom = revisionYmd(card.validFrom);
    const validTo = revisionYmd(card.validTo);
    const current = Number(card.price);
    const hasPrice = Number.isFinite(current) && current > 0;
    const base: RevisionRow = {
      id: card.id,
      aircraftType: card.aircraftType,
      category: String(card.category ?? ''),
      flightOperation: String(card.flightOperation ?? 'scheduled') || 'scheduled',
      currencyCode: String(card.currencyCode ?? 'INR').trim().toUpperCase() || 'INR',
      validFrom,
      validTo,
      currentPrice: hasPrice ? current : null,
      newPrice: null,
      action: 'skip',
      reason: '',
      eligible: false,
    };
    const notEligible = (reason: string): RevisionRow => ({ ...base, reason });

    if (!hasPrice) return notEligible('No price on this row.');
    if (!validFrom || !validTo) return notEligible('Validity dates are missing.');
    if (validTo < effective) return notEligible('Ended before the new prices start.');
    if (validFrom > effective) return notEligible('Starts after this date. Revise it separately.');

    base.eligible = true;
    const skip = (reason: string): RevisionRow => ({ ...base, reason });
    if (excluded.has(card.id)) return skip('Left out by you.');

    const override = overrides[card.id];
    if (override == null && percent === 0) return skip('No percent and no new price typed.');
    const newPrice =
      override != null
        ? roundRevisedPrice(Number(override), base.currencyCode)
        : roundRevisedPrice(current * (1 + percent / 100), base.currencyCode);
    if (!(newPrice > 0)) return skip('The new price would be zero or less.');
    if (newPrice === current) return skip('The new price equals the current price.');

    if (validFrom === effective) return { ...base, newPrice, action: 'reprice' };

    // A second price from this date already exists for the same aircraft and
    // category. Splitting would leave two prices for one flight.
    const alreadyRevised = cards.some(
      (other) => other.id !== card.id && sameSlot(other, card) && revisionYmd(other.validFrom) === effective,
    );
    if (alreadyRevised) {
      return { ...base, eligible: false, reason: 'A price from this date already exists for this aircraft.' };
    }

    return { ...base, newPrice, action: 'split' };
  });

  return rows.sort(
    (a, b) =>
      a.aircraftType.localeCompare(b.aircraftType) ||
      a.category.localeCompare(b.category) ||
      a.validFrom.localeCompare(b.validFrom),
  );
}

/** Legacy `CYI:…` tag marks a yearly increase already inside the old price. It does not carry over. */
export function stripAnnualIncreaseTag(remarks: string | null | undefined): string | undefined {
  const text = String(remarks ?? '')
    .replace(/\s*CYI:\S+/g, '')
    .trim();
  return text || undefined;
}
