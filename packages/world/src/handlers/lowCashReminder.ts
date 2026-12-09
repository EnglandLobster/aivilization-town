/**
 * The enterprise lifecycle "remind-only" world handler (W2a Track H, RFC §4 D18).
 *
 * A town that carries the frozen `remind-only` policy never closes a firm on a cash threshold. One
 * scan writes at most one private low-cash fact per firm; the fact is visible only to the owner and
 * no status, balance or closure follows. The legacy `auto-close` policy keeps its own handler and
 * bytes; this handler is a separate branch.
 */
import { evaluateLowCashReminder, type LowCashReminderPolicy } from '@aivilization/enterprise';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { lowCashReminderProjectionOf } from '../hApplier';
import type { HCommand, HHandlerResult } from './skillTiersV2';

/** One scan over every firm; produces reminders only, never a closure. */
export function handleLowCashReminderScanCommand(input: {
  readonly command: HCommand<unknown>;
  readonly projection: WorldProjection;
  readonly policy: LowCashReminderPolicy;
  readonly nextSequence: number;
}): HHandlerResult {
  const state = lowCashReminderProjectionOf(input.projection);
  const events: WorldEvent[] = [];
  const enterpriseIds = Object.keys(input.projection.enterprises).sort();
  for (const enterpriseId of enterpriseIds) {
    const enterprise = input.projection.enterprises[enterpriseId];
    if (enterprise === undefined) continue;
    const lastRemindedAt = state?.lastRemindedAt[enterpriseId];
    const reminder = evaluateLowCashReminder({
      enterprise,
      policy: input.policy,
      at: input.command.issuedAt,
      ...(lastRemindedAt === undefined ? {} : { lastRemindedAt }),
    });
    if (reminder === undefined) continue;
    events.push(
      createEventEnvelope({
        id: `${input.command.id}:event:${events.length}`,
        simulationId: input.command.simulationId,
        commandId: input.command.id,
        type: 'LowCashReminded',
        payload: {
          enterpriseId: reminder.enterpriseId,
          at: reminder.at,
          balance: reminder.balance,
          threshold: reminder.threshold,
        },
        occurredAt: input.command.issuedAt,
        sequence: input.nextSequence + events.length,
      }),
    );
  }
  return { status: 'accepted', events };
}
