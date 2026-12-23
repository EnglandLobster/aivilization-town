/**
 * `court-custody-v1`: the custody ledger and its decisions (RFC W3 §4 D4).
 *
 * A custody account is a domestic circulating account held for a case, a procedure or an
 * adjudication. These pure decisions answer only "may this money move into or out of this
 * account?"; the applier moves the balance the decision allowed. Money never appears or disappears
 * here: a deposit is debited from a named payer and a release is credited to named payees, so the
 * account stays inside "money held = money supply" at every step.
 *
 * A release is discretionary (D4): only a releaser the opening fact named (the court, the agreed
 * adjudicator, an insolvency administrator) may divide the balance, and never beyond it.
 */
import { refusal } from '@aivilization/sim-core';
import {
  COURT_CUSTODY_VERSION,
  CUSTODY_SUBJECT_KINDS,
  type CourtCustodyAccount,
  type CustodySubjectKind,
} from './custody';

export type CustodyDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const ok = <T>(value: T): CustodyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): CustodyDecision<T> => ({ accepted: false, reason });
