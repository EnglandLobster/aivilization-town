import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { foundTraffic } from '@aivilization/traffic';
import { writeTraffic } from './traffic';
import { V0_OCCUPATIONS } from '@aivilization/content';
import { describe, expect, test } from 'vitest';
import {
  applyWorldEvent,
  createWorldProjection,
  handleAgentApplyJobCommand,
  handleAgentMoveToCommand,
  handleAgentSeeDoctorCommand,
  handleAgentGiveResourceCommand,
  type WorldAgentStateInput,
  type WorldProjection,
} from './index';

/** A command in the test simulation `sim-1`, issued by `agent-1` unless another actor is named. */
const command = <TType extends string, TPayload>(
  id: string,
  type: TType,
  issuedAt: number,
  payload: TPayload,
  actorId = 'agent-1',
) => createCommandEnvelope({ id, simulationId: 'sim-1', actorId, type, payload, issuedAt });

/** A resident with the common defaults; each test states only what differs. */
const agentState = (
  id: string,
  overrides: Partial<WorldAgentStateInput> = {},
): WorldAgentStateInput => ({
  agentId: asAgentId(id),
  physiology: { energy: 100, satiety: 80, health: 100 },
  educationScore: 0,
  balance: 0,
  residentialTier: 1,
  job: null,
  inventory: {},
  ...overrides,
});

describe('agent see doctor command handling', () => {
  test('AgentSeeDoctor rejects unaffordable medical treatment without restoring health', () => {
    const projection = createWorldProjection({
      agents: [
        agentState('agent-1', {
          physiology: { energy: 40, satiety: 70, health: 30 },
          educationScore: 10,
          balance: 10,
          job: 'Cleaner',
        }),
      ],
      moneySupply: 1000,
    });

    const events = handleAgentSeeDoctorCommand({
      command: command('command-see-doctor-unaffordable', 'AgentSeeDoctor', 25, {
        durationSeconds: 1800,
      }),
      projection,
      healthRecoveryPerSecond: 0.05,
      maxHealth: 100,
      treatmentCost: { currencyCostPerSecond: 0.02 },
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]).toMatchObject({
      payload: {
        commandType: 'AgentSeeDoctor',
        refusal: { code: 'balance-short', facts: { requiredCents: 36, availableCents: 10 } },
      },
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents['agent-1']?.balance).toBe(10);
    expect(updated.agents['agent-1']?.physiology.health).toBe(30);
    expect(updated.moneySupply).toBe(1000);
  });
});

describe('agent job application command handling', () => {
  test('AgentApplyJob rejects applications after the residential-tier quota is exhausted', () => {
    const projection = createWorldProjection({
      agents: [agentState('agent-1')],
      jobApplications: [
        {
          applicationId: 'existing-application',
          cycleNumber: 0,
          agentId: asAgentId('agent-1'),
          occupationName: 'Cleaner',
          residentialTier: 1,
          educationScore: 0,
          submittedAt: 60,
          status: 'pending',
        },
      ],
    });

    const events = handleAgentApplyJobCommand({
      command: command('command-apply', 'AgentApplyJob', 70, { occupationName: 'Cleaner' }),
      projection,
      occupations: V0_OCCUPATIONS,
      populationEducationScores: [0, 10, 20],
      quotaByResidentialTier: [1],
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ActionRejected',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[0]?.payload).toMatchObject({
      commandType: 'AgentApplyJob',
      refusal: { code: 'job-applications-spent', facts: { allowed: 1 } },
    });
  });
});

describe('agent movement command handling', () => {
  /** Three places on one street, a hundred metres from door to door, walked at a metre a second. */
  const onStreet = (projection: WorldProjection, places: readonly string[]) =>
    writeTraffic(
      projection,
      foundTraffic(
        {
          version: 'traffic-v1',
          pace: { walk: 1, ebike: 4, car: 5, bus: 3, lorry: 3 },
          setOff: {},
          secondsPerYuan: 200,
          clear: { street: 1, bridge: 1, stalls: 1 },
          room: { walk: 1, ebike: 2, car: 12, bus: 20, lorry: 20 },
          lines: [],
          runCents: 0,
          outings: [],
          bikes: 0,
          cars: 0,
          carCentsPerKm: 60,
          fair: { comersPerHousehold: 0, byHour: {}, staysHours: 1, stallsWithinM: 0 },
          restock: { everyDays: 1, hours: [] },
          otherWork: {},
          siteHands: 0,
          gate: places[0]!,
          market: places[0]!,
          school: places[0]!,
          clinic: places[0]!,
        },
        {
          nodes: places.map((id, i) => ({ nodeId: id, x: 100 * i, y: 0, kind: 'frontage' })),
          pieces: places.slice(1).map((id, i) => ({
            segmentId: `piece-${i}`,
            fromNodeId: places[i]!,
            toNodeId: id,
            lengthM: 100,
            name: '老街',
            kind: 'street',
            widthM: 8,
          })),
          doors: Object.fromEntries(places.map((id, node) => [id, { node, metres: 0 }])),
          lots: {},
        },
        projection.clock.now,
      ),
    );

  test('AgentMoveTo rejects full or unreachable destinations', () => {
    const createProjection = (connected: boolean) =>
      onStreet(
        createWorldProjection({
          agents: [
            agentState('agent-1', { locationId: asLocationId('home') }),
            agentState('agent-2', { locationId: asLocationId('target') }),
          ],
          locations: [
            {
              locationId: asLocationId('home'),
              name: 'Home',
              kind: 'residence',
              activityAffinities: ['sleep'],
              capacity: 10,
            },
            {
              locationId: asLocationId('target'),
              name: 'Target',
              kind: 'social',
              activityAffinities: ['socialize'],
              capacity: connected ? 1 : 2,
            },
          ],
        }),
        connected ? ['home', 'target'] : ['home'],
      );
    const move = (projection: ReturnType<typeof createProjection>) =>
      handleAgentMoveToCommand({
        command: command('command-constrained-move', 'AgentMoveTo', 80, {
          targetLocationId: 'target',
        }),
        projection,
        nextSequence: 1,
      });

    expect(move(createProjection(true))[0]?.payload).toMatchObject({
      reason: 'place-full',
      refusal: { code: 'place-full', facts: { placeId: 'target', room: 1 } },
    });
    expect(move(createProjection(false))[0]?.payload).toMatchObject({
      reason: 'route-unavailable',
    });
  });
});

describe('peer resource transfer command handling', () => {
  test('atomically transfers inventory and grounds recipient trust in the replayed transfer', () => {
    const agent1 = asAgentId('agent-1');
    const agent2 = asAgentId('agent-2');
    const locationId = asLocationId('town-square');
    const projection = createWorldProjection({
      agents: [
        {
          agentId: agent1,
          locationId,
          physiology: { energy: 100, satiety: 100, health: 100 },
          educationScore: 0,
          balance: 0,
          residentialTier: 1,
          job: null,
          inventory: { Apple: 5 },
        },
        {
          agentId: agent2,
          locationId,
          physiology: { energy: 100, satiety: 100, health: 100 },
          educationScore: 0,
          balance: 0,
          residentialTier: 1,
          job: null,
          inventory: {},
        },
      ],
      locations: [
        {
          locationId,
          name: 'Town Square',
          kind: 'social',
          activityAffinities: ['socialize'],
          capacity: null,
        },
      ],
    });
    const events = handleAgentGiveResourceCommand({
      command: command(
        'command-give-resource',
        'AgentGiveResource',
        10,
        {
          targetAgentId: agent2,
          commodityName: 'Apple',
          quantity: 3,
          note: 'For dinner.',
        },
        agent1,
      ),
      projection,
      nextSequence: 1,
    });

    expect(events.map((event) => event.type)).toEqual([
      'ResourceTransferred',
      'SocialInteractionCompleted',
      'ShortTermMemoryRecorded',
      'ShortTermMemoryRecorded',
    ]);
    expect(events[1]).toMatchObject({
      payload: {
        sourceAgentId: agent2,
        targetAgentId: agent1,
        relationDelta: 0.07,
        attitudeDelta: 0.09,
        outcomePolicyVersion: 'resource-transfer-social-outcome-v1',
        outcomeSignals: ['resource-help-received'],
      },
    });
    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.agents[agent1]?.inventory).toEqual({ Apple: 2 });
    expect(updated.agents[agent2]?.inventory).toEqual({ Apple: 3 });
    expect(updated.socialRelations['agent-2->agent-1']).toMatchObject({
      relationScore: 0.07,
      attitudeScore: 0.09,
    });
    expect(updated.socialRelations['agent-1->agent-2']).toBeUndefined();
    expect(updated.memoryRecords.map((record) => record.agentId)).toEqual([agent1, agent2]);
  });
});
