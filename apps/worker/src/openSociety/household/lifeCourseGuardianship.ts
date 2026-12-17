/**
 * Statutory guardianship at the household boundary (Track P, RFC §3 `society → authority`).
 *
 * This module supplies the real binding of `w2aPorts.GuardianshipPort` from the committed
 * life-course ledger, derives a guardian for a minor from the household register when none was
 * recorded, plans the guardian's household-inertia care (the guardian pays, the ward does not), and
 * turns an estate settlement that paid a ward into a statutory custody fact. It never decides that
 * a child should exist, never moves money itself, and never calls a ward's brain.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  WARD_CARE_KINDS,
  guardianAuthorizes,
  guardianOf,
  isWard,
  type GuardianshipOperation,
  type LifeCourseState,
  type WardCareKind,
} from '@aivilization/society';
import {
  householdCareAccountingTransaction,
  type GuardianshipPort,
  type ResidentEstateSettledPayload,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { activeKinIdsOf } from './householdRegistry';
import type { HouseholdRegistryState } from './householdTypes';
import { applyLifeCourseWorldEvent } from '../lifeCourseV2/ledger';

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The real guardianship port: the ledger's statutory record answers both questions. */
export function createLifeCourseGuardianshipPort(state: LifeCourseState): GuardianshipPort {
  return {
    guardianOf: (wardId) => guardianOf(state.guardianships, wardId),
    authorizes: (request) =>
      guardianAuthorizes(state.guardianships, {
        guardianId: request.guardianId,
        wardId: request.wardId,
        operationId: request.operationId,
      }),
  };
}

/**
 * The statutory guardian for a minor: an existing record wins; otherwise the lexicographically
 * first living adult kin. The choice is a derivation from committed household facts (kin links),
 * not a code preference for affection or a scoring model.
 */
function guardianForMinor(input: {
  readonly state: LifeCourseState;
  readonly registry: HouseholdRegistryState;
  readonly wardId: string;
  readonly isLiving: (residentId: string) => boolean;
  readonly isAdult: (residentId: string) => boolean;
}): string | undefined {
  const recorded = guardianOf(input.state.guardianships, input.wardId);
  if (recorded !== undefined) return recorded;
  return activeKinIdsOf(input.registry, input.wardId)
    .filter(
      (residentId) =>
        residentId !== input.wardId && input.isLiving(residentId) && input.isAdult(residentId),
    )
    .sort(cmp)[0];
}

/** The four things a ward's household does for them without thinking; each is one operation. */
export { WARD_CARE_KINDS };

const GUARDIAN_ROUTINE_VERSION = 'guardian-household-routine-v1' as const;

/** Routine ward-care unit costs in integer cents (`money-cents-v1`: 3 / 1 / 1 / 2 元). */
export const WARD_CARE_COST_CENTS: Readonly<Record<WardCareKind, number>> = {
  eat: 300,
  wear: 100,
  care: 100,
  schooling: 200,
};

const CARE_OPERATION: Readonly<Record<WardCareKind, GuardianshipOperation>> = {
  eat: 'ward-consumption',
  wear: 'ward-consumption',
  care: 'ward-care',
  schooling: 'ward-schooling',
};

type WardCarePlan = {
  readonly version: typeof GUARDIAN_ROUTINE_VERSION;
  readonly wardId: string;
  readonly guardianId: string;
  readonly kind: WardCareKind;
  readonly operationId: GuardianshipOperation;
  readonly payerId: string;
  readonly payeeId: string;
  readonly cost: number;
  /** Structured biography fact; code adds no narrative text. */
  readonly experience: {
    readonly kind: 'ward-care';
    readonly wardId: string;
    readonly careKind: WardCareKind;
    readonly at: number;
  };
};

type WardCareDecision =
  | { readonly accepted: true; readonly plan: WardCarePlan }
  | { readonly accepted: false; readonly reason: string };

/**
 * Plans one household-inertia act for a ward. The guardian's own balance pays; the ward's balance
 * is untouched. The port must authorize the operation, so a guardian cannot spend on a ward whose
 * statutory record does not cover it.
 */
export function planWardCare(input: {
  readonly state: LifeCourseState;
  readonly port: GuardianshipPort;
  readonly wardId: string;
  readonly guardianId: string;
  readonly kind: WardCareKind;
  readonly at: number;
  readonly payeeId: string;
  readonly guardianBalance: number;
}): WardCareDecision {
  const operationId = CARE_OPERATION[input.kind];
  if (input.port.guardianOf(input.wardId) !== input.guardianId)
    return { accepted: false, reason: `guardian-not-for-ward:${input.guardianId}` };
  if (!input.port.authorizes({ guardianId: input.guardianId, wardId: input.wardId, operationId }))
    return { accepted: false, reason: `guardian-not-authorized:${operationId}` };
  if (!isWard(input.state.guardianships, input.wardId))
    return { accepted: false, reason: `not-a-ward:${input.wardId}` };
  const cost = WARD_CARE_COST_CENTS[input.kind];
  if (!Number.isFinite(input.guardianBalance) || input.guardianBalance < cost)
    return { accepted: false, reason: `guardian-cannot-pay:${input.guardianId}` };
  return {
    accepted: true,
    plan: {
      version: GUARDIAN_ROUTINE_VERSION,
      wardId: input.wardId,
      guardianId: input.guardianId,
      kind: input.kind,
      operationId,
      payerId: input.guardianId,
      payeeId: input.payeeId,
      cost,
      experience: {
        kind: 'ward-care',
        wardId: input.wardId,
        careKind: input.kind,
        at: input.at,
      },
    },
  };
}

type MinorCustodyOutcome = {
  readonly state: LifeCourseState;
  readonly events: readonly WorldEvent[];
  readonly custodial: readonly {
    readonly wardId: string;
    readonly guardianId: string;
    readonly amount: number;
  }[];
  readonly skipped: readonly { readonly wardId: string; readonly reason: string }[];
};

/**
 * Records the statutory custody of an inheritance that the estate already paid into a ward's own
 * account. The money has already moved under the existing estate rule; this fact names the only
 * person who may operate on it (`inherit-cash`) and establishes the guardianship if the ward had
 * none yet. A ward with no living adult kin is skipped and reported, never given a guardian by
 * guess.
 */
export function planMinorInheritanceCustody(input: {
  readonly state: LifeCourseState;
  readonly settlement: ResidentEstateSettledPayload;
  readonly estateEventId: string;
  readonly registry: HouseholdRegistryState;
  readonly at: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly isLiving: (residentId: string) => boolean;
  readonly isAdult: (residentId: string) => boolean;
}): MinorCustodyOutcome {
  let state = input.state;
  const events: WorldEvent[] = [];
  const custodial: { wardId: string; guardianId: string; amount: number }[] = [];
  const skipped: { wardId: string; reason: string }[] = [];
  const paidToWard = new Map<string, number>();
  const isMinor = (residentId: string): boolean => {
    if (isWard(state.guardianships, residentId)) return true;
    const resident = state.residents[residentId];
    return resident !== undefined && resident.stage !== 'adult' && resident.stage !== 'elder';
  };
  for (const move of input.settlement.cash)
    if (move.to.kind === 'resident' && isMinor(move.to.id) && move.amount > 0)
      paidToWard.set(move.to.id, (paidToWard.get(move.to.id) ?? 0) + move.amount);
  for (const [wardId, amount] of [...paidToWard.entries()].sort(([a], [b]) => cmp(a, b))) {
    const guardianId = guardianForMinor({
      state,
      registry: input.registry,
      wardId,
      isLiving: input.isLiving,
      isAdult: input.isAdult,
    });
    if (guardianId === undefined) {
      skipped.push({ wardId, reason: 'no-statutory-guardian' });
      continue;
    }
    if (guardianOf(state.guardianships, wardId) === undefined) {
      const event = createEventEnvelope({
        id: `${input.requestId}:guardianship:${wardId}`,
        simulationId: input.simulationId,
        sequence: input.nextSequence + events.length,
        occurredAt: input.at,
        type: 'GuardianshipEstablished' as const,
        payload: {
          residentId: wardId,
          at: input.at,
          change: 'guardianship-established' as const,
          guardianId,
          wardId,
        },
      });
      events.push(event);
      state = applyLifeCourseWorldEvent(state, event);
    }
    const custody = createEventEnvelope({
      id: `${input.requestId}:custody:${wardId}`,
      simulationId: input.simulationId,
      sequence: input.nextSequence + events.length,
      occurredAt: input.at,
      type: 'GuardianshipCustodyRecorded' as const,
      payload: {
        wardId,
        guardianId,
        at: input.at,
        amount,
        sourceEventId: input.estateEventId,
        source: 'statutory' as const,
      },
    });
    events.push(custody);
    state = applyLifeCourseWorldEvent(state, custody);
    custodial.push({ wardId, guardianId, amount });
  }
  return { state, events, custodial, skipped };
}

/**
 * The money fact for one ward-care plan: a domestic transfer from the guardian to the named
 * resident payee. It uses the existing household-care transfer event, so the money supply is
 * unchanged and replay checks both balances; the ward's own account is never the payer.
 */
export function wardCarePaymentEvent(input: {
  readonly plan: WardCarePlan;
  readonly world: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): WorldEvent {
  const payer = input.world.agents[input.plan.payerId];
  const payee = input.world.agents[input.plan.payeeId];
  if (payer === undefined || payee === undefined)
    throw Error(`ward-care-party-missing:${input.plan.payerId}:${input.plan.payeeId}`);
  if (payer.balance < input.plan.cost) throw Error(`ward-care-unfunded:${input.plan.payerId}`);
  const transaction = householdCareAccountingTransaction({
    eventId: input.requestId,
    payerId: input.plan.payerId,
    beneficiaryId: input.plan.payeeId,
    amount: input.plan.cost,
  });
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.plan.experience.at,
    type: 'HouseholdCareTransferred' as const,
    payload: {
      payerId: input.plan.payerId,
      beneficiaryId: input.plan.payeeId,
      amount: input.plan.cost,
      payerPreviousBalance: payer.balance,
      payerNextBalance: payer.balance - input.plan.cost,
      beneficiaryPreviousBalance: payee.balance,
      beneficiaryNextBalance: payee.balance + input.plan.cost,
      reason: 'household-care-payment' as const,
      wardId: input.plan.wardId,
      careKind: input.plan.kind,
      ...(transaction === undefined ? {} : { transactions: [transaction] }),
    },
  });
}
