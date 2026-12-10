/**
 * `life-course-v2` at the runtime (integration wiring, W2a batch 3).
 *
 * Track P delivered the age laws, the ledger fold and a pension trigger seam; Track V delivered the
 * real schedule and payout handler. This module connects them: a county-v2 town keeps a life-course
 * ledger folded from its own committed facts, records a retirement once a resident's measured age
 * reaches the definition's retirement age, and returns the pension Track V's schedule owes.
 *
 * A town founded with elders has births before simulation time 0, which the ledger refuses to
 * represent as a negative `bornAtMs`; the opening's measured age therefore travels on the
 * `ResidentRetired` fact itself (`ageDays`), so a replay derives the same retirement record.
 *
 * It adds no fact of its own: retirements and pension postings are existing event types.
 */
import { DEFAULT_PENSION_SCHEDULE, type PensionSchedule } from '@aivilization/economy';
import {
  applyLifeCourseFact,
  initialLifeCourseState,
  retirementDue,
  stageForAge,
  type LifeCourseState,
  type LifeCourseTerms,
  type PregnancyRecord,
} from '@aivilization/society';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '@aivilization/world';
import { countyV2OpeningOfDefinition } from '@aivilization/content/countyTown2024V2';
import type { OpenSocietyManifest } from './types';
import { applyLifeCourseWorldEvent, seedLifeCourseResident } from './lifeCourseV2/ledger';
import { lifeCourseV2PolicyOf } from './lifeCourseV2/policy';
import { createDefinitionPensionPort } from './visitors/pensionPort';

/** The county schedule: the default cohorts under the definition's own schedule id. */
export function pensionScheduleForTerms(terms: LifeCourseTerms): PensionSchedule {
  const scheduleId = terms.retirement.pensionScheduleId;
  if (scheduleId === DEFAULT_PENSION_SCHEDULE.scheduleId) return DEFAULT_PENSION_SCHEDULE;
  return {
    ...DEFAULT_PENSION_SCHEDULE,
    scheduleId,
    cohorts: DEFAULT_PENSION_SCHEDULE.cohorts.map((cohort) => ({
      ...cohort,
      cohortId: `${scheduleId}-${cohort.insuranceClass}`,
    })),
  };
}

/** The initial ledger, with the opening residents' stages; absent when the feature is off. */
export function initialLifeCourseStateFor(
  manifest: OpenSocietyManifest,
): LifeCourseState | undefined {
  if (!manifest.enabledW2aFeatures?.includes('life-course-v2')) return undefined;
  const definition = manifest.townDefinition;
  if (definition === undefined) return undefined;
  const policy = lifeCourseV2PolicyOf(definition);
  if (policy === undefined) return undefined;
  let state = initialLifeCourseState(policy.terms, policy.aging);
  const opening = countyV2OpeningOfDefinition(definition);
  if (opening === undefined) return state;
  const at = manifest.initialWorld.clock.now;
  for (const resident of [...opening.residents].sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
    if (state.residents[resident.id] !== undefined) continue;
    // The ledger's birth instant is the opening; the measured age is carried by the fact.
    state = seedLifeCourseResident({
      state,
      residentId: resident.id,
      bornAtMs: at,
      at,
      stage: stageForAge(state.terms, resident.ageDays),
      measuredAgeDays: resident.ageDays,
    });
  }
  const dayLengthMs = policy.aging.dayLengthMs;
  const gestationDays = policy.terms.birth.gestationDays;
  for (const pregnancy of opening.pregnancies) {
    const record: PregnancyRecord = {
      version: 'birth-policy-v1',
      pregnancyId: pregnancy.registrationId,
      householdId: pregnancy.householdId,
      partnerIds: [pregnancy.motherId, pregnancy.partnerId],
      carryingPartnerId: pregnancy.motherId,
      startedAt: at - pregnancy.elapsedDays * dayLengthMs,
      dueAt: at + (gestationDays - pregnancy.elapsedDays) * dayLengthMs,
      gestationDays,
      dailyCost: policy.birth.gestationCostPerDay,
      laborCapacityMultiplier: policy.birth.gestationLaborCapacityMultiplier,
      status: 'expecting',
    };
    if (state.pregnancies[record.pregnancyId] === undefined)
      state = applyLifeCourseFact(state, { type: 'pregnancy-started', pregnancy: record });
  }
  return state;
}

/** The county opening's measured ages, keyed by resident (deterministic, not a second ledger). */
export function openingAgeDays(manifest: OpenSocietyManifest): Readonly<Record<string, number>> {
  const definition = manifest.townDefinition;
  if (definition === undefined) return {};
  const opening = countyV2OpeningOfDefinition(definition);
  if (opening === undefined) return {};
  return Object.fromEntries(opening.residents.map((resident) => [resident.id, resident.ageDays]));
}

export type LifeCourseRetirementStep = {
  readonly state: LifeCourseState;
  readonly events: readonly WorldEvent[];
  readonly pensions: readonly {
    readonly residentId: string;
    readonly scheduleId: string;
    readonly amount: number;
    readonly ageDays: number;
    readonly retiredAt: number;
  }[];
};

/**
 * The age-law step used by the runtime: residents whose measured age reaches the definition's
 * retirement age become `ResidentRetired` once, naming the definition's pension schedule.
 */
export function stepLifeCourseRetirements(input: {
  readonly manifest: OpenSocietyManifest;
  readonly state: LifeCourseState;
  readonly now: number;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly ageDays: Readonly<Record<string, number>>;
}): LifeCourseRetirementStep {
  let state = input.state;
  const events: WorldEvent[] = [];
  const retirements: {
    residentId: string;
    scheduleId: string;
    amount: number;
    ageDays: number;
    retiredAt: number;
  }[] = [];
  for (const residentId of Object.keys(state.residents).sort()) {
    const measured = input.ageDays[residentId];
    if (measured === undefined) continue;
    if (state.retirements[residentId] !== undefined) continue;
    if (!retirementDue(state.terms, measured)) continue;
    const event = createEventEnvelope({
      id: `${input.requestId}:retire:${residentId}`,
      simulationId: input.manifest.simulationId,
      type: 'ResidentRetired' as const,
      occurredAt: input.now,
      sequence: input.nextSequence + events.length,
      payload: {
        residentId,
        at: input.now,
        change: 'retired' as const,
        ageDays: measured,
        pensionScheduleId: state.terms.retirement.pensionScheduleId,
      },
    });
    events.push(event);
    state = applyLifeCourseWorldEvent(state, event);
    const record = state.retirements[residentId]!;
    retirements.push({
      residentId,
      scheduleId: record.pensionScheduleId,
      amount: 0,
      ageDays: measured,
      retiredAt: record.retiredAt,
    });
  }
  return { state, events, pensions: retirements };
}

/** The pension each just-recorded retirement is owed at its retirement instant. */
export function retirementPensions(
  terms: LifeCourseTerms,
  step: LifeCourseRetirementStep,
): LifeCourseRetirementStep['pensions'] {
  const port = createDefinitionPensionPort({ schedule: pensionScheduleForTerms(terms) });
  const owed: LifeCourseRetirementStep['pensions'][number][] = [];
  for (const retirement of step.pensions) {
    const record = step.state.retirements[retirement.residentId];
    if (record === undefined) continue;
    for (const transfer of port.dueTransfers(record, retirement.retiredAt))
      owed.push({
        residentId: transfer.residentId,
        scheduleId: transfer.scheduleId,
        amount: transfer.amount,
        ageDays: record.ageDays,
        retiredAt: record.retiredAt,
      });
  }
  return owed;
}
