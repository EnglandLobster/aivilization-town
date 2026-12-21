/**
 * Unified AI-Native return envelope (`AiToolOk<T> | AiToolErr`), unit helpers, entity name/ID
 * resolvers, and self-healing error enrichment.
 *
 * Hard boundary: NO message or `next` example emitted here may ever mention legacy handle menus
 * (`do {"handle":...}`, `[hxxxxxx]`), `look`, `org`, `town`, `world.build_housing`, or
 * `world.produce`.
 */
import { enterpriseRoleLabel } from '@aivilization/enterprise';
import { isAgentOnOutwork } from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { residentIdentity } from '../residentIdentity';
import { readTime, timeText } from '../units/humanUnits';

export type AiCandidate = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly detail?: string;
};

export type AiToolOk<T = unknown> = {
  readonly ok: true;
  readonly tool: string;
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
};

export type AiToolResult<T = unknown> = AiToolOk<T> | AiToolErr;

export const DAY_MS_DEFAULT = 86_400_000;

/** Build a successful AI-Native tool envelope. */
export function aiOk<T>(tool: string, data: T, effects?: readonly string[]): AiToolOk<T> {
  return effects !== undefined && effects.length > 0
    ? { ok: true, tool, data, effects }
    : { ok: true, tool, data };
}

/** Build a failed AI-Native tool envelope with an actionable `next` example. */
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

/** Parse a town time expression (`"第 5 天 09:00"`, `"明天 08:00"`, `"3 天后"`, ms) into ms. */
export function parseTownTime(
  value: unknown,
  nowMs: number,
  dayLengthMs = DAY_MS_DEFAULT,
): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value);
  return readTime(value, nowMs, dayLengthMs);
}

/** Normalize a resident display name safely (reuses `residentIdentity` when manifest is passed). */
export function residentNameOf(
  state: OpenSocietyState,
  residentId: string,
  manifest?: OpenSocietyManifest,
): string {
  if (manifest !== undefined)
    return residentIdentity(state, manifest, residentId)?.displayName ?? residentId;
  return state.arrivedResidents?.[residentId]?.displayName ?? residentId;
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
  const ride = state.world.publicTransit?.rides[residentId];
  if (ride !== undefined && ride.departureAt <= now) return true;
  const intent = state.residents[residentId]?.body?.intent;
  if (
    intent !== undefined &&
    intent.status === 'active' &&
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
    const role = enterpriseRoleLabel(firm, agentId, firm.occupationName);
    return `${firm.name}${role}`;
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
  options?: {
    readonly excludeDeceased?: boolean;
    readonly manifest?: OpenSocietyManifest;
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
  const normalized = ref.startsWith('agent:') ? ref.slice('agent:'.length) : ref;
  const agents = state.world.agents;
  const callerId = options?.preferColocatedFor;
  const alive = (id: string) =>
    options?.excludeDeceased !== true || state.residents[id]?.deceased === undefined;

  if (agents[normalized] !== undefined && alive(normalized)) {
    return { ok: true, id: normalized, name: residentNameOf(state, normalized, options?.manifest) };
  }
  const exact = Object.values(agents)
    .filter(
      (a) =>
        alive(a.agentId) &&
        (residentNameOf(state, a.agentId, options?.manifest) === normalized ||
          a.agentId === normalized),
    )
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'));
  if (exact.length === 1) {
    return {
      ok: true,
      id: exact[0]!.agentId,
      name: residentNameOf(state, exact[0]!.agentId, options?.manifest),
    };
  }
  if (exact.length > 1) {
    if (callerId !== undefined) {
      const colocated = exact.filter((a) => isResidentColocatedWith(state, callerId, a.agentId));
      if (colocated.length === 1) {
        return {
          ok: true,
          id: colocated[0]!.agentId,
          name: residentNameOf(state, colocated[0]!.agentId, options?.manifest),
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
            name: residentNameOf(state, a.agentId, options?.manifest),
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
        (residentNameOf(state, a.agentId, options?.manifest).includes(normalized) ||
          a.agentId.toLowerCase().includes(normalized.toLowerCase())),
    )
    .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'));
  if (partial.length === 1) {
    return {
      ok: true,
      id: partial[0]!.agentId,
      name: residentNameOf(state, partial[0]!.agentId, options?.manifest),
    };
  }
  if (partial.length > 1 && callerId !== undefined) {
    const colocated = partial.filter((a) => isResidentColocatedWith(state, callerId, a.agentId));
    if (colocated.length === 1) {
      return {
        ok: true,
        id: colocated[0]!.agentId,
        name: residentNameOf(state, colocated[0]!.agentId, options?.manifest),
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
              name: residentNameOf(state, a.agentId, options?.manifest),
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
  const exact = Object.values(enterprises)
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
            detail: `${e.status} · ${placeNameOf(state, e.placeId)}`,
          })),
        },
      ),
    };
  }
  const partial = Object.values(enterprises)
    .filter(
      (e) =>
        e.name.includes(normalized) ||
        e.enterpriseId.toLowerCase().includes(normalized.toLowerCase()),
    )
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
              detail: `${e.status} · ${placeNameOf(state, e.placeId)}`,
            })),
          }
        : undefined,
    ),
  };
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
    .filter((l) => l.name.includes(ref) || l.locationId.toLowerCase().includes(ref.toLowerCase()))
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

/**
 * Translate raw capability/domain refusal codes into crisp, self-healing Chinese errors.
 * Never leaks legacy handle/CLI instructions.
 */
export function enrichRefusal(
  tool: string,
  reason: string,
  rawData?: unknown,
  context?: {
    readonly message?: string;
    readonly nextHint?: string;
    readonly candidates?: readonly AiCandidate[];
  },
): AiToolErr {
  const defaultNext = context?.nextHint ?? defaultNextForTool(tool, reason);
  const message = context?.message ?? humanizeReason(reason);
  const current = sanitizeAiRefusalData(rawData);
  return aiErr(reason, message, defaultNext, {
    ...(context?.candidates === undefined ? {} : { candidates: context.candidates }),
    ...(current === undefined ? {} : { current }),
  });
}

const LEGACY_CLI_KEYS = new Set([
  'readWith',
  'collectWith',
  'claimWith',
  'startWith',
  'lowerWith',
  'lookup',
  'rulesWith',
  'expandedBy',
  'qualificationsWith',
  'claimsWith',
  'housingRulesWith',
  'employmentRulesWith',
  'institutionalRulesWith',
  'termsWith',
]);

/** Strip legacy CLI pointer keys and strings matching `FORBIDDEN_LEGACY_ERROR_PATTERNS` from refusal payloads. */
function sanitizeAiRefusalData(rawData: unknown): unknown {
  if (rawData === undefined || rawData === null || rawData === '') return undefined;
  if (typeof rawData === 'string') {
    return findForbiddenLegacyTerms(rawData).length > 0 ? undefined : rawData;
  }
  if (Array.isArray(rawData)) {
    const cleaned = rawData
      .map((item) => sanitizeAiRefusalData(item))
      .filter((item) => item !== undefined);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (typeof rawData === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawData as Record<string, unknown>)) {
      if (LEGACY_CLI_KEYS.has(k)) continue;
      if (typeof v === 'string' && findForbiddenLegacyTerms(v).length > 0) continue;
      const cleaned = sanitizeAiRefusalData(v);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return rawData;
}

function defaultNextForTool(tool: string, reason: string): string {
  if (
    reason.includes('not-at-location') ||
    reason.includes('same-location') ||
    reason.includes('not-present')
  ) {
    return '先调用 go_to(destination="<目标地点或对方ID>") 到达现场，再重试当前操作。';
  }
  if (
    reason.includes('insufficient') &&
    (reason.includes('balance') || reason.includes('funds') || reason.includes('cash'))
  ) {
    return '先调用 query_table(topic="bank", scope="mine") 或 query_table(topic="ledger", scope="mine") 核对可用资金，或改小数量/金额。';
  }
  if (reason.includes('permit')) {
    return '先调用 manage_property(action="permit_apply", parcel_id="<地块ID>", building_use="residential", area_sqm=40) 申请开发许可，获批后再开工。';
  }
  if (reason.includes('contact')) {
    return '尚未获得对方远端联系方式（contact_exchange 为单向递名片，对方回递后才可远端私信）：若同处一地可直接 speak_or_post(kind="talk", to_person="<对方ID>", text="...") 当面沟通；若不在身边可先 go_to(destination="<对方ID>") 当面沟通。';
  }
  if (reason.includes('price') || reason.includes('max-total') || reason.includes('revision')) {
    return '先调用 query_table(topic="market") 查看最新实时报价，再按当前价格重试 market_buy(...)。';
  }
  if (reason.includes('minor') || reason.includes('infant') || reason.includes('capacity')) {
    return '当前身份暂无此民事行为权限，可先调用 query_table(topic="gov") 查看自身资格。';
  }
  if (reason.includes('walk-leg-exceeds-checkpoint-bound')) {
    return '两地单段步行超过上限（60 分钟）；可以先 go 到中间地点分段前往，或购买/使用电动车与公交。';
  }
  if (reason.includes('agent already has job')) {
    return '你当前已有工作；如需换岗请先调用 job_employment(action="leave") 离职，再加入新企业或应聘公职。';
  }
  if (reason.includes('recipient-in-transit')) {
    return '对方正在路上，当面无法直接开口；可以稍等到达后再说，或改用私信（对方不在身边时 say 会自动走私信）。';
  }
  if (reason.includes('unknown-recipe') || reason.includes('recipe-not-of-this-trade')) {
    return '该配方不属于本企业行业；请先调用 query_table(topic="business", scope="mine") 查看本企业 availableRecipes 中的合法 recipeId（若为空则属零售/服务类，无需 set_line）。';
  }
  if (reason.includes('already-making')) {
    return '企业产线已经在生产这个配方了，无需重复设置。';
  }
  if (reason.includes('no open slots') || reason.includes('no open positions')) {
    return '该岗位刚招满（剩余空缺 0），请调用 query_table(topic="jobs") 查看当前仍有空缺的岗位，勿重复申请同一家满员企业。';
  }
  if (reason.includes('owner-work-makes-a-recipe')) {
    return '老板亲自上工需要指定本企业 availableRecipes 中合法的 recipeId；零售或服务类企业无配方产线，请改用 set_shop_policy(...) 或服务约定经营。';
  }
  if (reason.includes('see-doctor-not-at-a-clinic')) {
    return '你当前不在卫生院，请先调用 go_to(destination="county-clinic") 到达卫生院后再调用 health_or_study(action="doctor")。';
  }
  if (reason.includes('no-food-available')) {
    return '你随身库存没有可吃食物；若在店里，请先 market_buy(...) 买到手再调用 eat_or_use(...)。';
  }
  if (reason.includes('missing-argument:action') && tool === 'gov') {
    return 'governance.propose 需要结构化 action 字段（不能只传自由文本）。可直接发起罢免 petition_remove 或撤销 petition_overturn，其他政策调整须先在 query_table(topic="gov") 核对权限与模板。';
  }
  if (reason.includes('missing-argument:id') && tool === 'live') {
    return '当前没有可停止的休息记录；你若已清醒无需重复调用 sleep_or_rest(action="wake")。';
  }
  if (reason.includes('missing-argument:id') && tool === 'business') {
    return '未找到可自动领取的待发工资凭证；先调用 query_table(topic="business", scope="mine") 核对欠薪记录。';
  }
  if (reason.startsWith('shipped-order-requires-parcel')) {
    return '该订单为寄送包裹单；请确认你在驿站且订单处于待发货状态后调用 fulfill_order(action="deliver", order_id="<orderId>") 由引擎自动发包裹。';
  }
  if (reason.includes('participants-must-be-idle-and-colocated')) {
    return '当面交割要求买卖双方处于同一地点且都保持空闲；请先调用 query_table(topic="market", scope="mine") 查看对方当前位置，再 go 过去碰头后重试 fulfill_order(action="deliver", order_id="<orderId>")。';
  }
  if (reason.startsWith('trade:')) {
    if (reason === 'trade:offer-unknown') {
      return '找不到该跨镇挂单 ID（可能尚未同步到本镇或已撤单/成交）；先调用 query_table(topic="market") 查看当前可见的跨镇挂单 offerId。';
    }
    if (reason === 'trade:escrow-insufficient') {
      return '可用余额不足以支付货款加跨镇运费总价；先调用 query_table(topic="bank", scope="mine") 或 query_table(topic="market") 核对 landed price。';
    }
    if (reason === 'trade:stock-short') {
      return '自身或所属企业库存不足，无法挂出该数量的跨镇卖单。';
    }
  }
  if (reason.startsWith('wait-for-seller-delivery:')) {
    const sellerRef = reason.slice('wait-for-seller-delivery:'.length).trim();
    return `该订单已付款托管，请等待卖家（${sellerRef || '卖家'}）完成交付后再调用 fulfill_order(action="confirm_receipt", order_id="<orderId>") 确认收货；如需放弃可调用 fulfill_order(action="refund", order_id="<orderId>") 取消退款。`;
  }
  if (reason.includes('seller-paid-required')) {
    return '该订单为未付款草稿单（买家尚未付款托管），无法发货；无需再试，可调用 fulfill_order(action="refund", order_id="<orderId>") 关闭释放。';
  }
  if (reason.includes('firm-lacks-inputs')) {
    return '企业当前原料不足，无法启动生产班次（已拒绝空转以免锁住工时）。请先补货（或用 port_or_intertown_trade(action="import", as_enterprise_id="<firm_id>", ...) / transfer_pay(to_account="enterprise:<firm_id>", commodity="<原料>", quantity=<N>) 将随身原料补入店仓）后再开工。';
  }
  if (reason.includes('no-active-intent')) {
    return '当前没有进行中的移动或劳作意图，无需停止。';
  }
  if (
    reason.includes('role') ||
    reason.includes('office') ||
    reason.includes('judge') ||
    reason.includes('mayor')
  ) {
    return '该操作需要对应公职或角色授权，可先调用 query_table(topic="gov") 查看现任官员与职权。';
  }
  switch (tool) {
    case 'query':
      return '请核对 topic（market/jobs/business/property/gov/bank/agreements/messages/board/people/places/utilities/online/calendar/ledger）后重试。';
    case 'go':
      return '先调用 query_table(topic="places") 或 query_table(topic="people") 确认目标 ID，再调用 go_to(destination="<id>")。';
    case 'trade':
      return '先调用 query_table(topic="market") 核对商品报价与库存，再重试 trade。';
    case 'business':
      return '先调用 query_table(topic="business", scope="mine") 查看企业现金、库存与当前策略，再调整参数重试。';
    case 'property':
      return '先调用 query_table(topic="property") 查看可用地块、许可与在建工程，再重试 property。';
    case 'bank':
      return '先调用 query_table(topic="bank", scope="mine") 核对账户、利率与存款余额，再重试 bank。';
    case 'gov':
      return '先调用 query_table(topic="gov") 核对当前选举、提案、官员或案件编号，再重试 gov。';
    case 'propose':
    case 'respond':
      return '先调用 query_table(topic="agreements", scope="open") 核对约定或债务编号（如 A12），再重试。';
    default:
      return `请检查参数并参考 query 查询当前事实后重试 ${tool}。`;
  }
}

function humanizeReason(reason: string): string {
  const known: Readonly<Record<string, string>> = {
    'turnkey-over-budget': '包工包料总造价超过你设置的 maxBudgetYuan 预算上限。',
    'budget-exceeded': '采购总金额超过预算上限，未产生任何扣款或交易。',
    'price-above-cap': '当前卖家单价高于你指定的 priceYuan 上限，未成交。',
    'supplier-short': '本地与可用渠道库存不足，无法凑齐所需数量。',
    'port-quota-exhausted': '今日外地口岸配额已用尽，无法继续进口补缺。',
    'construction:materials-missing': '开工所需建材不足。',
    'permit-required': '该地块尚未取得有效且未使用的开发许可。',
    'already-settled': '该笔应付款项已自动结算，无需重复支付。',
    'insufficient-balance': '账户可用余额不足。',
    'insufficient-funds': '账户可用资金不足。',
    'not-at-location': '你当前不在操作要求的目标地点。',
    'feature-not-enabled': '本镇未启用该机制。',
    'offer-not-found': '找不到对应的挂单或报价，可能已成交或撤单。',
    'enterprise-not-found': '找不到指定企业。',
    'agreement-not-found': '找不到对应的约定或债务编号。',
    'unknown-capability': '本镇未开放该底层操作。',
    'enterprise job posting has no open slots':
      '该企业招聘岗位已招满（剩余空缺 0），请改选其他仍有空缺的岗位。',
    'enterprise has no open positions': '该企业当前未开放招聘名额（剩余空缺 0）。',
    'current-public-employment-required':
      '未匹配到你在编的公岗：在编公岗员工直接调用 work_shift(action="start")（或传岗位名/单位地点）即可上班，无需传私人企业 ID。',
    'public-labor-enterprise-owner':
      '名下持有活跃私人企业时不能领取初始公岗财政薪资；请回自家企业上工或经营。',
    'owner-work-makes-a-recipe':
      '老板亲自上工需要指定本企业合法的配方 ID（零售/服务类无配方产线）。',
    'see-doctor-not-at-a-clinic': '当前不在卫生院，无法直接就诊。',
    'see-doctor-no-staff-on-duty': '当前卫生院暂无医护值班，可稍后再来或购买药品自用。',
    'no-active-intent': '当前没有进行中的移动或劳作意图，无需停止。',
    'insufficient-stock': '卖家当前可用库存不足，无法完成本次购买。',
    'cannot-buy-own-offer': '不能购买自己名下或所属企业的挂单。',
    'participants-must-be-idle-and-colocated': '当面交割需要买卖双方在同一地点且都处于空闲状态。',
    'trade:offer-unknown': '找不到对应的跨镇挂单（可能尚未同步到本镇或已下架）。',
    'trade:offer-taken': '该跨镇挂单已被其他买家买走。',
    'trade:offer-withdrawn': '该跨镇挂单已被卖家撤回。',
    'trade:offer-expired': '该跨镇挂单已过期。',
    'trade:escrow-insufficient': '余额不足以支付跨镇货款与运费落地总价。',
    'trade:stock-short': '当前可用库存不足以挂出该数量的跨镇卖单。',
    'trade:commodity-unweighable': '该商品未配置单位重量，无法走跨镇货运。',
    'trade:over-capacity': '跨镇线路今日剩余运力不足。',
    'trade:route-unknown': '当前未配置通往目标镇的跨镇贸易线路。',
    'trade:not-authorized': '你无权以该账户进行跨镇贸易。',
    'already-max-residential-tier': '已处于最高居住档位，无需继续升级。',
    'land-grant:unknown-parcel':
      '找不到该公地编号，请先在 query_table(topic="property") 中查看可申请地块。',
    'land-grant:already-granted': '该地块已被批出，请选择其他可申请地块。',
    'land-grant:grantee-cannot-pay': '可用余额不足以支付该地块批地费用。',
    'public-office-already-standing': '你已在参选该公职，无需重复报名。',
    'public-office-not-standing': '你当前未参选该公职。',
    'public-office-candidate-not-standing': '该居民当前未在参选该公职，请核对候选人名单。',
    'public-office-ballot-unchanged': '你已经投给该候选人了，无需重复投票。',
    'public-office-election-closing': '本届选举正在截止结算中，请稍后再试。',
    'public-office-holder-required': '只有现任对应公职人员（如镇长）才能动用镇财政拨款。',
    'public-office-term-ended': '该公职任期已结束，不能继续行使拨款权限。',
    'public-office-action-not-held': '该公职没有此项拨款权限。',
    'public-office-self-payment': '镇财政禁止向公职人员本人、本人控制的企业或所属集体直接拨款。',
    'public-office-daily-pay-limit': '本次拨款加上今日已支总额超过了镇财政单日拨款限额。',
    'public-payment-source-insufficient': '镇财政账户余额不足以支付该笔拨款，未产生任何扣款。',
    'public-payment-source-not-found': '找不到对应的公共财政账户。',
    'public-payment-recipient-not-available': '收款对象当前不可接收拨款（不存在或已破产）。',
    'resident is away on outwork and cannot act in town until returning':
      '你当前正在外出务工（或往返途中），不在镇上，暂不能执行镇内操作；可 wait 等待抵达/期满，或在到达外地后调用 outwork_trip(action="return") 提前回镇。',
    'can only start early return while working at the outside destination':
      '只有到达外地并处于打工阶段（working）时才能发起提前回镇；在去程或返程途中请 wait 等待抵达。',
    'already away on outwork': '你当前已在外出务工记录中，无需重复出发。',
  };
  if (reason.startsWith('shipped-order-requires-parcel')) {
    return '该订单为寄送包裹单，需通过驿站寄出包裹完成交付。';
  }
  if (reason.startsWith('wait-for-seller-delivery:')) {
    return '该订单已付款托管，你作为买家无需（也无法）替卖家发货；请等待卖家交货后再确认收货，或直接申请取消退款。';
  }
  if (reason.startsWith('firm-lacks-inputs:')) {
    const missing = reason.slice('firm-lacks-inputs:'.length).trim();
    return missing
      ? `企业缺少生产原料（${missing}），未启动空转工时；请先补货后再开工。`
      : '企业当前原料不足，未启动空转工时；请先补货后再开工。';
  }
  return known[reason] ?? `操作被拒绝：${reason}`;
}

/** Static hygiene pattern list ensuring legacy handle/CLI instructions never slip into errors. */
export const FORBIDDEN_LEGACY_ERROR_PATTERNS: readonly RegExp[] = [
  /do\s*\{\s*"handle"/iu,
  /\[h[0-9a-z]{6,}\]/iu,
  /\blook\s*\(/iu,
  /\btown\s+[a-z]/iu,
  /\borg\s+[a-z]/iu,
  /world\.build_housing/iu,
  /world\.produce/iu,
  /--order-id/iu,
  /--expected-revision/iu,
  /parcels\s+send/iu,
];

/** Check a string for forbidden legacy handle/CLI instructions. */
export function findForbiddenLegacyTerms(text: string): readonly string[] {
  return FORBIDDEN_LEGACY_ERROR_PATTERNS.filter((re) => re.test(text)).map((re) => re.source);
}
