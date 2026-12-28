import { isEnterpriseWorkplace } from '../townFacilities';
import {
  applyResidentLaborEvent,
  retireResidentLaborSessions,
  emptyResidentLaborState,
  earnedLaborWithholding,
  EARNED_LABOR_WITHHOLDING_VERSION,
} from '@aivilization/society';
import { cowRecord, cowSet } from '../projectionDraft';
import { applyEnterpriseDomainEvent } from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import type { WorldProjection } from '../projection';
import { withPractice } from '../workPractice';
import type { ResidentLaborTerms } from '../residentLaborModel';
import { RESIDENT_ACTIVITY_PROGRESS_VERSION, type WorldEvent } from '../events';
import { applyEarnedCompensationProof } from '../earnedCompensation';
import { readSocialInsuranceState, writeSocialInsuranceState } from '../socialInsurance';
import { assertResidentLaborConfiguration } from '../residentLabor';
import { applyEarnedWageEstatePayment } from '../earnedWageEstate';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { ownsFirmWithoutPayroll } from '../residentLabor';
import { withWorkTime } from '../firmBooks';
import { applyFirmProductionMade, assertFirmRecipe } from '../firmProduction';
import { applySiteWork, siteOfRecipe, siteWorkMade } from '../construction';
import {
  applyStandingCropHarvest,
  readStandingCrops,
  standingCropHarvestMade,
  standingCropIdFromRecipe,
  writeStandingCrops,
} from '../standingCrops';

export function applyResidentLaborProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type === 'ResidentLaborEnabled') {
    if (
      w.residentLabor ||
      e.occurredAt !== w.clock.now ||
      Object.values(w.activityTimeByAgent).some(
        (a) => a.availableAt > w.clock.now && a.settlementTiming === 'effects-at-commit',
      )
    )
      throw Error('invalid-labor-activation');
    assertResidentLaborConfiguration(w, e.payload.configuration);
    const enterprises = cowRecord('enterprises', w.enterprises);
    const expectedIds = Object.values(enterprises)
      .filter((v) => v.status !== 'closed')
      .map((v) => v.enterpriseId)
      .sort();
    if (
      e.payload.enterprises.length !== expectedIds.length ||
      e.payload.enterprises.some(
        (v, i) =>
          v.enterpriseId !== expectedIds[i] || v.event.type !== 'EnterpriseEarnedPayrollEnabled',
      )
    )
      throw Error('labor-activation-enterprises-mismatch');
    for (const v of e.payload.enterprises)
      enterprises[v.enterpriseId] = applyEnterpriseDomainEvent(
        enterprises[v.enterpriseId],
        v.event,
      );
    return {
      ...w,
      enterprises,
      residentLabor: {
        configuration: structuredClone(e.payload.configuration),
        process: emptyResidentLaborState(e.payload.configuration.policy),
        termsBySession: {},
        withheldCentsBySession: {},
      },
    };
  }
  if (e.type !== 'ResidentLaborCommitted') return undefined;
  const p = e.payload,
    state = w.residentLabor,
    initialEnterprise = w.enterprises[p.enterpriseId];
  if (
    !state ||
    !initialEnterprise ||
    p.policyVersion !== state.configuration.policy.version ||
    e.occurredAt > w.clock.now ||
    !p.payroll.length ||
    p.payroll.length > 3
  )
    throw Error('invalid-labor-world-event');
  const old = state.process.sessions[p.sessionId];
  const s = p.labor?.session ?? old;
  if (!s || s.id !== p.sessionId || s.enterpriseId !== p.enterpriseId || s.settledAt > w.clock.now)
    throw Error('labor-session-world-mismatch');
  const a = w.agents[s.actorId];
  if (!a) {
    if (
      !p.estatePayment ||
      !w.residentExits?.records[s.actorId] ||
      !old ||
      p.terms ||
      p.actorId !== 'system' ||
      e.occurredAt !== w.clock.now ||
      old.settledAt > w.residentExits.records[s.actorId]!.at ||
      (p.labor
        ? old.status !== 'active' ||
          s.status !== 'interrupted' ||
          s.endReason !== 'employment-ended' ||
          s.elapsedMs !== old.elapsedMs ||
          s.settledAt !== old.settledAt
        : old.status === 'active')
    )
      throw Error('labor-preserved-exit-source-required');
  } else if (p.estatePayment) throw Error('labor-living-estate-proof-forbidden');
  const process = p.labor ? applyResidentLaborEvent(state.process, p.labor) : state.process;
  const terms = p.terms ?? state.termsBySession[s.id];
  if (
    !terms ||
    terms.withholdingVersion !== EARNED_LABOR_WITHHOLDING_VERSION ||
    !terms.taxPolicyVersion ||
    !['recorded-employment-offer', 'initial-wage-regime', 'owner-own-firm'].includes(
      terms.wageSource,
    ) ||
    (terms.wageSource === 'owner-own-firm' &&
      (terms.grossCents !== 0 || !ownsFirmWithoutPayroll(initialEnterprise, s.actorId)))
  )
    throw Error('labor-compensation-source-missing');
  earnedLaborWithholding(terms, 0);
  const reservation = w.activityTimeByAgent[s.actorId];
  if (!old) {
    if (
      !p.labor ||
      !a ||
      !p.terms ||
      p.actorId !== s.actorId ||
      s.startedAt !== w.clock.now ||
      a.locationId !== s.locationId ||
      w.transitByAgent?.[s.actorId] ||
      (terms.wageSource === 'owner-own-firm'
        ? (a.job ?? initialEnterprise.occupationName)
        : a.job) !== s.occupation ||
      !isEnterpriseWorkplace(w, s.enterpriseId, s.locationId) ||
      (reservation?.availableAt ?? 0) > w.clock.now ||
      s.energyCostPerHour !== state.configuration.effort.energyCostPerHour ||
      s.satietyCostPerHour !== state.configuration.effort.satietyCostPerHour
    )
      throw Error('labor-start-world-facts-mismatch');
  } else {
    if (p.terms) throw Error('labor-compensation-immutable');
    if (
      a &&
      p.labor &&
      (!reservation ||
        reservation.commandType !== 'AgentWork' ||
        reservation.startedAt !== s.startedAt ||
        reservation.availableAt !== s.until ||
        a.locationId !== s.locationId ||
        w.transitByAgent?.[s.actorId])
    )
      throw Error('labor-body-reservation-mismatch');
    if (
      a &&
      (p.labor
        ? s.status === 'interrupted' && s.endReason === 'participant-left'
          ? p.actorId !== s.actorId
          : p.actorId !== 'system'
        : p.actorId !== s.actorId)
    )
      throw Error('labor-effect-authority-mismatch');
  }
  const {
    enterprise: afterPayroll,
    paidCents,
    withheld,
    tax,
    social,
  } = applyEarnedCompensationProof({
    enterprise: initialEnterprise,
    claimId: s.id,
    actorId: s.actorId,
    terms,
    previousWithheldCents: state.withheldCentsBySession[s.id] ?? 0,
    payload: p,
    transactionId: `${e.id}:pay`,
    paySocial: a !== undefined,
    ...(p.labor
      ? {
          work: {
            actorId: s.actorId,
            startedAt: s.startedAt,
            plannedMs: s.until - s.startedAt,
            settledAt: s.settledAt,
            elapsedMs: s.elapsedMs,
            ended: s.status !== 'active',
          },
        }
      : {}),
  });
  if (tax && w.treasury === undefined) throw Error('labor-tax-treasury-required');
  const enterprise =
    social !== undefined && social.employerPaidCents > 0
      ? { ...afterPayroll, balance: afterPayroll.balance - social.employerPaidCents }
      : afterPayroll;
  // firm-production-v1: a start records its recipe; each settlement's goods are what the recipe,
  // the firm's stock and the work settled make (recomputed here: the record must say exactly so).
  if (p.recipe !== undefined) {
    if (old) throw Error('firm-recipe-immutable');
    assertFirmRecipe(p.recipe);
    if (
      siteOfRecipe(p.recipe.id) === undefined &&
      p.recipe.industryTag !== initialEnterprise.industryTag
    )
      throw Error('firm-recipe-trade-mismatch');
  }
  const recipe = p.recipe ?? state.recipeBySession?.[s.id];
  const standingCropId = standingCropIdFromRecipe(recipe?.id);
  const made =
    recipe && p.labor
      ? siteOfRecipe(recipe.id) !== undefined
        ? siteWorkMade(w, recipe, initialEnterprise, old?.elapsedMs ?? 0, s.elapsedMs)
        : standingCropId !== undefined
          ? standingCropHarvestMade(
              readStandingCrops(w)?.[standingCropId],
              recipe,
              initialEnterprise.enterpriseId,
              s.locationId,
              old?.elapsedMs ?? 0,
              s.elapsedMs,
            )
          : undefined
      : undefined;
  if (canonicalJsonDigest(made ?? null) !== canonicalJsonDigest(p.made ?? null))
    throw Error('firm-production-mismatch');
  const residentExits = p.estatePayment
    ? applyEarnedWageEstatePayment(
        w,
        {
          actorId: s.actorId,
          enterpriseId: s.enterpriseId,
          claimId: s.id,
          claimRevision: enterprise.earnedPayroll!.claims[s.id]!.revision,
          transactionId: `${e.id}:pay`,
          paidCents,
          tax,
        },
        p.estatePayment,
      )
    : undefined;
  const activityTimeByAgent = cowRecord('activityTimeByAgent', w.activityTimeByAgent);
  if (!old)
    activityTimeByAgent[s.actorId] = {
      agentId: asAgentId(s.actorId),
      activity: 'labor',
      commandType: 'AgentWork',
      policyVersion: RESIDENT_ACTIVITY_PROGRESS_VERSION,
      settlementTiming: 'effects-during-activity',
      startedAt: s.startedAt,
      availableAt: s.until,
      durationSeconds: (s.until - s.startedAt) / 1000,
      committedAt: w.clock.now,
    };
  else if (a && p.labor && s.status !== 'active')
    activityTimeByAgent[s.actorId] = {
      ...reservation!,
      availableAt: s.settledAt,
      durationSeconds: s.elapsedMs / 1000,
    };
  const enterprises = cowSet(
    'enterprises',
    w.enterprises,
    p.enterpriseId,
    made
      ? { ...enterprise, inventory: applyFirmProductionMade(enterprise.inventory, made) }
      : enterprise,
  );
  // A start retires the worker's finished sessions whose wages are fully paid; a session with an
  // unpaid claim stays so the worker can still claim it. The claim itself stays with the employer.
  const retired = old
    ? process
    : retireResidentLaborSessions(process, s.actorId, (id) => {
        const claim = enterprises[process.sessions[id]!.enterpriseId]?.earnedPayroll?.claims[id];
        return claim !== undefined && claim.paidCents < claim.earnedCents;
      });
  let termsBySession: Readonly<Record<string, ResidentLaborTerms>> = p.terms
    ? { ...state.termsBySession, [s.id]: structuredClone(terms) }
    : state.termsBySession;
  let withheldCentsBySession: Readonly<Record<string, number>> =
    state.withheldCentsBySession[s.id] === withheld
      ? state.withheldCentsBySession
      : { ...state.withheldCentsBySession, [s.id]: withheld };
  let recipeBySession = p.recipe
    ? { ...state.recipeBySession, [s.id]: structuredClone(p.recipe) }
    : state.recipeBySession;
  let lineBySession =
    p.line === undefined ? state.lineBySession : { ...state.lineBySession, [s.id]: p.line };
  if (retired !== process) {
    const kept = ([id]: [string, unknown]) => Object.hasOwn(retired.sessions, id);
    termsBySession = Object.fromEntries(Object.entries(termsBySession).filter(kept));
    withheldCentsBySession = Object.fromEntries(
      Object.entries(withheldCentsBySession).filter(kept),
    );
    if (recipeBySession !== undefined)
      recipeBySession = Object.fromEntries(Object.entries(recipeBySession).filter(kept));
    if (lineBySession !== undefined)
      lineBySession = Object.fromEntries(Object.entries(lineBySession).filter(kept));
  }
  const currentStandingCrops = readStandingCrops(w);
  const nextStandingCrops =
    standingCropId !== undefined && made !== undefined
      ? applyStandingCropHarvest(currentStandingCrops, standingCropId, made.units)
      : currentStandingCrops;
  const worked: WorldProjection = {
    ...w,
    enterprises,
    agents: a
      ? cowSet('agents', w.agents, s.actorId, {
          ...a,
          balance: a.balance + (paidCents - tax - (social?.employeeCents ?? 0)),
        })
      : w.agents,
    ...(residentExits ? { residentExits } : {}),
    ...(tax ? { treasury: w.treasury! + tax } : {}),
    activityTimeByAgent,
    residentLabor: {
      ...state,
      process: retired,
      termsBySession,
      withheldCentsBySession,
      ...(recipeBySession === undefined ? {} : { recipeBySession }),
      ...(lineBySession === undefined ? {} : { lineBySession }),
    },
  };
  let workedWithSocial: WorldProjection = worked;
  if (social !== undefined) {
    const si = readSocialInsuranceState(w);
    const personalContributedCents = { ...si.personalContributedCents };
    if (social.employeeCents > 0)
      personalContributedCents[s.actorId] =
        (personalContributedCents[s.actorId] ?? 0) + social.employeeCents;
    const firmArrearsCents = { ...si.firmArrearsCents };
    if (social.employerOwedCents > 0)
      firmArrearsCents[s.enterpriseId] =
        (firmArrearsCents[s.enterpriseId] ?? 0) + social.employerOwedCents;
    workedWithSocial = writeSocialInsuranceState(worked, {
      ...si,
      balanceCents: si.balanceCents + social.employeeCents + social.employerPaidCents,
      personalContributedCents,
      firmArrearsCents,
    });
  }
  const nextWorld = withPractice(
    old === undefined
      ? workedWithSocial
      : withWorkTime(workedWithSocial, {
          enterpriseId: s.enterpriseId,
          laborId: s.id,
          from: old.settledAt,
          to: s.settledAt,
        }),
    s.actorId,
    recipe?.industryTag ?? initialEnterprise.industryTag,
    s.elapsedMs - (old?.elapsedMs ?? 0),
  );
  if (made !== undefined && siteOfRecipe(made.recipeId) !== undefined)
    return applySiteWork(nextWorld, made, s.settledAt);
  return nextStandingCrops !== undefined && nextStandingCrops !== currentStandingCrops
    ? writeStandingCrops(nextWorld, nextStandingCrops)
    : nextWorld;
}
