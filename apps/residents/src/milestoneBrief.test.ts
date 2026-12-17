import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { WorldEvent } from '@aivilization/world';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  type OpenSocietyManifest,
} from '@aivilization/worker';
import { listingDigest, townFileDigests } from './counterfactualFork';
import {
  buildMilestoneBrief,
  renderMilestoneBriefJson,
  renderMilestoneBriefMarkdown,
} from './milestoneBrief';

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.reverse()) rmSync(dir, { recursive: true, force: true });
  cleanup.length = 0;
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), `milestone-brief-${prefix}`));
  cleanup.push(dir);
  return dir;
};

function makeTown(prefix: string, seed: string, count = 3): { root: string; actorId: string } {
  const root = tempDir(prefix);
  const manifest = createOpenSocietyManifest({ count, seed });
  const actorId = manifest.residents[0]!.id;
  const runtime = new OpenSocietyRuntime(root, manifest);
  const at = runtime.state.world.clock.now;
  runtime.journal.commit({
    actorId,
    requestId: 'fixture-1',
    fingerprint: 'fixture-1',
    capability: 'test.commit',
    result: { ok: true, data: {}, revision: runtime.state.revision, simulationTime: at },
    effects: {},
  });
  runtime.close();
  const agentDir = join(root, 'agent', actorId);
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(agentDir, 'turn-test-1.json'),
    JSON.stringify({
      turnId: 'test-1',
      actorId,
      status: 'completed',
      end: 'step-limit',
      steps: [{}, {}],
      messages: [
        {
          role: 'user',
          content: [
            '【此刻的你】',
            `时间：Day 1 · 00:00（simulationTime ${at}）；地点：测试镇`,
            '【此处可做】（此刻的菜单，句柄直接 do，不必先 look）',
            '[m1] 摆临时摊位，卖点东西',
            '【见到某人】',
            '李四（fixture-person）；镇上；见过1次',
          ].join('\n'),
        },
        {
          role: 'tool',
          capability: 'memory.recall',
          tool: 'recall',
          ok: true,
          arguments: {},
          output: {},
        },
        {
          role: 'tool',
          capability: 'memory.remember',
          tool: 'remember',
          ok: true,
          arguments: {},
          output: {},
        },
      ],
    }),
  );
  writeFileSync(
    join(agentDir, 'memory.jsonl'),
    [
      {
        type: 'episode',
        seq: 1,
        turnId: 'test-1',
        at,
        end: 'step-limit',
        text: '第一次醒来，先记住镇上的人。',
        acts: [],
        people: ['fixture-person'],
        sources: [],
        tier: 'continuing',
        provenance: 'first-hand',
      },
      {
        type: 'jot',
        seq: 1,
        turnId: 'test-1',
        at,
        text: '明天去集市看看。',
        turningPoint: true,
        provenance: 'first-hand',
      },
      {
        type: 'consolidation',
        turnId: 'test-1',
        at,
        through: 1,
        throughJot: 1,
        raw: '{}',
        requestSha256: 'x',
        model: 'test',
        promptVersion: 'v2',
        unknownRefs: [],
        accepted: true,
        blocks: {
          self: '我是刚醒来的居民。',
          people: [{ id: 'fixture-person', name: '李四', text: '见过一次。' }],
          doors: ['集市可以摆摊'],
          worries: ['明天去集市'],
        },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join('\n') + '\n',
  );
  return { root, actorId };
}

describe('milestone-brief', () => {
  test('single-town generation is deterministic, read-only and reports all four sections', () => {
    const { root, actorId } = makeTown('single-', 'single');
    const before = listingDigest(townFileDigests(root));
    const first = buildMilestoneBrief({ root });
    const second = buildMilestoneBrief({ root });
    expect(renderMilestoneBriefJson(first)).toBe(renderMilestoneBriefJson(second));
    expect(renderMilestoneBriefMarkdown(first)).toBe(renderMilestoneBriefMarkdown(second));
    expect(listingDigest(townFileDigests(root))).toBe(before);
    expect(first.readOnly).toBe(true);
    expect(first.writeBack).toBe(false);
    expect(first.current.source.unchanged).toBe(true);
    expect(first.current.sectionA.wakes.guardrailHits).toBe(1);
    expect(first.current.sectionA.memory.v2Available).toBe(true);
    expect(first.current.sectionA.memory.recallOk).toBe(1);
    expect(first.current.sectionA.memory.consolidationsAccepted).toBe(1);
    expect(first.current.sectionA.social.gatheringsOpened).toBe(0);
    const stall = first.current.sectionB.rows.find((row) => row.id === 'stall');
    expect(stall?.seen.menuLines).toBe(1);
    expect(stall?.seen.turns).toBe(1);
    expect(first.current.sectionC.residents.some((d) => d.residentId === actorId)).toBe(true);
    expect(first.current.sectionC.residents[0]?.memory.latestConsolidation).not.toBeNull();
    expect(first.current.sectionD.version).toBe('diversity-report-v1');
    expect(first.current.sectionD.requestedDays).toBeGreaterThan(0);
    expect(Array.isArray(first.current.sectionD.daily)).toBe(true);
    const markdown = renderMilestoneBriefMarkdown(first);
    expect(markdown).toContain('## A. 镇核心变化');
    expect(markdown).toContain('## B. 机会漏斗');
    expect(markdown).toContain('## C. 两个真实居民轨迹档案');
    expect(markdown).toContain('## D. 多样性与趋同');
    expect(markdown).toContain('只读');
  });

  test('compare-root renders baseline and current side by side without touching either archive', () => {
    const baseline = makeTown('baseline-', 'baseline', 2);
    const current = makeTown('current-', 'current', 3);
    const baselineBefore = listingDigest(townFileDigests(baseline.root));
    const currentBefore = listingDigest(townFileDigests(current.root));
    const result = buildMilestoneBrief({ root: current.root, compareRoot: baseline.root });
    expect(result.mode).toBe('compare');
    expect(result.baseline?.sectionA.population.total).toBe(2);
    expect(result.current.sectionA.population.total).toBe(3);
    expect(listingDigest(townFileDigests(baseline.root))).toBe(baselineBefore);
    expect(listingDigest(townFileDigests(current.root))).toBe(currentBefore);
    const markdown = renderMilestoneBriefMarkdown(result);
    expect(markdown).toContain('基线（compare-root）');
    expect(markdown).toContain('当前（root）');
    expect(markdown).toContain('| 指标 | 基线（compare-root） | 当前（root） |');
  });

  test('old archive without resident-memory-v2 stays readable and does not fabricate v2 memory', () => {
    const { root, actorId } = makeTown('old-memory-', 'old-memory', 2);
    const agentDir = join(root, 'agent', actorId);
    writeFileSync(
      join(agentDir, 'memory.jsonl'),
      `${JSON.stringify({
        type: 'episode',
        seq: 1,
        turnId: 'legacy-1',
        at: 0,
        end: 'reply',
        text: '旧版连续性记忆。',
        acts: [],
        people: [],
        sources: [],
        tier: 'continuing',
      })}\n`,
    );
    const result = buildMilestoneBrief({ root, residents: [actorId] });
    const dossier = result.current.sectionC.residents[0]!;
    expect(result.current.sectionA.memory.v2Available).toBe(false);
    expect(result.current.sectionA.memory.jots).toBe(0);
    expect(result.current.sectionA.memory.consolidationsTotal).toBe(0);
    expect(dossier.memory.logPresent).toBe(true);
    expect(dossier.memory.v2Available).toBe(false);
    expect(dossier.memory.jots).toEqual([]);
    expect(dossier.memory.latestConsolidation).toBeNull();
    expect(dossier.memory.note).toContain('旧版');
    expect(renderMilestoneBriefMarkdown(result)).toContain('v2 可用 否');
  });

  test('explicit residents override automatic selection and unknown ids fail', () => {
    const { root, actorId } = makeTown('explicit-', 'explicit', 3);
    const result = buildMilestoneBrief({ root, residents: [actorId] });
    expect(result.current.sectionC.residents).toHaveLength(1);
    expect(result.current.sectionC.residents[0]?.selection).toBe('explicit');
    expect(result.current.sectionC.residents[0]?.residentId).toBe(actorId);
    expect(() => buildMilestoneBrief({ root, residents: ['no-such-resident'] })).toThrow(
      'milestone-brief-unknown-resident:no-such-resident',
    );
  });

  test('seen counts place menus and look app data.menu together with a place/app breakdown', () => {
    const { root, actorId } = makeTown('app-seen-', 'app-seen', 3);
    const agentDir = join(root, 'agent', actorId);
    // A pure app turn without a user menu: the bank app menu arrives as JSON text in data.menu.
    writeFileSync(
      join(agentDir, 'turn-test-2.json'),
      JSON.stringify({
        turnId: 'test-2',
        actorId,
        status: 'completed',
        end: 'reply',
        steps: [{}],
        messages: [
          {
            role: 'tool',
            capability: 'affordances.look',
            tool: 'look',
            ok: true,
            arguments: { app: '银行' },
            output: JSON.stringify({
              ok: true,
              data: {
                app: '银行',
                menu: [
                  '[h1] 向镇银行借钱（写金额）',
                  '[h2] 向一个人借钱：to=对方 ID',
                  '[h3] 存钱到镇银行（写金额）',
                ],
              },
            }),
          },
        ],
      }),
    );
    // The same turn exposes a place menu and an app menu: lines add up, turns do not double count.
    writeFileSync(
      join(agentDir, 'turn-test-3.json'),
      JSON.stringify({
        turnId: 'test-3',
        actorId,
        status: 'completed',
        end: 'reply',
        steps: [{}],
        messages: [
          {
            role: 'user',
            content: [
              '【此刻的你】',
              '时间：Day 1',
              '【此处可做】',
              '[m1] 向镇银行借钱（写金额）',
            ].join('\n'),
          },
          {
            role: 'tool',
            capability: 'affordances.look',
            tool: 'look',
            ok: true,
            arguments: { app: '银行' },
            output: {
              ok: true,
              data: { app: '银行', menu: ['[h4] 向镇银行借钱（写金额）'] },
            },
          },
        ],
      }),
    );
    const result = buildMilestoneBrief({ root });
    const loan = result.current.sectionB.rows.find((row) => row.id === 'loan')!;
    expect(loan.seen.placeMenuLines).toBe(1);
    expect(loan.seen.placeTurns).toBe(1);
    expect(loan.seen.appMenuLines).toBe(3);
    expect(loan.seen.appTurns).toBe(2);
    expect(loan.seen.menuLines).toBe(4);
    expect(loan.seen.turns).toBe(2);
    expect(loan.seen.basis).toContain('place');
    expect(loan.seen.basis).toContain('app');
    expect(renderMilestoneBriefMarkdown(result)).toContain('place 1 行/1 turns + app 3 行/2 turns');
  });

  test('loan lists accepted private-loan agreements beside bank loans; leisure counts Gathering and participation events', () => {
    const root = tempDir('stats-events-');
    const base = createOpenSocietyManifest({ count: 3, seed: 'stats-events' });
    const manifest: OpenSocietyManifest = { ...base, enabledG2Features: ['agreements-v1'] };
    const actorId = manifest.residents[0]!.id;
    const guestId = manifest.residents[1]!.id;
    const runtime = new OpenSocietyRuntime(root, manifest);
    const at = runtime.state.world.clock.now;
    const openGathering = {
      version: 'gathering-v1' as const,
      gatheringId: 'g-open',
      hostId: actorId,
      title: '饭后散步',
      placeId: 'county-school',
      startsAt: at,
      endsAt: at + 7_200_000,
      visibility: 'public' as const,
      maxParticipants: 4,
      attendees: [],
      status: 'scheduled' as const,
      openedAt: at,
    };
    const playedGathering = {
      version: 'gathering-v1' as const,
      gatheringId: 'g-play',
      hostId: actorId,
      title: '牌局',
      placeId: 'county-teahouse',
      startsAt: at,
      endsAt: at + 7_200_000,
      visibility: 'public' as const,
      maxParticipants: 4,
      attendees: [
        { residentId: actorId, joinedAt: at },
        { residentId: guestId, joinedAt: at },
      ],
      status: 'settled' as const,
      openedAt: at,
      game: {
        version: 'cards-chance-skill-v1' as const,
        stakeCents: 500,
        minPlayers: 2,
        maxPlayers: 4,
        skillEdge: 0.1,
        practiceHoursPerGame: 1,
      },
      result: {
        version: 'cards-chance-skill-v1' as const,
        playedAt: at + 7_200_000,
        winnerId: actorId,
        stakeCents: 500,
        players: [
          { residentId: actorId, score: 10, skillHoursBefore: 0, deltaCents: 500 },
          { residentId: guestId, score: 2, skillHoursBefore: 0, deltaCents: -500 },
        ],
      },
    };
    const worldEvents = [
      {
        type: 'GatheringOpened',
        id: 'ev-open',
        sequence: 1,
        occurredAt: at,
        payload: { gathering: openGathering },
      },
      {
        type: 'GatheringJoined',
        id: 'ev-join',
        sequence: 2,
        occurredAt: at,
        payload: {
          gathering: {
            ...openGathering,
            attendees: [{ residentId: guestId, joinedAt: at }],
          },
        },
      },
      {
        type: 'AgentActivityTimeCommitted',
        id: 'ev-part',
        sequence: 3,
        occurredAt: at,
        payload: {
          agentId: guestId,
          activity: 'participation',
          commandType: 'ResidentParticipate',
          policyVersion: 'exclusive-agent-activity-time-v2',
          settlementTiming: 'effects-at-completion',
          startedAt: at,
          durationSeconds: 7200,
          availableAt: at + 7_200_000,
        },
      },
      {
        type: 'GatheringPlayed',
        id: 'ev-play',
        sequence: 4,
        occurredAt: at + 7_200_000,
        payload: { gathering: playedGathering },
      },
    ] as unknown as WorldEvent[];
    runtime.journal.commit({
      actorId,
      requestId: 'stats-events-1',
      fingerprint: 'stats-events-1',
      capability: 'test.stats',
      result: { ok: true, data: {}, revision: runtime.state.revision, simulationTime: at },
      effects: {
        agreementEvents: [
          {
            type: 'AgreementChanged',
            change: 'accepted',
            agreement: {
              id: 'A35',
              proposerId: guestId,
              counterpartyId: actorId,
              text: '个人借款 5000 元，30 天后还',
              legs: [
                { kind: 'pay', from: guestId, to: actorId, amountCents: 500000 },
                {
                  kind: 'pay',
                  from: actorId,
                  to: guestId,
                  amountCents: 500000,
                  due: at + 30 * 86_400_000,
                },
              ],
              status: 'accepted',
              proposedAt: at,
              expiresAt: at + 3_600_000,
              decidedAt: at,
            },
          },
        ],
        worldEvents,
      },
    });
    runtime.close();
    const result = buildMilestoneBrief({ root });
    const loan = result.current.sectionB.rows.find((row) => row.id === 'loan')!;
    expect(loan.breakdown.activeLoansInBank).toBe(0);
    expect(loan.breakdown.privateLoanAgreementsAccepted).toBe(1);
    const leisure = result.current.sectionB.rows.find((row) => row.id === 'leisure')!;
    expect(leisure.breakdown.gatheringsOpened).toBe(1);
    expect(leisure.breakdown.gatheringsJoined).toBe(1);
    expect(leisure.breakdown.participationActivityEvents).toBe(1);
    expect(leisure.breakdown.gatheringsPlayed).toBe(1);
    expect(leisure.breakdown.leisureGameHoursEntries).toBe(2);
    expect(leisure.successes).toBe(4);
    expect(leisure.attempts).toBe(4);
    expect(leisure.failures).toBe(0);
    expect(result.current.sectionA.social.gatheringsPlayed).toBe(1);
  });
});
