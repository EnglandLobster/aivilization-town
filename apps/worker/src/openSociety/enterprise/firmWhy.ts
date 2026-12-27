/**
 * How a firm did and what it was down to, in the words its owner reads, and anybody who watches the
 * town: one sentence, and the same things one by one. The numbers are the town's own
 * (`firmResults` in `@aivilization/world`); here they only get their words. Facts and sizes, no advice.
 */
import { portQuote } from '@aivilization/economy';
import {
  customBetween,
  firmResults,
  isSiteCrew,
  sitesOfFirm,
  type FirmCause,
  type FirmCauseKind,
  type FirmResults,
  type PullFactor,
  type SellerCustom,
} from '@aivilization/world';
import { outsidePortOf } from '../outside';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

type Firm = OpenSocietyState['world']['enterprises'][string];
type Town = {
  readonly state: OpenSocietyState;
  readonly manifest: Pick<OpenSocietyManifest, 'townDefinition'>;
};
export type FirmFactor = {
  readonly what: string;
  /** What it brought, or took. */
  readonly yuan: number;
  readonly text: string;
};
export type FirmWhy = {
  readonly text: string;
  readonly factors: readonly FirmFactor[];
  readonly results: FirmResults;
};

/** Less than this is not worth a word. */
const LEAST_CENTS = 500;
const LEAST_SHARE = 0.05;

const NAMES: Readonly<Record<FirmCauseKind, string>> = {
  hands: '人手',
  skill: '手艺',
  materials: '缺料',
  tool: '工具',
  room: '工位',
  power: '水电',
  shift: '班太短',
  barred: '做不成',
  stock: '柜台有没有货',
  price: '价钱',
  spot: '地段',
  idle: '人闲着',
  dearer: '进价',
  spoiled: '坏货',
  'under-cost': '卖价盖不住成本',
  bills: '房租水电税',
};

/** In whole yuan, where there is a yuan of it. */
export const roundYuan = (cents: number): number => {
  const yuan = Math.abs(cents) / 100;
  return yuan >= 1 ? Math.round(yuan) : Math.round(yuan * 100) / 100;
};
const TENTHS = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九'];
const tenths = (share: number): string =>
  `${TENTHS[Math.min(9, Math.max(1, Math.round(share * 10)))]!}成`;
/** 贵三成, 便宜两成, 贵一倍. */
const apart = (times: number): string =>
  times >= 1.95
    ? `贵 ${Math.round((times - 1) * 10) / 10} 倍`
    : `${times >= 1 ? '贵' : '便宜'}${tenths(Math.abs(times - 1))}`;
const daysText = (days: number): string =>
  days === 1 ? '昨天' : `前${days === 2 ? '两' : days === 3 ? '三' : ` ${days} `}天`;
const goodsText = (goods: readonly string[]): string => goods.slice(0, 2).join('、');

/** What a price draws tells what it is beside the others (`pricePull`). */
const askedTimes = (pull: number): number => 1 / Math.sqrt(pull);

function causeText({ kind, cents, goods, hours = 0, times = 1 }: FirmCause, done: number): string {
  const what = goodsText(goods);
  const yuan = roundYuan(cents);
  const lost = Math.abs(cents) < 100 ? '' : `，少赚 ${yuan} 元`;
  const waited = hours >= 0.5 ? `，人干等了 ${Math.round(hours)} 小时` : '';
  switch (kind) {
    case 'hands':
      return `${done < 0.05 ? '没人上工，该做的活没做' : `缺人手，该做的活只做了${tenths(done)}`}${lost}`;
    case 'skill':
      return `手生，活做得慢${lost}`;
    case 'materials':
      return `缺料${what === '' ? '' : `（${what}）`}${waited}${lost}`;
    case 'tool':
      return `工具不够或坏了${waited}${lost}`;
    case 'room':
      return `工位占满了${waited}${lost}`;
    case 'power':
      return `停水停电${waited}${lost}`;
    case 'shift':
      return `班剩的时间不够做一份${waited}${lost}`;
    case 'barred':
      return `活做不成${waited}${lost}`;
    case 'stock':
      return `${what}柜台上不够卖${lost}`;
    case 'price':
      return cents < 0
        ? `${what}比别家便宜，多赚 ${yuan} 元`
        : `${what}${times <= 0 ? '太贵，没人肯买' : `比别家${apart(Math.max(1.05, askedTimes(times)))}`}${lost}`;
    case 'spot':
      return cents < 0 ? `门口路过的人多，多赚 ${yuan} 元` : `门口路过的人少${lost}`;
    case 'idle':
      return `货够了，人闲 ${Math.round(hours)} 小时，工钱照付 ${yuan} 元`;
    case 'dearer':
      return `${what}进价${cents < 0 ? '便宜了，少花' : `涨了${times >= 1.05 ? tenths(times - 1) : ''}，多花`} ${yuan} 元`;
    case 'spoiled':
      return `${what}坏掉，亏 ${yuan} 元`;
    case 'under-cost':
      return `卖的钱不够货钱，差 ${yuan} 元`;
    case 'bills':
      return `房租水电税花了 ${yuan} 元`;
  }
}

/** Where the money went, when no one thing explains it. */
function whereItWent(results: FirmResults): string {
  const { soldCents, boughtCents, stockCents, wagesCents, wearCents, otherCents } = results;
  const [name, cents] = (
    [
      ['货钱', boughtCents - stockCents],
      ['工钱', wagesCents],
      ['机器磨损', wearCents],
      ['房租水电税', -otherCents],
    ] as const
  ).reduce((most, one) => (one[1] > most[1] ? one : most));
  const spent = `${name}花了 ${roundYuan(cents)} 元`;
  return soldCents < 100 ? `没卖出东西，${spent}` : `卖了 ${roundYuan(soldCents)} 元，${spent}`;
}

/** What came in or went out by hand, which is neither a profit nor a cost by itself. */
const handedText = (cents: number): string =>
  `另有经手${cents > 0 ? '放进店里' : '拿出去'}的钱和货折 ${roundYuan(cents)} 元，不算在内`;

function sentence(results: FirmResults): string {
  const { handedCents, profitCents, soldCents } = results;
  const large = Math.max(LEAST_CENTS, (Math.abs(profitCents) + soldCents) * LEAST_SHARE);
  const said = tradeSentence(results);
  return Math.abs(handedCents) < large ? said : `${said}；${handedText(handedCents)}`;
}

function tradeSentence(results: FirmResults): string {
  const { profitCents, soldCents, causes, workDone = 1 } = results;
  const least = Math.max(LEAST_CENTS, Math.abs(profitCents) * LEAST_SHARE);
  const say = (one: FirmCause) => causeText(one, workDone);
  const against = causes.filter(({ cents }) => cents >= least);
  const how = daysText(results.days);
  if (profitCents < -99) {
    const top = against.slice(0, 2);
    const told = top.reduce((all, { cents }) => all + cents, 0);
    const spent = whereItWent(results);
    // What explains the least of it is not made out to be the reason.
    const parts =
      told * 3 >= -profitCents
        ? [...top.map(say), ...(top.length < 2 && told * 3 < -2 * profitCents ? [spent] : [])]
        : [
            spent,
            ...top
              .filter(({ kind }) => kind !== 'under-cost')
              .slice(0, 1)
              .map(say),
          ];
    return `${how}亏 ${roundYuan(profitCents)} 元：${parts.join('；')}`;
  }
  const most = [...causes]
    .filter(({ cents }) => Math.abs(cents) >= least)
    .sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents))[0];
  const sold = `卖了 ${roundYuan(soldCents)} 元`;
  return `${how}${profitCents < 100 ? '不赚不亏' : `赚 ${roundYuan(profitCents)} 元`}：${[
    sold,
    ...(most === undefined ? [] : [say(most)]),
  ].join('；')}`;
}

/** Undefined: it has no day behind it yet, nothing happened, or it is there to put up a building. */
export function firmWhy({ state, manifest }: Town, firm: Firm): FirmWhy | undefined {
  const { world } = state;
  if (firm.status !== 'active') return undefined;
  if (sitesOfFirm(world, firm.enterpriseId).some((site) => isSiteCrew(firm, site)))
    return undefined;
  const port = outsidePortOf(state, manifest);
  const results = firmResults(world, firm, (good) =>
    port === undefined ? undefined : portQuote(port, good, 'import', world.clock.now)?.unitPrice,
  );
  if (results === undefined) return undefined;
  const { profitCents, soldCents, boughtCents, wagesCents, causes, workDone = 1 } = results;
  if (Math.abs(profitCents) < 100 && soldCents + boughtCents + wagesCents === 0) return undefined;
  return {
    text: sentence(results),
    factors: causes
      .filter(({ cents, kind }) => Math.abs(cents) >= 100 || (kind === 'hands' && workDone < 0.85))
      .map((one) => ({
        what: NAMES[one.kind],
        yuan: Math.round(-one.cents / 100),
        text: causeText(one, workDone),
      })),
    results,
  };
}

const MISSED: Readonly<Record<PullFactor, string>> = {
  stock: '柜台上不够卖',
  price: '价钱',
  spot: '门口人流',
};
/** What of a seller's goods whoever came by bought, and what kept others: for a shop and a stall alike. */
export function customRows(custom: SellerCustom) {
  return Object.entries(custom)
    .sort(([a], [b]) => a.localeCompare(b, 'zh'))
    .map(([good, { units, missed, price, askedCents }]) => {
      const worst = (Object.entries(missed) as [PullFactor, number][])
        .filter(([, n]) => n >= 0.5)
        .sort((a, b) => b[1] - a[1])[0];
      return {
        commodity: good,
        passersBought: units,
        ...(worst === undefined
          ? {}
          : {
              soldLessBecause: `${
                worst[0] === 'price'
                  ? price <= 0
                    ? `${askedCents / 100} 元太贵，没人肯买`
                    : `比别家${apart(Math.max(1.05, askedTimes(price)))}`
                  : worst[0] === 'spot'
                    ? '门口路过的人少'
                    : MISSED[worst[0]]
              }，少卖约 ${Math.round(worst[1])} 份`,
            }),
      };
    });
}

const DAY_MS = 86_400_000;
/** The last three days and today, as far as they are kept. */
export const customOfLate = (state: OpenSocietyState, seller: string): SellerCustom => {
  const today = Math.floor(state.world.clock.now / DAY_MS);
  return customBetween(state.world, seller, today - 3, today + 1);
};
