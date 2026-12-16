/**
 * The settlement port of `agreements-v1`: what an agreement step moves, carried out by the town's own
 * commands on a running state, in order, inside one commit. Money moves in one
 * `ResidentAgreementSettled` world event (balanced transfers, the treasury for fines and fees),
 * goods through the world's hand-over (`AgentGiveResource`, both parties at one place), rights
 * through the institution's own two-party act. A refusal at any step refuses the whole step.
 */
import { yuanText } from '../units/humanUnits';
import { propertyShareOf } from '@aivilization/premises';
import {
  securitiesToRelease,
  type AgreementLeg,
  type Obligation,
  type SecurityRight,
} from '@aivilization/agreements';
import { createEventEnvelope, type CoreCommandType } from '@aivilization/sim-core';
import {
  agreementSettlementEvent,
  handlePropertyLien,
  handlePropertyLienRelease,
  handlePropertySecurityForeclosure,
  planMigrantWage,
  propertyRegistryOf,
  readW3CityProjection,
  type AgreementSettlementGoods,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand } from '../worldTools';
import { executeRoutineTool } from '../routines/routineTools';
import { sameShift } from '../routines/routineSpec';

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
    readonly reason: 'agreement-leg' | 'obligation' | 'case' | 'filing-fee' | 'security';
    readonly transfers: readonly Transfer[];
    readonly goods?: readonly AgreementSettlementGoods[];
    readonly requestId: string;
  },
): OpenSocietyEffects {
  const decided = agreementSettlementEvent({
    projection: state.world,
    ref: input.ref,
    reason: input.reason,
    // A payment owed to the town (`public`) goes into the treasury.
    transfers: input.transfers.map((t) => ({
      from: t.from,
      ...(t.to === undefined || t.to === PUBLIC_CREDITOR ? {} : { to: t.to }),
      amount: t.amountCents,
    })),
    ...(input.goods === undefined ? {} : { goods: input.goods }),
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

/** Whether `partyId` is an in-town migrant's boundary wallet (not yet a resident). */
export function isMigrantWalletParty(state: OpenSocietyState, partyId: string): boolean {
  const migrant = readW3CityProjection(state.world)?.migrants?.[partyId];
  return migrant !== undefined && migrant.residentId === undefined;
}

/**
 * A day's migrant wage owed by an employer to an in-town migrant's boundary wallet. The schedule
 * is an ordinary agreement obligation; only the boundary wallet's settlement stays a
 * `MigrantWagePaid` fact until migrants become ordinary parties (3.2). Undefined when the wallet
 * or employer is gone or the employer cannot pay now (the obligation then stays owed/defaults).
 */
export function migrantWageSettlementEffects(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly obligation: Obligation;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const o = input.obligation;
  if (o.content.kind !== 'money' || !isMigrantWalletParty(input.state, o.creditorId))
    return undefined;
  if (input.state.world.agents[o.debtorId] === undefined) return undefined;
  const plan = planMigrantWage({
    projection: input.state.world,
    visitorId: o.creditorId,
    employerId: o.debtorId,
    days: 1,
    paymentId: `${input.requestId}:wage`,
  });
  if (!plan.accepted || plan.payload.amount !== o.content.amountCents) return undefined;
  return {
    worldEvents: [
      createEventEnvelope({
        id: `${input.requestId}:paid`,
        simulationId: input.manifest.simulationId,
        type: 'MigrantWagePaid' as const,
        sequence: input.state.worldSequence + 1,
        occurredAt: input.state.world.clock.now,
        payload: plan.payload,
      }),
    ],
  };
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
    ? `pay ${yuanText(leg.amountCents)}`
    : leg.kind === 'pay-every'
      ? `pay ${yuanText(leg.amountCents)} every ${Math.round(leg.everyMs / 3_600_000)}h`
      : leg.kind === 'deliver'
        ? `deliver ${leg.quantity} ${leg.commodity}`
        : leg.kind === 'employ'
          ? `employ at ${leg.enterpriseId} as ${leg.occupation} for ${yuanText(leg.dailyCents)} a day`
          : leg.kind === 'act'
            ? leg.summary
            : leg.kind === 'habit'
              ? leg.summary
              : leg.kind === 'pledge'
                ? `pledge ${leg.asset.kind === 'goods' ? `${leg.asset.quantity} ${leg.asset.commodity}` : leg.asset.propertyId}`
                : leg.text;

/** The lien a property security right registers in the property registry. */
export const securityLienId = (securityId: string) => `lien:security:${securityId}`;

/** W3 property facts as world events, sequenced after the running state. */
export function propertyFacts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  requestId: string,
  facts: readonly { readonly type: string; readonly payload: unknown }[],
): OpenSocietyEffects {
  return {
    worldEvents: facts.map(
      (fact, index) =>
        createEventEnvelope({
          id: `${requestId}:${index}`,
          simulationId: manifest.simulationId,
          type: fact.type,
          occurredAt: state.world.clock.now,
          sequence: state.worldSequence + 1 + index,
          payload: fact.payload,
        }) as unknown as WorldEvent,
    ),
  };
}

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
  /** Every leg of the agreement (a property pledge's lien carries what it secures). */
  readonly agreementLegs?: readonly AgreementLeg[];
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
  // A debt owed to the town (an unpaid rent of its land) is paid into the treasury.
  const pays = input.legs.flatMap((leg) =>
    leg.kind === 'pay'
      ? [
          {
            from: leg.from,
            ...(leg.to === PUBLIC_CREDITOR ? {} : { to: leg.to }),
            amountCents: leg.amountCents,
          },
        ]
      : [],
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
      const bothAgents =
        running.world.agents[leg.from] !== undefined && running.world.agents[leg.to] !== undefined;
      if (!bothAgents) {
        // Enterprise and town public accounts deliver and receive through their own goods account.
        try {
          add(
            settlementEffects(running, input.manifest, {
              ref: input.agreementId,
              reason: input.reason ?? 'agreement-leg',
              transfers: [],
              goods: [
                {
                  from: leg.from,
                  to: leg.to,
                  commodity: leg.commodity,
                  quantity: leg.quantity,
                },
              ],
              requestId: `${input.requestId}:deliver-${index}`,
            }),
          );
        } catch (error) {
          if (error instanceof ToolRefusal)
            throw new ToolRefusal('goods-not-handed-over', {
              reason: error.reason,
              note: 'The goods account named by the agreement does not hold the goods or cannot receive them.',
            });
          throw error;
        }
      } else {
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
      }
    } else if (leg.kind === 'employ') {
      add({ worldEvents: employEvents(running, input, leg, index) });
    } else if (leg.kind === 'habit') {
      // The keeper's own habit from now on, written as they would write it themselves. A new shift
      // at a workplace where the keeper already keeps one with other hours is that shift moved:
      // the manager changed the hours of the same job, so the old ones go rather than clash.
      const moved =
        leg.spec.kind === 'commute-work'
          ? (running.residents[leg.from]?.routines ?? []).find(
              (routine) =>
                routine.status === 'active' &&
                routine.spec.kind === 'commute-work' &&
                routine.spec.placeId === leg.spec.placeId,
            )
          : undefined;
      const habit = executeRoutineTool(
        running,
        input.manifest,
        leg.from,
        'routines.set',
        moved === undefined || sameShift(moved.spec, leg.spec)
          ? leg.spec
          : { ...leg.spec, id: moved.id, expectedRevision: moved.revision },
        `${input.requestId}:habit-${index}`,
      );
      add(habit.effects);
      const kept = habit.data as { routine?: { id?: string }; already?: string } | undefined;
      // The same shift the keeper already has is that habit (no second one, no clash).
      acts.push({
        habit: kept?.routine?.id,
        ...(kept?.already === undefined ? {} : { already: kept.already }),
      });
    } else if (leg.kind === 'pledge') {
      const asset = leg.asset;
      if (asset.kind === 'goods') {
        // Nothing moves now; the grantor must hold the goods they pledge.
        const held = running.world.agents[leg.from]?.inventory[asset.commodity] ?? 0;
        if (held + 1e-9 < asset.quantity)
          throw new ToolRefusal('pledged-goods-not-held', {
            commodity: asset.commodity,
            held,
            pledged: asset.quantity,
          });
        return;
      }
      const record = propertyRegistryOf(running.world).records[asset.propertyId];
      if (record === undefined) throw new ToolRefusal('pledged-property-unknown');
      // A property held in shares is pledged share by share: the grantor's own share.
      const coOwned = record.shares !== undefined;
      if (coOwned ? propertyShareOf(record, leg.from) === 0 : record.holderId !== leg.from)
        throw new ToolRefusal('pledged-property-not-the-grantors');
      const securedCents = (input.agreementLegs ?? []).reduce(
        (sum, other) =>
          other.kind === 'pay' &&
          other.from === leg.from &&
          other.to === leg.to &&
          other.due !== undefined
            ? sum + other.amountCents
            : sum,
        0,
      );
      const lien = handlePropertyLien({
        projection: running.world,
        propertyId: asset.propertyId,
        lienId: securityLienId(
          `${input.agreementId}.${(input.agreementLegs ?? input.legs).indexOf(leg) + 1}`,
        ),
        kind: 'pledge',
        holderId: leg.to,
        amount: securedCents,
        at: running.world.clock.now,
        ...(coOwned ? { shareOf: leg.from } : {}),
      });
      if (!lien.accepted) throw new ToolRefusal(lien.reason);
      add(propertyFacts(running, input.manifest, `${input.requestId}:lien-${index}`, lien.facts));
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

/**
 * Continuing employment on acceptance: the worker joins the firm's roster at the agreed day wage,
 * through the firm's own commands (its posting at that wage, then the worker's joining); a posting
 * the firm had stands again afterwards at its own wage, one place fewer.
 */
function employEvents(
  state: OpenSocietyState,
  input: {
    readonly manifest: OpenSocietyManifest;
    readonly requestId: string;
    readonly ports: SettlementPorts;
  },
  leg: Extract<AgreementLeg, { kind: 'employ' }>,
  index: number,
): WorldEvent[] {
  const firm = state.world.enterprises[leg.enterpriseId];
  if (firm === undefined) throw new ToolRefusal('employ:no-such-firm', { firm: leg.enterpriseId });
  const prior = firm.jobPosting;
  let running = state;
  const events: WorldEvent[] = [];
  const run = (actorId: string, commandType: CoreCommandType, payload: unknown, step: string) => {
    const out = dispatchOpenWorldCommand({
      state: running,
      manifest: input.manifest,
      policies: input.ports.policies,
      actorId,
      requestId: `${input.requestId}:employ-${index}-${step}`,
      commandType,
      payload,
    });
    const refused = out.find((e) => e.type === 'ActionRejected');
    if (refused) {
      const reason = (refused.payload as { reason?: string }).reason;
      const next =
        reason === 'enterprise has no open positions'
          ? `${firm.name}人手已满（已雇 ${running.world.enterprises[firm.enterpriseId]?.employeeAgentIds.length ?? firm.employeeAgentIds.length}/${firm.maxEmployees} 人），不能再录用；其余待答复应聘请用 respond answer=decline 婉拒，不要再重复 accept。`
          : typeof reason === 'string' && reason.startsWith('agent already has job')
            ? '对方已有工作，这份应聘无法再录用；请用 respond answer=decline 关闭，不要再重复 accept。'
            : typeof reason === 'string' && reason.startsWith('agent is busy with')
              ? '对方此刻正忙，暂时无法办理；请先处理其他事，不要在同一次醒来里反复重试。'
              : undefined;
      throw new ToolRefusal(`employ:${step}-refused`, {
        reason,
        ...(next === undefined ? {} : { next }),
      });
    }
    events.push(...out);
    running = applyOpenSocietyEffects(running, { worldEvents: out });
  };
  const slots = (n: number) => Math.min(firm.maxEmployees, n);
  run(
    leg.from,
    'AgentSetEnterpriseJobPosting',
    {
      enterpriseId: firm.enterpriseId,
      wageOffer: leg.dailyCents,
      openSlots: slots(Math.max(prior?.openSlots ?? 0, firm.employeeAgentIds.length + 1)),
    },
    'post',
  );
  run(leg.to, 'AgentJoinEnterprise', { enterpriseId: firm.enterpriseId }, 'join');
  if (prior !== undefined)
    run(
      leg.from,
      'AgentSetEnterpriseJobPosting',
      { enterpriseId: firm.enterpriseId, wageOffer: prior.wageOffer, openSlots: prior.openSlots },
      'repost',
    );
  return events;
}

/**
 * `before` plus the release of every security right whose secured obligations are now all closed
 * (a property's lien leaves the registry in the same commit). Every commit that can close an
 * obligation ends here.
 */
export function withSecurityReleases(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly before: OpenSocietyEffects;
}): OpenSocietyEffects {
  let running = applyOpenSocietyEffects(input.state, input.before);
  const agreements = running.agreements;
  if (agreements === undefined || (agreements.openSecurities ?? []).length === 0)
    return input.before;
  const released = securitiesToRelease(agreements, running.world.clock.now);
  if (released.length === 0) return input.before;
  let effects = mergeStepEffects(input.before, { agreementEvents: released });
  running = applyOpenSocietyEffects(running, { agreementEvents: released });
  for (const event of released) {
    if (event.type !== 'SecurityChanged' || event.security.asset.kind !== 'property') continue;
    const r = event.security;
    const propertyId = (r.asset as { propertyId: string }).propertyId;
    const registered = propertyRegistryOf(running.world).records[propertyId]?.liens.find(
      (entry) => entry.lienId === securityLienId(r.id),
    );
    if (registered === undefined) continue;
    const lien = handlePropertyLienRelease({
      projection: running.world,
      propertyId,
      lienId: registered.lienId,
      actorId: registered.holderId,
      at: running.world.clock.now,
    });
    if (!lien.accepted) continue;
    const step = propertyFacts(
      running,
      input.manifest,
      `${input.requestId}:release-${r.id}`,
      lien.facts,
    );
    effects = mergeStepEffects(effects, step);
    running = applyOpenSocietyEffects(running, step);
  }
  return effects;
}

/**
 * The asset of an enforced security right goes to its holder, after `before` (the enforcement's
 * agreement events): goods by title, up to what the grantor still holds (none left refuses: the
 * holder can go to a judge instead); a property's title with its lien released.
 */
export function enforcementEffects(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly security: SecurityRight;
  readonly requestId: string;
  readonly before: OpenSocietyEffects;
}): { readonly effects: OpenSocietyEffects; readonly taken: unknown } {
  const running = applyOpenSocietyEffects(input.state, input.before);
  const r = input.security;
  if (r.asset.kind === 'goods') {
    const held = running.world.agents[r.grantorId]?.inventory[r.asset.commodity] ?? 0;
    const quantity = Math.min(held, r.asset.quantity);
    if (!(quantity > 0))
      throw new ToolRefusal('pledged-goods-gone', {
        commodity: r.asset.commodity,
        note: 'The grantor holds none of the pledged goods now; a judge can still hear the debt.',
      });
    const step = settlementEffects(running, input.manifest, {
      ref: r.id,
      reason: 'security',
      transfers: [],
      goods: [{ from: r.grantorId, to: r.holderId, commodity: r.asset.commodity, quantity }],
      requestId: `${input.requestId}:security`,
    });
    return {
      effects: mergeStepEffects(input.before, step),
      taken: { commodity: r.asset.commodity, quantity },
    };
  }
  const foreclosed = handlePropertySecurityForeclosure({
    projection: running.world,
    propertyId: r.asset.propertyId,
    lienId: securityLienId(r.id),
    holderId: r.holderId,
    transferId: `${input.requestId}:foreclosure`,
    at: running.world.clock.now,
  });
  if (!foreclosed.accepted) throw new ToolRefusal(foreclosed.reason);
  const step = propertyFacts(running, input.manifest, `${input.requestId}:foreclosure`, [
    foreclosed,
  ]);
  return {
    effects: mergeStepEffects(input.before, step),
    taken: { property: r.asset.propertyId },
  };
}
