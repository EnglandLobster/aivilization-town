/**
 * `partnership-v1` world command handlers (W2a Track H).
 *
 * A partnership is a charter form: the handler asks the shared `authority` kernel whether the actor
 * may act for the firm, validates the definition's charter clauses, and emits the formation,
 * contribution and distribution facts. Contributions and surplus distributions are real balanced
 * transfers; the handler refuses when a real balance cannot cover the move (no minting).
 */
import { decideCharterOperation, type CharterKernel } from '@aivilization/authority';
import {
  partnershipContributionTransaction,
  partnershipDistributionTransaction,
  type PartnershipTerms,
} from '@aivilization/enterprise';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { W2AEventPayloadByType, W2aEventType } from '../w2aEvents';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { partnershipProjectionOf } from '../hApplier';
import type { HCommand, HHandlerResult } from './skillTiersV2';

/** The operations the enterprise context exposes to the shared charter kernel (opaque ids). */
export const PARTNERSHIP_OPERATIONS = {
  form: 'form-partnership',
  distributeProfit: 'distribute-partnership-profit',
  dissolve: 'dissolve-partnership',
} as const;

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

function authorized(input: {
  readonly kernel: CharterKernel;
  readonly actorId: string | undefined;
  readonly requesterRoleId: string;
  readonly operationId: string;
  readonly at: number;
}): HHandlerResult | undefined {
  if (!isName(input.actorId)) return rejected('partnership:actor-required');
  const decision = decideCharterOperation(input.kernel, {
    subjectId: input.kernel.subjectId,
    actorId: input.actorId,
    roleId: input.requesterRoleId,
    operationId: input.operationId,
    at: input.at,
  });
  return decision.allowed ? undefined : rejected(`charter:${decision.reason}`);
}

/** Form a partnership from a charter and real member contributions. */
export function handlePartnershipFormCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly kernel: CharterKernel;
  readonly nextSequence: number;
}): HHandlerResult {
  const payload = input.command.payload as {
    partnershipId?: unknown;
    enterpriseId?: unknown;
    requesterRoleId?: unknown;
    terms?: unknown;
  };
  if (!isName(payload.partnershipId) || !isName(payload.enterpriseId))
    return rejected('partnership:invalid-identity');
  if (!isName(payload.requesterRoleId)) return rejected('partnership:missing-role');
  if (payload.terms === undefined) return rejected('partnership:missing-terms');
  const terms = payload.terms as PartnershipTerms;
  const enterprise = input.projection.enterprises[payload.enterpriseId];
  if (enterprise === undefined)
    return rejected(`partnership:unknown-enterprise:${payload.enterpriseId}`);
  if (partnershipProjectionOf(input.projection)?.partnerships[payload.partnershipId] !== undefined)
    return rejected(`partnership:duplicate:${payload.partnershipId}`);
  const authorization = authorized({
    kernel: input.kernel,
    actorId: input.command.actorId,
    requesterRoleId: payload.requesterRoleId,
    operationId: PARTNERSHIP_OPERATIONS.form,
    at: input.command.issuedAt,
  });
  if (authorization !== undefined) return authorization;
  for (const member of terms.members) {
    const agent = input.projection.agents[member.memberId];
    if (agent === undefined) return rejected(`partnership:unknown-member:${member.memberId}`);
    if (agent.balance < member.contribution)
      return rejected(`partnership:insufficient-contribution:${member.memberId}`);
  }
  const contribution = partnershipContributionTransaction({
    partnershipId: payload.partnershipId,
    enterpriseId: payload.enterpriseId,
    terms,
  });
  if (!contribution.accepted) return rejected(contribution.reason);
  const formed = hEvent(input.command, 0, input.nextSequence, 'PartnershipFormed', {
    enterpriseId: payload.enterpriseId,
    partnershipId: payload.partnershipId,
    at: input.command.issuedAt,
    members: terms.members.map((member) => ({ ...member })),
    terms: structuredClone(terms),
  });
  const transferred = hEvent(
    input.command,
    1,
    input.nextSequence,
    'PartnershipContributionTransferred',
    {
      enterpriseId: payload.enterpriseId,
      partnershipId: payload.partnershipId,
      at: input.command.issuedAt,
      transaction: contribution.value,
    },
  );
  return { status: 'accepted', events: [formed, transferred] };
}

/** Distribute a surplus by the committed charter shares. */
export function handlePartnershipDistributionCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly kernel: CharterKernel;
  readonly nextSequence: number;
}): HHandlerResult {
  const payload = input.command.payload as {
    partnershipId?: unknown;
    total?: unknown;
    requesterRoleId?: unknown;
  };
  if (!isName(payload.partnershipId)) return rejected('partnership:invalid-id');
  if (typeof payload.total !== 'number') return rejected('partnership:invalid-total');
  if (!isName(payload.requesterRoleId)) return rejected('partnership:missing-role');
  const state = partnershipProjectionOf(input.projection);
  const partnership = state?.partnerships[payload.partnershipId];
  if (partnership === undefined) return rejected(`partnership:unknown:${payload.partnershipId}`);
  if (partnership.dissolvedAt !== undefined) return rejected('partnership:already-dissolved');
  if (partnership.terms === undefined) return rejected('partnership:terms-not-committed');
  const authorization = authorized({
    kernel: input.kernel,
    actorId: input.command.actorId,
    requesterRoleId: payload.requesterRoleId,
    operationId: PARTNERSHIP_OPERATIONS.distributeProfit,
    at: input.command.issuedAt,
  });
  if (authorization !== undefined) return authorization;
  const enterprise = input.projection.enterprises[partnership.enterpriseId];
  if (enterprise === undefined) return rejected(`partnership:unknown-enterprise`);
  if (enterprise.balance < payload.total) return rejected('partnership:insufficient-surplus');
  const distribution = partnershipDistributionTransaction({
    partnershipId: payload.partnershipId,
    enterpriseId: partnership.enterpriseId,
    terms: partnership.terms,
    total: payload.total,
    at: input.command.issuedAt,
  });
  if (!distribution.accepted) return rejected(distribution.reason);
  const event = hEvent(input.command, 0, input.nextSequence, 'PartnershipProfitDistributed', {
    enterpriseId: partnership.enterpriseId,
    partnershipId: payload.partnershipId,
    at: input.command.issuedAt,
    total: payload.total,
    shares: distribution.value.shares.map((share) => ({ ...share })),
    transaction: distribution.value.transaction,
  });
  return { status: 'accepted', events: [event] };
}

/** Dissolve a partnership and settle any remaining firm cash by its committed charter shares. */
export function handlePartnershipDissolveCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly kernel: CharterKernel;
  readonly nextSequence: number;
}): HHandlerResult {
  const payload = input.command.payload as {
    partnershipId?: unknown;
    requesterRoleId?: unknown;
  };
  if (!isName(payload.partnershipId)) return rejected('partnership:invalid-id');
  if (!isName(payload.requesterRoleId)) return rejected('partnership:missing-role');
  const state = partnershipProjectionOf(input.projection);
  const partnership = state?.partnerships[payload.partnershipId];
  if (partnership === undefined) return rejected(`partnership:unknown:${payload.partnershipId}`);
  if (partnership.dissolvedAt !== undefined) return rejected('partnership:already-dissolved');
  if (partnership.terms === undefined) return rejected('partnership:terms-not-committed');
  const authorization = authorized({
    kernel: input.kernel,
    actorId: input.command.actorId,
    requesterRoleId: payload.requesterRoleId,
    operationId: PARTNERSHIP_OPERATIONS.dissolve,
    at: input.command.issuedAt,
  });
  if (authorization !== undefined) return authorization;
  const enterprise = input.projection.enterprises[partnership.enterpriseId];
  if (enterprise === undefined) return rejected('partnership:unknown-enterprise');
  const total = enterprise.balance;
  let shares: readonly { readonly memberId: string; readonly amount: number }[] = [];
  let transaction;
  if (total > 0) {
    const distribution = partnershipDistributionTransaction({
      partnershipId: payload.partnershipId,
      enterpriseId: partnership.enterpriseId,
      terms: partnership.terms,
      total,
      at: input.command.issuedAt,
    });
    if (!distribution.accepted) return rejected(distribution.reason);
    shares = distribution.value.shares.map((share) => ({ ...share }));
    transaction = distribution.value.transaction;
  }
  const event = hEvent(input.command, 0, input.nextSequence, 'PartnershipDissolved', {
    enterpriseId: partnership.enterpriseId,
    partnershipId: payload.partnershipId,
    at: input.command.issuedAt,
    total,
    shares,
    ...(transaction === undefined ? {} : { transaction }),
  });
  return { status: 'accepted', events: [event] };
}
