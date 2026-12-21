import { quoteWorldLaborCompensation } from './laborCompensationSource';
import {
  RESIDENT_LABOR_POLICY,
  assertResidentLaborPolicy,
  startResidentLabor,
  progressResidentLabor,
  stopResidentLabor,
  advanceElapsedLaborPhysiology,
  calculateLaborPay,
  type ResidentLaborEvent,
} from '@aivilization/society';
import { decideEnableEarnedPayroll, isEnterpriseOperational } from '@aivilization/enterprise';
import { createEventEnvelope, type CommandEnvelope } from '@aivilization/sim-core';
import { applyWorldEvent, type WorldProjection } from './projection';
import type { WorldEvent } from './events';
import type { UseSpaceConfig } from '@aivilization/industry';
import type { WorldCommandPolicies } from './agentActions';
import { assertAgentWorkPayload } from './commands';
import { assertResidentRestTimeCompatibility } from './residentRestTime';
import { mayEnterWorldPremises, worldPremisesUseUntil, premisesAtLocation } from './premisesAccess';
import {
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
  makeMemoryEvent,
} from './handlers/shared';
import { decideEarnedCompensation, applyEarnedCompensationProof } from './earnedCompensation';
import { prepareEarnedWageEstatePayment } from './earnedWageEstate';
import { claimProductiveWageEvent } from './productiveWages';
import { stopUnavailableProductiveWork } from './productiveEmploymentLifecycle';
import type {
  FirmRecipe,
  ResidentLaborConfiguration,
  ResidentLaborTerms,
} from './residentLaborModel';
import { firmProductionMade, firmRecipeUnitsInStock } from './firmProduction';
import { enterpriseUtilityLimit } from './handlers/utilityNetwork';
import type { IndustryFactoryPolicy } from './industryFactoryModel';
import {
  factoryEventsForStoppedLabor,
  factoryStartEvent,
  planFactoryStart,
  resolveFactoryLine,
} from './industryFactory';
import {
  readStandingCrops,
  standingCropHarvestMade,
  standingCropHarvestRecipe,
  standingCropIdFromRecipe,
} from './standingCrops';
import { proficiencyStep, type WorkProficiencyTerms } from './gen2Terms';
import { skillTierV2ProjectionOf } from './hApplier';
import { practiceKeyV2 } from '@aivilization/society';
import { decideStationUse } from '@aivilization/premises';
import {
  enterpriseWorkplace,
  nearestWorkplaceHint,
  stationsInUse,
  townFacilitiesOn,
} from './townFacilities';

type Context = {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly actorId: string;
  readonly useSpace?: UseSpaceConfig;
  readonly industryFactory?: IndustryFactoryPolicy;
};
export function assertResidentLaborConfiguration(
  w: WorldProjection,
  c: ResidentLaborConfiguration,
) {
  assertResidentLaborPolicy(c.policy);
  calculateLaborPay(1, 1, c.pay);
  if (
    !w.residentRest ||
    ![...Object.values(c.effort), ...Object.values(c.critical)].every(
      (n) => Number.isFinite(n) && n >= 0,
    ) ||
    !c.locationIds.length ||
    new Set(c.locationIds).size !== c.locationIds.length ||
    c.locationIds.some(
      (id) => !w.locations[id]?.activityAffinities.includes('work') || premisesAtLocation(w, id),
    )
  )
    throw Error('invalid-resident-labor-configuration');
}
export function enableResidentLaborEvent(
  input: Omit<Context, 'actorId'> & {
    readonly policies: WorldCommandPolicies;
  },
): WorldEvent {
  const w = input.projection,
    p = input.policies;
  assertResidentRestTimeCompatibility(p);
  if (
    w.residentLabor ||
    !p.laborPay ||
    Object.values(w.activityTimeByAgent).some(
      (a) => a.availableAt > w.clock.now && a.settlementTiming === 'effects-at-commit',
    )
  )
    throw Error('labor-activation-requires-period-pay-and-no-prepaid-activity');
  const configuration: ResidentLaborConfiguration = {
    policy: RESIDENT_LABOR_POLICY,
    pay: { ...p.laborPay },
    effort: { ...p.laborCost },
    critical: { ...p.criticalThresholds },
    locationIds: Object.values(w.locations)
      .filter((l) => l.activityAffinities.includes('work') && !premisesAtLocation(w, l.locationId))
      .map((l) => String(l.locationId))
      .sort(),
  };
  assertResidentLaborConfiguration(w, configuration);
  const enterprises = Object.values(w.enterprises)
    .filter((e) => e.status !== 'closed')
    .sort((a, b) =>
      a.enterpriseId < b.enterpriseId ? -1 : a.enterpriseId > b.enterpriseId ? 1 : 0,
    )
    .map((e) => {
      const d = decideEnableEarnedPayroll(e);
      if (!d.accepted) throw Error(d.reason);
      return { enterpriseId: e.enterpriseId, event: d.event };
    });
  return createEventEnvelope({
    id: `${input.requestId}:labor-enabled`,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: w.clock.now,
    type: 'ResidentLaborEnabled',
    payload: { configuration, enterprises },
  });
}

/** One atomic world fact contains the body process, enterprise obligation and balanced payment. */
export function residentLaborCommit(
  input: Context & {
    readonly sessionId: string;
    readonly labor?: ResidentLaborEvent;
    readonly terms?: ResidentLaborTerms;
    readonly pay: boolean;
    /** firm-production-v1, on a start: the recipe the session makes. */
    readonly recipe?: FirmRecipe;
  },
): WorldEvent {
  const w = input.projection,
    state = w.residentLabor;
  if (!state) throw Error('resident-labor-not-enabled');
  const session = input.labor?.session ?? state.process.sessions[input.sessionId];
  if (!session) throw Error('resident-labor-not-found');
  const enterprise = w.enterprises[session.enterpriseId];
  if (!enterprise) throw Error('labor-enterprise-missing');
  const terms = input.terms ?? state.termsBySession[session.id];
  if (!terms) throw Error('labor-compensation-missing');
  const id = `${input.requestId}:labor`;
  // firm-production-v1: the whole units the work settled now completes, from the firm's stock
  // (or from a ripe standing crop in the field when the session harvests one).
  const recipe = input.recipe ?? state.recipeBySession?.[session.id];
  const utilityCap = enterpriseUtilityLimit(w, session.enterpriseId, session.settledAt)?.maxUnits;
  const fromMs = input.recipe ? 0 : (state.process.sessions[session.id]?.elapsedMs ?? 0);
  const standingCropId = standingCropIdFromRecipe(recipe?.id);
  const made =
    recipe && input.labor
      ? standingCropId !== undefined
        ? standingCropHarvestMade(
            readStandingCrops(w)?.[standingCropId],
            recipe,
            enterprise.enterpriseId,
            session.locationId,
            fromMs,
            session.elapsedMs,
          )
        : firmProductionMade(
            recipe,
            enterprise.inventory,
            fromMs,
            session.elapsedMs,
            utilityCap,
            input.useSpace,
          )
      : undefined;
  const compensation = decideEarnedCompensation({
    enterprise,
    claimId: session.id,
    terms,
    previouslyWithheldCents: state.withheldCentsBySession[session.id] ?? 0,
    pay: input.pay,
    transactionId: `${id}:pay`,
    ...(input.labor
      ? {
          work: {
            actorId: session.actorId,
            startedAt: session.startedAt,
            plannedMs: session.until - session.startedAt,
            settledAt: session.settledAt,
            elapsedMs: session.elapsedMs,
            ended: session.status !== 'active',
          },
        }
      : {}),
  });
  const departed = !w.agents[session.actorId];
  const verified = departed
    ? applyEarnedCompensationProof({
        enterprise,
        claimId: session.id,
        actorId: session.actorId,
        terms,
        previousWithheldCents: state.withheldCentsBySession[session.id] ?? 0,
        payload: compensation,
        transactionId: `${id}:pay`,
        ...(input.labor
          ? {
              work: {
                actorId: session.actorId,
                startedAt: session.startedAt,
                plannedMs: session.until - session.startedAt,
                settledAt: session.settledAt,
                elapsedMs: session.elapsedMs,
                ended: session.status !== 'active',
              },
            }
          : {}),
      })
    : undefined;
  const estatePayment = verified
    ? prepareEarnedWageEstatePayment(w, {
        actorId: session.actorId,
        enterpriseId: session.enterpriseId,
        claimId: session.id,
        claimRevision: verified.enterprise.earnedPayroll!.claims[session.id]!.revision,
        transactionId: `${id}:pay`,
        paidCents: verified.paidCents,
        tax: verified.tax,
      })
    : undefined;
  return createEventEnvelope({
    id,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: !departed && input.labor ? session.settledAt : w.clock.now,
    type: 'ResidentLaborCommitted',
    payload: {
      policyVersion: state.configuration.policy.version,
      actorId: input.actorId,
      enterpriseId: session.enterpriseId,
      sessionId: session.id,
      ...(input.labor ? { labor: input.labor } : {}),
      ...(input.terms ? { terms: input.terms } : {}),
      ...compensation,
      ...(estatePayment ? { estatePayment } : {}),
      ...(input.recipe ? { recipe: input.recipe } : {}),
      ...(made ? { made } : {}),
    },
  });
}

/**
 * firm-production-v1: the actor owns this firm and is not on its payroll: they may work in it for
 * no wage. (An owner who also holds a job in it works as its employee.)
 */
export function ownsFirmWithoutPayroll(
  enterprise: { readonly ownerAgentId: string; readonly employeeAgentIds: readonly string[] },
  actorId: string,
): boolean {
  return enterprise.ownerAgentId === actorId && !enterprise.employeeAgentIds.includes(actorId);
}

/**
 * Shared precondition used by both `handleResidentLabor` and `workAffordances` so exhausted or
 * critically ill residents are never offered a dead work handle.
 */
export function laborEffortBudgetRefusal(input: {
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly laborSeconds: number;
  readonly policies: Pick<WorldCommandPolicies, 'calendar' | 'sleepDeprivation'>;
  readonly publicPost?: boolean;
}): string | undefined {
  const actor = input.projection.agents[input.actorId];
  if (actor === undefined) return 'unknown-actor';
  if (input.publicPost === true) {
    const c = input.projection.publicLabor?.configuration;
    if (c === undefined) return undefined;
    if (
      actor.physiology.energy <= c.body.critical.energy ||
      actor.physiology.health <= c.body.critical.health
    )
      return 'public-worker-physically-unavailable';
    return undefined;
  }
  const state = input.projection.residentLabor;
  if (state === undefined) return undefined;
  const physical = advanceElapsedLaborPhysiology({
    previous: actor.physiology,
    elapsedMs: input.laborSeconds * 1000,
    decay: input.policies.calendar?.physiologicalDecay ?? {
      energyPerHour: 0,
      satietyPerHour: 0,
    },
    labor: state.configuration.effort,
    ...(input.policies.sleepDeprivation ? { deprivation: input.policies.sleepDeprivation } : {}),
  });
  const critical = state.configuration.critical;
  if (
    actor.physiology.energy <= critical.energy ||
    actor.physiology.health <= critical.health ||
    physical.next.energy <= critical.energy ||
    physical.next.health <= critical.health
  )
    return 'insufficient-labor-effort-budget';
  return undefined;
}

/**
 * Exact maximum feasible labor duration (whole minutes, clamped to `maxSeconds`) using the
 * authoritative `laborEffortBudgetRefusal` predicate so callers never duplicate physiology math.
 */
export function maxAvailableLaborSeconds(input: {
  readonly projection: WorldProjection;
  readonly actorId: string;
  readonly maxSeconds: number;
  readonly minSeconds?: number;
  readonly policies: Pick<WorldCommandPolicies, 'calendar' | 'sleepDeprivation'>;
  readonly publicPost?: boolean;
}): number {
  const minSeconds = Math.max(60, input.minSeconds ?? 1800);
  const maxSeconds = Math.max(0, Math.floor(input.maxSeconds));
  if (maxSeconds < minSeconds) return 0;
  const check = (seconds: number) =>
    laborEffortBudgetRefusal({
      projection: input.projection,
      actorId: input.actorId,
      laborSeconds: seconds,
      policies: input.policies,
      ...(input.publicPost === undefined ? {} : { publicPost: input.publicPost }),
    }) === undefined;
  if (!check(minSeconds)) return 0;
  if (check(maxSeconds)) return maxSeconds;
  let lo = Math.floor(minSeconds / 60);
  let hi = Math.floor(maxSeconds / 60);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (check(mid * 60)) lo = mid;
    else hi = mid - 1;
  }
  return lo * 60;
}

/** True for private employment in the explicit mode; omitted employer cannot bypass into public wages. */
export function usesResidentLabor(w: WorldProjection, actorId: string, payload: unknown): boolean {
  return (
    !!w.residentLabor &&
    (!!(payload && typeof payload === 'object' && 'enterpriseId' in payload) ||
      Object.values(w.enterprises).some((e) => e.employeeAgentIds.some((id) => id === actorId)))
  );
}
export function handleResidentLabor(input: {
  readonly projection: WorldProjection;
  readonly command: CommandEnvelope<'AgentWork' | 'AgentStopWork' | 'AgentClaimWage', unknown>;
  readonly policies: WorldCommandPolicies;
  readonly nextSequence: number;
}): WorldEvent[] {
  const w = input.projection,
    state = w.residentLabor;
  const reject = (reason: string) => rejectCommand(input, input.command.type, reason);
  if (!state) return reject('resident-labor-not-enabled');
  const actor = resolveCommandAgent(w, input.command);
  const context: Context = {
    projection: w,
    actorId: actor.agentId,
    simulationId: input.command.simulationId,
    requestId: input.command.id,
    nextSequence: input.nextSequence,
    ...(input.policies.useSpace === undefined ? {} : { useSpace: input.policies.useSpace }),
    ...(input.policies.industryFactory === undefined
      ? {}
      : { industryFactory: input.policies.industryFactory }),
  };
  const decision = parsePayload(() => {
    if (input.command.type === 'AgentWork') {
      const p = assertAgentWorkPayload(input.command.payload);
      const memberships = Object.values(w.enterprises).filter((e) =>
        e.employeeAgentIds.includes(actor.agentId),
      );
      const enterprise = p.enterpriseId
        ? w.enterprises[p.enterpriseId]
        : memberships.length === 1
          ? memberships[0]
          : undefined;
      // An employee does their own job (the one they hold) for the firm that employs them; a
      // firm's owner may work in it for no wage, making its goods (firm-production-v1).
      const owner = enterprise !== undefined && ownsFirmWithoutPayroll(enterprise, actor.agentId);
      if (
        !enterprise ||
        !isEnterpriseOperational(enterprise) ||
        (owner
          ? p.occupationName !== (actor.job ?? enterprise.occupationName)
          : !enterprise.employeeAgentIds.includes(actor.agentId) || actor.job !== p.occupationName)
      )
        throw Error('current-operational-employment-required');
      // Work that names no recipe makes the firm's line (the owner's board): a shift kept by habit
      // comes to work and makes what the shop is making. The line's inputs need not be in stock
      // now; a unit the stock cannot supply when the work settles is not made.
      const resolveStandingCropRecipe = (
        recipeId: string | undefined,
        explicit: boolean,
      ): FirmRecipe | undefined => {
        const cropId = standingCropIdFromRecipe(recipeId);
        if (cropId === undefined) return undefined;
        const crop = readStandingCrops(w)?.[cropId];
        if (crop === undefined || crop.enterpriseId !== enterprise.enterpriseId) {
          if (explicit) throw Error(`unknown-standing-crop:${cropId}`);
          return undefined;
        }
        if (explicit) {
          if (crop.locationId !== actor.locationId)
            throw Error(`standing-crop-wrong-place:${cropId}`);
          if (crop.status !== 'ready' || !(crop.remainingQuantity > 0))
            throw Error(`standing-crop-not-ready:${cropId}`);
        }
        return standingCropHarvestRecipe(crop, enterprise.industryTag ?? 'agriculture');
      };
      const usingFactory =
        input.policies.industryFactory !== undefined && input.policies.useSpace !== undefined;
      const defaultStandingCrop =
        p.recipeId === undefined && enterprise.productionRecipeId !== undefined
          ? resolveStandingCropRecipe(enterprise.productionRecipeId, false)
          : undefined;
      const explicitStandingCrop =
        p.recipeId === undefined ? undefined : resolveStandingCropRecipe(p.recipeId, true);
      const standingCropRecipe = explicitStandingCrop ?? defaultStandingCrop;
      let recipe: FirmRecipe | undefined;
      let factoryLine: ReturnType<typeof resolveFactoryLine>;
      if (usingFactory) {
        // Generation-2 firm work is production lines only; the simplified firm recipe path is gone.
        if (standingCropRecipe === undefined)
          factoryLine = resolveFactoryLine({
            projection: w,
            enterprise,
            ...(p.recipeId === undefined ? {} : { recipeId: p.recipeId }),
          });
        recipe = standingCropRecipe;
        if (
          p.recipeId !== undefined &&
          standingCropRecipe === undefined &&
          factoryLine === undefined
        )
          throw Error(`unknown-recipe:${p.recipeId}`);
        if (owner && standingCropRecipe === undefined && factoryLine === undefined)
          throw Error('owner-work-makes-a-recipe');
      } else {
        const line =
          p.recipeId === undefined && enterprise.productionRecipeId !== undefined
            ? (resolveStandingCropRecipe(enterprise.productionRecipeId, false) ??
              input.policies.firmRecipes?.find(
                (candidate) =>
                  candidate.id === enterprise.productionRecipeId &&
                  candidate.industryTag === enterprise.industryTag,
              ))
            : undefined;
        recipe =
          p.recipeId === undefined
            ? line
            : (explicitStandingCrop ??
              input.policies.firmRecipes?.find((candidate) => candidate.id === p.recipeId));
        if (p.recipeId !== undefined && explicitStandingCrop === undefined) {
          if (recipe === undefined) throw Error(`unknown-recipe:${p.recipeId}`);
          if (recipe.industryTag !== enterprise.industryTag)
            throw Error(`recipe-not-of-this-trade:${enterprise.industryTag ?? 'none'}`);
          if (firmRecipeUnitsInStock(recipe, enterprise.inventory, input.policies.useSpace) < 1)
            throw Error(
              `firm-lacks-inputs:${Object.entries(recipe.inputs)
                .filter(([good, per]) => (enterprise.inventory[good] ?? 0) < per)
                .map(([good]) => good)
                .join(',')}`,
            );
        }
        if (owner && recipe === undefined) throw Error('owner-work-makes-a-recipe');
      }
      // utility-network-v1: a firm under a committed zero-allocation utility outage cannot produce.
      if (recipe !== undefined || factoryLine !== undefined) {
        const limit = enterpriseUtilityLimit(w, enterprise.enterpriseId, w.clock.now);
        if (limit?.blocked === true) throw Error(`utility-capacity-exhausted:${limit.carrier}`);
      }
      const workplace = actor.locationId
        ? enterpriseWorkplace(w, enterprise.enterpriseId, actor.locationId)
        : undefined;
      if (
        !actor.locationId ||
        !workplace ||
        w.transitByAgent?.[actor.agentId] ||
        !mayEnterWorldPremises(w, actor.agentId, actor.locationId)
      )
        throw Error(
          townFacilitiesOn(w)
            ? `actual-initial-workplace-required: ${nearestWorkplaceHint(w, actor.agentId, enterprise.enterpriseId)}`
            : 'actual-initial-workplace-required',
        );
      // town-facilities-v1: work in the enterprise's own building holds one of its workstations.
      if (
        workplace === 'building' &&
        !decideStationUse({
          state: w.premises!,
          locationId: actor.locationId,
          kind: 'workstations',
          inUse: stationsInUse(w, actor.locationId, 'workstations'),
          userId: actor.agentId,
          durationSeconds: p.laborSeconds,
        }).accepted
      )
        throw Error(
          `enterprise-work-requires-workstation: all workstations at ${actor.locationId} are in use; ${nearestWorkplaceHint(w, actor.agentId, enterprise.enterpriseId)}`,
        );
      if (
        worldPremisesUseUntil(w, actor.agentId, actor.locationId, 'entry') <
        w.clock.now + p.laborSeconds * 1000
      )
        throw Error('labor-entry-window-exceeded');
      const budgetRefusal = laborEffortBudgetRefusal({
        projection: w,
        actorId: actor.agentId,
        laborSeconds: p.laborSeconds,
        policies: input.policies,
      });
      if (budgetRefusal !== undefined) throw Error(budgetRefusal);
      const offer = enterprise.employeeWageOffers?.[actor.agentId];
      // work-proficiency-v1: practice in the firm's trade scales what an hour makes (the recipe's
      // time per unit, recorded on the session) and a wage nobody agreed (the regime's).
      const step = proficiencyOf(w, input.policies, actor.agentId, enterprise.industryTag);
      // Fixed-wage contract: the offer/wage regime is paid as agreed. `resident-mood-v1`
      // efficiency applies to production and study output, not retroactively to an accepted wage.
      const terms = quoteWorldLaborCompensation({
        configuration: state.configuration,
        durationMs: p.laborSeconds * 1000,
        quotedWage: owner
          ? 0
          : (offer ??
            Math.round(input.policies.wageCalculator(p.occupationName) * (step?.wage ?? 1))),
        wageSource: owner
          ? 'owner-own-firm'
          : offer === undefined
            ? 'initial-wage-regime'
            : 'recorded-employment-offer',
        ...(input.policies.tax ? { tax: input.policies.tax } : {}),
      });
      if (terms.taxCents && w.treasury === undefined) throw Error('labor-tax-treasury-required');
      const started = startResidentLabor({
        state: state.process,
        id: `${input.command.id}:labor`,
        actorId: actor.agentId,
        enterpriseId: enterprise.enterpriseId,
        locationId: actor.locationId,
        occupation: p.occupationName,
        at: w.clock.now,
        durationMs: p.laborSeconds * 1000,
        ...state.configuration.effort,
      });
      if (!started.accepted) throw Error(started.reason);
      const labor = started.events[0]!;
      let factoryStart: WorldEvent | undefined;
      if (
        factoryLine !== undefined &&
        input.policies.industryFactory !== undefined &&
        input.policies.useSpace !== undefined
      ) {
        const plan = planFactoryStart({
          projection: w,
          enterpriseId: enterprise.enterpriseId,
          workerId: actor.agentId,
          line: factoryLine,
          sessionId: `${input.command.id}:factory`,
          laborSessionId: labor.session.id,
          shiftMs: p.laborSeconds * 1000,
          proficiencyOutput: step?.output ?? 1,
          workerProficiency: Math.min(1, Math.max(0, step?.output ?? 0.5)),
          at: w.clock.now,
          space: input.policies.useSpace,
          factory: input.policies.industryFactory,
        });
        if (plan.status === 'planned') {
          factoryStart = factoryStartEvent({
            session: plan.session,
            requestId: input.command.id,
            simulationId: input.command.simulationId,
            occurredAt: w.clock.now,
            nextSequence: input.nextSequence + 1,
          });
        } else if (plan.status === 'rejected') {
          throw Error(plan.reason);
        } else if (factoryLine.kind === 'definition' || factoryLine.kind === 'recipe') {
          throw Error(
            factoryLine.kind === 'recipe' && plan.reason.startsWith('factory-inputs-missing')
              ? `firm-lacks-inputs:${plan.reason.replace(/^factory-inputs-missing:?/u, '')}`
              : plan.reason,
          );
        }
      }
      const laborEvent = residentLaborCommit({
        ...context,
        sessionId: labor.session.id,
        labor,
        terms,
        pay: false,
        ...(recipe
          ? {
              recipe:
                step === undefined || step.output === 1
                  ? recipe
                  : { ...recipe, workMs: Math.max(1, Math.round(recipe.workMs / step.output)) },
            }
          : {}),
      });
      return factoryStart === undefined ? [laborEvent] : [laborEvent, factoryStart];
    }
    const p = input.command.payload;
    if (
      !p ||
      typeof p !== 'object' ||
      Array.isArray(p) ||
      Object.keys(p).sort().join(',') !== 'expectedRevision,id' ||
      !('id' in p) ||
      typeof p.id !== 'string' ||
      !('expectedRevision' in p) ||
      typeof p.expectedRevision !== 'number'
    )
      throw Error('invalid-labor-operation-payload');
    if (input.command.type === 'AgentClaimWage' && w.productiveEmployment?.claims[p.id])
      return [
        claimProductiveWageEvent({
          ...context,
          id: p.id,
          expectedRevision: p.expectedRevision,
        }),
      ];
    const session = state.process.sessions[p.id];
    if (!session || session.actorId !== actor.agentId) throw Error('own-labor-required');
    if (input.command.type === 'AgentClaimWage') {
      const claim = w.enterprises[session.enterpriseId]?.earnedPayroll?.claims[session.id];
      if (!claim || claim.revision !== p.expectedRevision)
        throw Error('earned-wage-revision-conflict');
      return [residentLaborCommit({ ...context, sessionId: p.id, pay: true })];
    }
    const stopped = stopResidentLabor({
      state: state.process,
      actorId: actor.agentId,
      id: p.id,
      expectedRevision: p.expectedRevision,
      at: w.clock.now,
    });
    if (!stopped.accepted) throw Error(stopped.reason);
    const laborEvent = residentLaborCommit({
      ...context,
      sessionId: p.id,
      labor: stopped.events[0]!,
      pay: true,
    });
    const factoryEvents = factoryEventsForStoppedLabor({
      projection: w,
      laborSessionId: p.id,
      at: w.clock.now,
      reason: 'labor-stopped',
      simulationId: input.command.simulationId,
      requestId: input.command.id,
      nextSequence: input.nextSequence + 1,
    });
    return [laborEvent, ...factoryEvents];
  });
  if (decision.status === 'invalid') return reject(decision.reason);
  return [
    ...decision.payload,
    makeMemoryEvent(input, decision.payload.length, {
      summary:
        input.command.type === 'AgentWork'
          ? 'Started actual enterprise labor. No future wage or output was granted; earned wages, payment and unpaid claims can be queried.'
          : input.command.type === 'AgentStopWork'
            ? 'Personally stopped future enterprise labor; earned obligations remain.'
            : 'Received an actual payment against my own earned wage claim.',
      status: 'succeeded',
      tags: ['actual-enterprise-labor'],
    }),
  ];
}

/** Reconcile discrete employment/body facts at their boundary without deleting earned credit. */
export function stopUnavailableResidentLabor(
  input: Omit<Context, 'actorId'> & { readonly onlyActorId?: string },
): WorldEvent[] {
  let w = input.projection;
  const events: WorldEvent[] = [];
  for (const actorId of Object.keys(w.residentLabor?.process.activeByActor ?? {}).sort()) {
    if (input.onlyActorId !== undefined && actorId !== input.onlyActorId) continue;
    const state = w.residentLabor!;
    const s = state.process.sessions[state.process.activeByActor[actorId]!]!;
    const actor = w.agents[actorId],
      enterprise = w.enterprises[s.enterpriseId];
    const owner = !!enterprise && ownsFirmWithoutPayroll(enterprise, actorId);
    const reason =
      !actor ||
      !enterprise ||
      !isEnterpriseOperational(enterprise) ||
      (owner
        ? (actor.job ?? enterprise.occupationName) !== s.occupation
        : !enterprise.employeeAgentIds.some((id) => id === actorId) || actor.job !== s.occupation)
        ? ('employment-ended' as const)
        : actor.physiology.energy <= state.configuration.critical.energy ||
            actor.physiology.health <= state.configuration.critical.health
          ? ('physical-unavailable' as const)
          : undefined;
    if (!reason) continue;
    const stopped = stopResidentLabor({
      state: state.process,
      actorId: 'system',
      id: s.id,
      expectedRevision: s.revision,
      at: s.settledAt,
      reason,
    });
    if (!stopped.accepted) throw Error(stopped.reason);
    const stopRequestId = `${input.requestId}:stop:${actorId}`;
    const event = residentLaborCommit({
      ...input,
      projection: w,
      actorId: 'system',
      requestId: stopRequestId,
      nextSequence: input.nextSequence + events.length,
      sessionId: s.id,
      labor: stopped.events[0]!,
      pay: true,
    });
    events.push(event);
    w = applyWorldEvent(w, event);
    const factoryEvents = factoryEventsForStoppedLabor({
      projection: w,
      laborSessionId: s.id,
      at: s.settledAt,
      reason: reason ?? 'employment-ended',
      simulationId: input.simulationId,
      requestId: `${stopRequestId}:factory`,
      nextSequence: input.nextSequence + events.length,
    });
    for (const factoryEvent of factoryEvents) {
      events.push(factoryEvent);
      w = applyWorldEvent(w, factoryEvent);
    }
  }
  return events;
}

export function withEndedEmploymentLabor(
  input: {
    readonly command: CommandEnvelope;
    readonly projection: WorldProjection;
    readonly nextSequence: number;
  },
  events: WorldEvent[],
): WorldEvent[] {
  if (
    !input.projection.residentLabor ||
    !events.some(
      (e) => e.type === 'EnterpriseEmployeeLeft' || e.type === 'EnterpriseEmployeeLaidOff',
    )
  )
    return events;
  const projection = events.reduce(applyWorldEvent, input.projection);
  const stopped = [
    ...events,
    ...stopUnavailableResidentLabor({
      projection,
      simulationId: input.command.simulationId,
      requestId: input.command.id,
      nextSequence: input.nextSequence + events.length,
    }),
  ];
  return [
    ...stopped,
    ...stopUnavailableProductiveWork({
      projection: stopped.reduce(applyWorldEvent, input.projection),
      at: projection.clock.now,
      simulationId: input.command.simulationId,
      nextSequence: input.nextSequence + stopped.length,
    }),
  ];
}

export function progressResidentLaborEvents(
  input: Context & { readonly settledAt: number },
): WorldEvent[] {
  const state = input.projection.residentLabor;
  const id = state?.process.activeByActor[input.actorId];
  if (!state || !id) return [];
  const d = progressResidentLabor(state.process, id, input.settledAt);
  if (!d.accepted) throw Error(d.reason);
  return d.events.map((labor, i) =>
    residentLaborCommit({
      ...input,
      actorId: 'system',
      requestId: `${input.requestId}-${i}`,
      nextSequence: input.nextSequence + i,
      sessionId: id,
      labor,
      pay:
        labor.session.status !== 'active' ||
        input.settledAt % state.configuration.policy.cadenceMs === 0,
    }),
  );
}

/** The hours of practice the town has recorded for a resident in a trade (0 without any). */
export function practiceHoursOf(
  w: WorldProjection,
  residentId: string,
  industryTag: string,
): number {
  return skillTierV2ProjectionOf(w)?.practiceHours[practiceKeyV2(residentId, industryTag)] ?? 0;
}

/**
 * work-proficiency-v1: the step a resident is at in a trade, from the hours of practice the town
 * has recorded for them in it (skill-tiers-v2). Undefined without the terms or a trade.
 */
export function proficiencyOf(
  w: WorldProjection,
  policies: Pick<WorldCommandPolicies, 'proficiency'>,
  actorId: string,
  industryTag: string | undefined,
): WorkProficiencyTerms['steps'][number] | undefined {
  if (policies.proficiency === undefined || industryTag === undefined) return undefined;
  return proficiencyStep(policies.proficiency, practiceHoursOf(w, actorId, industryTag));
}

/**
 * work-proficiency-v1: the hours each labor commit of a command worked, recorded after the
 * command's events as practice in the firm's trade (the practice-hours fact,
 * `SkillTierPracticeV2Recorded`, without tiers, exams or apprenticeships). Unchanged without the
 * terms. One place for every path labor settles on (a stop, a time advance, a departure).
 */
export function withWorkPractice(
  input: {
    readonly projection: WorldProjection;
    readonly policies: Pick<WorldCommandPolicies, 'proficiency'>;
    readonly nextSequence: number;
  },
  events: readonly WorldEvent[],
): WorldEvent[] {
  if (input.policies.proficiency === undefined) return [...events];
  const w = input.projection;
  const elapsed = new Map<string, number>();
  const practice = new Map<string, { residentId: string; industryTag: string; hours: number }>();
  let last: WorldEvent | undefined;
  for (const event of events) {
    if (event.type !== 'ResidentLaborCommitted') continue;
    const session = (
      event.payload as {
        readonly labor?: {
          readonly session: {
            readonly id: string;
            readonly actorId: string;
            readonly enterpriseId: string;
            readonly elapsedMs: number;
          };
        };
      }
    ).labor?.session;
    if (session === undefined) continue;
    const before =
      elapsed.get(session.id) ?? w.residentLabor?.process.sessions[session.id]?.elapsedMs ?? 0;
    elapsed.set(session.id, session.elapsedMs);
    const industryTag = w.enterprises[session.enterpriseId]?.industryTag;
    if (session.elapsedMs <= before || industryTag === undefined) continue;
    const key = practiceKeyV2(session.actorId, industryTag);
    const row = practice.get(key) ?? { residentId: session.actorId, industryTag, hours: 0 };
    practice.set(key, { ...row, hours: row.hours + (session.elapsedMs - before) / 3_600_000 });
    last = event;
  }
  if (last === undefined) return [...events];
  const recorded = skillTierV2ProjectionOf(w)?.practiceHours ?? {};
  const at = events[events.length - 1]!.occurredAt;
  const added: WorldEvent[] = [];
  for (const [key, row] of [...practice].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const hours = Math.round(row.hours * 1e6) / 1e6;
    if (!(hours > 0) || w.agents[row.residentId] === undefined) continue;
    added.push(
      createEventEnvelope({
        id: `${last.id}:practice:${added.length}`,
        simulationId: last.simulationId,
        sequence: input.nextSequence + events.length + added.length,
        occurredAt: at,
        type: 'SkillTierPracticeV2Recorded',
        payload: {
          residentId: row.residentId,
          industryTag: row.industryTag,
          hours,
          accumulatedHours: (recorded[key] ?? 0) + hours,
          at,
        },
      }),
    );
  }
  return [...events, ...added];
}
