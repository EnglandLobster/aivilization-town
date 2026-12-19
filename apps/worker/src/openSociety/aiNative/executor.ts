/**
 * Executor for the 13 remote AI-Native capabilities (`ai.<toolName>`).
 *
 * Every action delegates directly to the town's canonical capability pipeline (`dispatch`) or, for
 * Circuit A (`business.set_policy`) and Circuit B (`property.build`), to the injected Line 1
 * domain handlers (`onSetEnterprisePolicy`, `onTurnkeyBuild`).
 *
 * Rules:
 * - Zero handles, zero `expectedRevision`, zero `offerRevision` required from the model.
 * - All money arguments arrive in Yuan and are converted consistently at this boundary.
 * - All errors return `AiToolErr` with actionable `next` examples and ZERO legacy CLI/handle terms.
 */
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import {
  commoditySatietyRecovery,
  readOutworkByAgent,
  readW4BankingState,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { unpaidEarnedCents } from '@aivilization/enterprise';
import { hasActiveEbike } from '../body/bodyRoute';
import { hasCityLines } from '../body/cityLines';
import { digest } from '../journal';
import { freshId } from '../mechanicalArguments';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { runAiQuery } from './queryViews';
import {
  aiErr,
  aiOk,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  placeNameOf,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiToolResult,
} from './selfHeal';

export type AiNativeDispatchFn = (request: OpenToolRequest) => OpenToolResult;

export type AiNativeHooks = {
  /** Circuit A: enterprise declarative operating policy update (`business.set_policy`). */
  readonly onSetEnterprisePolicy?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly rawPolicy: Readonly<Record<string, unknown>>;
    readonly requestId: string;
  }) => AiToolResult;
  /** Circuit B: Victoria-3 turnkey construction start (`property.build`). */
  readonly onTurnkeyBuild?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly parcelId: string;
    readonly areaSqm?: number;
    readonly spec?: string;
    readonly use?: string;
    readonly maxBudgetCents: number;
    readonly requestId: string;
  }) => AiToolResult;
};

export type ExecuteAiNativeInput = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly capability: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly requestId: string;
  readonly dispatch: AiNativeDispatchFn;
  readonly hooks?: AiNativeHooks;
};

const str = (args: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const v = args[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
};

const num = (args: Readonly<Record<string, unknown>>, key: string): number | undefined => {
  const v = args[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};

const obj = (
  args: Readonly<Record<string, unknown>>,
  key: string,
): Readonly<Record<string, unknown>> | undefined => {
  const v = args[key];
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
    return v as Readonly<Record<string, unknown>>;
  }
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    return parseLeadingJsonObject(v);
  }
  return undefined;
};

/** Parse the first balanced JSON object from a string (tolerates LLM trailing duplicate objects). */
function parseLeadingJsonObject(raw: string): Readonly<Record<string, unknown>> | undefined {
  const text = raw.trim();
  if (!text.startsWith('{')) return undefined;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed: unknown = JSON.parse(text.slice(0, i + 1));
          return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Readonly<Record<string, unknown>>)
            : undefined;
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

const MAX_WORLD_DURATION_SECONDS = 28_800;

/** Clamp simulated duration in seconds to `[min, max]`. */
function clampDurationSeconds(seconds: number, min = 60, max = MAX_WORLD_DURATION_SECONDS): number {
  if (!Number.isFinite(seconds)) return min;
  return Math.min(max, Math.max(min, Math.round(seconds)));
}

/**
 * Convert a numeric duration where values `<= 24` mean hours and values `> 24` mean seconds
 * (models sometimes pass `quantity: 8` hours and sometimes `quantity: 28800` seconds).
 */
function hoursOrSecondsToSeconds(
  value: number | undefined,
  defaultSeconds: number,
  min = 60,
): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return clampDurationSeconds(defaultSeconds, min);
  }
  const rawSeconds = value <= 24 ? value * 3600 : value;
  return clampDurationSeconds(rawSeconds, min);
}

/** Default sleep duration: sleep until next 07:00 if night/early morning, else 7 hours. */
function defaultSleepSeconds(state: OpenSocietyState, dayMs: number): number {
  const safeDayMs = dayMs > 0 ? dayMs : 86_400_000;
  const now = state.world.clock.now;
  const fractionOfDay = (((now % safeDayMs) + safeDayMs) % safeDayMs) / safeDayMs;
  const hourOfDay = fractionOfDay * 24;
  let hours: number;
  if (hourOfDay < 6.5) {
    hours = 7 - hourOfDay;
  } else if (hourOfDay >= 22) {
    hours = 24 - hourOfDay + 7;
  } else {
    hours = 7;
  }
  return clampDurationSeconds(hours * 3600, 60);
}

/** Zero-pad `H:MM` or `HH:MM` into canonical `HH:MM` required by `routines.set`. */
function normalizeClockText(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/u.exec(trimmed);
  if (match === null) return undefined;
  return `${match[1]!.padStart(2, '0')}:${match[2]!}`;
}

const GENERIC_FOOD_WORDS = new Set([
  '饭',
  '食物',
  '吃的',
  '餐食',
  '简单餐食',
  '便餐',
  '早餐',
  '早饭',
  '午餐',
  '午饭',
  '晚餐',
  '晚饭',
  '夜宵',
]);

/** Valid recipes available for an enterprise's industryTag from world policies. */
function availableRecipesForFirm(policies: WorldCommandPolicies, industryTag: string | undefined) {
  if (industryTag === undefined || industryTag === '') return [];
  return (policies.firmRecipes ?? [])
    .filter((r) => r.industryTag === industryTag)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

/** Resolve a board/space ID, mapping legacy `'plaza'` or omitted target to a real town space. */
function resolveBoardSpace(
  state: OpenSocietyState,
  rawTarget: string | undefined,
):
  | { readonly ok: true; readonly spaceId: string }
  | { readonly ok: false; readonly err: AiToolResult } {
  const spaces = state.information.spaces;
  const cleaned = rawTarget?.startsWith('board:') ? rawTarget.slice(6).trim() : rawTarget?.trim();
  const wantsDefault = cleaned === undefined || cleaned === '' || cleaned === 'plaza';
  if (!wantsDefault && spaces[cleaned] !== undefined) {
    return { ok: true, spaceId: cleaned };
  }
  if (wantsDefault) {
    if (spaces['app-community'] !== undefined) return { ok: true, spaceId: 'app-community' };
    const firstPublic = Object.values(spaces)
      .filter((s) => s.visibility === 'public')
      .sort((a, b) => a.id.localeCompare(b.id, 'en'))[0];
    if (firstPublic !== undefined) return { ok: true, spaceId: firstPublic.id };
  }
  const candidates = Object.values(spaces)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((s) => ({ id: s.id, name: s.title, kind: 'board' }));
  return {
    ok: false,
    err: aiErr(
      'board-not-found',
      `找不到版块「${cleaned ?? ''}」。`,
      '请改用下方 candidates 中的真实 spaceId（如 "app-community" 或 "app-shops"）重发。',
      { candidates },
    ),
  };
}

/** Open enterprise job candidates (openSlots > 0) for self-healing when an application hits a full firm. */
function openEnterpriseJobCandidates(state: OpenSocietyState) {
  return Object.values(state.world.enterprises)
    .filter((e) => e.status === 'active' && (e.jobPosting?.openSlots ?? 0) > 0)
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
    .slice(0, 6)
    .map((e) => ({
      id: e.enterpriseId,
      name: e.name,
      kind: 'enterprise',
      detail: `空缺 ${e.jobPosting?.openSlots ?? 0} · 日薪 ${centsToYuan(e.jobPosting?.wageOffer ?? 0)} 元`,
    }));
}

/** In-stock food offers at the actor's current location (for `live.eat` self-heal). */
function foodOffersHere(input: ExecuteAiNativeInput) {
  const meLoc = input.state.world.agents[input.actorId]?.locationId;
  if (meLoc === undefined) return [];
  const offers = input.state.world.residentCommerce?.offers ?? {};
  return Object.values(offers)
    .filter((o) => {
      if (!o.active || o.placeId !== meLoc) return false;
      const avail = o.counter === true ? (o.shelf ?? 0) : o.maxQuantity;
      if (avail <= 0) return false;
      const sat = commoditySatietyRecovery(
        input.state.world,
        input.policies.satietyRecoveryByCommodity,
        o.commodity,
        input.policies.useSpace,
      );
      return sat !== undefined && sat > 0;
    })
    .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))
    .slice(0, 5)
    .map((o) => ({
      id: o.id,
      name: o.commodity,
      kind: o.counter === true ? 'counter' : 'secondhand',
      detail: `${centsToYuan(o.unitPrice)} 元/份 · 剩 ${o.counter === true ? (o.shelf ?? 0) : o.maxQuantity} 份`,
    }));
}

/** Find the first edible item in the resident's own inventory with positive quantity. */
function firstEdibleInInventory(input: ExecuteAiNativeInput): string | undefined {
  const inventory = input.state.world.agents[input.actorId]?.inventory ?? {};
  const entries = Object.entries(inventory)
    .filter(([, qty]) => qty > 0)
    .sort(([a], [b]) => a.localeCompare(b, 'en'));
  for (const [commodity] of entries) {
    const recovery = commoditySatietyRecovery(
      input.state.world,
      input.policies.satietyRecoveryByCommodity,
      commodity,
      input.policies.useSpace,
    );
    if (recovery !== undefined && recovery > 0) return commodity;
  }
  return undefined;
}

/** Derive the actor's real current enterprise (employed or owned). */
function ownEnterprisesOf(
  state: OpenSocietyState,
  actorId: string,
): readonly {
  readonly enterpriseId: string;
  readonly name: string;
  readonly occupationName: string;
  readonly placeId?: string;
  readonly industryTag?: string;
  readonly productionRecipeId?: string;
  readonly ownerAgentId?: string;
  readonly employeeAgentIds: readonly string[];
  readonly status: string;
}[] {
  return Object.values(state.world.enterprises)
    .filter(
      (e) =>
        e.status === 'active' &&
        (e.ownerAgentId === actorId || e.employeeAgentIds.some((id) => id === actorId)),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
}

/** Derive the actor's owned active enterprises. */
function ownedEnterprisesOf(state: OpenSocietyState, actorId: string) {
  return Object.values(state.world.enterprises)
    .filter((e) => e.status === 'active' && e.ownerAgentId === actorId)
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
}

/** Check if an enterprise is managed by a resident (private) vs public post. */
function isPrivateEnterprise(state: OpenSocietyState, enterpriseId: string): boolean {
  const ent = state.world.enterprises[enterpriseId];
  if (ent === undefined) return false;
  return ent.ownerAgentId !== undefined && ent.ownerAgentId !== '' && ent.ownerAgentId !== 'public';
}

/** Derive a sensible canonical `TravelRule` object for `body.plan`. */
function buildBodyTravelRule(
  state: OpenSocietyState,
  actorId: string,
  how: string,
  maxFareYuan: number | undefined,
): Readonly<Record<string, unknown>> {
  const hasTransit = state.world.publicTransit !== undefined || hasCityLines(state.world);
  const hasEbike = hasActiveEbike(state, actorId);
  const fare = maxFareYuan ?? 20;
  if (how === 'walk') return { mode: 'walk' };
  if (how === 'ebike') return { mode: 'ebike' };
  if (how === 'transit') return { mode: 'transit', maxFare: fare, ifUnavailable: 'walk' };
  if (!hasTransit && !hasEbike) return { mode: 'walk' };
  return { mode: 'auto', maxFare: fare, ifUnavailable: 'walk', walkUpToMinutes: 30 };
}

/** Convert a free-form string into a safe bounded path slug for `files.create`. */
function filePathSlug(prefix: string, actorId: string, requestId: string): string {
  return `${prefix}/${digest([actorId, requestId]).slice(0, 12)}.md`;
}

/** Read a raw item identifier from `item` (canonical) or `commodity` (common LLM slip). */
function readTradeItem(args: Readonly<Record<string, unknown>>): string | undefined {
  return str(args, 'item') ?? str(args, 'commodity');
}

/** Build a stable valid enterpriseId slug when `business.found` omits an ID. */
function enterpriseSlug(name: string, actorId: string, requestId: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 32);
  if (ascii.length >= 2) return ascii;
  return `firm-${digest([actorId, requestId, name]).slice(0, 10)}`;
}

/** Deterministic, `validInformationId`-safe child request ID (<= 96 chars). */
export function childRequestId(parentRequestId: string, index: number): string {
  const suffix = `:a${index}`;
  if (parentRequestId.length + suffix.length <= 96) return `${parentRequestId}${suffix}`;
  return `${parentRequestId.slice(0, 96 - suffix.length)}${suffix}`;
}

function makeDispatcher(parentRequestId: string, dispatch: AiNativeDispatchFn) {
  let seq = 0;
  return (name: string, args: Readonly<Record<string, unknown>>): OpenToolResult => {
    seq += 1;
    return dispatch({
      requestId: childRequestId(parentRequestId, seq),
      name,
      arguments: args,
    });
  };
}

function featureCall(
  call: (name: string, args: Readonly<Record<string, unknown>>) => OpenToolResult,
  operation: string,
  payload: Readonly<Record<string, unknown>>,
): OpenToolResult {
  return call('feature.invoke', { operation, payload: JSON.stringify(payload) });
}

function wrapResult(
  tool: string,
  result: OpenToolResult,
  effectLine?: string,
  nextHint?: string,
): AiToolResult {
  if (result.ok) {
    return aiOk(tool, result.data ?? null, effectLine === undefined ? undefined : [effectLine]);
  }
  return enrichRefusal(tool, result.error ?? 'refused', result.data, {
    ...(nextHint === undefined ? {} : { nextHint }),
  });
}

/** Main entrypoint for all 13 `ai.<toolName>` remote capabilities. */
export function executeAiNativeTool(input: ExecuteAiNativeInput): AiToolResult {
  const { capability, args, requestId, dispatch } = input;
  const call = makeDispatcher(requestId, dispatch);

  switch (capability) {
    case 'ai.query':
      return runAiQuery({
        state: input.state,
        manifest: input.manifest,
        policies: input.policies,
        actorId: input.actorId,
        args,
      });
    case 'ai.go':
      return execGo(input, call);
    case 'ai.live':
      return execLive(input, call);
    case 'ai.habit':
      return execHabit(input, call);
    case 'ai.say':
      return execSay(input, call);
    case 'ai.pay':
      return execPay(input, call);
    case 'ai.trade':
      return execTrade(input, call);
    case 'ai.propose':
      return execPropose(input, call);
    case 'ai.respond':
      return execRespond(input, call);
    case 'ai.business':
      return execBusiness(input, call);
    case 'ai.property':
      return execProperty(input, call);
    case 'ai.bank':
      return execBank(input, call);
    case 'ai.gov':
      return execGov(input, call);
    default:
      return aiErr(
        'unknown-ai-tool',
        `未知的 AI-Native 工具「${capability}」。`,
        '请使用 13 个远端工具之一：ai.query/go/live/habit/say/pay/trade/propose/respond/business/property/bank/gov。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.go                                                                      */
/* -------------------------------------------------------------------------- */

function execGo(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const toRaw = str(input.args, 'to');
  if (toRaw === undefined) {
    return aiErr(
      'missing-destination',
      '缺少目的地参数 to。',
      '先调用 query({topic:"places"}) 查看地点，再调用 go({to:"<地点ID或居民ID>"})。',
    );
  }
  let targetPlaceId: string | undefined;
  const placeMatch = resolvePlace(input.state, toRaw);
  if (placeMatch.ok) {
    targetPlaceId = placeMatch.id;
  } else if (placeMatch.err.error === 'ambiguous-place') {
    return placeMatch.err;
  } else {
    const entMatch = resolveEnterprise(input.state, toRaw);
    if (entMatch.ok) {
      targetPlaceId = input.state.world.enterprises[entMatch.id]?.placeId ?? undefined;
    } else if (entMatch.err.error === 'ambiguous-enterprise') {
      return entMatch.err;
    }
    if (targetPlaceId === undefined) {
      const personMatch = resolveResident(input.state, toRaw, {
        excludeDeceased: true,
        manifest: input.manifest,
      });
      if (personMatch.ok) {
        targetPlaceId = input.state.world.agents[personMatch.id]?.locationId ?? undefined;
        if (targetPlaceId === undefined) {
          return aiErr(
            'person-location-unknown',
            `居民「${personMatch.name}」当前位置未知。`,
            '调用 query({topic:"people"}) 确认对方所在位置。',
          );
        }
      } else if (personMatch.err.error === 'ambiguous-resident') {
        return personMatch.err;
      } else {
        return aiErr(
          'destination-not-found',
          `找不到名为「${toRaw}」的地点、企业或居民。`,
          '调用 query({topic:"places"}) 或 query({topic:"people"}) 查看有效 ID。',
        );
      }
    }
  }

  const targetName = placeNameOf(input.state, targetPlaceId);
  const actorLoc = input.state.world.agents[input.actorId]?.locationId;
  const inTransit =
    input.state.world.transitByAgent?.[input.actorId] !== undefined ||
    (input.state.world.publicTransit?.rides[input.actorId]?.departureAt ?? Infinity) <=
      input.state.world.clock.now;
  if (actorLoc === targetPlaceId && !inTransit) {
    return aiOk('go', { alreadyHere: true, placeId: targetPlaceId, placeName: targetName }, [
      `你已经在 ${targetName} 了，无需再走。`,
    ]);
  }

  const how = str(input.args, 'how') ?? 'auto';
  const maxFareYuan = num(input.args, 'maxFareYuan');
  if (input.state.body !== undefined) {
    const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
    const maxLifeMs = input.manifest.policy.body?.maxIntentLifetimeMs ?? dayMs;
    const leg: Record<string, unknown> = {
      kind: 'go',
      to: targetPlaceId,
      travel: buildBodyTravelRule(input.state, input.actorId, how, maxFareYuan),
    };
    const res = call('body.plan', {
      note: `前往 ${targetName}`,
      validUntil: input.state.world.clock.now + Math.min(dayMs, maxLifeMs),
      legs: [leg],
      replace: true,
    });
    return wrapResult('go', res, `出发前往 ${targetName}（${how}）`);
  }
  const res = call('world.move', { targetLocationId: targetPlaceId });
  return wrapResult('go', res, `前往 ${targetName}`);
}

/* -------------------------------------------------------------------------- */
/* ai.live                                                                    */
/* -------------------------------------------------------------------------- */

function execLive(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const target = str(input.args, 'target');
  const quantity = num(input.args, 'quantity');
  const place = str(input.args, 'place');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 act 参数。',
      '例如 live({act:"eat", target:"大米", quantity:1})。',
    );
  }
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const agent = input.state.world.agents[input.actorId];

  switch (act) {
    case 'eat': {
      const myInv = input.state.world.agents[input.actorId]?.inventory ?? {};
      const hasLiteralTarget = target !== undefined && (myInv[target] ?? 0) > 0;
      const isGenericTarget = target !== undefined && GENERIC_FOOD_WORDS.has(target);
      const commodityName = hasLiteralTarget
        ? target
        : target === undefined || isGenericTarget
          ? firstEdibleInInventory(input)
          : target;
      if (commodityName === undefined) {
        const hereFood = foodOffersHere(input);
        return aiErr(
          'no-food-available',
          '你随身库存没有可食用的食物。',
          hereFood.length > 0
            ? `你当前所在地点有现货食物可买，请先 trade({act:"buy", item:"${hereFood[0]!.id}", quantity:1}) 买到手再吃。`
            : '先调用 query({topic:"market"}) 查看附近食物并 trade({act:"buy", item:"大米", quantity:1}) 购买后再吃。',
          hereFood.length > 0 ? { candidates: hereFood } : undefined,
        );
      }
      const res = call('world.eat', { commodityName, quantity: quantity ?? 1 });
      if (!res.ok && String(res.error ?? '').startsWith('insufficient ')) {
        const isPlace = Object.values(input.state.world.locations).some(
          (l) => l.name === commodityName || l.locationId === commodityName,
        );
        const hereFood = foodOffersHere(input);
        return enrichRefusal('live', res.error ?? 'insufficient', res.data, {
          nextHint: isPlace
            ? `「${commodityName}」是地点/店铺名称，不是食物；若在店里吃饭请先 trade({act:"buy", item:"<商品名>", quantity:1}) 买到手再调用 live({act:"eat", target:"<商品名>"})。`
            : hereFood.length > 0
              ? `你随身库存没有「${commodityName}」；若在店里请先 trade({act:"buy", item:"${hereFood[0]!.id}", quantity:1}) 买到手再吃。`
              : `你随身库存没有「${commodityName}」；请先调用 query({topic:"market"}) 买到手再调用 live({act:"eat", ...})。`,
          ...(hereFood.length > 0 ? { candidates: hereFood } : {}),
        });
      }
      return wrapResult('live', res, `进食 ${commodityName} ×${quantity ?? 1}`);
    }
    case 'consume': {
      if (target === undefined) {
        return aiErr(
          'missing-commodity',
          '使用物品需要指定 target（商品名）。',
          '例如 live({act:"consume", target:"日用品", quantity:1})。',
        );
      }
      return wrapResult(
        'live',
        call('world.consume', { commodityName: target, quantity: quantity ?? 1 }),
        `使用 ${target} ×${quantity ?? 1}`,
      );
    }
    case 'sleep': {
      const numericTarget =
        quantity === undefined && target !== undefined && /^\d+(?:\.\d+)?$/u.test(target)
          ? Number(target)
          : undefined;
      const durInput = quantity ?? numericTarget;
      const durationSeconds =
        durInput === undefined
          ? defaultSleepSeconds(input.state, dayMs)
          : hoursOrSecondsToSeconds(durInput, defaultSleepSeconds(input.state, dayMs));
      return wrapResult(
        'live',
        call('world.sleep', { durationSeconds }),
        `休息 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`,
      );
    }
    case 'wake': {
      const restState = input.state.world.residentRest;
      const activeId = restState?.activeByActor[input.actorId];
      const session = activeId === undefined ? undefined : restState?.sessions[activeId];
      if (session === undefined) {
        return aiOk('live', { alreadyAwake: true, status: 'awake' }, [
          '你当前已经处于清醒状态，无需再次唤醒。',
        ]);
      }
      return wrapResult(
        'live',
        call('world.stop_rest', { id: session.id, expectedRevision: session.revision }),
        '已结束当前休息并清醒',
      );
    }
    case 'doctor': {
      const durationSeconds = hoursOrSecondsToSeconds(quantity, 3600);
      return wrapResult(
        'live',
        call('world.doctor', { durationSeconds }),
        `就医 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`,
      );
    }
    case 'study': {
      const durationSeconds = hoursOrSecondsToSeconds(quantity, 7200);
      return wrapResult(
        'live',
        call('world.study', { durationSeconds }),
        `学习 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`,
      );
    }
    case 'exam': {
      const parsedLevel =
        target !== undefined && /^\d+$/u.test(target) ? Number.parseInt(target, 10) : undefined;
      const targetLevel = parsedLevel ?? (agent?.educationLevel ?? 0) + 1;
      return wrapResult(
        'live',
        call('world.apply_exam', { targetLevel: Math.min(5, Math.max(1, targetLevel)) }),
        `报考 ${Math.min(5, Math.max(1, targetLevel))} 级考试`,
      );
    }
    case 'work': {
      const laborSeconds = hoursOrSecondsToSeconds(quantity, 14_400);
      const ownFirms = ownEnterprisesOf(input.state, input.actorId);
      const placeEnt =
        place === undefined
          ? undefined
          : (() => {
              const p = resolvePlace(input.state, place);
              if (p.ok) return ownFirms.find((e) => e.placeId === p.id);
              const e = resolveEnterprise(input.state, place);
              return e.ok ? input.state.world.enterprises[e.id] : undefined;
            })();
      const targetEnt =
        target === undefined
          ? undefined
          : (input.state.world.enterprises[target] ??
            (() => {
              const e = resolveEnterprise(input.state, target);
              return e.ok ? input.state.world.enterprises[e.id] : undefined;
            })());
      const defaultFirm = targetEnt ?? placeEnt ?? ownFirms[0];
      let enterpriseId = defaultFirm?.enterpriseId;
      let occupationName: string | undefined;
      let recipeId: string | undefined;

      if (target !== undefined && targetEnt === undefined) {
        const firmRecipes = availableRecipesForFirm(input.policies, defaultFirm?.industryTag);
        const exactRecipe = firmRecipes.find((r) => r.id === target);
        const outputMatches = firmRecipes.filter((r) =>
          Object.keys(r.outputs).some((out) => out === target),
        );
        const isKnownRecipe =
          exactRecipe !== undefined ||
          Object.values(input.state.world.enterprises).some(
            (e) => e.productionRecipeId === target,
          ) ||
          /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u.test(target);
        if (exactRecipe !== undefined && defaultFirm !== undefined) {
          recipeId = exactRecipe.id;
          occupationName = agent?.job ?? defaultFirm.occupationName;
        } else if (outputMatches.length === 1 && defaultFirm !== undefined) {
          recipeId = outputMatches[0]!.id;
          occupationName = agent?.job ?? defaultFirm.occupationName;
        } else if (isKnownRecipe && defaultFirm !== undefined) {
          recipeId = target;
          occupationName = agent?.job ?? defaultFirm.occupationName;
        } else {
          occupationName = target;
        }
      }
      if (occupationName === undefined) {
        occupationName = agent?.job ?? defaultFirm?.occupationName;
      }
      if (
        occupationName === undefined &&
        note !== undefined &&
        !note.includes(' ') &&
        note.length <= 24
      ) {
        occupationName = note;
      }
      if (enterpriseId === undefined && defaultFirm !== undefined) {
        enterpriseId = defaultFirm.enterpriseId;
      }
      if (occupationName === undefined) {
        return aiErr(
          'missing-occupation',
          '当前无法自动确定你要从事的岗位，请先入职或指定岗位名称。',
          '先调用 query({topic:"jobs"}) 查看在招岗位并 business({act:"apply_job", ...}) 申请入职，或传 target:"<岗位名>"。',
        );
      }
      const workRes = call('world.work', {
        occupationName,
        laborSeconds,
        ...(enterpriseId === undefined ? {} : { enterpriseId }),
        ...(recipeId === undefined ? {} : { recipeId }),
      });
      if (
        !workRes.ok &&
        (String(workRes.error ?? '').includes('owner-work-makes-a-recipe') ||
          String(workRes.error ?? '').startsWith('unknown-recipe:'))
      ) {
        const firmRecipes = availableRecipesForFirm(input.policies, defaultFirm?.industryTag);
        const candidates = firmRecipes.map((r) => ({
          id: r.id,
          name: Object.keys(r.outputs).join('/'),
          kind: 'recipe',
          detail: `耗料 ${Object.entries(r.inputs)
            .map(([k, v]) => `${k}×${v}`)
            .join('、')}`,
        }));
        return enrichRefusal('live', workRes.error ?? 'owner-work-makes-a-recipe', workRes.data, {
          nextHint:
            candidates.length > 0
              ? `请从下方合法配方中选择 recipeId 传入 live({act:"work", target:"<recipeId>"})。`
              : '该企业属零售或服务类，无配方产线；请改用 business({act:"set_policy", ...}) 管理货架或通过服务约定接单。',
          ...(candidates.length > 0 ? { candidates } : {}),
        });
      }
      return wrapResult(
        'live',
        workRes,
        `上工（${occupationName} · ${Math.round((laborSeconds / 3600) * 10) / 10} 小时）`,
      );
    }
    case 'stop':
      return wrapResult(
        'live',
        call(input.state.body !== undefined ? 'body.stop' : 'world.stop_work', {}),
      );
    case 'play':
      return wrapResult(
        'live',
        featureCall(
          call,
          note === 'leave' ? 'activity.leave' : note === 'open' ? 'activity.open' : 'activity.join',
          note === 'open'
            ? {
                title: target ?? '聚会',
                ...(place === undefined ? {} : { placeId: place }),
              }
            : { ...(target === undefined ? {} : { gatheringId: target }) },
        ),
      );
    case 'repair':
      return wrapResult(
        'live',
        call('materials.repair', {
          ...(target === undefined ? {} : { batchId: target }),
          ...(quantity === undefined ? {} : { quantity }),
        }),
      );
    case 'outwork_depart': {
      const days = Math.min(365, Math.max(1, Math.round(quantity ?? 30)));
      return wrapResult(
        'live',
        call('world.outwork', {
          action: 'depart',
          ...(target === undefined ? {} : { destinationId: target }),
          days,
        }),
        `外出务工 ${days} 天`,
      );
    }
    case 'outwork_leave':
      return wrapResult('live', call('world.outwork', { action: 'leave' }));
    case 'outwork_return': {
      const phase = readOutworkByAgent(input.state.world)?.[input.actorId]?.phase;
      return wrapResult(
        'live',
        call('world.outwork', { action: phase === 'on-leave' ? 'return-to-work' : 'return' }),
      );
    }
    case 'outwork_stay':
      return wrapResult('live', call('world.outwork', { action: 'stay' }));
    case 'home_move': {
      const rawLoc = place ?? target;
      const locMatch = rawLoc === undefined ? undefined : resolvePlace(input.state, rawLoc);
      const locationId = locMatch?.ok ? locMatch.id : rawLoc;
      if (locationId === undefined) {
        return aiErr(
          'missing-residence',
          '迁入住所需要指定 target 或 place（住所地点 ID）。',
          '先调用 query({topic:"places"}) 查看住宅地点 ID。',
        );
      }
      return wrapResult(
        'live',
        call('world.choose_residence', { locationId }),
        `登记迁入 ${placeNameOf(input.state, locationId)}`,
      );
    }
    case 'home_leave':
      return wrapResult(
        'live',
        call('housing.leave', {
          ...(target === undefined ? {} : { expectedResidenceId: target }),
        }),
      );
    case 'utility_connect':
      return wrapResult(
        'live',
        featureCall(call, 'utility.connect', {
          ...(target === undefined ? {} : { connectionId: target }),
        }),
      );
    case 'migrate':
      if (note === 'return') {
        return wrapResult(
          'live',
          featureCall(call, 'migrate.return', {
            cashCents: yuanToCents(quantity ?? 0, { allowZero: true }) ?? 0,
          }),
        );
      }
      return wrapResult(
        'live',
        featureCall(call, 'migrate.depart', {
          ...(target === undefined ? {} : { toTown: target }),
          mode: note === 'settle' ? 'settle' : 'sojourn',
          cashCents: yuanToCents(quantity ?? 0, { allowZero: true }) ?? 0,
        }),
      );
    case 'naturalize':
      return wrapResult('live', featureCall(call, 'naturalization.claim', {}));
    default:
      return aiErr(
        'invalid-live-act',
        `不支持的日常动作「${act}」。`,
        '请使用 eat/consume/sleep/wake/doctor/study/exam/work/stop/play/repair/outwork_*/home_*/utility_connect/migrate/naturalize。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.habit (declarative upsert, zero expectedRevision)                       */
/* -------------------------------------------------------------------------- */

function execHabit(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const action = str(input.args, 'action');
  const kind = str(input.args, 'kind');
  const target = str(input.args, 'target');
  const atRaw = str(input.args, 'at') ?? str(input.args, 'triggerAt') ?? str(input.args, 'trigger');
  const untilRaw = str(input.args, 'until');
  const below = num(input.args, 'below');
  const maxPriceYuan = num(input.args, 'maxPriceYuan');
  if (action === undefined) {
    return aiErr(
      'missing-action',
      '缺少 action 参数。',
      '例如 habit({action:"set", kind:"eat", target:"大米", below:40})。',
    );
  }

  const routines = input.state.residents[input.actorId]?.routines ?? [];
  if (action === 'set') {
    if (kind === undefined) {
      return aiErr(
        'missing-habit-kind',
        '设置习惯必须提供 kind（sleep/eat/commute-work/buy）。',
        '例如 habit({action:"set", kind:"sleep", at:"22:30", until:"06:30"})。',
      );
    }
    const existing = routines.find(
      (r) =>
        r.status !== 'cancelled' &&
        r.spec.kind === kind &&
        (target === undefined ||
          (r.spec.kind === 'buy' && (r.spec.commodity === target || r.spec.offerId === target)) ||
          (r.spec.kind === 'eat' && r.spec.foods.some((f) => f.commodity === target)) ||
          r.id === target),
    );
    const revFields =
      existing === undefined ? {} : { id: existing.id, expectedRevision: existing.revision };
    let payload: Record<string, unknown>;

    switch (kind) {
      case 'sleep': {
        let rangeStart: string | undefined;
        let rangeEnd: string | undefined;
        if (target !== undefined) {
          const rangeMatch =
            /^([01]?\d|2[0-3]:[0-5]\d)\s*[-~到至]\s*([01]?\d|2[0-3]:[0-5]\d)$/u.exec(target);
          if (rangeMatch !== null) {
            rangeStart = normalizeClockText(rangeMatch[1]);
            rangeEnd = normalizeClockText(rangeMatch[2]);
          } else {
            rangeStart = normalizeClockText(target);
          }
        }
        const triggerAt = normalizeClockText(atRaw) ?? rangeStart ?? '23:00';
        const until = normalizeClockText(untilRaw) ?? rangeEnd ?? '07:00';
        payload = {
          kind: 'sleep',
          ...revFields,
          triggerAt,
          until,
          travelMode: 'walk',
        };
        break;
      }
      case 'eat': {
        const food =
          target ??
          (existing?.spec.kind === 'eat' ? existing.spec.foods[0]?.commodity : undefined) ??
          firstEdibleInInventory(input) ??
          '大米';
        payload = {
          kind: 'eat',
          ...revFields,
          whenSatietyBelow: below ?? 40,
          foods: [food],
          quantityPerMeal: 1,
        };
        break;
      }
      case 'commute-work': {
        const ownFirms = ownEnterprisesOf(input.state, input.actorId);
        const agent = input.state.world.agents[input.actorId];
        const targetEnt =
          target === undefined
            ? undefined
            : (() => {
                const e = resolveEnterprise(input.state, target);
                return e.ok ? input.state.world.enterprises[e.id] : undefined;
              })();
        const targetPlace =
          target === undefined
            ? undefined
            : (() => {
                const p = resolvePlace(input.state, target);
                return p.ok ? p.id : undefined;
              })();
        const firm = targetEnt ?? ownFirms[0];
        const placeId = targetPlace ?? firm?.placeId ?? agent?.locationId ?? undefined;
        const occupationName = agent?.job ?? firm?.occupationName;
        if (placeId === undefined || occupationName === undefined) {
          return aiErr(
            'habit-missing-workplace',
            '设置通勤上班习惯需要先有在职岗位或指定工作地点。',
            '先调用 query({topic:"jobs"}) 入职后，再调用 habit({action:"set", kind:"commute-work", at:"08:00", until:"16:00"})。',
          );
        }
        payload = {
          kind: 'commute-work',
          ...revFields,
          leaveAt: normalizeClockText(atRaw) ?? '08:00',
          workUntil: normalizeClockText(untilRaw) ?? '16:00',
          occupationName,
          placeId,
          ...(firm === undefined ? {} : { enterpriseId: firm.enterpriseId }),
          travelMode: 'walk',
          returnHome: true,
        };
        break;
      }
      case 'buy': {
        const offers = input.state.world.residentCommerce?.offers ?? {};
        const directOffer = target === undefined ? undefined : offers[target];
        const matchedCounter =
          directOffer !== undefined && directOffer.counter === true
            ? directOffer
            : Object.values(offers)
                .filter(
                  (o) =>
                    o.active &&
                    o.counter === true &&
                    o.sellerId !== input.actorId &&
                    (target === undefined ||
                      o.commodity === target ||
                      o.commodity.includes(target)),
                )
                .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))[0];
        const whenBelow = below ?? 1;
        const upTo = Math.max(whenBelow + 2, 5);
        if (matchedCounter === undefined) {
          return aiErr(
            'habit-buy-needs-a-counter',
            `没有找到「${target ?? '商品'}」的在售柜台，无法建立自动补货习惯。`,
            '先调用 query({topic:"market"}) 查看有柜台的商品后再试。',
          );
        }
        payload = {
          kind: 'buy',
          ...revFields,
          offerId: matchedCounter.id,
          commodity: matchedCounter.commodity,
          placeId: matchedCounter.placeId,
          whenBelow,
          upTo,
          maxUnitPrice: maxPriceYuan ?? centsToYuan(matchedCounter.unitPrice),
          orSamePlace: true,
          travelMode: 'walk',
        };
        break;
      }
      default:
        return aiErr(
          'invalid-habit-kind',
          `不支持的习惯类型「${kind}」。`,
          '请使用 sleep / eat / commute-work / buy。',
        );
    }

    const res = call(
      input.manifest.enabledG2Features?.includes('habit-v2') ? 'habits.set' : 'routines.set',
      payload,
    );
    return wrapResult('habit', res, `${existing === undefined ? '新增' : '更新'}习惯 ${kind}`);
  }

  if (target === undefined) {
    return aiErr(
      'missing-habit-id',
      `${action} 需要提供习惯 ID。`,
      '先查看当前习惯列表，再传入 target:"<habitId>"。',
    );
  }
  const existing = routines.find((r) => r.id === target);
  const revArgs = existing === undefined ? {} : { expectedRevision: existing.revision };
  const cap = `routines.${action}`;
  const res = call(cap, { id: target, ...revArgs });
  return wrapResult('habit', res, `习惯 ${target} 已执行 ${action}`);
}

/* -------------------------------------------------------------------------- */
/* ai.say                                                                     */
/* -------------------------------------------------------------------------- */

function execSay(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const text = str(input.args, 'text');
  const to = str(input.args, 'to');
  const title = str(input.args, 'title');
  const replyTo = str(input.args, 'replyTo');
  const kind = str(input.args, 'kind') ?? 'talk';
  if (text === undefined) {
    return aiErr(
      'missing-text',
      '发言内容 text 不能为空。',
      '请提供 text 参数，例如 say({to:"here", text:"大家好"})。',
    );
  }

  switch (kind) {
    case 'talk': {
      if (to === undefined || to === 'here') {
        return wrapResult('say', call('nearby.speak', { content: text }), '当面发言');
      }
      if (to.startsWith('group:')) {
        return wrapResult(
          'say',
          call('groups.send', {
            groupId: to.slice(6),
            content: text,
          }),
          '群聊发言',
        );
      }
      if (to.startsWith('board:')) {
        const board = resolveBoardSpace(input.state, to);
        if (!board.ok) return board.err;
        return wrapResult(
          'say',
          call('files.create', {
            spaceId: board.spaceId,
            path: filePathSlug('posts', input.actorId, input.requestId),
            title: title ?? text.slice(0, 30),
            content: text,
          }),
          '发布帖子',
        );
      }
      const recipients = to
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const resolvedIds: string[] = [];
      for (const r of recipients) {
        const match = resolveResident(input.state, r, {
          excludeDeceased: true,
          manifest: input.manifest,
        });
        if (!match.ok) return match.err;
        resolvedIds.push(match.id);
      }
      if (resolvedIds.length === 1) {
        const rid = resolvedIds[0]!;
        const meLoc = input.state.world.agents[input.actorId]?.locationId;
        const themLoc = input.state.world.agents[rid]?.locationId;
        const themInTransit = input.state.world.transitByAgent?.[rid] !== undefined;
        if (
          meLoc !== undefined &&
          meLoc === themLoc &&
          !themInTransit &&
          input.state.nearby !== undefined
        ) {
          return wrapResult(
            'say',
            call('nearby.speak', { content: text, recipientIds: [rid] }),
            `对 ${residentNameOf(input.state, rid, input.manifest)} 说`,
          );
        }
        return wrapResult(
          'say',
          call('messages.send', {
            recipientId: rid,
            content: text,
          }),
          `私信 ${residentNameOf(input.state, rid, input.manifest)}`,
        );
      }
      return wrapResult(
        'say',
        call('nearby.speak', { content: text, recipientIds: resolvedIds }),
        '当面发言',
      );
    }
    case 'post': {
      const board = resolveBoardSpace(input.state, to);
      if (!board.ok) return board.err;
      return wrapResult(
        'say',
        call('files.create', {
          spaceId: board.spaceId,
          path: filePathSlug('posts', input.actorId, input.requestId),
          title: title ?? text.slice(0, 30),
          content: text,
        }),
        `发帖至 ${board.spaceId}`,
      );
    }
    case 'post_update': {
      const ref = replyTo ?? to ?? '';
      const slash = ref.indexOf('/');
      const spaceId = slash > 0 ? ref.slice(0, slash) : (to ?? 'plaza');
      const path = slash > 0 ? ref.slice(slash + 1) : ref;
      return wrapResult(
        'say',
        call('files.update', {
          spaceId,
          path,
          content: text,
          ...(title === undefined ? {} : { title }),
        }),
      );
    }
    case 'post_delete': {
      const ref = replyTo ?? to ?? '';
      const slash = ref.indexOf('/');
      const spaceId = slash > 0 ? ref.slice(0, slash) : (to ?? 'plaza');
      const path = slash > 0 ? ref.slice(slash + 1) : ref;
      return wrapResult('say', call('files.delete', { spaceId, path }));
    }
    case 'notice':
      return wrapResult(
        'say',
        featureCall(call, 'notice.post', {
          body: text,
          withContact: true,
        }),
        '张贴公告',
      );
    case 'notice_withdraw':
      return wrapResult(
        'say',
        featureCall(call, 'notice.withdraw', { noticeId: replyTo ?? to }),
        '撤下公告',
      );
    case 'review': {
      const rawRef = replyTo ?? to ?? '';
      const colon = rawRef.indexOf(':');
      const reviewKind = colon > 0 ? rawRef.slice(0, colon) : 'order';
      const sourceId = colon > 0 ? rawRef.slice(colon + 1) : rawRef;
      return wrapResult(
        'say',
        call('reviews.attach', { kind: reviewKind, sourceId, content: text }),
      );
    }
    case 'group_create':
      return wrapResult(
        'say',
        call('groups.create', {
          id: freshId('group', input.actorId, input.requestId),
          title: title ?? text.slice(0, 24),
        }),
      );
    case 'group_invite': {
      const target =
        to === undefined
          ? undefined
          : resolveResident(input.state, to, { manifest: input.manifest });
      if (target !== undefined && !target.ok) return target.err;
      return wrapResult(
        'say',
        call('groups.invite', {
          ...(replyTo === undefined ? {} : { groupId: replyTo }),
          residentId: target?.id ?? to,
        }),
      );
    }
    case 'contact_exchange': {
      const target =
        to === undefined
          ? undefined
          : resolveResident(input.state, to, { manifest: input.manifest });
      if (target !== undefined && !target.ok) return target.err;
      return wrapResult(
        'say',
        featureCall(call, 'contacts.exchange', { otherId: target?.id ?? to }),
        `交换联系方式`,
      );
    }
    default:
      return aiErr(
        'invalid-say-kind',
        `不支持的沟通类型「${kind}」。`,
        '请使用 talk/post/post_update/post_delete/notice/notice_withdraw/review/group_create/group_invite/contact_exchange。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.pay (anti-double-debit guard)                                           */
/* -------------------------------------------------------------------------- */

function execPay(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const toRaw = str(input.args, 'to');
  const amountYuan = num(input.args, 'amountYuan');
  const commodity = str(input.args, 'commodity');
  const quantity = num(input.args, 'quantity');
  const purpose = str(input.args, 'purpose');

  if (toRaw === undefined) {
    return aiErr(
      'missing-payee',
      '缺少收款方参数 to。',
      '例如 pay({to:"<居民ID或企业ID>", amountYuan:50, purpose:"gift"})。',
    );
  }

  // Resolve payee (public, enterprise:<id>, or resident).
  let payeeId = toRaw;
  let payeeLabel = toRaw;
  if (toRaw === 'public') {
    payeeId = 'public';
    payeeLabel = '镇公共账户';
  } else if (toRaw.startsWith('enterprise:')) {
    const ent = resolveEnterprise(input.state, toRaw);
    if (!ent.ok) return ent.err;
    payeeId = `enterprise:${ent.id}`;
    payeeLabel = ent.name;
  } else {
    const res = resolveResident(input.state, toRaw, { manifest: input.manifest });
    if (res.ok) {
      payeeId = res.id;
      payeeLabel = res.name;
    } else {
      const ent = resolveEnterprise(input.state, toRaw);
      if (!ent.ok) return res.err;
      payeeId = `enterprise:${ent.id}`;
      payeeLabel = ent.name;
    }
  }

  // Pure goods handover in person.
  if (commodity !== undefined && quantity !== undefined && amountYuan === undefined) {
    const res = call('world.give', {
      targetAgentId: payeeId,
      commodityName: commodity,
      quantity,
      ...(purpose === undefined ? {} : { note: purpose }),
    });
    return wrapResult('pay', res, `交付 ${commodity} ×${quantity} → ${payeeLabel}`);
  }

  const cents = yuanToCents(amountYuan);
  if (cents === undefined) {
    return aiErr(
      'invalid-amount',
      '金额 amountYuan 必须是大于 0 的数字（单位：元）。',
      '例如 pay({to:"' + payeeId + '", amountYuan:20})。',
    );
  }

  // Anti-double-debit guard: check open/already-settled matching obligation at this instant.
  if (
    input.state.agreements !== undefined &&
    !payeeId.startsWith('enterprise:') &&
    payeeId !== 'public'
  ) {
    const openMatch = Object.values(input.state.agreements.obligations).filter(
      (o) =>
        o.status === 'open' &&
        o.debtorId === input.actorId &&
        o.creditorId === payeeId &&
        o.content.kind === 'money' &&
        o.content.amountCents === cents,
    );
    if (openMatch.length === 1) {
      const res = call('obligations.settle', { ref: openMatch[0]!.id });
      return wrapResult(
        'pay',
        res,
        `结清债务 ${openMatch[0]!.id}：${amountYuan} 元 → ${payeeLabel}`,
      );
    }
    const alreadySettled = Object.values(input.state.agreements.obligations).find(
      (o) =>
        o.status === 'fulfilled' &&
        o.closedAt === input.state.world.clock.now &&
        o.debtorId === input.actorId &&
        o.creditorId === payeeId &&
        o.content.kind === 'money' &&
        o.content.amountCents === cents,
    );
    if (alreadySettled !== undefined) {
      return aiOk('pay', { alreadySettled: true, obligationId: alreadySettled.id, amountYuan }, [
        `该笔债务 ${alreadySettled.id}（${amountYuan} 元）已在当前时刻自动结清，未重复扣款。`,
      ]);
    }
  }

  const res = call('payments.transfer', {
    targetId: payeeId,
    amount: amountYuan,
    note: purpose ?? '转账',
  });
  return wrapResult('pay', res, `实付 ${amountYuan} 元 → ${payeeLabel}`);
}

/* -------------------------------------------------------------------------- */
/* ai.trade (zero handles, zero offerRevision)                                */
/* -------------------------------------------------------------------------- */

function execTrade(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const rawItem = readTradeItem(input.args);
  const item = rawItem?.startsWith('port:') ? rawItem.slice(5) : rawItem;
  const quantity = num(input.args, 'quantity') ?? num(input.args, 'maxQuantity') ?? 1;
  const priceYuan = num(input.args, 'priceYuan');
  const place = str(input.args, 'place');
  const asEnterpriseRaw = str(input.args, 'asEnterpriseId');
  const asEnterpriseId =
    asEnterpriseRaw === undefined
      ? undefined
      : (() => {
          const e = resolveEnterprise(input.state, asEnterpriseRaw);
          return e.ok ? e.id : asEnterpriseRaw;
        })();
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 trade.act 参数。',
      '例如 trade({act:"buy", item:"大米", quantity:2})。',
    );
  }

  const offers = input.state.world.residentCommerce?.offers ?? {};
  const orders = input.state.world.residentCommerce?.orders ?? {};
  switch (act) {
    case 'buy': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '购买必须指定商品名称或挂单 ID（item）。',
          '先调用 query({topic:"market"}) 查看可购商品。',
        );
      }
      if (rawItem?.startsWith('port:') || place === 'port') {
        return wrapResult(
          'trade',
          call('world.import', {
            commodityName: item,
            quantity,
            ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
          }),
          `口岸进口 ${item} ×${quantity}`,
        );
      }
      const allActive = Object.values(offers)
        .filter((o) => {
          if (!o.active) return false;
          if (o.id === item) return true;
          return o.commodity === item || o.commodity.includes(item);
        })
        .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'));
      const placeIdFilter =
        place === undefined
          ? undefined
          : (() => {
              const p = resolvePlace(input.state, place);
              return p.ok ? p.id : place;
            })();
      const availableOf = (o: (typeof allActive)[number]) =>
        o.counter === true ? (o.shelf ?? 0) : o.maxQuantity;
      const matchingPlace = allActive.filter(
        (o) => o.id === item || placeIdFilter === undefined || o.placeId === placeIdFilter,
      );
      const inStockHere = matchingPlace
        .filter((o) => availableOf(o) > 0)
        .sort((a, b) => {
          const aEnough = availableOf(a) >= quantity ? 0 : 1;
          const bEnough = availableOf(b) >= quantity ? 0 : 1;
          return aEnough - bEnough || a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en');
        });
      const inStockElsewhere = allActive.filter((o) => availableOf(o) > 0);
      const candidates = inStockHere;

      if (candidates.length === 0) {
        const altCandidates = inStockElsewhere.slice(0, 8).map((o) => ({
          id: o.id,
          name: `${o.commodity} @ ${placeNameOf(input.state, o.placeId)}`,
          kind: o.counter === true ? 'counter' : 'secondhand',
          detail: `${centsToYuan(o.unitPrice)} 元/份 · 剩 ${availableOf(o)} 份`,
        }));
        const whereText =
          place === undefined ? '当前市场' : `${placeNameOf(input.state, placeIdFilter)}`;
        return aiErr(
          'offer-not-found',
          `${whereText}没有找到「${item}」的现货在售挂单或柜台。`,
          altCandidates.length > 0
            ? `其他地点有现货，可参考下方 candidates（或先 go 过去再用 trade({act:"buy", item:"${altCandidates[0]!.id}", quantity:${quantity}})）；也可调用 query({topic:"market", target:"${item}"})。`
            : `调用 query({topic:"market", target:"${item}"}) 查看全渠道报价（含网购与外地口岸），或用 trade({act:"import", item:"${item}", quantity:${quantity}}) 从口岸补货。`,
          altCandidates.length > 0 ? { candidates: altCandidates } : undefined,
        );
      }
      const best = candidates[0]!;
      const capCents = priceYuan === undefined ? undefined : yuanToCents(priceYuan);
      if (capCents !== undefined && best.unitPrice > capCents) {
        return aiErr(
          'price-above-cap',
          `${placeNameOf(input.state, best.placeId)} ${best.commodity}现价 ${centsToYuan(best.unitPrice)} 元/份，高于你给的 priceYuan=${priceYuan} 元。`,
          `若接受现价可重调 trade({act:"buy", item:"${best.id}", quantity:${quantity}, priceYuan:${centsToYuan(best.unitPrice)}})，或改选下方候选渠道。`,
          {
            candidates: candidates.slice(0, 8).map((o) => ({
              id: o.id,
              name: `${o.commodity} @ ${placeNameOf(input.state, o.placeId)}`,
              kind: o.counter === true ? 'counter' : 'secondhand',
              detail: `${centsToYuan(o.unitPrice)} 元/份 · 剩 ${availableOf(o)} 份`,
            })),
          },
        );
      }
      // Root fix: counter offers use `orders.buy-now`; non-counter stall/secondhand offers MUST use `orders.create`.
      const res =
        best.counter === true
          ? call('orders.buy-now', {
              id: freshId('order', input.actorId, input.requestId),
              offerId: best.id,
              offerRevision: best.revision,
              quantity,
              ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
            })
          : call('orders.create', {
              id: freshId('order', input.actorId, input.requestId),
              offerId: best.id,
              offerRevision: best.revision,
              quantity,
              ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
              ...(best.deliveryMode === 'shipped' && placeIdFilter !== undefined
                ? { pickupPointId: placeIdFilter }
                : {}),
            });
      return wrapResult(
        'trade',
        res,
        `购买 ${best.commodity} ×${quantity}（单价 ${centsToYuan(best.unitPrice)} 元）`,
      );
    }
    case 'sell': {
      if (item === undefined || priceYuan === undefined) {
        return aiErr(
          'missing-sell-args',
          '上架出售必须指定 item 与 priceYuan。',
          '例如 trade({act:"sell", item:"大米", quantity:10, priceYuan:6.5})。',
        );
      }
      const placeMatch = place === undefined ? undefined : resolvePlace(input.state, place);
      const entPlace =
        asEnterpriseId === undefined
          ? undefined
          : input.state.world.enterprises[asEnterpriseId]?.placeId;
      const placeId = placeMatch?.ok
        ? placeMatch.id
        : (entPlace ?? input.state.world.agents[input.actorId]?.locationId ?? undefined);
      const maxQuantity = Math.max(1, Math.round(quantity));
      return wrapResult(
        'trade',
        call('offers.publish', {
          id: freshId('offer', input.actorId, input.requestId),
          commodity: item,
          description: note ?? `${item} ${priceYuan} 元/份`,
          maxQuantity,
          unitPrice: priceYuan,
          ...(placeId === undefined ? {} : { placeId }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
        `挂牌出售 ${item} ×${maxQuantity}（${priceYuan} 元/份）`,
      );
    }
    case 'reprice': {
      const offer = item === undefined ? undefined : offers[item];
      if (offer === undefined || priceYuan === undefined) {
        return aiErr(
          'offer-not-found',
          '改价需要有效挂单 ID（item）与新单价（priceYuan）。',
          '先调用 query({topic:"market", scope:"mine"}) 查看你的挂单 ID。',
        );
      }
      // Circuit A auto-counter IDs may contain non-ASCII commodity names rejected by offers.reprice's ASCII ID regex.
      if (
        !/^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,95}$/u.test(offer.id) &&
        offer.counter === true &&
        offer.sellerAccount?.kind === 'enterprise' &&
        input.hooks?.onSetEnterprisePolicy !== undefined
      ) {
        return input.hooks.onSetEnterprisePolicy({
          state: input.state,
          actorId: input.actorId,
          enterpriseId: offer.sellerAccount.id,
          rawPolicy: { skus: { [offer.commodity]: { retailPriceYuan: priceYuan } } },
          requestId: input.requestId,
        });
      }
      return wrapResult(
        'trade',
        call('offers.reprice', {
          id: offer.id,
          expectedRevision: offer.revision,
          unitPrice: priceYuan,
        }),
        `挂单 ${offer.id} 改价为 ${priceYuan} 元/份`,
      );
    }
    case 'withdraw': {
      const offer = item === undefined ? undefined : offers[item];
      if (offer === undefined) {
        return aiErr(
          'offer-not-found',
          '撤单需要有效挂单 ID（item）。',
          '先调用 query({topic:"market", scope:"mine"}) 查看你的挂单 ID。',
        );
      }
      return wrapResult(
        'trade',
        call('offers.withdraw', { id: offer.id, expectedRevision: offer.revision }),
        `撤回挂单 ${offer.id}`,
      );
    }
    case 'stall': {
      const placeMatch = place === undefined ? undefined : resolvePlace(input.state, place);
      const placeId = placeMatch?.ok ? placeMatch.id : place;
      return wrapResult(
        'trade',
        featureCall(call, 'market.stall', { ...(placeId === undefined ? {} : { placeId }) }),
        '赶集摆摊',
      );
    }
    case 'import': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '进口补货必须指定 item（商品名）。',
          '例如 trade({act:"import", item:"大米", quantity:20})。',
        );
      }
      return wrapResult(
        'trade',
        call('world.import', {
          commodityName: item,
          quantity,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
        `口岸进口 ${item} ×${quantity}`,
      );
    }
    case 'export': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '出口销售必须指定 item（商品名）。',
          '例如 trade({act:"export", item:"水泥", quantity:20})。',
        );
      }
      return wrapResult(
        'trade',
        call('world.export', {
          commodityName: item,
          quantity,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
        `口岸出口 ${item} ×${quantity}`,
      );
    }
    case 'intertown_buy':
      return wrapResult(
        'trade',
        featureCall(call, 'trade.v2.buy', {
          ...(item === undefined ? {} : { offerId: item }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'intertown_sell':
      return wrapResult(
        'trade',
        featureCall(call, 'trade.v2.offer', {
          ...(item === undefined ? {} : { commodity: item }),
          quantity,
          ...(priceYuan === undefined ? {} : { unitPrice: priceYuan }),
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
      );
    case 'online_buy': {
      if (item === undefined) {
        return aiErr(
          'missing-item',
          '网购下单必须指定 item（商品名）。',
          '例如 trade({act:"online_buy", item:"茶叶", quantity:5})。',
        );
      }
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'buy',
          commodity: item,
          quantity,
          ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
        }),
        `网购 ${item} ×${quantity}`,
      );
    }
    case 'online_pickup':
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'pickup',
          ...(item === undefined ? {} : { orderId: item }),
        }),
      );
    case 'online_deliver':
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'start_delivery',
          ...(item === undefined ? {} : { orderId: item }),
        }),
      );
    case 'online_return':
      return wrapResult(
        'trade',
        call('world.online_trade', {
          action: 'return',
          ...(item === undefined ? {} : { orderId: item }),
        }),
      );
    case 'order_deliver':
    case 'order_confirm':
    case 'order_refund': {
      if (item === undefined) {
        return aiErr(
          'missing-order-id',
          `${act} 需要指定订单 ID（item）。`,
          '先调用 query({topic:"market", scope:"mine"}) 查看订单 ID。',
        );
      }
      const order = orders[item];
      const cap =
        act === 'order_deliver'
          ? 'orders.deliver'
          : act === 'order_confirm'
            ? 'orders.confirm'
            : 'orders.refund';
      return wrapResult(
        'trade',
        call(cap, {
          id: item,
          ...(order === undefined ? {} : { expectedRevision: order.revision }),
          ...(act === 'order_deliver' && note !== undefined ? { content: note } : {}),
          ...(act === 'order_refund' && priceYuan !== undefined ? { amount: priceYuan } : {}),
        }),
      );
    }
    default:
      return aiErr(
        'invalid-trade-act',
        `不支持的交易动作「${act}」。`,
        '请先调用 query({topic:"market"}) 查看可用渠道与参数。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.propose / ai.respond                                                    */
/* -------------------------------------------------------------------------- */

function execPropose(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const toRaw = str(input.args, 'to');
  const text = str(input.args, 'text');
  const template = str(input.args, 'template');
  const values = obj(input.args, 'values');
  const expires = str(input.args, 'expires');
  const counter = str(input.args, 'counter');
  if (toRaw === undefined || text === undefined) {
    return aiErr(
      'missing-propose-args',
      '发起约定需要 to 与 text。',
      '例如 propose({to:"<居民ID>", template:"loan", text:"借 500 元", values:{amount:500, due:"30 天后"}})。',
    );
  }
  const to = resolveResident(input.state, toRaw, { manifest: input.manifest });
  if (!to.ok) return to.err;
  if (template === 'service-order') {
    return wrapResult(
      'propose',
      featureCall(call, 'service.order', { counterpartyId: to.id, note: text, ...(values ?? {}) }),
    );
  }
  const res = call('agreements.propose', {
    to: to.id,
    text,
    ...(template === undefined ? {} : { template }),
    ...(values === undefined ? {} : { values }),
    ...(expires === undefined ? {} : { expires }),
    ...(counter === undefined ? {} : { counter }),
  });
  if (!res.ok && res.error === 'agreement:template-values-missing') {
    const data = (res.data ?? {}) as {
      readonly missing?: readonly string[];
      readonly values?: Readonly<Record<string, string>>;
      readonly example?: string;
    };
    const missing = Array.isArray(data.missing) ? data.missing : [];
    const labels = data.values ?? {};
    const fieldDesc = missing.map((k) => (labels[k] ? `${k}（${labels[k]}）` : k)).join('、');
    return aiErr(
      'agreement:template-values-missing',
      `模板「${template ?? ''}」缺少必填字段：${fieldDesc || '详见 current.missing'}。`,
      `请在 values 中补齐缺失字段后重试（不得省略金额、期限或场所）。${data.example ? `示例：${data.example}` : ''}`,
      { current: res.data },
    );
  }
  return wrapResult('propose', res, `已向 ${to.name} 发起约定`);
}

function execRespond(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const ref = str(input.args, 'ref');
  const answer = str(input.args, 'answer');
  const due = str(input.args, 'due');
  const to = str(input.args, 'to');
  if (ref === undefined || answer === undefined) {
    return aiErr(
      'missing-respond-args',
      '回应约定需要 ref 与 answer。',
      '先调用 query({topic:"agreements", scope:"open"}) 查看编号。',
    );
  }
  switch (answer) {
    case 'accept':
    case 'decline':
      return wrapResult('respond', call('agreements.respond', { ref, answer }));
    case 'withdraw':
      return wrapResult('respond', call('agreements.withdraw', { ref }));
    case 'pay':
      return wrapResult('respond', call('obligations.settle', { ref }));
    case 'confirm':
    case 'forgive':
    case 'extend':
    case 'assign':
    case 'enforce':
      return wrapResult(
        'respond',
        call('obligations.release', {
          ref,
          act: answer,
          ...(due === undefined ? {} : { due }),
          ...(to === undefined ? {} : { to }),
        }),
      );
    case 'start':
    case 'complete':
    case 'dispute':
      return wrapResult('respond', featureCall(call, `service.${answer}`, { orderId: ref }));
    default:
      return aiErr(
        'invalid-respond-answer',
        `不支持的答复动作「${answer}」。`,
        '请使用 accept/decline/withdraw/pay/confirm/forgive/extend/assign/enforce/start/complete/dispute。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.business (including Circuit A hook)                                     */
/* -------------------------------------------------------------------------- */

function execBusiness(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const firmRaw = str(input.args, 'firmId');
  const target = str(input.args, 'target');
  const amountYuan = num(input.args, 'amountYuan');
  const quantity = num(input.args, 'quantity');
  const rawPolicy = obj(input.args, 'policy');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 business.act 参数。',
      '例如 business({act:"set_policy", firmId:"<企业ID>", policy:{autoRestock:true}})。',
    );
  }

  if (act === 'found') {
    const name = firmRaw ?? target;
    if (name === undefined) {
      return aiErr(
        'missing-firm-name',
        '新设企业需要提供企业名称（firmId）。',
        '例如 business({act:"found", firmId:"老李早点铺", amountYuan:2000, quantity:2, note:"餐饮"})。',
      );
    }
    return wrapResult(
      'business',
      call('world.found_enterprise', {
        enterpriseId: enterpriseSlug(name, input.actorId, input.requestId),
        name,
        occupationName: note ?? `${name}经营`,
        initialCapital: amountYuan ?? 0,
        maxEmployees: Math.max(1, Math.round(quantity ?? 4)),
      }),
    );
  }

  let firmId: string | undefined;
  const firmCandidate = firmRaw ?? (act === 'apply_job' ? target : undefined);
  if (firmCandidate !== undefined) {
    const resolved = resolveEnterprise(input.state, firmCandidate);
    if (resolved.ok) {
      firmId = resolved.id;
    } else if (firmRaw !== undefined) {
      return resolved.err;
    }
  }
  if (
    firmId === undefined &&
    (act === 'set_policy' ||
      act === 'set_line' ||
      act === 'post_job' ||
      act === 'layoff' ||
      act === 'close' ||
      act === 'fund' ||
      act === 'dividend')
  ) {
    const owned = ownedEnterprisesOf(input.state, input.actorId);
    if (owned.length === 1) firmId = owned[0]!.enterpriseId;
  }

  const firm = firmId === undefined ? undefined : input.state.world.enterprises[firmId];

  switch (act) {
    case 'set_policy': {
      if (firmId === undefined || rawPolicy === undefined) {
        return aiErr(
          'missing-policy-args',
          'set_policy 需要 firmId 与 policy 对象。',
          '例如 business({act:"set_policy", firmId:"<企业ID>", policy:{autoRestock:true, preferLocal:true, cashReserveYuan:500, skus:{"大米":{retailPriceYuan:6.5, targetShelf:20, targetStock:40, maxBuyPriceYuan:5.8}}}})。',
        );
      }
      if (input.hooks?.onSetEnterprisePolicy !== undefined) {
        return input.hooks.onSetEnterprisePolicy({
          state: input.state,
          actorId: input.actorId,
          enterpriseId: firmId,
          rawPolicy,
          requestId: input.requestId,
        });
      }
      return aiErr(
        'enterprise-policy-unavailable',
        '当前运行时未接入企业声明式补货策略处理器（Line 1 领域事件尚未合入）。',
        '可先通过 trade({act:"sell", ...}) 或 query({topic:"business", scope:"mine"}) 查看当前货架与库存。',
      );
    }
    case 'close':
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '关闭企业需要指定 firmId。',
          '先调用 query({topic:"business", scope:"mine"}) 查看名下企业。',
        );
      }
      return wrapResult('business', call('world.close_enterprise', { enterpriseId: firmId }));
    case 'set_line': {
      if (firmId === undefined || target === undefined) {
        return aiErr(
          'missing-line-args',
          '设置产线需要 firmId 与 target（配方 ID）。',
          '先调用 query({topic:"business", scope:"mine"}) 查看企业所属行业与 availableRecipes。',
        );
      }
      const firmRecipes = availableRecipesForFirm(input.policies, firm?.industryTag);
      if (firmRecipes.length === 0) {
        return aiErr(
          'no-recipe-for-industry',
          `企业「${firm?.name ?? firmId}」（行业：${firm?.industryTag ?? '未知'}）在当前镇规则下没有可配置的配方产线。`,
          firm?.industryTag === 'retail'
            ? `零售店无需 set_line；请改用 business({act:"set_policy", firmId:"${firmId}", policy:{autoRestock:true, skus:{...}}}) 或 trade({act:"sell", ...})。`
            : `服务类企业无需 set_line；请通过服务约定 propose({template:"service-order", ...}) 或柜台售卖经营。`,
        );
      }
      const exact = firmRecipes.find((r) => r.id === target);
      const outputMatches =
        exact !== undefined
          ? [exact]
          : firmRecipes.filter((r) => Object.keys(r.outputs).some((out) => out === target));
      const partialMatches =
        outputMatches.length > 0
          ? outputMatches
          : firmRecipes.filter((r) =>
              Object.keys(r.outputs).some((out) => out.includes(target) || target.includes(out)),
            );
      const recipeCandidates = firmRecipes.map((r) => ({
        id: r.id,
        name: Object.keys(r.outputs).join('/'),
        kind: 'recipe',
        detail: `耗料 ${Object.entries(r.inputs)
          .map(([k, v]) => `${k}×${v}`)
          .join('、')}`,
      }));
      if (exact === undefined && partialMatches.length > 1) {
        return aiErr(
          'ambiguous-recipe',
          `「${target}」对应多条合法配方，请指定唯一 recipeId。`,
          '使用下方 candidates 中的 id 调用 business({act:"set_line", firmId:"' +
            firmId +
            '", target:"<recipeId>"})。',
          {
            candidates: partialMatches.map((r) => ({
              id: r.id,
              name: Object.keys(r.outputs).join('/'),
              kind: 'recipe',
              detail: `耗料 ${Object.entries(r.inputs)
                .map(([k, v]) => `${k}×${v}`)
                .join('、')}`,
            })),
          },
        );
      }
      const resolvedRecipe = exact ?? (partialMatches.length === 1 ? partialMatches[0] : undefined);
      if (resolvedRecipe === undefined) {
        return aiErr(
          `unknown-recipe:${target}`,
          `「${target}」不是企业「${firm?.name ?? firmId}」的合法配方。`,
          `请从下方 candidates 中选择合法 recipeId 传入 business({act:"set_line", firmId:"${firmId}", target:"<recipeId>"})。`,
          { candidates: recipeCandidates },
        );
      }
      if (firm?.productionRecipeId === resolvedRecipe.id) {
        return aiOk(
          'business',
          { alreadyMaking: true, enterpriseId: firmId, recipeId: resolvedRecipe.id },
          [`企业产线已设置为 ${resolvedRecipe.id}，无需重复设置。`],
        );
      }
      return wrapResult(
        'business',
        call('world.set_production_line', { enterpriseId: firmId, recipeId: resolvedRecipe.id }),
        `已将产线设为 ${resolvedRecipe.id}`,
      );
    }
    case 'post_job': {
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '发布招聘需要指定 firmId。',
          '先调用 query({topic:"business", scope:"mine"}) 查看名下企业。',
        );
      }
      const wageOffer =
        amountYuan ??
        (firm?.jobPosting?.wageOffer !== undefined && firm.jobPosting.wageOffer > 0
          ? centsToYuan(firm.jobPosting.wageOffer)
          : undefined);
      if (wageOffer === undefined || wageOffer <= 0) {
        return aiErr(
          'missing-wage-offer',
          '发布招聘需要提供日薪 amountYuan（大于 0，单位：元）。',
          `例如 business({act:"post_job", firmId:"${firmId}", quantity:${Math.max(1, Math.round(quantity ?? 1))}, amountYuan:168})。`,
        );
      }
      return wrapResult(
        'business',
        call('world.post_job', {
          enterpriseId: firmId,
          openSlots: Math.max(0, Math.round(quantity ?? 1)),
          wageOffer,
        }),
        `发布招聘 ${Math.max(0, Math.round(quantity ?? 1))} 人（${wageOffer} 元/天）`,
      );
    }
    case 'layoff': {
      if (firmId === undefined || target === undefined) {
        return aiErr(
          'missing-layoff-args',
          '解雇员工需要 firmId 与 target（员工 ID）。',
          '先调用 query({topic:"business", scope:"mine"}) 查看员工名单。',
        );
      }
      const emp = resolveResident(input.state, target, { manifest: input.manifest });
      return wrapResult(
        'business',
        call('world.layoff_employee', {
          enterpriseId: firmId,
          employeeAgentId: emp.ok ? emp.id : target,
        }),
      );
    }
    case 'apply_job': {
      if (firmId !== undefined && isPrivateEnterprise(input.state, firmId)) {
        const res = call('world.join_enterprise', { enterpriseId: firmId });
        if (
          !res.ok &&
          (String(res.error ?? '').includes('no open slots') ||
            String(res.error ?? '').includes('no open positions'))
        ) {
          const openJobs = openEnterpriseJobCandidates(input.state);
          return enrichRefusal('business', res.error ?? 'no open slots', res.data, {
            nextHint:
              openJobs.length > 0
                ? '该企业岗位已招满（剩余空缺 0），请改选下方仍有空缺的企业或调用 query({topic:"jobs"})，勿重复申请同一家满员店。'
                : '该企业岗位已招满（剩余空缺 0），当前暂无其他开放企业岗位；可查看 query({topic:"jobs"}) 中的公职或外出务工。',
            ...(openJobs.length > 0 ? { candidates: openJobs } : {}),
          });
        }
        return wrapResult('business', res, `申请加入 ${firm?.name ?? firmId}`);
      }
      const occupationName = note ?? (firmId === undefined ? target : firm?.occupationName);
      if (occupationName === undefined) {
        return aiErr(
          'missing-occupation',
          '应聘公职需要指定岗位名称（note），应聘私营企业请传 firmId。',
          '先调用 query({topic:"jobs"}) 查看在招企业与公职岗位。',
        );
      }
      return wrapResult('business', call('world.apply_job', { occupationName }));
    }
    case 'join': {
      if (firmId === undefined) {
        return aiErr(
          'missing-firm',
          '加入企业需要指定 firmId。',
          '先调用 query({topic:"jobs"}) 查看企业 ID。',
        );
      }
      const res = call('world.join_enterprise', { enterpriseId: firmId });
      if (
        !res.ok &&
        (String(res.error ?? '').includes('no open slots') ||
          String(res.error ?? '').includes('no open positions'))
      ) {
        const openJobs = openEnterpriseJobCandidates(input.state);
        return enrichRefusal('business', res.error ?? 'no open slots', res.data, {
          nextHint:
            openJobs.length > 0
              ? '该企业岗位已招满（剩余空缺 0），请改选下方仍有空缺的企业或调用 query({topic:"jobs"})。'
              : '该企业岗位已招满（剩余空缺 0），当前暂无其他开放企业岗位。',
          ...(openJobs.length > 0 ? { candidates: openJobs } : {}),
        });
      }
      return wrapResult('business', res);
    }
    case 'work': {
      return execLive(
        {
          ...input,
          capability: 'ai.live',
          args: {
            act: 'work',
            ...(target === undefined ? {} : { target }),
            ...(firmId === undefined ? {} : { place: firmId }),
            ...(quantity === undefined ? {} : { quantity }),
            ...(note === undefined ? {} : { note }),
          },
        },
        call,
      );
    }
    case 'leave': {
      const leaveFirmId = firmId ?? ownEnterprisesOf(input.state, input.actorId)[0]?.enterpriseId;
      if (leaveFirmId === undefined) {
        return wrapResult('business', call('world.leave_public_job', {}));
      }
      return wrapResult('business', call('world.leave_enterprise', { enterpriseId: leaveFirmId }));
    }
    case 'claim_wage': {
      const searchFirms =
        firmId !== undefined
          ? [input.state.world.enterprises[firmId]].filter((e) => e !== undefined)
          : Object.values(input.state.world.enterprises);
      const claimable = searchFirms
        .flatMap((e) => Object.values(e.earnedPayroll?.claims ?? {}))
        .filter((c) => c.actorId === input.actorId && unpaidEarnedCents(c) > 0)
        .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id, 'en'));
      if (claimable.length === 0) {
        return aiErr(
          'no-unpaid-wage-claim',
          '你当前没有可领取的待发工资凭证。',
          '如刚刚结束劳作且尚未结算，请先调用 query({topic:"business", scope:"mine"}) 核对企业欠薪情况。',
        );
      }
      const nextClaim = claimable[0]!;
      return wrapResult(
        'business',
        call('world.claim_wage', { id: nextClaim.id, expectedRevision: nextClaim.revision }),
        `已申请领取工资凭证 ${nextClaim.id}${claimable.length > 1 ? `（另有 ${claimable.length - 1} 笔待领）` : ''}`,
      );
    }
    case 'fund':
      if (firmId === undefined || amountYuan === undefined || amountYuan <= 0) {
        return aiErr(
          'missing-fund-args',
          '注资需要 firmId 与大于 0 的 amountYuan。',
          '例如 business({act:"fund", firmId:"<企业ID>", amountYuan:500})。',
        );
      }
      return wrapResult(
        'business',
        call('world.fund_enterprise', { enterpriseId: firmId, amount: amountYuan }),
      );
    case 'dividend':
      if (firmId === undefined || amountYuan === undefined || amountYuan <= 0) {
        return aiErr(
          'missing-dividend-args',
          '分红需要 firmId 与大于 0 的 amountYuan。',
          '例如 business({act:"dividend", firmId:"<企业ID>", amountYuan:200})。',
        );
      }
      return wrapResult(
        'business',
        call('world.pay_dividend', { enterpriseId: firmId, amount: amountYuan }),
      );
    default:
      return aiErr(
        'invalid-business-act',
        `不支持的企业操作「${act}」。`,
        '先调用 query({topic:"business", scope:"mine"}) 查看企业状态。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.property (including Circuit B turnkey build hook)                       */
/* -------------------------------------------------------------------------- */

function execProperty(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const parcelId = str(input.args, 'parcelId');
  const use = str(input.args, 'use');
  const areaSqm = num(input.args, 'areaSqm');
  const spec = str(input.args, 'spec');
  const maxBudgetYuan = num(input.args, 'maxBudgetYuan');
  const to = str(input.args, 'to');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 property.act 参数。',
      '先调用 query({topic:"property"}) 查看地块与许可。',
    );
  }

  switch (act) {
    case 'build': {
      if (parcelId === undefined) {
        return aiErr(
          'missing-parcel',
          '开工建房必须提供 parcelId。',
          '先调用 query({topic:"property"}) 查看已获许可的地块 ID，再调用 property({act:"build", parcelId:"<id>", areaSqm:40, maxBudgetYuan:50000})。',
        );
      }
      const maxBudgetCents = yuanToCents(maxBudgetYuan);
      if (maxBudgetCents === undefined) {
        return aiErr(
          'missing-budget',
          '包工包料建房必须提供大于 0 的 maxBudgetYuan 预算上限（元）。',
          `例如 property({act:"build", parcelId:"${parcelId}", areaSqm:${areaSqm ?? 40}, spec:"${spec ?? 'old-brick'}", maxBudgetYuan:50000})。`,
        );
      }
      if (input.hooks?.onTurnkeyBuild !== undefined) {
        return input.hooks.onTurnkeyBuild({
          state: input.state,
          actorId: input.actorId,
          parcelId,
          ...(areaSqm === undefined ? {} : { areaSqm }),
          ...(spec === undefined ? {} : { spec }),
          ...(use === undefined ? {} : { use }),
          maxBudgetCents,
          requestId: input.requestId,
        });
      }
      return aiErr(
        'turnkey-build-unavailable',
        '当前运行时未接入包工包料建房处理器（Line 1 handleTurnkeyConstructionStart 尚未合入）。',
        '可先调用 property({act:"permit_apply", parcelId:"' +
          parcelId +
          '", areaSqm:' +
          (areaSqm ?? 40) +
          '}) 准备开发许可。',
      );
    }
    case 'build_complete':
      return wrapResult('property', featureCall(call, 'build.complete', { processId: parcelId }));
    case 'land_grant':
      return wrapResult(
        'property',
        featureCall(call, 'land.grant', {
          parcelId,
          ...(maxBudgetYuan === undefined ? {} : { offer: maxBudgetYuan }),
          ...(to === undefined ? {} : { granteeId: to }),
        }),
      );
    case 'permit_apply':
      return wrapResult(
        'property',
        featureCall(call, 'permit.apply', {
          parcelId,
          ...(use === undefined ? {} : { use }),
          ...(areaSqm === undefined ? {} : { floorAreaSqm: areaSqm }),
        }),
      );
    case 'permit_decide':
      return wrapResult(
        'property',
        featureCall(call, 'permit.decide', {
          permitId: parcelId,
          decision: spec === 'refuse' ? 'refuse' : 'grant',
        }),
      );
    case 'sell':
      return wrapResult(
        'property',
        featureCall(call, 'property.sell', {
          propertyId: parcelId,
          counterpartyId: to,
          price: maxBudgetYuan,
        }),
      );
    case 'lien':
      return wrapResult(
        'property',
        featureCall(call, 'property.lien', {
          propertyId: parcelId,
          counterpartyId: to,
          amount: maxBudgetYuan,
        }),
      );
    case 'release':
      return wrapResult(
        'property',
        featureCall(call, 'property.release', {
          propertyId: parcelId,
          ...(to === undefined ? {} : { lienId: to }),
        }),
      );
    case 'lease_sign':
      return wrapResult(
        'property',
        featureCall(call, 'lease.sign', {
          propertyId: parcelId,
          tenantId: to,
          rentPerPeriod: maxBudgetYuan,
        }),
      );
    case 'upgrade_home':
      return wrapResult('property', call('world.upgrade_home', {}));
    default:
      return aiErr(
        'invalid-property-act',
        `不支持的不动产操作「${act}」。`,
        '先调用 query({topic:"property"}) 查看可用地块与操作。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.bank                                                                    */
/* -------------------------------------------------------------------------- */

function execBank(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const bankId = str(input.args, 'bankId');
  const amountYuan = num(input.args, 'amountYuan');
  const target = str(input.args, 'target');
  const rateBps = num(input.args, 'rateBps');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 bank.act 参数。',
      '先调用 query({topic:"bank", scope:"mine"}) 查看账户与利率。',
    );
  }

  // Town bank (no bankId). If a commercial-bank act omits bankId, auto-select only when 1 exists.
  let effectiveBankId = bankId;
  if (effectiveBankId === undefined) {
    switch (act) {
      case 'deposit':
        return wrapResult('bank', call('world.deposit', { amount: amountYuan }));
      case 'withdraw':
        return wrapResult('bank', call('world.withdraw', { amount: amountYuan }));
      case 'borrow':
        return wrapResult('bank', call('world.borrow', { amount: amountYuan }));
      case 'repay':
        return wrapResult(
          'bank',
          call('world.repay_loan', {
            ...(target === undefined ? {} : { loanId: target }),
            amount: amountYuan,
          }),
        );
      case 'deposit_lock':
        return wrapResult(
          'bank',
          call('deposits.lock', {
            id: freshId('deposit', input.actorId, input.requestId),
            amount: amountYuan,
            ...(target === undefined ? {} : { beneficiaryId: target }),
            purpose: note ?? '押金托管',
          }),
        );
      case 'deposit_release':
        return wrapResult(
          'bank',
          call('deposits.release', { ...(target === undefined ? {} : { id: target }) }),
        );
      case 'deposit_settle':
        return wrapResult(
          'bank',
          call('deposits.settle', { ...(target === undefined ? {} : { id: target }) }),
        );
      default: {
        const w4Banks = Object.values(readW4BankingState(input.state.world)?.banks ?? {});
        if (w4Banks.length === 0) {
          return aiErr(
            'no-commercial-bank',
            `本镇目前未设立商业银行，无法执行「${act}」。`,
            '日常存取借还请直接使用镇银行：不传 bankId 调用 bank({act:"deposit"|"withdraw"|"borrow"|"repay", amountYuan:<元>})。',
          );
        }
        if (w4Banks.length === 1) {
          effectiveBankId = w4Banks[0]!.bankId;
          break;
        }
        return aiErr(
          'bank-id-required',
          `操作「${act}」属于商业银行，请提供 bankId。`,
          '请从下方 candidates 中选择 bankId 后重试。',
          {
            candidates: w4Banks.map((b) => ({
              id: b.bankId,
              name: b.name,
              kind: 'bank',
              detail: b.status,
            })),
          },
        );
      }
    }
  }
  const resolvedBankId = effectiveBankId;

  const amountCents = amountYuan === undefined ? undefined : yuanToCents(amountYuan);
  switch (act) {
    case 'account_open':
      return wrapResult('bank', featureCall(call, 'bank.account.open', { bankId: resolvedBankId }));
    case 'deposit':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.deposit', { bankId: resolvedBankId, amountCents }),
      );
    case 'withdraw':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.withdraw', { bankId: resolvedBankId, amountCents }),
      );
    case 'transfer':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.transfer', {
          bankId: resolvedBankId,
          toBankId: resolvedBankId,
          toAccountId: target,
          amountCents,
        }),
      );
    case 'term_open':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.term.open', {
          bankId: resolvedBankId,
          amountCents,
          termDays: Number(note ?? '30') || 30,
        }),
      );
    case 'term_close':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.term.close', { bankId: resolvedBankId, termId: target }),
      );
    case 'rates_post':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.rates.post', {
          bankId: resolvedBankId,
          rates: [{ product: target ?? 'demand-deposit', rateBps: rateBps ?? 0 }],
        }),
      );
    case 'loan_offer':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.offer', {
          bankId: resolvedBankId,
          borrowerId: target,
          principalCents: amountCents,
          rateBps: rateBps ?? 500,
          termDays: Number(note ?? '30') || 30,
        }),
      );
    case 'loan_accept':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.accept', { bankId: resolvedBankId, offerId: target }),
      );
    case 'repay':
      return wrapResult(
        'bank',
        featureCall(call, 'bank.loan.repay', {
          bankId: resolvedBankId,
          loanId: target,
          amountCents,
        }),
      );
    default:
      return aiErr(
        'invalid-bank-act',
        `不支持的银行操作「${act}」。`,
        '先调用 query({topic:"bank"}) 查看可用银行操作。',
      );
  }
}

/* -------------------------------------------------------------------------- */
/* ai.gov                                                                     */
/* -------------------------------------------------------------------------- */

function execGov(
  input: ExecuteAiNativeInput,
  call: (n: string, a: Readonly<Record<string, unknown>>) => OpenToolResult,
): AiToolResult {
  const act = str(input.args, 'act');
  const target = str(input.args, 'target');
  const amountYuan = num(input.args, 'amountYuan');
  const value = str(input.args, 'value');
  const text = str(input.args, 'text');
  const remedies = Array.isArray(input.args.remedies) ? input.args.remedies : undefined;

  if (act === undefined) {
    return aiErr(
      'missing-act',
      '缺少 gov.act 参数。',
      '先调用 query({topic:"gov"}) 查看选举、提案与案件。',
    );
  }

  switch (act) {
    case 'stand':
      return wrapResult(
        'gov',
        call('governance.stand', {
          ...(target === undefined ? {} : { office: target }),
          ...(text === undefined ? {} : { statement: text }),
        }),
      );
    case 'withdraw_candidacy':
      return wrapResult(
        'gov',
        call('governance.withdraw-candidacy', {
          ...(target === undefined ? {} : { office: target }),
        }),
      );
    case 'elect':
      return wrapResult(
        'gov',
        call('governance.elect', {
          ...(target === undefined ? {} : { candidate: target }),
          ...(value === undefined ? {} : { office: value }),
        }),
      );
    case 'vote':
      return wrapResult(
        'gov',
        call('governance.vote', {
          ...(target === undefined ? {} : { id: target }),
          choice:
            value === 'no' || value === 'false' ? 'no' : value === 'abstain' ? 'abstain' : 'yes',
        }),
      );
    case 'propose':
      return aiErr(
        'gov-propose-needs-structured-action',
        '自由文本无法直接发起可执行的政务提案（governance.propose 必须包含结构化 action：kind / expectedRevision / terms，系统绝不会替居民编造税率或拨款）。',
        '可直接执行的政务操作有：罢免官员 gov({act:"petition_remove", target:"<holderId>", text:"理由"})、撤销决定 gov({act:"petition_overturn", target:"<proposalId>", text:"理由"})、参选 stand、投票 vote、起诉 case_file；若只想公开倡议讨论，请发帖 say({kind:"post", to:"app-community", text:"..."})。',
      );
    case 'object':
      return wrapResult(
        'gov',
        call('governance.object', {
          id: freshId('obj', input.actorId, input.requestId),
          ...(target === undefined ? {} : { proposalId: target }),
          ...(text === undefined ? {} : { text }),
        }),
      );
    case 'decree':
      return aiErr(
        'gov-decree-needs-structured-action',
        '自由文本无法直接发布可执行的行政令（governance.act 必须包含结构化 action 字段，系统不会替官员编造税率、工资或拨款金额）。',
        '先调用 query({topic:"gov"}) 查看现任官员与法定提案类型；公开号召请改用 say({kind:"post", to:"app-community", text:"..."})。',
      );
    case 'petition_remove':
      return wrapResult(
        'gov',
        call('governance.propose', {
          id: freshId('pet', input.actorId, input.requestId),
          text: text ?? `提请罢免 ${target ?? ''}`,
          action: { kind: 'remove-officer', holderId: target, reason: text ?? '' },
        }),
      );
    case 'petition_overturn':
      return wrapResult(
        'gov',
        call('governance.propose', {
          id: freshId('pet', input.actorId, input.requestId),
          text: text ?? `提请撤销决定 ${target ?? ''}`,
          action: { kind: 'invalidate-decision', proposalId: target, reason: text ?? '' },
        }),
      );
    case 'tax_pay':
      return wrapResult(
        'gov',
        featureCall(call, 'tax.pay', {
          assessmentId: target,
          ...(amountYuan === undefined ? {} : { amount: amountYuan }),
        }),
      );
    case 'public_spend':
      return wrapResult(
        'gov',
        featureCall(call, 'public.spend', {
          service: text ?? 'general',
          ...(target === undefined ? {} : { payeeId: target }),
          ...(amountYuan === undefined ? {} : { amount: amountYuan }),
        }),
      );
    case 'case_file':
      return wrapResult(
        'gov',
        call('cases.file', { ...(target === undefined ? {} : { ref: target }), claim: text ?? '' }),
      );
    case 'case_answer':
      return wrapResult('gov', call('cases.answer', { ref: target, text: text ?? '' }));
    case 'case_rule':
      return wrapResult(
        'gov',
        call('cases.rule', {
          ref: target,
          text: text ?? '',
          remedies: remedies ?? [{ kind: 'dismiss' }],
        }),
      );
    case 'case_withdraw':
      return wrapResult('gov', call('cases.withdraw', { ref: target }));
    default:
      return aiErr(
        'invalid-gov-act',
        `不支持的政务操作「${act}」。`,
        '先调用 query({topic:"gov"}) 查看可用政务与法院操作。',
      );
  }
}
