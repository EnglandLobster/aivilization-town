/**
 * `household-durables-v1` golden-town v2 scenario (Track C script evidence).
 *
 * On the 24-person fixture it acquires three household durables, wears them by real uses (their
 * service life comes from the `durability` attribute), refuses repair beyond the damage actually
 * accumulated, restores one, and reaches the replacement line only through a wear fact. It then
 * replays the committed facts into a fresh projection and compares the bytes.
 *
 * Script evidence only: no model, no resident turn, no claim about a mature run.
 */
import {
  assertHouseholdDurableLedger,
  emptyHouseholdDurableLedger,
  householdRemainingDurability,
  type HouseholdDurableLedger,
} from '@aivilization/materials';
import {
  applyWorldEvent,
  createWorldProjection,
  handleHouseholdDurableAcquireCommand,
  handleHouseholdDurableRepairCommand,
  handleHouseholdDurableWearCommand,
  type CProjection,
  type WorldEvent,
} from '@aivilization/world';
import { asAgentId, asLocationId, canonicalJsonDigest } from '@aivilization/sim-core';
import { w2aCountyFixture } from '../goldenTown/w2aCountyFixture';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SIMULATION_ID = 'golden-town-v2-durables-sim';
const OWNER = 'r-chen-dashan';

export const HOUSEHOLD_DURABLES_SCENARIO_VERSION = 'household-durables-v1-scenario' as const;

export type HouseholdDurablesScenarioStep = {
  readonly step: string;
  readonly at: number;
  readonly outcome: 'accepted' | 'refused';
  readonly detail: string;
};

export type HouseholdDurablesScenario = {
  readonly version: typeof HOUSEHOLD_DURABLES_SCENARIO_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly people: number;
  readonly live: CProjection;
  readonly replayed: CProjection;
  readonly events: readonly WorldEvent[];
  readonly steps: readonly HouseholdDurablesScenarioStep[];
  readonly liveDigest: string;
  readonly replayDigest: string;
  readonly entries: HouseholdDurableLedger['entries'];
  readonly replacementNeeds: readonly string[];
  readonly lastWearNeededReplacement?: boolean;
};

function createStart(): CProjection {
  const fixture = w2aCountyFixture();
  const places = [
    ...new Set([...fixture.nameTables.places, ...fixture.people.map((p) => p.placeId)]),
  ]
    .sort()
    .map((locationId) => ({
      locationId: asLocationId(locationId),
      name: locationId,
      kind: 'production' as const,
      activityAffinities: [],
      capacity: null,
    }));
  const projection = createWorldProjection({
    agents: fixture.people.map((person) => ({
      agentId: asAgentId(person.id),
      locationId: asLocationId(person.placeId),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 100,
      residentialTier: 1,
      job: person.role,
      inventory: {},
    })),
    locations: places,
    moneySupply: 100 * fixture.people.length,
    clock: { now: 0, tickDurationMs: 1_000 },
  });
  return { ...projection, w2aHouseholdDurables: emptyHouseholdDurableLedger() };
}

const DURABLES = [
  { durableId: 'durable-coat', commodity: 'coat', durability: 40 },
  { durableId: 'durable-chair', commodity: 'chair', durability: 400 },
  { durableId: 'durable-kettle', commodity: 'kettle', durability: 60 },
] as const;

/** Run the scenario once and replay it from the same start; return both projections. */
export function runHouseholdDurablesScenario(): HouseholdDurablesScenario {
  const start = createStart();
  let live = start;
  const events: WorldEvent[] = [];
  const steps: HouseholdDurablesScenarioStep[] = [];
  let sequence = 1;
  const record = (event: WorldEvent): void => {
    events.push(event);
    live = applyWorldEvent(live, event);
    sequence += 1;
  };

  for (const [index, durable] of DURABLES.entries()) {
    const result = handleHouseholdDurableAcquireCommand({
      command: {
        id: `acquire-${durable.durableId}`,
        simulationId: SIMULATION_ID,
        issuedAt: index * HOUR,
        actorId: OWNER,
        payload: {
          durableId: durable.durableId,
          ownerId: OWNER,
          commodity: durable.commodity,
          attributes: { durability: durable.durability },
        },
      },
      projection: live,
      nextSequence: sequence,
    });
    if (result.status !== 'accepted') {
      steps.push({
        step: `acquire-${durable.durableId}`,
        at: index * HOUR,
        outcome: 'refused',
        detail: result.reason,
      });
      continue;
    }
    record(result.event);
    steps.push({
      step: `acquire-${durable.durableId}`,
      at: index * HOUR,
      outcome: 'accepted',
      detail: `durability-${durable.durability}`,
    });
  }

  const wear = (
    step: string,
    at: number,
    payload: { durableId: string; uses?: number; elapsedMs?: number; threshold?: number },
  ) => {
    const result = handleHouseholdDurableWearCommand({
      command: {
        id: step,
        simulationId: SIMULATION_ID,
        issuedAt: at,
        actorId: OWNER,
        payload: { ownerId: OWNER, ...payload },
      },
      projection: live,
      nextSequence: sequence,
    });
    if (result.status !== 'accepted') {
      steps.push({ step, at, outcome: 'refused', detail: result.reason });
      return result;
    }
    for (const event of result.events) record(event);
    steps.push({
      step,
      at,
      outcome: 'accepted',
      detail: `wear-${result.wear.toFixed(4)}`,
    });
    return result;
  };

  wear('coat-wear-30', 2 * DAY, { durableId: 'durable-coat', uses: 30 });
  wear('coat-wear-8', 3 * DAY, { durableId: 'durable-coat', uses: 8 });
  wear('chair-time', 4 * DAY, { durableId: 'durable-chair', elapsedMs: 2 * DAY });
  const kettle = wear('kettle-wear-51', 5 * DAY, { durableId: 'durable-kettle', uses: 51 });

  const repair = handleHouseholdDurableRepairCommand({
    command: {
      id: 'coat-repair',
      simulationId: SIMULATION_ID,
      issuedAt: 6 * DAY,
      actorId: OWNER,
      payload: { durableId: 'durable-coat', ownerId: OWNER, points: 100 },
    },
    projection: live,
    nextSequence: sequence,
  });
  if (repair.status === 'accepted') record(repair.event);
  steps.push({
    step: 'coat-repair',
    at: 6 * DAY,
    outcome: repair.status === 'accepted' ? 'accepted' : 'refused',
    detail: repair.status === 'accepted' ? 'repaired-to-damage' : repair.reason,
  });

  // Repairing a fully restored coat is refused: repair adds no life that wear never removed.
  const refusedRepair = handleHouseholdDurableRepairCommand({
    command: {
      id: 'coat-repair-refused',
      simulationId: SIMULATION_ID,
      issuedAt: 6 * DAY + HOUR,
      actorId: OWNER,
      payload: { durableId: 'durable-coat', ownerId: OWNER, points: 5 },
    },
    projection: live,
    nextSequence: sequence,
  });
  steps.push({
    step: 'coat-repair-refused',
    at: 6 * DAY + HOUR,
    outcome: refusedRepair.status === 'accepted' ? 'accepted' : 'refused',
    detail: refusedRepair.status === 'accepted' ? 'repaired' : refusedRepair.reason,
  });

  const ledger = live.w2aHouseholdDurables;
  if (ledger === undefined) throw new Error('household-durables-scenario:ledger-missing');
  assertHouseholdDurableLedger(ledger);
  const replacementNeeds = Object.values(ledger.entries)
    .filter((entry) => entry.replacementNeededAt !== undefined)
    .map((entry) => entry.durableId)
    .sort();
  const replayStart = createStart();
  let replayed = replayStart;
  for (const event of events) replayed = applyWorldEvent(replayed, event);
  return {
    version: HOUSEHOLD_DURABLES_SCENARIO_VERSION,
    evidence: 'scripted-fixture',
    people: w2aCountyFixture().people.length,
    live,
    replayed,
    events,
    steps,
    liveDigest: canonicalJsonDigest(live),
    replayDigest: canonicalJsonDigest(replayed),
    entries: ledger.entries,
    replacementNeeds,
    ...(kettle.status === 'accepted' && kettle.replacementNeeded
      ? { lastWearNeededReplacement: true }
      : {}),
  };
}

/** Exposed for the test: remaining life as the conservation identity computes it. */
export function remainingDurabilityOf(entry: Parameters<typeof householdRemainingDurability>[0]) {
  return householdRemainingDurability(entry);
}
