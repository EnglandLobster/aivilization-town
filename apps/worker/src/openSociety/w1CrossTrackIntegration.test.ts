/**
 * W1 cross-track integration (Wave 1b close-out).
 *
 * This is the one test that exercises the seams between tracks rather than a track in isolation:
 * the county definition through the audit/gate and `init`, Track C's real qualification and lien
 * ports asked by Track A and Track E, Track B's dining service reserving on Track A's real session
 * calendar, and the write-side events of A/B/C/D/E read back by Track O's ACL, `w1` view and
 * `vitality-v1`.
 *
 * It is script evidence. It starts no model, sends no resident turn and says nothing about a
 * mature run.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import {
  COUNTY_TOWN_2024_DEFINITION,
  COUNTY_PROCESS_RECIPES,
  TOWN_DEFINITION_V0,
} from '@aivilization/content';
import {
  applyProcessV2Event,
  decideProcessV2,
  type ProcessRecipeV2,
  type ProcessSessionRecord,
  type ProcessV2Policy,
  type ProcessV2State,
} from '@aivilization/materials';
import { createSkillTierLedger } from '@aivilization/society';
import { createLandTenureLedger, type LandParcel, type LeaseTerms } from '@aivilization/premises';
import { createPledgeLedger } from '@aivilization/credit';
import {
  applyWorldEvent,
  auditTownDefinitionV2,
  beginProjectionDraft,
  endProjectionDraft,
  handleAgentSetStandingOrderCommand,
  handleStandingOrderCheckpoint,
  handleAgentRegisterPledgeCommand,
  handleAgentReleasePledgeCommand,
  handleLeaseTransferCommand,
  handleDiningServiceCommand,
  handleAgentTradePortCommand,
  handleAgentCloseReportPeriodCommand,
  handleAgentEarnQualificationCommand,
  planDefinitionTransferEvents,
  w1RealPorts,
  type WorldEvent,
} from '@aivilization/world';
import { asAgentId, createEventEnvelope, replayEvents } from '@aivilization/sim-core';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import { productionProcessV2PolicyOf } from './productionProcessV2/policy';
import { skillTiersV1Policy } from './skillTiersV1';
import { createHash } from 'node:crypto';
import { computeVitalityReport } from '@aivilization/observability/vitality';
import { createTownObserver } from './observation/live/service';
import { readObservationFactsV2 } from './observation/facts';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const DAY = 24 * 60 * 60 * 1_000;
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const skillPolicy = skillTiersV1Policy(COUNTY_TOWN_2024_DEFINITION.w1!.skills);

function command(overrides: Record<string, unknown>, at = 1) {
  return { id: 'cmd', issuedAt: at, payload: overrides };
}

describe('county-town-2024-v1 through audit and init', () => {
  test('passes definition-audit-v2 with zero errors and founds a town', () => {
    const report = auditTownDefinitionV2({ definition: COUNTY_TOWN_2024_DEFINITION });
    expect(report.gate.declared).toBe(true);
    expect(report.counts.error).toBe(0);

    const root = tempRoot('w1-county-init-');
    const manifest = createTownManifest({ definition: COUNTY_TOWN_2024_DEFINITION });
    const runtime = new OpenSocietyRuntime(root, manifest);
    try {
      expect(runtime.manifest.provenance.townDefinition).toContain('county-town-2024-v1@');
      expect(Object.keys(runtime.state.world.agents)).toHaveLength(120);
      // A W1 definition explicitly enables process-v2, so the founded town carries its state and
      // the enabling fact is in the journal (a pre-W1 town still has none).
      expect(runtime.state.world.materials?.processV2).toBeDefined();
      expect(runtime.state.w1).toBeDefined();
    } finally {
      runtime.close();
    }
  });

  test('v0 declares no gate and is never audited as a W1 definition', () => {
    expect(TOWN_DEFINITION_V0.w1).toBeUndefined();
    const v0Report = auditTownDefinitionV2({ definition: TOWN_DEFINITION_V0 });
    expect(v0Report.gate.declared).toBe(false);
  });
});

describe('the real W1 ports bind Track C into Track A and Track E', () => {
  test('Track A asks the real qualification register for a tier and refuses a lower one', () => {
    const base = createSkillTierLedger(skillPolicy, []);
    const earned = handleAgentEarnQualificationCommand({
      command: command({
        kind: 'exam',
        residentId: 'r-skill',
        industryTag: 'food-processing',
        tier: 'skilled',
        examId: 'exam-1',
        passed: true,
      }),
      ledger: base,
    });
    expect(earned.accepted).toBe(true);
    if (!earned.accepted) return;

    const ports = w1RealPorts({ skills: earned.next, pledges: createPledgeLedger() });
    expect(ports.qualifications.tierFor('r-skill', 'food-processing')).toBe('skilled');
    expect(ports.qualifications.tierFor('r-other', 'food-processing')).toBeUndefined();

    const recipe = COUNTY_PROCESS_RECIPES.recipes.find((entry) => entry.id === 'mill-flour')!;
    const policy: ProcessV2Policy = {
      version: 'production-process-v2',
      recipes: COUNTY_PROCESS_RECIPES,
      maxOpenSessions: 8,
      spoilageCheckpointMs: DAY,
    };
    const state = applyProcessV2Event(undefined, { type: 'MaterialProcessV2Enabled', policy });
    const withTool = applyProcessV2Event(state, {
      type: 'DurableBatchAdded',
      batch: {
        batchId: 'tool-1',
        commodity: '工具',
        quantity: 1,
        durability: 100,
        durabilityMax: 100,
        acquiredAt: 0,
        ownerId: 'r-skill',
        stationId: 'mill',
      },
    });
    const held = decideProcessV2(
      withTool,
      {
        type: 'start-process',
        sessionId: 'session-skilled',
        processId: 'mill-flour',
        actorId: 'r-skill',
        stationId: 'mill',
        siteSlot: 0,
        toolBatchIds: ['tool-1'],
      },
      1,
      {
        inventoryOf: () => recipe.inputs,
        present: () => true,
        skillTier: (actorId, tag) => ports.qualifications.tierFor(actorId, tag),
        toolInPlace: () => true,
      },
    );
    expect(held.accepted).toBe(true);

    const noTier = decideProcessV2(
      withTool,
      {
        type: 'start-process',
        sessionId: 'session-other',
        processId: 'mill-flour',
        actorId: 'r-other',
        stationId: 'mill',
        siteSlot: 1,
        toolBatchIds: ['tool-1'],
      },
      1,
      {
        inventoryOf: () => recipe.inputs,
        present: () => true,
        skillTier: (actorId, tag) => ports.qualifications.tierFor(actorId, tag),
        toolInPlace: () => true,
      },
    );
    expect(noTier).toEqual({ accepted: false, reason: 'process-skill-tier-unknown' });
  });

  test('a pledged lease and a pledged tool batch are refused until the same pledge is released', () => {
    const parcel: LandParcel = {
      version: 'land-tenure-v1',
      parcelId: 'parcel-integration',
      owner: 'public',
      areaSqm: 100,
      use: 'workshop',
    };
    const lease: LeaseTerms = {
      version: 'land-tenure-v1',
      leaseId: 'lease-integration',
      parcelId: parcel.parcelId,
      lessorId: 'public',
      lesseeId: 'r-debtor',
      use: 'workshop',
      from: 0,
      to: 100 * DAY,
      rentPerPeriod: 1,
      due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: DAY, graceMs: 0 },
      transferable: true,
      subleaseAllowed: true,
    };
    const land = createLandTenureLedger([parcel], [lease]);
    const pledge = handleAgentRegisterPledgeCommand({
      command: command({
        pledgeId: 'pledge-integration',
        assetId: lease.leaseId,
        assetKind: 'lease',
        debtorId: 'r-debtor',
        lenderId: 'r-lender',
        value: 10,
      }),
      ledger: createPledgeLedger(),
    });
    expect(pledge.accepted).toBe(true);
    if (!pledge.accepted) return;
    const pledged = w1RealPorts({
      skills: createSkillTierLedger(skillPolicy),
      pledges: pledge.next,
    });
    expect(
      handleLeaseTransferCommand({
        ledger: land,
        leaseId: lease.leaseId,
        fromId: 'r-debtor',
        toId: 'r-buyer',
        at: 2,
        lien: pledged.lien,
      }),
    ).toEqual({ accepted: false, reason: 'lease:pledged' });

    const released = handleAgentReleasePledgeCommand({
      ledger: pledge.next,
      pledgeId: 'pledge-integration',
      at: 3,
    });
    expect(released.accepted).toBe(true);
    if (!released.accepted) return;
    const free = w1RealPorts({
      skills: createSkillTierLedger(skillPolicy),
      pledges: released.next,
    });
    expect(
      handleLeaseTransferCommand({
        ledger: land,
        leaseId: lease.leaseId,
        fromId: 'r-debtor',
        toId: 'r-buyer',
        at: 4,
        lien: free.lien,
      }).accepted,
    ).toBe(true);
  });

  test('a pledged tool batch and a pledged inventory batch block a process until both are released', () => {
    const policy: ProcessV2Policy = {
      version: 'production-process-v2',
      recipes: {
        version: 'production-process-v2',
        recipes: [
          {
            version: 'production-process-v2',
            id: 'work',
            inputs: {},
            outputs: {},
            byproducts: {},
            skillRequirements: [{ tier: 'general', workMs: 1_000 }],
            siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
            tools: [{ commodity: 'tool-x', wearPerSession: 10 }],
            industryTag: 'tag-a',
          },
        ],
      },
      maxOpenSessions: 8,
      spoilageCheckpointMs: DAY,
    };
    let state = applyProcessV2Event(undefined, { type: 'MaterialProcessV2Enabled', policy });
    state = applyProcessV2Event(state, {
      type: 'DurableBatchAdded',
      batch: {
        batchId: 'tool-batch',
        commodity: 'tool-x',
        quantity: 1,
        durability: 100,
        durabilityMax: 100,
        acquiredAt: 0,
        ownerId: 'r-debtor',
        stationId: 'station',
      },
    });
    state = applyProcessV2Event(state, {
      type: 'PerishableBatchAdded',
      batch: {
        batchId: 'stock-batch',
        commodity: 'grain',
        quantity: 5,
        producedAt: 0,
        expiresAt: 100 * DAY,
        ownerId: 'r-debtor',
      },
    });
    let pledges = createPledgeLedger();
    for (const [assetId, assetKind, value] of [
      ['tool-batch', 'durable-batch', 95],
      ['stock-batch', 'inventory-batch', 4],
    ] as const) {
      const registered = handleAgentRegisterPledgeCommand({
        command: command({
          pledgeId: `pledge-${assetId}`,
          assetId,
          assetKind,
          debtorId: 'r-debtor',
          lenderId: 'r-lender',
          value,
        }),
        ledger: pledges,
      });
      expect(registered.accepted).toBe(true);
      if (!registered.accepted) return;
      pledges = registered.next;
    }
    const pledged = w1RealPorts({ skills: createSkillTierLedger(skillPolicy), pledges });
    const ports = {
      inventoryOf: () => ({ grain: 5 }),
      present: () => true,
      skillTier: () => 'general' as const,
      toolInPlace: () => true,
      mayConsume: (assetId: string, remaining?: number) =>
        pledged.lien.mayMove(assetId, remaining).allowed,
    };
    expect(
      decideProcessV2(
        state,
        {
          type: 'start-process',
          sessionId: 'session-tool',
          processId: 'work',
          actorId: 'r-debtor',
          stationId: 'station',
          siteSlot: 0,
          toolBatchIds: ['tool-batch'],
        },
        1,
        ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-tool-pledged:tool-batch' });
    expect(
      decideProcessV2(
        state,
        {
          type: 'consume-perishable',
          ownerId: 'r-debtor',
          commodity: 'grain',
          quantity: 2,
          at: 1,
        },
        1,
        ports,
      ),
    ).toEqual({ accepted: false, reason: 'process-input-pledged:stock-batch' });

    let released = pledges;
    for (const pledgeId of ['pledge-tool-batch', 'pledge-stock-batch']) {
      const result = handleAgentReleasePledgeCommand({
        ledger: released,
        pledgeId,
        at: 2,
      });
      expect(result.accepted).toBe(true);
      if (!result.accepted) return;
      released = result.next;
    }
    const free = w1RealPorts({ skills: createSkillTierLedger(skillPolicy), pledges: released });
    const freePorts = {
      ...ports,
      mayConsume: (assetId: string, remaining?: number) =>
        free.lien.mayMove(assetId, remaining).allowed,
    };
    expect(
      decideProcessV2(
        state,
        {
          type: 'start-process',
          sessionId: 'session-tool',
          processId: 'work',
          actorId: 'r-debtor',
          stationId: 'station',
          siteSlot: 0,
          toolBatchIds: ['tool-batch'],
        },
        1,
        freePorts,
      ).accepted,
    ).toBe(true);
    expect(
      decideProcessV2(
        state,
        {
          type: 'consume-perishable',
          ownerId: 'r-debtor',
          commodity: 'grain',
          quantity: 2,
          at: 1,
        },
        1,
        freePorts,
      ).accepted,
    ).toBe(true);
  });
});

describe('Track B dining reserves on Track A’s real session calendar', () => {
  test('an overlapping kitchen or seat lane is refused and a free interval is accepted', () => {
    const policy: ProcessV2Policy = {
      version: 'production-process-v2',
      recipes: {
        version: 'production-process-v2',
        recipes: [
          {
            version: 'production-process-v2',
            id: 'cook',
            inputs: {},
            outputs: {},
            byproducts: {},
            skillRequirements: [{ tier: 'general', workMs: 1_000 }],
            siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 1_000 },
            tools: [],
            industryTag: 'catering',
          },
        ],
      },
      maxOpenSessions: 8,
      spoilageCheckpointMs: DAY,
    };
    let state: ProcessV2State = applyProcessV2Event(undefined, {
      type: 'MaterialProcessV2Enabled',
      policy,
    });
    const occupied: ProcessSessionRecord = {
      sessionId: 'cook-1',
      processId: 'cook',
      actorId: 'chef-1',
      stationId: 'kitchen-1',
      siteSlot: 0,
      slots: 1,
      startedAt: 0,
      endsAt: 1_000,
      workMs: 1_000,
      skillTier: 'general',
      toolBatchIds: [],
      inputsHeld: {},
      status: 'active',
    };
    state = applyProcessV2Event(state, { type: 'ProcessSessionStarted', session: occupied });
    const ports = w1RealPorts({
      skills: createSkillTierLedger(skillPolicy),
      pledges: createPledgeLedger(),
      processState: state,
    });
    expect(ports.processSessions).toBeDefined();

    const terms = {
      version: 'dining-service-v1' as const,
      orderId: 'meal-1',
      sellerId: 'noodle-shop',
      customerId: 'r-customer',
      chefId: 'chef-1',
      processId: 'cook',
      outputCommodity: '一碗面',
      quantity: 1,
      unitPrice: 12,
      seatStationId: 'seat-1',
      seatSlot: 0,
      kitchenStationId: 'kitchen-1',
      stoveSlot: 0,
      from: 0,
      to: 1_000,
      experience: { hot: true, freshlyMade: true, seated: true },
    };
    const clash = handleDiningServiceCommand({
      command: {
        id: 'dining-1',
        simulationId: 'sim-county',
        issuedAt: 0,
        actorId: 'r-customer',
        terms,
      },
      port: ports.processSessions!,
      nextSequence: 1,
    });
    expect(clash.accepted).toBe(false);

    const later = handleDiningServiceCommand({
      command: {
        id: 'dining-2',
        simulationId: 'sim-county',
        issuedAt: 2_000,
        actorId: 'r-customer',
        terms: { ...terms, orderId: 'meal-2', from: 2_000, to: 3_000 },
      },
      port: ports.processSessions!,
      nextSequence: 1,
    });
    expect(later.accepted).toBe(true);
    // The second customer wants the same seat while the first meal still occupies it.
    const second = handleDiningServiceCommand({
      command: {
        id: 'dining-3',
        simulationId: 'sim-county',
        issuedAt: 2_500,
        actorId: 'r-customer-2',
        terms: {
          ...terms,
          orderId: 'meal-3',
          customerId: 'r-customer-2',
          from: 2_500,
          to: 3_500,
        },
      },
      port: ports.processSessions!,
      nextSequence: 1,
    });
    expect(second).toEqual({ accepted: false, reason: 'dining-seat-taken' });
  });
});

describe('the complete cross-track chain reads back through Track O', () => {
  test('A/B/C/D/E facts translate, the w1 view appears and sign 7 gets a real rate', () => {
    const root = tempRoot('w1-cross-chain-');
    const manifest = createTownManifest({ definition: COUNTY_TOWN_2024_DEFINITION });
    const runtime = new OpenSocietyRuntime(root, manifest);
    const [buyerId, sellerId] = manifest.residents.map((resident) => resident.id) as [
      string,
      string,
    ];
    let request = 0;
    const commitEvents = (worldEvents: readonly WorldEvent[], at: number): void => {
      request += 1;
      runtime.journal.commit({
        actorId: 'operator',
        requestId: `w1-chain-${request}`,
        fingerprint: `w1-chain-fingerprint-${request}`,
        capability: 'w1-cross-track-integration',
        result: { ok: true, revision: runtime.state.revision + 1, simulationTime: at },
        effects: { worldEvents },
      });
    };
    try {
      // Track A: one real process output through the existing materials commit wrapper.
      const policy = productionProcessV2PolicyOf(COUNTY_TOWN_2024_DEFINITION)!;
      const processState = applyProcessV2Event(undefined, {
        type: 'MaterialProcessV2Enabled',
        policy,
      });
      const recipe = policy.recipes.recipes.find(
        (entry: ProcessRecipeV2) => entry.id === 'grow-rice',
      )!;
      const start = decideProcessV2(
        processState,
        {
          type: 'start-process',
          sessionId: 'process-1',
          processId: recipe.id,
          actorId: buyerId,
          stationId: 'field',
          siteSlot: 0,
        },
        0,
        {
          inventoryOf: () => recipe.inputs,
          present: () => true,
          skillTier: () => 'general',
          toolInPlace: () => true,
        },
      );
      expect(start.accepted).toBe(true);
      if (!start.accepted) return;
      const started = start.events.reduce(applyProcessV2Event, processState);
      const ending = started.sessions['process-1']!.endsAt;
      const done = decideProcessV2(
        started,
        { type: 'complete-process', sessionId: 'process-1', at: ending },
        ending,
        {
          inventoryOf: () => ({}),
          present: () => true,
          skillTier: () => 'general',
          toolInPlace: () => true,
        },
      );
      expect(done.accepted).toBe(true);
      if (!done.accepted) return;
      const inputs: Record<string, number> = { ...recipe.inputs, 面粉: 2 };
      const processWrapper = createEventEnvelope({
        id: 'process-commit',
        simulationId: manifest.simulationId,
        type: 'ResidentMaterialsCommitted',
        occurredAt: 0,
        sequence: runtime.state.worldSequence + 1 + Object.keys(inputs).length,
        payload: {
          policyVersion: 'resident-materials-v2' as const,
          events: [
            ...start.events,
            ...done.events,
            {
              type: 'PerishableBatchAdded' as const,
              batch: {
                batchId: 'batch-spoil-1',
                commodity: '面粉',
                quantity: 2,
                producedAt: 0,
                expiresAt: 1_000,
                ownerId: buyerId,
              },
            },
            {
              type: 'BatchSpoiled' as const,
              batchId: 'batch-spoil-1',
              commodity: '面粉',
              quantity: 1,
              at: 2_000,
              ownerId: buyerId,
              processId: 'grow-rice',
            },
          ],
        },
      });
      const inputEvents = Object.entries(inputs).map(([itemName, delta], index) =>
        createEventEnvelope({
          id: `process-input-${index}`,
          simulationId: manifest.simulationId,
          type: 'InventoryChanged',
          occurredAt: 0,
          sequence: runtime.state.worldSequence + 1 + index,
          payload: {
            agentId: asAgentId(buyerId),
            itemName,
            delta,
            reason: 'w1-integration-fixture-input',
          },
        }),
      );
      const sellerStockEvent = createEventEnvelope({
        id: 'seller-stock',
        simulationId: manifest.simulationId,
        type: 'InventoryChanged',
        occurredAt: 0,
        sequence: runtime.state.worldSequence + 2 + Object.keys(inputs).length,
        payload: {
          agentId: asAgentId(sellerId),
          itemName: '面粉',
          delta: 10,
          reason: 'w1-integration-fixture-seller-stock',
        },
      });
      commitEvents([...inputEvents, processWrapper, sellerStockEvent], 0);

      // Track B: a standing-order execution with its balanced buyer->seller transfer.
      const orderId = 'order-chain';
      const terms = {
        version: 'standing-orders-v1' as const,
        orderId,
        buyerId,
        sellerId,
        commodity: '面粉',
        triggerStockBelow: 5,
        targetQuantity: 2,
        maxUnitPrice: 10,
        dailyBudget: 100,
        totalBudget: 100,
        expiresAt: 30 * DAY,
        due: {
          version: 'due-schedule-v1' as const,
          cadence: 'daily' as const,
          firstDueAt: DAY,
          graceMs: 0,
        },
      };
      const set = handleAgentSetStandingOrderCommand({
        command: {
          id: 'order-set',
          simulationId: manifest.simulationId,
          issuedAt: 1,
          actorId: buyerId,
          payload: { action: 'set', terms },
        },
        ledger: { version: 'standing-orders-v1', orders: {} },
        nextSequence: runtime.state.worldSequence + 1,
      });
      expect(set.accepted).toBe(true);
      if (!set.accepted) return;
      const checkpoint = handleStandingOrderCheckpoint({
        ledger: set.next,
        at: DAY,
        simulationId: manifest.simulationId,
        requestId: 'order-checkpoint',
        nextSequence: runtime.state.worldSequence + 2,
        contexts: () => ({
          at: DAY,
          dayIndex: 1,
          buyerStock: 0,
          sellerOpen: true,
          sellerStock: 10,
          unitPrice: 6,
        }),
        accountOf: (partyId) => (partyId === sellerId ? 'agent' : 'agent'),
      });
      expect(checkpoint.events).toHaveLength(1);
      commitEvents([...set.events, ...checkpoint.events], DAY);

      // Track B: a served meal through Track A's real calendar.
      const kitchenPolicy = productionProcessV2PolicyOf(COUNTY_TOWN_2024_DEFINITION)!;
      const freeState = applyProcessV2Event(undefined, {
        type: 'MaterialProcessV2Enabled',
        policy: kitchenPolicy,
      });
      const dining = handleDiningServiceCommand({
        command: {
          id: 'dining-chain',
          simulationId: manifest.simulationId,
          issuedAt: 2 * DAY,
          actorId: buyerId,
          terms: {
            version: 'dining-service-v1',
            orderId: 'meal-chain',
            sellerId,
            customerId: buyerId,
            chefId: sellerId,
            processId: 'cook-bowl-noodles',
            outputCommodity: '一碗面',
            quantity: 1,
            unitPrice: 12,
            seatStationId: 'seat-1',
            seatSlot: 0,
            kitchenStationId: 'kitchen-1',
            stoveSlot: 0,
            from: 2 * DAY,
            to: 2 * DAY + 1_000,
            experience: { hot: true, freshlyMade: true, seated: true },
          },
        },
        port: w1RealPorts({
          skills: createSkillTierLedger(skillPolicy),
          pledges: createPledgeLedger(),
          processState: freeState,
        }).processSessions!,
        nextSequence: runtime.state.worldSequence + 1,
      });
      expect(dining.accepted).toBe(true);
      if (!dining.accepted) return;
      commitEvents([dining.event], 2 * DAY);

      // Track C: a pledge fact on the elected lease.
      const pledge = handleAgentRegisterPledgeCommand({
        command: command(
          {
            pledgeId: 'pledge-chain',
            assetId: 'lease-chain',
            assetKind: 'lease',
            debtorId: buyerId,
            lenderId: sellerId,
            value: 10,
          },
          3 * DAY,
        ),
        ledger: createPledgeLedger(),
      });
      expect(pledge.accepted).toBe(true);
      if (!pledge.accepted) return;
      const pledgeEvent = createEventEnvelope({
        id: 'pledge-chain-event',
        simulationId: manifest.simulationId,
        type: 'PledgeRegistered',
        occurredAt: 3 * DAY,
        sequence: runtime.state.worldSequence + 1,
        payload: {
          pledgeId: 'pledge-chain',
          assetId: 'lease-chain',
          assetKind: 'lease' as const,
          debtorId: buyerId,
          lenderId: sellerId,
          value: 10,
          at: 3 * DAY,
        },
      });
      commitEvents([pledgeEvent], 3 * DAY);

      // Track D: one seeded port import and one definition transfer.
      const port = handleAgentTradePortCommand({
        command: {
          id: 'port-chain',
          simulationId: manifest.simulationId,
          issuedAt: 4 * DAY,
          actorId: buyerId,
          payload: { commodity: '化肥', direction: 'import', quantity: 1 },
        },
        projection: runtime.state.world,
        nextSequence: runtime.state.worldSequence + 1,
        terms: COUNTY_TOWN_2024_DEFINITION.w1!.port,
        seed: manifest.seed,
        usage: {},
      });
      expect(port.status).toBe('accepted');
      if (port.status !== 'accepted') return;
      commitEvents([port.event], 4 * DAY);

      const transfers = planDefinitionTransferEvents({
        command: {
          id: 'transfer-chain',
          simulationId: manifest.simulationId,
          issuedAt: 30 * DAY,
          actorId: 'operator',
        },
        schedule: {
          version: 'definition-transfers-v1',
          currency: 'CNY',
          rules: [
            {
              ruleId: 'grant-chain',
              kind: 'superior-grant',
              cadence: 'monthly',
              fixedAmount: 1_000,
            },
          ],
        },
        at: 30 * DAY,
        eligiblePeople: 120,
        filledOffices: 0,
        nextSequence: runtime.state.worldSequence + 1,
      });
      expect(transfers).toHaveLength(1);
      commitEvents(transfers, 30 * DAY);

      // Track B reports: the closed period is a fact, not a second ledger.
      const report = handleAgentCloseReportPeriodCommand({
        command: {
          id: 'report-chain',
          simulationId: manifest.simulationId,
          issuedAt: 31 * DAY,
          actorId: buyerId,
          payload: {
            period: '2024-01',
            from: 0,
            to: 31 * DAY,
            enterpriseIds: ['noodle-shop'],
            householdIds: ['household-1'],
          },
        },
        currency: 'CNY',
        enterpriseEntries: [
          {
            entryId: 'pnl-revenue',
            enterpriseId: 'noodle-shop',
            at: DAY,
            account: 'revenue',
            amount: 120,
          },
          {
            entryId: 'pnl-wages',
            enterpriseId: 'noodle-shop',
            at: DAY,
            account: 'wages',
            amount: 40,
          },
        ],
        householdEntries: [
          {
            entryId: 'household-wage',
            householdId: 'household-1',
            at: DAY,
            category: 'wages',
            amount: 100,
          },
        ],
        enterpriseAuthorizationOf: () => ({ ownerId: buyerId }),
        householdAuthorizationOf: () => ({ ownerId: buyerId }),
        nextSequence: runtime.state.worldSequence + 1,
      });
      expect(report.accepted).toBe(true);
      if (!report.accepted) return;
      expect(report.enterprisePnl[0]?.net).toBe(80);
      expect(report.householdLedger[0]?.net).toBe(100);
      commitEvents([report.event], 31 * DAY);

      // Track O: read the same commits back through the v2 ACL.
      const observer = createTownObserver({ root });
      observer.refresh();
      const document = observer.document();
      expect(document.version.facts).toBe('observation-facts-v2');
      const w1 = document.w1;
      expect(w1).toBeDefined();
      expect(w1!.flows.length).toBeGreaterThanOrEqual(1);
      expect(w1!.standingOrders.length).toBeGreaterThanOrEqual(1);
      expect(w1!.transfers.length).toBeGreaterThanOrEqual(1);
      expect(w1!.reportPeriods.length).toBeGreaterThanOrEqual(1);
      expect(document.version.contract).toBe('society-observation-v1');

      // The ACL's own fold: local production from the process fact, imports from the port fact.
      const read = readBack(root);
      expect(read.untranslated).toBe(0);
      expect(read.stream.untranslated.byEventType).toEqual({});
      expect(read.localProduction).toEqual([{ commodity: '稻谷', quantity: 1 }]);
      expect(read.stream.facts.some((fact) => fact.kind === 'spoilage')).toBe(true);
      const reportVitality = computeVitalityReport({
        source: {
          townId: manifest.simulationId,
          seed: manifest.seed,
          manifestDigest: 'test',
          simulationTime: read.window.to,
          residentDays: read.population * 31,
        },
        window: read.window,
        facts: read.stream,
        currency: read.currency,
        population: read.population,
        dayLengthMs: DAY,
        simulatedDays: 31,
        evidence: 'script',
        localProduction: read.localProduction,
      });
      const imports = reportVitality.indicators.find(
        (entry) => entry.id === 'import-substitution',
      )!;
      expect(imports.measurement.status).toBe('measured');
      if (imports.measurement.status !== 'measured') return;
      expect(imports.measurement.value).toBeGreaterThan(0);
    } finally {
      runtime.close();
    }
  });
});

describe('copy-on-write keeps the projection bytes identical', () => {
  test('a v0 clock event and a W1 transfer apply the same with and without a draft', () => {
    const root = tempRoot('w1-cow-');
    const manifest = createTownManifest({ definition: COUNTY_TOWN_2024_DEFINITION });
    const runtime = new OpenSocietyRuntime(root, manifest);
    try {
      const initial = runtime.state.world;
      const clockEvent = createEventEnvelope({
        id: 'cow-clock',
        simulationId: manifest.simulationId,
        type: 'SimulationTimeAdvanced',
        occurredAt: 1,
        sequence: 1,
        payload: {
          previous: initial.clock,
          next: { ...initial.clock, now: initial.clock.now + 1_000 },
          deltaMs: 1_000,
        },
      });
      const transferEvent = createEventEnvelope({
        id: 'cow-transfer',
        simulationId: manifest.simulationId,
        type: 'DefinitionTransferPosted',
        occurredAt: 2,
        sequence: 2,
        payload: {
          ruleId: 'cow-grant',
          kind: 'superior-grant' as const,
          period: '2024-01',
          amount: 10,
          accountId: 'treasury:county',
          at: 2,
          transaction: createMoneyTransfer({
            transactionId: 'cow-transfer-txn',
            reason: 'definition-transfer',
            from: economicAccount('external', 'superior'),
            to: economicAccount('treasury', 'county'),
            amount: 10,
          }),
        },
      });
      const events: WorldEvent[] = [clockEvent, transferEvent];
      const clone = replayEvents(initial, events, applyWorldEvent);
      const draft = beginProjectionDraft();
      const cow = replayEvents(initial, events, applyWorldEvent);
      endProjectionDraft(draft);
      expect(digest(cow)).toBe(digest(clone));
    } finally {
      runtime.close();
    }
  });
});

describe('the W1 production entry and simulated-clock cadence', () => {
  test('a county town starts a process through the real command entry, advances it and reopens', () => {
    const root = tempRoot('w1-runtime-chain-');
    const manifest = createTownManifest({ definition: COUNTY_TOWN_2024_DEFINITION });
    const runtime = new OpenSocietyRuntime(root, manifest);
    const buyerId = manifest.residents[0]!.id;
    try {
      expect(runtime.w1).toBeDefined();
      const processV2 = runtime.state.world.materials?.processV2;
      expect(processV2).toBeDefined();
      const recipe = processV2!.policy.recipes.recipes.find(
        (entry: ProcessRecipeV2) => entry.id === 'grow-rice',
      )!;
      let request = 0;
      const give = Object.entries(recipe.inputs).map(([itemName, delta]) =>
        createEventEnvelope({
          id: `w1-input-${itemName}`,
          simulationId: manifest.simulationId,
          type: 'InventoryChanged',
          occurredAt: runtime.state.world.clock.now,
          sequence: runtime.state.worldSequence + 1 + request++,
          payload: {
            agentId: asAgentId(buyerId),
            itemName,
            delta,
            reason: 'w1-runtime-chain-input',
          },
        }),
      );
      runtime.journal.commit({
        actorId: 'operator',
        requestId: 'w1-runtime-chain-inputs',
        fingerprint: digest({ give }),
        capability: 'w1-runtime-chain-inputs',
        result: { ok: true, revision: runtime.state.revision + 1, simulationTime: 0 },
        effects: { worldEvents: give },
      });
      const stationId = runtime.state.world.agents[buyerId]!.locationId ?? 'field';
      const started = runtime.w1Command({
        actorId: buyerId,
        requestId: 'w1-runtime-start',
        command: 'start-process',
        payload: {
          type: 'start-process',
          sessionId: 'w1-session',
          processId: 'grow-rice',
          actorId: buyerId,
          stationId,
          siteSlot: 0,
        },
      });
      expect(started.ok, JSON.stringify(started)).toBe(true);
      const session = runtime.state.world.materials!.processV2!.sessions['w1-session']!;
      expect(session.status).toBe('active');
      let n = 0;
      while (runtime.state.world.clock.now < session.endsAt && n < 10) {
        const delta = Math.min(DAY, session.endsAt - runtime.state.world.clock.now);
        expect(runtime.advanceTime(delta, `w1-advance-${++n}`).ok).toBe(true);
      }
      expect(runtime.state.world.materials!.processV2!.sessions['w1-session']!.status).toBe(
        'completed',
      );
      // Cross the daily spoilage checkpoint through the simulated clock.
      expect(runtime.advanceTime(DAY, 'w1-spoilage').ok).toBe(true);
      expect(runtime.state.w1!.lastSpoilageCheckpointAt).toBeGreaterThanOrEqual(DAY);
      const committedSessions = runtime.state.world.materials!.processV2!.sessions;
      const before = {
        sessions: committedSessions,
        orders: runtime.state.w1!.standingOrders,
        pledges: runtime.state.w1!.pledges,
      };
      // The live committed state and a fresh genesis replay are the same state; the check throws
      // on any mismatch, and the commit count must match the live revision.
      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
      runtime.close();

      const reopened = new OpenSocietyRuntime(root, manifest);
      try {
        expect(reopened.state.world.materials!.processV2!.sessions).toEqual(before.sessions);
        expect(reopened.state.w1!.standingOrders).toEqual(before.orders);
        expect(reopened.state.w1!.pledges).toEqual(before.pledges);
      } finally {
        reopened.close();
      }
    } finally {
      try {
        runtime.close();
      } catch {
        // already closed above
      }
    }
  });

  test('a default v0 town keeps no W1 state and refuses the W1 command entry', () => {
    const root = tempRoot('w1-v0-zero-');
    const manifest = createTownManifest({ count: 2 });
    const runtime = new OpenSocietyRuntime(root, manifest);
    try {
      expect(runtime.state.w1).toBeUndefined();
      expect(runtime.state.world.materials?.processV2).toBeUndefined();
      expect(
        runtime.w1Command({
          actorId: manifest.residents[0]!.id,
          requestId: 'v0-w1',
          command: 'start-process',
          payload: {},
        }),
      ).toMatchObject({ ok: false, error: 'w1-not-enabled' });
    } finally {
      runtime.close();
    }
  });
});

/** The v2 read over a town root, matching what the operator CLI uses. */
function readBack(root: string) {
  const result = readObservationFactsV2(root);
  return {
    stream: result.stream,
    window: result.stream.window,
    currency: result.context.currency,
    population: result.context.population,
    localProduction: result.context.localProduction ?? [],
    untranslated: result.stream.untranslated.total,
  };
}
