import { describe, expect, test } from 'vitest';
import type { ChatMessage } from '@aivilization/llm';
import { heuristicV1 } from './heuristic';
import { latestSelf, moneyAmount } from './perception';
import { brainRng } from './random';

const HOUR = 3_600_000;
const NOW = 2 * 24 * HOUR + 9 * HOUR;

const toolMessage = (toolCallId: string, data: unknown): ChatMessage => ({
  role: 'tool',
  toolCallId,
  content: JSON.stringify({
    ok: true,
    data: { ...(data as Record<string, unknown>), simulationTime: NOW },
    revision: 1,
    simulationTime: NOW,
  }),
});

const selfData = (overrides: Record<string, unknown> = {}) => {
  const { physiology, ...rest } = overrides;
  return {
    agentId: 'r1',
    balance: '44515.65 元',
    physiology: {
      energy: 80,
      satiety: 60,
      health: 90,
      ...(physiology as Record<string, unknown> | undefined),
    },
    inventory: { 大米: 2, 已用完: 0 },
    job: null,
    locationId: 'home-1',
    residenceLocationId: 'home-1',
    ...rest,
  };
};

const wakeMessages = (...after: ChatMessage[]): ChatMessage[] => [
  { role: 'user', content: `时间：第 2 天 09:00（simulationTime ${NOW}）` },
  ...after,
];

const brainInput = (messages: readonly ChatMessage[], step = 2) => ({
  messages,
  tools: [],
  position: { kind: 'step' as const, wakeAt: 0, step },
  pools: new Map<string, readonly string[]>(),
  rng: brainRng('test'),
  wakeRng: brainRng('test-wake'),
  stepsPerWake: { kind: 'geometric' as const, mean: 4.66 },
});

describe('moneyAmount', () => {
  test('reads numbers and human-units text, including commas and signs', () => {
    expect(moneyAmount(123.45)).toBe(123.45);
    expect(moneyAmount('44515.65 元')).toBe(44515.65);
    expect(moneyAmount('1,234.50 元')).toBe(1234.5);
    expect(moneyAmount(' ￥500 ')).toBe(500);
    expect(moneyAmount('0 元')).toBe(0);
    expect(moneyAmount('120 yuan')).toBe(120);
    expect(moneyAmount('不是钱')).toBeUndefined();
    expect(moneyAmount('12 元 3')).toBeUndefined();
    expect(moneyAmount(Number.NaN)).toBeUndefined();
  });
});

describe('latestSelf', () => {
  test('reads the gen2 human-units self view where balance is text', () => {
    const messages = wakeMessages(
      {
        role: 'assistant',
        content: null,
        toolCalls: [{ id: 'o1', name: 'city_observe', arguments: '{"view":"self"}' }],
      },
      toolMessage('o1', selfData()),
    );
    expect(latestSelf(messages)).toEqual({
      actorId: 'r1',
      cash: 44515.65,
      energy: 80,
      satiety: 60,
      health: 90,
      inventory: { 大米: 2 },
      job: null,
      locationId: 'home-1',
      residenceLocationId: 'home-1',
    });
  });

  test('keeps gen1 numeric balance and skips observations without a readable balance', () => {
    const messages = wakeMessages(
      toolMessage('old', selfData({ balance: '123.50 元' })),
      toolMessage('new', selfData({ balance: 123.5, job: '木工' })),
      toolMessage('bad', selfData({ balance: 'unknown' })),
    );
    expect(latestSelf(messages)).toMatchObject({ cash: 123.5, job: '木工' });
  });
});

describe('heuristic-v1 with gen2 formatted observations', () => {
  test('eats when hungry instead of waiting forever', () => {
    const messages = wakeMessages(
      {
        role: 'assistant',
        content: null,
        toolCalls: [{ id: 'o1', name: 'city_observe', arguments: '{"view":"self"}' }],
      },
      toolMessage(
        'o1',
        selfData({ physiology: { satiety: 20 }, inventory: { 大米: 1 }, job: '木工' }),
      ),
    );
    const reply = heuristicV1(brainInput(messages, 1));
    expect(reply).toMatchObject({ kind: 'call', name: 'life_eat' });
    expect(JSON.parse(reply.kind === 'call' ? reply.arguments : '{}')).toMatchObject({
      commodityName: '大米',
      quantity: 1,
    });
  });

  test('travels to the offered clinic when ill and sees the doctor once there', () => {
    const brief = (content: string): ChatMessage => ({ role: 'user', content });
    const selfMessages = (overrides: Record<string, unknown>) =>
      wakeMessages(
        brief(
          '【此刻】危急：你自身健康仅 18、正在生病。\n【此处可做】[h1] 你病了：去 镇卫生院（county-clinic）看病，诊费每小时 20 元。',
        ),
        {
          role: 'assistant',
          content: null,
          toolCalls: [{ id: 'o1', name: 'city_observe', arguments: '{"view":"self"}' }],
        },
        toolMessage('o1', selfData({ physiology: { health: 18 }, job: '木工', ...overrides })),
      );
    const travel = heuristicV1(brainInput(selfMessages({}), 1));
    expect(travel).toMatchObject({ kind: 'call', name: 'travel_go' });
    expect(JSON.parse(travel.kind === 'call' ? travel.arguments : '{}')).toMatchObject({
      targetLocationId: 'county-clinic',
    });
    const treat = heuristicV1(brainInput(selfMessages({ locationId: 'county-clinic' }), 1));
    expect(treat).toMatchObject({ kind: 'call', name: 'life_doctor' });
    expect(JSON.parse(treat.kind === 'call' ? treat.arguments : '{}')).toMatchObject({
      durationSeconds: 3600,
    });
    const atClinic = heuristicV1(
      brainInput(
        wakeMessages(
          brief('【此处可做】[h9] 在这里看病，高慧芳（医生）在班，诊费每小时 20 元，交给镇财政'),
          {
            role: 'assistant',
            content: null,
            toolCalls: [{ id: 'o1', name: 'city_observe', arguments: '{"view":"self"}' }],
          },
          toolMessage('o1', selfData({ locationId: 'county-clinic', physiology: { health: 18 } })),
        ),
        1,
      ),
    );
    expect(atClinic).toMatchObject({ kind: 'call', name: 'life_doctor' });
  });

  test('applies for the best-paid posting when wageOffer is human-units text', () => {
    const postings: ChatMessage[] = [
      {
        role: 'assistant',
        content: null,
        toolCalls: [
          {
            id: 'p1',
            name: 'town',
            arguments: JSON.stringify({
              command: 'city query',
              args: { app: 'work', operation: 'postings' },
            }),
          },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'p1',
        content: JSON.stringify({
          ok: true,
          data: {
            rows: [
              { occupationName: '木工', wageOffer: '180 元', openSlots: 1 },
              { occupationName: '教师', wageOffer: '1,216.50 元', openSlots: 2 },
              { occupationName: '医生', wageOffer: '300 元', openSlots: 0 },
            ],
          },
          simulationTime: NOW,
        }),
      },
    ];
    const messages = wakeMessages(
      {
        role: 'assistant',
        content: null,
        toolCalls: [{ id: 'o1', name: 'city_observe', arguments: '{"view":"self"}' }],
      },
      toolMessage('o1', selfData({ job: null })),
      ...postings,
    );
    const reply = heuristicV1(brainInput(messages, 3));
    expect(reply).toMatchObject({ kind: 'call', name: 'business_apply-job' });
    expect(JSON.parse(reply.kind === 'call' ? reply.arguments : '{}')).toEqual({
      occupationName: '教师',
    });
  });
});
