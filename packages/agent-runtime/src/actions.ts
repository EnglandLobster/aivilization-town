import { type StatedRefusal } from '@aivilization/sim-core';
import type { CoreCommandType } from '@aivilization/sim-core';

export type ActionResourceEstimate = {
  readonly actionSeconds?: number;
  readonly energyCost?: number;
  readonly satietyCost?: number;
  readonly currencyCost?: number;
  readonly inventoryCosts?: Readonly<Record<string, number>>;
};

/**
 * A proposal may remain in the candidate set for traceability while being
 * ineligible for execution under the current read context. The simulator is
 * still authoritative; this marker only prevents a planner from repeatedly
 * selecting a condition it already knows cannot currently succeed.
 */
export type ActionAvailability = {
  readonly status: 'blocked';
  readonly reason: string;
};

export type ActionSynthesisContext = {
  readonly branchId?: string;
  readonly subtaskId?: string;
  readonly subtaskScore?: number;
  readonly strategicAlignment?: number;
  readonly branchUrgency?: number;
};

export type ActionSimulationTraceEvent = {
  readonly type: string;
  readonly sequence?: number;
  readonly summary?: string;
  readonly counterfactualStep?: number;
  readonly projectionEventCountBefore?: number;
  readonly projectionEventCountAfter?: number;
};

export type AtomicActionProposal<
  TCommandType extends string = CoreCommandType,
  TPayload = unknown,
> = {
  readonly id: string;
  readonly description: string;
  readonly commandType: TCommandType;
  readonly payload: TPayload;
  readonly priority?: number;
  readonly availability?: ActionAvailability;
  readonly resourceEstimate?: ActionResourceEstimate;
  readonly synthesisContext?: ActionSynthesisContext;
};

export type ActionSimulationResult =
  | {
      readonly status: 'accepted';
      readonly action: AtomicActionProposal;
      readonly traceEvents?: readonly ActionSimulationTraceEvent[];
    }
  | {
      readonly status: 'rejected';
      readonly action: AtomicActionProposal;
      readonly reason: string;
      /** The refusal with its facts, when its code has any. */
      readonly refusal?: StatedRefusal;
      readonly traceEvents?: readonly ActionSimulationTraceEvent[];
    };

export type ActionSimulator = (action: AtomicActionProposal) => ActionSimulationResult;

export type RepairPolicy = (input: {
  readonly rejectedAction: AtomicActionProposal;
  readonly reason: string;
  readonly refusal?: StatedRefusal;
}) => AtomicActionProposal | undefined;

export type ActionWithRepairResult =
  | {
      readonly status: 'accepted';
      readonly action: AtomicActionProposal;
      readonly traceEvents?: readonly ActionSimulationTraceEvent[];
    }
  | {
      readonly status: 'repaired';
      readonly originalAction: AtomicActionProposal;
      readonly repairedAction: AtomicActionProposal;
      readonly reason: string;
      readonly originalTraceEvents?: readonly ActionSimulationTraceEvent[];
      readonly repairedTraceEvents?: readonly ActionSimulationTraceEvent[];
    }
  | {
      readonly status: 'needs-replan';
      readonly action: AtomicActionProposal;
      readonly reason: string;
      readonly attemptedRepair?: AtomicActionProposal;
      readonly traceEvents?: readonly ActionSimulationTraceEvent[];
      readonly attemptedRepairTraceEvents?: readonly ActionSimulationTraceEvent[];
    };

export function simulateActionWithRepair(input: {
  readonly action: AtomicActionProposal;
  readonly simulate: ActionSimulator;
  readonly repair?: RepairPolicy;
}): ActionWithRepairResult {
  const firstResult = input.simulate(input.action);
  if (firstResult.status === 'accepted') {
    return firstResult;
  }

  const repairedAction = input.repair?.({
    rejectedAction: firstResult.action,
    reason: firstResult.reason,
    ...(firstResult.refusal === undefined ? {} : { refusal: firstResult.refusal }),
  });
  if (repairedAction === undefined) {
    return {
      status: 'needs-replan',
      action: firstResult.action,
      reason: firstResult.reason,
      ...(firstResult.traceEvents === undefined ? {} : { traceEvents: firstResult.traceEvents }),
    };
  }

  const repairedResult = input.simulate(repairedAction);
  if (repairedResult.status === 'accepted') {
    return {
      status: 'repaired',
      originalAction: firstResult.action,
      repairedAction: repairedResult.action,
      reason: firstResult.reason,
      ...(firstResult.traceEvents === undefined
        ? {}
        : { originalTraceEvents: firstResult.traceEvents }),
      ...(repairedResult.traceEvents === undefined
        ? {}
        : { repairedTraceEvents: repairedResult.traceEvents }),
    };
  }

  return {
    status: 'needs-replan',
    action: firstResult.action,
    attemptedRepair: repairedAction,
    reason: repairedResult.reason,
    ...(firstResult.traceEvents === undefined ? {} : { traceEvents: firstResult.traceEvents }),
    ...(repairedResult.traceEvents === undefined
      ? {}
      : { attemptedRepairTraceEvents: repairedResult.traceEvents }),
  };
}
