/**
 * resident-memory-v2.5 gap 1: deterministic, zero-LLM life spine projected from committed events.
 * High-signal life milestones are kept, daily noise never displaces them, facts become visible only
 * from the resident's own learnedAt, and a later visible fact invalidates the earlier milestone.
 */
import { expect, test } from 'vitest';
import {
  compactLifeSpine,
  LIFE_SPINE_CATEGORIES,
  LIFE_SPINE_CATEGORY_LABEL,
  lifeSpineContextValue,
  lifeSpineCurrentAt,
  lifeSpineLine,
  lifeSpineOfContext,
  lifeSpineRef,
  projectLifeSpine,
  type LifeSpineSourceEvent,
} from './lifeSpine';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const occurred = (day: number, hour = 9) => (day - 1) * DAY + hour * HOUR;

const events: LifeSpineSourceEvent[] = [
  {
    eventId: 'ev-job',
    seq: 1,
    occurredAt: occurred(1),
    type: 'JobAssigned',
    payload: { agentId: 'r1', occupationName: '教师' },
  },
  {
    eventId: 'ev-day1',
    seq: 2,
    occurredAt: occurred(1, 12),
    type: 'WalkCompleted',
    payload: { agentId: 'r1', locationId: 'market' },
  },
  {
    eventId: 'ev-firm',
    seq: 3,
    occurredAt: occurred(2),
    type: 'EnterpriseFounded',
    payload: { ownerAgentId: 'r1', enterpriseId: 'e1', name: '面包店' },
  },
  {
    eventId: 'ev-home',
    seq: 4,
    occurredAt: occurred(2, 15),
    type: 'AgentResidenceChanged',
    payload: { agentId: 'r1', nextResidenceLocationId: 'west-house' },
  },
  {
    eventId: 'ev-pair',
    seq: 5,
    occurredAt: occurred(2, 18),
    type: 'HouseholdPartnershipStarted',
    payload: { partnership: { id: 'p1', memberIds: ['r1', 'r2'] } },
  },
  {
    eventId: 'ev-lease',
    seq: 6,
    occurredAt: occurred(3),
    type: 'LeaseSigned',
    payload: { leaseId: 'l1', lesseeId: 'r1', lessorId: 'r3', parcelId: 'field-1', use: '耕地' },
  },
  {
    eventId: 'ev-breach',
    seq: 7,
    occurredAt: occurred(3, 12),
    type: 'LeaseBreached',
    payload: { leaseId: 'l1', lesseeId: 'r1' },
  },
  {
    eventId: 'ev-ill',
    seq: 8,
    occurredAt: occurred(4),
    type: 'ResidentIllnessChanged',
    payload: { agentId: 'r1', status: 'started', illness: { severity: 0.8 } },
  },
  {
    eventId: 'ev-office',
    seq: 9,
    occurredAt: occurred(4, 14),
    type: 'PublicOfficeAppointed',
    payload: { residentId: 'r1', officeId: 'clerk' },
  },
  {
    eventId: 'ev-court',
    seq: 10,
    occurredAt: occurred(4, 16),
    type: 'CaseChanged',
    payload: {
      change: 'ruled',
      case: {
        id: 'c1',
        filerId: 'r1',
        respondentId: 'r2',
        ruling: { remedies: [{ kind: 'transfer', from: 'r2', to: 'r1', amountCents: 3_000 }] },
      },
    },
  },
  {
    eventId: 'ev-pair-end',
    seq: 11,
    occurredAt: occurred(5),
    type: 'HouseholdPartnershipEnded',
    payload: { partnershipId: 'p1' },
  },
  {
    eventId: 'ev-job-left',
    seq: 12,
    occurredAt: occurred(5, 12),
    type: 'PublicJobLeft',
    payload: { agentId: 'r1', occupationName: '教师' },
  },
  {
    eventId: 'ev-firm-closed',
    seq: 13,
    occurredAt: occurred(6),
    type: 'EnterpriseClosed',
    payload: { ownerAgentId: 'r1', enterpriseId: 'e1', reason: 'insolvent' },
  },
  {
    eventId: 'ev-office-end',
    seq: 14,
    occurredAt: occurred(6, 10),
    type: 'PublicOfficeRemoved',
    payload: { holderId: 'r1', officeId: 'clerk' },
  },
  {
    eventId: 'ev-ill-end',
    seq: 15,
    occurredAt: occurred(7),
    type: 'ResidentIllnessChanged',
    payload: { agentId: 'r1', status: 'ended', reason: 'treated', previous: { severity: 0.8 } },
  },
  {
    eventId: 'ev-death',
    seq: 16,
    occurredAt: occurred(8),
    type: 'AgentDied',
    payload: { agentId: 'r2', cause: 'illness' },
  },
  // Daily errands after all milestones must not displace them in the compact spine.
  ...Array.from({ length: 40 }, (_, index) => ({
    eventId: `ev-noise-${index}`,
    seq: 17 + index,
    occurredAt: occurred(9 + (index % 10), 8 + (index % 5)),
    type: 'WalkCompleted',
    payload: { agentId: 'r1', locationId: `place-${index}` },
  })),
];

test('lifeSpine projects milestones deterministically and ignores daily noise', () => {
  const before = projectLifeSpine({ actorId: 'r1', events, now: occurred(20) });
  const reversed = projectLifeSpine({
    actorId: 'r1',
    events: [...events].reverse(),
    now: occurred(20),
  });
  expect(reversed).toEqual(before);
  expect(projectLifeSpine({ actorId: 'r1', events, now: occurred(20) })).toEqual(before);

  // Every category is represented by high-signal milestones, and no daily errand enters.
  expect(new Set(before.map((entry) => entry.category))).toEqual(new Set(LIFE_SPINE_CATEGORIES));
  for (const category of LIFE_SPINE_CATEGORIES)
    expect(LIFE_SPINE_CATEGORY_LABEL[category]).not.toBe('');
  expect(before.every((entry) => !entry.eventId.startsWith('ev-noise-'))).toBe(true);
  expect(before.some((entry) => entry.eventId === 'ev-day1')).toBe(false);

  const job = before.find((entry) => entry.eventId === 'ev-job');
  expect(job).toMatchObject({
    seq: 1,
    category: 'employment',
    text: '被安排做教师',
    peerIds: [],
  });
  expect(before.find((entry) => entry.eventId === 'ev-firm')?.text).toContain('面包店');
  expect(before.find((entry) => entry.eventId === 'ev-home')?.text).toContain('west-house');
  const pair = before.find((entry) => entry.eventId === 'ev-pair');
  expect(pair).toMatchObject({ category: 'family', peerIds: ['r2'] });
  expect(pair?.text).toContain('伴侣');
  const lease = before.find((entry) => entry.eventId === 'ev-lease');
  expect(lease).toMatchObject({ category: 'contract', peerIds: ['r3'] });
  expect(before.find((entry) => entry.eventId === 'ev-breach')?.category).toBe('contract');
  expect(before.find((entry) => entry.eventId === 'ev-ill')?.category).toBe('health');
  expect(before.find((entry) => entry.eventId === 'ev-ill-end')?.text).toContain('看好了病');
  const court = before.find((entry) => entry.eventId === 'ev-court');
  expect(court?.category).toBe('court');
  expect(court?.text).toContain('判付 30 元');
  const office = before.find((entry) => entry.eventId === 'ev-office');
  expect(office?.category).toBe('office');
  expect(office?.text).toContain('clerk');
  expect(before.find((entry) => entry.eventId === 'ev-death')).toMatchObject({
    category: 'death',
    peerIds: ['r2'],
  });
  expect(before.find((entry) => entry.eventId === 'ev-death')?.text).toContain('病逝');
});

test('lifeSpine invalidates earlier milestones only when the ending fact is visible', () => {
  const early = projectLifeSpine({ actorId: 'r1', events, now: occurred(3) });
  const earlyJob = early.find((entry) => entry.eventId === 'ev-job');
  expect(earlyJob?.invalidatedAt).toBeUndefined();
  expect(lifeSpineCurrentAt(earlyJob!, occurred(3))).toBe(true);

  const late = projectLifeSpine({ actorId: 'r1', events, now: occurred(20) });
  expect(late.find((entry) => entry.eventId === 'ev-job')?.invalidatedAt).toBe(occurred(5, 12));
  expect(late.find((entry) => entry.eventId === 'ev-firm')?.invalidatedAt).toBe(occurred(6));
  expect(late.find((entry) => entry.eventId === 'ev-home')).toBeDefined();
  expect(late.find((entry) => entry.eventId === 'ev-pair')?.invalidatedAt).toBe(occurred(5));
  expect(late.find((entry) => entry.eventId === 'ev-ill')?.invalidatedAt).toBe(occurred(7));
  expect(late.find((entry) => entry.eventId === 'ev-office')?.invalidatedAt).toBe(occurred(6, 10));
  expect(late.find((entry) => entry.eventId === 'ev-job-left')).toBeDefined();
  expect(late.find((entry) => entry.eventId === 'ev-firm-closed')).toBeDefined();
  expect(late.find((entry) => entry.eventId === 'ev-ill-end')).toBeDefined();

  const job = late.find((entry) => entry.eventId === 'ev-job')!;
  expect(lifeSpineCurrentAt(job, occurred(20))).toBe(false);
  expect(lifeSpineLine(job, { dayLengthMs: DAY })).toContain('（已过时/于第 5 天更正）');
  expect(lifeSpineLine(job, { dayLengthMs: DAY })).toContain('[L1] 第 1 天 ');
});

test('lifeSpine never leaks a fact before the resident learned it', () => {
  const learned = [
    {
      eventId: 'ev-quit',
      seq: 1,
      occurredAt: occurred(1),
      type: 'PublicJobLeft',
      payload: { agentId: 'r1', occupationName: '教师' },
    },
    {
      eventId: 'ev-past',
      seq: 0,
      occurredAt: occurred(1, 8),
      type: 'JobAssigned',
      payload: { agentId: 'r1', occupationName: '教师' },
    },
  ];
  const withLearned: LifeSpineSourceEvent[] = learned.map((event) =>
    event.eventId === 'ev-quit' ? { ...event, learnedAt: occurred(5) } : event,
  );
  const day3 = projectLifeSpine({ actorId: 'r1', events: withLearned, now: occurred(3) });
  expect(day3.map((entry) => entry.eventId)).toEqual(['ev-past']);
  expect(day3[0]?.invalidatedAt).toBeUndefined();

  const day5 = projectLifeSpine({ actorId: 'r1', events: withLearned, now: occurred(5) });
  expect(day5.map((entry) => entry.eventId)).toEqual(['ev-past', 'ev-quit']);
  expect(day5.find((entry) => entry.eventId === 'ev-past')?.invalidatedAt).toBe(occurred(1));
  expect(day5.find((entry) => entry.eventId === 'ev-quit')).toMatchObject({
    learnedAt: occurred(5),
    occurredAt: occurred(1),
  });

  // Explicit learnedAtByEvent (a notice or private message) gates it the same way.
  const byNotice = projectLifeSpine({
    actorId: 'r1',
    events: learned,
    learnedAtByEvent: { 'ev-quit': occurred(4) },
    now: occurred(3),
  });
  expect(byNotice.map((entry) => entry.eventId)).toEqual(['ev-past']);
});

test('compactLifeSpine is bounded, newest first, and filters by learnedAt/context', () => {
  const all = projectLifeSpine({ actorId: 'r1', events, now: occurred(20) });
  const compact = compactLifeSpine(all, { now: occurred(20), limit: 3 });
  expect(compact).toHaveLength(3);
  expect(compact.map((entry) => entry.eventId)).toEqual([
    'ev-death',
    'ev-ill-end',
    'ev-office-end',
  ]);
  // 40 daily errands never pushed milestones out of the compact window.
  expect(compactLifeSpine(all, { now: occurred(20), limit: 4 })).toHaveLength(4);

  const future = projectLifeSpine({
    actorId: 'r1',
    events: [{ ...events[0]!, learnedAt: occurred(10) }],
    now: occurred(20),
  });
  expect(compactLifeSpine(future, { now: occurred(3) })).toEqual([]);

  const context = { lifeSpine: lifeSpineContextValue(all) };
  expect(lifeSpineOfContext(context)).toEqual(all);
  expect(lifeSpineOfContext({})).toEqual([]);
  expect(lifeSpineRef(all[0]!)).toBe('L1');
});
