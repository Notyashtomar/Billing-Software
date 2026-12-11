'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BillingApi } from '@/lib/billing-api';
import { BillingPageHeader } from '../BillingLayout';
import { billingUi } from '../billingUi';
import { FieldGroup, TextInput } from './SettingsFormFields';
import { ExchangeRateEditDialog } from './SettingsEditDialogs';
import { TableEditButton } from '../TableEditButton';

type Props = { api: BillingApi };

function toYearMonth(value: unknown): string {
  const raw = String(value ?? '').slice(0, 10);
  if (/^\d{4}-\d{2}/.test(raw)) return raw.slice(0, 7);
  return '';
}

function formatMonthLabel(yearMonth: string): string {
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) return yearMonth || '—';
  const [y, m] = yearMonth.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function formatRate(value: unknown): string {
  const rate = Number(value);
  if (!Number.isFinite(rate)) return '—';
  return rate.toLocaleString('en-IN', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

function sourceLabel(source: unknown): string {
  const key = String(source ?? 'manual').toLowerCase();
  if (key === 'rbi') return 'RBI';
  if (key === 'import') return 'Imported';
  return 'Manual';
}

/**
 * Master-data page for month-wise USD→INR conversion rates.
 * Rates apply to all airline invoices whose flights fall in that billing month.
 */
export function ConversionRatesPage({ api }: Props) {
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [editRecord, setEditRecord] = useState<{
    _id: string;
    currencyCode: string;
    rateToINR: number;
    startingDate: string;
    source?: string;
  } | null>(null);
  const [form, setForm] = useState({
    currencyCode: 'USD',
    rateToINR: '',
    yearMonth: '',
    source: 'manual',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listExchangeRates();
      const data = res.data as { items?: Array<Record<string, unknown>> };
      setRows(data.items ?? []);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const sortedRows = useMemo(() => {
    return [...rows].sort((a, b) => {
      const da = String(a.startingDate ?? '');
      const db = String(b.startingDate ?? '');
      return db.localeCompare(da);
    });
  }, [rows]);

  const latest = sortedRows[0];
  const latestMonth = latest ? toYearMonth(latest.startingDate) : '';
  const thisMonth = new Date().toISOString().slice(0, 7);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}$/.test(form.yearMonth)) {
      setError('Select a billing month');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.createExchangeRate({
        currencyCode: form.currencyCode || 'USD',
        rateToINR: Number(form.rateToINR),
        yearMonth: form.yearMonth,
        source: form.source,
      });
      setForm({ currencyCode: 'USD', rateToINR: '', yearMonth: '', source: 'manual' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save conversion rate');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (row: Record<string, unknown>) => {
    const id = String(row._id ?? '');
    if (!id) return;
    const monthLabel = formatMonthLabel(toYearMonth(row.startingDate));
    const rate = String(row.rateToINR ?? '');
    const ok = window.confirm(
      `Delete conversion rate for ${monthLabel} (${rate} INR per USD)?\n\nExisting invoices keep their saved ROE until regenerated.`,
    );
    if (!ok) return;

    setDeletingId(id);
    setError('');
    try {
      await api.deleteExchangeRate(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete conversion rate');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <>
      <BillingPageHeader
        title="ROE Master"
        description="One US dollar rate for every station. October saved here is October at Delhi, Chennai, and every other station."
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className={billingUi.kpiDefault}>
          <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--billing-text-muted)]">
            Latest rate
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[color:var(--billing-heading)]">
            {latest ? formatRate(latest.rateToINR) : '—'}
          </p>
          <p className="mt-1 text-sm text-[color:var(--billing-text-muted)]">
            {latestMonth ? `${formatMonthLabel(latestMonth)} · INR per 1 USD` : 'No month saved yet'}
          </p>
        </div>
        <div className={billingUi.kpiDefault}>
          <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--billing-text-muted)]">
            Months on file
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[color:var(--billing-heading)]">
            {loading ? '—' : sortedRows.length}
          </p>
          <p className="mt-1 text-sm text-[color:var(--billing-text-muted)]">Newest month first</p>
        </div>
        <div className={billingUi.kpiSuccess}>
          <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--billing-text-muted)]">
            Where it applies
          </p>
          <p className="mt-1 text-2xl font-semibold text-[color:var(--billing-heading)]">All stations</p>
          <p className="mt-1 text-sm text-[color:var(--billing-text-muted)]">
            USD invoices use the rate for the flight month
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => void create(e)}
        className={`${billingUi.card} mb-4 p-4 sm:p-5`}
      >
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[color:var(--billing-heading)]">Add a month</h2>
            <p className="mt-0.5 text-sm text-[color:var(--billing-text-muted)]">
              Saving October here updates October everywhere.
            </p>
          </div>
        </div>
        {error ? <div className={`${billingUi.alertDanger} mb-4`}>{error}</div> : null}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
          <FieldGroup label="Currency" htmlFor="convCurrency">
            <select
              id="convCurrency"
              value={form.currencyCode}
              onChange={(e) => setForm((f) => ({ ...f, currencyCode: e.target.value }))}
              className={billingUi.select}
            >
              <option value="USD">USD to INR</option>
            </select>
          </FieldGroup>
          <FieldGroup label="Billing month" htmlFor="convMonth">
            <TextInput
              id="convMonth"
              type="month"
              required
              value={form.yearMonth}
              onChange={(v) => setForm((f) => ({ ...f, yearMonth: v }))}
            />
          </FieldGroup>
          <FieldGroup label="INR for 1 USD" htmlFor="convRate">
            <TextInput
              id="convRate"
              type="number"
              required
              value={form.rateToINR}
              onChange={(v) => setForm((f) => ({ ...f, rateToINR: v }))}
              placeholder="95.4450"
            />
          </FieldGroup>
          <FieldGroup label="Source" htmlFor="convSource">
            <select
              id="convSource"
              value={form.source}
              onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))}
              className={billingUi.select}
            >
              <option value="manual">Manual</option>
              <option value="rbi">RBI</option>
              <option value="import">Imported</option>
            </select>
          </FieldGroup>
          <button type="submit" disabled={saving} className={billingUi.btnPrimary}>
            {saving ? 'Saving…' : 'Save rate'}
          </button>
        </div>
      </form>

      <div className={billingUi.tableWrap}>
        {loading ? (
          <p className={billingUi.tableEmpty}>Loading rates…</p>
        ) : sortedRows.length === 0 ? (
          <p className={billingUi.tableEmpty}>No rates yet. Add the first month above.</p>
        ) : (
          <table className="w-full table-fixed text-left text-sm">
            <thead>
              <tr className="border-b border-[color:var(--billing-border)] bg-[color:var(--billing-surface-muted)]">
                <th className={billingUi.tableHeadCell}>Billing month</th>
                <th className={`${billingUi.tableHeadCell} text-right`}>INR per 1 USD</th>
                <th className={billingUi.tableHeadCell}>Source</th>
                <th className={`${billingUi.tableHeadCell} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row) => {
                const id = String(row._id ?? '');
                const month = toYearMonth(row.startingDate);
                const busy = deletingId === id;
                const isLatest = month === latestMonth;
                const isThisMonth = month === thisMonth;
                return (
                  <tr
                    key={id}
                    className={
                      isLatest
                        ? 'border-b border-[color:var(--billing-border)] bg-[color:var(--billing-accent-soft)]/40'
                        : 'border-b border-[color:var(--billing-border)]'
                    }
                  >
                    <td className={billingUi.tableCell}>
                      <span className="font-semibold text-[color:var(--billing-heading)]">
                        {formatMonthLabel(month)}
                      </span>
                      {isThisMonth ? (
                        <span className="ml-2 rounded-full bg-[color:var(--billing-success-soft)] px-2 py-0.5 text-xs font-semibold text-[color:var(--billing-success)]">
                          This month
                        </span>
                      ) : isLatest ? (
                        <span className="ml-2 rounded-full bg-[color:var(--billing-accent-soft)] px-2 py-0.5 text-xs font-semibold text-[color:var(--billing-accent-strong)]">
                          Latest
                        </span>
                      ) : null}
                    </td>
                    <td className={`${billingUi.tableCell} text-right font-semibold tabular-nums text-[color:var(--billing-heading)]`}>
                      {formatRate(row.rateToINR)}
                    </td>
                    <td className={billingUi.tableCell}>
                      <span className="rounded-full bg-[color:var(--billing-surface-muted)] px-2 py-0.5 text-xs font-medium text-[color:var(--billing-text-secondary)]">
                        {sourceLabel(row.source)}
                      </span>
                    </td>
                    <td className={`${billingUi.tableCell} text-right`}>
                      <div className="inline-flex items-center gap-3">
                        <TableEditButton
                          onClick={() =>
                            setEditRecord({
                              _id: id,
                              currencyCode: String(row.currencyCode),
                              rateToINR: Number(row.rateToINR),
                              startingDate: String(row.startingDate),
                              source: row.source != null ? String(row.source) : undefined,
                            })
                          }
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(row)}
                          className="text-sm font-medium text-[color:var(--billing-danger)] hover:underline disabled:opacity-50"
                        >
                          {busy ? 'Deleting…' : 'Delete'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!loading && sortedRows.length > 0 ? (
          <p className={billingUi.tableFooter}>
            {sortedRows.length} month{sortedRows.length === 1 ? '' : 's'} · same list at every station
          </p>
        ) : null}
      </div>

      <ExchangeRateEditDialog
        api={api}
        open={editRecord != null}
        onOpenChange={(open) => {
          if (!open) setEditRecord(null);
        }}
        record={editRecord}
        onSaved={() => void load()}
      />
    </>
  );
}
