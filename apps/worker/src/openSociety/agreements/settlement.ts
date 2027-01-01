/**
 * The settlement port of `agreements-v1`: what an agreement step moves, carried out by the town's own
 * commands on a running state, in order, inside one commit. Money moves in one
 * `ResidentAgreementSettled` world event (balanced transfers, the treasury for fines and fees),
 * goods through the world's hand-over (`AgentGiveResource`, both parties at one place), rights
 * through the institution's own two-party act. A refusal at any step refuses the whole step.
 */
import { certificateEscrow, publicServiceBalance, freeTreasuryCents } from '@aivilization/world';
import { propertyIdNow, propertyShareOf } from '@aivilization/premises';
import {
  obligationPerformed,
  securitiesToRelease,
  endedEarly,
  paidBefore,
  type AgreementLeg,
  type Obligation,
  type SecurityRight,
  offersOvertaken,
} from '@aivilization/agreements';
import {
  createEventEnvelope,
  type CoreCommandType,
  refusal,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  agreementSettlementEvent,
  handlePropertyLien,
  handlePropertyLienRelease,
  propertyRegistryOf,
  type AgreedMoney,
  type AgreementSettlementGoods,
  type WorldCommandPolicies,
  type WorldEvent,
  handlePropertySecurityForeclosure,
  TOWN_PARTY,
} from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { leasesWithTitles } from '../housing/leaseWithTitle';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand } from '../worldTools';
import { executeRoutineTool } from '../routines/routineTools';
import { sameShift } from '../routines/routineSpec';

export type SettlementPorts = {
  readonly policies: WorldCommandPolicies;
  /**
   * Runs an institution's own act as its proposer, on `state`, consented by the
   * agreement's acceptance. Returns the act's effects or throws a `ToolRefusal`.
   */
  readonly performAct: (input: {
    readonly state: OpenSocietyState;
    readonly proposerId: string;
    readonly counterpartyIds: readonly string[];
    readonly agreementId: string;
    /** What of the act's own price was paid before. */
    readonly paidCents?: number;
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

type Transfer = {
  readonly from: string;
  readonly to?: string;
  readonly amountCents: number;
  /** The price of goods or work under the agreement, or a deposit; else a debt, rent or gift. */
  readonly what?: AgreedMoney;
};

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
      ...(t.to === undefined || t.to === TOWN_PARTY ? {} : { to: t.to }),
      amount: t.amountCents,
      ...(t.what === undefined ? {} : { what: t.what }),
    })),
    ...(input.goods === undefined ? {} : { goods: input.goods }),
    requestId: input.requestId,
    simulationId: manifest.simulationId,
    nextSequence: state.worldSequence + 1,
  });
  if (!decided.accepted) throw new ToolRefusal(decided.reason);
  return { worldEvents: [decided.event] };
}

/** Money only (a ruling, a fee), after `before`. */
export function settleTransfers(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly ref: string;
  readonly reason: 'case' | 'filing-fee' | 'obligation';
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

/** The lien a property security right registers in the property registry. */
export const securityLienId = (securityId: string) => `lien:security:${securityId}`;

/** W3 property facts as world events, sequenced after the running state. */
export function propertyFacts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  requestId: string,
  facts: readonly { readonly type: string; readonly payload: unknown }[],
): OpenSocietyEffects {
  const { agreementEvents, freed } = leasesWithTitles({ state, manifest }, facts);
  return {
    ...(agreementEvents.length === 0 ? {} : { agreementEvents }),
    worldEvents: [...facts, ...freed].map(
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
  readonly counterpartyIds: readonly string[];
  readonly requestId: string;
  readonly ports: SettlementPorts;
  readonly before: OpenSocietyEffects;
  readonly reason?: 'agreement-leg' | 'obligation';
  /** The money is the price of work done, not a debt. */
  readonly isPrice?: true;
  /** Every leg of the agreement (a property pledge's lien carries what it secures). */
  readonly agreementLegs?: readonly AgreementLeg[];
}): {
  readonly effects: OpenSocietyEffects;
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
            ...(leg.to === TOWN_PARTY ? {} : { to: leg.to }),
            amountCents: leg.amountCents,
            ...(leg.deposit !== undefined
              ? { what: 'deposit' as const }
              : input.isPrice === true
                ? { what: 'price' as const }
                : {}),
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
      // Goods against money: both change hands in this step, or neither does.
      if (leg.priceCents !== undefined)
        try {
          add(
            settlementEffects(running, input.manifest, {
              ref: input.agreementId,
              reason: input.reason ?? 'agreement-leg',
              transfers: [
                { from: leg.to, to: leg.from, amountCents: leg.priceCents, what: 'price' },
              ],
              requestId: `${input.requestId}:price-${index}`,
            }),
          );
        } catch (error) {
          if (error instanceof ToolRefusal && error.reason === 'settlement:payer-short')
            throw new ToolRefusal(refusal('buyer-short-of-money', { cents: leg.priceCents }));
          throw error;
        }
      if (!bothAgents || leg.stays === true) {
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
                  ...(leg.stays === true ? { staysWith: leg.from } : {}),
                },
              ],
              requestId: `${input.requestId}:deliver-${index}`,
            }),
          );
        } catch (error) {
          if (error instanceof ToolRefusal)
            throw new ToolRefusal(refusal('goods-not-handed-over', { cause: error.refused }));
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
          throw new ToolRefusal(refusal('goods-not-handed-over', { cause: rejectionOf(refused) }));
        add({ worldEvents: events });
      }
    } else if (leg.kind === 'employ') {
      add({ worldEvents: employEvents(running, input, leg, index) });
      // Signed again with one of the staff: the job they had is this one now.
      for (const { id, status, legs } of Object.values(running.agreements?.agreements ?? {}))
        if (
          id !== input.agreementId &&
          status === 'accepted' &&
          legs.some(
            (one) =>
              one.kind === 'employ' && one.enterpriseId === leg.enterpriseId && one.to === leg.to,
          )
        )
          add({
            agreementEvents: endedEarly(running.agreements!, {
              agreementId: id,
              at: running.world.clock.now,
              by: 'renewed',
              graceMs: 0,
            }),
          });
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
          throw new ToolRefusal(refusal('pledged-goods-not-held'), {
            commodity: asset.commodity,
            held,
            pledged: asset.quantity,
          });
        return;
      }
      const record = propertyRegistryOf(running.world).records[asset.propertyId];
      if (record === undefined) throw new ToolRefusal(refusal('pledged-property-unknown'));
      // A property held in shares is pledged share by share: the grantor's own share.
      const coOwned = record.shares !== undefined;
      if (coOwned ? propertyShareOf(record, leg.from) === 0 : record.holderId !== leg.from)
        throw new ToolRefusal(refusal('pledged-property-not-the-grantors'));
      const securedCents = (input.agreementLegs ?? []).reduce(
        (sum, other) =>
          other.kind === 'pay' &&
          other.from === leg.from &&
          other.to === leg.to &&
          other.due !== undefined
            ? sum + other.amountCents * (other.repeat?.count ?? 1)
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
        counterpartyIds: input.counterpartyIds,
        agreementId: input.agreementId,
        paidCents: paidBefore(leg),
        operation: leg.operation,
        payload: leg.payload,
        requestId: `${input.requestId}:act-${index}`,
      });
      add(act.effects);
      if (act.data !== undefined) acts.push(act.data);
    }
  });
  return { effects, acts };
}

/**
 * An obligation performed now, with what performing it moves: the debtor's money or goods, and for
 * a paid delivery or deed the price the other side owes for it. Goods and their price move together
 * or not at all. A deed is done already when it is confirmed: what its employer cannot pay at once
 * is a debt from then on (`<obligation>.pay`).
 */
export function performObligation(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly ports: SettlementPorts;
  readonly obligation: Obligation;
  readonly by: 'auto' | 'debtor' | 'creditor';
  /** Out of whose pocket a debt of money is paid, where that is not the debtor's. */
  readonly paidById?: string;
  readonly graceMs: number;
  readonly requestId: string;
}): { readonly effects: OpenSocietyEffects; readonly paid: boolean } {
  const { obligation: o, by, graceMs } = input;
  const at = input.state.world.clock.now;
  const { content } = o;
  if (content.kind === 'wages')
    throw new ToolRefusal(refusal('obligation:wages-are-settled-on-payday'));
  const settle = (legs: readonly AgreementLeg[], paid: boolean) =>
    settleLegs({
      ...(content.kind === 'deed' ? { isPrice: true as const } : {}),
      state: input.state,
      manifest: input.manifest,
      legs,
      agreementId: o.id,
      proposerId: o.debtorId,
      counterpartyIds: [o.creditorId],
      requestId: input.requestId,
      ports: input.ports,
      before: { agreementEvents: obligationPerformed(o, at, by, paid, graceMs, input.paidById) },
      reason: 'obligation',
    }).effects;
  const { debtorId: from, creditorId: to } = o;
  if (content.kind === 'money' && o.source.kind === 'certificate') {
    const escrow = certificateEscrow(o.source.id);
    const series = input.state.agreements!.certificates!.series[o.source.id]!;
    const pledged = Math.min(
      content.amountCents,
      publicServiceBalance(input.state.world, escrow),
      series.kind === 'bond' ? series.depositCents : Infinity,
    );
    const rest = content.amountCents - pledged;
    if (from === TOWN_PARTY && rest > freeTreasuryCents(input.state.world))
      throw new ToolRefusal(refusal('settlement:payer-short', { payerId: from }));
    return {
      paid: true,
      effects: settleTransfers({
        ...input,
        ref: o.id,
        reason: 'obligation',
        before: { agreementEvents: obligationPerformed(o, at, by, true, graceMs) },
        transfers: [
          { from: escrow, to, amountCents: pledged, what: 'claim' as const },
          { from, to, amountCents: rest, what: 'claim' as const },
        ].filter((t) => t.amountCents > 0),
      }),
    };
  }
  if (content.kind === 'money')
    return {
      effects: settle(
        [
          {
            kind: 'pay',
            from: input.paidById ?? from,
            to,
            amountCents: content.amountCents,
            ...(content.deposit === true ? { deposit: 'returned' } : {}),
          },
        ],
        true,
      ),
      paid: true,
    };
  if (content.kind === 'goods') {
    const { commodity, quantity, stays } = content;
    const price = o.priceCents === undefined ? {} : { priceCents: o.priceCents };
    return {
      effects: settle(
        [
          {
            kind: 'deliver',
            from,
            to,
            commodity,
            quantity,
            ...price,
            ...(stays === true ? { stays } : {}),
          },
        ],
        true,
      ),
      paid: true,
    };
  }
  if (o.priceCents === undefined) return { effects: settle([], true), paid: true };
  try {
    return {
      effects: settle([{ kind: 'pay', from: to, to: from, amountCents: o.priceCents }], true),
      paid: true,
    };
  } catch (error) {
    if (!(error instanceof ToolRefusal) || error.reason !== 'settlement:payer-short') throw error;
    return { effects: settle([], false), paid: false };
  }
}

const rejectionOf = (event: WorldEvent): RefusalReason =>
  event.type === 'ActionRejected' ? (event.payload.refusal ?? event.payload.reason) : event.type;

/**
 * Continuing employment on acceptance: the worker joins the firm's roster at the agreed day wage,
 * through the firm's own commands (its posting of that job at that wage, then the worker's joining, or
 * staying on at it); a posting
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
  const works = firm.employeeAgentIds.some((id) => id === leg.to);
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
      throw new ToolRefusal(refusal('hire-refused', { cause: rejectionOf(refused) }));
    }
    events.push(...out);
    running = applyOpenSocietyEffects(running, { worldEvents: out });
  };
  run(
    leg.from,
    'AgentSetEnterpriseJobPosting',
    {
      enterpriseId: firm.enterpriseId,
      wageOffer: leg.dailyCents,
      openSlots: Math.max(prior?.openSlots ?? 0, firm.employeeAgentIds.length + (works ? 0 : 1)),
      occupationName: leg.occupation,
    },
    'post',
  );
  run(
    leg.to,
    'AgentJoinEnterprise',
    { enterpriseId: firm.enterpriseId, agreed: true, ...(works ? { newTerms: true } : {}) },
    'join',
  );
  if (prior !== undefined)
    run(
      leg.from,
      'AgentSetEnterpriseJobPosting',
      { enterpriseId: firm.enterpriseId, ...prior },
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
    const propertyId = propertyIdNow(
      propertyRegistryOf(running.world),
      (r.asset as { propertyId: string }).propertyId,
    );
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
 * `effects` with the end of every offer they overtake: whatever closes a deal, one time of it, or a
 * firm closes what was still asked about it, in the same commit.
 */
export function withOffersOvertaken(
  state: OpenSocietyState,
  effects: OpenSocietyEffects,
): OpenSocietyEffects {
  const offers = state.agreements?.openAgreements ?? [];
  const firmGoes = effects.worldEvents?.some(
    ({ type }) => type === 'EnterpriseClosed' || type === 'ResidentEstateSettled',
  );
  if (offers.length === 0 || (!firmGoes && !effects.agreementEvents?.length)) return effects;
  const after = applyOpenSocietyEffects(state, effects);
  const closedFirms = new Set(
    Object.values(after.world.enterprises).flatMap((firm) =>
      firm.status === 'closed' ? [firm.enterpriseId] : [],
    ),
  );
  const overtaken = offersOvertaken(after.agreements!, after.world.clock.now, closedFirms);
  // After all the rest, whatever order that is in: no order has agreement events in it.
  return overtaken.length === 0
    ? effects
    : { ...effects, agreementEvents: [...(effects.agreementEvents ?? []), ...overtaken] };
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
      throw new ToolRefusal(refusal('pledged-goods-gone'), {
        commodity: r.asset.commodity,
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
  const propertyId = propertyIdNow(propertyRegistryOf(running.world), r.asset.propertyId);
  const foreclosed = handlePropertySecurityForeclosure({
    projection: running.world,
    propertyId,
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
    taken: { property: propertyId },
  };
}
