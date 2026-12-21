/**
 * W4 block Ⅱ's cadence entries and advance (RFC W4 §6 节拍).
 *
 * Five entries, frozen by id and order. The advance enumerates every boundary in `(from, now]` in
 * time order (each midnight, and each fiscal month start, which is also a midnight) and at each one
 * runs the due entries in entry order: assess the month that starts, withhold what fell due,
 * close the month that ended, appropriate the district budgets, record the school term's
 * completions. Each step reads the state after the previous step's facts, and every fact carries
 * its own boundary instant, so settling several days in one call or one day at a time yields the
 * same facts at the same instants. A cadence only enumerates due entities and calls the owning
 * decision; it decides nothing itself.
 *
 * Branch transfers have no frozen entry of their own: whenever this block advances, every transfer
 * whose route time has run out by the boundary is received at its own arrival instant, before the
 * boundary's other facts.
 */
import {
  applyWorldEvent,
  branchArrivalFacts,
  districtBudgetFacts,
  eventBuilder,
  fiscalRevenueRollFacts,
  schoolTermFacts,
  taxAssessmentFacts,
  taxWithholdingFacts,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { fiscalCalendar } from '@aivilization/governance';
import { manifestEnabledFeatures } from '../featureCommandTool';
import type { W4BlockCadenceAdvance, W4CadenceEntry } from '../w4CadenceTypes';

const DAY_MS = 86_400_000;

export const W4_METRO_CADENCE_ENTRIES = [
  {
    id: 'tax-assessment-month-start',
    block: 'metro',
    feature: 'tax-collection-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Assess every constitution tax base that has no per-transaction collector.',
    implemented: true,
  },
  {
    id: 'tax-due-day-end',
    block: 'metro',
    feature: 'tax-collection-v1',
    period: 'day',
    boundary: 'midnight',
    description: 'Withhold due assessments from cash; record the shortfall as arrears.',
    implemented: true,
  },
  {
    id: 'fiscal-revenue-month-end',
    block: 'metro',
    feature: 'tax-collection-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Roll the twelve-month committed revenue into a FiscalRevenueRolled fact.',
    implemented: true,
  },
  {
    id: 'district-budget-month-start',
    block: 'metro',
    feature: 'district-administration-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Appropriate each district office’s enacted budget from the treasury.',
    implemented: true,
  },
  {
    id: 'school-term-boundary',
    block: 'metro',
    feature: 'tiered-public-services-v1',
    period: 'month',
    boundary: 'month-start',
    description: 'Record enrolments and level completions on the definition’s school calendar.',
    implemented: true,
  },
] as const satisfies readonly W4CadenceEntry[];

/** Midnights in `(from, to]`, in time order. */
function midnightsBetween(from: number, to: number): readonly number[] {
  const out: number[] = [];
  for (let day = Math.floor(from / DAY_MS) + 1; day * DAY_MS <= to; day += 1)
    out.push(day * DAY_MS);
  return out;
}

/** Block Ⅱ's advance: its facts for `(from, now]`, in time order and entry order. */
export const advanceW4MetroCadences: W4BlockCadenceAdvance = (input) => {
  const definition = input.manifest.townDefinition;
  const metro = definition?.w4?.metro;
  if (metro === undefined) return [];
  const enabled = new Set<string>(manifestEnabledFeatures(input.manifest));
  const tax = enabled.has('tax-collection-v1') ? metro.tax : undefined;
  const services = enabled.has('tiered-public-services-v1') ? metro.publicServices : undefined;
  const districts = enabled.has('district-administration-v1') ? metro.districtAdmin : undefined;
  const branches = enabled.has('multi-branch-enterprise-v1') ? metro.branches : undefined;
  const constitution = definition?.w3?.constitution;
  const periodMs = fiscalCalendar(metro.tax ?? {}).periodMs;
  const builder = eventBuilder({
    id: `${input.requestId}:w4-metro`,
    simulationId: input.manifest.simulationId,
    issuedAt: input.now,
    actorId: 'system',
    nextSequence: input.state.worldSequence + 1,
  });
  let world: WorldProjection = input.state.world;
  let applied = 0;
  // Each step sees the facts of the steps before it (the commit applies them in this order).
  const settle = (): void => {
    const events: readonly WorldEvent[] = builder.events;
    for (; applied < events.length; applied += 1) world = applyWorldEvent(world, events[applied]!);
  };
  const arrivals = (at: number): void => {
    if (branches === undefined) return;
    branchArrivalFacts(world, builder, { at });
    settle();
  };
  for (const midnight of midnightsBetween(input.from, input.now)) {
    arrivals(midnight);
    const monthStart = midnight % periodMs === 0;
    if (tax !== undefined && monthStart) {
      taxAssessmentFacts(world, builder, {
        terms: tax,
        constitution: constitution as never,
        monthStart: midnight,
      });
      settle();
    }
    if (tax !== undefined) {
      taxWithholdingFacts(world, builder, {
        terms: tax,
        at: midnight,
        commandId: `${input.requestId}:tax-due:${midnight}`,
      });
      settle();
    }
    if (tax !== undefined && monthStart) {
      fiscalRevenueRollFacts(world, builder, { terms: tax, monthStart: midnight });
      settle();
    }
    if (districts !== undefined && monthStart) {
      districtBudgetFacts(world, builder, {
        terms: districts,
        constitution: constitution as never,
        monthStart: midnight,
        ...(metro.tax?.periodDays === undefined ? {} : { periodDays: metro.tax.periodDays }),
        ...(metro.tax?.basePeriod === undefined ? {} : { basePeriod: metro.tax.basePeriod }),
        commandId: `${input.requestId}:district-budget`,
      });
      settle();
    }
    if (services !== undefined && monthStart) {
      schoolTermFacts(world, builder, { terms: services, boundary: midnight });
      settle();
    }
  }
  arrivals(input.now);
  return builder.events;
};
