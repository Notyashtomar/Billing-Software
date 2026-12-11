'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { TextArea } from '../settings/SettingsFormFields';
import { billingUi } from '../billingUi';
import type { BillingContractClause } from '@/lib/billing-shared/types';
import {
  CONTRACT_CLAUSE_APPLIES_TO_OPTIONS,
  CONTRACT_CLAUSE_EDITOR_TYPE_OPTIONS,
  appliesToSummary,
  clauseTypeLabel,
  isSghaTabClauseType,
} from '@/lib/billing-shared/contract-clauses';
import { formatBillingDate } from '@/lib/billing-shared/billing-date-format';
import { cn } from '@/lib/utils';

const selectClass = billingUi.select;

type Props = {
  clauses: BillingContractClause[];
  onChange: (clauses: BillingContractClause[]) => void;
  disabled?: boolean;
  /** Opens the SGHA tab, where ferry, technical landing, return to ramp and standby are entered. */
  onOpenSghaTab?: () => void;
};

function newClause(): BillingContractClause {
  return {
    clauseType: 'custom',
    label: '',
    body: '',
    appliesTo: ['all'],
  };
}

function toggleAppliesTo(current: string[], value: string): string[] {
  if (value === 'all') return ['all'];
  const withoutAll = current.filter((v) => v !== 'all');
  if (withoutAll.includes(value)) {
    const next = withoutAll.filter((v) => v !== value);
    return next.length > 0 ? next : ['all'];
  }
  return [...withoutAll, value];
}

function clauseTypeName(clause: BillingContractClause): string {
  const known = CONTRACT_CLAUSE_EDITOR_TYPE_OPTIONS.some((option) => option.value === clause.clauseType);
  if (!known && clause.clauseType !== 'custom') return 'SGHA annex term';
  return clauseTypeLabel(clause.clauseType);
}

/** Annex numbers such as "3", "1.5" or "1.12" are not a name. */
function withoutAnnexNumber(label: string): string {
  const trimmed = label.trim();
  if (
    trimmed.length <= 16 &&
    /\d/.test(trimmed) &&
    /^[\d.\s&a-z()/-]+$/i.test(trimmed)
  ) {
    return '';
  }
  return trimmed.replace(/^\d+(?:\.\d+)*[a-z]?\s*[.)]?\s*/i, '').trim();
}

/** The clause's own name, when it says more than the type. */
function clauseName(clause: BillingContractClause): string {
  const label = withoutAnnexNumber(clause.label?.trim() ?? '');
  if (!label) return '';
  if (label.toLowerCase() === clauseTypeName(clause).toLowerCase()) return '';
  if (label.toLowerCase() === 'sgha annex term') return '';
  return label;
}

function isNamedClauseType(clause: BillingContractClause): boolean {
  return CONTRACT_CLAUSE_EDITOR_TYPE_OPTIONS.some((option) => option.value === clause.clauseType);
}

/** A short subject when the saved label is only an annex number. */
function topicFromBody(body: string): string | null {
  const text = body.toLowerCase();
  const topics: Array<[RegExp, string]> = [
    [/excess baggage/, 'Excess baggage'],
    [/wheelchair|\bwchr\b|\bwchs\b|\bwchc\b/, 'Wheelchair'],
    [/return to ramp/, 'Return to ramp'],
    [/technical landing/, 'Technical landing'],
    [/cancell/, 'Cancellation'],
    [/\bdelay\b/, 'Delay'],
    [/stand-?\s*by/, 'Stand-by equipment'],
    [/turnaround|comprehensive/, 'Handling rates'],
    [/annual|cpi|rate increase/, 'Annual rate increase'],
  ];
  let best: { at: number; label: string } | null = null;
  for (const [pattern, label] of topics) {
    const at = text.search(pattern);
    if (at >= 0 && (best == null || at < best.at)) best = { at, label };
  }
  return best?.label ?? null;
}

function clauseHeadline(clause: BillingContractClause): string {
  const named = clauseName(clause);
  if (named) return named;
  if (isNamedClauseType(clause)) return clauseTypeName(clause);
  const topic = topicFromBody(clause.body ?? '');
  if (topic) return topic;
  const body = (clause.body ?? '').replace(/\s+/g, ' ').trim();
  if (!body) return 'Clause';
  return body.length > 72 ? `${body.slice(0, 69).trim()}…` : body;
}

/** Percent, amount and dates in one short line for the collapsed row. */
function clauseFigures(clause: BillingContractClause): string {
  const parts: string[] = [];
  if (clause.percent != null && Number.isFinite(Number(clause.percent))) parts.push(`${clause.percent}%`);
  if (clause.amount != null && Number.isFinite(Number(clause.amount))) parts.push(`Amount ${clause.amount}`);
  if (clause.validFrom || clause.validTo) {
    const from = clause.validFrom ? formatBillingDate(clause.validFrom) : '…';
    const to = clause.validTo ? formatBillingDate(clause.validTo) : 'open';
    parts.push(`${from} → ${to}`);
  }
  return parts.join(' · ');
}

export function ContractClausesEditor({ clauses, onChange, disabled, onOpenSghaTab }: Props) {
  // Positions refer to the full saved list, so hidden SGHA-tab clauses are never disturbed.
  const visible = clauses
    .map((clause, index) => ({ clause, index }))
    .filter((row) => !isSghaTabClauseType(row.clause.clauseType));
  const onSghaTab = clauses.filter((clause) => isSghaTabClauseType(clause.clauseType));
  const sghaTabNames = [...new Set(onSghaTab.map((clause) => clauseTypeLabel(clause.clauseType)))];

  const [openRows, setOpenRows] = useState<Set<number>>(new Set());
  const [justAdded, setJustAdded] = useState<number | null>(null);
  const addedRowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (justAdded == null) return;
    addedRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setJustAdded(null);
  }, [justAdded]);

  const updateRow = (index: number, patch: Partial<BillingContractClause>) => {
    onChange(clauses.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const onTypeChange = (index: number, clauseType: string) => {
    const option = CONTRACT_CLAUSE_EDITOR_TYPE_OPTIONS.find((o) => o.value === clauseType);
    updateRow(index, {
      clauseType,
      label: clauseType === 'custom' ? clauses[index]?.label ?? '' : option?.label,
    });
  };

  const toggleRow = (index: number) => {
    setOpenRows((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const addClause = () => {
    const index = clauses.length;
    onChange([...clauses, newClause()]);
    setOpenRows((current) => new Set(current).add(index));
    setJustAdded(index);
  };

  const removeClause = (index: number) => {
    onChange(clauses.filter((_, i) => i !== index));
    // Rows after the removed one move up by one.
    setOpenRows((current) => {
      const next = new Set<number>();
      for (const open of current) {
        if (open < index) next.add(open);
        else if (open > index) next.add(open - 1);
      }
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[color:var(--billing-text-muted)]">
          <span className="font-semibold text-[color:var(--billing-heading)]">
            {visible.length} clause{visible.length === 1 ? '' : 's'}
          </span>
          {visible.length > 0 ? ' · open a clause to edit it' : ''}
        </p>
        <button
          type="button"
          onClick={addClause}
          disabled={disabled}
          aria-label="Add clause"
          className={billingUi.btnOutline}
        >
          <Plus className="h-4 w-4" aria-hidden />
          Add clause
        </button>
      </div>

      {onSghaTab.length > 0 ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          {sghaTabNames.join(', ')} {onSghaTab.length === 1 ? 'is' : 'are'} set on the SGHA tab and{' '}
          {onSghaTab.length === 1 ? 'is' : 'are'} not repeated here. The saved wording stays with the
          contract.
          {onOpenSghaTab ? (
            <>
              {' '}
              <button
                type="button"
                onClick={onOpenSghaTab}
                className="font-semibold text-[#1C0770] underline-offset-2 hover:underline"
              >
                Open SGHA terms
              </button>
            </>
          ) : null}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface)] px-3 py-5 text-sm text-[color:var(--billing-text-muted)]">
          No clauses yet. Use Add clause to include contract conditions.
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        {visible.map(({ clause, index }) => {
          const rowId = `clause-${index}`;
          const open = openRows.has(index);
          const typeName = clauseTypeName(clause);
          const name = clauseName(clause);
          const headline = clauseHeadline(clause);
          const figures = clauseFigures(clause);
          const applies = appliesToSummary(clause.appliesTo);
          const bodyText = clause.body?.replace(/\s+/g, ' ').trim() ?? '';
          const typeOptions = CONTRACT_CLAUSE_EDITOR_TYPE_OPTIONS.some(
            (option) => option.value === clause.clauseType,
          )
            ? CONTRACT_CLAUSE_EDITOR_TYPE_OPTIONS
            : [
                // Clauses loaded from a signed annex keep their own type until it is changed.
                { value: clause.clauseType, label: 'SGHA annex term' },
                ...CONTRACT_CLAUSE_EDITOR_TYPE_OPTIONS,
              ];

          return (
            <div
              key={rowId}
              ref={justAdded === index ? addedRowRef : undefined}
              className={cn(
                'rounded-xl border bg-[color:var(--billing-surface)] transition-colors',
                open ? 'border-[#1C0770]' : 'border-[color:var(--billing-border)]',
              )}
            >
              <div className="flex items-start gap-1 p-1.5">
                <button
                  type="button"
                  onClick={() => toggleRow(index)}
                  aria-expanded={open}
                  aria-controls={`${rowId}-body-panel`}
                  className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--billing-accent)]/40"
                >
                  <ChevronRight
                    className={cn(
                      'mt-0.5 h-4 w-4 shrink-0 text-slate-500 transition-transform',
                      open && 'rotate-90',
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-semibold text-[color:var(--billing-heading)]">
                        {headline}
                      </span>
                      {isNamedClauseType(clause) && name ? (
                        <span className="rounded-full bg-[color:var(--billing-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[color:var(--billing-accent-strong)]">
                          {typeName}
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block text-xs text-[color:var(--billing-text-muted)]">
                      Applies to {applies}
                      {figures ? ` · ${figures}` : ''}
                    </span>
                    {!open && bodyText ? (
                      <span className="mt-0.5 block truncate text-xs text-[color:var(--billing-text-secondary)]">
                        {bodyText}
                      </span>
                    ) : null}
                    {!open && !bodyText ? (
                      <span className="mt-0.5 block text-xs text-[color:var(--billing-text-muted)]">
                        No clause text yet.
                      </span>
                    ) : null}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => removeClause(index)}
                  disabled={disabled}
                  aria-label={`Remove ${headline}`}
                  title="Remove clause"
                  className={cn(billingUi.iconDanger, 'mt-0.5 shrink-0')}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>

              {open ? (
                <div
                  id={`${rowId}-body-panel`}
                  className="border-t border-[color:var(--billing-border)] p-3 sm:p-4"
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`${rowId}-type`} className={billingUi.label}>
                        Clause type
                      </label>
                      <select
                        id={`${rowId}-type`}
                        value={clause.clauseType}
                        onChange={(e) => onTypeChange(index, e.target.value)}
                        disabled={disabled}
                        className={selectClass}
                      >
                        {typeOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {clause.clauseType === 'custom' ? (
                      <div className="flex flex-col gap-1">
                        <label htmlFor={`${rowId}-label`} className={billingUi.label}>
                          Custom label
                        </label>
                        <input
                          id={`${rowId}-label`}
                          type="text"
                          value={clause.label ?? ''}
                          onChange={(e) => updateRow(index, { label: e.target.value })}
                          disabled={disabled}
                          placeholder="e.g. Night parking waiver"
                          className={selectClass}
                        />
                      </div>
                    ) : null}
                  </div>

                  <fieldset className="mt-3">
                    <legend className={cn(billingUi.label, 'mb-2')}>Applies to</legend>
                    <div className="flex flex-wrap gap-2">
                      {CONTRACT_CLAUSE_APPLIES_TO_OPTIONS.map((opt) => {
                        const checked =
                          clause.appliesTo.includes('all') || clause.appliesTo.includes(opt.value);
                        return (
                          <label
                            key={opt.value}
                            className={cn(
                              'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors',
                              checked
                                ? 'border-[color:var(--billing-primary)] bg-[color:var(--billing-primary-soft)] text-[color:var(--billing-primary)]'
                                : 'border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface)] text-[color:var(--billing-text-muted)] hover:border-[color:var(--billing-secondary)]',
                              disabled && 'cursor-not-allowed opacity-60',
                            )}
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={checked}
                              disabled={disabled}
                              onChange={() =>
                                updateRow(index, {
                                  appliesTo: toggleAppliesTo(clause.appliesTo, opt.value),
                                })
                              }
                            />
                            {opt.label}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`${rowId}-percent`} className={billingUi.label}>
                        Percent
                      </label>
                      <input
                        id={`${rowId}-percent`}
                        type="number"
                        min={0}
                        step="0.1"
                        value={clause.percent ?? ''}
                        onChange={(event) => {
                          const text = event.target.value;
                          updateRow(index, {
                            percent: text === '' ? undefined : Number(text),
                          });
                        }}
                        disabled={disabled}
                        placeholder="e.g. 4.5"
                        className={selectClass}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`${rowId}-amount`} className={billingUi.label}>
                        Amount
                      </label>
                      <input
                        id={`${rowId}-amount`}
                        type="number"
                        min={0}
                        step="1"
                        value={clause.amount ?? ''}
                        onChange={(event) => {
                          const text = event.target.value;
                          updateRow(index, {
                            amount: text === '' ? undefined : Number(text),
                          });
                        }}
                        disabled={disabled}
                        placeholder="Optional"
                        className={selectClass}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`${rowId}-from`} className={billingUi.label}>
                        Valid from
                      </label>
                      <input
                        id={`${rowId}-from`}
                        type="date"
                        value={clause.validFrom ?? ''}
                        onChange={(event) => updateRow(index, { validFrom: event.target.value || undefined })}
                        disabled={disabled}
                        className={selectClass}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label htmlFor={`${rowId}-to`} className={billingUi.label}>
                        Valid to
                      </label>
                      <input
                        id={`${rowId}-to`}
                        type="date"
                        value={clause.validTo ?? ''}
                        onChange={(event) => updateRow(index, { validTo: event.target.value || undefined })}
                        disabled={disabled}
                        className={selectClass}
                      />
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-[color:var(--billing-text-muted)]">
                    {clause.clauseType === 'cpi'
                      ? 'Annual rate increase: from Valid from, BHS handling rates compound by this percent once a year until Valid to. Equipment rates are not increased. A price row that starts on or after Valid from already includes the increase then in force. Leave Valid to empty to keep going. Amount, if set, is added to each unit after the percent.'
                      : 'Percent, amount, and dates are saved with this clause. Ferry, delay, and ground-time charges come from the SGHA tab of this contract.'}
                  </p>

                  <div className="mt-3 flex flex-col gap-1">
                    <label htmlFor={`${rowId}-body`} className={billingUi.label}>
                      Clause text
                    </label>
                    <TextArea
                      id={`${rowId}-body`}
                      value={clause.body}
                      onChange={(v) => updateRow(index, { body: v })}
                      rows={3}
                      placeholder="Enter the contractual wording for this condition…"
                    />
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
