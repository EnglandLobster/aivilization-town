/**
 * The rules of the rehearsal can each find what they are for. The town they are held against is
 * played by `verify:rehearsal`; here every rule is shown one thing that is wrong and one that is not.
 */
import { expect, test } from 'vitest';
import { brainRng } from '../brains/random';
import { slipIn, WAYS } from './slips';
import {
  inAnotherName,
  needlessWake,
  pricedWithoutId,
  receiptAgainstChange,
  rowsAgainstRecords,
  TownRecords,
  UnreadWords,
} from './truth';
import { TryOut } from './tryOut';
import { unreadable } from './words';
import { argumentsIn, writtenCalls } from './writtenCalls';

const HOUR = 3_600_000;
const town = (world: unknown) => new TownRecords({ world } as never);
const keys = (found: readonly { readonly key: string }[]) => found.map(({ key }) => key);

test('a receipt accounts for the money, the goods and the time', () => {
  const before = { revision: 1, cash: 10_000, goods: { 大米: 3 }, busyUntil: 0 };
  const after = { revision: 2, cash: 8_700, goods: { 大米: 5 }, busyUntil: 7 * HOUR };
  const receipt = (text: string, ok = true) =>
    keys(receiptAgainstChange({ tool: 't', ok, text, asked: '', now: 0, before, after }));
  expect(receipt('买了大米 ×2，花了 13 元，第 1 天 07:00 结束')).toEqual([]);
  expect(receipt('办好了')).toHaveLength(3);
  expect(receipt('没有办成', false)).toEqual(['t 说没办成，钱或东西却动了']);
});

test('a row says what the record says', () => {
  const records = town({ offers: { o1: { id: 'o1', unitPrice: 650, placeId: 'p1' } } });
  const row = (unit: number) =>
    rowsAgainstRecords({ rows: [{ offer_id: 'o1', id: 'o1', unit_price_yuan: unit }] }, records);
  expect(row(6.5)).toEqual([]);
  expect(row(7)).toHaveLength(1);
});

test('codes, fields and milliseconds are not for residents; IDs and calls are', () => {
  const records = town({ places: { 'county-mill': { id: 'county-mill' } } });
  const read = (text: string) => keys(unreadable(text, records, new Set()));
  expect(read('先去 county-mill，再调用 market_buy(item_or_offer_id="大米")。')).toEqual([]);
  expect(read('为什么醒：其他原因（activity-completed:sleep）')).not.toEqual([]);
  expect(read('你手头的事要到 simulation time 27300000 才结束。')).not.toEqual([]);
  expect(read('ref\tsourceKey\nE1\tx')).not.toEqual([]);
  expect(read('时间：第 1 天  1 天 09:00')).not.toEqual([]);
});

test('nobody is woken in the middle of something, or for a line not crossed', () => {
  const body = { satiety: 35, energy: 90, health: 90 };
  const lines = { satiety: 20, energy: 20, health: 20 };
  const wake = (reason: string, busy: number) =>
    needlessWake({ reason, at: HOUR, busy, body, lines });
  expect(wake('free-activity', 0)).toEqual([]);
  expect(wake('free-activity', 2 * HOUR)).toHaveLength(1);
  expect(wake('interrupt:addressed:message:m1', 2 * HOUR)).toEqual([]);
  expect(wake('interrupt:body-threshold:satiety', 2 * HOUR)).toHaveLength(1);
});

test('a written call is read as written, with what it leaves open', () => {
  const [call] = writtenCalls(
    '先 go_to(destination="county-mill")；再 manage_enterprise(action="found", firm_name="<店名>", amount_yuan=1000)。',
  ).slice(1);
  expect(call).toMatchObject({
    name: 'manage_enterprise',
    args: { action: 'found', amount_yuan: 1000 },
    holes: ['firm_name'],
    then: true,
  });
  expect(argumentsIn('work_shift', '改传 hours=2.5，或换配方')).toEqual({ hours: 2.5 });
});

test('what somebody says to a resident reaches them whole, once', () => {
  const said = '行，一点到五点来洗菜，八十元，干完当天结清，你看行不行？';
  const state = {
    inPerson: {
      statements: {
        s1: { id: 's1', speakerId: 'a', recipientIds: ['b'], at: HOUR, content: said },
      },
    },
    information: {
      messages: {
        m1: { id: 'm1', senderId: 'a', recipientId: 'b', sentAt: HOUR, content: '在吗' },
      },
    },
  } as never;
  const missed = (opening: string) => new UnreadWords().missedBy(state, 'b', opening, 2 * HOUR);
  expect(missed(`听到：「${said}」私信：「在吗」`)).toEqual([]);
  expect(keys(missed('和 a 最近一次：行，一点到五点来洗菜…'))).toHaveLength(2);
});

test('the town does what it is asked, says what it goes by instead, and asks for what it needs', () => {
  type Args = Readonly<Record<string, unknown>>;
  /** A town that buys as `deed` says and answers `says`. */
  const wrongsOf = (
    deed: (args: Args) => object,
    says: (args: Args, done: object) => string,
    refuses: (args: Args) => string | undefined = () => undefined,
  ) => {
    let last: object = {};
    const state = {
      ...{ revision: 0, residents: {} },
      world: { clock: { now: HOUR }, agents: {}, enterprises: {}, locations: {} },
    };
    const runtime = {
      ...{ state, manifest: { residents: [] } },
      journal: {
        trial: (act: () => unknown) => act(),
        readCommits: () => [{ worldEvents: [{ type: 'Bought', payload: last }] }],
      },
      invoke: (_: string, { arguments: args }: { arguments: Args }) => {
        const why = refuses(args);
        last = why === undefined ? deed(args) : {};
        return why === undefined
          ? { ok: true, data: null, effects: [says(args, last)] }
          : { ok: false, code: 'missing-argument', message: why };
      },
    };
    const request = {
      ...{ name: 'market_buy', requestId: 'r' },
      arguments: { item_or_offer_id: '大米', quantity: 4 },
    };
    return new TryOut({ each: 1 })
      .look(runtime as never, 'a', request as never)
      .map(({ key }) => key)
      .filter((key) => key.includes('quantity'));
  };
  const asked = ({ quantity }: Args) => ({ bought: quantity });
  const needed = ({ quantity }: Args) =>
    Number.isInteger(quantity) && Number(quantity) > 0 ? undefined : '要填 quantity，整数';
  const plain = () => '买好了';
  expect(wrongsOf(asked, plain, needed)).toEqual([]);
  // Half of what was asked for, and not a word about it.
  const half = ({ quantity }: Args) => ({ bought: Math.ceil(Number(quantity) / 2) });
  expect(wrongsOf(half, plain, needed)).not.toEqual([]);
  // To repeat what was asked for is no word about it either.
  expect(wrongsOf(half, ({ quantity }) => `买了 ${String(quantity)} 份`, needed)).not.toEqual([]);
  // No more than there are, which is fine where it is said.
  const atMost3 = ({ quantity }: Args) => ({ bought: Math.min(3, Number(quantity)) });
  const told = (_: Args, done: object) => `买了 ${JSON.stringify(done)}`;
  expect(wrongsOf(atMost3, plain, needed)).not.toEqual([]);
  expect(wrongsOf(atMost3, told, needed)).toEqual([]);
  // As much as it likes, whatever one writes.
  expect(wrongsOf(() => ({ bought: 7 }), plain, needed)).not.toEqual([]);
  // One, where nobody said how many.
  const one = ({ quantity = 1 }: Args) => ({ bought: quantity });
  const figure = (args: Args) => (args.quantity === undefined ? undefined : needed(args));
  expect(wrongsOf(one, plain, figure)).not.toEqual([]);
  // Refused, and not told what is missing.
  expect(
    wrongsOf(asked, plain, (args) => (needed(args) === undefined ? undefined : '不行')),
  ).not.toEqual([]);
});

test('a call comes out wrong in every way, and never the same way first again', () => {
  const tried = new Map<string, number>();
  const call = {
    name: 'market_buy',
    args: { item_or_offer_id: 'card:b1', quantity: 2, place_id: 'p1' },
  };
  const made = Array.from({ length: 400 }, (_, at) =>
    slipIn(call, {
      rng: brainRng(`slip ${at}`),
      tried,
      nearTo: (id) => (id === 'card:b1' ? ['b1'] : []),
      asksOnly: false,
    }),
  ).flatMap((one) => one ?? []);
  expect(new Set(made.map(({ slip }) => slip.way))).toEqual(
    // No advice sent them anywhere first.
    new Set(Object.keys(WAYS).filter((way) => way !== 'step-ahead')),
  );
  for (const { slip, call: sent } of made) {
    expect(slip.meant).toBe(call);
    expect(sent).not.toEqual(call);
  }
});

test('what is sold beside a thing has an ID of its own; words and money stand as they were meant', () => {
  const row = (card: object) => keys(pricedWithoutId({ bundles: [{ bundle_id: 'b1', card }] }));
  expect(row({ uses: 10, price_yuan: 200 })).toHaveLength(1);
  expect(row({ offer_id: 'card:b1', price_yuan: 200 })).toEqual([]);

  const bill = (authorId: string) =>
    [{ worldEvents: [{ type: 'Proposed', payload: { authorId, text: '修路' } }] }] as never;
  const wrong = (author: string) =>
    inAnotherName(bill(author), 'a', '修路', (id) => id !== 'public');
  expect(wrong('b')).toHaveLength(1);
  expect([...wrong('a'), ...wrong('public')]).toEqual([]);
});
