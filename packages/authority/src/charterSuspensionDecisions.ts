/**
 * The `adjudicated` grant producer and the suspension it triggers (RFC W3 §4 D5, invariant 5).
 *
 * The W2a kernel refuses to issue an `adjudicated` grant itself; this module is the only producer,
 * and it produces one only from a committed ruling (a case id the court accepted). Suspension takes
 * every active grant of the debtor at once, with the ruling that caused it. A restoration happens
 * only with a reorganization plan's fact; an adjudicated grant is usable only while its case is open
 * and only for the scope the ruling named.
 */
import type { CharterGrant } from './charterKernel';
import { ADJUDICATED_GRANT_VERSION, type AdjudicatedGrant } from './charterSuspension';
import type { CustodyDecision } from './custodyLedger';

const ok = <T>(value: T): CustodyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): CustodyDecision<T> => ({ accepted: false, reason });
