'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BillingPageHeader } from '../BillingLayout';
import { billingUi } from '../billingUi';
import type {
  BillingApi,
  PriceRevisionRequest,
  PriceRevisionResult,
  PriceRevisionRow,
} from '@/lib/billing-api';
import type { BillingCustomer } from '@/lib/billing-shared/types';
import { formatBillingDate } from '@/lib/billing-shared/billing-date-format';
import { formatPriceCardAirlineCategory } from '@/lib/billing-shared/enums';
import { cn } from '@/lib/utils';

type Props = { api: BillingApi };

function todayYmd(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function money(amount: number | null, currency: string): string {
  if (amount == null) return '—';
  const digits = currency === 'INR' ? 0 : 2;
  return `${currency} ${amount.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** The day before a YYYY-MM-DD date, as YYYY-MM-DD. */
function dayBefore(ymd: string): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function changeText(row: PriceRevisionRow, effectiveDate: string): string {
  if (row.action === 'split') {
    return `Old price ends ${formatBillingDate(dayBefore(effectiveDate))}. New price runs ${formatBillingDate(effectiveDate)} to ${formatBillingDate(row.validTo)}.`;
  }
  if (row.action === 'reprice') return 'This row already starts on that date. Its price is changed.';
  return row.reason;
}

/**
 * Raise or lower an airline's BHS prices from a chosen date.
 * The server builds the preview and builds the plan again on apply, so the
 * figures shown are the figures saved.
 */
export function PriceRevisionPage({ api }: Props) {
  const [customers, setCustomers] = useState<BillingCustomer[]>([]);
  const [customerCode, setCustomerCode] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(todayYmd());
  const [percent, setPercent] = useState('');
  const [preview, setPreview] = useState<PriceRevisionResult | null>(null);
  /** Inputs the preview on screen was built from. Apply is allowed only while they still match. */
  const [previewKey, setPreviewKey] = useState('');
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [typedPrices, setTypedPrices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'' | 'preview' | 'apply'>('');
  const [error, setError] = useState('');
  const [applied, setApplied] = useState<PriceRevisionResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api
      .listCustomers({ limit: 500 })
      .then((res) => {
        if (cancelled) return;
        const rows = ((res.data as BillingCustomer[]) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
        setCustomers(rows);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load airlines.');
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const request = useMemo((): PriceRevisionRequest | null => {
    if (!customerCode || !effectiveDate) return null;
    const percentText = percent.trim();
    const percentValue = percentText === '' ? 0 : Number(percentText);
    if (!Number.isFinite(percentValue)) return null;
    const overrides = Object.entries(typedPrices)
      .filter(([id, text]) => text.trim() !== '' && !excluded.has(id))
      .map(([id, text]) => ({ id, price: Number(text) }));
    if (overrides.some((row) => !Number.isFinite(row.price))) return null;
    return {
      customerCode,
      effectiveDate,
      percent: percentValue,
      overrides,
      excludeIds: [...excluded],
    };
  }, [customerCode, effectiveDate, percent, typedPrices, excluded]);

  const requestKey = request ? JSON.stringify(request) : '';
  const previewIsCurrent = Boolean(preview) && previewKey === requestKey;

  const runPreview = useCallback(async () => {
    if (!request) {
      setError('Choose an airline and a date. The percent and prices must be numbers.');
      return;
    }
    setBusy('preview');
    setError('');
    setApplied(null);
    try {
      const res = await api.previewPriceRevision(request);
      setPreview(res.data);
      setPreviewKey(JSON.stringify(request));
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : 'Could not build the preview.');
    } finally {
      setBusy('');
    }
  }, [api, request]);

  const startOver = () => {
    setPreview(null);
    setPreviewKey('');
    setExcluded(new Set());
    setTypedPrices({});
    setError('');
  };

  const changing = preview?.rows.filter((row) => row.action !== 'skip') ?? [];
  const selectedAirline = customers.find((row) => row.customerCode === customerCode);

  const apply = async () => {
    if (!request || !preview || !previewIsCurrent || changing.length === 0) return;
    const airline = selectedAirline?.name ?? customerCode;
    const ok = window.confirm(
      `Change ${changing.length} price row${changing.length === 1 ? '' : 's'} for ${airline} from ${formatBillingDate(effectiveDate)}?\n\nThe old prices stay in force up to the day before.`,
    );
    if (!ok) return;
    setBusy('apply');
    setError('');
    try {
      const res = await api.applyPriceRevision(request);
      setApplied(res.data);
      setPercent('');
      startOver();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The prices were not changed.');
    } finally {
      setBusy('');
    }
  };

  const appliedRows = applied?.rows.filter((row) => row.action !== 'skip') ?? [];

  return (
    <div>
      <BillingPageHeader
        title="Price revision"
        description="Raise or lower an airline's BHS prices from a date. Earlier flights keep the old price."
        actions={
          <Link href="/billing/rate-cards" className={billingUi.btnSecondary}>
            Rate cards
          </Link>
        }
      />

      <section className={cn(billingUi.card, 'mb-4 p-4')}>
        <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Airline</span>
            <select
              value={customerCode}
              onChange={(event) => {
                setCustomerCode(event.target.value);
                startOver();
                setApplied(null);
              }}
              className={billingUi.select}
            >
              <option value="">Choose an airline</option>
              {customers.map((row) => (
                <option key={row._id} value={row.customerCode}>
                  {row.name} ({row.customerCode})
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>New prices start on</span>
            <input
              type="date"
              value={effectiveDate}
              onChange={(event) => setEffectiveDate(event.target.value)}
              className={billingUi.select}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Change (%)</span>
            <input
              type="number"
              step="0.01"
              value={percent}
              onChange={(event) => setPercent(event.target.value)}
              placeholder="e.g. 5 or -3"
              className={billingUi.select}
            />
          </label>
          <button
            type="button"
            onClick={() => void runPreview()}
            disabled={busy !== '' || !customerCode || !effectiveDate}
            className={billingUi.btnPrimary}
          >
            {busy === 'preview' ? 'Building…' : preview ? 'Update preview' : 'Preview'}
          </button>
        </div>
        <p className={cn(billingUi.hint, 'mt-2')}>
          Leave the percent empty to see the rows first, then type a new price on any row. A typed price
          wins over the percent.
        </p>
      </section>

      {error ? (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          {error}
        </div>
      ) : null}

      {applied ? (
        <section className={cn(billingUi.card, 'mb-4 border-emerald-200 p-4')} role="status">
          <p className="text-sm font-semibold text-emerald-800">
            {appliedRows.length} price row{appliedRows.length === 1 ? '' : 's'} changed for {applied.customerCode}{' '}
            from {formatBillingDate(applied.effectiveDate)}.
          </p>
          <ul className="mt-2 grid gap-1 text-sm text-[color:var(--billing-text-secondary)] sm:grid-cols-2">
            {appliedRows.map((row) => (
              <li key={row.id}>
                <span className="font-semibold">{row.aircraftType}</span> ·{' '}
                {formatPriceCardAirlineCategory(row.category)}: {money(row.currentPrice, row.currencyCode)} →{' '}
                <span className="font-semibold">{money(row.newPrice, row.currencyCode)}</span>
              </li>
            ))}
          </ul>
          <p className={cn(billingUi.hint, 'mt-3')}>
            Flights already in Preparation or on an invoice keep the price they were given. Click Refresh in
            Preparation, or regenerate the invoice, to pick up the new price for flights on or after this date.
          </p>
        </section>
      ) : null}

      {preview ? (
        <section className={cn(billingUi.tableWrap, 'flex min-h-0 flex-col')}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--billing-border)] px-4 py-3">
            <p className="text-sm text-[color:var(--billing-text-secondary)]">
              <span className="font-semibold text-[color:var(--billing-heading)]">
                {changing.length} of {preview.summary.total}
              </span>{' '}
              price rows change from {formatBillingDate(preview.effectiveDate)}.
              {!previewIsCurrent ? (
                <span className="ml-2 font-semibold text-amber-700">
                  You changed something. Click Update preview before applying.
                </span>
              ) : null}
            </p>
            <button
              type="button"
              onClick={() => void apply()}
              disabled={busy !== '' || !previewIsCurrent || changing.length === 0}
              className={billingUi.btnPrimary}
            >
              {busy === 'apply' ? 'Saving…' : `Apply ${changing.length} change${changing.length === 1 ? '' : 's'}`}
            </button>
          </div>

          {preview.annualClause ? (
            <p className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
              Contract {preview.annualClause.contractNumber} also has a yearly increase of{' '}
              {preview.annualClause.percent}% from {formatBillingDate(preview.annualClause.validFrom)}. A price
              set here holds for one year from its start date, then that yearly increase applies again.
            </p>
          ) : null}

          {preview.rows.length === 0 ? (
            <p className={billingUi.tableEmpty}>This airline has no active BHS price rows at this station.</p>
          ) : (
            <div className="max-h-[calc(100dvh-24rem)] min-h-[14rem] overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 z-10 bg-[color:var(--billing-surface-muted)] text-xs uppercase tracking-wide text-[color:var(--billing-text-muted)]">
                  <tr>
                    <th scope="col" className="w-10 px-4 py-2.5">
                      <span className="sr-only">Include</span>
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">Aircraft</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">Category</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">Valid</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold">Current price</th>
                    <th scope="col" className="px-3 py-2.5 text-right font-semibold">New price</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">What happens</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[color:var(--billing-border)]">
                  {preview.rows.map((row) => {
                    const included = row.eligible && !excluded.has(row.id);
                    return (
                      <tr key={row.id} className={cn(!row.eligible && 'opacity-60')}>
                        <td className="px-4 py-2">
                          <input
                            type="checkbox"
                            className={billingUi.checkbox}
                            checked={included}
                            disabled={!row.eligible || busy !== ''}
                            aria-label={`Include ${row.aircraftType} ${formatPriceCardAirlineCategory(row.category)}`}
                            onChange={(event) =>
                              setExcluded((current) => {
                                const next = new Set(current);
                                if (event.target.checked) next.delete(row.id);
                                else next.add(row.id);
                                return next;
                              })
                            }
                          />
                        </td>
                        <td className="px-3 py-2 font-semibold text-[color:var(--billing-heading)]">
                          {row.aircraftType}
                          {row.flightOperation === 'additional' ? (
                            <span className="ml-2 text-xs font-medium text-[color:var(--billing-text-muted)]">
                              Additional
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2">{formatPriceCardAirlineCategory(row.category)}</td>
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                          {formatBillingDate(row.validFrom)} → {formatBillingDate(row.validTo)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                          {money(row.currentPrice, row.currencyCode)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {row.eligible ? (
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              disabled={!included || busy !== ''}
                              value={typedPrices[row.id] ?? ''}
                              placeholder={row.newPrice != null ? String(row.newPrice) : 'Type a price'}
                              aria-label={`New price for ${row.aircraftType} ${formatPriceCardAirlineCategory(row.category)}`}
                              onChange={(event) =>
                                setTypedPrices((current) => ({ ...current, [row.id]: event.target.value }))
                              }
                              className={cn(billingUi.select, 'w-32 text-right tabular-nums')}
                            />
                          ) : (
                            '—'
                          )}
                        </td>
                        <td
                          className={cn(
                            'px-3 py-2 text-xs',
                            row.action === 'skip'
                              ? 'text-[color:var(--billing-text-muted)]'
                              : 'font-medium text-[color:var(--billing-heading)]',
                          )}
                        >
                          {changeText(row, preview.effectiveDate)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : !applied ? (
        <section className={cn(billingUi.card, 'p-5 text-sm text-[color:var(--billing-text-muted)]')}>
          Choose an airline and the date the new prices start, then click Preview. Nothing is saved until you
          click Apply.
        </section>
      ) : null}
    </div>
  );
}
