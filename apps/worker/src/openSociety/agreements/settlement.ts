/**
 * The settlement port of `agreements-v1`: what an agreement step moves, carried out by the town's own
 * commands on a running state, in order, inside one commit. Money moves in one
 * `ResidentAgreementSettled` world event (balanced transfers, the treasury for fines and fees),
 * goods through the world's hand-over (`AgentGiveResource`, both parties at one place), rights
 * through the institution's own two-party act. A refusal at any step refuses the whole step.
 */
import type { AgreementLeg } from '@aivilization/agreements';
import { agreementSettlementEvent, type WorldCommandPolicies } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { yuanOfCents } from '../units/humanUnits';
import { dispatchOpenWorldCommand } from '../worldTools';

export type SettlementPorts = {
  readonly policies: WorldCommandPolicies;
  /**
   * Runs an institution's own two-party act as its proposer, on `state`, consented by the
   * agreement's acceptance. Returns the act's effects or throws a `ToolRefusal`.
   */
  readonly performAct: (input: {
    readonly state: OpenSocietyState;
    readonly proposerId: string;
    readonly counterpartyId: string;
    readonly agreementId: string;
    readonly operation: string;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly requestId: string;
  }) => { readonly effects: OpenSocietyEffects; readonly data: unknown };
};

/**
 * Effects of consecutive steps in one commit: every event list concatenated in order, a whole-table
 * effect (a later step's table) replacing an earlier one. Steps never carry an explicit cross-family
 * order, so the town's fixed family order applies, as for any single command.
 */
export function mergeStepEffects(a: OpenSocietyEffects, b: OpenSocietyEffects): OpenSocietyEffects {
  if (a.effectOrder !== undefined || b.effectOrder !== undefined)
    throw new Error('agreement-step-with-explicit-effect-order');
  const out: Record<string, unknown> = { ...a };
  for (const [key, value] of Object.entries(b) as [string, unknown][]) {
    if (value === undefined) continue;
    const previous: unknown = out[key];
    out[key] =
      Array.isArray(previous) && Array.isArray(value)
        ? [...(previous as unknown[]), ...(value as unknown[])]
        : value;
  }
  return out;
}

type Transfer = { readonly from: string; readonly to?: string; readonly amountCents: number };

function settlementEffects(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  input: {
    readonly ref: string;
    readonly reason: 'agreement-leg' | 'obligation' | 'case' | 'filing-fee';
    readonly transfers: readonly Transfer[];
    readonly requestId: string;
  },
): OpenSocietyEffects {
  const decided = agreementSettlementEvent({
    projection: state.world,
    ref: input.ref,
    reason: input.reason,
    transfers: input.transfers.map((t) => ({
      from: t.from,
      ...(t.to === undefined ? {} : { to: t.to }),
      amount: yuanOfCents(t.amountCents),
    })),
    requestId: input.requestId,
    simulationId: manifest.simulationId,
    nextSequence: state.worldSequence + 1,
  });
  if (!decided.accepted)
    throw new ToolRefusal(
      decided.reason === 'insufficient-balance' ? 'not-enough-money' : decided.reason,
    );
  return { worldEvents: [decided.event] };
}

/** Money only (a ruling, a fee), after `before`. */
export function settleTransfers(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly ref: string;
  readonly reason: 'case' | 'filing-fee';
  readonly transfers: readonly Transfer[];
  readonly requestId: string;
  readonly before: OpenSocietyEffects;
}): OpenSocietyEffects {
  const running = applyOpenSocietyEffects(input.state, input.before);
  return mergeStepEffects(
    input.before,
    settlementEffects(running, input.manifest, {
      ref: input.ref,
      reason: input.reason,
      transfers: input.transfers,
      requestId: `${input.requestId}:${input.reason}`,
    }),
  );
}

const legText = (leg: AgreementLeg) =>
  leg.kind === 'pay'
    ? `pay ${yuanOfCents(leg.amountCents)}`
    : leg.kind === 'deliver'
      ? `deliver ${leg.quantity} ${leg.commodity}`
      : leg.kind === 'act'
        ? leg.summary
        : leg.text;

/** The immediate legs of an accepted agreement (or one obligation), after `before`. */
export function settleLegs(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly legs: readonly AgreementLeg[];
  readonly agreementId: string;
  readonly proposerId: string;
  readonly counterpartyId: string;
  readonly requestId: string;
  readonly ports: SettlementPorts;
  readonly before: OpenSocietyEffects;
  readonly reason?: 'agreement-leg' | 'obligation';
}): {
  readonly effects: OpenSocietyEffects;
  readonly summary: readonly string[];
  /** What each institution act returned, in leg order. */
  readonly acts: readonly unknown[];
} {
  let effects = input.before;
  const acts: unknown[] = [];
  let running = applyOpenSocietyEffects(input.state, effects);
  const add = (next: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, next);
    running = applyOpenSocietyEffects(running, next);
  };
  const pays = input.legs.flatMap((leg) =>
    leg.kind === 'pay' ? [{ from: leg.from, to: leg.to, amountCents: leg.amountCents }] : [],
  );
  if (pays.length > 0)
    add(
      settlementEffects(running, input.manifest, {
        ref: input.agreementId,
        reason: input.reason ?? 'agreement-leg',
        transfers: pays,
        requestId: `${input.requestId}:pay`,
      }),
    );
  input.legs.forEach((leg, index) => {
    if (leg.kind === 'deliver') {
      const events = dispatchOpenWorldCommand({
        state: running,
        manifest: input.manifest,
        policies: input.ports.policies,
        actorId: leg.from,
        requestId: `${input.requestId}:deliver-${index}`,
        commandType: 'AgentGiveResource',
        payload: {
          targetAgentId: leg.to,
          commodityName: leg.commodity,
          quantity: leg.quantity,
          note: `agreement ${input.agreementId}`,
        },
      });
      const refused = events.find((e) => e.type === 'ActionRejected');
      if (refused)
        throw new ToolRefusal('goods-not-handed-over', {
          reason: (refused.payload as { reason?: string }).reason,
          note: 'Goods change hands in person: both at one place, and the giver holds them.',
        });
      add({ worldEvents: events });
    } else if (leg.kind === 'act') {
      const act = input.ports.performAct({
        state: running,
        proposerId: input.proposerId,
        counterpartyId: input.counterpartyId,
        agreementId: input.agreementId,
        operation: leg.operation,
        payload: leg.payload,
        requestId: `${input.requestId}:act-${index}`,
      });
      add(act.effects);
      acts.push(act.data);
    }
  });
  return { effects, acts, summary: input.legs.filter((l) => l.kind !== 'deed').map(legText) };
}
