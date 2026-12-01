import type { AccountingTransaction } from '@aivilization/economy';
import type {
  LaborPayPolicy,
  PublicLaborState,
  PublicLaborEvent,
  PublicLaborBody,
  PublicLaborBodyPolicy,
  PublicLaborPolicy,
} from '@aivilization/society';
export type PublicLaborConfiguration = {
  /** resident-public-labor-v2 (treasury-prefunded), or v3 (paid as earned) under public-services-v1. */
  readonly policy: PublicLaborPolicy;
  readonly sourceId: 'initial-public-employment-v1';
  readonly pay: LaborPayPolicy;
  readonly body: PublicLaborBodyPolicy;
  readonly effort: { readonly energyCostPerHour: number; readonly satietyCostPerHour: number };
  readonly locationIds: readonly string[];
  readonly occupationWages: Readonly<Record<string, number>>;
};
export type PublicLaborWorldState = {
  readonly configuration: PublicLaborConfiguration;
  readonly process: PublicLaborState;
};
export type PublicLaborCommittedPayload = {
  readonly policyVersion: PublicLaborPolicy['version'];
  readonly actorId: string;
  readonly events: readonly PublicLaborEvent[];
  readonly body?: PublicLaborBody;
  readonly transactions: readonly AccountingTransaction[];
};
