/**
 * What a firm's holders decide: opening it, who holds it and who runs it, a payment out of it, a
 * dividend, its end. One entry for a firm of one and a firm of several: whoever may decide alone has
 * it done at once; otherwise the same act is offered to everybody else who has to sign, and the last
 * signature does it (`consentGate`). Whose signatures are needed is the enterprise's own rule
 * (`decisionProblem`), asked here and again by the act itself.
 */
import { agreementsWithoutFirm } from '@aivilization/agreements';
import {
  decisionProblem,
  dividedBy,
  holdersOf,
  managingPartnersOf,
  sharesOf,
  unpaidEarnedCents,
  profitIn,
} from '@aivilization/enterprise';
import {
  createEventEnvelope,
  refusal,
  refusalCodeOf,
  type CoreCommandType,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  agreementSettlementEvent,
  enterprisePartnersEvent,
  enterprisePartyId,
  runsFirmRefusal,
  type WorldEvent,
  shopRentCents,
  mayUseBuilding,
} from '@aivilization/world';
import { leasesWithFirm } from '../housing/renting';
import { townShopGivenBack, townShopLet } from '../housing/townLeases';
import { ToolRefusal } from '../arguments';
import {
  consentGate,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import { agreementRulesOf } from '../agreements/agreementPolicy';
import { FIRM_DECISION, type FirmDecision } from './firmDecision';
import { mergeStepEffects, performObligation } from '../agreements/settlement';
import { stableJson } from '../jsonCommitments';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { settleCertificates } from '../agreements/certificateLifecycle';
import { socialInsuranceFirmArrearsEvent } from '@aivilization/world';
import { firmDuesCents } from './firmDues';
import { planFirmLoanRepay, planFirmLoanWorldEvents } from '../mortgage/firmLoans';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand, worldExperiences } from '../worldTools';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });

/** Who else has to sign this before it is done; a refusal when it is not this person's to decide. */
export function signersFor(
  state: OpenSocietyState,
  actorId: string,
  decision: FirmDecision,
): readonly string[] | { readonly refused: RefusalReason } {
  const named = 'rows' in decision ? decision.rows.map(({ id }) => id) : [];
  const others = (ids: readonly string[]) => [...new Set(ids)].filter((id) => id !== actorId);
  // Whoever is to run it is asked about before anybody signs.
  const runsNow =
    decision.act === 'partners'
      ? String(state.world.enterprises[decision.enterpriseId]?.ownerAgentId)
      : undefined;
  if ('managerId' in decision && decision.managerId !== runsNow) {
    const held = runsFirmRefusal(state.world, decision.managerId, actorId);
    if (held !== undefined) return { refused: held };
  }
  if (decision.act === 'found') return others(named);
  const enterprise = state.world.enterprises[decision.enterpriseId];
  if (enterprise === undefined) return { refused: refusal('enterprise-closed') };
  // Once creditors are voting, no new leverage, capital withdrawals, manager
  // changes or discretionary transfers may change what they are voting on.
  const pending = enterprise.bankruptcy;
  if (pending && pending.phase !== 'done' && decision.act !== 'loan_repay')
    return { refused: refusal('bankruptcy-in-progress', { caseId: pending.caseId }) };
  if (decision.act === 'borrow') {
    if (String(enterprise.ownerAgentId) !== actorId)
      return { refused: refusal('enterprise-owner-only') };
    if (enterprise.status === 'closed') return { refused: refusal('enterprise is closed') };
    const problem = decisionProblem({
      enterprise,
      actorId,
      outCents: decision.cents,
    });
    if (problem !== undefined && refusalCodeOf(problem) !== 'firm-needs-everybody')
      return { refused: problem };
    const holders = problem === undefined ? [] : managingPartnersOf(enterprise);
    const guarantor = decision.guarantorId;
    if (guarantor !== undefined) {
      if (guarantor === actorId || state.world.agents[guarantor] === undefined)
        return { refused: refusal('guarantor-invalid', { guarantorId: guarantor }) };
    }
    return others([...holders, ...(guarantor === undefined ? [] : [guarantor])]);
  }
  // Money to one of them, or what they all put in, is never one's own word: whoever runs it would
  // pay themselves.
  const toHolder =
    (decision.act === 'pay' && holdersOf(enterprise).includes(decision.to)) ||
    (decision.act === 'dividend' && profitIn(enterprise, decision.cents) < decision.cents);
  const problem = decisionProblem({
    enterprise,
    actorId,
    ...('cents' in decision && !toHolder ? { outCents: decision.cents } : {}),
  });
  if (problem !== undefined && refusalCodeOf(problem) !== 'firm-needs-everybody')
    return { refused: problem };
  if (decision.act === 'partners')
    return others([...managingPartnersOf(enterprise), ...(decision.managingIds ?? named)]);
  return problem === undefined ? [] : others(managingPartnersOf(enterprise));
}

export function firmDecide(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, actorId } = context;
  const decision = context.payload as FirmDecision;
  const others = signersFor(state, actorId, decision);
  if ('refused' in others) return refuse(others.refused);
  if (
    decision.act === 'partners' &&
    stableJson(decision.before) !==
      stableJson(sharesOf(state.world.enterprises[decision.enterpriseId]!))
  )
    return refuse(refusal('firm-changed-since'));
  if (others.length > 0) {
    const child = others.find((id) => legalCapacityOf(state, id) !== 'full');
    if (child !== undefined)
      return refuse(
        refusal('agreement:counterparty-cannot-sign', { personId: child, forWork: false }),
      );
    const gate = consentGate(context, FIRM_DECISION, others, decision);
    // An agreement signed by people who are not the ones it takes now does nothing any more.
    if (!gate.ready)
      return context.agreementId === undefined
        ? gate.outcome
        : refuse(refusal('firm-changed-since'));
  }
  try {
    const steps = new Steps(context);
    const data = ACTS[decision.act](steps, decision as never, [actorId, ...others]);
    return {
      kind: 'commit',
      capability: `firm.${decision.act}`,
      effects: {
        ...steps.effects,
        experiences: worldExperiences(state, steps.effects.worldEvents ?? [], actorId),
      },
      data: { enterpriseId: decision.enterpriseId, ...data },
    };
  } catch (error) {
    if (error instanceof ToolRefusal) return refuse(error.refused);
    throw error;
  }
}

/** The commands and facts of one decision, each on the town the ones before it left. */
class Steps {
  state: OpenSocietyState;
  effects: OpenSocietyEffects = {};
  private count = 0;
  constructor(readonly context: FeatureOperationContext) {
    this.state = context.state;
  }
  id = () => `${this.context.requestId}:firm-${++this.count}`;
  input = () => ({
    state: this.state,
    manifest: this.context.manifest,
    requestId: this.id(),
  });
  firm(enterpriseId: string) {
    return this.state.world.enterprises[enterpriseId]!;
  }
  add(step: OpenSocietyEffects): void {
    this.effects = mergeStepEffects(this.effects, step);
    this.state = applyOpenSocietyEffects(this.state, step);
  }
  run(actorId: string, commandType: CoreCommandType, payload: unknown): void {
    const { manifest, policies } = this.context;
    const events = dispatchOpenWorldCommand({
      state: this.state,
      manifest,
      policies,
      actorId,
      requestId: this.id(),
      commandType,
      payload,
    });
    const refused = events.find((event) => event.type === 'ActionRejected');
    if (refused !== undefined)
      throw new ToolRefusal(refused.payload.refusal ?? refused.payload.reason);
    this.add({ worldEvents: events });
  }
}

/** The shop of the town's a firm just opened in, with its rent; undefined: it is there on a right it has. */
function townShopAt({ state, context }: Steps, enterpriseId: string, placeId: string | undefined) {
  const { world } = state;
  if (
    placeId === undefined ||
    mayUseBuilding(world, world.enterprises[enterpriseId]!, placeId, world.clock.now) !== undefined
  )
    return undefined;
  const shop = context.policies.shopfronts?.find((one) => one.placeId === placeId);
  return shop === undefined ? undefined : { ...shop, rentCents: shopRentCents(state.world, shop) };
}

type ActOf<A extends FirmDecision['act']> = Extract<FirmDecision, { readonly act: A }>;
type Acts = {
  readonly [A in FirmDecision['act']]: (
    steps: Steps,
    decision: ActOf<A>,
    signedBy: readonly string[],
  ) => Readonly<Record<string, unknown>>;
};

const ACTS: Acts = {
  found(steps, decision, signedBy) {
    const { enterpriseId, name, occupationName, placeId, industryTag } = decision;
    const { rows, managerId, soloLimit } = decision;
    const founder = steps.context.actorId;
    steps.run(founder, 'AgentFoundEnterprise', {
      enterpriseId,
      name,
      occupationName,
      initialCapital: rows.find(({ id }) => id === founder)?.paysInCents ?? 0,
      ...(placeId === undefined ? {} : { placeId }),
      ...(industryTag === undefined ? {} : { industryTag }),
      ...(rows.length === 1
        ? {}
        : {
            partners: {
              rows,
              managerId,
              signedBy,
              ...(soloLimit === undefined ? {} : { soloLimit }),
            },
          }),
    });
    const shop = townShopAt(steps, enterpriseId, placeId);
    if (shop !== undefined) steps.add(townShopLet({ ...steps.input(), enterpriseId, shop }));
    return {};
  },

  partners(steps, decision, signedBy) {
    const { enterpriseId, rows, managerId, soloLimit } = decision;
    const decided = enterprisePartnersEvent({
      projection: steps.state.world,
      enterpriseId,
      rows,
      managerId,
      ...(decision.managingIds === undefined ? {} : { managingIds: decision.managingIds }),
      ...(soloLimit === undefined ? {} : { soloLimit }),
      signedBy,
      eventAt: (payload) =>
        createEventEnvelope({
          id: steps.id(),
          simulationId: steps.context.manifest.simulationId,
          type: 'EnterprisePartnersChanged' as const,
          sequence: steps.state.worldSequence + 1,
          occurredAt: steps.state.world.clock.now,
          payload,
        }) as WorldEvent,
    });
    if (!decided.accepted) throw new ToolRefusal(decided.reason);
    const leftBy = String(steps.firm(enterpriseId).ownerAgentId);
    steps.add({ worldEvents: [decided.event] });
    if (String(steps.firm(enterpriseId).ownerAgentId) !== leftBy)
      steps.add(leasesWithFirm(steps.input(), { enterpriseId, leftBy }));
    if (rows.some((row) => row.takesCents > 0)) protectCreditors(steps, enterpriseId);
    return {};
  },

  pay(steps, { enterpriseId, to, cents, purpose, forId }) {
    const firm = steps.firm(enterpriseId);
    // The firm's profit reaches its holders by its shares, and is taxed as that; what somebody takes
    // out of a firm of their own is that or what they put in, never a payment.
    if (
      holdersOf(firm).includes(to) &&
      ((firm.retainedEarnings ?? 0) > 0 || holdersOf(firm).length === 1)
    )
      throw new ToolRefusal(refusal('firm-profit-goes-by-dividend'));
    if (holdersOf(firm).includes(to)) protectCreditors(steps, enterpriseId, cents);
    if (cents > firm.balance)
      throw new ToolRefusal(refusal('dividend-above-cash', { cashCents: firm.balance }));
    const decided = agreementSettlementEvent({
      projection: steps.state.world,
      ref: enterpriseId,
      reason: 'firm-payment',
      transfers: [
        {
          from: enterprisePartyId(enterpriseId),
          ...(to === 'public' ? {} : { to }),
          amount: cents,
        },
      ],
      ...(purpose === undefined ? {} : { note: purpose }),
      ...(forId === undefined ? {} : { forId }),
      requestId: steps.id(),
      simulationId: steps.context.manifest.simulationId,
      nextSequence: steps.state.worldSequence + 1,
    });
    if (!decided.accepted) throw new ToolRefusal(decided.reason);
    steps.add({ worldEvents: [decided.event] });
    return {};
  },

  borrow(steps, { enterpriseId, cents, collateralRef, collateralQuantity, guarantorId }) {
    const plan = planFirmLoanWorldEvents({
      state: steps.state,
      manifest: steps.context.manifest,
      policies: steps.context.policies,
      firm: steps.firm(enterpriseId),
      principalCents: cents,
      ...(collateralRef === undefined ? {} : { collateralRef }),
      ...(collateralQuantity === undefined ? {} : { collateralQuantity }),
      ...(guarantorId === undefined ? {} : { guarantorId }),
      requestId: steps.id(),
      nextSequence: steps.state.worldSequence + 1,
    });
    if (!plan.ok) throw new ToolRefusal(plan.reason);
    steps.add({ worldEvents: plan.events });
    return {
      loanId: plan.loanId,
      principalCents: plan.principalCents,
      dailyInterestRate: plan.dailyInterestRate,
      termDays: plan.termDays,
      collateralValueCents: plan.collateralValueCents,
      ...(plan.guarantorId === undefined ? {} : { guarantorId: plan.guarantorId }),
    };
  },

  loan_repay(steps, { enterpriseId, cents, loanId }) {
    const plan = planFirmLoanRepay({
      state: steps.state,
      manifest: steps.context.manifest,
      policies: steps.context.policies,
      firm: steps.firm(enterpriseId),
      ...(loanId === undefined ? {} : { loanId }),
      amountCents: cents,
      requestId: steps.id(),
      nextSequence: steps.state.worldSequence + 1,
    });
    if (!plan.ok) throw new ToolRefusal(plan.reason);
    steps.add({ worldEvents: plan.events });
    return {
      loanId: plan.loanId,
      paidCents: plan.paidCents,
      interestPaidCents: plan.interestPaidCents,
      principalPaidCents: plan.principalPaidCents,
      remainingDebtCents: plan.remainingDebtCents,
      status: plan.status,
    };
  },

  dividend(steps, { enterpriseId, cents }, signedBy) {
    const wagesCents = payWagesOwed(steps, enterpriseId);
    const before = steps.firm(enterpriseId);
    const owedCents = firmDuesCents(steps.state, enterpriseId);
    steps.run(steps.context.actorId, 'AgentPayDividend', { enterpriseId, amount: cents, signedBy });
    // Future and overdue claims must both remain covered, with the tax the firm pays on it.
    const left = steps.firm(enterpriseId).balance;
    if (owedCents > 0 && left < owedCents)
      throw new ToolRefusal(
        refusal('firm-owes-first', {
          owedCents: owedCents + before.balance - cents - left,
          cashCents: before.balance,
        }),
      );
    const profitCents = profitIn(before, cents);
    return {
      profitCents,
      capitalCents: cents - profitCents,
      ...(wagesCents === 0 ? {} : { wagesPaidFirstCents: wagesCents }),
    };
  },

  /** What it owes first, from its cash; what is left, by shares. */
  close(steps, { enterpriseId }, signedBy) {
    const { context } = steps;
    const firm = steps.firm(enterpriseId);
    const partyId = enterprisePartyId(enterpriseId);
    if (
      Object.values(steps.state.agreements?.certificates?.series ?? {}).some(
        (s) =>
          s.issuerId === partyId &&
          s.kind === 'policy' &&
          s.unitsSold &&
          s.coverUntil! > steps.state.world.clock.now &&
          s.status === 'open',
      )
    )
      throw new ToolRefusal(refusal('cert:cover-active'));
    steps.add(settleCertificates({ ...steps.input(), closing: partyId }));
    const dueMoneyObligations = (steps.state.agreements?.openObligations ?? [])
      .map((id) => steps.state.agreements!.obligations[id]!)
      .filter(
        (o) =>
          o.debtorId === partyId &&
          (o.status === 'open' || o.status === 'defaulted') &&
          o.content.kind === 'money',
      );
    const owedWages = wagesOwed(steps, enterpriseId).reduce(
      (sum, one) => sum + unpaidEarnedCents(one),
      0,
    );
    const owedMoney = dueMoneyObligations.reduce(
      (sum, one) => sum + (one.content.kind === 'money' ? one.content.amountCents : 0),
      0,
    );
    const totalOwed = Math.ceil(owedWages + owedMoney);
    // Ordinary closure never makes holders top up shortfalls or leaves creditors behind:
    // the firm closes with money left only when it pays every debt in full from its own cash.
    if (steps.firm(enterpriseId).balance < totalOwed - 1e-6)
      throw new ToolRefusal(
        refusal('firm-close-insolvent', {
          owedCents: totalOwed,
          cashCents: Math.floor(firm.balance),
        }),
      );
    const wagesCents = payWagesOwed(steps, enterpriseId);
    const { graceMs } = agreementRulesOf(context.definition, context.policies);
    for (const obligation of dueMoneyObligations) {
      const current = steps.state.agreements?.obligations[obligation.id];
      if (current === undefined || (current.status !== 'open' && current.status !== 'defaulted'))
        continue;
      steps.add(
        performObligation({
          state: steps.state,
          manifest: context.manifest,
          obligation: current,
          by: 'debtor',
          graceMs,
          requestId: steps.id(),
          ports: {
            policies: context.policies,
            performAct: () => {
              throw new ToolRefusal('no-act-in-an-obligation');
            },
          },
        }).effects,
      );
    }
    const social = socialInsuranceFirmArrearsEvent({
      world: steps.state.world,
      firmId: enterpriseId,
      eventId: steps.id(),
      at: steps.state.world.clock.now,
      sequence: steps.state.worldSequence + 1,
      simulationId: context.manifest.simulationId,
    });
    if (social) steps.add({ worldEvents: [social] });
    const owed =
      (steps.firm(enterpriseId).sectorTaxArrearsCents ?? 0) +
      (steps.state.world.socialInsurance?.firmArrearsCents[enterpriseId] ?? 0);
    if (owed > 0)
      throw new ToolRefusal(
        refusal('firm-close-insolvent', {
          owedCents: owed,
          cashCents: steps.firm(enterpriseId).balance,
        }),
      );
    const by = (cents: number) => dividedBy(cents, sharesOf(steps.firm(enterpriseId)));
    const headId = String(steps.firm(enterpriseId).ownerAgentId);
    const { agreements } = steps.state;
    const passed =
      agreements === undefined
        ? []
        : agreementsWithoutFirm(agreements, {
            partyId,
            headId,
            divide: by,

            at: steps.state.world.clock.now,
          });
    if (passed.length > 0) steps.add({ agreementEvents: passed });
    const back = townShopGivenBack({ ...steps.input(), enterpriseId });
    if (back !== undefined) steps.add(back);
    steps.run(context.actorId, 'AgentCloseEnterprise', { enterpriseId, signedBy });
    return {
      ...(wagesCents === 0 ? {} : { wagesPaidFirstCents: wagesCents }),
    };
  },
};

function protectCreditors(steps: Steps, enterpriseId: string, out = 0) {
  const owedCents = firmDuesCents(steps.state, enterpriseId);
  const cashCents = steps.firm(enterpriseId).balance;
  if (cashCents - out < owedCents)
    throw new ToolRefusal(refusal('firm-owes-first', { owedCents, cashCents }));
}

const wagesOwed = (steps: Steps, enterpriseId: string) =>
  Object.values(steps.firm(enterpriseId).earnedPayroll?.claims ?? {})
    .filter((claim) => unpaidEarnedCents(claim) > 0)
    .sort((a, b) => (a.id < b.id ? -1 : 1));

/** Pays the work already done at the firm, as each worker's own claim would, while there is cash. */
function payWagesOwed(steps: Steps, enterpriseId: string): number {
  const before = steps.firm(enterpriseId).balance;
  for (const { id, actorId } of wagesOwed(steps, enterpriseId)) {
    const claim = steps.firm(enterpriseId).earnedPayroll!.claims[id]!;
    if (steps.firm(enterpriseId).balance < unpaidEarnedCents(claim)) break;
    steps.run(actorId, 'AgentClaimWage', { id, expectedRevision: claim.revision });
  }
  return before - steps.firm(enterpriseId).balance;
}
