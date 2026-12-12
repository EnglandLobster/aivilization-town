/**
 * W2b block-3 end-to-end replay on golden-town v3 (scripted fixture, evidence `脚本`).
 *
 * The script drives the real handlers and the real world appliers over the 24-person v3 county:
 * a research trial and its registration (plus a duplicate and a failed T1 review), a month of
 * mastery decay and a tier advance, a taught copy and a licence, the contact gate with its
 * fallbacks, an introduction, a place notice and an encounter fragment. It then replays the whole
 * journal from genesis and compares the digest, so no draw is repeated on replay.
 *
 * The only fact not replayed here is `AttributeBatchProduced`: its quantified ledger needs the
 * materials slice, which no block-3 file owns. The handler's emitted payload is asserted instead.
 */
import { describe, expect, test } from 'vitest';
import { asAgentId, canonicalJsonDigest, createEventEnvelope } from '@aivilization/sim-core';
import type { AttributeDimension } from '@aivilization/economy';
import type { CombinationLaw } from '@aivilization/materials';
import { artifactDepth, lineageIsIntact } from '@aivilization/knowledge';
import {
  applyWorldEvent,
  createWorldProjection,
  masteryStateOf,
  registryStateOf,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { applyW2bStateEvent, type OpenSocietyW2bState } from '../w2bStateAppliers';
import {
  directMessageDecision,
  openingContactsState,
  contactsInBook,
} from '../contacts/contactsState';
import { encounterRecallFragments } from '../nearby/encounterRecall';
import { noticesReadableAt } from '../placeNotices/placeNoticesState';
import {
  handleCompleteResearchTrial,
  handleRegisterInvention,
  handleStartResearchTrial,
} from '@aivilization/world';
import {
  handleAdvanceMasteryTier,
  handleLicenseKnowledge,
  handleSettleMasteryMonth,
  handleTeachKnowledge,
} from '@aivilization/world';
import { reviewInventionSpec } from '../research/researchReview';
import { auditResearchLandscape } from '../research/researchAudit';
import { w2bCountyFixture } from './w2bCountyFixture';
import { FEATURE_REGISTRY, W2B_FEATURE_KEYS } from '../featureRegistry';

const DAY = 24 * 60 * 60 * 1_000;

const law: CombinationLaw = {
  version: 'combination-law-v1',
  lawId: 'law:noodle',
  outputCommodity: 'noodles',
  primitives: [{ kind: 'weighted', inputIds: ['flour'], weights: [1] }],
  extensiveAttributeIds: [],
  intensiveAttributeIds: ['taste'],
  technique: { knobId: 'technique', value: 0.5, min: 0, max: 1 },
  hiddenParameterSlot: 'definition-seed-v1',
  masterySlot: 'tier-nominal-v1',
};

const dimensions: readonly AttributeDimension[] = [
  { id: 'taste', kind: 'intensive', min: 0, max: 1 },
];

const masteryTerms = {
  version: 'craft-mastery-v1' as const,
  maintenanceHoursPerMonth: 40,
  monthlyRetentionBps: 8_500,
  monthlyGainBps: 500,
  floorByTier: { general: 0.4, skilled: 0.55, professional: 0.7 },
};

const transferTerms = {
  version: 'knowledge-transfer-v1' as const,
  fidelityBps: 9_000,
  maxDeviationBps: 500,
  teachingHours: 12,
};

const spec = {
  version: 'invention-registry-v1' as const,
  parentArtifactId: 'recipe:noodles',
  lawId: 'law:noodle',
  technique: { technique: 0.5 },
  substitutions: [{ commodity: 'flour', quantity: 4 }],
};

type ScriptResult = {
  readonly world: WorldProjection;
  readonly info: OpenSocietyW2bState;
  readonly checks: Readonly<Record<string, string | number | boolean>>;
};

function envelope(sequence: number, at: number, type: string, payload: unknown): WorldEvent {
  return createEventEnvelope({
    id: `golden:${sequence}`,
    simulationId: 'w2b-county-v3',
    type,
    payload,
    occurredAt: at,
    sequence,
  }) as WorldEvent;
}

function baseWorld(): WorldProjection {
  const people = w2bCountyFixture().people;
  return createWorldProjection({
    agents: people.map((person, index) => ({
      agentId: asAgentId(person.id),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 500,
      residentialTier: 1,
      job: person.role,
      inventory: index === 0 ? { flour: 20 } : index === 1 ? { grain: 10 } : {},
    })),
    treasury: 0,
  });
}

function recorded(
  sequence: number,
  at: number,
  type: string,
  payload: unknown,
): { readonly sequence: number; readonly event: WorldEvent } {
  return { sequence, event: envelope(sequence, at, type, payload) };
}

/** The scripted journal: every W2b block-3 fact, in order, with its sequence. */
function script(): {
  readonly events: readonly { readonly sequence: number; readonly event: WorldEvent }[];
  readonly batchTaste: number;
  readonly infoEvents: readonly { readonly type: string; readonly payload: unknown }[];
} {
  const fixture = w2bCountyFixture();
  const people = fixture.people;
  const researcher = people[0]!.id;
  const learner = people[1]!.id;
  const licensee = people[2]!.id;
  const events: { sequence: number; event: WorldEvent }[] = [];
  const infoEvents: { type: string; payload: unknown }[] = [];
  let sequence = 0;
  const push = (at: number, type: string, payload: unknown) => {
    sequence += 1;
    events.push(recorded(sequence, at, type, payload));
    return sequence;
  };
  const pushWorld = (at: number, type: string, payload: unknown) => {
    infoEvents.push({ type, payload });
    return push(at, type, payload);
  };

  // A research trial starts, completes and registers; then a duplicate and a refused review.
  let projection = baseWorld();
  const applyAll = (list: readonly WorldEvent[]) => {
    for (const event of list) projection = applyWorldEvent(projection, event);
  };
  const start = handleStartResearchTrial({
    command: {
      id: 'golden:start',
      simulationId: 'w2b-county-v3',
      actorId: researcher,
      issuedAt: 1,
      payload: {
        setting: {
          version: 'research-trials-v1',
          trialId: 'trial-1',
          researcherId: researcher,
          parentArtifactId: 'recipe:noodles',
          lawId: 'law:noodle',
          technique: { technique: 0.5 },
          substitutions: [{ commodity: 'flour', quantity: 4 }],
        },
        maxTrialsPerResident: 3,
      },
    },
    projection,
    parentIsRoot: true,
    holdsParent: false,
    nextSequence: 1,
  });
  if (start.status !== 'accepted') throw new Error(start.reason);
  for (const event of start.events) {
    sequence += 1;
    events.push({ sequence, event });
  }
  applyAll(start.events);
  const complete = handleCompleteResearchTrial({
    command: {
      id: 'golden:complete',
      simulationId: 'w2b-county-v3',
      actorId: researcher,
      issuedAt: 2,
      payload: {
        trialId: 'trial-1',
        law,
        dimensions,
        inputs: [{ commodity: 'flour', quantity: 4, coordinates: { taste: 0.8 } }],
        quantity: 4,
        mastery: 0.9,
        seed: fixture.seed,
      },
    },
    projection,
    nextSequence: sequence + 1,
  });
  if (complete.status !== 'accepted') throw new Error(complete.reason);
  const trialFact = complete.events[0]!;
  const batch = complete.events[1]!;
  sequence += 1;
  events.push({ sequence, event: trialFact });
  applyAll([trialFact]);
  const batchPayload = (batch as { payload: { key: { attributes: Record<string, number> } } })
    .payload;
  const batchTaste = batchPayload.key.attributes['taste'] ?? -1;

  const register = (id: string) =>
    handleRegisterInvention({
      command: {
        id,
        simulationId: 'w2b-county-v3',
        actorId: researcher,
        issuedAt: 3,
        payload: {
          spec,
          kind: 'recipe-variant',
          secrecy: 'public',
          trialFactId: 'trial-1',
          rootArtifactIds: ['recipe:noodles'],
          fee: 20,
          treasuryAccountId: 'town',
        },
      },
      projection,
      review: () => ({ ok: true }),
      nextSequence: sequence + 1,
    });
  const registered = register('golden:register');
  if (registered.status !== 'accepted') throw new Error(registered.reason);
  for (const event of registered.events) {
    sequence += 1;
    events.push({ sequence, event });
  }
  applyAll(registered.events);
  const duplicate = register('golden:duplicate');
  if (duplicate.status !== 'accepted') throw new Error(duplicate.reason);
  for (const event of duplicate.events) {
    sequence += 1;
    events.push({ sequence, event });
  }
  applyAll(duplicate.events);
  const refusedReview = handleRegisterInvention({
    command: {
      id: 'golden:refused',
      simulationId: 'w2b-county-v3',
      actorId: researcher,
      issuedAt: 4,
      payload: {
        spec: { ...spec, technique: { technique: 0.7 } },
        kind: 'recipe-variant',
        secrecy: 'public',
        trialFactId: 'trial-1',
        rootArtifactIds: ['recipe:noodles'],
        fee: 20,
        treasuryAccountId: 'town',
      },
    },
    projection,
    review: () => ({ ok: false, reason: 'T1-arbitrage' }),
    nextSequence: sequence + 1,
  });
  if (refusedReview.status !== 'accepted') throw new Error(refusedReview.reason);
  for (const event of refusedReview.events) {
    sequence += 1;
    events.push({ sequence, event });
  }
  applyAll(refusedReview.events);

  // A month of mastery, a tier advance, a taught copy and a licence.
  sequence += 1;
  const openingReading = {
    version: 'craft-mastery-v1',
    residentId: researcher,
    occupation: '厨师',
    tier: 'general',
    mastery: 0.9,
    floor: 0.4,
    projectedNextDeclineAt: 30 * DAY,
  };
  events.push(
    recorded(sequence, 0, 'MasterySettled', {
      period: '2024-01',
      readings: [openingReading],
      at: 0,
    }),
  );
  applyAll([events.at(-1)!.event]);

  const settle = handleSettleMasteryMonth({
    command: {
      id: 'golden:mastery',
      simulationId: 'w2b-county-v3',
      actorId: researcher,
      issuedAt: 30 * DAY,
      payload: { terms: masteryTerms, period: '2024-02', daysPerMonth: 30 },
    },
    projection,
    nextSequence: sequence + 1,
  });
  if (settle.status !== 'accepted') throw new Error(settle.reason);
  for (const event of settle.events) {
    sequence += 1;
    events.push({ sequence, event });
  }
  applyAll(settle.events);

  const advance = handleAdvanceMasteryTier({
    command: {
      id: 'golden:advance',
      simulationId: 'w2b-county-v3',
      actorId: researcher,
      issuedAt: 31 * DAY,
      payload: {
        residentId: researcher,
        occupation: '厨师',
        toTier: 'professional',
        terms: masteryTerms,
      },
    },
    projection,
    nextSequence: sequence + 1,
  });
  if (advance.status !== 'accepted') throw new Error(advance.reason);
  for (const event of advance.events) {
    sequence += 1;
    events.push({ sequence, event });
  }
  applyAll(advance.events);

  const artifactId = Object.keys(
    (projection as unknown as { w2bRegistry: { registry: { records: Record<string, unknown> } } })
      .w2bRegistry.registry.records,
  )[0]!;
  const taught = handleTeachKnowledge({
    command: {
      id: 'golden:teach',
      simulationId: 'w2b-county-v3',
      actorId: researcher,
      issuedAt: 32 * DAY,
      payload: {
        copyId: 'copy-1',
        artifactId,
        parentArtifactId: 'recipe:noodles',
        teacherId: researcher,
        learnerId: learner,
        parentTechnique: { technique: 0.5 },
        terms: transferTerms,
        seed: fixture.seed,
        fee: 10,
      },
    },
    projection,
    nextSequence: sequence + 1,
  });
  if (taught.status !== 'accepted') throw new Error(taught.reason);
  for (const event of taught.events) {
    sequence += 1;
    events.push({ sequence, event });
  }
  applyAll(taught.events);

  const licensed = handleLicenseKnowledge({
    command: {
      id: 'golden:license',
      simulationId: 'w2b-county-v3',
      actorId: researcher,
      issuedAt: 33 * DAY,
      payload: { licenseId: 'license-1', artifactId, holderId: licensee, fee: 5 },
    },
    projection,
    nextSequence: sequence + 1,
  });
  if (licensed.status !== 'accepted') throw new Error(licensed.reason);
  for (const event of licensed.events) {
    sequence += 1;
    events.push({ sequence, event });
  }
  applyAll(licensed.events);

  // Contacts: a reply right, an introduction and mutual entry.
  pushWorld(34 * DAY, 'ContactAdded', {
    ownerId: learner,
    contactId: researcher,
    source: 'inbound-reply-right',
    sourceFactId: 'message-1',
    addedAt: 34 * DAY,
  });
  pushWorld(35 * DAY, 'IntroductionProposed', {
    introductionId: 'intro-1',
    introducerId: researcher,
    partyIds: [learner, licensee],
    factRefs: ['message-1'],
    proposedAt: 35 * DAY,
  });
  pushWorld(36 * DAY, 'IntroductionAccepted', { introductionId: 'intro-1', at: 36 * DAY });

  // A place notice at the tea house, withdrawn by its controller.
  pushWorld(37 * DAY, 'PlaceNoticePosted', {
    noticeId: 'notice-1',
    placeId: 'tea-house',
    authorId: learner,
    postedAt: 37 * DAY,
    expiresAt: 44 * DAY,
    body: 'selling grain, ask for me',
    contactId: learner,
  });
  pushWorld(38 * DAY, 'PlaceNoticeWithdrawn', {
    noticeId: 'notice-1',
    withdrawnBy: 'tea-house',
    at: 38 * DAY,
  });

  // Two bounded encounters.
  pushWorld(39 * DAY, 'EncounterRecorded', {
    residentId: researcher,
    otherId: learner,
    placeId: 'tea-house',
    at: 39 * DAY,
  });
  pushWorld(40 * DAY, 'EncounterRecorded', {
    residentId: researcher,
    otherId: learner,
    placeId: 'tea-house',
    at: 40 * DAY,
  });

  return { events, infoEvents, batchTaste };
}

function runScript(): ScriptResult {
  const { events, infoEvents, batchTaste } = script();
  let world = baseWorld();
  for (const { event } of events) world = applyWorldEvent(world, event);
  // The opening book is a founding input; every later contact fact folds over it.
  const fixture = w2bCountyFixture();
  const byHousehold = new Map<string, string[]>();
  for (const person of fixture.people)
    byHousehold.set(person.householdId, [
      ...(byHousehold.get(person.householdId) ?? []),
      person.id,
    ]);
  const relations = [...byHousehold.values()].flatMap((members) =>
    members.flatMap((ownerId) =>
      members
        .filter((contactId) => contactId !== ownerId)
        .map((contactId) => ({
          ownerId,
          contactId,
          source: 'family' as const,
          sourceFactId: `opening:${ownerId}:${contactId}`,
          at: 0,
        })),
    ),
  );
  const family = openingContactsState(relations);
  let info: OpenSocietyW2bState = { families: { contacts: family } };
  for (const fact of infoEvents) {
    const typed = { type: fact.type, payload: fact.payload } as unknown as Parameters<
      typeof applyW2bStateEvent
    >[1];
    info = applyW2bStateEvent(info, typed);
  }
  const registry = registryStateOf(world)!.registry;
  const artifactId = Object.keys(registry.records)[0]!;
  const contacts = info.families.contacts!;
  const researcher = fixture.people[0]!.id;
  const learner = fixture.people[1]!.id;
  const licensee = fixture.people[2]!.id;
  const stranger = fixture.people.find(
    (person) => person.householdId !== fixture.people[1]!.householdId,
  )!.id;
  const readings = masteryStateOf(world)!.readings;
  const reading = readings[`${researcher}/厨师`]!;
  const notices = noticesReadableAt(info.families.placeNotices!, {
    placeId: 'tea-house',
    readerPlaceId: 'tea-house',
    at: 39 * DAY,
  });
  const encounters = encounterRecallFragments(info.families.encounters!, researcher, {
    version: 'encounter-recall-v1',
    maxFragments: 5,
  });
  const balances =
    Object.values(world.agents).reduce((total, agent) => total + agent.balance, 0) +
    (world.treasury ?? 0);
  return {
    world,
    info,
    checks: {
      trialConsumedFlour: world.agents[researcher]!.inventory['flour'] ?? -1,
      trialProducedNoodles: world.agents[researcher]!.inventory['noodles'] ?? -1,
      batchTaste,
      registeredArtifacts: Object.keys(registry.records).length,
      lineageDepth: artifactDepth(
        { records: registry.records, rootArtifactIds: new Set(['recipe:noodles']) },
        artifactId,
      ),
      lineageIntact: lineageIsIntact({
        records: registry.records,
        rootArtifactIds: new Set(['recipe:noodles']),
      }),
      taughtHolding: registry.holdings[`${learner}/${artifactId}`] !== undefined,
      licensedHolding: registry.holdings[`${licensee}/${artifactId}`] !== undefined,
      mastery: reading.mastery,
      tier: reading.tier,
      floor: reading.floor,
      balances,
      messageWithoutContact: directMessageDecision(contacts, {
        senderId: stranger,
        recipientId: learner,
        channel: 'direct',
      }).accepted,
      replyRight: directMessageDecision(contacts, {
        senderId: learner,
        recipientId: researcher,
        channel: 'direct',
      }).accepted,
      counterReachable: directMessageDecision(contacts, {
        senderId: licensee,
        recipientId: 'noodle-shop',
        channel: 'counter',
      }).accepted,
      introduced: contactsInBook(contacts, learner).includes(licensee),
      noticeReadable: notices.length,
      encounterCount: encounters[0]?.metCount ?? 0,
      encounterOther: encounters[0]?.otherId ?? 'none',
    },
  };
}

describe('W2b golden-town v3 end-to-end script', () => {
  test('the 24-person fixture is the scripted base', () => {
    expect(w2bCountyFixture().people.length).toBe(24);
    expect(w2bCountyFixture().people[0]!.id).toBeTruthy();
  });

  test('every block-3 feature stays default-off and the off state carries no W2b slice', () => {
    const rows = FEATURE_REGISTRY.filter((row) => W2B_FEATURE_KEYS.includes(row.key as never));
    expect(rows).toHaveLength(W2B_FEATURE_KEYS.length);
    for (const row of rows) expect(row.enabledByDefault).toBe(false);
    const world = baseWorld();
    expect(Object.keys(world).filter((key) => key.startsWith('w2b'))).toEqual([]);
    expect(contactsInBook({}, 'r-a')).toEqual([]);
  });

  test('the scripted journal proves each block-3 invariant', () => {
    const result = runScript();
    expect(result.checks).toMatchObject({
      trialConsumedFlour: 16,
      trialProducedNoodles: 4,
      registeredArtifacts: 1,
      lineageDepth: 1,
      lineageIntact: true,
      taughtHolding: true,
      licensedHolding: true,
      mastery: 0.825,
      tier: 'professional',
      floor: 0.7,
      balances: 24 * 500,
      messageWithoutContact: false,
      replyRight: true,
      counterReachable: true,
      introduced: true,
      noticeReadable: 0,
      encounterCount: 2,
    });
    expect(Number(result.checks['batchTaste'])).toBeGreaterThanOrEqual(0);
    expect(Number(result.checks['batchTaste'])).toBeLessThanOrEqual(1);
    expect(result.checks['encounterOther']).toBe(w2bCountyFixture().people[1]!.id);
  });

  test('replaying the same journal from genesis is byte-identical', () => {
    const first = runScript();
    const second = runScript();
    expect(
      canonicalJsonDigest({ world: first.world, info: first.info, checks: first.checks }),
    ).toBe(canonicalJsonDigest({ world: second.world, info: second.info, checks: second.checks }));
  });

  test('the definition landscape passes T5–T9 before a v2b town may found research', () => {
    const results = auditResearchLandscape(
      { roughnessMin: 0.02, roughnessMax: 0.05, minimumDiscoveries: 3, budgets: [20, 40, 80] },
      w2bCountyFixture().seed,
    );
    expect(results.filter((result) => !result.ok)).toEqual([]);
  });

  test('the worker review refuses a money pump before the registry decision', () => {
    const result = reviewInventionSpec({
      spec,
      law,
      dimensions,
      inputs: [{ commodity: 'flour', quantity: 4, coordinates: { taste: 0.8 } }],
      outputCommodity: 'noodles',
      quantity: 4,
      mastery: 0.825,
      seed: w2bCountyFixture().seed,
      trialId: 'trial-1',
      priceOf: (commodity) => (commodity === 'flour' ? 1 : 3),
    });
    expect(result).toMatchObject({ ok: false, reason: 'T1-arbitrage' });
  });
});
