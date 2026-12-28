/**
 * `life-course-v2` at the runtime (integration wiring, W2a batch 3).
 *
 * The life-course ledger fold and retirement facts. This module holds what the runtime's checkpoint
 * needs: a county-v2 town's initial life-course ledger and the opening's measured ages (pensions are
 * paid from social insurance on their own terms).
 *
 * A town founded with elders has births before simulation time 0, which the ledger refuses to
 * represent as a negative `bornAtMs`; the opening's measured age therefore travels on the
 * `ResidentRetired` fact itself (`ageDays`), so a replay derives the same retirement record.
 *
 * It adds no fact of its own: retirements and pension postings are existing event types.
 */
import {
  applyLifeCourseFact,
  initialLifeCourseState,
  stageForAge,
  type LifeCourseState,
  type LifeCourseTerms,
  type PregnancyRecord,
} from '@aivilization/society';
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import type { OpenSocietyManifest } from './types';
import { seedLifeCourseResident } from './lifeCourse/ledger';
import { lifeCourseV2PolicyOf } from './lifeCourse/policy';

/** The gestation (days) the county opening's `elapsedDays` were measured against. */
const OPENING_GESTATION_DAYS = 280;

/** The initial ledger, with the opening residents' stages; absent when the feature is off. */
export function initialLifeCourseStateFor(
  manifest: OpenSocietyManifest,
): LifeCourseState | undefined {
  const definition = manifest.townDefinition;
  if (definition?.w2 === undefined) return undefined;
  const policy = lifeCourseV2PolicyOf(definition);
  if (policy === undefined) return undefined;
  let state = initialLifeCourseState(policy.terms, policy.aging);
  const opening = countyOpeningOfDefinition(definition);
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
    // The opening measured its pregnancies against a natural gestation; a town whose definition
    // compresses gestation keeps each one at the same fraction of the way (never past due).
    const elapsedDays = Math.min(
      pregnancy.elapsedDays * (gestationDays / OPENING_GESTATION_DAYS),
      gestationDays - 0.01,
    );
    const record: PregnancyRecord = {
      version: 'birth-policy-v1',
      pregnancyId: pregnancy.registrationId,
      householdId: pregnancy.householdId,
      partnerIds: [pregnancy.motherId, pregnancy.partnerId],
      carryingPartnerId: pregnancy.motherId,
      startedAt: at - Math.round(elapsedDays * dayLengthMs),
      dueAt: at + Math.round((gestationDays - elapsedDays) * dayLengthMs),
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
  const opening = countyOpeningOfDefinition(definition);
  if (opening === undefined) return {};
  return Object.fromEntries(opening.residents.map((resident) => [resident.id, resident.ageDays]));
}
