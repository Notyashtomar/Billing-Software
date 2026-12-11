/**
 * Special conditions on an ADS equipment rule.
 *
 * The billing engine reads the condition from the rule's Remarks wording
 * (`ads-rule-conditions.ts` on the server). A rule can carry more than one.
 * This file turns that wording into the checkboxes on the contract, and back,
 * so nobody has to type the exact phrase.
 */

export type AdsRuleSelection = {
  sgtFree: boolean;
  remoteBayFree: boolean;
  contactBayFree: boolean;
  /** Units free in the billing month. Null when that condition is off. */
  monthlyFree: number | null;
  onRequest: boolean;
  /** Wording that is not one of the conditions. Kept as it is. */
  note: string;
};

export const ADS_RULE_CONDITION_OPTIONS: ReadonlyArray<{
  key: keyof Pick<
    AdsRuleSelection,
    'monthlyFree' | 'sgtFree' | 'remoteBayFree' | 'contactBayFree' | 'onRequest'
  >;
  label: string;
}> = [
  { key: 'monthlyFree', label: 'A number free each month' },
  { key: 'sgtFree', label: 'Free for the scheduled ground time' },
  { key: 'remoteBayFree', label: 'Free at a remote bay' },
  { key: 'contactBayFree', label: 'Free at a contact bay' },
  { key: 'onRequest', label: 'Charged on request only' },
];

/** Yearly-increase tag the rate script appends to a remark, e.g. " CYI:2026-04-01:5:1". */
const CYI_TAG = /\s*CYI:\S+/g;

const PHRASES: ReadonlyArray<{ re: RegExp; apply: (selection: AdsRuleSelection, match: RegExpMatchArray) => void }> = [
  {
    re: /FOC for SGT(?: time)?/i,
    apply: (selection) => {
      selection.sgtFree = true;
    },
  },
  {
    re: /FOC for Remote Bay/i,
    apply: (selection) => {
      selection.remoteBayFree = true;
    },
  },
  {
    re: /FOC for Contact bay/i,
    apply: (selection) => {
      selection.contactBayFree = true;
    },
  },
  {
    re: /charged on request only/i,
    apply: (selection) => {
      selection.onRequest = true;
    },
  },
  {
    re: /(\d{1,6}) per month\b/i,
    apply: (selection, match) => {
      const count = Number(match[1]);
      if (count > 0) selection.monthlyFree = count;
    },
  },
];

function splitRemark(remarks: unknown): { text: string; tags: string } {
  const raw = String(remarks ?? '');
  const tags = (raw.match(CYI_TAG) ?? []).map((tag) => tag.trim()).join(' ');
  const text = raw.replace(CYI_TAG, '').replace(/\s+/g, ' ').trim();
  return { text, tags };
}

export function emptyAdsRuleSelection(): AdsRuleSelection {
  return {
    sgtFree: false,
    remoteBayFree: false,
    contactBayFree: false,
    monthlyFree: null,
    onRequest: false,
    note: '',
  };
}

/** Conditions the engine will apply for this remark. */
export function parseAdsRuleSelection(remarks: unknown): AdsRuleSelection {
  const { text } = splitRemark(remarks);
  const selection = emptyAdsRuleSelection();
  let rest = text;
  for (const phrase of PHRASES) {
    const match = rest.match(phrase.re);
    if (!match) continue;
    phrase.apply(selection, match);
    rest = rest.replace(match[0], ' ');
  }
  selection.note = rest
    .replace(/[.\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return selection;
}

function selectionPhrases(selection: AdsRuleSelection): string[] {
  const phrases: string[] = [];
  if (selection.sgtFree) phrases.push('FOC for SGT time');
  if (selection.remoteBayFree) phrases.push('FOC for Remote Bay');
  if (selection.contactBayFree) phrases.push('FOC for Contact bay');
  const count = Math.floor(Number(selection.monthlyFree));
  if (Number.isFinite(count) && count > 0) phrases.push(`${Math.min(count, 999999)} per month`);
  if (selection.onRequest) phrases.push('Charged on request only');
  return phrases;
}

/**
 * Remark to save for the ticked conditions. The yearly-increase tag on the old
 * remark is carried over. Returns undefined when there is nothing to save.
 */
export function buildAdsRuleRemark(
  selection: AdsRuleSelection,
  previousRemarks?: unknown,
): string | undefined {
  const { tags } = splitRemark(previousRemarks);
  const phrases = selectionPhrases(selection);
  const note = String(selection.note ?? '').trim();
  const text =
    phrases.length === 1 && !note
      ? phrases[0]
      : [...phrases, note].filter(Boolean).join('. ');
  const joined = [text, tags].filter(Boolean).join(' ').trim();
  return joined || undefined;
}

/** Short words for a rule's conditions, for lists. Empty when there are none. */
export function describeAdsRuleCondition(remarks: unknown): string {
  const selection = parseAdsRuleSelection(remarks);
  const parts: string[] = [];
  if (selection.monthlyFree != null) parts.push(`${selection.monthlyFree} free each month`);
  if (selection.sgtFree) parts.push('Free for the scheduled ground time');
  if (selection.remoteBayFree) parts.push('Free at a remote bay');
  if (selection.contactBayFree) parts.push('Free at a contact bay');
  if (selection.onRequest) parts.push('Charged on request only');
  if (selection.note) parts.push(selection.note);
  return parts.join('. ');
}
