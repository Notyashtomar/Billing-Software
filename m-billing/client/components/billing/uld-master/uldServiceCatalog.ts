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

export type UldServiceGroup = (typeof ULD_SERVICE_GROUPS)[number];
export type UldServiceType = (typeof COLSE_TYPES)[number];

export type UldServiceChoice = {
  groupId: string;
  code: string;
};

export type UldRateCurrency = 'INR' | 'USD';

export type UldGroupParking = {
  groupId: string;
  rate: number | null;
  currency: UldRateCurrency;
  complimentaryParking: boolean;
  complimentaryPerFlight: number | null;
};

export type UldAirlineRecord = {
  airlineCode: string;
  airlineName: string;
  services: UldServiceChoice[];
  groups: UldGroupParking[];
  monthlyCharge: boolean;
  monthlyAmount: number | null;
};

export type BillableServiceGroup = {
  id: string;
  label: string;
  options: readonly string[];
};

export function groupTypes(group: UldServiceGroup): readonly UldServiceType[] | null {
  return 'types' in group ? group.types : null;
}

export function billableGroups(): BillableServiceGroup[] {
  return ULD_SERVICE_GROUPS.flatMap((group) => {
    const types = groupTypes(group);
    return types ? types.map((type) => ({ id: type.id, label: `${group.label} ${type.label}`, options: type.options })) : [group];
  });
}

export function optionKey(groupId: string, code: string): string {
  return `${groupId}:${code}`;
}
