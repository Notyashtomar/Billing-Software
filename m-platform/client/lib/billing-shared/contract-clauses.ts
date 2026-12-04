import type { BillingContractClause } from './types';

export const CONTRACT_CLAUSE_TYPE_OPTIONS = [
  { value: 'ferry', label: 'Ferry flight' },
  { value: 'technical_landing', label: 'Technical landing' },
  { value: 'return_to_ramp', label: 'Return to ramp' },
  { value: 'equipment_standby', label: 'Stand-by equipment' },
  { value: 'disbursements', label: 'Disbursements' },
  { value: 'cpi', label: 'Annual rate increase (CPI)' },
  { value: 'free_inclusions', label: 'Free inclusions' },
  { value: 'custom', label: 'Other / custom' },
] as const;

/**
 * Terms whose percentages are entered on the contract's SGHA tab
 * (ferry, technical handling, return to ramp, standby).
 * The clause editor leaves them out so the same term is not kept in two places.
 */
const SGHA_TAB_CLAUSE_TYPES = new Set<string>([
  'ferry',
  'technical_landing',
  'return_to_ramp',
  'equipment_standby',
]);

export function isSghaTabClauseType(clauseType: string | undefined | null): boolean {
  return SGHA_TAB_CLAUSE_TYPES.has(String(clauseType ?? '').trim());
}

/** Clause types offered when adding or editing a clause. */
export const CONTRACT_CLAUSE_EDITOR_TYPE_OPTIONS = CONTRACT_CLAUSE_TYPE_OPTIONS.filter(
  (option) => !SGHA_TAB_CLAUSE_TYPES.has(option.value),
);

export const CONTRACT_CLAUSE_APPLIES_TO_OPTIONS = [
  { value: 'all', label: 'All services' },
  { value: 'scheduled', label: 'Scheduled flights' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'cap', label: 'CAP' },
  { value: 'manpower', label: 'Manpower' },
  { value: 'cleaning', label: 'Cleaning' },
  { value: 'raf', label: 'RAF' },
  { value: 'maas', label: 'MAAS' },
  { value: 'non_scheduled', label: 'Non-scheduled' },
  { value: 'delay', label: 'Delay charges' },
  { value: 'xxld', label: 'XXLD' },
  { value: 'cargo', label: 'Cargo / passenger' },
] as const;

const EXCLUDED_CONTRACT_CLAUSE_TYPES = new Set(['xxln', 'delay']);

export function defaultContractClauses(): BillingContractClause[] {
  return [];
}

export function clausesFromContract(record: {
  clauses?: BillingContractClause[];
  xxlnClause?: string;
  delayClause?: string;
}): BillingContractClause[] {
  if (record.clauses && record.clauses.length > 0) {
    return record.clauses
      .filter((c) => !EXCLUDED_CONTRACT_CLAUSE_TYPES.has(c.clauseType))
      .map((c) => ({
        clauseType: c.clauseType || 'custom',
        label: c.label,
        body: c.body ?? '',
        appliesTo: c.appliesTo?.length ? [...c.appliesTo] : ['all'],
        percent: c.percent,
        amount: c.amount,
        validFrom: c.validFrom ? String(c.validFrom).slice(0, 10) : undefined,
        validTo: c.validTo ? String(c.validTo).slice(0, 10) : undefined,
      }));
  }
  return [];
}

export function clauseTypeLabel(clauseType: string): string {
  return (
    CONTRACT_CLAUSE_TYPE_OPTIONS.find((o) => o.value === clauseType)?.label ?? clauseType
  );
}

export function appliesToSummary(appliesTo: string[]): string {
  if (!appliesTo.length || appliesTo.includes('all')) return 'All services';
  return appliesTo
    .map((v) => CONTRACT_CLAUSE_APPLIES_TO_OPTIONS.find((o) => o.value === v)?.label ?? v)
    .join(', ');
}
