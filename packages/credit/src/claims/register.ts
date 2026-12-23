export type ClaimDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const ok = <T>(value: T): ClaimDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): ClaimDecision<T> => ({ accepted: false, reason });
