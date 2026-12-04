/**
 * Invoice PDF download name: station + airline + service + month + year, camelCase.
 * e.g. Delhi, Air Arabia, ADS, September 2026 → `delhiAirArabiaAdsSeptember2026.pdf`.
 */

import { stationDisplayLabel } from '../engines/invoice-pdf.defaults';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function wordsOf(value: unknown): string[] {
  return String(value ?? '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

/** Join the parts into one camelCase file stem. The first word stays lowercase. */
export function toCamelCaseFileStem(parts: Array<unknown>): string {
  const words = parts.flatMap((part) => wordsOf(part));
  if (words.length === 0) return 'invoice';
  return words
    .map((word, index) =>
      index === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join('');
}

export function invoicePeriodMonthYear(
  periodStart: Date | string | null | undefined,
): { month: string; year: string } {
  if (!periodStart) return { month: '', year: '' };
  const date = periodStart instanceof Date ? periodStart : new Date(periodStart);
  if (Number.isNaN(date.getTime())) return { month: '', year: '' };
  return {
    month: MONTH_NAMES[date.getUTCMonth()] ?? '',
    year: String(date.getUTCFullYear()),
  };
}

export function invoicePdfFileName(
  header: {
    stationCode?: string | null;
    customerName?: string | null;
    customerCode?: string | null;
    invoiceCategory?: string | null;
    billingPeriodStart?: Date | string | null;
  },
  ext = 'pdf',
): string {
  const period = invoicePeriodMonthYear(header.billingPeriodStart);
  const airline = String(header.customerName ?? '').trim() || header.customerCode;
  const station = header.stationCode ? stationDisplayLabel(header.stationCode) : '';
  const stem = toCamelCaseFileStem([
    station,
    airline,
    header.invoiceCategory,
    period.month,
    period.year,
  ]);
  return `${stem}.${ext}`;
}
