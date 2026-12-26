/** What became of the town's public money over its last whole days, in one sentence out of the ledger. */
import { roundYuan } from '../enterprise/firmWhy';
import { ledgerMoneyOf } from '../ledger/ledger';
import type { OpenSocietyState } from '../types';

const DAY_MS = 86_400_000;
const TREASURY = 'treasury:public-treasury';

/** What the town takes and pays, called what it is; by what the payment says of itself. */
const WORDS: readonly (readonly [RegExp, string])[] = [
  [/superior-grant/u, '上级拨款'],
  [/utility-bill/u, '水电费'],
  [/^bus-|bus-fare/u, '班车'],
  [/study/u, '补贴读书'],
  [/labor|salary|wage/u, '公家岗位的工钱'],
  [/relief|support|subsid/u, '救济和补助'],
  [/tax|filing/u, '税'],
  [/^agreement|rent/u, '房地租金和约定的付款'],
];
const wordOf = (reason: string, purposeLabel: string): string =>
  WORDS.find(([pattern]) => pattern.test(reason))?.[1] ?? purposeLabel;

export function publicMoneyWhy(state: OpenSocietyState): string | undefined {
  const today = Math.floor(state.world.clock.now / DAY_MS);
  const days = Math.min(3, today);
  if (days === 0) return undefined;
  const sums = { in: new Map<string, number>(), out: new Map<string, number>() };
  for (const one of ledgerMoneyOf(state, TREASURY)) {
    if (one.at < (today - days) * DAY_MS || one.at >= today * DAY_MS) continue;
    const side = sums[one.direction];
    const what = wordOf(one.reason, one.purposeLabel);
    side.set(what, (side.get(what) ?? 0) + one.amountCents);
  }
  const told = (side: 'in' | 'out') => {
    const all = [...sums[side]].sort(([, a], [, b]) => b - a);
    const cents = all.reduce((sum, [, one]) => sum + one, 0);
    const top = all[0];
    const word = side === 'in' ? '收' : '支';
    return {
      cents,
      text:
        top === undefined
          ? `没有${word}`
          : `${word} ${roundYuan(cents)} 元，最大一笔是${top[0]} ${roundYuan(top[1])} 元`,
    };
  };
  const [came, went] = [told('in'), told('out')];
  if (came.cents + went.cents === 0) return undefined;
  const net = came.cents - went.cents;
  const how = days === 1 ? '昨天' : `前${days === 2 ? '两' : '三'}天`;
  return `${how}公共账${net >= 0 ? '多' : '少'}了 ${roundYuan(net)} 元：${came.text}；${went.text}`;
}
