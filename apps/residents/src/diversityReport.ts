import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { forEachCommittedRecord, type OpenSocietyCommit } from '@aivilization/worker';
import { townFileDigests, listingDigest } from './counterfactualFork';

export const DIVERSITY_REPORT_VERSION = 'diversity-report-v1';
export const DEFAULT_DIVERSITY_DAYS = 35;
export const DIVERSITY_DISCLAIMER =
  '本报告是纯只读观测：只统计已提交的 journal 事实与已落盘的居民醒来转录，不写回世界状态、居民上下文、记忆或任何规则，不对居民个体或群体打分、排名或作好坏裁决。';

export type DiversityReportOptions = {
  readonly root: string;
  readonly days?: number;
  readonly now?: () => number;
};

export type Dispersion = {
  readonly count: number;
  readonly mean: number;
  readonly variance: number;
  readonly stddev: number;
  readonly coefficientOfVariation: number | null;
  readonly min: number | null;
  readonly max: number | null;
};

export type EntropyDistributionEntry = {
  readonly key: string;
  readonly weight: number;
  readonly share: number;
};

export type EntropySummary = {
  readonly total: number;
  readonly distinct: number;
  readonly entropy: number;
  readonly normalizedEntropy: number | null;
  readonly distribution: readonly EntropyDistributionEntry[];
};

export type DiversityConsumptionSavings = {
  readonly orderSpendTotal: number;
  readonly orderCount: number;
  readonly paymentOutflowTotal: number;
  readonly paymentInflowTotal: number;
  readonly paymentCount: number;
  readonly depositNetTotal: number;
  readonly consumedQuantityTotal: number;
  readonly consumptionByResident: readonly {
    readonly residentId: string;
    readonly orderSpend: number;
    readonly paymentOutflow: number;
    readonly savingsNet: number;
    readonly consumedQuantity: number;
  }[];
  readonly orderSpendDispersion: Dispersion;
  readonly paymentOutflowDispersion: Dispersion;
  readonly savingsNetDispersion: Dispersion;
};

export type DiversityPricing = {
  readonly activeOfferCount: number;
  readonly offerChangedEvents: number;
  readonly overallDispersion: Dispersion;
  readonly byCommodity: readonly {
    readonly commodity: string;
    readonly offerCount: number;
    readonly dispersion: Dispersion;
    readonly offers: readonly { readonly offerId: string; readonly unitPrice: number }[];
  }[];
};

export type DiversityCounterpartyConcentration = {
  readonly interactionCount: number;
  readonly directedPairs: number;
  readonly residentsWithInteractions: number;
  readonly meanTopCounterpartyShare: number | null;
  readonly meanHhi: number | null;
  readonly perResident: readonly {
    readonly residentId: string;
    readonly totalWeight: number;
    readonly counterpartyCount: number;
    readonly topCounterparty: string | null;
    readonly topCounterpartyShare: number | null;
    readonly hhi: number;
    readonly counterparties: readonly {
      readonly counterpartyId: string;
      readonly weight: number;
      readonly share: number;
    }[];
  }[];
};

export type DiversityActivityOccupation = {
  readonly activityEntropy: EntropySummary;
  readonly occupationEntropy: EntropySummary;
};

export type DiversityEchoing = {
  readonly replies: number;
  readonly replyLengthChars: {
    readonly min: number | null;
    readonly median: number | null;
    readonly mean: number | null;
    readonly max: number | null;
  };
  readonly adjacentWakePairs: number;
  readonly differentResidentPairs: number;
  readonly wordBagJaccardMean: number | null;
  readonly ngramJaccardMean: number | null;
  readonly politeReplyCount: number;
  readonly politeReplyRatio: number | null;
  readonly distinctReplyRatio: number | null;
  readonly topRepeatedReplyShare: number | null;
  readonly politePhrases: readonly { readonly phrase: string; readonly count: number }[];
};

export type DiversityDayReport = {
  readonly day: number;
  readonly consumptionSavings: DiversityConsumptionSavings;
  readonly pricing: DiversityPricing;
  readonly counterpartyConcentration: DiversityCounterpartyConcentration;
  readonly activityOccupation: DiversityActivityOccupation;
  readonly echoing: DiversityEchoing;
};

export type DiversityAggregate = {
  readonly daysReported: number;
  readonly daysWithData: number;
  readonly totalOrderSpend: number;
  readonly totalPaymentOutflow: number;
  readonly totalDepositNet: number;
  readonly totalReplies: number;
  readonly totalDifferentResidentPairs: number;
  readonly meanPricingCv: number | null;
  readonly meanTopCounterpartyShare: number | null;
  readonly meanCounterpartyHhi: number | null;
  readonly meanActivityEntropy: number | null;
  readonly meanOccupationEntropy: number | null;
  readonly meanWordBagJaccard: number | null;
  readonly meanNgramJaccard: number | null;
  readonly meanPoliteReplyRatio: number | null;
  readonly meanDistinctReplyRatio: number | null;
};

export type DiversityReportResult = {
  readonly version: typeof DIVERSITY_REPORT_VERSION;
  readonly root: string;
  readonly dayLengthMs: number;
  readonly requestedDays: number;
  readonly fromDay: number;
  readonly toDay: number;
  readonly dataDays: readonly number[];
  readonly elapsedMs: number;
  readonly sourceFiles: number;
  readonly sourceDigestBefore: string;
  readonly sourceDigestAfter: string;
  readonly sourceUnchanged: boolean;
  readonly readOnly: true;
  readonly writeBack: false;
  readonly disclaimer: string;
  readonly daily: readonly DiversityDayReport[];
  readonly aggregate: DiversityAggregate;
  readonly reportMarkdown: string;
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
const formatNumber = (value: number | null, digits = 4): string => {
  if (value === null) return '—';
  if (!Number.isFinite(value)) return String(value);
  return value.toFixed(digits);
};

function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function dispersionOf(values: readonly number[]): Dispersion {
  const clean = values.filter((value) => Number.isFinite(value));
  if (clean.length === 0) {
    return {
      count: 0,
      mean: 0,
      variance: 0,
      stddev: 0,
      coefficientOfVariation: null,
      min: null,
      max: null,
    };
  }
  const mean = clean.reduce((sum, value) => sum + value, 0) / clean.length;
  const variance = clean.reduce((sum, value) => sum + (value - mean) ** 2, 0) / clean.length;
  const stddev = Math.sqrt(variance);
  return {
    count: clean.length,
    mean,
    variance,
    stddev,
    coefficientOfVariation: mean === 0 ? null : stddev / Math.abs(mean),
    min: Math.min(...clean),
    max: Math.max(...clean),
  };
}

function entropyOf(
  counts: Readonly<Record<string, number>>,
  totalOverride?: number,
): EntropySummary {
  const entries = Object.entries(counts)
    .filter(([, weight]) => Number.isFinite(weight) && weight > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const total = totalOverride ?? entries.reduce((sum, [, weight]) => sum + weight, 0);
  const distribution = entries.map(([key, weight]) => ({
    key,
    weight,
    share: total > 0 ? weight / total : 0,
  }));
  const entropy = distribution.reduce(
    (sum, entry) => (entry.share > 0 ? sum - entry.share * Math.log(entry.share) : sum),
    0,
  );
  return {
    total,
    distinct: distribution.length,
    entropy,
    normalizedEntropy:
      distribution.length <= 1
        ? distribution.length === 1
          ? 0
          : null
        : entropy / Math.log(distribution.length),
    distribution,
  };
}

function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

const RESERVED_ENDPOINTS = new Set(['escrow', 'public', 'bank', 'outside', 'treasury', 'mint']);
function isResidentEndpoint(id: string, residentIds: ReadonlySet<string>): boolean {
  if (id === '' || RESERVED_ENDPOINTS.has(id) || id.startsWith('enterprise:')) return false;
  if (residentIds.has(id)) return true;
  // Synthetic/older manifests may omit the residents list; use a conservative fallback.
  return !/^(?:enterprise|system|memory-exam-v2|public|escrow)[:-]/u.test(id);
}

const PAID_ORDER_STATUSES = new Set(['paid', 'shipped', 'delivered', 'completed', 'settled']);
const POLITE_PHRASES = [
  '您好',
  '你好',
  '谢谢',
  '感谢',
  '请',
  '麻烦',
  '欢迎',
  '希望',
  '随时',
  '合作',
  '辛苦',
  '不客气',
  '再见',
  '祝',
] as const;

function hanRuns(text: string): readonly string[] {
  return text.match(/[\p{Script=Han}]+/gu) ?? [];
}
function asciiWords(text: string): readonly string[] {
  return text.toLowerCase().match(/[a-z0-9]+/gu) ?? [];
}
function wordBagSet(text: string): ReadonlySet<string> {
  const set = new Set<string>();
  for (const run of hanRuns(text))
    for (let index = 0; index + 1 < run.length; index++) set.add(run.slice(index, index + 2));
  for (const word of asciiWords(text)) set.add(`w:${word}`);
  return set;
}
function ngramSet(text: string): ReadonlySet<string> {
  const set = new Set<string>();
  for (const run of hanRuns(text))
    for (let index = 0; index + 2 < run.length; index++) set.add(run.slice(index, index + 3));
  for (const word of asciiWords(text)) set.add(`w:${word}`);
  return set;
}
function jaccard(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 && right.size === 0) return 0;
  let intersection = 0;
  for (const item of left) if (right.has(item)) intersection++;
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

type ReplyRecord = {
  readonly id: string;
  readonly actorId: string;
  readonly at: number;
  readonly day: number;
  readonly text: string;
  readonly wordBag: ReadonlySet<string>;
  readonly ngram: ReadonlySet<string>;
};

type CommerceDayAccumulator = {
  readonly orderSpendByResident: Record<string, number>;
  orderCount: number;
  readonly paymentOutflowByResident: Record<string, number>;
  readonly paymentInflowByResident: Record<string, number>;
  paymentOutflowTotal: number;
  paymentInflowTotal: number;
  paymentCount: number;
  readonly savingsByResident: Record<string, number>;
  readonly consumedQuantityByResident: Record<string, number>;
  consumedQuantityTotal: number;
  readonly pricesByCommodity: Map<string, Map<string, number>>;
  offerChangedEvents: number;
  readonly counterpartyEdges: Map<string, Map<string, number>>;
  readonly activityWeights: Record<string, number>;
  readonly occupationCounts: Record<string, number>;
};

function emptyAccumulator(): CommerceDayAccumulator {
  return {
    orderSpendByResident: {},
    orderCount: 0,
    paymentOutflowByResident: {},
    paymentInflowByResident: {},
    paymentOutflowTotal: 0,
    paymentInflowTotal: 0,
    paymentCount: 0,
    savingsByResident: {},
    consumedQuantityByResident: {},
    consumedQuantityTotal: 0,
    pricesByCommodity: new Map(),
    offerChangedEvents: 0,
    counterpartyEdges: new Map(),
    activityWeights: {},
    occupationCounts: {},
  };
}

function addNumber(record: Record<string, number>, key: string, delta: number): void {
  if (key === '' || !Number.isFinite(delta)) return;
  record[key] = (record[key] ?? 0) + delta;
}

function addEdge(
  edges: Map<string, Map<string, number>>,
  from: string,
  to: string,
  weight: number,
): void {
  if (from === '' || to === '' || from === to || !Number.isFinite(weight) || weight <= 0) return;
  const row = edges.get(from) ?? new Map<string, number>();
  row.set(to, (row.get(to) ?? 0) + weight);
  edges.set(from, row);
}

function normalizeReplyText(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

function resolveDayLength(manifest: unknown): number {
  if (!isObject(manifest)) return 86_400_000;
  if (isObject(manifest.rhythm)) {
    const value = finiteOf(manifest.rhythm.dayLengthMs);
    if (value !== null && value > 0) return value;
  }
  if (isObject(manifest.worldPolicies)) {
    const calendar = manifest.worldPolicies.calendar;
    if (isObject(calendar)) {
      const value = finiteOf(calendar.dayLengthMs);
      if (value !== null && value > 0) return value;
    }
  }
  const top = finiteOf(manifest.dayLengthMs);
  if (top !== null && top > 0) return top;
  return 86_400_000;
}

function simulationTimeFromUserMessage(content: string): number | null {
  const match = /\bsimulationTime\b\s*[:=]?\s*(\d+)/iu.exec(content);
  if (match === null) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Wake traces have a wall-clock startedAt; simulation day attribution must come from the
 * committed turn record (journal turns[].startedAt) or an explicit simulationTime rendered into
 * the trace, never from the wall clock.
 */
function simulationTimeOfTrace(
  trace: Record<string, unknown>,
  turnId: string,
  turnSimulationTimes: ReadonlyMap<string, number>,
): number | null {
  const fromJournal = turnSimulationTimes.get(turnId);
  if (fromJournal !== undefined) return fromJournal;
  const direct = finiteOf(trace.simulationTime);
  if (direct !== null && direct >= 0) return direct;
  const messages = Array.isArray(trace.messages) ? trace.messages : [];
  for (const message of messages) {
    if (!isObject(message) || message.role !== 'user') continue;
    return typeof message.content === 'string'
      ? simulationTimeFromUserMessage(message.content)
      : null;
  }
  return null;
}

function readReplies(
  root: string,
  dayLengthMs: number,
  turnSimulationTimes: ReadonlyMap<string, number>,
): ReplyRecord[] {
  const agentDir = join(root, 'agent');
  if (!existsSync(agentDir)) return [];
  const replies: ReplyRecord[] = [];
  for (const entry of readdirSync(agentDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(agentDir, entry.name);
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!/^turn-.*\.json$/u.test(file) || file.includes('-attempt-')) continue;
      let trace: unknown;
      try {
        trace = JSON.parse(readFileSync(join(dir, file), 'utf8'));
      } catch {
        continue;
      }
      if (!isObject(trace)) continue;
      const turnId = textOf(trace.turnId) || file.replace(/\.json$/u, '');
      const at = simulationTimeOfTrace(trace, turnId, turnSimulationTimes);
      if (at === null) continue;
      const messages = Array.isArray(trace.messages) ? trace.messages : [];
      const parts: string[] = [];
      for (const message of messages) {
        if (!isObject(message) || message.role !== 'assistant') continue;
        if (typeof message.content === 'string' && message.content.trim() !== '')
          parts.push(message.content.trim());
      }
      if (parts.length === 0) continue;
      const text = parts.join('\n');
      const actorId = textOf(trace.actorId) || entry.name;
      replies.push({
        id: `${actorId}/${file}`,
        actorId,
        at,
        day: Math.floor(at / dayLengthMs) + 1,
        text,
        wordBag: wordBagSet(text),
        ngram: ngramSet(text),
      });
    }
  }
  return replies.sort(
    (a, b) => a.at - b.at || a.actorId.localeCompare(b.actorId) || a.id.localeCompare(b.id),
  );
}

export type EchoingReplyInput = {
  readonly id: string;
  readonly actorId: string;
  readonly at: number;
  readonly day: number;
  readonly text: string;
};

/**
 * The same Echoing observation over an explicit, already-captured reply list (used by the
 * associative recall on/off comparison command without writing temporary towns back to disk).
 */
export function echoingMetricsOfReplies(replies: readonly EchoingReplyInput[]): DiversityEchoing {
  const records: ReplyRecord[] = [...replies]
    .sort((a, b) => a.at - b.at || a.actorId.localeCompare(b.actorId) || a.id.localeCompare(b.id))
    .map((reply) => ({
      ...reply,
      wordBag: wordBagSet(reply.text),
      ngram: ngramSet(reply.text),
    }));
  const pairs: { readonly wordBagJaccard: number; readonly ngramJaccard: number }[] = [];
  const byDay = new Map<number, ReplyRecord[]>();
  for (const reply of records) {
    const list = byDay.get(reply.day) ?? [];
    list.push(reply);
    byDay.set(reply.day, list);
  }
  for (const dayReplies of byDay.values()) {
    for (let index = 1; index < dayReplies.length; index++) {
      const previous = dayReplies[index - 1]!;
      const current = dayReplies[index]!;
      if (previous.actorId === current.actorId) continue;
      pairs.push({
        wordBagJaccard: jaccard(previous.wordBag, current.wordBag),
        ngramJaccard: jaccard(previous.ngram, current.ngram),
      });
    }
  }
  return buildEchoing(records, pairs);
}

function buildEchoing(
  dayReplies: readonly ReplyRecord[],
  pairs: readonly {
    readonly wordBagJaccard: number;
    readonly ngramJaccard: number;
  }[],
): DiversityEchoing {
  const lengths = dayReplies.map((reply) => reply.text.length);
  const politePhraseCounts = new Map<string, number>();
  let politeReplyCount = 0;
  const normalizedCounts = new Map<string, number>();
  for (const reply of dayReplies) {
    let polite = false;
    for (const phrase of POLITE_PHRASES) {
      if (reply.text.includes(phrase)) {
        polite = true;
        politePhraseCounts.set(phrase, (politePhraseCounts.get(phrase) ?? 0) + 1);
      }
    }
    if (polite) politeReplyCount++;
    const normalized = normalizeReplyText(reply.text);
    normalizedCounts.set(normalized, (normalizedCounts.get(normalized) ?? 0) + 1);
  }
  const topRepeated = Math.max(0, ...normalizedCounts.values());
  return {
    replies: dayReplies.length,
    replyLengthChars: {
      min: lengths.length === 0 ? null : Math.min(...lengths),
      median: medianOf(lengths),
      mean: meanOf(lengths),
      max: lengths.length === 0 ? null : Math.max(...lengths),
    },
    adjacentWakePairs: pairs.length,
    differentResidentPairs: pairs.length,
    wordBagJaccardMean: meanOf(pairs.map((pair) => pair.wordBagJaccard)),
    ngramJaccardMean: meanOf(pairs.map((pair) => pair.ngramJaccard)),
    politeReplyCount,
    politeReplyRatio: dayReplies.length === 0 ? null : politeReplyCount / dayReplies.length,
    distinctReplyRatio: dayReplies.length === 0 ? null : normalizedCounts.size / dayReplies.length,
    topRepeatedReplyShare: dayReplies.length === 0 ? null : topRepeated / dayReplies.length,
    politePhrases: [...politePhraseCounts.entries()]
      .filter(([, count]) => count > 0)
      .map(([phrase, count]) => ({ phrase, count }))
      .sort((a, b) => b.count - a.count || a.phrase.localeCompare(b.phrase)),
  };
}

function buildDayReport(input: {
  readonly day: number;
  readonly acc: CommerceDayAccumulator;
  readonly residents: readonly string[];
  readonly replies: readonly ReplyRecord[];
  readonly pairs: readonly {
    readonly wordBagJaccard: number;
    readonly ngramJaccard: number;
  }[];
}): DiversityDayReport {
  const { day, acc, residents, replies, pairs } = input;
  const consumptionByResident = residents.map((residentId) => ({
    residentId,
    orderSpend: acc.orderSpendByResident[residentId] ?? 0,
    paymentOutflow: acc.paymentOutflowByResident[residentId] ?? 0,
    savingsNet: acc.savingsByResident[residentId] ?? 0,
    consumedQuantity: acc.consumedQuantityByResident[residentId] ?? 0,
  }));
  const consumptionSavings: DiversityConsumptionSavings = {
    orderSpendTotal: acc.orderSpendByResident
      ? Object.values(acc.orderSpendByResident).reduce((sum, value) => sum + value, 0)
      : 0,
    orderCount: acc.orderCount,
    paymentOutflowTotal: acc.paymentOutflowTotal,
    paymentInflowTotal: acc.paymentInflowTotal,
    paymentCount: acc.paymentCount,
    depositNetTotal: Object.values(acc.savingsByResident).reduce((sum, value) => sum + value, 0),
    consumedQuantityTotal: acc.consumedQuantityTotal,
    consumptionByResident,
    orderSpendDispersion: dispersionOf(consumptionByResident.map((row) => row.orderSpend)),
    paymentOutflowDispersion: dispersionOf(consumptionByResident.map((row) => row.paymentOutflow)),
    savingsNetDispersion: dispersionOf(consumptionByResident.map((row) => row.savingsNet)),
  };

  const byCommodity = [...acc.pricesByCommodity.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([commodity, offersMap]) => {
      const offers = [...offersMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([offerId, unitPrice]) => ({ offerId, unitPrice }));
      return {
        commodity,
        offerCount: offers.length,
        dispersion: dispersionOf(offers.map((offer) => offer.unitPrice)),
        offers,
      };
    });
  const overallPrices = byCommodity.flatMap((group) =>
    group.offers.map((offer) => offer.unitPrice),
  );
  const pricing: DiversityPricing = {
    activeOfferCount: overallPrices.length,
    offerChangedEvents: acc.offerChangedEvents,
    overallDispersion: dispersionOf(overallPrices),
    byCommodity,
  };

  const perResidentConcentration = [...acc.counterpartyEdges.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([residentId, edgesMap]) => {
      const counterparties = [...edgesMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([counterpartyId, weight]) => ({ counterpartyId, weight }));
      const totalWeight = counterparties.reduce((sum, row) => sum + row.weight, 0);
      const withShares = counterparties
        .map((row) => ({
          ...row,
          share: totalWeight > 0 ? row.weight / totalWeight : 0,
        }))
        .sort((a, b) => b.weight - a.weight || a.counterpartyId.localeCompare(b.counterpartyId));
      const top = withShares[0] ?? null;
      return {
        residentId,
        totalWeight,
        counterpartyCount: withShares.length,
        topCounterparty: top?.counterpartyId ?? null,
        topCounterpartyShare: top?.share ?? null,
        hhi: withShares.reduce((sum, row) => sum + row.share ** 2, 0),
        counterparties: withShares,
      };
    })
    .filter((row) => row.counterpartyCount > 0);
  const directedPairs =
    acc.counterpartyEdges.size === 0
      ? 0
      : [...acc.counterpartyEdges.values()].reduce((sum, row) => sum + row.size, 0);
  const counterpartyConcentration: DiversityCounterpartyConcentration = {
    interactionCount: acc.paymentCount + acc.orderCount,
    directedPairs,
    residentsWithInteractions: perResidentConcentration.length,
    meanTopCounterpartyShare: meanOf(
      perResidentConcentration
        .map((row) => row.topCounterpartyShare)
        .filter((value): value is number => value !== null),
    ),
    meanHhi: meanOf(perResidentConcentration.map((row) => row.hhi)),
    perResident: perResidentConcentration,
  };

  const activityOccupation: DiversityActivityOccupation = {
    activityEntropy: entropyOf(acc.activityWeights),
    occupationEntropy: entropyOf(acc.occupationCounts),
  };
  const echoing = buildEchoing(replies, pairs);
  return {
    day,
    consumptionSavings,
    pricing,
    counterpartyConcentration,
    activityOccupation,
    echoing,
  };
}

function renderDiversityMarkdown(result: Omit<DiversityReportResult, 'reportMarkdown'>): string {
  const lines: string[] = [];
  lines.push(`# 长期人格趋同与显性偏好方差只读观测（${result.version}）`);
  lines.push('');
  lines.push(`> 口径声明：${result.disclaimer}`);
  lines.push('');
  lines.push(`- 城镇档案（纯只读）：\`${result.root}\``);
  lines.push(
    `- 源档案指纹（前后）：\`${result.sourceDigestBefore}\` → \`${result.sourceDigestAfter}\`（${result.sourceUnchanged ? '未变' : '已变！'}，共 ${result.sourceFiles} 个文件）`,
  );
  lines.push(
    `- 日长：${result.dayLengthMs}ms；请求观察窗口：${result.requestedDays} 天；本次报告日范围：${result.toDay === 0 ? '（无已提交数据）' : `第 ${result.fromDay} 天至第 ${result.toDay} 天`}；有数据天数：${result.dataDays.length}`,
  );
  lines.push(
    '- 只读与零回流：本命令只读取 journal.jsonl 与 agent/*/turn-*.json，不打开写入器，不写入世界或居民状态、记忆与上下文，不改变任何规则或结算。',
  );
  lines.push('');
  if (result.daily.length === 0) {
    lines.push('（所选窗口内没有可统计的已提交事实或醒来转录。）');
  }
  for (const day of result.daily) {
    lines.push(`## 第 ${day.day} 天`);
    lines.push('');
    const cs = day.consumptionSavings;
    lines.push('### 显性偏好与行为分布方差');
    lines.push('');
    lines.push(
      `- 消费/支付：订单消费合计 ${formatNumber(cs.orderSpendTotal)}（订单 ${cs.orderCount} 笔）；居民对外支付合计 ${formatNumber(cs.paymentOutflowTotal)}，居民收到支付合计 ${formatNumber(cs.paymentInflowTotal)}（收据 ${cs.paymentCount} 笔）；消费数量合计 ${formatNumber(cs.consumedQuantityTotal)}。`,
    );
    lines.push(
      `- 储蓄/押金净变动合计 ${formatNumber(cs.depositNetTotal)}。居民间方差：订单消费均值 ${formatNumber(cs.orderSpendDispersion.mean)}、方差 ${formatNumber(cs.orderSpendDispersion.variance)}、变异系数 ${formatNumber(cs.orderSpendDispersion.coefficientOfVariation)}；对外支付均值 ${formatNumber(cs.paymentOutflowDispersion.mean)}、方差 ${formatNumber(cs.paymentOutflowDispersion.variance)}；储蓄净变动均值 ${formatNumber(cs.savingsNetDispersion.mean)}、方差 ${formatNumber(cs.savingsNetDispersion.variance)}。`,
    );
    if (cs.consumptionByResident.length > 0) {
      lines.push(
        `- 居民明细：${cs.consumptionByResident
          .map(
            (row) =>
              `\`${row.residentId}\` 订单消费=${formatNumber(row.orderSpend)}，对外支付=${formatNumber(row.paymentOutflow)}，储蓄净变动=${formatNumber(row.savingsNet)}，消费数量=${formatNumber(row.consumedQuantity)}`,
          )
          .join('；')}`,
      );
    }
    const pricing = day.pricing;
    lines.push(
      `- 定价离散度：当日出现变更且有效的报价 ${pricing.activeOfferCount} 个（OfferChanged 事件 ${pricing.offerChangedEvents} 次）；整体单价均值 ${formatNumber(pricing.overallDispersion.mean)}、标准差 ${formatNumber(pricing.overallDispersion.stddev)}、变异系数 ${formatNumber(pricing.overallDispersion.coefficientOfVariation)}、最小 ${formatNumber(pricing.overallDispersion.min)}、最大 ${formatNumber(pricing.overallDispersion.max)}。`,
    );
    for (const group of pricing.byCommodity) {
      lines.push(
        `  - 商品 \`${group.commodity}\`：报价 ${group.offerCount} 个，均值 ${formatNumber(group.dispersion.mean)}、方差 ${formatNumber(group.dispersion.variance)}、变异系数 ${formatNumber(group.dispersion.coefficientOfVariation)}；报价明细：${group.offers.map((offer) => `\`${offer.offerId}\`=${formatNumber(offer.unitPrice)}`).join('、')}`,
      );
    }
    const cc = day.counterpartyConcentration;
    lines.push(
      `- 交易对手集中度：有互动的居民 ${cc.residentsWithInteractions} 人，有向对手对 ${cc.directedPairs} 条；人均首选对手份额 ${formatNumber(cc.meanTopCounterpartyShare)}，人均 HHI ${formatNumber(cc.meanHhi)}。`,
    );
    if (cc.perResident.length > 0) {
      lines.push(
        `  - 居民明细：${cc.perResident
          .map(
            (row) =>
              `\`${row.residentId}\` 对手 ${row.counterpartyCount} 个、首选 \`${row.topCounterparty ?? '—'}\` 份额 ${formatNumber(row.topCounterpartyShare)}、HHI ${formatNumber(row.hhi)}`,
          )
          .join('；')}`,
      );
    }
    const ao = day.activityOccupation;
    lines.push(
      `- 活动/职业选择熵：活动分布熵 ${formatNumber(ao.activityEntropy.entropy)}（归一化 ${formatNumber(ao.activityEntropy.normalizedEntropy)}，类别 ${ao.activityEntropy.distinct} 个，总权重 ${formatNumber(ao.activityEntropy.total)}）；职业分布熵 ${formatNumber(ao.occupationEntropy.entropy)}（归一化 ${formatNumber(ao.occupationEntropy.normalizedEntropy)}，类别 ${ao.occupationEntropy.distinct} 个）。`,
    );
    lines.push('');
    lines.push('### 多轮对话/相邻唤醒同化与回声观测（Echoing）');
    lines.push('');
    const echo = day.echoing;
    lines.push(
      `- 回复/转录 ${echo.replies} 条；长度（字符）最小 ${formatNumber(echo.replyLengthChars.min)}、中位 ${formatNumber(echo.replyLengthChars.median)}、均值 ${formatNumber(echo.replyLengthChars.mean)}、最大 ${formatNumber(echo.replyLengthChars.max)}。`,
    );
    lines.push(
      `- 相邻唤醒对（仅不同居民）：${echo.differentResidentPairs} 对；词袋（汉字二元组+英文词）Jaccard 均值 ${formatNumber(echo.wordBagJaccardMean)}；三元组 n-gram Jaccard 均值 ${formatNumber(echo.ngramJaccardMean)}。`,
    );
    lines.push(
      `- 礼貌模板化塌缩观察指标（只呈现比例，不下判断）：含礼貌用语回复 ${echo.politeReplyCount} 条，占比 ${formatNumber(echo.politeReplyRatio)}；去标点后不同回复占比 ${formatNumber(echo.distinctReplyRatio)}；最高重复回复占比 ${formatNumber(echo.topRepeatedReplyShare)}。`,
    );
    if (echo.politePhrases.length > 0)
      lines.push(
        `  - 出现礼貌用语频次：${echo.politePhrases.map((item) => `「${item.phrase}」×${item.count}`).join('、')}`,
      );
    lines.push('');
  }
  const agg = result.aggregate;
  lines.push('## 窗口汇总（只读事实统计）');
  lines.push('');
  lines.push(
    `- 报告天数 ${agg.daysReported}（其中有数据 ${agg.daysWithData} 天）；订单消费合计 ${formatNumber(agg.totalOrderSpend)}，居民对外支付合计 ${formatNumber(agg.totalPaymentOutflow)}，储蓄/押金净变动合计 ${formatNumber(agg.totalDepositNet)}，回复转录合计 ${agg.totalReplies} 条，不同居民相邻唤醒对合计 ${agg.totalDifferentResidentPairs} 对。`,
  );
  lines.push(
    `- 日均水平：定价变异系数 ${formatNumber(agg.meanPricingCv)}，人均首选对手份额 ${formatNumber(agg.meanTopCounterpartyShare)}，人均对手 HHI ${formatNumber(agg.meanCounterpartyHhi)}，活动熵 ${formatNumber(agg.meanActivityEntropy)}，职业熵 ${formatNumber(agg.meanOccupationEntropy)}，词袋 Jaccard ${formatNumber(agg.meanWordBagJaccard)}，三元组 n-gram Jaccard ${formatNumber(agg.meanNgramJaccard)}，礼貌用语回复占比 ${formatNumber(agg.meanPoliteReplyRatio)}，不同回复占比 ${formatNumber(agg.meanDistinctReplyRatio)}。`,
  );
  lines.push('');
  lines.push('## 口径与限制');
  lines.push('');
  lines.push(
    '- 统计对象只有已提交 journal 事实与已落盘 turn-*.json 助手回复；回复按模拟时间归日（优先 journal 中该 turnId 的已提交模拟时间，其次轨迹顶层 simulationTime 或首条 user 消息里的 simulationTime；墙钟 startedAt 不参与归日），工具调用、系统提示、未落盘内容不进入统计，缺少可归属模拟时间或助手内容的轨迹会被跳过并在下一次读取时同样跳过（确定性）。',
  );
  lines.push(
    '- 词袋/ n-gram 重叠仅作相邻唤醒用语的客观相似度观测，不能证明模仿、因果或群体趋同；礼貌用语占比与不同回复占比只是模板化风险的观察指标，不构成对任何居民的评价或打分。',
  );
  lines.push(
    '- 本命令纯只读：源档案前后指纹必须一致；任何统计结果都不会写回世界状态、居民上下文或记忆，也不会改变模拟规则。',
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}

/**
 * Pure read-only operator analysis: statistics from committed journal.jsonl and agent/<id>/turn-*.json.
 * Never opens an OpenSocietyRuntime writer or writes into the source archive.
 */
export function exportDiversityReport(options: DiversityReportOptions): DiversityReportResult {
  const started = (options.now ?? Date.now)();
  const root = options.root;
  const requestedDays = options.days ?? DEFAULT_DIVERSITY_DAYS;
  if (!Number.isSafeInteger(requestedDays) || requestedDays < 1 || requestedDays > 3650)
    throw new Error('diversity-report-days-must-be-a-positive-integer');
  if (!existsSync(join(root, 'manifest.json'))) throw new Error('diversity-report-not-a-town');
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  } catch {
    throw new Error('diversity-report-manifest-unreadable');
  }
  const dayLengthMs = resolveDayLength(manifest);
  const residentIds = new Set<string>();
  if (isObject(manifest) && Array.isArray(manifest.residents))
    for (const resident of manifest.residents)
      if (isObject(resident)) {
        const id = textOf(resident.id);
        if (id !== '') residentIds.add(id);
      }

  const sourceBefore = townFileDigests(root);
  const sourceDigestBefore = listingDigest(sourceBefore);
  const dayAccumulators = new Map<number, CommerceDayAccumulator>();
  const seenOrders = new Set<string>();
  const seenReceipts = new Set<string>();
  const depositStates = new Map<
    string,
    { payerId: string; beneficiaryId: string; status: string; amount: number }
  >();
  const accumulatorOf = (day: number): CommerceDayAccumulator => {
    const existing = dayAccumulators.get(day);
    if (existing !== undefined) return existing;
    const next = emptyAccumulator();
    dayAccumulators.set(day, next);
    return next;
  };
  const dayOf = (at: number) => {
    const safe = Number.isFinite(at) && at >= 0 ? at : 0;
    return Math.floor(safe / dayLengthMs) + 1;
  };

  const processCommerceEvent = (
    acc: CommerceDayAccumulator,
    event: Record<string, unknown>,
  ): void => {
    if (event.type === 'OfferChanged') {
      acc.offerChangedEvents++;
      const offer = isObject(event.offer) ? event.offer : null;
      if (offer === null) return;
      const commodity = textOf(offer.commodity);
      const offerId = textOf(offer.id);
      if (offerId === '') return;
      if (offer.active === false) {
        const map = acc.pricesByCommodity.get(commodity);
        if (map !== undefined) map.delete(offerId);
        return;
      }
      const unitPrice = finiteOf(offer.unitPrice);
      if (commodity === '' || unitPrice === null || unitPrice <= 0) return;
      const map = acc.pricesByCommodity.get(commodity) ?? new Map<string, number>();
      map.set(offerId, unitPrice);
      acc.pricesByCommodity.set(commodity, map);
      return;
    }
    if (event.type === 'OrderChanged') {
      const order = isObject(event.order) ? event.order : null;
      if (order === null) return;
      const orderId = textOf(order.id);
      const status = textOf(order.status);
      const total = finiteOf(order.total);
      if (
        orderId === '' ||
        seenOrders.has(orderId) ||
        !PAID_ORDER_STATUSES.has(status) ||
        total === null ||
        total < 0
      )
        return;
      const buyerId = textOf(order.buyerId);
      const sellerId = textOf(order.sellerId);
      if (buyerId !== '' && isResidentEndpoint(buyerId, residentIds)) {
        residentIds.add(buyerId);
        addNumber(acc.orderSpendByResident, buyerId, total);
        addEdge(acc.counterpartyEdges, buyerId, sellerId, total);
      }
      if (sellerId !== '' && isResidentEndpoint(sellerId, residentIds)) residentIds.add(sellerId);
      seenOrders.add(orderId);
      acc.orderCount++;
      return;
    }
    if (event.type === 'PaymentReceiptRecorded') {
      const receipt = isObject(event.receipt) ? event.receipt : null;
      if (receipt === null) return;
      const receiptId = textOf(receipt.id);
      const amount = finiteOf(receipt.amount);
      if (receiptId === '' || seenReceipts.has(receiptId) || amount === null || amount <= 0) return;
      const fromId = textOf(receipt.fromId);
      const toId = textOf(receipt.toId);
      if (isResidentEndpoint(fromId, residentIds)) {
        residentIds.add(fromId);
        addNumber(acc.paymentOutflowByResident, fromId, amount);
        acc.paymentOutflowTotal += amount;
        addEdge(acc.counterpartyEdges, fromId, toId, amount);
      }
      if (isResidentEndpoint(toId, residentIds)) {
        residentIds.add(toId);
        addNumber(acc.paymentInflowByResident, toId, amount);
        acc.paymentInflowTotal += amount;
      }
      seenReceipts.add(receiptId);
      acc.paymentCount++;
      return;
    }
    if (event.type === 'DepositChanged') {
      const deposit = isObject(event.deposit) ? event.deposit : null;
      if (deposit === null) return;
      const id = textOf(deposit.id);
      const payerId = textOf(deposit.payerId);
      const beneficiaryId = textOf(deposit.beneficiaryId);
      const status = textOf(deposit.status);
      const amount = finiteOf(deposit.amount) ?? 0;
      if (id === '' || payerId === '' || !isResidentEndpoint(payerId, residentIds)) return;
      residentIds.add(payerId);
      if (beneficiaryId !== '' && isResidentEndpoint(beneficiaryId, residentIds))
        residentIds.add(beneficiaryId);
      const previous = depositStates.get(id);
      if (previous === undefined) {
        depositStates.set(id, { payerId, beneficiaryId, status, amount });
        // Escrow money leaves the payer's wallet into the deposit; a returned deposit gives it
        // back and a settled deposit transfers it to the beneficiary (conserving the total).
        if (status === 'held') addNumber(acc.savingsByResident, payerId, -amount);
        return;
      }
      if (previous.status === 'held' && status !== 'held') {
        const held = previous.amount;
        if (status === 'returned') addNumber(acc.savingsByResident, previous.payerId, held);
        else if (status === 'settled')
          addNumber(acc.savingsByResident, previous.beneficiaryId, held);
        depositStates.set(id, {
          payerId,
          beneficiaryId,
          status,
          amount,
        });
      }
    }
  };

  const processWorldEvent = (acc: CommerceDayAccumulator, event: Record<string, unknown>): void => {
    const type = textOf(event.type);
    const payload = isObject(event.payload) ? event.payload : null;
    if (type === 'ResidentCommerceCommitted' && payload !== null) {
      const events = Array.isArray(payload.events) ? payload.events : [];
      for (const commerceEvent of events)
        if (isObject(commerceEvent)) processCommerceEvent(acc, commerceEvent);
      return;
    }
    if (payload === null) return;
    if (type === 'CommodityConsumed') {
      const agentId = textOf(payload.agentId);
      const quantity = finiteOf(payload.quantity);
      if (agentId === '' || quantity === null || quantity <= 0) return;
      residentIds.add(agentId);
      addNumber(acc.consumedQuantityByResident, agentId, quantity);
      acc.consumedQuantityTotal += quantity;
      return;
    }
    if (
      type === 'DepositMade' ||
      type === 'WithdrawalMade' ||
      type === 'TimedDepositMade' ||
      type === 'TimedWithdrawalMade'
    ) {
      const agentId = textOf(payload.agentId);
      const amount = finiteOf(payload.amount);
      if (agentId === '' || amount === null || !isResidentEndpoint(agentId, residentIds)) return;
      residentIds.add(agentId);
      const deposited = type === 'DepositMade' || type === 'TimedDepositMade';
      addNumber(acc.savingsByResident, agentId, deposited ? amount : -amount);
      return;
    }
    if (type === 'AgentActivityTimeCommitted') {
      const agentId = textOf(payload.agentId);
      const activity = textOf(payload.activity);
      if (agentId === '') return;
      residentIds.add(agentId);
      if (activity === '') return;
      const duration = finiteOf(payload.durationSeconds);
      const weight = duration !== null && duration > 0 ? duration : 1;
      addNumber(acc.activityWeights, activity, weight);
      return;
    }
    if (type === 'JobAssigned' || type === 'EnterpriseMemberJoined') {
      const agentId = textOf(payload.agentId);
      const occupation = textOf(payload.occupationName);
      if (agentId === '') return;
      residentIds.add(agentId);
      if (occupation !== '') addNumber(acc.occupationCounts, occupation, 1);
    }
  };

  const turnSimulationTimes = new Map<string, number>();
  forEachCommittedRecord(root, (commit: OpenSocietyCommit) => {
    const timestamp = typeof commit.at === 'number' && Number.isFinite(commit.at) ? commit.at : 0;
    for (const turn of commit.turns ?? []) {
      const turnId = textOf(turn.id);
      if (turnId === '') continue;
      const rawStarted = finiteOf(turn.startedAt);
      const startedAt = rawStarted !== null && rawStarted >= 0 ? rawStarted : timestamp;
      const existing = turnSimulationTimes.get(turnId);
      if (existing === undefined || startedAt < existing)
        turnSimulationTimes.set(turnId, startedAt);
    }
    const commitDay = dayOf(timestamp);
    const accForCommit = accumulatorOf(commitDay);
    for (const worldEvent of commit.worldEvents ?? []) {
      if (!isObject(worldEvent)) continue;
      const occurredAt = finiteOf(worldEvent.occurredAt) ?? timestamp;
      const day = dayOf(occurredAt);
      processWorldEvent(day === commitDay ? accForCommit : accumulatorOf(day), worldEvent);
    }
  });

  const allReplies = readReplies(root, dayLengthMs, turnSimulationTimes);
  for (const reply of allReplies) residentIds.add(reply.actorId);
  const sortedResidents = [...residentIds].sort((a, b) => a.localeCompare(b));
  const dataDays = new Set<number>([
    ...dayAccumulators.keys(),
    ...allReplies.map((reply) => reply.day),
  ]);
  const toDay = dataDays.size === 0 ? 0 : Math.max(...dataDays);
  const fromDay = toDay === 0 ? 0 : Math.max(1, toDay - requestedDays + 1);
  const daysInWindow: number[] = [];
  if (toDay > 0) for (let day = fromDay; day <= toDay; day++) daysInWindow.push(day);
  const windowSet = new Set(daysInWindow);
  const windowReplies = allReplies.filter((reply) => windowSet.has(reply.day));
  const pairsByDay = new Map<number, { wordBagJaccard: number; ngramJaccard: number }[]>();
  for (const day of daysInWindow) {
    const dayReplies = windowReplies.filter((reply) => reply.day === day);
    for (let index = 1; index < dayReplies.length; index++) {
      const previous = dayReplies[index - 1]!;
      const current = dayReplies[index]!;
      if (previous.actorId === current.actorId) continue;
      const pair = {
        wordBagJaccard: jaccard(previous.wordBag, current.wordBag),
        ngramJaccard: jaccard(previous.ngram, current.ngram),
      };
      const list = pairsByDay.get(day) ?? [];
      list.push(pair);
      pairsByDay.set(day, list);
    }
  }

  const daily: DiversityDayReport[] = [];
  for (const day of daysInWindow) {
    const acc = dayAccumulators.get(day) ?? emptyAccumulator();
    const replies = windowReplies.filter((reply) => reply.day === day);
    const pairs = pairsByDay.get(day) ?? [];
    daily.push(
      buildDayReport({
        day,
        acc,
        residents: sortedResidents,
        replies,
        pairs,
      }),
    );
  }

  const sourceAfter = townFileDigests(root);
  const sourceDigestAfter = listingDigest(sourceAfter);
  if (sourceDigestAfter !== sourceDigestBefore)
    throw new Error('diversity-report-source-archive-changed');

  const pricedDays = daily
    .map((day) => day.pricing.overallDispersion.coefficientOfVariation)
    .filter((value): value is number => value !== null);
  const aggregate: DiversityAggregate = {
    daysReported: daily.length,
    daysWithData: daily.filter((day) => dataDays.has(day.day)).length,
    totalOrderSpend: daily.reduce((sum, day) => sum + day.consumptionSavings.orderSpendTotal, 0),
    totalPaymentOutflow: daily.reduce(
      (sum, day) => sum + day.consumptionSavings.paymentOutflowTotal,
      0,
    ),
    totalDepositNet: daily.reduce((sum, day) => sum + day.consumptionSavings.depositNetTotal, 0),
    totalReplies: daily.reduce((sum, day) => sum + day.echoing.replies, 0),
    totalDifferentResidentPairs: daily.reduce(
      (sum, day) => sum + day.echoing.differentResidentPairs,
      0,
    ),
    meanPricingCv: meanOf(pricedDays),
    meanTopCounterpartyShare: meanOf(
      daily
        .map((day) => day.counterpartyConcentration.meanTopCounterpartyShare)
        .filter((value): value is number => value !== null),
    ),
    meanCounterpartyHhi: meanOf(
      daily
        .map((day) => day.counterpartyConcentration.meanHhi)
        .filter((value): value is number => value !== null),
    ),
    meanActivityEntropy: meanOf(
      daily
        .filter((day) => day.activityOccupation.activityEntropy.total > 0)
        .map((day) => day.activityOccupation.activityEntropy.entropy),
    ),
    meanOccupationEntropy: meanOf(
      daily
        .filter((day) => day.activityOccupation.occupationEntropy.total > 0)
        .map((day) => day.activityOccupation.occupationEntropy.entropy),
    ),
    meanWordBagJaccard: meanOf(
      daily
        .map((day) => day.echoing.wordBagJaccardMean)
        .filter((value): value is number => value !== null),
    ),
    meanNgramJaccard: meanOf(
      daily
        .map((day) => day.echoing.ngramJaccardMean)
        .filter((value): value is number => value !== null),
    ),
    meanPoliteReplyRatio: meanOf(
      daily
        .map((day) => day.echoing.politeReplyRatio)
        .filter((value): value is number => value !== null),
    ),
    meanDistinctReplyRatio: meanOf(
      daily
        .map((day) => day.echoing.distinctReplyRatio)
        .filter((value): value is number => value !== null),
    ),
  };

  const partial: Omit<DiversityReportResult, 'reportMarkdown'> = {
    version: DIVERSITY_REPORT_VERSION,
    root,
    dayLengthMs,
    requestedDays,
    fromDay,
    toDay,
    dataDays: [...dataDays].sort((a, b) => a - b),
    elapsedMs: (options.now ?? Date.now)() - started,
    sourceFiles: sourceBefore.length,
    sourceDigestBefore,
    sourceDigestAfter,
    sourceUnchanged: sourceDigestAfter === sourceDigestBefore,
    readOnly: true,
    writeBack: false,
    disclaimer: DIVERSITY_DISCLAIMER,
    daily,
    aggregate,
  };
  return { ...partial, reportMarkdown: renderDiversityMarkdown(partial) };
}
