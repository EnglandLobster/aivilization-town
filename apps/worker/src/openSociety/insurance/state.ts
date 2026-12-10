/**
 * The worker's insurance fold (W2b integration): committed policies, claims, refusals and loss
 * facts, so `insurance.claim` decides from committed state alone. A policy enters the book only
 * from an issued fact that carries its terms; nothing here moves money (the world applier does).
 */
import type { InsurancePolicy } from '@aivilization/economy';
import type { WorldEvent } from '@aivilization/world';
import {
  addLossFacts,
  emptyInsuranceBook,
  recordClaim,
  recordPolicy,
  recordRefusal,
  type InsuranceBook,
} from './book';

export function readInsuranceFamily(state: Readonly<Record<string, unknown>>): InsuranceBook {
  const book = state as Partial<InsuranceBook>;
  return book.policies === undefined ? emptyInsuranceBook() : (book as InsuranceBook);
}

export function applyInsuranceFamilyEvent(
  state: Readonly<Record<string, unknown>>,
  event: WorldEvent,
): Readonly<Record<string, unknown>> | undefined {
  if (event.type === 'InsurancePolicyIssued') {
    const policy: InsurancePolicy | undefined = event.payload.policy;
    if (policy === undefined) return undefined;
    return recordPolicy(readInsuranceFamily(state), structuredClone(policy));
  }
  if (event.type === 'InsuranceClaimSettled')
    return recordClaim(readInsuranceFamily(state), structuredClone(event.payload));
  if (event.type === 'InsuranceClaimRefused')
    return recordRefusal(readInsuranceFamily(state), structuredClone(event.payload));
  if (event.type === 'LossRecorded') {
    const book = readInsuranceFamily(state);
    if (book.lossFacts[event.payload.loss.lossId] !== undefined) return undefined;
    return addLossFacts(book, [event.payload.loss]);
  }
  return undefined;
}
