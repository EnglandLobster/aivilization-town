/**
 * memory-continuity-v1 moats: the memory is a pure projection of its log (a replay reproduces it
 * byte for byte); a large-tier conversation closes by updating the resident's checkpoint and the
 * next one opens with it (soft compaction); a small-tier wake reads the memory and folds it on the
 * shared prefix; one memory carries across tiers; a fold missing a heading is not kept.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type {
  ChatAssistantMessage,
  ChatCompletionClient,
  ChatCompletionRequest,
} from '@aivilization/llm';
import { parseBrainTierRouting } from '@aivilization/worker';
import { createDossierResidentDriver } from '../brainInput/dossierDriver';
import { createResidentAgentDriver, loadResidentConversation } from '../residentAgent';
import { RESIDENT_AGENT_SYSTEM_PROMPT } from '../residentAgentPrompt';
import { episodeOf, loadWorkingMemory, memoryLogPath, readMemoryLog } from './memoryLog';
import {
  CHECKPOINT_HEADINGS,
  episodeLine,
  foldRequest,
  memorySections,
  memoryText,
  parseCheckpoint,
  projectWorkingMemory,
  SMALL_TIER_MEMORY_BUDGET,
  type Episode,
} from './workingMemory';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const directory = () => {
  const dir = mkdtempSync(join(tmpdir(), 'memory-'));
  dirs.push(dir);
  return join(dir, 'agent', 'r1');
};

const CHECKPOINT = [
  CHECKPOINT_HEADINGS[0],
  '- 攒钱开面包店 [E1]',
  CHECKPOINT_HEADINGS[1],
  '- 答应明天还 r2 30 元 [msg-abc12345]',
  CHECKPOINT_HEADINGS[2],
  '- r2：借钱给我，靠得住 [E1]',
  CHECKPOINT_HEADINGS[3],
  '（无）',
  CHECKPOINT_HEADINGS[4],
  '- Day 1 · 09:00 向 r2 借了 30 元 [E1]',
  CHECKPOINT_HEADINGS[5],
  '（无）',
].join('\n');

const context = (extra: Record<string, unknown> = {}) => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  simulationTime: 32_400_000,
  revision: 1,
  clock: { now: 'Day 1 · 09:00', nowMs: 32_400_000, dayLengthMs: 86_400_000 },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  cognition: { items: [], total: 0 },
  memories: { items: [], total: 0 },
  personCards: [{ id: 'r2', name: '王二', why: ['here'], facts: [] }],
  ...extra,
});

type Sent = Omit<ChatCompletionRequest, 'signal'>;
/** A provider answering from a script; each request is recorded. */
function scripted(replies: (string | ChatAssistantMessage)[]) {
  const requests: Sent[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request) => {
      const { signal, ...sent } = request;
      void signal;
      requests.push(structuredClone(sent));
      const next = replies.shift();
      if (next === undefined) return Promise.reject(new Error('script exhausted'));
      const message: ChatAssistantMessage =
        typeof next === 'string' ? { role: 'assistant', content: next } : next;
      return Promise.resolve({
        model: 'm',
        message,
        finishReason: message.toolCalls ? 'tool_calls' : 'stop',
        usage: { promptTokens: 100, cachedPromptTokens: 0, completionTokens: 10 },
        attempts: 1,
      });
    },
  };
  return { client, requests };
}
const send = (id: string): ChatAssistantMessage => ({
  role: 'assistant',
  content: null,
  toolCalls: [
    {
      id,
      name: 'messages_send',
      arguments: JSON.stringify({ recipientId: 'r2', content: '明天还你30元' }),
    },
  ],
});
const invoke = () =>
  Promise.resolve({ ok: true, data: { id: 'msg-abc12345' }, revision: 1, simulationTime: 1 });
const wakeOf = (turnId: string, ctx: Record<string, unknown>) => ({
  actorId: 'r1',
  turnId,
  context: ctx,
  signal: new AbortController().signal,
  invoke: () => Promise.reject(new Error('unused')),
});
const connection = { endpoint: 'http://127.0.0.1:1', token: 'resident-secret-token' };
const textOf = (request: Sent | undefined, index: number) =>
  String(request?.messages[index]?.content ?? '');

test('the memory is a pure projection of its log: replays agree byte for byte, each turn once', () => {
  const episode = (seq: number, people: string[]): Episode => ({
    type: 'episode',
    seq,
    turnId: `turn-${seq}`,
    at: seq * 1_000,
    atLabel: `Day 1 · 0${seq}:00`,
    end: 'reply',
    text: `交接 ${seq}`,
    acts: [`messages_send recipientIds=${people.join(',')} → msg-${seq}`],
    people,
    sources: [],
    tier: 'dossier',
  });
  const events = [
    episode(1, ['r2']),
    episode(2, ['r3']),
    {
      type: 'checkpoint' as const,
      through: 2,
      turnId: 'turn-2',
      at: 2_000,
      text: CHECKPOINT,
      unknownRefs: [],
      promptVersion: 'p',
    },
    episode(3, []),
    episode(3, []),
  ];
  const memory = projectWorkingMemory(events);
  expect(memory.pending.map((e) => e.seq)).toEqual([3]);
  expect(memory.nextSeq).toBe(4);
  const text = memoryText(memorySections(memory, { involved: ['r2'] }), 2_000);
  expect(text).toBe(
    memoryText(memorySections(projectWorkingMemory(events), { involved: ['r2'] }), 2_000),
  );
  // The checkpoint, then the older entry about the person involved (as written), then the recent one.
  expect(text.indexOf('【我整理过的记忆】')).toBeLessThan(text.indexOf('[E1]'));
  expect(text).toContain(
    '[E1] Day 1 · 01:00｜做成：messages_send recipientIds=r2 → msg-1｜我写的：交接 1',
  );
  expect(text).not.toContain('[E2]');
  expect(text).toContain('[E3]');
  // A small budget is held.
  expect(memoryText(memorySections(memory, { involved: ['r2'] }), 120).length).toBeLessThan(400);
});

test('a fold is kept only with every heading; citations it cannot back are reported', () => {
  expect(
    parseCheckpoint(`好的。\n${CHECKPOINT}`, { lastSeq: 1, material: 'msg-abc12345' }),
  ).toEqual({
    ok: true,
    text: CHECKPOINT,
    unknownRefs: [],
    wrongNames: [],
  });
  const invented = CHECKPOINT.replace('[E1]', '[E7]').replace('msg-abc12345', 'msg-feedbeef99');
  expect(parseCheckpoint(invented, { lastSeq: 1, material: 'msg-abc12345' })).toMatchObject({
    ok: true,
    unknownRefs: ['E7', 'msg-feedbeef99'],
  });
  expect(parseCheckpoint('我记得我要开面包店。', { lastSeq: 1, material: '' })).toMatchObject({
    ok: false,
  });
});

test('large tier: compaction updates the memory checkpoint in place and the next wake continues with refreshed memory and tail', async () => {
  const dir = directory();
  const provider = scripted([
    send('c1'),
    '交接：答应明天还 r2 30 元。',
    '', // the notebook-only step
    CHECKPOINT, // the fold, in place of the handoff
    '新的一段。',
    '', // wake 2's notebook-only step
    CHECKPOINT, // wake 2's fold, same conversation compacted again
  ]);
  const driver = () =>
    createResidentAgentDriver({
      connection,
      client: provider.client,
      model: 'm',
      directory: dir,
      invoke,
      townReference: false,
      compactTokens: 100,
      memory: 'memory-continuity-v1',
    });
  const first = await driver().run(wakeOf('turn-1', context()));
  // The fold request takes the handoff's place; the wake's own handoff stays its summary.
  const fold = provider.requests[3]!;
  expect(fold.toolChoice).toBeUndefined();
  expect(JSON.stringify(fold.tools)).toBe(JSON.stringify(provider.requests[0]!.tools));
  expect(String(fold.messages.at(-1)?.content)).toMatch(/^整理记忆/u);
  expect(first.summary).toBe('交接：答应明天还 r2 30 元。');
  const memory = loadWorkingMemory(dir);
  expect(memory.episodes[0]).toMatchObject({
    seq: 1,
    text: '交接：答应明天还 r2 30 元。',
    people: ['r2'],
    tier: 'continuing',
  });
  expect(memory.episodes[0]!.acts[0]).toContain('→ msg-abc12345');
  expect(memory.checkpoint).toMatchObject({ through: 1, text: CHECKPOINT, unknownRefs: [] });
  expect(memory.checkpoint!.tail).toContain('明天还你30元');
  expect(memory.checkpoint!.tail).not.toContain('整理记忆');
  // In-place compaction: the same conversation is kept, with the refreshed memory opening and
  // the recent turns as the near-verbatim tail.
  const saved = loadResidentConversation(dir)!;
  expect(saved).toMatchObject({ id: 'conversation-turn-1', compactNext: false });
  expect(saved.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  expect(String(saved.messages[1]?.content)).toContain('refreshed from disk');
  expect(
    saved.messages.some(
      (m) => m.role === 'assistant' && m.content === '交接：答应明天还 r2 30 元。',
    ),
  ).toBe(true);

  await driver().run(
    wakeOf('turn-2', context({ previousHandoff: first.summary, simulationTime: 33_000_000 })),
  );
  const opening = provider.requests[4]!;
  expect(opening.messages.length).toBeGreaterThan(2);
  // The system message is the shared prefix: the same as without memory.
  expect(opening.messages[0]).toEqual({ role: 'system', content: RESIDENT_AGENT_SYSTEM_PROMPT });
  const text = textOf(opening, 1);
  expect(text).toContain('HOW YOUR MEMORY WORKS IN THIS TOWN');
  expect(text).toContain('MY MEMORY');
  expect(text).toContain('- 答应明天还 r2 30 元 [msg-abc12345]');
  expect(text).toContain(
    'refreshed from disk when this conversation was softly compacted in place',
  );
  expect(text).toContain('MEMORY: this conversation holds your memory through E1.');
  expect(text).not.toContain('"previousHandoff"');
  expect(String(opening.messages.at(-1)?.content)).toContain('MEMORY: this wake is E2.');
  expect(
    opening.messages.some(
      (m) => m.role === 'assistant' && m.content === '交接：答应明天还 r2 30 元。',
    ),
  ).toBe(true);
  // The log replays to the same memory; the conversation stays the same id.
  expect(projectWorkingMemory(readMemoryLog(dir).events)).toEqual(loadWorkingMemory(dir));
  expect(loadResidentConversation(dir)).toMatchObject({ id: 'conversation-turn-1', wakes: 2 });
});

test('small tier: the dossier reads the memory, and a fold runs on the same shared prefix', async () => {
  const dir = directory();
  const provider = scripted([send('c1'), '交接一', '交接二', CHECKPOINT, '交接三']);
  const driver = createDossierResidentDriver({
    connection,
    client: provider.client,
    model: 'small',
    directory: dir,
    invoke,
    loadTownReference: () => Promise.reject(new Error('no reference')),
    memory: 'memory-continuity-v1',
    memoryBudget: { ...SMALL_TIER_MEMORY_BUDGET, foldEpisodes: 2 },
  });
  await driver.run(wakeOf('turn-1', context()));
  const second = await driver.run(wakeOf('turn-2', context()));
  // Wake 2 read wake 1 as its newest entry, with what it got done.
  const dossier2 = textOf(provider.requests[2], 1);
  expect(dossier2).toContain('【我的记忆】');
  expect(dossier2).toContain(
    '[E1] Day 1 · 09:00｜做成：messages_send recipientId=r2 content=明天还你30元 → msg-abc12345｜我写的：交接一',
  );
  expect(dossier2).not.toContain('【上次醒来时你留给自己的交接】');
  // Two entries wait: the fold follows, on the wake's own system message and tools, asking for text.
  const fold = provider.requests[3]!;
  expect(fold.messages[0]).toEqual(provider.requests[2]!.messages[0]);
  expect(fold.toolChoice).toBeUndefined();
  expect(JSON.stringify(fold.tools)).toBe(JSON.stringify(provider.requests[0]!.tools));
  expect(textOf(fold, 1)).toMatch(/^整理记忆/u);
  expect(textOf(fold, 1)).toContain('[E2]');
  expect(second.usage).toMatchObject({ completions: 2 });
  await driver.run(wakeOf('turn-3', context()));
  const dossier3 = textOf(provider.requests[4], 1);
  expect(dossier3).toContain('答应明天还 r2 30 元');
  expect(loadWorkingMemory(dir).pending.map((e) => e.seq)).toEqual([3]);
});

test('a legacy fold that calls a tool ignores the call and still uses its text; no action runs', async () => {
  const dir = directory();
  const foldCall = {
    role: 'assistant' as const,
    content: null,
    toolCalls: [
      {
        id: 'fold-tool-1',
        name: 'messages_send',
        arguments: JSON.stringify({ recipientId: 'r2', content: '这一步不该发出' }),
      },
    ],
  };
  const provider = scripted([
    '交接一',
    foldCall,
    '交接二',
    {
      role: 'assistant' as const,
      content: CHECKPOINT,
      toolCalls: [{ ...foldCall.toolCalls[0]!, id: 'fold-tool-2' }],
    },
  ]);
  const driver = createDossierResidentDriver({
    connection,
    client: provider.client,
    model: 'small',
    directory: dir,
    invoke,
    loadTownReference: () => Promise.reject(new Error('no reference')),
    memory: 'memory-continuity-v1',
    memoryBudget: { ...SMALL_TIER_MEMORY_BUDGET, foldEpisodes: 1 },
  });
  await driver.run(wakeOf('turn-1', context()));
  const second = await driver.run(wakeOf('turn-2', context()));
  expect(provider.requests).toHaveLength(4);
  for (const request of [provider.requests[1]!, provider.requests[3]!]) {
    expect(request.toolChoice).toBeUndefined();
    expect(JSON.stringify(request.tools)).toBe(JSON.stringify(provider.requests[0]!.tools));
    expect(textOf(request, 1)).toMatch(/^整理记忆/u);
    expect(textOf(request, 1)).toContain('只用文字回答，不要调用任何工具');
  }
  const firstFoldTrace = JSON.parse(readFileSync(join(dir, 'turn-1.json'), 'utf8')) as {
    memory?: { fold?: { kept?: boolean } };
  };
  expect(firstFoldTrace.memory?.fold?.kept).toBe(false);
  const secondFoldTrace = JSON.parse(readFileSync(join(dir, 'turn-2.json'), 'utf8')) as {
    memory?: { fold?: { kept?: boolean } };
  };
  expect(secondFoldTrace.memory?.fold?.kept).toBe(true);
  const memory = loadWorkingMemory(dir);
  expect(memory.checkpoint?.text).toContain(CHECKPOINT_HEADINGS[0]);
  expect(memory.episodes.every((episode) => episode.acts.length === 0)).toBe(true);
  expect(second.usage).toMatchObject({ completions: 2 });
});

test('one memory across tiers: a continued conversation is told what was lived outside it', async () => {
  const dir = directory();
  const large = scripted(['第一次。', '第三次。']);
  const continuing = () =>
    createResidentAgentDriver({
      connection,
      client: large.client,
      model: 'big',
      directory: dir,
      invoke,
      townReference: false,
      memory: 'memory-continuity-v1',
    });
  await continuing().run(wakeOf('turn-1', context()));
  await createDossierResidentDriver({
    connection,
    client: scripted(['在小模型档醒了一次，去了市场。']).client,
    model: 'small',
    directory: dir,
    invoke,
    loadTownReference: () => Promise.reject(new Error('no reference')),
    memory: 'memory-continuity-v1',
  }).run(wakeOf('turn-2', context()));
  await continuing().run(wakeOf('turn-3', context({ simulationTime: 40_000_000 })));
  const wakeMessage = String(large.requests[1]!.messages.at(-1)?.content);
  expect(wakeMessage).toContain('LIVED OUTSIDE THIS CONVERSATION');
  expect(wakeMessage).toContain('[E2] Day 1 · 09:00｜我写的：在小模型档醒了一次，去了市场。');
  expect(wakeMessage).toContain('MEMORY: this wake is E3.');
  expect(wakeMessage).not.toContain('[E1]');
});

test('without the setting nothing changes: no memory log, the plain prompt', async () => {
  const dir = directory();
  const provider = scripted(['你好。']);
  await createResidentAgentDriver({
    connection,
    client: provider.client,
    model: 'm',
    directory: dir,
    invoke,
    townReference: false,
  }).run(wakeOf('turn-1', context()));
  expect(existsSync(memoryLogPath(dir))).toBe(false);
  expect(provider.requests[0]!.messages[0]).toEqual({
    role: 'system',
    content: RESIDENT_AGENT_SYSTEM_PROMPT,
  });
  expect(readFileSync(join(dir, 'turn-1.json'), 'utf8')).not.toContain('"memory"');
});

test('a tiers file names one memory policy for every tier, and refuses an unknown one', () => {
  const models = { A: 'big', B: 'small', C: 'small' };
  expect(
    parseBrainTierRouting({
      version: 'brain-ledger-v2',
      models,
      memoryPolicy: 'memory-continuity-v1',
    }),
  ).toMatchObject({ memoryPolicy: 'memory-continuity-v1' });
  expect(() =>
    parseBrainTierRouting({ version: 'brain-ledger-v2', models, memoryPolicy: 'diary' }),
  ).toThrow(/memory-policy/u);
});

test('generation-2 tools count as acts by the call they make; the wait and the notebook do not', () => {
  const episode = episodeOf({
    seq: 1,
    turnId: 'turn-1',
    context: context({ toolSet: 'gen2' }),
    end: 'waiting',
    handoff: '等王二回话。',
    wake: [
      {
        role: 'assistant',
        content: null,
        toolCalls: [
          { id: 'a', name: 'propose', arguments: '{"template":"loan","to":"r2","amount":"30 元"}' },
          { id: 'b', name: 'note', arguments: '{"write":{"key":"k","statement":"s"}}' },
          { id: 'c', name: 'wait', arguments: '{"until":"明天 9:00","summary":"等王二回话。"}' },
          { id: 'd', name: 'remember', arguments: '{"text":"记下王二还钱"}' },
          { id: 'e', name: 'recall', arguments: '{"person":"王二"}' },
        ],
      },
      { role: 'tool', toolCallId: 'a', content: '{"ok":true,"data":{"id":"agreement-0a1b2c3d"}}' },
      { role: 'tool', toolCallId: 'b', content: '{"ok":true,"data":{}}' },
      { role: 'tool', toolCallId: 'c', content: '{"ok":true,"data":{}}' },
      { role: 'tool', toolCallId: 'd', content: '{"ok":true,"message":"记下了"}' },
      { role: 'tool', toolCallId: 'e', content: '{"ok":true,"items":[]}' },
    ],
    heldCalls: [],
    tier: 'continuing',
  });
  expect(episode.acts).toEqual(['propose template=loan to=r2 amount=30 元 → agreement-0a1b2c3d']);
  expect(episode.people).toEqual(['r2']);
});

test('the first message is byte-identical across towns, residents and the memory setting', async () => {
  const reference = (town: string) => () =>
    Promise.resolve({
      version: 'town-reference-v1',
      digest: town,
      text: `TOWN REFERENCE (town-reference-v1; catalog c)\n\nPLACES [${town}]: ${town} square.`,
    });
  const firsts: unknown[] = [];
  const userHeads: string[] = [];
  for (const [town, resident, memory] of [
    ['town-a', 'r1', false],
    ['town-b', 'r1', true],
    ['town-b', 'r9', false],
  ] as const) {
    // Small tier.
    const small = scripted(['交接。']);
    await createDossierResidentDriver({
      connection,
      client: small.client,
      model: 'small',
      directory: directory(),
      invoke,
      loadTownReference: reference(town),
      ...(memory ? { memory: 'memory-continuity-v1' as const } : {}),
    }).run({ ...wakeOf('turn-1', context()), actorId: resident });
    firsts.push(small.requests[0]!.messages[0]);
    userHeads.push(textOf(small.requests[0], 1));
    // Large tier: the reference leads the user message, as before.
    const large = scripted(['你好。']);
    await createResidentAgentDriver({
      connection,
      client: large.client,
      model: 'big',
      directory: directory(),
      invoke,
      loadTownReference: reference(town),
      ...(memory ? { memory: 'memory-continuity-v1' as const } : {}),
    }).run({ ...wakeOf('turn-1', context()), actorId: resident });
    expect(large.requests[0]!.messages[0]).toEqual({
      role: 'system',
      content: RESIDENT_AGENT_SYSTEM_PROMPT,
    });
  }
  expect(new Set(firsts.map((first) => JSON.stringify(first))).size).toBe(1);
  // The town's facts are in the user message instead.
  for (const head of userHeads) expect(head).toMatch(/^TOWN REFERENCE/u);
});

test('a name the resident wrote keeps the id the town showed it with; a fold checks old pairs', () => {
  // The town's ledger line names 郭丽娟 with her id; no card shows her. The handoff names her.
  const lived = context({
    personCards: [{ id: 'g2-r20', name: '王海涛', why: ['here'], facts: [] }],
    stakes: { lines: [{ text: '账：郭丽娟（g2-r33）欠你 750 元，Day 5 · 09:00 到期' }] },
  });
  const episode = episodeOf({
    seq: 1,
    turnId: 'turn-1-r1',
    context: lived,
    end: 'waiting',
    handoff: '郭丽娟欠我750元Day5到期；王海涛在身边。',
    wake: [],
    heldCalls: [],
    tier: 'dossier',
  });
  expect(episode.people).toEqual(['g2-r20', 'g2-r33']);
  expect(episode.names).toEqual({ 'g2-r20': '王海涛', 'g2-r33': '郭丽娟' });
  // An old memory that paired 郭丽娟 with g2-r20 (round 3, copied through three folds) is named
  // to the fold with the roster, so it is corrected rather than copied on.
  const wrong = CHECKPOINT.replace('（无）', '- 郭丽娟 (g2-r20) 欠我 750 元 [E1]');
  const memory = projectWorkingMemory([
    episode,
    {
      type: 'checkpoint',
      through: 1,
      turnId: 'turn-1-r1',
      at: 1,
      text: wrong,
      unknownRefs: [],
      promptVersion: 'x',
    },
    { ...episode, seq: 2, turnId: 'turn-2-r1' },
  ]);
  const request = foldRequest(memory, { checkpointChars: 600, episodeTokens: 180 });
  expect(request).toContain(
    '名册（镇上记下的名字和 id，以此为准）：王海涛（g2-r20）、郭丽娟（g2-r33）',
  );
  expect(request).toContain('- 郭丽娟（g2-r20）：g2-r20 是 王海涛，郭丽娟 是 g2-r33');
  expect(request).toContain('牵涉：王海涛（g2-r20）、郭丽娟（g2-r33）');
  const parsed = parseCheckpoint(wrong, {
    lastSeq: 2,
    material: request,
    roster: new Map([
      ['g2-r20', '王海涛'],
      ['g2-r33', '郭丽娟'],
    ]),
  });
  expect(parsed.ok && parsed.wrongNames).toEqual([
    '郭丽娟（g2-r20）：g2-r20 是 王海涛，郭丽娟 是 g2-r33',
  ]);
});

test('old memory archives without v2.5 fields project byte-identically and render the old lines (gap 2/5)', () => {
  const oldEpisode = {
    type: 'episode' as const,
    seq: 1,
    turnId: 'old-1',
    at: 32_400_000,
    atLabel: 'Day 1 · 09:00',
    end: 'reply',
    text: '去茶馆和王二聊了茶钱。',
    acts: ['world.travel place=茶馆'],
    people: ['r2'],
    names: { r2: '王二' },
    sources: ['source-1'],
    tier: 'dossier' as const,
    weight: 2 as const,
    provenance: 'witnessed' as const,
    places: ['茶馆'],
  };
  const oldJot = {
    type: 'jot' as const,
    seq: 1,
    turnId: 'old-1',
    at: 32_500_000,
    atLabel: 'Day 1 · 09:10',
    text: '王二明天还茶钱',
    about: { kind: 'person' as const, id: 'r2', name: '王二' },
    people: ['r2'],
    provenance: 'told' as const,
  };
  const events = [oldEpisode, oldJot];
  const first = projectWorkingMemory(events);
  const second = projectWorkingMemory(JSON.parse(JSON.stringify(events)) as typeof events);
  expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  for (const key of [
    'occurredAt',
    'learnedAt',
    'validUntil',
    'supersededBy',
    'revisedAt',
    'turningPoint',
    'stance',
  ]) {
    expect(key in first.episodes[0]!).toBe(false);
    expect(key in first.jots[0]!).toBe(false);
  }
  expect(episodeLine(first.episodes[0]!)).toBe(
    '[E1] Day 1 · 09:00｜做成：world.travel place=茶馆｜我写的：去茶馆和王二聊了茶钱。｜牵涉：王二（r2）｜〔来源：亲眼见〕｜地点：茶馆',
  );
  expect(episodeLine(first.episodes[0]!)).not.toContain('〔转折〕');
  expect(episodeLine(first.episodes[0]!)).not.toContain('已过时');
});

test('an episode only records people with explicit evidence, never the whole wake context set', () => {
  const lived = context({
    toolSet: 'gen2',
    personCards: [
      { id: 'r2', name: '王二', why: ['here'], facts: [] },
      { id: 'r3', name: '赵六', why: ['here'], facts: [] },
    ],
    standing: {
      version: 'resident-standing-v1',
      name: '李四',
      now: 'Day 1 · 09:00',
      day: 1,
      place: null,
      residence: null,
      body: { energy: 80, satiety: 70, health: 100 },
      balance: 0,
      job: null,
      roles: [],
      rolesTotal: 0,
      household: [{ id: 'r4', name: '孙七', relation: '邻居' }],
      householdTotal: 1,
      educationScore: 50,
      inTownSince: 'founding',
      acquaintances: [],
      acquaintancesTotal: 0,
      provenance: 'world-fact',
    },
  });
  const absent = episodeOf({
    seq: 1,
    turnId: 'turn-quiet',
    context: lived,
    end: 'reply',
    handoff: '今天只是散了散步。',
    wake: [],
    heldCalls: [],
    tier: 'dossier',
  });
  expect(absent.people).toEqual([]);
  expect(absent.names).toBeUndefined();

  const explicit = episodeOf({
    seq: 2,
    turnId: 'turn-explicit',
    context: lived,
    end: 'waiting',
    handoff: '托王二去问赵六。',
    wake: [
      {
        role: 'assistant',
        content: null,
        toolCalls: [
          {
            id: 'call-1',
            name: 'propose',
            arguments: '{"template":"loan","to":"r3","amount":"1 元"}',
          },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'call-1',
        content: '{"ok":true,"data":{"id":"agreement-0a1b2c3d"}}',
      },
    ],
    heldCalls: [],
    tier: 'dossier',
  });
  expect(explicit.people).toEqual(['r2', 'r3']);
  expect(explicit.people).not.toContain('r4');
});
