export const COLSE_TYPES = [
  { id: 'colse-ld3', label: 'LD3', options: ['AAP', 'AMP', 'ALF', 'DQF'] },
  { id: 'colse-sq', label: 'Sq. per unit', options: ['DQF', 'DQP', 'ALP'] },
] as const;

export const ULD_SERVICE_GROUPS = [
  { id: 'containers', label: 'Containers', options: ['AKE', 'AVA'] },
  { id: 'pallets', label: 'Pallets', options: ['PMC', 'PAG', 'PAJ', 'PLB', 'PYB', 'PEB'] },
  { id: 'ld11', label: 'PLA', options: ['LD11'] },
  { id: 'colse', label: 'COLSE', options: ['AAP', 'AMP', 'ALF', 'DQF', 'DQP', 'ALP'], types: COLSE_TYPES },
] as const;

export function billableGroups(): Array<{ id: string; label: string; options: readonly string[] }> {
  return ULD_SERVICE_GROUPS.flatMap((group) =>
    'types' in group ? group.types.map((type) => ({ id: type.id, label: `${group.label} ${type.label}`, options: type.options })) : [group],
  );
}

export function serviceBelongsToGroup(groupId: string, code: string): boolean {
  return billableGroups().some((group) => group.id === groupId && group.options.includes(code));
}

export function labelForGroup(groupId: string): string {
  return billableGroups().find((group) => group.id === groupId)?.label ?? 'That service';
}
