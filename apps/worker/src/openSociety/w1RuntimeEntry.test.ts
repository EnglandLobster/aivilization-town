/**
 * The W1 application entry and simulated-clock cadences on a real county runtime (W1 round 2).
 *
 * Each test reproduces one review finding through `runtime.w1Command` and `runtime.advanceTime`
 * on `county-town-2024-v1`: cross-commodity wallets, batch-aware perishable delivery under a lien,
 * a partial port export of a pledged batch, the real mill's lane bound, caller identity, the
 * month-boundary transfers, the port's and the orders' daily resets and idempotent retries.
 *
 * Script evidence over synthetic fixtures; it starts no model and says nothing about a run.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_DEFINITION } from '@aivilization/content';
import type { ProcessV2Event } from '@aivilization/materials';
import { w1StationSlotsOf, type TownDefinition, type WorldEvent } from '@aivilization/world';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { definitionTransferAmount } from '@aivilization/economy';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { normalizeOpenSocietyState } from './state';
import type { OpenSocietyState } from './types';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function county(prefix: string) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  const manifest = createTownManifest({ definition: COUNTY_TOWN_2024_DEFINITION });
  return { root, manifest, runtime: new OpenSocietyRuntime(root, manifest) };
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Operator fixture: inventory deltas and process-v2 facts in one ordinary journal commit. */
function seed(
  runtime: OpenSocietyRuntime,
  requestId: string,
  input: {
    readonly inventory?: readonly [agentId: string, itemName: string, delta: number][];
    readonly materials?: readonly ProcessV2Event[];
  },
) {
  let sequence = runtime.state.worldSequence + 1;
  const at = runtime.state.world.clock.now;
  const events: WorldEvent[] = (input.inventory ?? []).map(([agentId, itemName, delta], index) =>
    createEventEnvelope({
      id: `${requestId}:inventory-${index}`,
      simulationId: runtime.manifest.simulationId,
      type: 'InventoryChanged',
      occurredAt: at,
      sequence: sequence++,
      payload: { agentId: asAgentId(agentId), itemName, delta, reason: 'w1-round-2-fixture' },
    }),
  );
  if (input.materials !== undefined && input.materials.length > 0)
    events.push(
      createEventEnvelope({
        id: `${requestId}:materials`,
        simulationId: runtime.manifest.simulationId,
        type: 'ResidentMaterialsCommitted',
        occurredAt: at,
        sequence: sequence++,
        payload: { policyVersion: 'resident-materials-v2' as const, events: [...input.materials] },
      }),
    );
  runtime.journal.commit({
    actorId: 'operator',
    requestId,
    fingerprint: digest({ requestId, events }),
    capability: 'w1-round-2-fixture',
    result: { ok: true, revision: runtime.state.revision + 1, simulationTime: at },
    effects: { worldEvents: events },
  });
}

/** Operator fixture: move the clock without running any cadence (a test-only shortcut). */
function jumpClock(runtime: OpenSocietyRuntime, to: number) {
  const previous = runtime.state.world.clock;
  const event = createEventEnvelope({
    id: `jump-${to}`,
    simulationId: runtime.manifest.simulationId,
    type: 'SimulationTimeAdvanced',
    occurredAt: to,
    sequence: runtime.state.worldSequence + 1,
    payload: { previous, next: { ...previous, now: to }, deltaMs: to - previous.now },
  });
  runtime.journal.commit({
    actorId: 'operator',
    requestId: `jump-${to}`,
    fingerprint: digest(event),
    capability: 'w1-round-2-fixture',
    result: { ok: true, revision: runtime.state.revision + 1, simulationTime: to },
    effects: { worldEvents: [event] },
  });
}

/** A standing order the buyer writes and commits through the W1 entry. */
function setOrder(
  runtime: OpenSocietyRuntime,
  requestId: string,
  terms: {
    readonly orderId: string;
    readonly buyerId: string;
    readonly sellerId: string;
    readonly commodity: string;
    readonly targetQuantity: number;
    readonly maxUnitPrice: number;
    readonly dailyBudget?: number;
    readonly totalBudget?: number;
  },
) {
  const result = runtime.w1Command({
    actorId: terms.buyerId,
    requestId,
    command: 'set-standing-order',
    payload: {
      action: 'set',
      terms: {
        version: 'standing-orders-v1',
        triggerStockBelow: 1_000,
        dailyBudget: terms.dailyBudget ?? 1_000_000,
        totalBudget: terms.totalBudget ?? 1_000_000,
        expiresAt: 60 * DAY,
        due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: 0, graceMs: 0 },
        ...terms,
      },
    },
  });
  expect(result.ok, JSON.stringify(result)).toBe(true);
}

const worldEvents = (runtime: OpenSocietyRuntime): WorldEvent[] =>
  runtime.journal.commits.flatMap((commit) => commit.worldEvents ?? []);

const orderFacts = (runtime: OpenSocietyRuntime, from: number) =>
  worldEvents(runtime).filter(
    (event) =>
      (event.type === 'StandingOrderExecuted' || event.type === 'StandingOrderStopped') &&
      event.sequence > from,
  );

describe('standing orders through the county runtime', () => {
  test('two orders on different commodities stop instead of overdrawing one wallet', () => {
    const { runtime } = county('w1-r2-wallet-');
    try {
      const balance = runtime.state.world.agents['ct24-r001']!.balance;
      const price = Math.floor(balance * 0.6);
      setOrder(runtime, 'o-rice', {
        orderId: 'o-rice',
        buyerId: 'ct24-r001',
        sellerId: 'ct24-r002',
        commodity: '大米',
        targetQuantity: 1,
        maxUnitPrice: price,
      });
      setOrder(runtime, 'o-flour', {
        orderId: 'o-flour',
        buyerId: 'ct24-r001',
        sellerId: 'ct24-r003',
        commodity: '面粉',
        targetQuantity: 1,
        maxUnitPrice: price,
      });
      const before = runtime.state.worldSequence;
      const advanced = runtime.advanceTime(HOUR, 'wallet-hour');
      expect(advanced.ok, JSON.stringify(advanced)).toBe(true);
      expect(runtime.state.world.clock.now).toBe(HOUR);
      const facts = orderFacts(runtime, before);
      expect(facts.map((event) => event.type)).toEqual([
        'StandingOrderExecuted',
        'StandingOrderStopped',
      ]);
      expect(facts[1]).toMatchObject({
        payload: { orderId: 'o-rice', stoppedBecause: 'budget-exhausted', detail: 'buyer-cash' },
      });
      expect(runtime.state.world.agents['ct24-r001']!.balance).toBe(balance - price);
      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('a pledged perishable batch stops the order and stays with the seller until it spoils', () => {
    const { runtime } = county('w1-r2-perishable-');
    try {
      const batch = (batchId: string) =>
        ({
          type: 'PerishableBatchAdded',
          batch: {
            batchId,
            commodity: '豆腐',
            quantity: 2,
            producedAt: 0,
            expiresAt: 2 * DAY,
            ownerId: 'ct24-r007',
          },
        }) as const;
      // The tofu maker holds 4 units, all tracked in two batches; FIFO reaches the pledged one first.
      seed(runtime, 'tofu', {
        inventory: [['ct24-r007', '豆腐', 3]],
        materials: [batch('tofu-a'), batch('tofu-b')],
      });
      const pledged = runtime.w1Command({
        actorId: 'ct24-r007',
        requestId: 'pledge-tofu',
        command: 'register-pledge',
        payload: {
          pledgeId: 'p-tofu',
          assetId: 'tofu-a',
          assetKind: 'inventory-batch',
          debtorId: 'ct24-r007',
          lenderId: 'ct24-r001',
          value: 500,
        },
      });
      expect(pledged.ok, JSON.stringify(pledged)).toBe(true);
      setOrder(runtime, 'o-tofu', {
        orderId: 'o-tofu',
        buyerId: 'ct24-r001',
        sellerId: 'ct24-r007',
        commodity: '豆腐',
        targetQuantity: 2,
        maxUnitPrice: 5,
      });
      const before = runtime.state.worldSequence;
      expect(runtime.advanceTime(HOUR, 'tofu-hour').ok).toBe(true);
      const stopped = orderFacts(runtime, before);
      expect(stopped).toHaveLength(1);
      expect(stopped[0]).toMatchObject({
        type: 'StandingOrderStopped',
        payload: { stoppedBecause: 'out-of-stock', detail: 'pledged:tofu-a' },
      });
      expect(runtime.state.world.agents['ct24-r007']!.inventory['豆腐']).toBe(4);
      // A stop hands control back; the buyer cancels, and the pledged batch never moved.
      const cancelled = runtime.w1Command({
        actorId: 'ct24-r001',
        requestId: 'cancel-tofu',
        command: 'set-standing-order',
        payload: { action: 'cancel', orderId: 'o-tofu' },
      });
      expect(cancelled.ok, JSON.stringify(cancelled)).toBe(true);
      expect(runtime.state.w1!.pledges.pledges['p-tofu']?.status).toBe('active');
      expect(runtime.state.world.materials!.processV2!.perishableBatches['tofu-a']).toMatchObject({
        ownerId: 'ct24-r007',
        quantity: 2,
      });
      // Spoilage still settles both seller batches against the seller's own stock.
      const spoiled = runtime.advanceTime(DAY, 'tofu-spoil-1');
      expect(spoiled.ok, JSON.stringify(spoiled)).toBe(true);
      expect(runtime.advanceTime(DAY, 'tofu-spoil-2').ok).toBe(true);
      expect(runtime.state.world.agents['ct24-r007']!.inventory['豆腐'] ?? 0).toBe(0);
      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('a delivered batch becomes the buyer batch, and the next spoilage checkpoint agrees', () => {
    const { runtime, root, manifest } = county('w1-r2-delivery-');
    try {
      seed(runtime, 'tofu', {
        inventory: [['ct24-r007', '豆腐', 1]],
        materials: [
          {
            type: 'PerishableBatchAdded',
            batch: {
              batchId: 'tofu-a',
              commodity: '豆腐',
              quantity: 2,
              producedAt: 0,
              expiresAt: 2 * DAY,
              ownerId: 'ct24-r007',
            },
          },
        ],
      });
      setOrder(runtime, 'o-tofu', {
        orderId: 'o-tofu',
        buyerId: 'ct24-r001',
        sellerId: 'ct24-r007',
        commodity: '豆腐',
        targetQuantity: 2,
        maxUnitPrice: 5,
        dailyBudget: 10,
        totalBudget: 10,
      });
      const buyerTofu = runtime.state.world.agents['ct24-r001']!.inventory['豆腐'] ?? 0;
      expect(runtime.advanceTime(HOUR, 'tofu-hour').ok).toBe(true);
      expect(runtime.state.world.agents['ct24-r007']!.inventory['豆腐'] ?? 0).toBe(0);
      expect(runtime.state.world.agents['ct24-r001']!.inventory['豆腐']).toBe(buyerTofu + 2);
      const batches = Object.values(runtime.state.world.materials!.processV2!.perishableBatches);
      expect(batches).toEqual([
        expect.objectContaining({ ownerId: 'ct24-r001', quantity: 2, expiresAt: 2 * DAY }),
      ]);
      // Crossing the expiry settles the buyer's batch once and never throws on the seller.
      const spoiled = runtime.advanceTime(DAY, 'tofu-spoil-1');
      expect(spoiled.ok, JSON.stringify(spoiled)).toBe(true);
      expect(runtime.advanceTime(DAY, 'tofu-spoil-2').ok).toBe(true);
      expect(runtime.state.world.agents['ct24-r001']!.inventory['豆腐']).toBe(buyerTofu);
      expect(runtime.state.world.materials!.processV2!.perishableBatches).toEqual({});
      const state = runtime.state.world.agents;
      runtime.close();
      const reopened = new OpenSocietyRuntime(root, manifest);
      try {
        expect(reopened.state.world.agents).toEqual(state);
        expect(reopened.journal.verifyFromGenesis().commits).toBe(reopened.state.revision);
      } finally {
        reopened.close();
      }
    } finally {
      try {
        runtime.close();
      } catch {
        // closed above
      }
    }
  }, 120_000);

  test('the daily budget resets on the next simulated day and checkpoints follow the hour', () => {
    const { runtime } = county('w1-r2-daily-');
    try {
      setOrder(runtime, 'o-daily', {
        orderId: 'o-daily',
        buyerId: 'ct24-r001',
        sellerId: 'ct24-r002',
        commodity: '大米',
        targetQuantity: 1,
        maxUnitPrice: 4,
        dailyBudget: 4,
      });
      // A step that crosses no checkpoint boundary decides nothing.
      expect(runtime.advanceTime(1, 'tick').ok).toBe(true);
      expect(orderFacts(runtime, 0)).toEqual([]);
      expect(runtime.advanceTime(HOUR, 'first-hour').ok).toBe(true);
      expect(runtime.state.w1!.standingOrders.orders['o-daily']).toMatchObject({
        spentToday: 4,
        spentDayIndex: 0,
      });
      const executedAt = orderFacts(runtime, 0).find(
        (event) => event.type === 'StandingOrderExecuted',
      );
      expect(executedAt?.payload.at).toBe(HOUR);
      expect(runtime.advanceTime(DAY, 'next-day').ok).toBe(true);
      expect(runtime.state.w1!.standingOrders.orders['o-daily']).toMatchObject({
        spentToday: 4,
        spentDayIndex: 1,
        spentTotal: 8,
      });
      const executed = orderFacts(runtime, 0).filter(
        (event) => event.type === 'StandingOrderExecuted',
      );
      expect(executed.map((event) => event.payload.at)).toEqual([HOUR, DAY]);
    } finally {
      runtime.close();
    }
  }, 120_000);
});

describe('the county port through the runtime', () => {
  test('a partial export of a pledged batch is refused in money, not in units', () => {
    const { runtime } = county('w1-r2-port-lien-');
    try {
      const held = runtime.state.world.agents['ct24-r001']!.inventory['蔬菜'] ?? 0;
      seed(runtime, 'veg', {
        inventory: [['ct24-r001', '蔬菜', 1_000 - held]],
        materials: [
          {
            type: 'PerishableBatchAdded',
            batch: {
              batchId: 'veg-a',
              commodity: '蔬菜',
              quantity: 1_000,
              producedAt: 0,
              expiresAt: 5 * DAY,
              ownerId: 'ct24-r001',
            },
          },
        ],
      });
      expect(
        runtime.w1Command({
          actorId: 'ct24-r001',
          requestId: 'pledge-veg',
          command: 'register-pledge',
          payload: {
            pledgeId: 'p-veg',
            assetId: 'veg-a',
            assetKind: 'inventory-batch',
            debtorId: 'ct24-r001',
            lenderId: 'ct24-r002',
            value: 500,
          },
        }).ok,
      ).toBe(true);
      const refused = runtime.w1Command({
        actorId: 'ct24-r001',
        requestId: 'export-veg',
        command: 'trade-port',
        payload: { commodity: '蔬菜', direction: 'export', quantity: 400 },
      });
      expect(refused).toMatchObject({ ok: false, error: 'port-export-batch-pledged:veg-a' });
    } finally {
      runtime.close();
    }
  }, 120_000);

  test("one day's depth resets on the next simulated day", () => {
    const { runtime } = county('w1-r2-port-day-');
    try {
      const good = COUNTY_TOWN_2024_DEFINITION.w1!.port.goods.find(
        (entry) => entry.commodity === '种子',
      )!;
      const trade = (requestId: string, quantity: number) =>
        runtime.w1Command({
          actorId: 'ct24-r001',
          requestId,
          command: 'trade-port',
          payload: { commodity: '种子', direction: 'import', quantity },
        });
      expect(trade('import-full', good.dailyImportDepth).ok).toBe(true);
      expect(trade('import-over', 1)).toMatchObject({ ok: false });
      expect(runtime.advanceTime(DAY, 'next-day').ok).toBe(true);
      const nextDay = trade('import-next-day', 1);
      expect(nextDay.ok, JSON.stringify(nextDay)).toBe(true);
      expect(runtime.state.w1!.portDay).toEqual({ day: 1, usage: { 种子: { import: 1 } } });
      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
    } finally {
      runtime.close();
    }
  }, 120_000);
});

describe('a W1 snapshot from before the port day roll', () => {
  test('normalizes its bare port usage to the snapshot day', () => {
    const { runtime, manifest } = county('w1-r2-normalize-');
    try {
      const { portDay: _current, ...legacyW1 } = runtime.state.w1!;
      void _current;
      const legacy = {
        ...runtime.state,
        world: { ...runtime.state.world, clock: { ...runtime.state.world.clock, now: DAY + 5 } },
        w1: { ...legacyW1, portUsage: { 种子: { import: 3 } } },
      } as unknown as OpenSocietyState;
      expect(normalizeOpenSocietyState(legacy, manifest).w1?.portDay).toEqual({
        day: 1,
        usage: { 种子: { import: 3 } },
      });
      expect(normalizeOpenSocietyState(runtime.state, manifest)).toBe(runtime.state);
    } finally {
      runtime.close();
    }
  }, 120_000);
});

describe('the W1 command entry acts as the authenticated caller', () => {
  test('the real mill admits lanes 0 and 1 and refuses lane 2', () => {
    const slots = w1StationSlotsOf(COUNTY_TOWN_2024_DEFINITION);
    expect(slots('county-mill')).toBe(2);
    expect(slots('磨坊')).toBe(2);
    expect(slots('farm-fields')).toBeUndefined();
    expect(slots('nowhere')).toBeUndefined();
    const { runtime } = county('w1-r2-mill-');
    try {
      expect(runtime.state.world.agents['ct24-r002']!.locationId).toBe('county-mill');
      expect(runtime.state.world.agents['ct24-r048']!.locationId).toBe('county-mill');
      seed(runtime, 'mill', {
        inventory: [
          ['ct24-r002', '小麦', 2],
          ['ct24-r048', '小麦', 2],
        ],
        materials: ['ct24-r002', 'ct24-r048'].map((ownerId) => ({
          type: 'DurableBatchAdded' as const,
          batch: {
            batchId: `tool-${ownerId}`,
            commodity: '工具',
            quantity: 1,
            durability: 1,
            durabilityMax: 1,
            acquiredAt: 0,
            ownerId,
            stationId: 'county-mill',
          },
        })),
      });
      const start = (actorId: string, sessionId: string, siteSlot: number) =>
        runtime.w1Command({
          actorId,
          requestId: `start-${sessionId}`,
          command: 'start-process',
          payload: {
            type: 'start-process',
            sessionId,
            processId: 'mill-flour',
            actorId,
            stationId: 'county-mill',
            siteSlot,
            toolBatchIds: [`tool-${actorId}`],
          },
        });
      const outside = start('ct24-r002', 'mill-lane-2', 2);
      expect(outside.ok).toBe(false);
      expect(runtime.state.world.materials!.processV2!.sessions['mill-lane-2']).toBeUndefined();
      expect(start('ct24-r002', 'mill-lane-1', 1).ok).toBe(true);
      const second = start('ct24-r048', 'mill-lane-0', 0);
      expect(second.ok, JSON.stringify(second)).toBe(true);
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('a payload naming another resident is refused for processes and pledges', () => {
    const { runtime } = county('w1-r2-identity-');
    try {
      const impersonated = runtime.w1Command({
        actorId: 'ct24-r003',
        requestId: 'impersonate-process',
        command: 'start-process',
        payload: {
          type: 'start-process',
          sessionId: 's-other',
          processId: 'grow-rice',
          actorId: 'ct24-r001',
          stationId: 'farm-fields',
          siteSlot: 0,
        },
      });
      expect(impersonated).toMatchObject({ ok: false, error: 'w1-actor-mismatch' });
      seed(runtime, 'batch', {
        inventory: [['ct24-r001', '蔬菜', 6]],
        materials: [
          {
            type: 'PerishableBatchAdded',
            batch: {
              batchId: 'veg-r001',
              commodity: '蔬菜',
              quantity: 10,
              producedAt: 0,
              expiresAt: 5 * DAY,
              ownerId: 'ct24-r001',
            },
          },
        ],
      });
      const pledgeBy = (actorId: string, requestId: string, debtorId: string, assetId: string) =>
        runtime.w1Command({
          actorId,
          requestId,
          command: 'register-pledge',
          payload: {
            pledgeId: requestId,
            assetId,
            assetKind: 'inventory-batch',
            debtorId,
            lenderId: 'ct24-r009',
            value: 500,
          },
        });
      expect(pledgeBy('ct24-r003', 'p-for-other', 'ct24-r001', 'veg-r001')).toMatchObject({
        ok: false,
        error: 'w1-actor-mismatch',
      });
      // Naming oneself as debtor of someone else's asset fails the owner check.
      const notOwner = pledgeBy('ct24-r003', 'p-not-owner', 'ct24-r003', 'veg-r001');
      expect(notOwner, JSON.stringify(notOwner)).toMatchObject({
        ok: false,
        error: 'pledge:not-owner:veg-r001',
      });
      expect(pledgeBy('ct24-r003', 'p-unknown', 'ct24-r003', 'nothing')).toMatchObject({
        ok: false,
        error: 'w1-pledge-asset-unknown',
      });
      const own = pledgeBy('ct24-r001', 'p-own', 'ct24-r001', 'veg-r001');
      expect(own.ok).toBe(true);
      // The receipt is this registration only, never the town's pledge table.
      expect((own as { data?: unknown }).data).toEqual({
        pledges: [expect.objectContaining({ pledgeId: 'p-own', debtorId: 'ct24-r001' })],
      });
    } finally {
      runtime.close();
    }
  }, 120_000);

  test('an identical retry returns the committed result and another payload conflicts', () => {
    const { runtime } = county('w1-r2-idempotent-');
    try {
      seed(runtime, 'batch', {
        materials: [
          {
            type: 'PerishableBatchAdded',
            batch: {
              batchId: 'veg-r001',
              commodity: '蔬菜',
              quantity: 4,
              producedAt: 0,
              expiresAt: 5 * DAY,
              ownerId: 'ct24-r001',
            },
          },
        ],
      });
      const request = {
        actorId: 'ct24-r001',
        requestId: 'pledge-once',
        command: 'register-pledge' as const,
        payload: {
          pledgeId: 'p-once',
          assetId: 'veg-r001',
          assetKind: 'inventory-batch',
          debtorId: 'ct24-r001',
          lenderId: 'ct24-r002',
          value: 500,
        },
      };
      const first = runtime.w1Command(request);
      expect(first.ok).toBe(true);
      const revision = runtime.state.revision;
      expect(runtime.w1Command(request)).toEqual(first);
      expect(runtime.state.revision).toBe(revision);
      expect(
        runtime.w1Command({ ...request, payload: { ...request.payload, value: 600 } }),
      ).toMatchObject({ ok: false, error: 'request-id-conflict' });
      expect(runtime.state.revision).toBe(revision);
    } finally {
      runtime.close();
    }
  }, 120_000);
});

describe('definition transfers at the county month boundary', () => {
  test('a step landing on the boundary and a step jumping over it both pay it once', () => {
    const head = COUNTY_TOWN_2024_DEFINITION.w1!.transfers.rules.find(
      (rule) => rule.kind === 'remittance',
    )!.recipientResidentId!;
    for (const lastStep of [1_000, 1_001]) {
      const { runtime } = county(`w1-r2-transfer-${lastStep}-`);
      try {
        // The operator moves the clock to a second before the boundary in one fixture fact, so
        // only the last step runs the W1 cadences.
        jumpClock(runtime, 30 * DAY - 1_000);
        expect(runtime.state.w1!.lastTransferAt).toBe(0);
        const before = runtime.state.world.agents[head]!.balance;
        const treasury = runtime.state.world.treasury ?? 0;
        const crossed = runtime.advanceTime(lastStep, 'cross');
        expect(crossed.ok, JSON.stringify(crossed)).toBe(true);
        expect(runtime.state.w1!.lastTransferAt).toBe(30 * DAY);
        const posted = worldEvents(runtime).filter(
          (event) => event.type === 'DefinitionTransferPosted',
        );
        expect(posted).toHaveLength(COUNTY_TOWN_2024_DEFINITION.w1!.transfers.rules.length);
        expect(new Set(posted.map((event) => event.payload.at))).toEqual(new Set([30 * DAY]));
        expect(runtime.state.world.agents[head]!.balance).toBeGreaterThanOrEqual(before + 800 - 1);
        expect(runtime.state.world.treasury ?? 0).toBeGreaterThan(treasury);
        // The next step does not pay the same boundary again.
        expect(runtime.advanceTime(1_000, 'after').ok).toBe(true);
        expect(
          worldEvents(runtime).filter((event) => event.type === 'DefinitionTransferPosted'),
        ).toHaveLength(posted.length);
      } finally {
        runtime.close();
      }
    }
  }, 120_000);
});

/**
 * The county definition cut down to the founding households of `heads` (every member of each, as
 * founded), with the transfer rules, leases and founding qualifications of the residents it keeps:
 * the same data and the same founding path, at the size of a few households.
 */
function countyHouseholds(heads: readonly string[]): TownDefinition {
  const definition = COUNTY_TOWN_2024_DEFINITION;
  const population = definition.founding.population;
  if (population.kind !== 'explicit') throw Error('county-population-not-explicit');
  const kept = new Set(
    population.residents
      .filter((resident) => heads.includes(resident.id))
      .flatMap((resident): string[] => [resident.id, ...(resident.acquaintances ?? [])]),
  );
  const removed = new Set(population.residents.map((r) => r.id).filter((id) => !kept.has(id)));
  const w1 = definition.w1!;
  const leases = w1.land.leases.filter(
    (lease) => !removed.has(lease.lessorId) && !removed.has(lease.lesseeId),
  );
  const leaseIds = new Set(leases.map((lease) => lease.leaseId));
  return {
    ...definition,
    id: `${definition.id}:households:${heads.join('+')}`,
    founding: {
      ...definition.founding,
      population: {
        ...population,
        residents: population.residents
          .filter((resident) => kept.has(resident.id))
          .map((resident) => ({
            ...resident,
            acquaintances: (resident.acquaintances ?? []).filter((id) => kept.has(id)),
          })),
      },
    },
    w1: {
      ...w1,
      land: {
        ...w1.land,
        leases: leases.filter(
          (lease) => lease.parentLeaseId === undefined || leaseIds.has(lease.parentLeaseId),
        ),
      },
      skills: {
        ...w1.skills,
        foundingQualifications: w1.skills.foundingQualifications.filter((fact) =>
          kept.has(fact.residentId),
        ),
      },
      transfers: {
        ...w1.transfers,
        rules: w1.transfers.rules.filter(
          (rule) => rule.recipientResidentId === undefined || kept.has(rule.recipientResidentId),
        ),
      },
    },
  };
}

describe('definition transfers when a recipient has died (resident-vitality-v1)', () => {
  test('every county month rule names a founded account', () => {
    const population = COUNTY_TOWN_2024_DEFINITION.founding.population;
    if (population.kind !== 'explicit') throw Error('county-population-not-explicit');
    const founded = new Set(population.residents.map((resident) => resident.id));
    const rules = COUNTY_TOWN_2024_DEFINITION.w1!.transfers.rules;
    expect(founded.size).toBe(120);
    expect(rules.filter((rule) => rule.kind === 'superior-grant')).toHaveLength(1);
    for (const rule of rules)
      if (rule.kind === 'superior-grant') expect(rule.recipientResidentId).toBeUndefined();
      else expect(founded.has(rule.recipientResidentId!), rule.ruleId).toBe(true);
    // The full county founds under vitality with an account for every one of them.
    const manifest = createTownManifest({
      definition: COUNTY_TOWN_2024_DEFINITION,
      vitality: true,
    });
    expect(manifest.residents.map((resident) => resident.id).sort()).toEqual([...founded].sort());
  });

  test('the month closes, live recipients are paid once and the dead one is skipped', () => {
    const root = mkdtempSync(join(tmpdir(), 'w1-r3-transfer-vitality-'));
    roots.push(root);
    // The founding household of the first remittance recipient (h001, three residents).
    const definition = countyHouseholds([
      COUNTY_TOWN_2024_DEFINITION.w1!.transfers.rules.find((rule) => rule.kind === 'remittance')!
        .recipientResidentId!,
    ]);
    const manifest = createTownManifest({ definition, vitality: true });
    const rules = definition.w1!.transfers.rules;
    expect(rules.map((rule) => rule.kind)).toEqual(['superior-grant', 'remittance']);
    expect(manifest.residents).toHaveLength(3);
    const runtime = new OpenSocietyRuntime(root, manifest);
    let state: unknown;
    try {
      // Only the runtime's own day steps: deaths happen where the bodies put them, and an advance
      // ends at a death instant, so it is repeated until the clock is past the month boundary.
      for (let step = 0; runtime.state.world.clock.now <= 30 * DAY && step < 200; step += 1) {
        const advanced = runtime.advanceTime(DAY, `vitality-step-${step}`);
        expect(advanced.ok, JSON.stringify(advanced)).toBe(true);
      }
      expect(runtime.state.world.clock.now).toBeGreaterThan(30 * DAY);
      // The loop stops after the step that crossed the boundary, so this is the world the
      // month's transfers were planned against: a rule is paid exactly when its amount is positive
      // and its recipient is still in the town.
      const world = runtime.state.world;
      const alive = (residentId: string) => world.agents[residentId] !== undefined;
      const dead = rules.filter(
        (rule) => rule.recipientResidentId !== undefined && !alive(rule.recipientResidentId),
      );
      // The reproduction needs the first remittance recipient to have died before the month.
      expect(alive(rules.find((rule) => rule.kind === 'remittance')!.recipientResidentId!)).toBe(
        false,
      );
      expect(dead.length).toBeGreaterThan(0);
      const due = rules
        .filter((rule) => !dead.includes(rule))
        .filter(
          (rule) =>
            definitionTransferAmount(
              rule,
              Object.keys(world.agents).length,
              Object.keys(world.publicGovernance?.authority.offices ?? {}).length,
            ) > 0,
        )
        .map((rule) => rule.ruleId);
      const posted = worldEvents(runtime).filter(
        (event) => event.type === 'DefinitionTransferPosted',
      );
      expect(posted.map((event) => event.payload.ruleId).sort()).toEqual(due.sort());
      for (const event of posted) expect(event.payload.at).toBe(30 * DAY);
      expect(runtime.state.w1!.lastTransferAt).toBe(due.length === 0 ? 0 : 30 * DAY);
      // The next day does not pay the closed month again.
      expect(runtime.advanceTime(DAY, 'vitality-after').ok).toBe(true);
      expect(
        worldEvents(runtime).filter((event) => event.type === 'DefinitionTransferPosted'),
      ).toHaveLength(posted.length);
      state = runtime.state.world;
    } finally {
      runtime.close();
    }
    const reopened = new OpenSocietyRuntime(root, manifest);
    try {
      expect(reopened.journal.verifyFromGenesis().commits).toBe(reopened.state.revision);
      expect(reopened.state.world).toEqual(state);
    } finally {
      reopened.close();
    }
  });
});
