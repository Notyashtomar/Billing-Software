'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Download, Plus, Trash2, Upload } from 'lucide-react';
import {
  ADS_EQUIPMENT_RULES_EMPTY_EXPORT_MESSAGE,
  ADS_EQUIPMENT_RULES_INVALID_EXCEL_MESSAGE,
  exportAdsEquipmentRulesExcel,
  parseAdsEquipmentRulesWorkbook,
} from './adsEquipmentRulesExcel';
import type { EquipmentMasterRecord } from '@/lib/billing-api';
import {
  ADS_RULE_CONDITION_OPTIONS,
  buildAdsRuleRemark,
  parseAdsRuleSelection,
  type AdsRuleSelection,
} from '@/lib/billing-shared/ads-rule-condition';
import type {
  BillingContractAdsEquipmentRule,
  BillingServiceCatalogItem,
} from '@/lib/billing-shared/types';
import {
  adsCatalogServiceDisplayName,
  buildAdsContractCatalogOptions,
  inferCatalogMeta,
  resolveAdsContractCatalogValue,
  SERVICE_CATALOG_LABELS,
  type AdsContractCatalogOption,
} from '@/lib/billing-shared/service-catalog-labels';
import {
  inrToUsd,
  resolveRateToInr,
  roundBillingAmount,
  usdToInr,
} from '@/lib/billing-shared/currency-convert';
import {
  adsEquipmentIdentity,
  canonicalizeWchrSServiceCode,
  collapseAdsEquipmentRules,
} from '@/lib/billing-shared/ads-equipment-rules-validity';
import { adsRuleHasFreeAllowance } from '@/lib/billing-shared/ads-equipment-rules-payload';

type Props = {
  rules: BillingContractAdsEquipmentRule[];
  onChange: (rules: BillingContractAdsEquipmentRule[]) => void;
  aircraftTypes: string[];
  services: BillingServiceCatalogItem[];
  equipmentMaster?: EquipmentMasterRecord[];
  validFrom?: string;
  validTo?: string;
  rateToInr?: number | null;
  roeHint?: string;
  disabled?: boolean;
  airlineName?: string;
  airlineCode?: string;
  /** Keep the column titles in place while the equipment rows scroll. */
  freezeHeader?: boolean;
  /** When set, Export, Upload, Add equipment and Cumulative monthly basis render here. */
  toolbarHost?: HTMLElement | null;
};

function emptyRule(aircraftTypes: string[] = []): BillingContractAdsEquipmentRule {
  return {
    serviceCode: '',
    freePerFlight: 0,
    freePerFlightNb: undefined,
    freePerFlightWb: undefined,
    alwaysChargeable: false,
    includedForAds: true,
    unitPriceINR: undefined,
    unitPriceUSD: undefined,
    uom: 'EA',
    aircraftTypes: [...aircraftTypes],
    effectiveMonth: undefined,
  };
}

function focMenuLabel(rule: BillingContractAdsEquipmentRule): string {
  if (
    isWheelchairAdsService(rule.serviceCode) &&
    (rule.freePerFlightNb != null || rule.freePerFlightWb != null)
  ) {
    const nb = rule.freePerFlightNb ?? rule.freePerFlight ?? 0;
    const wb = rule.freePerFlightWb ?? rule.freePerFlight ?? 0;
    if (nb === wb) return `FOC ${nb}`;
    return `NB ${nb} / WB ${wb}`;
  }
  return `FOC ${rule.freePerFlight ?? 0}`;
}

/** Separate WCHC does not share a free count with a separate WCHR/S row. */
export function wheelchairFocGroup(
  code: string | undefined | null,
): 'combined' | 'wchc' | 'wchr-s' | '' {
  if (!isWheelchairAdsService(code)) return '';
  const raw = String(code ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const compact = raw.replace(/\s+/g, '');
  const hasC = compact.includes('WCHC') || /\bWHEEL\s*CHAIR\s*C\b/.test(raw);
  const hasRs =
    compact.includes('WCHRS') ||
    compact.includes('WCHR') ||
    compact.includes('WCHS') ||
    /\bWHEEL\s*CHAIR\s*[RS]\b/.test(raw);
  if (hasC && hasRs) return 'combined';
  if (hasC) return 'wchc';
  return 'wchr-s';
}

export function isWheelchairAdsService(code: string | undefined | null): boolean {
  const raw = String(code ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return false;
  const compact = raw.replace(/\s+/g, '');
  if (/\bWCH[RSC]?\b/.test(raw)) return true;
  if (
    compact === 'WCH' ||
    compact.includes('WCHR') ||
    compact.includes('WCHS') ||
    compact.includes('WCHC')
  ) {
    return true;
  }
  return raw.includes('WHEEL CHAIR') || raw.includes('WHEELCHAIR');
}

function parseFreeCount(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.floor(n);
}

function selectedAircraftForUi(
  rule: BillingContractAdsEquipmentRule,
  contractAircraft: string[],
): string[] {
  if (Array.isArray(rule.aircraftTypes)) {
    const picked = rule.aircraftTypes
      .map((a) => String(a ?? '').trim().toUpperCase())
      .filter(Boolean);
    if (picked.length > 0) return picked;
  }
  if (rule.aircraftType?.trim()) {
    return [rule.aircraftType.trim().toUpperCase()];
  }
  return [...contractAircraft];
}

function isAdsCatalogService(service: BillingServiceCatalogItem): boolean {
  return String(service.serviceCode ?? '').trim().length > 0;
}

function adsRuleSelectValue(
  ruleCode: string | undefined | null,
  options: AdsContractCatalogOption[],
): string {
  const resolved = resolveAdsContractCatalogValue(ruleCode, options);
  return options.some((option) => option.value === resolved) ? resolved : '';
}

function adsRuleSortLabel(rule: BillingContractAdsEquipmentRule): string {
  const code = String(rule.serviceCode ?? '').trim();
  if (!code) return '';
  return adsCatalogServiceDisplayName(code) || code;
}

/** Named equipment, manpower, and services A–Z. Blank rows stay at the top until a name is chosen. */
export function sortAdsEquipmentRules(
  rules: BillingContractAdsEquipmentRule[],
): BillingContractAdsEquipmentRule[] {
  return [...rules].sort((a, b) => {
    const aBlank = !String(a.serviceCode ?? '').trim();
    const bBlank = !String(b.serviceCode ?? '').trim();
    if (aBlank !== bBlank) return aBlank ? -1 : 1;
    return adsRuleSortLabel(a).localeCompare(adsRuleSortLabel(b), undefined, {
      sensitivity: 'base',
      numeric: true,
    });
  });
}

function aircraftSummary(selected: string[], all: string[]): string {
  if (all.length === 0) return 'Select aircraft';
  if (selected.length === 0) return 'Select aircraft';
  if (selected.length === all.length && all.every((ac) => selected.includes(ac))) {
    return `All (${all.length})`;
  }
  if (selected.length <= 2) return selected.join(', ');
  return `${selected.slice(0, 2).join(', ')} +${selected.length - 2}`;
}

function CompactAircraftDropdown({
  aircraftTypes,
  selected,
  disabled,
  labelledBy,
  onChange,
}: {
  aircraftTypes: string[];
  selected: string[];
  disabled?: boolean;
  labelledBy: string;
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Detect whether to open upward (not enough space below) — runs synchronously after DOM paint
  useLayoutEffect(() => {
    if (!open || !wrapperRef.current) return;
    const rect = wrapperRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    setOpenUp(spaceBelow < 230 && rect.top > 230);
  }, [open]);

  // Close on outside click — stays inside the Dialog so Radix won't intercept
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (wrapperRef.current?.contains(event.target as Node)) return;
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
  }, [open]);

  const selectedSet = useMemo(
    () => new Set(selected.map((s) => String(s ?? '').trim().toUpperCase()).filter(Boolean)),
    [selected],
  );

  const displayTypes = useMemo(() => {
    const map = new Map<string, string>();
    for (const ac of aircraftTypes) {
      if (!ac?.trim()) continue;
      const cleanKey = ac.trim().toUpperCase().replace(/\s*-\s*/g, '-');
      if (!map.has(cleanKey)) map.set(cleanKey, ac.trim());
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b));
  }, [aircraftTypes]);

  const allSelected =
    displayTypes.length > 0 &&
    displayTypes.every((ac) => selectedSet.has(ac.trim().toUpperCase()));

  const toggleType = (ac: string, checking: boolean) => {
    const targetKey = ac.trim().toUpperCase().replace(/\s*-\s*/g, '-');
    const next = checking
      ? [...selected, ac]
      : selected.filter(
          (v) => v.trim().toUpperCase().replace(/\s*-\s*/g, '-') !== targetKey,
        );
    onChange(next);
  };

  return (
    <div ref={wrapperRef} className="relative min-w-0 w-full">
      <button
        type="button"
        disabled={disabled || aircraftTypes.length === 0}
        aria-labelledby={labelledBy}
        aria-expanded={open}
        onClick={() => {
          setOpenUp(false); // reset before layout effect
          setOpen((v) => !v);
        }}
        className="inline-flex h-9 w-full min-w-0 items-center justify-between gap-1 rounded-md border border-gray-300 bg-white px-2 text-left text-sm disabled:opacity-50"
      >
        <span className="truncate">{aircraftSummary(selected, aircraftTypes)}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden />
      </button>

      {open ? (
        <div
          className={[
            'absolute left-0 right-0 z-[200] max-h-56 min-w-0 overflow-y-auto rounded-md border border-gray-200 bg-white p-2 shadow-lg',
            openUp ? 'bottom-full mb-1' : 'top-full mt-1',
          ].join(' ')}
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(allSelected ? [] : [...displayTypes])}
            className="mb-1 flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs font-semibold hover:bg-gray-100 select-none"
          >
            <input
              type="checkbox"
              checked={allSelected}
              readOnly
              className="pointer-events-none h-3.5 w-3.5 rounded border-gray-300"
            />
            <span>All aircraft</span>
          </button>
          {displayTypes.map((ac) => {
            const checked = selectedSet.has(ac.trim().toUpperCase().replace(/\s*-\s*/g, '-'));
            return (
              <button
                key={ac}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggleType(ac, !checked)}
                className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-gray-100 select-none"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  readOnly
                  className="pointer-events-none h-3.5 w-3.5 rounded border-gray-300"
                />
                <span className="font-medium tabular-nums">{ac}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function CumulativeMonthlyBasisMenu({
  rules,
  disabled,
  compact = false,
  onToggle,
}: {
  rules: BillingContractAdsEquipmentRule[];
  disabled?: boolean;
  compact?: boolean;
  onToggle: (serviceCode: string, cumulative: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const eligible = useMemo(
    () =>
      rules.filter(
        (rule) =>
          adsRuleHasFreeAllowance(rule) && String(rule.serviceCode ?? '').trim().length > 0,
      ),
    [rules],
  );
  const selectedCount = eligible.filter((rule) => rule.cumulativeMonthlyBasis).length;

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (wrapperRef.current?.contains(event.target as Node)) return;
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
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((value) => !value)}
        className={
          compact
            ? 'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50'
            : 'inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50'
        }
      >
        Cumulative monthly basis{selectedCount > 0 ? ` (${selectedCount})` : ''}
        <ChevronDown className="h-4 w-4 text-gray-500" aria-hidden />
      </button>
      {open ? (
        <div
          role="listbox"
          aria-label="Cumulative monthly basis"
          aria-multiselectable="true"
          className="absolute right-0 z-[80] mt-1 w-80 rounded-lg border border-gray-200 bg-white p-2 shadow-lg"
        >
          <p className="px-1.5 pb-2 text-xs leading-5 text-gray-600">
            Tick equipment to pool its FOC for the ADS month: free quantity × that airline’s
            flights. Unticked equipment keeps its FOC on each flight. Only equipment with an FOC
            is listed.
          </p>
          {eligible.length === 0 ? (
            <p className="rounded-md bg-gray-50 px-2 py-2 text-xs text-gray-600">
              Enter an FOC on an equipment row to list it here.
            </p>
          ) : (
            eligible.map((rule) => {
              const code = String(rule.serviceCode ?? '').trim();
              const checked = Boolean(rule.cumulativeMonthlyBasis);
              const label = adsCatalogServiceDisplayName(code) || code;
              return (
                <button
                  key={code}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onToggle(code, !checked)}
                  className="flex w-full items-center gap-2 rounded px-1.5 py-1.5 text-left text-sm hover:bg-gray-100"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    readOnly
                    tabIndex={-1}
                    className="pointer-events-none h-3.5 w-3.5 rounded border-gray-300"
                  />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  <span className="shrink-0 text-xs text-gray-500">{focMenuLabel(rule)}</span>
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Special condition for one equipment rule. Saves the exact wording the billing
 * engine reads, so the user picks from a list instead of typing it.
 */
function AdsRuleConditionField({
  rowNumber,
  remarks,
  disabled,
  dense = false,
  onChange,
}: {
  rowNumber: number;
  remarks: string | undefined;
  disabled?: boolean;
  dense?: boolean;
  onChange: (remarks: string | undefined) => void;
}) {
  const selection = parseAdsRuleSelection(remarks);
  // Keeps "A number free each month" ticked while the count is still empty.
  const [pendingMonthly, setPendingMonthly] = useState(false);
  const monthlyOn = selection.monthlyFree != null || pendingMonthly;

  const write = (next: AdsRuleSelection, monthlyPending: boolean) => {
    setPendingMonthly(monthlyPending);
    onChange(buildAdsRuleRemark(next, remarks));
  };

  const toggle = (key: (typeof ADS_RULE_CONDITION_OPTIONS)[number]['key']) => {
    if (key === 'monthlyFree') {
      if (monthlyOn) {
        write({ ...selection, monthlyFree: null }, false);
        return;
      }
      write({ ...selection, monthlyFree: selection.monthlyFree }, true);
      return;
    }
    const next: AdsRuleSelection = { ...selection, [key]: !selection[key] };
    if (key === 'remoteBayFree' && next.remoteBayFree) next.contactBayFree = false;
    if (key === 'contactBayFree' && next.contactBayFree) next.remoteBayFree = false;
    write(next, pendingMonthly);
  };

  return (
    <fieldset
      disabled={disabled}
      className={
        dense
          ? 'mt-1 grid min-w-0 grid-cols-2 gap-x-2 gap-y-0.5 border-0 p-0'
          : 'mt-1.5 min-w-0 space-y-1 border-0 p-0'
      }
      aria-label={`Special conditions row ${rowNumber}`}
    >
      <legend className="sr-only">Special conditions</legend>
      {ADS_RULE_CONDITION_OPTIONS.map((option) => {
        const checked = option.key === 'monthlyFree' ? monthlyOn : Boolean(selection[option.key]);
        return (
          <label
            key={option.key}
            className={
              dense
                ? 'flex min-w-0 items-center gap-1 text-[10px] font-medium leading-3 text-[color:var(--billing-heading)]'
                : 'flex min-w-0 items-center gap-1.5 text-[11px] leading-4 text-gray-700'
            }
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => toggle(option.key)}
              aria-label={`${option.label} row ${rowNumber}`}
              className="h-3 w-3 shrink-0 rounded border-gray-300 text-[color:var(--billing-primary)] focus:ring-[color:var(--billing-accent)]"
            />
            <span className="min-w-0">{option.label}</span>
          </label>
        );
      })}
      {monthlyOn ? (
        <input
          type="number"
          min={1}
          step={1}
          inputMode="numeric"
          value={selection.monthlyFree ?? ''}
          placeholder="Count"
          aria-label={`Free each month row ${rowNumber}`}
          onChange={(event) => {
            const count = Math.floor(Number(event.target.value));
            const monthlyFree = Number.isFinite(count) && count > 0 ? count : null;
            write({ ...selection, monthlyFree }, monthlyFree == null);
          }}
          className={
            dense
              ? 'col-span-2 h-6 w-24 rounded border border-gray-300 px-1.5 text-[10px]'
              : 'h-7 w-full rounded-md border border-gray-300 px-1.5 text-[11px]'
          }
        />
      ) : null}
      {selection.note ? (
        <p className="text-[10px] leading-4 text-gray-500">Note: {selection.note}</p>
      ) : null}
    </fieldset>
  );
}

export function ContractAdsEquipmentRulesEditor({
  rules,
  onChange,
  aircraftTypes,
  services,
  equipmentMaster = [],
  validFrom = '',
  validTo = '',
  rateToInr = null,
  disabled,
  airlineName = '',
  airlineCode = '',
  freezeHeader = false,
  toolbarHost = null,
}: Props) {
  const displayRules = useMemo(
    () => sortAdsEquipmentRules(collapseAdsEquipmentRules(rules)),
    [rules],
  );
  const adsServices = useMemo(() => {
    const sources: Array<{ serviceCode: string; uom?: string; category?: string }> = [];

    for (const service of services) {
      if (service.active === false || !isAdsCatalogService(service)) continue;
      const serviceCode = String(service.serviceCode ?? '').trim();
      if (!serviceCode) continue;
      sources.push({
        serviceCode,
        uom: service.uom,
        category: service.category,
      });
    }

    for (const label of SERVICE_CATALOG_LABELS) {
      const meta = inferCatalogMeta(label);
      sources.push({
        serviceCode: label,
        uom: meta.uom,
        category: meta.category,
      });
    }

    for (const item of equipmentMaster) {
      const description = String(item.description ?? '').trim();
      if (!description) continue;
      const uom = (item.uoms ?? []).find((pair) => pair.uom?.trim())?.uom;
      sources.push({
        serviceCode: description,
        uom,
        category: 'equipment',
      });
    }

    for (const rule of displayRules) {
      const code = String(rule.serviceCode ?? '').trim();
      if (!code) continue;
      sources.push({
        serviceCode: code,
        uom: rule.uom,
        category: 'equipment',
      });
    }

    return buildAdsContractCatalogOptions(sources);
  }, [services, displayRules, equipmentMaster]);

  const uomsForEquipment = (serviceCode: string | undefined) => {
    const names = new Set(
      [serviceCode ?? '', adsCatalogServiceDisplayName(serviceCode ?? '')]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean),
    );
    const identities = new Set(
      [serviceCode ?? '', adsCatalogServiceDisplayName(serviceCode ?? '')]
        .map((value) => adsEquipmentIdentity(value))
        .filter(Boolean),
    );
    const pairs = new Map<string, { uom: string; abbreviation: string }>();
    for (const item of equipmentMaster) {
      const labels = [item.description, item.itemNo].map((value) => String(value ?? '').trim());
      const keys = labels.map((value) => value.toLowerCase()).filter(Boolean);
      const itemIdentities = labels.map((value) => adsEquipmentIdentity(value)).filter(Boolean);
      if (!keys.some((key) => names.has(key)) && !itemIdentities.some((key) => identities.has(key))) {
        continue;
      }
      for (const pair of item.uoms ?? []) {
        const uom = String(pair.uom ?? '').trim();
        if (!uom || pairs.has(uom.toLowerCase())) continue;
        pairs.set(uom.toLowerCase(), {
          uom,
          abbreviation: String(pair.abbreviation ?? '').trim(),
        });
      }
    }
    return [...pairs.values()];
  };

  const uomChoicesForRule = (rule: BillingContractAdsEquipmentRule) => {
    const catalogUoms = uomsForEquipment(rule.serviceCode).map((pair) => pair.uom);
    const current = String(rule.uom ?? '').trim();
    if (current && !catalogUoms.some((uom) => uom.toLowerCase() === current.toLowerCase())) {
      return [current, ...catalogUoms];
    }
    return catalogUoms;
  };

  const [duplicateError, setDuplicateError] = useState('');
  const [excelError, setExcelError] = useState('');
  const [excelBusy, setExcelBusy] = useState<'export' | 'import' | ''>('');
  const excelFileInputRef = useRef<HTMLInputElement>(null);

  const resolvedRate = resolveRateToInr(rateToInr);

  const emitRules = (next: BillingContractAdsEquipmentRule[]) => {
    onChange(
      sortAdsEquipmentRules(
        collapseAdsEquipmentRules(next).map((rule) => ({
          ...rule,
          cumulativeMonthlyBasis: adsRuleHasFreeAllowance(rule)
            ? Boolean(rule.cumulativeMonthlyBasis)
            : false,
        })),
      ),
    );
  };

  const setCumulativeMonthly = (serviceCode: string, cumulative: boolean) => {
    const chairGroup = wheelchairFocGroup(serviceCode);
    if (chairGroup) {
      emitRules(
        displayRules.map((rule) =>
          wheelchairFocGroup(rule.serviceCode) === chairGroup
            ? { ...rule, cumulativeMonthlyBasis: cumulative }
            : rule,
        ),
      );
      return;
    }
    const identity = adsEquipmentIdentity(serviceCode);
    emitRules(
      displayRules.map((rule) =>
        adsEquipmentIdentity(rule.serviceCode) === identity
          ? { ...rule, cumulativeMonthlyBasis: cumulative }
          : rule,
      ),
    );
  };

  const updateRule = (index: number, patch: Partial<BillingContractAdsEquipmentRule>) => {
    emitRules(displayRules.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const updateWheelchairFoc = (
    index: number,
    patch: Partial<BillingContractAdsEquipmentRule>,
  ) => {
    const group = wheelchairFocGroup(displayRules[index]?.serviceCode);
    emitRules(
      displayRules.map((row, rowIndex) =>
        rowIndex === index ||
        (group !== '' && wheelchairFocGroup(row.serviceCode) === group)
          ? { ...row, ...patch }
          : row,
      ),
    );
  };

  const onUnitPriceInrChange = (index: number, raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      updateRule(index, { unitPriceINR: undefined, unitPriceUSD: undefined });
      return;
    }
    const inr = Number(trimmed);
    if (!Number.isFinite(inr)) return;

    const patch: Partial<BillingContractAdsEquipmentRule> = {
      unitPriceINR: roundBillingAmount(inr),
    };
    if (resolvedRate != null) {
      const usd = inrToUsd(inr, resolvedRate);
      if (usd !== '') patch.unitPriceUSD = roundBillingAmount(Number(usd));
    }
    updateRule(index, patch);
  };

  const onUnitPriceUsdChange = (index: number, raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      updateRule(index, { unitPriceUSD: undefined, unitPriceINR: undefined });
      return;
    }
    const usd = Number(trimmed);
    if (!Number.isFinite(usd)) return;

    const patch: Partial<BillingContractAdsEquipmentRule> = {
      unitPriceUSD: roundBillingAmount(usd),
    };
    if (resolvedRate != null) {
      const inr = usdToInr(usd, resolvedRate);
      if (inr !== '') patch.unitPriceINR = roundBillingAmount(Number(inr));
    }
    updateRule(index, patch);
  };

  const removeRule = (index: number) => {
    emitRules(displayRules.filter((_, i) => i !== index));
  };

  const onServiceChange = (index: number, serviceCode: string) => {
    const identity = adsEquipmentIdentity(serviceCode);
    const selected = adsServices.find((s) => s.value === serviceCode);
    const catalogUoms = uomsForEquipment(serviceCode);
    const current = displayRules[index];
    const keptUom = current?.uom?.trim() && current.uom !== 'EA' ? current.uom.trim() : '';
    const matchedKept = catalogUoms.find(
      (pair) => pair.uom === keptUom || pair.uom.toLowerCase() === keptUom.toLowerCase(),
    )?.uom;
    const primaryUom =
      matchedKept || catalogUoms[0]?.uom || selected?.uom?.trim() || keptUom || 'EA';
    const extraUoms = catalogUoms
      .map((pair) => pair.uom)
      .filter((uom) => uom.toLowerCase() !== primaryUom.toLowerCase());
    const nextUoms = [primaryUom, ...extraUoms];
    if (
      identity &&
      displayRules.some((row, rowIndex) => {
        if (rowIndex === index) return false;
        if (adsEquipmentIdentity(row.serviceCode) !== identity) return false;
        const rowUom = String(row.uom ?? '').trim().toUpperCase() || 'EA';
        return nextUoms.some((uom) => (uom.toUpperCase() || 'EA') === rowUom);
      })
    ) {
      const label =
        adsServices.find((service) => service.value === serviceCode)?.label ||
        serviceCode;
      setDuplicateError(`${label} is already in the equipment rules.`);
      return;
    }
    setDuplicateError('');
    const wheelchair = isWheelchairAdsService(serviceCode);
    const chairGroup = wheelchairFocGroup(serviceCode);
    const shared = displayRules.find(
      (row, rowIndex) =>
        rowIndex !== index && wheelchairFocGroup(row.serviceCode) === chairGroup && chairGroup !== '',
    );
    const wheelchairPatch = wheelchair
      ? {
          freePerFlightNb: shared?.freePerFlightNb ?? current?.freePerFlightNb ?? current?.freePerFlight ?? 0,
          freePerFlightWb: shared?.freePerFlightWb ?? current?.freePerFlightWb ?? current?.freePerFlight ?? 0,
          freePerFlight:
            shared?.freePerFlight ??
            current?.freePerFlightNb ??
            current?.freePerFlight ??
            0,
          cumulativeMonthlyBasis: shared?.cumulativeMonthlyBasis ?? current?.cumulativeMonthlyBasis,
        }
      : {
          freePerFlightNb: undefined,
          freePerFlightWb: undefined,
        };
    const primary = {
      ...current,
      serviceCode: canonicalizeWchrSServiceCode(serviceCode) || serviceCode,
      uom: primaryUom,
      ...wheelchairPatch,
    };
    const extras = extraUoms.map((uom) => ({
      ...primary,
      uom,
      unitPriceINR: undefined,
      unitPriceUSD: undefined,
    }));
    emitRules([...displayRules.slice(0, index), primary, ...extras, ...displayRules.slice(index + 1)]);
  };

  const addRule = () => {
    emitRules([emptyRule(aircraftTypes), ...displayRules]);
  };

  const filledRules = displayRules.filter((rule) => String(rule.serviceCode ?? '').trim());

  const onExportExcel = async () => {
    setDuplicateError('');
    if (filledRules.length === 0) {
      setExcelError(ADS_EQUIPMENT_RULES_EMPTY_EXPORT_MESSAGE);
      return;
    }
    setExcelError('');
    setExcelBusy('export');
    try {
      await exportAdsEquipmentRulesExcel({
        rules: filledRules,
        catalogOptions: adsServices.map((service) => ({
          value: service.value,
          label: service.label,
        })),
        airlineName,
        airlineCode,
      });
    } catch (error) {
      setExcelError(
        error instanceof Error ? error.message : ADS_EQUIPMENT_RULES_EMPTY_EXPORT_MESSAGE,
      );
    } finally {
      setExcelBusy('');
    }
  };

  const onImportExcel = async (file: File | undefined) => {
    if (!file) return;
    setDuplicateError('');
    setExcelError('');
    setExcelBusy('import');
    try {
      const imported = await parseAdsEquipmentRulesWorkbook(
        file,
        adsServices.map((service) => ({
          value: service.value,
          label: service.label,
        })),
      );
      const cumulativeByEquipment = new Map(
        displayRules.map((rule) => [
          adsEquipmentIdentity(rule.serviceCode),
          Boolean(rule.cumulativeMonthlyBasis),
        ]),
      );
      emitRules(
        imported.map((rule) => ({
          ...rule,
          cumulativeMonthlyBasis: cumulativeByEquipment.get(adsEquipmentIdentity(rule.serviceCode))
            ? true
            : false,
        })),
      );
    } catch (error) {
      setExcelError(
        error instanceof Error ? error.message : ADS_EQUIPMENT_RULES_INVALID_EXCEL_MESSAGE,
      );
    } finally {
      setExcelBusy('');
      if (excelFileInputRef.current) excelFileInputRef.current.value = '';
    }
  };

  return (
    <div className={freezeHeader ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'min-w-0'}>
      {adsServices.length === 0 ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              No services in the catalog yet. Seed or add them under Service catalog first.
            </p>
          ) : null}

          {!validFrom || !validTo ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Set <strong>Price valid from</strong> and <strong>Price valid to</strong> on the
              General tab so ADS rules cover the full agreement window.
            </p>
          ) : null}

          {freezeHeader && !toolbarHost ? null : toolbarHost
            ? createPortal(
                <div className="flex flex-nowrap items-center gap-1.5">
                  <CumulativeMonthlyBasisMenu
                    rules={displayRules}
                    disabled={disabled}
                    compact
                    onToggle={setCumulativeMonthly}
                  />
                  <button
                    type="button"
                    disabled={disabled || excelBusy !== ''}
                    onClick={() => void onExportExcel()}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden />
                    {excelBusy === 'export' ? 'Exporting…' : 'Export Excel'}
                  </button>
                  <button
                    type="button"
                    disabled={disabled || excelBusy !== ''}
                    onClick={() => excelFileInputRef.current?.click()}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden />
                    {excelBusy === 'import' ? 'Uploading…' : 'Upload Excel'}
                  </button>
                  <button
                    type="button"
                    disabled={disabled || adsServices.length === 0}
                    onClick={addRule}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    Add equipment
                  </button>
                </div>,
                toolbarHost,
              )
            : (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold tracking-tight text-[color:var(--billing-primary)]">
                    Equipment rules
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <CumulativeMonthlyBasisMenu
                      rules={displayRules}
                      disabled={disabled}
                      onToggle={setCumulativeMonthly}
                    />
                    <button
                      type="button"
                      disabled={disabled || excelBusy !== ''}
                      onClick={() => void onExportExcel()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      <Download className="h-4 w-4" aria-hidden />
                      {excelBusy === 'export' ? 'Exporting…' : 'Export Excel'}
                    </button>
                    <button
                      type="button"
                      disabled={disabled || excelBusy !== ''}
                      onClick={() => excelFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      <Upload className="h-4 w-4" aria-hidden />
                      {excelBusy === 'import' ? 'Uploading…' : 'Upload Excel'}
                    </button>
                    <button
                      type="button"
                      disabled={disabled || adsServices.length === 0}
                      onClick={addRule}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" aria-hidden />
                      Add equipment
                    </button>
                  </div>
                </div>
              )}
          <input
            ref={excelFileInputRef}
            type="file"
            accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="sr-only"
            aria-label="Upload ADS equipment rules Excel"
            disabled={disabled}
            onChange={(event) => {
              const file = event.target.files?.[0];
              void onImportExcel(file);
            }}
          />
          {duplicateError ? (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {duplicateError}
            </p>
          ) : null}
          {excelError ? (
            <p
              role="alert"
              className="whitespace-pre-line rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
            >
              {excelError}
            </p>
          ) : null}

          <div
            className={
              freezeHeader
                ? 'min-h-0 w-full flex-1 overflow-auto bg-white'
                : 'w-full overflow-x-auto rounded-lg border border-gray-200 bg-white'
            }
          >
            <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
              <colgroup>
                <col className="w-[32%]" />
                <col className="w-[7%]" />
                <col className="w-[8%]" />
                <col className="w-[14%]" />
                <col className="w-[9%]" />
                <col className="w-[8%]" />
                <col className="w-[18%]" />
                <col className="w-[4%]" />
              </colgroup>
              <thead className="text-left text-[11px] font-bold uppercase tracking-wide text-[color:var(--billing-primary)]">
                <tr>
                  {[
                    'Equipment / service',
                    'FOC',
                    'Always bill',
                    'UOM',
                    'INR',
                    'USD',
                    'Aircraft',
                    '',
                  ].map((label) => (
                    <th
                      key={label || 'remove'}
                      className="sticky top-0 z-20 border-b border-[#d9d3ea] bg-[#F3F0FA] px-2 py-0.5 text-left leading-none shadow-[0_1px_0_#F3F0FA]"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="[&_td]:border-b [&_td]:border-gray-100 [&_td]:bg-white">
                {displayRules.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-2 py-4 text-center text-xs text-gray-500">
                      No equipment rules yet for this validity period.
                    </td>
                  </tr>
                ) : null}
                {displayRules.map((rule, index) => {
                  const wheelchair = isWheelchairAdsService(rule.serviceCode);
                  const freeDisabled = disabled;
                  return (
                    <tr key={`ads-rule-${index}-${rule.serviceCode || 'new'}`}>
                      <td className={freezeHeader ? 'px-2 py-1 align-top' : 'px-2 py-2'}>
                        <select
                          value={adsRuleSelectValue(rule.serviceCode ?? '', adsServices)}
                          disabled={disabled}
                          onChange={(e) => onServiceChange(index, e.target.value)}
                          aria-label={`ADS service row ${index + 1}`}
                          className={
                            freezeHeader
                              ? 'h-7 w-full min-w-0 rounded-md border border-[color:var(--billing-border)] bg-white px-1.5 text-xs font-semibold text-[color:var(--billing-primary)]'
                              : 'h-9 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm'
                          }
                        >
                          <option value="">Select equipment</option>
                          {adsServices.map((service) => (
                            <option key={`${service.label}:${service.value}`} value={service.value}>
                              {service.label}
                            </option>
                          ))}
                        </select>
                        {rule.category === 'Dom' || rule.category === 'Int' ? (
                          <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-[color:var(--billing-secondary)]">
                            {rule.category === 'Dom' ? 'Domestic' : 'International'}
                          </p>
                        ) : null}
                        {String(rule.serviceCode ?? '').trim() ? (
                          <AdsRuleConditionField
                            rowNumber={index + 1}
                            remarks={rule.remarks}
                            disabled={disabled}
                            dense={freezeHeader}
                            onChange={(remarks) => updateRule(index, { remarks })}
                          />
                        ) : null}
                      </td>
                      <td className={freezeHeader ? 'px-2 py-1 align-top' : 'px-2 py-2'}>
                        {wheelchair ? (
                          <div className="flex min-w-0 flex-col gap-1.5">
                            <label className="flex items-center gap-1 text-xs text-gray-600">
                              <span className="w-7 shrink-0 font-semibold text-gray-700">NB</span>
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={rule.freePerFlightNb ?? ''}
                                disabled={freeDisabled}
                                onChange={(e) => {
                                  const freePerFlightNb = parseFreeCount(e.target.value);
                                  updateWheelchairFoc(index, {
                                    freePerFlightNb,
                                    freePerFlight:
                                      freePerFlightNb ?? rule.freePerFlightWb ?? 0,
                                  });
                                }}
                                placeholder="0"
                                aria-label={`NB FOC row ${index + 1}`}
                                className="w-full min-w-0 rounded-md border border-gray-300 px-2 py-1.5 text-sm disabled:bg-gray-100"
                              />
                            </label>
                            <label className="flex items-center gap-1 text-xs text-gray-600">
                              <span className="w-7 shrink-0 font-semibold text-gray-700">WB</span>
                              <input
                                type="number"
                                min={0}
                                step={1}
                                value={rule.freePerFlightWb ?? ''}
                                disabled={freeDisabled}
                                onChange={(e) => {
                                  const freePerFlightWb = parseFreeCount(e.target.value);
                                  updateWheelchairFoc(index, {
                                    freePerFlightWb,
                                    freePerFlight:
                                      rule.freePerFlightNb ?? freePerFlightWb ?? 0,
                                  });
                                }}
                                placeholder="0"
                                aria-label={`WB FOC row ${index + 1}`}
                                className="w-full min-w-0 rounded-md border border-gray-300 px-2 py-1.5 text-sm disabled:bg-gray-100"
                              />
                            </label>
                            {freezeHeader ? null : (
                            <p className="text-[10px] leading-4 text-gray-500">
                              {wheelchairFocGroup(rule.serviceCode) === 'combined'
                                ? 'Shared by WCHR, WCHS and WCHC. Each type keeps its own price.'
                                : wheelchairFocGroup(rule.serviceCode) === 'wchc'
                                  ? 'WCHC keeps its own free count.'
                                  : 'WCHR and WCHS share this free count.'}
                            </p>
                            )}
                          </div>
                        ) : (
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={rule.freePerFlight ?? ''}
                            disabled={freeDisabled}
                            onChange={(e) => {
                              const freePerFlight = parseFreeCount(e.target.value);
                              if (wheelchair) {
                                updateWheelchairFoc(index, { freePerFlight });
                                return;
                              }
                              updateRule(index, { freePerFlight });
                            }}
                            placeholder="0"
                            aria-label={`FOC row ${index + 1}`}
                            className={
                              freezeHeader
                                ? 'h-7 w-full min-w-0 rounded-md border border-gray-300 px-1.5 text-xs font-semibold tabular-nums text-[color:var(--billing-heading)] disabled:bg-gray-100'
                                : 'w-full min-w-0 rounded-md border border-gray-300 px-2 py-1.5 text-sm disabled:bg-gray-100'
                            }
                          />
                        )}
                      </td>
                      <td className={freezeHeader ? 'px-1 py-1 text-center align-top' : 'px-1 py-2 text-center'}>
                        <input
                          type="checkbox"
                          checked={Boolean(rule.alwaysChargeable)}
                          disabled={disabled}
                          onChange={(e) =>
                            updateRule(index, {
                              alwaysChargeable: e.target.checked,
                            })
                          }
                          className="h-4 w-4 rounded border-gray-300 text-[color:var(--billing-accent)] focus:ring-[color:var(--billing-accent)]"
                        />
                      </td>
                      <td className={freezeHeader ? 'px-2 py-1 align-top' : 'px-2 py-2'}>
                        <select
                          value={rule.uom ?? ''}
                          disabled={disabled}
                          onChange={(e) => updateRule(index, { uom: e.target.value || undefined })}
                          className={
                            freezeHeader
                              ? 'h-7 w-full min-w-0 rounded-md border border-gray-300 px-1 text-xs font-semibold text-[color:var(--billing-heading)]'
                              : 'h-9 w-full min-w-0 rounded-md border border-gray-300 px-2 py-1.5 text-sm'
                          }
                        >
                          <option value="">Select UOM</option>
                          {uomChoicesForRule(rule).map((uom) => (
                            <option key={uom} value={uom}>
                              {uom}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={freezeHeader ? 'px-2 py-1 align-top' : 'px-2 py-2'}>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={rule.unitPriceINR ?? ''}
                          disabled={disabled}
                          onChange={(e) => onUnitPriceInrChange(index, e.target.value)}
                          placeholder={resolvedRate != null ? 'INR' : '—'}
                          className={
                            freezeHeader
                              ? 'h-7 w-full min-w-0 rounded-md border border-gray-300 px-1.5 text-xs font-semibold tabular-nums text-[color:var(--billing-heading)] disabled:bg-gray-100'
                              : 'w-full min-w-0 rounded-md border border-gray-300 px-2 py-1.5 text-sm disabled:bg-gray-100'
                          }
                        />
                      </td>
                      <td className={freezeHeader ? 'px-2 py-1 align-top' : 'px-2 py-2'}>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={rule.unitPriceUSD ?? ''}
                          disabled={disabled}
                          onChange={(e) => onUnitPriceUsdChange(index, e.target.value)}
                          placeholder={resolvedRate != null ? 'auto' : '—'}
                          className={
                            freezeHeader
                              ? 'h-7 w-full min-w-0 rounded-md border border-gray-300 px-1.5 text-xs font-semibold tabular-nums text-[color:var(--billing-heading)] disabled:bg-gray-100'
                              : 'w-full min-w-0 rounded-md border border-gray-300 px-2 py-1.5 text-sm disabled:bg-gray-100'
                          }
                        />
                      </td>
                      <td className={freezeHeader ? 'px-2 py-1 align-top' : 'px-2 py-2'}>
                        {aircraftTypes.length === 0 ? (
                          <p className="min-w-0 text-xs font-semibold text-amber-800">
                            Pick aircraft types on the contract first.
                          </p>
                        ) : (
                          <p
                            className={
                              freezeHeader
                                ? 'truncate text-[11px] font-semibold leading-4 text-[color:var(--billing-primary)]'
                                : 'min-w-[8rem] text-xs leading-5 text-gray-700'
                            }
                            title={aircraftTypes.join(', ')}
                          >
                            {aircraftTypes.join(', ')}
                          </p>
                        )}
                      </td>
                      <td className={freezeHeader ? 'px-1 py-1 text-center align-top' : 'px-1 py-2 text-center'}>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => removeRule(index)}
                          className="inline-flex items-center rounded-md p-1.5 text-gray-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                          aria-label={`Remove ADS rule ${index + 1}`}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
    </div>
  );
}
