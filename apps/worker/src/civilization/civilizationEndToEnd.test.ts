/**
 * W5.F cross-block moat (RFC W5 §12 W5.F ④; evidence grade: scripted fixture, no model). The real
 * `civilization-2024-v5` members (eight cast people each, founded the way `civ init` founds them:
 * the life layer and every W5 key) run as real `OpenSocietyRuntime`s under block Ⅰ's coordinator,
 * one-hour epochs, with a hash-chained file ledger. In one run:
 *
 * - trade (Ⅰ): a Beiling seller's offer is accepted in Dongdu into escrow, shipped, arrives and is
 *   settled; a Beiling merchant who settled in Dongdu then buys from Beiling with the cash they
 *   carried; at quiescence Beiling's net export equals Dongdu's net import, unit for unit and cent
 *   for cent (CV3), and the coordinator checked CV1–CV3 at every checkpoint;
 * - migration (Ⅱ): the merchant settles (their record stays home as `departed`, their notebook
 *   pages come with them), a Qingshui worker sojourns and goes home; one person in one place at
 *   every checkpoint (CV4); Qingshui's gazette reaches Dongdu one day late (CV5b);
 * - the bank dividend guard refuses a dividend out of paid-in capital, and `body-input-v2`
 *   normalizes a scalar `travel` without filling in any money (Ⅰ, Ⅲ);
 * - the observatory and scorecard leave every file's SHA-256 unchanged;
 * - each town, from its own directory alone, replays from genesis with no snapshot to exactly its
 *   live state digest (CV5a).
 */
import { createHash } from 'node:crypto';
import { asLocationId } from '@aivilization/sim-core';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  civilization2024V5Definition,
  civV5MemberDefinitions,
  CIV_V5_TOWNS,
  type CivV5TownId,
} from '@aivilization/content/civilization2024V5';
import { civilizationDefinitionDigest, readInterTownTradeState } from '@aivilization/world';
import type { OpenToolResult } from '@aivilization/agent-runtime';
import { OpenSocietyRuntime } from '../openSociety/runtime';
import {
  createTownManifest,
  townV2LifeFeatures,
  COUNTY_V2_COMMERCE,
} from '../openSociety/runProfile';
import { digest, forEachCommittedRecord } from '../openSociety/journal';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../openSociety/state';
import type { OpenSocietyCommit, OpenSocietyManifest } from '../openSociety/types';
import { goldenMemberDefinition } from '../openSociety/migration/goldenFederation';
import { civFederationFixture } from '../openSociety/goldenTown/civFederationFixture';
import { civLedgerGenesisHash, openCivLedger, type CivLedger } from './civLedger';
import { CIVILIZATION_MANIFEST_VERSION, civilizationPaths } from './civManifest';
import { writeCivilizationManifest } from './founding';
import { recoverCivCoordinator, runCivEpoch, type CivCoordinatorState } from './epochLoop';
import { openSocietyTownHandle } from './townHandle';
import { observeCivilization } from './observatory/index';

const HOUR = 3_600_000;
const TOWNS = CIV_V5_TOWNS.map<CivV5TownId>((town) => town.townId);
const SELLER = 'bl:r-wang-xiu';
const MERCHANT = 'bl:r-li-qi';
const BUYER = 'dd:r-li-qi';
const WORKER = 'qs:r-wang-yao';
const OFFICER = 'bl:r-wang-qi';
const GOOD = '钢材';

let civRoot: string;
let ledger: CivLedger;
let state: CivCoordinatorState;
let runtimes: Record<CivV5TownId, OpenSocietyRuntime>;
const epochs: { epoch: number; present: number; inJourney: number }[] = [];
const seen: Record<string, unknown> = {};

function manifests(): Record<CivV5TownId, OpenSocietyManifest> {
  const fixture = civFederationFixture();
  const members = civV5MemberDefinitions();
  return Object.fromEntries(
    TOWNS.map((townId): [CivV5TownId, OpenSocietyManifest] => {
      const definition = goldenMemberDefinition(
        members[townId],
        fixture.towns.find((town) => town.townId === townId)!,
      );
      const founded = createTownManifest({
        definition,
        simulationId: `w5f-${townId}`,
        seed: `w5f-${townId}`,
        ...COUNTY_V2_COMMERCE,
        ...townV2LifeFeatures(1),
        bankDistributionGuard: true,
        bodyInputV2: true,
        engine: 'scale-engine-v3',
      });
      if (townId !== 'beiling') return [townId, founded];
      // Opening slice: the Beiling seller stands at the freight station with steel.
      const world = founded.initialWorld;
      const seller = world.agents[SELLER]!;
      return [
        townId,
        {
          ...founded,
          initialWorld: {
            ...world,
            agents: {
              ...world.agents,
              [SELLER]: {
                ...seller,
                locationId: asLocationId('bl:freight-station'),
                inventory: { ...seller.inventory, [GOOD]: 500 },
              },
            },
          },
        },
      ];
    }),
  ) as Record<CivV5TownId, OpenSocietyManifest>;
}

let request = 0;
function act(
  townId: CivV5TownId,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
): OpenToolResult {
  const runtime = runtimes[townId];
  runtime.beginTurn(actorId);
  const result = runtime.invoke(actorId, { name, arguments: args, requestId: `w5f-${++request}` });
  runtime.finishTurn(actorId, { summary: 'w5f script' });
  return result;
}
const feature = (
  townId: CivV5TownId,
  actorId: string,
  operation: string,
  payload: Record<string, unknown> = {},
) => act(townId, actorId, 'feature.invoke', { operation, payload: JSON.stringify(payload) });
const ok = (result: OpenToolResult, label: string) => {
  expect(result.ok, `${label}: ${result.error}`).toBe(true);
  return (result.data ?? {}) as Record<string, unknown>;
};
const cents = (yuan: number) => Math.round(yuan * 100);
const cash = (townId: CivV5TownId, actorId: string) =>
  cents(runtimes[townId].state.world.agents[actorId]?.balance ?? Number.NaN);

async function runUntil(hours: number) {
  const handles = TOWNS.map((townId) =>
    openSocietyTownHandle({ townId, runtime: runtimes[townId] }),
  );
  const clock = { startsAt: 0, epochMs: HOUR };
  while ((state.epoch + 1) * HOUR <= hours * HOUR) {
    const step = await runCivEpoch({ clock, towns: handles, ledger, state });
    state = step.state;
    epochs.push({
      epoch: step.result.epoch,
      present: Object.values(step.checkpoint.towns).reduce((sum, town) => sum + town.present, 0),
      inJourney: step.checkpoint.custody.inJourney.length,
    });
  }
}

/** Every file under the civilization directory, by SHA-256. */
function fileHashes(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else
        out[relative(civRoot, path)] = createHash('sha256')
          .update(readFileSync(path))
          .digest('hex');
    }
  };
  walk(civRoot);
  return out;
}

beforeAll(async () => {
  civRoot = mkdtempSync(join(tmpdir(), 'w5f-civ-'));
  const founded = manifests();
  runtimes = Object.fromEntries(
    TOWNS.map((townId) => {
      const root = civilizationPaths(civRoot).town(townId);
      mkdirSync(root, { recursive: true });
      return [townId, new OpenSocietyRuntime(root, founded[townId])];
    }),
  ) as Record<CivV5TownId, OpenSocietyRuntime>;
  const civ = civilization2024V5Definition(
    Object.fromEntries(TOWNS.map((townId) => [townId, runtimes[townId].townDefinition])) as Record<
      CivV5TownId,
      NonNullable<OpenSocietyRuntime['townDefinition']>
    >,
  );
  const definitionDigest = civilizationDefinitionDigest(civ);
  writeCivilizationManifest(civRoot, {
    version: CIVILIZATION_MANIFEST_VERSION,
    definitionId: civ.id,
    definitionDigest,
    towns: Object.fromEntries(TOWNS.map((townId) => [townId, `towns/${townId}`])),
    enabledKeys: [...(runtimes.beiling.manifest.enabledW5Features ?? [])].sort(),
    epochMs: HOUR,
    foundedAt: 0,
  });
  ledger = openCivLedger({
    genesisHash: civLedgerGenesisHash(definitionDigest),
    path: civilizationPaths(civRoot).ledger,
  });
  state = recoverCivCoordinator([], TOWNS);

  // t = 0. Beiling posts an offer; the merchant settles in Dongdu and the worker sojourns there.
  const offer = ok(
    feature('beiling', SELLER, 'trade.offer', {
      commodity: GOOD,
      quantity: 100,
      unitPriceCents: 500,
      shipWithinHours: 24,
    }),
    'offer',
  )['offerId'] as string;
  // The merchant's own notebook: a person page about the seller, which travels with them.
  ok(
    act('beiling', MERCHANT, 'cognition.update', {
      key: 'person-bl-r-wang-xiu',
      kind: 'note',
      statement: '王秀在货运站卖钢材，价格公道。',
      evidenceIds: [],
      people: [SELLER],
    }),
    'notebook page',
  );
  seen['merchantCashHome'] = cash('beiling', MERCHANT);
  ok(
    feature('beiling', MERCHANT, 'migrate.depart', {
      toTown: 'dongdu',
      mode: 'settle',
      cashCents: 200_000,
    }),
    'merchant departs',
  );
  ok(
    feature('qingshui', WORKER, 'migrate.depart', {
      toTown: 'dongdu',
      mode: 'sojourn',
      cashCents: 20_000,
    }),
    'worker departs',
  );
  // The bank guard: the opening bank's whole paid-in capital is not retained earnings.
  const dividend = feature('beiling', OFFICER, 'bank.dividend', {
    bankId: 'bl:bank-1',
    amountCents: 200_000_000,
  });
  seen['dividend'] = dividend.ok ? 'paid' : dividend.error;
  // body-input-v2: a scalar travel is normalized; no fare is ever filled in.
  seen['bodyPreview'] = act('dongdu', 'dd:r-zhou-mianxiang', 'body.preview', {
    note: 'to the station',
    validUntil: 'Day 1 · 12:00',
    legs: [{ to: 'dd:passenger-station', travel: 'walk' }],
  }).data;
  await runUntil(1);

  // t = 1 h: the offer is on Dongdu's board; the buyer accepts into escrow.
  seen['buyerCashBefore'] = cash('dongdu', BUYER);
  const contract = ok(feature('dongdu', BUYER, 'trade.accept', { offerId: offer }), 'accept')[
    'contractId'
  ] as string;
  // A second offer for the merchant, once they live in Dongdu.
  const second = ok(
    feature('beiling', SELLER, 'trade.offer', {
      commodity: GOOD,
      quantity: 40,
      unitPriceCents: 450,
      shipWithinHours: 24,
    }),
    'second offer',
  )['offerId'] as string;
  await runUntil(2);

  // t = 2 h: Beiling holds the contract and ships it from the freight station.
  ok(feature('beiling', SELLER, 'trade.ship', { contractId: contract }), 'ship');
  await runUntil(12);

  // t = 12 h: the merchant lives in Dongdu and buys from Beiling; the worker goes home.
  seen['merchantInDongdu'] = cash('dongdu', MERCHANT);
  const merchantContract = ok(
    feature('dongdu', MERCHANT, 'trade.accept', { offerId: second }),
    'merchant accepts',
  )['contractId'] as string;
  seen['merchantEscrow'] = (seen['merchantInDongdu'] as number) - cash('dongdu', MERCHANT);
  ok(feature('dongdu', WORKER, 'migrate.return', { cashCents: 10_000 }), 'worker returns');
  await runUntil(14);
  ok(feature('beiling', SELLER, 'trade.ship', { contractId: merchantContract }), 'ship 2');
  seen['gazetteBefore'] = feature('dongdu', BUYER, 'civ.gazette', { townId: 'qingshui' }).error;
  await runUntil(27);
  seen['gazetteAfter'] = feature('dongdu', BUYER, 'civ.gazette', { townId: 'qingshui' });
  seen['contracts'] = { contract, merchantContract };
}, 120_000);

afterAll(() => {
  for (const runtime of Object.values(runtimes ?? {})) runtime.close();
  if (civRoot !== undefined) rmSync(civRoot, { recursive: true, force: true });
});

describe('W5.F: three real towns, one civilization', () => {
  test('trade settles and the ledger is quiescent: Beiling net export = Dongdu net import', () => {
    const { contract, merchantContract } = seen['contracts'] as {
      readonly contract: string;
      readonly merchantContract: string;
    };
    const beiling = readInterTownTradeState(runtimes.beiling.state.world)!;
    const dongdu = readInterTownTradeState(runtimes.dongdu.state.world)!;
    const status = (id: string) => (beiling.contracts[id] as { readonly status?: string })?.status;
    expect([status(contract), status(merchantContract)]).toEqual(['settled', 'settled']);
    expect(runtimes.dongdu.state.world.agents[BUYER]!.inventory[GOOD]).toBe(100);
    expect(runtimes.dongdu.state.world.agents[MERCHANT]!.inventory[GOOD]).toBe(40);
    // CV3 at quiescence: goods and money mirror exactly between the two towns.
    const out = beiling.flows['dongdu']!;
    const into = dongdu.flows['beiling']!;
    expect(out.dispatched[GOOD]).toBe(140);
    expect(into.arrived[GOOD]).toBe(140);
    expect(into.escrowPaidCents - into.refundsCents).toBe(out.settlementsCents);
    expect(out.settlementsCents).toBe(100 * 500 + 40 * 450);
    const last = [...ledger.records()].reverse().find((record) => record.kind === 'epoch')!;
    expect(last.kind === 'epoch' && last.custody).toMatchObject({
      escrowCents: 0,
      travelCents: 0,
      transit: {},
      inJourney: [],
    });
  });

  test('one person, one place at every checkpoint; the merchant keeps their home record', () => {
    expect(epochs).toHaveLength(27);
    for (const epoch of epochs) expect(epoch.present + epoch.inJourney, `${epoch.epoch}`).toBe(24);
    expect(epochs.some((epoch) => epoch.inJourney > 0)).toBe(true);
    // Settled: present in Dongdu with exactly the carried cash spent on the second contract.
    expect(seen['merchantInDongdu']).toBe(200_000);
    expect(seen['merchantEscrow']).toBe(40 * 450);
    // The home record stays (departed), with what the merchant did not carry.
    expect(runtimes.beiling.state.world.agents[MERCHANT]).toBeDefined();
    // Identity continuity: the merchant's person page is theirs in Dongdu, as they wrote it.
    expect(runtimes.dongdu.state.cognition[MERCHANT]?.['person-bl-r-wang-xiu']).toMatchObject({
      ownerId: MERCHANT,
      statement: '王秀在货运站卖钢材，价格公道。',
      people: [SELLER],
      active: true,
    });
    // The worker is home and present again.
    expect(runtimes.qingshui.state.world.agents[WORKER]).toBeDefined();
  });

  test('the dividend guard, body-input-v2 and the one-day gazette', () => {
    expect(seen['dividend']).toBe('bank:distribution-exceeds-retained-earnings');
    const preview = seen['bodyPreview'] as { normalized?: string[] };
    expect(preview, JSON.stringify(preview)).toMatchObject({ valid: true });
    expect(preview.normalized).toEqual([
      'legs[0]: field travel → kind "go"',
      'legs[0].travel: "walk" → {"mode":"walk"}',
    ]);
    expect(seen['gazetteBefore']).toBe('gazette-not-received');
    expect((seen['gazetteAfter'] as OpenToolResult).ok).toBe(true);
  });

  test('the observatory and scorecard write nothing', () => {
    const before = fileHashes();
    const first = observeCivilization(civRoot, { scorecard: true });
    const second = observeCivilization(civRoot, { scorecard: true });
    expect(fileHashes()).toEqual(before);
    expect(digest(first)).toBe(digest(second));
    for (const town of first.towns) expect(town.untranslated, town.townId).toBe(0);
  });

  test('each town replays alone from genesis, no snapshot, to its live state', () => {
    for (const townId of TOWNS) {
      const runtime = runtimes[townId];
      const dir = civilizationPaths(civRoot).town(townId);
      const manifest = JSON.parse(
        readFileSync(join(dir, 'manifest.json'), 'utf8'),
      ) as OpenSocietyManifest;
      let replayed = initialOpenSocietyState(manifest);
      forEachCommittedRecord(dir, (commit: OpenSocietyCommit) => {
        replayed = applyOpenSocietyCommit(replayed, commit);
      });
      expect(digest(replayed), townId).toBe(digest(runtime.state));
    }
  });
});
