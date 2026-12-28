import type { EarnedCompensationSocial } from './earnedCompensation';
import type { AccountingTransaction } from '@aivilization/economy';
import type { Requirement } from '@aivilization/industry';
import type { EarnedWageEstatePayment } from './earnedWageEstate';
import type { WorkPractice } from './workPractice';
import type { EarnedPayrollEvent } from '@aivilization/enterprise';
import type {
  EarnedLaborCompensation,
  LaborPayPolicy,
  ResidentLaborEvent,
  ResidentLaborPolicy,
  ResidentLaborState,
} from '@aivilization/society';

export type ResidentLaborConfiguration = {
  readonly policy: ResidentLaborPolicy;
  readonly effort: { readonly energyCostPerHour: number; readonly satietyCostPerHour: number };
  readonly critical: { readonly energy: number; readonly health: number };
  readonly pay: LaborPayPolicy;
};
export type ResidentLaborTerms = EarnedLaborCompensation & {
  /** `owner-own-firm`: a firm's owner working in it, for no wage (what it makes is the firm's). */
  readonly wageSource: 'recorded-employment-offer' | 'initial-wage-regime' | 'owner-own-firm';
};
/**
 * firm-production-v1: one line of the town's production table as a firm's work makes it. Inputs
 * leave the firm's stock and outputs (byproducts included) enter it, one whole unit for each
 * `workMs` of work done in the session; a unit the stock cannot supply inputs for is not made.
 */
export type FirmRecipe = {
  readonly id: string;
  readonly industryTag: string;
  readonly inputs: Readonly<Record<string, number>>;
  /** S1: input slots recognised by use requirements; absent on legacy recipes. */
  readonly inputRequirements?: readonly {
    readonly slotId: string;
    readonly requirement: Requirement;
  }[];
  readonly outputs: Readonly<Record<string, number>>;
  readonly workMs: number;
};
/** What a settlement of a production session made: units, and the goods that moved. */
export type FirmProductionMade = {
  readonly recipeId: string;
  readonly units: number;
  readonly consumed: Readonly<Record<string, number>>;
  readonly produced: Readonly<Record<string, number>>;
};
export type ResidentLaborWorldState = {
  readonly configuration: ResidentLaborConfiguration;
  readonly process: ResidentLaborState;
  readonly termsBySession: Readonly<Record<string, ResidentLaborTerms>>;
  readonly withheldCentsBySession: Readonly<Record<string, number>>;
  /** firm-production-v1: the recipe each production session makes (absent: none ever started). */
  readonly recipeBySession?: Readonly<Record<string, FirmRecipe>>;
  /** The line a shift waits to begin on, where its materials were on the way when it began. */
  readonly lineBySession?: Readonly<Record<string, string>>;
  /** What everybody has worked at each trade; absent until anybody has. */
  readonly practiceMs?: WorkPractice;
};
export type ResidentLaborEnabledPayload = {
  readonly configuration: ResidentLaborConfiguration;
  readonly enterprises: readonly {
    readonly enterpriseId: string;
    readonly event: EarnedPayrollEvent;
  }[];
};
export type ResidentLaborPayload = {
  readonly estatePayment?: EarnedWageEstatePayment;
  readonly policyVersion: ResidentLaborPolicy['version'];
  readonly actorId: string;
  readonly enterpriseId: string;
  readonly sessionId: string;
  readonly labor?: ResidentLaborEvent;
  readonly terms?: ResidentLaborTerms;
  readonly payroll: readonly EarnedPayrollEvent[];
  readonly withheldCents: number;
  readonly transactions: readonly AccountingTransaction[];
  readonly social?: EarnedCompensationSocial;
  /** firm-production-v1, on a session's start: the recipe it makes. */
  readonly recipe?: FirmRecipe;
  /** On the start of a shift that waits for materials: the line it is to make. */
  readonly line?: string;
  /** firm-production-v1: what this settlement made from the firm's stock into it. */
  readonly made?: FirmProductionMade;
};
