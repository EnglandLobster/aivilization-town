/**
 * The rules of the rehearsal can each find what they are for. The town they are held against is
 * played by `verify:rehearsal`; here every rule is shown one thing that is wrong and one that is not.
 */
import { expect, test } from 'vitest';
import {
  needlessWake,
  receiptAgainstChange,
  rowsAgainstRecords,
  TownRecords,
  UnreadWords,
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
