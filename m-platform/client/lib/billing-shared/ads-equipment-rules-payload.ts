import type { BillingContractAdsEquipmentRule } from './types';
import {
  canonicalizeWchrSServiceCode,
  expandAdsEquipmentRulesAcrossValidity,
} from './ads-equipment-rules-validity';
import { roundBillingAmount } from './currency-convert';

/** Equipment with a free quantity can be pooled across the billing month. */
export function adsRuleHasFreeAllowance(rule: {
  freePerFlight?: number;
  freePerFlightNb?: number;
  freePerFlightWb?: number;
  alwaysChargeable?: boolean;
}): boolean {
  if (rule.alwaysChargeable) return false;
  return [rule.freePerFlight, rule.freePerFlightNb, rule.freePerFlightWb].some(
    (value) => Number.isFinite(Number(value)) && Number(value) > 0,
  );
}

export type AdsEquipmentRuleSaveRow = {
  serviceCode: string;
  freePerFlight?: number;
  freePerFlightNb?: number;
  freePerFlightWb?: number;
  alwaysChargeable: boolean;
  cumulativeMonthlyBasis: boolean;
  includedForAds: boolean;
  unitPriceINR?: number;
  unitPriceUSD?: number;
  uom: string;
  aircraftTypes: string[];
  aircraftType?: string;
  effectiveMonth?: undefined;
  category: string;
  remarks?: string;
};

/**
 * Same ADS rule document the contract editor writes. Invoice generation reads
 * these fields from the contract, so both screens must emit this shape.
 */
export function buildAdsEquipmentRulesPayload(input: {
  rules: BillingContractAdsEquipmentRule[];
  validFrom?: string;
  validTo?: string;
  contractAircraftTypes: string[];
  contractCategory?: string;
}): AdsEquipmentRuleSaveRow[] {
  const contractAircraft = input.contractAircraftTypes
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);
  const contractCategory = String(input.contractCategory ?? '').trim();
  return expandAdsEquipmentRulesAcrossValidity(input.rules, input.validFrom, input.validTo)
    .map((rule) => {
      const fromRule = (rule.aircraftTypes ?? [])
        .map((aircraft) => aircraft.trim().toUpperCase())
        .filter(Boolean);
      const selectedAircraft = fromRule.length > 0 ? fromRule : contractAircraft;
      return {
        serviceCode:
          canonicalizeWchrSServiceCode(rule.serviceCode) || String(rule.serviceCode ?? '').trim(),
        freePerFlight: rule.freePerFlight,
        freePerFlightNb: rule.freePerFlightNb,
        freePerFlightWb: rule.freePerFlightWb,
        alwaysChargeable: Boolean(rule.alwaysChargeable),
        cumulativeMonthlyBasis:
          !rule.alwaysChargeable &&
          adsRuleHasFreeAllowance(rule) &&
          Boolean(rule.cumulativeMonthlyBasis),
        includedForAds: rule.includedForAds !== false,
        unitPriceINR:
          rule.unitPriceINR == null ? undefined : roundBillingAmount(Number(rule.unitPriceINR)),
        unitPriceUSD:
          rule.unitPriceUSD == null ? undefined : roundBillingAmount(Number(rule.unitPriceUSD)),
        uom: String(rule.uom ?? '').trim() || 'EA',
        aircraftTypes: selectedAircraft,
        aircraftType: selectedAircraft.length === 1 ? selectedAircraft[0] : undefined,
        effectiveMonth: undefined,
        category: String(rule.category ?? '').trim() || contractCategory,
        remarks: String(rule.remarks ?? '').trim() || undefined,
      };
    })
    .filter((rule) => rule.serviceCode);
}

export type AdsRuleAirlineOption = {
  customerCode: string;
  name: string;
};

/** Airlines at this station that have a contract, A to Z by name. */
export function listStationAdsRuleAirlines(input: {
  customers: Array<{ customerCode?: string | null; name?: string | null }>;
  contracts: Array<{ customerCode?: string | null }>;
}): AdsRuleAirlineOption[] {
  const names = new Map<string, string>();
  for (const customer of input.customers) {
    const code = String(customer.customerCode ?? '').trim().toUpperCase();
    const name = String(customer.name ?? '').trim();
    if (code && name && !names.has(code)) names.set(code, name);
  }

  const byCode = new Map<string, AdsRuleAirlineOption>();
  for (const contract of input.contracts) {
    const code = String(contract.customerCode ?? '').trim().toUpperCase();
    if (!code || byCode.has(code)) continue;
    byCode.set(code, { customerCode: code, name: names.get(code) || code });
  }

  return [...byCode.values()].sort((a, b) => {
    const byName = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    if (byName !== 0) return byName;
    return a.customerCode.localeCompare(b.customerCode);
  });
}

/** First airline in A–Z order that still has an active agreement. */
export function defaultAdsRuleAirline(
  airlines: AdsRuleAirlineOption[],
  contracts: Array<{ customerCode?: string | null; status?: string | null }>,
): string {
  const activeCodes = new Set(
    contracts
      .filter((contract) => String(contract.status ?? '').trim().toLowerCase() === 'active')
      .map((contract) => String(contract.customerCode ?? '').trim().toUpperCase())
      .filter(Boolean),
  );
  const active = airlines.find((row) => activeCodes.has(row.customerCode));
  return active?.customerCode ?? airlines[0]?.customerCode ?? '';
}

type AdsRuleContractPick = {
  customerCode: string;
  status: string;
  priceValidFrom: string;
};

/** Active agreement with the latest start date, then any later agreement. */
export function pickAdsRuleContract<T extends AdsRuleContractPick>(
  customerCode: string,
  contracts: T[],
): T | undefined {
  const key = customerCode.trim().toUpperCase();
  const matches = contracts.filter(
    (contract) => contract.customerCode.trim().toUpperCase() === key,
  );
  const rank = (status: string) => (status === 'active' ? 0 : status === 'draft' ? 1 : 2);
  return matches.sort((a, b) => {
    const byStatus = rank(a.status) - rank(b.status);
    if (byStatus !== 0) return byStatus;
    return new Date(b.priceValidFrom).getTime() - new Date(a.priceValidFrom).getTime();
  })[0];
}
