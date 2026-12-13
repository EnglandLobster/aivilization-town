/**
 * work-proficiency-v1 (`gen2.proficiency`): practice in a trade raises what an hour of work makes
 * and the wage nobody agreed (owner decision 2026-12-13, by ROI: one proficiency scale, no tiers,
 * exams or apprenticeships). The world records practice as labor settles; this module founds the
 * opening hands' practice and words the facts for the menus.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import { practiceKeyV2 } from '@aivilization/society';
import {
  applyWorldEvent,
  practiceHoursOf,
  proficiencyStep,
  type TownDefinition,
  type WorkProficiencyTerms,
  type WorldProjection,
} from '@aivilization/world';

/** The opening's owners and hands start with the clause's opening practice in their firm's trade. */
export function foundOpeningPractice(
  world: WorldProjection,
  definition: TownDefinition,
): WorldProjection {
  const terms = definition.gen2?.proficiency;
  if (terms === undefined || !(terms.openingHours > 0)) return world;
  const hands = new Map<string, { residentId: string; industryTag: string }>();
  for (const id of Object.keys(world.enterprises).sort()) {
    const enterprise = world.enterprises[id]!;
    const industryTag = enterprise.industryTag;
    if (industryTag === undefined) continue;
    for (const residentId of [enterprise.ownerAgentId, ...enterprise.employeeAgentIds])
      if (world.agents[residentId] !== undefined)
        hands.set(practiceKeyV2(residentId, industryTag), { residentId, industryTag });
  }
  let next = world;
  [...hands].forEach(([key, hand], index) => {
    next = applyWorldEvent(
      next,
      createEventEnvelope({
        id: `seed-opening-practice:${key}`,
        simulationId: 'manifest-seed',
        type: 'SkillTierPracticeV2Recorded',
        sequence: index + 1,
        occurredAt: world.clock.now,
        payload: {
          ...hand,
          hours: terms.openingHours,
          accumulatedHours: terms.openingHours,
          at: world.clock.now,
        },
      }),
    );
  });
  return next;
}

/** A resident's practice in a trade and the step it puts them at. */
export function proficiencyIn(
  world: WorldProjection,
  terms: WorkProficiencyTerms,
  residentId: string,
  industryTag: string,
): { readonly hours: number; readonly step: WorkProficiencyTerms['steps'][number] } {
  const hours = practiceHoursOf(world, residentId, industryTag);
  return { hours, step: proficiencyStep(terms, hours) };
}

/** `熟手（练了 1000 小时，产量 ×1、工钱 ×1）`. */
export function proficiencyWords(
  world: WorldProjection,
  terms: WorkProficiencyTerms,
  residentId: string,
  industryTag: string,
): string {
  const { hours, step } = proficiencyIn(world, terms, residentId, industryTag);
  const next = terms.steps.find((candidate) => candidate.fromHours > hours);
  return `${step.label}（这一行练了 ${Math.floor(hours)} 小时，产量 ×${step.output}、没谈过的工钱 ×${step.wage}${
    next === undefined ? '' : `；练到 ${next.fromHours} 小时算${next.label}`
  }）`;
}
