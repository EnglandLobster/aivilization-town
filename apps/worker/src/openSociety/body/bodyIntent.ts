import { validInformationId } from '@aivilization/information';
import { formatTownClock } from '@aivilization/society';
import type { OpenAgentBodyPolicy } from '@aivilization/agent-runtime';
import type { BodyIntent, BodyIntentOrigin, BodyLeg, TownTimeInput } from './bodyTypes';
import type { OpenSocietyState } from '../types';
import { digest } from '../journal';
import { bindLegTerms, resolveTownTime } from './bodyTerms';
import { chooseTransitPair, travelModeAt, walkMsBetween } from './bodyRoute';
import { hasCityLines } from './cityLines';
import { personallyControls } from '@aivilization/authority';
import {
  bodyInputV2,
  driftCandidates,
  examplesFor,
  normalizeBodyLegs,
  type BodyInputWorld,
} from './bodyInputV2';

/**
 * Intent validation (`resident-body-v1`). Everything a resident can get wrong is reported at
 * once: structure, missing required fields (every one of them in `data.missing`), readable time
 * inputs, feasibility that is already certainly impossible, and the material terms bound as they
 * stand right now. The validator only refuses what cannot work; it never changes what the
 * resident asked for.
 */
export type BodyIntentInput = {
  readonly note: string;
  readonly validUntil: TownTimeInput;
  readonly legs: readonly unknown[];
  readonly id?: string;
  readonly replace?: boolean;
  readonly origin?: BodyIntentOrigin;
};
export type ValidatedBodyIntent =
  | {
      readonly ok: true;
      readonly intent: BodyIntent;
      /** `body-input-v2` N5: every shape rewrite made to what was written (absent when none). */
      readonly normalized?: readonly string[];
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly facts: Readonly<Record<string, unknown>>;
      readonly data?: Readonly<Record<string, unknown>>;
    };

const LEG_KINDS = [
  'go',
  'fetch',
  'stash',
  'sell-outside',
  'buy-outside',
  'buy-counter',
  'deliver',
  'give',
  'eat',
  'sleep',
  'work',
  'study',
  'gather',
  'produce',
] as const;
type LegKind = (typeof LEG_KINDS)[number];
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const legKind = (leg: Record<string, unknown>): LegKind | undefined =>
  typeof leg.kind === 'string' && (LEG_KINDS as readonly string[]).includes(leg.kind)
    ? (leg.kind as LegKind)
    : undefined;

/**
 * The single-key shorthand a model naturally writes (`{ go: { to: 'workshop' } }`) is the same leg
 * as `{ kind: 'go', to: 'workshop' }`. Only an object with exactly one leg-kind key is rewritten;
 * every other shape is left untouched for `inspect` to report. This changes the shape, never a term.
 */
function normalizeLeg(raw: unknown): unknown {
  if (!isRecord(raw) || 'kind' in raw) return raw;
  const keys = Object.keys(raw);
  if (keys.length !== 1) return raw;
  const kind = keys[0]!;
  const value = raw[kind];
  if (!(LEG_KINDS as readonly string[]).includes(kind) || !isRecord(value)) return raw;
  return { ...value, kind };
}

/**
 * A `go` leg may omit `travel` only when the town opted into the friendly tier, has exactly one
 * settlement and no public transport: walking is then the only mode. The term is filled in only
 * when it is missing; every other town still requires the resident to choose.
 */
function withTownTravelDefault(leg: unknown, defaultWalk: boolean): unknown {
  if (!defaultWalk || !isRecord(leg) || legKind(leg) !== 'go' || 'travel' in leg) return leg;
  return { ...leg, travel: { mode: 'walk' } };
}

/** The compact intent shape attached to `body-intent-incomplete`, which changes no term. */
const bodyIntentExample = (now: number, dayLengthMs: number | undefined) => {
  const until = now + 3_600_000;
  return {
    note: 'Why you are going',
    validUntil: dayLengthMs === undefined ? until : formatTownClock(until, dayLengthMs).label,
    legs: [{ kind: 'go', to: 'market', travel: { mode: 'walk' } }],
  };
};

type Structure = {
  readonly missing: string[];
  readonly invalid: string[];
};

function inspect(
  leg: Record<string, unknown>,
  index: number,
  structure: Structure,
  /** `body-input-v2` N3: a fetch may name its stock by the earlier gather leg that opens it. */
  stockFromLeg = false,
): void {
  const missing = (field: string) => structure.missing.push(`legs[${index}].${field}`);
  const invalid = (field: string) => structure.invalid.push(`legs[${index}].${field}`);
  const kind = legKind(leg);
  if (kind === undefined) {
    missing('kind');
    return;
  }
  const needString = (field: string) => {
    if (!(field in leg)) missing(field);
    else if (!isId(leg[field])) invalid(field);
  };
  const needPositive = (field: string) => {
    if (!(field in leg)) missing(field);
    else if (!isPositive(leg[field])) invalid(field);
  };
  const needBounded = (field: string) => {
    if (!(field in leg)) missing(field);
    else if (!isNonNegative(leg[field])) invalid(field);
  };
  const needRevision = (field: string) => {
    if (!(field in leg)) missing(field);
    else if (!isRevision(leg[field])) invalid(field);
  };
  const needTime = (field: string) => {
    if (!(field in leg)) missing(field);
    else if (typeof leg[field] !== 'string' && typeof leg[field] !== 'number') invalid(field);
  };
  switch (kind) {
    case 'go': {
      needString('to');
      if (!('travel' in leg)) {
        missing('travel');
        break;
      }
      if (!isRecord(leg.travel)) {
        invalid('travel');
        break;
      }
      const travel = leg.travel;
      if (travel.mode !== 'walk' && travel.mode !== 'transit' && travel.mode !== 'auto')
        invalid('travel.mode');
      if (travel.mode === 'transit' || travel.mode === 'auto') {
        if (!('maxFare' in travel)) missing('travel.maxFare');
        else if (!isNonNegative(travel.maxFare)) invalid('travel.maxFare');
        if (!('ifUnavailable' in travel)) missing('travel.ifUnavailable');
        else if (travel.ifUnavailable !== 'stop' && travel.ifUnavailable !== 'walk')
          invalid('travel.ifUnavailable');
      }
      if (travel.mode === 'auto') {
        if (!('walkUpToMinutes' in travel)) missing('travel.walkUpToMinutes');
        else if (!isNonNegative(travel.walkUpToMinutes)) invalid('travel.walkUpToMinutes');
      }
      break;
    }
    case 'fetch':
      if (!(stockFromLeg && 'stockFromLeg' in leg && !('stockId' in leg))) needString('stockId');
      else if (!Number.isSafeInteger(leg.stockFromLeg) || (leg.stockFromLeg as number) >= index)
        invalid('stockFromLeg');
      needString('commodity');
      needPositive('quantity');
      break;
    case 'stash':
      needString('commodity');
      needPositive('quantity');
      if ('stockId' in leg && leg.stockId !== undefined && !isId(leg.stockId)) invalid('stockId');
      break;
    case 'sell-outside':
      needString('commodity');
      needPositive('quantity');
      needBounded('minCurrencyOut');
      break;
    case 'buy-outside':
      needString('commodity');
      needPositive('quantity');
      needBounded('maxCurrencyIn');
      break;
    case 'buy-counter':
      needString('offerId');
      needRevision('offerRevision');
      needPositive('quantity');
      needBounded('maxTotal');
      // habit-v2: optional tolerance (the town decides at the step whether it allows one).
      if ('maxUnitPrice' in leg && !isPositive(leg.maxUnitPrice)) invalid('maxUnitPrice');
      if ('orSamePlace' in leg && typeof leg.orSamePlace !== 'boolean') invalid('orSamePlace');
      break;
    case 'deliver':
      needString('orderId');
      needRevision('orderRevision');
      break;
    case 'give':
      needString('to');
      needString('commodity');
      needPositive('quantity');
      break;
    case 'eat':
      needString('commodity');
      needPositive('quantity');
      break;
    case 'sleep':
      needTime('until');
      break;
    case 'work':
      needString('occupationName');
      needTime('until');
      if ('enterpriseId' in leg && leg.enterpriseId !== undefined && !isId(leg.enterpriseId))
        invalid('enterpriseId');
      break;
    case 'study':
      needTime('until');
      break;
    case 'gather':
      needString('sourceId');
      needPositive('forSeconds');
      if ('stockId' in leg && leg.stockId !== undefined && !isId(leg.stockId)) invalid('stockId');
      break;
    case 'produce':
      needString('productionId');
      break;
  }
}

/**
 * The places a resident's words may have meant, written as the town's texts write a place
 * ("名字（ID）"): IDs the words contain, then places whose name they contain. Shown in a refusal,
 * never bound: the resident writes the ID next time.
 */
export function placesMeant(
  locations: Readonly<Record<string, { readonly name?: string }>>,
  written: string,
): readonly string[] {
  const text = written.trim();
  const words = text.split(/[\s（）()，,、:：;；]+/u);
  const ids = Object.keys(locations).filter((id) => {
    const name = locations[id]!.name;
    return words.includes(id) || (name !== undefined && name !== '' && text.includes(name));
  });
  return ids.slice(0, 5).map((id) => `${locations[id]!.name ?? id}（${id}）`);
}

export function validateBodyIntent(
  state: OpenSocietyState,
  actorId: string,
  input: BodyIntentInput,
  policy: OpenAgentBodyPolicy,
  dayLengthMs: number | undefined,
  requestId?: string,
  /** The manifest's authoritative founding layout, for the friendly input tier. */
  town?: { readonly soleSettlement: boolean },
): ValidatedBodyIntent {
  const now = state.world.clock.now;
  const example = bodyIntentExample(now, dayLengthMs);
  const structure: Structure = { missing: [], invalid: [] };
  // body-input-v2 (RFC W5 §7.3): shape only. Strict towns take the branch below never.
  const v2 = bodyInputV2(policy);
  if (!Array.isArray(input.legs)) {
    return {
      ok: false,
      reason: 'body-intent-incomplete',
      facts: { missing: ['legs'] },
      data: { missing: ['legs'], example },
    };
  }
  if (input.legs.length < 1 || input.legs.length > policy.maxLegs) {
    // N4: past the bound, the intent splits there: plan the first part now, the rest after it.
    const split = v2 && input.legs.length > policy.maxLegs ? { splitAt: policy.maxLegs } : {};
    return {
      ok: false,
      reason: 'body-intent-invalid',
      facts: { legs: input.legs.length, maxLegs: policy.maxLegs, ...split },
      data: { legs: input.legs.length, maxLegs: policy.maxLegs, ...split },
    };
  }
  // Friendly input is an explicit opt-in recorded by the town: a plain stage 1 town accepts
  // exactly the strict shapes it always did.
  const shorthand = policy.acceptShorthandLegs === true;
  const defaultWalk =
    policy.defaultWalkInSoleSettlement === true &&
    town?.soleSettlement === true &&
    state.world.publicTransit === undefined;
  const shaped = v2
    ? normalizeBodyLegs(input.legs, policy, bodyInputWorld(state, actorId))
    : undefined;
  const legsInput = (shaped?.legs ?? input.legs).map((raw) =>
    withTownTravelDefault(shorthand ? normalizeLeg(raw) : raw, defaultWalk),
  );
  const normalized = shaped?.normalized.length ? { normalized: shaped.normalized } : {};
  legsInput.forEach((raw, index) => {
    if (!isRecord(raw)) {
      structure.invalid.push(`legs[${index}]`);
      return;
    }
    inspect(raw, index, structure, v2);
  });
  if (structure.missing.length || structure.invalid.length)
    return {
      ok: false,
      reason: structure.missing.length ? 'body-intent-incomplete' : 'body-intent-invalid',
      facts: { missing: structure.missing, invalid: structure.invalid },
      data: {
        missing: structure.missing,
        invalid: structure.invalid,
        ...(shaped === undefined
          ? structure.missing.length
            ? { example }
            : {}
          : {
              // N4: a canonical leg per kind written, and the intent as understood so far.
              example: { ...example, legs: examplesFor(legsInput) },
              corrected: { note: input.note, validUntil: input.validUntil, legs: legsInput },
              ...(Object.keys(shaped.candidates).length ? { candidates: shaped.candidates } : {}),
              ...normalized,
            }),
      },
    };
  const legs = legsInput as unknown as readonly BodyLeg[];
  const validUntil = resolveTownTime(input.validUntil, now, dayLengthMs);
  if (
    validUntil === undefined ||
    now >= validUntil ||
    validUntil > now + policy.maxIntentLifetimeMs
  )
    return {
      ok: false,
      reason: 'body-intent-invalid',
      facts: { validUntil: input.validUntil, now, maxLifetimeMs: policy.maxIntentLifetimeMs },
      data: { validUntil: input.validUntil, now, maxLifetimeMs: policy.maxIntentLifetimeMs },
    };
  // Feasibility: only what is certainly impossible now, never a change to what was asked. A leg's
  // planned origin is the previous `go` destination, not the resident's current place.
  const nextPlanned = (leg: (typeof legs)[number]): string | undefined =>
    leg.kind === 'go' ? leg.to : undefined;
  let plannedLocationId: string | undefined = state.world.agents[actorId]?.locationId ?? undefined;
  for (const [index, leg] of legs.entries()) {
    if (leg.kind === 'go') {
      // gen2: a place is named by its ID; words that are not one are refused with the places they
      // may have meant, in the "名字（ID）" form the town's texts use.
      if (!state.world.locations[leg.to] && state.gen2 !== undefined)
        return {
          ok: false,
          reason: 'unknown-place',
          facts: { leg: index, to: leg.to },
          data: {
            to: leg.to,
            note: 'go takes a place ID (the part in brackets, e.g. county-grocery). The outside market and the other city apps are not places: look with app (外地, 市集, …) reaches them from anywhere.',
            meant: placesMeant(state.world.locations, leg.to),
          },
        };
      if (!state.world.locations[leg.to])
        return {
          ok: false,
          reason: 'state-drifted',
          facts: { leg: index, to: leg.to, missing: true },
          data: {
            leg: index,
            to: leg.to,
            missing: true,
            ...(v2
              ? {
                  candidates: nearIds(
                    leg.to,
                    Object.keys(state.world.locations).filter(
                      (id) => walkMsBetween(state.world, plannedLocationId, id) !== undefined,
                    ),
                  ),
                }
              : {}),
          },
        };
      const transit = state.world.publicTransit ?? (hasCityLines(state.world) || undefined);
      if (leg.travel.mode !== 'walk' && !transit) {
        const walkMs = walkMsBetween(state.world, plannedLocationId, leg.to);
        if (
          leg.travel.mode === 'transit' ||
          walkMs === undefined ||
          walkMs > leg.travel.walkUpToMinutes * 60_000
        )
          return {
            ok: false,
            reason: 'transit-not-in-this-town',
            facts: { leg: index, to: leg.to },
            data: { leg: index, to: leg.to },
          };
      }
      if (leg.travel.mode === 'walk') {
        const walkMs = walkMsBetween(state.world, plannedLocationId, leg.to);
        if (walkMs === undefined)
          return {
            ok: false,
            reason: 'route-unavailable',
            facts: { leg: index, to: leg.to },
            data: { leg: index, to: leg.to },
          };
        if (walkMs > policy.maxWalkLegMs)
          return {
            ok: false,
            reason: 'walk-leg-exceeds-checkpoint-bound',
            facts: { leg: index, walkLegMs: walkMs, maxWalkLegMs: policy.maxWalkLegMs },
            data: { leg: index, walkLegMs: walkMs, maxWalkLegMs: policy.maxWalkLegMs },
          };
      } else if (
        transit &&
        // On the town's bus lines an auto leg that walks needs no stop pair.
        (state.world.publicTransit !== undefined ||
          travelModeAt(state, actorId, leg.to, leg.travel, plannedLocationId) === 'transit')
      ) {
        const pair = chooseTransitPair(state, actorId, leg.to, now, plannedLocationId);
        if ('ok' in pair)
          return {
            ok: false,
            reason: pair.reason,
            facts: { leg: index, ...pair.facts },
            data: { leg: index, ...pair.facts },
          };
        if (pair.walkToStopMs > policy.maxWalkLegMs || pair.walkFromStopMs > policy.maxWalkLegMs)
          return {
            ok: false,
            reason: 'walk-leg-exceeds-checkpoint-bound',
            facts: {
              leg: index,
              walkToStopMs: pair.walkToStopMs,
              walkFromStopMs: pair.walkFromStopMs,
              maxWalkLegMs: policy.maxWalkLegMs,
            },
            data: {
              leg: index,
              walkToStopMs: pair.walkToStopMs,
              walkFromStopMs: pair.walkFromStopMs,
              maxWalkLegMs: policy.maxWalkLegMs,
            },
          };
      }
    }
    if (leg.kind === 'give' && !state.world.agents[leg.to])
      return {
        ok: false,
        reason: 'state-drifted',
        facts: { leg: index, to: leg.to, missing: true },
        data: { leg: index, to: leg.to, missing: true },
      };
    const terms = bindLegTerms(state, actorId, leg, now, dayLengthMs, plannedLocationId);
    if (!terms.ok)
      return {
        ok: false,
        reason: terms.reason,
        facts: { leg: index, ...terms.facts },
        data: {
          leg: index,
          ...terms.facts,
          ...(v2 ? driftedCandidates(state, actorId, terms.reason, terms.facts) : {}),
          ...normalized,
        },
      };
    const next = nextPlanned(leg);
    if (next !== undefined) plannedLocationId = next;
  }
  let boundPlannedLocationId: string | undefined =
    state.world.agents[actorId]?.locationId ?? undefined;
  const bound = legs.map((leg) => {
    const terms = bindLegTerms(state, actorId, leg, now, dayLengthMs, boundPlannedLocationId);
    const next = nextPlanned(leg);
    if (next !== undefined) boundPlannedLocationId = next;
    return terms.ok ? terms.terms : null;
  });
  const id = input.id ?? `body-${digest([actorId, requestId ?? String(now)]).slice(0, 12)}`;
  if (!validInformationId(id))
    return {
      ok: false,
      reason: 'invalid-intent-id',
      facts: { id },
      data: { id },
    };
  return {
    ok: true,
    ...normalized,
    intent: {
      version: 'resident-body-v1',
      id,
      origin: input.origin ?? { kind: 'resident' },
      note: input.note,
      createdAt: now,
      createdRevision: state.revision,
      validUntil,
      legs,
      bound,
      leg: 0,
      step: 0,
      status: 'active',
      stage: 'leaving',
      stageSince: now,
    },
  };
}

/** What `body-input-v2` N3 reads of the world: places, finite sources and the resident's stocks. */
function bodyInputWorld(state: OpenSocietyState, actorId: string): BodyInputWorld {
  const materials = state.world.materials;
  return {
    here: state.world.agents[actorId]?.locationId ?? undefined,
    sourceLocation: (sourceId) => materials?.extraction?.sources[sourceId]?.locationId ?? undefined,
    ownOpenStocksAt: (locationId) =>
      Object.values(materials?.stocks ?? {})
        .filter(
          (stock) =>
            stock.locationId === locationId &&
            stock.status === 'open' &&
            personallyControls(stock, actorId),
        )
        .map((stock) => stock.id)
        .sort((left, right) => left.localeCompare(right, 'en')),
  };
}

/**
 * N4: ids of the kind that drifted, the ones that contain (or are contained in) what was written
 * first; at most five, never bound automatically.
 */
function nearIds(written: string, ids: readonly string[]): readonly string[] {
  const near = (id: string) => id.includes(written) || written.includes(id);
  return [
    ...driftCandidates(ids.filter(near)),
    ...driftCandidates(ids.filter((id) => !near(id))),
  ].slice(0, 5);
}

/** N4 for a drifted source or stock: the resident's possible ids of that kind. */
function driftedCandidates(
  state: OpenSocietyState,
  actorId: string,
  reason: string,
  facts: Readonly<Record<string, unknown>>,
): { readonly candidates?: readonly string[] } {
  if (reason !== 'state-drifted' && reason !== 'out-of-stock') return {};
  const materials = state.world.materials;
  if (typeof facts.sourceId === 'string')
    return {
      candidates: nearIds(facts.sourceId, Object.keys(materials?.extraction?.sources ?? {})),
    };
  if (typeof facts.stockId === 'string')
    return {
      candidates: nearIds(
        facts.stockId,
        Object.values(materials?.stocks ?? {})
          .filter((stock) => stock.status !== 'closed' && personallyControls(stock, actorId))
          .map((stock) => stock.id),
      ),
    };
  return {};
}
