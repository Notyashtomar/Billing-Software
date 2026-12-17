'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FieldGroup, TextInput } from '../settings/SettingsFormFields';
import { billingUi } from '../billingUi';
import { ContractSystemDate } from './ContractControls';
import {
  SearchableCombobox,
  type SearchableComboOption,
} from '@/components/ui/SearchableCombobox';
import type { BillingApi } from '@/lib/billing-api';
import { fetchGatewayAircraftOptions } from '@/lib/advance-aircraft-options';
import type { BillingCustomer, BillingPriceCardAirline } from '@/lib/billing-shared/types';

type ConditionalRateDraft = {
  terminal: '' | 'T1' | 'T2';
  category: 'Dom' | 'Int';
  fromCount: string;
  toCount: string;
  price: string;
};

function emptyCondition(): ConditionalRateDraft {
  return { terminal: 'T1', category: 'Dom', fromCount: '1', toCount: '', price: '' };
}
import {
  PRICE_CARD_AIRLINE_CATEGORIES,
  formatPriceCardAirlineCategory,
} from '@/lib/billing-shared/enums';

type Props = {
  api: BillingApi;
  entry: BillingPriceCardAirline | null;
  customers: BillingCustomer[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  onError: (message: string) => void;
  onSuccess: (message: string) => void;
};

function parsePrice(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

export function EditPriceCardAirlineDialog({
  api,
  entry,
  customers,
  open,
  onOpenChange,
  onSaved,
  onError,
  onSuccess,
}: Props) {
  const [airlineName, setAirlineName] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [aircraftType, setAircraftType] = useState('');
  const [category, setCategory] = useState<BillingPriceCardAirline['category']>('Int');
  const [flightOperation, setFlightOperation] = useState<'scheduled' | 'additional'>('scheduled');
  const [incrementalOn, setIncrementalOn] = useState(false);
  const [incrementalPrice, setIncrementalPrice] = useState('');
  const [price, setPrice] = useState('');
  const [conditionalOn, setConditionalOn] = useState(false);
  const [conditions, setConditions] = useState<ConditionalRateDraft[]>([]);
  const [aircraftScope, setAircraftScope] = useState<'single' | 'multiple' | 'contract'>('single');
  const [selectedAircraft, setSelectedAircraft] = useState<string[]>([]);
  const [contractAircraft, setContractAircraft] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [aircraftOptions, setAircraftOptions] = useState<SearchableComboOption[]>([]);
  const [loadingAircraft, setLoadingAircraft] = useState(false);

  const isBhs = entry?.handlingType === 'BHS';

  const customer = useMemo(
    () => customers.find((c) => c.customerCode === entry?.customerCode),
    [customers, entry?.customerCode],
  );
  const priceCurrency = customer?.currencyCode ?? 'INR';

  const loadAircraftOptions = useCallback(async () => {
    setLoadingAircraft(true);
    try {
      setAircraftOptions(await fetchGatewayAircraftOptions());
    } catch {
      setAircraftOptions([]);
    } finally {
      setLoadingAircraft(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !entry) return;
    setError('');
    setAirlineName(entry.airlineName);
    setValidFrom(entry.validFrom.slice(0, 10));
    setValidTo(entry.validTo.slice(0, 10));
    setRemarks(entry.remarks ?? '');
    setAircraftType(entry.aircraftType);
    setCategory(entry.category);
    setFlightOperation(entry.flightOperation === 'additional' ? 'additional' : 'scheduled');
    setPrice(entry.price != null ? String(entry.price) : '');
    setIncrementalOn(entry.incrementalFlightsActive === true);
    setIncrementalPrice(entry.incrementalPrice != null ? String(entry.incrementalPrice) : '');
    const savedConditions = entry.conditionalRates ?? [];
    setConditionalOn(savedConditions.length > 0);
    setConditions(
      savedConditions.length > 0
        ? savedConditions.map((row) => ({
            terminal: row.terminal === 'T1' || row.terminal === 'T2' ? row.terminal : '',
            category: row.category === 'Int' ? 'Int' : 'Dom',
            fromCount: String(row.fromCount),
            toCount: row.toCount == null ? '' : String(row.toCount),
            price: String(row.price),
          }))
        : [emptyCondition()],
    );
    const scope =
      entry.aircraftScope === 'multiple' || entry.aircraftScope === 'contract'
        ? entry.aircraftScope
        : 'single';
    setAircraftScope(scope);
    setSelectedAircraft(
      entry.aircraftTypes && entry.aircraftTypes.length > 0
        ? entry.aircraftTypes
        : entry.aircraftType && entry.aircraftType !== 'Contract aircraft'
          ? [entry.aircraftType]
          : [],
    );
    setContractAircraft([]);
    void api
      .listContracts(entry.customerCode)
      .then((res) => {
        const rows = (res as { data?: Array<{ aircraftTypes?: string[] }> }).data ?? [];
        const types = new Set<string>();
        for (const contract of rows) {
          for (const type of contract.aircraftTypes ?? []) {
            const name = type.trim();
            if (name) types.add(name);
          }
        }
        setContractAircraft([...types].sort((a, b) => a.localeCompare(b)));
      })
      .catch(() => setContractAircraft([]));
    void loadAircraftOptions();
  }, [entry, loadAircraftOptions, open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entry) return;

    if (!airlineName.trim() || !validFrom || !validTo || !category) {
      setError('Fill airline name, validity dates, and category.');
      return;
    }
    if (!conditionalOn && !aircraftType.trim()) {
      setError('Choose an aircraft type.');
      return;
    }
    if (conditionalOn && aircraftScope === 'single' && !aircraftType.trim()) {
      setError('Choose an aircraft type.');
      return;
    }
    if (conditionalOn && aircraftScope === 'multiple' && selectedAircraft.length === 0) {
      setError('Choose at least one aircraft, or use the aircraft on the contract.');
      return;
    }
    if (isBhs && !conditionalOn) {
      const parsed = parsePrice(price);
      if (parsed == null || parsed < 0) {
        setError('Enter a valid price for this BHS entry.');
        return;
      }
    }

    setSaving(true);
    setError('');
    try {
      const body: Record<string, unknown> = {
        airlineName: airlineName.trim(),
        validFrom,
        validTo,
        remarks: remarks.trim() || undefined,
        aircraftType:
          conditionalOn && aircraftScope === 'contract'
            ? 'Contract aircraft'
            : conditionalOn && aircraftScope === 'multiple'
              ? selectedAircraft.join('/')
              : aircraftType.trim().toUpperCase(),
        category,
      };
      if (isBhs) {
        if (!conditionalOn) body.price = parsePrice(price);
        body.flightOperation = flightOperation;
        body.incrementalFlightsActive = incrementalOn;
        if (incrementalOn) {
          const incremental = parsePrice(incrementalPrice);
          if (incremental == null || incremental <= 0) {
            setError('Enter an incremental price greater than zero, or turn incremental flights off.');
            setSaving(false);
            return;
          }
          body.incrementalPrice = incremental;
        }
        if (conditionalOn) {
          if (conditions.length === 0) {
            setError('Add at least one conditional rate, or turn Add conditional rates off.');
            setSaving(false);
            return;
          }
          const parsedConditions = [];
          for (const row of conditions) {
            const fromCount = Number(row.fromCount);
            const rowPrice = parsePrice(row.price);
            const toCount = row.toCount.trim() ? Number(row.toCount) : null;
            if (!Number.isInteger(fromCount) || fromCount < 1 || rowPrice == null || rowPrice < 0) {
              setError('Each conditional rate needs a flight count from 1 and a price.');
              setSaving(false);
              return;
            }
            if (toCount != null && (!Number.isInteger(toCount) || toCount < fromCount)) {
              setError('The “to” flight count must be at least the “from” count, or left blank for and above.');
              setSaving(false);
              return;
            }
            parsedConditions.push({
              terminal: row.terminal,
              category: row.category,
              fromCount,
              ...(toCount != null ? { toCount } : {}),
              price: rowPrice,
            });
          }
          body.conditionalRates = parsedConditions;
          body.aircraftScope = aircraftScope;
          if (aircraftScope === 'multiple') body.aircraftTypes = selectedAircraft;
        } else if ((entry.conditionalRates ?? []).length > 0) {
          body.conditionalRates = [];
          body.aircraftScope = 'single';
        }
      }
      await api.updatePriceCardAirline(entry._id, body);
      onSuccess(`Updated ${entry.customerCode} · ${aircraftType.trim().toUpperCase()}.`);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update airline entry');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className={`max-h-[90vh] w-[calc(100vw-2rem)] overflow-y-auto border-[color:var(--billing-border)] bg-[color:var(--billing-surface)] text-[color:var(--billing-text)] ${conditionalOn ? 'max-w-3xl' : 'max-w-lg'}`}>
        <DialogHeader>
          <DialogTitle>Edit airline entry</DialogTitle>
          <DialogDescription>
            {entry
              ? `${entry.handlingType} · ${entry.customerCode} — update aircraft type and other fields for this row.`
              : 'Update airline entry details.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          {error ? (
            <div className={billingUi.alertDanger}>
              {error}
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <FieldGroup label="Customer code" htmlFor="editCustomerCode">
              <p
                id="editCustomerCode"
                className="rounded-[var(--billing-radius)] border border-[color:var(--billing-border)] bg-[color:var(--billing-surface-muted)] px-3 py-2 text-sm font-medium text-[color:var(--billing-heading)]"
              >
                {entry?.customerCode ?? '—'}
              </p>
            </FieldGroup>
            <FieldGroup label="Handling type" htmlFor="editHandlingType">
              <p
                id="editHandlingType"
                className="rounded-[var(--billing-radius)] border border-[color:var(--billing-border)] bg-[color:var(--billing-surface-muted)] px-3 py-2 text-sm font-medium text-[color:var(--billing-heading)]"
              >
                {entry?.handlingType ?? '—'}
              </p>
            </FieldGroup>
          </div>

          <FieldGroup label="Airline name" htmlFor="editAirlineName">
            <TextInput
              id="editAirlineName"
              value={airlineName}
              onChange={setAirlineName}
              required
            />
          </FieldGroup>

          <div className="grid gap-4 sm:grid-cols-2">
            <FieldGroup label="Valid from" htmlFor="editValidFrom">
              <ContractSystemDate
                id="editValidFrom"
                value={validFrom}
                onChange={setValidFrom}
              />
            </FieldGroup>
            <FieldGroup label="Valid to" htmlFor="editValidTo">
              <ContractSystemDate
                id="editValidTo"
                value={validTo}
                onChange={setValidTo}
                minDate={validFrom ? new Date(`${validFrom}T00:00:00`) : undefined}
              />
            </FieldGroup>
          </div>

          <FieldGroup label="Remarks" htmlFor="editRemarks">
            <TextInput
              id="editRemarks"
              value={remarks}
              onChange={setRemarks}
              placeholder="Optional"
            />
          </FieldGroup>

          {!(conditionalOn && aircraftScope === 'contract') ? (
            <SearchableCombobox
              fieldLabel={conditionalOn && aircraftScope === 'multiple' ? 'Add aircraft' : 'Aircraft type'}
              value={conditionalOn && aircraftScope === 'multiple' ? '' : aircraftType}
              onChange={(next) => {
                if (!(conditionalOn && aircraftScope === 'multiple')) setAircraftType(next.toUpperCase());
              }}
              onPickOption={(option) => {
                const name = option.label.toUpperCase();
                if (conditionalOn && aircraftScope === 'multiple') {
                  setSelectedAircraft((current) => (current.includes(name) ? current : [...current, name]));
                  return;
                }
                setAircraftType(name);
              }}
              options={aircraftOptions}
              loading={loadingAircraft}
              placeholder="Search aircraft…"
              onRequestOptions={() => void loadAircraftOptions()}
              maxVisibleOptions={1000}
              listPanelClassName="absolute left-0 right-0 top-full z-[200] mt-1 max-h-[11.5rem] overflow-y-auto rounded-[var(--billing-radius)] border border-[color:var(--billing-border)] bg-[color:var(--billing-surface)] py-1 shadow-[var(--billing-shadow-sm)]"
            />
          ) : null}

          {isBhs && !conditionalOn ? (
            <FieldGroup label={`Price (${priceCurrency})`} htmlFor="editPrice">
              <TextInput
                id="editPrice"
                type="number"
                value={price}
                onChange={setPrice}
                placeholder="0.00"
                required
              />
            </FieldGroup>
          ) : null}

          <FieldGroup label="Category" htmlFor="editCategory">
            <select
              id="editCategory"
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as BillingPriceCardAirline['category'])
              }
              className={billingUi.select}
            >
              {PRICE_CARD_AIRLINE_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {formatPriceCardAirlineCategory(value)}
                </option>
              ))}
              {category === 'Ta' ? (
                <option value="Ta">{formatPriceCardAirlineCategory('Ta')}</option>
              ) : null}
            </select>
          </FieldGroup>

          {isBhs ? (
            <FieldGroup label="Flight" htmlFor="editFlightOperation" hint="Scheduled is the default. Additional uses this BHS package for additional flights of this aircraft.">
              <select
                id="editFlightOperation"
                value={flightOperation}
                onChange={(e) =>
                  setFlightOperation(e.target.value === 'additional' ? 'additional' : 'scheduled')
                }
                className={billingUi.select}
              >
                <option value="scheduled">Scheduled</option>
                <option value="additional">Additional</option>
              </select>
            </FieldGroup>
          ) : null}

          {isBhs ? (
            <div className={billingUi.cardMuted + ' p-3'}>
              <label className="flex items-start gap-2 text-sm text-[color:var(--billing-text)]">
                <input
                  type="checkbox"
                  className={billingUi.checkbox + ' mt-0.5'}
                  checked={conditionalOn}
                  onChange={(e) => {
                    const on = e.target.checked;
                    setConditionalOn(on);
                    if (on && conditions.length === 0) setConditions([emptyCondition()]);
                  }}
                />
                <span>
                  <span className="font-medium text-[color:var(--billing-heading)]">Add conditional rates</span>
                  <span className={'mt-0.5 block ' + billingUi.hint}>
                    These prices are the only ones used for the chosen aircraft. The single price field is hidden while this is on.
                  </span>
                </span>
              </label>
              {conditionalOn ? (
                <fieldset className="mt-3 grid gap-2">
                  <legend className={billingUi.label}>Apply these rates to</legend>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {(
                      [
                        ['single', 'One aircraft'],
                        ['multiple', 'Several aircraft'],
                        ['contract', 'Aircraft on the contract'],
                      ] as const
                    ).map(([value, label]) => (
                      <label
                        key={value}
                        className={`flex cursor-pointer items-center gap-2 rounded-[var(--billing-radius)] border bg-[color:var(--billing-surface)] px-3 py-2 text-sm ${
                          aircraftScope === value
                            ? 'border-[color:var(--billing-primary)] ring-1 ring-[color:var(--billing-primary)]'
                            : 'border-[color:var(--billing-border)]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="aircraftScope"
                          className={billingUi.checkbox}
                          checked={aircraftScope === value}
                          onChange={() => setAircraftScope(value)}
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  {aircraftScope === 'multiple' && selectedAircraft.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {selectedAircraft.map((type) => (
                        <button
                          key={type}
                          type="button"
                          className={billingUi.btnSecondary + ' px-2 py-1 text-xs'}
                          onClick={() =>
                            setSelectedAircraft((current) => current.filter((item) => item !== type))
                          }
                        >
                          {type} ×
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {aircraftScope === 'contract' ? (
                    <p className={billingUi.hint}>
                      {contractAircraft.length > 0
                        ? `Contract aircraft: ${contractAircraft.join(', ')}`
                        : 'No aircraft are listed on this airline’s contract yet.'}
                    </p>
                  ) : null}
                </fieldset>
              ) : null}
              {conditionalOn ? (
                <div className="mt-3 space-y-2">
                  {conditions.map((row, index) => (
                    <div key={index} className="grid grid-cols-2 gap-2 rounded-[var(--billing-radius)] border border-[color:var(--billing-border)] bg-[color:var(--billing-surface)] p-2 sm:grid-cols-6">
                      <label className={billingUi.hint}>
                        Terminal
                        <select
                          value={row.terminal}
                          onChange={(e) =>
                            setConditions((current) =>
                              current.map((item, itemIndex) =>
                                itemIndex === index
                                  ? { ...item, terminal: e.target.value as ConditionalRateDraft['terminal'] }
                                  : item,
                              ),
                            )
                          }
                          className={billingUi.select + ' mt-1'}
                        >
                          <option value="T1">T1</option>
                          <option value="T2">T2</option>
                          <option value="">Any</option>
                        </select>
                      </label>
                      <label className={billingUi.hint}>
                        Category
                        <select
                          value={row.category}
                          onChange={(e) =>
                            setConditions((current) =>
                              current.map((item, itemIndex) =>
                                itemIndex === index
                                  ? { ...item, category: e.target.value === 'Int' ? 'Int' : 'Dom' }
                                  : item,
                              ),
                            )
                          }
                          className={billingUi.select + ' mt-1'}
                        >
                          <option value="Dom">Domestic</option>
                          <option value="Int">International</option>
                        </select>
                      </label>
                      <label className={billingUi.hint}>
                        Flights from
                        <input
                          type="number"
                          min={1}
                          value={row.fromCount}
                          onChange={(e) =>
                            setConditions((current) =>
                              current.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, fromCount: e.target.value } : item,
                              ),
                            )
                          }
                          className={billingUi.input + ' mt-1'}
                        />
                      </label>
                      <label className={billingUi.hint}>
                        Flights to
                        <input
                          type="number"
                          min={1}
                          value={row.toCount}
                          placeholder="and above"
                          onChange={(e) =>
                            setConditions((current) =>
                              current.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, toCount: e.target.value } : item,
                              ),
                            )
                          }
                          className={billingUi.input + ' mt-1'}
                        />
                      </label>
                      <label className={billingUi.hint}>
                        Price
                        <input
                          type="number"
                          min={0}
                          value={row.price}
                          onChange={(e) =>
                            setConditions((current) =>
                              current.map((item, itemIndex) =>
                                itemIndex === index ? { ...item, price: e.target.value } : item,
                              ),
                            )
                          }
                          className={billingUi.input + ' mt-1'}
                        />
                      </label>
                      <div className="flex items-end">
                        <button
                          type="button"
                          className={billingUi.btnDangerOutline + ' w-full px-2 py-1.5 text-xs'}
                          onClick={() =>
                            setConditions((current) => current.filter((_, itemIndex) => itemIndex !== index))
                          }
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    className={billingUi.btnOutline + ' px-3 py-1.5 text-xs'}
                    onClick={() => setConditions((current) => [...current, emptyCondition()])}
                  >
                    Add condition
                  </button>
                  <p className={billingUi.hint}>
                    Example: Domestic, terminal T1, flights 501 to 600, price 24834.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {isBhs ? (
            <div className={billingUi.cardMuted + ' p-3'}>
              <label className="flex items-start gap-2 text-sm text-[color:var(--billing-text)]">
                <input
                  type="checkbox"
                  className={billingUi.checkbox + ' mt-0.5'}
                  checked={incrementalOn}
                  onChange={(e) => setIncrementalOn(e.target.checked)}
                />
                <span>
                  <span className="font-medium text-[color:var(--billing-heading)]">Incremental flights</span>
                  <span className={'mt-0.5 block ' + billingUi.hint}>
                    Turn on when a later flight of this airline and aircraft on the same day should use a different rate. The first flight that day keeps the package price. Regenerate invoice applies it.
                  </span>
                </span>
              </label>
              {incrementalOn ? (
                <div className="mt-3">
                  <FieldGroup
                    label="Incremental price"
                    htmlFor="editIncrementalPrice"
                    hint="Charged on the second and later flights of this aircraft on the same calendar day."
                  >
                    <TextInput
                      id="editIncrementalPrice"
                      type="number"
                      value={incrementalPrice}
                      onChange={setIncrementalPrice}
                      placeholder="0.00"
                      required
                    />
                  </FieldGroup>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={saving}
              className={billingUi.btnSecondary}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !entry}
              className={billingUi.btnPrimary}
            >
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
