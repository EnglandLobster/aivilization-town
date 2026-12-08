/**
 * Activity-stage vocabulary for the map.
 *
 * The nine-odd stage names below are exactly the contract's closed set
 * (`OBSERVATION_ACTIVITY_STAGES`). The microscope does not add a stage of its own: a town that
 * records no `working` badge shows none. Facts that look like an activity — a consultation
 * (`world.doctor`), an in-person conversation (`nearby.speak`) — stay in the fact lane of the
 * timeline instead of being promoted into a body stage.
 */
import type { ActivityStage } from '../model';

export type StageTone =
  | 'neutral'
  | 'move'
  | 'work'
  | 'rest'
  | 'learn'
  | 'meal'
  | 'trade'
  | 'deliver'
  | 'produce';

export type StageBadgeView = {
  readonly stage: string;
  readonly label: string;
  readonly english: string;
  readonly tone: StageTone;
  /** A CSS animation hook; `none` means the badge is static. */
  readonly motion: 'none' | 'walk' | 'sleep' | 'work' | 'trade';
};

const STAGE_VIEWS: Record<ActivityStage, StageBadgeView> = {
  idle: { stage: 'idle', label: '闲置', english: 'idle', tone: 'neutral', motion: 'none' },
  leaving: { stage: 'leaving', label: '出门', english: 'leaving', tone: 'move', motion: 'walk' },
  walking: { stage: 'walking', label: '步行中', english: 'walking', tone: 'move', motion: 'walk' },
  'waiting-transit': {
    stage: 'waiting-transit',
    label: '等车',
    english: 'waiting',
    tone: 'move',
    motion: 'none',
  },
  riding: { stage: 'riding', label: '乘车', english: 'riding', tone: 'move', motion: 'walk' },
  arrived: { stage: 'arrived', label: '已到达', english: 'arrived', tone: 'move', motion: 'none' },
  fetching: {
    stage: 'fetching',
    label: '取货中',
    english: 'fetching',
    tone: 'deliver',
    motion: 'none',
  },
  working: { stage: 'working', label: '上班中', english: 'working', tone: 'work', motion: 'work' },
  sleeping: {
    stage: 'sleeping',
    label: '睡眠中',
    english: 'sleeping',
    tone: 'rest',
    motion: 'sleep',
  },
  studying: {
    stage: 'studying',
    label: '学习中',
    english: 'studying',
    tone: 'learn',
    motion: 'work',
  },
  eating: { stage: 'eating', label: '吃饭中', english: 'eating', tone: 'meal', motion: 'none' },
  trading: {
    stage: 'trading',
    label: '交易中',
    english: 'trading',
    tone: 'trade',
    motion: 'trade',
  },
  delivering: {
    stage: 'delivering',
    label: '配送中',
    english: 'delivering',
    tone: 'deliver',
    motion: 'walk',
  },
  producing: {
    stage: 'producing',
    label: '生产中',
    english: 'producing',
    tone: 'produce',
    motion: 'work',
  },
};

/**
 * All contract stages, in the contract's order. The `Record` above is exhaustive over
 * `ActivityStage`, so this list cannot silently miss a stage the contract adds.
 */
export const STAGE_ORDER: readonly ActivityStage[] = Object.keys(STAGE_VIEWS) as ActivityStage[];

export function stageView(stage: string): StageBadgeView {
  return (
    STAGE_VIEWS[stage as ActivityStage] ?? {
      stage,
      label: '未知阶段',
      english: stage || 'unknown',
      tone: 'neutral',
      motion: 'none',
    }
  );
}

export function stageLabel(stage: string): string {
  return stageView(stage).label;
}

/** Facts the microscope may show, translated for display. Unknown labels stay verbatim. */
const FACT_LABELS: Record<string, string> = {
  'nearby.look': '环顾四周',
  'nearby.speak': '当面交谈',
  'messages.send': '发送私信',
  'messages.read': '阅读私信',
  'world.move': '步行前往',
  'world.arrive': '到达地点',
  'world.doctor': '就诊',
  'world.import': '外部进口',
  'orders.create': '下单',
  'orders.accept': '接单',
  'orders.pay': '付款',
  'orders.deliver': '交付',
  'orders.confirm': '确认收货',
  'offers.publish': '发布报价',
  'reviews.attach': '留下评价',
  'reviews.reply': '回复评价',
  'governance.propose': '提出议案',
  'governance.vote': '投票',
  'governance.close': '议案关票',
  'governance.execute': '执行决议',
  'body.plan': '出行计划',
};

export function factLabel(label: string): string {
  return FACT_LABELS[label] ?? label;
}

export type FactTone = 'speech' | 'move' | 'trade' | 'money' | 'civic' | 'fact';

/** Purely presentational grouping; the raw label is always shown next to it. */
export function factTone(label: string): FactTone {
  if (label.startsWith('messages.') || label === 'nearby.speak') return 'speech';
  if (label.startsWith('world.move') || label === 'body.plan') return 'move';
  if (label.startsWith('orders.')) return 'money';
  if (label.startsWith('offers.') || label === 'world.import' || label === 'reviews.attach') {
    return 'trade';
  }
  if (label.startsWith('governance.')) return 'civic';
  if (label === 'reviews.reply') return 'trade';
  return 'fact';
}
