/**
 * `outside-insurance-v1` pricing and claims (Track I1, RFC W2b §4 D7).
 *
 * The port is a boundary, never a tap. Direct cover is priced from the worst reachable state over
 * the term (the caller evaluates the `premises` hazard law and passes the rate in, because
 * `economy` may not depend on `premises`); a stop-loss layer is priced by exact integer
 * convolution over the declared exposure list. Both premiums are `(1 + loading) × expected + fee`
 * rounded up, so IN1 and IN3 hold for every reachable state. A payout never exceeds the loss and a
 * loss never exceeds the port replacement value (IN2).
 *
 * A claim is always raised by the insured party with the committed loss facts it relies on. The
 * functions here decide and value; the world handler books the boundary flow and the applier moves
 * the money. No clock, randomness or I/O.
 */
import { assertOutsideInsuranceTerms, type OutsideInsuranceTerms } from './outsideInsurance';

export type InsurancePolicy = {
  readonly policyId: string;
  readonly kind: 'direct' | 'stop-loss';
  readonly quoteId: string;
  readonly subjectId: string;
  readonly termStart: number;
  readonly termEnd: number;
  readonly coverageLimit: number;
  readonly deductible: number;
  readonly replacementValue: number;
  readonly premium: number;
  readonly attachment?: number;
  readonly limit?: number;
};
