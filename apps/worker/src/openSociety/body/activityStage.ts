import { timeText } from '../units/humanUnits';
import type { ActivityStage } from './bodyTypes';
import type { OpenSocietyState } from '../types';
import { bookedCityRide, CITY_RIDE_REASON } from './cityLines';

const placeName = (state: OpenSocietyState, id: string): string =>
  state.world.locations[id]?.name ?? id;
const rideText = (
  state: OpenSocietyState,
  ride: { readonly fromStopId: string; readonly toStopId: string; readonly departureAt: number },
): string =>
  `${placeName(state, ride.fromStopId)} → ${placeName(state, ride.toStopId)}，${timeText(ride.departureAt, state.interruptClock?.dayLengthMs ?? 86_400_000)} 开车`;

/**
 * The pure activity stage (`resident-body-v1`): what the resident's body is doing, derived only
 * from committed facts. It is not a world event and creates nothing; the body executor records
 * the derived stage (with its start) in each `body.progressed` commit so a timeline exists.
 *
 * Priority: riding > waiting for transit > walking > an actual work/rest/study/production session
 * > what the current leg is about to do > arrived > leaving > idle. This is the same order every
 * caller sees (status, Wave 2 context, tests).
 */
export type ActivityStageView = {
  readonly stage: ActivityStage;
  readonly since: number;
  readonly legIndex?: number;
  readonly detail?: string;
};

export function residentActivityStage(state: OpenSocietyState, actorId: string): ActivityStageView {
  const world = state.world;
  const now = world.clock.now;
  const intent = state.residents[actorId]?.body?.intent;
  const legIndex = intent?.status === 'active' ? intent.leg : undefined;
  const journey = world.transitByAgent?.[actorId];
  if (journey !== undefined) {
    if (
      journey.reason === 'public-transit' ||
      journey.reason === CITY_RIDE_REASON ||
      journey.reason === 'ebike'
    )
      return {
        stage: 'riding',
        since: journey.departedAt,
        ...(legIndex === undefined ? {} : { legIndex }),
        detail: `${placeName(state, journey.fromLocationId)} → ${placeName(state, journey.toLocationId)}`,
      };
    return {
      stage: 'walking',
      since: journey.departedAt,
      ...(legIndex === undefined ? {} : { legIndex }),
      detail: `${placeName(state, journey.fromLocationId)} → ${placeName(state, journey.toLocationId)}`,
    };
  }
  const cityRide = bookedCityRide(world, actorId);
  if (cityRide !== undefined)
    return {
      stage: 'waiting-transit',
      since: cityRide.bookedAt,
      ...(legIndex === undefined ? {} : { legIndex }),
      detail: rideText(state, cityRide),
    };
  const ride = world.publicTransit?.rides[actorId];
  if (ride !== undefined)
    return {
      stage: 'waiting-transit',
      since: ride.bookedAt,
      ...(legIndex === undefined ? {} : { legIndex }),
      detail: rideText(state, ride),
    };
  const restId = world.residentRest?.activeByActor[actorId];
  if (restId !== undefined) {
    const session = world.residentRest?.sessions[restId];
    return {
      stage: 'sleeping',
      since: session?.startedAt ?? now,
      ...(legIndex === undefined ? {} : { legIndex }),
      detail: restId,
    };
  }
  const studyId = world.residentStudy?.process.activeByActor[actorId];
  if (studyId !== undefined) {
    const session = world.residentStudy?.process.sessions[studyId];
    return {
      stage: 'studying',
      since: session?.startedAt ?? now,
      ...(legIndex === undefined ? {} : { legIndex }),
      detail: studyId,
    };
  }
  const laborId =
    world.residentLabor?.process.activeByActor[actorId] ??
    world.publicLabor?.process.activeByActor[actorId];
  if (laborId !== undefined) {
    const session =
      world.residentLabor?.process.sessions[laborId] ??
      world.publicLabor?.process.sessions[laborId];
    return {
      stage: 'working',
      since: session?.startedAt ?? now,
      ...(legIndex === undefined ? {} : { legIndex }),
      detail: laborId,
    };
  }
  const production = Object.values(world.materials?.productions ?? {}).find(
    (job) => job.status === 'open' && job.session?.actorId === actorId,
  );
  if (production !== undefined)
    return {
      stage: 'producing',
      since: production.session?.startedAt ?? now,
      ...(legIndex === undefined ? {} : { legIndex }),
      detail: production.id,
    };
  if (intent === undefined || intent.status !== 'active') return { stage: 'idle', since: now };
  const leg = intent.legs[intent.leg];
  if (leg === undefined) return { stage: 'idle', since: now };
  const view = (stage: ActivityStage, detail?: string): ActivityStageView => ({
    stage,
    since: intent.stageSince,
    legIndex: intent.leg,
    ...(detail === undefined ? {} : { detail }),
  });
  switch (leg.kind) {
    case 'go':
      if (world.agents[actorId]?.locationId === leg.to) return view('arrived', leg.to);
      return view(intent.step > 0 || intent.leg > 0 ? 'walking' : 'leaving', leg.to);
    case 'fetch':
    case 'stash':
      return view('fetching', leg.commodity);
    case 'sell-outside':
    case 'buy-outside':
    case 'buy-counter':
      return view('trading', 'commodity' in leg ? leg.commodity : leg.offerId);
    case 'deliver':
      return view('delivering', leg.orderId);
    case 'eat':
      return view('eating', leg.commodity);
    case 'gather':
    case 'produce':
      return view('producing', leg.kind === 'produce' ? leg.productionId : leg.sourceId);
    case 'sleep':
      return view('sleeping');
    case 'work':
      return view('working');
    case 'study':
      return view('studying');
    case 'give':
      return view('leaving');
  }
}

/** What a person is seen doing. */
const STAGE_LABEL: Readonly<Record<string, string>> = {
  idle: '空闲',
  leaving: '正要出门',
  walking: '走路',
  riding: '乘车',
  'waiting-transit': '等车',
  arrived: '刚到',
  working: '工作',
  studying: '学习',
  producing: '做工',
  fetching: '取货',
  trading: '买卖',
  delivering: '送货',
  eating: '吃饭',
  sleeping: '睡觉',
};

export const STAGE_OF = (stage: string): string => STAGE_LABEL[stage] ?? stage;
