/**
 * `credit-guarantee-v1` world command handlers (W2a Track H).
 *
 * Giving a guarantee records the agreed obligation; it moves nothing. On breach, the handler asks
 * the pure guarantee ledger to resolve the chain against existing balances, then emits one recourse
 * fact per hop. Each hop only moves an existing balance and never exceeds the guarantee's cap, so
 * circulating money is unchanged.
 *
 * Visibility stays with the applier's per-contract predicate: a handler never hands one party a
 * guarantee they are not a party to.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  assertGuaranteeTerms,
  canViewGuarantee,
  resolveGuaranteeRecourse,
  type GuaranteeLedger,
  type GuaranteeTerms,
} from '@aivilization/credit';
import type { W2AEventPayloadByType, W2aEventType } from '../w2aEvents';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { guaranteeProjectionOf } from '../hApplier';
import type { HCommand, HHandlerResult } from './skillTiersV2';

const rejected = (reason: string): HHandlerResult => ({ status: 'rejected', reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

function hEvent<T extends W2aEventType>(
  command: HCommand<unknown>,
  offset: number,
  nextSequence: number,
  type: T,
  payload: W2AEventPayloadByType[T],
): Extract<WorldEvent, { readonly type: T }> {
  return createEventEnvelope({
    id: `${command.id}:event:${offset}`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    payload,
    occurredAt: command.issuedAt,
    sequence: nextSequence + offset,
  }) as Extract<WorldEvent, { readonly type: T }>;
}

/** Fold the committed slice back into the pure guarantee ledger. */
export function guaranteeLedgerOf(projection: WorldProjection): GuaranteeLedger {
  const state = guaranteeProjectionOf(projection);
  return {
    guarantees: state?.guarantees ?? {},
    recourses: state?.recourses ?? [],
  };
}

function accountExists(projection: WorldProjection, ownerId: string): boolean {
  return (
    projection.agents[ownerId] !== undefined ||
    projection.enterprises[ownerId] !== undefined ||
    ownerId === 'treasury'
  );
}

function balancesOf(projection: WorldProjection): Readonly<Record<string, number>> {
  const balances: Record<string, number> = {};
  for (const [id, agent] of Object.entries(projection.agents)) balances[id] = agent.balance;
  for (const [id, enterprise] of Object.entries(projection.enterprises))
    balances[id] = enterprise.balance;
  return balances;
}

/** Record a guarantee. Only the three named parties may ever see it. */
export function handleGuaranteeGivenCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): HHandlerResult {
  const terms = input.command.payload as GuaranteeTerms;
  try {
    assertGuaranteeTerms(terms);
  } catch (error) {
    return rejected(`guarantee:${error instanceof Error ? error.message : String(error)}`);
  }
  if (terms.maxAmount <= 0) return rejected('guarantee:invalid-cap');
  if (
    input.projection.agents[terms.debtorId] === undefined &&
    input.projection.enterprises[terms.debtorId] === undefined
  )
    return rejected(`guarantee:unknown-debtor:${terms.debtorId}`);
  if (!accountExists(input.projection, terms.guarantorId))
    return rejected(`guarantee:unknown-guarantor:${terms.guarantorId}`);
  if (!accountExists(input.projection, terms.creditorId))
    return rejected(`guarantee:unknown-creditor:${terms.creditorId}`);
  if (guaranteeProjectionOf(input.projection)?.guarantees[terms.guaranteeId] !== undefined)
    return rejected(`guarantee:duplicate:${terms.guaranteeId}`);
  const event = hEvent(input.command, 0, input.nextSequence, 'GuaranteeGiven', {
    guaranteeId: terms.guaranteeId,
    contractId: terms.contractId,
    at: input.command.issuedAt,
    change: 'given',
    terms: structuredClone(terms),
  });
  return { status: 'accepted', events: [event] };
}

export type GuaranteeRecourseHandlerResult =
  | {
      readonly status: 'accepted';
      readonly events: readonly WorldEvent[];
      readonly unpayable: number;
      readonly steps: readonly {
        readonly guaranteeId: string;
        readonly guarantorId: string;
        readonly creditorId: string;
        readonly amount: number;
      }[];
    }
  | { readonly status: 'rejected'; readonly reason: string };

const rejectedRecourse = (reason: string): GuaranteeRecourseHandlerResult => ({
  status: 'rejected',
  reason,
});

/** Resolve a default along the guarantee chain and emit one recourse fact per hop. */
export function handleGuaranteeRecourseCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): GuaranteeRecourseHandlerResult {
  const payload = input.command.payload as { guaranteeId?: unknown; amount?: unknown };
  if (!isName(payload.guaranteeId)) return rejectedRecourse('guarantee:invalid-id');
  if (typeof payload.amount !== 'number') return rejectedRecourse('guarantee:invalid-amount');
  const ledger = guaranteeLedgerOf(input.projection);
  const terms = ledger.guarantees[payload.guaranteeId];
  if (terms === undefined) return rejectedRecourse(`guarantee:unknown:${payload.guaranteeId}`);
  const resolution = resolveGuaranteeRecourse({
    ledger,
    guaranteeId: payload.guaranteeId,
    amount: payload.amount,
    at: input.command.issuedAt,
    balances: balancesOf(input.projection),
  });
  if (!resolution.accepted) return rejectedRecourse(resolution.reason);
  const events = resolution.value.steps.map((step, offset) =>
    hEvent(input.command, offset, input.nextSequence, 'GuaranteeRecourseTaken', {
      guaranteeId: step.guaranteeId,
      contractId: step.contractId,
      at: step.at,
      change: 'recourse',
      amount: step.amount,
    }),
  );
  return {
    status: 'accepted',
    events,
    unpayable: resolution.value.unpayable,
    steps: resolution.value.steps.map((step) => ({
      guaranteeId: step.guaranteeId,
      guarantorId: step.guarantorId,
      creditorId: step.creditorId,
      amount: step.amount,
    })),
  };
}

/** True only for a party to this guarantee; re-exported so a caller never invents its own rule. */
export function guaranteeVisibleTo(terms: GuaranteeTerms, viewerId: string): boolean {
  return canViewGuarantee(terms, viewerId);
}
