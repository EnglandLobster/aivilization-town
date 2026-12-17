import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { listingDigest, townFileDigests } from './counterfactualFork';
import {
  DEFAULT_DIVERSITY_DAYS,
  DIVERSITY_DISCLAIMER,
  DIVERSITY_REPORT_VERSION,
  exportDiversityReport,
} from './diversityReport';

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.reverse()) rmSync(dir, { recursive: true, force: true });
  cleanup.length = 0;
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), `diversity-report-${prefix}`));
  cleanup.push(dir);
  return dir;
};

const DAY_MS = 1000;
const FULL_DAY_MS = 86_400_000;
const WALL_CLOCK_STARTED_AT = '2026-12-17T12:00:00.000Z';
const ALICE_REPLY = '您好，今天市场粮食价格稳定，我打算先看看情况。';
const CAROL_REPLY = '谢谢，我先记录账目。';

type TraceOptions = {
  readonly turnId?: string;
  readonly wallClockStartedAt?: string;
  readonly topLevelSimulationTime?: number;
  readonly userSimulationTime?: number | null;
};

function writeTrace(
  root: string,
  actorId: string,
  file: string,
  simulationTime: number | null,
  content: string,
  options: TraceOptions = {},
) {
  const dir = join(root, 'agent', actorId);
  mkdirSync(dir, { recursive: true });
  const turnId = options.turnId ?? file.replace(/\.json$/u, '');
  const userSimulationTime =
    options.userSimulationTime === undefined ? simulationTime : options.userSimulationTime;
  const userContent =
    userSimulationTime === null
      ? 'dossier'
      : `【此刻的你】\n时间：Day ${Math.floor(userSimulationTime / DAY_MS) + 1} · 12:00（simulationTime ${userSimulationTime}）；地点：测试镇`;
  writeFileSync(
    join(dir, file),
    JSON.stringify({
      turnId,
      actorId,
      status: 'completed',
      end: 'reply',
      startedAt: options.wallClockStartedAt ?? WALL_CLOCK_STARTED_AT,
      ...(options.topLevelSimulationTime === undefined
        ? {}
        : { simulationTime: options.topLevelSimulationTime }),
      steps: [{}],
      messages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: userContent },
        { role: 'assistant', content },
      ],
    }),
  );
}

function fixtureTurn(id: string, actorId: string, startedAt: number) {
  return {
    id,
    actorId,
    startedAt,
    reason: 'fixture',
    calls: 0,
    status: 'completed',
    summary: '',
    nextWakeAt: startedAt + DAY_MS,
  };
}

function makeFixture(prefix: string) {
  const root = tempDir(prefix);
  writeFileSync(
    join(root, 'manifest.json'),
    JSON.stringify({
      residents: [{ id: 'alice' }, { id: 'bob' }, { id: 'carol' }],
      rhythm: { version: 'resident-natural-day-v1', dayLengthMs: DAY_MS },
    }),
  );
  const commits = [
    {
      schemaVersion: 'open-society-journal-v2',
      sequence: 1,
      actorId: 'alice',
      requestId: 'fixture-1',
      fingerprint: 'f1',
      at: 100,
      capability: 'fixture.day1',
      result: { ok: true, data: {}, revision: 0, simulationTime: 100 },
      previousHash: '',
      hash: 'h1',
      turns: [fixtureTurn('turn-alice-1', 'alice', 100)],
      worldEvents: [
        {
          type: 'ResidentCommerceCommitted',
          id: 'ev-1',
          occurredAt: 100,
          payload: {
            policyVersion: 'resident-commerce-v1',
            events: [
              {
                type: 'OfferChanged',
                offer: { id: 'o1', commodity: 'grain', unitPrice: 10, active: true },
              },
              {
                type: 'OfferChanged',
                offer: { id: 'o2', commodity: 'grain', unitPrice: 20, active: true },
              },
              {
                type: 'OfferChanged',
                offer: { id: 'o3', commodity: 'grain', unitPrice: 25, active: false },
              },
              {
                type: 'OfferChanged',
                offer: { id: 'o4', commodity: 'bread', unitPrice: 30, active: true },
              },
              {
                type: 'OrderChanged',
                order: {
                  id: 'order1',
                  buyerId: 'alice',
                  sellerId: 'bob',
                  total: 12,
                  status: 'paid',
                },
              },
              {
                type: 'OrderChanged',
                order: {
                  id: 'order1',
                  buyerId: 'alice',
                  sellerId: 'bob',
                  total: 12,
                  status: 'paid',
                },
              },
              {
                type: 'OrderChanged',
                order: {
                  id: 'order2',
                  buyerId: 'carol',
                  sellerId: 'bob',
                  total: 30,
                  status: 'completed',
                },
              },
              {
                type: 'PaymentReceiptRecorded',
                receipt: { id: 'r1', fromId: 'alice', toId: 'bob', amount: 5 },
              },
              {
                type: 'PaymentReceiptRecorded',
                receipt: { id: 'r2', fromId: 'carol', toId: 'bob', amount: 15 },
              },
              {
                type: 'PaymentReceiptRecorded',
                receipt: { id: 'r3', fromId: 'alice', toId: 'carol', amount: 5 },
              },
              {
                type: 'DepositChanged',
                deposit: {
                  id: 'dep1',
                  payerId: 'alice',
                  beneficiaryId: 'bob',
                  amount: 4,
                  status: 'held',
                },
              },
            ],
          },
        },
        {
          type: 'CommodityConsumed',
          id: 'ev-2',
          occurredAt: 100,
          payload: { agentId: 'alice', quantity: 3 },
        },
        {
          type: 'DepositMade',
          id: 'ev-3',
          occurredAt: 100,
          payload: { agentId: 'carol', amount: 10 },
        },
        {
          type: 'WithdrawalMade',
          id: 'ev-4',
          occurredAt: 100,
          payload: { agentId: 'carol', amount: 4 },
        },
        {
          type: 'AgentActivityTimeCommitted',
          id: 'ev-5',
          occurredAt: 100,
          payload: { agentId: 'alice', activity: 'labor', durationSeconds: 60 },
        },
        {
          type: 'AgentActivityTimeCommitted',
          id: 'ev-6',
          occurredAt: 100,
          payload: { agentId: 'bob', activity: 'trade', durationSeconds: 30 },
        },
        {
          type: 'JobAssigned',
          id: 'ev-7',
          occurredAt: 100,
          payload: { agentId: 'alice', occupationName: 'Farmer' },
        },
      ],
    },
    {
      schemaVersion: 'open-society-journal-v2',
      sequence: 2,
      actorId: 'alice',
      requestId: 'fixture-2',
      fingerprint: 'f2',
      at: 900,
      capability: 'fixture.day1-settle',
      result: { ok: true, data: {}, revision: 1, simulationTime: 900 },
      previousHash: 'h1',
      hash: 'h2',
      turns: [fixtureTurn('turn-bob-1', 'bob', 200), fixtureTurn('turn-carol-1', 'carol', 300)],
      worldEvents: [
        {
          type: 'ResidentCommerceCommitted',
          id: 'ev-8',
          occurredAt: 900,
          payload: {
            policyVersion: 'resident-commerce-v1',
            events: [
              {
                type: 'DepositChanged',
                deposit: {
                  id: 'dep1',
                  payerId: 'alice',
                  beneficiaryId: 'bob',
                  amount: 4,
                  status: 'settled',
                },
              },
            ],
          },
        },
      ],
    },
    {
      schemaVersion: 'open-society-journal-v2',
      sequence: 3,
      actorId: 'bob',
      requestId: 'fixture-3',
      fingerprint: 'f3',
      at: 1100,
      capability: 'fixture.day2',
      result: { ok: true, data: {}, revision: 2, simulationTime: 1100 },
      previousHash: 'h2',
      hash: 'h3',
      turns: [fixtureTurn('turn-bob-2', 'bob', 1100)],
      worldEvents: [
        {
          type: 'ResidentCommerceCommitted',
          id: 'ev-9',
          occurredAt: 1100,
          payload: {
            policyVersion: 'resident-commerce-v1',
            events: [
              {
                type: 'OfferChanged',
                offer: { id: 'o1', commodity: 'grain', unitPrice: 16, active: true },
              },
              {
                type: 'OfferChanged',
                offer: { id: 'o2', commodity: 'grain', unitPrice: 24, active: true },
              },
              {
                type: 'PaymentReceiptRecorded',
                receipt: { id: 'r4', fromId: 'bob', toId: 'alice', amount: 8 },
              },
            ],
          },
        },
        {
          type: 'AgentActivityTimeCommitted',
          id: 'ev-10',
          occurredAt: 1100,
          payload: { agentId: 'bob', activity: 'labor', durationSeconds: 20 },
        },
        {
          type: 'JobAssigned',
          id: 'ev-11',
          occurredAt: 1100,
          payload: { agentId: 'bob', occupationName: 'Cleaner' },
        },
      ],
    },
  ];
  writeFileSync(
    join(root, 'journal.jsonl'),
    `${commits.map((commit) => JSON.stringify(commit)).join('\n')}\n`,
  );
  writeTrace(root, 'alice', 'turn-alice-1.json', 100, ALICE_REPLY);
  writeTrace(root, 'bob', 'turn-bob-1.json', 200, ALICE_REPLY);
  writeTrace(root, 'carol', 'turn-carol-1.json', 300, CAROL_REPLY);
  writeTrace(root, 'bob', 'turn-bob-2.json', 1100, '没有。');
  return root;
}

function setReadOnly(root: string): () => void {
  const dirs: string[] = [];
  const files: string[] = [];
  const walk = (dir: string) => {
    dirs.push(dir);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  walk(root);
  for (const file of files) chmodSync(file, 0o444);
  for (const dir of [...dirs].reverse()) chmodSync(dir, 0o555);
  return () => {
    for (const dir of dirs) chmodSync(dir, 0o755);
    for (const file of files) chmodSync(file, 0o644);
  };
}

describe('diversity-report deterministic read-only statistics', () => {
  test('computes explicit preference variance and Echoing metrics from committed journal and traces without write-back', () => {
    const root = makeFixture('stats-');
    const beforeDigest = listingDigest(townFileDigests(root));
    const beforeEntries = readdirSync(root).sort();
    const restore = setReadOnly(root);
    try {
      const result = exportDiversityReport({ root, days: 7, now: () => 5000 });
      expect(result.version).toBe(DIVERSITY_REPORT_VERSION);
      expect(result.dayLengthMs).toBe(DAY_MS);
      expect(result.requestedDays).toBe(7);
      expect(result.fromDay).toBe(1);
      expect(result.toDay).toBe(2);
      expect(result.dataDays).toEqual([1, 2]);
      expect(result.daily).toHaveLength(2);
      expect(result.sourceUnchanged).toBe(true);
      expect(result.sourceDigestBefore).toBe(beforeDigest);
      expect(result.sourceDigestAfter).toBe(beforeDigest);
      expect(result.readOnly).toBe(true);
      expect(result.writeBack).toBe(false);
      expect(result.disclaimer).toBe(DIVERSITY_DISCLAIMER);
      expect(result.reportMarkdown).toContain(DIVERSITY_DISCLAIMER);
      expect(result.reportMarkdown).toContain('第 1 天');
      expect(result.reportMarkdown).toContain('第 2 天');
      expect(result.reportMarkdown).toContain('Echoing');
      expect(result.reportMarkdown).toContain('纯只读');

      const day1 = result.daily[0]!;
      expect(day1.day).toBe(1);
      const cs = day1.consumptionSavings;
      expect(cs.orderSpendTotal).toBe(42);
      expect(cs.orderCount).toBe(2);
      expect(cs.paymentOutflowTotal).toBe(25);
      expect(cs.paymentInflowTotal).toBe(25);
      expect(cs.paymentCount).toBe(3);
      expect(cs.depositNetTotal).toBe(6);
      expect(cs.consumedQuantityTotal).toBe(3);
      expect(cs.consumptionByResident).toEqual([
        {
          residentId: 'alice',
          orderSpend: 12,
          paymentOutflow: 10,
          savingsNet: -4,
          consumedQuantity: 3,
        },
        { residentId: 'bob', orderSpend: 0, paymentOutflow: 0, savingsNet: 4, consumedQuantity: 0 },
        {
          residentId: 'carol',
          orderSpend: 30,
          paymentOutflow: 15,
          savingsNet: 6,
          consumedQuantity: 0,
        },
      ]);
      expect(cs.orderSpendDispersion.count).toBe(3);
      expect(cs.orderSpendDispersion.mean).toBeCloseTo(14, 10);
      expect(cs.orderSpendDispersion.variance).toBeCloseTo(152, 10);
      expect(cs.orderSpendDispersion.stddev).toBeCloseTo(Math.sqrt(152), 10);
      expect(cs.orderSpendDispersion.coefficientOfVariation).toBeCloseTo(Math.sqrt(152) / 14, 10);
      expect(cs.paymentOutflowDispersion.mean).toBeCloseTo(25 / 3, 10);
      expect(cs.paymentOutflowDispersion.variance).toBeCloseTo(350 / 9, 10);
      expect(cs.savingsNetDispersion.mean).toBeCloseTo(2, 10);
      expect(cs.savingsNetDispersion.variance).toBeCloseTo(56 / 3, 10);

      const pricing = day1.pricing;
      expect(pricing.offerChangedEvents).toBe(4);
      expect(pricing.activeOfferCount).toBe(3);
      expect(pricing.overallDispersion.mean).toBeCloseTo(20, 10);
      expect(pricing.overallDispersion.variance).toBeCloseTo(200 / 3, 10);
      expect(pricing.byCommodity.map((group) => group.commodity)).toEqual(['bread', 'grain']);
      const grain = pricing.byCommodity.find((group) => group.commodity === 'grain')!;
      expect(grain.offerCount).toBe(2);
      expect(grain.dispersion.mean).toBeCloseTo(15, 10);
      expect(grain.dispersion.variance).toBeCloseTo(25, 10);
      expect(grain.dispersion.coefficientOfVariation).toBeCloseTo(1 / 3, 10);
      const bread = pricing.byCommodity.find((group) => group.commodity === 'bread')!;
      expect(bread.offerCount).toBe(1);
      expect(bread.dispersion.variance).toBe(0);

      const cc = day1.counterpartyConcentration;
      expect(cc.interactionCount).toBe(5);
      expect(cc.directedPairs).toBe(3);
      expect(cc.residentsWithInteractions).toBe(2);
      expect(cc.meanTopCounterpartyShare).toBeCloseTo(39 / 44, 10);
      expect(cc.meanHhi).toBeCloseTo(399 / 484, 10);
      const aliceCc = cc.perResident.find((row) => row.residentId === 'alice')!;
      expect(aliceCc.topCounterparty).toBe('bob');
      expect(aliceCc.topCounterpartyShare).toBeCloseTo(17 / 22, 10);
      expect(aliceCc.hhi).toBeCloseTo(157 / 242, 10);
      expect(aliceCc.counterparties).toEqual([
        { counterpartyId: 'bob', weight: 17, share: 17 / 22 },
        { counterpartyId: 'carol', weight: 5, share: 5 / 22 },
      ]);

      const ao = day1.activityOccupation;
      expect(ao.activityEntropy.total).toBe(90);
      expect(ao.activityEntropy.distinct).toBe(2);
      const sha = 2 / 3;
      const shb = 1 / 3;
      const entropy = -(sha * Math.log(sha) + shb * Math.log(shb));
      expect(ao.activityEntropy.entropy).toBeCloseTo(entropy, 10);
      expect(ao.activityEntropy.normalizedEntropy).toBeCloseTo(entropy / Math.log(2), 10);
      expect(ao.occupationEntropy.distinct).toBe(1);
      expect(ao.occupationEntropy.entropy).toBe(0);

      const echo = day1.echoing;
      expect(echo.replies).toBe(3);
      expect(echo.differentResidentPairs).toBe(2);
      expect(echo.wordBagJaccardMean).toBeCloseTo(0.5, 10);
      expect(echo.ngramJaccardMean).toBeCloseTo(0.5, 10);
      expect(echo.politeReplyCount).toBe(3);
      expect(echo.politeReplyRatio).toBe(1);
      expect(echo.distinctReplyRatio).toBeCloseTo(2 / 3, 10);
      expect(echo.topRepeatedReplyShare).toBeCloseTo(2 / 3, 10);
      expect(echo.politePhrases).toEqual([
        { phrase: '您好', count: 2 },
        { phrase: '谢谢', count: 1 },
      ]);
      expect(echo.replyLengthChars.min).toBe(Math.min(ALICE_REPLY.length, CAROL_REPLY.length));
      expect(echo.replyLengthChars.max).toBe(Math.max(ALICE_REPLY.length, CAROL_REPLY.length));
      expect(echo.replyLengthChars.median).toBe(ALICE_REPLY.length);

      const day2 = result.daily[1]!;
      expect(day2.day).toBe(2);
      expect(day2.consumptionSavings.paymentOutflowTotal).toBe(8);
      expect(day2.consumptionSavings.orderSpendTotal).toBe(0);
      expect(day2.pricing.byCommodity).toHaveLength(1);
      expect(day2.pricing.overallDispersion.coefficientOfVariation).toBeCloseTo(0.2, 10);
      expect(day2.counterpartyConcentration.perResident[0]!.residentId).toBe('bob');
      expect(day2.echoing.replies).toBe(1);
      expect(day2.echoing.differentResidentPairs).toBe(0);
      expect(day2.echoing.wordBagJaccardMean).toBeNull();
      expect(day2.echoing.politeReplyRatio).toBe(0);

      expect(result.aggregate.daysReported).toBe(2);
      expect(result.aggregate.daysWithData).toBe(2);
      expect(result.aggregate.totalOrderSpend).toBe(42);
      expect(result.aggregate.totalPaymentOutflow).toBe(33);
      expect(result.aggregate.totalReplies).toBe(4);
      expect(result.aggregate.meanActivityEntropy).toBeCloseTo(entropy / 2, 10);
      expect(result.aggregate.meanPricingCv).toBeCloseTo((Math.sqrt(200 / 3) / 20 + 0.2) / 2, 10);
      expect(result.aggregate.meanWordBagJaccard).toBeCloseTo(0.5, 10);

      // Running again yields byte-identical output (elapsedMs uses the injected clock).
      const second = exportDiversityReport({ root, days: 7, now: () => 5000 });
      expect(JSON.stringify(second)).toBe(JSON.stringify(result));
    } finally {
      restore();
    }
    expect(listingDigest(townFileDigests(root))).toBe(beforeDigest);
    expect(readdirSync(root).sort()).toEqual(beforeEntries);
    expect(readdirSync(root)).not.toContain('LOCK');
  });

  test('honours the observation window, defaults to 35 days and rejects invalid inputs', () => {
    const root = makeFixture('window-');
    const all = exportDiversityReport({ root });
    expect(all.requestedDays).toBe(DEFAULT_DIVERSITY_DAYS);
    expect(all.fromDay).toBe(1);
    expect(all.toDay).toBe(2);
    expect(all.daily.map((day) => day.day)).toEqual([1, 2]);
    const onlyDay2 = exportDiversityReport({ root, days: 1 });
    expect(onlyDay2.fromDay).toBe(2);
    expect(onlyDay2.toDay).toBe(2);
    expect(onlyDay2.daily.map((day) => day.day)).toEqual([2]);
    expect(onlyDay2.aggregate.daysReported).toBe(1);
    expect(onlyDay2.aggregate.totalOrderSpend).toBe(0);
    expect(onlyDay2.aggregate.totalPaymentOutflow).toBe(8);
    expect(() => exportDiversityReport({ root, days: 0 })).toThrow(
      'diversity-report-days-must-be-a-positive-integer',
    );
    const notTown = tempDir('not-town-');
    expect(() => exportDiversityReport({ root: notTown })).toThrow('diversity-report-not-a-town');
  });

  test('attributes replies by simulation time when wall clock is 2026-12-17 but simulation spans Day 1..8', () => {
    const root = tempDir('sim-clock-');
    writeFileSync(
      join(root, 'manifest.json'),
      JSON.stringify({
        residents: [{ id: 'alice' }, { id: 'bob' }, { id: 'carol' }],
        rhythm: { version: 'resident-natural-day-v1', dayLengthMs: FULL_DAY_MS },
      }),
    );
    const hourMs = 3_600_000;
    const commits = Array.from({ length: 7 }, (_, index) => {
      const day = index + 1;
      const dayStart = (day - 1) * FULL_DAY_MS;
      const at = dayStart + 12 * hourMs;
      const aliceTurn = `turn-d${day}-alice`;
      const bobTurn = `turn-d${day}-bob`;
      return {
        schemaVersion: 'open-society-journal-v2',
        sequence: day,
        actorId: 'alice',
        requestId: `sim-clock-${day}`,
        fingerprint: `f${day}`,
        at,
        capability: 'fixture.day',
        result: { ok: true, data: {}, revision: day - 1, simulationTime: at },
        previousHash: day === 1 ? '' : `h${day - 1}`,
        hash: `h${day}`,
        turns: [
          fixtureTurn(aliceTurn, 'alice', dayStart + 8 * hourMs),
          fixtureTurn(bobTurn, 'bob', dayStart + 9 * hourMs),
        ],
        worldEvents: [],
      };
    });
    writeFileSync(
      join(root, 'journal.jsonl'),
      `${commits.map((commit) => JSON.stringify(commit)).join('\n')}\n`,
    );

    const wallClockDay = Math.floor(Date.parse(WALL_CLOCK_STARTED_AT) / FULL_DAY_MS) + 1;
    expect(wallClockDay).toBe(20805);

    for (let day = 1; day <= 7; day++) {
      const dayStart = (day - 1) * FULL_DAY_MS;
      const stamp = `2026-12-17T12:${String(day).padStart(2, '0')}:00.000Z`;
      writeTrace(
        root,
        'alice',
        `turn-d${day}-alice.json`,
        dayStart + 8 * hourMs,
        day === 7 ? '谢谢，明天集市见。' : ALICE_REPLY,
        { wallClockStartedAt: stamp },
      );
      writeTrace(root, 'bob', `turn-d${day}-bob.json`, dayStart + 9 * hourMs, CAROL_REPLY, {
        wallClockStartedAt: stamp,
        // Day 1 mirrors old prompt traces that had no simulationTime in the first user message;
        // journal turn linkage alone must attribute them to the simulation day.
        ...(day === 1 ? { userSimulationTime: null } : {}),
      });
    }
    // Turn-record fallback: not linked in journal, simulationTime only on the trace record.
    writeTrace(root, 'carol', 'turn-d3-carol.json', null, CAROL_REPLY, {
      wallClockStartedAt: '2026-12-17T12:03:00.000Z',
      topLevelSimulationTime: 2 * FULL_DAY_MS + 10 * hourMs,
      userSimulationTime: null,
    });
    // First-user-message fallback: unlinked trace whose user dossier renders simulationTime Day 8.
    writeTrace(
      root,
      'alice',
      'turn-d8-alice.json',
      7 * FULL_DAY_MS + 8 * hourMs,
      '谢谢，明天集市见。',
      {
        wallClockStartedAt: '2026-12-17T12:08:00.000Z',
      },
    );
    // Orphan trace with only wall-clock startedAt and assistant text must be skipped, never day 20805.
    writeTrace(root, 'bob', 'turn-orphan-wallclock.json', null, '没有模拟时间的孤立回复。', {
      wallClockStartedAt: '2026-12-17T12:09:00.000Z',
      userSimulationTime: null,
    });

    const result = exportDiversityReport({ root, days: 14, now: () => 5000 });
    expect(result.dataDays).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(result.dataDays.every((day) => day >= 1 && day <= 8)).toBe(true);
    expect(result.dataDays).not.toContain(20805);
    expect(result.toDay).toBe(8);
    expect(result.fromDay).toBe(1);
    expect(result.daily.map((day) => day.day)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(result.daily.map((day) => day.echoing.replies)).toEqual([2, 2, 3, 2, 2, 2, 2, 1]);
    expect(result.aggregate.totalReplies).toBe(16);
    expect(result.reportMarkdown).not.toContain('第 20805 天');
    expect(result.reportMarkdown).toContain('墙钟 startedAt 不参与归日');
  });
});
