/**
 * Memory architecture phase 1 integration acceptance.
 *
 * Exercises the production lane A authorised-facts projection, lane B private experience graph
 * and lane C graph-backed active recall together (no fixture MemoryGraph): deterministic rebuild
 * and incremental equality, fifth-default + court remedy paging, hearsay preservation, bystander
 * secret isolation, diagnostics independence and read-side import separation.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import {
  MEMORY_WAKE_SNAPSHOT_VERSION,
  type AuthorizedFactProjection,
  type MemoryWakeSnapshot,
} from '@aivilization/memory';
import {
  OpenSocietyRuntime,
  buildAuthorizedFactProjection,
  buildOpenResidentContext,
  createOpenSocietyManifest,
  lookupAuthorizedFactDetail,
  queryNecessaryFacts,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from '@aivilization/worker';
import { renderDossier, renderWake } from '../brainInput/dossier';
import { planAssociativeRecallForWake, withAssociativeShown } from './associativeRecall';
import { buildExperienceGraph, updateExperienceGraph } from './experienceGraph';
import { createResidentMemorySession } from './memorySession';
import { buildStructuredDossierMemory } from './structuredScene';
import { layoutResidentBrief } from '../brainInput/residentBrief';
import { projectWorkingMemory, type Episode, type Jot, type MemoryEvent } from './workingMemory';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const here = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;
const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function baseTown(count = 4) {
  const root = mkdtempSync(join(tmpdir(), 'memarch-p1-accept-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count,
    continuity: true,
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  return {
    root,
    runtime,
    manifest,
    state: runtime.state,
    ids: manifest.residents.map((resident) => resident.id),
    names: new Map(manifest.residents.map((resident) => [resident.id, resident.displayName])),
  };
}

const asState = (value: Record<string, unknown>): OpenSocietyState =>
  value as unknown as OpenSocietyState;

function atTime(base: OpenSocietyState, now: number): OpenSocietyState {
  return {
    ...base,
    world: { ...base.world, clock: { ...base.world.clock, now } },
  };
}

function wakeContext(actorId: string, townId: string, simTime: number, displayName = actorId) {
  return {
    identity: { id: actorId, displayName, background: '' },
    townId,
    wakeReason: 'free-activity',
    toolSet: 'gen2',
    simulationTime: simTime,
    revision: 1,
    clock: { now: 'Day 1 · 00:00', nowMs: simTime, dayLengthMs: DAY },
  };
}

const snapshot = (
  manifest: OpenSocietyManifest,
  residentId: string,
  overrides: Partial<MemoryWakeSnapshot> = {},
): MemoryWakeSnapshot => ({
  version: MEMORY_WAKE_SNAPSHOT_VERSION,
  townId: manifest.simulationId,
  residentId,
  simTime: manifest.initialWorld.clock.now,
  worldCommitSequence: 0,
  privateSequence: 100,
  policyVersion: 'resident-memory-v2',
  wakeId: 'wake-p1-accept',
  ...overrides,
});

const episode = (seq: number, extra: Partial<Episode> = {}): Episode => ({
  type: 'episode',
  seq,
  turnId: `turn-${seq}`,
  at: seq * 1_000,
  end: 'reply',
  text: `第 ${seq} 段经历`,
  acts: [],
  people: [],
  names: {},
  sources: [],
  tier: 'dossier',
  ...extra,
});

const jot = (seq: number, extra: Partial<Jot> = {}): Jot => ({
  type: 'jot',
  seq,
  turnId: `turn-j${seq}`,
  at: seq * 1_000,
  atLabel: `Day 1 · 0${seq}:00`,
  text: `记下第 ${seq} 句`,
  ...extra,
});

type ParsedRecall = {
  ok: boolean;
  items: Record<string, unknown>[];
  total: number;
  returned: number;
  remaining: number;
  nextOffset?: number;
  offset: number;
  limit: number;
};

const parseRecall = (content: string): ParsedRecall => JSON.parse(content) as ParsedRecall;

function fifthDefaultTown() {
  const town = baseTown(4);
  const viewer = town.ids[0]!;
  const peer = town.ids[1]!;
  const now = 5 * DAY;
  const obligations: Record<string, unknown> = {};
  for (let index = 1; index <= 5; index++) {
    obligations[`loan-${index}-ob`] = {
      id: `loan-${index}-ob`,
      source: { kind: 'opening', id: `loan-${index}` },
      debtorId: peer,
      creditorId: viewer,
      content: { kind: 'money', amountCents: 100_000 + index * 1000 },
      dueAt: 1000 + index * 100,
      graceUntil: 1100 + index * 100,
      status: 'defaulted',
      createdAt: 500 + index * 10,
      closedAt: 1200 + index * 100,
      defaultedAt: 1100 + index * 100,
    };
  }
  const cases = {
    'case-5': {
      id: 'case-5',
      filerId: viewer,
      respondentId: peer,
      subject: { kind: 'obligation', id: 'loan-5-ob' },
      claim: '第五次违约不还钱',
      judgeKind: 'court',
      status: 'ruled',
      filedAt: 2000,
      ruling: {
        text: '判令限期归还本金和利息',
        remedies: [{ kind: 'transfer', from: peer, to: viewer, amountCents: 105_000 }],
        at: 2500,
      },
    },
  };
  const state = atTime(
    asState({
      ...town.state,
      agreements: {
        agreements: {},
        obligations,
        cases,
        openAgreements: [],
        openObligations: Object.keys(obligations),
        openCases: [],
      },
    }),
    now,
  );
  return { ...town, viewer, peer, now, state, peerName: town.names.get(peer)! };
}

function graphSession(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly viewerId: string;
  readonly mediaName: string;
  readonly events: readonly MemoryEvent[];
  readonly wake: MemoryWakeSnapshot;
  readonly projection: AuthorizedFactProjection;
  readonly directory: string;
}) {
  const memory = projectWorkingMemory(input.events);
  const graph = buildExperienceGraph({
    snapshot: input.wake,
    events: input.events,
    authorizedFacts: input.projection,
    roster: new Map(
      input.manifest.residents.map((resident) => [resident.id, resident.displayName]),
    ),
  });
  const session = createResidentMemorySession({
    directory: input.directory,
    context: wakeContext(
      input.viewerId,
      input.manifest.simulationId,
      input.wake.simTime,
      input.mediaName,
    ),
    memory,
    turnId: input.wake.wakeId ?? 'wake-p1-accept',
    experienceGraph: true,
    memoryGraph: graph,
    wakeSnapshot: input.wake,
    recallDetailLookup: ({ lookupBasis, snapshot: frozen }) => {
      if (lookupBasis.kind !== 'authorized-fact-detail') return undefined;
      const detail = lookupAuthorizedFactDetail({
        state: input.state,
        manifest: input.manifest,
        viewerId: frozen.residentId,
        originalRef: lookupBasis.originalRef,
      });
      if (detail === undefined) return undefined;
      if (detail.access === 'learned-only')
        return {
          access: 'learned-only',
          ...(detail.reason === undefined ? {} : { reason: detail.reason }),
        };
      const text = detail.fact.originalText;
      return text === undefined || text.trim() === ''
        ? { access: 'summary-only', reason: 'no-original-text' }
        : { access: 'full', originalText: text };
    },
  });
  return { graph, memory, session };
}

describe('phase 1 integration acceptance (production graph + authorised facts + recall)', () => {
  test('same input rebuilds identically and incremental replay equals a full rebuild', () => {
    const t = fifthDefaultTown();
    const projection = buildAuthorizedFactProjection(t.state, t.manifest, t.viewer);
    const roster = t.names;
    const baseEvents: MemoryEvent[] = [
      episode(1, {
        text: '和邻居在茶馆谈还钱。',
        people: [t.peer],
        names: { [t.peer]: t.peerName },
        places: ['茶馆'],
      }),
    ];
    const deltaEvents: MemoryEvent[] = [
      episode(2, {
        text: '今天在菜场买菜。',
        places: ['菜场'],
      }),
      jot(1, { text: '菜场早上新鲜' }),
    ];
    const allEvents = [...baseEvents, ...deltaEvents];
    const initialWake = snapshot(t.manifest, t.viewer, {
      simTime: t.now,
      worldCommitSequence: t.state.revision,
      privateSequence: baseEvents.length,
      wakeId: 'wake-initial',
    });
    const nextWake = snapshot(t.manifest, t.viewer, {
      simTime: t.now,
      worldCommitSequence: t.state.revision,
      privateSequence: allEvents.length,
      wakeId: 'wake-next',
    });
    const before = JSON.stringify({ projection, baseEvents, deltaEvents });
    const first = buildExperienceGraph({
      snapshot: initialWake,
      events: baseEvents,
      authorizedFacts: projection,
      roster,
    });
    const second = buildExperienceGraph({
      snapshot: initialWake,
      events: baseEvents,
      authorizedFacts: projection,
      roster,
    });
    expect(second.data).toEqual(first.data);
    const incremental = updateExperienceGraph(first, {
      snapshot: nextWake,
      events: deltaEvents,
      authorizedFacts: projection,
      roster,
    });
    const rebuilt = buildExperienceGraph({
      snapshot: nextWake,
      events: allEvents,
      authorizedFacts: projection,
      roster,
    });
    expect(incremental.data).toEqual(rebuilt.data);
    const repeated = updateExperienceGraph(incremental, {
      snapshot: nextWake,
      events: deltaEvents,
      authorizedFacts: projection,
      roster,
    });
    expect(repeated.data).toEqual(incremental.data);
    const query = {
      snapshot: nextWake,
      lane: 'voluntary' as const,
      person: t.peerName,
      limit: 2,
    };
    expect(repeated.query(query)).toEqual(incremental.query(query));
    expect(JSON.stringify({ projection, baseEvents, deltaEvents })).toBe(before);
  });

  test('paging through the production graph recovers every page, the fifth default and its remedy', () => {
    const t = fifthDefaultTown();
    const projection = buildAuthorizedFactProjection(t.state, t.manifest, t.viewer);
    const wake = snapshot(t.manifest, t.viewer, {
      simTime: t.now,
      worldCommitSequence: t.state.revision,
      privateSequence: 0,
      wakeId: 'wake-fifth',
    });
    const dir = mkdtempSync(join(tmpdir(), 'memarch-accept-fifth-'));
    clean.push(() => rmSync(dir, { recursive: true, force: true }));
    const network = graphSession({
      state: t.state,
      manifest: t.manifest,
      viewerId: t.viewer,
      mediaName: t.names.get(t.viewer)!,
      events: [],
      wake,
      projection,
      directory: dir,
    });

    const collected: Record<string, unknown>[] = [];
    const offsets: number[] = [];
    let offset: number | undefined = 0;
    let guard = 0;
    let total = 0;
    while (offset !== undefined && guard < 20) {
      const page = parseRecall(
        network.session.recall({ person: t.peerName, offset, limit: 1 }).content,
      );
      expect(page.ok).toBe(true);
      expect(page.returned).toBe(1);
      expect(page.remaining).toBeGreaterThanOrEqual(0);
      offsets.push(page.offset);
      total = page.total;
      collected.push(...page.items);
      offset = page.nextOffset;
      guard += 1;
    }
    expect(guard).toBeGreaterThanOrEqual(6);
    expect(offsets).toEqual(offsets.map((_, index) => index));
    expect(collected).toHaveLength(total);
    expect(new Set(collected.map((item) => JSON.stringify(item.sourceKey))).size).toBe(
      collected.length,
    );
    const refs = collected.map((item) => String(item.ref));
    for (let index = 1; index <= 5; index++) {
      expect(refs.filter((ref) => ref === `credit:loan-${index}-ob`)).toHaveLength(1);
    }
    expect(refs).toContain('court-ruling:case-5');
    const fifth = collected.find((item) => item.ref === 'credit:loan-5-ob');
    expect(fifth).toMatchObject({ nature: 'world-fact', provenance: 'witnessed' });
    const remedy = collected.find((item) => item.ref === 'court-ruling:case-5');
    expect(String(remedy?.summary)).toContain('判令限期归还');
    expect(String(remedy?.summary)).toContain('1050');
    expect(remedy?.detailAccess).toBe('full');
    expect(remedy?.originalText).toBe('判令限期归还本金和利息');
    const times = collected.map((item) => Number(item.occurredAt));
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    const necessary = queryNecessaryFacts({
      state: t.state,
      manifest: t.manifest,
      viewerId: t.viewer,
      decisionType: '借入借出',
      counterpartyId: t.peer,
    });
    const breachRemedies = necessary.items.filter((item) => item.category === 'breach-remedy');
    expect(breachRemedies).toHaveLength(5);
    const fifthNecessary = breachRemedies.find((item) => item.originalRef === 'credit:loan-5-ob');
    expect(fifthNecessary?.line).toContain('后来补救');
    expect(fifthNecessary?.line).toContain('判令限期归还本金和利息');
    expect(fifthNecessary?.line).toContain('1050');
    expect(fifthNecessary?.details.ref).toBe('credit:loan-5-ob');
  });

  test('phase 2: a necessary item the brief moves behind recall is found by the route it names', () => {
    const t = fifthDefaultTown();
    const projection = buildAuthorizedFactProjection(t.state, t.manifest, t.viewer);
    const wake = snapshot(t.manifest, t.viewer, {
      simTime: t.now,
      worldCommitSequence: t.state.revision,
      privateSequence: 0,
      wakeId: 'wake-overflow',
    });
    const dir = mkdtempSync(join(tmpdir(), 'memarch-accept-overflow-'));
    clean.push(() => rmSync(dir, { recursive: true, force: true }));
    const network = graphSession({
      state: t.state,
      manifest: t.manifest,
      viewerId: t.viewer,
      mediaName: t.names.get(t.viewer)!,
      events: [],
      wake,
      projection,
      directory: dir,
    });
    const necessary = queryNecessaryFacts({
      state: t.state,
      manifest: t.manifest,
      viewerId: t.viewer,
      decisionType: '普通醒来',
    });
    expect(necessary.items.length).toBeGreaterThan(3);
    const layout = layoutResidentBrief({
      context: wakeContext(t.viewer, t.manifest.simulationId, t.now, t.names.get(t.viewer)),
      mode: 'wake',
      structured: buildStructuredDossierMemory({
        graph: network.graph,
        snapshot: wake,
        context: wakeContext(t.viewer, t.manifest.simulationId, t.now),
        now: t.now,
      }),
      necessary,
      limitTokens: 260,
    });
    expect(layout.necessaryOverflow).toBeGreaterThan(0);
    const notice = layout.text.split('\n').find((line) => line.startsWith('（还有'))!;
    const moved = necessary.items.filter((entry) => !layout.text.includes(entry.line));
    expect(moved.length).toBe(layout.necessaryOverflow);
    for (const entry of moved) {
      const ref = entry.details.ref;
      if (notice.includes(`about=${ref}〕`)) {
        const found = parseRecall(network.session.recall({ about: ref }).content);
        expect(found.items.map((value) => value.ref)).toContain(ref);
        continue;
      }
      const name = /〔person=([^〕]+)〕/u.exec(notice)?.[1];
      expect(name).toBeDefined();
      const refs: unknown[] = [];
      let offset: number | undefined = 0;
      while (offset !== undefined) {
        const page = parseRecall(network.session.recall({ person: name, offset }).content);
        refs.push(...page.items.map((value) => value.ref));
        offset = page.nextOffset;
      }
      expect(refs).toContain(ref);
    }
  });

  test('hearsay stays hearsay and never creates a world-fact candidate or graph edge', () => {
    const t = baseTown(4);
    const speaker = t.ids[1]!;
    const speakerName = t.names.get(speaker)!;
    const events: MemoryEvent[] = [
      episode(1, {
        text: '听说丙辞了工，别到处说。',
        provenance: 'hearsay',
        people: [speaker],
        names: { [speaker]: speakerName },
        sources: ['msg-rumor'],
      }),
    ];
    const wake = snapshot(t.manifest, t.ids[0]!, {
      simTime: 10 * DAY,
      worldCommitSequence: t.state.revision,
      privateSequence: events.length,
      wakeId: 'wake-rumor',
    });
    const dir = mkdtempSync(join(tmpdir(), 'memarch-accept-rumor-'));
    clean.push(() => rmSync(dir, { recursive: true, force: true }));
    const network = graphSession({
      state: t.state,
      manifest: t.manifest,
      viewerId: t.ids[0]!,
      mediaName: t.names.get(t.ids[0]!)!,
      events,
      wake,
      projection: buildAuthorizedFactProjection(t.state, t.manifest, t.ids[0]!),
      directory: dir,
    });
    const sourceNode = network.graph.data.nodes.find((node) => node.sourceKind === 'episode');
    expect(sourceNode).toBeDefined();
    const sourceEdges = network.graph.data.edges.filter((edge) => edge.from === sourceNode?.id);
    expect(sourceEdges.length).toBeGreaterThan(0);
    expect(sourceEdges.every((edge) => edge.nature === 'hearsay')).toBe(true);
    expect(
      network.graph.data.edges.some(
        (edge) => edge.nature === 'world-fact' && edge.sourceKey.sourceId === 'E1',
      ),
    ).toBe(false);
    expect(network.graph.data.nodes.some((node) => node.type === 'authorized-fact')).toBe(false);

    const recalled = parseRecall(network.session.recall({ query: '辞了工', limit: 10 }).content);
    expect(recalled.items).toHaveLength(1);
    expect(recalled.items[0]).toMatchObject({
      nature: 'hearsay',
      provenance: 'hearsay',
      lookupBasis: { kind: 'source-fragment' },
    });
    expect(String(recalled.items[0]?.text)).toContain('听说丙辞了工');
    expect(JSON.stringify(recalled)).not.toContain('"nature":"world-fact"');
  });

  test('private secrets never alter a bystander brief, graph or candidates; recipients see them', () => {
    const t = baseTown(4);
    const speaker = t.ids[1]!;
    const recipient = t.ids[2]!;
    const bystander = t.ids[3]!;
    const now = 10 * DAY;
    const base = atTime(t.state, now);
    const secret = '私信里的秘密金额三百元';
    const withMessage = atTime(
      asState({
        ...base,
        information: {
          ...base.information,
          messages: {
            'msg-secret': {
              id: 'msg-secret',
              senderId: speaker,
              recipientId: recipient,
              content: secret,
              sentAt: 100,
            },
          },
        },
      }),
      now,
    );
    const bystanderProjectionA = buildAuthorizedFactProjection(base, t.manifest, bystander);
    const bystanderProjectionB = buildAuthorizedFactProjection(withMessage, t.manifest, bystander);
    expect(JSON.stringify(bystanderProjectionB)).toBe(JSON.stringify(bystanderProjectionA));
    const bystanderBriefA = JSON.stringify(
      buildOpenResidentContext(base, t.manifest, bystander, {} as never, undefined, 40),
    );
    const bystanderBriefB = JSON.stringify(
      buildOpenResidentContext(withMessage, t.manifest, bystander, {} as never, undefined, 40),
    );
    expect(bystanderBriefB).toBe(bystanderBriefA);
    expect(bystanderBriefB).not.toContain(secret);

    const wake = snapshot(t.manifest, bystander, {
      simTime: now,
      worldCommitSequence: base.revision,
      privateSequence: 0,
      wakeId: 'wake-bystander',
    });
    const dirA = mkdtempSync(join(tmpdir(), 'memarch-accept-bystander-a-'));
    const dirB = mkdtempSync(join(tmpdir(), 'memarch-accept-bystander-b-'));
    clean.push(() => rmSync(dirA, { recursive: true, force: true }));
    clean.push(() => rmSync(dirB, { recursive: true, force: true }));
    const graphA = buildExperienceGraph({
      snapshot: wake,
      events: [],
      authorizedFacts: bystanderProjectionA,
      roster: t.names,
    });
    const graphB = buildExperienceGraph({
      snapshot: wake,
      events: [],
      authorizedFacts: bystanderProjectionB,
      roster: t.names,
    });
    expect(graphB.data).toEqual(graphA.data);
    const sessionA = createResidentMemorySession({
      directory: dirA,
      context: wakeContext(bystander, t.manifest.simulationId, now, t.names.get(bystander)),
      memory: projectWorkingMemory([]),
      turnId: wake.wakeId ?? 'wake-p1-accept',
      experienceGraph: true,
      memoryGraph: graphA,
      wakeSnapshot: wake,
    });
    const sessionB = createResidentMemorySession({
      directory: dirB,
      context: wakeContext(bystander, t.manifest.simulationId, now, t.names.get(bystander)),
      memory: projectWorkingMemory([]),
      turnId: wake.wakeId ?? 'wake-p1-accept',
      experienceGraph: true,
      memoryGraph: graphB,
      wakeSnapshot: wake,
    });
    expect(sessionB.recall({}).content).toBe(sessionA.recall({}).content);
    expect(sessionB.recall({ query: '秘密' }).content).toBe(
      sessionA.recall({ query: '秘密' }).content,
    );
    expect(sessionB.recall({ query: '秘密' }).content).not.toContain(secret);
    expect(
      JSON.stringify(
        queryNecessaryFacts({
          state: withMessage,
          manifest: t.manifest,
          viewerId: bystander,
          decisionType: '普通醒来',
        }),
      ),
    ).toBe(
      JSON.stringify(
        queryNecessaryFacts({
          state: base,
          manifest: t.manifest,
          viewerId: bystander,
          decisionType: '普通醒来',
        }),
      ),
    );

    const recipientProjection = buildAuthorizedFactProjection(withMessage, t.manifest, recipient);
    expect(JSON.stringify(recipientProjection)).toContain(secret);
    const recipientWake = snapshot(t.manifest, recipient, {
      simTime: now,
      worldCommitSequence: base.revision,
      privateSequence: 0,
      wakeId: 'wake-recipient',
    });
    const dirR = mkdtempSync(join(tmpdir(), 'memarch-accept-recipient-'));
    clean.push(() => rmSync(dirR, { recursive: true, force: true }));
    const recipientNetwork = graphSession({
      state: withMessage,
      manifest: t.manifest,
      viewerId: recipient,
      mediaName: t.names.get(recipient)!,
      events: [],
      wake: recipientWake,
      projection: recipientProjection,
      directory: dirR,
    });
    const recipientRecall = parseRecall(recipientNetwork.session.recall({ query: '秘密' }).content);
    expect(recipientRecall.items.some((item) => String(item.summary).includes(secret))).toBe(true);

    // A whisper's bystander may know two people talked, but never the whisper text.
    const whisperSecret = '耳语里的秘密存了五百元';
    const withWhisper = atTime(
      asState({
        ...base,
        inPerson: {
          version: 'resident-in-person-v1',
          statements: {
            'whisper-1': {
              id: 'whisper-1',
              speakerId: speaker,
              recipientIds: [recipient],
              locationId: 'home',
              at: 120,
              chars: 14,
              content: whisperSecret,
              whisper: true,
              overheardBy: [bystander],
            },
          },
        },
      }),
      now,
    );
    const whisperBystanderProjection = buildAuthorizedFactProjection(
      withWhisper,
      t.manifest,
      bystander,
    );
    expect(JSON.stringify(whisperBystanderProjection)).not.toContain(whisperSecret);
    const whisperFact = whisperBystanderProjection.facts.find(
      (fact) => fact.source.recordId === 'whisper-1',
    );
    expect(whisperFact?.role).toBe('bystander');
    expect(whisperFact?.originalText).toBeUndefined();
    const whisperBystanderContext = JSON.stringify(
      buildOpenResidentContext(withWhisper, t.manifest, bystander, {} as never, undefined, 40),
    );
    expect(whisperBystanderContext).not.toContain(whisperSecret);
    const whisperRecipientProjection = buildAuthorizedFactProjection(
      withWhisper,
      t.manifest,
      recipient,
    );
    expect(JSON.stringify(whisperRecipientProjection)).toContain(whisperSecret);
  });

  test('deleting/forging diagnostics and audience files never changes split planning output', () => {
    const now = 190 * DAY;
    const dir = mkdtempSync(join(tmpdir(), 'memarch-accept-diag-'));
    const cleanDir = mkdtempSync(join(tmpdir(), 'memarch-accept-diag-clean-'));
    clean.push(() => rmSync(dir, { recursive: true, force: true }));
    clean.push(() => rmSync(cleanDir, { recursive: true, force: true }));
    const shop = { id: 'bai-lu', name: '白鹿咖啡馆' };
    const memoryEvents: MemoryEvent[] = [
      episode(1, {
        at: 9 * DAY,
        atLabel: 'Day 9 · 15:00',
        text: '冬天圣诞节下雪，走路去白鹿咖啡馆，第一次喝黄油拿铁，和小雪一起。',
        people: ['r2'],
        places: ['bai-lu'],
        occurredAt: 9 * DAY,
        learnedAt: 9 * DAY,
        provenance: 'witnessed',
      }),
    ];
    const memory = projectWorkingMemory(memoryEvents);
    const context = {
      identity: { id: 'r1', displayName: '李四', background: '' },
      simulationTime: now,
      clock: { now: 'Day 190 · 15:00', nowMs: now, dayLengthMs: DAY },
      standing: {
        version: 'resident-standing-v1',
        name: '李四',
        place: shop,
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
      associativeRecall: {
        version: 'resident-associative-recall-v1',
        variant: 'facts',
        seed: 'town-seed',
        experienceGraph: true as const,
        scene: {
          at: now,
          place: shop,
          people: ['r2'],
          season: '冬',
          festival: '春节',
          weather: 'snowy',
          activity: 'walking',
          attention: {
            activityStage: 'walking',
            items: [{ kind: 'here', text: '所在地：白鹿咖啡馆' }],
          },
          goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
        },
        goodsCatalog: [{ name: '黄油拿铁', category: 'food', subcategory: 'meal' }],
        encounters: [],
      },
    };
    const first = planAssociativeRecallForWake({
      context,
      memory,
      actorId: 'r1',
      turnId: 'turn-split-1',
      directory: dir,
    });
    expect(first?.state).toBeDefined();
    const forged = { ...first!.trace, depth: 'L0', sceneSignature: 'forged-scene' };
    writeFileSync(join(dir, 'associative-trace.jsonl'), `${JSON.stringify(forged)}\n`);
    // Observer/audience artifacts in the resident directory are not resident state either.
    writeFileSync(join(dir, 'perspectives.json'), JSON.stringify({ audience: 'researcher' }));
    writeFileSync(join(dir, 'observation.json'), JSON.stringify({ forged: true }));
    const priorState = first!.state!;
    const next = planAssociativeRecallForWake({
      context,
      memory,
      actorId: 'r1',
      turnId: 'turn-split-2',
      directory: dir,
      priorState,
    });
    const nextAudienceChanged = planAssociativeRecallForWake({
      context,
      memory,
      actorId: 'r1',
      turnId: 'turn-split-2',
      directory: cleanDir,
      priorState,
    });
    expect(next?.plan).toEqual(nextAudienceChanged?.plan);
    expect(next?.shown).toEqual(nextAudienceChanged?.shown);
    expect(next?.state).toEqual(nextAudienceChanged?.state);
    // The resident graph/recall/associative modules never import the read-side observation contexts.
    const sources = ['experienceGraph.ts', 'memorySession.ts', 'associativeRecall.ts']
      .map((file) => readFileSync(resolve(here, file), 'utf8'))
      .join('\n');
    expect(sources).not.toMatch(/from\s+['"][^'"]*(?:observation|observer|vitality)/u);
  });
});

describe('phase 1 §6 completion criteria: empty graph, unique graph fragment and raw-only decoy on all three read paths', () => {
  const DAY_MS = 86_400_000;
  const now = 190 * DAY_MS;
  const shop = { id: 'bai-lu', name: '白鹿咖啡馆' };
  const uniqueFragment = '星河独角兽暗号';
  const decoyFragment = '纸鸢旧日记诱饵';

  const sceneSlice = {
    version: 'resident-associative-recall-v1',
    variant: 'facts',
    seed: 'town-seed',
    experienceGraph: true as const,
    scene: {
      at: now,
      place: shop,
      people: ['r2'],
      season: '冬',
      festival: '春节',
      weather: 'snowy',
      activity: 'walking',
      goods: [{ product: '黄油拿铁', category: 'food', subcategory: 'meal', place: 'bai-lu' }],
    },
    goodsCatalog: [{ name: '黄油拿铁', category: 'food', subcategory: 'meal' }],
    encounters: [],
  };

  const readContext = (actorId: string, townId: string, extra: Record<string, unknown> = {}) => ({
    identity: { id: actorId, displayName: '李四', background: '' },
    townId,
    wakeReason: 'free-activity',
    toolSet: 'gen2',
    simulationTime: now,
    revision: 1,
    clock: { now: 'Day 190 · 15:00', nowMs: now, dayLengthMs: DAY_MS },
    stakes: {
      version: 'stakes-v1',
      lines: [
        { id: 'stake-necessary', relation: 'obligation', text: '必要事实：茶馆欠款明天到期' },
      ],
    },
    standing: {
      version: 'resident-standing-v1',
      name: '李四',
      place: shop,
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
    associativeRecall: sceneSlice,
    ...extra,
  });

  const uniqueEvents = (): MemoryEvent[] => [
    episode(1, {
      at: 9 * DAY_MS,
      occurredAt: 9 * DAY_MS,
      learnedAt: 9 * DAY_MS,
      text: `在白鹿咖啡馆和小雪喝黄油拿铁，记下${uniqueFragment}。`,
      people: ['r2'],
      names: { r2: '小雪' },
      places: ['bai-lu'],
      provenance: 'witnessed',
    }),
  ];

  const decoyMemory = () =>
    projectWorkingMemory([
      episode(7, {
        at: now,
        occurredAt: now,
        learnedAt: now,
        text: `只存在于旧日记全文里的${decoyFragment}，白鹿咖啡馆。`,
        people: ['r2'],
        names: { r2: '小雪' },
        places: ['bai-lu'],
        provenance: 'witnessed',
      }),
      jot(7, {
        at: now,
        atLabel: 'Day 190 · 15:00',
        text: `随手记里的${decoyFragment}`,
      }),
    ]);

  const wakeOf = (manifest: OpenSocietyManifest, viewer: string, wakeId: string) =>
    snapshot(manifest, viewer, {
      simTime: now,
      worldCommitSequence: 0,
      privateSequence: 100,
      wakeId,
    });

  test('scene path: empty graph surfaces no optional memory; unique graph fragment shows; raw-only decoy never shows; necessary facts stay', () => {
    const t = baseTown(2);
    const viewer = t.ids[0]!;
    const context = readContext(viewer, t.manifest.simulationId);
    const wake = wakeOf(t.manifest, viewer, 'wake-scene');
    const decoy = decoyMemory();
    const directory = mkdtempSync(join(tmpdir(), 'memarch-accept-scene-'));
    clean.push(() => rmSync(directory, { recursive: true, force: true }));

    const emptyGraph = buildExperienceGraph({ snapshot: wake, events: [] });
    const emptyStructured = buildStructuredDossierMemory({
      graph: emptyGraph,
      snapshot: wake,
      context,
      now,
    });
    expect(emptyStructured.candidates).toEqual([]);
    const emptyText = layoutResidentBrief({
      context,
      mode: 'opening',
      structured: emptyStructured,
    });
    expect(emptyText.text).not.toContain(uniqueFragment);
    expect(emptyText.text).not.toContain(decoyFragment);
    // Necessary town facts are unchanged by an empty graph.
    expect(emptyText.text).toContain('必要事实：茶馆欠款明天到期');
    // The four-column layout takes no raw diary at all: its input has no memory/todayJots slot,
    // so a poisoned diary cannot reach it (checked on the source below).

    const graph = buildExperienceGraph({
      snapshot: wake,
      events: uniqueEvents(),
      roster: t.names,
    });
    const structured = buildStructuredDossierMemory({
      graph,
      snapshot: wake,
      context,
      now,
    });
    expect(structured.scene.length).toBeGreaterThan(0);
    const uniqueText = layoutResidentBrief({ context, mode: 'opening', structured });
    expect(uniqueText.text).toContain(uniqueFragment);
    expect(uniqueText.text).not.toContain(decoyFragment);
    expect(uniqueText.text).toContain('必要事实：茶馆欠款明天到期');

    // Legacy raw path still reads the old WorkingMemory when no structured result is given.
    const legacyRaw = renderDossier(context, 2_600, {
      memory: decoy,
      todayJots: [`旧随手记${decoyFragment}`],
    });
    expect(legacyRaw.text).not.toContain(uniqueFragment);
  });

  test('voluntary path: empty graph recalls nothing; unique graph fragment is retrievable; raw-only decoy never surfaces; detail needs an authorised ref', () => {
    const t = baseTown(2);
    const viewer = t.ids[0]!;
    const context = readContext(viewer, t.manifest.simulationId);
    const wake = wakeOf(t.manifest, viewer, 'wake-voluntary');
    const decoy = decoyMemory();
    const directory = mkdtempSync(join(tmpdir(), 'memarch-accept-voluntary-'));
    clean.push(() => rmSync(directory, { recursive: true, force: true }));

    const emptyGraph = buildExperienceGraph({ snapshot: wake, events: [] });
    const emptySession = createResidentMemorySession({
      directory,
      context,
      memory: decoy,
      turnId: wake.wakeId ?? 'wake-voluntary',
      experienceGraph: true,
      memoryGraph: emptyGraph,
      wakeSnapshot: wake,
    });
    const emptyAll = parseRecall(emptySession.recall({ limit: 10 }).content);
    expect(emptyAll.items).toEqual([]);
    expect(parseRecall(emptySession.recall({ query: uniqueFragment }).content).items).toEqual([]);
    expect(emptySession.recall({ query: decoyFragment }).content).not.toContain(decoyFragment);

    const graph = buildExperienceGraph({
      snapshot: wake,
      events: uniqueEvents(),
      roster: t.names,
    });
    const session = createResidentMemorySession({
      directory,
      context,
      memory: decoy,
      turnId: wake.wakeId ?? 'wake-voluntary',
      experienceGraph: true,
      memoryGraph: graph,
      wakeSnapshot: wake,
    });
    const unique = parseRecall(session.recall({ query: uniqueFragment, limit: 10 }).content);
    expect(unique.items.some((item) => String(item.summary).includes(uniqueFragment))).toBe(true);
    expect(session.recall({ query: decoyFragment }).content).not.toContain(decoyFragment);
    // The graph episode points at E1; the raw diary only has E7, so no full text is pulled.
    const item = unique.items.find((entry) => String(entry.summary).includes(uniqueFragment));
    expect(item?.detailAccess).toBe('summary-only');
    expect(item?.originalText).toBeUndefined();

    // Authorised fact original text is released only through the detail lookup for its ref.
    const factSummary = '约定摘要金盏花';
    const factOriginal = '约定原文月桂叶，只有获授权才能展开。';
    const factGraph = buildExperienceGraph({
      snapshot: wake,
      authorizedFacts: {
        version: 'authorized-fact-projection-v1',
        viewerId: viewer,
        commitSequence: wake.worldCommitSequence,
        simTime: now,
        facts: [
          {
            factId: 'fact-a1',
            viewerId: viewer,
            peerId: 'r2',
            peerName: '小雪',
            participantIds: [viewer, 'r2'],
            role: 'counterparty',
            source: {
              channel: 'agreement',
              recordKind: 'agreement',
              recordId: 'a1',
              originalRef: 'agreement:a1',
            },
            originalRef: 'agreement:a1',
            occurredAt: 9 * DAY_MS,
            learnedAt: 9 * DAY_MS,
            summary: factSummary,
            originalText: factOriginal,
          },
        ],
      },
    });
    const noLookup = createResidentMemorySession({
      directory,
      context,
      memory: decoy,
      turnId: wake.wakeId ?? 'wake-voluntary',
      experienceGraph: true,
      memoryGraph: factGraph,
      wakeSnapshot: wake,
    });
    const summaryOnly = parseRecall(noLookup.recall({ query: factSummary }).content);
    expect(summaryOnly.items).toHaveLength(1);
    expect(summaryOnly.items[0]).toMatchObject({
      detailAccess: 'summary-only',
      text: factSummary,
    });
    expect(summaryOnly.items[0]?.originalText).toBeUndefined();
    expect(noLookup.recall({ query: factSummary }).content).not.toContain(factOriginal);

    const withLookup = createResidentMemorySession({
      directory,
      context,
      memory: decoy,
      turnId: wake.wakeId ?? 'wake-voluntary',
      experienceGraph: true,
      memoryGraph: factGraph,
      wakeSnapshot: wake,
      recallDetailLookup: ({ lookupBasis }) =>
        lookupBasis.kind === 'authorized-fact-detail' && lookupBasis.originalRef === 'agreement:a1'
          ? { access: 'full', originalText: factOriginal }
          : undefined,
    });
    const full = parseRecall(withLookup.recall({ query: factSummary }).content);
    expect(full.items[0]).toMatchObject({
      detailAccess: 'full',
      originalText: factOriginal,
      text: factOriginal,
    });
  });

  test('spontaneous path: empty graph flashes nothing; unique graph fragment shows in wake; raw-only decoy never shows; necessary facts stay', () => {
    const t = baseTown(2);
    const viewer = t.ids[0]!;
    const context = readContext(viewer, t.manifest.simulationId);
    const wake = wakeOf(t.manifest, viewer, 'wake-spontaneous');
    const decoy = decoyMemory();
    const directory = mkdtempSync(join(tmpdir(), 'memarch-accept-spontaneous-'));
    const cleanDirectory = mkdtempSync(join(tmpdir(), 'memarch-accept-spontaneous-clean-'));
    clean.push(() => rmSync(directory, { recursive: true, force: true }));
    clean.push(() => rmSync(cleanDirectory, { recursive: true, force: true }));

    const emptyGraph = buildExperienceGraph({ snapshot: wake, events: [] });
    const emptyRecall = planAssociativeRecallForWake({
      context,
      memory: decoy,
      actorId: viewer,
      turnId: 'turn-empty',
      directory,
      memoryGraph: emptyGraph,
      wakeSnapshot: wake,
    });
    expect(emptyRecall).toBeDefined();
    expect(emptyRecall?.shown).toBeUndefined();
    expect(JSON.stringify(emptyRecall?.trace)).not.toContain(decoyFragment);
    const emptyWake = renderWake(withAssociativeShown(context, emptyRecall), 3_600);
    expect(emptyWake.text).not.toContain(decoyFragment);
    expect(emptyWake.text).not.toContain(uniqueFragment);

    const graph = buildExperienceGraph({
      snapshot: wake,
      events: uniqueEvents(),
      roster: t.names,
    });
    const recall = planAssociativeRecallForWake({
      context,
      memory: decoy,
      actorId: viewer,
      turnId: 'turn-unique',
      directory,
      memoryGraph: graph,
      wakeSnapshot: wake,
    });
    expect(recall?.shown).toBeDefined();
    expect(recall?.shown).toContain(uniqueFragment);
    expect(recall?.shown).not.toContain(decoyFragment);
    const wakeText = renderWake(withAssociativeShown(context, recall), 3_600);
    expect(wakeText.text).toContain(uniqueFragment);
    expect(wakeText.text).not.toContain(decoyFragment);
    const cleanRecall = planAssociativeRecallForWake({
      context,
      memory: decoy,
      actorId: viewer,
      turnId: 'turn-unique',
      directory: cleanDirectory,
      memoryGraph: graph,
      wakeSnapshot: wake,
    });
    expect(cleanRecall?.shown).toEqual(recall?.shown);
    expect(cleanRecall?.plan).toEqual(recall?.plan);

    // Scene rendering still carries the necessary town fact when the graph is empty/injected.
    const structured = buildStructuredDossierMemory({
      graph: emptyGraph,
      snapshot: wake,
      context,
      now,
    });
    const dossier = layoutResidentBrief({ context, mode: 'wake', structured });
    expect(dossier.text).toContain('必要事实：茶馆欠款明天到期');
    expect(dossier.text).not.toContain(decoyFragment);
  });

  test('the structured renderer and scene builder never reach raw diary collections', () => {
    const briefSource = readFileSync(resolve(here, '../brainInput/residentBrief.ts'), 'utf8');
    expect(briefSource).not.toMatch(/\bWorkingMemory\b/u);
    expect(briefSource).not.toMatch(/from\s+['"]\.\.\/memory\/workingMemory['"]/u);
    expect(briefSource).not.toMatch(/\.(?:episodes|jots|consolidations|todayJots)\b/u);
    const sceneSource = readFileSync(resolve(here, 'structuredScene.ts'), 'utf8');
    expect(sceneSource).not.toMatch(/from\s+['"]\.\/workingMemory['"]/u);
    expect(sceneSource).not.toMatch(/\.(?:episodes|jots|consolidations|checkpoint)\b/u);
  });
});
