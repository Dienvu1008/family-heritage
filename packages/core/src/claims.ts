/**
 * Fact / Claim / Evidence lifecycle.
 *
 * A claim is one assertion of a value for (subject, field), e.g. birth date = 1912 per a handwritten book.
 * The value and its reliability are separate: `confidence` describes evidence quality; `status` describes
 * governance (who can see it, whether it is the clan's official value).
 */
export const CLAIM_FIELDS = [
  'FULL_NAME', 'OTHER_NAME', 'SEX', 'BIRTH_DATE', 'BIRTH_PLACE', 'DEATH_DATE', 'DEATH_PLACE',
  'OCCUPATION', 'BIOGRAPHY', 'GENERATION_NUMBER', 'ORDER_AMONG_SIBLINGS',
] as const;
export type ClaimField = (typeof CLAIM_FIELDS)[number];
export const DATE_FIELDS: ReadonlySet<ClaimField> = new Set(['BIRTH_DATE', 'DEATH_DATE']);

export const CONFIDENCE = ['VERIFIED', 'REPORTED', 'PENDING_VERIFICATION', 'UNCERTAIN', 'DISPUTED', 'UNKNOWN'] as const;
export type Confidence = (typeof CONFIDENCE)[number];

export const CLAIM_STATUS = ['PERSONAL', 'PROPOSED', 'OFFICIAL', 'REJECTED', 'WITHDRAWN', 'SUPERSEDED'] as const;
export type ClaimStatus = (typeof CLAIM_STATUS)[number];

export type ClaimTransition = 'SUBMIT' | 'APPROVE' | 'REJECT' | 'WITHDRAW' | 'SUPERSEDE' | 'REOPEN';
/** Who may trigger each transition: owner (author) or reviewer (claim.review in scope). */
export const TRANSITIONS: Record<ClaimTransition, { from: readonly ClaimStatus[]; to: ClaimStatus; by: 'OWNER' | 'REVIEWER' | 'SYSTEM' }> = {
  SUBMIT:    { from: ['PERSONAL', 'WITHDRAWN', 'REJECTED'], to: 'PROPOSED',   by: 'OWNER' },
  WITHDRAW:  { from: ['PROPOSED'],                          to: 'WITHDRAWN',  by: 'OWNER' },
  APPROVE:   { from: ['PROPOSED'],                          to: 'OFFICIAL',   by: 'REVIEWER' },
  REJECT:    { from: ['PROPOSED'],                          to: 'REJECTED',   by: 'REVIEWER' },
  // Only as a side effect of approving another claim for the same subject+field.
  SUPERSEDE: { from: ['OFFICIAL'],                          to: 'SUPERSEDED', by: 'SYSTEM' },
  REOPEN:    { from: ['REJECTED'],                          to: 'PERSONAL',   by: 'OWNER' },
};

export function nextStatus(from: ClaimStatus, t: ClaimTransition): ClaimStatus | null {
  const rule = TRANSITIONS[t];
  return rule.from.includes(from) ? rule.to : null;
}

/** Visible beyond the author: proposals (for review/discussion), official and historical values. */
export const SHARED_CLAIM_STATUS: ReadonlySet<ClaimStatus> = new Set(['PROPOSED', 'OFFICIAL', 'SUPERSEDED']);
