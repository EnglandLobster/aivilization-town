/**
 * The golden federation's trade chain, end to end (W5 block Ⅰ, RFC W5 §9 Ⅰ, §11). Evidence:
 * scripted fixture (three v0-derived member towns of eight, deterministic, no model).
 *
 * Three member towns of `civilization-2024-v5` (the content's federation clauses and trunk lines,
 * CF1–CF6 checked) run under the real coordinator (`runCivEpoch`: 1 h epochs, conservative, no
 * rollback). Each town is a script over its own state and commit list: resident acts go through the
 * real operation registry, mail through the real receive dispatch, the outbox through the real
 * reader. Beiling sells Iron Ingot to Dongdu and Qingshui; every trade beat of `TRADE_BEATS` must be
 * observed (each refusal by its exact reason, with nothing committed), and at every epoch
 * checkpoint:
 *
 * - CV1 Σ M0 + escrow = Σ opening M0 + Σ world (freight paid to the outside carrier, from BoP v5);
 * - CV2 Σ Iron Ingot + transit = Σ opening (nobody makes or eats it in these towns);
 * - CV3 each pair mirrors: dispatched = arrived + transit, escrow paid − refunds = settled + escrow.
 *
 * The same script with a crash inside an epoch, resumed from the last checkpoint of a file-backed
 * ledger, ends in byte-identical towns with every envelope received exactly once (CA3). Each town
 * replays alone from its genesis and commits (CV5a), and the ledger is rebuilt from the towns' own
 * outboxes.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  asLocationId,
  canonicalJsonDigest,
  civLedgerChainFailures,
  createEventEnvelope,
  type CivEnvelope,
} from '@aivilization/sim-core';
import {
  bopV5NetByCounterparty,
  foldInterTownCustody,
  interTownTradeBopV5Flows,
} from '@aivilization/economy';
import {
  civilizationDefinitionDigest,
  civilizationFoundingFailures,
  INTER_TOWN_EVENT_TYPES,
  passiveResidentIds,
  readInterTownTradeState,
  type TownDefinition,
  type WorldEvent,
} from '@aivilization/world';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import {
  CIV_V5_EPOCH_MS,
  CIV_V5_STARTS_AT,
  civilization2024V5Definition,
  civV5FederationTerms,
  type CivV5TownId,
} from '@aivilization/content/civilization2024V5';
import { createTownManifest } from '../openSociety/runProfile';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../openSociety/state';
import { verifiedTownDefinition } from '../openSociety/townDefinition';
import { receiveFederationEnvelope } from '../openSociety/federation/receive';
import { outboxOfCommits } from '../openSociety/federation/outbox';
import { runRegisteredFeatureOperation } from '../openSociety/featureOperations/registry';
import { advanceTradeCadences } from '../openSociety/trade/cadenceEntries';
import { TRADE_BEATS } from '../openSociety/goldenTown/tradeBeats';
import { translateInterTownFact } from '../openSociety/observation/facts/interTown';
import {
  OPEN_SOCIETY_SCHEMA_VERSION,
  type OpenSocietyCommit,
  type OpenSocietyEffects,
  type OpenSocietyManifest,
  type OpenSocietyState,
} from '../openSociety/types';
import {
  civLedgerEnvelopes,
  civLedgerGenesisHash,
  openCivLedger,
  type CivLedger,
} from './civLedger';
import type { civCustodyAt } from './epochLoop';
import {
  civHistoryFailures,
  recoverCivCoordinator,
  runCivEpoch,
  type CivCoordinatorState,
  type CivTownHandle,
  type CivTownReading,
} from './epochLoop';

const HOUR = 3_600_000;
const GOOD = 'Iron Ingot';
const TOWN_IDS = ['beiling', 'dongdu', 'qingshui'] as const satisfies readonly CivV5TownId[];
const W5_TYPES: ReadonlySet<string> = new Set(INTER_TOWN_EVENT_TYPES);

/** A v0-shaped member town with its two stations walkable from the square (CF6). */
function memberDefinition(townId: CivV5TownId): TownDefinition {
  const federation = civV5FederationTerms(townId);
  const spatial = TOWN_DEFINITION_V0.spatial;
  if (spatial.layout !== 'replicated-districts') throw new Error('v0-layout');
  const square = asLocationId('town-square');
  const station = (id: string, name: string) => ({
    locationId: asLocationId(id),
    name,
    kind: 'market' as const,
    activityAffinities: ['trade'],
    capacity: null,
    connections: [{ targetLocationId: square, travelDurationSeconds: 300 }],
    source: 'w5-golden-federation',
  });
  const template = [
    ...spatial.template.map((place) =>
      place.locationId === square
        ? {
            ...place,
            connections: [
              ...(place.connections ?? []),
              ...[federation.freightStationId, federation.passengerStationId].map((id) => ({
                targetLocationId: asLocationId(id),
                travelDurationSeconds: 300,
              })),
            ],
          }
        : place,
    ),
    station(federation.freightStationId, '货运站'),
    station(federation.passengerStationId, '客运站'),
  ];
  return {
    ...TOWN_DEFINITION_V0,
    id: `w5-golden-${townId}`,
    spatial: { ...spatial, template },
    civ: {
      trade: {
        federation,
        trade: { version: 'inter-town-trade-v1', unitWeightsKg: { [GOOD]: 10 } },
      },
    },
  };
}

type Town = CivTownHandle & {
  readonly manifest: OpenSocietyManifest;
  readonly definition: TownDefinition;
  readonly genesis: OpenSocietyState;
  readonly commits: OpenSocietyCommit[];
  readonly state: OpenSocietyState;
  invoke(
    actorId: string,
    operation: string,
    payload?: Record<string, unknown>,
  ): { readonly ok: boolean; readonly reason?: string; readonly data?: Record<string, unknown> };
};

/**
 * The seller. These v0-derived towns found residents as `resident-NNNN` in every town (the civ-v5
 * member definitions apply the CF3 namespaces, block Ⅱ), so the script never lets the same id act
 * on both sides of a contract.
 */
const S = 'resident-0001';

/** One member town as a deterministic script over its own state and commit list. */
function memberTown(townId: CivV5TownId): Town {
  const definition = memberDefinition(townId);
  const founded = createTownManifest({ count: 8, definition, seed: `w5-golden-${townId}` });
  // Opening slice (genesis only): Beiling's seller stands at the freight station with ingots.
  const world = founded.initialWorld;
  const manifest: OpenSocietyManifest =
    townId !== 'beiling'
      ? founded
      : {
          ...founded,
          initialWorld: {
            ...world,
            agents: {
              ...world.agents,
              [S]: {
                ...world.agents[S]!,
                locationId: asLocationId(definition.civ!.trade!.federation!.freightStationId),
                inventory: { ...world.agents[S]!.inventory, [GOOD]: 2_500 },
              },
            },
          },
        };
  const verified = verifiedTownDefinition(manifest);
  let state = initialOpenSocietyState(manifest);
  const genesis = state;
  const commits: OpenSocietyCommit[] = [];
  let n = 0;
  const commit = (
    actorId: string,
    requestId: string,
    capability: string,
    effects: OpenSocietyEffects,
    data: unknown,
  ): void => {
    const previousHash = commits.at(-1)?.hash ?? 'genesis';
    const sequence = state.revision + 1;
    const record = {
      ...effects,
      schemaVersion: OPEN_SOCIETY_SCHEMA_VERSION,
      sequence,
      actorId,
      requestId,
      fingerprint: canonicalJsonDigest({ capability, requestId }),
      at: state.world.clock.now,
      capability,
      result: { ok: true, data, revision: sequence, simulationTime: state.world.clock.now },
      previousHash,
      hash: canonicalJsonDigest({ previousHash, sequence, requestId, effects }),
    } as OpenSocietyCommit;
    state = applyOpenSocietyCommit(state, record);
    commits.push(record);
  };
  const opening = genesis.world;
  const stockOf = (w: OpenSocietyState['world']) =>
    Object.values(w.agents).reduce((sum, agent) => sum + (agent.inventory[GOOD] ?? 0), 0) +
    Object.values(w.enterprises).reduce((sum, e) => sum + (e.inventory[GOOD] ?? 0), 0) +
    (w.marketPools[GOOD]?.commodityReserve ?? 0);
  return {
    townId,
    manifest,
    definition: verified,
    genesis,
    commits,
    get state() {
      return state;
    },
    invoke(actorId, operation, payload = {}) {
      const requestId = `${townId}-act-${++n}`;
      const before = state.revision;
      const outcome = runRegisteredFeatureOperation(operation, {
        state,
        manifest,
        definition: verified,
        actorId,
        requestId,
        payload,
      });
      if (outcome === undefined) throw new Error(`not-registered:${operation}`);
      if (outcome.kind === 'refused') {
        if (state.revision !== before) throw new Error('refusal-committed');
        return { ok: false, reason: outcome.reason };
      }
      if (outcome.kind === 'read')
        return { ok: true, data: outcome.data as Record<string, unknown> };
      commit(actorId, requestId, outcome.capability, outcome.effects, outcome.data);
      return { ok: true, data: outcome.data as Record<string, unknown> };
    },
    // The coordinator's four verbs plus the barrier reading; nothing else touches the town (CA4).
    runUntil(at) {
      const from = state.world.clock.now;
      if (at <= from) return Promise.resolve();
      const requestId = `${townId}-advance-${++n}`;
      const event = createEventEnvelope({
        id: `${requestId}:time`,
        simulationId: manifest.simulationId,
        commandId: requestId,
        type: 'SimulationTimeAdvanced',
        occurredAt: at,
        sequence: state.worldSequence + 1,
        payload: {
          previous: state.world.clock,
          next: { ...state.world.clock, now: at },
          deltaMs: at - from,
          socialRelationDecayPolicyVersion: 'social-relation-decay-v1',
        },
      }) as unknown as WorldEvent;
      commit('system', requestId, 'civ.advance', { worldEvents: [event] }, null);
      // The runtime reaches the trade domain through `advanceDomainCadences` once live cadences are
      // on (the registry dependency); these v0-derived towns carry no W3 part, so the script calls
      // the trade domain's advance at the same call point.
      const facts = advanceTradeCadences({
        state,
        manifest,
        requestId: `${requestId}-trade`,
        from,
        now: state.world.clock.now,
      });
      if (facts.length > 0)
        commit('system', `${requestId}-trade`, 'civ.cadence', { worldEvents: [...facts] }, null);
      return Promise.resolve();
    },
    receive(envelopes) {
      return envelopes.map((envelope) => {
        const requestId = `civ-envelope:${envelope.envelopeId}`;
        if (commits.some((c) => c.actorId === 'system' && c.requestId === requestId))
          return { ok: false, reason: 'civ-envelope-duplicate' };
        const now = state.world.clock.now;
        if (envelope.deliverAt > now) return { ok: false, reason: 'envelope-not-due' };
        if (envelope.deliverAt < now) return { ok: false, reason: 'civ:delivery-overrun' };
        const receipt = receiveFederationEnvelope({
          state,
          manifest,
          definition: verified,
          envelope,
        });
        if (receipt.kind === 'refused') return { ok: false, reason: receipt.reason };
        commit('system', requestId, 'federation.receive', receipt.effects, {
          envelopeId: envelope.envelopeId,
        });
        return { ok: true };
      });
    },
    committedOutbox(since) {
      return outboxOfCommits(commits, since);
    },
    reading(): CivTownReading {
      const w = state.world;
      const trade = readInterTownTradeState(w)!;
      const flows = commits.flatMap((c) =>
        (c.worldEvents ?? [])
          .filter((event) => W5_TYPES.has(event.type))
          .flatMap((event) =>
            interTownTradeBopV5Flows(
              event as unknown as { type: string; payload: Record<string, unknown> },
              event.occurredAt,
            ),
          ),
      );
      return {
        checkpoint: {
          worldSequence: state.worldSequence,
          chainHead: commits.at(-1)?.hash ?? 'genesis',
          present: passiveResidentIds(w).size,
          sojourning: 0,
        },
        money: {
          townId,
          m0Cents: Math.round(w.moneySupply * 100),
          openingM0Cents: Math.round(opening.moneySupply * 100),
          // Fixture: no port and no authority in these towns, so `world` is the trunk freight only.
          worldNetCents: bopV5NetByCounterparty(flows).world ?? 0,
        },
        goods: [
          {
            townId,
            commodity: GOOD,
            stock: stockOf(w),
            openingStock: stockOf(opening),
            localNet: 0,
          },
        ],
        bilateral: Object.entries(trade.flows).map(([counterparty, f]) => ({
          townId,
          counterparty,
          ...f,
        })),
      };
    },
  };
}

type Federation = {
  readonly towns: Readonly<Record<CivV5TownId, Town>>;
  ledger: CivLedger;
  readonly seen: Map<string, string>;
  readonly custodyAt: Map<number, ReturnType<typeof civCustodyAt>>;
  readonly crashes: number;
};

/**
 * The whole script. `crash` makes one town's clock throw once inside an epoch; the run then
 * resumes from the ledger's last checkpoint (reopened from its file) with a fresh coordinator.
 */
async function runFederation(options: {
  readonly crash?: { readonly townId: CivV5TownId; readonly at: number };
  readonly ledgerPath?: string;
}): Promise<Federation> {
  const towns = Object.fromEntries(TOWN_IDS.map((id) => [id, memberTown(id)])) as Record<
    CivV5TownId,
    Town
  >;
  const civ = civilization2024V5Definition({
    qingshui: towns.qingshui.definition,
    dongdu: towns.dongdu.definition,
    beiling: towns.beiling.definition,
  });
  expect(
    civilizationFoundingFailures(
      civ,
      TOWN_IDS.map((id) => towns[id].definition),
    ),
  ).toEqual([]);
  const genesisHash = civLedgerGenesisHash(civilizationDefinitionDigest(civ));
  const open = () =>
    openCivLedger({ genesisHash, ...(options.ledgerPath ? { path: options.ledgerPath } : {}) });
  const fed: Federation = {
    towns,
    ledger: open(),
    seen: new Map(),
    custodyAt: new Map(),
    crashes: 0,
  };
  let crashPending = options.crash;
  const handles: CivTownHandle[] = TOWN_IDS.map((id) => ({
    ...towns[id],
    townId: id,
    runUntil: (at: number) => {
      if (crashPending?.townId === id && at >= crashPending.at) {
        crashPending = undefined;
        return Promise.reject(new Error('simulated-crash'));
      }
      return towns[id].runUntil(at);
    },
    receive: (envelopes: readonly CivEnvelope[]) => towns[id].receive(envelopes),
    committedOutbox: (since: number) => towns[id].committedOutbox(since),
    reading: () => towns[id].reading(),
  }));
  let state: CivCoordinatorState = recoverCivCoordinator([], TOWN_IDS);
  const clock = { startsAt: CIV_V5_STARTS_AT, epochMs: CIV_V5_EPOCH_MS };
  const until = async (hours: number) => {
    while (CIV_V5_STARTS_AT + state.epoch * CIV_V5_EPOCH_MS < hours * HOUR) {
      try {
        const step = await runCivEpoch({ clock, towns: handles, ledger: fed.ledger, state });
        state = step.state;
        fed.custodyAt.set(step.checkpoint.endsAt, step.checkpoint.custody);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'simulated-crash') throw error;
        (fed as { crashes: number }).crashes += 1;
        fed.ledger = open();
        state = recoverCivCoordinator(fed.ledger.records(), TOWN_IDS);
      }
    }
  };
  const { beiling: bl, dongdu: dd, qingshui: qs } = towns;
  const ok = (town: Town, actor: string, op: string, payload: Record<string, unknown> = {}) => {
    const result = town.invoke(actor, op, payload);
    expect(result.ok, `${town.townId} ${op}: ${result.reason}`).toBe(true);
    return result.data ?? {};
  };
  const refused = (
    beat: string,
    town: Town,
    actor: string,
    op: string,
    payload: Record<string, unknown>,
    reason: string,
  ) => {
    const result = town.invoke(actor, op, payload);
    expect(result, `${beat}`).toEqual({ ok: false, reason });
    fed.seen.set(beat, reason);
  };
  const cash = (town: Town, id: string) => Math.round(town.state.world.agents[id]!.balance * 100);
  const contractsOf = (town: Town) => readInterTownTradeState(town.state.world)!.contracts;

  // t = 0: Beiling posts four offers to both neighbours.
  const o1 = ok(bl, S, 'trade.offer', {
    commodity: GOOD,
    quantity: 100,
    unitPriceCents: 200,
    shipWithinHours: 24,
  })['offerId'] as string;
  const o2 = ok(bl, S, 'trade.offer', {
    commodity: GOOD,
    quantity: 50,
    unitPriceCents: 300,
    shipWithinHours: 24,
  })['offerId'] as string;
  const o3 = ok(bl, S, 'trade.offer', {
    commodity: GOOD,
    quantity: 2_100,
    unitPriceCents: 1,
    shipWithinHours: 12,
  })['offerId'] as string;
  const o4 = ok(bl, S, 'trade.offer', {
    commodity: GOOD,
    quantity: 10,
    unitPriceCents: 100,
    shipWithinHours: 2,
  })['offerId'] as string;
  const o6 = ok(bl, S, 'trade.offer', {
    commodity: GOOD,
    quantity: 10,
    unitPriceCents: 100_000,
    shipWithinHours: 24,
  })['offerId'] as string;
  expect(ok(dd, 'resident-0001', 'trade.board')['offers']).toEqual([]);
  await until(1);
  const board = ok(dd, 'resident-0001', 'trade.board')['offers'] as readonly {
    readonly offer: { readonly offerId: string };
  }[];
  expect(board.map((entry) => entry.offer.offerId).sort()).toEqual([o1, o2, o3, o4, o6].sort());
  fed.seen.set('offer-visible-after-latency', 'ok');

  // t = 1 h: Dongdu accepts three offers into escrow; Beiling withdraws o2 while Qingshui accepts it.
  const supplyBefore = dd.state.world.moneySupply;
  const b1Cash = cash(dd, 'resident-0002');
  const c1 = ok(dd, 'resident-0002', 'trade.accept', { offerId: o1 })['contractId'] as string;
  expect(b1Cash - cash(dd, 'resident-0002')).toBe(20_000);
  expect(Math.round((supplyBefore - dd.state.world.moneySupply) * 100)).toBe(20_000);
  fed.seen.set('accept-into-escrow', 'ok');
  refused(
    'offer-taken-on-board',
    dd,
    'resident-0005',
    'trade.accept',
    { offerId: o1 },
    'trade:offer-taken',
  );
  const c4 = ok(dd, 'resident-0003', 'trade.accept', { offerId: o4 })['contractId'] as string;
  const c3 = ok(dd, 'resident-0004', 'trade.accept', { offerId: o3 })['contractId'] as string;
  refused(
    'escrow-insufficient',
    qs,
    'resident-0003',
    'trade.accept',
    { offerId: o6 },
    'trade:escrow-insufficient',
  );
  ok(bl, S, 'trade.withdraw', { offerId: o2 });
  const q1Cash = cash(qs, 'resident-0002');
  const cq = ok(qs, 'resident-0002', 'trade.accept', { offerId: o2 })['contractId'] as string;
  await until(2);

  // t = 2 h: Beiling holds the three Dongdu contracts; the Qingshui acceptance was refused.
  expect(Object.keys(contractsOf(bl)).sort()).toEqual([c1, c3, c4].sort());
  expect(readInterTownTradeState(bl.state.world)!.refused[cq]).toBe('trade:offer-withdrawn');
  refused(
    'withdrawn-offer-on-board',
    dd,
    'resident-0005',
    'trade.accept',
    { offerId: o2 },
    'trade:offer-withdrawn',
  );
  const shipped = ok(bl, S, 'trade.ship', { contractId: c1 });
  expect(shipped['freightCents']).toBe(7_200); // 100 × 10 kg × 60 km × 0.0012 yuan
  expect(shipped['departsAt']).toBe(8 * HOUR);
  fed.seen.set('ship-from-station', 'ok');
  refused(
    'already-dispatched',
    bl,
    S,
    'trade.ship',
    { contractId: c1 },
    'trade:already-dispatched',
  );
  refused('over-capacity', bl, S, 'trade.ship', { contractId: c3 }, 'trade:over-capacity');
  await until(5);

  // t = 5 h: the Qingshui refund arrived at 3 h; c4's deadline (2 h + 1 h + 2 h) has passed.
  expect(cash(qs, 'resident-0002')).toBe(q1Cash);
  fed.seen.set('accept-after-withdraw-refunded', 'ok');
  refused('deadline-passed', bl, S, 'trade.ship', { contractId: c4 }, 'trade:deadline-passed');
  const sellerCash = cash(bl, S);
  await until(11);

  // t = 11 h: arrived at 9:30 in Dongdu, settled at 10:30 in Beiling.
  expect(dd.state.world.agents['resident-0002']!.inventory[GOOD]).toBe(100);
  expect(contractsOf(dd)[c1]!.status).toBe('arrived');
  expect(contractsOf(bl)[c1]!.status).toBe('settled');
  expect(cash(bl, S) - sellerCash).toBe(20_000);
  fed.seen.set('arrival-and-settlement', 'ok');
  const b2Cash = cash(dd, 'resident-0003');
  const b3Cash = cash(dd, 'resident-0004');
  await until(26);

  // Midnight: c3 and c4 defaulted in Beiling; the refunds reached Dongdu at 01:00.
  expect([contractsOf(bl)[c3]!.status, contractsOf(bl)[c4]!.status]).toEqual([
    'defaulted',
    'defaulted',
  ]);
  expect([contractsOf(dd)[c3]!.status, contractsOf(dd)[c4]!.status]).toEqual([
    'refunded',
    'refunded',
  ]);
  expect([cash(dd, 'resident-0003') - b2Cash, cash(dd, 'resident-0004') - b3Cash]).toEqual([
    1_000, 2_100,
  ]);
  fed.seen.set('default-refunded', 'ok');
  return fed;
}

let tmp: string;
let plain: Federation;
let crashed: Federation;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'w5-civ-'));
  plain = await runFederation({});
  crashed = await runFederation({
    // Dongdu received the shipment at 9:30 and sent the settlement; Qingshui then crashes before
    // the 10:00 barrier, so the resumed epoch redelivers and rescans.
    crash: { townId: 'qingshui', at: 10 * HOUR },
    ledgerPath: join(tmp, 'civilization-ledger.jsonl'),
  });
}, 120_000);

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('golden federation: inter-town trade under the 1 h conservative coordinator', () => {
  test('every trade beat is observed: each success, and each refusal by its exact reason', () => {
    for (const beat of TRADE_BEATS.filter((entry) => entry.feature === 'inter-town-trade-v1'))
      expect(plain.seen.get(beat.beat), beat.beat).toBe(beat.refusal ?? 'ok');
  });

  test('CV1–CV3 held at all 26 checkpoints; custody is empty once the ledger is quiet', () => {
    expect(plain.custodyAt.size).toBe(26);
    // Escrow for c1, c3, c4 and the Qingshui acceptance between 1 h and its refund at 3 h.
    expect(plain.custodyAt.get(2 * HOUR)!.escrowCents).toBe(20_000 + 2_100 + 1_000 + 15_000);
    expect(plain.custodyAt.get(9 * HOUR)!.transit).toEqual({ [GOOD]: 100 });
    expect(plain.custodyAt.get(10 * HOUR)!.transit).toEqual({});
    const quiet = plain.custodyAt.get(26 * HOUR)!;
    expect([quiet.escrowCents, quiet.transit]).toEqual([0, {}]);
    // Quiet ledger: Beiling's net export to Dongdu is exactly Dongdu's net import, ingot and cent.
    const bl = readInterTownTradeState(plain.towns.beiling.state.world)!.flows['dongdu']!;
    const dd = readInterTownTradeState(plain.towns.dongdu.state.world)!.flows['beiling']!;
    expect(bl.dispatched).toEqual(dd.arrived);
    expect(bl.settlementsCents).toBe(dd.escrowPaidCents - dd.refundsCents);
    // CV1's world term is the freight Beiling paid the carrier, from BoP v5.
    expect(plain.towns.beiling.reading().money.worldNetCents).toBe(-7_200);
    const opening = TOWN_IDS.reduce(
      (sum, id) => sum + plain.towns[id].reading().money.openingM0Cents,
      0,
    );
    const now = TOWN_IDS.reduce((sum, id) => sum + plain.towns[id].reading().money.m0Cents, 0);
    expect(now - opening).toBe(-7_200);
  });

  test('a crash inside an epoch resumes exactly once: same towns, same ledger, no repeat (CA3)', () => {
    expect(crashed.crashes).toBe(1);
    for (const id of TOWN_IDS)
      expect(canonicalJsonDigest(crashed.towns[id].state), id).toBe(
        canonicalJsonDigest(plain.towns[id].state),
      );
    const ids = (fed: Federation) =>
      civLedgerEnvelopes(fed.ledger.records()).map((e) => e.envelopeId);
    expect(ids(crashed)).toEqual(ids(plain));
    expect(crashed.ledger.head()).toBe(plain.ledger.head());
    for (const id of TOWN_IDS) {
      const receipts = crashed.towns[id].commits
        .filter((commit) => commit.capability === 'federation.receive')
        .map((commit) => commit.requestId);
      expect(new Set(receipts).size, id).toBe(receipts.length);
      // CA4: every receipt is a `system` commit; the coordinator never acts as a resident.
      expect(
        crashed.towns[id].commits
          .filter(
            (commit) =>
              commit.capability.startsWith('civ.') || commit.capability === 'federation.receive',
          )
          .every((commit) => commit.actorId === 'system'),
      ).toBe(true);
    }
    const envelope = civLedgerEnvelopes(crashed.ledger.records()).find(
      (entry) => entry.toTown === 'dongdu' && entry.kind === 'trade.shipment',
    )!;
    const revision = crashed.towns.dongdu.state.revision;
    expect(crashed.towns.dongdu.receive([envelope])).toEqual([
      { ok: false, reason: 'civ-envelope-duplicate' },
    ]);
    expect(crashed.towns.dongdu.state.revision).toBe(revision);
    // The file-backed chain verifies from genesis, and `civ verify`'s whole-history check holds
    // against the towns' own outboxes; a doctored checkpoint is caught by name.
    const records = crashed.ledger.records();
    expect(civLedgerChainFailures(records, records[0]!.previousHash)).toEqual([]);
    const townOutboxes = Object.fromEntries(
      TOWN_IDS.map((id) => [
        id,
        crashed.towns[id].committedOutbox(0).map((entry) => entry.envelope),
      ]),
    );
    expect(civHistoryFailures({ epochMs: CIV_V5_EPOCH_MS, records, townOutboxes })).toEqual([]);
    const doctored = records.map((record) =>
      record.kind === 'epoch' && record.epoch === 3
        ? { ...record, custody: { ...record.custody, escrowCents: 0 } }
        : record,
    );
    expect(civHistoryFailures({ epochMs: CIV_V5_EPOCH_MS, records: doctored })).toEqual([
      'custody:epoch:3',
    ]);
  });

  test('every committed W5 fact is classified (BoP v5) and translated (v7): nothing left over', () => {
    let facts = 0;
    for (const id of TOWN_IDS)
      for (const commit of plain.towns[id].commits)
        (commit.worldEvents ?? []).forEach((event, eventIndex) => {
          if (!W5_TYPES.has(event.type)) return;
          const payload = event.payload as unknown as Record<string, unknown>;
          expect(() => interTownTradeBopV5Flows({ type: event.type, payload }, 0)).not.toThrow();
          const result = translateInterTownFact({
            type: event.type,
            payload,
            at: event.occurredAt,
            eventIndex,
          });
          expect(result?.untranslated, event.type).toBeUndefined();
          expect(result!.facts.length, event.type).toBeGreaterThan(0);
          facts += result!.facts.length;
        });
    expect(facts).toBeGreaterThan(30);
  });

  test('each town replays alone from its genesis; the ledger is rebuilt from the towns (CV5a)', () => {
    for (const id of TOWN_IDS) {
      const town = plain.towns[id];
      // Only this town's directory: its manifest and commit log, copied out as bytes.
      const copied = JSON.parse(
        JSON.stringify({ manifest: town.manifest, commits: town.commits }),
      ) as { manifest: OpenSocietyManifest; commits: OpenSocietyCommit[] };
      let state = initialOpenSocietyState(copied.manifest);
      for (const commit of copied.commits) state = applyOpenSocietyCommit(state, commit);
      expect(canonicalJsonDigest(state), id).toBe(canonicalJsonDigest(town.state));
    }
    const rebuilt = TOWN_IDS.flatMap((id) =>
      plain.towns[id].committedOutbox(0).map((entry) => entry.envelope),
    );
    const ledger = civLedgerEnvelopes(plain.ledger.records());
    expect(rebuilt.map((e) => e.envelopeId).sort()).toEqual(ledger.map((e) => e.envelopeId).sort());
    expect(foldInterTownCustody(rebuilt, 9 * HOUR)).toEqual(foldInterTownCustody(ledger, 9 * HOUR));
  });
});
