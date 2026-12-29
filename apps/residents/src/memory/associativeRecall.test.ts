/** Spontaneous recall over the resident's graph, with what earlier wakes showed. */
import { expect, test } from 'vitest';
import { planAssociativeRecallForWake, type AssociativeRecallState } from './associativeRecall';
import { projectWorkingMemory, type Episode, type Jot, type WorkingMemory } from './workingMemory';
import { buildExperienceGraph } from './experienceGraph';
import type { MemoryWakeSnapshot } from '@aivilization/memory';

const DAY = 86_400_000;
const now = 190 * DAY;
const shop = { id: 'bai-lu', name: '白鹿咖啡馆' };
const episode: Episode = {
  type: 'episode',
  seq: 1,
  turnId: 't1',
  at: 9 * DAY,
  atLabel: '第 9 天 15:00',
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
};

const memory = (
  episodes: readonly Episode[] = [episode],
  jots: readonly Jot[] = [],
): WorkingMemory => projectWorkingMemory([...episodes, ...jots]);

const context = (
  variant: 'facts' | 'thought' = 'facts',
  sceneExtra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  identity: { id: 'r1', displayName: '李四', background: '', provenance: 'initial-background' },
  simulationTime: now,
  clock: { now: '第 190 天 15:00', nowMs: now, dayLengthMs: DAY },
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
    variant,
    seed: 'town-seed',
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
      ...sceneExtra,
    },
    goodsCatalog: [{ name: '黄油拿铁', category: 'food', subcategory: 'meal' }],
    encounters: [],
  },
});

const splitSnapshot: MemoryWakeSnapshot = {
  version: 'memory-wake-snapshot-v1',
  townId: 'town-r1',
  residentId: 'r1',
  simTime: now,
  worldCommitSequence: 1,
  privateSequence: 10,
  policyVersion: 'resident-memory-v2',
  wakeId: 'wake-split',
};

const splitGraph = (mem: WorkingMemory = memory()) =>
  buildExperienceGraph({
    snapshot: splitSnapshot,
    memory: mem,
    roster: new Map([['r2', '小雪']]),
  });

test('what came to mind once does not come again while the scene stays the same', () => {
  const ask = (turnId: string, priorState?: AssociativeRecallState) =>
    planAssociativeRecallForWake({
      context: context(),
      actorId: 'r1',
      turnId,
      memoryGraph: splitGraph(),
      wakeSnapshot: splitSnapshot,
      ...(priorState === undefined ? {} : { priorState }),
    })!;
  const first = ask('turn-1');
  expect(first.plan.depth).toBe('L2');
  expect(first.state).toMatchObject({ lastDepth: 'L2' });
  expect(ask('turn-2', first.state).plan.depth).toBe('L0');
});
