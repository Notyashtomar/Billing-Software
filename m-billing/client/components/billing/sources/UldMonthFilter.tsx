'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const control =
  'rounded-[var(--billing-radius)] border border-[color:var(--billing-border-strong)] bg-[color:var(--billing-surface)] text-sm text-[color:var(--billing-text)] shadow-[var(--billing-shadow-sm)] transition-[border-color,box-shadow] duration-150 hover:border-[color:var(--billing-secondary)] focus:border-[color:var(--billing-info)] focus:outline-none focus:ring-2 focus:ring-[color:var(--billing-info)]/25';

function currentMonthValue(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(value: string): string {
  const [year, month] = value.split('-').map(Number);
  if (!year || !month) return 'Select month';
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function MonthFilter({
  value,
  onChange,
  fullWidth = false,
  compact = false,
}: {
  value: string;
  onChange: (next: string) => void;
  fullWidth?: boolean;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => Number(value.slice(0, 4)) || new Date().getFullYear());
  const [panelBox, setPanelBox] = useState<{ top: number; left: number; width: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selectedMonth = Number(value.slice(5, 7));
  const selectedYear = Number(value.slice(0, 4));

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = rootRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const width = fullWidth ? Math.max(rect.width, 220) : 256;
      const height = 248;
      const left = Math.min(
        Math.max(8, fullWidth ? rect.left : rect.right - width),
        window.innerWidth - width - 8,
      );
      const below = rect.bottom + 4;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 4) : below;
      setPanelBox({ top, left, width });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, fullWidth]);

  useEffect(() => {
    if (!open) return;
    setYear(selectedYear || new Date().getFullYear());
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, selectedYear]);

  const choose = (monthIndex: number) => {
    onChange(`${year}-${String(monthIndex + 1).padStart(2, '0')}`);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={fullWidth ? 'relative w-full min-w-0' : 'relative shrink-0'}>
      <button
        type="button"
        className={`${control} inline-flex items-center gap-2 px-3 ${compact ? 'h-9' : 'h-10'} ${fullWidth ? 'w-full' : 'w-full sm:w-40'}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
      >
        <Calendar className="h-4 w-4 shrink-0 text-[color:var(--billing-text-muted)]" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left font-medium">{monthLabel(value)}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[color:var(--billing-text-muted)] transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      {open && panelBox
        ? createPortal(
            <div
              ref={panelRef}
              id={listId}
              role="listbox"
              aria-label="Choose month"
              style={{ top: panelBox.top, left: panelBox.left, width: panelBox.width }}
              data-datepicker-panel
              className="pointer-events-auto fixed z-[200] rounded-[var(--billing-radius)] border border-[color:var(--billing-border)] bg-[color:var(--billing-surface)] p-2.5 shadow-[var(--billing-shadow-lg)]"
            >
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  className="grid h-8 w-8 place-items-center rounded-[var(--billing-radius)] text-[color:var(--billing-text-secondary)] hover:bg-[color:var(--billing-surface-muted)]"
                  aria-label="Previous year"
                  onClick={() => setYear((current) => current - 1)}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden />
                </button>
                <p className="text-sm font-semibold text-[color:var(--billing-heading)]">{year}</p>
                <button
                  type="button"
                  className="grid h-8 w-8 place-items-center rounded-[var(--billing-radius)] text-[color:var(--billing-text-secondary)] hover:bg-[color:var(--billing-surface-muted)]"
                  aria-label="Next year"
                  onClick={() => setYear((current) => current + 1)}
                >
                  <ChevronRight className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {MONTHS.map((name, index) => {
                  const selected = selectedYear === year && selectedMonth === index + 1;
                  return (
                    <button
                      key={name}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => choose(index)}
                      className={`rounded-[var(--billing-radius)] px-2 py-2 text-sm font-medium ${
                        selected
                          ? 'bg-[color:var(--billing-primary)] text-[color:var(--billing-text-inverse)]'
                          : 'text-[color:var(--billing-text)] hover:bg-[color:var(--billing-primary-soft)]'
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="mt-3 w-full rounded-[var(--billing-radius)] px-2 py-1.5 text-sm font-medium text-[color:var(--billing-primary)] hover:bg-[color:var(--billing-primary-soft)]"
                onClick={() => {
                  const today = currentMonthValue();
                  onChange(today);
                  setYear(Number(today.slice(0, 4)));
                  setOpen(false);
                }}
              >
                This month
              </button>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
