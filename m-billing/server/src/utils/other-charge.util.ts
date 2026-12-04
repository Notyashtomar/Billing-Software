/**
 * Charges that do not come from a flight: a fixed amount every month, or a
 * cost paid for the airline and billed once at cost plus a handling percent.
 * Pure rules only. Storage and invoicing live in BillingOtherChargesService.
 */

export type OtherChargeKind = 'recurring' | 'disbursement';

export type OtherChargeLike = {
  kind: OtherChargeKind;
  description: string;
  amount: number;
  quantity?: number | null;
  unit?: string | null;
  markupPercent?: number | null;
  validFrom: Date | string;
  validTo?: Date | string | null;
  reference?: string | null;
  active?: boolean | null;
  billedMonths?: string[] | null;
};

export type OtherChargeInvoiceLine = {
  particular: string;
  used: number;
  charged: number;
  unit: string;
  ratePerUnit: number;
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isBillingMonth(value: unknown): value is string {
  return typeof value === 'string' && MONTH.test(value);
}

/** `YYYY-MM` of a date, read in UTC so a saved midnight date keeps its month. */
export function monthOf(value: Date | string | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 7);
}

/** First and last day (`YYYY-MM-DD`) of a billing month. */
export function monthDayRange(month: string): { from: string; to: string } {
  const [year, monthNo] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNo, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
}

export function roundMoney(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/** What one unit is billed at. A disbursement is its cost plus the handling percent. */
export function otherChargeBilledRate(charge: OtherChargeLike): number {
  const amount = Number(charge.amount);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (charge.kind !== 'disbursement') return roundMoney(amount);
  const markup = Number(charge.markupPercent ?? 0);
  const percent = Number.isFinite(markup) && markup > 0 ? markup : 0;
  return roundMoney(amount * (1 + percent / 100));
}

export function otherChargeQuantity(charge: OtherChargeLike): number {
  if (charge.kind === 'disbursement') return 1;
  const quantity = Number(charge.quantity ?? 1);
  return Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
}

/** Amount this charge adds to one month's bill. */
export function otherChargeBilledAmount(charge: OtherChargeLike): number {
  return roundMoney(otherChargeBilledRate(charge) * otherChargeQuantity(charge));
}

/**
 * Whether the charge should be billed in `month`.
 * - recurring: every month from its first month to its last, once each.
 * - disbursement: once, in the month of the expense or any later month.
 */
export function otherChargeDueInMonth(charge: OtherChargeLike, month: string): boolean {
  if (!isBillingMonth(month)) return false;
  if (charge.active === false) return false;
  if (!(otherChargeBilledRate(charge) > 0)) return false;
  const billed = charge.billedMonths ?? [];
  const firstMonth = monthOf(charge.validFrom);
  if (!firstMonth || month < firstMonth) return false;
  if (charge.kind === 'disbursement') return billed.length === 0;
  if (billed.includes(month)) return false;
  const lastMonth = monthOf(charge.validTo ?? null);
  return !lastMonth || month <= lastMonth;
}

/** The line this charge puts on a custom invoice. */
export function otherChargeInvoiceLine(charge: OtherChargeLike): OtherChargeInvoiceLine {
  const description = String(charge.description ?? '').trim();
  const quantity = otherChargeQuantity(charge);
  if (charge.kind === 'disbursement') {
    const markup = Number(charge.markupPercent ?? 0);
    const reference = String(charge.reference ?? '').trim();
    const detail = [
      reference ? `ref ${reference}` : '',
      markup > 0 ? `cost ${roundMoney(Number(charge.amount))} + ${markup}% handling` : 'at cost',
    ]
      .filter(Boolean)
      .join(', ');
    return {
      particular: `Disbursement - ${description} (${detail})`,
      used: 1,
      charged: 1,
      unit: 'Per Service',
      ratePerUnit: otherChargeBilledRate(charge),
    };
  }
  return {
    particular: description,
    used: quantity,
    charged: quantity,
    unit: String(charge.unit ?? '').trim() || 'Per Month',
    ratePerUnit: otherChargeBilledRate(charge),
  };
}

/** What is wrong with a charge as typed. Null when it can be saved. */
export function otherChargeError(input: {
  kind?: unknown;
  customerCode?: unknown;
  description?: unknown;
  amount?: unknown;
  quantity?: unknown;
  markupPercent?: unknown;
  validFrom?: unknown;
  validTo?: unknown;
}): string | null {
  if (input.kind !== 'recurring' && input.kind !== 'disbursement') {
    return 'Choose monthly charge or disbursement.';
  }
  if (!String(input.customerCode ?? '').trim()) return 'Choose an airline.';
  if (!String(input.description ?? '').trim()) return 'Enter what the charge is for.';
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter an amount above 0.';
  const from = new Date(String(input.validFrom ?? ''));
  if (!input.validFrom || Number.isNaN(from.getTime())) {
    return input.kind === 'disbursement'
      ? 'Enter the date of the expense.'
      : 'Enter the month the charge starts.';
  }
  if (input.kind === 'recurring') {
    if (input.quantity != null && String(input.quantity).trim() !== '') {
      const quantity = Number(input.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) return 'Enter a quantity above 0.';
    }
    if (input.validTo) {
      const to = new Date(String(input.validTo));
      if (Number.isNaN(to.getTime())) return 'Enter a valid last date.';
      if (to.getTime() < from.getTime()) return 'The last date cannot be before the first date.';
    }
  } else if (input.markupPercent != null && String(input.markupPercent).trim() !== '') {
    const markup = Number(input.markupPercent);
    if (!Number.isFinite(markup) || markup < 0 || markup > 100) {
      return 'Enter a handling percent from 0 to 100.';
    }
  }
  return null;
}
