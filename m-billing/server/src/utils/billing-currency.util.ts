export type BillingCurrency = 'INR' | 'USD';

/** Primary contract customer when the billed code is only an additional customer on that contract. */
export function commercialCustomerCode(
  billedCustomerCode: string | null | undefined,
  contract?: {
    customerCode?: string | null;
    additionalCustomerCodes?: string[] | null;
  } | null,
): string {
  const billed = String(billedCustomerCode ?? '').trim().toUpperCase();
  const primary = String(contract?.customerCode ?? '').trim().toUpperCase();
  if (!primary) return billed;
  if (!billed || billed === primary) return primary;
  const extras = (contract?.additionalCustomerCodes ?? []).map((code) =>
    String(code ?? '').trim().toUpperCase(),
  );
  return extras.includes(billed) ? primary : billed;
}

export function resolveBillingCurrency(
  customerCurrency?: string | null,
  rateCardCurrency?: string | null,
): BillingCurrency {
  const fromCustomer = customerCurrency?.trim().toUpperCase();
  if (fromCustomer === 'INR' || fromCustomer === 'USD') return fromCustomer;

  const fromRate = rateCardCurrency?.trim().toUpperCase();
  if (fromRate === 'INR' || fromRate === 'USD') return fromRate;

  return 'INR';
}

export function unitPriceForBillingCurrency(
  rateCard:
    | {
        unitPriceINR?: number | null;
        unitPriceUSD?: number | null;
      }
    | null
    | undefined,
  currency: BillingCurrency,
): number | undefined {
  if (!rateCard) return undefined;
  const price = currency === 'USD' ? rateCard.unitPriceUSD : rateCard.unitPriceINR;
  return price != null && Number.isFinite(Number(price)) ? Number(price) : undefined;
}

export function prepUnitPricesStoredInInr(
  records: Array<{ rateMatch?: { currency?: string | null } }> | undefined,
): boolean {
  if (!records?.length) return true;
  return records.some(
    (rec) => String(rec.rateMatch?.currency ?? 'INR').trim().toUpperCase() !== 'USD',
  );
}

/**
 * BHS/ADS prep rows priced in INR are divided by ROE when composing USD invoices.
 * USD-native prep (e.g. Sri Lankan BHS rate cards) must not be divided again.
 */
export function shouldApplyUsdRoeToLineAmounts(
  currencyCode: string | undefined,
  invoiceCategory: string | undefined,
  records?: Array<{ rateMatch?: { currency?: string | null } }>,
): boolean {
  const category = String(invoiceCategory ?? '').trim().toUpperCase();
  if (category === 'CUSTOM') return false;
  if (String(currencyCode ?? '').trim().toUpperCase() !== 'USD') return false;
  return prepUnitPricesStoredInInr(records);
}

const CONDITIONAL_ROE_CATEGORIES = new Set(['BHS', 'ADS', 'RAF', 'MAAS', 'CUSTOM']);

export type ConditionalExchangeRate = {
  rate?: number | null;
  categories?: Array<string | null | undefined> | null;
};

/** Agreement ROE for one service. Null when that service uses the billing-month rate. */
export function conditionalRoeForInvoiceCategory(
  contract:
    | { conditionalExchangeRates?: ConditionalExchangeRate[] | null }
    | null
    | undefined,
  invoiceCategory: string | null | undefined,
): number | null {
  const wanted = String(invoiceCategory ?? '').trim().toUpperCase();
  if (!wanted) return null;
  for (const row of contract?.conditionalExchangeRates ?? []) {
    const rate = Number(row?.rate);
    if (!(rate > 0)) continue;
    const selected = (row?.categories ?? []).some(
      (category) => String(category ?? '').trim().toUpperCase() === wanted,
    );
    if (selected) return rate;
  }
  return fixedRoeFromContractClauses(
    (
      contract as {
        clauses?: Array<{ body?: string | null; appliesTo?: Array<string | null | undefined> | null }> | null;
      } | null
    )?.clauses,
    wanted,
  );
}

/** "USD ROE be fixed at INR 89/USD" in a contract clause for this service. */
export function fixedRoeFromContractClauses(
  clauses: Array<{ body?: string | null; appliesTo?: Array<string | null | undefined> | null }> | null | undefined,
  invoiceCategory: string | null | undefined,
): number | null {
  const category = String(invoiceCategory ?? '').trim().toLowerCase();
  for (const clause of clauses ?? []) {
    const applies = (clause?.appliesTo ?? []).map((item) => String(item ?? '').trim().toLowerCase());
    const coversAll = applies.length === 0 || applies.includes('all');
    const coversCategory =
      coversAll ||
      (category !== '' && applies.includes(category)) ||
      (category === 'ads' &&
        (applies.includes('equipment') || applies.includes('manpower') || applies.includes('cleaning'))) ||
      (category === 'bhs' && applies.includes('scheduled'));
    if (!coversCategory) continue;
    const body = String(clause?.body ?? '');
    const match = body.match(/ROE[^.\n]{0,80}?INR\s*([0-9]+(?:\.[0-9]+)?)\s*\/\s*USD/i);
    if (!match) continue;
    const rate = Number(match[1]);
    if (rate > 0) return rate;
  }
  return null;
}

/** Keep one positive rate per service. A service named twice keeps the first rate. */
export function sanitizeConditionalExchangeRates(
  rows: ConditionalExchangeRate[] | null | undefined,
): Array<{ rate: number; categories: string[] }> {
  const used = new Set<string>();
  const out: Array<{ rate: number; categories: string[] }> = [];
  for (const row of rows ?? []) {
    const rate = Number(row?.rate);
    if (!(rate > 0)) continue;
    const categories: string[] = [];
    for (const raw of row?.categories ?? []) {
      const category = String(raw ?? '').trim().toUpperCase();
      if (!CONDITIONAL_ROE_CATEGORIES.has(category) || used.has(category)) continue;
      used.add(category);
      categories.push(category);
    }
    if (categories.length === 0) continue;
    out.push({ rate, categories });
  }
  return out;
}

/** The contract asked for this service category to print USD and INR together. */
export function contractPrintsInrAndUsd(
  contract:
    | {
        inrUsdInvoiceEnabled?: boolean | null;
        inrUsdInvoiceCategories?: Array<string | null | undefined> | null;
      }
    | null
    | undefined,
  invoiceCategory: string | null | undefined,
): boolean {
  if (contract?.inrUsdInvoiceEnabled !== true) return false;
  const wanted = String(invoiceCategory ?? '').trim().toUpperCase();
  if (!wanted) return false;
  return (contract.inrUsdInvoiceCategories ?? []).some(
    (category) => String(category ?? '').trim().toUpperCase() === wanted,
  );
}

export function ceilingRateForBillingCurrency(
  rateCard:
    | {
        ceilingRateINR?: number | null;
        ceilingRateUSD?: number | null;
      }
    | null
    | undefined,
  currency: BillingCurrency,
): number | undefined {
  if (!rateCard) return undefined;
  const ceiling = currency === 'USD' ? rateCard.ceilingRateUSD : rateCard.ceilingRateINR;
  return ceiling != null && Number.isFinite(Number(ceiling)) ? Number(ceiling) : undefined;
}
