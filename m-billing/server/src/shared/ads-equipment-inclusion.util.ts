/**
 * Contract ADS equipment inclusion & pricing — ADS usage/invoicing reads
 * tick-marked contract rules only (not Rate Cards tab ADS cards).
 */

import { sanitizeContractAircraftTypes } from './contract-aircraft-type.util';
import {
  aircraftTokenMatchesFlight,
  normalizeFlightCategory,
} from '../utils/aircraft-type-match.util';
import { resolveAircraftBodyLabel } from '../utils/scheduled-flight-display.util';
import { toBillingTrackableFullName } from 'src/common/billing-trackable-equipment-name';

export type AdsEquipmentInclusionRule = {
  serviceCode?: string;
  includedForAds?: boolean;
  alwaysChargeable?: boolean;
  freePerFlight?: number;
  /** FOC × airline flights in the ADS billing month. */
  cumulativeMonthlyBasis?: boolean;
  /** Wheelchair FOC for narrow-body flights (from advance aircraft body). */
  freePerFlightNb?: number;
  /** Wheelchair FOC for wide-body flights (from advance aircraft body). */
  freePerFlightWb?: number;
  unitPriceINR?: number;
  unitPriceUSD?: number;
  uom?: string;
  aircraftType?: string;
  aircraftTypes?: string[];
  /** Dom or Int when this free allowance applies to one sector only. */
  category?: string;
  effectiveMonth?: string;
  remarks?: string;
  /** Yearly increase already applied to the unit price (replaces CYI remark tag). */
  annualIncreaseApplied?: {
    contractNumber?: string | null;
    validFrom: string;
    percent: number;
    steps: number;
  } | null;
};

export type AdsEquipmentInclusionContract = {
  adsBillingEnabled?: boolean;
  adsEquipmentRules?: AdsEquipmentInclusionRule[];
  aircraftTypes?: string[];
} | null | undefined;

export type AdsContractRuleMatch = {
  /** Rule exists for this equipment × aircraft on the contract. */
  matched: boolean;
  /** Kept for callers. Charge on ADS is ignored, so this stays false. */
  excluded: boolean;
  rule: AdsEquipmentInclusionRule | null;
};

function normalizeToken(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[–—]/g, '-')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactToken(value: string): string {
  return value.replace(/\s+/g, '');
}

/** Drop ADS / Scheduled / RAF wrappers so `ADS - Equipment - GPU-90KV` → `GPU-90KV`. */
function stripServiceWrapper(normalized: string): string {
  return normalized
    .replace(
      /^(ADS|SCHEDULED|NON SCHEDULED|RAF|EQUIPMENT|MANPOWER)(\s+(ADS|SCHEDULED|NON SCHEDULED|RAF|EQUIPMENT|MANPOWER))*\s+/g,
      '',
    )
    .trim();
}

function tokensMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const ca = compactToken(a);
  const cb = compactToken(b);
  if (ca && cb && ca === cb) return true;
  return false;
}

/** 90 / 140 / 180 / 280. Different kV ratings are different equipment. */
function gpuKvTag(value: string): string | null {
  const match = compactToken(normalizeToken(value)).match(/(90|140|180|280)KV/);
  return match?.[1] ?? null;
}

/**
 * One physical set, such as "GPU 140 KVA AC/DC MAK - 1" or "GPU-2".
 * It is not a name form of every ground power unit.
 */
function isSpecificEquipmentUnit(value: string): boolean {
  const text = normalizeToken(value);
  if (!text) return false;
  if (/\bMAK\b|\bTLD\b/.test(text)) return true;
  if (/\bGPU\s*-?\s*\d+\b/.test(text)) return true;
  return false;
}

export const ADS_WCHR_S_PARTICULAR = 'Wheel Chair - WCHR/S';
export const ADS_WCHR_PARTICULAR = 'Wheel Chair - WCHR';
export const ADS_WCHS_PARTICULAR = 'Wheel Chair - WCHS';

export type AdsWheelchairSubtype = 'WCHR' | 'WCHS' | 'BOTH';

function wheelchairSubtypeOfOne(value: unknown): AdsWheelchairSubtype | null {
  const raw = normalizeToken(value);
  if (!raw) return null;
  const compact = compactToken(raw);
  if (compact.includes('WCHC') || /\bWHEEL\s*CHAIR\s*C\b/.test(raw)) return null;
  if (
    compact.includes('WCHRS') ||
    /\bWCHR\s+S\b/.test(raw) ||
    /\bWCHR\s*\/\s*S\b/.test(String(value ?? ''))
  ) {
    return 'BOTH';
  }
  if (compact.includes('WCHS') || /\bWCHS\b/.test(raw)) return 'WCHS';
  if (compact.includes('WCHR') || /\bWCHR\b/.test(raw) || /\bWHEEL\s*CHAIR\s*R\b/.test(raw)) {
    return 'WCHR';
  }
  return null;
}

/**
 * WCHR, WCHS, or both. A combined `WCHR/S` label does not override a specific
 * chair code in the same set of names.
 */
export function adsWheelchairSubtype(...values: unknown[]): AdsWheelchairSubtype | null {
  let sawWchr = false;
  let sawWchs = false;
  let sawBoth = false;
  for (const value of values) {
    const kind = wheelchairSubtypeOfOne(value);
    if (kind === 'WCHR') sawWchr = true;
    else if (kind === 'WCHS') sawWchs = true;
    else if (kind === 'BOTH') sawBoth = true;
  }
  if (sawWchr && sawWchs) return 'BOTH';
  if (sawWchr) return 'WCHR';
  if (sawWchs) return 'WCHS';
  if (sawBoth) return 'BOTH';
  return null;
}

/** Invoice particular for the chair types that were actually charged. */
export function adsWheelchairChargedParticular(flags: {
  wchr: boolean;
  wchs: boolean;
}): string | null {
  if (flags.wchr && flags.wchs) return ADS_WCHR_S_PARTICULAR;
  if (flags.wchr) return ADS_WCHR_PARTICULAR;
  if (flags.wchs) return ADS_WCHS_PARTICULAR;
  return null;
}

/**
 * How a contract wheelchair name is written.
 * `combined` is one label that names C together with R or S.
 * Separate WCHC and WCHR/S labels stay in their own groups.
 */
export function wheelchairWritingGroup(
  ...values: unknown[]
): 'combined' | 'wchc' | 'wchr/s' | '' {
  let hasC = false;
  let hasRs = false;
  let any = false;
  for (const value of values) {
    const raw = normalizeToken(value);
    if (!raw) continue;
    const compact = compactToken(raw);
    const c = compact.includes('WCHC') || /\bWHEEL\s*CHAIR\s*C\b/.test(raw);
    const rs =
      compact.includes('WCHRS') ||
      compact.includes('WCHR') ||
      compact.includes('WCHS') ||
      /\bWHEEL\s*CHAIR\s*[RS]\b/.test(raw);
    if (
      c ||
      rs ||
      compact === 'WCH' ||
      raw.includes('WHEEL CHAIR') ||
      raw.includes('WHEELCHAIR')
    ) {
      any = true;
    }
    if (c) hasC = true;
    if (rs) hasRs = true;
  }
  if (!any) return '';
  if (hasC && hasRs) return 'combined';
  if (hasC) return 'wchc';
  return 'wchr/s';
}

/** WCHR and WCHS bill as one unit. WCHC stays separate. */
export function isWchrSCombinedAdsService(...values: unknown[]): boolean {
  return values.some((value) => {
    const raw = normalizeToken(value);
    if (!raw) return false;
    const compact = compactToken(raw);
    if (compact.includes('WCHC') || /\bWHEEL\s*CHAIR\s*C\b/.test(raw)) return false;
    return (
      compact.includes('WCHRS') ||
      compact.includes('WCHR') ||
      compact.includes('WCHS') ||
      /\bWHEEL\s*CHAIR\s*[RS]\b/.test(raw)
    );
  });
}

/**
 * Canonical equipment family keys so contract `GPU-NB` matches FHR `GPU-90KV` /
 * `Ground Power Unit -90KV` (and WB / ACU / ASU equivalents). WCHR and WCHS
 * share `WCHR/S`; WCHC stays its own family.
 */
export function adsEquipmentFamilyKey(value: unknown): string | null {
  const raw = normalizeToken(value);
  if (!raw) return null;
  const stripped = stripServiceWrapper(raw);
  const compact = compactToken(stripped);
  if (compact.includes('WCHC') || /\bWHEEL\s*CHAIR\s*C\b/.test(stripped)) {
    return 'WCHC';
  }
  if (isWchrSCombinedAdsService(stripped, compact)) {
    return 'WCHR/S';
  }

  const isGpu =
    /\bGPU\b/.test(stripped) ||
    compact.includes('GPU') ||
    compact.includes('GROUNDPOWER');
  if (isGpu) {
    if (
      /\bWB\b/.test(stripped) ||
      compact.includes('GPUWB') ||
      compact.includes('WIDEBODY') ||
      /180KV|280KV/.test(compact)
    ) {
      return 'GPU-WB';
    }
    if (
      /\bNB\b/.test(stripped) ||
      compact.includes('GPUNB') ||
      compact.includes('NARROWBODY') ||
      /90KV|140KV/.test(compact)
    ) {
      return 'GPU-NB';
    }
    return 'GPU';
  }

  const isAcu =
    /\bACU\b/.test(stripped) ||
    compact.includes('ACU') ||
    compact.includes('AIRCONDITION');
  if (isAcu) {
    if (
      /\bWB\b/.test(stripped) ||
      compact.includes('ACUWB') ||
      compact.includes('WIDEBODY')
    ) {
      return 'ACU-WB';
    }
    if (
      /\bNB\b/.test(stripped) ||
      compact.includes('ACUNB') ||
      compact.includes('NARROWBODY')
    ) {
      return 'ACU-NB';
    }
    return 'ACU';
  }

  const isAsu =
    /\bASU\b/.test(stripped) ||
    compact.includes('ASU') ||
    compact.includes('AIRSTART');
  if (isAsu) {
    if (
      /\bWB\b/.test(stripped) ||
      compact.includes('ASUWB') ||
      compact.includes('WIDEBODY')
    ) {
      return 'ASU-WB';
    }
    if (
      /\bNB\b/.test(stripped) ||
      compact.includes('ASUNB') ||
      compact.includes('NARROWBODY')
    ) {
      return 'ASU-NB';
    }
    return 'ASU';
  }

  const ladder = stepLadderFamilyKey(stripped, compact);
  if (ladder) return ladder;

  if (
    compact.includes('CONVEYORBELTLOADER') ||
    compact.includes('BAGGAGEFREIGHTLOADER') ||
    /\bBELT\s+LOADER\b/.test(stripped) ||
    /^(BFL|CBL)$/.test(compact)
  ) {
    return 'BELT-LOADER';
  }

  return null;
}

/**
 * Motorized and towable step ladders are different equipment.
 * A plain "Pax Step Ladder" name (no motorized/towable word) is the generic form.
 * Narrow and wide body stay on the key so a wide-body rate is not used for a narrow-body one.
 */
function stepLadderFamilyKey(stripped: string, compact: string): string | null {
  if (compact.includes('MAINTENANCESTEP') || /\bENGINEERING\b/.test(stripped)) return null;
  const towable = /\bTOWABLE\b/.test(stripped);
  const motorized = /\bMOTORI[SZ]ED\b/.test(stripped) || /^MPSL\b/.test(stripped);
  const namedLadder =
    compact === 'PSL' ||
    /^PSL(?:NB|WB)?$/.test(compact) ||
    compact.includes('STEPLADDER') ||
    (/\bSTEP\b/.test(stripped) && /\bLADDER\b/.test(stripped)) ||
    (/\bPAX\s+STEP\b/.test(stripped) && !/\bCOACH\b/.test(stripped));
  if (!namedLadder && !motorized && !towable) return null;
  const body = bodyTag(stripped);
  const base = towable ? 'PSLT' : motorized || compact === 'PSL' || /^PSL(?:NB|WB)$/.test(compact) ? 'MPSL' : 'PSL';
  return body ? `${base}-${body}` : base;
}

function bodyTag(value: string): 'NB' | 'WB' | '' {
  const text = normalizeToken(value);
  const compact = compactToken(text);
  if (/\bNARROW\b/.test(text) || compact.includes('NARROWBODY') || /\bNB\b/.test(text)) return 'NB';
  if (/\bWIDE\b/.test(text) || compact.includes('WIDEBODY') || /\bWB\b/.test(text)) return 'WB';
  return '';
}

/** Types named by a wheelchair label. A combined WCHR/WCHC/WCHS name covers all three. */
function wheelchairCoveredFamilies(value: string): Set<'WCHR/S' | 'WCHC'> {
  const raw = normalizeToken(value);
  const compact = compactToken(raw);
  const families = new Set<'WCHR/S' | 'WCHC'>();
  if (!compact) return families;
  if (compact.includes('WCHC') || /\bWHEEL\s*CHAIR\s*C\b/.test(raw)) families.add('WCHC');
  if (
    compact.includes('WCHRS') ||
    compact.includes('WCHR') ||
    compact.includes('WCHS') ||
    /\bWHEEL\s*CHAIR\s*[RS]\b/.test(raw)
  ) {
    families.add('WCHR/S');
  }
  return families;
}

function equipmentFamilyMatches(a: string, b: string): boolean {
  const chairsA = wheelchairCoveredFamilies(a);
  const chairsB = wheelchairCoveredFamilies(b);
  if (chairsA.size > 0 && chairsB.size > 0) {
    for (const key of chairsA) {
      if (chairsB.has(key)) return true;
    }
    return false;
  }
  if (isSpecificEquipmentUnit(a) || isSpecificEquipmentUnit(b)) {
    return tokensMatch(normalizeToken(a), normalizeToken(b));
  }
  const bodyA = bodyTag(a);
  const bodyB = bodyTag(b);
  if (bodyA && bodyB && bodyA !== bodyB) return false;
  const ka = gpuKvTag(a);
  const kb = gpuKvTag(b);
  if (ka && kb && ka !== kb) return false;
  const fa = adsEquipmentFamilyKey(a);
  const fb = adsEquipmentFamilyKey(b);
  if (!fa || !fb) return false;
  if (fa === fb) return true;
  // Bare GPU/ACU/ASU matches either body class when the other side is specific.
  const base = (key: string) => key.split('-')[0];
  if ((fa === base(fb) || fb === base(fa)) && base(fa) === base(fb)) return true;
  // "Pax Step Ladder" with no motorized/towable word is the same equipment
  // whichever form the flight report uses. Motorized and towable stay apart.
  const stepBases = new Set(['PSL', 'MPSL', 'PSLT']);
  if (stepBases.has(base(fa)) && stepBases.has(base(fb))) {
    return base(fa) === 'PSL' || base(fb) === 'PSL';
  }
  return false;
}

function ruleAircraftTypes(
  rule: AdsEquipmentInclusionRule,
  contractAircraft: string[],
): string[] {
  // The contract Aircraft tab is the live list. Regenerate reads it from the
  // saved contract, so a type added there is billed without waiting for each
  // ADS row to be edited. A row's own list is used only when the tab is empty.
  const fromContract = sanitizeContractAircraftTypes(contractAircraft);
  if (fromContract.length > 0) return fromContract;
  const fromRule = sanitizeContractAircraftTypes(rule.aircraftTypes ?? []);
  if (fromRule.length > 0) return fromRule;
  if (rule.aircraftType?.trim()) {
    return sanitizeContractAircraftTypes([rule.aircraftType]);
  }
  return [];
}

function billingFullNameMatches(a: string, b: string): boolean {
  const variants = (raw: string): Set<string> => {
    const out = new Set<string>();
    for (const kind of ['auto', 'equipment', 'manpower'] as const) {
      const full = normalizeToken(toBillingTrackableFullName(raw, kind));
      if (!full) continue;
      out.add(full);
      const compact = compactToken(full);
      if (compact) out.add(compact);
    }
    return out;
  };
  const left = variants(a);
  if (left.size === 0) return false;
  const right = variants(b);
  for (const token of left) {
    if (right.has(token)) return true;
  }
  return false;
}

function normalizedRuleCandidates(candidates: string[]): string[] {
  return candidates
    .map((v) => normalizeToken(v))
    .filter(Boolean)
    .flatMap((c) => {
      const stripped = stripServiceWrapper(c);
      return stripped && stripped !== c ? [c, stripped] : [c];
    });
}

/** Name or alias match. Family matches (GPU-NB covering GPU-140KV) are separate. */
function serviceDirectlyMatchesRule(ruleCode: string, candidates: string[]): boolean {
  const code = normalizeToken(ruleCode);
  if (!code) return false;
  const codeStripped = stripServiceWrapper(code);
  return normalizedRuleCandidates(candidates).some(
    (c) =>
      tokensMatch(c, code) ||
      tokensMatch(c, codeStripped) ||
      billingFullNameMatches(c, code) ||
      billingFullNameMatches(c, codeStripped),
  );
}

function serviceMatchesRule(
  ruleCode: string,
  candidates: string[],
): boolean {
  const code = normalizeToken(ruleCode);
  if (!code) return false;
  const codeStripped = stripServiceWrapper(code);
  return normalizedRuleCandidates(candidates).some(
    (c) =>
      tokensMatch(c, code) ||
      tokensMatch(c, codeStripped) ||
      billingFullNameMatches(c, code) ||
      billingFullNameMatches(c, codeStripped) ||
      equipmentFamilyMatches(c, code) ||
      equipmentFamilyMatches(c, codeStripped),
  );
}

/** True when two equipment / service labels refer to the same ADS equipment family. */
export function adsEquipmentLabelsMatch(left: string, right: string): boolean {
  return serviceMatchesRule(left, [right]);
}

/**
 * BME equipment stays in flight data and is left out of ADS billing unless the
 * contract clauses toggle `billBmeEquipment` is on.
 * Matches stored full names such as "Ground Power Unit (BME)" and short codes GPU(BME).
 */
export function isBmeAdsEquipmentLabel(...values: unknown[]): boolean {
  return values.some((value) => {
    const raw = String(value ?? '').trim();
    if (!raw) return false;
    if (/\(\s*BME\s*\)/i.test(raw) || /\[\s*BME\s*\]/i.test(raw)) return true;
    const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return compact === 'GPUBME' || compact === 'ACUBME' || compact === 'WCBME';
  });
}

/** Ground power unit, including the BME label used on the flight report. */
export function isGpuAdsEquipmentLabel(...values: unknown[]): boolean {
  return values.some((value) => {
    const raw = String(value ?? '').toUpperCase();
    if (!raw.trim()) return false;
    if (/\bGPU\b/.test(raw)) return true;
    return raw.replace(/[^A-Z0-9]/g, '').includes('GROUNDPOWER');
  });
}

/**
 * Marks a BME GPU that is the only GPU logged on that flight.
 * Billing still follows the contract ADS clause: BME stays off the invoice
 * unless `billBmeEquipment` is on, including when this flag is set.
 */
export function markSoleFlightGpuBme<
  T extends {
    sourceRef?: { serialNo?: unknown };
    operationalData?: Record<string, unknown>;
  },
>(rows: T[]): void {
  const flightsWithNamedGpu = new Set<string>();
  const labelOf = (row: T) =>
    String(
      row.operationalData?.equipment_name ??
        row.operationalData?.equipment ??
        row.operationalData?.particular ??
        '',
    );
  for (const row of rows) {
    const label = labelOf(row);
    if (isGpuAdsEquipmentLabel(label) && !isBmeAdsEquipmentLabel(label)) {
      flightsWithNamedGpu.add(String(row.sourceRef?.serialNo ?? ''));
    }
  }
  for (const row of rows) {
    const label = labelOf(row);
    if (!isGpuAdsEquipmentLabel(label) || !isBmeAdsEquipmentLabel(label)) continue;
    if (flightsWithNamedGpu.has(String(row.sourceRef?.serialNo ?? ''))) continue;
    if (!row.operationalData) continue;
    row.operationalData.billSoleGpuBme = true;
  }
}

/** True only when the contract explicitly allows BME equipment on ADS invoices. */
export function contractBillsBmeEquipment(
  contract: { billBmeEquipment?: boolean } | null | undefined,
): boolean {
  return contract?.billBmeEquipment === true;
}

/** Wheelchair ADS services (WCH / WCHR / WCHS / WCHC and catalog labels). */
export function isWheelchairAdsServiceCode(...values: unknown[]): boolean {
  return values.some((value) => {
    const raw = normalizeToken(value);
    if (!raw) return false;
    const compact = compactToken(raw);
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
  });
}

function normalizeAircraftBody(value: unknown): 'NB' | 'WB' | '' {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'NB' || raw.includes('NARROW')) return 'NB';
  if (raw === 'WB' || raw.includes('WIDE')) return 'WB';
  return '';
}

function nonNegInt(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

/**
 * Free allowance for a matched ADS rule.
 * Wheelchair rules may carry separate NB / WB FOC; body comes from advance.
 * Falls back to legacy `freePerFlight` when body-specific value is unset.
 */
export function resolveAdsFreePerFlightForRule(
  rule: AdsEquipmentInclusionRule,
  opts?: {
    aircraftBody?: string;
    serviceCode?: string;
    particular?: string;
    equipmentName?: string;
  },
): number {
  const wheelchair = isWheelchairAdsServiceCode(
    rule.serviceCode,
    opts?.serviceCode,
    opts?.particular,
    opts?.equipmentName,
  );
  const body = normalizeAircraftBody(opts?.aircraftBody);
  if (wheelchair) {
    if (body === 'NB') {
      const nb = nonNegInt(rule.freePerFlightNb);
      if (nb != null) return nb;
    }
    if (body === 'WB') {
      const wb = nonNegInt(rule.freePerFlightWb);
      if (wb != null) return wb;
    }
  }
  return nonNegInt(rule.freePerFlight) ?? 0;
}

export type AirlineFlightCensus = {
  total: number;
  nb: number;
  wb: number;
};

/**
 * Monthly free pool for one equipment line.
 * Real FOC = per-flight FOC × the airline’s flights in the billing month.
 * Wheelchair NB and WB allowances are weighted by body when both are set.
 */
export function cumulativeMonthlyFreeUnits(
  rule: {
    serviceCode?: string;
    freePerFlight?: number | null;
    freePerFlightNb?: number | null;
    freePerFlightWb?: number | null;
  },
  census: AirlineFlightCensus,
): number {
  const total = Math.max(0, Math.floor(Number(census.total) || 0));
  if (total <= 0) return 0;
  const nbFlights = Math.min(total, Math.max(0, Math.floor(Number(census.nb) || 0)));
  const wbFlights = Math.min(total - nbFlights, Math.max(0, Math.floor(Number(census.wb) || 0)));
  const unknownFlights = Math.max(0, total - nbFlights - wbFlights);
  const single = nonNegInt(rule.freePerFlight) ?? 0;
  const nb = nonNegInt(rule.freePerFlightNb);
  const wb = nonNegInt(rule.freePerFlightWb);
  const wheelchair = isWheelchairAdsServiceCode(rule.serviceCode);
  if (wheelchair && (nb != null || wb != null) && nbFlights + wbFlights > 0) {
    const nbFoc = nb ?? single;
    const wbFoc = wb ?? single;
    const unknownFoc = single || nbFoc || wbFoc;
    return nbFoc * nbFlights + wbFoc * wbFlights + unknownFoc * unknownFlights;
  }
  const foc = single || nb || wb || 0;
  return foc * total;
}

function aircraftMatchesRule(ruleAircraft: string[], flightAircraft: string): boolean {
  if (ruleAircraft.length === 0) return true;
  const flight = String(flightAircraft ?? '').trim();
  // Contract type A320 covers the FHR type A320-200. An empty flight type does not.
  if (!flight) return false;
  return ruleAircraft.some((ac) => aircraftTokenMatchesFlight(flight, ac));
}

function ruleListsOwnAircraft(rule: AdsEquipmentInclusionRule): boolean {
  const multi = sanitizeContractAircraftTypes(rule.aircraftTypes ?? []);
  if (multi.length > 0) return true;
  if (rule.aircraftType?.trim()) {
    return sanitizeContractAircraftTypes([rule.aircraftType]).length > 0;
  }
  return false;
}

function ruleHasUnitPrice(rule: AdsEquipmentInclusionRule): boolean {
  const inr = Number(rule.unitPriceINR);
  const usd = Number(rule.unitPriceUSD);
  return (Number.isFinite(inr) && inr > 0) || (Number.isFinite(usd) && usd > 0);
}

function findMatchingAdsRules(
  contract: AdsEquipmentInclusionContract,
  opts: {
    serviceCode?: string;
    particular?: string;
    equipmentName?: string;
    aircraftType?: string;
    /** Other writings of this equipment from Equipment Master. */
    aliasNames?: string[];
    /** Ignored — ADS lines follow contract priceValidFrom / priceValidTo. */
    effectiveMonth?: string;
  },
): AdsEquipmentInclusionRule[] {
  if (!contract) return [];
  // Keep each clauses-tab row. Aircraft on that row decides whether this flight qualifies.
  const rules = contract.adsEquipmentRules ?? [];
  if (rules.length === 0) return [];

  const contractAircraft = sanitizeContractAircraftTypes(contract.aircraftTypes ?? []);
  const equipmentName = String(opts.equipmentName ?? '').trim();
  const particular = String(opts.particular ?? '').trim();
  const serviceCode = String(opts.serviceCode ?? '').trim();
  const named = equipmentName || particular;
  // A stale prep service code must not price a different equipment row.
  const codeAgrees =
    !serviceCode ||
    !named ||
    serviceDirectlyMatchesRule(serviceCode, [named, particular].filter(Boolean)) ||
    [named, particular].filter(Boolean).some((label) => equipmentFamilyMatches(serviceCode, label));
  const candidates = [
    codeAgrees ? serviceCode : '',
    particular,
    equipmentName,
    ...(opts.aliasNames ?? []),
  ].filter((v) => v.trim());
  const aircraftType = String(opts.aircraftType ?? '');

  const flightBody =
    normalizeAircraftBody(aircraftType) ||
    normalizeAircraftBody(resolveAircraftBodyLabel({}, aircraftType, null));
  const usageBody = candidates.map((value) => bodyTag(value)).find(Boolean) ?? '';

  return rules.filter((rule) => {
    if (!serviceMatchesRule(String(rule.serviceCode ?? ''), candidates)) {
      return false;
    }
    // A narrow-body clause does not price a wide-body aircraft when the
    // flight-report name itself does not say which body it is.
    const ruleBody = bodyTag(String(rule.serviceCode ?? ''));
    if (ruleBody && !usageBody && flightBody && ruleBody !== flightBody) return false;
    const aircraft = ruleAircraftTypes(rule, contractAircraft);
    return aircraftMatchesRule(aircraft, aircraftType);
  });
}

function adsRuleSector(rule: AdsEquipmentInclusionRule): 'Dom' | 'Int' | '' {
  const category = normalizeFlightCategory(String(rule.category ?? ''));
  return category === 'Dom' || category === 'Int' ? category : '';
}

/** When Dom and Int rules both match, keep the departure sector's rule. */
function preferAdsRulesForFlightCategory(
  rules: AdsEquipmentInclusionRule[],
  flightCategory: string | undefined,
): AdsEquipmentInclusionRule[] {
  const sector = normalizeFlightCategory(String(flightCategory ?? ''));
  if (sector !== 'Dom' && sector !== 'Int') return rules;
  const exact = rules.filter((rule) => adsRuleSector(rule) === sector);
  if (exact.length > 0) return exact;
  const unscoped = rules.filter((rule) => adsRuleSector(rule) === '');
  return unscoped.length > 0 ? unscoped : rules;
}

/**
 * Match contract ADS equipment rules for a usage row (airline × validity contract).
 * The flight aircraft must be on the contract Aircraft tab.
 * A row that names its own aircraft wins over a row that applies to every aircraft.
 */
export function matchAdsEquipmentContractRule(
  contract: AdsEquipmentInclusionContract,
  opts: {
    serviceCode?: string;
    particular?: string;
    equipmentName?: string;
    aircraftType?: string;
    aliasNames?: string[];
    effectiveMonth?: string;
    /** Flight category. Departure sector is used when the label is split. */
    flightCategory?: string;
  },
): AdsContractRuleMatch {
  const matches = preferAdsRulesForFlightCategory(
    findMatchingAdsRules(contract, opts),
    opts.flightCategory,
  );
  if (matches.length === 0) {
    return { matched: false, excluded: false, rule: null };
  }
  const candidates = [
    String(opts.equipmentName ?? ''),
    String(opts.particular ?? ''),
    String(opts.serviceCode ?? ''),
  ].filter((value) => value.trim());
  const directlyMatches = (rule: AdsEquipmentInclusionRule) =>
    serviceDirectlyMatchesRule(String(rule.serviceCode ?? ''), candidates);
  const usageFamily =
    candidates.map((value) => adsEquipmentFamilyKey(value)).find(Boolean) ?? '';
  const familyScore = (rule: AdsEquipmentInclusionRule): number => {
    const ruleFamily = adsEquipmentFamilyKey(String(rule.serviceCode ?? '')) ?? '';
    if (!usageFamily || !ruleFamily) return 0;
    if (ruleFamily === usageFamily) return 3;
    const base = (key: string) => key.split('-')[0];
    if (base(ruleFamily) === base(usageFamily)) return 2;
    return 1;
  };
  const flightBody =
    normalizeAircraftBody(opts.aircraftType) ||
    normalizeAircraftBody(resolveAircraftBodyLabel({}, String(opts.aircraftType ?? ''), null));
  const priced = matches.filter(ruleHasUnitPrice);
  const pool = priced.length > 0 ? priced : matches;
  const rule = pool.reduce((best, candidate) => {
    if (!best) return candidate;
    const bestDirect = directlyMatches(best);
    const candidateDirect = directlyMatches(candidate);
    if (candidateDirect !== bestDirect) return candidateDirect ? candidate : best;
    const bestScore = familyScore(best);
    const candidateScore = familyScore(candidate);
    if (candidateScore !== bestScore) return candidateScore > bestScore ? candidate : best;
    if (flightBody) {
      const bestBody = bodyTag(String(best.serviceCode ?? ''));
      const candidateBody = bodyTag(String(candidate.serviceCode ?? ''));
      if (candidateBody === flightBody && bestBody !== flightBody) return candidate;
      if (bestBody === flightBody && candidateBody !== flightBody) return best;
    }
    const bestKv = gpuKvTag(String(best.serviceCode ?? ''));
    const candidateKv = gpuKvTag(String(candidate.serviceCode ?? ''));
    const wantedKv = candidates.map((value) => gpuKvTag(value)).find(Boolean) ?? null;
    if (wantedKv && candidateKv === wantedKv && bestKv !== wantedKv) return candidate;
    const bestOwn = ruleListsOwnAircraft(best);
    const candidateOwn = ruleListsOwnAircraft(candidate);
    if (candidateOwn !== bestOwn) return candidateOwn ? candidate : best;
    return candidate;
  }, pool[0]);
  return { matched: true, excluded: false, rule: rule ?? null };
}

/**
 * True when contract ADS rules explicitly exclude this equipment × aircraft
 * from ADS charging (`includedForAds === false`).
 */
export function isAdsEquipmentExcludedByContract(
  contract: AdsEquipmentInclusionContract,
  opts: {
    serviceCode?: string;
    particular?: string;
    equipmentName?: string;
    aircraftType?: string;
    effectiveMonth?: string;
  },
): boolean {
  return matchAdsEquipmentContractRule(contract, opts).excluded;
}

export type AdsContractRulePricing = {
  matched: boolean;
  excluded: boolean;
  alwaysChargeable: boolean;
  freePerFlight: number;
  /** Rule FOC before the flight’s aircraft body is applied. */
  ruleFreePerFlight: number;
  ruleFreePerFlightNb: number | null;
  ruleFreePerFlightWb: number | null;
  /** Pool this FOC across the airline’s flights in the billing month. */
  cumulativeMonthlyBasis: boolean;
  unitPrice: number | null;
  uom: string;
  serviceCode: string;
  remarks?: string;
  annualIncreaseApplied?: AdsEquipmentInclusionRule['annualIncreaseApplied'];
};

/**
 * Price ADS usage from the clauses row (Always bill, UOM, price). Charge on ADS is ignored.
 */
export function resolveAdsPricingFromContractRule(
  contract: AdsEquipmentInclusionContract,
  opts: {
    serviceCode?: string;
    particular?: string;
    equipmentName?: string;
    aircraftType?: string;
    /** Advance / FHR aircraft body (`NB` | `WB`) for wheelchair FOC. */
    aircraftBody?: string;
    flightCategory?: string;
    billingCurrency?: 'INR' | 'USD' | string;
    aliasNames?: string[];
    effectiveMonth?: string;
  },
): AdsContractRulePricing {
  const match = matchAdsEquipmentContractRule(contract, opts);
  if (!match.matched || !match.rule) {
    return {
      matched: false,
      excluded: false,
      alwaysChargeable: false,
      freePerFlight: 0,
      ruleFreePerFlight: 0,
      ruleFreePerFlightNb: null,
      ruleFreePerFlightWb: null,
      cumulativeMonthlyBasis: false,
      unitPrice: null,
      uom: 'Per Service',
      serviceCode: String(opts.serviceCode ?? opts.particular ?? '').trim(),
      remarks: '',
    };
  }

  const rule = match.rule;
  const uom = String(rule.uom ?? 'EA').trim() || 'EA';
  const alwaysChargeable = Boolean(rule.alwaysChargeable);
  const aircraftBody =
    normalizeAircraftBody(opts.aircraftBody) ||
    normalizeAircraftBody(
      resolveAircraftBodyLabel({}, String(opts.aircraftType ?? '').trim(), null),
    );
  const freeRaw = resolveAdsFreePerFlightForRule(rule, {
    aircraftBody,
    serviceCode: opts.serviceCode,
    particular: opts.particular,
    equipmentName: opts.equipmentName,
  });
  const freePerFlight = match.excluded ? 0 : freeRaw;
  const ruleFreePerFlight = nonNegInt(rule.freePerFlight) ?? 0;
  const ruleFreePerFlightNb = nonNegInt(rule.freePerFlightNb);
  const ruleFreePerFlightWb = nonNegInt(rule.freePerFlightWb);
  const hasFree =
    ruleFreePerFlight > 0 ||
    (ruleFreePerFlightNb != null && ruleFreePerFlightNb > 0) ||
    (ruleFreePerFlightWb != null && ruleFreePerFlightWb > 0);
  const cumulativeMonthlyBasis =
    Boolean(rule.cumulativeMonthlyBasis) && !alwaysChargeable && !match.excluded && hasFree;

  const currency = String(opts.billingCurrency ?? 'INR').toUpperCase();
  const inr =
    rule.unitPriceINR != null && Number.isFinite(Number(rule.unitPriceINR))
      ? Number(rule.unitPriceINR)
      : null;
  const usd =
    rule.unitPriceUSD != null && Number.isFinite(Number(rule.unitPriceUSD))
      ? Number(rule.unitPriceUSD)
      : null;
  let unitPrice: number | null = null;
  if (currency === 'USD') {
    unitPrice = usd != null && usd > 0 ? usd : inr != null && inr > 0 ? inr : null;
  } else {
    unitPrice = inr != null && inr > 0 ? inr : usd != null && usd > 0 ? usd : null;
  }

  return {
    matched: true,
    excluded: match.excluded,
    alwaysChargeable,
    freePerFlight,
    ruleFreePerFlight,
    ruleFreePerFlightNb,
    ruleFreePerFlightWb,
    cumulativeMonthlyBasis,
    unitPrice: match.excluded ? 0 : unitPrice,
    uom,
    remarks: String(rule.remarks ?? ''),
    annualIncreaseApplied: rule.annualIncreaseApplied ?? undefined,
    serviceCode:
      wheelchairWritingGroup(rule.serviceCode) === 'combined'
        ? String(rule.serviceCode ?? '').trim()
        : isWchrSCombinedAdsService(
            rule.serviceCode,
            opts.serviceCode,
            opts.particular,
            opts.equipmentName,
          )
          ? ADS_WCHR_S_PARTICULAR
          : String(rule.serviceCode ?? opts.serviceCode ?? '').trim(),
  };
}
