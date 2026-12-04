'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useBillingWorkspaceIdentity } from '@/lib/billing-workspace';
import { billingUi } from '../billingUi';
import { groupTypes, ULD_SERVICE_GROUPS, type UldAirlineRecord, type UldRateCurrency } from '../uld-master/uldServiceCatalog';

type BillMovement = { in: number; out: number; balance: number };
type BillDay = { date: string; flights: number | null; groups: Record<string, BillMovement> };

function currentMonthValue(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function formatDay(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  if (!year || !month || !day) return iso;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatQuantity(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function formatMoney(value: number, currency: UldRateCurrency): string {
  return value.toLocaleString(currency === 'USD' ? 'en-US' : 'en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function amountChargedLabel(currency: UldRateCurrency): string {
  return currency === 'USD' ? 'Total amount charged in USD' : 'Total amount charged in INR';
}

export function UldAirlinePage() {
  const stationCode = useBillingWorkspaceIdentity()?.stationCode?.trim().toUpperCase() ?? '';
  const params = useSearchParams();
  const code = (params.get('code') ?? '').trim().toUpperCase();
  const monthFromQuery = params.get('month') ?? '';
  const month = /^\d{4}-\d{2}$/.test(monthFromQuery) ? monthFromQuery : currentMonthValue();
  const [record, setRecord] = useState<UldAirlineRecord | null>(null);
  const [days, setDays] = useState<BillDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState('containers');

  useEffect(() => {
    if (!stationCode || !code) {
      setRecord(null);
      setDays([]);
      setMissing(!code);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setDays([]);
    setSelectedGroupId('containers');
    void fetch(`/api/uld-master/airlines?stationCode=${encodeURIComponent(stationCode)}`, {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Could not load the airline.');
        const body = (await res.json()) as { data?: UldAirlineRecord[] };
        return (body.data ?? []).find((airline) => airline.airlineCode.trim().toUpperCase() === code) ?? null;
      })
      .then(async (airline) => {
        if (cancelled) return;
        setRecord(airline);
        setMissing(!airline);
        if (airline) {
          const services = servicesFor(airline);
          setSelectedGroupId(services.some((service) => service.id === 'containers') ? 'containers' : services[0]?.id ?? 'containers');
        }
        const bill = await fetch(
          `/api/uld-master/bills?stationCode=${encodeURIComponent(stationCode)}&month=${encodeURIComponent(month)}&airlineCode=${encodeURIComponent(code)}`,
          { credentials: 'same-origin', cache: 'no-store' },
        );
        if (!bill.ok) return;
        const body = (await bill.json()) as { data?: BillDay[] };
        if (!cancelled) setDays(body.data ?? []);
      })
      .catch(() => {
        if (cancelled) return;
        setRecord(null);
        setDays([]);
        setMissing(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [stationCode, code, month]);

  const title = record?.airlineName || record?.airlineCode || code || 'Airline';
  const services = record ? servicesFor(record) : [];
  const selected = services.find((service) => service.id === selectedGroupId) ?? services[0] ?? null;

  return (
    <div className="min-w-0 max-w-full">
      <header className="grid min-w-0 grid-cols-1 items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href={`/billing/uld?month=${encodeURIComponent(month)}`}
            aria-label="Back"
            className={`${billingUi.btnSecondary} h-10 w-10 shrink-0 px-0`}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
          </Link>
          <h1 className={`${billingUi.pageTitle} min-w-0 break-words`}>{loading ? 'Airline' : title}</h1>
        </div>
        {!loading && record && services.length > 0 ? (
          <div className="flex min-w-0 flex-wrap justify-center gap-2" role="group" aria-label="ULD services">
            {services.map((service) => {
              const pressed = service.id === selected?.id;
              return (
                <button
                  key={service.id}
                  type="button"
                  aria-pressed={pressed}
                  aria-controls="uld-service-table"
                  className={`${pressed ? billingUi.btnPrimary : billingUi.btnSecondary} h-10 min-w-[7.5rem] flex-1 px-4 sm:flex-none`}
                  onClick={() => setSelectedGroupId(service.id)}
                >
                  {service.label}
                </button>
              );
            })}
          </div>
        ) : (
          <span className="hidden lg:block" />
        )}
        {!loading && record ? (
          <div className="flex lg:justify-end">
            <button type="button" className={`${billingUi.btnPrimary} h-10 px-4`}>
              Generate invoice
            </button>
          </div>
        ) : (
          <span className="hidden lg:block" />
        )}
      </header>
      {loading ? (
        <p className={`${billingUi.cardMuted} mt-4 px-4 py-8 text-center text-sm text-[color:var(--billing-text-muted)]`}>
          Loading services…
        </p>
      ) : missing || !record ? (
        <p className={`${billingUi.cardMuted} mt-4 px-4 py-8 text-center text-sm text-[color:var(--billing-text-muted)]`}>
          This airline is not on ULD Master for the current station.
        </p>
      ) : services.length === 0 ? (
        <p className={`${billingUi.cardMuted} mt-4 px-4 py-8 text-center text-sm text-[color:var(--billing-text-muted)]`}>
          This airline has no ULD services on ULD Master.
        </p>
      ) : selected?.id === 'containers' ? (
        <ContainersTable
          perFlight={selected.complimentary ? selected.complimentaryPerFlight ?? 0 : 0}
          rate={selected.rate}
          currency={selected.currency}
          rows={rowsFor(days, 'containers')}
        />
      ) : selected?.id === 'pallets' ? (
        <PalletsTable rate={selected.rate} currency={selected.currency} rows={rowsFor(days, 'pallets')} />
      ) : selected?.id === 'ld11' ? (
        <PlaTable rate={selected.rate} currency={selected.currency} rows={rowsFor(days, 'ld11')} />
      ) : selected?.id === 'colse' ? (
        <ColseTable rows={rowsFor(days, 'colse')} />
      ) : selected ? (
        <section id="uld-service-table" className={`${billingUi.tableWrap} mt-4`} aria-live="polite">
          <div className="px-4 py-8 text-center text-sm text-[color:var(--billing-text-muted)]">
            The {selected.label} table will appear here.
          </div>
        </section>
      ) : null}
    </div>
  );
}

type ServiceRow = { date: string; in: number; out: number; balance: number; flights: number | null };

function rowsFor(days: BillDay[], groupId: string): ServiceRow[] {
  return days.flatMap((day) => {
    const movement = day.groups[groupId];
    if (!movement) return [];
    return [{ date: day.date, flights: day.flights, ...movement }];
  });
}

function containerCharges(row: ServiceRow, perFlight: number) {
  const flights = row.flights ?? 0;
  const totalComplementary = flights * perFlight;
  const covered = row.balance <= totalComplementary;
  return {
    totalComplementary,
    charged: covered ? 0 : row.balance - totalComplementary,
  };
}

function ContainersTable({
  perFlight,
  rate,
  currency,
  rows,
}: {
  perFlight: number;
  rate: number | null;
  currency: UldRateCurrency;
  rows: ServiceRow[];
}) {
  const chargedTotal = rows.reduce((sum, row) => sum + containerCharges(row, perFlight).charged, 0);
  const amount = rate == null ? null : Math.round(rate * chargedTotal * 100) / 100;
  const columns: Array<{ key: string; label: string; hint?: string; align?: 'left' | 'right' }> = [
    { key: 'sno', label: 'S.No.' },
    { key: 'date', label: 'Date', align: 'left' },
    { key: 'in', label: 'In', align: 'right' },
    { key: 'out', label: 'Out', align: 'right' },
    { key: 'balance', label: 'Balance in stock', hint: 'A', align: 'right' },
    { key: 'flights', label: 'No. of flights', align: 'right' },
    {
      key: 'comp',
      label: 'Complimentary ULD parking',
      hint: `@ ${perFlight} per flight included`,
      align: 'right',
    },
    { key: 'total', label: 'Total complementary ULDs', hint: 'B', align: 'right' },
    { key: 'charged', label: 'Daily charged', hint: 'A − B', align: 'right' },
  ];
  return (
    <section id="uld-service-table" className={`${billingUi.card} mt-4 overflow-hidden`} aria-live="polite">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[52rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)]">
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`px-3 py-3 align-bottom text-xs font-semibold leading-4 text-[color:var(--billing-heading)] ${
                    column.align === 'right' ? 'text-right' : column.key === 'sno' ? 'text-center' : 'text-left'
                  }`}
                >
                  <span className="block">{column.label}</span>
                  {column.hint ? (
                    <span className="mt-1 block font-medium text-[color:var(--billing-text-muted)]">{column.hint}</span>
                  ) : (
                    <span className="mt-1 block text-transparent" aria-hidden>
                      —
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-6 text-center text-sm text-[color:var(--billing-text-muted)]">
                  No daily container rows for this month.
                </td>
              </tr>
            ) : (
              rows.map((row, index) => {
                const { totalComplementary, charged } = containerCharges(row, perFlight);
                const cells = [
                  String(index + 1),
                  formatDay(row.date),
                  formatQuantity(row.in),
                  formatQuantity(row.out),
                  formatQuantity(row.balance),
                  row.flights == null ? '—' : formatQuantity(row.flights),
                  formatQuantity(perFlight),
                  formatQuantity(totalComplementary),
                  charged === 0 ? '—' : formatQuantity(charged),
                ];
                return (
                  <tr key={row.date} className="border-b border-[color:var(--billing-border)] last:border-b-0">
                    {cells.map((cell, cellIndex) => (
                      <td
                        key={columns[cellIndex].key}
                        className={`px-3 py-2.5 tabular-nums text-[color:var(--billing-text)] ${
                          cellIndex === 0 ? 'text-center' : cellIndex === 1 ? 'text-left' : 'text-right'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
          {rows.length > 0 ? (
            <tfoot>
              {(
                [
                  ['Total daily charged', formatQuantity(chargedTotal)],
                  ['Charge for per ULD per day', rate == null ? '—' : formatMoney(rate, currency)],
                  [amountChargedLabel(currency), amount == null ? '—' : formatMoney(amount, currency)],
                ] as const
              ).map(([label, value]) => (
                <tr key={label} className="border-t border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)]">
                  <td
                    colSpan={columns.length - 1}
                    className="px-3 py-3 text-right text-xs font-semibold text-[color:var(--billing-heading)]"
                  >
                    {label}
                  </td>
                  <td className="px-3 py-3 text-right text-sm font-semibold tabular-nums text-[color:var(--billing-heading)]">
                    {value}
                  </td>
                </tr>
              ))}
            </tfoot>
          ) : null}
        </table>
      </div>
    </section>
  );
}

function ServiceTable({
  columns,
  empty,
  rows,
}: {
  columns: Array<{ label: string; align: 'left' | 'right' | 'center' }>;
  empty: string;
  rows: string[][];
}) {
  return (
    <section id="uld-service-table" className={`${billingUi.card} mt-4 overflow-hidden`} aria-live="polite">
      <table className="w-full table-fixed border-collapse text-sm">
        <thead>
          <tr className="border-b border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)]">
            {columns.map((column) => (
              <th
                key={column.label}
                scope="col"
                className={`px-3 py-3 text-xs font-semibold text-[color:var(--billing-heading)] ${
                  column.align === 'right' ? 'text-right' : column.align === 'center' ? 'text-center' : 'text-left'
                }`}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-6 text-center text-sm text-[color:var(--billing-text-muted)]">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row[1]} className="border-b border-[color:var(--billing-border)] last:border-b-0">
                {row.map((cell, index) => (
                  <td
                    key={`${row[1]}-${columns[index].label}`}
                    className={`px-3 py-2.5 tabular-nums text-[color:var(--billing-text)] ${
                      columns[index].align === 'right' ? 'text-right' : columns[index].align === 'center' ? 'text-center' : 'text-left'
                    }`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </section>
  );
}

function balanceMode(values: number[]): number {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let mode = values[0] ?? 0;
  let highest = 0;
  for (const [value, count] of counts) {
    if (count > highest || (count === highest && value < mode)) {
      mode = value;
      highest = count;
    }
  }
  return mode;
}

function palletStacks(mode: number): number {
  if (mode <= 0) return 0;
  return Math.ceil(mode / 5);
}

function PalletsTable({ rate, currency, rows }: { rate: number | null; currency: UldRateCurrency; rows: ServiceRow[] }) {
  const balanceTotal = rows.reduce((sum, row) => sum + row.balance, 0);
  const mode = balanceMode(rows.map((row) => row.balance));
  const stacks = palletStacks(mode);
  const amount = rate == null ? null : Math.round(rate * stacks * 100) / 100;
  const columns: Array<{ key: string; label: string; align?: 'left' | 'right' }> = [
    { key: 'sno', label: 'S.No.' },
    { key: 'date', label: 'Date', align: 'left' },
    { key: 'in', label: 'In', align: 'right' },
    { key: 'out', label: 'Out', align: 'right' },
    { key: 'balance', label: 'Balance', align: 'right' },
  ];
  return (
    <section id="uld-service-table" className={`${billingUi.card} mt-4 overflow-hidden`} aria-live="polite">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)]">
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`px-3 py-3 text-xs font-semibold text-[color:var(--billing-heading)] ${
                    column.align === 'right' ? 'text-right' : column.key === 'sno' ? 'text-center' : 'text-left'
                  }`}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-6 text-center text-sm text-[color:var(--billing-text-muted)]">
                  No daily pallet rows for this month.
                </td>
              </tr>
            ) : (
              rows.map((row, index) => {
                const cells = [
                  String(index + 1),
                  formatDay(row.date),
                  formatQuantity(row.in),
                  formatQuantity(row.out),
                  formatQuantity(row.balance),
                ];
                return (
                  <tr key={row.date} className="border-b border-[color:var(--billing-border)] last:border-b-0">
                    {cells.map((cell, cellIndex) => (
                      <td
                        key={columns[cellIndex].key}
                        className={`px-3 py-2.5 tabular-nums text-[color:var(--billing-text)] ${
                          cellIndex === 0 ? 'text-center' : cellIndex === 1 ? 'text-left' : 'text-right'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
          {rows.length > 0 ? (
            <tfoot>
              {(
                [
                  ['Total of balance', formatQuantity(balanceTotal)],
                  ['Mode', formatQuantity(mode)],
                  ['Stacking of 5 maximum', formatQuantity(stacks)],
                  ['Pallet rate', rate == null ? '—' : formatMoney(rate, currency)],
                  [amountChargedLabel(currency), amount == null ? '—' : formatMoney(amount, currency)],
                ] as const
              ).map(([label, value]) => (
                <tr key={label} className="border-t border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)]">
                  <td
                    colSpan={columns.length - 1}
                    className="px-3 py-3 text-right text-xs font-semibold text-[color:var(--billing-heading)]"
                  >
                    {label}
                  </td>
                  <td className="px-3 py-3 text-right text-sm font-semibold tabular-nums text-[color:var(--billing-heading)]">
                    {value}
                  </td>
                </tr>
              ))}
            </tfoot>
          ) : null}
        </table>
      </div>
    </section>
  );
}

function PlaTable({ rate, currency, rows }: { rate: number | null; currency: UldRateCurrency; rows: ServiceRow[] }) {
  const balances = rows.map((row) => row.balance).filter((balance) => balance !== 0);
  const uld11 = balances.length > 0 ? balanceMode(balances) : null;
  const chargeable = uld11 == null ? 0 : balances.filter((balance) => balance === uld11).length;
  const amount = rate == null ? null : Math.round(rate * chargeable * 100) / 100;
  const columns: Array<{ key: string; label: string; align?: 'left' | 'right' }> = [
    { key: 'sno', label: 'S.No.' },
    { key: 'date', label: 'Date', align: 'left' },
    { key: 'in', label: 'In', align: 'right' },
    { key: 'out', label: 'Out', align: 'right' },
    { key: 'balance', label: 'Balance', align: 'right' },
  ];
  return (
    <section id="uld-service-table" className={`${billingUi.card} mt-4 overflow-hidden`} aria-live="polite">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)]">
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`px-3 py-3 text-xs font-semibold text-[color:var(--billing-heading)] ${
                    column.align === 'right' ? 'text-right' : column.key === 'sno' ? 'text-center' : 'text-left'
                  }`}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-6 text-center text-sm text-[color:var(--billing-text-muted)]">
                  No daily PLA rows for this month.
                </td>
              </tr>
            ) : (
              rows.map((row, index) => {
                const cells = [
                  String(index + 1),
                  formatDay(row.date),
                  formatQuantity(row.in),
                  formatQuantity(row.out),
                  formatQuantity(row.balance),
                ];
                return (
                  <tr key={row.date} className="border-b border-[color:var(--billing-border)] last:border-b-0">
                    {cells.map((cell, cellIndex) => (
                      <td
                        key={columns[cellIndex].key}
                        className={`px-3 py-2.5 tabular-nums text-[color:var(--billing-text)] ${
                          cellIndex === 0 ? 'text-center' : cellIndex === 1 ? 'text-left' : 'text-right'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
          {rows.length > 0 ? (
            <tfoot>
              {(
                [
                  ['ULD-11', uld11 == null ? '—' : formatQuantity(uld11)],
                  ['Total chargeable', formatQuantity(chargeable)],
                  ['PLA rate', rate == null ? '—' : formatMoney(rate, currency)],
                  [amountChargedLabel(currency), amount == null ? '—' : formatMoney(amount, currency)],
                ] as const
              ).map(([label, value]) => (
                <tr key={label} className="border-t border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)]">
                  <td
                    colSpan={columns.length - 1}
                    className="px-3 py-3 text-right text-xs font-semibold text-[color:var(--billing-heading)]"
                  >
                    {label}
                  </td>
                  <td className="px-3 py-3 text-right text-sm font-semibold tabular-nums text-[color:var(--billing-heading)]">
                    {value}
                  </td>
                </tr>
              ))}
            </tfoot>
          ) : null}
        </table>
      </div>
    </section>
  );
}

function movementCells(rows: ServiceRow[]): string[][] {
  return rows.map((row, index) => [
    String(index + 1),
    formatDay(row.date),
    formatQuantity(row.in),
    formatQuantity(row.out),
    formatQuantity(row.balance),
  ]);
}

function MovementTable({ label, rows }: { label: string; rows: ServiceRow[] }) {
  return (
    <ServiceTable
      empty={`No daily ${label} rows for this month.`}
      rows={movementCells(rows)}
      columns={[
        { label: 'S.No.', align: 'center' },
        { label: 'Date', align: 'left' },
        { label: 'In', align: 'right' },
        { label: 'Out', align: 'right' },
        { label: 'Balance', align: 'right' },
      ]}
    />
  );
}

function ColseTable({ rows }: { rows: ServiceRow[] }) {
  return (
    <ServiceTable
      empty="No daily COLSE rows for this month."
      rows={rows.map((row, index) => [...movementCells([row])[0], '—'])}
      columns={[
        { label: 'S.No.', align: 'center' },
        { label: 'Date', align: 'left' },
        { label: 'In', align: 'right' },
        { label: 'Out', align: 'right' },
        { label: 'Balance', align: 'right' },
        { label: 'Total LD3', align: 'right' },
      ]}
    />
  );
}

function servicesFor(record: UldAirlineRecord) {
  return ULD_SERVICE_GROUPS.flatMap((group) => {
    const types = groupTypes(group);
    const codes = group.options.filter((option) =>
      record.services.some(
        (service) =>
          service.code === option &&
          (service.groupId === group.id || types?.some((type) => type.id === service.groupId && type.options.includes(option))),
      ),
    );
    if (codes.length === 0) return [];
    const parking = record.groups.find((item) => item.groupId === group.id);
    return [
      {
        id: group.id,
        label: group.label,
        codes,
        complimentary: group.id === 'containers' && parking?.complimentaryParking === true,
        complimentaryPerFlight: parking?.complimentaryPerFlight ?? null,
        rate: parking?.rate ?? null,
        currency: parking?.currency === 'USD' ? 'USD' : 'INR',
      },
    ];
  });
}
