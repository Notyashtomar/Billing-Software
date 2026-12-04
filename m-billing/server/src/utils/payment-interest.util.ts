/**
 * Payments received against an invoice, and interest on what is paid late.
 * Pure rules only. The invoice itself is never changed by a payment.
 */

export type PaymentLike = {
  paidOn: Date | string;
  amount: number;
  tdsAmount?: number | null;
};

export type InvoiceReceivable = {
  amount: number;
  currency: 'INR' | 'USD';
};

export type InvoiceSettlement = {
  /** Money received. */
  received: number;
  /** Tax deducted at source by the airline. */
  tds: number;
  /** Still to be paid. Never below zero. */
  outstanding: number;
  /** Paid more than the invoice total. */
  overpaid: number;
  /** Whole days past the due date with an amount still unpaid. 0 when not overdue. */
  daysOverdue: number;
  /** Simple interest on each day's unpaid balance after the due date, up to `asOf`. */
  interest: number;
  status: 'paid' | 'part_paid' | 'unpaid';
};

const DAY_MS = 24 * 60 * 60 * 1000;

function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/** Calendar day number in UTC, so a time of day never adds or drops a day. */
function dayNumber(value: Date | string): number | null {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / DAY_MS,
  );
}

/**
 * Amount the airline owes on the invoice and the currency it is owed in.
 * A dollar invoice is receivable in dollars only when it was saved that way;
 * otherwise its total is already in rupees.
 */
export function invoiceReceivable(header: {
  currencyCode?: string | null;
  totalReceivableInUsd?: boolean | null;
  totalInclTax?: number | null;
}): InvoiceReceivable {
  const usd =
    String(header.currencyCode ?? '').trim().toUpperCase() === 'USD' &&
    Boolean(header.totalReceivableInUsd);
  const amount = Number(header.totalInclTax ?? 0);
  return { amount: Number.isFinite(amount) ? round2(amount) : 0, currency: usd ? 'USD' : 'INR' };
}

/** Credit days named in a payment-terms code such as "30 DAYS", "NET15" or "7D". */
export function creditDaysFromTerms(code: unknown): number | null {
  const match = String(code ?? '').match(/(\d{1,3})/);
  if (!match) return null;
  const days = Number(match[1]);
  return Number.isFinite(days) && days >= 0 && days <= 365 ? days : null;
}

/** Due date saved on the invoice, otherwise the invoice date plus the credit days. */
export function invoiceDueDate(
  header: { dueDate?: Date | string | null; documentDate?: Date | string | null },
  creditDays: number,
): Date | null {
  if (header.dueDate) {
    const saved = new Date(header.dueDate);
    if (!Number.isNaN(saved.getTime())) return saved;
  }
  if (!header.documentDate) return null;
  const issued = new Date(header.documentDate);
  if (Number.isNaN(issued.getTime())) return null;
  const days = Number.isFinite(creditDays) && creditDays >= 0 ? Math.floor(creditDays) : 0;
  return new Date(issued.getTime() + days * DAY_MS);
}

/**
 * Where an invoice stands on `asOf`.
 * Interest is simple interest at `ratePercent` a year (365 days) on the balance
 * left unpaid on each day after the due date. A payment on a day stops interest
 * on that amount from that day. A rate of 0 gives no interest.
 */
export function settleInvoice(input: {
  total: number;
  dueDate: Date | string | null;
  payments: PaymentLike[];
  asOf: Date | string;
  ratePercent: number;
}): InvoiceSettlement {
  const total = round2(Number(input.total) || 0);
  const payments = input.payments
    .map((payment) => ({
      day: dayNumber(payment.paidOn),
      amount: Number(payment.amount) || 0,
      tds: Number(payment.tdsAmount ?? 0) || 0,
    }))
    .filter((payment): payment is { day: number; amount: number; tds: number } => payment.day != null)
    .sort((a, b) => a.day - b.day);

  const received = round2(payments.reduce((sum, payment) => sum + payment.amount, 0));
  const tds = round2(payments.reduce((sum, payment) => sum + payment.tds, 0));
  const settled = round2(received + tds);
  const outstanding = round2(Math.max(0, total - settled));
  const overpaid = round2(Math.max(0, settled - total));

  const asOfDay = dayNumber(input.asOf);
  const dueDay = input.dueDate ? dayNumber(input.dueDate) : null;
  const rate = Number(input.ratePercent);

  let interest = 0;
  let daysOverdue = 0;
  if (asOfDay != null && dueDay != null && asOfDay > dueDay) {
    // Balance still unpaid at the end of the due date.
    let balance = total;
    let index = 0;
    while (index < payments.length && payments[index].day <= dueDay) {
      balance -= payments[index].amount + payments[index].tds;
      index += 1;
    }
    let cursor = dueDay;
    while (cursor < asOfDay) {
      const nextPaymentDay = index < payments.length ? payments[index].day : Infinity;
      const until = Math.min(asOfDay, nextPaymentDay);
      if (until > cursor && balance > 0 && Number.isFinite(rate) && rate > 0) {
        interest += (balance * rate * (until - cursor)) / 100 / 365;
      }
      cursor = until;
      while (index < payments.length && payments[index].day <= cursor) {
        balance -= payments[index].amount + payments[index].tds;
        index += 1;
      }
    }
    if (outstanding > 0) daysOverdue = asOfDay - dueDay;
  }

  return {
    received,
    tds,
    outstanding,
    overpaid,
    daysOverdue,
    interest: round2(interest),
    status: outstanding <= 0 && total > 0 ? 'paid' : settled > 0 ? 'part_paid' : 'unpaid',
  };
}

/** What is wrong with a payment as typed. Null when it can be saved. */
export function paymentError(input: {
  amount?: unknown;
  tdsAmount?: unknown;
  paidOn?: unknown;
  outstanding?: number;
}): string | null {
  const amount = Number(input.amount);
  const tds = Number(input.tdsAmount ?? 0);
  if (!Number.isFinite(amount) || amount < 0) return 'Enter the amount received.';
  if (!Number.isFinite(tds) || tds < 0) return 'Enter a TDS amount of 0 or more.';
  if (amount + tds <= 0) return 'Enter an amount received or a TDS amount.';
  const paidOn = new Date(String(input.paidOn ?? ''));
  if (!input.paidOn || Number.isNaN(paidOn.getTime())) return 'Enter the date the payment was received.';
  if (paidOn.getTime() > Date.now() + DAY_MS) return 'The payment date cannot be in the future.';
  if (input.outstanding != null && round2(amount + tds) > round2(input.outstanding) + 0.01) {
    return `This is more than the ${round2(input.outstanding)} still to be paid on the invoice.`;
  }
  return null;
}
