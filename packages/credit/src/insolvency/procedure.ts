/**
 * `insolvency-procedure-v2`: the case aggregate and its decisions (RFC W3 §4 D5, invariants 4–5).
 *
 * The code only runs the procedure. A creditor holding a verified default fact (or the debtor)
 * files; a sitting judge who is not a party accepts on procedural grounds; the claims window opens;
 * the administrator admits or disputes claims and a judge rules on a dispute; a plan is filed and
 * voted by priority group (count majority and the definition's amount share, no cramdown); then
 * the case liquidates through the auction ladder or reorganizes under the plan, distributes by the
 * five-member priority set and closes. A small estate skips the vote.
 *
 * Every decision is pure over the committed case and its inputs: no clock, no randomness, no I/O.
 * The fold (`applyInsolvency*`) applies exactly what a decision returned, so a replay never decides.
 */
import {
  INSOLVENCY_DEBTOR_KINDS,
  INSOLVENCY_PRIORITY_TIERS,
  type InsolvencyClaim,
  type InsolvencyDebtorKind,
  type InsolvencyDistribution,
  type InsolvencyPlan,
  type InsolvencyPriorityTier,
  type InsolvencyProcedureRecord,
  type InsolvencyProcedureTerms,
  INSOLVENCY_PROCEDURE_VERSION,
} from './contracts';
import type { AdjudicatedGrant } from '@aivilization/authority';

const DAY_MS = 86_400_000;

export type InsolvencyDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const ok = <T>(value: T): InsolvencyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): InsolvencyDecision<T> => ({ accepted: false, reason });
