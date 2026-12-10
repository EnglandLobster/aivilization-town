/**
 * The external-insurance bookkeeper (Track I1 adapter).
 *
 * The world handler decides; this module keeps the committed facts the next decision needs: which
 * policies exist (so a second cover on the same subject and term is refused), which claims were
 * already settled (so a claim id is never paid twice) and how much aggregate loss a stop-loss layer
 * has already seen. It is a fold over committed events, never a second source of truth.
 */
import type { LossFact } from '@aivilization/materials';
import type { InsurancePolicy } from '@aivilization/economy';
import type {
  InsuranceClaimRefusedPayload,
  InsuranceClaimSettledPayload,
  InsurancePolicyIssuedPayload,
} from '@aivilization/world';

export type LossFactValue = {
  readonly lossId: string;
  readonly subjectId: string;
  readonly at: number;
  readonly replacementValue: number;
};

export type InsuranceBook = {
  readonly policies: readonly InsurancePolicy[];
  readonly claims: readonly InsuranceClaimSettledPayload[];
  readonly refusals: readonly InsuranceClaimRefusedPayload[];
  readonly lossFacts: Readonly<Record<string, LossFactValue>>;
};

export function emptyInsuranceBook(): InsuranceBook {
  return { policies: [], claims: [], refusals: [], lossFacts: {} };
}

/** Records one issued policy; the caller passes the policy the quote produced. */
export function recordPolicy(book: InsuranceBook, policy: InsurancePolicy): InsuranceBook {
  return { ...book, policies: [...book.policies, policy] };
}

/** Rebinds the book from an issued event when the caller did not keep the quote object. */
export function policyFromEvent(
  payload: InsurancePolicyIssuedPayload,
  terms: {
    readonly termStart: number;
    readonly termEnd: number;
    readonly coverageLimit: number;
    readonly deductible: number;
    readonly replacementValue: number;
  },
): InsurancePolicy {
  return {
    policyId: payload.policyId,
    kind: payload.kind,
    quoteId: payload.quoteId,
    subjectId: payload.subjectId,
    termStart: terms.termStart,
    termEnd: terms.termEnd,
    coverageLimit: terms.coverageLimit,
    deductible: terms.deductible,
    replacementValue: terms.replacementValue,
    premium: payload.premium,
  };
}

/** Records one settled claim; a refusal is kept too, so the report can count it honestly. */
export function recordClaim(
  book: InsuranceBook,
  payload: InsuranceClaimSettledPayload,
): InsuranceBook {
  return { ...book, claims: [...book.claims, payload] };
}

export function recordRefusal(
  book: InsuranceBook,
  payload: InsuranceClaimRefusedPayload,
): InsuranceBook {
  return { ...book, refusals: [...book.refusals, payload] };
}

/** The claims already settled against one policy, for the duplicate and aggregate checks. */
export function priorClaimsFor(
  book: InsuranceBook,
  policyId: string,
): readonly { readonly claimId: string; readonly amount: number }[] {
  return book.claims
    .filter((claim) => claim.policyId === policyId)
    .map((claim) => ({ claimId: claim.claimId, amount: claim.amount }));
}

/** The aggregate committed loss a stop-loss policy has already attached, including refusals. */
export function aggregateLossFor(
  book: InsuranceBook,
  policyId: string,
  extraLosses: readonly LossFactValue[],
): number {
  const cited = new Set<string>();
  for (const claim of book.claims)
    if (claim.policyId === policyId) for (const id of claim.lossFactIds) cited.add(id);
  let total = 0;
  for (const id of cited) total += book.lossFacts[id]?.replacementValue ?? 0;
  for (const loss of extraLosses) total += loss.replacementValue;
  return total;
}

/** Adds committed loss facts to the book; a duplicate id is refused, never overwritten. */
export function addLossFacts(book: InsuranceBook, losses: readonly LossFact[]): InsuranceBook {
  const lossFacts = { ...book.lossFacts };
  for (const loss of losses) {
    if (lossFacts[loss.lossId] !== undefined) throw new Error(`duplicate-loss-fact:${loss.lossId}`);
    lossFacts[loss.lossId] = {
      lossId: loss.lossId,
      subjectId: loss.subjectId,
      at: loss.at,
      replacementValue: loss.replacementValue,
    };
  }
  return { ...book, lossFacts };
}
