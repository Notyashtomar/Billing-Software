/**
 * Billing API client — FRIS integration (api-backend proxy + auth cookies).
 */
import { getApiBase } from '@/lib/api';
import { getPdfLibModule } from '@/lib/dynamic-imports';
import {
  DEFAULT_API_TIMEOUT_MS,
  LONG_API_TIMEOUT_MS,
  MIS_ADS_EXPORT_TIMEOUT_MS,
} from '@/lib/fetch-with-abort';
import { frisFetch, type FrisFetchInit } from '@/lib/fris-auth-fetch';

export type BillingApiConfig = {
  getApiBase: () => string;
  fetch: (url: string, init?: FrisFetchInit) => Promise<Response>;
};

const GET_RETRY_ATTEMPTS = 2;
const GET_RETRY_DELAY_MS = 300;
const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Paths that often exceed the default client deadline (also often @SkipTimeout server-side). */
const LONG_BILLING_PATH_RE =
  /\/billing\/(preparation\/(ingest|refresh|create-drafts|submit-custom|bulk-ready|bulk-delete(?:-by-filter)?|unsend)|sources\/ads(?:\/|$)|invoices\/[^/]+\/(generate|pdf|annexure|backing-sheet\/pdf|send-to-airline)|invoices\/send-to-airline|customers\/sync-from-advance|price-card-airlines\/bulk|cutover\/|mis-bhs\/|mis-ads\/|invoice-drafts\/?$|invoice-drafts\/(merge|bulk-delete|custom-bill|refresh-all)|invoice-drafts\/[^/]+\/(recompute|refresh-rates|split-ads-lines|custom-lines|lines|custom-bill|total-receivable-usd))/i;

function resolveBillingTimeoutMs(path: string, init?: FrisFetchInit): number | null {
  if (init?.timeoutMs !== undefined) return init.timeoutMs;
  if (LONG_BILLING_PATH_RE.test(path)) return LONG_API_TIMEOUT_MS;
  return DEFAULT_API_TIMEOUT_MS;
}

function sanitizeBillingErrorMessage(input: string): string {
  const msg = input.trim();
  if (!msg) return 'Billing service is temporarily unavailable. Please retry.';
  if (/timeout|timed out|request timeout/i.test(msg)) {
    return 'Billing service is taking longer than usual. Refresh to confirm status before retrying — the first request may still complete.';
  }
  if (/invalid json|unreadable response|unexpected token/i.test(msg)) {
    return 'Billing service returned an unreadable response. Please refresh and retry.';
  }
  if (/failed to fetch|networkerror|network request failed/i.test(msg)) {
    return 'Unable to reach billing service. Check your connection and retry.';
  }
  return msg;
}

function isRetryableFetchError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return /failed to fetch|networkerror|timeout|timed out|connection|reset/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function billingUrl(base: string, path: string) {
  const root = base.replace(/\/$/, '');
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${root}${suffix}`;
}

async function parseJson<T = { data?: unknown; meta?: Record<string, unknown> }>(
  res: Response,
): Promise<T> {
  const text = await res.text();
  const data = text
    ? (() => {
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return null;
        }
      })()
    : null;

  if (!res.ok) {
    const err = data && typeof data === 'object' ? (data as { message?: string }) : {};
    throw new Error(
      sanitizeBillingErrorMessage(err.message || text || `Billing API error (${res.status})`),
    );
  }

  if (data == null) {
    throw new Error(
      'Billing service returned an unreadable response. Please refresh and retry.',
    );
  }
  return data as T;
}

async function parseJsonWithFallback<T>(res: Response, fallback: T): Promise<T> {
  const text = await res.text();
  const data = text
    ? (() => {
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return null;
        }
      })()
    : null;

  if (!res.ok) {
    const err = data && typeof data === 'object' ? (data as { message?: string }) : {};
    throw new Error(
      sanitizeBillingErrorMessage(err.message || text || `Billing API error (${res.status})`),
    );
  }

  if (data == null) {
    return fallback;
  }

  return data as T;
}

export type AircraftMasterRecord = {
  _id: string;
  serialNo: string;
  aircraftType: string;
  icaoCode: string;
  mtowKg: string;
  passengerCapacity: string;
  manufacturer: string;
  aircraftBody: string;
  wingspanM: string;
  description: string;
  active: string;
  category: string;
  categoryCode: string;
  activeSecondary: string;
  ceilingRate: string;
  arrayRate: string;
  validTill: string;
};

export type AircraftMasterWrite = Omit<AircraftMasterRecord, '_id'>;

/** Dated price revision for one airline's BHS price cards. */
export type PriceRevisionRequest = {
  customerCode: string;
  /** YYYY-MM-DD. First day the new prices apply. */
  effectiveDate: string;
  percent?: number;
  overrides?: Array<{ id: string; price: number }>;
  excludeIds?: string[];
};

export type PriceRevisionRow = {
  id: string;
  aircraftType: string;
  category: string;
  flightOperation: string;
  currencyCode: string;
  validFrom: string;
  validTo: string;
  currentPrice: number | null;
  newPrice: number | null;
  action: 'split' | 'reprice' | 'skip';
  reason: string;
  /** Priced and in force on the effective date, so it can be revised. */
  eligible: boolean;
};

export type PriceRevisionResult = {
  customerCode: string;
  effectiveDate: string;
  rows: PriceRevisionRow[];
  summary: { total: number; split: number; repriced: number; skipped: number };
  annualClause?: { contractNumber: string; percent: number; validFrom: string } | null;
};

/** ADS usage priced at zero, grouped by airline and equipment. */
export type AdsUnbilledRow = {
  customerCode: string;
  particular: string;
  serviceCode: string;
  uom: string;
  lines: number;
  units: number;
  flights: number;
  status: 'not_on_contract' | 'on_contract_free';
  contractId: string | null;
  contractNumber: string | null;
  matchedRule: string | null;
  /** Station tariff rate with exactly this name. Null when there is none. */
  tariffPriceINR: number | null;
  tariffPriceUSD: number | null;
  tariffUom: string | null;
  /** The contract charges unlisted equipment at the station tariff. */
  contractChargesUnlisted: boolean;
};

/** A monthly fixed charge, or a cost paid for the airline and billed once. */
export type OtherCharge = {
  _id: string;
  stationCode: string;
  customerCode: string;
  customerName: string;
  /** Currency the airline is billed in. */
  currencyCode: 'INR' | 'USD';
  customerFound: boolean;
  kind: 'recurring' | 'disbursement';
  description: string;
  amount: number;
  quantity: number;
  unit: string;
  markupPercent: number;
  validFrom: string;
  validTo?: string;
  reference?: string;
  active: boolean;
  billedMonths: string[];
  /** What one month's bill for this charge comes to. */
  billedAmount: number;
  dueInMonth: boolean;
};

export type OtherChargeInput = {
  customerCode: string;
  kind: 'recurring' | 'disbursement';
  description: string;
  amount: number;
  quantity?: number;
  unit?: string;
  markupPercent?: number;
  validFrom: string;
  validTo?: string;
  reference?: string;
  active?: boolean;
};

export type OtherChargeList = {
  month: string | null;
  items: OtherCharge[];
  total: number;
  summary: { dueCount: number; dueAirlines: number; dueINR: number; dueUSD: number };
};

export type OtherChargeGenerateResult = {
  month: string;
  billed: Array<{ customerCode: string; charges: number; amount: number; draftIds: string[] }>;
  failed: Array<{ customerCode: string; message: string }>;
};

/** One issued invoice with what was received and what is still owed. */
export type ReceivableRow = {
  invoiceId: string;
  invoiceNumber: string;
  customerCode: string;
  customerName: string;
  category: string;
  invoiceDate: string;
  dueDate: string | null;
  dueDateAssumed: boolean;
  currency: 'INR' | 'USD';
  total: number;
  payments: number;
  received: number;
  tds: number;
  outstanding: number;
  overpaid: number;
  daysOverdue: number;
  interest: number;
  status: 'paid' | 'part_paid' | 'unpaid';
};

export type ReceivablesResult = {
  from: string;
  to: string;
  asOf: string;
  interestPercent: number;
  creditDays: number;
  rows: ReceivableRow[];
  truncated: boolean;
  summary: {
    invoices: number;
    overdue: number;
    billedINR: number;
    billedUSD: number;
    outstandingINR: number;
    outstandingUSD: number;
    interestINR: number;
    interestUSD: number;
  };
};

export type InvoicePayment = {
  _id: string;
  invoiceId: string;
  invoiceNumber?: string;
  customerCode: string;
  paidOn: string;
  amount: number;
  tdsAmount: number;
  mode: 'bank_transfer' | 'cheque' | 'cash' | 'adjustment' | 'other';
  reference?: string;
  note?: string;
  recordedByName?: string;
};

export type InvoicePaymentInput = {
  invoiceId: string;
  paidOn: string;
  amount: number;
  tdsAmount?: number;
  mode?: InvoicePayment['mode'];
  reference?: string;
  note?: string;
};

export type AdsUnbilledResult = {
  from: string;
  to: string;
  rows: AdsUnbilledRow[];
  truncated: boolean;
  summary: {
    lines: number;
    notOnContractLines: number;
    notOnContractItems: number;
    /** Unlisted items that have a station tariff rate with the same name. */
    withTariffRate: number;
    airlines: number;
  };
};

/** AERA ground-handling tariff order (ceiling rates) stored for a station. */
export type AeraTariffOrder = {
  _id: string;
  stationCode: string;
  orderNumber: string;
  orderDate?: string;
  isp?: string;
  airport?: string;
  airportOperator?: string;
  controlPeriodLabel?: string;
  controlPeriodFrom: string;
  controlPeriodTo: string;
  effectiveFrom: string;
  currency: string;
  financialYears: string[];
  cargoRateColumn: 'ramp' | 'full';
  scheduled: Array<{
    flightClass: 'DomesticPassenger' | 'InternationalPassenger' | 'DomesticCargo' | 'InternationalCargo';
    aircraftCode: string;
    pax: Array<number | null> | null;
    ramp: Array<number | null> | null;
    full: Array<number | null> | null;
    notApplicable?: boolean;
  }>;
  internationalNonScheduled: Array<{
    mtowFromKg: number;
    mtowToKg: number | null;
    rates: Array<number | null>;
  }>;
  itemWise: Array<{
    itemCode: string;
    description: string;
    uom: string;
    domestic: Array<number | null> | null;
    international: Array<number | null> | null;
  }>;
  rules: string[];
  anomalies: string[];
  verification?: string;
  sourceFile?: string;
  active: boolean;
};

export type EquipmentMasterUomRecord = {
  uom: string;
  abbreviation: string;
};

export type EquipmentMasterRecord = {
  _id: string;
  itemNo: string;
  description: string;
  unitType: string;
  uoms: EquipmentMasterUomRecord[];
};

export type EquipmentMasterWrite = {
  itemNo?: string;
  description?: string;
  unitType?: string;
  uoms?: EquipmentMasterUomRecord[];
};

function annexureFileNameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      /* use the plain filename */
    }
  }
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain?.[1]?.trim() || fallback;
}

export function createBillingApi({ getApiBase, fetch }: BillingApiConfig) {
  const request = async (path: string, init?: FrisFetchInit) => {
    const url = billingUrl(getApiBase(), path);
    const method = (init?.method ?? 'GET').toUpperCase();
    const isMisAdsHeavy = /\/billing\/mis-ads\/(export|preview)/i.test(path);
    const attempts =
      method === 'GET' || method === 'HEAD'
        ? isMisAdsHeavy
          ? 1
          : GET_RETRY_ATTEMPTS
        : 1;
    const timeoutMs = resolveBillingTimeoutMs(path, init);

    let lastError: unknown = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const res = await fetch(url, {
          cache: 'no-store',
          ...init,
          timeoutMs,
        });
        if (attempt < attempts && RETRYABLE_STATUSES.has(res.status)) {
          await sleep(GET_RETRY_DELAY_MS * attempt);
          continue;
        }
        return res;
      } catch (error) {
        lastError = error;
        const timedOut = /timeout|timed out/i.test(
          error instanceof Error ? error.message : String(error ?? ''),
        );
        if (
          attempt < attempts &&
          isRetryableFetchError(error) &&
          !isMisAdsHeavy &&
          !(timedOut && LONG_BILLING_PATH_RE.test(path))
        ) {
          await sleep(GET_RETRY_DELAY_MS * attempt);
          continue;
        }
        throw new Error(
          sanitizeBillingErrorMessage(error instanceof Error ? error.message : String(error)),
        );
      }
    }

    throw new Error(
      sanitizeBillingErrorMessage(
        lastError instanceof Error ? lastError.message : String(lastError ?? ''),
      ),
    );
  };

  const listSources = (
    endpoint: string,
    params: {
      from: string;
      to: string;
      dateBasis?: string;
      customerCode?: string;
    },
  ) => {
    const qs = new URLSearchParams({ from: params.from, to: params.to });
    if (params.dateBasis) qs.set('dateBasis', params.dateBasis);
    if (params.customerCode) qs.set('customerCode', params.customerCode);
    const path = `/billing/sources/${endpoint}?${qs}`;
    return request(path).then((r) =>
      parseJsonWithFallback<{
        data: import('@/lib/billing-shared/billing-sources').BillingSourcesResponse;
      }>(r, {
        data: {
          rows: [],
          summary: { total: 0, eligible: 0, errors: 0, ready: 0 },
          from: params.from,
          to: params.to,
          sourceType: endpoint,
        },
      }),
    );
  };

  const fetchInvoicePdfBlob = async (id: string) => {
    const res = await request(`/billing/invoices/${id}/pdf`);
    return parsePdfDownloadResponse(res);
  };

  const parsePdfDownloadResponse = async (res: Response) => {
    const json = await parseJson<{
      data: { contentType: string; body: string; encoding?: 'base64'; fileName: string };
    }>(res);
    const { contentType, body, encoding, fileName } = json.data;
    const bytes =
      encoding === 'base64'
        ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
        : new TextEncoder().encode(body);
    return { blob: new Blob([bytes], { type: contentType }), fileName };
  };

  /** Trigger a real file download (works; Chrome PDF-viewer Download on blob: URLs does not). */
  const triggerBlobDownload = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName || 'invoice.pdf';
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  };

  const mergePdfBlobs = async (blobs: Blob[]): Promise<Blob> => {
    if (blobs.length === 0) {
      throw new Error('No invoice PDFs to merge.');
    }
    const { PDFDocument } = await getPdfLibModule();
    const merged = await PDFDocument.create();
    for (const blob of blobs) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const pdf = await PDFDocument.load(bytes);
      const copied = await merged.copyPages(pdf, pdf.getPageIndices());
      copied.forEach((page) => merged.addPage(page));
    }
    const out = await merged.save();
    return new Blob([Uint8Array.from(out)], { type: 'application/pdf' });
  };

  const escapeHtml = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  /**
   * Open PDF in a preview window with an app-owned Download control.
   * Do not hand a bare blob: URL to Chrome's PDF viewer — its Download button
   * re-fetches the blob and fails with "Check internet connection".
   */
  const openPdfBlob = (blob: Blob, fileName = 'invoice.pdf') => {
    const url = URL.createObjectURL(blob);
    const preview = window.open('', '_blank');
    if (!preview) {
      URL.revokeObjectURL(url);
      throw new Error('Pop-up blocked — allow pop-ups to view the PDF.');
    }

    const safeName = (fileName || 'invoice.pdf').replace(/[\r\n\u0000]/g, '').trim() || 'invoice.pdf';
    const title = escapeHtml(safeName);
    const urlJson = JSON.stringify(url);
    const nameJson = JSON.stringify(safeName);

    preview.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      height: 100vh;
      display: flex;
      flex-direction: column;
      font-family: ui-sans-serif, system-ui, sans-serif;
      background: #111827;
      color: #f9fafb;
    }
    header {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 14px;
      background: #0f172a;
      border-bottom: 1px solid #334155;
    }
    h1 {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    button {
      appearance: none;
      border: 0;
      border-radius: 8px;
      background: #059669;
      color: #fff;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      padding: 8px 14px;
      cursor: pointer;
      white-space: nowrap;
    }
    button:hover { background: #047857; }
    button:focus-visible { outline: 2px solid #6ee7b7; outline-offset: 2px; }
    iframe {
      flex: 1;
      width: 100%;
      border: 0;
      background: #525659;
    }
  </style>
</head>
<body>
  <header>
    <h1>${title}</h1>
    <button type="button" id="download-btn">Download PDF</button>
  </header>
  <iframe title="${title}" src="${url}"></iframe>
  <script>
    document.getElementById('download-btn').addEventListener('click', function () {
      var a = document.createElement('a');
      a.href = ${urlJson};
      a.download = ${nameJson};
      document.body.appendChild(a);
      a.click();
      a.remove();
    });
  </script>
</body>
</html>`);
    preview.document.close();

    const revoke = () => URL.revokeObjectURL(url);
    const timer = window.setTimeout(revoke, 30 * 60_000);
    const poll = window.setInterval(() => {
      if (preview.closed) {
        window.clearInterval(poll);
        window.clearTimeout(timer);
        revoke();
      }
    }, 1500);
  };

  /**
   * Preview a same-origin PDF URL. The viewer Save dialog uses the name on that
   * URL (and Content-Disposition), not a blob id.
   */
  const openPdfAtUrl = (url: string) => {
    const preview = window.open('', '_blank');
    if (!preview) {
      throw new Error('Pop-up blocked — allow pop-ups to view the PDF.');
    }
    const urlHtml = escapeHtml(url);
    const urlJson = JSON.stringify(url);
    preview.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Invoice PDF</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      height: 100vh;
      display: flex;
      flex-direction: column;
      font-family: ui-sans-serif, system-ui, sans-serif;
      background: #111827;
      color: #f9fafb;
    }
    header {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 14px;
      background: #0f172a;
      border-bottom: 1px solid #334155;
    }
    h1 {
      margin: 0;
      font-size: 14px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    button {
      appearance: none;
      border: 0;
      border-radius: 8px;
      background: #059669;
      color: #fff;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      padding: 8px 14px;
      cursor: pointer;
      white-space: nowrap;
    }
    button:hover { background: #047857; }
    iframe {
      flex: 1;
      width: 100%;
      border: 0;
      background: #525659;
    }
  </style>
</head>
<body>
  <header>
    <h1 id="pdf-title">Invoice PDF</h1>
    <button type="button" id="download-btn">Download PDF</button>
  </header>
  <iframe id="pdf-frame" title="Invoice PDF" src="${urlHtml}"></iframe>
  <script>
    var pdfUrl = ${urlJson};
    function nameFromDisposition(header) {
      var value = header || '';
      var star = value.indexOf("filename*=UTF-8''");
      if (star >= 0) {
        var encoded = value.slice(star + 17).split(';')[0].trim();
        try { return decodeURIComponent(encoded); } catch (e) {}
      }
      var quoted = value.match(/filename="([^"]+)"/);
      return quoted ? quoted[1] : 'invoice.pdf';
    }
    function showName(name) {
      if (!name || name === 'file') return;
      document.title = name;
      var title = document.getElementById('pdf-title');
      if (title) title.textContent = name;
    }
    document.getElementById('pdf-frame').addEventListener('load', function () {
      try {
        var path = this.contentWindow.location.pathname || '';
        showName(decodeURIComponent(path.split('/').pop() || ''));
      } catch (e) {}
    });
    document.getElementById('download-btn').addEventListener('click', function () {
      fetch(pdfUrl, { credentials: 'include' }).then(function (res) {
        if (!res.ok) throw new Error('Could not download the invoice PDF.');
        var name = nameFromDisposition(res.headers.get('content-disposition'));
        return res.blob().then(function (blob) {
          var file = new File([blob], name, { type: blob.type || 'application/pdf' });
          var objectUrl = URL.createObjectURL(file);
          var a = document.createElement('a');
          a.href = objectUrl;
          a.download = name;
          document.body.appendChild(a);
          a.click();
          a.remove();
        });
      }).catch(function (err) {
        alert(err && err.message ? err.message : 'Could not download the invoice PDF.');
      });
    });
  </script>
</body>
</html>`);
    preview.document.close();
  };

  return {
    getDashboard: () =>
      request('/billing/dashboard').then((r) => parseJson<{ data: unknown }>(r)),

    getExecutiveDashboard: (params: { period: string; airline?: string; service?: string }) => {
      const qs = new URLSearchParams({ period: params.period });
      if (params.airline && params.airline !== 'All airlines') qs.set('airline', params.airline);
      if (params.service && params.service !== 'All') qs.set('service', params.service);
      return request(`/billing/dashboard/executive?${qs.toString()}`).then((r) =>
        parseJson<{
          data: {
            periodLabel: string;
            compareLabel: string;
            grossExclTax: number;
            grossChangeAmount: number;
            grossChangePercent: number | null;
            flights: number;
            previousFlights: number;
            eligibleFlights: number;
            invoicedFlights: number;
            completionPercent: number;
            additionalExclTax: number;
            invoicedInclTax: number;
            unbilledFlights?: number;
            missingRateInvoices?: number;
            trend?: Array<{ label: string; current: number; prior: number }>;
            serviceMix?: Array<{ name: string; amount: number }>;
            airlines?: Array<{ code: string; name: string; amount: number }>;
          };
        }>(r),
      );
    },

    listCustomers: (params?: {
      search?: string;
      page?: number;
      limit?: number;
      active?: 'true' | 'false' | 'all';
    }) => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      if (params?.active) qs.set('active', params.active);
      const q = qs.toString();
      return request(`/billing/customers${q ? `?${q}` : ''}`).then((r) =>
        parseJson<{ data: unknown[]; meta?: { total?: number; totalPages?: number } }>(r),
      );
    },

    createCustomer: (body: Record<string, unknown>) =>
      request('/billing/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    updateCustomer: (id: string, body: Record<string, unknown>) =>
      request(`/billing/customers/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deleteCustomer: (id: string) =>
      request(`/billing/customers/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    bulkDeleteCustomers: (ids: string[]) =>
      request('/billing/customers/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    deleteAllCustomers: () =>
      request('/billing/customers/delete-all', { method: 'POST' }).then((r) => parseJson(r)),

    uploadCustomerAnnexure: (id: string, category: 'ADS' | 'BHS', file: File) => {
      const body = new FormData();
      body.append('category', category);
      body.append('file', file);
      return request(`/billing/customers/${id}/annexure`, {
        method: 'POST',
        body,
      }).then((r) => parseJson(r));
    },

    deleteCustomerAnnexure: (id: string, category: 'ADS' | 'BHS') =>
      request(`/billing/customers/${id}/annexure?category=${category}`, { method: 'DELETE' }).then(
        (r) => parseJson(r),
      ),

    openCustomerAnnexure: async (customerCode: string, category: 'ADS' | 'BHS') => {
      const qs = new URLSearchParams({
        customerCode: customerCode.trim().toUpperCase(),
        category,
      });
      const res = await request(`/billing/customers/annexure-file?${qs.toString()}`);
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || type.includes('application/json')) {
        await parseJson(res);
        return;
      }
      const blob = await res.blob();
      const pdf = blob.type.includes('pdf')
        ? blob
        : new Blob([await blob.arrayBuffer()], { type: 'application/pdf' });
      const fileName = annexureFileNameFromDisposition(
        res.headers.get('content-disposition'),
        `${customerCode.trim().toUpperCase()}-${category}-annexure.pdf`,
      );
      openPdfBlob(pdf, fileName);
    },

    listAircraftMaster: () =>
      request('/billing/aircraft-master').then((r) =>
        parseJson<{ data: AircraftMasterRecord[] }>(r),
      ),

    importAircraftMaster: (rows: AircraftMasterWrite[]) =>
      request('/billing/aircraft-master/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      }).then((r) => parseJson<{ data: { created: number; updated: number } }>(r)),

    createAircraftMaster: (body: AircraftMasterWrite) =>
      request('/billing/aircraft-master', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: AircraftMasterRecord }>(r)),

    updateAircraftMaster: (id: string, body: AircraftMasterWrite) =>
      request(`/billing/aircraft-master/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: AircraftMasterRecord }>(r)),

    deleteAircraftMaster: (id: string) =>
      request(`/billing/aircraft-master/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    listAeraTariffs: () =>
      request('/billing/aera-tariff').then((r) => parseJson<{ data: AeraTariffOrder[] }>(r)),

    importAeraTariffs: (stations: unknown[]) =>
      request('/billing/aera-tariff/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stations }),
      }).then((r) =>
        parseJson<{ data: Array<{ station: string; orderNumber: string; status: string; reason?: string }> }>(r),
      ),

    listEquipmentMaster: () =>
      request('/billing/equipment-master').then((r) =>
        parseJson<{ data: EquipmentMasterRecord[] }>(r),
      ),

    importEquipmentMaster: (rows: EquipmentMasterWrite[]) =>
      request('/billing/equipment-master/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      }).then((r) => parseJson<{ data: { created: number; updated: number } }>(r)),

    createEquipmentMaster: (body: EquipmentMasterWrite) =>
      request('/billing/equipment-master', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: EquipmentMasterRecord }>(r)),

    updateEquipmentMaster: (id: string, body: EquipmentMasterWrite) =>
      request(`/billing/equipment-master/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: EquipmentMasterRecord }>(r)),

    deleteEquipmentMaster: (id: string) =>
      request(`/billing/equipment-master/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    replaceEquipmentMasterUom: (body: { fromUom: string; toUom: string }) =>
      request('/billing/equipment-master/replace-uom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(
        (r) =>
          parseJson<{
            data: {
              fromUom: string;
              toUom: string;
              equipmentMaster: number;
              serviceCatalog: number;
              contracts: number;
              rateCards: number;
              rafAdhoc: number;
            };
          }>(r),
      ),

    replaceEquipmentMasterColumn: (body: {
      column: 'itemNo' | 'description' | 'unitType' | 'uom' | 'abbreviation';
      fromValue: string;
      toValue: string;
    }) =>
      request('/billing/equipment-master/replace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(
        (r) =>
          parseJson<{
            data: {
              column: 'itemNo' | 'description' | 'unitType' | 'uom' | 'abbreviation';
              fromValue: string;
              toValue: string;
              equipmentMaster: number;
              serviceCatalog: number;
              contracts: number;
              rateCards: number;
              rafAdhoc: number;
            };
          }>(r),
      ),

    listServiceCatalog: (params?: { category?: string; search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.category) qs.set('category', params.category);
      if (params?.search) qs.set('search', params.search);
      const q = qs.toString();
      return request(`/billing/service-catalog${q ? `?${q}` : ''}`).then((r) => parseJson(r));
    },

    createServiceCatalog: (body: Record<string, unknown>) =>
      request('/billing/service-catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    updateServiceCatalog: (serviceCode: string, body: Record<string, unknown>) =>
      request(`/billing/service-catalog/${encodeURIComponent(serviceCode)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deleteServiceCatalog: (serviceCode: string) =>
      request(`/billing/service-catalog/${encodeURIComponent(serviceCode)}`, {
        method: 'DELETE',
      }).then((r) => parseJson(r)),

    bulkDeleteServiceCatalog: (serviceCodes: string[]) =>
      request('/billing/service-catalog/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceCodes }),
      }).then((r) => parseJson(r)),

    deleteAllServiceCatalog: () =>
      request('/billing/service-catalog/delete-all', { method: 'POST' }).then((r) =>
        parseJson(r),
      ),

    listContracts: (customerCode?: string) => {
      const q = customerCode ? `?customerCode=${encodeURIComponent(customerCode)}` : '';
      return request(`/billing/contracts${q}`).then((r) => parseJson(r));
    },

    getContract: (id: string) =>
      request(`/billing/contracts/${encodeURIComponent(id)}`).then((r) => parseJson(r)),

    getContractSignedPdf: async (id: string) => {
      const res = await request(
        `/billing/contracts/${encodeURIComponent(id)}/signed-pdf`,
        { timeoutMs: 120000 },
      );
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Could not open the signed contract PDF (${res.status})`);
      }
      return res.blob();
    },

    createContract: (body: Record<string, unknown>) =>
      request('/billing/contracts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    activateContract: (
      id: string,
      body?: { kycOverride?: boolean; kycOverrideReason?: string },
    ) =>
      request(`/billing/contracts/${id}/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      }).then((r) => parseJson(r)),

    updateContract: (id: string, body: Record<string, unknown>) =>
      request(`/billing/contracts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deleteContract: (id: string) =>
      request(`/billing/contracts/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    bulkDeleteContracts: (ids: string[]) =>
      request('/billing/contracts/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    deleteAllContracts: () =>
      request('/billing/contracts/delete-all', { method: 'POST' }).then((r) => parseJson(r)),

    listRateCards: (params?: { customerCode?: string; serviceCode?: string }) => {
      const qs = new URLSearchParams();
      if (params?.customerCode?.trim()) {
        qs.set('customerCode', params.customerCode.trim().toUpperCase());
      }
      if (params?.serviceCode?.trim()) {
        qs.set('serviceCode', params.serviceCode.trim());
      }
      const q = qs.toString();
      return request(`/billing/rate-cards${q ? `?${q}` : ''}`).then((r) => parseJson(r));
    },

    createRateCard: (body: Record<string, unknown>) =>
      request('/billing/rate-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    updateRateCard: (id: string, body: Record<string, unknown>) =>
      request(`/billing/rate-cards/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deleteRateCard: (id: string) =>
      request(`/billing/rate-cards/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    bulkDeleteRateCards: (ids: string[]) =>
      request('/billing/rate-cards/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    deleteAllRateCards: () =>
      request('/billing/rate-cards/delete-all', { method: 'POST' }).then((r) => parseJson(r)),

    listPriceCardAirlines: (params?: { handlingType?: string; customerCode?: string }) => {
      const qs = new URLSearchParams();
      if (params?.handlingType) qs.set('handlingType', params.handlingType);
      if (params?.customerCode?.trim()) {
        qs.set('customerCode', params.customerCode.trim().toUpperCase());
      }
      const q = qs.toString();
      return request(`/billing/price-card-airlines${q ? `?${q}` : ''}`).then((r) => parseJson(r));
    },

    createPriceCardAirlinesBulk: (body: Record<string, unknown>) =>
      request('/billing/price-card-airlines/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deletePriceCardAirline: (id: string) =>
      request(`/billing/price-card-airlines/${id}`, { method: 'DELETE' }).then((r) =>
        parseJson(r),
      ),

    previewPriceRevision: (body: PriceRevisionRequest) =>
      request('/billing/price-card-airlines/revision/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: PriceRevisionResult }>(r)),

    applyPriceRevision: (body: PriceRevisionRequest) =>
      request('/billing/price-card-airlines/revision/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: PriceRevisionResult }>(r)),

    listAdsUnbilled: (params: { from: string; to: string; customerCode?: string }) => {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      if (params.customerCode?.trim()) qs.set('customerCode', params.customerCode.trim().toUpperCase());
      return request(`/billing/ads-unbilled?${qs.toString()}`).then((r) =>
        parseJson<{ data: AdsUnbilledResult }>(r),
      );
    },

    listOtherCharges: (params?: { month?: string; customerCode?: string }) => {
      const qs = new URLSearchParams();
      if (params?.month) qs.set('month', params.month);
      if (params?.customerCode?.trim()) qs.set('customerCode', params.customerCode.trim().toUpperCase());
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request(`/billing/other-charges${suffix}`).then((r) =>
        parseJson<{ data: OtherChargeList }>(r),
      );
    },

    createOtherCharge: (body: OtherChargeInput) =>
      request('/billing/other-charges', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: OtherCharge }>(r)),

    updateOtherCharge: (id: string, body: Partial<Omit<OtherChargeInput, 'customerCode' | 'kind'>>) =>
      request(`/billing/other-charges/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: OtherCharge }>(r)),

    deleteOtherCharge: (id: string) =>
      request(`/billing/other-charges/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    markOtherChargeNotBilled: (id: string, month: string) =>
      request(`/billing/other-charges/${id}/mark-not-billed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month }),
      }).then((r) => parseJson<{ data: OtherCharge }>(r)),

    generateOtherCharges: (body: { month: string; customerCode?: string }) =>
      request('/billing/other-charges/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: OtherChargeGenerateResult }>(r)),

    listReceivables: (params: {
      from: string;
      to: string;
      customerCode?: string;
      asOf?: string;
      interestPercent?: number;
      creditDays?: number;
    }) => {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      if (params.customerCode?.trim()) qs.set('customerCode', params.customerCode.trim().toUpperCase());
      if (params.asOf) qs.set('asOf', params.asOf);
      if (params.interestPercent != null) qs.set('interestPercent', String(params.interestPercent));
      if (params.creditDays != null) qs.set('creditDays', String(params.creditDays));
      return request(`/billing/payments/receivables?${qs.toString()}`).then((r) =>
        parseJson<{ data: ReceivablesResult }>(r),
      );
    },

    listInvoicePayments: (invoiceId: string) =>
      request(`/billing/payments/invoice/${invoiceId}`).then((r) =>
        parseJson<{ data: { items: InvoicePayment[]; total: number } }>(r),
      ),

    createInvoicePayment: (body: InvoicePaymentInput) =>
      request('/billing/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson<{ data: InvoicePayment }>(r)),

    deleteInvoicePayment: (id: string) =>
      request(`/billing/payments/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    updatePriceCardAirline: (id: string, body: Record<string, unknown>) =>
      request(`/billing/price-card-airlines/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    listRafAdhocRates: () =>
      request('/billing/raf-adhoc-rates').then((r) => parseJson(r)),

    createRafAdhocRates: (body: Record<string, unknown>) =>
      request('/billing/raf-adhoc-rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    updateRafAdhocRate: (id: string, body: Record<string, unknown>) =>
      request(`/billing/raf-adhoc-rates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deleteRafAdhocRate: (id: string) =>
      request(`/billing/raf-adhoc-rates/${id}`, { method: 'DELETE' }).then((r) =>
        parseJson(r),
      ),

    getSettings: () => request('/billing/settings').then((r) => parseJson(r)),

    updateSettings: (body: Record<string, unknown>) =>
      request('/billing/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    listTaxRules: () => request('/billing/tax-rules').then((r) => parseJson(r)),

    createTaxRule: (body: Record<string, unknown>) =>
      request('/billing/tax-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    updateTaxRule: (id: string, body: Record<string, unknown>) =>
      request(`/billing/tax-rules/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    listExchangeRates: () => request('/billing/exchange-rates').then((r) => parseJson(r)),

    getEffectiveExchangeRate: (params: { currencyCode: string; date: string }) => {
      const qs = new URLSearchParams({
        currencyCode: params.currencyCode,
        date: params.date,
      });
      return request(`/billing/exchange-rates/effective?${qs}`).then((r) => parseJson(r));
    },

    createExchangeRate: (body: Record<string, unknown>) =>
      request('/billing/exchange-rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    updateExchangeRate: (id: string, body: Record<string, unknown>) =>
      request(`/billing/exchange-rates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deleteExchangeRate: (id: string) =>
      request(`/billing/exchange-rates/${id}`, {
        method: 'DELETE',
      }).then((r) => parseJson(r)),

    listSequences: () => request('/billing/sequences').then((r) => parseJson(r)),

    createSequence: (body: Record<string, unknown>) =>
      request('/billing/sequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    updateSequence: (id: string, body: Record<string, unknown>) =>
      request(`/billing/sequences/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deleteSequence: (id: string) =>
      request(`/billing/sequences/${id}`, {
        method: 'DELETE',
      }).then((r) => parseJson(r)),

    listSources,

    listScheduledFlights: (params: {
      from: string;
      to: string;
      dateBasis?: string;
      customerCode?: string;
    }) => listSources('scheduled-flights', params),

    listCleaning: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('cleaning', params),

    listRaf: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('raf', params),

    listUld: (params: { month?: string; airline?: string } = {}) => {
      const q = new URLSearchParams();
      if (params.month) q.set('month', params.month);
      if (params.airline) q.set('airline', params.airline);
      const qs = q.toString();
      return request(`/billing/sources/uld${qs ? `?${qs}` : ''}`).then((r) =>
        parseJson<{
          success?: boolean;
          months: Array<{ month: string; label: string; airlines: number; rows: number }>;
          month: string | null;
          airlines: string[];
          sheet: {
            airline: string;
            uldTypes: string[];
            opening: Array<{ uldType: string; balance: number | null }>;
            rows: Array<{
              date: string;
              flightNo: string;
              flag: '' | 'A320' | 'XXLD';
              movements: Array<{
                uldType: string;
                inQty: number | null;
                outQty: number | null;
                balance: number | null;
              }>;
            }>;
          } | null;
        }>(r),
      );
    },

    listEbc: (params: { month?: string; airline?: string } = {}) => {
      const q = new URLSearchParams();
      if (params.month) q.set('month', params.month);
      if (params.airline) q.set('airline', params.airline);
      const qs = q.toString();
      return request(`/billing/sources/ebc${qs ? `?${qs}` : ''}`).then((r) =>
        parseJson<{
          success?: boolean;
          months: Array<{ month: string; label: string; airlines: number; rows: number }>;
          month: string | null;
          airlines: string[];
          sheet: {
            airline: string;
            layout: 'qp' | 'vj';
            rows: Array<{
              date: string;
              flightNo: string;
              passengerName: string;
              pnr: string;
              receiptNo: string;
              chargeType: string;
              quantity: string;
              rate: number | null;
              amount: number | null;
              tax: number | null;
              total: number | null;
              paymentMode: string;
              paymentNote: string;
            }>;
            dailyTotals: Array<{
              date: string;
              upi: number | null;
              cash: number | null;
              card: number | null;
              total: number | null;
            }>;
            monthSplit: {
              upi: number | null;
              cash: number | null;
              card: number | null;
              total: number | null;
            } | null;
          } | null;
        }>(r),
      );
    },

    importEbc: async (file: File) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return request('/billing/sources/ebc/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataBase64: btoa(binary), fileName: file.name }),
      }).then((r) =>
        parseJson<{
          success?: boolean;
          months: Array<{ month: string; label: string; airline: string; rows: number; total: number | null }>;
        }>(r),
      );
    },

    importUld: async (file: File, kind: 'others' | 'ua-vs') => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return request('/billing/sources/uld/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataBase64: btoa(binary), kind }),
      }).then((r) =>
        parseJson<{
          success?: boolean;
          months: Array<{ month: string; label: string; airlines: number; rows: number }>;
        }>(r),
      );
    },

    listRafAirlines: () =>
      request('/billing/sources/raf/airlines').then((r) =>
        parseJson<{
          success?: boolean;
          data?: Array<{
            customerCode: string;
            name: string;
            deepCleaning?: boolean;
            nightHaltCleaning?: boolean;
            exteriorCleaning?: boolean;
          }>;
        }>(r),
      ),

    listMaas: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('maas', params),

    listEbcBilling: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('ebc/lines', params),

    listAds: (params: {
      from: string;
      to: string;
      dateBasis?: string;
      customerCode?: string;
    }) => listSources('ads', params),

    listAdsAircraftTypes: (params: {
      from: string;
      to: string;
      customerCode: string;
      dateBasis?: string;
    }) => {
      const qs = new URLSearchParams();
      qs.set('from', params.from);
      qs.set('to', params.to);
      qs.set('customerCode', params.customerCode);
      if (params.dateBasis) qs.set('dateBasis', params.dateBasis);
      return request(`/billing/sources/ads/aircraft-types?${qs.toString()}`).then((r) =>
        parseJson(r),
      );
    },

    listCustom: (params: {
      from: string;
      to: string;
      dateBasis?: string;
      customerCode?: string;
    }) => listSources('custom', params),

    listXxldScheduled: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('xxld', params),

    listXxldNonScheduled: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('xxld/non-scheduled', params),

    listEquipment: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('equipment', params),

    listManpower: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('manpower', params),

    listNonScheduled: (params: { from: string; to: string; customerCode?: string }) =>
      listSources('non-scheduled', params),

    listPreparation: (params?: {
      status?: string;
      from?: string;
      to?: string;
      customerCode?: string;
      sourceType?: string;
      page?: number;
      limit?: number;
    }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      if (params?.from) qs.set('from', params.from);
      if (params?.to) qs.set('to', params.to);
      if (params?.customerCode) qs.set('customerCode', params.customerCode);
      if (params?.sourceType) qs.set('sourceType', params.sourceType);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      const q = qs.toString();
      const path = `/billing/preparation${q ? `?${q}` : ''}`;
      return request(path).then((r) =>
        parseJsonWithFallback<{
          data: import('@/lib/billing-shared/types').BillingPreparationRecord[];
          meta?: {
            tabCounts?: Record<string, number>;
            scopedTabCounts?: Record<string, number>;
            scopedTotal?: number;
            scopedReadyCount?: number;
            scopedCustomCount?: number;
            total?: number;
            page?: number;
            limit?: number;
          };
        }>(r, { data: [], meta: { total: 0 } }),
      );
    },

    updateCustomBilling: (
      id: string,
      body: {
        lines: Array<{
          particular: string;
          used: number;
          charged: number;
          aircraftType?: string;
          unit: string;
          ratePerUnit: number;
        }>;
        concessionPercent?: number;
        conversionRate?: number | null;
      },
    ) =>
      request(`/billing/preparation/${id}/custom-billing`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    submitCustomBilling: (body: {
      preparationRecordIds?: string[];
      customerCode?: string;
      billingPeriodStart?: string;
      billingPeriodEnd?: string;
      concessionPercent?: number;
      conversionRate?: number;
      flightNo?: string;
      bookingNo?: string;
      registrationNo?: string;
      routing?: string;
      opsType?: string;
      aircraftType?: string;
      categoryOfFlight?: string;
      lines?: Array<{
        particular: string;
        used: number;
        charged: number;
        aircraftType?: string;
        unit: string;
        ratePerUnit: number;
      }>;
    }) =>
      request('/billing/preparation/submit-custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    getPreparation: (id: string) =>
      request(`/billing/preparation/${id}`).then((r) => parseJson(r)),

    ingestPreparation: (body: {
      billingPeriodStart: string;
      billingPeriodEnd: string;
      rows: unknown[];
    }) =>
      request('/billing/preparation/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) =>
        parseJson(r),
      ),

    validatePreparation: (id: string) =>
      request(`/billing/preparation/${id}/validate`, { method: 'POST' }).then((r) =>
        parseJson(r),
      ),

    refreshPreparation: (params?: {
      from?: string;
      to?: string;
      customerCode?: string;
      status?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.from) qs.set('from', params.from);
      if (params?.to) qs.set('to', params.to);
      if (params?.customerCode) qs.set('customerCode', params.customerCode);
      if (params?.status) qs.set('status', params.status);
      const q = qs.toString();
      return request(`/billing/preparation/refresh${q ? `?${q}` : ''}`, {
        method: 'POST',
      }).then((r) =>
        parseJson<{
          data?: {
            refreshed?: number;
            statusChanged?: number;
            failed?: number;
            total?: number;
          };
        }>(r),
      );
    },

    updatePreparationChecklist: (
      id: string,
      body: {
        manualOverrides?: Record<string, boolean>;
        customChecks?: Array<{
          id: string;
          label: string;
          message?: string;
          passed: boolean;
        }>;
        cancellationBilling?: {
          enabled: boolean;
          bhsChargeablePercent?: number;
        };
      },
    ) =>
      request(`/billing/preparation/${id}/checklist`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    sendBackPreparation: (
      id: string,
      body: {
        targetStatus: 'eligible' | 'pending' | 'validation_error';
        reason?: string;
      },
    ) =>
      request(`/billing/preparation/${id}/send-back`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    addPreparationRemark: (
      id: string,
      body: {
        body: string;
        audience: 'preparation' | 'draft_invoicing' | 'all';
        directedToUserId?: string;
        directedToUserName?: string;
      },
    ) =>
      request(`/billing/preparation/${id}/remarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    rejectPreparation: (id: string, reason?: string) =>
      request(`/billing/preparation/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      }).then((r) => parseJson(r)),

    markPreparationReady: (id: string) =>
      request(`/billing/preparation/${id}/ready`, { method: 'POST' }).then((r) =>
        parseJson(r),
      ),

    bulkMarkPreparationReady: (ids: string[]) =>
      request('/billing/preparation/bulk-ready', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) =>
        parseJson<{
          data?: {
            succeeded?: number;
            failed?: number;
            results?: Array<{ id: string; ok: boolean; message?: string }>;
          };
        }>(r),
      ),

    bulkMarkPreparationReadyByFilter: (body: {
      status: 'pending' | 'eligible' | 'validation_error';
      from?: string;
      to?: string;
      customerCode?: string;
    }) =>
      request('/billing/preparation/bulk-ready-by-filter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) =>
        parseJson<{
          data?: {
            succeeded?: number;
            failed?: number;
            results?: Array<{ id: string; ok: boolean; message?: string }>;
          };
        }>(r),
      ),

    bulkDeletePreparation: (ids: string[]) =>
      request('/billing/preparation/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) =>
        parseJson<{
          data?: {
            deleted?: number;
            failed?: Array<{ id: string; message: string }>;
            failedCount?: number;
            requested?: number;
          };
        }>(r),
      ),

    bulkDeletePreparationByFilter: (body: {
      status:
        | 'pending'
        | 'eligible'
        | 'validation_error'
        | 'rejected'
        | 'ready_for_invoice';
      from?: string;
      to?: string;
      customerCode?: string;
    }) =>
      request('/billing/preparation/bulk-delete-by-filter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) =>
        parseJson<{
          data?: {
            deleted?: number;
            failed?: Array<{ id: string; message: string }>;
            failedCount?: number;
            requested?: number;
          };
        }>(r),
      ),

    unsendPreparationBySource: (body: {
      billingPeriodStart: string;
      billingPeriodEnd?: string;
      sourceType: string;
      serialNos?: string[];
      usageRowIds?: string[];
    }) =>
      request('/billing/preparation/unsend-by-source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) =>
        parseJson<{
          data?: {
            unsent?: number;
            failed?: Array<{ serialNo: string; message: string }>;
            requested?: number;
            unsentSerialNos?: string[];
            unsentUsageRowIds?: string[];
          };
        }>(r),
      ),

    createDraftsFromPreparation: (body: {
      preparationRecordIds?: string[];
      groupByCustomer?: boolean;
      mergeOpenDraft?: boolean;
      billingPeriodStart?: string;
      billingPeriodEnd?: string;
      customerCode?: string;
      documentDate?: string;
    }) =>
      request('/billing/preparation/create-drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: 300_000,
      }).then((r) => parseJson(r)),

    listReadyInvoiceCustomers: (params?: {
      from?: string;
      to?: string;
      customerCode?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.from) qs.set('from', params.from);
      if (params?.to) qs.set('to', params.to);
      if (params?.customerCode) qs.set('customerCode', params.customerCode);
      const q = qs.toString();
      return request(`/billing/preparation/ready-customers${q ? `?${q}` : ''}`).then((r) =>
        parseJson<{ data: string[] }>(r),
      );
    },

    listInvoiceDrafts: (params?: { status?: string; limit?: number }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      qs.set('limit', String(params?.limit ?? 5000));
      const path = `/billing/invoice-drafts?${qs.toString()}`;
      return request(path).then((r) =>
        parseJsonWithFallback<{ data: unknown[]; meta?: unknown }>(r, { data: [] }),
      );
    },

    getInvoiceDraft: (id: string) =>
      request(`/billing/invoice-drafts/${id}`).then((r) => parseJson(r)),

    addDraftPreparationRemark: (
      draftId: string,
      body: {
        body: string;
        audience: 'preparation' | 'draft_invoicing' | 'all';
        directedToUserId?: string;
        directedToUserName?: string;
        preparationRecordId?: string;
      },
    ) =>
      request(`/billing/invoice-drafts/${draftId}/remarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    submitDraftApproval: (id: string) =>
      request(`/billing/invoice-drafts/${id}/submit-approval`, { method: 'POST' }).then((r) =>
        parseJson(r),
      ),

    convertDraftToUsd: (id: string) =>
      request(`/billing/invoice-drafts/${id}/convert-to-usd`, { method: 'POST' }).then((r) =>
        parseJson(r),
      ),

    convertDraftToInr: (id: string) =>
      request(`/billing/invoice-drafts/${id}/convert-to-inr`, { method: 'POST' }).then((r) =>
        parseJson(r),
      ),

    setDraftTotalReceivableUsd: (id: string) =>
      request(`/billing/invoice-drafts/${id}/total-receivable-usd`, {
        method: 'POST',
      }).then((r) => parseJson(r)),

    setDraftTotalReceivableInr: (id: string) =>
      request(`/billing/invoice-drafts/${id}/total-receivable-inr`, {
        method: 'POST',
      }).then((r) => parseJson(r)),

    recomputeDraftFromPreparation: (id: string) =>
      request(`/billing/invoice-drafts/${id}/recompute-from-preparation`, {
        method: 'POST',
      }).then((r) => parseJson(r)),

    refreshDraftRates: (id: string) =>
      request(`/billing/invoice-drafts/${id}/refresh-rates`, {
        method: 'POST',
      }).then((r) => parseJson(r)),

    refreshAllInvoiceDrafts: () =>
      request(`/billing/invoice-drafts/refresh-all`, {
        method: 'POST',
      }).then((r) => parseJson(r)),

    updateCustomInvoiceDraftLines: (
      id: string,
      body: {
        concessionPercent?: number;
        conversionRate?: number | null;
        lines: Array<{
          particular: string;
          used: number;
          charged: number;
          aircraftType?: string;
          unit: string;
          ratePerUnit: number;
        }>;
      },
    ) =>
      request(`/billing/invoice-drafts/${id}/custom-lines`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    updateInvoiceDraftLines: (
      id: string,
      body: {
        lines: Array<{
          lineNo: number;
          description?: string;
          quantity?: number;
          unitPrice?: number;
          uom?: string;
          usedQuantity?: number;
        }>;
        concessionPercent?: number | null;
      },
    ) =>
      request(`/billing/invoice-drafts/${id}/lines`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    deleteInvoiceDraftLine: (id: string, lineNo: number) =>
      request(`/billing/invoice-drafts/${id}/lines/${lineNo}`, {
        method: 'DELETE',
      }).then((r) => parseJson(r)),

    updateCustomBillDraft: (
      id: string,
      body: {
        billToName?: string;
        billToAddress?: string;
        billToGstin?: string;
        billToPan?: string;
        billToStateCode?: string;
        billToMsme?: string;
        companyMsme?: string;
        placeOfSupply?: string;
        serviceStation?: string;
        serviceTableTitle?: string;
        concessionPercent?: number;
        lines?: Array<{
          lineNo: number;
          description?: string;
          quantity?: number;
          unitPrice?: number;
          uom?: string;
          particular?: string;
          used?: number;
          charged?: number;
          aircraftType?: string;
          ratePerUnit?: number;
        }>;
      },
    ) =>
      request(`/billing/invoice-drafts/${id}/custom-bill`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    splitAdsInvoiceDraft: (id: string, lineNos: number[]) =>
      request(`/billing/invoice-drafts/${id}/split-ads-lines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineNos }),
      }).then((r) => parseJson(r)),

    deleteInvoiceDraft: (id: string) =>
      request(`/billing/invoice-drafts/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    bulkDeleteInvoiceDrafts: (ids: string[]) =>
      request('/billing/invoice-drafts/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    mergeInvoiceDrafts: (ids: string[]) =>
      request('/billing/invoice-drafts/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    listReviewQueue: (params?: { status?: string }) => {
      const qs = params?.status ? `?status=${encodeURIComponent(params.status)}` : '';
      return request(`/billing/review${qs}`).then((r) => parseJson(r));
    },

    approveReview: (invoiceId: string) =>
      request(`/billing/review/${invoiceId}/approve`, { method: 'POST' }).then((r) => parseJson(r)),

    listInvoices: (params?: {
      status?: string;
      customerCode?: string;
      limit?: number;
    }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      if (params?.customerCode) qs.set('customerCode', params.customerCode);
      qs.set('limit', String(params?.limit ?? 5000));
      const q = qs.toString();
      return request(`/billing/invoices${q ? `?${q}` : ''}`).then((r) => parseJson(r));
    },

    getInvoice: (id: string) => request(`/billing/invoices/${id}`).then((r) => parseJson(r)),

    deleteInvoice: (id: string) =>
      request(`/billing/invoices/${id}`, { method: 'DELETE' }).then((r) => parseJson(r)),

    bulkDeleteInvoices: (ids: string[]) =>
      request('/billing/invoices/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    listInvoiceBin: (params?: { customerCode?: string }) => {
      const qs = params?.customerCode
        ? `?customerCode=${encodeURIComponent(params.customerCode)}`
        : '';
      return request(`/billing/invoice-bin${qs}`).then((r) => parseJson(r));
    },

    moveInvoicesToBin: (ids: string[]) =>
      request('/billing/invoice-bin/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    restoreInvoicesFromBin: (ids: string[]) =>
      request('/billing/invoice-bin/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    bulkDeleteInvoiceBin: (ids: string[]) =>
      request('/billing/invoice-bin/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    generateInvoice: (
      id: string,
      body?: { kycOverride?: boolean; kycOverrideReason?: string },
    ) =>
      request(`/billing/invoices/${id}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      }).then((r) => parseJson(r)),

    postInvoice: (id: string, body: { postingDate: string }) =>
      request(`/billing/invoices/${id}/post`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    sendInvoicesToAirline: (ids: string[]) =>
      request('/billing/invoices/send-to-airline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      }).then((r) => parseJson(r)),

    sendInvoiceToAirline: (id: string) =>
      request(`/billing/invoices/${id}/send-to-airline`, { method: 'POST' }).then((r) =>
        parseJson(r),
      ),

    getInvoicePdf: (id: string) =>
      request(`/billing/invoices/${id}/pdf`).then((r) =>
        parseJson<{
          data: { contentType: string; body: string; encoding?: 'base64'; fileName: string };
        }>(r),
      ),

    fetchInvoicePdfBlob,

    openInvoicePdf: async (id: string) => {
      const url = billingUrl(getApiBase(), `/billing/invoices/${encodeURIComponent(id)}/pdf/file`);
      openPdfAtUrl(url);
    },

    openInvoiceAnnexure: async (id: string) => {
      const res = await request(`/billing/invoices/${id}/annexure`);
      const { blob, fileName } = await parsePdfDownloadResponse(res);
      openPdfBlob(blob, fileName);
    },

    openInvoiceSamplePdf: async () => {
      const res = await request('/billing/invoices/pdf/sample');
      const { blob, fileName } = await parsePdfDownloadResponse(res);
      openPdfBlob(blob, fileName);
    },

    downloadInvoiceSamplePdf: async () => {
      const res = await request('/billing/invoices/pdf/sample');
      const { blob, fileName } = await parsePdfDownloadResponse(res);
      triggerBlobDownload(blob, fileName);
    },

    downloadInvoicePdf: async (id: string) => {
      const { blob, fileName } = await fetchInvoicePdfBlob(id);
      triggerBlobDownload(blob, fileName);
    },

    /** Fetch each invoice PDF and merge into one downloadable file (all pages, all airlines). */
    downloadCombinedInvoicePdfs: async (ids: string[], fileName: string) => {
      const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
      if (uniqueIds.length === 0) {
        throw new Error('No invoices selected for PDF export.');
      }
      const blobs: Blob[] = [];
      for (const id of uniqueIds) {
        const { blob } = await fetchInvoicePdfBlob(id);
        blobs.push(blob);
      }
      const combined = await mergePdfBlobs(blobs);
      triggerBlobDownload(combined, fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
    },

    listCreditMemos: () => request('/billing/credit-memos').then((r) => parseJson(r)),

    createCreditMemo: (body: {
      customerCode: string;
      appliesToInvoiceId: string;
      reason: string;
      documentDate: string;
      lines?: Array<Record<string, unknown>>;
    }) =>
      request('/billing/credit-memos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    postCreditMemo: (id: string) =>
      request(`/billing/credit-memos/${id}/post`, { method: 'POST' }).then((r) => parseJson(r)),

    listBackingSheets: () => request('/billing/backing-sheets').then((r) => parseJson(r)),

    listReports: () => request('/billing/reports').then((r) => parseJson(r)),

    generateReport: (type: string, body: { from: string; to: string; customerCode?: string }) =>
      request(`/billing/reports/${type}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    listAuditLogs: (params?: { entityType?: string; limit?: number }) => {
      const qs = new URLSearchParams();
      if (params?.entityType) qs.set('entityType', params.entityType);
      if (params?.limit) qs.set('limit', String(params.limit));
      const q = qs.toString();
      return request(`/billing/audit${q ? `?${q}` : ''}`).then((r) => parseJson(r));
    },

    getCutoverStatus: () => request('/billing/cutover/status').then((r) => parseJson(r)),

    getCutoverReconciliation: (params: { from: string; to: string; customerCode?: string }) => {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      if (params.customerCode) qs.set('customerCode', params.customerCode);
      return request(`/billing/cutover/reconciliation?${qs}`).then((r) => parseJson(r));
    },

    updateCutoverSettings: (body: {
      nativeBillingEnabled?: boolean;
      cutoverPhase?: string;
      parallelRunStartDate?: string;
      bcReadOnlyDate?: string;
      frisPrimaryDate?: string;
    }) =>
      request('/billing/cutover/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    backfillPreparation: (body: {
      billingPeriodStart: string;
      billingPeriodEnd: string;
      dryRun?: boolean;
    }) =>
      request('/billing/cutover/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    importBcBaseline: (body: {
      billingPeriodStart: string;
      billingPeriodEnd: string;
      rows: Array<{ customerCode?: string; invoiceNumber?: string; totalInclTax: number }>;
    }) =>
      request('/billing/cutover/import-bc-baseline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    listParallelSnapshots: (params?: { limit?: number }) => {
      const qs = new URLSearchParams();
      if (params?.limit) qs.set('limit', String(params.limit));
      const q = qs.toString();
      return request(`/billing/cutover/snapshots${q ? `?${q}` : ''}`).then((r) => parseJson(r));
    },

    captureParallelSnapshot: (body: {
      from: string;
      to: string;
      weekLabel?: string;
      weekNumber?: number;
      customerCode?: string;
    }) =>
      request('/billing/cutover/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    signOffParallelPeriod: (body: { from: string; to: string; notes?: string; force?: boolean }) =>
      request('/billing/cutover/sign-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    startParallelRun: () =>
      request('/billing/cutover/start-parallel-run', { method: 'POST' }).then((r) => parseJson(r)),

    getDecommissionReadiness: () =>
      request('/billing/cutover/decommission/readiness').then((r) => parseJson(r)),

    getLegacyExportPolicy: () =>
      request('/billing/cutover/legacy-export-policy').then((r) => parseJson(r)),

    listDecommissionRecords: () =>
      request('/billing/cutover/decommission/records').then((r) => parseJson(r)),

    executeDecommission: (body: { notes?: string; force?: boolean }) =>
      request('/billing/cutover/decommission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    rollbackDecommission: (body: { reason: string }) =>
      request('/billing/cutover/decommission/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    getMisBhsStatus: (params: { from: string; to: string }) => {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      return request(`/billing/mis-bhs/status?${qs.toString()}`).then((r) => parseJson(r));
    },

    downloadMisBhsExcel: async (params: { from: string; to: string }) => {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      const res = await request(`/billing/mis-bhs/export?${qs.toString()}`, {
        timeoutMs: LONG_API_TIMEOUT_MS,
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          sanitizeBillingErrorMessage(
            (() => {
              try {
                const parsed = JSON.parse(text) as { message?: string };
                return parsed.message ?? text;
              } catch {
                return text;
              }
            })(),
          ),
        );
      }
      const disposition = res.headers.get('content-disposition') ?? '';
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      const fileName = match?.[1] ?? `BHS_MIS_${params.from.slice(0, 7)}.xlsx`;
      const buffer = await res.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const isZip = bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b;
      if (!isZip) {
        throw new Error('MIS BHS export returned an empty or invalid Excel file. Try again.');
      }
      const blob = new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      triggerBlobDownload(blob, fileName);
    },

    syncCustomersFromAdvance: () =>
      request('/billing/customers/sync-from-advance', { method: 'POST' }).then((r) => parseJson(r)),

    listKycCases: (params?: {
      status?: string;
      customerCode?: string;
      search?: string;
      page?: number;
      limit?: number;
    }) => {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      if (params?.customerCode) qs.set('customerCode', params.customerCode);
      if (params?.search) qs.set('search', params.search);
      if (params?.page != null) qs.set('page', String(params.page));
      if (params?.limit != null) qs.set('limit', String(params.limit));
      const q = qs.toString();
      return request(`/billing/kyc${q ? `?${q}` : ''}`).then((r) => parseJson(r));
    },

    createKycCase: (body: { customerCode: string; inviteEmail?: string }) =>
      request('/billing/kyc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    getKycCase: (id: string) => request(`/billing/kyc/${id}`).then((r) => parseJson(r)),

    updateKycCase: (id: string, body: { form?: import('./billing-shared/types').BillingKycFormData }) =>
      request(`/billing/kyc/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    sendKycInvite: (id: string, body: { email: string }) =>
      request(`/billing/kyc/${id}/invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => parseJson(r)),

    submitKycCase: (id: string) =>
      request(`/billing/kyc/${id}/submit`, { method: 'POST' }).then((r) => parseJson(r)),

    reviewKycCase: (id: string) =>
      request(`/billing/kyc/${id}/review`, { method: 'POST' }).then((r) => parseJson(r)),

    approveKycCase: (id: string, body?: { note?: string; syncToCustomer?: boolean }) =>
      request(`/billing/kyc/${id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      }).then((r) => parseJson(r)),

    rejectKycCase: (id: string, body?: { note?: string }) =>
      request(`/billing/kyc/${id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      }).then((r) => parseJson(r)),

    uploadKycDocument: (id: string, file: File, docType: string) => {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('docType', docType);
      return request(`/billing/kyc/${id}/documents`, {
        method: 'POST',
        body: fd,
      }).then((r) => parseJson(r));
    },

    getMisAdsStatus: (params: { from: string; to: string }) => {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      return request(`/billing/mis-ads/status?${qs.toString()}`).then((r) => parseJson(r));
    },

    getMisAdsPreview: (params: { from: string; to: string }) => {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      return request(`/billing/mis-ads/preview?${qs.toString()}`, {
        timeoutMs: MIS_ADS_EXPORT_TIMEOUT_MS,
      }).then((r) => parseJson(r));
    },

    downloadMisAdsExcel: async (params: { from: string; to: string }) => {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      const res = await request(`/billing/mis-ads/export?${qs.toString()}`, {
        timeoutMs: MIS_ADS_EXPORT_TIMEOUT_MS,
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          sanitizeBillingErrorMessage(
            (() => {
              try {
                const parsed = JSON.parse(text) as { message?: string };
                return parsed.message ?? text;
              } catch {
                return text;
              }
            })(),
          ),
        );
      }
      const disposition = res.headers.get('content-disposition') ?? '';
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      const fileName = match?.[1] ?? `ADS_MIS_${params.from.slice(0, 7)}.xlsx`;
      const buffer = await res.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        throw new Error('MIS ADS export did not return an Excel file. Refresh and retry.');
      }
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      triggerBlobDownload(blob, fileName);
    },
  };
}

export type BillingApi = ReturnType<typeof createBillingApi>;

export const billingApi = createBillingApi({ getApiBase, fetch: frisFetch });
