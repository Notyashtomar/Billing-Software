import { isWheelchairAdsService } from './ContractAdsEquipmentRulesEditor';
import {
  canonicalizeWchrSServiceCode,
  collapseAdsEquipmentRules,
} from '@/lib/billing-shared/ads-equipment-rules-validity';
import { roundBillingAmount } from '@/lib/billing-shared/currency-convert';
import type { BillingContract, BillingContractAdsEquipmentRule } from '@/lib/billing-shared/types';

/** Rules as the contract editor shows them, before the user edits a row. */
export function prepareAdsEquipmentRulesForEditor(
  contract: Pick<BillingContract, 'adsEquipmentRules' | 'aircraftTypes'>,
): BillingContractAdsEquipmentRule[] {
  const fallbackAircraft = (contract.aircraftTypes ?? [])
    .map((aircraft) => String(aircraft ?? '').trim().toUpperCase())
    .filter(Boolean);

  return collapseAdsEquipmentRules(
    (contract.adsEquipmentRules ?? []).map((rule) => {
      const aircraftTypes = (rule.aircraftTypes ?? [])
        .map((aircraft) => String(aircraft ?? '').trim().toUpperCase())
        .filter(Boolean);
      const legacy = rule.aircraftType?.trim().toUpperCase();
      const wheelchair = isWheelchairAdsService(rule.serviceCode);
      return {
        serviceCode: canonicalizeWchrSServiceCode(rule.serviceCode) || rule.serviceCode || '',
        freePerFlight: rule.freePerFlight,
        freePerFlightNb: rule.freePerFlightNb ?? (wheelchair ? rule.freePerFlight : undefined),
        freePerFlightWb: rule.freePerFlightWb ?? (wheelchair ? rule.freePerFlight : undefined),
        alwaysChargeable: Boolean(rule.alwaysChargeable),
        cumulativeMonthlyBasis: Boolean(rule.cumulativeMonthlyBasis),
        includedForAds: rule.includedForAds !== false,
        unitPriceINR:
          rule.unitPriceINR != null && Number.isFinite(Number(rule.unitPriceINR))
            ? roundBillingAmount(Number(rule.unitPriceINR))
            : rule.unitPriceINR,
        unitPriceUSD:
          rule.unitPriceUSD != null && Number.isFinite(Number(rule.unitPriceUSD))
            ? roundBillingAmount(Number(rule.unitPriceUSD))
            : rule.unitPriceUSD,
        uom: rule.uom ?? 'EA',
        aircraftTypes:
          aircraftTypes.length > 0 ? aircraftTypes : legacy ? [legacy] : fallbackAircraft,
        effectiveMonth: undefined,
        category: rule.category,
        remarks: rule.remarks,
      };
    }),
  );
}
