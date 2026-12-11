'use client';

import { useMemo, useState } from 'react';
import type { BillingContractAdsEquipmentRule } from '@/lib/billing-shared/types';
import {
  ADS_BRIEF_PALETTE_CATEGORY_TITLES,
  type AdsBriefPaletteCategory,
  type AdsBriefUsageIndexRow,
  type BillingAdsBriefKey,
} from './billingAdsBriefStats';

type Props = {
  rows: readonly AdsBriefUsageIndexRow[];
  flightCount: number;
  selectedKey: BillingAdsBriefKey | null;
  onSelect: (key: BillingAdsBriefKey) => void;
  onClear: () => void;
  agreementRules: readonly BillingContractAdsEquipmentRule[];
  airlineChosen: boolean;
};

type BoardTab = 'used' | AdsBriefPaletteCategory;

const TABS: { id: BoardTab; label: string }[] = [
  { id: 'used', label: 'In use' },
  { id: 'motorised', label: ADS_BRIEF_PALETTE_CATEGORY_TITLES.motorised },
  { id: 'nonMotorised', label: ADS_BRIEF_PALETTE_CATEGORY_TITLES.nonMotorised },
  { id: 'manpower', label: ADS_BRIEF_PALETTE_CATEGORY_TITLES.manpower },
];

function compactName(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

function displayName(row: AdsBriefUsageIndexRow): string {
  return row.fullName && row.fullName !== row.label ? row.fullName : row.label;
}

function rowMatchesQuery(row: AdsBriefUsageIndexRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const compactNeedle = compactName(query);
  const texts = [row.label, row.fullName, ...row.aliases];
  return texts.some((value) => {
    const text = String(value ?? '').trim();
    if (!text) return false;
    if (text.toLowerCase().includes(needle)) return true;
    return compactNeedle.length >= 2 && compactName(text).includes(compactNeedle);
  });
}

function agreementForRow(
  row: AdsBriefUsageIndexRow,
  rules: readonly BillingContractAdsEquipmentRule[],
) {
  const names = [row.fullName, row.label, ...row.aliases]
    .map((value) => compactName(String(value ?? '')))
    .filter((value) => value.length >= 3);
  const full = compactName(row.fullName);
  const matched = rules.filter((rule) => {
    const code = String(rule.serviceCode ?? '').trim();
    if (!code) return false;
    const compact = compactName(code);
    if (!compact) return false;
    if (full.length >= 6 && (compact.includes(full) || full.includes(compact))) return true;
    const tokens = code
      .split(/[^A-Za-z0-9]+/)
      .map((token) => compactName(token))
      .filter((token) => token.length >= 3);
    return names.some(
      (name) =>
        compact === name ||
        tokens.some((token) => token === name) ||
        (name.length >= 6 && compact.includes(name)),
    );
  });
  const prices = [
    ...new Set(
      matched
        .map((rule) => Number(rule.unitPriceINR))
        .filter((value) => Number.isFinite(value) && value > 0),
    ),
  ];
  const uom = matched.map((rule) => String(rule.uom ?? '').trim()).find(Boolean) ?? '';
  return { listed: matched.length > 0, prices, uom };
}

function formatInr(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(value);
}

function formatCount(value: number): string {
  return value.toLocaleString('en-IN');
}

export function AdsUsageBoard({
  rows,
  flightCount,
  selectedKey,
  onSelect,
  onClear,
  agreementRules,
  airlineChosen,
}: Props) {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<BoardTab>('used');
  const searching = query.trim().length > 0;

  const visible = useMemo(() => {
    const matched = rows.filter((row) => rowMatchesQuery(row, query));
    const scoped = searching
      ? matched
      : tab === 'used'
        ? matched.filter((row) => row.engagements > 0 || row.usedUnits > 0)
        : matched.filter((row) => row.category === tab);
    return [...scoped].sort((a, b) => {
      const byCharged = b.chargedUnits - a.chargedUnits;
      if (byCharged !== 0) return byCharged;
      const byUsed = b.usedUnits - a.usedUnits;
      if (byUsed !== 0) return byUsed;
      return displayName(a).localeCompare(displayName(b));
    });
  }, [query, rows, searching, tab]);

  const usedCount = rows.filter((row) => row.engagements > 0 || row.usedUnits > 0).length;
  const chargeableCount = rows.filter((row) => row.chargedUnits > 0).length;
  const selected = rows.find((row) => row.key === selectedKey) ?? null;
  const agreement = selected ? agreementForRow(selected, agreementRules) : null;

  return (
    <section
      className="mb-3 rounded-xl border border-slate-200 bg-white shadow-xs"
      aria-label="ADS equipment usage"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-3 py-2">
        <label className="min-w-[14rem] flex-1">
          <span className="sr-only">Find equipment</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find equipment"
            aria-label="Find equipment"
            className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-[color:var(--billing-accent)]/40"
          />
        </label>
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
          <div>
            Flights <span className="font-bold tabular-nums text-[color:var(--billing-primary)]">{formatCount(flightCount)}</span>
          </div>
          <div>
            Equipment in use <span className="font-bold tabular-nums text-[color:var(--billing-primary)]">{formatCount(usedCount)}</span>
          </div>
          <div>
            Chargeable <span className="font-bold tabular-nums text-[color:var(--billing-heading)]">{formatCount(chargeableCount)}</span>
          </div>
        </dl>
      </div>

      <div className="flex flex-wrap items-center gap-1 px-3 pt-2" role="tablist" aria-label="Equipment groups">
        {TABS.map((item) => {
          const selectedTab = !searching && tab === item.id;
          const count =
            item.id === 'used'
              ? usedCount
              : rows.filter((row) => row.category === item.id && (row.engagements > 0 || row.usedUnits > 0)).length;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selectedTab}
              onClick={() => {
                setTab(item.id);
                setQuery('');
              }}
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                selectedTab
                  ? 'bg-[color:var(--billing-primary)] text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {item.label}
              <span className="ml-1 tabular-nums opacity-80">{count}</span>
            </button>
          );
        })}
        {selected ? (
          <button
            type="button"
            onClick={onClear}
            className="ml-auto text-xs font-semibold text-[color:var(--billing-primary)] hover:underline"
          >
            Clear selection
          </button>
        ) : null}
      </div>

      <div className="max-h-52 overflow-auto px-1 pb-1">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-white text-[10px] font-bold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-2 py-1.5">Equipment</th>
              <th className="px-2 py-1.5 text-right">Used</th>
              <th className="px-2 py-1.5 text-right">Chargeable</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-2 py-4 text-center text-xs text-slate-500">
                  {searching ? 'No equipment matches that name.' : 'Nothing in this group was used.'}
                </td>
              </tr>
            ) : (
              visible.map((row) => {
                const active = row.key === selectedKey;
                const name = displayName(row);
                return (
                  <tr key={row.key} className={active ? 'bg-[color:var(--billing-primary-soft)]' : ''}>
                    <td className="px-2 py-1">
                      <button
                        type="button"
                        onClick={() => (active ? onClear() : onSelect(row.key))}
                        className="max-w-full truncate text-left text-xs font-semibold text-[color:var(--billing-primary)]"
                        title={name}
                      >
                        {name}
                      </button>
                      {row.fullName && row.fullName !== row.label ? (
                        <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                          {row.label}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-1 text-right text-xs font-semibold tabular-nums text-slate-800">
                      {formatCount(row.usedUnits)}
                    </td>
                    <td
                      className={`px-2 py-1 text-right text-xs font-bold tabular-nums ${
                        row.chargedUnits > 0 ? 'text-[color:var(--billing-heading)]' : 'text-slate-400'
                      }`}
                    >
                      {formatCount(row.chargedUnits)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {selected && agreement ? (
        <dl className="grid gap-2 border-t border-slate-100 px-3 py-2 sm:grid-cols-5">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Used</dt>
            <dd className="text-sm font-bold tabular-nums text-[color:var(--billing-primary)]">
              {formatCount(selected.usedUnits)}
              <span className="ml-1 text-xs font-semibold text-slate-500">{selected.uom}</span>
            </dd>
            <dd className="text-[11px] text-slate-500">
              {formatCount(selected.engagements)} times
              {selected.engagementTime !== '—' ? ` · ${selected.engagementTime}` : ''}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Chargeable</dt>
            <dd className="text-sm font-bold tabular-nums text-[color:var(--billing-heading)]">
              {formatCount(selected.chargedUnits)}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Unit</dt>
            <dd className="text-sm font-bold text-slate-900">{agreement.uom || selected.uom}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Agreement price</dt>
            <dd className="text-sm font-bold text-slate-900">
              {!airlineChosen
                ? 'Choose an airline'
                : agreement.prices.length > 0
                  ? agreement.prices.map((price) => formatInr(price)).join(' · ')
                  : agreement.listed
                    ? 'No price'
                    : 'Not on the agreement'}
            </dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">ADS equipment rules</dt>
            <dd
              className={`text-sm font-bold ${
                !airlineChosen ? 'text-slate-700' : agreement.listed ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {!airlineChosen ? 'Choose an airline' : agreement.listed ? 'Listed' : 'Not listed'}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">
          Select an equipment name. The flights below then show how it was used and what is chargeable.
        </p>
      )}
    </section>
  );
}
