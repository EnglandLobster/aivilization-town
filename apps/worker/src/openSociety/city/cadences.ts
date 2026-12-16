/**
 * W3 block Ⅲ's live cadences (`live-cadences-v1` entries, RFC W3 §4 D3 and §6 base debts).
 *
 * - `transit-departure`: each booked departure in `(from, now]` leaves; riders at the stop start a
 *   real journey, the others miss it.
 * - `diffusion-day-end`: the diffusion steps due in `(settled, now]`, on fixed step boundaries, so
 *   one settlement and any segmentation give the same bytes.
 * - `statistics-month-end`: the W2b monthly release of every period whose lag ended in
 *   `(from, now]`, from the committed city ledger (the five-sector identity holds by construction).
 * - `district-series-month-end`: the same periods' district series with k suppression.
 * - `encounter-realtime`: a bounded look at each shared place records who met whom (at most one
 *   sighting per pair, place and day).
 * - `migrant-wage-day`: each completed 24-hour migrant employment contract day is paid from the
 *   employer's own account, or recorded as arrears when the employer cannot pay.
 *
 * A cadence only enumerates boundaries and calls the owning decision through a `world` handler; it
 * never carries a formula. It touches only due entities and catches up boundary by boundary.
 */
import { countyV3FamilyOpeningOfDefinition } from '../countyV2Founding';
import {
  economicAccount,
  planDistrictSeriesPublication,
  rentPerSquareMetre,
  roundCents,
  type StatisticsPricePoint,
} from '@aivilization/economy';
import { asAgentId } from '@aivilization/sim-core';
import { PUBLIC_TRANSIT_POLICY } from '@aivilization/society';
import {
  dueCrossDistrictDepartures,
  movePublicServiceBalance,
  planCrossDistrictDeparture,
  planCrossDistrictDepartureCost,
  planFieldDiffusion,
  planMigrantWage,
  publishStatistics,
  readW3CityProjection,
  type TownDefinition,
  type WorldEvent,
} from '@aivilization/world';
import { createEventEnvelope } from '@aivilization/sim-core';
import { encountersFromView } from '../nearby/encounterRecall';
import { verifiedTownDefinition } from '../townDefinition';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { CITY_DAY_MS } from './founding';
import { g2Enabled } from '../g2FeatureSelection';
import { periodAccumulator, periodLabel, periodReceipts, readCityLedgerFamily } from './cityState';

type W3CityCadenceInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
  /** Absent: the manifest's verified definition. */
  readonly definition?: TownDefinition;
};

/** The cadence ids this block implements, in the order one advance runs them. */
const W3_CITY_CADENCE_IDS = [
  'transit-departure',
  'diffusion-day-end',
  'statistics-month-end',
  'district-series-month-end',
  'encounter-realtime',
  'migrant-wage-day',
] as const;

const definitions = new WeakMap<OpenSocietyManifest, TownDefinition>();
function definitionOf(input: W3CityCadenceInput): TownDefinition {
  if (input.definition !== undefined) return input.definition;
  const cached = definitions.get(input.manifest);
  if (cached !== undefined) return cached;
  const definition = verifiedTownDefinition(input.manifest);
  definitions.set(input.manifest, definition);
  return definition;
}

/** Collects facts and numbers them after the committed sequence. */
function eventSink(input: W3CityCadenceInput) {
  const events: WorldEvent[] = [];
  const push = (type: string, payload: unknown, occurredAt: number) => {
    const sequence = input.state.worldSequence + 1 + events.length;
    events.push(
      createEventEnvelope({
        id: `${input.requestId}:w3-city:${sequence}`,
        simulationId: input.manifest.simulationId,
        commandId: input.requestId,
        type,
        occurredAt,
        sequence,
        payload,
      }) as unknown as WorldEvent,
    );
  };
  return { events, push };
}

/** The outside operator a cross-district departure's running cost is paid to (as town transit). */
const CROSS_DISTRICT_OPERATOR = economicAccount('external', 'public-transit-operations');

/**
 * W4.F: the per-departure operating cost (`tiered-public-services-v1`, D11), only in a town that
 * enabled the key and whose definition prices a departure; every other town departs for free.
 */
function departureCostOf(
  input: W3CityCadenceInput,
  definition: TownDefinition,
): number | undefined {
  if (!(input.manifest.enabledW4Features ?? []).includes('tiered-public-services-v1'))
    return undefined;
  return definition.w4?.metro?.publicServices?.transitDepartureCost;
}

function transitDepartures(
  input: W3CityCadenceInput,
  definition: TownDefinition,
  push: ReturnType<typeof eventSink>['push'],
) {
  const world = input.state.world;
  const operatingCost = departureCostOf(input, definition);
  let spent = 0;
  for (const due of dueCrossDistrictDepartures(world, input.from, input.now)) {
    const planned = planCrossDistrictDeparture({
      projection: world,
      lineId: due.lineId,
      departureAt: due.departureAt,
    });
    if (operatingCost !== undefined) {
      const cost = planCrossDistrictDepartureCost({
        projection: movePublicServiceBalance(world, PUBLIC_TRANSIT_POLICY.budgetService, -spent),
        lineId: due.lineId,
        departureAt: due.departureAt,
        operatingCost,
        budgetService: PUBLIC_TRANSIT_POLICY.budgetService,
        operatorAccount: CROSS_DISTRICT_OPERATOR,
      });
      if (cost.kind === 'stop') {
        // The bus does not leave: nobody boards and every booked ride is missed, as a fact.
        const missed = [
          ...(planned.departed.riders ?? []).map((rider) => rider.rideId),
          ...(planned.departed.missedRideIds ?? []),
        ].sort((left, right) => left.localeCompare(right, 'en'));
        push(
          'TransitDeparted',
          {
            lineId: due.lineId,
            at: due.departureAt,
            seatsTaken: 0,
            riders: [],
            missedRideIds: missed,
            stoppedForBudget: { shortfall: cost.shortfall },
          },
          input.now,
        );
        continue;
      }
      if (cost.kind === 'charge') {
        spent += cost.amount;
        push(
          'TransitDeparted',
          {
            ...planned.departed,
            operatingCost: { amount: cost.amount, transaction: cost.transaction },
          },
          input.now,
        );
      } else push('TransitDeparted', planned.departed, input.now);
    } else push('TransitDeparted', planned.departed, input.now);
    for (const journey of planned.journeys)
      push(
        'AgentTravelStarted',
        {
          agentId: asAgentId(journey.agentId),
          fromLocationId: journey.fromLocationId,
          toLocationId: journey.toLocationId,
          routeLocationIds: [journey.fromLocationId, journey.toLocationId],
          spatialPolicyVersion: 'cross-district-transit-v1',
          baseTravelDurationSeconds: journey.rideSeconds,
          congestionMultiplier: 1,
          travelDurationSeconds: journey.rideSeconds,
          departedAt: input.now,
          arrivesAt: Math.max(journey.arrivesAt, input.now + journey.rideSeconds * 1000),
          reason: 'cross-district-transit',
        },
        input.now,
      );
  }
}

function diffusionSettlement(
  input: W3CityCadenceInput,
  definition: TownDefinition,
  push: ReturnType<typeof eventSink>['push'],
) {
  const terms = definition.w3?.diffusion;
  if (terms === undefined) return;
  const payload = planFieldDiffusion({
    projection: input.state.world,
    terms,
    to: input.now,
    dayMs: CITY_DAY_MS,
  });
  if (payload !== undefined) push('FieldDiffused', payload, input.now);
}

/** The periods whose publication instant falls in `(from, now]`. */
function duePeriods(from: number, now: number, periodDays: number, lagDays: number): number[] {
  const periodMs = periodDays * CITY_DAY_MS;
  const lagMs = lagDays * CITY_DAY_MS;
  const out: number[] = [];
  const first = Math.max(0, Math.floor((from - lagMs) / periodMs) - 1);
  for (let index = first; (index + 1) * periodMs + lagMs <= now; index += 1)
    if ((index + 1) * periodMs + lagMs > from) out.push(index);
  return out;
}

function statisticsReleases(
  input: W3CityCadenceInput,
  definition: TownDefinition,
  push: ReturnType<typeof eventSink>['push'],
) {
  const terms = definition.w2b?.statistics;
  if (terms === undefined) return;
  let book = readCityLedgerFamily(input.state.w3?.families.cityLedger).book;
  const ledger = readCityLedgerFamily(input.state.w3?.families.cityLedger);
  const goods = definition.w1?.port.goods ?? [];
  const pools = Object.values(input.state.world.marketPools);
  const prices: StatisticsPricePoint[] = terms.priceBasket.items.map((item) => {
    const base = goods.find((good) => good.commodity === item.commodity)?.path.referencePrice ?? 1;
    const pool = pools.find((candidate) => candidate.commodity === item.commodity);
    const current =
      pool === undefined || pool.commodityReserve <= 0
        ? base
        : pool.currencyReserve / pool.commodityReserve;
    return { commodity: item.commodity, basePrice: base, currentPrice: current };
  });
  for (const index of duePeriods(input.from, input.now, terms.periodDays, terms.lagDays)) {
    const period = periodLabel(index, terms.priceBasket.basePeriod);
    const result = publishStatistics({
      terms,
      period,
      periodStart: index * terms.periodDays * CITY_DAY_MS,
      publishedAt: input.now,
      releaseId: `${terms.methodId}:${period}:live`,
      accumulator: periodAccumulator(
        ledger,
        period,
        index * terms.periodDays,
        (index + 1) * terms.periodDays,
      ),
      prices,
      book,
      context: {
        simulationId: input.manifest.simulationId,
        commandId: input.requestId,
        issuedAt: input.now,
        nextSequence: 1,
      },
    });
    if (result.status !== 'published') continue;
    book = result.book;
    push('StatisticsPublished', result.event.payload, input.now);
  }
}

function districtSeries(
  input: W3CityCadenceInput,
  definition: TownDefinition,
  push: ReturnType<typeof eventSink>['push'],
) {
  const terms = definition.w3?.districts;
  const city = readW3CityProjection(input.state.world);
  const plan = city?.districts;
  if (terms === undefined || plan === undefined) return;
  const periodDays = definition.w2b?.statistics?.periodDays ?? 30;
  const lagDays = definition.w2b?.statistics?.lagDays ?? 0;
  const basePeriod = definition.w2b?.statistics?.priceBasket.basePeriod ?? '2024-01';
  const k = terms.seriesSuppressionK ?? definition.w2b?.statistics?.suppression.thresholdK ?? 3;
  const ledger = readCityLedgerFamily(input.state.w3?.families.cityLedger);
  const opening = countyV3FamilyOpeningOfDefinition(definition);
  // Where a receiving account sits: a person's home, a household's home, a firm's place.
  const homeOf = (accountId: string): string | undefined => {
    const id = accountId.slice(accountId.indexOf(':') + 1);
    const agent = input.state.world.agents[id];
    return (
      agent?.residenceLocationId ??
      agent?.locationId ??
      opening?.households.find((household) => household.householdId === id)?.residenceLocationId ??
      opening?.enterprises.find((enterprise) => enterprise.id === id)?.placeId ??
      undefined
    );
  };
  for (const index of duePeriods(input.from, input.now, periodDays, lagDays)) {
    const period = periodLabel(index, basePeriod);
    if (city?.seriesPublished?.[period] !== undefined) continue;
    const start = index * periodDays * CITY_DAY_MS;
    const end = start + periodDays * CITY_DAY_MS;
    const rentPerM2: Record<string, number[]> = {};
    for (const fact of Object.values(city?.rents ?? {}))
      if (fact.at < end) (rentPerM2[fact.districtId] ??= []).push(rentPerSquareMetre(fact));
    const turnover: Record<string, number[]> = {};
    const receipts = periodReceipts(ledger, index * periodDays, (index + 1) * periodDays);
    for (const [accountId, cell] of Object.entries(receipts)) {
      const place = homeOf(accountId);
      const districtId = place === undefined ? undefined : plan.placeDistricts[place];
      if (districtId === undefined) continue;
      const list = (turnover[districtId] ??= []);
      // One entry per receipt keeps the sample size the count of committed receipts.
      for (let n = 0; n < cell.count; n += 1) list.push(n === 0 ? cell.sum : 0);
    }
    const commuteTrips: Record<string, number> = {};
    for (const ride of Object.values(city?.transit?.rides ?? {}))
      if (ride.status === 'departed' && ride.departureAt >= start && ride.departureAt < end)
        commuteTrips[ride.fromDistrictId] = (commuteTrips[ride.fromDistrictId] ?? 0) + 1;
    const nonresidentLabor: Record<string, number> = {};
    for (const migrant of Object.values(city?.migrants ?? {})) {
      if (migrant.residentId !== undefined) continue;
      const open = migrant.employments.find(
        (employment) => employment.from < end && (employment.to ?? end) > start,
      );
      if (open === undefined) continue;
      const place = homeOf(`agent:${open.employerId}`);
      const districtId = place === undefined ? undefined : plan.placeDistricts[place];
      if (districtId !== undefined)
        nonresidentLabor[districtId] = (nonresidentLabor[districtId] ?? 0) + 1;
    }
    const publication = planDistrictSeriesPublication({
      publicationId: `district-series:${period}`,
      period,
      districtIds: plan.districtIds,
      suppressionThresholdK: k,
      samples: { rentPerM2, turnover, commuteTrips, nonresidentLabor },
    });
    push('DistrictSeriesPublished', { publication }, input.now);
  }
}

/**
 * Migrant wage settlement by contract day. Each completed 24-hour contract day is settled once:
 * the employer pays from their own account into the non-resident wallet (`MigrantWagePaid`); if
 * the employer cannot pay that day, the unpaid amount is recorded as arrears
 * (`MigrantWageArrearsRecorded`) without moving money. A manual `migrant.pay` counts the days it
 * covers through `settledDays`, so the daily cadence does not pay them twice.
 */
function migrantWages(input: W3CityCadenceInput, push: ReturnType<typeof eventSink>['push']) {
  const city = readW3CityProjection(input.state.world);
  if (city?.migrants === undefined) return;
  const balances = new Map<string, number>();
  const balanceOf = (employerId: string): number => {
    const cached = balances.get(employerId);
    if (cached !== undefined) return cached;
    const balance = input.state.world.agents[employerId]?.balance ?? 0;
    balances.set(employerId, balance);
    return balance;
  };
  for (const visitorId of Object.keys(city.migrants).sort((a, b) => a.localeCompare(b, 'en'))) {
    const migrant = city.migrants[visitorId]!;
    if (migrant.residentId !== undefined) continue;
    for (const employment of [...migrant.employments].sort((a, b) =>
      a.contractId.localeCompare(b.contractId, 'en'),
    )) {
      if (!(employment.wagePerDay > 0)) continue;
      const end = Math.min(input.now, employment.to ?? input.now);
      if (end <= employment.from) continue;
      const dueDays = Math.floor((end - employment.from) / CITY_DAY_MS);
      const settledDays = employment.settledDays ?? 0;
      if (dueDays <= settledDays) continue;
      let arrears = employment.arrearsCents ?? 0;
      const dayMs = CITY_DAY_MS;
      for (let day = settledDays; day < dueDays; day += 1) {
        const dueAt = employment.from + (day + 1) * dayMs;
        if (dueAt > input.now) break;
        const wage = roundCents(employment.wagePerDay);
        if (!(wage > 0)) continue;
        const employerId = employment.employerId;
        const balance = balanceOf(employerId);
        const paymentId = `${input.requestId}:migrant-wage:${visitorId}:${employment.contractId}:${day}`;
        const employer = input.state.world.agents[employerId];
        if (employer !== undefined && balance + 1e-9 >= wage) {
          const plan = planMigrantWage({
            projection: {
              ...input.state.world,
              clock: { ...input.state.world.clock, now: dueAt },
              agents: {
                ...input.state.world.agents,
                [employerId]: { ...employer, balance },
              },
            },
            visitorId,
            employerId,
            contractId: employment.contractId,
            days: 1,
            paymentId,
          });
          if (plan.accepted) {
            push('MigrantWagePaid', plan.payload, dueAt);
            balances.set(employerId, balance - plan.payload.amount);
            continue;
          }
          if (plan.reason !== 'migrant:wage-unaffordable') continue;
        }
        const totalArrearsCents = arrears + wage;
        push(
          'MigrantWageArrearsRecorded',
          {
            visitorId,
            employerId,
            contractId: employment.contractId,
            days: 1,
            amountCents: wage,
            totalArrearsCents,
            at: dueAt,
          },
          dueAt,
        );
        arrears = totalArrearsCents;
      }
    }
  }
}

function encounters(
  input: W3CityCadenceInput,
  definition: TownDefinition,
  push: ReturnType<typeof eventSink>['push'],
) {
  if (!(input.manifest.enabledW2bFeatures ?? []).includes('encounter-recall-v1')) return;
  const clause = (definition.w2b?.information as Readonly<Record<string, unknown>> | undefined)?.[
    'encounterRecall'
  ] as { readonly maxFragments?: number } | undefined;
  const bound = input.state.nearby?.maxPeople ?? clause?.maxFragments ?? 5;
  const sightings = (input.state.w2b?.families['encounters']?.['sightings'] ?? {}) as Readonly<
    Record<
      string,
      Readonly<Record<string, { readonly lastSeenAt: number; readonly lastPlaceId?: string }>>
    >
  >;
  const day = Math.floor(input.now / CITY_DAY_MS);
  const byPlace = new Map<string, string[]>();
  const travelling = input.state.world.transitByAgent ?? {};
  for (const residentId of Object.keys(input.state.residents).sort()) {
    const agent = input.state.world.agents[residentId];
    if (agent?.locationId == null || travelling[residentId] !== undefined) continue;
    if (input.state.residents[residentId]?.deceased) continue;
    const list = byPlace.get(agent.locationId) ?? [];
    list.push(residentId);
    byPlace.set(agent.locationId, list);
  }
  for (const placeId of [...byPlace.keys()].sort()) {
    const present = byPlace.get(placeId)!;
    if (present.length < 2) continue;
    // The bounded look: the first `bound` people at the place, each seeing at most `bound` others.
    const seen = present.slice(0, bound + 1);
    for (const viewer of seen.slice(0, bound))
      for (const record of encountersFromView({
        residentId: viewer,
        placeId,
        at: input.now,
        presentIds: seen,
        maxRecords: bound,
      })) {
        const last = sightings[record.residentId]?.[record.otherId];
        if (
          last !== undefined &&
          last.lastPlaceId === placeId &&
          Math.floor(last.lastSeenAt / CITY_DAY_MS) === day
        )
          continue;
        push('EncounterRecorded', record, input.now);
      }
  }
}

/**
 * Runs the block's due cadences for one advance step. Returns `undefined` when nothing is due, so
 * a step without a due boundary commits nothing.
 */
export function advanceW3CityCadences(
  input: W3CityCadenceInput,
  implemented: ReadonlySet<string> = new Set(W3_CITY_CADENCE_IDS),
): OpenSocietyEffects | undefined {
  if (input.now <= input.from) return undefined;
  const enabled = new Set<string>(input.manifest.enabledW3Features ?? []);
  if (!enabled.has('live-cadences-v1')) return undefined;
  if (readW3CityProjection(input.state.world) === undefined) return undefined;
  const definition = definitionOf(input);
  const sink = eventSink(input);
  if (implemented.has('transit-departure') && enabled.has('cross-district-transit-v1'))
    transitDepartures(input, definition, sink.push);
  if (implemented.has('diffusion-day-end') && enabled.has('field-diffusion-v1'))
    diffusionSettlement(input, definition, sink.push);
  if (implemented.has('statistics-month-end') && enabled.has('functional-districts-v1'))
    statisticsReleases(input, definition, sink.push);
  if (implemented.has('district-series-month-end') && enabled.has('functional-districts-v1'))
    districtSeries(input, definition, sink.push);
  if (implemented.has('encounter-realtime') && enabled.has('functional-districts-v1'))
    encounters(input, definition, sink.push);
  // New g2 towns settle migrant wages as ordinary agreements-v1 pay-every obligations; the old
  // daily-wage cadence stays only for archives/towns founded before that clause.
  if (
    implemented.has('migrant-wage-day') &&
    enabled.has('migrant-labor-v1') &&
    !g2Enabled(input.manifest, 'recurring-payments-v1')
  )
    migrantWages(input, sink.push);
  return sink.events.length === 0 ? undefined : { worldEvents: sink.events };
}
