import { floorCents } from '@aivilization/economy';
import { publicPremisesOperation } from './publicPremisesOperation';
import type { ResidentPremisesPayload, PremisesAuthorization } from './residentPremises';
import type { PrincipalCollectivePort } from './principalCollectivePort';
import { publicMaterialOperation } from './publicMaterialOperation';
import type { ResidentMaterialsPayload } from './residentMaterials';
import { decideWorldPrincipalControl } from './resourcePrincipals';
import type { PrincipalControlChanged } from '@aivilization/authority';
import {
  createEventEnvelope,
  refusal,
  type RefusalReason,
  refusalCodeOf,
  reasonOfError,
} from '@aivilization/sim-core';
import {
  PUBLIC_GOVERNANCE_POLICY,
  createPublicGovernanceState,
  decidePublicCommand,
  preparePublicExecution,
  completePublicExecution,
  completePublicOfficeAct,
  decidePublicOfficeCommand,
  preparePublicOfficeAct,
  dueOfficeNotices,
  officeActAuthorization,
  officeChecksOf,
  officeDayBaseline,
  officeNoticeMs,
  officeNoticeOf,
  officeParameterStepViolation,
  officePaidWithinDay,
  officePaymentBenefitsHolder,
  assertPublicActionForTown,
  publicActionNeedsCatalogs,
  type PublicAction,
  type PublicGovernanceEvent,
  type PublicGovernanceState,
  type PublicOfficeCommand,
  type PublicProposal,
  type PublicJurisdictionGrant,
  type PublicProcedure,
  type PublicCommand,
  type PublicOfficeActContext,
  type PublicResidency,
} from '@aivilization/governance';
import {
  enactPublicHousing,
  type PublicHousingChanged,
  schedulePublicEmployment,
  type PublicEmploymentChanged,
  assertValidTownGovernancePolicy,
  decideGovernanceChange,
  type PublicTermsCatalogs,
  createInitialTownGovernanceState,
  type TownGovernancePolicy,
} from '@aivilization/society';
import type { WorldProjection } from './projection';
import { applyWorldEvent } from './projection';
import type { WorldEvent, GovernancePolicyChangedPayload } from './events';
import { publicPolicyCommand } from './publicPolicyAction';
import { decidePublicPayment, type PublicPaymentCommit } from './publicPayment';
import type { Controller } from '@aivilization/authority';
import type { PublicBankChanged } from '@aivilization/credit';
import {
  decideImmigrationAction,
  decidePublicBankAction,
  officeActRestoration,
  standingSetting,
  type ResidentImmigrationLimitsChanged,
  type StandingPolicies,
} from './publicOffices';
import { decideReliefAction } from './publicRelief';
import type {
  LogisticsTermsChanged,
  PublicReliefChanged,
  PublicServicesChanged,
  PublicTransitChanged,
} from '@aivilization/society';
import { decideTransitAction } from './publicTransit';
import { decideLandTenureAction } from './handlers/landTenure';
import { decideCommonsRuleAction } from './handlers/commons';
import { decideStateOwnedAction } from './stateOwned';
import { decideSectorTaxAction } from './handlers/sectorTax';
import { decideTownRuleAction, type TownRulesTerms } from './townRules';
import { decideServicesAction } from './publicServices';
import { decideLogisticsAction } from './residentLogistics';
import {
  decideCourtRulingEffect,
  decideCourtsAction,
  type CourtRulingCommit,
} from './publicCourts';
import type { CourtTermsChanged } from '@aivilization/governance';

type Context = {
  readonly collective?: PrincipalCollectivePort;
  readonly premisesAuthorization?: PremisesAuthorization;
  readonly controllerAvailable?: (controller: Controller) => boolean;
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
  /** The tax, budget and subsidy in force, so an office act can record what it replaced. */
  readonly standingPolicies?: StandingPolicies;
  /**
   * The town's occupations and goods, which housing, employment and services terms must name.
   * An action with such terms is refused (`town-catalogs-required`) when they are absent.
   */
  readonly catalogs?: PublicTermsCatalogs;
  /**
   * public-offices-v3: the collectives a resident is a member of (the society kernel's charters),
   * so an office cannot pay their common accounts. Absent: no collective ties are known.
   */
  readonly memberCollectives?: (residentId: string) => readonly string[];
  /**
   * A household town (town-voice-v1): who counts in the electorate of a proposal opened now, one
   * living adult per household, ascending. Absent: every resident in town.
   */
  readonly voters?: () => readonly string[];
  /** town-rules-v1: the definition's rule entries (bounds and keys). */
  readonly townRules?: TownRulesTerms;
};
const no = (reason: RefusalReason) => ({ accepted: false as const, reason });
/**
 * public-offices-v3: what the world knows of the holder when an office pays (read only): the
 * enterprises they control, own any share of or work in, the common accounts of the collectives
 * they belong to, and the treasury the daily pay cap is a share of.
 */
export function publicOfficeActContext(
  input: Pick<Context, 'projection' | 'memberCollectives'>,
  holderId: string,
): PublicOfficeActContext {
  const w = input.projection;
  const collectives = new Set(input.memberCollectives?.(holderId) ?? []);
  const controls = (c: { readonly kind: string; readonly id: string } | undefined) =>
    !!c &&
    ((c.kind === 'resident' && c.id === holderId) ||
      (c.kind === 'collective' && collectives.has(c.id)));
  const holderEnterprises = Object.values(w.enterprises)
    .filter(
      (e) =>
        e.status !== 'closed' &&
        (e.ownerAgentId === holderId ||
          (e.ownershipShares?.[holderId] ?? 0) > 0 ||
          e.employeeAgentIds.some((id) => id === holderId) ||
          controls(e.control?.controller)),
    )
    .map((e) => e.enterpriseId)
    .sort();
  const holderCommonAccounts = Object.values(w.commonAccounts?.accounts ?? {})
    .filter((account) => collectives.has(account.collectiveId))
    .map((account) => account.id)
    .sort();
  return { holderEnterprises, holderCommonAccounts, treasury: w.treasury ?? 0 };
}
/** Decision time only: an action's terms name the town's occupations and goods. */
function checkActionForTown(
  input: Context,
  action: PublicAction,
): { accepted: false; reason: RefusalReason } | undefined {
  if (!publicActionNeedsCatalogs(action)) return undefined;
  if (!input.catalogs) return no('town-catalogs-required');
  try {
    const grant = input.projection.publicGovernance?.authority.grant;
    if (!grant) return no('public-governance-not-enabled');
    assertPublicActionForTown(action, input.catalogs, grant);
  } catch {
    return no(refusal('public-action-outside-grant-or-invalid'));
  }
  return undefined;
}
export function enableResidentPublicGovernanceEvent(
  input: Omit<Context, 'actorId'> & {
    grant: PublicJurisdictionGrant;
    procedure: PublicProcedure;
    institutionPolicy: TownGovernancePolicy;
  },
): WorldEvent {
  if (input.projection.publicGovernance) throw Error('public-governance-already-enabled');
  if (input.grant.residents.some((id) => !input.projection.agents[id]))
    throw Error('public-grant-resident-not-in-world');
  createPublicGovernanceState(input.grant, input.procedure);
  assertValidTownGovernancePolicy(input.institutionPolicy);
  return createEventEnvelope({
    id: `${input.requestId}:public-enabled`,
    simulationId: input.simulationId,
    type: 'ResidentPublicGovernanceEnabled',
    sequence: input.nextSequence,
    occurredAt: input.projection.clock.now,
    payload: {
      policy: PUBLIC_GOVERNANCE_POLICY,
      grant: structuredClone(input.grant),
      procedure: structuredClone(input.procedure),
      institutionPolicy: structuredClone(input.institutionPolicy),
    },
  });
}
/** World effects of one public action, decided on current facts; shared by decisions and office acts. */
type PublicEffects = {
  principalChange?: PrincipalControlChanged;
  materialCommit?: ResidentMaterialsPayload;
  premisesCommit?: ResidentPremisesPayload;
  policyChange?: GovernancePolicyChangedPayload;
  housingChange?: PublicHousingChanged;
  employmentChange?: PublicEmploymentChanged;
  publicPayment?: PublicPaymentCommit;
  bankChange?: PublicBankChanged;
  immigrationChange?: ResidentImmigrationLimitsChanged;
  reliefChange?: PublicReliefChanged;
  transitChange?: PublicTransitChanged;
  servicesChange?: PublicServicesChanged;
  logisticsChange?: LogisticsTermsChanged;
  courtsChange?: CourtTermsChanged;
  courtRuling?: CourtRulingCommit;
};
function decidePublicEffects(
  input: Context,
  proposal: PublicProposal,
  eventId: string,
): { accepted: true; effects: PublicEffects } | { accepted: false; reason: RefusalReason } {
  const state = input.projection.publicGovernance!;
  const at = input.projection.clock.now,
    action = proposal.action,
    effects: PublicEffects = {};
  const catalogs = input.catalogs;
  if (publicActionNeedsCatalogs(action) && !catalogs) return no('town-catalogs-required');
  if (action.kind === 'manage-resource') {
    if (action.request.resourceKind === 'stock') {
      const d = publicMaterialOperation({ ...input, proposal });
      if (!d.accepted) return d;
      effects.materialCommit = d.commit;
    } else {
      const d = publicPremisesOperation({ ...input, proposal });
      if (!d.accepted) return d;
      effects.premisesCommit = d.commit;
    }
  }
  if (action.kind === 'control-resource') {
    const d = decideWorldPrincipalControl({
      ...input,
      request: action.request,
      publicExecution: { proposalId: proposal.id, proposalRevision: proposal.revision },
    });
    if (!d.accepted) return d;
    if (
      d.change.control.authorization.source.kind !== 'public' ||
      d.change.control.authorization.source.proposalId !== proposal.id
    )
      return no('public-principal-source-required');
    effects.principalChange = d.change;
  }
  const source = {
    kind: 'public-decision' as const,
    proposalId: proposal.id,
    actorId: input.actorId,
    procedureRevision: proposal.procedureRevision,
  };
  if (action.kind === 'set-housing') {
    if (!input.projection.publicHousing) return no('public-housing-not-enabled');
    try {
      effects.housingChange = enactPublicHousing({
        state: input.projection.publicHousing,
        at,
        expectedRevision: action.expectedRevision,
        terms: action.terms,
        source,
        goods: catalogs!.goods,
      });
    } catch (error) {
      return no(reasonOfError(error));
    }
  }
  if (action.kind === 'set-employment') {
    if (!input.projection.publicEmployment) return no('public-employment-not-enabled');
    try {
      effects.employmentChange = schedulePublicEmployment({
        state: input.projection.publicEmployment,
        at,
        expectedRevision: action.expectedRevision,
        terms: action.terms,
        source,
        catalogs: catalogs!,
      });
    } catch (error) {
      return no(reasonOfError(error));
    }
  }
  if (action.kind === 'pay') {
    const d = decidePublicPayment({
      projection: input.projection,
      proposal,
      actorId: input.actorId,
      transactionId: eventId,
    });
    if (!d.accepted) return d;
    effects.publicPayment = d.commit;
  }
  if (action.kind === 'set-bank') {
    const d = decidePublicBankAction(input.projection, proposal, input.actorId);
    if (!d.accepted) return d;
    effects.bankChange = d.change;
  }
  if (action.kind === 'set-immigration') {
    const d = decideImmigrationAction(input.projection, proposal, input.actorId);
    if (!d.accepted) return d;
    effects.immigrationChange = d.change;
  }
  if (action.kind === 'set-relief') {
    const d = decideReliefAction(input.projection, proposal, input.actorId);
    if (!d.accepted) return d;
    effects.reliefChange = d.change;
  }
  if (action.kind === 'set-transit') {
    const d = decideTransitAction(input.projection, proposal, input.actorId);
    if (!d.accepted) return d;
    effects.transitChange = d.change;
  }
  if (action.kind === 'set-services') {
    const d = decideServicesAction(
      input.projection,
      proposal,
      input.actorId,
      catalogs!.occupations,
    );
    if (!d.accepted) return d;
    effects.servicesChange = d.change;
  }
  if (action.kind === 'set-logistics') {
    const d = decideLogisticsAction(input.projection, proposal, input.actorId);
    if (!d.accepted) return d;
    effects.logisticsChange = d.change;
  }
  if (action.kind === 'set-courts') {
    const d = decideCourtsAction(input.projection, proposal, input.actorId);
    if (!d.accepted) return d;
    effects.courtsChange = d.change;
  }
  if (action.kind === 'rule-case') {
    const d = decideCourtRulingEffect(input.projection, proposal, input.actorId, eventId);
    if (!d.accepted) return d;
    effects.courtRuling = d.commit;
  }
  if (action.kind === 'set-sector-tax') {
    const d = decideSectorTaxAction(input.projection, proposal);
    if (!d.accepted) return { accepted: false, reason: d.reason };
  }
  if (action.kind === 'set-land-tenure') {
    const d = decideLandTenureAction(input.projection, proposal);
    if (!d.accepted) return { accepted: false, reason: d.reason };
  }
  if (action.kind === 'set-commons-rules') {
    const d = decideCommonsRuleAction(input.projection, proposal);
    if (!d.accepted) return { accepted: false, reason: d.reason };
  }
  if (action.kind === 'set-town-rule') {
    const d = decideTownRuleAction(input.projection, proposal, input.townRules);
    if (!d.accepted) return { accepted: false, reason: d.reason };
  }
  if (action.kind === 'set-state-owned') {
    const d = decideStateOwnedAction(input.projection, proposal);
    if (!d.accepted) return { accepted: false, reason: d.reason };
  }
  const command = publicPolicyCommand(state.authority.grant.id, proposal, input.actorId);
  if (command) {
    const d = decideGovernanceChange({
      state: input.projection.governance ?? createInitialTownGovernanceState(),
      command,
      policy: state.institutionPolicy,
    });
    if (d.status === 'rejected') return no(d.reason);
    const { type, ...fact } = d.event;
    void type;
    effects.policyChange = { ...fact, changedAt: at };
  }
  return { accepted: true, effects };
}
function effectsPayload(effects: PublicEffects) {
  return {
    ...(effects.principalChange ? { principalChange: effects.principalChange } : {}),
    ...(effects.materialCommit ? { materialCommit: effects.materialCommit } : {}),
    ...(effects.premisesCommit ? { premisesCommit: effects.premisesCommit } : {}),
    ...(effects.policyChange ? { policyChange: effects.policyChange } : {}),
    ...(effects.housingChange ? { housingChange: effects.housingChange } : {}),
    ...(effects.employmentChange ? { employmentChange: effects.employmentChange } : {}),
    ...(effects.publicPayment ? { publicPayment: effects.publicPayment } : {}),
    ...(effects.bankChange ? { bankChange: effects.bankChange } : {}),
    ...(effects.immigrationChange ? { immigrationChange: effects.immigrationChange } : {}),
    ...(effects.reliefChange ? { reliefChange: effects.reliefChange } : {}),
    ...(effects.transitChange ? { transitChange: effects.transitChange } : {}),
    ...(effects.servicesChange ? { servicesChange: effects.servicesChange } : {}),
    ...(effects.logisticsChange ? { logisticsChange: effects.logisticsChange } : {}),
    ...(effects.courtsChange ? { courtsChange: effects.courtsChange } : {}),
    ...(effects.courtRuling ? { courtRuling: effects.courtRuling } : {}),
  };
}
function committed(
  input: Context,
  eventId: string,
  events: readonly PublicGovernanceEvent[],
  effects: PublicEffects = {},
) {
  return {
    accepted: true as const,
    events: [
      createEventEnvelope({
        id: eventId,
        simulationId: input.simulationId,
        type: 'ResidentPublicGovernanceCommitted' as const,
        sequence: input.nextSequence,
        occurredAt: input.projection.clock.now,
        payload: {
          policyVersion: PUBLIC_GOVERNANCE_POLICY.version,
          events,
          ...effectsPayload(effects),
        },
      }),
    ],
  };
}
export type ResidentPublicGovernanceCommand =
  | PublicCommand
  | { type: 'execute'; id: string; expectedRevision: number }
  | PublicOfficeCommand
  | {
      /** public-offices-v1: the holder issues an action their office holds, alone and at once. */
      type: 'act';
      officeId: string;
      action: PublicAction;
      text?: string;
    };
export function residentPublicGovernanceCommand(
  input: Context & { command: ResidentPublicGovernanceCommand },
):
  | { readonly accepted: true; readonly events: readonly WorldEvent[] }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const state = input.projection.publicGovernance;
  if (!state) return no('public-governance-not-enabled');
  if (!input.projection.agents[input.actorId]) return no('known-public-resident-required');
  const at = input.projection.clock.now,
    c = input.command,
    eventId = `${input.requestId}:public`,
    alive = (id: string) => Object.hasOwn(input.projection.agents, id),
    residency: PublicResidency = {
      isResident: alive,
      residents: () => input.voters?.() ?? Object.keys(input.projection.agents).sort(),
    };
  if (c.type === 'stand' || c.type === 'withdraw-candidacy' || c.type === 'elect') {
    const d = decidePublicOfficeCommand(state.authority, input.actorId, at, c, alive);
    return d.accepted ? committed(input, eventId, d.events) : d;
  }
  if (c.type === 'act') {
    const context = publicOfficeActContext(input, input.actorId);
    const ready = preparePublicOfficeAct(
      state.authority,
      input.actorId,
      at,
      c.officeId,
      c.action,
      context,
    );
    if (!ready.accepted) return ready;
    const outsideTown = checkActionForTown(input, c.action);
    if (outsideTown) return outsideTown;
    const notice = state.authority.offices
      ? officeNoticeOf(state.authority.offices.policy)
      : undefined;
    const noticeMs = notice ? officeNoticeMs(notice, c.action, context?.treasury ?? 0) : undefined;
    const replaced = standingSetting(input.projection, c.action.kind, input.standingPolicies);
    // public-offices-v4: an announced act is still decided now as a feasibility check; only the
    // recorded effect waits for its deadline. The parameter-step bound is part of that check, so a
    // step no office could take is refused when issued rather than found out at the deadline.
    if (noticeMs !== undefined && state.authority.offices && replaced) {
      const checks = officeChecksOf(state.authority.offices.policy);
      if (
        checks &&
        officeParameterStepViolation(
          officeDayBaseline(state.authority.offices, c.action.kind, at) ?? replaced.action,
          c.action,
          checks.maxParameterStep,
        )
      )
        return no(refusal('public-office-parameter-step-too-large'));
    }
    // public-offices-v4: an announced act is still decided now as a feasibility check; only the
    // recorded effect waits for its deadline.
    const d = decidePublicEffects(input, ready.authorization, eventId);
    if (!d.accepted) return d;
    const complete = completePublicOfficeAct(state.authority, {
      actorId: input.actorId,
      at,
      officeId: c.officeId,
      action: c.action,
      ...(c.text === undefined ? {} : { text: c.text }),
      effectIds: [eventId],
      ...(replaced && noticeMs === undefined ? { replaced: replaced.action } : {}),
      context,
    });
    if (!complete.accepted) return complete;
    return committed(input, eventId, complete.events, noticeMs === undefined ? d.effects : {});
  }
  if (c.type !== 'execute') {
    const d = decidePublicCommand(state.authority, input.actorId, at, c, alive, residency);
    if (!d.accepted) return d;
    const outsideTown = c.type === 'propose' ? checkActionForTown(input, c.action) : undefined;
    return outsideTown ?? committed(input, eventId, d.events);
  }
  const ready = preparePublicExecution(
    state.authority,
    input.actorId,
    at,
    c.id,
    c.expectedRevision,
    residency,
  );
  if (!ready.accepted) return ready;
  let effective = ready.proposal;
  // Invalidating an office act restores the standing setting it replaced, if still in force.
  if (ready.action.kind === 'invalidate-decision') {
    const act = invalidatedOfficeAct(state.authority, ready.action.proposalId);
    if (act) {
      const r = officeActRestoration(input.projection, act, input.standingPolicies);
      if (!r.accepted) return r;
      if (r.action) effective = { ...ready.proposal, action: r.action };
    }
  }
  const d = decidePublicEffects(input, effective, eventId);
  if (!d.accepted) return d;
  const complete = completePublicExecution(
    state.authority,
    input.actorId,
    at,
    c.id,
    c.expectedRevision,
    [eventId],
    residency,
  );
  if (!complete.accepted) return complete;
  return committed(input, eventId, complete.events, d.effects);
}
/** The office act an invalidation names, when it names one rather than a voted decision. */
export function invalidatedOfficeAct(s: PublicGovernanceState, id: string) {
  if (Object.hasOwn(s.proposals, id) || !s.offices || !Object.hasOwn(s.offices.acts, id))
    return undefined;
  return s.offices.acts[id];
}

/**
 * public-offices-v4: the published acts whose deadline has arrived, each re-decided on the world of
 * that instant and recorded in force (with its effects) or lapsed (with a reason). One
 * `ResidentPublicGovernanceCommitted` per act, applied in order so a later act sees the earlier
 * effect. This does not re-run a ballot or invent a decision: the act was already issued.
 */
export function publicOfficeNoticesDueEvents(input: Context): WorldEvent[] {
  const offices = input.projection.publicGovernance?.authority.offices;
  if (!offices) return [];
  const due = dueOfficeNotices(offices, input.projection.clock.now);
  const events: WorldEvent[] = [];
  let working = input.projection;
  for (const [index, act] of due.entries()) {
    const at = working.clock.now;
    const eventId = `${input.requestId}:notice:${act.id}`;
    const state = working.publicGovernance!;
    const office = state.authority.offices!;
    const seat = office.seats[act.officeId];
    const lapsed = (reason: RefusalReason): PublicGovernanceEvent => ({
      type: 'PublicOfficeNoticeEnded',
      actId: act.id,
      previousRevision: act.revision,
      at,
      outcome: 'lapsed',
      reason: refusalCodeOf(reason),
    });
    let governance: PublicGovernanceEvent;
    let effects: PublicEffects = {};
    if (
      !seat?.holder ||
      seat.holder.residentId !== act.holderId ||
      !Object.hasOwn(working.agents, act.holderId) ||
      !(seat.holder.since <= at && at < seat.holder.until)
    ) {
      governance = lapsed('holder-no-longer-in-office');
    } else {
      const outsideTown = checkActionForTown({ ...input, projection: working }, act.action);
      const replaced = standingSetting(working, act.action.kind, input.standingPolicies);
      const checks = officeChecksOf(office.policy);
      const stepTooLarge =
        !!checks &&
        !!replaced &&
        !!officeParameterStepViolation(
          officeDayBaseline(office, act.action.kind, at) ?? replaced.action,
          act.action,
          checks.maxParameterStep,
        );
      const payLapsed =
        checks && act.action.kind === 'pay'
          ? (() => {
              const context = publicOfficeActContext(
                { ...input, projection: working },
                act.holderId,
              );
              if (officePaymentBenefitsHolder(act.holderId, act.action.recipient, context))
                return refusal('public-office-self-payment');
              const cap = floorCents(checks.maxDailyPayShare * Math.max(0, context.treasury));
              return officePaidWithinDay(office, act.officeId, at) + act.action.amount > cap
                ? refusal('public-office-daily-pay-limit')
                : undefined;
            })()
          : undefined;
      if (outsideTown) governance = lapsed(outsideTown.reason);
      else if (stepTooLarge) governance = lapsed(refusal('public-office-parameter-step-too-large'));
      else if (payLapsed) governance = lapsed(payLapsed);
      else {
        const proposal = officeActAuthorization(state.authority, act);
        const d = decidePublicEffects(
          { ...input, projection: working, actorId: act.holderId },
          proposal,
          eventId,
        );
        if (!d.accepted) governance = lapsed(d.reason);
        else {
          effects = d.effects;
          governance = {
            type: 'PublicOfficeNoticeEnded',
            actId: act.id,
            previousRevision: act.revision,
            at,
            outcome: 'in-force',
            ...(replaced ? { replaced: replaced.action } : {}),
          };
        }
      }
    }
    const event = createEventEnvelope({
      id: eventId,
      simulationId: input.simulationId,
      type: 'ResidentPublicGovernanceCommitted' as const,
      sequence: input.nextSequence + index,
      occurredAt: at,
      payload: {
        policyVersion: PUBLIC_GOVERNANCE_POLICY.version,
        events: [governance],
        ...effectsPayload(effects),
      },
    });
    events.push(event);
    working = applyWorldEvent(working, event);
  }
  return events;
}
