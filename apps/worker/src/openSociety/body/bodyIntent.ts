import { validInformationId } from '@aivilization/information';
import { formatTownClock } from '@aivilization/society';
import type { OpenAgentBodyPolicy } from '@aivilization/agent-runtime';
import type { BodyIntent, BodyIntentOrigin, BodyLeg, TownTimeInput } from './bodyTypes';
import type { OpenSocietyState } from '../types';
import { isAgentOnOutwork, outworkPhaseEtaAt, readOutworkByAgent } from '@aivilization/world';
import { timeText } from '../units/humanUnits';
import { digest } from '../journal';
import { bindLegTerms, resolveTownTime } from './bodyTerms';
import {
  bodyPlanningLocation,
  chooseTransitPair,
  ebikeMsBetween,
  hasActiveEbike,
  travelModeAt,
  walkMsBetween,
} from './bodyRoute';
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
      if (
        travel.mode !== 'walk' &&
        travel.mode !== 'ebike' &&
        travel.mode !== 'transit' &&
        travel.mode !== 'auto'
      )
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
      if ('supplierId' in leg && leg.supplierId !== undefined && !isId(leg.supplierId))
        invalid('supplierId');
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

/**
 * What a resident wrote as a place: its ID, its ID with a kind beside it ("county-grocery market"
 * or "county-grocery（market）"), its name or a clear part of it ("惠民超市", "面馆"), a home number
 * ("6号院", "home-6", "6"), or another resident's name (where they are; adding 家/住处 for their
 * home). One match is bound as written; several are returned as candidates, never guessed.
 */
export type PlaceResidentChoice = {
  readonly id: string;
  readonly name: string;
  readonly placeId?: string | null;
  readonly place?: string;
  readonly residence?: string;
  readonly job?: string;
};

export type WrittenPlaceMatch =
  | { readonly kind: 'match'; readonly id: string }
  | {
      readonly kind: 'ambiguous';
      readonly ids: readonly string[];
      readonly note: string;
      readonly residents?: readonly PlaceResidentChoice[];
    }
  | {
      readonly kind: 'unknown';
      readonly note: string;
      readonly ids?: readonly string[];
      readonly residents?: readonly PlaceResidentChoice[];
    };

export type PlaceResident = {
  readonly id: string;
  readonly displayName: string;
  readonly locationId?: string | null;
  readonly residenceLocationId?: string | null;
  readonly job?: string | null;
};

const PLACE_CN_DIGITS: Readonly<Record<string, number>> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
function placeChineseNumber(text: string): number | undefined {
  if (/^\d+$/u.test(text)) return Number(text);
  if (!/^[零一二两三四五六七八九十]+$/u.test(text)) return undefined;
  if (text === '十') return 10;
  if (text.startsWith('十')) return 10 + (PLACE_CN_DIGITS[text.slice(1)] ?? 0);
  if (text.includes('十')) {
    const [tens, ones] = text.split('十');
    return (PLACE_CN_DIGITS[tens ?? '一'] ?? 1) * 10 + (ones ? (PLACE_CN_DIGITS[ones] ?? 0) : 0);
  }
  return PLACE_CN_DIGITS[text];
}

export function resolvePlaceWritten(
  locations: Readonly<Record<string, { readonly name?: string }>>,
  written: string,
  residents: readonly PlaceResident[] = [],
): WrittenPlaceMatch | undefined {
  const raw = written
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/gu, '')
    .trim();
  if (raw === '') return undefined;
  const ids = Object.keys(locations).sort((a, b) => a.localeCompare(b, 'en'));
  const label = (id: string) => `${locations[id]?.name ?? id}（${id}）`;
  if (
    /\bg2-r\d+\b/iu.test(raw) &&
    !residents.some((person) => person.id.toLowerCase() === raw.toLowerCase())
  )
    return {
      kind: 'unknown',
      ids: [],
      note: `「${raw}」是旧版居民编号（g2-r 开头），本镇没有这个 ID。请在档案、【身边所见】或人物卡里看现在的“姓名（ID）”；go 可以直接写当前居民 ID 或居民姓名去对方所在处，也可以写地点 ID。`,
    };
  if (Object.hasOwn(locations, raw)) return { kind: 'match', id: raw };
  const kindSuffix =
    /^([A-Za-z0-9][A-Za-z0-9:_-]*)\s*(?:[（(][^）)]*[）)]|\s+(?:market|production|social|food|residence|healthcare|education)\b)/u.exec(
      raw,
    );
  if (kindSuffix !== null && Object.hasOwn(locations, kindSuffix[1]!))
    return { kind: 'match', id: kindSuffix[1]! };
  const first = raw.split(/\s+/u)[0]?.replace(/[（(].*$/u, '') ?? '';
  if (first !== '' && Object.hasOwn(locations, first)) return { kind: 'match', id: first };
  const norm = (value: string) =>
    value
      .toLowerCase()
      .replace(/[\s\u3000（）()【】[\]·,，。:：;；'"“”‘’]/gu, '')
      .replace(/^去|^到|^往/u, '');
  const key = norm(raw);
  if (key === '') return undefined;
  const exactNames = ids.filter((id) => norm(locations[id]?.name ?? '') === key);
  if (exactNames.length === 1) return { kind: 'match', id: exactNames[0]! };
  if (exactNames.length > 1)
    return {
      kind: 'ambiguous',
      ids: exactNames,
      note: `有 ${exactNames.length} 个地方都叫这个，写其中一个 ID：${exactNames.map(label).join('、')}`,
    };
  // A person's present place (or home with 家/住处/…), when the name/id is unambiguous.
  const homeMatch = /^(.*?)(?:家|家里|住处|住的地方|的房子|的店|店里)$/u.exec(key);
  const personKey = homeMatch?.[1] ?? key;
  const matchedPeople = residents.filter(
    (person) => person.id.toLowerCase() === personKey || norm(person.displayName) === personKey,
  );
  // A spoken or slightly decorated place ID/name: `county-school-1`, `county-market-001`,
  // `town-school`, `town-market`, `county-townhall`, `county-grocery market` already handled.
  const idStripped = key
    .replace(/^town-/u, 'county-')
    .replace(/(?:-\d+-|-\d+|[a-z]+\d+|(?:primary|main))$/u, '')
    .replace(/-$/u, '');
  if (idStripped !== key && Object.hasOwn(locations, idStripped))
    return { kind: 'match', id: idStripped };
  const shortKey = key.replace(/^(?:county|town|g2)[-_]?/u, '').replace(/[-_]?\d+$/u, '');
  const quickAlias: Readonly<Record<string, string>> = {
    square: 'county-gate',
    plaza: 'county-gate',
    townsquare: 'county-gate',
    citysquare: 'county-gate',
    towncenter: 'county-gate',
    center: 'county-gate',
    广场: 'county-gate',
    镇广场: 'county-gate',
    镇中心: 'county-gate',
    townhall: 'county-office',
    towncenterhall: 'county-office',
    canteen: 'county-restaurant',
    bank: '',
    outside: '',
    outsidemarket: '',
    countysquare: 'county-gate',
  };
  if (quickAlias[shortKey] !== undefined) {
    const target = quickAlias[shortKey];
    if (target !== '' && Object.hasOwn(locations, target)) return { kind: 'match', id: target };
  }
  if (matchedPeople.length > 0) {
    const describe = (person: PlaceResident): PlaceResidentChoice => {
      const placeId = person.locationId ?? null;
      const homeId = person.residenceLocationId ?? null;
      return {
        id: person.id,
        name: person.displayName,
        placeId,
        ...(placeId !== null && Object.hasOwn(locations, placeId) ? { place: label(placeId) } : {}),
        ...(homeId !== null && Object.hasOwn(locations, homeId)
          ? { residence: label(homeId) }
          : {}),
        ...(person.job === null || person.job === undefined ? {} : { job: person.job }),
      };
    };
    const wanted = homeMatch === null ? 'locationId' : 'residenceLocationId';
    const places = [
      ...new Set(
        matchedPeople
          .map((person) => person[wanted] ?? null)
          .filter(
            (place): place is string =>
              typeof place === 'string' && place !== '' && Object.hasOwn(locations, place),
          ),
      ),
    ];
    if (places.length === 1) return { kind: 'match', id: places[0]! };
    const choices = matchedPeople.slice(0, 8).map(describe);
    if (places.length > 1) {
      const detail = choices
        .map(
          (choice) =>
            `${choice.name}（${choice.id}${choice.residence === undefined ? '' : `，住 ${choice.residence}`}${choice.job === undefined ? '' : `，${choice.job}`}${choice.place === undefined ? '' : `，此刻在 ${choice.place}`}）`,
        )
        .join('；');
      return {
        kind: 'ambiguous',
        ids: places,
        note: `匹配到 ${matchedPeople.length} 位同名/匹配的居民，不在同一个地方，不替你猜：${detail}。写你要去的那位居民 ID（go 的 to 写居民 ID），或写对应地点 ID：${places.map(label).join('、')}`,
        residents: choices,
      };
    }
    return {
      kind: 'unknown',
      note: `匹配到 ${matchedPeople.length} 位居民，但此刻都没有可去的地点（可能不在镇上或正在路上）；写地点 ID 或居民姓名，用【身边所见】/look 确认在场。`,
      ids: [],
      residents: choices,
    };
  }
  // Home numbers: "6号院", "home-6", "county-home-6", or a bare number matching one home.
  const homeNumber =
    /^(?:county-)?home[-\s]?(\d+)$/u.exec(key)?.[1] ??
    /^第?([0-9]+|[零一二两三四五六七八九十]+)号(?:院|楼|家)?$/u.exec(key)?.[1] ??
    /^(?:住|去)?([0-9]+|[零一二两三四五六七八九十]+)$/u.exec(key)?.[1];
  if (homeNumber !== undefined) {
    const number = placeChineseNumber(homeNumber);
    if (number !== undefined) {
      const home = `county-home-${number}`;
      if (Object.hasOwn(locations, home)) return { kind: 'match', id: home };
    }
  }
  const aliases: Readonly<Record<string, string>> = {
    市集: 'county-market',
    菜市: 'county-market',
    菜市场: 'county-market',
    农贸市场: 'county-market',
    market: 'county-market',
    县城市场: 'county-market',
    医院: 'county-clinic',
    诊所: 'county-clinic',
    卫生所: 'county-clinic',
    政府: 'county-office',
    镇府: 'county-office',
    政务大厅: 'county-office',
    townhall: 'county-office',
    超市: 'county-supermarket',
    学校: 'county-school',
    中学: 'county-middle',
    小学: 'county-school',
  };
  const alias = aliases[key];
  if (alias !== undefined && Object.hasOwn(locations, alias)) return { kind: 'match', id: alias };
  // An exact word of a location's ID ("school", "clinic") or part of its name ("超市", "面馆").
  const tokenMatches = ids.filter((id) =>
    id
      .toLowerCase()
      .split(/[-_:]/u)
      .some((part) => part !== '' && part === key),
  );
  if (tokenMatches.length === 1) return { kind: 'match', id: tokenMatches[0]! };
  if (tokenMatches.length > 1)
    return {
      kind: 'ambiguous',
      ids: tokenMatches.slice(0, 6),
      note: `有多个地方匹配「${raw}」，写其中一个 ID 或更全的名字：${tokenMatches.slice(0, 6).map(label).join('、')}`,
    };
  const nameMatches = ids.filter((id) => {
    const name = norm(locations[id]?.name ?? '');
    return name !== '' && (name.includes(key) || (key.length >= 3 && key.includes(name)));
  });
  const idMatches = key.length >= 3 ? ids.filter((id) => id.toLowerCase().includes(key)) : [];
  const matches = [...new Set([...nameMatches, ...idMatches])];
  if (matches.length === 1) return { kind: 'match', id: matches[0]! };
  if (matches.length > 1)
    return {
      kind: 'ambiguous',
      ids: matches.slice(0, 6),
      note: `「${raw}」可能是这几个地方，写清其中一个地点 ID 或全名：${matches.slice(0, 6).map(label).join('、')}`,
    };
  const appHint: Readonly<Record<string, string>> = {
    外地: '「外地」是做镇外买卖的 app，不是地点：look app=外地；出门不能去镇外。',
    银行: '「银行」是城市 app，不是地点：look app=银行；不用走过去。',
    bank: '「银行」是城市 app，不是地点：look app=银行；不用走过去。',
    countybank: '「银行」是城市 app，不是地点：look app=银行；不用走过去。',
    outside: '「外地」是做镇外买卖的 app，不是地点：look app=外地；出门不能去镇外。',
    outsidemarket: '「外地」是做镇外买卖的 app，不是地点：look app=外地；出门不能去镇外。',
    职场: '「职场」是城市 app，不是地点：look app=职场（找工作/应聘）。',
    政务: '「政务」是城市 app，不是地点：look app=政务；镇人民政府（county-office）在政务大厅。',
    组织: '「组织」是城市 app，不是地点：look app=组织 看你的店和它此刻能做的事。',
  };
  const hint = appHint[key] ?? appHint[shortKey];
  if (hint !== undefined) return { kind: 'unknown', note: hint };
  return {
    kind: 'unknown',
    note: `没有找到地点「${raw}」。可以写地点 ID、地点名字、常用名或编号（如 惠民超市、county-offices、6号院），也可以写居民名字去 TA 所在的地方。`,
    ids: [],
  };
}

function residentsOf(
  state: OpenSocietyState,
  town?: { readonly residents?: readonly { readonly id: string; readonly displayName: string }[] },
): PlaceResident[] {
  const names = new Map(town?.residents?.map((r) => [r.id, r.displayName]) ?? []);
  return Object.keys(state.world.agents).map((id) => {
    const agent = state.world.agents[id]!;
    const travel = state.world.transitByAgent?.[id];
    return {
      id,
      displayName:
        names.get(id) ??
        state.arrivedResidents?.[id]?.displayName ??
        agent.registration?.displayName ??
        id,
      // Someone already on the road is where they are going, not the place they left.
      locationId: travel?.toLocationId ?? agent.locationId,
      residenceLocationId: agent.residenceLocationId ?? null,
      job: agent.job,
    };
  });
}

export function validateBodyIntent(
  state: OpenSocietyState,
  actorId: string,
  input: BodyIntentInput,
  policy: OpenAgentBodyPolicy,
  dayLengthMs: number | undefined,
  requestId?: string,
  /** The manifest's authoritative founding layout, for the friendly input tier. */
  town?: {
    readonly soleSettlement: boolean;
    readonly residents?: readonly { readonly id: string; readonly displayName: string }[];
  },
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
  const people = residentsOf(state, town);
  // outwork: while away from town the body is not here to walk to a town place. Refusing the
  // in-town move is the isolation rule itself, not a side effect of a place name being unknown.
  if (
    isAgentOnOutwork(state.world, actorId) &&
    (legsInput as readonly BodyLeg[]).some((leg) => leg.kind === 'go')
  ) {
    const rec = readOutworkByAgent(state.world)?.[actorId];
    const etaAt = rec === undefined ? undefined : outworkPhaseEtaAt(rec);
    const etaText = etaAt === undefined ? undefined : timeText(etaAt, dayLengthMs ?? 86_400_000);
    const note =
      rec?.phase === 'departing'
        ? `你正在去外地「${rec.destinationName}」打工的路上${etaText === undefined ? '' : `，预计 ${etaText} 到达`}；离镇期间不能在镇里走动。到达后才可提前回镇或探亲，现在请 wait 等待抵达。`
        : rec?.phase === 'returning'
          ? `你正在从外地「${rec.destinationName}」坐车回镇途中${etaText === undefined ? '' : `，预计 ${etaText} 回到镇口`}；无需重复申请回镇，请 wait 等待抵达。`
          : rec?.phase === 'homeward'
            ? `你正在从外地「${rec.destinationName}」坐车回镇探亲途中${etaText === undefined ? '' : `，预计 ${etaText} 到镇口`}（外地工位保留）；请 wait 等待抵达。`
            : rec?.phase === 'returning-to-work'
              ? `你正在回外地「${rec.destinationName}」继续打工的路上${etaText === undefined ? '' : `，预计 ${etaText} 到岗`}；请 wait 等待抵达。`
              : rec?.phase === 'working'
                ? `你正在外地「${rec.destinationName}」打工（已结 ${rec.settledDays}/${rec.stayDays} 天工钱${etaText === undefined ? '' : `，预计 ${etaText} 返乡`}），不在镇上，不能在镇里走动。想提前回镇可调 live({act:"outwork_return"})（或打开「外地」），或 wait 等打工期满；给他人转钱用普通转账（give）。`
                : '你正在外地打工，不在镇上，不能在镇里走动。打开「外地」可提前回镇，或等合同到期回镇；给他人转钱用普通转账（give）。';
    return {
      ok: false,
      reason: 'outwork-away',
      facts: { missing: [] },
      data: {
        note,
        ...(rec === undefined
          ? {}
          : {
              phase: rec.phase,
              destinationId: rec.destinationId,
              destinationName: rec.destinationName,
              ...(etaAt === undefined ? {} : { etaAt }),
              ...(etaText === undefined ? {} : { etaText }),
            }),
      },
    };
  }
  const resolvedLegs: BodyLeg[] = [];
  for (const leg of legsInput as readonly BodyLeg[]) {
    if (state.gen2 !== undefined && leg.kind === 'go') {
      const found = resolvePlaceWritten(state.world.locations, leg.to, people);
      if (found?.kind === 'ambiguous' || found?.kind === 'unknown') {
        const ids = found.ids ?? [];
        const meant = ids.map((id) => `${state.world.locations[id]?.name ?? id}（${id}）`);
        return {
          ok: false,
          reason: 'unknown-place',
          facts: { leg: leg.to, to: leg.to },
          data: {
            to: leg.to,
            note: found.note,
            meant,
            ...(ids.length === 0 ? {} : { candidates: ids }),
            ...(found.residents === undefined ? {} : { residents: found.residents }),
          },
        };
      }
      resolvedLegs.push(found?.kind === 'match' ? { ...leg, to: found.id } : leg);
    } else resolvedLegs.push(leg);
  }
  const legs = resolvedLegs as readonly BodyLeg[];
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
  let plannedLocationId: string | undefined = bodyPlanningLocation(state, actorId);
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
      const ridesEbike = leg.travel.mode === 'auto' && hasActiveEbike(state, actorId);
      if (leg.travel.mode !== 'walk' && leg.travel.mode !== 'ebike' && !transit && !ridesEbike) {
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
      } else if (leg.travel.mode === 'ebike') {
        if (state.ebikes === undefined || !hasActiveEbike(state, actorId))
          return {
            ok: false,
            reason: 'ebike-unavailable',
            facts: {
              leg: index,
              to: leg.to,
              ...(state.ebikes === undefined
                ? { ebikes: 'not-in-this-town' }
                : { owned: false, commodity: state.ebikes.commodity }),
            },
            data: {
              leg: index,
              to: leg.to,
              ...(state.ebikes === undefined
                ? { ebikes: 'not-in-this-town' }
                : { owned: false, commodity: state.ebikes.commodity }),
            },
          };
        const ebikeMs = ebikeMsBetween(
          state.world,
          plannedLocationId,
          leg.to,
          state.ebikes.speedMPerSecond,
        );
        if (ebikeMs === undefined)
          return {
            ok: false,
            reason: 'route-unavailable',
            facts: { leg: index, to: leg.to },
            data: { leg: index, to: leg.to },
          };
        if (ebikeMs > policy.maxWalkLegMs)
          return {
            ok: false,
            reason: 'route-unavailable',
            facts: { leg: index, ebikeLegMs: ebikeMs, maxWalkLegMs: policy.maxWalkLegMs },
            data: { leg: index, ebikeLegMs: ebikeMs, maxWalkLegMs: policy.maxWalkLegMs },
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
  let boundPlannedLocationId: string | undefined = bodyPlanningLocation(state, actorId);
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
    here: bodyPlanningLocation(state, actorId),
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
