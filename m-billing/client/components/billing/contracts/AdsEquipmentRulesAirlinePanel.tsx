'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import { ContractAdsEquipmentRulesEditor } from './ContractAdsEquipmentRulesEditor';
import { prepareAdsEquipmentRulesForEditor } from './adsEquipmentRulesEditorState';
import { contractUi } from './ContractUi';
import { sanitizeContractAircraftTypes } from './sanitizeContractAircraftTypes';
import type { EquipmentMasterRecord } from '@/lib/billing-api';
import type { BillingApi } from '@/lib/billing-api';
import type {
  BillingContract,
  BillingContractAdsEquipmentRule,
  BillingCustomer,
  BillingExchangeRate,
  BillingServiceCatalogItem,
} from '@/lib/billing-shared/types';
import {
  buildAdsEquipmentRulesPayload,
  defaultAdsRuleAirline,
  listStationAdsRuleAirlines,
  pickAdsRuleContract,
  type AdsRuleAirlineOption,
} from '@/lib/billing-shared/ads-equipment-rules-payload';
import { formatBillingDateRange } from '@/lib/billing-shared/billing-date-format';
import { isOpenEndedBillingDate } from '@/lib/billing-shared/enums';
import { resolveRateToInr } from '@/lib/billing-shared/currency-convert';

type Props = {
  api: BillingApi;
  customers: BillingCustomer[];
  contracts: BillingContract[];
  services: BillingServiceCatalogItem[];
  initialCustomerCode?: string | null;
  refsLoading?: boolean;
  onBack: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
  onSuccess: (message: string) => void;
};

function RulesInfoButton() {
  return (
    <span className="group relative inline-flex shrink-0">
      <button
        type="button"
        aria-label="About ADS equipment rules"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[color:var(--billing-primary)] bg-[color:var(--billing-primary)] text-sm font-bold italic text-[color:var(--billing-accent)] shadow-sm"
      >
        i
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute right-0 top-full z-[400] mt-2 w-80 rounded-xl border border-[color:var(--billing-border)] bg-white p-3 text-left text-xs leading-5 text-[color:var(--billing-text-secondary)] opacity-0 shadow-xl transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      >
        <span className="mb-1 block font-bold text-[color:var(--billing-primary)]">
          How these rules are used
        </span>
        Saving writes this list onto the airline’s agreement. Generating an invoice and Regenerate
        invoice both read it. <strong className="text-[color:var(--billing-heading)]">FOC</strong> is
        how many are free on each flight. <strong className="text-[color:var(--billing-heading)]">Always bill</strong> charges
        every use. The aircraft names are the types on the agreement.
      </span>
    </span>
  );
}

function agreementLabel(contract: BillingContract) {
  const status =
    contract.status === 'active' ? 'Active' : contract.status === 'draft' ? 'Draft' : 'Expired';
  const range = formatBillingDateRange(contract.priceValidFrom, contract.priceValidTo, {
    openEndedTo: isOpenEndedBillingDate(contract.priceValidTo),
  });
  return `${contract.contractNumber} · ${range} · ${status}`;
}

function rulesSignature(
  contract: BillingContract,
  rules: BillingContractAdsEquipmentRule[],
  billBmeEquipment: boolean,
  chargeUnlistedAdsAtTariff: boolean,
  aircraftTypes: string[],
) {
  return JSON.stringify({
    billBmeEquipment,
    chargeUnlistedAdsAtTariff,
    rules: buildAdsEquipmentRulesPayload({
      rules,
      validFrom: contract.priceValidFrom,
      validTo: contract.priceValidTo,
      contractAircraftTypes: aircraftTypes,
      contractCategory: contract.category,
    }),
  });
}

function AirlineMenu({
  airlines,
  value,
  disabled,
  onChange,
}: {
  airlines: AdsRuleAirlineOption[];
  value: string;
  disabled?: boolean;
  onChange: (customerCode: string) => void;
}) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const selected = airlines.find((row) => row.customerCode === value);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return airlines;
    return airlines.filter((row) => {
      const haystack = `${row.name} ${row.customerCode}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [airlines, query]);

  useEffect(() => {
    if (!open) return;
    setHighlight(0);
    const frame = window.requestAnimationFrame(() => searchRef.current?.focus());
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = (customerCode: string) => {
    onChange(customerCode);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={rootRef} className="relative w-64">
      <button
        type="button"
        disabled={disabled || airlines.length === 0}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 text-left shadow-xs hover:border-[color:var(--billing-border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--billing-accent)]/40 disabled:opacity-60"
      >
        <span className="min-w-0">
          <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
            Airline
          </span>
          <span className="block truncate text-sm font-bold text-[color:var(--billing-primary)]">
            {selected ? `${selected.name} · ${selected.customerCode}` : 'Choose an airline'}
          </span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
      </button>
      {open ? (
        <div className="absolute right-0 top-full z-[300] mt-1 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setHighlight((index) => Math.min(index + 1, Math.max(filtered.length - 1, 0)));
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  setHighlight((index) => Math.max(index - 1, 0));
                } else if (event.key === 'Enter' && filtered[highlight]) {
                  event.preventDefault();
                  choose(filtered[highlight].customerCode);
                }
              }}
              placeholder="Filter by airline name or code"
              aria-label="Filter airlines"
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
            />
          </div>
          <ul id={listId} role="listbox" aria-label="Airlines" className="max-h-72 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-sm text-slate-500">No airline matches that filter.</li>
            ) : (
              filtered.map((row, index) => {
                const active = row.customerCode === value;
                return (
                  <li key={row.customerCode} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setHighlight(index)}
                      onClick={() => choose(row.customerCode)}
                      className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${
                        index === highlight ? 'bg-[color:var(--billing-primary-soft)]' : ''
                      } ${active ? 'font-semibold text-[color:var(--billing-primary)]' : 'text-slate-800'}`}
                    >
                      <span className="truncate">{row.name}</span>
                      <span className="shrink-0 text-xs font-semibold text-slate-500">{row.customerCode}</span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function AdsEquipmentRulesAirlinePanel({
  api,
  customers,
  contracts,
  services,
  initialCustomerCode,
  refsLoading = false,
  onBack,
  onSaved,
  onError,
  onSuccess,
}: Props) {
  const airlines = useMemo(
    () => listStationAdsRuleAirlines({ customers, contracts }),
    [contracts, customers],
  );
  const [airlineCode, setAirlineCode] = useState(() => {
    const preferred = String(initialCustomerCode ?? '').trim().toUpperCase();
    if (preferred && airlines.some((row) => row.customerCode === preferred)) return preferred;
    return defaultAdsRuleAirline(airlines, contracts);
  });
  const [contractId, setContractId] = useState(() =>
    airlineCode ? pickAdsRuleContract(airlineCode, contracts)?._id ?? '' : '',
  );
  const [rules, setRules] = useState<BillingContractAdsEquipmentRule[]>([]);
  const [billBmeEquipment, setBillBmeEquipment] = useState(false);
  const [chargeUnlistedAdsAtTariff, setChargeUnlistedAdsAtTariff] = useState(false);
  const [baseline, setBaseline] = useState('');
  const [equipmentMaster, setEquipmentMaster] = useState<EquipmentMasterRecord[]>([]);
  const [rateToInr, setRateToInr] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [tableHeight, setTableHeight] = useState<number | null>(null);
  const tableCardRef = useRef<HTMLDivElement>(null);
  const loadedFor = useRef('');

  useEffect(() => {
    if (airlines.length === 0) {
      setAirlineCode('');
      return;
    }
    setAirlineCode((current) => {
      if (current && airlines.some((row) => row.customerCode === current)) return current;
      const preferred = String(initialCustomerCode ?? '').trim().toUpperCase();
      if (preferred && airlines.some((row) => row.customerCode === preferred)) return preferred;
      return defaultAdsRuleAirline(airlines, contracts);
    });
  }, [airlines, contracts, initialCustomerCode]);

  useEffect(() => {
    if (!airlineCode) {
      setContractId('');
      return;
    }
    setContractId((current) => {
      const stillThere = contracts.some(
        (row) => row._id === current && row.customerCode.trim().toUpperCase() === airlineCode,
      );
      if (stillThere) return current;
      return pickAdsRuleContract(airlineCode, contracts)?._id ?? '';
    });
  }, [airlineCode, contracts]);

  const contract = contracts.find((row) => row._id === contractId);
  const airlineContracts = useMemo(() => {
    if (!airlineCode) return [];
    const key = airlineCode.trim().toUpperCase();
    return contracts
      .filter((row) => row.customerCode.trim().toUpperCase() === key)
      .sort((a, b) => {
        const rank = (status: string) => (status === 'active' ? 0 : status === 'draft' ? 1 : 2);
        const byStatus = rank(a.status) - rank(b.status);
        if (byStatus !== 0) return byStatus;
        return new Date(b.priceValidFrom).getTime() - new Date(a.priceValidFrom).getTime();
      });
  }, [airlineCode, contracts]);
  const aircraftTypes = useMemo(
    () => sanitizeContractAircraftTypes(contract?.aircraftTypes ?? []),
    [contract],
  );
  const signature = contract
    ? rulesSignature(contract, rules, billBmeEquipment, chargeUnlistedAdsAtTariff, aircraftTypes)
    : '';
  const hydrated = Boolean(contract) && loadedFor.current === contract._id;
  const dirty = hydrated && signature !== baseline;
  const airlineName =
    airlines.find((row) => row.customerCode === airlineCode)?.name || airlineCode;

  const applyContract = (next: BillingContract) => {
    const nextRules = prepareAdsEquipmentRulesForEditor(next);
    const nextBme = next.billBmeEquipment === true;
    const nextTariff = next.chargeUnlistedAdsAtTariff === true;
    const nextAircraft = sanitizeContractAircraftTypes(next.aircraftTypes ?? []);
    setRules(nextRules);
    setBillBmeEquipment(nextBme);
    setChargeUnlistedAdsAtTariff(nextTariff);
    setBaseline(rulesSignature(next, nextRules, nextBme, nextTariff, nextAircraft));
    loadedFor.current = next._id;
  };

  useEffect(() => {
    if (!contract || loadedFor.current === contract._id) return;
    applyContract(contract);
  }, [contract]);

  useEffect(() => {
    let cancelled = false;
    void api
      .listEquipmentMaster()
      .then((res) => {
        if (!cancelled) setEquipmentMaster(res.data ?? []);
      })
      .catch(() => {
        if (!cancelled) setEquipmentMaster([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    if (!contract) return;
    let cancelled = false;
    const date = contract.priceValidFrom?.slice(0, 10) || new Date().toISOString().slice(0, 10);
    void api
      .getEffectiveExchangeRate({ currencyCode: 'USD', date })
      .then((res) => {
        if (cancelled) return;
        setRateToInr(resolveRateToInr((res.data as BillingExchangeRate | null)?.rateToINR));
      })
      .catch(() => {
        if (!cancelled) setRateToInr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api, contract]);

  useLayoutEffect(() => {
    const card = tableCardRef.current;
    if (!card) return;
    const measure = () => {
      const shell = card.closest('.billing-shell-main');
      const scrolled = shell instanceof HTMLElement ? shell.scrollTop : 0;
      const topAtRest = card.getBoundingClientRect().top + scrolled;
      const next = Math.max(320, Math.round(window.innerHeight - topAtRest - 8));
      setTableHeight((current) => (current === next ? current : next));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [contract?._id, airlines.length, refsLoading]);

  const confirmDiscard = () => {
    if (!dirty) return true;
    return window.confirm('You have unsaved ADS equipment changes. Discard them?');
  };

  const selectAirline = (nextCode: string) => {
    if (nextCode === airlineCode) return;
    if (!confirmDiscard()) return;
    loadedFor.current = '';
    setAirlineCode(nextCode);
    setContractId(pickAdsRuleContract(nextCode, contracts)?._id ?? '');
  };

  const selectContract = (nextId: string) => {
    if (nextId === contractId) return;
    if (!confirmDiscard()) return;
    loadedFor.current = '';
    setContractId(nextId);
  };

  const save = async () => {
    if (!contract || saving) return;
    const payload = buildAdsEquipmentRulesPayload({
      rules,
      validFrom: contract.priceValidFrom,
      validTo: contract.priceValidTo,
      contractAircraftTypes: aircraftTypes,
      contractCategory: contract.category,
    });
    if (payload.some((rule) => rule.aircraftTypes.length === 0)) {
      onError('Select at least one aircraft for each ADS equipment rule.');
      return;
    }
    setSaving(true);
    onError('');
    try {
      const saved = (await api.updateContract(contract._id, {
        adsEquipmentRules: payload,
        adsBillingEnabled: payload.length > 0,
        billBmeEquipment,
        chargeUnlistedAdsAtTariff,
      })) as { data?: BillingContract };
      if (saved.data?._id) applyContract(saved.data);
      else setBaseline(signature);
      onSuccess(`Saved ADS equipment rules for ${airlineName}.`);
      onSaved();
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not save ADS equipment rules.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="flex flex-col gap-2" aria-label="ADS equipment rules">
      <div className="flex shrink-0 flex-nowrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!confirmDiscard()) return;
            onBack();
          }}
          className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden />
          Handling types
        </button>
        {contract && airlineContracts.length <= 1 ? (
          <p className="min-w-0 shrink truncate text-xs text-[color:var(--billing-text-secondary)]">
            <span className="font-bold text-[color:var(--billing-primary)]">{contract.contractNumber}</span>
            {' · '}
            {formatBillingDateRange(contract.priceValidFrom, contract.priceValidTo, {
              openEndedTo: isOpenEndedBillingDate(contract.priceValidTo),
            })}
            {' · '}
            <span
              className={
                contract.status === 'active'
                  ? 'font-bold text-emerald-700'
                  : 'font-bold text-amber-700'
              }
            >
              {contract.status === 'active' ? 'Active' : contract.status === 'draft' ? 'Draft' : 'Expired'}
            </span>
          </p>
        ) : null}
        {airlineContracts.length > 1 ? (
          <label className="min-w-[14rem]">
            <span className="sr-only">Agreement</span>
            <select
              value={contractId}
              disabled={saving}
              onChange={(event) => selectContract(event.target.value)}
              aria-label="Agreement"
              className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-[color:var(--billing-primary)] shadow-xs"
            >
              {airlineContracts.map((row) => (
                <option key={row._id} value={row._id}>
                  {agreementLabel(row)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <div ref={setToolbarHost} className="flex shrink-0 items-center gap-1.5" />
          <AirlineMenu
            airlines={airlines}
            value={airlineCode}
            disabled={saving}
            onChange={selectAirline}
          />
          <RulesInfoButton />
        </div>
      </div>

      {refsLoading && airlines.length === 0 ? (
        <p className="text-sm text-slate-500">Loading airlines for this station…</p>
      ) : airlines.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-8 text-sm text-slate-600">
          No airline at this station has a contract. ADS equipment rules are kept on the contract.
          Add the airline under Contracts, then come back here.
        </div>
      ) : contract ? (
        <>
          <div
            ref={tableCardRef}
            style={tableHeight != null ? { height: tableHeight } : undefined}
            className="flex h-[calc(100dvh-11rem)] min-h-[22rem] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
          >
            <ContractAdsEquipmentRulesEditor
              rules={rules}
              onChange={setRules}
              aircraftTypes={aircraftTypes}
              services={services}
              equipmentMaster={equipmentMaster}
              airlineName={airlineName}
              airlineCode={airlineCode}
              validFrom={contract.priceValidFrom}
              validTo={contract.priceValidTo}
              rateToInr={rateToInr}
              disabled={saving}
              freezeHeader
              toolbarHost={toolbarHost}
            />
          </div>
          <div className="grid shrink-0 gap-2 sm:grid-cols-2">
              <label
                title="Covers Ground Power Unit (BME), Air Conditioner Unit (BME), and Water Cart (BME). Off by default."
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-[color:var(--billing-primary-soft)] px-2.5 py-1.5"
              >
                <input
                  type="checkbox"
                  checked={billBmeEquipment}
                  disabled={saving}
                  onChange={(event) => setBillBmeEquipment(event.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[color:var(--billing-primary)]"
                />
                <span className="text-xs font-bold text-[color:var(--billing-primary)]">
                  Bill BME equipment on ADS
                </span>
              </label>
              <label
                title="Off by default. Turn it on to charge equipment that is not in this table at the station adhoc rate, when a rate with exactly that name exists."
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-[color:var(--billing-primary-soft)] px-2.5 py-1.5"
              >
                <input
                  type="checkbox"
                  checked={chargeUnlistedAdsAtTariff}
                  disabled={saving}
                  onChange={(event) => setChargeUnlistedAdsAtTariff(event.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[color:var(--billing-primary)]"
                />
                <span className="text-xs font-bold text-[color:var(--billing-primary)]">
                  Charge equipment not in this table at the station tariff
                </span>
              </label>
            </div>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              {dirty ? 'You have unsaved changes.' : 'All changes on this airline are saved.'}
            </p>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || !dirty}
              className={contractUi.btnPrimary}
            >
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </>
      ) : (
        <p className="text-sm text-slate-600">This airline has no contract at this station.</p>
      )}
    </section>
  );
}
