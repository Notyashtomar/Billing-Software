/**
 * Contract terms that come in steps rather than as one percent:
 * a delay charge that rises with the hours of delay, a cancellation charge
 * that depends on how late the airline cancelled, and a second percent for a
 * technical landing or return to ramp that had a change of load.
 *
 * Everything here is optional. A contract with none of it bills exactly as before.
 */

export type DelayStep = { afterHours: number; percent: number };
export type CancellationWindow = { withinHours: number; percent: number };

export type ContractChargeTiers = {
  /** Delay beyond `afterHours` adds `percent`. The highest step reached applies. */
  delaySteps?: Array<Partial<DelayStep>> | null;
  /** Cancelled within `withinHours` of schedule is charged `percent`. The tightest window applies. */
  cancellationWindows?: Array<Partial<CancellationWindow>> | null;
  /** Technical landing with a change of load: percent of the package rate. */
  technicalChangeOfLoadPercent?: number | null;
  /** Return to ramp with a change of load: percent of the package rate. */
  returnToRampChangeOfLoadPercent?: number | null;
};

export const MAX_CHARGE_TIER_ROWS = 6;

function finite(value: unknown): number | null {
  if (value == null || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Valid steps only, lowest hours first. A repeated hour keeps the first row. */
export function normalizeDelaySteps(raw: unknown): DelayStep[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const steps: DelayStep[] = [];
  for (const row of raw) {
    const afterHours = finite((row as Partial<DelayStep> | null)?.afterHours);
    const percent = finite((row as Partial<DelayStep> | null)?.percent);
    if (afterHours == null || percent == null) continue;
    if (afterHours < 0 || percent <= 0) continue;
    if (seen.has(afterHours)) continue;
    seen.add(afterHours);
    steps.push({ afterHours, percent });
  }
  return steps.sort((a, b) => a.afterHours - b.afterHours);
}

/** Valid windows only, tightest first. A repeated hour keeps the first row. */
export function normalizeCancellationWindows(raw: unknown): CancellationWindow[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const windows: CancellationWindow[] = [];
  for (const row of raw) {
    const withinHours = finite((row as Partial<CancellationWindow> | null)?.withinHours);
    const percent = finite((row as Partial<CancellationWindow> | null)?.percent);
    if (withinHours == null || percent == null) continue;
    if (withinHours <= 0 || percent < 0) continue;
    if (seen.has(withinHours)) continue;
    seen.add(withinHours);
    windows.push({ withinHours, percent });
  }
  return windows.sort((a, b) => a.withinHours - b.withinHours);
}

/**
 * Percent added for this delay. The delay must be longer than the step's hours,
 * so a step at 2 hours does not apply to a delay of exactly 2 hours.
 * Returns 0 when the delay has not passed the first step.
 */
export function delayStepPercent(steps: DelayStep[], delayMinutes: number | null | undefined): number {
  const minutes = Number(delayMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  let percent = 0;
  for (const step of steps) {
    if (minutes > step.afterHours * 60) percent = step.percent;
  }
  return percent;
}

/**
 * Percent charged for a cancellation told this many hours before schedule.
 * Null when the notice was earlier than every window (nothing is charged from the
 * contract), or when the notice came after the scheduled time.
 */
export function cancellationWindowPercent(
  windows: CancellationWindow[],
  hoursBeforeSchedule: number | null | undefined,
): number | null {
  const hours = Number(hoursBeforeSchedule);
  if (hoursBeforeSchedule == null || !Number.isFinite(hours) || hours < 0) return null;
  for (const window of windows) {
    if (hours <= window.withinHours) return window.percent;
  }
  return null;
}

/** Percent above 0, otherwise null. */
export function changeOfLoadPercent(value: unknown): number | null {
  const n = finite(value);
  return n != null && n > 0 ? n : null;
}

/**
 * The flight report says the load changed. Read from the handling fields only,
 * never from remarks, so a note cannot reprice the flight.
 */
export function handlingSaysChangeOfLoad(handlingText: string): boolean {
  const text = String(handlingText ?? '').toLowerCase();
  if (!/change\s+of\s+load|load\s+change/.test(text)) return false;
  return !/\b(?:without|no|w\/o)\s+(?:physical\s+)?(?:change\s+of\s+load|load\s+change)/.test(text);
}

/** What is wrong with the tiers as typed, in words a user can act on. Null when fine. */
export function chargeTiersError(tiers: ContractChargeTiers | null | undefined): string | null {
  if (!tiers) return null;
  const delayRows = Array.isArray(tiers.delaySteps) ? tiers.delaySteps : [];
  const cancelRows = Array.isArray(tiers.cancellationWindows) ? tiers.cancellationWindows : [];
  if (delayRows.length > MAX_CHARGE_TIER_ROWS) {
    return `Delay steps: at most ${MAX_CHARGE_TIER_ROWS} rows.`;
  }
  if (cancelRows.length > MAX_CHARGE_TIER_ROWS) {
    return `Cancellation windows: at most ${MAX_CHARGE_TIER_ROWS} rows.`;
  }
  const delayHours = new Set<number>();
  for (const row of delayRows) {
    const hours = finite(row?.afterHours);
    const percent = finite(row?.percent);
    if (hours == null || hours < 0) return 'Delay steps: enter the hours of delay on every row.';
    if (percent == null || percent <= 0 || percent > 1000) {
      return 'Delay steps: enter a percent above 0 on every row.';
    }
    if (delayHours.has(hours)) return `Delay steps: ${hours} hours is entered twice.`;
    delayHours.add(hours);
  }
  const cancelHours = new Set<number>();
  for (const row of cancelRows) {
    const hours = finite(row?.withinHours);
    const percent = finite(row?.percent);
    if (hours == null || hours <= 0) {
      return 'Cancellation windows: enter hours above 0 on every row.';
    }
    if (percent == null || percent < 0 || percent > 100) {
      return 'Cancellation windows: enter a percent from 0 to 100 on every row.';
    }
    if (cancelHours.has(hours)) return `Cancellation windows: ${hours} hours is entered twice.`;
    cancelHours.add(hours);
  }
  for (const [label, value] of [
    ['Technical landing with change of load', tiers.technicalChangeOfLoadPercent],
    ['Return to ramp with change of load', tiers.returnToRampChangeOfLoadPercent],
  ] as const) {
    const percent = finite(value);
    if (percent != null && (percent < 0 || percent > 100)) {
      return `${label}: enter a percent from 0 to 100.`;
    }
  }
  return null;
}

/** Tiers as stored: valid rows only, empty parts dropped. Undefined when nothing is left. */
export function cleanChargeTiers(
  tiers: ContractChargeTiers | null | undefined,
): ContractChargeTiers | undefined {
  if (!tiers) return undefined;
  const delaySteps = normalizeDelaySteps(tiers.delaySteps);
  const cancellationWindows = normalizeCancellationWindows(tiers.cancellationWindows);
  const technical = changeOfLoadPercent(tiers.technicalChangeOfLoadPercent);
  const returnToRamp = changeOfLoadPercent(tiers.returnToRampChangeOfLoadPercent);
  const out: ContractChargeTiers = {};
  if (delaySteps.length > 0) out.delaySteps = delaySteps;
  if (cancellationWindows.length > 0) out.cancellationWindows = cancellationWindows;
  if (technical != null) out.technicalChangeOfLoadPercent = technical;
  if (returnToRamp != null) out.returnToRampChangeOfLoadPercent = returnToRamp;
  return Object.keys(out).length > 0 ? out : undefined;
}
