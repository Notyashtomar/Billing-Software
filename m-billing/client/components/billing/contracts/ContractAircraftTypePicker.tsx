'use client';

import { useCallback, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  SearchableCombobox,
  type SearchableComboOption,
} from '@/components/ui/SearchableCombobox';
import { cn } from '@/lib/utils';
import { contractUi } from './ContractUi';

type Props = {
  /** Aircraft types suggested from scheduled flights & advance schedule for this airline/period. */
  options: string[];
  /** Full Advance → Aircraft master catalog. */
  advanceCatalog: string[];
  loadingAdvanceCatalog?: boolean;
  onReloadAdvanceCatalog?: () => void;
  selected: string[];
  onChange: (next: string[]) => void;
  loading?: boolean;
  disabled?: boolean;
  customerCode?: string;
  validFrom?: string;
  validTo?: string;
  /** Height of the two panels on wide screens, so both lists scroll inside the tab. */
  panelHeightClassName?: string;
};

function normalizeTypes(values: Iterable<string>): string[] {
  return [...new Set([...values].map((v) => v.trim().toUpperCase()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
}

const linkButton =
  'text-xs font-semibold text-[#1C0770] hover:underline disabled:cursor-not-allowed disabled:text-slate-400 disabled:no-underline';

export function ContractAircraftTypePicker({
  options,
  advanceCatalog,
  loadingAdvanceCatalog = false,
  onReloadAdvanceCatalog,
  selected,
  onChange,
  loading = false,
  disabled = false,
  customerCode,
  validFrom,
  validTo,
  panelHeightClassName = 'lg:h-[26rem]',
}: Props) {
  const [manualDraft, setManualDraft] = useState('');

  const selectedTypes = useMemo(() => normalizeTypes(selected), [selected]);
  const selectedSet = useMemo(() => new Set(selectedTypes), [selectedTypes]);
  const suggestedTypes = useMemo(() => normalizeTypes(options), [options]);
  /** Suggestions leave this list once added, so a type is never shown on both sides. */
  const pendingSuggestions = useMemo(
    () => suggestedTypes.filter((aircraftType) => !selectedSet.has(aircraftType)),
    [suggestedTypes, selectedSet],
  );

  const typedCode = manualDraft.trim().toUpperCase();
  const advanceComboOptions = useMemo((): SearchableComboOption[] => {
    const catalogOptions = advanceCatalog.map((aircraft) => ({
      id: aircraft,
      label: aircraft,
      searchIndex: aircraft,
    }));
    if (!typedCode) return catalogOptions;
    const alreadyListed = catalogOptions.some((option) => option.label.toUpperCase() === typedCode);
    if (alreadyListed) return catalogOptions;
    return [
      {
        id: `manual:${typedCode}`,
        label: typedCode,
        description: 'Add type',
        searchIndex: typedCode,
      },
      ...catalogOptions,
    ];
  }, [advanceCatalog, typedCode]);

  const canLoad = Boolean(customerCode?.trim() && validFrom && validTo && validFrom <= validTo);

  const addTypes = useCallback(
    (types: Iterable<string>) => onChange(normalizeTypes([...selected, ...types])),
    [onChange, selected],
  );

  const removeType = (aircraftType: string) => {
    const key = aircraftType.trim().toUpperCase();
    onChange(selectedTypes.filter((item) => item !== key));
  };

  const addManualType = useCallback(
    (raw: string) => {
      const token = raw.trim().toUpperCase();
      if (!token) return;
      addTypes([token]);
      setManualDraft('');
    },
    [addTypes],
  );

  if (!canLoad) {
    return (
      <p className="rounded-lg border border-dashed border-gray-300 bg-gray-50 px-3 py-2 text-sm text-gray-600">
        Select customer and price validity dates to load aircraft types from scheduled flights and
        advance schedule data.
      </p>
    );
  }

  if (loading) {
    return (
      <p className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-500">
        Loading aircraft types from schedule data…
      </p>
    );
  }

  const catalogNotAdded = advanceCatalog.some(
    (aircraftType) => !selectedSet.has(aircraftType.trim().toUpperCase()),
  );

  return (
    <div
      className={cn(
        'grid gap-4 lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)]',
        panelHeightClassName,
      )}
    >
      <section
        aria-label="Add aircraft"
        className="flex min-h-0 flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5"
      >
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <SearchableCombobox
              fieldLabel="Add aircraft"
              value={manualDraft}
              onChange={setManualDraft}
              onPickOption={(option) => {
                addManualType(option.label);
                return true;
              }}
              options={advanceComboOptions}
              loading={loadingAdvanceCatalog}
              placeholder="Search the aircraft catalog or type a code…"
              onRequestOptions={onReloadAdvanceCatalog}
              maxVisibleOptions={12}
              inputProps={{
                onKeyDown: (event) => {
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  addManualType((event.currentTarget as HTMLInputElement).value);
                },
              }}
              listPanelClassName="max-h-60 overflow-y-auto"
            />
          </div>
          <button
            type="button"
            disabled={disabled || !typedCode}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => addManualType(typedCode)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#1C0770] bg-[#1C0770] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#150558] disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
          >
            <Plus className="h-4 w-4" aria-hidden />
            Add
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-500">
          <span>
            {loadingAdvanceCatalog
              ? 'Loading aircraft catalog…'
              : `${advanceCatalog.length} type${advanceCatalog.length === 1 ? '' : 's'} in the aircraft catalog`}
          </span>
          <span className="flex items-center gap-3">
            {onReloadAdvanceCatalog ? (
              <button
                type="button"
                disabled={disabled || loadingAdvanceCatalog}
                onClick={onReloadAdvanceCatalog}
                className={linkButton}
              >
                Reload
              </button>
            ) : null}
            <button
              type="button"
              disabled={disabled || loadingAdvanceCatalog || !catalogNotAdded}
              onClick={() => addTypes(advanceCatalog)}
              className={linkButton}
            >
              Add whole catalog
            </button>
          </span>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-3">
          <p className="text-sm font-semibold text-slate-800">
            Flown by this airline
            <span className="ml-1.5 text-xs font-medium text-slate-500">
              {pendingSuggestions.length} not added
            </span>
          </p>
          <button
            type="button"
            disabled={disabled || pendingSuggestions.length === 0}
            onClick={() => addTypes(pendingSuggestions)}
            className={linkButton}
          >
            Add all
          </button>
        </div>

        <div className={cn('max-h-56 min-h-0 lg:max-h-none lg:flex-1', contractUi.scrollHidden)}>
          {pendingSuggestions.length > 0 ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {pendingSuggestions.map((aircraftType) => (
                <button
                  key={aircraftType}
                  type="button"
                  disabled={disabled}
                  onClick={() => addTypes([aircraftType])}
                  aria-label={`Add ${aircraftType}`}
                  className="flex min-w-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-left text-sm font-medium text-slate-700 transition-colors hover:border-[#1C0770] hover:bg-[#F1FF5E]/25 hover:text-[#1C0770] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">{aircraftType}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
              {suggestedTypes.length === 0
                ? 'No flights were found for this airline in the validity period. Search the catalog above to add types.'
                : 'Every type this airline flew is already added.'}
            </p>
          )}
        </div>
      </section>

      <section
        aria-label="Selected aircraft"
        className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-3.5 py-2.5">
          <p className="text-sm font-semibold text-slate-800">
            Selected aircraft
            <span className="ml-2 inline-flex min-w-[1.5rem] justify-center rounded-full bg-[#1C0770] px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white">
              {selectedTypes.length}
            </span>
          </p>
          <button
            type="button"
            disabled={disabled || selectedTypes.length === 0}
            onClick={() => onChange([])}
            className={linkButton}
          >
            Clear all
          </button>
        </div>

        <div className={cn('max-h-72 min-h-0 lg:max-h-none lg:flex-1', contractUi.scrollHidden)}>
          {selectedTypes.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-sm text-slate-500">
              No aircraft added yet. Add types from the left.
            </p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 z-10 bg-white text-[11px] uppercase tracking-wide text-slate-500 shadow-[0_1px_0_0_rgb(226,232,240)]">
                <tr>
                  <th scope="col" className="w-12 px-3.5 py-2 font-semibold">
                    #
                  </th>
                  <th scope="col" className="px-2 py-2 font-semibold">
                    Aircraft type
                  </th>
                  <th scope="col" className="w-12 px-3.5 py-2 text-right font-semibold">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {selectedTypes.map((aircraftType, index) => (
                  <tr key={aircraftType} className="hover:bg-slate-50">
                    <td className="px-3.5 py-1.5 tabular-nums text-slate-400">{index + 1}</td>
                    <td className="px-2 py-1.5 font-semibold text-slate-800">{aircraftType}</td>
                    <td className="px-3.5 py-1.5 text-right">
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => removeType(aircraftType)}
                        aria-label={`Remove ${aircraftType}`}
                        title={`Remove ${aircraftType}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
