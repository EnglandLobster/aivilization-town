/**
 * The town's public money as whoever governs, and whoever voted for them, needs to see it ahead: what
 * comes in and goes out in a day by the last whole days, what of it must be paid every day and what
 * somebody decided on, and how long what is there lasts at that. Out of the ledger; no advice in it.
 */
import { publicReliefOn, type PublicReliefTerms } from '@aivilization/society';
import { superiorAdvanceOf } from '@aivilization/world';
import { roundYuan } from '../enterprise/firmWhy';
import { ledgerMoneyOf } from '../ledger/ledger';
import type { OpenSocietyState } from '../types';

const DAY_MS = 86_400_000;
const TREASURY = 'treasury:public-treasury';
/** Beyond this it is no use to count. */
const LONG_DAYS = 200;

type Kind = {
  readonly pattern: RegExp;
  readonly words: string;
  /** Paid every day by itself, for what the town keeps going. */
  readonly daily?: true;
  /** The town never earns by it: what comes in was paid out before. */
  readonly comesBack?: true;
};
/** What the town takes and pays, by what the payment says of itself; the first that fits. */
const KINDS: readonly Kind[] = [
  { pattern: /superior-grant/u, words: '上级拨款' },
  { pattern: /public-labor/u, words: '医生老师等公家岗位的工钱', daily: true },
  { pattern: /public-office-salary/u, words: '镇长法官的薪水', daily: true },
  { pattern: /study/u, words: '补贴读书', daily: true },
  { pattern: /^bus-/u, words: '班车', daily: true },
  { pattern: /state-owned-subsidy|network|utility-outside/u, words: '补水电站的亏空', daily: true },
  { pattern: /utility-bill/u, words: '水电费' },
  { pattern: /clinic/u, words: '诊费' },
  { pattern: /relief/u, words: '救济' },
  { pattern: /public-infra|external-trade-import|inter-town/u, words: '公共工程', comesBack: true },
  { pattern: /public-payment/u, words: '镇长拨款' },
  { pattern: /subsid/u, words: '行业补贴' },
  { pattern: /^sector-tax/u, words: '行业月税' },
  { pattern: /tax|filing/u, words: '税' },
  { pattern: /^agreement|rent/u, words: '房地租金和约定的付款' },
];
/** What was lent, and what is held back for it, is neither earned nor spent. */
const LENT = /^superior-advance/u;

export type PublicPurse = {
  /** Whole days it is reckoned from. */
  readonly days: number;
  readonly balanceCents: number;
  readonly inCents: number;
  readonly outCents: number;
  /** Of what goes out in a day, what is paid every day by itself. */
  readonly dailyCents: number;
  readonly came: readonly (readonly [string, number])[];
  readonly went: readonly (readonly [string, number])[];
};

/** A day's money of the town, on average over the last whole days, three at most. */
export function publicPurse(state: OpenSocietyState): PublicPurse | undefined {
  const today = Math.floor(state.world.clock.now / DAY_MS);
  const { treasury } = state.world;
  const entries = ledgerMoneyOf(state, TREASURY);
  const first = entries[0];
  if (treasury === undefined || first === undefined) return undefined;
  // A town opens on a morning: its first day is a whole one all the same.
  const days = Math.min(3, today - Math.floor(first.at / DAY_MS));
  if (days <= 0) return undefined;
  const sums = { in: new Map<string, number>(), out: new Map<string, number>() };
  let dailyCents = 0;
  for (const one of entries) {
    // What is settled at midnight is of the day that is over: its grant, its salaries.
    if (one.at <= (today - days) * DAY_MS || one.at > today * DAY_MS || LENT.test(one.reason))
      continue;
    const kind = KINDS.find(({ pattern }) => pattern.test(one.reason));
    const cents = one.amountCents / days;
    // What comes back of a wage, a course or an order that came to nothing was not spent.
    const back = one.direction === 'in' && (kind?.comesBack === true || /refund/u.test(one.reason));
    const side = sums[back ? 'out' : one.direction];
    const words = kind?.words ?? one.purposeLabel;
    side.set(words, (side.get(words) ?? 0) + (back ? -cents : cents));
    if (kind?.daily === true && (back || one.direction === 'out'))
      dailyCents += back ? -cents : cents;
  }
  const sorted = (side: ReadonlyMap<string, number>) =>
    [...side].filter(([, cents]) => cents >= 50).sort(([, a], [, b]) => b - a);
  const total = (side: ReadonlyMap<string, number>) =>
    [...side.values()].reduce((a, b) => a + b, 0);
  return {
    days,
    balanceCents: treasury,
    inCents: total(sums.in),
    outCents: total(sums.out),
    dailyCents: Math.max(0, dailyCents),
    came: sorted(sums.in),
    went: sorted(sums.out),
  };
}

/** How long the money there lasts when so much more goes out than comes in. */
function lasts(balanceCents: number, lossCents: number): string {
  if (lossCents <= 0) return '不会见底';
  const days = Math.floor(balanceCents / lossCents);
  return days >= LONG_DAYS ? `够 ${LONG_DAYS} 天以上` : days < 1 ? '不够一天' : `还够 ${days} 天`;
}

const over = ({ days }: PublicPurse) =>
  days === 1 ? '照昨天这样收支' : `照前${days === 2 ? '两' : '三'}天这样收支`;

/** In half a sentence: how long it lasts. */
export function purseLasts(state: OpenSocietyState): string | undefined {
  const purse = publicPurse(state);
  return purse === undefined
    ? undefined
    : `${over(purse)}，${lasts(purse.balanceCents, purse.outCents - purse.inCents)}`;
}

/** The whole of it, for the table everybody may read. */
export function publicPurseText(state: OpenSocietyState): string | undefined {
  const purse = publicPurse(state);
  if (purse === undefined) return undefined;
  const { balanceCents, inCents, outCents, dailyCents, came, went } = purse;
  const list = (all: PublicPurse['came']) =>
    all.map(([what, cents]) => `${what} ${roundYuan(cents)}`).join('、');
  const { owedCents } = superiorAdvanceOf(state.world);
  return [
    `镇库现有 ${roundYuan(balanceCents)} 元。${over(purse)}，${lasts(balanceCents, outCents - inCents)}`,
    `平均每天收 ${roundYuan(inCents)} 元${came.length === 0 ? '' : `（${list(came)}）`}`,
    `平均每天支 ${roundYuan(outCents)} 元${went.length === 0 ? '' : `（${list(went)}）`}`,
    `其中工钱、读书、班车、水电这些天天要付的 ${roundYuan(dailyCents)} 元；只付这些，${lasts(balanceCents, dailyCents - inCents)}`,
    ...(owedCents > 0
      ? [
          `镇库空了，上级先垫了钱，还欠上级 ${roundYuan(owedCents)} 元，以后从每天的拨款里扣；垫的钱只付天天要付的，不能拿去拨款、救济和做工程`,
        ]
      : []),
  ].join('；');
}

/** What it comes to when somebody decides that so much more, or less, goes out once and every day. */
export function purseAfter(
  state: OpenSocietyState,
  change: { readonly onceCents?: number; readonly perDayCents?: number },
): string {
  const purse = publicPurse(state);
  const left = Math.max(0, (state.world.treasury ?? 0) - (change.onceCents ?? 0));
  const now = `镇库${(change.onceCents ?? 0) > 0 ? '付完' : '现'}剩 ${roundYuan(left)} 元`;
  return purse === undefined
    ? now
    : `${now}，${over(purse)}，${lasts(left, purse.outCents - purse.inCents + (change.perDayCents ?? 0))}`;
}

/** Who would get relief on those terms by how everybody is now, and what it comes to in a day. */
export function reliefNow(
  state: OpenSocietyState,
  { axis, below, amount }: PublicReliefTerms,
): { readonly people: number; readonly all: number; readonly perDayCents: number } {
  const bodies = Object.values(state.world.agents);
  const people = bodies.filter(({ physiology }) => physiology[axis] < below).length;
  return {
    people,
    all: bodies.length,
    perDayCents: publicReliefOn({ axis, below, amount }) ? people * amount : 0,
  };
}

/** What terms of relief come to, for whoever is about to set them or vote on them. */
export function reliefTermsText(state: OpenSocietyState, terms: PublicReliefTerms): string {
  const relief = state.world.publicRelief;
  const { people, all, perDayCents } = reliefNow(state, terms);
  const before = relief === undefined ? 0 : reliefNow(state, relief.current.terms).perDayCents;
  return `照现在大家的身体，全镇 ${all} 人里 ${people} 人能领，每人 ${roundYuan(terms.amount)} 元，一天约 ${roundYuan(perDayCents)} 元；${purseAfter(state, { perDayCents: perDayCents - before })}`;
}
