'use client';

import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Check, ChevronDown, Plane, X } from 'lucide-react';

export type AirlineOption = {
  code: string;
  name?: string;
  /** Flights for this airline in the currently loaded period (shown as a count pill). */
  count?: number;
};

type Props = {
  value: string;
  onChange: (code: string) => void;
  options: AirlineOption[];
  loading?: boolean;
  placeholder?: string;
  /** Visual label shown inside the capsule (e.g. "Airline"). */
  label?: string;
  className?: string;
};

const ALL = '';

/**
 * Compact airline picker: typeahead + dropdown of airlines on this station.
 * Airlines that have flights in the loaded period sort first and show a count.
 * Free-text codes are still accepted (press Enter) so unknown codes keep working.
 */
export function AirlineCombobox({
  value,
  onChange,
  options,
  loading = false,
  placeholder = 'All',
  label = 'Airline',
  className = '',
}: Props) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [active, setActive] = useState(0);

  // Keep the text in sync when the value changes from outside (URL, reset…).
  useEffect(() => {
    if (!open) setQuery(value);
  }, [value, open]);

  const sorted = useMemo(() => {
    const seen = new Set<string>();
    const list: AirlineOption[] = [];
    for (const o of options) {
      const code = o.code.trim().toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      list.push({ ...o, code });
    }
    return list.sort((a, b) => {
      const ca = a.count ?? 0;
      const cb = b.count ?? 0;
      if ((ca > 0) !== (cb > 0)) return ca > 0 ? -1 : 1;
      if (ca !== cb) return cb - ca;
      return a.code.localeCompare(b.code);
    });
  }, [options]);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q || q === value.toUpperCase()) return sorted;
    return sorted.filter(
      (o) => o.code.includes(q) || (o.name ?? '').toUpperCase().includes(q),
    );
  }, [sorted, query, value]);

  const withFlights = filtered.filter((o) => (o.count ?? 0) > 0).length;

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setQuery(value);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, value]);

  // Keep the active row in view while arrowing.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const commit = (code: string) => {
    const next = code.trim().toUpperCase();
    onChange(next);
    setQuery(next);
    setOpen(false);
  };

  // Row 0 is always "All airlines"; options follow.
  const rowCount = filtered.length + 1;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive((i) => Math.min(rowCount - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      if (open) {
        e.preventDefault();
        if (active === 0) commit(ALL);
        else {
          const pick = filtered[active - 1];
          commit(pick ? pick.code : query);
        }
      } else if (query.trim().toUpperCase() !== value) {
        // Let the surrounding form submit, but make sure the typed code is applied first.
        onChange(query.trim().toUpperCase());
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
        setQuery(value);
      }
    } else if (e.key === 'Tab') {
      setOpen(false);
      if (query.trim().toUpperCase() !== value) onChange(query.trim().toUpperCase());
    }
  };

  const selectedName = sorted.find((o) => o.code === value)?.name;

  return (
    <div
      ref={rootRef}
      className={`airline-combobox relative inline-flex h-9 items-center rounded-[var(--billing-radius)] border border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface)] shadow-[var(--billing-shadow-sm)] transition-[border-color,box-shadow] duration-150 hover:border-[color:var(--billing-secondary)] focus-within:border-[color:var(--billing-info)] focus-within:ring-2 focus-within:ring-[color:var(--billing-info)]/25 ${className}`}
    >
      <span className="pl-2.5 pr-1.5 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--billing-text-muted)]">
        {label}
      </span>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label="Airline"
        value={query}
        placeholder={placeholder}
        title={selectedName ? `${value} — ${selectedName}` : undefined}
        onChange={(e) => {
          setQuery(e.target.value.toUpperCase());
          setActive(0);
          if (!open) setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        autoComplete="off"
        spellCheck={false}
        className="h-full w-[5.25rem] min-w-0 border-0 bg-transparent py-0 pl-0 pr-1 text-xs font-medium uppercase leading-9 text-[color:var(--billing-text)] outline-none placeholder:font-normal placeholder:normal-case placeholder:text-[color:var(--billing-text-muted)] focus:ring-0 sm:text-sm"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear airline filter"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            commit(ALL);
            inputRef.current?.focus();
          }}
          className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[color:var(--billing-text-muted)] transition-colors hover:bg-[color:var(--billing-surface-muted)] hover:text-[color:var(--billing-text)]"
        >
          <X className="h-3 w-3" aria-hidden />
        </button>
      ) : null}
      <button
        type="button"
        tabIndex={-1}
        aria-label={open ? 'Close airline list' : 'Open airline list'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (open) {
            setOpen(false);
            setQuery(value);
          } else {
            inputRef.current?.focus();
          }
        }}
        className="inline-flex h-full items-center pl-1 pr-2 text-[color:var(--billing-text-muted)] transition-colors hover:text-[color:var(--billing-text)]"
      >
        <ChevronDown
          className={`h-4 w-4 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>

      {open ? (
        <div
          className="absolute left-0 top-[calc(100%+6px)] z-40 w-[18.5rem] overflow-hidden rounded-[var(--billing-radius-lg)] border border-[color:var(--billing-border)] bg-[color:var(--billing-surface)] shadow-[var(--billing-shadow-lg,0_12px_32px_rgba(15,23,42,0.16))]"
        >
          <ul
            id={listId}
            ref={listRef}
            role="listbox"
            aria-label="Airlines"
            className="airline-combobox-list max-h-[17rem] overflow-y-auto overscroll-contain py-1 [scrollbar-gutter:stable] [scroll-behavior:smooth]"
          >
            <li
              role="option"
              aria-selected={value === ALL}
              data-index={0}
              onMouseEnter={() => setActive(0)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commit(ALL)}
              className={`mx-1 flex cursor-pointer items-center gap-2.5 rounded-[var(--billing-radius)] px-2.5 py-2 text-sm transition-colors ${
                active === 0
                  ? 'bg-[color:var(--billing-primary-soft)] text-[color:var(--billing-primary)]'
                  : 'text-[color:var(--billing-text)]'
              }`}
            >
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[color:var(--billing-surface-muted)] text-[color:var(--billing-text-muted)]">
                <Plane className="h-3.5 w-3.5" aria-hidden />
              </span>
              <span className="flex-1 font-medium">All airlines</span>
              {value === ALL ? (
                <Check className="h-4 w-4 text-[color:var(--billing-primary)]" aria-hidden />
              ) : null}
            </li>

            {withFlights > 0 ? (
              <li
                aria-hidden
                className="px-3.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--billing-text-muted)]"
              >
                In this period
              </li>
            ) : null}

            {filtered.map((o, i) => {
              const idx = i + 1;
              const isActive = active === idx;
              const isSelected = value === o.code;
              const hasFlights = (o.count ?? 0) > 0;
              const showOtherHeader = withFlights > 0 && i === withFlights;
              return (
                <Fragment key={o.code}>
                  {showOtherHeader ? (
                    <li
                      aria-hidden
                      className="mt-1 border-t border-[color:var(--billing-border)] px-3.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-[color:var(--billing-text-muted)]"
                    >
                      Other airlines on station
                    </li>
                  ) : null}
                  <li
                    role="option"
                    aria-selected={isSelected}
                    data-index={idx}
                    onMouseEnter={() => setActive(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => commit(o.code)}
                    className={`mx-1 flex cursor-pointer items-center gap-2.5 rounded-[var(--billing-radius)] px-2.5 py-1.5 text-sm transition-colors ${
                      isActive
                        ? 'bg-[color:var(--billing-primary-soft)] text-[color:var(--billing-primary)]'
                        : 'text-[color:var(--billing-text)]'
                    }`}
                  >
                    <span
                      className={`inline-flex h-6 min-w-[2.25rem] shrink-0 items-center justify-center rounded-md px-1.5 text-[11px] font-bold tabular-nums ${
                        hasFlights
                          ? 'bg-[color:var(--billing-info-soft)] text-[color:var(--billing-info)]'
                          : 'bg-[color:var(--billing-surface-muted)] text-[color:var(--billing-text-secondary)]'
                      }`}
                    >
                      {o.code}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] text-[color:var(--billing-text-secondary)]">
                      {o.name || '—'}
                    </span>
                    {hasFlights ? (
                      <span className="shrink-0 rounded-full bg-[color:var(--billing-surface-muted)] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[color:var(--billing-text-secondary)]">
                        {o.count}
                      </span>
                    ) : null}
                    {isSelected ? (
                      <Check className="h-4 w-4 shrink-0 text-[color:var(--billing-primary)]" aria-hidden />
                    ) : null}
                  </li>
                </Fragment>
              );
            })}

            {filtered.length === 0 ? (
              <li className="px-3.5 py-3 text-center text-xs text-[color:var(--billing-text-muted)]">
                {loading ? 'Loading airlines…' : (
                  <>
                    No airline matches <strong className="font-semibold uppercase">{query}</strong>.
                    <br />
                    Press Enter to search this code anyway.
                  </>
                )}
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}