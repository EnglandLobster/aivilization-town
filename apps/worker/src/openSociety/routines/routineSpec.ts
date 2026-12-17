import type { OpenAgentRoutinesPolicy } from '@aivilization/agent-runtime';
import { parseTownClock } from '@aivilization/society';
import type { TravelRule } from '../body/bodyTypes';
import { ToolRefusal } from '../arguments';
import { digest } from '../journal';
import type { ResidentRoutine, RoutineSpec } from './routineTypes';

/**
 * Pure specification rules for `resident-routines-v1` (T3).
 *
 * Times are `"HH:MM"` day-clock minutes. They are resolved as a fraction of the town day, so the
 * same routine means 08:00 on any calendar. Wave 2 replaces the local parser with T2's
 * `parseTownClock`; until then this is the one place a routine time string is interpreted.
 */
const MINUTES_PER_DAY = 1440;
/** Repository fallback when a town has no explicit rhythm; a town's own calendar wins. */
const DEFAULT_ROUTINE_DAY_MS = MINUTES_PER_DAY * 60_000;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

type RoutineFrame = { readonly rhythm?: { readonly dayLengthMs: number } };

/** The town day length a routine time resolves against; explicit rhythm, else one simulated day. */
export function routineDayLength(input: RoutineFrame | undefined): number {
  const length = input?.rhythm?.dayLengthMs;
  return typeof length === 'number' && Number.isFinite(length) && length > 0
    ? length
    : DEFAULT_ROUTINE_DAY_MS;
}

/** Parse `"HH:MM"` into minutes since midnight, or `undefined` when it is not a day clock time. */
export function parseClockMinutes(text: string): number | undefined {
  const input = text.trim();
  if (!CLOCK.test(input)) return undefined;
  // resident-readable-time-v1: read it with the one town-clock parser. A synthetic one-minute day
  // makes the absolute instant the minute of day; nothing here assumes a 24-hour millisecond day.
  return parseTownClock(input, MINUTES_PER_DAY, 0)?.minuteOfDay;
}

/** Minutes since midnight as a fraction of the day in [0, 1). */
export function clockMinutesToDayFraction(minutes: number): number {
  return minutes / MINUTES_PER_DAY;
}

/** Milliseconds into a day for a `"HH:MM"` time; day length may not divide 1,440. */
function clockOffsetMs(dayLengthMs: number, minutes: number): number {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const text = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const parsed = parseTownClock(text, dayLengthMs, 0);
  return parsed === undefined ? Math.round((minutes / MINUTES_PER_DAY) * dayLengthMs) : parsed.atMs;
}

export function dayIndexAt(now: number, dayLengthMs: number): number {
  return Math.floor(now / dayLengthMs);
}

/** An instant inside one day at a day-clock minute. */
export function dailyAt(dayIndex: number, dayLengthMs: number, minutes: number): number {
  return dayIndex * dayLengthMs + clockOffsetMs(dayLengthMs, minutes);
}

/** The first instant strictly after `after` at that day clock time. */
export function nextDailyAfter(
  after: number,
  dayLengthMs: number,
  minutes: number,
): { readonly at: number; readonly dayIndex: number } {
  let dayIndex = dayIndexAt(after + 1, dayLengthMs);
  let at = dailyAt(dayIndex, dayLengthMs, minutes);
  if (at <= after) {
    dayIndex += 1;
    at = dailyAt(dayIndex, dayLengthMs, minutes);
  }
  return { at, dayIndex };
}

/** A commute window as day-clock minutes, or `undefined` for a non-commute routine. */
function commuteWindow(
  spec: RoutineSpec,
): { readonly start: number; readonly end: number } | undefined {
  if (spec.kind !== 'commute-work') return undefined;
  const start = parseClockMinutes(spec.leaveAt);
  const end = parseClockMinutes(spec.workUntil);
  if (start === undefined || end === undefined || end <= start) return undefined;
  return { start, end };
}

/** Whether two `commute-work` windows on the same day overlap; both are half-open. */
export function commuteWindowsOverlap(a: RoutineSpec, b: RoutineSpec): boolean {
  const first = commuteWindow(a);
  const second = commuteWindow(b);
  return (
    first !== undefined &&
    second !== undefined &&
    first.start < second.end &&
    second.start < first.end
  );
}

/**
 * Whether two `commute-work` habits are the same shift: the same place, the same hours. How one
 * gets there (travel, coming home) is the keeper's own detail, not part of the shift.
 */
export function sameShift(
  a: RoutineSpec,
  other: RoutineSpec | Readonly<Record<string, unknown>>,
): boolean {
  if (a.kind !== 'commute-work') return false;
  const b = other as Readonly<Record<string, unknown>>;
  const minutes = (value: unknown) =>
    typeof value === 'string' ? parseClockMinutes(value) : undefined;
  return (
    a.placeId === b.placeId &&
    minutes(a.leaveAt) !== undefined &&
    minutes(a.leaveAt) === minutes(b.leaveAt) &&
    minutes(a.workUntil) === minutes(b.workUntil)
  );
}

/** Field paths that make a specification incomplete or unreasonable, in a stable order. */
export function routineSpecProblems(
  spec: RoutineSpec,
  policy: OpenAgentRoutinesPolicy,
): readonly string[] {
  const problems: string[] = [];
  if (!policy.kinds.includes(spec.kind)) problems.push('kind');
  const positive = (value: number) => Number.isFinite(value) && value > 0;
  const nonNegative = (value: number) => Number.isFinite(value) && value >= 0;
  const travelProblems = (travel: TravelRule): string[] => {
    if (travel.mode === 'walk') return [];
    if (travel.mode !== 'transit' && travel.mode !== 'auto') return ['travelMode'];
    const found: string[] = [];
    if (!nonNegative(travel.maxFare)) found.push('maxFare');
    if (travel.ifUnavailable !== 'stop' && travel.ifUnavailable !== 'walk')
      found.push('ifUnavailable');
    if (travel.mode === 'auto' && !nonNegative(travel.walkUpToMinutes))
      found.push('walkUpToMinutes');
    return found;
  };
  switch (spec.kind) {
    case 'eat':
      if (!nonNegative(spec.whenSatietyBelow)) problems.push('whenSatietyBelow');
      if (!positive(spec.quantityPerMeal)) problems.push('quantityPerMeal');
      if (spec.foods.length === 0) problems.push('foods');
      spec.foods.forEach((food, index) => {
        if (food.commodity.length === 0) problems.push(`foods[${index}].commodity`);
        if (food.from !== 'inventory' && food.from.stockId.length === 0)
          problems.push(`foods[${index}].stockId`);
      });
      break;
    case 'sleep': {
      const byEnergy = 'energyBelow' in spec.trigger;
      const byClock = 'at' in spec.trigger;
      if (byEnergy === byClock) problems.push('trigger');
      if (byEnergy && !nonNegative(spec.trigger.energyBelow)) problems.push('trigger.energyBelow');
      if (byClock && parseClockMinutes(spec.trigger.at) === undefined) problems.push('trigger.at');
      if (parseClockMinutes(spec.until) === undefined) problems.push('until');
      if (spec.where !== 'residence') problems.push('where');
      problems.push(...travelProblems(spec.travel));
      break;
    }
    case 'commute-work': {
      const leave = parseClockMinutes(spec.leaveAt);
      const until = parseClockMinutes(spec.workUntil);
      if (leave === undefined) problems.push('leaveAt');
      if (until === undefined) problems.push('workUntil');
      if (leave !== undefined && until !== undefined && until <= leave) problems.push('workUntil');
      if (spec.occupationName.length === 0) problems.push('occupationName');
      if (spec.placeId.length === 0) problems.push('placeId');
      if (spec.enterpriseId !== undefined && spec.enterpriseId.length === 0)
        problems.push('enterpriseId');
      problems.push(...travelProblems(spec.travel));
      break;
    }
    case 'watch':
      if (spec.commodity.length === 0) problems.push('commodity');
      if (spec.side !== 'buy' && spec.side !== 'sell') problems.push('side');
      if (spec.crosses !== 'above' && spec.crosses !== 'below') problems.push('crosses');
      if (!positive(spec.value)) problems.push('value');
      break;
    case 'buy':
      if (spec.commodity.length === 0) problems.push('commodity');
      if (spec.offerId.length === 0) problems.push('offerId');
      if (spec.placeId.length === 0) problems.push('offerId');
      if (spec.supplierId !== undefined && spec.supplierId.length === 0)
        problems.push('supplierId');
      if (!nonNegative(spec.whenBelow)) problems.push('whenBelow');
      if (!positive(spec.upTo) || spec.upTo <= spec.whenBelow) problems.push('upTo');
      if (!positive(spec.maxUnitPrice)) problems.push('maxUnitPrice');
      problems.push(...travelProblems(spec.travel));
      break;
    case 'open-shop':
      if (spec.offerId.length === 0) problems.push('offerId');
      if (spec.restockFromStockId.length === 0) problems.push('restockFromStockId');
      if (!positive(spec.quantity)) problems.push('quantity');
      if (parseClockMinutes(spec.at) === undefined) problems.push('at');
      break;
  }
  return problems;
}

/**
 * A compact, directly usable example of the flat arguments one routine kind needs, attached to a
 * `routine-spec-incomplete` refusal so a model can copy the shape instead of guessing field names.
 * It is a shape sample only: destinations, prices and counterparts are still the resident's choice.
 */
export function routineSpecExample(kind: string): Readonly<Record<string, unknown>> {
  switch (kind) {
    case 'eat':
      return {
        kind: 'eat',
        whenSatietyBelow: 40,
        foods: ['Apple'],
        quantityPerMeal: 1,
      };
    case 'commute-work':
      return {
        kind: 'commute-work',
        leaveAt: '08:00',
        workUntil: '17:00',
        occupationName: 'maker',
        placeId: 'workshop',
        travelMode: 'walk',
      };
    case 'watch':
      return { kind: 'watch', commodity: 'Apple', side: 'buy', crosses: 'below', value: 3 };
    case 'buy':
      return {
        kind: 'buy',
        offerId: 'offer-id',
        whenBelow: 2,
        upTo: 10,
        maxUnitPrice: 4,
        orSamePlace: true,
        travelMode: 'walk',
      };
    case 'open-shop':
      return {
        kind: 'open-shop',
        offerId: 'offer-id',
        restockFromStockId: 'stock-id',
        quantity: 1,
        at: '09:00',
      };
    case 'sleep':
    default:
      return { kind: 'sleep', triggerAt: '23:00', until: '07:00', travelMode: 'walk' };
  }
}

const optionalString = (
  args: Readonly<Record<string, unknown>>,
  name: string,
): string | undefined => {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new ToolRefusal(`invalid-string:${name}`);
  return value;
};
const optionalNumber = (
  args: Readonly<Record<string, unknown>>,
  name: string,
): number | undefined => {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new ToolRefusal(`invalid-number:${name}`);
  return value;
};
const optionalBoolean = (
  args: Readonly<Record<string, unknown>>,
  name: string,
): boolean | undefined => {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new ToolRefusal(`invalid-boolean:${name}`);
  return value;
};

/** How a food term was written: `Apple`, `inventory:Apple` or `stock:<stockId>:Apple`. */
function parseFood(text: string): { commodity: string; from: 'inventory' | { stockId: string } } {
  if (text.startsWith('inventory:'))
    return { commodity: text.slice('inventory:'.length), from: 'inventory' };
  if (text.startsWith('stock:')) {
    const rest = text.slice('stock:'.length);
    const separator = rest.indexOf(':');
    return separator <= 0
      ? { commodity: rest, from: { stockId: '' } }
      : { commodity: rest.slice(separator + 1), from: { stockId: rest.slice(0, separator) } };
  }
  return { commodity: text, from: 'inventory' };
}

function buildTravel(args: Readonly<Record<string, unknown>>): {
  travel?: TravelRule;
  problems: string[];
} {
  const mode = optionalString(args, 'travelMode');
  if (mode === undefined) return { problems: ['travelMode'] };
  if (mode === 'walk') return { travel: { mode: 'walk' }, problems: [] };
  if (mode !== 'transit' && mode !== 'auto') return { problems: ['travelMode'] };
  const maxFare = optionalNumber(args, 'maxFare');
  const ifUnavailable = optionalString(args, 'ifUnavailable');
  const walkUpToMinutes = optionalNumber(args, 'walkUpToMinutes');
  const problems: string[] = [];
  if (maxFare === undefined) problems.push('maxFare');
  if (ifUnavailable !== 'stop' && ifUnavailable !== 'walk') problems.push('ifUnavailable');
  if (mode === 'auto' && walkUpToMinutes === undefined) problems.push('walkUpToMinutes');
  if (problems.length) return { problems };
  const travel: TravelRule =
    mode === 'transit'
      ? { mode: 'transit', maxFare: maxFare!, ifUnavailable: ifUnavailable as 'stop' | 'walk' }
      : {
          mode: 'auto',
          maxFare: maxFare!,
          walkUpToMinutes: walkUpToMinutes!,
          ifUnavailable: ifUnavailable as 'stop' | 'walk',
        };
  return { travel, problems: [] };
}

type BuiltRoutineSpec = {
  readonly spec?: RoutineSpec;
  readonly problems: readonly string[];
};

/**
 * Build a specification from flat command arguments. Missing and malformed fields are all listed,
 * never only the first one; choosing a food, travel mode or destination is never done here.
 */
export function buildRoutineSpec(
  kind: string,
  args: Readonly<Record<string, unknown>>,
): BuiltRoutineSpec {
  const problems: string[] = [];
  switch (kind) {
    case 'eat': {
      const whenSatietyBelow = optionalNumber(args, 'whenSatietyBelow');
      const quantityPerMeal = optionalNumber(args, 'quantityPerMeal');
      const foodsRaw = args.foods ?? [];
      if (!Array.isArray(foodsRaw) || foodsRaw.some((entry) => typeof entry !== 'string'))
        throw new ToolRefusal('invalid-array:foods');
      const foods = (foodsRaw as string[]).map(parseFood);
      if (whenSatietyBelow === undefined) problems.push('whenSatietyBelow');
      if (quantityPerMeal === undefined) problems.push('quantityPerMeal');
      if (foods.length === 0) problems.push('foods');
      if (problems.length) return { problems };
      return {
        spec: {
          kind: 'eat',
          whenSatietyBelow: whenSatietyBelow!,
          foods,
          quantityPerMeal: quantityPerMeal!,
        },
        problems: [],
      };
    }
    case 'sleep': {
      const energyBelow = optionalNumber(args, 'triggerEnergyBelow');
      const at = optionalString(args, 'triggerAt');
      const until = optionalString(args, 'until');
      const travel = buildTravel(args);
      if ((energyBelow === undefined) === (at === undefined)) problems.push('trigger');
      if (until === undefined) problems.push('until');
      problems.push(...travel.problems);
      if (problems.length) return { problems };
      return {
        spec: {
          kind: 'sleep',
          trigger: energyBelow !== undefined ? { energyBelow } : { at: at! },
          until: until!,
          where: 'residence',
          travel: travel.travel!,
        },
        problems: [],
      };
    }
    case 'commute-work': {
      const leaveAt = optionalString(args, 'leaveAt');
      const workUntil = optionalString(args, 'workUntil');
      const occupationName = optionalString(args, 'occupationName');
      const enterpriseId = optionalString(args, 'enterpriseId');
      const placeId = optionalString(args, 'placeId');
      const returnHome = optionalBoolean(args, 'returnHome');
      const travel = buildTravel(args);
      if (leaveAt === undefined) problems.push('leaveAt');
      if (workUntil === undefined) problems.push('workUntil');
      if (occupationName === undefined) problems.push('occupationName');
      if (placeId === undefined) problems.push('placeId');
      problems.push(...travel.problems);
      if (problems.length) return { problems };
      return {
        spec: {
          kind: 'commute-work',
          leaveAt: leaveAt!,
          workUntil: workUntil!,
          occupationName: occupationName!,
          ...(enterpriseId === undefined ? {} : { enterpriseId }),
          placeId: placeId!,
          travel: travel.travel!,
          returnHome: returnHome ?? true,
        },
        problems: [],
      };
    }
    case 'watch': {
      const commodity = optionalString(args, 'commodity');
      const side = optionalString(args, 'side');
      const crosses = optionalString(args, 'crosses');
      const value = optionalNumber(args, 'value');
      if (commodity === undefined) problems.push('commodity');
      if (side !== 'buy' && side !== 'sell') problems.push('side');
      if (crosses !== 'above' && crosses !== 'below') problems.push('crosses');
      if (value === undefined) problems.push('value');
      if (problems.length) return { problems };
      return {
        spec: {
          kind: 'watch',
          commodity: commodity!,
          side: side as 'buy' | 'sell',
          crosses: crosses as 'above' | 'below',
          value: value!,
        },
        problems: [],
      };
    }
    case 'buy': {
      // The good and the place come from the counter the resident names (the caller fills them).
      const offerId = optionalString(args, 'offerId');
      const commodity = optionalString(args, 'commodity');
      const placeId = optionalString(args, 'placeId');
      const supplierId = optionalString(args, 'supplierId');
      const whenBelow = optionalNumber(args, 'whenBelow');
      const upTo = optionalNumber(args, 'upTo');
      const maxUnitPrice = optionalNumber(args, 'maxUnitPrice');
      const orSamePlace = optionalBoolean(args, 'orSamePlace');
      const travel = buildTravel(args);
      if (offerId === undefined || commodity === undefined || placeId === undefined)
        problems.push('offerId');
      if (whenBelow === undefined) problems.push('whenBelow');
      if (upTo === undefined) problems.push('upTo');
      if (maxUnitPrice === undefined) problems.push('maxUnitPrice');
      problems.push(...travel.problems);
      if (problems.length) return { problems };
      return {
        spec: {
          kind: 'buy',
          commodity: commodity!,
          offerId: offerId!,
          placeId: placeId!,
          ...(supplierId === undefined || supplierId === '' ? {} : { supplierId }),
          whenBelow: whenBelow!,
          upTo: upTo!,
          maxUnitPrice: maxUnitPrice!,
          orSamePlace: orSamePlace ?? false,
          travel: travel.travel!,
        },
        problems: [],
      };
    }
    case 'open-shop': {
      const offerId = optionalString(args, 'offerId');
      const restockFromStockId = optionalString(args, 'restockFromStockId');
      const quantity = optionalNumber(args, 'quantity');
      const at = optionalString(args, 'at');
      if (offerId === undefined) problems.push('offerId');
      if (restockFromStockId === undefined) problems.push('restockFromStockId');
      if (quantity === undefined) problems.push('quantity');
      if (at === undefined) problems.push('at');
      if (problems.length) return { problems };
      return {
        spec: {
          kind: 'open-shop',
          offerId: offerId!,
          restockFromStockId: restockFromStockId!,
          quantity: quantity!,
          at: at!,
        },
        problems: [],
      };
    }
    default:
      throw new ToolRefusal('invalid-routine-kind', { kind });
  }
}

/**
 * Rebuild a spec only when the caller supplied a kind or any term of it; otherwise the existing
 * terms are kept and only the routine's status or revision changes.
 */
const ROUTINE_SPEC_ARGUMENTS = [
  'kind',
  'whenSatietyBelow',
  'foods',
  'quantityPerMeal',
  'triggerEnergyBelow',
  'triggerAt',
  'until',
  'travelMode',
  'maxFare',
  'ifUnavailable',
  'walkUpToMinutes',
  'leaveAt',
  'workUntil',
  'occupationName',
  'enterpriseId',
  'placeId',
  'returnHome',
  'commodity',
  'side',
  'crosses',
  'value',
  'offerId',
  'restockFromStockId',
  'quantity',
  'at',
  'whenBelow',
  'upTo',
  'maxUnitPrice',
  'orSamePlace',
  'supplierId',
] as const;

export function suppliesRoutineTerms(args: Readonly<Record<string, unknown>>): boolean {
  return ROUTINE_SPEC_ARGUMENTS.some((name) => args[name] !== undefined);
}

/**
 * Founding drafts a town may seed for a resident (Wave 2: wire an optional `routineDrafts?`
 * manifest input to this pure helper). Drafts never run: only the resident's own
 * `routines.confirm` makes one `active`. IDs are stable from the owner, position and kind, so a
 * seeded town replays to the same routine records.
 */
export function foundingRoutineDrafts(
  ownerId: string,
  specs: readonly RoutineSpec[],
): readonly ResidentRoutine[] {
  return specs.map((spec, index) => ({
    id: `routine-${digest([ownerId, index, spec.kind]).slice(0, 16)}`,
    ownerId,
    revision: 1,
    spec,
    status: 'draft',
    origin: 'founding-draft',
  }));
}
