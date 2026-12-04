'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { BillingPageHeader } from '../BillingLayout';
import { billingUi } from '../billingUi';
import type {
  BillingApi,
  OtherCharge,
  OtherChargeGenerateResult,
  OtherChargeInput,
  OtherChargeList,
} from '@/lib/billing-api';
import type { BillingCustomer } from '@/lib/billing-shared/types';
import { formatBillingDate } from '@/lib/billing-shared/billing-date-format';
import { cn } from '@/lib/utils';

type Props = { api: BillingApi };
type KindFilter = 'all' | 'recurring' | 'disbursement';

type ChargeForm = {
  id: string | null;
  kind: 'recurring' | 'disbursement';
  customerCode: string;
  description: string;
  amount: string;
  quantity: string;
  unit: string;
  markupPercent: string;
  validFrom: string;
  validTo: string;
  reference: string;
  active: boolean;
  /** Already on an invoice draft: the airline and type stay as they are. */
  billed: boolean;
};

const KIND_LABEL: Record<OtherCharge['kind'], string> = {
  recurring: 'Monthly charge',
  disbursement: 'Disbursement',
};

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(month: string): string {
  const [year, monthNo] = month.split('-').map(Number);
  if (!year || !monthNo) return month;
  return new Date(Date.UTC(year, monthNo - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function money(amount: number, currency: string): string {
  const digits = currency === 'INR' ? 0 : 2;
  return `${currency} ${amount.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function ymd(value: string | undefined): string {
  return value ? String(value).slice(0, 10) : '';
}

function emptyForm(kind: ChargeForm['kind'], month: string): ChargeForm {
  return {
    id: null,
    kind,
    customerCode: '',
    description: '',
    amount: '',
    quantity: '1',
    unit: 'Per Month',
    markupPercent: '',
    validFrom: `${month}-01`,
    validTo: '',
    reference: '',
    active: true,
    billed: false,
  };
}

function formFromCharge(charge: OtherCharge): ChargeForm {
  return {
    id: charge._id,
    kind: charge.kind,
    customerCode: charge.customerCode,
    description: charge.description,
    amount: String(charge.amount),
    quantity: String(charge.quantity ?? 1),
    unit: charge.unit || 'Per Month',
    markupPercent: charge.markupPercent ? String(charge.markupPercent) : '',
    validFrom: ymd(charge.validFrom),
    validTo: ymd(charge.validTo),
    reference: charge.reference ?? '',
    active: charge.active !== false,
    billed: (charge.billedMonths ?? []).length > 0,
  };
}

/** What the form would bill for one month, or null while the amount is not a number. */
function previewAmount(form: ChargeForm): number | null {
  const amount = Number(form.amount);
  if (!form.amount.trim() || !Number.isFinite(amount) || amount <= 0) return null;
  if (form.kind === 'disbursement') {
    const markup = Number(form.markupPercent || 0);
    if (!Number.isFinite(markup) || markup < 0) return null;
    return Math.round(amount * (1 + markup / 100) * 100) / 100;
  }
  const quantity = Number(form.quantity || 1);
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  return Math.round(amount * quantity * 100) / 100;
}

/**
 * Charges that do not come from a flight: a fixed amount every month, or a cost
 * paid for the airline and billed once. Billing a month makes one custom invoice
 * draft per airline.
 */
export function OtherChargesPage({ api }: Props) {
  const [month, setMonth] = useState(currentMonth());
  const [list, setList] = useState<OtherChargeList | null>(null);
  const [customers, setCustomers] = useState<BillingCustomer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [airline, setAirline] = useState('');
  const [form, setForm] = useState<ChargeForm | null>(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [billing, setBilling] = useState(false);
  const [result, setResult] = useState<OtherChargeGenerateResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.listOtherCharges({ month });
      setList(res.data);
    } catch (err) {
      setList(null);
      setError(err instanceof Error ? err.message : 'Could not load the charges.');
    } finally {
      setLoading(false);
    }
  }, [api, month]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    void api
      .listCustomers({ limit: 500 })
      .then((res) => {
        if (cancelled) return;
        const rows = ((res.data as BillingCustomer[]) ?? [])
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name));
        setCustomers(rows);
      })
      .catch(() => {
        if (!cancelled) setCustomers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const items = useMemo(() => list?.items ?? [], [list]);
  const airlines = useMemo(
    () =>
      [...new Map(items.map((item) => [item.customerCode, item.customerName])).entries()].sort(
        (a, b) => a[1].localeCompare(b[1]),
      ),
    [items],
  );
  const rows = useMemo(
    () =>
      items.filter(
        (item) =>
          (kindFilter === 'all' || item.kind === kindFilter) &&
          (!airline || item.customerCode === airline),
      ),
    [items, kindFilter, airline],
  );
  const dueRows = useMemo(
    () => items.filter((item) => item.dueInMonth && (!airline || item.customerCode === airline)),
    [items, airline],
  );
  const dueAirlineCount = new Set(dueRows.map((row) => row.customerCode)).size;
  const formCurrency =
    customers.find((row) => row.customerCode === form?.customerCode)?.currencyCode === 'USD'
      ? 'USD'
      : 'INR';
  const formPreview = form ? previewAmount(form) : null;

  const save = async () => {
    if (!form) return;
    const amount = Number(form.amount);
    if (!form.customerCode) return setFormError('Choose an airline.');
    if (!form.description.trim()) return setFormError('Enter what the charge is for.');
    if (!form.amount.trim() || !Number.isFinite(amount) || amount <= 0) {
      return setFormError('Enter an amount above 0.');
    }
    if (!form.validFrom) {
      return setFormError(
        form.kind === 'disbursement'
          ? 'Enter the date of the expense.'
          : 'Enter the date the charge starts.',
      );
    }
    if (form.kind === 'recurring' && form.validTo && form.validTo < form.validFrom) {
      return setFormError('The last date cannot be before the first date.');
    }
    const quantity = Number(form.quantity || 1);
    if (form.kind === 'recurring' && (!Number.isFinite(quantity) || quantity <= 0)) {
      return setFormError('Enter a quantity above 0.');
    }
    const markup = Number(form.markupPercent || 0);
    if (form.kind === 'disbursement' && (!Number.isFinite(markup) || markup < 0 || markup > 100)) {
      return setFormError('Enter a handling percent from 0 to 100.');
    }

    setSaving(true);
    setFormError('');
    try {
      const shared = {
        description: form.description.trim(),
        amount,
        validFrom: form.validFrom,
        reference: form.reference.trim(),
        active: form.active,
        ...(form.kind === 'recurring'
          ? { quantity, unit: form.unit.trim() || 'Per Month', validTo: form.validTo }
          : { markupPercent: markup }),
      };
      if (form.id) {
        await api.updateOtherCharge(form.id, shared);
      } else {
        const body: OtherChargeInput = {
          ...shared,
          customerCode: form.customerCode,
          kind: form.kind,
          validTo: form.kind === 'recurring' && form.validTo ? form.validTo : undefined,
        };
        await api.createOtherCharge(body);
      }
      setForm(null);
      setNotice(form.id ? 'Charge saved.' : 'Charge added.');
      setResult(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'The charge was not saved.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (charge: OtherCharge) => {
    const ok = window.confirm(
      `Delete "${charge.description}" for ${charge.customerName}?\n\nIt has not been billed, so nothing else changes.`,
    );
    if (!ok) return;
    setError('');
    try {
      await api.deleteOtherCharge(charge._id);
      setNotice('Charge deleted.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The charge was not deleted.');
    }
  };

  const markNotBilled = async (charge: OtherCharge, billedMonth: string) => {
    const ok = window.confirm(
      `Mark "${charge.description}" as not billed for ${monthLabel(billedMonth)}?\n\nDo this only after deleting its invoice draft. The charge can then be billed again for that month.`,
    );
    if (!ok) return;
    setError('');
    try {
      await api.markOtherChargeNotBilled(charge._id, billedMonth);
      setNotice(`Marked as not billed for ${monthLabel(billedMonth)}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The charge was not changed.');
    }
  };

  const billMonth = async () => {
    if (dueRows.length === 0) return;
    const ok = window.confirm(
      `Create ${dueAirlineCount} invoice draft${dueAirlineCount === 1 ? '' : 's'} for ${monthLabel(month)}?\n\n${dueRows.length} charge${dueRows.length === 1 ? '' : 's'} will be billed${airline ? ` for ${airline}` : ''}. Each charge is billed once for the month.`,
    );
    if (!ok) return;
    setBilling(true);
    setError('');
    setNotice('');
    setResult(null);
    try {
      const res = await api.generateOtherCharges({ month, customerCode: airline || undefined });
      setResult(res.data);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No invoice draft was created.');
    } finally {
      setBilling(false);
    }
  };

  return (
    <div>
      <BillingPageHeader
        title="Other charges"
        description="Fixed monthly charges and disbursements that do not come from a flight. Billing a month creates one invoice draft per airline."
        actions={
          <>
            <button
              type="button"
              className={billingUi.btnSecondary}
              onClick={() => {
                setFormError('');
                setForm(emptyForm('disbursement', month));
              }}
            >
              <Plus className="h-4 w-4" aria-hidden />
              Add disbursement
            </button>
            <button
              type="button"
              className={billingUi.btnPrimary}
              onClick={() => {
                setFormError('');
                setForm(emptyForm('recurring', month));
              }}
            >
              <Plus className="h-4 w-4" aria-hidden />
              Add monthly charge
            </button>
          </>
        }
      />

      <section className={cn(billingUi.card, 'mb-4 p-4')}>
        <div className="grid gap-3 md:grid-cols-[minmax(0,11rem)_minmax(0,14rem)_minmax(0,1fr)_auto] md:items-end">
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Month to bill</span>
            <input
              type="month"
              value={month}
              onChange={(event) => {
                if (event.target.value) setMonth(event.target.value);
                setResult(null);
                setNotice('');
              }}
              className={billingUi.input}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={billingUi.label}>Airline</span>
            <select value={airline} onChange={(event) => setAirline(event.target.value)} className={billingUi.select}>
              <option value="">All airlines</option>
              {airlines.map(([code, name]) => (
                <option key={code} value={code}>
                  {name} ({code})
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show">
            {(
              [
                ['all', 'All'],
                ['recurring', 'Monthly charges'],
                ['disbursement', 'Disbursements'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={kindFilter === value}
                onClick={() => setKindFilter(value)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                  kindFilter === value
                    ? 'border-[color:var(--billing-primary)] bg-[color:var(--billing-primary)] text-[color:var(--billing-text-inverse)]'
                    : 'border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface)] text-[color:var(--billing-text-secondary)] hover:bg-[color:var(--billing-surface-muted)]',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={billingUi.btnPrimary}
            disabled={billing || loading || dueRows.length === 0}
            onClick={() => void billMonth()}
          >
            {billing
              ? 'Creating drafts…'
              : dueRows.length === 0
                ? 'Nothing due'
                : `Bill ${dueRows.length} charge${dueRows.length === 1 ? '' : 's'}`}
          </button>
        </div>
        <p className={cn(billingUi.hint, 'mt-2')}>
          {dueRows.length === 0
            ? `No charge is due for ${monthLabel(month)}${airline ? ` for ${airline}` : ''}.`
            : `${dueRows.length} charge${dueRows.length === 1 ? '' : 's'} due for ${monthLabel(month)} across ${dueAirlineCount} airline${dueAirlineCount === 1 ? '' : 's'}.`}{' '}
          Amounts are in the currency each airline is billed in.
        </p>
      </section>

      {error ? (
        <div className={cn(billingUi.alertDanger, 'mb-4')} role="alert">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className={cn(billingUi.alertSuccess, 'mb-4')} role="status">
          {notice}
        </div>
      ) : null}

      {result ? (
        <section className={cn(billingUi.card, 'mb-4 p-4')} role="status">
          <p className="text-sm font-semibold text-[color:var(--billing-heading)]">
            {result.billed.length} invoice draft{result.billed.length === 1 ? '' : 's'} created for{' '}
            {monthLabel(result.month)}.
          </p>
          {result.billed.length > 0 ? (
            <ul className="mt-2 grid gap-1 text-sm text-[color:var(--billing-text-secondary)] sm:grid-cols-2">
              {result.billed.map((row) => (
                <li key={row.customerCode}>
                  <span className="font-semibold">{row.customerCode}</span>: {row.charges} charge
                  {row.charges === 1 ? '' : 's'}
                </li>
              ))}
            </ul>
          ) : null}
          {result.failed.length > 0 ? (
            <div className={cn(billingUi.alertDanger, 'mt-3')} role="alert">
              <p className="font-semibold">Not billed. These charges are still due:</p>
              <ul className="mt-1 list-disc pl-5">
                {result.failed.map((row) => (
                  <li key={row.customerCode}>
                    {row.customerCode}: {row.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {result.billed.length > 0 ? (
            <p className={cn(billingUi.hint, 'mt-3')}>
              Open{' '}
              <Link href="/billing/invoice-drafts" className={billingUi.link}>
                Invoice drafts
              </Link>{' '}
              and choose Custom Bills to review and send them.
            </p>
          ) : null}
        </section>
      ) : null}

      <section className={cn(billingUi.tableWrap, 'flex min-h-0 flex-col')}>
        {loading && !list ? (
          <p className={billingUi.tableEmpty}>Loading charges…</p>
        ) : rows.length === 0 ? (
          <p className={billingUi.tableEmpty}>
            {items.length === 0
              ? 'No charges yet. Add a monthly charge or a disbursement to start.'
              : 'Nothing matches these filters.'}
          </p>
        ) : (
          <div className="max-h-[calc(100dvh-25rem)] min-h-[14rem] overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-[color:var(--billing-surface-muted)] text-xs uppercase tracking-wide text-[color:var(--billing-heading)]">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Airline</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Charge</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Type</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">Billed amount</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">Dates</th>
                  <th scope="col" className="px-3 py-2.5 font-semibold">{monthLabel(month)}</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--billing-border)]">
                {rows.map((row) => {
                  const billedThisMonth =
                    row.kind === 'disbursement'
                      ? row.billedMonths[0]
                      : row.billedMonths.includes(month)
                        ? month
                        : '';
                  const neverBilled = row.billedMonths.length === 0;
                  return (
                    <tr key={row._id} className={row.active ? undefined : 'opacity-60'}>
                      <td className="px-4 py-2 align-top">
                        <span className="font-semibold text-[color:var(--billing-heading)]">
                          {row.customerName}
                        </span>
                        <span className="block text-xs text-[color:var(--billing-text-muted)]">
                          {row.customerCode}
                          {row.customerFound ? '' : ' · not in Customers'}
                        </span>
                      </td>
                      <td className="px-3 py-2 align-top">
                        <span className="font-medium text-[color:var(--billing-heading)]">{row.description}</span>
                        {row.reference ? (
                          <span className="block text-xs text-[color:var(--billing-text-muted)]">
                            Ref {row.reference}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <span className={row.kind === 'recurring' ? billingUi.badgeInfo : billingUi.badgeAccent}>
                          {KIND_LABEL[row.kind as OtherCharge['kind']]}
                        </span>
                        {!row.active ? (
                          <span className="mt-1 block text-xs text-[color:var(--billing-text-muted)]">Turned off</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right align-top tabular-nums">
                        <span className="font-semibold text-[color:var(--billing-heading)]">
                          {money(row.billedAmount, row.currencyCode)}
                        </span>
                        <span className="block text-xs text-[color:var(--billing-text-muted)]">
                          {row.kind === 'recurring'
                            ? `${row.quantity} × ${money(row.amount, row.currencyCode)} ${row.unit.toLowerCase()}`
                            : row.markupPercent > 0
                              ? `cost ${money(row.amount, row.currencyCode)} + ${row.markupPercent}%`
                              : 'at cost'}
                        </span>
                      </td>
                      <td className="px-3 py-2 align-top text-xs text-[color:var(--billing-text-secondary)]">
                        {row.kind === 'recurring'
                          ? `${formatBillingDate(ymd(row.validFrom))} to ${row.validTo ? formatBillingDate(ymd(row.validTo)) : 'further notice'}`
                          : `Expense on ${formatBillingDate(ymd(row.validFrom))}`}
                      </td>
                      <td className="px-3 py-2 align-top">
                        {billedThisMonth ? (
                          <>
                            <span className={billingUi.badgeSuccess}>
                              Billed{row.kind === 'disbursement' ? ` in ${monthLabel(billedThisMonth)}` : ''}
                            </span>
                            <button
                              type="button"
                              className="mt-1 block text-xs font-medium text-[color:var(--billing-info)] underline-offset-2 hover:underline"
                              onClick={() => void markNotBilled(row, billedThisMonth)}
                            >
                              Mark as not billed
                            </button>
                          </>
                        ) : row.dueInMonth ? (
                          <span className={billingUi.badgeWarning}>Due</span>
                        ) : (
                          <span className="text-xs text-[color:var(--billing-text-muted)]">Not due</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            className={billingUi.iconAction}
                            aria-label={`Edit ${row.description}`}
                            title="Edit"
                            onClick={() => {
                              setFormError('');
                              setForm(formFromCharge(row));
                            }}
                          >
                            <Pencil className="h-4 w-4" aria-hidden />
                          </button>
                          {neverBilled ? (
                            <button
                              type="button"
                              className={billingUi.iconDanger}
                              aria-label={`Delete ${row.description}`}
                              title="Delete"
                              onClick={() => void remove(row)}
                            >
                              <Trash2 className="h-4 w-4" aria-hidden />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {list ? (
          <p className={billingUi.tableFooter}>
            {rows.length} charge{rows.length === 1 ? '' : 's'} shown of {items.length}. A charge that has
            been billed cannot be deleted; turn it off instead.
          </p>
        ) : null}
      </section>

      {form ? (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="other-charge-title"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !saving) setForm(null);
          }}
        >
          <form
            className={cn(billingUi.card, 'max-h-[90dvh] w-full max-w-xl overflow-y-auto p-5')}
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <h2 id="other-charge-title" className={billingUi.pageTitle}>
              {form.id ? 'Edit' : 'Add'} {form.kind === 'recurring' ? 'monthly charge' : 'disbursement'}
            </h2>
            <p className={cn(billingUi.pageSubtitle, 'mb-4')}>
              {form.kind === 'recurring'
                ? 'Billed once every month between the two dates.'
                : 'A cost paid for the airline. Billed once, at cost plus the handling percent.'}
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                <span className={billingUi.label}>Airline</span>
                <select
                  value={form.customerCode}
                  disabled={Boolean(form.id)}
                  onChange={(event) => setForm({ ...form, customerCode: event.target.value })}
                  className={billingUi.select}
                  autoFocus={!form.id}
                >
                  <option value="">Choose an airline</option>
                  {customers.map((row) => (
                    <option key={row._id} value={row.customerCode}>
                      {row.name} ({row.customerCode})
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                <span className={billingUi.label}>What the charge is for</span>
                <input
                  type="text"
                  value={form.description}
                  maxLength={200}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  placeholder={form.kind === 'recurring' ? 'e.g. Office space rent' : 'e.g. Crew hotel booking'}
                  className={billingUi.input}
                />
                <span className={billingUi.hint}>Printed on the invoice line.</span>
              </label>
              <label className="flex min-w-0 flex-col gap-1">
                <span className={billingUi.label}>
                  {form.kind === 'recurring' ? 'Amount for one unit' : 'Cost paid'} ({formCurrency})
                </span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(event) => setForm({ ...form, amount: event.target.value })}
                  className={billingUi.input}
                />
              </label>
              {form.kind === 'recurring' ? (
                <>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Quantity each month</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      inputMode="decimal"
                      value={form.quantity}
                      onChange={(event) => setForm({ ...form, quantity: event.target.value })}
                      className={billingUi.input}
                    />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Unit</span>
                    <input
                      type="text"
                      value={form.unit}
                      maxLength={40}
                      onChange={(event) => setForm({ ...form, unit: event.target.value })}
                      className={billingUi.input}
                    />
                  </label>
                  <span className="hidden sm:block" />
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Starts on</span>
                    <input
                      type="date"
                      value={form.validFrom}
                      onChange={(event) => setForm({ ...form, validFrom: event.target.value })}
                      className={billingUi.input}
                    />
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Ends on</span>
                    <input
                      type="date"
                      value={form.validTo}
                      min={form.validFrom || undefined}
                      onChange={(event) => setForm({ ...form, validTo: event.target.value })}
                      className={billingUi.input}
                    />
                    <span className={billingUi.hint}>Leave empty to bill until further notice.</span>
                  </label>
                </>
              ) : (
                <>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Handling percent (%)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      inputMode="decimal"
                      value={form.markupPercent}
                      onChange={(event) => setForm({ ...form, markupPercent: event.target.value })}
                      placeholder="0"
                      className={billingUi.input}
                    />
                    <span className={billingUi.hint}>Added on top of the cost. Leave empty to bill at cost.</span>
                  </label>
                  <label className="flex min-w-0 flex-col gap-1">
                    <span className={billingUi.label}>Date of the expense</span>
                    <input
                      type="date"
                      value={form.validFrom}
                      onChange={(event) => setForm({ ...form, validFrom: event.target.value })}
                      className={billingUi.input}
                    />
                  </label>
                </>
              )}
              <label className="flex min-w-0 flex-col gap-1">
                <span className={billingUi.label}>Reference</span>
                <input
                  type="text"
                  value={form.reference}
                  maxLength={120}
                  onChange={(event) => setForm({ ...form, reference: event.target.value })}
                  placeholder={form.kind === 'recurring' ? 'Agreement clause' : 'Receipt or voucher number'}
                  className={billingUi.input}
                />
              </label>
              <label className="flex items-center gap-2 self-end pb-2 text-sm text-[color:var(--billing-text-secondary)]">
                <input
                  type="checkbox"
                  className={billingUi.checkbox}
                  checked={form.active}
                  onChange={(event) => setForm({ ...form, active: event.target.checked })}
                />
                Turned on
              </label>
            </div>

            <p className="mt-4 rounded-lg bg-[color:var(--billing-surface-muted)] px-3 py-2 text-sm text-[color:var(--billing-text-secondary)]">
              {formPreview == null
                ? 'Enter the amount to see what will be billed.'
                : form.kind === 'recurring'
                  ? `Bills ${money(formPreview, formCurrency)} each month, before tax.`
                  : `Bills ${money(formPreview, formCurrency)} once, before tax.`}
            </p>
            {form.billed && form.kind === 'disbursement' ? (
              <p className={cn(billingUi.hint, 'mt-2')}>
                This disbursement is already on an invoice draft. Mark it as not billed before changing the
                amount.
              </p>
            ) : null}

            {formError ? (
              <div className={cn(billingUi.alertDanger, 'mt-3')} role="alert">
                {formError}
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" className={billingUi.btnSecondary} disabled={saving} onClick={() => setForm(null)}>
                Cancel
              </button>
              <button type="submit" className={billingUi.btnPrimary} disabled={saving}>
                {saving ? 'Saving…' : form.id ? 'Save changes' : 'Add charge'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
