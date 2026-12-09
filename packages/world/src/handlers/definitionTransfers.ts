/**
 * `definition-transfers` command handler and applier (Track D).
 *
 * The schedule is definition data; the handler only asks which rules are due at an instant and
 * turns each into one posting. Residents cannot supply an amount, a target or a cadence: the
 * command carries a command identity, never a claim. All postings of a period are built before
 * any event is returned, and the applier credits exactly the account the event names.
 */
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
  const postings = boundaries.flatMap((at) =>
    postDefinitionTransfers({
      schedule: input.schedule,
      at,
      eligiblePeople: input.eligiblePeople,
      filledOffices: input.filledOffices,
      ...(input.period === undefined ? {} : { period: input.period }),
      ...(input.periodIndex === undefined ? {} : { periodIndex: input.periodIndex }),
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
        at: posting.at,
        transaction: posting.transaction,
      },
    }),
  );
}

function credit(
  projection: WorldProjection,
  payload: DefinitionTransferPostedPayload,
): WorldProjection {
  const separator = payload.accountId.indexOf(':');
  const sector = separator < 0 ? payload.accountId : payload.accountId.slice(0, separator);
  const id = separator < 0 ? '' : payload.accountId.slice(separator + 1);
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
      enterprises: cowSet('enterprises', projection.enterprises, id, {
        ...enterprise,
        balance: enterprise.balance + payload.amount,
      }),
    };
  }
  if (sector === 'collective') {
    const commonAccounts = projection.commonAccounts;
    const account = commonAccounts?.accounts[id];
    if (commonAccounts === undefined || account === undefined)
      throw new Error('definition-transfer-unknown-account');
    return {
      ...projection,
      commonAccounts: {
        ...commonAccounts,
        accounts: {
          ...commonAccounts.accounts,
          [id]: {
            ...account,
            balance: account.balance + payload.amount,
            revision: account.revision + 1,
          },
        },
      },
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
