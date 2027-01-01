import { expect, test } from 'vitest';
import type {
  AuthorizedFact,
  AuthorizedFactProjection,
  MemoryWakeSnapshot,
} from '@aivilization/memory';
import { buildExperienceGraph } from './experienceGraph';
import { projectWorkingMemory, type MemoryEvent, type WorkingMemory } from './workingMemory';

const snapshot = (overrides: Partial<MemoryWakeSnapshot> = {}): MemoryWakeSnapshot => ({
  version: 'memory-wake-snapshot-v1',
  townId: 'town-1',
  residentId: 'r1',
  simTime: 10_000,
  worldCommitSequence: 100,
  privateSequence: 100,
  policyVersion: 'memory-architecture-p1',
  wakeId: 'wake-1',
  ...overrides,
});

const episode = (seq: number, extra: Partial<Extract<MemoryEvent, { type: 'episode' }>> = {}) => ({
  type: 'episode' as const,
  seq,
  turnId: `turn-${seq}`,
  at: seq * 1_000,
  end: 'reply',
  text: `第 ${seq} 段经历`,
  acts: [] as string[],
  people: [] as string[],
  names: {} as Record<string, string>,
  sources: [] as string[],
  provenance: 'witnessed' as const,
  ...extra,
});

const jot = (seq: number, extra: Partial<Extract<MemoryEvent, { type: 'jot' }>> = {}) => ({
  type: 'jot' as const,
  seq,
  turnId: `turn-j${seq}`,
  at: seq * 1_000,
  text: `记下第 ${seq} 句`,
  provenance: 'witnessed' as const,
  ...extra,
});

const fact = (extra: Partial<AuthorizedFact> = {}): AuthorizedFact => ({
  factId: 'fact-1',
  viewerId: 'r1',
  peerId: 'r2',
  peerName: '王二',
  participantIds: ['r1', 'r2'],
  role: 'creditor',
  source: {
    channel: 'ledger-v1',
    recordKind: 'agreement',
    recordId: 'agreement-1',
    originalRef: 'agreement-1',
  },
  originalRef: 'agreement-1',
  occurredAt: 2_000,
  learnedAt: 3_000,
  summary: '王二欠我 30 元',
  ...extra,
});

const projection = (
  facts: readonly AuthorizedFact[],
  extra: Partial<AuthorizedFactProjection> = {},
): AuthorizedFactProjection => ({
  version: 'authorized-fact-projection-v1',
  viewerId: 'r1',
  commitSequence: 50,
  simTime: 5_000,
  facts,
  ...extra,
});

const memoryOf = (events: readonly MemoryEvent[]): WorkingMemory => projectWorkingMemory(events);

test('memarch-graph: third-party snapshot or foreign viewer facts never see private content', () => {
  const events: MemoryEvent[] = [
    episode(1, {
      text: '我私下告诉王二一个秘密。',
      people: ['r2'],
      names: { r2: '王二' },
    }),
  ];
  const graph = buildExperienceGraph({
    snapshot: snapshot(),
    events,
    roster: new Map([['r2', '王二']]),
    authorizedFacts: projection([
      fact({ factId: 'other-viewer', viewerId: 'r2', summary: '别人的私密事实' }),
      fact({ factId: 'own', summary: '我自己的事实' }),
    ]),
  });
  const foreign = graph.query({
    snapshot: snapshot({ residentId: 'r2' }),
    lane: 'voluntary',
    text: '秘密',
  });
  expect(foreign.items).toEqual([]);
  expect(foreign.remaining).toBe(0);
  const own = graph.query({
    snapshot: snapshot(),
    lane: 'voluntary',
    text: '事实',
  });
  expect(own.items.map((item) => item.summary)).toEqual(['我自己的事实']);
  expect(graph.data.nodes.some((node) => node.label.includes('别人的私密事实'))).toBe(false);
});

test('memarch-graph: rumor stays hearsay and never creates a world-fact edge or upgrades text', () => {
  const events: MemoryEvent[] = [
    episode(1, {
      text: '听说丙辞了工，别到处说。',
      provenance: 'hearsay',
      people: ['r3'],
      names: { r3: '丙' },
      sources: ['msg-rumor'],
    }),
  ];
  const graph = buildExperienceGraph({
    snapshot: snapshot(),
    events,
    roster: new Map([['r3', '丙']]),
  });
  const result = graph.query({
    snapshot: snapshot(),
    lane: 'voluntary',
    person: '丙',
  });
  expect(result.items).toHaveLength(1);
  expect(result.items[0]?.nature).toBe('hearsay');
  expect(result.items[0]?.lookupBasis.kind).toBe('source-fragment');
  const sourceNode = graph.data.nodes.find((node) => node.sourceKind === 'episode');
  expect(sourceNode).toBeDefined();
  const edgesFromSource = graph.data.edges.filter((edge) => edge.from === sourceNode?.id);
  expect(edgesFromSource.length).toBeGreaterThan(0);
  expect(edgesFromSource.every((edge) => edge.nature === 'hearsay')).toBe(true);
  expect(graph.data.nodes.some((node) => node.type === 'authorized-fact')).toBe(false);
});

test('memarch-graph: alignment uses explicit ids first, unique aliases next, duplicate names stay ambiguous', () => {
  const events: MemoryEvent[] = [
    episode(1, {
      text: '和小王说好明天见。',
      // Text mention alone does not create a person edge or resolve an alias.
      people: [],
    }),
    jot(1, {
      text: '朋友住在东街',
      about: { kind: 'person', name: '小李' },
    }),
  ];
  const graph = buildExperienceGraph({
    snapshot: snapshot(),
    events,
    roster: new Map([
      ['r4', '小李'],
      ['r5', '小李'],
      ['r2', '小王'],
    ]),
  });
  expect(graph.data.nodes.some((node) => node.label === '小王' && node.type === 'entity')).toBe(
    false,
  );
  const ambiguous = graph.data.nodes.find((node) => node.type === 'ambiguous');
  expect(ambiguous?.candidateIds).toEqual(['r4', 'r5']);
  const query = graph.query({
    snapshot: snapshot(),
    lane: 'voluntary',
    person: '小李',
  });
  expect(query.items).toHaveLength(1);
  expect(query.items[0]?.cue?.reason).toContain('重名');
});

test('memarch-graph: scene, voluntary and spontaneous lanes page stably and respect scene cues/filters', () => {
  const events: MemoryEvent[] = [
    episode(1, {
      text: '在茶馆买了咖啡，遇到王二。',
      people: ['r2'],
      names: { r2: '王二' },
      places: ['茶馆'],
      acts: ['buy goods=coffee place=teahouse → receipt-1'],
    }),
    jot(1, {
      text: '茶馆的咖啡便宜',
      about: { kind: 'place', id: 'teahouse', name: '茶馆' },
      places: ['茶馆'],
    }),
  ];
  const graph = buildExperienceGraph({
    snapshot: snapshot(),
    events,
    roster: new Map([['r2', '王二']]),
  });
  const voluntary = graph.query({
    snapshot: snapshot(),
    lane: 'voluntary',
    place: '茶馆',
    limit: 1,
  });
  expect(voluntary.items).toHaveLength(1);
  expect(voluntary.remaining).toBe(1);
  expect(voluntary.nextOffset).toBe(1);
  const second = graph.query({
    snapshot: snapshot(),
    lane: 'voluntary',
    place: '茶馆',
    ...(voluntary.nextOffset === undefined ? {} : { offset: voluntary.nextOffset }),
    limit: 1,
  });
  expect(second.items).toHaveLength(1);
  expect(second.remaining).toBe(0);
  expect(second.nextOffset).toBeUndefined();

  const scene = graph.query({
    snapshot: snapshot(),
    lane: 'scene',
    scene: { people: ['王二'], place: { name: '茶馆' }, goods: [{ product: 'coffee' }] },
  });
  expect(scene.items.length).toBeGreaterThan(0);
  expect(scene.items.every((item) => item.familiarity !== undefined)).toBe(true);
  const spontaneous = graph.query({
    snapshot: snapshot(),
    lane: 'spontaneous',
    scene: { people: ['王二'] },
    limit: 1,
  });
  expect(spontaneous.items).toHaveLength(1);
  expect(spontaneous.items[0]?.familiarity).toBe('snippet');
});

test('memarch-graph: consolidation entry stamps, versions and permissions are projected', () => {
  const events: MemoryEvent[] = [
    episode(1, { text: '王二迟交了两天。', people: ['r2'], names: { r2: '王二' } }),
    jot(1, { text: '担心王二又晚送', people: ['r2'] }),
    {
      type: 'consolidation',
      turnId: 'turn-c1',
      at: 2_500,
      through: 1,
      throughJot: 1,
      raw: '',
      requestSha256: 'sha',
      model: 'small',
      promptVersion: 'p',
      unknownRefs: [],
      accepted: true,
      blocks: {
        self: '我是张三。[E1]',
        people: [{ id: 'r2', name: '王二', text: '我担心他又晚送。[J1]' }],
        doors: [],
        worries: [],
      },
      entryStamps: {
        self: [{ id: '我1', version: 1 }],
        people: [{ id: '人7', version: 2 }],
        doors: [],
        worries: [],
      },
    },
  ];
  const memory = memoryOf(events);
  expect(memory.consolidation?.accepted).toBe(true);
  const graph = buildExperienceGraph({
    snapshot: snapshot({ simTime: 10_000 }),
    events,
    roster: new Map([['r2', '王二']]),
  });
  const query = graph.query({
    snapshot: snapshot({ simTime: 10_000 }),
    lane: 'voluntary',
    person: '王二',
  });
  expect(query.items.some((item) => item.summary.includes('担心他又晚送'))).toBe(true);
  expect(graph.data.nodes.some((node) => node.sourceKind === 'person-card')).toBe(true);
  // What comes later does not appear at an earlier snapshot time.
  const early = buildExperienceGraph({
    snapshot: snapshot({ simTime: 500 }),
    events: [episode(1, { text: '晚点才知道', at: 5_000 })],
  });
  expect(early.query({ snapshot: snapshot({ simTime: 500 }), lane: 'voluntary' }).items).toEqual(
    [],
  );
  expect(
    early.query({ snapshot: snapshot({ simTime: 5_000 }), lane: 'voluntary', text: '晚点' }).items,
  ).toHaveLength(1);
});

test('memarch-graph: privateSequence hides records written after wake start, including an empty prefix', () => {
  const events: MemoryEvent[] = [
    episode(1, { text: '旧经历', turnId: 'turn-1' }),
    jot(1, { text: '醒来里新写的随手记', turnId: 'turn-1' }),
  ];
  const before = buildExperienceGraph({
    snapshot: snapshot({ privateSequence: 1, wakeId: 'wake-old' }),
    events,
  });
  expect(
    before
      .query({ snapshot: snapshot({ privateSequence: 1, wakeId: 'wake-old' }), lane: 'voluntary' })
      .items.map((item) => item.summary),
  ).toEqual(['旧经历']);

  const emptyPrefix = buildExperienceGraph({
    snapshot: snapshot({ privateSequence: 0, wakeId: 'wake-zero' }),
    events,
  });
  expect(
    emptyPrefix.query({
      snapshot: snapshot({ privateSequence: 0, wakeId: 'wake-zero' }),
      lane: 'voluntary',
    }).items,
  ).toEqual([]);
});

test('memarch-graph: related records create cites edges and revisions create version/revises edges', () => {
  const events: MemoryEvent[] = [
    episode(1, { text: '在茶馆见到王二。', turnId: 'turn-1' }),
    episode(2, { text: '后来他又来了一次。', turnId: 'turn-2', relatedSeqs: [1] }),
    jot(1, { text: '旧说法', turnId: 'turn-3' }),
    jot(2, { text: '更正旧说法', turnId: 'turn-4', supersedes: 'J1' }),
  ];
  const graph = buildExperienceGraph({ snapshot: snapshot(), events });
  expect(
    graph.data.edges.some(
      (edge) => edge.type === 'cites' && edge.from.includes('E2') && edge.to.includes('E1'),
    ),
  ).toBe(true);
  expect(
    graph.data.edges.some(
      (edge) => edge.type === 'revises' && edge.from.includes('J2') && edge.to.includes('J1'),
    ),
  ).toBe(true);
  const revived = graph.query({
    snapshot: snapshot(),
    lane: 'voluntary',
    correction: true,
  });
  expect(revived.items.some((item) => item.summary === '旧说法')).toBe(true);
  const ordinary = graph.query({ snapshot: snapshot(), lane: 'voluntary' });
  expect(ordinary.items.some((item) => item.summary === '旧说法')).toBe(false);
});
