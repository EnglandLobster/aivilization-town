/**
 * The clock's part in `agreements-v1`: offers lapse at their expiry; a money or goods obligation
 * that falls due is settled as agreed when the debtor can (the money is there; for goods, both at
 * one place and their price in the buyer's hands), retried until its grace ends, and then recorded
 * as defaulted, a fact both parties see. Deeds are never settled or defaulted by the clock, and
 * neither is their pay: whoever they were promised to confirms them, or a judge rules. One system
 * commit per instant.
 */
import {
  casesUnanswered,
  deliveryUnpaid,
  expireAgreements,
  isHeard,
  obligationDefaulted,
  obligationsToSettle,
  policyClaimsDue,
  recurringNextBoundary,
  recurringObligationsToCreate,
  wagesSettled,
  type AgreementEvent,
  type Obligation,
} from '@aivilization/agreements';
import { unpaidEarnedCents } from '@aivilization/enterprise';
import {
  firmStockOf,
  parseEnterprisePartyId,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { settleCertificates } from './certificateLifecycle';
import { dispatchOpenWorldCommand } from '../worldTools';
import { ToolRefusal } from '../arguments';
import { isTownDebt, townDebtInstallment } from './townDebt';
import { awayTownOf, deliveryAcrossTowns } from '../trade/deals';
import { sweepForJudgments } from '../justiceCredit/enforcement';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { mergeStepEffects, performObligation, withSecurityReleases } from './settlement';
import { agreementRulesOf, caseJudgeOf, personOfParty } from './agreementPolicy';
import { townDefinitionOf } from '../townDefinition';

/** The next instant something in the context falls due, after now; undefined when nothing does. */
export function nextAgreementBoundary(state: OpenSocietyState): number | undefined {
  const s = state.agreements;
  if (s === undefined) return undefined;
  const now = state.world.clock.now;
  let next: number | undefined;
  const consider = (at: number) => {
    if (at > now && (next === undefined || at < next)) next = at;
  };
  for (const id of s.openAgreements) consider(s.agreements[id]!.expiresAt);
  for (const id of s.openCases)
    if (s.cases[id]!.answer === undefined) consider(s.cases[id]!.answerBy);
  for (const series of Object.values(s.certificates?.series ?? {}))
    if (series.kind === 'policy' && series.coverUntil !== undefined) consider(series.coverUntil);
  const recurring = recurringNextBoundary(s, now);
  if (recurring !== undefined) consider(recurring);
  for (const id of s.openObligations) {
    const o = s.obligations[id]!;
    if (o.status !== 'open' || o.content.kind === 'deed') continue;
    consider(o.dueAt);
    consider(o.graceUntil);
  }
  return next;
}

/** The effects of this instant's lapses, settlements and defaults; undefined when none. */
export function settleAgreementsNow(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const s = input.state.agreements;
  if (s === undefined) return undefined;
  const at = input.state.world.clock.now;
  const rules = agreementRulesOf(townDefinitionOf(input.manifest), input.policies);
  const expired = expireAgreements(s, at);
  const created = recurringObligationsToCreate(s, at, rules.graceMs);
  // Verifiable policy losses pay automatically (their payout obligations are settled below with the rest).
  const policyClaims = policyClaimsDue({ state: s, at, graceMs: rules.graceMs });
  const openingEvents: AgreementEvent[] = [
    ...expired,
    ...created.map(
      (obligation): AgreementEvent => ({
        type: 'ObligationChanged',
        change: 'created',
        obligation,
      }),
    ),
    ...policyClaims.events,
    ...casesUnanswered(s, at),
  ];
  let effects: OpenSocietyEffects =
    openingEvents.length === 0 ? {} : { agreementEvents: openingEvents };
  let running = applyOpenSocietyEffects(input.state, effects);
  const { due, lapsed } = obligationsToSettle(running.agreements ?? s, at);

  const lapsedIds = new Set(lapsed.map((o) => o.id));
  const sweptDebtors = new Set<string>();
  for (const { id } of due) {
    // What an earlier one of these brought about may have settled this one.
    const o = running.agreements!.obligations[id]!;
    if (o.content.kind === 'wages') {
      const step = wagesPayday({
        state: running,
        manifest: input.manifest,
        policies: input.policies,
        obligation: o,
        lapsed: lapsedIds.has(o.id),
        requestId: `${input.requestId}:${o.id}`,
      });
      if (step === undefined) continue;
      effects = mergeStepEffects(effects, step);
      running = applyOpenSocietyEffects(running, step);
      continue;
    }
    if (o.status !== 'open') continue;
    // The town's judgment debt: an installment from the treasury, never a default.
    if (
      input.manifest.townDefinition !== undefined &&
      isTownDebt(o, input.manifest.townDefinition)
    ) {
      const step = townDebtInstallment({
        state: running,
        manifest: input.manifest,
        definition: input.manifest.townDefinition,
        obligation: o,
        requestId: `${input.requestId}:${o.id}`,
      });
      if (Object.keys(step).length === 0) continue;
      effects = mergeStepEffects(effects, step);
      running = applyOpenSocietyEffects(running, step);
      continue;
    }
    if (o.source.kind === 'case' && o.content.kind === 'money') {
      // A judged debt is paid beside the debtor's others, not before them.
      const swept = sweptDebtors.has(o.debtorId)
        ? undefined
        : sweepForJudgments({
            state: running,
            manifest: input.manifest,
            policies: input.policies,
            debtorId: o.debtorId,
            requestId: `${input.requestId}:${o.id}`,
          });
      sweptDebtors.add(o.debtorId);
      if (swept !== undefined) {
        effects = mergeStepEffects(effects, swept);
        running = applyOpenSocietyEffects(running, swept);
      }
      const now = running.agreements?.obligations[o.id];
      if (lapsedIds.has(o.id) && now?.status === 'open') {
        const lapse = { agreementEvents: [obligationDefaulted(now, at)] };
        effects = mergeStepEffects(effects, lapse);
        running = applyOpenSocietyEffects(running, lapse);
      }
      continue;
    }
    // One of the two lives in another town: the goods go by the lorry (`trade/deals.ts`).
    if (
      o.content.kind === 'goods' &&
      [o.debtorId, o.creditorId].some((id) => awayTownOf(running, id) !== undefined)
    ) {
      const step = deliveryAcrossTowns({
        state: running,
        manifest: input.manifest,
        obligation: o,
        lapsed: lapsedIds.has(o.id),
        requestId: `${input.requestId}:${o.id}`,
      });
      if (step === undefined) continue;
      effects = mergeStepEffects(effects, step);
      running = applyOpenSocietyEffects(running, step);
      continue;
    }
    let step: OpenSocietyEffects | undefined;
    try {
      step = performObligation({
        state: running,
        manifest: input.manifest,
        obligation: o,
        by: 'auto',
        graceMs: rules.graceMs,
        requestId: `${input.requestId}:${o.id}`,
        ports: {
          policies: input.policies,
          performAct: () => {
            throw new ToolRefusal('no-act-in-an-obligation');
          },
        },
      }).effects;
    } catch (error) {
      if (!(error instanceof ToolRefusal)) throw error;
      // The seller had the goods and the buyer not the money: no default of the seller's.
      step = !lapsedIds.has(o.id)
        ? undefined
        : {
            agreementEvents: [
              error.reason === 'buyer-short-of-money' && sellerCould(running, o)
                ? deliveryUnpaid(o, at)
                : obligationDefaulted(o, at),
            ],
          };
    }
    if (step === undefined) continue;
    effects = mergeStepEffects(effects, step);
    running = applyOpenSocietyEffects(running, step);
  }
  if (s.certificates)
    effects = mergeStepEffects(
      effects,
      settleCertificates({ ...input, state: running, requestId: input.requestId + ':release' }),
    );
  if (Object.keys(effects).length === 0) return undefined;
  return withSecurityReleases({
    state: input.state,
    manifest: input.manifest,
    requestId: input.requestId,
    before: effects,
  });
}

/** Whether the goods of a delivery were there to be handed over. */
function sellerCould(state: OpenSocietyState, o: Obligation): boolean {
  if (o.content.kind !== 'goods') return false;
  const { commodity, quantity } = o.content;
  const { agents, enterprises, publicInventory } = state.world;
  const firm = enterprises[parseEnterprisePartyId(o.debtorId) ?? ''];
  if (firm !== undefined) {
    const { warehouse, counter } = firmStockOf(state.world, firm, commodity);
    return warehouse + counter + 1e-9 >= quantity;
  }
  const held = agents[o.debtorId]?.inventory ?? publicInventory;
  return (held?.[commodity] ?? 0) + 1e-9 >= quantity;
}

/** Who a commit's agreement events ask for an answer (the addressed-request port). */
export function agreementAddressedRequests(
  state: OpenSocietyState,
  events: readonly AgreementEvent[],
): { readonly kind: string; readonly id: string; readonly to: readonly string[] }[] {
  const out: { kind: string; id: string; to: string[] }[] = [];
  // A firm is asked in the person of its owner.
  const personOf = (partyId: string) => personOfParty(state.world, partyId);
  for (const e of events) {
    if (e.type === 'AgreementChanged' && e.change === 'proposed')
      out.push({ kind: 'agreement', id: e.agreement.id, to: [...e.agreement.counterpartyIds] });
    else if (e.type === 'ObligationChanged' && e.change === 'defaulted')
      out.push({
        kind: 'obligation-default',
        id: e.obligation.id,
        to: [e.obligation.creditorId, e.obligation.debtorId],
      });
    else if (e.type === 'CaseChanged' && e.change === 'filed')
      out.push({ kind: 'case', id: e.case.id, to: [e.case.respondentId] });
    // Its judge is asked once both sides were heard, or could have been.
    else if (
      e.type === 'CaseChanged' &&
      ['answered', 'unanswered', 'referred'].includes(e.change) &&
      isHeard(e.case, state.world.clock.now)
    ) {
      const judge = caseJudgeOf(state.world, e.case);
      if (judge !== undefined) out.push({ kind: 'case', id: e.case.id, to: [judge] });
    } else if (e.type === 'SecurityChanged' && e.change === 'enforced')
      out.push({ kind: 'security-enforced', id: e.security.id, to: [e.security.grantorId] });
    else if (e.type === 'CaseChanged' && e.change === 'ruled')
      out.push({ kind: 'case-ruling', id: e.case.id, to: [e.case.filerId, e.case.respondentId] });
  }
  return out.map((one) => ({ ...one, to: one.to.map(personOf) }));
}

/**
 * A payday of continuing employment: the town pays the worker what the firm owes them now (each
 * earned and unpaid wage claim at the firm, as far as its cash goes, as the worker's own claim
 * would). Paid in full: the next payday (or met, at the end of the term). Still owing past the
 * grace: a default (the worker can still claim the wage, and sue). Undefined: nothing to do now.
 */
function wagesPayday(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly obligation: Obligation;
  readonly lapsed: boolean;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const o = input.obligation;
  if (o.content.kind !== 'wages') return undefined;
  const firmId = o.content.enterpriseId;
  const owed = (state: OpenSocietyState) =>
    Object.values(state.world.enterprises[firmId]?.earnedPayroll?.claims ?? {}).filter(
      (claim) => claim.actorId === o.creditorId && unpaidEarnedCents(claim) > 0,
    );
  let running = input.state;
  const worldEvents: WorldEvent[] = [];
  for (const claim of owed(running)) {
    if (!((running.world.enterprises[firmId]?.balance ?? 0) > 0)) break;
    const events = dispatchOpenWorldCommand({
      state: running,
      manifest: input.manifest,
      policies: input.policies,
      actorId: o.creditorId,
      requestId: `${input.requestId}:payday-${claim.id}`,
      commandType: 'AgentClaimWage',
      payload: { id: claim.id, expectedRevision: claim.revision },
    });
    if (events.some((e) => e.type === 'ActionRejected')) continue;
    worldEvents.push(...events);
    running = applyOpenSocietyEffects(running, { worldEvents: events });
  }
  const unpaid = owed(running).length > 0;
  const graceMs = o.graceUntil - o.dueAt;
  const agreementEvents: AgreementEvent[] = !unpaid
    ? [wagesSettled(o, input.state.world.clock.now, graceMs)]
    : input.lapsed
      ? [obligationDefaulted(o, input.state.world.clock.now)]
      : [];
  if (worldEvents.length === 0 && agreementEvents.length === 0) return undefined;
  return {
    ...(worldEvents.length === 0 ? {} : { worldEvents }),
    ...(agreementEvents.length === 0 ? {} : { agreementEvents }),
  };
}
