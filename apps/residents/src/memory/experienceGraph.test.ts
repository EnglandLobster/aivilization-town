import { expect, test } from 'vitest';
import type {
  AuthorizedFact,
  AuthorizedFactProjection,
  MemoryWakeSnapshot,
} from '@aivilization/memory';
import {
  ExperienceGraphWakeCache,
  buildExperienceGraph,
  experienceGraphIdempotencyKey,
  updateExperienceGraph,
} from './experienceGraph';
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
  tier: 'dossier' as const,
  ...extra,
});

const jot = (seq: number, extra: Partial<Extract<MemoryEvent, { type: 'jot' }>> = {}) => ({
  type: 'jot' as const,
  seq,
  turnId: `turn-j${seq}`,
  at: seq * 1_000,
  text: `记下第 ${seq} 句`,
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

test('memarch-graph: incremental updates equal a full rebuild and re-applying is idempotent', () => {
  const baseEvents: MemoryEvent[] = [
    episode(1, {
      text: '在茶馆见到王二，谈妥了还钱。',
      acts: ['agree to=r2 place=teahouse → agreement-1'],
      people: ['r2'],
      names: { r2: '王二' },
      places: ['茶馆'],
      sources: ['agreement-1'],
    }),
    jot(1, {
      text: '王二说明天还钱',
      about: { kind: 'person', id: 'r2', name: '王二' },
      people: ['r2'],
    }),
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
        people: [{ id: 'r2', name: '王二', text: '邻居，答应还钱。[E1]' }],
        doors: ['茶馆下午便宜。[E1]'],
        worries: ['等王二还钱。[J1]'],
      },
    },
    {
      type: 'intention',
      turnId: 'turn-i1',
      at: 2_600,
      action: 'set',
      intention: {
        id: 'I1',
        seq: 1,
        text: '攒钱开面包店',
        horizon: 'long',
        status: 'active',
        cues: { people: ['r2'], place: '茶馆' },
        createdAt: 2_600,
        updatedAt: 2_600,
      },
    },
    {
      type: 'temperament',
      turnId: 'turn-t1',
      at: 2_700,
      dimension: 'curiosity',
      wording: '对新鲜事好奇',
    },
  ];
  const deltaEvents: MemoryEvent[] = [
    episode(2, {
      text: '今天去菜场买了菜。',
      people: ['r3'],
      names: { r3: '赵六' },
      places: ['菜场'],
    }),
    jot(2, { text: '菜场早上新鲜', people: ['r3'] }),
    {
      type: 'temperament',
      turnId: 'turn-t2',
      at: 8_000,
      dimension: 'curiosity',
      wording: '仍对新鲜事好奇',
    },
  ];
  const roster = new Map([
    ['r2', '王二'],
    ['r3', '赵六'],
  ]);
  const factProjection = projection([fact()]);
  const initial = buildExperienceGraph({
    snapshot: snapshot({ worldCommitSequence: 40, privateSequence: baseEvents.length }),
    events: baseEvents,
    roster,
    authorizedFacts: projection([], { commitSequence: 40 }),
  });
  const allEvents = [...baseEvents, ...deltaEvents];
  const snapshotNext = snapshot({
    simTime: 20_000,
    worldCommitSequence: 60,
    privateSequence: allEvents.length,
    wakeId: 'wake-2',
  });
  const incremental = updateExperienceGraph(initial, {
    snapshot: snapshotNext,
    events: deltaEvents,
    roster,
    authorizedFacts: factProjection,
  });
  const rebuilt = buildExperienceGraph({
    snapshot: snapshotNext,
    events: allEvents,
    roster,
    authorizedFacts: factProjection,
  });
  expect(incremental.data.nodes).toEqual(rebuilt.data.nodes);
  expect(incremental.data.edges).toEqual(rebuilt.data.edges);
  expect(incremental.data.terms).toEqual(rebuilt.data.terms);
  expect(incremental.data.aliases).toEqual(rebuilt.data.aliases);

  const repeated = updateExperienceGraph(incremental, {
    snapshot: snapshotNext,
    events: deltaEvents,
    roster,
    authorizedFacts: factProjection,
  });
  expect(repeated.data).toEqual(incremental.data);
  const query = {
    snapshot: snapshotNext,
    lane: 'voluntary' as const,
    text: '菜场',
  };
  expect(repeated.query(query)).toEqual(incremental.query(query));
});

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

test('memarch-graph: per-fragment edges never connect unrelated people/goods from one wake', () => {
  const events: MemoryEvent[] = [
    episode(1, {
      text: '先见王二，后来去菜场买菜。',
      people: ['r2'],
      names: { r2: '王二' },
      places: ['菜场'],
    }),
    episode(2, {
      text: '和赵六在茶馆喝茶。',
      people: ['r3'],
      names: { r3: '赵六' },
      places: ['茶馆'],
    }),
  ];
  const graph = buildExperienceGraph({
    snapshot: snapshot(),
    events,
    roster: new Map([
      ['r2', '王二'],
      ['r3', '赵六'],
    ]),
  });
  const personEdges = graph.data.edges.filter(
    (edge) => edge.type === 'source-to-entity' && edge.to.startsWith('person:'),
  );
  const wang = personEdges.filter((edge) => edge.to === 'person:r2');
  const zhao = personEdges.filter((edge) => edge.to === 'person:r3');
  expect(wang).toHaveLength(1);
  expect(zhao).toHaveLength(1);
  expect(wang[0]?.from).not.toBe(zhao[0]?.from);
  // No edge between two people or two goods was fabricated from co-occurrence.
  expect(
    graph.data.edges.some(
      (edge) =>
        edge.from.startsWith('person:') ||
        (edge.to.startsWith('person:r3') && edge.type !== 'source-to-entity'),
    ),
  ).toBe(false);
  const query = graph.query({
    snapshot: snapshot(),
    lane: 'voluntary',
    person: '王二',
  });
  expect(query.items.map((item) => item.summary)).toEqual(['先见王二，后来去菜场买菜。']);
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
  // Late learned facts do not appear at an earlier snapshot time.
  const early = buildExperienceGraph({
    snapshot: snapshot({ simTime: 500 }),
    events: [episode(1, { text: '晚点才知道', learnedAt: 5_000 })],
  });
  expect(early.query({ snapshot: snapshot({ simTime: 500 }), lane: 'voluntary' }).items).toEqual(
    [],
  );
  expect(
    early.query({ snapshot: snapshot({ simTime: 5_000 }), lane: 'voluntary', text: '晚点' }).items,
  ).toHaveLength(1);
});

test('memarch-graph: one wake builds once and reuses its graph; idempotency key is stable', () => {
  const cache = new ExperienceGraphWakeCache();
  const input = {
    snapshot: snapshot(),
    events: [episode(1, { text: '一次醒来' })],
  };
  const first = cache.forWake(input);
  const second = cache.forWake(input);
  expect(second).toBe(first);
  const key = experienceGraphIdempotencyKey({
    townId: 'town-1',
    residentId: 'r1',
    wakeId: 'wake-1',
    toolCallId: 'call-1',
    sourceType: 'experience',
    sourceId: 'E1',
    fragmentPosition: 0,
    pieceType: 'episode',
  });
  expect(key).toBe(
    experienceGraphIdempotencyKey({
      townId: 'town-1',
      residentId: 'r1',
      wakeId: 'wake-1',
      toolCallId: 'call-1',
      sourceType: 'experience',
      sourceId: 'E1',
      fragmentPosition: 0,
      pieceType: 'episode',
    }),
  );
  expect(key).not.toContain('undefined');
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

test('memarch-graph: native query supports OR terms, source filters, correction-only, structured candidates and message/heard facts', () => {
  const events: MemoryEvent[] = [
    episode(1, {
      text: '在合作社帮忙记账。',
      people: ['r2'],
      names: { r2: '王二' },
    }),
    episode(2, {
      text: '生产队组织工人去修渠。',
      turningPoint: true,
    }),
    jot(1, { text: '旧说法：王二还没还钱。' }),
    jot(2, { text: '更正旧说法：王二已经还钱了。', supersedes: 'J1' }),
    jot(3, {
      text: '小李住在东街',
      about: { kind: 'person', name: '小李' },
    }),
    {
      type: 'intention',
      turnId: 'turn-i1',
      at: 2_600,
      action: 'set',
      intention: {
        id: 'I1',
        seq: 1,
        text: '攒钱开面包店',
        horizon: 'long',
        status: 'active',
        cues: { people: ['r2'], place: '茶馆' },
        createdAt: 2_600,
        updatedAt: 2_600,
      },
    },
  ];
  const lifeSpine = [
    {
      seq: 1,
      occurredAt: 90_000,
      learnedAt: 90_000,
      text: '人生节点：学会木工。',
      peerIds: ['r2'],
      eventId: 'evt-craft',
      category: 'skill',
    },
  ];
  const authorizedFacts = projection(
    [
      fact({
        factId: 'fact-inbox',
        source: {
          channel: 'message-inbox',
          recordKind: 'message',
          recordId: 'msg-1',
          originalRef: 'message-inbox:msg-1',
        },
        originalRef: 'message-inbox:msg-1',
        role: 'recipient',
        summary: '王二向你发送私信：明天还工具。',
        originalText: '明天还工具，别忘记。',
      }),
      fact({
        factId: 'fact-heard',
        source: {
          channel: 'inPerson',
          recordKind: 'statement',
          recordId: 'stmt-1',
          originalRef: 'inPerson:stmt-1',
        },
        originalRef: 'inPerson:stmt-1',
        role: 'addressee',
        summary: '王二对你说：我明天去修渠。',
        originalText: '我明天去修渠。',
      }),
    ],
    { commitSequence: 100, simTime: 10_000 },
  );
  const snap = snapshot({ simTime: 100_000, privateSequence: 100, worldCommitSequence: 100 });
  const graph = buildExperienceGraph({
    snapshot: snap,
    events,
    lifeSpine,
    authorizedFacts,
    roster: new Map([
      ['r2', '王二'],
      ['r4', '小李'],
      ['r5', '小李'],
    ]),
  });
  const query = (request: Partial<Parameters<typeof graph.query>[0]>) =>
    graph.query({
      snapshot: snap,
      lane: 'voluntary',
      ...request,
    });

  // OR terms match any term; a conjunctive text phrase still requires both.
  expect(query({ terms: ['合作社', '生产队'] }).items).toHaveLength(2);
  expect(query({ text: '合作社 生产队' }).items).toEqual([]);

  // Life spine is included by default and can be filtered out or selected by source type.
  expect(query({ sourceTypes: ['life-node'] }).items[0]?.lifeNode).toMatchObject({
    seq: 1,
    category: 'skill',
    peerIds: ['r2'],
    eventId: 'evt-craft',
  });
  expect(query({ includeLifeSpine: false, terms: ['木工'] }).items).toEqual([]);

  // Structured candidate fields: record kind, revision/status, turning point and intention.
  const turning = query({ text: '修渠' }).items[0];
  expect(turning).toMatchObject({ recordKind: 'episode', turningPoint: true });
  const intention = query({ sourceTypes: ['intention'] }).items[0];
  expect(intention).toMatchObject({
    recordKind: 'intention',
    intentStatus: 'active',
  });
  expect(intention?.intention?.text).toBe('攒钱开面包店');
  expect(intention?.revision).toBeGreaterThanOrEqual(1);

  // Correction-only returns both the superseded claim and its correction.
  const corrected = query({ correction: true }).items.map((item) => item.summary);
  expect(corrected.some((text) => text.includes('旧说法'))).toBe(true);
  expect(corrected.some((text) => text.includes('更正旧说法'))).toBe(true);
  expect(query({ terms: ['修渠'] }).items.some((item) => item.summary.includes('旧说法'))).toBe(
    false,
  );

  // Message and heard facts keep their source type, provenance and detail lookup basis.
  const messages = query({ sourceTypes: ['message'] });
  expect(messages.items).toHaveLength(1);
  expect(messages.items[0]).toMatchObject({
    nature: 'firsthand',
    provenance: 'told',
    lookupBasis: {
      kind: 'authorized-fact-detail',
      originalRef: 'message-inbox:msg-1',
      recordKind: 'message',
    },
  });
  expect(query({ terms: ['别忘记'] }).items[0]?.lookupBasis).toMatchObject({
    kind: 'authorized-fact-detail',
    originalRef: 'message-inbox:msg-1',
  });
  const heard = query({ sourceTypes: ['heard'] });
  expect(heard.items).toHaveLength(1);
  expect(heard.items[0]).toMatchObject({
    provenance: 'told',
    lookupBasis: { kind: 'authorized-fact-detail', originalRef: 'inPerson:stmt-1' },
  });
  expect(query({ provenance: 'told' }).items).toHaveLength(2);

  // Same-name person mentions stay ambiguous on the candidate as well as the graph node.
  const ambiguous = query({ person: '小李' }).items[0];
  expect(ambiguous?.cue?.reason).toContain('重名');
  expect(
    ambiguous?.entities?.some(
      (entity) => entity.ambiguous === true && entity.candidateIds?.join(',') === 'r4,r5',
    ),
  ).toBe(true);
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
    provenance: 'correction',
  });
  expect(revived.items.some((item) => item.summary === '旧说法')).toBe(true);
  const ordinary = graph.query({ snapshot: snapshot(), lane: 'voluntary' });
  expect(ordinary.items.some((item) => item.summary === '旧说法')).toBe(false);
});
