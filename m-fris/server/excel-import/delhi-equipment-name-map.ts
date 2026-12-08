/**
 * Delhi scheduled equipment codes.
 *
 * Permanent rule: seed the equipment name exactly as written in the workbook.
 * GPU(BME) stays GPU(BME). A BME mark is never dropped and never rewritten to
 * a plain Ground Power Unit or Narrow Body name. Short codes stay short codes
 * (BC stays BC, GPU-140KV stays GPU-140KV).
 */
export function resolveDelhiScheduledEquipmentName(equipmentNo: string): string {
  return String(equipmentNo ?? '').trim();
}
