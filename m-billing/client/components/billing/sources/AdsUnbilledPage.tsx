'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BillingPageHeader } from '../BillingLayout';
import { billingUi } from '../billingUi';
import type { AdsUnbilledResult, AdsUnbilledRow, BillingApi } from '@/lib/billing-api';
import { resolveDefaultBillingPeriod } from '@/lib/billing-default-period';
import { formatBillingDate } from '@/lib/billing-shared/billing-date-format';
import { useBillingWorkspaceIdentity } from '@/lib/billing-workspace';
import { cn } from '@/lib/utils';

type Props = { api: BillingApi };
type StatusFilter = 'not_on_contract' | 'on_contract_free' | 'all';

const STATUS_LABEL: Record<AdsUnbilledRow['status'], string> = {
  not_on_contract: 'Not on contract',
  on_contract_free: 'On contract, free',
};

/**
 * ADS usage that was priced at zero. Lets the user see what was used and not
 * charged, and open the airline's contract to price it.
 */
export function AdsUnbilledPage({ api }: Props) {
  const stationCode = useBillingWorkspaceIdentity()?.stationCode;
  const defaults = useMemo(() => resolveDefaultBillingPeriod(stationCode), [stationCode]);
  const [from, setFrom] = useState(defaults.from);
  const [to, setTo] = useState(defaults.to);
  const [airline, setAirline] = useState('');
  const [status, setStatus] = useState<StatusFilter>('not_on_contract');
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<AdsUnbilledResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!from || !to || from > to) {
      setError('Choose a from date that is on or before the to date.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.listAdsUnbilled({ from, to });
      setResult(res.data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Could not load ADS usage.');
    } finally {
      setLoading(false);
    }
  }, [api, from, to]);

  // Load once for the default period. Later loads happen on Search.
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stationCode]);

  const airlines = useMemo(
    () => [...new Set((result?.rows ?? []).map((row) => row.customerCode))].sort(),
    [result],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (result?.rows ?? []).filter((row) => {
      if (airline && row.customerCode !== airline) return false;
      if (status !== 'all' && row.status !== status) return false;
      if (!needle) return true;
      return `${row.customerCode} ${row.particular} ${row.serviceCode} ${row.matchedRule ?? ''}`
        .toLowerCase()
        .includes(needle);
    });
  }, [result, airline, status, search]);

  const summary = result?.summary;

  return (
    <div>
      <BillingPageHeader
        title="ADS unbilled usage"
        description="Equipment and services used on flights and priced at zero. Open the contract to charge for them."
      />

      <section className={cn(billingUi.card, 'mb-4 p-4')}>
        <form
          className="grid gap-3 md:grid-cols-[repeat(2,minmax(0,10rem))_minmax(0,12rem)_minmax(0,1fr)_auto] md:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void load();
          }}
        >
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>From</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={billingUi.select} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>To</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={billingUi.select} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Airline</span>
            <select value={airline} onChange={(e) => setAirline(e.target.value)} className={billingUi.select}>
              <option value="">All airlines</option>
              {airlines.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Find equipment</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="e.g. Passenger Coach"
              className={billingUi.select}
            />
          </label>
          <button type="submit" disabled={loading} className={billingUi.btnPrimary}>
            {loading ? 'Loading…' : 'Search'}
          </button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Show">
          {(
            [
              ['not_on_contract', 'Not on contract'],
              ['on_contract_free', 'On contract, free'],
              ['all', 'All'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={status === value}
              onClick={() => setStatus(value)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                status === value
                  ? 'border-[color:var(--billing-primary)] bg-[color:var(--billing-primary)] text-[color:var(--billing-text-inverse)]'
                  : 'border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface)] text-[color:var(--billing-text-secondary)] hover:bg-[color:var(--billing-surface-muted)]',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {error ? (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          {error}
        </div>
      ) : null}

      {summary ? (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {(
            [
              ['Usage lines at zero', summary.lines],
              ['Lines not on any contract', summary.notOnContractLines],
              ['Equipment not on contract', summary.notOnContractItems],
              ['Of those, with a tariff rate', summary.withTariffRate ?? 0],
              ['Airlines', summary.airlines],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className={cn(billingUi.card, 'px-4 py-3')}>
              <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--billing-text-muted)]">
                {label}
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[color:var(--billing-primary)]">
                {value.toLocaleString('en-IN')}
              </p>
            </div>
          ))}
        </div>
      ) : null}

      <section className={cn(billingUi.tableWrap, 'flex min-h-0 flex-col')}>
        {loading && !result ? (
          <p className={billingUi.tableEmpty}>Loading ADS usage…</p>
        ) : rows.length === 0 ? (
          <p className={billingUi.tableEmpty}>
            {result && result.rows.length > 0
              ? 'Nothing matches these filters.'
              : `No ADS usage was priced at zero between ${formatBillingDate(from)} and ${formatBillingDate(to)}.`}
          </p>
        ) : (
          <div className="max-h-[calc(100dvh-27rem)] min-h-[14rem] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-[color:var(--billing-surface-muted)] text-xs uppercase tracking-wide text-[color:var(--billing-text-muted)]">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Airline</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Equipment / service</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Unit</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Lines</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Units</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Flights</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Status</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Station tariff</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Contract</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--billing-border)]">
                {rows.map((row) => (
                  <tr key={`${row.customerCode}|${row.particular}|${row.serviceCode}|${row.uom}`}>
                    <td className="px-4 py-2 font-semibold text-[color:var(--billing-heading)]">{row.customerCode}</td>
                    <td className="px-3 py-2">
                      <span className="font-medium text-[color:var(--billing-heading)]">{row.particular}</span>
                      {row.matchedRule ? (
                        <span className="block text-xs text-[color:var(--billing-text-muted)]">
                          Contract rule: {row.matchedRule}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-[color:var(--billing-text-muted)]">{row.uom || '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.lines.toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.units.toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.flights.toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2">
                      <span
                        className={row.status === 'not_on_contract' ? billingUi.badgeWarning : billingUi.badgeNeutral}
                      >
                        {STATUS_LABEL[row.status as AdsUnbilledRow['status']]}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {row.tariffPriceINR != null || row.tariffPriceUSD != null ? (
                        <>
                          <span className="font-semibold tabular-nums text-[color:var(--billing-heading)]">
                            {[
                              row.tariffPriceINR != null
                                ? `INR ${row.tariffPriceINR.toLocaleString('en-IN')}`
                                : '',
                              row.tariffPriceUSD != null
                                ? `USD ${row.tariffPriceUSD.toLocaleString('en-US')}`
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' / ')}
                          </span>
                          <span className="block text-[color:var(--billing-text-muted)]">
                            {row.tariffUom}
                            {row.contractChargesUnlisted ? ' · charged after Refresh' : ''}
                          </span>
                        </>
                      ) : (
                        <span className="text-[color:var(--billing-text-muted)]">
                          {row.status === 'not_on_contract' ? 'No rate with this name' : '—'}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {row.contractId ? (
                        <Link
                          href={`/billing/rate-cards?handling=ADS&customer=${encodeURIComponent(row.customerCode)}`}
                          className={billingUi.link}
                          title={`Open ADS equipment rules for ${row.customerCode}`}
                        >
                          {row.status === 'not_on_contract' ? 'Add to contract' : 'Open contract'}
                        </Link>
                      ) : (
                        <span className="text-xs text-[color:var(--billing-text-muted)]">No contract in this period</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {result ? (
          <p className={billingUi.tableFooter}>
            {rows.length.toLocaleString('en-IN')} row{rows.length === 1 ? '' : 's'} shown
            {result.truncated ? ' · only the 1,000 most-used items were loaded, narrow the dates to see the rest' : ''}
            {' · '}
            {formatBillingDate(result.from)} to {formatBillingDate(result.to)}
          </p>
        ) : null}
      </section>

      <p className={cn(billingUi.hint, 'mt-3')}>
        &quot;Not on contract&quot; means no ADS equipment rule on the airline&apos;s contract names this item, so it is
        never charged. &quot;On contract, free&quot; means a rule names it and the use was inside the free allowance or
        the rule has no price. After you add or price a rule, click Refresh in Preparation to re-price open flights.
      </p>
    </div>
  );
}
