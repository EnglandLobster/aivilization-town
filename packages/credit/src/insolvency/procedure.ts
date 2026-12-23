const DAY_MS = 86_400_000;

export type InsolvencyDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const ok = <T>(value: T): InsolvencyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): InsolvencyDecision<T> => ({ accepted: false, reason });
