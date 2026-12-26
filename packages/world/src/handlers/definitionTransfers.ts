/**
 * `definition-transfers` command handler and applier (Track D).
 *
 * The schedule is definition data; the handler only asks which rules are due at an instant and
 * turns each into one posting. Residents cannot supply an amount, a target or a cadence: the
 * command carries a command identity, never a claim. All postings of a period are built before
 * any event is returned, and the applier credits exactly the account the event names.
 */
import { applyEnterpriseCommerceCash } from '@aivilization/enterprise';
import {
  assertMoneySupplyDelta,
  definitionTransferBoundariesBetween,
  dueDefinitionTransferRules,
  postDefinitionTransfers,
  type DefinitionTransferSchedule,
} from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { DefinitionTransferPostedPayload, W1EventOf } from '../w1Events';
import type { WorldProjection } from '../projection';
import { cowSet } from '../projectionDraft';

export type DefinitionTransferCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
};

export type DefinitionTransferHandlerInput = {
  readonly command: DefinitionTransferCommand;
  readonly schedule: DefinitionTransferSchedule;
  readonly at: number;
  readonly eligiblePeople: number;
  readonly filledOffices: number;
  readonly nextSequence: number;
  /** Explicit period override for replay; absent derives it from `at`. */
  readonly period?: string;
  readonly periodIndex?: number;
  /**
   * The instant already settled. Present, every period boundary in `(from, at]` is posted in
   * order, so a step that jumps over a boundary still pays it, and a boundary at or before `from`
   * is never paid twice. Absent, only a boundary exactly at `at` is due.
   */
  readonly from?: number;
  /**
   * The projection the period is posted onto. Present, a rule whose account is not in it (a
   * remittance recipient who has died, a closed household account) is not paid this period
   * instead of producing an event the applier must refuse; the rest of the period still posts.
   */
  readonly projection?: WorldProjection;
  /** Who else of a household receives what is sent to it once its named recipient is no more. */
  readonly householdMembers?: (householdId: string) => readonly string[];
};

/**
 * The events one period posts. Empty when no rule is due. The caller commits them together: the
 * list is built from a complete walk of the schedule, so a rejected rule cannot leave half a
 * period credited.
 */
export function planDefinitionTransferEvents(
  input: DefinitionTransferHandlerInput,
): W1EventOf<'DefinitionTransferPosted'>[] {
  const boundaries =
    input.from === undefined
      ? dueDefinitionTransferRules(input.schedule, input.at).length === 0
        ? []
        : [input.at]
      : [
          ...new Set(
            input.schedule.rules.flatMap((rule) =>
              definitionTransferBoundariesBetween(rule.cadence, input.from!, input.at),
            ),
          ),
        ].sort((left, right) => left - right);
  const isOpen = (residentId: string) =>
    definitionTransferAccountOpen(input.projection!, `agent:${residentId}`);
  const rules =
    input.projection === undefined
      ? input.schedule.rules
      : input.schedule.rules.map((rule) => {
          const { householdId, recipientResidentId: named } = rule;
          if (named === undefined || householdId === undefined || isOpen(named)) return rule;
          const next = input.householdMembers?.(householdId).find(isOpen);
          return next === undefined ? rule : { ...rule, recipientResidentId: next };
        });
  const postings = boundaries.flatMap((at) =>
    postDefinitionTransfers({
      schedule: { ...input.schedule, rules },
      at,
      eligiblePeople: input.eligiblePeople,
      filledOffices: input.filledOffices,
      ...(input.period === undefined ? {} : { period: input.period }),
      ...(input.periodIndex === undefined ? {} : { periodIndex: input.periodIndex }),
      ...(input.projection === undefined
        ? {}
        : {
            accountOpen: (accountId: string) =>
              definitionTransferAccountOpen(input.projection!, accountId),
          }),
    }),
  );
  return postings.map((posting, offset) =>
    createEventEnvelope({
      id: `${input.command.id}:event:${offset}`,
      simulationId: input.command.simulationId,
      commandId: input.command.id,
      type: 'DefinitionTransferPosted',
      occurredAt: posting.at,
      sequence: input.nextSequence + offset,
      payload: {
        ruleId: posting.ruleId,
        kind: posting.kind,
        period: posting.period,
        amount: posting.amount,
        accountId: posting.accountId,
        ...(posting.householdId === undefined ? {} : { householdId: posting.householdId }),
        ...(posting.sender === undefined ? {} : { sender: posting.sender }),
        at: posting.at,
        transaction: posting.transaction,
      },
    }),
  );
}

function splitAccountId(accountId: string): { sector: string; id: string } {
  const separator = accountId.indexOf(':');
  return {
    sector: separator < 0 ? accountId : accountId.slice(0, separator),
    id: separator < 0 ? '' : accountId.slice(separator + 1),
  };
}

/** True when the projection holds the account a posting would credit (what `credit` accepts). */
export function definitionTransferAccountOpen(
  projection: WorldProjection,
  accountId: string,
): boolean {
  const { sector, id } = splitAccountId(accountId);
  if (sector === 'treasury') return true;
  if (sector === 'agent') return projection.agents[id] !== undefined;
  if (sector === 'enterprise') return projection.enterprises[id] !== undefined;
  return false;
}

function credit(
  projection: WorldProjection,
  payload: DefinitionTransferPostedPayload,
): WorldProjection {
  const { sector, id } = splitAccountId(payload.accountId);
  if (sector === 'treasury')
    return { ...projection, treasury: (projection.treasury ?? 0) + payload.amount };
  if (sector === 'agent') {
    const agent = projection.agents[id];
    if (agent === undefined) throw new Error('definition-transfer-unknown-account');
    return {
      ...projection,
      agents: cowSet('agents', projection.agents, id, {
        ...agent,
        balance: agent.balance + payload.amount,
      }),
    };
  }
  if (sector === 'enterprise') {
    const enterprise = projection.enterprises[id];
    if (enterprise === undefined) throw new Error('definition-transfer-unknown-account');
    return {
      ...projection,
      enterprises: cowSet(
        'enterprises',
        projection.enterprises,
        id,
        applyEnterpriseCommerceCash(enterprise, payload.amount, 'running'),
      ),
    };
  }
  throw new Error('definition-transfer-unknown-account');
}

/**
 * Applies one posting: the named town account receives `amount`, the money supply rises by the
 * same amount because the money came from outside. The recorded transaction is checked against
 * that delta, so a corrupted event fails instead of quietly changing the ledger.
 */
export function applyDefinitionTransferPosted(
  projection: WorldProjection,
  event: W1EventOf<'DefinitionTransferPosted'>,
): WorldProjection {
  const payload = event.payload;
  if (payload.transaction === undefined) throw new Error('definition-transfer-missing-transaction');
  assertMoneySupplyDelta({ transaction: payload.transaction, moneySupplyDelta: payload.amount });
  const credited = credit(projection, payload);
  return { ...credited, moneySupply: projection.moneySupply + payload.amount };
}
