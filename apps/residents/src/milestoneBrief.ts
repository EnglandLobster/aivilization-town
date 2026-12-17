import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyOpenSocietyCommit,
  createEconomicCompositionPayload,
  digest,
  forEachCommittedRecord,
  initialOpenSocietyState,
  normalizeOpenSocietyState,
  projectLifeSpine,
  type LifeSpineSourceEvent,
  type OpenSocietyCommit,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from '@aivilization/worker';
import { townFileDigests, listingDigest } from './counterfactualFork';
import {
  DIVERSITY_REPORT_VERSION,
  exportDiversityReport,
  type DiversityAggregate,
} from './diversityReport';
import { readMemoryLog } from './memory/memoryLog';
import type {
  Episode,
  Jot,
  MemoryEvent,
  Consolidation,
  ConsolidationBlocks,
} from './memory/workingMemory';

export const MILESTONE_BRIEF_VERSION = 'milestone-brief-v1';
export const MILESTONE_BRIEF_DISCLAIMER =
  '本报告是纯只读、零 LLM、零打分的客观档案汇总：只读取已提交的 journal、快照、记忆日志与已落盘回合轨迹，不写回世界状态、居民上下文、记忆或任何规则，不调用模型、不联网，不对居民个体或群体打分、排名或作好坏裁决。轨迹菜单关键词命中（【此处可做】地点菜单与 look 工具的 app data.menu）只是“曾被展示在这份文本里的菜单行”的近似观测，不等于完整机会数或因果。';

export type MilestoneBriefOptions = {
  readonly root: string;
  readonly compareRoot?: string;
  readonly residents?: readonly string[];
};

export type SourceFingerprint = {
  readonly root: string;
  readonly files: number;
  readonly digestBefore: string;
  readonly digestAfter: string;
  readonly unchanged: boolean;
};

export type NumericRange = {
  readonly count: number;
  readonly min: number | null;
  readonly max: number | null;
  readonly values: readonly { readonly day: number; readonly value: number }[];
};

export type DiversitySummary = {
  readonly version: string;
  readonly requestedDays: number;
  readonly fromDay: number;
  readonly toDay: number;
  readonly dataDays: readonly number[];
  readonly sourceDigest: string;
  readonly ranges: {
    readonly pricingCv: NumericRange;
    readonly orderSpendCv: NumericRange;
    readonly paymentOutflowCv: NumericRange;
    readonly savingsNetCv: NumericRange;
    readonly activityEntropy: NumericRange;
    readonly occupationEntropy: NumericRange;
    readonly wordBagJaccard: NumericRange;
    readonly ngramJaccard: NumericRange;
  };
  readonly daily: readonly {
    readonly day: number;
    readonly pricingCv: number | null;
    readonly orderSpendCv: number | null;
    readonly paymentOutflowCv: number | null;
    readonly savingsNetCv: number | null;
    readonly activityEntropy: number | null;
    readonly activityNormalizedEntropy: number | null;
    readonly occupationEntropy: number | null;
    readonly occupationNormalizedEntropy: number | null;
    readonly wordBagJaccard: number | null;
    readonly ngramJaccard: number | null;
    readonly replies: number;
    readonly adjacentWakePairs: number;
  }[];
  readonly aggregate: DiversityAggregate;
};

export type FunnelRow = {
  readonly id: string;
  readonly title: string;
  readonly opportunities: string;
  readonly seen: {
    readonly menuLines: number;
    readonly turns: number;
    readonly placeMenuLines: number;
    readonly placeTurns: number;
    readonly appMenuLines: number;
    readonly appTurns: number;
    readonly basis: string;
  };
  readonly attempts: number;
  readonly successes: number;
  readonly failures: number;
  readonly breakdown: Readonly<Record<string, number>>;
  readonly topStallsOrRejections: readonly {
    readonly reason: string;
    readonly count: number;
    readonly source: string;
  }[];
  readonly dataScope: string;
};

export type TimelineEvent = {
  readonly at: number;
  readonly seq: number;
  readonly order: number;
  readonly type: string;
  readonly summary: string;
};

export type ResidentDossier = {
  readonly selection: 'positive' | 'setback' | 'explicit';
  readonly selectionRule: string;
  readonly selectionFacts: readonly string[];
  readonly residentId: string;
  readonly displayName: string;
  readonly lifeStage: string | null;
  readonly alive: boolean;
  readonly leftTown: boolean;
  readonly initialJob: string | null;
  readonly finalJob: string | null;
  readonly initialCashCents: number | null;
  readonly finalCashCents: number | null;
  readonly cashDeltaCents: number | null;
  readonly timeline: readonly TimelineEvent[];
  readonly lifeSpine: readonly {
    readonly ref: string;
    readonly seq: number;
    readonly occurredAt: number;
    readonly day: number;
    readonly clock: string;
    readonly category: string;
    readonly text: string;
    readonly invalidatedAt?: number;
  }[];
  readonly memory: {
    readonly logPresent: boolean;
    readonly v2Available: boolean;
    readonly events: number;
    readonly skippedLines: number;
    readonly jots: readonly {
      readonly seq: number;
      readonly at: number;
      readonly day: number;
      readonly clock: string;
      readonly text: string;
      readonly turningPoint: boolean;
      readonly when?: string;
      readonly provenance?: string;
      readonly nature?: string;
    }[];
    readonly turningPoints: readonly {
      readonly source: 'jot' | 'episode';
      readonly ref: string;
      readonly at: number;
      readonly day: number;
      readonly clock: string;
      readonly text: string;
    }[];
    readonly latestConsolidation: {
      readonly at: number;
      readonly day: number;
      readonly clock: string;
      readonly blocks: ConsolidationBlocks;
    } | null;
    readonly note: string;
  };
};

export type SectionA = {
  readonly simulation: {
    readonly clockNowMs: number;
    readonly dayLengthMs: number;
    readonly simulatedDays: number;
    readonly dayNumber: number;
    readonly commits: number;
    readonly eventCount: number;
    readonly snapshotSequence: number | null;
    readonly replayFromSnapshot: boolean;
  };
  readonly wakes: {
    readonly traces: number;
    readonly statuses: Readonly<Record<string, number>>;
    readonly ends: Readonly<Record<string, number>>;
    readonly guardrailLimit: number;
    readonly guardrailHits: number;
    readonly guardrailHitRate: number | null;
    readonly maxStepsObserved: number;
    readonly loopStopped: number;
  };
  readonly population: {
    readonly total: number;
    readonly initialResidents: number;
    readonly births: number;
    readonly deaths: number;
    readonly immigrationAccessGrants: number;
    readonly immigrationEmployed: number;
    readonly emigrantsOrExits: number;
    readonly arrivedResidents: number;
    readonly employed: number;
    readonly unemployedAdults: number;
    readonly lifeStages: Readonly<Record<string, number>>;
  };
  readonly moneyClosure: {
    readonly moneySupplyCents: number;
    readonly sectorSumCents: number;
    readonly residualCents: number;
    readonly balanced: boolean;
    readonly sectors: Readonly<Record<string, number>>;
    readonly treasuryCents: number;
    readonly bankCents: number;
    readonly depositsCents: number;
    readonly loansOutstandingCents: number;
    readonly ammPoolCurrencyCents: number;
    readonly ammPoolCommodityValueCents: number;
    readonly externalNetInflowCents: number;
  };
  readonly employmentAndEnterprise: {
    readonly employed: number;
    readonly unemployedAdults: number;
    readonly applicationsSubmitted: number;
    readonly applicationsAccepted: number;
    readonly applicationsRejected: number;
    readonly jobAssignments: number;
    readonly enterpriseMembersJoined: number;
    readonly enterpriseMembersLeft: number;
    readonly enterpriseMembersLaidOff: number;
    readonly publicJobsLeft: number;
    readonly enterprisesInitial: number;
    readonly enterprisesTotal: number;
    readonly enterprisesActive: number;
    readonly enterprisesInsolvent: number;
    readonly enterprisesFounded: number;
    readonly enterprisesClosed: number;
    readonly enterprisesBankrupt: number;
  };
  readonly housing: {
    readonly permitsApplied: number;
    readonly permitsApproved: number;
    readonly permitsDenied: number;
    readonly landGrants: number;
    readonly propertyRegistrations: number;
    readonly leaseSigned: number;
    readonly rentDue: number;
    readonly leaseBreached: number;
    readonly underConstructionProjects: number;
    readonly completedBuildings: number;
    readonly constructionStartedEvents: number;
    readonly constructionCompletedEvents: number;
  };
  readonly utilities: {
    readonly networkUsageBilledEvents: number;
    readonly billedAmountTotalCents: number;
    readonly meterReadings: number;
    readonly networkPeriodsSettled: number;
  };
  readonly social: {
    readonly marketStallsOpened: number;
    readonly marketStallFeesTotalCents: number;
    readonly onlineOrdersPlaced: number;
    readonly onlineOrdersPickedUp: number;
    readonly onlineListingsCreated: number;
    readonly onlineOrderStatuses: Readonly<Record<string, number>>;
    readonly resourceTransfers: number;
    readonly socialInteractions: number;
    readonly householdCareTransfers: number;
    readonly ledgerGiftEntries: number | null;
    readonly gatheringsOpened: number;
    readonly gatheringsJoined: number;
    readonly gatheringsPlayed: number;
    readonly leisureGameHoursEntries: number;
    readonly renqingEnabled: boolean;
  };
  readonly memory: {
    readonly logFiles: number;
    readonly skippedLines: number;
    readonly v2LogFiles: number;
    readonly v2Available: boolean;
    readonly episodes: number;
    readonly jots: number;
    readonly turningPoints: number;
    readonly consolidationsTotal: number;
    readonly consolidationsAccepted: number;
    readonly consolidationAcceptanceRate: number | null;
    readonly acceptedWithPeopleCards: number;
    readonly acceptedWithPeopleCardsRate: number | null;
    readonly acceptedPeopleCardTotal: number;
    readonly traceTurnsWithPersonCardsRate: number | null;
    readonly latestWithAccepted: number;
    readonly latestWithPeopleCards: number;
    readonly recallCalls: number;
    readonly recallOk: number;
    readonly recallSuccessRate: number | null;
    readonly rememberCalls: number;
    readonly rememberOk: number;
    readonly traceTurnsWithPersonCards: number;
    readonly tracePersonCards: number;
    readonly traceDistinctPersonCardIds: number;
  };
};

export type TownBrief = {
  readonly root: string;
  readonly source: SourceFingerprint;
  readonly sectionA: SectionA;
  readonly sectionB: {
    readonly method: string;
    readonly rows: readonly FunnelRow[];
  };
  readonly sectionC: {
    readonly selectionRule: string;
    readonly residents: readonly ResidentDossier[];
  };
  readonly sectionD: DiversitySummary;
  readonly eventTypeCounts: Readonly<Record<string, number>>;
};

export type MilestoneBriefResult = {
  readonly version: typeof MILESTONE_BRIEF_VERSION;
  readonly readOnly: true;
  readonly writeBack: false;
  readonly disclaimer: string;
  readonly mode: 'single' | 'compare';
  readonly current: TownBrief;
  readonly baseline?: TownBrief;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const textOf = (value: unknown): string =>
  typeof value === 'string'
    ? value
    : typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : '';
const finiteOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const intOf = (value: unknown, fallback = 0): number => {
  const n = finiteOf(value);
  return n === null ? fallback : Math.trunc(n);
};
const quantityText = (value: unknown): string => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim() !== '') return value;
  return '0';
};
const recordsOf = (value: unknown): Record<string, Record<string, unknown>> => {
  if (!isObject(value)) return {};
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, entry] of Object.entries(value)) if (isObject(entry)) out[key] = entry;
  return out;
};
const sortedObject = (counts: ReadonlyMap<string, number>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const key of [...counts.keys()].sort((a, b) => a.localeCompare(b)))
    out[key] = counts.get(key)!;
  return out;
};
const increment = (map: Map<string, number>, key: string, by = 1): void => {
  map.set(key, (map.get(key) ?? 0) + by);
};
const topEntries = (
  ...sources: readonly { readonly counts: ReadonlyMap<string, number>; readonly source: string }[]
): readonly { readonly reason: string; readonly count: number; readonly source: string }[] => {
  const merged = new Map<string, { reason: string; count: number; source: string }>();
  for (const { counts, source } of sources)
    for (const [reason, count] of counts) {
      const key = `${source}\u0000${reason}`;
      const existing = merged.get(key);
      if (existing === undefined) merged.set(key, { reason, count, source });
      else existing.count += count;
    }
  return [...merged.values()]
    .sort(
      (a, b) =>
        b.count - a.count || a.source.localeCompare(b.source) || a.reason.localeCompare(b.reason),
    )
    .slice(0, 3);
};
const rateOf = (numerator: number, denominator: number): number | null =>
  denominator === 0 ? null : numerator / denominator;
const clampDayLength = (manifest: Record<string, unknown>): number => {
  const rhythm = isObject(manifest.rhythm) ? manifest.rhythm : undefined;
  const direct = finiteOf(rhythm?.dayLengthMs);
  if (direct !== null && direct > 0) return direct;
  const policies = isObject(manifest.worldPolicies) ? manifest.worldPolicies : undefined;
  const calendar = isObject(policies?.calendar) ? policies.calendar : undefined;
  const viaWorld = finiteOf(calendar?.dayLengthMs);
  if (viaWorld !== null && viaWorld > 0) return viaWorld;
  const top = finiteOf(manifest.dayLengthMs);
  return top !== null && top > 0 ? top : 86_400_000;
};
const dayClock = (at: number, dayLengthMs: number) => {
  const safe = Number.isFinite(at) && at >= 0 ? at : 0;
  const day = Math.floor(safe / dayLengthMs) + 1;
  const ms = safe % dayLengthMs;
  const totalMinutes = Math.floor(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return {
    day,
    clock: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
    label: `Day ${day} · ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
  };
};
const yuan = (cents: number | null | undefined): string => {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')} 元`;
};
const pct = (value: number | null | undefined): string =>
  value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : `${(value * 100).toFixed(2)}%`;
const num = (value: number | null | undefined, digits = 4): string =>
  value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(digits);
const truncate = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;

interface SeenPattern {
  readonly id: string;
  readonly title: string;
  readonly opportunities: string;
  readonly pattern: RegExp;
  readonly dataScope: string;
}
const SEEN_PATTERNS: readonly SeenPattern[] = [
  {
    id: 'job',
    title: '找工作 / 应聘',
    opportunities: '公开岗位招聘周期、企业岗位与招工告示；轨迹菜单关键词命中作近似计数',
    pattern: /应聘|求职|申请工作|找工作|报名.*(?:岗位|教师|公务员)|去.*面试/u,
    dataScope: '轨迹菜单关键词近似 + 已提交 JobApplication/JobAssigned/EnterpriseMemberJoined 事件',
  },
  {
    id: 'housing',
    title: '租房 / 建房',
    opportunities: '宅基地申请、开发许可、建房、购房与租赁到期；轨迹菜单关键词命中作近似计数',
    pattern: /租房|求租|出租|买房|购房|卖房|建房|盖房|开工盖房|开发许可|地块|宅地|许可证/u,
    dataScope: '轨迹菜单关键词近似 + 已提交许可/批地/产权/租赁事件与快照 premises 计数',
  },
  {
    id: 'medical',
    title: '看病 / 买药',
    opportunities: '生病与就医菜单；轨迹菜单关键词命中作近似计数',
    pattern: /看病|就医|买药|药品|诊所|卫生院|医院/u,
    dataScope: '轨迹菜单关键词近似 + 已提交 ClinicFeeCharged/ResidentIllnessChanged 事件',
  },
  {
    id: 'loan',
    title: '贷款 / 还款',
    opportunities: '借贷、还款与定期存款菜单；轨迹菜单关键词命中作近似计数',
    pattern: /贷款|借款|还款|借钱|抵押|定期存款|取款/u,
    dataScope:
      '轨迹菜单关键词近似（place 菜单 + look app data.menu 合并）+ 已提交借贷/定期存款事件与快照 bank.loans（activeLoansInBank）；快照 agreements 中已接受的个人借贷协议（privateLoanAgreementsAccepted）单列，不与银行贷款混同；无借贷事件时明确记 0',
  },
  {
    id: 'shop',
    title: '开店 / 进货',
    opportunities: '办企业、商铺、进货补货与上架/生产菜单；轨迹菜单关键词命中作近似计数',
    pattern: /开店|盘店|办企业|注册企业|加入.*(?:企业|公司|店)|进货|补货|上架|生产/u,
    dataScope: '轨迹菜单关键词近似 + 已提交企业/产线/居民商业 OfferChanged 事件',
  },
  {
    id: 'stall',
    title: '摆摊 / 赶集',
    opportunities: '集日临时摊位菜单；轨迹菜单关键词命中作近似计数',
    pattern: /摆临时摊位|摆摊|临时摊位/u,
    dataScope: '轨迹菜单关键词近似 + 已提交 MarketStallOpened 事件',
  },
  {
    id: 'online',
    title: '网购 / 取货',
    opportunities: '网上下单、快递到达与取件菜单；轨迹菜单关键词命中作近似计数',
    pattern: /网购|取快递|下单|快递|退换/u,
    dataScope:
      '轨迹菜单关键词近似 + 已提交 OnlineOrderPlaced/PickedUp/OnlineListingCreated 事件与快照 onlineTrade 状态',
  },
  {
    id: 'renqing',
    title: '人情 / 随礼 / 宴席',
    opportunities: '人情往来、随礼、请客与聚会菜单；轨迹菜单关键词命中作近似计数',
    pattern: /人情|随礼|请客|宴席|酒席|聚会|酒会|组.*聚会|组.*宴/u,
    dataScope:
      '轨迹菜单关键词近似 + ResourceTransferred/SocialInteractionCompleted/HouseholdCareTransferred/Gathering 事件；renqing-customs-v1 未开启时单独标注',
  },
  {
    id: 'leisure',
    title: '棋牌 / 休闲',
    opportunities: '下棋、打牌、棋牌、休闲娱乐与散步锻炼菜单；轨迹菜单关键词命中作近似计数',
    pattern: /下棋|打牌|棋牌|牌局|麻将|休闲|娱乐|散步|锻炼/u,
    dataScope:
      '轨迹菜单关键词近似（place 菜单 + look app data.menu 合并）+ 已提交 GatheringOpened/GatheringJoined/GatheringPlayed 与 AgentActivityTimeCommitted(activity=participation) 事件及快照 leisure.gameHours；免费休闲活动（发起/参加）与带彩牌局结算（gatheringsPlayed/leisureGameHoursEntries）在明细中分列；未观测到则明确记 0',
  },
];

const LIFE_SPINE_EVENT_TYPES = new Set([
  'AgentDied',
  'AgentResidenceChanged',
  'CourtCaseRuled',
  'EnterpriseBankruptcyDeclared',
  'EnterpriseClosed',
  'EnterpriseEmployeeLaidOff',
  'EnterpriseEmployeeLeft',
  'EnterpriseFounded',
  'EnterpriseMemberJoined',
  'HomeBuilt',
  'HouseholdKinAccepted',
  'HouseholdKinEnded',
  'HouseholdPartnershipAccepted',
  'HouseholdPartnershipEnded',
  'HousingBuilt',
  'HousingCapacityExpanded',
  'HousingPurchased',
  'JobAssigned',
  'LeaseBreached',
  'LeaseSigned',
  'LeaseTransferred',
  'LoanDefaulted',
  'ObligationChanged',
  'PregnancyStarted',
  'PublicJobLeft',
  'PublicOfficeAppointed',
  'PublicOfficeDismissed',
  'PublicOfficeRemoved',
  'PublicOfficerRemoved',
  'ResidencePurchased',
  'ResidentBorn',
  'ResidentCourtCommitted',
  'ResidentHousingVacated',
  'ResidentIllnessChanged',
  'ResidentOfficeRemoved',
  'ResidentRetired',
  'ResidentAgreementCommitted',
  'ResidentPublicGovernanceCommitted',
]);

type TimelineResult = {
  readonly participants: readonly string[];
  readonly summary: string;
};
const timelineOfEvent = (
  event: Record<string, unknown>,
  names: ReadonlyMap<string, string>,
): TimelineResult | null => {
  const type = textOf(event.type);
  const payload = isObject(event.payload) ? event.payload : {};
  const str = (key: string): string => textOf(payload[key]);
  const participants = (...ids: readonly unknown[]): string[] => [
    ...new Set(ids.map(textOf).filter((id) => id !== '')),
  ];
  const nameOf = (id: string): string => names.get(id) ?? id;
  const stall = isObject(payload.stall) ? payload.stall : undefined;
  const order = isObject(payload.order) ? payload.order : undefined;
  const gathering = isObject(payload.gathering) ? payload.gathering : undefined;
  switch (type) {
    case 'JobApplicationSubmitted':
      return {
        participants: participants(payload.agentId),
        summary: `提交岗位申请：${str('occupationName')}`,
      };
    case 'JobApplicationResolved':
      return {
        participants: participants(payload.agentId),
        summary: `岗位申请结果：${str('occupationName')} → ${str('status')}${str('reason') ? `（${str('reason')}）` : ''}`,
      };
    case 'JobAssigned':
      return {
        participants: participants(payload.agentId),
        summary: `获聘岗位：${str('occupationName')}`,
      };
    case 'EnterpriseFounded':
      return {
        participants: participants(payload.ownerAgentId, payload.agentId),
        summary: `创立企业「${str('name')}」（${str('industryTag')}，初始资本 ${yuan(intOf(payload.initialCapital))}）`,
      };
    case 'EnterpriseFunded':
      return {
        participants: participants(payload.ownerAgentId, payload.agentId, payload.funderId),
        summary: `向企业注资 ${yuan(intOf(payload.amount))}`,
      };
    case 'EnterpriseMemberJoined':
      return {
        participants: participants(payload.agentId),
        summary: `加入企业（${str('enterpriseId')}）：${str('occupationName')}${payload.previousJob ? `，前职 ${textOf(payload.previousJob)}` : ''}`,
      };
    case 'EnterpriseEmployeeLeft':
    case 'EnterpriseEmployeeLaidOff':
      return {
        participants: participants(payload.agentId, payload.employeeId),
        summary: `${type === 'EnterpriseEmployeeLaidOff' ? '被裁' : '离开'}企业（${str('enterpriseId')}）${str('occupationName') ? `：${str('occupationName')}` : ''}`,
      };
    case 'PublicJobLeft':
      return {
        participants: participants(payload.agentId),
        summary: `离开公共岗位：${str('occupationName')}`,
      };
    case 'ResidentRetired':
      return { participants: participants(payload.agentId, payload.residentId), summary: '退休' };
    case 'EnterpriseClosed':
    case 'EnterpriseBankruptcyDeclared':
      return {
        participants: participants(payload.ownerAgentId, payload.agentId, payload.enterpriseId),
        summary: `${type === 'EnterpriseBankruptcyDeclared' ? '企业宣告破产' : '企业关闭'}${str('enterpriseId') ? `（${str('enterpriseId')}）` : ''}`,
      };
    case 'MarketStallOpened':
      return {
        participants: participants(stall?.sellerId, payload.sellerId),
        summary: `开临时摊位（${textOf(stall?.placeId)}，摊位费 ${yuan(intOf(stall?.feeCents))}）`,
      };
    case 'OnlineOrderPlaced':
      return {
        participants: participants(order?.buyerId, payload.buyerId),
        summary: `网上下单：${textOf(order?.commodity)} ×${quantityText(order?.quantity)}（${yuan(intOf(order?.totalPaid ?? order?.itemTotal))}）`,
      };
    case 'OnlineOrderPickedUp':
      return {
        participants: participants(payload.buyerId),
        summary: `取货：${str('commodity')} ×${quantityText(payload.quantity)}`,
      };
    case 'OnlineListingCreated':
      return {
        participants: participants(payload.sellerId, payload.agentId),
        summary: `发布网售商品：${str('commodity')}`,
      };
    case 'ClinicFeeCharged':
      return {
        participants: participants(payload.patientId),
        summary: `就医缴费 ${yuan(intOf(payload.amount))}（${str('placeId')}）`,
      };
    case 'ResidentIllnessChanged':
      return {
        participants: participants(payload.agentId, payload.residentId),
        summary: `身体状态：${str('reason') || '变化'} / ${str('status') || '变化'}`,
      };
    case 'LeaseRentDue':
      return {
        participants: participants(payload.lesseeId),
        summary: `租赁到期应付 ${yuan(intOf(payload.rentPerPeriod))}${str('use') ? `（${str('use')}）` : ''}`,
      };
    case 'LeaseBreached':
      return {
        participants: participants(payload.lesseeId),
        summary: `租赁违约${str('leaseId') ? `（${str('leaseId')}）` : ''}`,
      };
    case 'LeaseSigned':
      return {
        participants: participants(payload.lesseeId, payload.lessorId),
        summary: '签署租赁',
      };
    case 'DevelopmentPermitApplied':
      return {
        participants: participants(payload.applicantId),
        summary: `申请开发许可（${str('use') || '—'} / ${str('workKind') || '—'}）`,
      };
    case 'DevelopmentPermitDecided':
      return {
        participants: participants(payload.applicantId),
        summary: `开发许可结果：${str('status') || textOf(isObject(payload.permit) ? payload.permit.status : '') || '—'}`,
      };
    case 'LandGranted':
      return {
        participants: participants(payload.granteeId),
        summary: `获批地块 ${str('parcelId')}（${str('method')}，价格 ${yuan(intOf(payload.price))}）`,
      };
    case 'PropertyRegistered':
      return {
        participants: participants(
          payload.ownerId,
          payload.granteeId,
          payload.agentId,
          payload.residentId,
        ),
        summary: `产权登记${str('parcelId') ? `：${str('parcelId')}` : ''}`,
      };
    case 'TimedDepositMade':
      return {
        participants: participants(payload.agentId),
        summary: `存入定期 ${yuan(intOf(payload.amount))}`,
      };
    case 'TimedWithdrawalMade':
      return {
        participants: participants(payload.agentId),
        summary: `取出定期 ${yuan(intOf(payload.amount))}`,
      };
    case 'ResourceTransferred':
      return {
        participants: participants(payload.sourceAgentId, payload.targetAgentId),
        summary: `转移 ${str('commodityName')} ×${quantityText(payload.quantity)}：${nameOf(str('sourceAgentId'))} → ${nameOf(str('targetAgentId'))}${str('note') ? `（${str('note')}）` : ''}`,
      };
    case 'SocialInteractionCompleted':
      return {
        participants: participants(payload.sourceAgentId, payload.targetAgentId),
        summary: `社交互动：${nameOf(str('sourceAgentId'))} → ${nameOf(str('targetAgentId'))}${str('summary') ? `：${truncate(str('summary'), 80)}` : ''}`,
      };
    case 'HouseholdCareTransferred':
      return {
        participants: participants(payload.payerId, payload.beneficiaryId),
        summary: `家庭照护转账 ${yuan(intOf(payload.amount))}：${nameOf(str('payerId'))} → ${nameOf(str('beneficiaryId'))}${str('reason') ? `（${str('reason')}）` : ''}`,
      };
    case 'GatheringOpened':
      return {
        participants: participants(gathering?.hostId, payload.hostId),
        summary: `发起聚会「${textOf(gathering?.title) || str('title')}」（${textOf(gathering?.placeId)}）`,
      };
    case 'GatheringJoined':
      return { participants: participants(payload.agentId, payload.guestId), summary: '参加聚会' };
    case 'ResidentBorn':
      return {
        participants: participants(
          ...(Array.isArray(payload.partnerIds) ? payload.partnerIds.map((id) => textOf(id)) : []),
          isObject(payload.newResident) ? payload.newResident.residentId : undefined,
          payload.residentId,
        ),
        summary: '孩子出生',
      };
    case 'PregnancyStarted':
      return {
        participants: participants(
          ...(Array.isArray(payload.partnerIds) ? payload.partnerIds.map((id) => textOf(id)) : []),
          payload.carryingPartnerId,
        ),
        summary: '家中有了身孕',
      };
    case 'PublicOfficeAppointed':
      return {
        participants: participants(payload.residentId),
        summary: `公职任命：${str('officeId')}`,
      };
    case 'MigrantAccessGranted':
      return {
        participants: participants(payload.visitorId),
        summary: `外来人员准入许可：${str('occupation')}`,
      };
    case 'MigrantEmployed':
      return {
        participants: participants(payload.visitorId, payload.employerId),
        summary: `外来人员受雇：${str('occupation') || str('visitorId')}`,
      };
    default:
      return null;
  }
};

const SNAPSHOT_NAME = /^(\d{12})-([0-9a-f]{64})\.json$/;
function readLatestSnapshot(
  root: string,
  manifest: OpenSocietyManifest,
  manifestHash: string,
): { readonly sequence: number; readonly state: OpenSocietyState } | null {
  const directory = join(root, 'journal-snapshots');
  if (!existsSync(directory)) return null;
  let names: string[];
  try {
    names = readdirSync(directory).filter((name) => SNAPSHOT_NAME.test(name));
  } catch {
    return null;
  }
  names.sort((a, b) => Number(b.slice(0, 12)) - Number(a.slice(0, 12)));
  for (const name of names) {
    const match = SNAPSHOT_NAME.exec(name)!;
    const sequence = Number(match[1]);
    let bytes: Buffer;
    try {
      bytes = readFileSync(join(directory, name));
    } catch {
      continue;
    }
    if (createHash('sha256').update(bytes).digest('hex') !== match[2]) continue;
    let value: unknown;
    try {
      value = JSON.parse(bytes.toString('utf8'));
    } catch {
      continue;
    }
    if (!isObject(value)) continue;
    if (
      value.version !== 'society-journal-snapshot-v2' ||
      value.manifestHash !== manifestHash ||
      value.sequence !== sequence ||
      sequence < 1 ||
      typeof value.hash !== 'string' ||
      typeof value.indexSha256 !== 'string' ||
      !Number.isSafeInteger(value.end) ||
      !isObject(value.history) ||
      !isObject(value.state) ||
      value.state.revision !== sequence
    )
      continue;
    return {
      sequence,
      state: normalizeOpenSocietyState(value.state as unknown as OpenSocietyState, manifest),
    };
  }
  return null;
}

type ResidentFacts = {
  rejections: number;
  jobSubmitted: number;
  jobRejected: number;
  jobAccepted: number;
  jobAssigned: number;
  enterpriseJoined: number;
  enterpriseFounded: number;
  stalls: number;
  onlineOrders: number;
  clinics: number;
  illnessOnset: number;
  socialInteractions: number;
  resourceTransfers: number;
  careTransfers: number;
  gatherings: number;
  permits: number;
  landGrants: number;
  properties: number;
  deposits: number;
  tradeExecuted: number;
  officeAppointments: number;
};

const emptyResidentFacts = (): ResidentFacts => ({
  rejections: 0,
  jobSubmitted: 0,
  jobRejected: 0,
  jobAccepted: 0,
  jobAssigned: 0,
  enterpriseJoined: 0,
  enterpriseFounded: 0,
  stalls: 0,
  onlineOrders: 0,
  clinics: 0,
  illnessOnset: 0,
  socialInteractions: 0,
  resourceTransfers: 0,
  careTransfers: 0,
  gatherings: 0,
  permits: 0,
  landGrants: 0,
  properties: 0,
  deposits: 0,
  tradeExecuted: 0,
  officeAppointments: 0,
});

type TownScan = {
  readonly eventTypes: Map<string, number>;
  readonly timelineByResident: Map<string, TimelineEvent[]>;
  readonly factsByResident: Map<string, ResidentFacts>;
  readonly lifeSpineEvents: LifeSpineSourceEvent[];
  readonly rejectionRecords: readonly {
    readonly agentId: string;
    readonly commandType: string;
    readonly reason: string;
  }[];
  readonly rejectionCommands: Map<string, number>;
  readonly jobRejectionReasons: Map<string, number>;
  commits: number;
  eventCount: number;
  lastSequence: number;
  births: number;
  deaths: number;
  illnessOnsetTotal: number;
  illnessEnded: number;
  offerChangedEvents: number;
  commerceOrderCompleted: number;
  paymentReceiptRecorded: number;
  immigrationAccessGrants: number;
  immigrationEmployed: number;
  migrantConsidered: number;
  applicationsSubmitted: number;
  applicationsAccepted: number;
  applicationsRejected: number;
  jobAssignments: number;
  enterpriseMembersJoined: number;
  enterpriseMembersLeft: number;
  enterpriseMembersLaidOff: number;
  publicJobsLeft: number;
  enterprisesFounded: number;
  enterprisesClosed: number;
  enterprisesBankrupt: number;
  permitsApplied: number;
  permitsApproved: number;
  permitsDenied: number;
  landGrants: number;
  propertyRegistrations: number;
  leaseSigned: number;
  rentDue: number;
  leaseBreached: number;
  constructionStartedEvents: number;
  constructionCompletedEvents: number;
  networkUsageBilledEvents: number;
  billedAmountTotalCents: number;
  meterReadings: number;
  networkPeriodsSettled: number;
  marketStallsOpened: number;
  marketStallFeesTotalCents: number;
  onlineOrdersPlaced: number;
  onlineOrdersPickedUp: number;
  onlineListingsCreated: number;
  resourceTransfers: number;
  socialInteractions: number;
  householdCareTransfers: number;
  gatheringsOpened: number;
  gatheringsJoined: number;
  gatheringsPlayed: number;
  activityTimeByActivity: Map<string, number>;
  clinics: number;
};

function factsOf(scan: TownScan, id: string): ResidentFacts {
  let facts = scan.factsByResident.get(id);
  if (facts === undefined) {
    facts = emptyResidentFacts();
    scan.factsByResident.set(id, facts);
  }
  return facts;
}

function addTimeline(scan: TownScan, participants: readonly string[], item: TimelineEvent): void {
  for (const id of participants) {
    let list = scan.timelineByResident.get(id);
    if (list === undefined) {
      list = [];
      scan.timelineByResident.set(id, list);
    }
    list.push(item);
  }
}

function eventTypeOf(event: unknown): string {
  return isObject(event) ? textOf(event.type) : '';
}
function eventPayloadOf(event: unknown): Record<string, unknown> {
  return isObject(event) && isObject(event.payload) ? event.payload : {};
}
function eventAtOf(event: unknown, fallback: number): number {
  const at = isObject(event) ? finiteOf(event.occurredAt) : null;
  return at ?? fallback;
}
function commandOfRejection(payload: Record<string, unknown>): string {
  return (
    textOf(payload.commandType) || textOf(payload.capability) || textOf(payload.tool) || 'unknown'
  );
}
function reasonOfRejection(payload: Record<string, unknown>): string {
  return (
    textOf(payload.reason) ||
    textOf(payload.code) ||
    textOf(payload.message) ||
    'unspecified-reason'
  );
}
function permitStatusOf(payload: Record<string, unknown>): string {
  const permit = isObject(payload.permit) ? payload.permit : undefined;
  return (textOf(payload.status) || textOf(permit?.status) || '').toLowerCase();
}
function countLedgerGiftEntries(state: OpenSocietyState): number | null {
  const ledger = (state as unknown as Record<string, unknown>).ledger;
  if (!isObject(ledger)) return null;
  let count = 0;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!isObject(value)) return;
    if (typeof value.purpose === 'string' && value.purpose === 'gift') {
      count += 1;
      return;
    }
    for (const child of Object.values(value)) {
      if (Array.isArray(child) || isObject(child)) visit(child);
    }
  };
  visit(ledger.moneyPages);
  return count;
}

function isPrivateLoanAgreement(agreement: Record<string, unknown>): boolean {
  const templateId = textOf(agreement.templateId);
  if (templateId === 'loan') return true;
  if (templateId !== '') return false;
  if (!Array.isArray(agreement.legs) || agreement.legs.length !== 2) return false;
  const legs = agreement.legs.filter(isObject);
  if (legs.length !== 2) return false;
  const [first, second] = legs as [Record<string, unknown>, Record<string, unknown>];
  if (textOf(first.kind) !== 'pay' || textOf(second.kind) !== 'pay') return false;
  const amount = intOf(first.amountCents, -1);
  if (amount <= 0 || amount !== intOf(second.amountCents, -1)) return false;
  const from = textOf(first.from);
  const to = textOf(first.to);
  if (from === '' || to === '' || from === to) return false;
  if (from !== textOf(second.to) || to !== textOf(second.from)) return false;
  const firstDue = finiteOf(first.due) !== null;
  const secondDue = finiteOf(second.due) !== null;
  return firstDue !== secondDue;
}

function countPrivateLoanAgreementsAccepted(state: OpenSocietyState): number {
  const agreements = state.agreements?.agreements;
  if (agreements === undefined) return 0;
  let count = 0;
  for (const agreement of Object.values(agreements))
    if (
      isObject(agreement) &&
      textOf(agreement.status) === 'accepted' &&
      isPrivateLoanAgreement(agreement)
    )
      count += 1;
  return count;
}

function scanJournal(
  root: string,
  manifest: OpenSocietyManifest,
  manifestRaw: Record<string, unknown>,
  names: ReadonlyMap<string, string>,
): {
  readonly state: OpenSocietyState;
  readonly snapshotSequence: number | null;
  readonly scan: TownScan;
} {
  const snapshot = readLatestSnapshot(root, manifest, digest(manifestRaw));
  let state = snapshot === null ? initialOpenSocietyState(manifest) : snapshot.state;
  const scan: TownScan = {
    eventTypes: new Map(),
    timelineByResident: new Map(),
    factsByResident: new Map(),
    lifeSpineEvents: [],
    rejectionRecords: [],
    rejectionCommands: new Map(),
    jobRejectionReasons: new Map(),
    commits: 0,
    eventCount: 0,
    lastSequence: 0,
    births: 0,
    deaths: 0,
    illnessOnsetTotal: 0,
    illnessEnded: 0,
    offerChangedEvents: 0,
    commerceOrderCompleted: 0,
    paymentReceiptRecorded: 0,
    immigrationAccessGrants: 0,
    immigrationEmployed: 0,
    migrantConsidered: 0,
    applicationsSubmitted: 0,
    applicationsAccepted: 0,
    applicationsRejected: 0,
    jobAssignments: 0,
    enterpriseMembersJoined: 0,
    enterpriseMembersLeft: 0,
    enterpriseMembersLaidOff: 0,
    publicJobsLeft: 0,
    enterprisesFounded: 0,
    enterprisesClosed: 0,
    enterprisesBankrupt: 0,
    permitsApplied: 0,
    permitsApproved: 0,
    permitsDenied: 0,
    landGrants: 0,
    propertyRegistrations: 0,
    leaseSigned: 0,
    rentDue: 0,
    leaseBreached: 0,
    constructionStartedEvents: 0,
    constructionCompletedEvents: 0,
    networkUsageBilledEvents: 0,
    billedAmountTotalCents: 0,
    meterReadings: 0,
    networkPeriodsSettled: 0,
    marketStallsOpened: 0,
    marketStallFeesTotalCents: 0,
    onlineOrdersPlaced: 0,
    onlineOrdersPickedUp: 0,
    onlineListingsCreated: 0,
    resourceTransfers: 0,
    socialInteractions: 0,
    householdCareTransfers: 0,
    gatheringsOpened: 0,
    gatheringsJoined: 0,
    gatheringsPlayed: 0,
    activityTimeByActivity: new Map(),
    clinics: 0,
  };
  const rejectionRecords = scan.rejectionRecords as {
    agentId: string;
    commandType: string;
    reason: string;
  }[];
  let lifeSpineSeq = 0;
  let timelineOrder = 0;
  forEachCommittedRecord(root, (commit: OpenSocietyCommit) => {
    scan.commits += 1;
    scan.lastSequence = commit.sequence;
    const apply = snapshot === null || commit.sequence > snapshot.sequence;
    if (apply) state = applyOpenSocietyCommit(state, commit);
    const commitAt = finiteOf(commit.at) ?? 0;
    const worldEvents = Array.isArray(commit.worldEvents) ? commit.worldEvents : [];
    for (const [index, rawEvent] of worldEvents.entries()) {
      const event = rawEvent as unknown;
      const type = eventTypeOf(event);
      if (type === '') continue;
      scan.eventCount += 1;
      increment(scan.eventTypes, type);
      const payload = eventPayloadOf(event);
      const at = eventAtOf(event, commitAt);
      const sequence = commit.sequence;
      const order = timelineOrder++;
      if (LIFE_SPINE_EVENT_TYPES.has(type)) {
        lifeSpineSeq += 1;
        scan.lifeSpineEvents.push({
          eventId: `${commit.sequence}:${index}:${textOf(isObject(event) ? event.id : '')}`,
          seq: lifeSpineSeq,
          occurredAt: at,
          type,
          payload,
        });
      }
      const timeline = timelineOfEvent(isObject(event) ? event : {}, names);
      if (timeline !== null)
        addTimeline(scan, timeline.participants, {
          at,
          seq: sequence,
          order,
          type,
          summary: timeline.summary,
        });
      const participant = (key: string): string => textOf(payload[key]);
      switch (type) {
        case 'ActionRejected': {
          const agentId = participant('agentId') || commit.actorId;
          const commandType = commandOfRejection(payload);
          const reason = reasonOfRejection(payload);
          rejectionRecords.push({ agentId, commandType, reason });
          increment(scan.rejectionCommands, `${commandType}\u0000${reason}`);
          if (agentId !== '') factsOf(scan, agentId).rejections += 1;
          break;
        }
        case 'ResidentBorn':
          scan.births += 1;
          break;
        case 'AgentDied':
        case 'ResidentDied':
        case 'ResidentDeath':
          scan.deaths += 1;
          break;
        case 'MigrantConsidered':
          scan.migrantConsidered += 1;
          break;
        case 'MigrantAccessGranted':
          scan.immigrationAccessGrants += 1;
          break;
        case 'MigrantEmployed':
          scan.immigrationEmployed += 1;
          break;
        case 'JobApplicationSubmitted': {
          scan.applicationsSubmitted += 1;
          const id = participant('agentId');
          if (id !== '') factsOf(scan, id).jobSubmitted += 1;
          break;
        }
        case 'JobApplicationResolved': {
          const status = textOf(payload.status);
          const id = participant('agentId');
          if (status === 'accepted') {
            scan.applicationsAccepted += 1;
            if (id !== '') factsOf(scan, id).jobAccepted += 1;
          } else if (status === 'rejected') {
            scan.applicationsRejected += 1;
            if (id !== '') factsOf(scan, id).jobRejected += 1;
            increment(scan.jobRejectionReasons, textOf(payload.reason) || 'unspecified-reason');
          }
          break;
        }
        case 'JobAssigned': {
          scan.jobAssignments += 1;
          const id = participant('agentId');
          if (id !== '') factsOf(scan, id).jobAssigned += 1;
          break;
        }
        case 'EnterpriseMemberJoined': {
          scan.enterpriseMembersJoined += 1;
          const id = participant('agentId');
          if (id !== '') factsOf(scan, id).enterpriseJoined += 1;
          break;
        }
        case 'EnterpriseEmployeeLeft':
          scan.enterpriseMembersLeft += 1;
          break;
        case 'EnterpriseEmployeeLaidOff':
          scan.enterpriseMembersLaidOff += 1;
          break;
        case 'PublicJobLeft':
          scan.publicJobsLeft += 1;
          break;
        case 'EnterpriseFounded': {
          scan.enterprisesFounded += 1;
          const id = participant('ownerAgentId') || participant('agentId');
          if (id !== '') factsOf(scan, id).enterpriseFounded += 1;
          break;
        }
        case 'EnterpriseClosed':
          scan.enterprisesClosed += 1;
          break;
        case 'EnterpriseBankruptcyDeclared':
          scan.enterprisesBankrupt += 1;
          break;
        case 'DevelopmentPermitApplied':
          scan.permitsApplied += 1;
          {
            const id = participant('applicantId');
            if (id !== '') factsOf(scan, id).permits += 1;
          }
          break;
        case 'DevelopmentPermitDecided': {
          const status = permitStatusOf(payload);
          if (['approved', 'granted', 'accepted'].includes(status)) scan.permitsApproved += 1;
          else if (['denied', 'rejected', 'refused'].includes(status)) scan.permitsDenied += 1;
          break;
        }
        case 'LandGranted': {
          scan.landGrants += 1;
          const id = participant('granteeId');
          if (id !== '') factsOf(scan, id).landGrants += 1;
          break;
        }
        case 'PropertyRegistered': {
          scan.propertyRegistrations += 1;
          const id =
            participant('ownerId') ||
            participant('granteeId') ||
            participant('agentId') ||
            participant('residentId');
          if (id !== '') factsOf(scan, id).properties += 1;
          break;
        }
        case 'LeaseSigned':
          scan.leaseSigned += 1;
          break;
        case 'LeaseRentDue':
          scan.rentDue += 1;
          break;
        case 'LeaseBreached':
          scan.leaseBreached += 1;
          break;
        case 'ConstructionStarted':
        case 'HousingConstructionStarted':
        case 'HomeBuildStarted':
          scan.constructionStartedEvents += 1;
          break;
        case 'ConstructionCompleted':
        case 'HousingBuilt':
        case 'HomeBuilt':
        case 'HousingPurchased':
          scan.constructionCompletedEvents += 1;
          break;
        case 'NetworkUsageBilled':
          scan.networkUsageBilledEvents += 1;
          scan.billedAmountTotalCents += intOf(payload.amount);
          break;
        case 'MeterReadingRecorded':
          scan.meterReadings += 1;
          break;
        case 'NetworkPeriodSettled':
          scan.networkPeriodsSettled += 1;
          break;
        case 'MarketStallOpened': {
          scan.marketStallsOpened += 1;
          const stall = isObject(payload.stall) ? payload.stall : undefined;
          scan.marketStallFeesTotalCents += intOf(stall?.feeCents);
          const id = textOf(stall?.sellerId) || participant('sellerId');
          if (id !== '') factsOf(scan, id).stalls += 1;
          break;
        }
        case 'OnlineOrderPlaced': {
          scan.onlineOrdersPlaced += 1;
          const order = isObject(payload.order) ? payload.order : undefined;
          const id = textOf(order?.buyerId) || participant('buyerId');
          if (id !== '') factsOf(scan, id).onlineOrders += 1;
          break;
        }
        case 'OnlineOrderPickedUp':
          scan.onlineOrdersPickedUp += 1;
          break;
        case 'OnlineListingCreated':
          scan.onlineListingsCreated += 1;
          break;
        case 'ResourceTransferred': {
          scan.resourceTransfers += 1;
          for (const id of [participant('sourceAgentId'), participant('targetAgentId')])
            if (id !== '') factsOf(scan, id).resourceTransfers += 1;
          break;
        }
        case 'SocialInteractionCompleted': {
          scan.socialInteractions += 1;
          for (const id of [participant('sourceAgentId'), participant('targetAgentId')])
            if (id !== '') factsOf(scan, id).socialInteractions += 1;
          break;
        }
        case 'HouseholdCareTransferred': {
          scan.householdCareTransfers += 1;
          for (const id of [participant('payerId'), participant('beneficiaryId')])
            if (id !== '') factsOf(scan, id).careTransfers += 1;
          break;
        }
        case 'GatheringOpened': {
          scan.gatheringsOpened += 1;
          const gathering = isObject(payload.gathering) ? payload.gathering : undefined;
          const id = textOf(gathering?.hostId) || participant('hostId');
          if (id !== '') factsOf(scan, id).gatherings += 1;
          break;
        }
        case 'GatheringJoined':
          scan.gatheringsJoined += 1;
          break;
        case 'GatheringPlayed':
          scan.gatheringsPlayed += 1;
          break;
        case 'AgentActivityTimeCommitted': {
          const activity = textOf(payload.activity) || 'unknown';
          increment(scan.activityTimeByActivity, activity);
          break;
        }
        case 'TradeExecuted': {
          const id = participant('agentId');
          if (id !== '') factsOf(scan, id).tradeExecuted += 1;
          break;
        }
        case 'TimedDepositMade': {
          const id = participant('agentId');
          if (id !== '') factsOf(scan, id).deposits += 1;
          break;
        }
        case 'PublicOfficeAppointed': {
          const id = participant('residentId');
          if (id !== '') factsOf(scan, id).officeAppointments += 1;
          break;
        }
        case 'ResidentIllnessChanged': {
          const id = participant('agentId') || participant('residentId');
          if (textOf(payload.reason) === 'onset') {
            scan.illnessOnsetTotal += 1;
            if (id !== '') factsOf(scan, id).illnessOnset += 1;
          }
          if (textOf(payload.status) === 'ended') scan.illnessEnded += 1;
          break;
        }
        case 'ResidentCommerceCommitted': {
          const inner = Array.isArray(payload.events) ? payload.events : [];
          for (const item of inner) {
            if (!isObject(item)) continue;
            const innerType = textOf(item.type);
            if (innerType === 'OfferChanged') scan.offerChangedEvents += 1;
            else if (innerType === 'OrderChanged') {
              const order = isObject(item.order) ? item.order : undefined;
              const status = textOf(order?.status);
              if (['paid', 'completed', 'delivered', 'picked-up'].includes(status))
                scan.commerceOrderCompleted += 1;
            } else if (innerType === 'PaymentReceiptRecorded') {
              scan.paymentReceiptRecorded += 1;
            }
          }
          break;
        }
        case 'ClinicFeeCharged': {
          scan.clinics += 1;
          const id = participant('patientId');
          if (id !== '') factsOf(scan, id).clinics += 1;
          break;
        }
        default:
          break;
      }
    }
  });
  return { state, snapshotSequence: snapshot?.sequence ?? null, scan };
}

type TraceScan = {
  traces: number;
  readonly statuses: Map<string, number>;
  readonly ends: Map<string, number>;
  maxSteps: number;
  recallCalls: number;
  recallOk: number;
  rememberCalls: number;
  rememberOk: number;
  turnsWithPersonCards: number;
  personCards: number;
  readonly distinctPersonCardIds: Set<string>;
  readonly seenLines: Map<string, number>;
  readonly seenPlaceLines: Map<string, number>;
  readonly seenAppLines: Map<string, number>;
  readonly seenTurns: Map<string, number>;
  readonly seenPlaceTurns: Map<string, number>;
  readonly seenAppTurns: Map<string, number>;
};

function sectionText(content: string, headingPrefix: string): string | null {
  const lines = content.split('\n');
  let start = -1;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!.trimStart();
    if (line.startsWith(headingPrefix)) {
      start = index;
      break;
    }
  }
  if (start === -1) return null;
  const output: string[] = [];
  const first = lines[start]!.trimStart();
  const inline = first.startsWith(`${headingPrefix}：`)
    ? first.slice(headingPrefix.length + 1).trim()
    : first.startsWith(`${headingPrefix}:`)
      ? first.slice(headingPrefix.length + 1).trim()
      : '';
  if (inline !== '') output.push(inline);
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.trimStart().startsWith('【')) break;
    output.push(line);
  }
  return output.join('\n');
}

function scanTraces(root: string): TraceScan {
  const result: TraceScan = {
    traces: 0,
    statuses: new Map(),
    ends: new Map(),
    maxSteps: 0,
    recallCalls: 0,
    recallOk: 0,
    rememberCalls: 0,
    rememberOk: 0,
    turnsWithPersonCards: 0,
    personCards: 0,
    distinctPersonCardIds: new Set(),
    seenLines: new Map(),
    seenPlaceLines: new Map(),
    seenAppLines: new Map(),
    seenTurns: new Map(),
    seenPlaceTurns: new Map(),
    seenAppTurns: new Map(),
  };
  const agentRoot = join(root, 'agent');
  if (!existsSync(agentRoot)) return result;
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = readdirSync(agentRoot, { withFileTypes: true });
  } catch {
    return result;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = join(agentRoot, entry.name);
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    files.sort((a, b) => a.localeCompare(b));
    for (const file of files) {
      if (!/^turn-.*\.json$/u.test(file) || file.includes('-attempt-')) continue;
      let trace: unknown;
      try {
        trace = JSON.parse(readFileSync(join(dir, file), 'utf8'));
      } catch {
        continue;
      }
      if (!isObject(trace)) continue;
      result.traces += 1;
      increment(result.statuses, textOf(trace.status) || 'unknown');
      increment(result.ends, textOf(trace.end) || 'unknown');
      const steps = Array.isArray(trace.steps) ? trace.steps.length : 0;
      if (steps > result.maxSteps) result.maxSteps = steps;
      const messages = Array.isArray(trace.messages) ? trace.messages : [];
      let userContent: string | null = null;
      const appMenuLines: string[] = [];
      for (const message of messages) {
        if (!isObject(message)) continue;
        if (message.role === 'user' && userContent === null && typeof message.content === 'string')
          userContent = message.content;
        if (message.role !== 'tool') continue;
        const capability = textOf(message.capability);
        const tool = textOf(message.tool);
        const recall = capability === 'memory.recall' || (capability === '' && tool === 'recall');
        const remember =
          capability === 'memory.remember' || (capability === '' && tool === 'remember');
        if (recall) {
          result.recallCalls += 1;
          if (message.ok === true) result.recallOk += 1;
        }
        if (remember) {
          result.rememberCalls += 1;
          if (message.ok === true) result.rememberOk += 1;
        }
        if (capability === 'affordances.look' || tool === 'look') {
          let output: unknown = message.output;
          if (typeof output === 'string') {
            try {
              output = JSON.parse(output) as unknown;
            } catch {
              output = undefined;
            }
          }
          const data = isObject(output) && isObject(output.data) ? output.data : undefined;
          const menu = data !== undefined && Array.isArray(data.menu) ? data.menu : [];
          for (const item of menu) {
            if (typeof item !== 'string') continue;
            const line = item.trim();
            if (/^\[[^\]]+\]\s/u.test(line)) appMenuLines.push(line);
          }
        }
      }
      if (userContent !== null) {
        const people = sectionText(userContent, '【见到某人】');
        if (people !== null) {
          let cardsThisTurn = 0;
          for (const rawLine of people.split('\n')) {
            const line = rawLine.trim();
            if (line === '') continue;
            const match = /^([^（\n]+?)（([^（）\n]+)）；/u.exec(line);
            if (match === null) continue;
            cardsThisTurn += 1;
            result.distinctPersonCardIds.add(match[2]!.trim());
          }
          if (cardsThisTurn > 0) {
            result.turnsWithPersonCards += 1;
            result.personCards += cardsThisTurn;
          }
        }
      }
      const menu = userContent === null ? null : sectionText(userContent, '【此处可做】');
      const placeMenuLines =
        menu === null
          ? []
          : menu
              .split('\n')
              .map((line) => line.trim())
              .filter((line) => /^\[[^\]]+\]\s/u.test(line));
      for (const pattern of SEEN_PATTERNS) {
        let placeHits = 0;
        for (const line of placeMenuLines) if (pattern.pattern.test(line)) placeHits += 1;
        let appHits = 0;
        for (const line of appMenuLines) if (pattern.pattern.test(line)) appHits += 1;
        if (placeHits > 0) {
          increment(result.seenPlaceLines, pattern.id, placeHits);
          increment(result.seenPlaceTurns, pattern.id);
        }
        if (appHits > 0) {
          increment(result.seenAppLines, pattern.id, appHits);
          increment(result.seenAppTurns, pattern.id);
        }
        if (placeHits > 0 || appHits > 0) {
          increment(result.seenLines, pattern.id, placeHits + appHits);
          increment(result.seenTurns, pattern.id);
        }
      }
    }
  }
  return result;
}

type MemoryScan = {
  logFiles: number;
  skippedLines: number;
  v2LogFiles: number;
  episodes: number;
  jots: number;
  turningPoints: number;
  consolidationsTotal: number;
  consolidationsAccepted: number;
  acceptedWithPeopleCards: number;
  acceptedPeopleCardTotal: number;
  latestWithAccepted: number;
  latestWithPeopleCards: number;
};

function isV2MemoryEvent(event: MemoryEvent): boolean {
  if (event.type === 'jot' || event.type === 'consolidation') return true;
  if (event.type !== 'episode') return false;
  return (
    event.turningPoint === true ||
    event.provenance !== undefined ||
    event.nature !== undefined ||
    event.places !== undefined ||
    event.relatedSeqs !== undefined ||
    event.occurredAt !== undefined ||
    event.validUntil !== undefined ||
    event.supersededBy !== undefined
  );
}

function rangeOf(
  values: readonly { readonly day: number; readonly value: number | null }[],
): NumericRange {
  const clean = values
    .filter((entry): entry is { day: number; value: number } => entry.value !== null)
    .map((entry) => ({ day: entry.day, value: entry.value }));
  if (clean.length === 0) return { count: 0, min: null, max: null, values: [] };
  return {
    count: clean.length,
    min: Math.min(...clean.map((entry) => entry.value)),
    max: Math.max(...clean.map((entry) => entry.value)),
    values: clean,
  };
}

function diversitySummaryOf(root: string, days: number): DiversitySummary {
  const report = exportDiversityReport({ root, days });
  const daily = report.daily.map((day) => ({
    day: day.day,
    pricingCv: day.pricing.overallDispersion.coefficientOfVariation,
    orderSpendCv: day.consumptionSavings.orderSpendDispersion.coefficientOfVariation,
    paymentOutflowCv: day.consumptionSavings.paymentOutflowDispersion.coefficientOfVariation,
    savingsNetCv: day.consumptionSavings.savingsNetDispersion.coefficientOfVariation,
    activityEntropy: day.activityOccupation.activityEntropy.entropy,
    activityNormalizedEntropy: day.activityOccupation.activityEntropy.normalizedEntropy,
    occupationEntropy: day.activityOccupation.occupationEntropy.entropy,
    occupationNormalizedEntropy: day.activityOccupation.occupationEntropy.normalizedEntropy,
    wordBagJaccard: day.echoing.wordBagJaccardMean,
    ngramJaccard: day.echoing.ngramJaccardMean,
    replies: day.echoing.replies,
    adjacentWakePairs: day.echoing.adjacentWakePairs,
  }));
  return {
    version: report.version || DIVERSITY_REPORT_VERSION,
    requestedDays: report.requestedDays,
    fromDay: report.fromDay,
    toDay: report.toDay,
    dataDays: report.dataDays,
    sourceDigest: report.sourceDigestAfter,
    ranges: {
      pricingCv: rangeOf(daily.map((d) => ({ day: d.day, value: d.pricingCv }))),
      orderSpendCv: rangeOf(daily.map((d) => ({ day: d.day, value: d.orderSpendCv }))),
      paymentOutflowCv: rangeOf(daily.map((d) => ({ day: d.day, value: d.paymentOutflowCv }))),
      savingsNetCv: rangeOf(daily.map((d) => ({ day: d.day, value: d.savingsNetCv }))),
      activityEntropy: rangeOf(daily.map((d) => ({ day: d.day, value: d.activityEntropy }))),
      occupationEntropy: rangeOf(daily.map((d) => ({ day: d.day, value: d.occupationEntropy }))),
      wordBagJaccard: rangeOf(daily.map((d) => ({ day: d.day, value: d.wordBagJaccard }))),
      ngramJaccard: rangeOf(daily.map((d) => ({ day: d.day, value: d.ngramJaccard }))),
    },
    daily,
    aggregate: report.aggregate,
  };
}

function manifestHasFeature(manifest: Record<string, unknown>, feature: string): boolean {
  for (const [key, value] of Object.entries(manifest))
    if (key.startsWith('enabled') && key.endsWith('Features') && Array.isArray(value))
      if (value.includes(feature)) return true;
  return false;
}

function rejectionCounts(
  records: TownScan['rejectionRecords'],
  options: {
    readonly commands?: ReadonlySet<string>;
    readonly pattern?: RegExp;
  },
): {
  readonly count: number;
  readonly reasons: Map<string, number>;
  readonly commands: Set<string>;
} {
  const reasons = new Map<string, number>();
  const commands = new Set<string>();
  let count = 0;
  for (const record of records) {
    const matchesCommand = options.commands?.has(record.commandType) ?? false;
    const matchesPattern =
      options.pattern !== undefined &&
      (options.pattern.test(record.commandType) || options.pattern.test(record.reason));
    if (!matchesCommand && !matchesPattern) continue;
    count += 1;
    commands.add(record.commandType);
    increment(reasons, record.reason);
  }
  return { count, reasons, commands };
}

function buildFunnels(input: {
  readonly scan: TownScan;
  readonly traces: TraceScan;
  readonly state: OpenSocietyState;
  readonly world: Record<string, unknown>;
  readonly ledgerGiftEntries: number | null;
  readonly leisureGameHoursEntries: number;
  readonly renqingEnabled: boolean;
}): readonly FunnelRow[] {
  const { scan, traces } = input;
  const count = (type: string): number => scan.eventTypes.get(type) ?? 0;
  const seen = (id: string): FunnelRow['seen'] => ({
    menuLines: traces.seenLines.get(id) ?? 0,
    turns: traces.seenTurns.get(id) ?? 0,
    placeMenuLines: traces.seenPlaceLines.get(id) ?? 0,
    placeTurns: traces.seenPlaceTurns.get(id) ?? 0,
    appMenuLines: traces.seenAppLines.get(id) ?? 0,
    appTurns: traces.seenAppTurns.get(id) ?? 0,
    basis:
      'turn 轨迹【此处可做】地点菜单 + look(app) 返回 data.menu 的菜单行关键词近似（place 与 app 合并计 menuLines/turns，turns 按同一 turn 去重；不是完整机会数）',
  });
  const jobRej = rejectionCounts(scan.rejectionRecords, {
    commands: new Set(['AgentApplyJob']),
    pattern: /apply.?job|应聘|求职|job.?application/iu,
  });
  const housingRej = rejectionCounts(scan.rejectionRecords, {
    commands: new Set(['AgentBuildHousing']),
    pattern: /\b(housing|permit|lease|rent)\b|盖房|建房|租房|许可/u,
  });
  const medicalRej = rejectionCounts(scan.rejectionRecords, {
    commands: new Set(['AgentSeeDoctor']),
    pattern: /doctor|clinic|medical|看病|就医/iu,
  });
  const loanRej = rejectionCounts(scan.rejectionRecords, {
    pattern: /loan|borrow|credit|repay|debt|借款|贷款|还款/iu,
  });
  const shopRej = rejectionCounts(scan.rejectionRecords, {
    commands: new Set([
      'AgentFundEnterprise',
      'AgentSetProductionLine',
      'AgentImportCommodity',
      'AgentProduce',
    ]),
  });
  const stallRej = rejectionCounts(scan.rejectionRecords, {
    pattern: /stall|market.?day|摆摊|摊位/iu,
  });
  const onlineRej = rejectionCounts(scan.rejectionRecords, {
    commands: new Set(['AgentOnlineTrade']),
    pattern: /\b(online|order|parcel)\b|快递|网购/u,
  });
  const renqingRej = rejectionCounts(scan.rejectionRecords, {
    commands: new Set(['AgentGiveResource']),
    pattern: /participants must be co-located|gift|renqing|transfer|人情|随礼|礼物/iu,
  });
  const leisureRej = rejectionCounts(scan.rejectionRecords, {
    pattern: /leisure|gathering|game|chess|card|牌局|棋|休闲|聚会/iu,
  });

  const rows: FunnelRow[] = [];
  const loanEventSuccesses =
    count('LoanIssued') + count('LoanRepaid') + count('LoanRepaymentMade') + count('LoansSettled');
  rows.push({
    id: 'job',
    title: '找工作 / 应聘',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'job')!.opportunities,
    seen: seen('job'),
    attempts: scan.applicationsSubmitted + jobRej.count,
    successes: scan.applicationsAccepted,
    failures: scan.applicationsRejected + jobRej.count,
    breakdown: {
      applicationsSubmitted: scan.applicationsSubmitted,
      applicationsResolvedAccepted: scan.applicationsAccepted,
      applicationsResolvedRejected: scan.applicationsRejected,
      jobAssignments: scan.jobAssignments,
      enterpriseMembersJoined: scan.enterpriseMembersJoined,
      publicJobsLeft: scan.publicJobsLeft,
      rejectedActions: jobRej.count,
    },
    topStallsOrRejections: topEntries(
      { counts: scan.jobRejectionReasons, source: 'JobApplicationResolved' },
      { counts: jobRej.reasons, source: 'ActionRejected' },
    ),
    dataScope: SEEN_PATTERNS.find((p) => p.id === 'job')!.dataScope,
  });

  rows.push({
    id: 'housing',
    title: '租房 / 建房',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'housing')!.opportunities,
    seen: seen('housing'),
    attempts:
      scan.permitsApplied + scan.leaseSigned + scan.constructionStartedEvents + housingRej.count,
    successes: scan.permitsApproved + scan.constructionCompletedEvents,
    failures: scan.permitsDenied + housingRej.count,
    breakdown: {
      permitsApplied: scan.permitsApplied,
      permitsApproved: scan.permitsApproved,
      permitsDenied: scan.permitsDenied,
      landGrants: scan.landGrants,
      propertyRegistrations: scan.propertyRegistrations,
      leaseSigned: scan.leaseSigned,
      rentDue: scan.rentDue,
      leaseBreached: scan.leaseBreached,
      constructionStartedEvents: scan.constructionStartedEvents,
      constructionCompletedEvents: scan.constructionCompletedEvents,
      rejectedActions: housingRej.count,
    },
    topStallsOrRejections: topEntries({ counts: housingRej.reasons, source: 'ActionRejected' }),
    dataScope: SEEN_PATTERNS.find((p) => p.id === 'housing')!.dataScope,
  });

  rows.push({
    id: 'medical',
    title: '看病 / 买药',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'medical')!.opportunities,
    seen: seen('medical'),
    attempts: scan.clinics + medicalRej.count,
    successes: scan.clinics,
    failures: medicalRej.count,
    breakdown: {
      illnessOnset: scan.illnessOnsetTotal,
      illnessEnded: scan.illnessEnded,
      clinicFeeCharged: scan.clinics,
      rejectedActions: medicalRej.count,
    },
    topStallsOrRejections: topEntries({ counts: medicalRej.reasons, source: 'ActionRejected' }),
    dataScope: SEEN_PATTERNS.find((p) => p.id === 'medical')!.dataScope,
  });

  const bank = isObject(input.world.bank) ? input.world.bank : undefined;
  const activeLoans = isObject(bank?.loans)
    ? Object.values(bank.loans).filter((loan) => isObject(loan) && textOf(loan.status) === 'active')
        .length
    : 0;
  rows.push({
    id: 'loan',
    title: '贷款 / 还款',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'loan')!.opportunities,
    seen: seen('loan'),
    attempts: loanEventSuccesses + loanRej.count,
    successes: loanEventSuccesses,
    failures: loanRej.count,
    breakdown: {
      activeLoansInBank: activeLoans,
      privateLoanAgreementsAccepted: countPrivateLoanAgreementsAccepted(input.state),
      timedDeposits: count('TimedDepositMade'),
      timedWithdrawals: count('TimedWithdrawalMade'),
      depositInterestPaid: count('TimeWeightedDepositInterestPaid'),
      rejectedActions: loanRej.count,
    },
    topStallsOrRejections: topEntries({ counts: loanRej.reasons, source: 'ActionRejected' }),
    dataScope: SEEN_PATTERNS.find((p) => p.id === 'loan')!.dataScope,
  });

  const enterpriseProductionLines = count('EnterpriseProductionLineSet');
  const enterpriseFunded = count('EnterpriseFunded');
  const shopCommitSuccesses =
    scan.enterprisesFounded +
    enterpriseProductionLines +
    enterpriseFunded +
    scan.offerChangedEvents;
  rows.push({
    id: 'shop',
    title: '开店 / 进货',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'shop')!.opportunities,
    seen: seen('shop'),
    attempts: shopCommitSuccesses + shopRej.count,
    successes: shopCommitSuccesses,
    failures: shopRej.count,
    breakdown: {
      enterpriseFounded: scan.enterprisesFounded,
      enterpriseProductionLineSet: enterpriseProductionLines,
      enterpriseFunded,
      offerChangedEvents: scan.offerChangedEvents,
      commerceOrdersPaidOrCompleted: scan.commerceOrderCompleted,
      paymentReceiptRecorded: scan.paymentReceiptRecorded,
      rejectedActions: shopRej.count,
    },
    topStallsOrRejections: topEntries({ counts: shopRej.reasons, source: 'ActionRejected' }),
    dataScope: SEEN_PATTERNS.find((p) => p.id === 'shop')!.dataScope,
  });

  rows.push({
    id: 'stall',
    title: '摆摊 / 赶集',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'stall')!.opportunities,
    seen: seen('stall'),
    attempts: scan.marketStallsOpened + stallRej.count,
    successes: scan.marketStallsOpened,
    failures: stallRej.count,
    breakdown: {
      marketStallsOpened: scan.marketStallsOpened,
      marketStallFeesTotalCents: scan.marketStallFeesTotalCents,
      rejectedActions: stallRej.count,
    },
    topStallsOrRejections: topEntries({ counts: stallRej.reasons, source: 'ActionRejected' }),
    dataScope: SEEN_PATTERNS.find((p) => p.id === 'stall')!.dataScope,
  });

  const online = isObject(input.world.onlineTrade) ? input.world.onlineTrade : undefined;
  const onlineOrders = isObject(online?.orders) ? online.orders : {};
  const onlineStatuses: Record<string, number> = {};
  for (const order of Object.values(onlineOrders))
    if (isObject(order)) {
      const status = textOf(order.status) || 'unknown';
      onlineStatuses[status] = (onlineStatuses[status] ?? 0) + 1;
    }
  const inTransit = onlineStatuses['in-transit'] ?? 0;
  const statePickedUp = onlineStatuses['picked-up'] ?? 0;
  rows.push({
    id: 'online',
    title: '网购 / 取货',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'online')!.opportunities,
    seen: seen('online'),
    attempts: scan.onlineOrdersPlaced + onlineRej.count,
    successes: scan.onlineOrdersPlaced,
    failures: onlineRej.count,
    breakdown: {
      onlineOrdersPlaced: scan.onlineOrdersPlaced,
      onlineOrdersPickedUpEvents: scan.onlineOrdersPickedUp,
      onlineListingsCreated: scan.onlineListingsCreated,
      stateOrdersInTransit: inTransit,
      stateOrdersPickedUp: statePickedUp,
      rejectedActions: onlineRej.count,
    },
    topStallsOrRejections: topEntries({ counts: onlineRej.reasons, source: 'ActionRejected' }),
    dataScope: SEEN_PATTERNS.find((p) => p.id === 'online')!.dataScope,
  });

  const renqingSuccesses =
    scan.resourceTransfers +
    scan.socialInteractions +
    scan.householdCareTransfers +
    scan.gatheringsOpened +
    scan.gatheringsJoined;
  rows.push({
    id: 'renqing',
    title: '人情 / 随礼 / 宴席',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'renqing')!.opportunities,
    seen: seen('renqing'),
    attempts: renqingSuccesses + renqingRej.count,
    successes: renqingSuccesses,
    failures: renqingRej.count,
    breakdown: {
      resourceTransferred: scan.resourceTransfers,
      socialInteractionCompleted: scan.socialInteractions,
      householdCareTransferred: scan.householdCareTransfers,
      gatheringsOpened: scan.gatheringsOpened,
      gatheringsJoined: scan.gatheringsJoined,
      ledgerGiftEntries: input.ledgerGiftEntries ?? 0,
      renqingFeatureEnabled: input.renqingEnabled ? 1 : 0,
      rejectedActions: renqingRej.count,
    },
    topStallsOrRejections: topEntries({ counts: renqingRej.reasons, source: 'ActionRejected' }),
    dataScope:
      SEEN_PATTERNS.find((p) => p.id === 'renqing')!.dataScope +
      (input.renqingEnabled
        ? ''
        : '；本档 manifest 未开启 renqing-customs-v1，随礼/活动账本未启用'),
  });

  const participationActivityEvents = scan.activityTimeByActivity.get('participation') ?? 0;
  let leisureActivityEvents = 0;
  for (const [activity, n] of scan.activityTimeByActivity)
    if (
      activity !== 'participation' &&
      /leisure|play|game|chess|card|棋|牌|休闲|娱乐/iu.test(activity)
    )
      leisureActivityEvents += n;
  let legacyLeisureEvents = 0;
  for (const type of scan.eventTypes.keys())
    if (/^(Game|Chess|Card|Leisure)/u.test(type)) legacyLeisureEvents += count(type);
  const leisureEventSuccesses =
    scan.gatheringsOpened +
    scan.gatheringsJoined +
    scan.gatheringsPlayed +
    participationActivityEvents +
    leisureActivityEvents +
    legacyLeisureEvents;
  rows.push({
    id: 'leisure',
    title: '棋牌 / 休闲',
    opportunities: SEEN_PATTERNS.find((p) => p.id === 'leisure')!.opportunities,
    seen: seen('leisure'),
    attempts: leisureEventSuccesses + leisureRej.count,
    successes: leisureEventSuccesses,
    failures: leisureRej.count,
    breakdown: {
      gatheringsOpened: scan.gatheringsOpened,
      gatheringsJoined: scan.gatheringsJoined,
      participationActivityEvents,
      gatheringsPlayed: scan.gatheringsPlayed,
      leisureGameHoursEntries: input.leisureGameHoursEntries,
      leisureActivityEvents,
      rejectedActions: leisureRej.count,
    },
    topStallsOrRejections: topEntries({ counts: leisureRej.reasons, source: 'ActionRejected' }),
    dataScope: SEEN_PATTERNS.find((p) => p.id === 'leisure')!.dataScope,
  });
  return rows;
}

type Candidate = {
  readonly id: string;
  readonly displayName: string;
  readonly facts: ResidentFacts;
  readonly initialAgent: Record<string, unknown> | undefined;
  readonly finalAgent: Record<string, unknown> | undefined;
  readonly initialJob: string | null;
  readonly finalJob: string | null;
  readonly initialCash: number | null;
  readonly finalCash: number | null;
  readonly cashDelta: number | null;
  readonly alive: boolean;
  readonly leftTown: boolean;
  readonly ownedActive: number;
  readonly ownedAny: number;
  readonly adult: boolean;
};

const POSITIVE_RULE =
  '确定性选取规则（只用于挑出一个客观进展案例，不评分、不排名、不判断好坏）：在仍在镇上的成年/老年居民中，先取有客观进展事实且现金余额不低于初始现金（若没有则退为有进展事实者，再退为全部在镇者），再按固定客观事实顺序取（本档创立企业 > 获聘/岗位申请获准/企业入职 > 摆摊/网购 > 许可/地块/产权 > 社交往来/物资转移/照护/聚会 > 拥有在营企业 > 现金净增），并列时依次比较现金余额差、社交往来次数、居民 ID 字典序。现金余额差只反映现金账户，不是完整净资产核算。';
const SETBACK_RULE =
  '确定性选取规则（只用于挑出一个客观受挫/退出案例，不评分、不排名、不判断好坏）：在成年/老年居民中按固定客观事实顺序取（离镇/退出 > 岗位申请被拒次数 > ActionRejected 次数 > 现金余额净减少 > 成年无业），并列时依次比较现金余额降幅、居民 ID 字典序。现金余额差只反映现金账户，不是完整净资产核算（例如转为定期存款会减少现金余额但不等于资产损失）。';

function buildDossier(input: {
  readonly root: string;
  readonly candidate: Candidate;
  readonly selection: ResidentDossier['selection'];
  readonly selectionRule: string;
  readonly selectionFacts: readonly string[];
  readonly timeline: readonly TimelineEvent[];
  readonly lifeSpineEvents: readonly LifeSpineSourceEvent[];
  readonly clockNowMs: number;
  readonly dayLengthMs: number;
}): ResidentDossier {
  const { candidate, dayLengthMs } = input;
  const label = (at: number) => dayClock(at, dayLengthMs);
  const events = input.timeline
    .slice()
    .sort((a, b) => a.at - b.at || a.seq - b.seq || a.order - b.order)
    .slice(0, 120)
    .map((event) => ({ ...event }));
  const lifeSpine = projectLifeSpine({
    actorId: candidate.id,
    events: input.lifeSpineEvents,
    now: input.clockNowMs,
  })
    .slice(-40)
    .map((milestone) => {
      const longitude = label(milestone.occurredAt);
      return {
        ref: `L${milestone.seq}`,
        seq: milestone.seq,
        occurredAt: milestone.occurredAt,
        day: longitude.day,
        clock: longitude.clock,
        category: milestone.category,
        text: milestone.text,
        ...(milestone.invalidatedAt === undefined
          ? {}
          : { invalidatedAt: milestone.invalidatedAt }),
      };
    });
  const agentDirectory = join(input.root, 'agent', candidate.id);
  const logPresent = existsSync(join(agentDirectory, 'memory.jsonl'));
  const log = readMemoryLog(agentDirectory);
  const jots = log.events.filter((event): event is Jot => event.type === 'jot');
  const episodes = log.events.filter((event): event is Episode => event.type === 'episode');
  const consolidations = log.events.filter(
    (event): event is Consolidation & { accepted: true } =>
      event.type === 'consolidation' && event.accepted,
  );
  const v2Available = log.events.some(isV2MemoryEvent);
  const latestConsolidation =
    consolidations.length === 0
      ? null
      : consolidations.reduce((latest, item) => (item.at >= latest.at ? item : latest));
  const turningEvents = [...jots, ...episodes]
    .filter((event) => event.turningPoint === true)
    .sort((a, b) => a.at - b.at || a.seq - b.seq);
  const latestJots = jots
    .slice()
    .sort((a, b) => a.at - b.at || a.seq - b.seq)
    .slice(-8)
    .map((jot) => {
      const time = label(jot.at);
      return {
        seq: jot.seq,
        at: jot.at,
        day: time.day,
        clock: time.clock,
        text: jot.text,
        turningPoint: jot.turningPoint === true,
        ...(jot.when === undefined ? {} : { when: jot.when }),
        ...(jot.provenance === undefined ? {} : { provenance: jot.provenance }),
        ...(jot.nature === undefined ? {} : { nature: jot.nature }),
      };
    });
  const memoryNote = !logPresent
    ? '源档案没有该居民的 memory.jsonl；不伪造记忆摘录。'
    : !v2Available
      ? '源档案有旧版连续性记忆日志，但没有 resident-memory-v2 的 jot/consolidation 或转折标记；不伪造 v2 记忆摘录。'
      : consolidations.length === 0
        ? '有 resident-memory-v2 日志，但尚未观测到已接受的睡眠整理四块。'
        : '以下摘录均为居民私人记忆日志中的自述文本，不是镇方事实或裁决；仅并列展示，不评价真伪或好坏。';
  return {
    selection: input.selection,
    selectionRule: input.selectionRule,
    selectionFacts: input.selectionFacts,
    residentId: candidate.id,
    displayName: candidate.displayName,
    lifeStage:
      candidate.finalAgent === undefined ? null : textOf(candidate.finalAgent.lifeStage) || null,
    alive: candidate.alive,
    leftTown: candidate.leftTown,
    initialJob: candidate.initialJob,
    finalJob: candidate.finalJob,
    initialCashCents: candidate.initialCash,
    finalCashCents: candidate.finalCash,
    cashDeltaCents: candidate.cashDelta,
    timeline: events,
    lifeSpine,
    memory: {
      logPresent,
      v2Available,
      events: log.events.length,
      skippedLines: log.skipped,
      jots: latestJots,
      turningPoints: turningEvents.slice(-8).map((event) => {
        const time = label(event.at);
        return {
          source: event.type === 'jot' ? 'jot' : 'episode',
          ref: `${event.type === 'jot' ? 'J' : 'E'}${event.seq}`,
          at: event.at,
          day: time.day,
          clock: time.clock,
          text: event.text,
        };
      }),
      latestConsolidation:
        latestConsolidation === null
          ? null
          : (() => {
              const time = label(latestConsolidation.at);
              return {
                at: latestConsolidation.at,
                day: time.day,
                clock: time.clock,
                blocks: latestConsolidation.blocks,
              };
            })(),
      note: memoryNote,
    },
  };
}

function selectionFactsOf(candidate: Candidate): string[] {
  const facts = candidate.facts;
  const parts: string[] = [];
  if (candidate.finalJob !== null) parts.push(`最终职业：${candidate.finalJob}`);
  else if (candidate.adult) parts.push('最终无职业（成年/老年）');
  if (facts.enterpriseFounded > 0) parts.push(`创立企业事件 ${facts.enterpriseFounded} 次`);
  if (candidate.ownedActive > 0) parts.push(`拥有在营企业 ${candidate.ownedActive} 家`);
  if (facts.jobSubmitted > 0) parts.push(`提交岗位申请 ${facts.jobSubmitted} 次`);
  if (facts.jobAccepted > 0) parts.push(`岗位申请获准 ${facts.jobAccepted} 次`);
  if (facts.jobRejected > 0) parts.push(`岗位申请被拒 ${facts.jobRejected} 次`);
  if (facts.enterpriseJoined > 0) parts.push(`加入企业 ${facts.enterpriseJoined} 次`);
  if (facts.stalls > 0) parts.push(`摆摊 ${facts.stalls} 次`);
  if (facts.onlineOrders > 0) parts.push(`网上下单 ${facts.onlineOrders} 次`);
  if (facts.clinics > 0) parts.push(`就医缴费 ${facts.clinics} 次`);
  if (facts.illnessOnset > 0) parts.push(`发病 ${facts.illnessOnset} 次`);
  if (facts.socialInteractions > 0) parts.push(`社交互动 ${facts.socialInteractions} 次`);
  if (facts.resourceTransfers > 0) parts.push(`物资转移 ${facts.resourceTransfers} 次`);
  if (facts.careTransfers > 0) parts.push(`家庭照护转账 ${facts.careTransfers} 次`);
  if (facts.gatherings > 0) parts.push(`发起聚会 ${facts.gatherings} 次`);
  if (facts.permits > 0) parts.push(`开发许可申请 ${facts.permits} 次`);
  if (facts.landGrants > 0) parts.push(`获批地块 ${facts.landGrants} 次`);
  if (facts.properties > 0) parts.push(`产权登记 ${facts.properties} 次`);
  if (facts.deposits > 0) parts.push(`定期存款 ${facts.deposits} 次`);
  if (facts.rejections > 0) parts.push(`ActionRejected ${facts.rejections} 次`);
  if (facts.officeAppointments > 0) parts.push(`公职任命 ${facts.officeAppointments} 次`);
  if (candidate.cashDelta !== null)
    parts.push(
      `现金 ${yuan(candidate.initialCash)} → ${yuan(candidate.finalCash)}（差额 ${candidate.cashDelta >= 0 ? '+' : ''}${yuan(candidate.cashDelta)}）`,
    );
  else parts.push(`现金 ${yuan(candidate.initialCash)} → 无最终账户记录`);
  if (candidate.leftTown) parts.push('已登记离镇/退出');
  if (!candidate.alive) parts.push('最终不在镇上的存活居民中');
  return parts;
}

function buildDossiers(input: {
  readonly root: string;
  readonly manifestRaw: Record<string, unknown>;
  readonly state: OpenSocietyState;
  readonly scan: TownScan;
  readonly names: ReadonlyMap<string, string>;
  readonly explicitResidents: readonly string[] | undefined;
  readonly clockNowMs: number;
  readonly dayLengthMs: number;
}): { readonly selectionRule: string; readonly residents: readonly ResidentDossier[] } {
  const { manifestRaw, state, scan, names, dayLengthMs } = input;
  const world = state.world as unknown as Record<string, unknown>;
  const initialWorld = isObject(manifestRaw.initialWorld) ? manifestRaw.initialWorld : {};
  const initialAgents = recordsOf(initialWorld.agents);
  const finalAgents = recordsOf(world.agents);
  const enterprises = recordsOf(world.enterprises);
  const arrivedResidents = recordsOf(
    (state as unknown as Record<string, unknown>).arrivedResidents,
  );
  const exits =
    isObject(world.residentExits) && isObject(world.residentExits.records)
      ? world.residentExits.records
      : {};
  const runtimeResidents = isObject((state as unknown as Record<string, unknown>).residents)
    ? ((state as unknown as Record<string, unknown>).residents as Record<string, unknown>)
    : {};
  const knownIds = new Set<string>([
    ...names.keys(),
    ...Object.keys(initialAgents),
    ...Object.keys(finalAgents),
    ...Object.keys(arrivedResidents),
  ]);
  const ownersActive = new Map<string, number>();
  const ownersAny = new Map<string, number>();
  for (const enterprise of Object.values(enterprises)) {
    const owner = textOf(enterprise.ownerAgentId);
    if (owner === '') continue;
    increment(ownersAny, owner);
    if (textOf(enterprise.status) === 'active') increment(ownersActive, owner);
  }
  const allCandidates: Candidate[] = [...knownIds]
    .sort((a, b) => a.localeCompare(b))
    .map((id) => {
      const initialAgent = initialAgents[id];
      const finalAgent = finalAgents[id];
      const runtime = isObject(runtimeResidents[id]) ? runtimeResidents[id] : undefined;
      const deceased = runtime !== undefined && isObject(runtime.deceased);
      const leftTown =
        isObject(exits[id]) || (finalAgent === undefined && initialAgent !== undefined);
      const alive = finalAgent !== undefined && !deceased;
      const initialCash = initialAgent === undefined ? null : finiteOf(initialAgent.balance);
      const finalCash = finalAgent === undefined ? null : finiteOf(finalAgent.balance);
      const initialJob = initialAgent === undefined ? null : textOf(initialAgent.job) || null;
      const finalJob = finalAgent === undefined ? null : textOf(finalAgent.job) || null;
      const lifeStage = textOf(finalAgent?.lifeStage) || textOf(initialAgent?.lifeStage) || 'adult';
      const adult = lifeStage === 'adult' || lifeStage === 'elderly';
      return {
        id,
        displayName: names.get(id) ?? id,
        facts: scan.factsByResident.get(id) ?? emptyResidentFacts(),
        initialAgent,
        finalAgent,
        initialJob,
        finalJob,
        initialCash,
        finalCash,
        cashDelta: initialCash !== null && finalCash !== null ? finalCash - initialCash : null,
        alive,
        leftTown,
        ownedActive: ownersActive.get(id) ?? 0,
        ownedAny: ownersAny.get(id) ?? 0,
        adult,
      };
    });
  const adultCandidates = allCandidates.filter((candidate) => candidate.adult);
  const pool = adultCandidates.length > 0 ? adultCandidates : allCandidates;
  const explicit = input.explicitResidents ?? [];
  if (explicit.length > 0) {
    const unique = [...new Set(explicit)];
    for (const id of unique)
      if (!knownIds.has(id)) throw new Error(`milestone-brief-unknown-resident:${id}`);
    return {
      selectionRule:
        '由 --residents 显式指定居民；只列客观事实与居民自己的记忆摘录，不评分、不排名。',
      residents: unique.map((id) => {
        const candidate = allCandidates.find((item) => item.id === id)!;
        return buildDossier({
          root: input.root,
          candidate,
          selection: 'explicit',
          selectionRule: '由 --residents 显式指定居民。',
          selectionFacts: selectionFactsOf(candidate),
          timeline: scan.timelineByResident.get(id) ?? [],
          lifeSpineEvents: scan.lifeSpineEvents,
          clockNowMs: input.clockNowMs,
          dayLengthMs,
        });
      }),
    };
  }

  const comparePositive = (a: Candidate, b: Candidate): number => {
    const keysA = [
      a.facts.enterpriseFounded > 0 ? 1 : 0,
      a.facts.jobAssigned + a.facts.jobAccepted + a.facts.enterpriseJoined > 0 ? 1 : 0,
      a.facts.stalls + a.facts.onlineOrders > 0 ? 1 : 0,
      a.facts.permits + a.facts.landGrants + a.facts.properties > 0 ? 1 : 0,
      a.facts.socialInteractions +
        a.facts.resourceTransfers +
        a.facts.careTransfers +
        a.facts.gatherings >
      0
        ? 1
        : 0,
      a.ownedActive > 0 ? 1 : 0,
      a.ownedAny > 0 ? 1 : 0,
      (a.cashDelta ?? 0) > 0 ? 1 : 0,
    ];
    const keysB = [
      b.facts.enterpriseFounded > 0 ? 1 : 0,
      b.facts.jobAssigned + b.facts.jobAccepted + b.facts.enterpriseJoined > 0 ? 1 : 0,
      b.facts.stalls + b.facts.onlineOrders > 0 ? 1 : 0,
      b.facts.permits + b.facts.landGrants + b.facts.properties > 0 ? 1 : 0,
      b.facts.socialInteractions +
        b.facts.resourceTransfers +
        b.facts.careTransfers +
        b.facts.gatherings >
      0
        ? 1
        : 0,
      b.ownedActive > 0 ? 1 : 0,
      b.ownedAny > 0 ? 1 : 0,
      (b.cashDelta ?? 0) > 0 ? 1 : 0,
    ];
    for (let index = 0; index < keysA.length; index++)
      if (keysA[index]! !== keysB[index]!) return keysB[index]! - keysA[index]!;
    const deltaDiff =
      (b.cashDelta ?? Number.NEGATIVE_INFINITY) - (a.cashDelta ?? Number.NEGATIVE_INFINITY);
    if (Number.isFinite(deltaDiff) && deltaDiff !== 0) return deltaDiff;
    const socialA =
      a.facts.socialInteractions +
      a.facts.resourceTransfers +
      a.facts.careTransfers +
      a.facts.gatherings;
    const socialB =
      b.facts.socialInteractions +
      b.facts.resourceTransfers +
      b.facts.careTransfers +
      b.facts.gatherings;
    if (socialA !== socialB) return socialB - socialA;
    return a.id.localeCompare(b.id);
  };
  const compareSetback = (a: Candidate, b: Candidate): number => {
    const keysA = [
      a.leftTown ? 1 : 0,
      a.facts.jobRejected > 0 ? 1 : 0,
      a.facts.rejections > 0 ? 1 : 0,
      (a.cashDelta ?? 0) < 0 ? 1 : 0,
      a.adult && a.finalJob === null ? 1 : 0,
    ];
    const keysB = [
      b.leftTown ? 1 : 0,
      b.facts.jobRejected > 0 ? 1 : 0,
      b.facts.rejections > 0 ? 1 : 0,
      (b.cashDelta ?? 0) < 0 ? 1 : 0,
      b.adult && b.finalJob === null ? 1 : 0,
    ];
    for (let index = 0; index < keysA.length; index++)
      if (keysA[index]! !== keysB[index]!) return keysB[index]! - keysA[index]!;
    const jobDiff = b.facts.jobRejected - a.facts.jobRejected;
    if (jobDiff !== 0) return jobDiff;
    const rejDiff = b.facts.rejections - a.facts.rejections;
    if (rejDiff !== 0) return rejDiff;
    const dropA = Math.max(0, -(a.cashDelta ?? 0));
    const dropB = Math.max(0, -(b.cashDelta ?? 0));
    if (dropA !== dropB) return dropB - dropA;
    return a.id.localeCompare(b.id);
  };
  const hasProgress = (candidate: Candidate): boolean => {
    const f = candidate.facts;
    return (
      f.enterpriseFounded > 0 ||
      candidate.ownedActive > 0 ||
      candidate.ownedAny > 0 ||
      f.jobAssigned > 0 ||
      f.jobAccepted > 0 ||
      f.enterpriseJoined > 0 ||
      f.stalls > 0 ||
      f.onlineOrders > 0 ||
      f.permits + f.landGrants + f.properties > 0 ||
      (candidate.cashDelta ?? 0) > 0 ||
      f.socialInteractions + f.resourceTransfers + f.careTransfers + f.gatherings > 0 ||
      f.officeAppointments > 0
    );
  };
  const hasSetback = (candidate: Candidate): boolean => {
    const f = candidate.facts;
    return (
      candidate.leftTown ||
      f.jobRejected > 0 ||
      f.rejections > 0 ||
      (candidate.cashDelta ?? 0) < 0 ||
      (candidate.adult && candidate.finalJob === null)
    );
  };
  const positivePool = pool.filter((candidate) => candidate.alive && !candidate.leftTown);
  const progressCandidates = positivePool.filter(hasProgress);
  const nonLossProgress = progressCandidates.filter((candidate) => (candidate.cashDelta ?? 0) >= 0);
  const positiveCandidates = (
    nonLossProgress.length > 0
      ? nonLossProgress
      : progressCandidates.length > 0
        ? progressCandidates
        : positivePool
  ).sort(comparePositive);
  const positive =
    positiveCandidates[0] ??
    [...positivePool].sort((a, b) => a.id.localeCompare(b.id))[0] ??
    pool[0];
  const setbackBase = pool.filter((candidate) => candidate.id !== positive?.id);
  const setbackCandidates = setbackBase.filter(hasSetback).sort(compareSetback);
  const setback =
    setbackCandidates[0] ??
    [...setbackBase].sort((a, b) => a.id.localeCompare(b.id))[0] ??
    pool.find((candidate) => candidate.id !== positive?.id);
  const dossiers: ResidentDossier[] = [];
  if (positive !== undefined) {
    dossiers.push(
      buildDossier({
        root: input.root,
        candidate: positive,
        selection: 'positive',
        selectionRule: POSITIVE_RULE,
        selectionFacts: [
          ...(hasProgress(positive) ? [] : ['未观测到客观进展事实，按居民 ID 字典序兜底选取']),
          ...selectionFactsOf(positive),
        ],
        timeline: scan.timelineByResident.get(positive.id) ?? [],
        lifeSpineEvents: scan.lifeSpineEvents,
        clockNowMs: input.clockNowMs,
        dayLengthMs,
      }),
    );
  }
  if (setback !== undefined) {
    dossiers.push(
      buildDossier({
        root: input.root,
        candidate: setback,
        selection: 'setback',
        selectionRule: SETBACK_RULE,
        selectionFacts: [
          ...(hasSetback(setback) ? [] : ['未观测到客观受挫/退出事实，按居民 ID 字典序兜底选取']),
          ...selectionFactsOf(setback),
        ],
        timeline: scan.timelineByResident.get(setback.id) ?? [],
        lifeSpineEvents: scan.lifeSpineEvents,
        clockNowMs: input.clockNowMs,
        dayLengthMs,
      }),
    );
  }
  return {
    selectionRule:
      '自动选取只用于挑出两个可核对的真实居民档案：一个按客观进展事实确定性选取，一个按客观受挫/退出事实确定性选取；不是评分、排名或行为评判。',
    residents: dossiers,
  };
}

export function analyzeTown(root: string, explicitResidents?: readonly string[]): TownBrief {
  if (!existsSync(join(root, 'manifest.json'))) throw new Error('milestone-brief-not-a-town');
  const sourceBefore = townFileDigests(root);
  const digestBefore = listingDigest(sourceBefore);
  let manifestValue: unknown;
  try {
    manifestValue = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  } catch {
    throw new Error('milestone-brief-manifest-unreadable');
  }
  if (!isObject(manifestValue)) throw new Error('milestone-brief-manifest-invalid');
  const manifestRaw = manifestValue;
  const manifest = manifestRaw as unknown as OpenSocietyManifest;
  const dayLengthMs = clampDayLength(manifestRaw);
  const names = new Map<string, string>();
  if (Array.isArray(manifestRaw.residents))
    for (const resident of manifestRaw.residents)
      if (isObject(resident)) {
        const id = textOf(resident.id);
        if (id !== '') names.set(id, textOf(resident.displayName) || id);
      }
  const { state, snapshotSequence, scan } = scanJournal(root, manifest, manifestRaw, names);
  const world = state.world as unknown as Record<string, unknown>;
  for (const [id, agent] of Object.entries(recordsOf(world.agents))) {
    if (names.has(id)) continue;
    const registration = isObject(agent.registration) ? agent.registration : undefined;
    names.set(id, textOf(registration?.displayName) || id);
  }
  const clock = isObject(world.clock) ? world.clock : undefined;
  const clockNowMs =
    finiteOf(clock?.now) ??
    finiteOf(isObject(manifestRaw.initialWorld) ? manifestRaw.initialWorld.clock : undefined) ??
    0;
  const traces = scanTraces(root);
  const memoryScan = scanMemoryLogs(root);
  const diversityDays = Math.max(1, Math.min(3650, Math.ceil(clockNowMs / dayLengthMs) + 1));
  const sectionD = diversitySummaryOf(root, diversityDays);
  const sourceAfter = townFileDigests(root);
  const digestAfter = listingDigest(sourceAfter);
  if (digestAfter !== digestBefore) throw new Error('milestone-brief-source-archive-changed');

  const agents = recordsOf(world.agents);
  const enterpriseRecords = recordsOf(world.enterprises);
  const initialEnterpriseRecords = recordsOf(
    isObject(manifestRaw.initialWorld) ? manifestRaw.initialWorld.enterprises : {},
  );
  const lifeStages: Record<string, number> = {};
  let employed = 0;
  let unemployedAdults = 0;
  for (const agent of Object.values(agents)) {
    const stage = textOf(agent.lifeStage) || 'unknown';
    lifeStages[stage] = (lifeStages[stage] ?? 0) + 1;
    const hasJob = (textOf(agent.job) || '') !== '';
    if (hasJob) employed += 1;
    else if (stage === 'adult' || stage === 'elderly') unemployedAdults += 1;
  }
  const compositionPayload = createEconomicCompositionPayload({
    projection: state.world,
    recordedAt: 0,
  });
  const composition = compositionPayload.composition;
  const sectors: Record<string, number> = {
    agents: composition.agents,
    enterprises: composition.enterprises,
    treasury: composition.treasury,
    bank: composition.bank,
    collectives: composition.collectives ?? 0,
    estates: composition.estates ?? 0,
    publicServices: composition.publicServices ?? 0,
  };
  const sectorSum = Object.values(sectors).reduce((sum, value) => sum + value, 0);
  const residual = compositionPayload.moneySupply - sectorSum;
  const runtime = state as unknown as Record<string, unknown>;
  const residentsRuntime = isObject(runtime.residents) ? runtime.residents : {};
  const deceasedCount = Object.values(residentsRuntime).filter(
    (value) => isObject(value) && isObject(value.deceased),
  ).length;
  const exitsRecordCount =
    isObject(world.residentExits) && isObject(world.residentExits.records)
      ? Object.keys(world.residentExits.records).length
      : 0;
  const exitEventCount = [...scan.eventTypes.entries()]
    .filter(([type]) =>
      /^(ResidentLeft|ResidentExited|ResidentEmigrated|AgentEmigrated|ResidentDeparture)/u.test(
        type,
      ),
    )
    .reduce((sum, [, n]) => sum + n, 0);
  const premises = isObject(world.premises) ? world.premises : undefined;
  const projects = isObject(premises?.projects) ? premises.projects : {};
  const buildings = isObject(premises?.buildings) ? premises.buildings : {};
  const onlineTrade = isObject(world.onlineTrade) ? world.onlineTrade : undefined;
  const onlineOrders = isObject(onlineTrade?.orders) ? onlineTrade.orders : {};
  const onlineOrderStatuses: Record<string, number> = {};
  for (const order of Object.values(onlineOrders))
    if (isObject(order)) {
      const status = textOf(order.status) || 'unknown';
      onlineOrderStatuses[status] = (onlineOrderStatuses[status] ?? 0) + 1;
    }
  const leisure = isObject(world.leisure) ? world.leisure : undefined;
  const gameHours = isObject(leisure?.gameHours) ? leisure.gameHours : {};
  const ledgerGiftEntries = countLedgerGiftEntries(state);
  const renqingEnabled = manifestHasFeature(manifestRaw, 'renqing-customs-v1');
  const surnamesPolicy = isObject(manifestRaw.policy) ? manifestRaw.policy : undefined;
  const guardrailLimit = intOf(surnamesPolicy?.maxCallsPerTurn, 40);
  const guardrailHits = traces.ends.get('step-limit') ?? 0;
  const lifestyle = {
    total: Object.keys(agents).length,
    initialResidents: Array.isArray(manifestRaw.residents) ? manifestRaw.residents.length : 0,
    births: scan.births,
    deaths: Math.max(scan.deaths, deceasedCount),
    immigrationAccessGrants: scan.immigrationAccessGrants,
    immigrationEmployed: scan.immigrationEmployed,
    emigrantsOrExits: Math.max(exitsRecordCount, exitEventCount),
    arrivedResidents: Object.keys(recordsOf(runtime.arrivedResidents)).length,
    employed,
    unemployedAdults,
    lifeStages: Object.fromEntries(
      Object.entries(lifeStages).sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
  const sectionA: SectionA = {
    simulation: {
      clockNowMs,
      dayLengthMs,
      simulatedDays: clockNowMs / dayLengthMs,
      dayNumber: Math.floor(clockNowMs / dayLengthMs) + 1,
      commits: scan.commits,
      eventCount: scan.eventCount,
      snapshotSequence,
      replayFromSnapshot: snapshotSequence !== null,
    },
    wakes: {
      traces: traces.traces,
      statuses: sortedObject(traces.statuses),
      ends: sortedObject(traces.ends),
      guardrailLimit,
      guardrailHits,
      guardrailHitRate: rateOf(guardrailHits, traces.traces),
      maxStepsObserved: traces.maxSteps,
      loopStopped: traces.ends.get('loop-stopped') ?? 0,
    },
    population: lifestyle,
    moneyClosure: {
      moneySupplyCents: compositionPayload.moneySupply,
      sectorSumCents: sectorSum,
      residualCents: residual,
      balanced: residual === 0,
      sectors,
      treasuryCents: composition.treasury,
      bankCents: composition.bank,
      depositsCents: compositionPayload.deposits,
      loansOutstandingCents: compositionPayload.loansOutstanding,
      ammPoolCurrencyCents: composition.ammPoolCurrency,
      ammPoolCommodityValueCents: composition.ammPoolCommodityValue,
      externalNetInflowCents: composition.externalNetInflow,
    },
    employmentAndEnterprise: {
      employed,
      unemployedAdults,
      applicationsSubmitted: scan.applicationsSubmitted,
      applicationsAccepted: scan.applicationsAccepted,
      applicationsRejected: scan.applicationsRejected,
      jobAssignments: scan.jobAssignments,
      enterpriseMembersJoined: scan.enterpriseMembersJoined,
      enterpriseMembersLeft: scan.enterpriseMembersLeft,
      enterpriseMembersLaidOff: scan.enterpriseMembersLaidOff,
      publicJobsLeft: scan.publicJobsLeft,
      enterprisesInitial: Object.keys(initialEnterpriseRecords).length,
      enterprisesTotal: Object.keys(enterpriseRecords).length,
      enterprisesActive: Object.values(enterpriseRecords).filter(
        (enterprise) => textOf(enterprise.status) === 'active',
      ).length,
      enterprisesInsolvent: Object.values(enterpriseRecords).filter(
        (enterprise) => textOf(enterprise.status) === 'insolvent',
      ).length,
      enterprisesFounded: scan.enterprisesFounded,
      enterprisesClosed: scan.enterprisesClosed,
      enterprisesBankrupt: scan.enterprisesBankrupt,
    },
    housing: {
      permitsApplied: scan.permitsApplied,
      permitsApproved: scan.permitsApproved,
      permitsDenied: scan.permitsDenied,
      landGrants: scan.landGrants,
      propertyRegistrations: scan.propertyRegistrations,
      leaseSigned: scan.leaseSigned,
      rentDue: scan.rentDue,
      leaseBreached: scan.leaseBreached,
      underConstructionProjects: Object.keys(projects).length,
      completedBuildings: Object.keys(buildings).length,
      constructionStartedEvents: scan.constructionStartedEvents,
      constructionCompletedEvents: scan.constructionCompletedEvents,
    },
    utilities: {
      networkUsageBilledEvents: scan.networkUsageBilledEvents,
      billedAmountTotalCents: scan.billedAmountTotalCents,
      meterReadings: scan.meterReadings,
      networkPeriodsSettled: scan.networkPeriodsSettled,
    },
    social: {
      marketStallsOpened: scan.marketStallsOpened,
      marketStallFeesTotalCents: scan.marketStallFeesTotalCents,
      onlineOrdersPlaced: scan.onlineOrdersPlaced,
      onlineOrdersPickedUp: scan.onlineOrdersPickedUp,
      onlineListingsCreated: scan.onlineListingsCreated,
      onlineOrderStatuses: Object.fromEntries(
        Object.entries(onlineOrderStatuses).sort(([a], [b]) => a.localeCompare(b)),
      ),
      resourceTransfers: scan.resourceTransfers,
      socialInteractions: scan.socialInteractions,
      householdCareTransfers: scan.householdCareTransfers,
      ledgerGiftEntries,
      gatheringsOpened: scan.gatheringsOpened,
      gatheringsJoined: scan.gatheringsJoined,
      gatheringsPlayed: scan.gatheringsPlayed,
      leisureGameHoursEntries: Object.keys(gameHours).length,
      renqingEnabled,
    },
    memory: {
      logFiles: memoryScan.logFiles,
      skippedLines: memoryScan.skippedLines,
      v2LogFiles: memoryScan.v2LogFiles,
      v2Available: memoryScan.v2LogFiles > 0,
      episodes: memoryScan.episodes,
      jots: memoryScan.jots,
      turningPoints: memoryScan.turningPoints,
      consolidationsTotal: memoryScan.consolidationsTotal,
      consolidationsAccepted: memoryScan.consolidationsAccepted,
      consolidationAcceptanceRate: rateOf(
        memoryScan.consolidationsAccepted,
        memoryScan.consolidationsTotal,
      ),
      acceptedWithPeopleCards: memoryScan.acceptedWithPeopleCards,
      acceptedWithPeopleCardsRate: rateOf(
        memoryScan.acceptedWithPeopleCards,
        memoryScan.consolidationsAccepted,
      ),
      acceptedPeopleCardTotal: memoryScan.acceptedPeopleCardTotal,
      traceTurnsWithPersonCardsRate: rateOf(traces.turnsWithPersonCards, traces.traces),
      latestWithAccepted: memoryScan.latestWithAccepted,
      latestWithPeopleCards: memoryScan.latestWithPeopleCards,
      recallCalls: traces.recallCalls,
      recallOk: traces.recallOk,
      recallSuccessRate: rateOf(traces.recallOk, traces.recallCalls),
      rememberCalls: traces.rememberCalls,
      rememberOk: traces.rememberOk,
      traceTurnsWithPersonCards: traces.turnsWithPersonCards,
      tracePersonCards: traces.personCards,
      traceDistinctPersonCardIds: traces.distinctPersonCardIds.size,
    },
  };
  const rows = buildFunnels({
    scan,
    traces,
    state,
    world,
    ledgerGiftEntries,
    leisureGameHoursEntries: Object.keys(gameHours).length,
    renqingEnabled,
  });
  const sectionC = buildDossiers({
    root,
    manifestRaw,
    state,
    scan,
    names,
    explicitResidents,
    clockNowMs,
    dayLengthMs,
  });
  return {
    root,
    source: {
      root,
      files: sourceBefore.length,
      digestBefore,
      digestAfter,
      unchanged: true,
    },
    sectionA,
    sectionB: {
      method:
        '机会/触发与成功/失败计数只来自已提交 journal worldEvents 与最终快照；seen 为 turn 轨迹【此处可做】地点菜单与 look(app) 返回 data.menu 的菜单行关键词近似（place 与 app 合并计并分别标注）；轨迹缺显式记录、机制未开启或事件类型不存在时明确标注为 0/未观测，不补造。',
      rows,
    },
    sectionC,
    sectionD,
    eventTypeCounts: sortedObject(scan.eventTypes),
  };
}

export function buildMilestoneBrief(options: MilestoneBriefOptions): MilestoneBriefResult {
  const current = analyzeTown(options.root, options.residents);
  if (options.compareRoot === undefined || options.compareRoot === '')
    return {
      version: MILESTONE_BRIEF_VERSION,
      readOnly: true,
      writeBack: false,
      disclaimer: MILESTONE_BRIEF_DISCLAIMER,
      mode: 'single',
      current,
    };
  if (options.compareRoot === options.root) throw new Error('milestone-brief-compare-root-same');
  const baseline = analyzeTown(options.compareRoot);
  return {
    version: MILESTONE_BRIEF_VERSION,
    readOnly: true,
    writeBack: false,
    disclaimer: MILESTONE_BRIEF_DISCLAIMER,
    mode: 'compare',
    current,
    baseline,
  };
}

function scanMemoryLogs(root: string): MemoryScan {
  const result: MemoryScan = {
    logFiles: 0,
    skippedLines: 0,
    v2LogFiles: 0,
    episodes: 0,
    jots: 0,
    turningPoints: 0,
    consolidationsTotal: 0,
    consolidationsAccepted: 0,
    acceptedWithPeopleCards: 0,
    acceptedPeopleCardTotal: 0,
    latestWithAccepted: 0,
    latestWithPeopleCards: 0,
  };
  const agentRoot = join(root, 'agent');
  if (!existsSync(agentRoot)) return result;
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = readdirSync(agentRoot, { withFileTypes: true });
  } catch {
    return result;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = join(agentRoot, entry.name);
    if (!existsSync(join(dir, 'memory.jsonl'))) continue;
    result.logFiles += 1;
    let log: ReturnType<typeof readMemoryLog>;
    try {
      log = readMemoryLog(dir);
    } catch {
      continue;
    }
    result.skippedLines += log.skipped;
    if (log.events.some(isV2MemoryEvent)) result.v2LogFiles += 1;
    let latestAccepted: { at: number; people: number } | null = null;
    for (const event of log.events) {
      if (event.type === 'episode') {
        result.episodes += 1;
        if (event.turningPoint === true) result.turningPoints += 1;
      } else if (event.type === 'jot') {
        result.jots += 1;
        if (event.turningPoint === true) result.turningPoints += 1;
      } else if (event.type === 'consolidation') {
        result.consolidationsTotal += 1;
        if (event.accepted) {
          result.consolidationsAccepted += 1;
          const people = event.blocks.people.length;
          result.acceptedPeopleCardTotal += people;
          if (people > 0) result.acceptedWithPeopleCards += 1;
          if (latestAccepted === null || event.at >= latestAccepted.at)
            latestAccepted = { at: event.at, people };
        }
      }
    }
    if (latestAccepted !== null) {
      result.latestWithAccepted += 1;
      if (latestAccepted.people > 0) result.latestWithPeopleCards += 1;
    }
  }
  return result;
}

const mdEscape = (text: string): string => text.replace(/\|/gu, '\\|').replace(/\n/gu, ' ');
const moneyYuan = (cents: number | null | undefined): string => yuan(cents);
const countBreakdown = (
  entries: Readonly<Record<string, number>>,
  keys?: readonly string[],
): string => {
  const keysToUse = keys ?? Object.keys(entries).sort((a, b) => a.localeCompare(b));
  return keysToUse.map((key) => `${key}=${entries[key] ?? 0}`).join('，');
};

function renderSectionAMarkdown(
  towns: readonly { readonly label: string; readonly brief: TownBrief }[],
): string {
  const lines: string[] = ['## A. 镇核心变化', ''];
  // Build metric rows explicitly to avoid template interpolation issues.
  const row = (label: string, get: (brief: TownBrief) => string): void => {
    const cells = towns.map(({ brief }) => mdEscape(get(brief)));
    lines.push(`| ${mdEscape(label)} | ${cells.join(' | ')} |`);
  };
  lines.push(`| 指标 | ${towns.map((town) => mdEscape(town.label)).join(' | ')} |`);
  lines.push(`| --- | ${towns.map(() => '---').join(' | ')} |`);
  row(
    '模拟推进天数（clockNow / dayLength）',
    (b) =>
      `${num(b.sectionA.simulation.simulatedDays, 4)} 天（${b.sectionA.simulation.clockNowMs} ms / ${b.sectionA.simulation.dayLengthMs} ms；第 ${b.sectionA.simulation.dayNumber} 天）`,
  );
  row(
    '已提交 commit / worldEvent / 快照序号',
    (b) =>
      `${b.sectionA.simulation.commits} / ${b.sectionA.simulation.eventCount} / ${b.sectionA.simulation.snapshotSequence ?? '无'}（${b.sectionA.simulation.replayFromSnapshot ? '从快照补放' : '从头重放'}）`,
  );
  row(
    '唤醒次数（有效 turn 轨迹）',
    (b) =>
      `${b.sectionA.wakes.traces}（状态：${countBreakdown(b.sectionA.wakes.statuses)}；结束：${countBreakdown(b.sectionA.wakes.ends)}）`,
  );
  row(
    `步数护栏命中（上限 ${'40'} / 档内 policy.maxCallsPerTurn）`,
    (b) =>
      `${b.sectionA.wakes.guardrailHits} 次（命中率 ${pct(b.sectionA.wakes.guardrailHitRate)}；实测最大 step 数 ${b.sectionA.wakes.maxStepsObserved}；loop-stopped ${b.sectionA.wakes.loopStopped} 次）`,
  );
  row(
    '人口（当前 / manifest 初始 / 出生 / 死亡 / 外来准入 / 外来受雇 / 离镇退出 / 已到达）',
    (b) =>
      `${b.sectionA.population.total} / ${b.sectionA.population.initialResidents} / ${b.sectionA.population.births} / ${b.sectionA.population.deaths} / ${b.sectionA.population.immigrationAccessGrants} / ${b.sectionA.population.immigrationEmployed} / ${b.sectionA.population.emigrantsOrExits} / ${b.sectionA.population.arrivedResidents}`,
  );
  row(
    '人口年龄层 / 就业 / 成年无业',
    (b) =>
      `${countBreakdown(b.sectionA.population.lifeStages)}；就业 ${b.sectionA.population.employed}；成年无业 ${b.sectionA.population.unemployedAdults}`,
  );
  row(
    '货币闭环（moneySupply vs 部门合计 / 残差）',
    (b) =>
      `${moneyYuan(b.sectionA.moneyClosure.moneySupplyCents)} vs ${moneyYuan(b.sectionA.moneyClosure.sectorSumCents)}；残差 ${b.sectionA.moneyClosure.residualCents} 分（${b.sectionA.moneyClosure.balanced ? '平' : '不平'}）`,
  );
  row('部门余额（居民 / 企业 / 国库 / 银行 / 集体 / 遗产 / 公共服务）', (b) => {
    const s = b.sectionA.moneyClosure.sectors;
    return `${moneyYuan(s.agents)} / ${moneyYuan(s.enterprises)} / ${moneyYuan(s.treasury)} / ${moneyYuan(s.bank)} / ${moneyYuan(s.collectives)} / ${moneyYuan(s.estates)} / ${moneyYuan(s.publicServices)}`;
  });
  row('国库 / 银行存款 / 未偿贷款 / AMM 池（币/商品值）/ 镇外净流入', (b) => {
    const m = b.sectionA.moneyClosure;
    return `${moneyYuan(m.treasuryCents)} / ${moneyYuan(m.depositsCents)} / ${moneyYuan(m.loansOutstandingCents)} / ${moneyYuan(m.ammPoolCurrencyCents)} / ${moneyYuan(m.ammPoolCommodityValueCents)} / ${moneyYuan(m.externalNetInflowCents)}`;
  });
  row('就业与企业（申请提交/通过/被拒；入职/离职/裁员/离公岗）', (b) => {
    const e = b.sectionA.employmentAndEnterprise;
    return `申请 ${e.applicationsSubmitted}/${e.applicationsAccepted}/${e.applicationsRejected}；入职 ${e.enterpriseMembersJoined}、离职 ${e.enterpriseMembersLeft}、裁员 ${e.enterpriseMembersLaidOff}、离公岗 ${e.publicJobsLeft}`;
  });
  row('企业（初始 / 当前 / 在营 / 资不抵债 / 新设 / 关闭 / 破产）', (b) => {
    const e = b.sectionA.employmentAndEnterprise;
    return `${e.enterprisesInitial} / ${e.enterprisesTotal} / ${e.enterprisesActive} / ${e.enterprisesInsolvent} / ${e.enterprisesFounded} / ${e.enterprisesClosed} / ${e.enterprisesBankrupt}`;
  });
  row('住房（许可申请/批/拒；批地；产权登记；租约；缴租到期；违约）', (b) => {
    const h = b.sectionA.housing;
    return `${h.permitsApplied}/${h.permitsApproved}/${h.permitsDenied}；${h.landGrants}；${h.propertyRegistrations}；${h.leaseSigned}；${h.rentDue}；${h.leaseBreached}`;
  });
  row('住房（在建项目 / 已落成建筑 / 施工起止事件）', (b) => {
    const h = b.sectionA.housing;
    return `${h.underConstructionProjects} / ${h.completedBuildings} / ${h.constructionStartedEvents} 起、${h.constructionCompletedEvents} 止`;
  });
  row('公用事业（计费事件 / 计费总额 / 抄表 / 周期结算）', (b) => {
    const u = b.sectionA.utilities;
    return `${u.networkUsageBilledEvents} / ${moneyYuan(u.billedAmountTotalCents)} / ${u.meterReadings} / ${u.networkPeriodsSettled}`;
  });
  row('高频社会（摆摊 / 摊位费；网购下单/取货/上架；订单状态）', (b) => {
    const s = b.sectionA.social;
    return `${s.marketStallsOpened} / ${moneyYuan(s.marketStallFeesTotalCents)}；${s.onlineOrdersPlaced}/${s.onlineOrdersPickedUp}/${s.onlineListingsCreated}；${countBreakdown(s.onlineOrderStatuses)}`;
  });
  row('高频社会（人情：物资转移 / 社交互动 / 家庭照护转账 / 账本 gift 条目 / 特色开关）', (b) => {
    const s = b.sectionA.social;
    return `${s.resourceTransfers} / ${s.socialInteractions} / ${s.householdCareTransfers} / ${s.ledgerGiftEntries ?? '无账本'} / renqing=${s.renqingEnabled ? '开' : '关'}`;
  });
  row('高频社会（聚会发起/参加/结算；休闲 gameHours 条目）', (b) => {
    const s = b.sectionA.social;
    return `${s.gatheringsOpened} / ${s.gatheringsJoined} / ${s.gatheringsPlayed}；${s.leisureGameHoursEntries}`;
  });
  row('记忆 v2（日志文件 / v2 文件 / episode / jot / 转折点 / 整理总/接受/接受率）', (b) => {
    const m = b.sectionA.memory;
    return `${m.logFiles} / ${m.v2LogFiles} / ${m.episodes} / ${m.jots} / ${m.turningPoints} / ${m.consolidationsTotal}/${m.consolidationsAccepted}（${pct(m.consolidationAcceptanceRate)}）`;
  });
  row('记忆人物卡（接受的整理中有人的次数/总数/最近）', (b) => {
    const m = b.sectionA.memory;
    return `${m.acceptedWithPeopleCards} 次（占已接受整理 ${pct(m.acceptedWithPeopleCardsRate)}） / ${m.acceptedPeopleCardTotal} 张 / 最近 ${m.latestWithAccepted} 人中有 ${m.latestWithPeopleCards} 人含卡`;
  });
  row('记忆工具调用（recall 次数/成功/成功率；remember 次数/成功）', (b) => {
    const m = b.sectionA.memory;
    return `${m.recallCalls}/${m.recallOk}（${pct(m.recallSuccessRate)}）；${m.rememberCalls}/${m.rememberOk}`;
  });
  row('轨迹【见到某人】人物卡（有卡 turn / 卡数 / 不同 id）', (b) => {
    const m = b.sectionA.memory;
    return `${m.traceTurnsWithPersonCards}（占有效轨迹 ${pct(m.traceTurnsWithPersonCardsRate)}） / ${m.tracePersonCards} / ${m.traceDistinctPersonCardIds}`;
  });
  row(
    '源档案指纹（文件数 / 前后一致）',
    (b) =>
      `${b.source.files} 个文件；${b.source.unchanged ? '未变' : '已变'}；sha256 ${b.source.digestBefore.slice(0, 16)}… → ${b.source.digestAfter.slice(0, 16)}…`,
  );
  lines.push('');
  lines.push(
    '口径说明：人口死亡优先取事件并核对运行时死亡记录；企业、建筑、订单状态、账本、gameHours 与 agreements 取最终快照；事件计数取已提交 journal 全量 worldEvents；唤醒、记忆工具调用与菜单关键词取 agent 轨迹（排除 `-attempt-`），40 步护栏按轨迹 `end=step-limit` 计，`loop-stopped` 单列。金额在 JSON 中为整数分，Markdown 按元展示。',
  );
  return lines.join('\n');
}

function renderSectionBMarkdown(
  towns: readonly { readonly label: string; readonly brief: TownBrief }[],
): string {
  const lines: string[] = ['## B. 机会漏斗（核心生活与经营闭环）', ''];
  for (const { label, brief } of towns) {
    lines.push(`### ${label}`, '');
    lines.push(
      `机会/触发与成功/失败来自已提交 journal 与最终快照；seen 为轨迹【此处可做】地点菜单 + look(app) data.menu 的关键词近似（place 与 app 合并计 menuLines/turns，turns 按同一 turn 去重），不代表完整机会数，也不构成因果。${mdEscape(brief.sectionB.method)}`,
      '',
    );
    lines.push(
      '| 闭环 | 机会/触发 | seen 菜单行（turn 数，近似） | 尝试 | 成功 | 失败 | 主要卡点/拒绝原因（Top 3） | 数据口径与限制 |',
    );
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const row of brief.sectionB.rows) {
      const top =
        row.topStallsOrRejections.length === 0
          ? '—（未观测到显式拒绝）'
          : row.topStallsOrRejections
              .map((item, index) => `${index + 1}. ${item.reason}×${item.count}（${item.source}）`)
              .join('；');
      lines.push(
        `| ${mdEscape(row.title)} | ${mdEscape(row.opportunities)} | ${row.seen.menuLines}（${row.seen.turns} turns；place ${row.seen.placeMenuLines} 行/${row.seen.placeTurns} turns + app ${row.seen.appMenuLines} 行/${row.seen.appTurns} turns；${mdEscape(row.seen.basis)}） | ${row.attempts} | ${row.successes} | ${row.failures} | ${mdEscape(top)} | ${mdEscape(row.dataScope)}；明细：${mdEscape(countBreakdown(row.breakdown))} |`,
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}

function renderSectionCMarkdown(
  towns: readonly { readonly label: string; readonly brief: TownBrief }[],
): string {
  const lines: string[] = ['## C. 两个真实居民轨迹档案', ''];
  for (const { label, brief } of towns) {
    lines.push(`### ${label}`, '');
    lines.push(mdEscape(brief.sectionC.selectionRule), '');
    for (const dossier of brief.sectionC.residents) {
      lines.push(
        `#### ${dossier.displayName}（${dossier.residentId}）— ${dossier.selection === 'positive' ? '客观进展案例' : dossier.selection === 'setback' ? '客观受挫/退出案例' : '显式指定'}`,
        '',
      );
      lines.push(`- 选取规则：${dossier.selectionRule}`);
      lines.push(`- 选取事实：${dossier.selectionFacts.join('；')}`);
      lines.push(
        `- 身份/职业：${dossier.displayName}（${dossier.residentId}），阶段 ${dossier.lifeStage ?? '未知'}，镇上存活 ${dossier.alive ? '是' : '否'}，离镇/退出 ${dossier.leftTown ? '是' : '否'}；初始职业 ${dossier.initialJob ?? '无'} → 最终职业 ${dossier.finalJob ?? '无'}`,
      );
      lines.push(
        `- 现金：${moneyYuan(dossier.initialCashCents)} → ${moneyYuan(dossier.finalCashCents)}（差额 ${dossier.cashDeltaCents === null ? '未知' : `${dossier.cashDeltaCents >= 0 ? '+' : ''}${moneyYuan(dossier.cashDeltaCents)}`}；仅为现金账户余额差，不是完整净资产核算）`,
      );
      lines.push('', '**客观关键事件时间线（来自已提交 journal；时间按模拟时钟）**', '');
      if (dossier.timeline.length === 0) lines.push('- （未观测到该居民的关键事件记录）');
      else {
        const dayMs = brief.sectionA.simulation.dayLengthMs;
        for (const event of dossier.timeline) {
          const time = dayClock(event.at, dayMs);
          lines.push(`- ${time.label}（seq ${event.seq}，${event.type}）：${event.summary}`);
        }
      }
      lines.push('', '**人生脉络（由已提交事件投影，客观镇方事实）**', '');
      if (dossier.lifeSpine.length === 0) lines.push('- （未投影到人生脉络里程碑）');
      else
        for (const item of dossier.lifeSpine)
          lines.push(
            `- Day ${item.day} · ${item.clock}（${item.ref}，${item.category}）：${item.text}`,
          );
      lines.push(
        '',
        '**居民私人记忆 v2 摘录（只读自 agent/<id>/memory.jsonl，属于居民私人认知，不是镇方事实）**',
        '',
      );
      lines.push(`- ${dossier.memory.note}`);
      lines.push(
        `- 日志存在 ${dossier.memory.logPresent ? '是' : '否'}；v2 可用 ${dossier.memory.v2Available ? '是' : '否'}；事件 ${dossier.memory.events}；跳过坏行 ${dossier.memory.skippedLines}`,
      );
      if (dossier.memory.turningPoints.length > 0) {
        lines.push('- 转折点摘录：');
        for (const point of dossier.memory.turningPoints)
          lines.push(
            `  - Day ${point.day} · ${point.clock}（${point.ref}/${point.source}）：${point.text}`,
          );
      } else if (dossier.memory.v2Available) {
        lines.push('- 转折点摘录：（未观测到带转折标记的 jot/episode）');
      }
      if (dossier.memory.jots.length > 0) {
        lines.push('- 最近便签（jot）：');
        for (const jot of dossier.memory.jots)
          lines.push(
            `  - Day ${jot.day} · ${jot.clock}（J${jot.seq}${jot.turningPoint ? '，转折点' : ''}${jot.provenance ? `，${jot.provenance}` : ''}）：${jot.text}`,
          );
      } else if (dossier.memory.v2Available) {
        lines.push('- 最近便签（jot）：（无）');
      }
      const consolidation = dossier.memory.latestConsolidation;
      if (consolidation !== null) {
        lines.push(
          `- 最近一次已接受的睡眠整理四块（Day ${consolidation.day} · ${consolidation.clock}）：`,
        );
        lines.push(`  - 自己：${consolidation.blocks.self}`);
        lines.push(
          `  - 人物：${consolidation.blocks.people.length === 0 ? '（无）' : consolidation.blocks.people.map((person) => `${person.name}${person.id ? `（${person.id}）` : ''}：${person.text}`).join('；')}`,
        );
        lines.push(
          `  - 门/去处：${consolidation.blocks.doors.length === 0 ? '（无）' : consolidation.blocks.doors.join('；')}`,
        );
        lines.push(
          `  - 挂念：${consolidation.blocks.worries.length === 0 ? '（无）' : consolidation.blocks.worries.join('；')}`,
        );
      } else if (dossier.memory.v2Available) {
        lines.push('- 最近一次已接受的睡眠整理四块：（无）');
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

function renderSectionDMarkdown(
  towns: readonly { readonly label: string; readonly brief: TownBrief }[],
): string {
  const lines: string[] = [
    '## D. 多样性与趋同（直接复用 diversityReport 导出）',
    '',
    '直接调用 `apps/residents/src/diversityReport.ts` 的 `exportDiversityReport` 导出函数（含模拟时间归属修复），只展示显式偏好/行为方差与相邻唤醒 Echoing Jaccard 的事实范围，不做打分或排名。',
    '',
  ];
  const row = (label: string, get: (summary: DiversitySummary) => string): void => {
    lines.push(
      `| ${mdEscape(label)} | ${towns.map(({ brief }) => mdEscape(get(brief.sectionD))).join(' | ')} |`,
    );
  };
  const rangeText = (range: NumericRange): string =>
    range.count === 0
      ? '无数据'
      : `N=${range.count}，min=${num(range.min)}，max=${num(range.max)}（${range.values.map((v) => `D${v.day}:${num(v.value)}`).join('，')}）`;
  lines.push(`| 指标 | ${towns.map((town) => mdEscape(town.label)).join(' | ')} |`);
  lines.push(`| --- | ${towns.map(() => '---').join(' | ')} |`);
  row(
    '覆盖范围（请求天数 / fromDay–toDay / 有数据天数）',
    (d) =>
      `${d.requestedDays} 天；Day ${d.fromDay}–${d.toDay}；${d.dataDays.length} 天（${d.dataDays.join(',') || '无'}）`,
  );
  row('每日显式偏好定价离散度（CV）范围', (d) => rangeText(d.ranges.pricingCv));
  row('每日消费/储蓄（订单支出 CV）范围', (d) => rangeText(d.ranges.orderSpendCv));
  row('每日消费/储蓄（支付流出 CV）范围', (d) => rangeText(d.ranges.paymentOutflowCv));
  row('每日消费/储蓄（净储蓄率 CV）范围', (d) => rangeText(d.ranges.savingsNetCv));
  row('每日活动熵范围（原始 / 归一）', (d) => {
    const norm = d.daily
      .filter((x) => x.activityNormalizedEntropy !== null)
      .map((x) => `D${x.day}:${num(x.activityNormalizedEntropy)}`);
    return `${rangeText(d.ranges.activityEntropy)}；归一：${norm.join('，') || '无'}`;
  });
  row('每日职业熵范围（原始 / 归一）', (d) => {
    const norm = d.daily
      .filter((x) => x.occupationNormalizedEntropy !== null)
      .map((x) => `D${x.day}:${num(x.occupationNormalizedEntropy)}`);
    return `${rangeText(d.ranges.occupationEntropy)}；归一：${norm.join('，') || '无'}`;
  });
  row('每日相邻唤醒 Echoing 词袋 Jaccard 均值范围', (d) => rangeText(d.ranges.wordBagJaccard));
  row('每日相邻唤醒 Echoing n-gram Jaccard 均值范围', (d) => rangeText(d.ranges.ngramJaccard));
  row('相邻唤醒配对与回复计数', (d) => {
    const pairs = d.daily.reduce((sum, day) => sum + day.adjacentWakePairs, 0);
    const replies = d.daily.reduce((sum, day) => sum + day.replies, 0);
    return `配对 ${pairs}，回复 ${replies}`;
  });
  lines.push('');
  lines.push(
    '限制：缺失日不计入范围；Echoing Jaccard 只描述相邻唤醒文本重合，不等于因果或同化结论；完整 diversityReport 聚合字段保留在 JSON 的 `sectionD.aggregate` 中。',
  );
  return lines.join('\n');
}

export function renderMilestoneBriefMarkdown(result: MilestoneBriefResult): string {
  const towns =
    result.mode === 'compare' && result.baseline !== undefined
      ? [
          { label: '基线（compare-root）', brief: result.baseline },
          { label: '当前（root）', brief: result.current },
        ]
      : [{ label: '当前（root）', brief: result.current }];
  const lines: string[] = [
    '# 每轮一页里程碑报告（milestone-brief）',
    '',
    `- 版本：${result.version}`,
    `- 模式：${result.mode === 'compare' ? '单归档 vs 基线对比' : '单归档'}`,
    `- 只读：${result.readOnly ? '是' : '否'}；写回：${result.writeBack ? '是' : '否'}`,
    `- 免责声明：${result.disclaimer}`,
    '',
  ];
  for (const town of towns) {
    lines.push(
      `- ${town.label}：\`${town.brief.root}\`；源指纹 ${town.brief.source.files} 个文件，前后一致=${town.brief.source.unchanged ? '是' : '否'}；sha256 before=${town.brief.source.digestBefore} after=${town.brief.source.digestAfter}`,
    );
  }
  lines.push('');
  lines.push(renderSectionAMarkdown(towns));
  lines.push('');
  lines.push(renderSectionBMarkdown(towns));
  lines.push('');
  lines.push(renderSectionCMarkdown(towns));
  lines.push('');
  lines.push(renderSectionDMarkdown(towns));
  lines.push('');
  return `${lines.join('\n')}\n`;
}

export function renderMilestoneBriefJson(result: MilestoneBriefResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}
