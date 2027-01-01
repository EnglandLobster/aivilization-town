/**
 * The answer of a town tool (`AiToolOk` | `AiToolErr`), and how an executor finds the resident,
 * firm or place a model named.
 */
import type { OpenToolResult } from '@aivilization/agent-runtime';
import {
  refusalCodeOf,
  type RefusalCatalog,
  type RefusalCode,
  type RefusalReason,
} from '@aivilization/sim-core';
import { enterpriseRoleLabel } from '@aivilization/enterprise';
import { civTownText, isAgentOnOutwork, livesInTown } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { residentIdentity } from '../residentIdentity';
import { timeText } from '../units/humanUnits';
import { explainRefusal } from './refusals';

export type AiCandidate = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly detail?: string;
};

export type AiToolOk<T = unknown> = {
  readonly ok: true;
  readonly data: T;
  readonly effects?: readonly string[];
};

export type AiToolErr = {
  readonly ok: false;
  readonly error: string;
  readonly message: string;
  readonly next: string;
  readonly candidates?: readonly AiCandidate[];
  readonly current?: unknown;
  /** The town's own reason when nobody has words for it: for the record, never shown to a resident. */
  readonly cause?: string;
};

export type AiToolResult<T = unknown> = AiToolOk<T> | AiToolErr;

export const DAY_MS_DEFAULT = 86_400_000;

/** Build a successful tool answer. */
export function aiOk<T>(data: T, effects: readonly string[] = []): AiToolOk<T> {
  return effects.length > 0 ? { ok: true, data, effects } : { ok: true, data };
}

/** Build a failed tool answer with an actionable `next` example. */
export function aiErr(
  error: string,
  message: string,
  next: string,
  extra?: {
    readonly candidates?: readonly AiCandidate[];
    readonly current?: unknown;
  },
): AiToolErr {
  return {
    ok: false,
    error,
    message,
    next,
    ...(extra?.candidates !== undefined && extra.candidates.length > 0
      ? { candidates: extra.candidates }
      : {}),
    ...(extra?.current !== undefined ? { current: extra.current } : {}),
  };
}

/** Convert integer cents to a compact finite Yuan number (at most 2 decimals). */
export function centsToYuan(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

/** Convert a Yuan number (or numeric string) to integer cents; rejects invalid or negative values. */
export function yuanToCents(
  value: unknown,
  options?: { readonly allowZero?: boolean },
): number | undefined {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim().replace(/[¥￥,元块]/gu, ''))
        : Number.NaN;
  if (!Number.isFinite(num)) return undefined;
  const allowZero = options?.allowZero === true;
  if (allowZero ? num < 0 : num <= 0) return undefined;
  const cents = Math.round(num * 100);
  if (!Number.isSafeInteger(cents)) return undefined;
  if (Math.abs(cents - num * 100) > 1e-4) return undefined;
  return cents;
}

/** Day length in simulated milliseconds from world/policies. */
export function dayLengthOfState(state: OpenSocietyState, fallback = DAY_MS_DEFAULT): number {
  const now = state.world.clock;
  const candidate = (now as { readonly dayLengthMs?: number }).dayLengthMs;
  return typeof candidate === 'number' && candidate > 0 ? candidate : fallback;
}

/** Format a simulated timestamp as `"第 N 天 HH:MM"`. */
export function formatTownTime(atMs: number, dayLengthMs = DAY_MS_DEFAULT): string {
  return timeText(atMs, dayLengthMs);
}

/** The name a resident goes by. */
export function residentNameOf(
  state: OpenSocietyState,
  residentId: string,
  manifest: OpenSocietyManifest,
): string {
  return residentIdentity(state, manifest, residentId)?.displayName ?? residentId;
}

/** Normalize a place name safely. */
export function placeNameOf(state: OpenSocietyState, placeId: string | undefined): string {
  if (placeId === undefined || placeId === '') return '未知地点';
  return state.world.locations[placeId]?.name ?? placeId;
}

function isResidentInTransitNow(state: OpenSocietyState, residentId: string): boolean {
  const now = state.world.clock.now;
  const journey = state.world.transitByAgent?.[residentId];
  if (journey !== undefined && journey.arrivesAt > now) return true;
  const intent = state.residents[residentId]?.body?.intent;
  if (
    intent !== undefined &&
    intent.status === 'active' &&
    // Whoever waits for the bus to another town stands at the station.
    intent.legs[intent.leg]?.kind !== 'board' &&
    (intent.stage === 'leaving' ||
      intent.stage === 'walking' ||
      intent.stage === 'waiting-transit' ||
      intent.stage === 'riding')
  ) {
    return true;
  }
  return false;
}

function isResidentColocatedWith(
  state: OpenSocietyState,
  callerId: string,
  targetId: string,
): boolean {
  if (callerId === targetId) return false;
  const callerLoc = state.world.agents[callerId]?.locationId;
  const targetLoc = state.world.agents[targetId]?.locationId;
  if (callerLoc === undefined || callerLoc === null || callerLoc !== targetLoc) return false;
  if (isResidentInTransitNow(state, callerId) || isResidentInTransitNow(state, targetId)) {
    return false;
  }
  if (isAgentOnOutwork(state.world, callerId) || isAgentOnOutwork(state.world, targetId)) {
    return false;
  }
  return true;
}

function residentRoleDetail(state: OpenSocietyState, agentId: string): string | undefined {
  const firms = Object.values(state.world.enterprises)
    .filter(
      (e) =>
        e.status === 'active' &&
        (String(e.ownerAgentId) === agentId ||
          e.employeeAgentIds.some((id) => String(id) === agentId)),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  if (firms.length > 0) {
    const firm = firms[0]!;
    const role = enterpriseRoleLabel(firm, agentId, state.world.agents[agentId]?.job);
    return `${firm.name}的${role}`;
  }
  return state.world.agents[agentId]?.job ?? undefined;
}

function residentCandidateDetail(
  state: OpenSocietyState,
  agent: OpenSocietyState['world']['agents'][string],
  callerId: string | undefined,
): string {
  const placeName = placeNameOf(state, agent.locationId ?? undefined);
  const placeLabel =
    callerId !== undefined && isResidentColocatedWith(state, callerId, agent.agentId)
      ? `同在${placeName}`
      : placeName;
  const role = residentRoleDetail(state, agent.agentId);
  return [placeLabel, role].filter(Boolean).join(' · ');
}

/** Resolve a resident by exact ID, display name, or unambiguous substring. */
export function resolveResident(
  state: OpenSocietyState,
  rawRef: string,
  options: {
    readonly excludeGone?: boolean;
    /** With `excludeGone`: also whoever lives in another town (a letter or money reaches them). */
    readonly elsewhereToo?: boolean;
    readonly manifest: OpenSocietyManifest;
    readonly preferColocatedFor?: string;
  },
):
  | {
      readonly ok: true;
      readonly id: string;
      readonly name: string;
      readonly disambiguatedColocated?: boolean;
    }
  | { readonly ok: false; readonly err: AiToolErr } {
  const ref = rawRef.trim();
  if (ref === '') {
    return {
      ok: false,
      err: aiErr(
        'missing-resident',
        '缺少目标居民 ID 或姓名。',
        '先调用 query_table(topic="people") 查看居民列表，再传入真实 ID 或姓名。',
      ),
    };
  }
  const agents = state.world.agents;
  // Said as the town writes people: 「name（id）」.
  const introduced = /[（(]([^（）()]+)[）)]$/u.exec(ref)?.[1];
  const normalized =
    introduced !== undefined && agents[introduced] !== undefined
      ? introduced
      : ref.startsWith('agent:')
        ? ref.slice('agent:'.length)
        : ref;
  const callerId = options.preferColocatedFor;
  const alive = (id: string) =>
    options.excludeGone !== true ||
    state.residents[id]?.gone === undefined ||
    (options.elsewhereToo === true && livesInTown(state.world, id) !== undefined);

  const named = Object.keys(agents).filter(
    (id) => id === normalized || residentNameOf(state, id, options.manifest) === normalized,
  );
  const away = named.find((id) => livesInTown(state.world, id) !== undefined);
  if (away !== undefined && !named.some(alive))
    return {
      ok: false,
      err: aiErr(
        'person-lives-elsewhere',
        `${residentNameOf(state, away, options.manifest)}（${away}）住在${civTownText(state.world, livesInTown(state.world, away)!)}，不在本镇。`,
        `写信用 talk(to_person="${away}", text="<要说的话>")，汇钱用 transfer_pay(to_account="${away}", amount_yuan=<元>)。`,
      ),
    };
  if (agents[normalized] !== undefined && alive(normalized)) {
    return { ok: true, id: normalized, name: residentNameOf(state, normalized, options.manifest) };
  }
  const exact = Object.values(agents)
    .filter(
      (a) =>
        alive(a.agentId) &&
        (residentNameOf(state, a.agentId, options.manifest) === normalized ||
          a.agentId === normalized),
    )
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'));
  if (exact.length === 1) {
    return {
      ok: true,
      id: exact[0]!.agentId,
      name: residentNameOf(state, exact[0]!.agentId, options.manifest),
    };
  }
  if (exact.length > 1) {
    if (callerId !== undefined) {
      const colocated = exact.filter((a) => isResidentColocatedWith(state, callerId, a.agentId));
      if (colocated.length === 1) {
        return {
          ok: true,
          id: colocated[0]!.agentId,
          name: residentNameOf(state, colocated[0]!.agentId, options.manifest),
          disambiguatedColocated: true,
        };
      }
    }
    return {
      ok: false,
      err: aiErr(
        'ambiguous-resident',
        `有 ${exact.length} 位居民都叫「${normalized}」，请改传唯一 ID。`,
        `使用下方 candidates 中的 id 重试。`,
        {
          candidates: exact.map((a) => ({
            id: a.agentId,
            name: residentNameOf(state, a.agentId, options.manifest),
            kind: 'resident',
            detail: residentCandidateDetail(state, a, callerId),
          })),
        },
      ),
    };
  }
  const partial = Object.values(agents)
    .filter(
      (a) =>
        alive(a.agentId) &&
        (isPartOf(normalized, residentNameOf(state, a.agentId, options.manifest)) ||
          isPartOf(normalized, a.agentId)),
    )
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'));
  if (partial.length === 1) {
    return {
      ok: true,
      id: partial[0]!.agentId,
      name: residentNameOf(state, partial[0]!.agentId, options.manifest),
    };
  }
  if (partial.length > 1 && callerId !== undefined) {
    const colocated = partial.filter((a) => isResidentColocatedWith(state, callerId, a.agentId));
    if (colocated.length === 1) {
      return {
        ok: true,
        id: colocated[0]!.agentId,
        name: residentNameOf(state, colocated[0]!.agentId, options.manifest),
        disambiguatedColocated: true,
      };
    }
  }
  return {
    ok: false,
    err: aiErr(
      partial.length > 1 ? 'ambiguous-resident' : 'resident-not-found',
      partial.length > 1
        ? `「${normalized}」匹配到多位居民，请改传唯一 ID。`
        : `找不到名为「${normalized}」的居民。`,
      '调用 query_table(topic="people") 获取准确居民 ID 后重试。',
      partial.length > 1
        ? {
            candidates: partial.map((a) => ({
              id: a.agentId,
              name: residentNameOf(state, a.agentId, options.manifest),
              kind: 'resident',
              detail: residentCandidateDetail(state, a, callerId),
            })),
          }
        : undefined,
    ),
  };
}

/** Resolve an enterprise by exact ID, `enterprise:<id>`, name, or unambiguous substring. */
export function resolveEnterprise(
  state: OpenSocietyState,
  rawRef: string,
):
  | { readonly ok: true; readonly id: string; readonly name: string }
  | { readonly ok: false; readonly err: AiToolErr } {
  const ref = rawRef.trim();
  const normalized = ref.startsWith('enterprise:') ? ref.slice('enterprise:'.length) : ref;
  const enterprises = state.world.enterprises;
  const enterprise = enterprises[normalized];
  if (enterprise !== undefined) {
    return { ok: true, id: normalized, name: enterprise.name };
  }
  // A closed firm is reached only by its own ID.
  const open = Object.values(enterprises).filter((e) => e.status === 'active');
  const exact = open
    .filter((e) => e.name === normalized)
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  if (exact.length === 1) {
    return { ok: true, id: exact[0]!.enterpriseId, name: exact[0]!.name };
  }
  if (exact.length > 1) {
    return {
      ok: false,
      err: aiErr(
        'ambiguous-enterprise',
        `有 ${exact.length} 家企业同名「${normalized}」，请改传企业 ID。`,
        '使用下方 candidates 中的 id 重试。',
        {
          candidates: exact.map((e) => ({
            id: e.enterpriseId,
            name: e.name,
            kind: 'enterprise',
            detail: e.placeId === undefined ? '没有铺面' : placeNameOf(state, e.placeId),
          })),
        },
      ),
    };
  }
  const partial = open
    .filter((e) => isPartOf(normalized, e.name) || isPartOf(normalized, e.enterpriseId))
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  if (partial.length === 1) {
    return { ok: true, id: partial[0]!.enterpriseId, name: partial[0]!.name };
  }
  return {
    ok: false,
    err: aiErr(
      partial.length > 1 ? 'ambiguous-enterprise' : 'enterprise-not-found',
      partial.length > 1
        ? `「${normalized}」匹配到多家企业，请改传唯一企业 ID。`
        : `找不到企业「${normalized}」。`,
      '调用 query_table(topic="business") 查看全部企业 ID。',
      partial.length > 1
        ? {
            candidates: partial.map((e) => ({
              id: e.enterpriseId,
              name: e.name,
              kind: 'enterprise',
              detail: e.placeId === undefined ? '没有铺面' : placeNameOf(state, e.placeId),
            })),
          }
        : undefined,
    ),
  };
}

/** Whether a name or an ID holds what was written; half a number in it is another number. */
function isPartOf(written: string, whole: string): boolean {
  const [part, all] = [written.toLowerCase(), whole.toLowerCase()];
  const isCut = (one: string, other: string) => /\d$/u.test(one) && /^\d/u.test(other);
  for (let at = all.indexOf(part); at >= 0; at = all.indexOf(part, at + 1)) {
    const end = at + part.length;
    if (!isCut(all.slice(0, at), part) && !isCut(part, all.slice(end))) return true;
    if (part === '') break;
  }
  return false;
}

/** Resolve a place by exact ID, name, or unambiguous substring. */
export function resolvePlace(
  state: OpenSocietyState,
  rawRef: string,
):
  | { readonly ok: true; readonly id: string; readonly name: string }
  | { readonly ok: false; readonly err: AiToolErr } {
  const ref = rawRef.trim();
  const locations = state.world.locations;
  const location = locations[ref];
  if (location !== undefined) {
    return { ok: true, id: ref, name: location.name };
  }
  const exact = Object.values(locations)
    .filter((l) => l.name === ref)
    .sort((a, b) => a.locationId.localeCompare(b.locationId, 'en'));
  if (exact.length === 1) {
    return { ok: true, id: exact[0]!.locationId, name: exact[0]!.name };
  }
  if (exact.length > 1) {
    return {
      ok: false,
      err: aiErr(
        'ambiguous-place',
        `有 ${exact.length} 个地点都叫「${ref}」，请改传地点 ID。`,
        '使用下方 candidates 中的 id 调用 go_to(destination="<id>") 或对应工具。',
        {
          candidates: exact.map((l) => ({
            id: l.locationId,
            name: l.name,
            kind: 'place',
            detail: l.kind,
          })),
        },
      ),
    };
  }
  const partial = Object.values(locations)
    .filter((l) => isPartOf(ref, l.name) || isPartOf(ref, l.locationId))
    .sort((a, b) => a.locationId.localeCompare(b.locationId, 'en'));
  if (partial.length === 1) {
    return { ok: true, id: partial[0]!.locationId, name: partial[0]!.name };
  }
  return {
    ok: false,
    err: aiErr(
      partial.length > 1 ? 'ambiguous-place' : 'place-not-found',
      partial.length > 1
        ? `「${ref}」匹配到多个地点，请改传唯一地点 ID。`
        : `找不到地点「${ref}」。`,
      '调用 query_table(topic="places") 查看全部地点 ID。',
      partial.length > 1
        ? {
            candidates: partial.map((l) => ({
              id: l.locationId,
              name: l.name,
              kind: 'place',
              detail: l.kind,
            })),
          }
        : undefined,
    ),
  };
}

/** What the executor knows better than the refusal itself: what happened, what to do. */
export type RefusalContext = {
  readonly message?: string;
  readonly nextHint?: string;
  readonly candidates?: readonly AiCandidate[];
};

/** A refusal of the town, explained. */
export function explained(
  reason: RefusalReason,
  dayMs: number,
  context: RefusalContext = {},
  current?: unknown,
): AiToolErr {
  const { code, message, next } = explainRefusal(reason, dayMs);
  return {
    ...aiErr(code ?? 'refused', context.message ?? message, context.nextHint ?? next, {
      ...(context.candidates === undefined ? {} : { candidates: context.candidates }),
      // The state beside a reason nobody has words for may name codes too.
      ...(code === undefined || current === undefined || current === null || current === ''
        ? {}
        : { current }),
    }),
    ...(code === undefined ? { cause: refusalCodeOf(reason) } : {}),
  };
}

/** What the town answered to one call of an executor, with its day length to read instants by. */
export type TownResult = OpenToolResult & { readonly dayMs: number };

const reasonOf = (result: OpenToolResult): RefusalReason =>
  result.refusal ?? result.error ?? 'refused';

/** A refused call, explained; the executor may say it better. */
export const enrichRefusal = (result: TownResult, context?: RefusalContext): AiToolErr =>
  explained(reasonOf(result), result.dayMs, context, result.data);

/** The facts of a refusal for this very reason (`null` when it has none), else undefined. */
export function refusedFor<C extends RefusalCode>(
  result: OpenToolResult,
  code: C,
): RefusalCatalog[C] | undefined {
  if (result.ok || result.error !== code) return undefined;
  return (result.refusal === undefined ? null : result.refusal.facts) as RefusalCatalog[C];
}
