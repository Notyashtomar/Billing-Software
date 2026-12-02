/** Source types whose preparation rows are many lines of one flight. */
export const PREPARATION_MULTI_LINE_SOURCE_TYPES = ['ads', 'equipment', 'manpower'] as const;

/**
 * Status badge totals.
 * Scheduled and other single-line rows count once per document.
 * ADS, equipment, and manpower rows collapse to one flight before counting,
 * which is the same total the heavy snapshot pipeline produces.
 */
export function mergePreparationStatusCounts(
  parts: Array<Record<string, number>>,
  statuses: readonly string[],
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const status of statuses) result[status] = 0;
  for (const part of parts) {
    for (const status of statuses) {
      result[status] += Number(part[status] ?? 0) || 0;
    }
  }
  return result;
}
