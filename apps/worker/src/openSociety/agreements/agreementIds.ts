import type { AgreementsState } from '@aivilization/agreements';

/** The next short id of a kind: A1, A2 … for agreements, C1 … for cases (deterministic). */
export function nextAgreementId(state: AgreementsState): string {
  return `A${Object.keys(state.agreements).length + 1}`;
}
export function nextCaseId(state: AgreementsState): string {
  return `C${Object.keys(state.cases).length + 1}`;
}
