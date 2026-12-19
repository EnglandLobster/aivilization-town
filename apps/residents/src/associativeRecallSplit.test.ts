/**
 * Phase-1 split switches in the resident driver: the graph switch alone owns the shared prompt
 * extension and extended recall tools; toggling spontaneous recall changes neither the shared
 * system prompt prefix nor the tool table.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type {
  ChatCompletionClient,
  ChatCompletionRequest,
  ChatCompletionResult,
} from '@aivilization/llm';
import { createResidentAgentDriver } from './residentAgent';
import { appendMemoryEvent } from './memory/memoryLog';
import {
  RESIDENT_AGENT_SYSTEM_PROMPT_G2,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2_ASSOCIATIVE,
  RESIDENT_AGENT_SYSTEM_PROMPT_G2_GRAPH,
} from './residentAgentPrompt';
import {
  RESIDENT_AGENT_TOOLS_G2_V2,
  RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE,
} from './residentAgentTools';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

const DAY = 86_400_000;
const now = 190 * DAY;

function slice(extra: Record<string, unknown> = {}) {
  return {
    version: 'resident-associative-recall-v1',
    variant: 'facts',
    seed: 'town-seed',
    scene: { at: now, place: { id: 'bai-lu', name: '白鹿咖啡馆' } },
    ...extra,
  };
}

const context = (associativeRecall?: Record<string, unknown>) => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  wakeReason: 'free-activity',
  toolSet: 'gen2',
  memoryVersion: 'resident-memory-v2',
  simulationTime: now,
  revision: 1,
  clock: { now: 'Day 190 · 15:00', nowMs: now, dayLengthMs: DAY },
  budget: { maxCallsPerTurn: 40, usedCalls: 0 },
  standing: {
    version: 'resident-standing-v1',
    name: '李四',
    now: 'Day 190 · 15:00',
    day: 190,
    place: { id: 'bai-lu', name: '白鹿咖啡馆' },
    residence: null,
    body: { energy: 80, satiety: 70, health: 100 },
    balance: 120,
    job: null,
    roles: [],
    rolesTotal: 0,
    household: [],
    householdTotal: 0,
    educationScore: 50,
    inTownSince: 'founding',
    acquaintances: [],
    acquaintancesTotal: 0,
    provenance: 'world-fact',
  },
  personCards: [],
  ...(associativeRecall === undefined ? {} : { associativeRecall }),
});

async function capture(
  associativeRecall?: Record<string, unknown>,
  extraOptions: Partial<Parameters<typeof createResidentAgentDriver>[0]> = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'assoc-split-driver-'));
  clean.push(() => rmSync(dir, { recursive: true, force: true }));
  const requests: ChatCompletionRequest[] = [];
  const client: ChatCompletionClient = {
    url: 'https://llm.example.test/v1/chat/completions',
    complete: (request): Promise<ChatCompletionResult> => {
      requests.push(structuredClone(request));
      return Promise.resolve({
        model: 'fixture-model',
        message: { role: 'assistant', content: '好。' },
        finishReason: 'stop',
        usage: { promptTokens: 100, cachedPromptTokens: 0, completionTokens: 5 },
        attempts: 1,
      });
    },
  };
  const driver = createResidentAgentDriver({
    connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
    client,
    model: 'fixture-model',
    directory: join(dir, 'agent', 'r1'),
    invoke: () => Promise.reject(new Error('unexpected-tool-call')),
    townReference: false,
    memory: 'resident-memory-v2',
    now: () => 1_000,
    ...extraOptions,
  });
  await driver.run({
    actorId: 'r1',
    turnId: 'turn-1',
    signal: new AbortController().signal,
    context: context(associativeRecall),
    invoke: () => Promise.reject(new Error('unexpected-tool-call')),
  });
  const first = requests[0];
  if (first === undefined) throw new Error('no-request');
  return {
    request: first,
    system: first.messages[0]?.content ?? '',
    tools: JSON.stringify(first.tools ?? null),
  };
}

describe('associative recall split switch prompt/tool boundary', () => {
  test('graph-only and graph+spontaneous share the same prefix and tools; off stays unchanged', async () => {
    const off = await capture(undefined);
    const graphOnly = await capture(slice({ experienceGraph: true, spontaneousRecall: false }));
    const graphSpontaneous = await capture(slice({ experienceGraph: true }));
    const graphThought = await capture(slice({ experienceGraph: true, variant: 'thought' }));
    const legacy = await capture(slice());
    // The legacy switch keeps its original v27 prefix; the split graph strategy has its own
    // first-person prefix (phase 2) over the same extended tool table.
    expect(legacy.system).toBe(RESIDENT_AGENT_SYSTEM_PROMPT_G2_ASSOCIATIVE);
    expect(legacy.tools).toBe(graphOnly.tools);

    expect(off.system).toBe(RESIDENT_AGENT_SYSTEM_PROMPT_G2);
    expect(off.tools).toBe(JSON.stringify(RESIDENT_AGENT_TOOLS_G2_V2));
    expect(graphOnly.system).toBe(RESIDENT_AGENT_SYSTEM_PROMPT_G2_GRAPH);
    expect(graphOnly.tools).toBe(JSON.stringify(RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE));
    expect(graphOnly.system).not.toBe(off.system);
    expect(graphOnly.tools).not.toBe(off.tools);
    // Toggling spontaneous recall (either wording variant) changes neither prefix nor tools.
    expect(graphSpontaneous.system).toBe(graphOnly.system);
    expect(graphSpontaneous.tools).toBe(graphOnly.tools);
    expect(graphThought.system).toBe(graphOnly.system);
    expect(graphThought.tools).toBe(graphOnly.tools);
  });

  test('off and legacy wakes issue no shadow request; split wakes fetch once and fail non-fatally', async () => {
    let requests = 0;
    const spyLoader = () => {
      requests += 1;
      return Promise.reject(new Error('shadow-disabled-in-test'));
    };
    const offBaseline = await capture(undefined, {
      loadMemoryShadowProjection: () => Promise.reject(new Error('must-not-fetch')),
    });
    expect(requests).toBe(0);
    const body = (request: ChatCompletionRequest) => ({
      model: request.model,
      messages: request.messages,
      tools: request.tools,
    });
    const off = await capture(undefined, { loadMemoryShadowProjection: spyLoader });
    expect(requests).toBe(0);
    expect(body(off.request)).toEqual(body(offBaseline.request));

    const legacyBaseline = await capture(slice(), {
      loadMemoryShadowProjection: () => Promise.reject(new Error('must-not-fetch')),
    });
    expect(requests).toBe(0);
    const legacy = await capture(slice(), { loadMemoryShadowProjection: spyLoader });
    expect(requests).toBe(0);
    expect(body(legacy.request)).toEqual(body(legacyBaseline.request));

    // A failing split shadow is non-fatal: the wake still renders the graph strategy's shared
    // prompt/tools and never issues a detail lookup for an absent projection.
    let detailCalls = 0;
    const graphOnly = await capture(slice({ experienceGraph: true, spontaneousRecall: false }), {
      loadMemoryShadowProjection: spyLoader,
      loadMemoryShadowDetail: () => {
        detailCalls += 1;
        return Promise.resolve(null);
      },
    });
    expect(requests).toBe(1);
    expect(detailCalls).toBe(0);
    expect(graphOnly.system).toBe(RESIDENT_AGENT_SYSTEM_PROMPT_G2_GRAPH);
    expect(graphOnly.tools).toBe(JSON.stringify(RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE));

    const graphSpontaneous = await capture(slice({ experienceGraph: true }), {
      loadMemoryShadowProjection: spyLoader,
    });
    expect(requests).toBe(2);
    expect(graphSpontaneous.system).toBe(graphOnly.system);
    expect(graphSpontaneous.tools).toBe(graphOnly.tools);
  });
});

describe('associative recall split strategy state', () => {
  const seedMemory = (directory: string) => {
    appendMemoryEvent(directory, {
      type: 'episode',
      seq: 1,
      turnId: 't0',
      at: 9 * DAY,
      atLabel: 'Day 9 · 15:00',
      end: 'reply',
      text: '冬天圣诞节下雪，走路去白鹿咖啡馆，第一次喝黄油拿铁，和小雪一起。',
      acts: [],
      people: ['r2'],
      places: ['bai-lu'],
      sources: [],
      tier: 'dossier',
      occurredAt: 9 * DAY,
      learnedAt: 9 * DAY,
      provenance: 'witnessed',
    });
  };
  const runTwo = async (
    sliceExtra: Record<string, unknown> | undefined,
    deleteTraceAfterFirst = false,
  ) => {
    const dir = mkdtempSync(join(tmpdir(), 'assoc-split-state-'));
    clean.push(() => rmSync(dir, { recursive: true, force: true }));
    const directory = join(dir, 'agent', 'r1');
    seedMemory(directory);
    const requests: ChatCompletionRequest[] = [];
    const client: ChatCompletionClient = {
      url: 'https://llm.example.test/v1/chat/completions',
      complete: (request): Promise<ChatCompletionResult> => {
        requests.push(structuredClone(request));
        return Promise.resolve({
          model: 'fixture-model',
          message: { role: 'assistant', content: '好。' },
          finishReason: 'stop',
          usage: { promptTokens: 100, cachedPromptTokens: 0, completionTokens: 5 },
          attempts: 1,
        });
      },
    };
    const driver = createResidentAgentDriver({
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
      client,
      model: 'fixture-model',
      directory,
      invoke: () => Promise.reject(new Error('unexpected-tool-call')),
      townReference: false,
      memory: 'resident-memory-v2',
      now: () => 1_000,
    });
    const scene = slice(sliceExtra);
    const contextFor = () => ({
      ...context(scene),
      simulationTime: now,
      associativeRecall: scene,
    });
    for (const turnId of ['turn-1', 'turn-2'] as const) {
      await driver.run({
        actorId: 'r1',
        turnId,
        signal: new AbortController().signal,
        context: contextFor(),
        invoke: () => Promise.reject(new Error('unexpected-tool-call')),
      });
      if (deleteTraceAfterFirst && turnId === 'turn-1')
        rmSync(join(directory, 'associative-trace.jsonl'), { force: true });
    }
    const saved = JSON.parse(readFileSync(join(directory, 'conversation.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    return { directory, requests, saved };
  };

  test('split graph+spontaneous keeps compact state in conversation.json, not diagnostics', async () => {
    const split = await runTwo({ experienceGraph: true, variant: 'facts' }, true);
    const splitClean = await runTwo({ experienceGraph: true, variant: 'facts' });
    expect(split.saved.associativeRecallState).toBeDefined();
    expect(split.saved.associativeRecallState).toEqual(splitClean.saved.associativeRecallState);
    // The diagnostics file was deleted between the two wakes; the second request is identical.
    expect(split.requests[1]).toEqual(splitClean.requests[1]);
    expect(existsSync(join(split.directory, 'associative-trace.jsonl'))).toBe(true);
  });

  test('graph-only and legacy writes keep their old records (no split state)', async () => {
    const graphOnly = await runTwo({ experienceGraph: true, spontaneousRecall: false });
    expect(graphOnly.saved.associativeRecallState).toBeUndefined();
    expect(existsSync(join(graphOnly.directory, 'associative-trace.jsonl'))).toBe(false);
    const legacy = await runTwo(undefined);
    expect(legacy.saved.associativeRecallState).toBeUndefined();
  });
});
