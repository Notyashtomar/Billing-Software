/**
 * Contract terms that come in steps: delay charge by hours of delay, cancellation
 * charge by hours of notice, and a second percent for a technical landing or
 * return to ramp with a change of load. The server keeps the same rules in
 * `charge-tiers.util.ts`.
 */

export type ContractDelayStep = { afterHours: number; percent: number };
export type ContractCancellationWindow = { withinHours: number; percent: number };

export type ContractChargeTiers = {
  delaySteps?: ContractDelayStep[];
  cancellationWindows?: ContractCancellationWindow[];
  technicalChangeOfLoadPercent?: number;
  returnToRampChangeOfLoadPercent?: number;
};

export type ChargeTierRowForm = { hours: string; percent: string };

export type ContractChargeTiersForm = {
  delaySteps: ChargeTierRowForm[];
  cancellationWindows: ChargeTierRowForm[];
  technicalChangeOfLoadPercent: string;
  returnToRampChangeOfLoadPercent: string;
};

export const MAX_CHARGE_TIER_ROWS = 6;

export function emptyChargeTiersForm(): ContractChargeTiersForm {
  return {
    delaySteps: [],
    cancellationWindows: [],
    technicalChangeOfLoadPercent: '',
    returnToRampChangeOfLoadPercent: '',
  };
}

function text(value: unknown): string {
  return value == null || !Number.isFinite(Number(value)) ? '' : String(Number(value));
}

export function chargeTiersFormFromContract(
  record?: { chargeTiers?: ContractChargeTiers | null } | null,
): ContractChargeTiersForm {
  const tiers = record?.chargeTiers ?? {};
  return {
    delaySteps: (tiers.delaySteps ?? []).map((row) => ({
      hours: text(row.afterHours),
      percent: text(row.percent),
    })),
    cancellationWindows: (tiers.cancellationWindows ?? []).map((row) => ({
      hours: text(row.withinHours),
      percent: text(row.percent),
    })),
    technicalChangeOfLoadPercent: text(tiers.technicalChangeOfLoadPercent),
    returnToRampChangeOfLoadPercent: text(tiers.returnToRampChangeOfLoadPercent),
  };
}

function isBlankRow(row: ChargeTierRowForm): boolean {
  return !String(row.hours ?? '').trim() && !String(row.percent ?? '').trim();
}

function num(value: string): number | null {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** What is wrong with the form as typed. Null when it can be saved. */
export function chargeTiersFormError(form: ContractChargeTiersForm): string | null {
  const delayRows = form.delaySteps.filter((row) => !isBlankRow(row));
  const cancelRows = form.cancellationWindows.filter((row) => !isBlankRow(row));
  const delayHours = new Set<number>();
  for (const row of delayRows) {
    const hours = num(row.hours);
    const percent = num(row.percent);
    if (hours == null || hours < 0) return 'Delay steps: enter the hours of delay on every row.';
    if (percent == null || percent <= 0 || percent > 1000) {
      return 'Delay steps: enter a percent above 0 on every row.';
    }
    if (delayHours.has(hours)) return `Delay steps: ${hours} hours is entered twice.`;
    delayHours.add(hours);
  }
  const cancelHours = new Set<number>();
  for (const row of cancelRows) {
    const hours = num(row.hours);
    const percent = num(row.percent);
    if (hours == null || hours <= 0) return 'Cancellation windows: enter hours above 0 on every row.';
    if (percent == null || percent < 0 || percent > 100) {
      return 'Cancellation windows: enter a percent from 0 to 100 on every row.';
    }
    if (cancelHours.has(hours)) return `Cancellation windows: ${hours} hours is entered twice.`;
    cancelHours.add(hours);
  }
  for (const [label, value] of [
    ['Technical landing with change of load', form.technicalChangeOfLoadPercent],
    ['Return to ramp with change of load', form.returnToRampChangeOfLoadPercent],
  ] as const) {
    if (!String(value ?? '').trim()) continue;
    const percent = num(value);
    if (percent == null || percent < 0 || percent > 100) {
      return `${label}: enter a percent from 0 to 100.`;
    }
  }
  return null;
}

/**
 * Payload for the contract save. Always an object, so clearing every row on
 * screen also clears what was saved.
 */
export function parseChargeTiersForm(form: ContractChargeTiersForm): ContractChargeTiers {
  const delaySteps = form.delaySteps
    .filter((row) => !isBlankRow(row))
    .map((row) => ({ afterHours: Number(row.hours), percent: Number(row.percent) }))
    .filter((row) => Number.isFinite(row.afterHours) && Number.isFinite(row.percent))
    .sort((a, b) => a.afterHours - b.afterHours);
  const cancellationWindows = form.cancellationWindows
    .filter((row) => !isBlankRow(row))
    .map((row) => ({ withinHours: Number(row.hours), percent: Number(row.percent) }))
    .filter((row) => Number.isFinite(row.withinHours) && Number.isFinite(row.percent))
    .sort((a, b) => a.withinHours - b.withinHours);
  const technical = num(form.technicalChangeOfLoadPercent);
  const returnToRamp = num(form.returnToRampChangeOfLoadPercent);
  return {
    delaySteps,
    cancellationWindows,
    ...(technical != null && technical > 0 ? { technicalChangeOfLoadPercent: technical } : {}),
    ...(returnToRamp != null && returnToRamp > 0
      ? { returnToRampChangeOfLoadPercent: returnToRamp }
      : {}),
  };
}

/** One line for the contracts list, e.g. "Delay 2h +10%, 4h +20%". Empty when nothing is saved. */
export function describeChargeTiers(tiers?: ContractChargeTiers | null): string[] {
  if (!tiers) return [];
  const out: string[] = [];
  if (tiers.delaySteps?.length) {
    out.push(
      `Delay ${tiers.delaySteps.map((row) => `${row.afterHours}h +${row.percent}%`).join(', ')}`,
    );
  }
  if (tiers.cancellationWindows?.length) {
    out.push(
      `Cancellation ${tiers.cancellationWindows
        .map((row) => `${row.withinHours}h ${row.percent}%`)
        .join(', ')}`,
    );
  }
  if (tiers.technicalChangeOfLoadPercent) {
    out.push(`Technical, change of load ${tiers.technicalChangeOfLoadPercent}%`);
  }
  if (tiers.returnToRampChangeOfLoadPercent) {
    out.push(`Return to ramp, change of load ${tiers.returnToRampChangeOfLoadPercent}%`);
  }
  return out;
}
