import { adsEquipmentLabelsMatch } from './ads-equipment-inclusion.util';
import {
  rateCardMatchesFlightAircraft,
  selectSamePriceCardsForListedAircraft,
} from '../utils/aircraft-type-match.util';

export type EquipmentMasterNameRow = {
  itemNo?: string | null;
  description?: string | null;
};

export type AdsEquipmentRateCard = {
  serviceCode?: string | null;
  contractId?: unknown;
  aircraftType?: string | null;
  category?: string | null;
  unitPriceINR?: number | null;
  unitPriceUSD?: number | null;
  currency?: string | null;
  uom?: string | null;
  validFrom?: Date | string | null;
  validTo?: Date | string | null;
  billingScope?: string | null;
};

function compactName(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Code and description from the Equipment Master row this label is. */
export function parentEquipmentNames(
  labels: Array<string | null | undefined>,
  catalog: EquipmentMasterNameRow[],
): string[] {
  const names = new Set<string>();
  const seeds = labels.map((label) => String(label ?? '').trim()).filter(Boolean);
  for (const seed of seeds) names.add(seed);
  if (seeds.length === 0 || catalog.length === 0) return [...names];

  for (const row of catalog) {
    const rowNames = [row.itemNo, row.description]
      .map((value) => String(value ?? '').trim())
      .filter(Boolean);
    const keys = new Set(rowNames.map(compactName));
    const onRow = seeds.some((seed) => keys.has(compactName(seed)));
    if (!onRow) continue;
    for (const name of rowNames) names.add(name);
  }
  return [...names];
}

function priceForCurrency(card: AdsEquipmentRateCard, currency: string): number | null {
  const usd = Number(card.unitPriceUSD);
  const inr = Number(card.unitPriceINR);
  const wanted = currency.trim().toUpperCase() === 'USD' ? usd : inr;
  if (Number.isFinite(wanted) && wanted > 0) return wanted;
  return null;
}

function onDate(card: AdsEquipmentRateCard, billingDate: Date): boolean {
  const from = card.validFrom ? new Date(card.validFrom) : null;
  const to = card.validTo ? new Date(card.validTo) : null;
  if (from && !Number.isNaN(from.getTime()) && from > billingDate) return false;
  if (to && !Number.isNaN(to.getTime()) && to < billingDate) return false;
  return true;
}

/**
 * Contract rate for a flight equipment name. The ADS rule may say "GPU" while
 * the flight says "Ground Power Unit - 140KV"; Equipment Master ties those
 * writings together, and the price is the contract rate card for that parent.
 */
export function pickAdsContractRateCard<T extends AdsEquipmentRateCard>(input: {
  labels: Array<string | null | undefined>;
  aircraftType?: string | null;
  billingDate: Date;
  contractId?: unknown;
  billingCurrency: string;
  catalog: EquipmentMasterNameRow[];
  cards: T[];
  /** Types currently selected on the contract Aircraft tab. */
  contractAircraftTypes?: string[] | null;
}): T | null {
  const names = parentEquipmentNames(input.labels, input.catalog);
  const seeds = input.labels.map((label) => String(label ?? '').trim()).filter(Boolean);
  if (names.length === 0) return null;
  const contractId = String(input.contractId ?? '').trim();
  const aircraftType = String(input.aircraftType ?? '').trim();

  const matches = input.cards.filter((card) => {
    if (priceForCurrency(card, input.billingCurrency) == null) return false;
    if (!onDate(card, input.billingDate)) return false;
    if (contractId && String(card.contractId ?? '') !== contractId) return false;
    const code = String(card.serviceCode ?? '').trim();
    if (!code) return false;
    const sameWriting = seeds.some((seed) => adsEquipmentLabelsMatch(seed, code));
    const sameRow = names.some((name) => compactName(name) === compactName(code));
    if (!sameWriting && !sameRow) return false;
    if (aircraftType && !rateCardMatchesFlightAircraft(card, aircraftType)) return false;
    return true;
  });
  const poolMatches =
    matches.length > 0
      ? matches
      : selectSamePriceCardsForListedAircraft(
          input.cards.filter((card) => {
            if (priceForCurrency(card, input.billingCurrency) == null) return false;
            if (!onDate(card, input.billingDate)) return false;
            if (contractId && String(card.contractId ?? '') !== contractId) return false;
            const code = String(card.serviceCode ?? '').trim();
            if (!code) return false;
            const sameWriting = seeds.some((seed) => adsEquipmentLabelsMatch(seed, code));
            const sameRow = names.some((name) => compactName(name) === compactName(code));
            return sameWriting || sameRow;
          }),
          aircraftType,
          input.contractAircraftTypes,
        );
  if (poolMatches.length === 0) return null;

  const exclusive = poolMatches.filter(
    (card) => String(card.billingScope ?? '').trim().toLowerCase() === 'exclusive',
  );
  const pool = exclusive.length > 0 ? exclusive : poolMatches;
  return pool.sort((left, right) => {
    const leftFrom = left.validFrom ? new Date(left.validFrom).getTime() : 0;
    const rightFrom = right.validFrom ? new Date(right.validFrom).getTime() : 0;
    return rightFrom - leftFrom;
  })[0]!;
}
