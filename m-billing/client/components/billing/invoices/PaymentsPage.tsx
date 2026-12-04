'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import { BillingPageHeader } from '../BillingLayout';
import { billingUi } from '../billingUi';
import type {
  BillingApi,
  InvoicePayment,
  ReceivableRow,
  ReceivablesResult,
} from '@/lib/billing-api';
import { formatBillingDate } from '@/lib/billing-shared/billing-date-format';
import { cn } from '@/lib/utils';

type Props = { api: BillingApi };
type StatusFilter = 'open' | 'overdue' | 'paid' | 'all';

const MODE_LABEL: Record<InvoicePayment['mode'], string> = {
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  cash: 'Cash',
  adjustment: 'Adjustment',
  other: 'Other',
};

const STATUS_LABEL: Record<ReceivableRow['status'], string> = {
  paid: 'Paid',
  part_paid: 'Part paid',
  unpaid: 'Unpaid',
};

function ymdOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** First day of the month two months back, so the last three months show by default. */
function defaultFrom(): string {
  const now = new Date();
  return ymdOf(new Date(now.getFullYear(), now.getMonth() - 2, 1));
}

function money(amount: number, currency: string): string {
  const digits = currency === 'INR' ? 0 : 2;
  return `${currency} ${amount.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

/** "INR 1,000 / USD 20", leaving out a currency with nothing in it. */
function bothCurrencies(inr: number, usd: number): string {
  const parts = [inr ? money(inr, 'INR') : '', usd ? money(usd, 'USD') : ''].filter(Boolean);
  return parts.length ? parts.join(' / ') : 'INR 0';
}

/**
 * Payments received against issued invoices, what is still owed, and interest on
 * late payment. Recording a payment never changes an invoice.
 */
export function PaymentsPage({ api }: Props) {
  const [from, setFrom] = useState(defaultFrom());
  const [to, setTo] = useState(ymdOf(new Date()));
  const [asOf, setAsOf] = useState(ymdOf(new Date()));
  const [interestPercent, setInterestPercent] = useState('18');
  const [creditDays, setCreditDays] = useState('30');
  const [airline, setAirline] = useState('');
  const [status, setStatus] = useState<StatusFilter>('open');
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<ReceivablesResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [active, setActive] = useState<ReceivableRow | null>(null);
  const [payments, setPayments] = useState<InvoicePayment[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paidOn, setPaidOn] = useState(ymdOf(new Date()));
  const [amount, setAmount] = useState('');
  const [tds, setTds] = useState('');
  const [mode, setMode] = useState<InvoicePayment['mode']>('bank_transfer');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [dialogError, setDialogError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!from || !to || from > to) {
      setError('Choose a from date that is on or before the to date.');
      return null;
    }
    const rate = Number(interestPercent || 0);
    const days = Number(creditDays || 0);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      setError('Enter an interest rate from 0 to 100.');
      return null;
    }
    if (!Number.isFinite(days) || days < 0 || days > 365) {
      setError('Enter credit days from 0 to 365.');
      return null;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.listReceivables({
        from,
        to,
        asOf: asOf || undefined,
        interestPercent: rate,
        creditDays: days,
      });
      setResult(res.data);
      return res.data;
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Could not load the invoices.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [api, from, to, asOf, interestPercent, creditDays]);

  // Load once on arrival. Later loads happen on Search and after a payment.
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const airlines = useMemo(
    () =>
      [...new Map((result?.rows ?? []).map((row) => [row.customerCode, row.customerName])).entries()].sort(
        (a, b) => a[1].localeCompare(b[1]),
      ),
    [result],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (result?.rows ?? []).filter((row) => {
      if (airline && row.customerCode !== airline) return false;
      if (status === 'open' && row.outstanding <= 0) return false;
      if (status === 'overdue' && row.daysOverdue <= 0) return false;
      if (status === 'paid' && row.status !== 'paid') return false;
      if (!needle) return true;
      return `${row.invoiceNumber} ${row.customerCode} ${row.customerName}`.toLowerCase().includes(needle);
    });
  }, [result, airline, status, search]);

  const openPayments = async (row: ReceivableRow) => {
    setActive(row);
    setPayments([]);
    setDialogError('');
    setAmount(row.outstanding > 0 ? String(row.outstanding) : '');
    setTds('');
    setReference('');
    setNote('');
    setMode('bank_transfer');
    setPaidOn(ymdOf(new Date()));
    setPaymentsLoading(true);
    try {
      const res = await api.listInvoicePayments(row.invoiceId);
      setPayments(res.data.items ?? []);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Could not load the payments.');
    } finally {
      setPaymentsLoading(false);
    }
  };

  /** Reload the list and keep the dialog on the same invoice with fresh figures. */
  const refreshActive = async (invoiceId: string) => {
    const [fresh, paid] = await Promise.all([load(), api.listInvoicePayments(invoiceId)]);
    setPayments(paid.data.items ?? []);
    const row = fresh?.rows.find((item) => item.invoiceId === invoiceId) ?? null;
    if (row) {
      setActive(row);
      setAmount(row.outstanding > 0 ? String(row.outstanding) : '');
    }
  };

  const savePayment = async () => {
    if (!active) return;
    const received = Number(amount || 0);
    const deducted = Number(tds || 0);
    if (!Number.isFinite(received) || received < 0) return setDialogError('Enter the amount received.');
    if (!Number.isFinite(deducted) || deducted < 0) return setDialogError('Enter a TDS amount of 0 or more.');
    if (received + deducted <= 0) return setDialogError('Enter an amount received or a TDS amount.');
    if (!paidOn) return setDialogError('Enter the date the payment was received.');
    if (Math.round((received + deducted) * 100) > Math.round(active.outstanding * 100) + 1) {
      return setDialogError(
        `This is more than the ${money(active.outstanding, active.currency)} still to be paid on the invoice.`,
      );
    }
    setSaving(true);
    setDialogError('');
    try {
      await api.createInvoicePayment({
        invoiceId: active.invoiceId,
        paidOn,
        amount: received,
        tdsAmount: deducted,
        mode,
        reference: reference.trim() || undefined,
        note: note.trim() || undefined,
      });
      setTds('');
      setReference('');
      setNote('');
      await refreshActive(active.invoiceId);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'The payment was not saved.');
    } finally {
      setSaving(false);
    }
  };

  const removePayment = async (payment: InvoicePayment) => {
    if (!active) return;
    const ok = window.confirm(
      `Delete the payment of ${money(payment.amount + (payment.tdsAmount ?? 0), active.currency)} received on ${formatBillingDate(String(payment.paidOn).slice(0, 10))}?\n\nThe invoice will show that amount as unpaid again.`,
    );
    if (!ok) return;
    setDialogError('');
    try {
      await api.deleteInvoicePayment(payment._id);
      await refreshActive(active.invoiceId);
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'The payment was not deleted.');
    }
  };

  const summary = result?.summary;

  return (
    <div>
      <BillingPageHeader
        title="Payments"
        description="Money received against issued invoices, what is still owed, and interest on late payment."
        actions={
          <Link href="/billing/invoices" className={billingUi.btnSecondary}>
            Invoices
          </Link>
        }
      />

      <section className={cn(billingUi.card, 'mb-4 p-4')}>
        <form
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,10rem))_minmax(0,8rem)_minmax(0,8rem)_auto] lg:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void load();
          }}
        >
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Invoices from</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={billingUi.input} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Invoices to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={billingUi.input} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Position as on</span>
            <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className={billingUi.input} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Interest % a year</span>
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              inputMode="decimal"
              value={interestPercent}
              onChange={(e) => setInterestPercent(e.target.value)}
              className={billingUi.input}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Credit days</span>
            <input
              type="number"
              min={0}
              max={365}
              step={1}
              inputMode="numeric"
              value={creditDays}
              onChange={(e) => setCreditDays(e.target.value)}
              className={billingUi.input}
            />
          </label>
          <button type="submit" disabled={loading} className={billingUi.btnPrimary}>
            {loading ? 'Loading…' : 'Search'}
          </button>
        </form>
        <p className={cn(billingUi.hint, 'mt-2')}>
          Credit days are used when an invoice has no due date and the airline has no payment terms in
          Customers. Interest is simple interest on the unpaid amount for each day after the due date.
        </p>
      </section>

      {error ? (
        <div className={cn(billingUi.alertDanger, 'mb-4')} role="alert">
          {error}
        </div>
      ) : null}

      {summary ? (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(
            [
              ['Invoices', summary.invoices.toLocaleString('en-IN'), `${summary.overdue} overdue`],
              ['Billed', bothCurrencies(summary.billedINR, summary.billedUSD), 'including tax'],
              ['Still to be paid', bothCurrencies(summary.outstandingINR, summary.outstandingUSD), ''],
              [
                'Interest on late payment',
                bothCurrencies(summary.interestINR, summary.interestUSD),
                `at ${result?.interestPercent}% a year, as on ${formatBillingDate(result?.asOf ?? asOf)}`,
              ],
            ] as const
          ).map(([label, value, detail]) => (
            <div key={label} className={cn(billingUi.card, 'px-4 py-3')}>
              <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--billing-text-muted)]">
                {label}
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-[color:var(--billing-primary)]">{value}</p>
              {detail ? <p className={billingUi.hint}>{detail}</p> : null}
            </div>
          ))}
        </div>
      ) : null}

      <section className={cn(billingUi.card, 'mb-4 flex flex-wrap items-end gap-3 p-4')}>
        <label className="flex min-w-[12rem] flex-col gap-1">
          <span className={billingUi.label}>Airline</span>
          <select value={airline} onChange={(e) => setAirline(e.target.value)} className={billingUi.select}>
            <option value="">All airlines</option>
            {airlines.map(([code, name]) => (
              <option key={code} value={code}>
                {name} ({code})
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1">
          <span className={billingUi.label}>Find invoice</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Invoice number or airline"
            className={billingUi.input}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
          {(
            [
              ['open', 'Still to be paid'],
              ['overdue', 'Overdue'],
              ['paid', 'Paid'],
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

      <section className={cn(billingUi.tableWrap, 'flex min-h-0 flex-col')}>
        {loading && !result ? (
          <p className={billingUi.tableEmpty}>Loading invoices…</p>
        ) : rows.length === 0 ? (
          <p className={billingUi.tableEmpty}>
            {result && result.rows.length > 0
              ? 'Nothing matches these filters.'
              : `No invoice was issued between ${formatBillingDate(from)} and ${formatBillingDate(to)}.`}
          </p>
        ) : (
          <div className="max-h-[calc(100dvh-30rem)] min-h-[14rem] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-[color:var(--billing-surface-muted)] text-xs uppercase tracking-wide text-[color:var(--billing-heading)]">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Invoice</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Airline</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Due date</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Invoice total</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Received</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Still to be paid</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Interest</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Status</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--billing-border)]">
                {rows.map((row) => (
                  <tr key={row.invoiceId}>
                    <td className="px-4 py-2 align-top">
                      <Link href={`/billing/invoices/${row.invoiceId}`} className={billingUi.link}>
                        {row.invoiceNumber || 'No number'}
                      </Link>
                      <span className="block text-xs text-[color:var(--billing-text-muted)]">
                        {formatBillingDate(row.invoiceDate)}
                        {row.category ? ` · ${row.category}` : ''}
                      </span>
                    </td>
                    <td className="px-3 py-2 align-top">
                      <span className="font-medium text-[color:var(--billing-heading)]">{row.customerName}</span>
                      <span className="block text-xs text-[color:var(--billing-text-muted)]">{row.customerCode}</span>
                    </td>
                    <td className="px-3 py-2 align-top">
                      {row.dueDate ? formatBillingDate(row.dueDate) : '—'}
                      {row.daysOverdue > 0 ? (
                        <span className="block text-xs font-semibold text-[color:var(--billing-danger)]">
                          {row.daysOverdue} day{row.daysOverdue === 1 ? '' : 's'} overdue
                        </span>
                      ) : row.dueDateAssumed && row.dueDate ? (
                        <span className="block text-xs text-[color:var(--billing-text-muted)]">from credit days</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right align-top tabular-nums">{money(row.total, row.currency)}</td>
                    <td className="px-3 py-2 text-right align-top tabular-nums">
                      {money(row.received, row.currency)}
                      {row.tds > 0 ? (
                        <span className="block text-xs text-[color:var(--billing-text-muted)]">
                          + TDS {money(row.tds, row.currency)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right align-top font-semibold tabular-nums text-[color:var(--billing-heading)]">
                      {money(row.outstanding, row.currency)}
                      {row.overpaid > 0 ? (
                        <span className="block text-xs font-normal text-[color:var(--billing-warning)]">
                          overpaid {money(row.overpaid, row.currency)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right align-top tabular-nums">
                      {row.interest > 0 ? money(row.interest, row.currency) : '—'}
                    </td>
                    <td className="px-3 py-2 align-top">
                      <span
                        className={
                          row.status === 'paid'
                            ? billingUi.badgeSuccess
                            : row.daysOverdue > 0
                              ? billingUi.badgeDanger
                              : row.status === 'part_paid'
                                ? billingUi.badgeWarning
                                : billingUi.badgeNeutral
                        }
                      >
                        {STATUS_LABEL[row.status as ReceivableRow['status']]}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right align-top">
                      <button type="button" className={billingUi.btnOutline} onClick={() => void openPayments(row)}>
                        {row.outstanding > 0 ? 'Record payment' : 'View payments'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {result ? (
          <p className={billingUi.tableFooter}>
            {rows.length.toLocaleString('en-IN')} invoice{rows.length === 1 ? '' : 's'} shown of{' '}
            {result.rows.length.toLocaleString('en-IN')}
            {result.truncated ? ' · only the newest 2,000 were loaded, narrow the dates to see the rest' : ''}
            {' · '}
            Interest is shown for information. It is not added to any invoice.
          </p>
        ) : null}
      </section>

      {active ? (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="payment-dialog-title"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !saving) setActive(null);
          }}
        >
          <div className={cn(billingUi.card, 'max-h-[90dvh] w-full max-w-2xl overflow-y-auto p-5')}>
            <h2 id="payment-dialog-title" className={billingUi.pageTitle}>
              Payments for {active.invoiceNumber || 'this invoice'}
            </h2>
            <p className={billingUi.pageSubtitle}>
              {active.customerName} · total {money(active.total, active.currency)} · still to be paid{' '}
              <span className="font-semibold text-[color:var(--billing-heading)]">
                {money(active.outstanding, active.currency)}
              </span>
            </p>

            <h3 className={cn(billingUi.sectionTitle, 'mt-4')}>Received so far</h3>
            {paymentsLoading ? (
              <p className={cn(billingUi.hint, 'mt-1')}>Loading…</p>
            ) : payments.length === 0 ? (
              <p className={cn(billingUi.hint, 'mt-1')}>No payment has been recorded for this invoice.</p>
            ) : (
              <ul className="mt-2 divide-y divide-[color:var(--billing-border)] rounded-lg border border-[color:var(--billing-border)]">
                {payments.map((payment) => (
                  <li key={payment._id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0">
                      <span className="font-semibold tabular-nums text-[color:var(--billing-heading)]">
                        {money(payment.amount, active.currency)}
                      </span>
                      {payment.tdsAmount > 0 ? ` + TDS ${money(payment.tdsAmount, active.currency)}` : ''}
                      <span className="block text-xs text-[color:var(--billing-text-muted)]">
                        {formatBillingDate(String(payment.paidOn).slice(0, 10))} ·{' '}
                        {MODE_LABEL[payment.mode as InvoicePayment['mode']] ?? payment.mode}
                        {payment.reference ? ` · ${payment.reference}` : ''}
                        {payment.recordedByName ? ` · by ${payment.recordedByName}` : ''}
                      </span>
                      {payment.note ? (
                        <span className="block text-xs text-[color:var(--billing-text-secondary)]">{payment.note}</span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      className={billingUi.iconDanger}
                      aria-label={`Delete payment of ${money(payment.amount, active.currency)}`}
                      title="Delete"
                      onClick={() => void removePayment(payment)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {active.outstanding > 0 ? (
              <form
                className="mt-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void savePayment();
                }}
              >
                <h3 className={billingUi.sectionTitle}>Record a payment</h3>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Received on</span>
                    <input
                      type="date"
                      value={paidOn}
                      max={ymdOf(new Date())}
                      onChange={(e) => setPaidOn(e.target.value)}
                      className={billingUi.input}
                    />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>How it was paid</span>
                    <select
                      value={mode}
                      onChange={(e) => setMode(e.target.value as InvoicePayment['mode'])}
                      className={billingUi.select}
                    >
                      {(Object.keys(MODE_LABEL) as InvoicePayment['mode'][]).map((value) => (
                        <option key={value} value={value}>
                          {MODE_LABEL[value]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Amount received ({active.currency})</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      className={billingUi.input}
                      autoFocus
                    />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>TDS deducted ({active.currency})</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      value={tds}
                      onChange={(e) => setTds(e.target.value)}
                      placeholder="0"
                      className={billingUi.input}
                    />
                    <span className={billingUi.hint}>Counts toward settling the invoice.</span>
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Bank reference or cheque number</span>
                    <input
                      type="text"
                      value={reference}
                      maxLength={120}
                      onChange={(e) => setReference(e.target.value)}
                      className={billingUi.input}
                    />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Note</span>
                    <input
                      type="text"
                      value={note}
                      maxLength={300}
                      onChange={(e) => setNote(e.target.value)}
                      className={billingUi.input}
                    />
                  </label>
                </div>
                {dialogError ? (
                  <div className={cn(billingUi.alertDanger, 'mt-3')} role="alert">
                    {dialogError}
                  </div>
                ) : null}
                <div className="mt-5 flex flex-wrap justify-end gap-2">
                  <button type="button" className={billingUi.btnSecondary} disabled={saving} onClick={() => setActive(null)}>
                    Close
                  </button>
                  <button type="submit" className={billingUi.btnPrimary} disabled={saving}>
                    {saving ? 'Saving…' : 'Save payment'}
                  </button>
                </div>
              </form>
            ) : (
              <>
                {dialogError ? (
                  <div className={cn(billingUi.alertDanger, 'mt-3')} role="alert">
                    {dialogError}
                  </div>
                ) : null}
                <p className={cn(billingUi.alertSuccess, 'mt-4')}>This invoice is paid in full.</p>
                <div className="mt-5 flex justify-end">
                  <button type="button" className={billingUi.btnSecondary} onClick={() => setActive(null)}>
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
