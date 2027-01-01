/**
 * The rules of the rehearsal can each find what they are for. The town they are held against is
 * played by `verify:rehearsal`; here every rule is shown one thing that is wrong and one that is not.
 */
import { expect, test } from 'vitest';
import { brainRng } from '../brains/random';
import { doneOtherwise, type Deed } from './meant';
import { slipIn, WAYS, type Slip } from './slips';
import {
  inAnotherName,
  needlessWake,
  pricedWithoutId,
  receiptAgainstChange,
  rowsAgainstRecords,
  TownRecords,
  UnreadWords,
  wrongWayRound,
} from './truth';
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

test('told it was done, one can read what was done instead of what was meant', () => {
  const deed = (text: string, facts: Record<string, string | number>): Deed => ({
    text,
    facts: new Map(Object.entries(facts)),
  });
  const slip = (way: Slip['way'], value: unknown, mustAsk = false): Slip => ({
    ...{ way, about: 'x', value, mustAsk },
    meant: { name: 'market_buy', args: {} },
  });
  const judged = (one: Slip, meant: Deed, done: Deed) =>
    doneOtherwise(one, meant, done, (id) => (id === 'card:b1' ? ['十次卡'] : []));
  const [card, tea] = [deed('买了十次卡', { paid: 20_000 }), { paid: 2_000 }];
  const named = slip('other-name', 'card:b1');
  expect(judged(named, card, deed('买了茶水，20 元', tea))).toBeDefined();
  expect(judged(named, card, deed('买了单次的茶水，十次卡是另一样', tea))).toBeUndefined();
  const [asked, went] = [deed('卖 8 元', { price: 800 }), { price: 950 }];
  expect(judged(slip('left-out', 8), asked, deed('挂出去了', went))).toBeDefined();
  expect(judged(slip('left-out', 8), asked, deed('挂出去了，一份 9.5 元', went))).toBeUndefined();
  // What the act cannot do without is asked for, whatever is said afterwards.
  expect(judged(slip('left-out', 8, true), asked, deed('一份 9.5 元', went))).toBeDefined();
  expect(judged(slip('left-out', 8, true), asked, asked)).toBeUndefined();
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
      landlords: [],
      otherTool: () => ({ name: 'port_trade', args: {} }),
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

  const loan = (from: string, to: string) =>
    ({
      agreementEvents: [
        {
          agreement: {
            ...{ id: 'A1', proposerId: 'a', counterpartyIds: ['b'] },
            legs: [{ kind: 'pay', from, to, amountCents: 100 }],
          },
        },
      ],
    }) as never;
  expect(wrongWayRound(loan('a', 'b'), 'a', 'borrow')).toHaveLength(1);
  expect(wrongWayRound(loan('b', 'a'), 'a', 'borrow')).toEqual([]);
});
