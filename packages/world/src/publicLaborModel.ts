import type { AccountingTransaction } from '@aivilization/economy';
import type {
  LaborPayPolicy,
  ProvidedService,
  PublicLaborState,
  PublicLaborEvent,
  PublicLaborBody,
  PublicLaborBodyPolicy,
  PublicLaborPolicy,
} from '@aivilization/society';

/**
 * resident-public-labor-v4: one service post and the places it is worked at. The post's locations
 * are the world's places of the post's kind that are not under premises management, ascending.
 */
export type PublicLaborServicePost = {
  readonly service: ProvidedService;
  readonly occupations: readonly string[];
  readonly locationIds: readonly string[];
};
export type PublicLaborConfiguration = {
  /** resident-public-labor-v2 (treasury-prefunded), v3 (public services as earned), or v4 (posts). */
  readonly policy: PublicLaborPolicy;
  readonly sourceId: 'initial-public-employment-v1';
  readonly pay: LaborPayPolicy;
  readonly body: PublicLaborBodyPolicy;
  readonly effort: { readonly energyCostPerHour: number; readonly satietyCostPerHour: number };
  readonly locationIds: readonly string[];
  readonly occupationWages: Readonly<Record<string, number>>;
  /** resident-public-labor-v4 only: the posts this configuration serves. */
  readonly posts?: readonly PublicLaborServicePost[];
  /**
   * W4.F (W3 soak P2-3), chosen at founding: a resident who owns an active private enterprise is
   * not on the initial public payroll, so `world.work` refuses them (`public-labor-enterprise-owner`)
   * and a running shift ends when they become one. Absent in every town founded before it.
   */
  readonly enterpriseOwnersExcluded?: true;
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
