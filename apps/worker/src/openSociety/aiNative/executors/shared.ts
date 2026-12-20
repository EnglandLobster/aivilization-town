/**
 * Shared types, argument parsers, entity helpers, and dispatch wrappers for AI-Native executors.
 */
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import { netOpenJobSlots } from '@aivilization/enterprise';
import { commoditySatietyRecovery, type WorldCommandPolicies } from '@aivilization/world';
import { hasActiveEbike } from '../../body/bodyRoute';
import { hasCityLines } from '../../body/cityLines';
import { digest } from '../../journal';
import { ageDaysOf, legalCapacityOf } from '../../lifeCourseV2/legalCapacity';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';
import { aiErr, centsToYuan, enrichRefusal, type AiToolResult } from '../selfHeal';

export type AiNativeDispatchFn = (request: OpenToolRequest) => OpenToolResult;

export type AiNativeCallFn = (
  name: string,
  args: Readonly<Record<string, unknown>>,
) => OpenToolResult;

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
  /** Batch A3: cooperative spouse mutual-aid transfer (`payments.transfer`, purpose `family`). */
  readonly onHouseholdMutualAid?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly shortfallCents: number;
    readonly purposeNote: string;
    readonly requestId: string;
  }) =>
    | { readonly ok: true; readonly spouseId: string; readonly amountCents: number }
    | { readonly ok: false; readonly reason: string };
  /** Batch A3: atomic town-bank mortgage origination (`LoanIssued` + `PropertyLienRegistered`). */
  readonly onMortgageBorrow?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly collateralRef: string;
    readonly principalCents: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch A3: unified active+defaulted town-bank loan repayment with auto lien release. */
  readonly onMortgageRepay?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly loanId?: string;
    readonly amountCents?: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B3: immediate money-conserving forced enforcement after a court ruling commits. */
  readonly onAfterCaseRule?: (input: {
    readonly actorId: string;
    readonly caseId: string;
    readonly requestId: string;
  }) =>
    | {
        readonly totalRecoveredCents: number;
        readonly remainingJudgmentDebtCents: number;
        readonly wageClaimedCents: number;
        readonly enterpriseCashSeizedCents: number;
        readonly inventoryValueSeizedCents: number;
        readonly dishonestRegistered: boolean;
      }
    | undefined;
  /** Batch B4: book a seat at a custom in-person venue with physical bounded recovery. */
  readonly onBookCustomVenue?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly venueId: string;
    readonly stayMinutes?: number;
    readonly mode: 'consume' | 'play' | 'study' | 'buy';
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: publish a freely composed bundle with optional prepaid card offer. */
  readonly onPublishBundle?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly enterpriseId?: string;
    readonly bundleId?: string;
    readonly items: readonly { readonly commodity: string; readonly quantity: number }[];
    readonly serviceText: string;
    readonly priceCents: number;
    readonly card?: {
      readonly totalUses: number;
      readonly priceCents: number;
      readonly validityDays: number;
    };
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: buy a freely composed goods+service bundle. */
  readonly onBuyBundle?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly bundleId: string;
    readonly quantity: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: purchase a prepaid use-card from a bundle card offer. */
  readonly onBuyPrepaidCard?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly bundleId: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: redeem uses from a held prepaid card. */
  readonly onRedeemPrepaidCard?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly cardId: string;
    readonly uses: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: seller refunds remaining uses of a prepaid card (floor-cents conserved). */
  readonly onRefundPrepaidCard?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly cardId: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B1: tax-funded public infrastructure expansion (`gov.public_spend` `infra:<id>`). */
  readonly onPublicInfraUpgrade?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly target: string;
    readonly maxBudgetCents?: number;
    readonly note?: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B2: record a delegated manager operating action in the enterprise audit log. */
  readonly onRecordDelegatedAction?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly action: string;
    readonly detail: string;
    readonly requestId: string;
  }) => void;
  /** Batch B2: propose a standing periodic B2B supply contract backed by a bilateral agreement. */
  readonly onProposeSupplyContract?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly counterpartyId: string;
    readonly text: string;
    readonly values: Readonly<Record<string, unknown>>;
    readonly requestId: string;
    readonly dispatch: AiNativeCallFn;
  }) => AiToolResult;
  /** Batch B2: post-accept hook for delegated manager employ agreements and B2B supply contracts. */
  readonly onAgreementAccepted?: (input: {
    readonly actorId: string;
    readonly agreementId: string;
    readonly requestId: string;
  }) => readonly string[];
  /** Batch B2: cancel linked standing supply contract when its agreement is declined/withdrawn. */
  readonly onAgreementClosed?: (input: {
    readonly actorId: string;
    readonly agreementId: string;
    readonly reason: 'decline' | 'withdraw';
    readonly requestId: string;
  }) => void;
  /** Mark delivered direct message IDs as read when `ai.query({ topic: 'messages' })` returns them. */
  readonly onMarkMessagesRead?: (input: {
    readonly state: OpenSocietyState;
    readonly actorId: string;
    readonly messageIds: readonly string[];
    readonly requestId: string;
  }) => void;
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

export const str = (args: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const v = args[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
};

export const num = (args: Readonly<Record<string, unknown>>, key: string): number | undefined => {
  const v = args[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};

export const obj = (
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
export function clampDurationSeconds(
  seconds: number,
  min = 60,
  max = MAX_WORLD_DURATION_SECONDS,
): number {
  if (!Number.isFinite(seconds)) return min;
  return Math.min(max, Math.max(min, Math.round(seconds)));
}

/**
 * Convert a numeric duration where values `<= 24` mean hours and values `> 24` mean seconds
 * (models sometimes pass `quantity: 8` hours and sometimes `quantity: 28800` seconds).
 */
export function hoursOrSecondsToSeconds(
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
export function defaultSleepSeconds(state: OpenSocietyState, dayMs: number): number {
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
export function normalizeClockText(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/u.exec(trimmed);
  if (match === null) return undefined;
  return `${match[1]!.padStart(2, '0')}:${match[2]!}`;
}

export const GENERIC_FOOD_WORDS = new Set([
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
export function availableRecipesForFirm(
  policies: WorldCommandPolicies,
  industryTag: string | undefined,
) {
  if (industryTag === undefined || industryTag === '') return [];
  return (policies.firmRecipes ?? [])
    .filter((r) => r.industryTag === industryTag)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

/** Resolve a board/space ID, mapping legacy `'plaza'` or omitted target to a real town space. */
export function resolveBoardSpace(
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

/** Open enterprise job candidates (net open slots > 0, matching `decideJoinEnterprise`). */
export function openEnterpriseJobCandidates(state: OpenSocietyState, actorId?: string) {
  const capacity = actorId === undefined ? 'full' : legalCapacityOf(state, actorId);
  const ageDays = actorId === undefined ? undefined : ageDaysOf(state, actorId);
  const childWork = state.childhood?.work;
  const isLightWorkMinor =
    childWork !== undefined && ageDays !== undefined && ageDays < childWork.lightWorkUntilAgeDays;
  return Object.values(state.world.enterprises)
    .map((e) => ({ enterprise: e, open: netOpenJobSlots(e) }))
    .filter(({ open }) => open > 0)
    .filter(({ enterprise }) => {
      if (actorId === undefined) return true;
      if (capacity === 'none' || capacity === 'everyday') return false;
      if (
        capacity === 'everyday-and-work' &&
        isLightWorkMinor &&
        childWork.heavyOccupations.includes(enterprise.occupationName)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.enterprise.enterpriseId.localeCompare(b.enterprise.enterpriseId, 'en'))
    .slice(0, 6)
    .map(({ enterprise: e, open }) => ({
      id: e.enterpriseId,
      name: e.name,
      kind: 'enterprise',
      detail: `空缺 ${open} · 日薪 ${centsToYuan(e.jobPosting?.wageOffer ?? 0)} 元`,
    }));
}

/** In-stock food offers at the actor's current location (for `live.eat` self-heal). */
export function foodOffersHere(input: ExecuteAiNativeInput) {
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
export function firstEdibleInInventory(input: ExecuteAiNativeInput): string | undefined {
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
export function ownEnterprisesOf(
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
export function ownedEnterprisesOf(state: OpenSocietyState, actorId: string) {
  return Object.values(state.world.enterprises)
    .filter((e) => e.status === 'active' && e.ownerAgentId === actorId)
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
}

/** Check if an enterprise is managed by a resident (private) vs public post. */
export function isPrivateEnterprise(state: OpenSocietyState, enterpriseId: string): boolean {
  const ent = state.world.enterprises[enterpriseId];
  if (ent === undefined) return false;
  return ent.ownerAgentId !== undefined && ent.ownerAgentId !== '' && ent.ownerAgentId !== 'public';
}

/** Derive a sensible canonical `TravelRule` object for `body.plan`. */
export function buildBodyTravelRule(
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
export function filePathSlug(prefix: string, actorId: string, requestId: string): string {
  return `${prefix}/${digest([actorId, requestId]).slice(0, 12)}.md`;
}

/** Read a raw item identifier from `item` (canonical) or `commodity` (common LLM slip). */
export function readTradeItem(args: Readonly<Record<string, unknown>>): string | undefined {
  return str(args, 'item') ?? str(args, 'commodity');
}

/** Build a stable valid enterpriseId slug when `business.found` omits an ID. */
export function enterpriseSlug(name: string, actorId: string, requestId: string): string {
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

export function makeDispatcher(
  parentRequestId: string,
  dispatch: AiNativeDispatchFn,
): AiNativeCallFn {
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

export function featureCall(
  call: AiNativeCallFn,
  operation: string,
  payload: Readonly<Record<string, unknown>>,
): OpenToolResult {
  return call('feature.invoke', { operation, payload: JSON.stringify(payload) });
}

export function wrapResult(
  tool: string,
  result: OpenToolResult,
  effectLine?: string,
  nextHint?: string,
): AiToolResult {
  if (result.ok) {
    return {
      ok: true,
      tool,
      data: result.data ?? null,
      ...(effectLine === undefined ? {} : { effects: [effectLine] }),
    };
  }
  return enrichRefusal(tool, result.error ?? 'refused', result.data, {
    ...(nextHint === undefined ? {} : { nextHint }),
  });
}
