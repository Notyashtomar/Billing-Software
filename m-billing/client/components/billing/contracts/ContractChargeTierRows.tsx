'use client';

import { Plus, Trash2 } from 'lucide-react';
import {
  MAX_CHARGE_TIER_ROWS,
  type ChargeTierRowForm,
} from '@/lib/billing-shared/contract-charge-tiers';
import { ContractInput, contractUi } from './ContractUi';

type Props = {
  /** Used for input ids and labels, e.g. "delay-step". */
  idPrefix: string;
  title: string;
  hint: string;
  /** Words before the hours box, e.g. "More than". */
  hoursLead: string;
  /** Words after the hours box, e.g. "hours late, add". */
  hoursTail: string;
  addLabel: string;
  rows: ChargeTierRowForm[];
  onChange: (rows: ChargeTierRowForm[]) => void;
  disabled?: boolean;
};

/** A short list of "hours → percent" rows for a stepped contract term. */
export function ContractChargeTierRows({
  idPrefix,
  title,
  hint,
  hoursLead,
  hoursTail,
  addLabel,
  rows,
  onChange,
  disabled,
}: Props) {
  const setRow = (index: number, patch: Partial<ChargeTierRowForm>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <div className="sm:col-span-2">
      <p className="text-sm font-semibold text-[color:var(--billing-heading)]">{title}</p>
      <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
      {rows.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-2">
          {rows.map((row, index) => (
            <li
              key={index}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--billing-border)] bg-white px-3 py-2 text-sm text-slate-700"
            >
              <span>{hoursLead}</span>
              <ContractInput
                id={`${idPrefix}-hours-${index}`}
                aria-label={`${title} row ${index + 1}: hours`}
                type="number"
                min={0}
                step={0.5}
                inputMode="decimal"
                value={row.hours}
                onChange={(event) => setRow(index, { hours: event.target.value })}
                disabled={disabled}
                className="!w-20"
                placeholder="0"
              />
              <span>{hoursTail}</span>
              <ContractInput
                id={`${idPrefix}-percent-${index}`}
                aria-label={`${title} row ${index + 1}: percent`}
                type="number"
                min={0}
                step={1}
                inputMode="decimal"
                value={row.percent}
                onChange={(event) => setRow(index, { percent: event.target.value })}
                disabled={disabled}
                className="!w-20"
                placeholder="0"
              />
              <span>%</span>
              <button
                type="button"
                onClick={() => onChange(rows.filter((_, i) => i !== index))}
                disabled={disabled}
                aria-label={`Remove ${title} row ${index + 1}`}
                title="Remove"
                className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length < MAX_CHARGE_TIER_ROWS ? (
        <button
          type="button"
          className={`${contractUi.btnGhost} mt-3 inline-flex items-center gap-1.5`}
          onClick={() => onChange([...rows, { hours: '', percent: '' }])}
          disabled={disabled}
        >
          <Plus className="h-4 w-4" aria-hidden />
          {addLabel}
        </button>
      ) : null}
    </div>
  );
}
