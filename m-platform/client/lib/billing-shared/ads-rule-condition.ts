/**
 * Special condition on an ADS equipment rule.
 *
 * The billing engine reads the condition from the rule's Remarks wording
 * (`ads-rule-conditions.ts` on the server). This file turns that wording into a
 * choice the user can pick, and back, so nobody has to type the exact phrase.
 */

export type AdsRuleConditionKind =
  | 'none'
  | 'sgt_free'
  | 'remote_bay_free'
  | 'contact_bay_free'
  | 'monthly_free'
  | 'on_request'
  | 'other';

export type AdsRuleCondition = {
  kind: AdsRuleConditionKind;
  /** Units free in the billing month. Only for `monthly_free`. */
  monthlyFree?: number;
  /** A remark that is not one of the conditions. Kept as it is. */
  note?: string;
};

export const ADS_RULE_CONDITION_OPTIONS: ReadonlyArray<{
  value: Exclude<AdsRuleConditionKind, 'other'>;
  label: string;
}> = [
  { value: 'none', label: 'No special condition' },
  { value: 'monthly_free', label: 'A number free each month' },
  { value: 'sgt_free', label: 'Free for the scheduled ground time' },
  { value: 'remote_bay_free', label: 'Free at a remote bay' },
  { value: 'contact_bay_free', label: 'Free at a contact bay' },
  { value: 'on_request', label: 'Charged on request only' },
];

/** Yearly-increase tag the rate script appends to a remark, e.g. " CYI:2026-04-01:5:1". */
const CYI_TAG = /\s*CYI:\S+/g;

function splitRemark(remarks: unknown): { text: string; tags: string } {
  const raw = String(remarks ?? '');
  const tags = (raw.match(CYI_TAG) ?? []).map((tag) => tag.trim()).join(' ');
  const text = raw.replace(CYI_TAG, '').replace(/\s+/g, ' ').trim();
  return { text, tags };
}

/** Condition the engine will apply for this remark. */
export function parseAdsRuleCondition(remarks: unknown): AdsRuleCondition {
  const { text } = splitRemark(remarks);
  if (!text) return { kind: 'none' };
  if (/^FOC for SGT( time)?\.?$/i.test(text)) return { kind: 'sgt_free' };
  const bay = text.match(/^FOC for (remote|contact) bay\.?$/i);
  if (bay) return { kind: bay[1].toLowerCase() === 'remote' ? 'remote_bay_free' : 'contact_bay_free' };
  const pool = text.match(/^(\d{1,6}) per month\b/i);
  if (pool && Number(pool[1]) > 0) return { kind: 'monthly_free', monthlyFree: Number(pool[1]) };
  if (/^charged on request only\.?$/i.test(text)) return { kind: 'on_request' };
  return { kind: 'other', note: text };
}

/**
 * Remark to save for a condition. The yearly-increase tag on the old remark is
 * carried over. Returns undefined when there is nothing to save.
 */
export function buildAdsRuleRemark(
  condition: AdsRuleCondition,
  previousRemarks?: unknown,
): string | undefined {
  const { tags } = splitRemark(previousRemarks);
  let text = '';
  switch (condition.kind) {
    case 'sgt_free':
      text = 'FOC for SGT time';
      break;
    case 'remote_bay_free':
      text = 'FOC for Remote Bay';
      break;
    case 'contact_bay_free':
      text = 'FOC for Contact bay';
      break;
    case 'monthly_free': {
      const count = Math.floor(Number(condition.monthlyFree));
      text = Number.isFinite(count) && count > 0 ? `${Math.min(count, 999999)} per month` : '';
      break;
    }
    case 'on_request':
      text = 'Charged on request only';
      break;
    case 'other':
      text = String(condition.note ?? '').trim();
      break;
    default:
      text = '';
  }
  const joined = [text, tags].filter(Boolean).join(' ').trim();
  return joined || undefined;
}

/** Short words for a rule's condition, for lists. Empty when there is none. */
export function describeAdsRuleCondition(remarks: unknown): string {
  const condition = parseAdsRuleCondition(remarks);
  switch (condition.kind) {
    case 'monthly_free':
      return `${condition.monthlyFree} free each month`;
    case 'sgt_free':
      return 'Free for the scheduled ground time';
    case 'remote_bay_free':
      return 'Free at a remote bay';
    case 'contact_bay_free':
      return 'Free at a contact bay';
    case 'on_request':
      return 'Charged on request only';
    case 'other':
      return condition.note ?? '';
    default:
      return '';
  }
}
