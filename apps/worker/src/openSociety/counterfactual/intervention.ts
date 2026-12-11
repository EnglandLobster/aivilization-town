/**
 * `counterfactual-lab-v1`: an operator's controlled outside shock on one arm of an experiment
 * (Pokhara's random cash transfer, done on a forked town so the control arm is the same world up to
 * the fork). It lives outside the residents' reach: no capability, no context slice, no tool.
 *
 * A windfall pays `amount` to a seeded share of the living residents from one named outside account
 * (`external:counterfactual-intervention`). Each payment is a `DefinitionTransferPosted` fact of kind
 * `intervention` carrying a balanced transaction, so the money supply rises by exactly what arrived
 * from outside, the balance of payments records it as a transfer, and a replay from genesis reaches
 * the same state. Who is treated is a pure function of the seed and the sorted resident IDs, and the
 * commit records the seed, the share and both lists.
 */
import { createHash } from 'node:crypto';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

export const COUNTERFACTUAL_LAB_VERSION = 'counterfactual-lab-v1';
/** The commit capability an intervention is recorded under; the read side finds it by this. */
export const INTERVENTION_CAPABILITY = 'experiment.intervention';
export const INTERVENTION_SOURCE = 'counterfactual-intervention';

export type WindfallInput = {
  /** A stable name for this intervention; its request id is `intervention:<id>`. */
  readonly interventionId: string;
  readonly seed: string;
  /** Share of the living residents treated, (0, 1]. */
  readonly share: number;
  /** Money each treated resident receives, in the town's money unit. */
  readonly amount: number;
};

export type WindfallRecord = WindfallInput & {
  readonly version: typeof COUNTERFACTUAL_LAB_VERSION;
  readonly kind: 'windfall';
  readonly at: number;
  readonly treated: readonly string[];
  readonly control: readonly string[];
  readonly total: number;
};

const ID = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** Who is treated: the residents with the lowest seeded hash, the same for the same seed. */
export function treatedResidents(
  ids: readonly string[],
  seed: string,
  share: number,
): readonly string[] {
  const count = Math.round(ids.length * share);
  const rank = (id: string) => createHash('sha256').update(`${seed}\n${id}`).digest('hex');
  return [...ids]
    .sort((a, b) => rank(a).localeCompare(rank(b)) || a.localeCompare(b, 'en'))
    .slice(0, count)
    .sort((a, b) => a.localeCompare(b, 'en'));
}

/** The facts one windfall commits, and its record; throws on a malformed input. */
export function planWindfall(
  state: OpenSocietyState,
  manifest: Pick<OpenSocietyManifest, 'simulationId'>,
  input: WindfallInput,
): { readonly events: readonly WorldEvent[]; readonly record: WindfallRecord } {
  if (!ID.test(input.interventionId)) throw new Error('intervention-id-invalid');
  if (input.seed.trim() === '') throw new Error('intervention-seed-required');
  if (!(input.share > 0 && input.share <= 1)) throw new Error('intervention-share-out-of-range');
  if (!(Number.isFinite(input.amount) && input.amount > 0 && input.amount <= 1e9))
    throw new Error('intervention-amount-out-of-range');
  const living = Object.keys(state.residents)
    .filter(
      (id) => state.residents[id]?.deceased === undefined && state.world.agents[id] !== undefined,
    )
    .sort((a, b) => a.localeCompare(b, 'en'));
  const treated = treatedResidents(living, input.seed, input.share);
  if (treated.length === 0) throw new Error('intervention-treats-nobody');
  const chosen = new Set(treated);
  const at = state.world.clock.now;
  const commandId = `intervention:${input.interventionId}`;
  const events = treated.map((residentId, offset) => {
    const transaction = createMoneyTransfer({
      transactionId: `${commandId}:${residentId}`,
      // `transfer` is the balance-of-payments category word.
      reason: 'counterfactual-intervention-transfer',
      from: economicAccount('external', INTERVENTION_SOURCE),
      to: economicAccount('agent', residentId),
      amount: input.amount,
    });
    return createEventEnvelope({
      id: `${commandId}:event:${offset}`,
      simulationId: manifest.simulationId,
      commandId,
      type: 'DefinitionTransferPosted',
      occurredAt: at,
      sequence: state.worldSequence + 1 + offset,
      payload: {
        ruleId: commandId,
        kind: 'intervention' as const,
        period: `at:${at}`,
        amount: input.amount,
        accountId: `agent:${residentId}`,
        at,
        transaction,
      },
    });
  });
  return {
    events,
    record: {
      version: COUNTERFACTUAL_LAB_VERSION,
      kind: 'windfall',
      ...input,
      at,
      treated,
      control: living.filter((id) => !chosen.has(id)),
      total: input.amount * treated.length,
    },
  };
}
