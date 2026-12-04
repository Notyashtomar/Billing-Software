'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { billingApi } from '@/lib/billing-api';
import { preventMouseBlurDefault } from '@/lib/prevent-mouse-blur';
import { billingUi } from '../billingUi';
import {
  billableGroups,
  groupTypes,
  optionKey,
  ULD_SERVICE_GROUPS,
  type UldAirlineRecord,
  type UldGroupParking,
  type UldRateCurrency,
  type UldServiceChoice,
  type UldServiceGroup,
} from './uldServiceCatalog';

type AirlineOption = { code: string; name: string };
type OptionDraft = { selected: boolean };
type GroupDraft = { complimentary: 'yes' | 'no'; perFlight: string; rate: string; currency: UldRateCurrency };

function emptyDrafts(): Record<string, OptionDraft> {
  const drafts: Record<string, OptionDraft> = {};
  for (const group of billableGroups()) {
    for (const code of group.options) drafts[optionKey(group.id, code)] = { selected: false };
  }
  return drafts;
}

function emptyGroupDrafts(): Record<string, GroupDraft> {
  return Object.fromEntries(
    billableGroups().map((group) => [group.id, { complimentary: 'no' as const, perFlight: '', rate: '', currency: 'INR' as const }]),
  );
}

function selectionTargets(group: UldServiceGroup): Array<{ id: string; code: string }> {
  const types = groupTypes(group);
  if (types) return types.flatMap((type) => type.options.map((code) => ({ id: type.id, code })));
  return group.options.map((code) => ({ id: group.id, code }));
}

function draftsFromRecord(record: UldAirlineRecord | null): {
  options: Record<string, OptionDraft>;
  groups: Record<string, GroupDraft>;
} {
  const options = emptyDrafts();
  const groups = emptyGroupDrafts();
  if (!record) return { options, groups };
  for (const service of record.services) {
    const key = optionKey(service.groupId, service.code);
    if (options[key]) options[key] = { selected: true };
  }
  for (const group of record.groups ?? []) {
    if (!groups[group.groupId]) continue;
    groups[group.groupId] = {
      complimentary: group.complimentaryParking ? 'yes' : 'no',
      perFlight: group.complimentaryPerFlight == null ? '' : String(group.complimentaryPerFlight),
      rate: group.rate == null ? '' : String(group.rate),
      currency: group.currency === 'USD' ? 'USD' : 'INR',
    };
  }
  return { options, groups };
}

export function UldAirlineServiceDialog({
  open,
  record,
  saving,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  record: UldAirlineRecord | null;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (record: UldAirlineRecord) => Promise<void>;
}) {
  const airlineFieldId = useId();
  const [airlines, setAirlines] = useState<AirlineOption[]>([]);
  const [airlinesNote, setAirlinesNote] = useState('');
  const [airline, setAirline] = useState('');
  const [drafts, setDrafts] = useState<Record<string, OptionDraft>>(emptyDrafts);
  const [groupDrafts, setGroupDrafts] = useState<Record<string, GroupDraft>>(emptyGroupDrafts);
  const [error, setError] = useState('');
  const [monthlyCharge, setMonthlyCharge] = useState<'yes' | 'no'>('no');
  const [monthlyAmount, setMonthlyAmount] = useState('');
  const editing = record != null;

  useEffect(() => {
    if (!open) return;
    const next = draftsFromRecord(record);
    setAirline(record?.airlineCode ?? '');
    setDrafts(next.options);
    setGroupDrafts(next.groups);
    setMonthlyCharge(record?.monthlyCharge ? 'yes' : 'no');
    setMonthlyAmount(record?.monthlyCharge && record.monthlyAmount != null ? String(record.monthlyAmount) : '');
    setError('');
    let cancelled = false;
    void billingApi
      .listCustomers({ limit: 500, active: 'true' })
      .then((res) => {
        if (cancelled) return;
        const rows = (res.data ?? []) as Array<{ customerCode?: string; name?: string }>;
        const seen = new Set<string>();
        const next = rows
          .map((row) => ({
            code: String(row.customerCode ?? '').trim().toUpperCase(),
            name: String(row.name ?? '').trim(),
          }))
          .filter((row) => {
            if (!row.code || seen.has(row.code)) return false;
            seen.add(row.code);
            return true;
          })
          .sort((a, b) => (a.name || a.code).localeCompare(b.name || b.code));
        if (record?.airlineCode && !next.some((row) => row.code === record.airlineCode)) {
          next.unshift({ code: record.airlineCode, name: record.airlineName });
        }
        setAirlines(next);
        setAirlinesNote(next.length === 0 ? 'No airlines are set up for this station yet.' : '');
      })
      .catch(() => {
        if (!cancelled) setAirlinesNote('Could not load this station’s airlines.');
      });
    return () => {
      cancelled = true;
    };
  }, [open, record]);

  const setOption = (key: string, patch: Partial<OptionDraft>) => {
    setDrafts((current) => ({ ...current, [key]: { ...current[key], ...patch } }));
  };

  const clearGroupParking = (groupId: string) => {
    setGroupDrafts((current) => ({
      ...current,
      [groupId]: { complimentary: 'no', perFlight: '', rate: '', currency: 'INR' },
    }));
  };

  const toggleType = (typeId: string, codes: readonly string[], on: boolean) => {
    setDrafts((current) => {
      const next = { ...current };
      for (const code of codes) next[optionKey(typeId, code)] = { selected: on };
      return next;
    });
    if (!on) clearGroupParking(typeId);
  };

  const toggleGroup = (group: UldServiceGroup, on: boolean) => {
    const targets = selectionTargets(group);
    setDrafts((current) => {
      const next = { ...current };
      for (const target of targets) next[optionKey(target.id, target.code)] = { selected: on };
      return next;
    });
    if (!on) {
      for (const id of new Set(targets.map((target) => target.id))) clearGroupParking(id);
    }
  };

  const save = async () => {
    if (!airline) {
      setError('Choose the airline.');
      return;
    }
    const services: UldServiceChoice[] = [];
    const groups: UldGroupParking[] = [];
    for (const group of billableGroups()) {
      const selected = group.options.filter((code) => drafts[optionKey(group.id, code)]?.selected);
      if (selected.length === 0) continue;
      for (const code of selected) services.push({ groupId: group.id, code });
      const draft = groupDrafts[group.id];
      let rate: number | null = null;
      if (monthlyCharge === 'no') {
        const rateText = draft?.rate.trim() ?? '';
        const rateValue = Number(rateText);
        if (!rateText || !Number.isFinite(rateValue) || rateValue < 0) {
          setError(`Enter the rate for ${group.label}.`);
          return;
        }
        const cents = Math.round(rateValue * 100);
        if (Math.abs(rateValue * 100 - cents) > 0.001) {
          setError(`Enter the rate for ${group.label} with up to 2 decimal places.`);
          return;
        }
        rate = cents / 100;
      }
      const complimentaryParking = group.id === 'containers' && draft?.complimentary === 'yes';
      let complimentaryPerFlight: number | null = null;
      if (complimentaryParking) {
        const value = Number(draft.perFlight);
        if (!draft.perFlight.trim() || !Number.isInteger(value) || value < 0) {
          setError('Enter complimentary ULD parking per flight for Containers.');
          return;
        }
        complimentaryPerFlight = value;
      }
      groups.push({
        groupId: group.id,
        rate,
        currency: draft?.currency === 'USD' ? 'USD' : 'INR',
        complimentaryParking,
        complimentaryPerFlight,
      });
    }
    if (services.length === 0) {
      setError('Tick at least one ULD type this airline takes.');
      return;
    }
    let savedMonthlyAmount: number | null = null;
    if (monthlyCharge === 'yes') {
      const amountText = monthlyAmount.trim();
      const amountValue = Number(amountText);
      if (!amountText || !Number.isFinite(amountValue) || amountValue < 0) {
        setError('Enter the monthly charge amount.');
        return;
      }
      const cents = Math.round(amountValue * 100);
      if (Math.abs(amountValue * 100 - cents) > 0.001) {
        setError('Enter the monthly charge amount with up to 2 decimal places.');
        return;
      }
      savedMonthlyAmount = cents / 100;
    }
    const match = airlines.find((row) => row.code === airline);
    try {
      await onSave({
        airlineCode: airline,
        airlineName: match?.name || record?.airlineName || '',
        services,
        groups,
        monthlyCharge: monthlyCharge === 'yes',
        monthlyAmount: savedMonthlyAmount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the airline services.');
    }
  };

  const selectedTypeCount = billableGroups().reduce(
    (count, group) => count + group.options.filter((code) => drafts[optionKey(group.id, code)]?.selected).length,
    0,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="billing-app !w-[min(42rem,calc(100vw-1.5rem))] !max-w-[42rem] overflow-hidden !border-[color:var(--billing-border-strong)] !bg-[color:var(--billing-surface)] !p-0 !text-[color:var(--billing-text)] sm:!rounded-xl"
        style={{
          display: 'block',
          height: 'min(88vh, 44rem)',
          maxHeight: 'min(88vh, 44rem)',
          padding: 0,
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
        <DialogHeader className="space-y-1 border-b border-[color:var(--billing-border)] px-5 py-4 pr-12" style={{ flex: '0 0 auto' }}>
          <DialogTitle className="text-lg text-[color:var(--billing-heading)]">
            {editing ? 'Edit ULD services' : 'Add ULD services'}
          </DialogTitle>
          <DialogDescription className="text-sm leading-5 text-[color:var(--billing-text-muted)]">
            Choose the airline, how it is charged, and which ULD types it uses.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 px-5 py-4" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
          <div className="flex min-w-0 flex-col gap-1.5">
            <span id={airlineFieldId} className="text-sm font-medium text-[color:var(--billing-text-secondary)]">
              Airline
            </span>
            {editing ? (
              <div className="flex h-10 items-center gap-2 rounded-[var(--billing-radius)] border border-[color:var(--billing-border)] bg-[color:var(--billing-surface-muted)] px-3">
                <span className="text-sm font-semibold text-[color:var(--billing-heading)]">{record?.airlineCode}</span>
                {record?.airlineName ? (
                  <span className="min-w-0 truncate text-sm text-[color:var(--billing-text-muted)]">{record.airlineName}</span>
                ) : null}
              </div>
            ) : (
              <AirlineDropdown labelledBy={airlineFieldId} value={airline} options={airlines} onChange={setAirline} />
            )}
            {airlinesNote ? <span className={billingUi.hint}>{airlinesNote}</span> : null}
          </div>

          <fieldset className="min-w-0">
            <legend className="text-sm font-medium text-[color:var(--billing-text-secondary)]">How this airline is charged</legend>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={monthlyCharge === 'no'}
                className={choiceCard(monthlyCharge === 'no')}
                onClick={() => {
                  setMonthlyCharge('no');
                  setMonthlyAmount('');
                }}
              >
                <span className="block text-sm font-semibold">Rate per service</span>
                <span className="mt-0.5 block text-xs font-normal text-[color:var(--billing-text-muted)]">
                  Set a rate and currency on each ULD group.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={monthlyCharge === 'yes'}
                className={choiceCard(monthlyCharge === 'yes')}
                onClick={() => setMonthlyCharge('yes')}
              >
                <span className="block text-sm font-semibold">One monthly charge</span>
                <span className="mt-0.5 block text-xs font-normal text-[color:var(--billing-text-muted)]">
                  A single amount replaces the service rates.
                </span>
              </button>
            </div>
            {monthlyCharge === 'yes' ? (
              <label className="mt-3 flex max-w-xs flex-col gap-1.5">
                <span className="text-xs font-medium text-[color:var(--billing-text-secondary)]">Monthly amount</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={monthlyAmount}
                  onChange={(event) => setMonthlyAmount(event.target.value)}
                  placeholder="0.00"
                  className={`${billingUi.input} h-10`}
                />
              </label>
            ) : null}
          </fieldset>

          <fieldset className="min-w-0">
            <legend className="text-sm font-medium text-[color:var(--billing-text-secondary)]">ULD services</legend>
            <div className="mt-2 space-y-2">
              {ULD_SERVICE_GROUPS.map((group) => (
                <ServiceGroupCard
                  key={group.id}
                  group={group}
                  drafts={drafts}
                  groupDrafts={groupDrafts}
                  onToggleGroup={(on) => toggleGroup(group, on)}
                  onToggleType={toggleType}
                  onToggleOption={(groupId, code) => {
                    const key = optionKey(groupId, code);
                    const selected = !drafts[key]?.selected;
                    setOption(key, { selected });
                    if (!selected) {
                      const typeOptions = groupTypes(group)?.find((type) => type.id === groupId)?.options ?? group.options;
                      const stillSelected = typeOptions.some(
                        (option) => option !== code && drafts[optionKey(groupId, option)]?.selected,
                      );
                      if (!stillSelected) clearGroupParking(groupId);
                    }
                  }}
                  showRate={monthlyCharge === 'no'}
                  onRate={(groupId, rate) =>
                    setGroupDrafts((current) => ({
                      ...current,
                      [groupId]: { ...current[groupId], rate },
                    }))
                  }
                  onCurrency={(groupId, currency) =>
                    setGroupDrafts((current) => ({
                      ...current,
                      [groupId]: { ...current[groupId], currency },
                    }))
                  }
                  onComplimentary={(complimentary) =>
                    setGroupDrafts((current) => ({
                      ...current,
                      [group.id]: {
                        ...current[group.id],
                        complimentary,
                        perFlight: complimentary === 'no' ? '' : current[group.id]?.perFlight ?? '',
                      },
                    }))
                  }
                  onPerFlight={(perFlight) =>
                    setGroupDrafts((current) => ({
                      ...current,
                      [group.id]: { ...current[group.id], complimentary: 'yes', perFlight },
                    }))
                  }
                />
              ))}
            </div>
          </fieldset>

          {error ? <p className={billingUi.alertDanger}>{error}</p> : null}
        </div>

        <DialogFooter
          className="items-center gap-3 border-t border-[color:var(--billing-border)] bg-[color:var(--billing-surface)] px-5 py-3 sm:justify-between"
          style={{ flex: '0 0 auto' }}
        >
          <p className="text-xs text-[color:var(--billing-text-muted)]">
            {selectedTypeCount === 0
              ? 'No ULD types selected'
              : `${selectedTypeCount} ULD type${selectedTypeCount === 1 ? '' : 's'} selected`}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" className={billingUi.btnSecondary} onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </button>
            <button type="button" className={billingUi.btnPrimary} onClick={save} disabled={saving}>
              {saving ? 'Saving…' : 'Save services'}
            </button>
          </div>
        </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AirlineDropdown({
  labelledBy,
  value,
  options,
  disabled,
  onChange,
}: {
  labelledBy: string;
  value: string;
  options: AirlineOption[];
  disabled?: boolean;
  onChange: (code: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((row) => row.code === value);
  const selectedLabel = selected ? (selected.name ? `${selected.code} — ${selected.name}` : selected.code) : value;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter(
      (row) => row.code.toLowerCase().includes(needle) || row.name.toLowerCase().includes(needle),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      setQuery('');
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);

  return (
    <div ref={rootRef} className="relative min-w-0">
      <div className="relative">
        <input
          type="text"
          value={open ? query : selectedLabel}
          placeholder="Search airline"
          aria-label="Search airline"
          aria-labelledby={labelledBy}
          aria-expanded={open}
          aria-controls={listId}
          role="combobox"
          autoComplete="off"
          disabled={disabled}
          className={`${billingUi.input} h-10 pr-8`}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onChange={(event) => {
            setOpen(true);
            setQuery(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setOpen(false);
              setQuery('');
              event.currentTarget.blur();
            }
          }}
        />
        <ChevronDown
          className={`pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--billing-text-muted)] ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </div>
      {open && !disabled ? (
        <div
          id={listId}
          role="listbox"
          aria-labelledby={labelledBy}
          className="mt-1 max-h-44 overflow-y-auto overscroll-contain rounded-[var(--billing-radius)] border border-[color:var(--billing-border)] bg-[color:var(--billing-surface)] p-1 shadow-[var(--billing-shadow-sm)]"
        >
          {filtered.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-[color:var(--billing-text-muted)]">No airlines match.</p>
          ) : (
            filtered.map((row) => {
              const active = row.code === value;
              return (
                <button
                  key={row.code}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={`flex w-full items-baseline gap-2 rounded-[var(--billing-radius)] px-2 py-1.5 text-left text-sm ${
                    active
                      ? 'bg-[color:var(--billing-primary-soft)] text-[color:var(--billing-primary)]'
                      : 'text-[color:var(--billing-text)] hover:bg-[color:var(--billing-surface-muted)]'
                  }`}
                  onMouseDown={preventMouseBlurDefault}
                  onClick={() => {
                    onChange(row.code);
                    setOpen(false);
                    setQuery('');
                  }}
                >
                  <span className="shrink-0 font-semibold">{row.code}</span>
                  {row.name ? (
                    <span className="min-w-0 truncate text-xs text-[color:var(--billing-text-muted)]">{row.name}</span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

function choiceCard(selected: boolean): string {
  return `rounded-[var(--billing-radius)] border px-3 py-2.5 text-left transition-[border-color,background-color,box-shadow] duration-150 ${
    selected
      ? 'border-[color:var(--billing-primary)] bg-[color:var(--billing-primary-soft)] text-[color:var(--billing-heading)] shadow-[var(--billing-shadow-sm)]'
      : 'border-[color:var(--billing-border)] bg-[color:var(--billing-surface)] text-[color:var(--billing-text)] hover:border-[color:var(--billing-secondary)]'
  }`;
}

function segment(selected: boolean): string {
  return `h-9 flex-1 rounded-[var(--billing-radius)] px-3 text-sm font-semibold transition-colors ${
    selected
      ? 'bg-[color:var(--billing-primary)] text-[color:var(--billing-text-inverse)]'
      : 'text-[color:var(--billing-text-secondary)] hover:bg-[color:var(--billing-surface)]'
  }`;
}

function TypeChips({
  groupId,
  options,
  drafts,
  onToggle,
}: {
  groupId: string;
  options: readonly string[];
  drafts: Record<string, OptionDraft>;
  onToggle: (groupId: string, code: string) => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {options.map((code) => {
        const checked = Boolean(drafts[optionKey(groupId, code)]?.selected);
        return (
          <label
            key={`${groupId}-${code}`}
            className={`inline-flex h-8 cursor-pointer items-center rounded-[var(--billing-radius)] border px-2.5 text-xs font-semibold ${
              checked
                ? 'border-[color:var(--billing-primary)] bg-[color:var(--billing-primary)] text-[color:var(--billing-text-inverse)]'
                : 'border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface)] text-[color:var(--billing-text-secondary)] hover:border-[color:var(--billing-secondary)]'
            }`}
          >
            <input type="checkbox" className="sr-only" checked={checked} onChange={() => onToggle(groupId, code)} />
            {code}
          </label>
        );
      })}
    </div>
  );
}

function RateFields({
  draft,
  onRate,
  onCurrency,
}: {
  draft: GroupDraft | undefined;
  onRate: (value: string) => void;
  onCurrency: (value: UldRateCurrency) => void;
}) {
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,12rem)_auto] sm:items-end">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-[color:var(--billing-text-secondary)]">Rate</span>
        <input
          type="number"
          min={0}
          step="0.01"
          inputMode="decimal"
          value={draft?.rate ?? ''}
          placeholder="0.00"
          onChange={(event) => onRate(event.target.value)}
          className={`${billingUi.input} h-10`}
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-[color:var(--billing-text-secondary)]">Currency</span>
        <div className="flex h-10 w-full rounded-[var(--billing-radius)] border border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)] p-0.5 sm:w-36">
          <button type="button" className={segment(draft?.currency !== 'USD')} onClick={() => onCurrency('INR')}>
            INR
          </button>
          <button type="button" className={segment(draft?.currency === 'USD')} onClick={() => onCurrency('USD')}>
            USD
          </button>
        </div>
      </div>
    </div>
  );
}

function PricedTypeBlock({
  type,
  drafts,
  draft,
  showRate,
  onToggleType,
  onToggleOption,
  onRate,
  onCurrency,
}: {
  type: { id: string; label: string; options: readonly string[] };
  drafts: Record<string, OptionDraft>;
  draft: GroupDraft | undefined;
  showRate: boolean;
  onToggleType: (typeId: string, codes: readonly string[], on: boolean) => void;
  onToggleOption: (groupId: string, code: string) => void;
  onRate: (groupId: string, value: string) => void;
  onCurrency: (groupId: string, value: UldRateCurrency) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = type.options.filter((code) => drafts[optionKey(type.id, code)]?.selected).length;
  const all = selected === type.options.length;
  const some = selected > 0 && !all;
  const previous = useRef(selected);

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = some;
  }, [some]);

  useEffect(() => {
    if (selected > previous.current) ref.current?.scrollIntoView({ block: 'nearest' });
    previous.current = selected;
  }, [selected]);

  return (
    <div
      ref={ref}
      className={`scroll-mb-4 rounded-[var(--billing-radius)] border p-2.5 ${
        selected > 0
          ? 'border-[color:var(--billing-primary)] bg-[color:var(--billing-surface)]'
          : 'border-[color:var(--billing-border)] bg-[color:var(--billing-surface-muted)]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <label className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[color:var(--billing-heading)]">
          <input
            ref={inputRef}
            type="checkbox"
            className={billingUi.checkbox}
            checked={all}
            onChange={(event) => onToggleType(type.id, type.options, event.target.checked)}
          />
          {type.label}
        </label>
        <span className="text-[11px] text-[color:var(--billing-text-muted)]">
          {selected} of {type.options.length}
        </span>
      </div>
      <TypeChips groupId={type.id} options={type.options} drafts={drafts} onToggle={onToggleOption} />
      {showRate && selected > 0 ? (
        <RateFields draft={draft} onRate={(value) => onRate(type.id, value)} onCurrency={(value) => onCurrency(type.id, value)} />
      ) : null}
    </div>
  );
}

function ServiceGroupCard({
  group,
  drafts,
  groupDrafts,
  onToggleGroup,
  onToggleType,
  onToggleOption,
  showRate,
  onRate,
  onCurrency,
  onComplimentary,
  onPerFlight,
}: {
  group: UldServiceGroup;
  drafts: Record<string, OptionDraft>;
  groupDrafts: Record<string, GroupDraft>;
  onToggleGroup: (on: boolean) => void;
  onToggleType: (typeId: string, codes: readonly string[], on: boolean) => void;
  onToggleOption: (groupId: string, code: string) => void;
  showRate: boolean;
  onRate: (groupId: string, value: string) => void;
  onCurrency: (groupId: string, value: UldRateCurrency) => void;
  onComplimentary: (value: 'yes' | 'no') => void;
  onPerFlight: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const types = groupTypes(group);
  const targets = selectionTargets(group);
  const checkedCount = targets.filter((target) => drafts[optionKey(target.id, target.code)]?.selected).length;
  const all = checkedCount === targets.length;
  const some = checkedCount > 0 && !all;
  const parking = groupDrafts[group.id];

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = some;
  }, [some]);

  const active = checkedCount > 0;

  return (
    <section
      className={`rounded-[var(--billing-radius-lg)] border p-3 ${
        active
          ? 'border-[color:var(--billing-primary)] bg-[color:var(--billing-surface)] shadow-[var(--billing-shadow-sm)]'
          : 'border-[color:var(--billing-border)] bg-[color:var(--billing-surface-muted)]'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <label className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[color:var(--billing-heading)]">
          <input
            ref={inputRef}
            type="checkbox"
            className={billingUi.checkbox}
            checked={all}
            onChange={(event) => onToggleGroup(event.target.checked)}
          />
          {group.label}
        </label>
        <span className="shrink-0 text-xs text-[color:var(--billing-text-muted)]">
          {checkedCount} of {targets.length}
        </span>
      </div>
      {types ? (
        <div className="mt-3 space-y-2">
          {types.map((type) => (
            <PricedTypeBlock
              key={type.id}
              type={type}
              drafts={drafts}
              draft={groupDrafts[type.id]}
              showRate={showRate}
              onToggleType={onToggleType}
              onToggleOption={onToggleOption}
              onRate={onRate}
              onCurrency={onCurrency}
            />
          ))}
        </div>
      ) : (
        <>
          <TypeChips groupId={group.id} options={group.options} drafts={drafts} onToggle={onToggleOption} />
          {showRate && active ? (
            <div className="border-t border-[color:var(--billing-border)] pt-3">
              <RateFields
                draft={parking}
                onRate={(value) => onRate(group.id, value)}
                onCurrency={(value) => onCurrency(group.id, value)}
              />
            </div>
          ) : null}
        </>
      )}
      {group.id === 'containers' && active ? (
        <div className="mt-3 grid gap-3 border-t border-[color:var(--billing-border)] pt-3 sm:grid-cols-[auto_minmax(0,8rem)] sm:items-end">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[color:var(--billing-text-secondary)]">Complimentary parking per flight</span>
            <div className="flex h-10 w-36 rounded-[var(--billing-radius)] border border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface-muted)] p-0.5">
              <button type="button" className={segment(parking?.complimentary !== 'yes')} onClick={() => onComplimentary('no')}>
                No
              </button>
              <button type="button" className={segment(parking?.complimentary === 'yes')} onClick={() => onComplimentary('yes')}>
                Yes
              </button>
            </div>
          </div>
          {parking?.complimentary === 'yes' ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-[color:var(--billing-text-secondary)]">ULDs included</span>
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={parking.perFlight}
                onChange={(event) => onPerFlight(event.target.value)}
                className={`${billingUi.input} h-10`}
              />
            </label>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
