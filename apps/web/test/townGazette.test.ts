import { expect, test } from 'vitest';
import type { TownAtlas } from '@aivilization/observability';
import { chronicle } from '../client/society/atlas/chronicle';
import { buildingModel } from '../client/society/atlas/models';

const midnight = 86400000;
const town: TownAtlas = {
  schema: 'town-atlas-v1',
  commit: 4,
  at: midnight,
  foundingLocations: [],
  people: [
    {
      residentId: 'a',
      displayName: '小王',
      office: '镇长',
      category: 'resident',
      locationId: 'square',
      activity: { stage: 'idle', since: 0 },
    },
  ],
  sites: [],
  overview: {
    population: { residents: 1, visitors: 0 },
    enterprises: { open: 0, founded: 0, closed: 0, bankrupt: 0 },
    currency: '元',
    moneySupply: 0,
    trades: { total: 0, insideTown: 0 },
    speech: { inPerson: 0, directMessages: 0 },
  },
  keyframes: [
    { commit: 0, at: 0 },
    {
      commit: 1,
      at: 1,
      facts: [
        { kind: 'migrant', id: 'worker-02', occupation: '泥瓦匠' },
        { kind: 'pregnancy', id: 'a', pregnancyId: 'p', dueAt: midnight },
      ],
    },
    {
      commit: 2,
      at: midnight,
      changes: [{ kind: 'resident', id: 'child', name: 'child' }],
      facts: [{ kind: 'birth', id: 'child', parents: ['a'], pregnancyId: 'p' }],
    },
    {
      commit: 3,
      at: midnight,
      changes: [{ kind: 'resident', id: 'worker-02', name: 'worker-02' }],
      facts: [{ kind: 'naturalized', id: 'worker-02', days: 3 }],
    },
    {
      commit: 4,
      at: midnight,
      facts: [{ kind: 'death', id: 'b', name: '小周', cause: 'illness' }],
      changes: [
        { kind: 'building', id: 'place:home', name: '新院子', residential: true, buildingId: 'b' },
        { kind: 'building', id: 'place:factory', name: '厂房', residential: false },
        { kind: 'shop', id: 'firm:shop', name: '小店', owner: 'a' },
      ],
    },
  ],
};
test('the bulletin separates todays headlines from cumulative growth and cuts between simultaneous commits', () => {
  const before = chronicle({ ...town, commit: 2, keyframes: town.keyframes.slice(0, 3) });
  expect(before.counts).toEqual({ 出生: 1, 新来: 0, 去世: 0, 新房: 0, 新店: 0 });
  expect(before.highlights.map((h) => h.commit)).toEqual([2]);
  expect(before.roles.get('a')).toEqual(['镇长']);
  expect(before.roles.get('worker-02')).toBeUndefined();
  expect(before.additions.size).toBe(0);
  const news = chronicle(town);
  expect(news.counts).toEqual({ 出生: 1, 新来: 1, 去世: 1, 新房: 1, 新店: 1 });
  expect(news.highlights).toHaveLength(5);
  expect(news.highlights.find((s) => s.topic === '新来')).toMatchObject({
    commit: 3,
    target: { kind: 'person', id: 'worker-02' },
    text: '一位外地泥瓦匠在镇上住了 3 天，正式入籍了。',
  });
  expect(news.highlights.find((s) => s.topic === '新房')?.target).toEqual({
    kind: 'site',
    id: 'place:home',
  });
  expect(news.name('b')).toBe('小周');
  expect(news.roles.get('child')).toEqual(['今天出生']);
  expect(news.roles.get('worker-02')).toEqual(['新入籍']);
});
test('pending policies remain notices and utility settlement links use the payee site', () => {
  const grid = {
    id: 'place:station',
    name: '变电所',
    kind: 'production',
    slot: 1,
    firms: [
      {
        id: 'grid',
        name: '变电所',
        owner: 'a',
        occupation: '工人',
        status: 'active',
        employees: [],
        inventory: {},
        cash: 0,
        sales: 999,
        purchases: 0,
        foundedAt: 0,
      },
    ],
  } as const;
  const news = chronicle({
    ...town,
    sites: [grid],
    keyframes: [
      {
        commit: 4,
        at: midnight,
        facts: [
          {
            kind: 'policy',
            id: 'a',
            title: '镇长',
            pending: true,
            setting: { kind: 'jobs', quotas: { 护士: 3 } },
          },
          { kind: 'bills', firm: 'grid', commodity: '电', paid: 505, count: 2, unpaid: 300 },
          { kind: 'answer', id: 'c', official: 'a', title: '镇长', topic: '住房' },
        ],
      },
    ],
  });
  expect(news.daily[0]?.text).toContain('公示');
  expect(news.daily[0]?.text).toContain('护士每轮 3 人');
  expect(news.daily[1]).toMatchObject({
    target: { kind: 'site', id: grid.id },
    text: '变电所收到 2 笔电费，合计 5.05 元。',
  });
  expect(news.bills.get('grid')?.[0]?.unpaid).toBe(300);
  expect(news.daily[2]?.target.id).toBe('a');
  expect(buildingModel({ ...grid, id: 'place:county-water' })).not.toBe(buildingModel(grid));
});
test('a quiet day can feature a real outing but never invents one', () => {
  const quiet = { ...town, keyframes: [{ at: 0, commit: 0 }] };
  expect(chronicle(quiet).daily).toEqual([]);
  expect(
    chronicle({ ...quiet, keyframes: [{ at: midnight, commit: 4, departures: ['a'] }] })
      .highlights[0],
  ).toMatchObject({ topic: '出行', target: { kind: 'person', id: 'a' }, commit: 4 });
});

test('service order facts appear in the 服务 daily story', () => {
  const news = chronicle({
    ...town,
    keyframes: [
      {
        commit: 1,
        at: midnight,
        facts: [
          {
            kind: 'service',
            id: 'o-1',
            change: 'order-changed',
            orderId: 'o-1',
            customerId: 'a',
            providerId: 'b',
            status: 'fulfilled',
            orderChange: 'fulfilled',
            amountCents: 500,
          },
        ],
      },
    ],
  });
  expect(news.daily[0]).toMatchObject({ topic: '服务', target: { kind: 'person', id: 'a' } });
  expect(news.daily[0]?.text).toContain('服务订单成交了');
});

test('registration links the source trial, then follows a renamed product only through completed purchases in the visible prefix', () => {
  const first = {
    commit: 1,
    at: midnight,
    facts: [
      {
        kind: 'trial',
        id: 'a',
        trialId: 'original',
        definitionId: 'pd:1',
        displayName: '样砖',
        methodId: 'mix',
        quantity: 1,
        outcome: 'success',
      },
      {
        kind: 'product',
        id: 'b',
        trialId: 'original',
        definitionId: 'pd:1',
        displayName: '新砖',
        change: 'registered',
      },
      { kind: 'product', id: 'b', definitionId: 'pd:1', displayName: '青砖', change: 'relabeled' },
    ],
  } as const;
  const report = chronicle({ ...town, commit: 1, keyframes: [first] });
  expect(report.stories[1]?.text).toContain('小王试做的「样砖」');
  expect(report.stories[1]?.text).toContain('未见完成订单');
  const later = chronicle({
    ...town,
    keyframes: [
      first,
      {
        commit: 4,
        at: midnight,
        facts: [{ kind: 'sale', id: 'a', definitionId: 'pd:1', quantity: 2 }],
      },
    ],
  });
  expect(later.stories[1]?.text).toContain('已有');
  expect(later.stories.at(-1)?.text).toContain('青砖');
  expect(later.stories.at(-1)?.related).toContain('b');
});

test('an election result, signature threshold, approval and execution stay separate from office holding', () => {
  const proposal = {
    kind: 'proposal',
    id: 'a',
    proposalId: 'p',
    subject: '罢免法官',
    holder: 'b',
    signed: 4,
    needed: 3,
    ballotOpen: true,
  } as const;
  const news = chronicle({
    ...town,
    keyframes: [
      {
        commit: 4,
        at: midnight,
        facts: [
          { kind: 'candidate', id: 'b', title: '镇长', withdrawn: false },
          { kind: 'election', id: 'b', title: '镇长', votes: 6, valid: 7 },
          { ...proposal, status: 'voting' },
          { ...proposal, status: 'approved' },
          { ...proposal, status: 'executed' },
        ],
      },
    ],
  });
  expect(news.stories[0]?.text).toContain('报名');
  expect(news.stories[1]?.text).toContain('当选');
  expect(news.roles.get('b')).toBeUndefined();
  expect(news.stories[2]?.text).toContain('联名达标');
  expect(news.stories[3]?.text).toContain('等待执行');
  expect(news.stories[4]?.text).toContain('已经执行');
});

test('a bank notice is attributed after publication in commit order, without claiming that the mayor read it', () => {
  const bank = {
    kind: 'policy',
    id: 'a',
    title: '镇长',
    setting: { kind: 'bank', depositBps: 50, loanBps: 400, reserve: 0.2 },
  } as const;
  const news = chronicle({
    ...town,
    keyframes: [
      { commit: 1, at: midnight, facts: [{ ...bank, pending: true }] },
      { commit: 2, at: midnight, facts: [{ kind: 'bulletin', period: 1 }] },
      { commit: 3, at: midnight, facts: [{ ...bank, pending: true }] },
      { commit: 4, at: midnight, facts: [{ ...bank, pending: false }] },
    ],
  });
  expect(news.stories[0]?.topic).toBe('镇务');
  expect(news.stories[2]?.text).toContain('公报发布后');
  expect(news.stories[2]?.text).toContain('公示');
  expect(news.stories[2]?.text).not.toContain('生效');
  expect(news.stories[3]?.text).toContain('生效');
  expect(news.stories[3]?.text).toContain('0.50%');
});

test('the daily paper names lots by block and side and unnamed people by what they are, never by id', () => {
  const lot = (parcelId: string, x: number) => ({
    parcelId,
    block: '老巷',
    use: 'residential',
    areaSqm: 200,
    x,
    y: 0,
    widthM: 10,
    heightM: 20,
  });
  const news = chronicle({
    ...town,
    map: {
      version: 'town-road-network-v1',
      mapId: 'm',
      bounds: { widthM: 500, heightM: 500 },
      blocks: [{ blockId: '老巷', name: '老巷', kind: 'street' }],
      places: [],
      roadNodes: [],
      roadSegments: [],
      placeAccess: [],
      parcels: [lot('parcel-grant-west-1', 0), lot('parcel-grant-west-2', 300)],
      landUses: [],
      transitLines: [],
    },
    keyframes: [
      {
        commit: 1,
        at: 1,
        facts: [
          { kind: 'migrant', id: 'cohort-0004', occupation: '泥瓦匠' },
          { kind: 'hired', id: 'cohort-0004', employer: 'a', wage: 8000 },
          { kind: 'grant', id: 'a', parcel: 'parcel-grant-west-2', price: 50000 },
          { kind: 'support', id: 'a', ward: 'born-x', paid: true, amount: 400 },
        ],
      },
    ],
  });
  const text = news.stories.map((s) => s.text).join('\n');
  expect(text).toContain('一位外地泥瓦匠来到镇上务工');
  expect(text).toContain('小王拿到了老巷东头的宅基地');
  expect(text).not.toMatch(/parcel-|cohort-|born-|0004/u);
});
