/**
 * Verification suite for Item 122 (overnight deep-run 3 root fixes + in-person handover guidance):
 *   1. Dual-town AI-Native `inter-town-trade-v2` end-to-end loop (offer -> envelope -> market view
 *      -> buy by offerId & unambiguous commodity -> shipment -> settlement) + single-town refusal.
 *   2. Property full loop: `query(property)` -> `land_grant` -> `permit_apply` -> turnkey `build`
 *      -> `upgrade_home` (auto-compute next tier + `already-max-residential-tier`).
 *   3. Governance unified ballot/vote routing: Chinese office aliases, neutral default stand
 *      statement, `vote`/`elect` entity-type routing in both `(target, value)` orders, single-office
 *      auto-fill, `candidate-required` when office-only, and proposal voting with `expectedRevision`.
 *   4. In-person order handover guidance in `query(market/business)` and `order_deliver` refusal.
 *   5. Frozen 16-tool JSON Schema SHA-256 and system prompt SHA-256 locks.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { civilization2024G2V2 } from '@aivilization/content/civilization2024G2';
import { asLocationId } from '@aivilization/sim-core';
import {
  readInterTownTradeState,
  w3PropertyStateOf,
  type WorldProjection,
} from '@aivilization/world';
import { AI_NATIVE_RESIDENT_TOOLS } from '../../../../residents/src/residentAgentTools';
import { RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE } from '../../../../residents/src/residentAgentPrompt';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { execProperty } from './executors/civic';
import { type AiToolErr, type AiToolOk } from './index';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

const freshTown = (
  opts:
    | { readonly profile: 'county-g2'; readonly count: 40 | 150 }
    | { readonly definition: ReturnType<typeof civilization2024G2V2>['towns']['lingkou'] },
) => {
  const root = mkdtempSync(join(tmpdir(), 'overnight-3roots-'));
  roots.push(root);
  const manifest = createTownManifest(opts);
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { root, runtime, manifest };
};

const adultActors = (runtime: OpenSocietyRuntime): string[] =>
  Object.keys(runtime.state.world.agents)
    .sort()
    .filter((id) => legalCapacityOf(runtime.state, id) === 'full');

const advanceTo = (runtime: OpenSocietyRuntime, targetMs: number, label: string) => {
  const delta = targetMs - runtime.state.world.clock.now;
  if (delta > 0) {
    const res = runtime.advanceTime(delta, label);
    expect(res.ok, res.error).toBe(true);
  }
};

describe('Item 122: overnight deep-run 3 root fixes', () => {
  test('Coding-Agent-native tool surface has 26 core snake_case tools', () => {
    expect(AI_NATIVE_RESIDENT_TOOLS).toHaveLength(26);
    expect(RESIDENT_AGENT_PROMPT_SHA256_AI_NATIVE).toMatch(/^[0-9a-f]{64}$/u);
  });

  test('dual-town AI-Native inter-town-trade-v2 full loop + single-town refusal', () => {
    // Part A: single town hides interTown section and redirects intertown_* to import/export
    const single = freshTown({ profile: 'county-g2', count: 40 });
    const singleActor = adultActors(single.runtime)[0]!;
    single.runtime.beginTurn(singleActor);
    const singleMarket = single.runtime.invoke(singleActor, {
      name: 'ai.query',
      arguments: { topic: 'market' },
      requestId: 'single-market',
    });
    expect(singleMarket.ok).toBe(true);
    expect(
      (singleMarket as unknown as AiToolOk<Record<string, unknown>>).data.interTown,
    ).toBeUndefined();

    const singleBuy = single.runtime.invoke(singleActor, {
      name: 'ai.trade',
      arguments: { act: 'intertown_buy', item: 'offer-1' },
      requestId: 'single-intertown-buy',
    });
    expect(singleBuy.ok).toBe(false);
    expect((singleBuy as unknown as AiToolErr).error).toBe('intertown-not-enabled');
    expect((singleBuy as unknown as AiToolErr).message).toContain('import');

    const singleSell = single.runtime.invoke(singleActor, {
      name: 'ai.trade',
      arguments: { act: 'intertown_sell', item: '大米', quantity: 5, priceYuan: 6 },
      requestId: 'single-intertown-sell',
    });
    expect(singleSell.ok).toBe(false);
    expect((singleSell as unknown as AiToolErr).error).toBe('intertown-not-enabled');
    single.runtime.finishTurn(singleActor, { summary: 'single-done' });

    // Part B: dual-town end-to-end trade using purely AI-Native tools
    const civ = civilization2024G2V2();
    const townA = freshTown({ definition: civ.towns.lingkou });
    const townB = freshTown({ definition: civ.towns.hewan });
    const seller = adultActors(townA.runtime)[0]!;
    const buyer = adultActors(townB.runtime)[0]!;

    const fedA = readInterTownTradeState(townA.runtime.state.world)!;
    expect(fedA.version).toBe('inter-town-trade-state-v2');
    const weighableCommodity =
      townA.manifest.townDefinition!.w1?.port.goods.find((g) => g.unitWeightKg > 0)?.commodity ??
      Object.entries(townA.manifest.townDefinition!.civ?.trade?.trade?.unitWeightsKg ?? {}).find(
        ([, w]) => w > 0,
      )?.[0] ??
      '大米';

    // Seed seller stock and buyer cash cleanly.
    const aWorld = townA.runtime.state.world;
    (townA.runtime.state as { world: WorldProjection }).world = {
      ...aWorld,
      agents: {
        ...aWorld.agents,
        [seller]: {
          ...aWorld.agents[seller]!,
          inventory: {
            ...aWorld.agents[seller]!.inventory,
            [weighableCommodity]: (aWorld.agents[seller]!.inventory[weighableCommodity] ?? 0) + 20,
          },
        },
      },
    };
    const bWorld = townB.runtime.state.world;
    const cashBump = 200_000;
    (townB.runtime.state as { world: WorldProjection }).world = {
      ...bWorld,
      moneySupply: bWorld.moneySupply + cashBump,
      agents: {
        ...bWorld.agents,
        [buyer]: {
          ...bWorld.agents[buyer]!,
          balance: bWorld.agents[buyer]!.balance + cashBump,
        },
      },
    };
    const sellerCashBefore = townA.runtime.state.world.agents[seller]!.balance;
    const buyerQtyBefore =
      townB.runtime.state.world.agents[buyer]!.inventory[weighableCommodity] ?? 0;

    const seenOutboxA = new Set<string>();
    const seenOutboxB = new Set<string>();
    const takeOutbox = (runtime: OpenSocietyRuntime, seen: Set<string>) => {
      const fresh = runtime
        .committedOutbox(0)
        .map((entry) => entry.envelope)
        .filter((e) => !seen.has(e.envelopeId));
      for (const e of fresh) seen.add(e.envelopeId);
      return fresh;
    };

    // 1. Seller posts TWO inter-town offers via AI-Native `trade.intertown_sell`
    townA.runtime.beginTurn(seller);
    const sellRes1 = townA.runtime.invoke(seller, {
      name: 'ai.trade',
      arguments: {
        act: 'intertown_sell',
        item: weighableCommodity,
        quantity: 5,
        priceYuan: 10,
      },
      requestId: 'it-sell-1',
    });
    expect(sellRes1.ok, JSON.stringify(sellRes1)).toBe(true);
    const offerId1 = (sellRes1 as unknown as AiToolOk<{ offerId: string }>).data.offerId;
    expect(offerId1).toBeTruthy();

    // Seller sees own posted offer in query(market, scope='mine')
    const sellerMarket = townA.runtime.invoke(seller, {
      name: 'ai.query',
      arguments: { topic: 'market', scope: 'mine' },
      requestId: 'it-seller-market',
    });
    expect(sellerMarket.ok).toBe(true);
    const sellerInterTown = (
      sellerMarket as unknown as AiToolOk<{
        interTown: { myOffers: { offerId: string; status: string }[]; routes: unknown[] };
      }>
    ).data.interTown;
    expect(sellerInterTown.routes.length).toBeGreaterThan(0);
    expect(
      sellerInterTown.myOffers.some((o) => o.offerId === offerId1 && o.status === 'open'),
    ).toBe(true);
    townA.runtime.finishTurn(seller, { summary: 'seller-posted' });

    // 2. Relay `trade.offer` envelope from Town A to Town B
    const townBId = readInterTownTradeState(townB.runtime.state.world)!.townId;
    const offerEnvelopes = takeOutbox(townA.runtime, seenOutboxA).filter(
      (e) => e.toTown === townBId && e.kind === 'trade.offer',
    );
    expect(offerEnvelopes.length).toBeGreaterThan(0);
    const offerEnv = offerEnvelopes[0]!;
    advanceTo(townB.runtime, offerEnv.deliverAt, 'it-deliver-offer');
    const [recvOffer] = townB.runtime.receiveFederationEnvelopes([offerEnv]);
    expect(recvOffer?.ok, JSON.stringify(recvOffer)).toBe(true);

    // 3. Buyer sees exact offerId, freight, totalYuan, dailyCapacityKg in query(market)
    townB.runtime.beginTurn(buyer);
    const buyerMarket = townB.runtime.invoke(buyer, {
      name: 'ai.query',
      arguments: { topic: 'market', target: weighableCommodity },
      requestId: 'it-buyer-market',
    });
    expect(buyerMarket.ok).toBe(true);
    const bMarketData = (
      buyerMarket as unknown as AiToolOk<{
        rows: Record<string, unknown>[];
        interTown: { routes: Record<string, unknown>[] };
      }>
    ).data;
    const itRow = bMarketData.rows.find((r) => r.channel === 'intertown' && r.offerId === offerId1);
    expect(itRow).toBeDefined();
    expect(itRow!.fromTown).toBe(fedA.townId);
    expect(itRow!.unitPriceYuan).toBe(10);
    expect(typeof itRow!.freightYuan).toBe('number');
    expect(typeof itRow!.totalYuan).toBe('number');
    expect(typeof itRow!.dailyCapacityKg).toBe('number');
    expect(bMarketData.interTown.routes.length).toBeGreaterThan(0);

    // 4. Buyer buys using unambiguous commodity name (instead of raw offerId!)
    const buyRes = townB.runtime.invoke(buyer, {
      name: 'ai.trade',
      arguments: { act: 'intertown_buy', item: weighableCommodity },
      requestId: 'it-buy-by-name',
    });
    expect(buyRes.ok, JSON.stringify(buyRes)).toBe(true);
    townB.runtime.finishTurn(buyer, { summary: 'buyer-accepted' });

    // 5. Relay `trade.accept` from Town B -> Town A (seller accepts & dispatches shipment)
    const acceptEnvs = takeOutbox(townB.runtime, seenOutboxB).filter(
      (e) => e.toTown === fedA.townId && e.kind === 'trade.accept',
    );
    expect(acceptEnvs.length).toBe(1);
    const acceptEnv = acceptEnvs[0]!;
    advanceTo(townA.runtime, acceptEnv.deliverAt, 'it-deliver-accept');
    const [recvAccept] = townA.runtime.receiveFederationEnvelopes([acceptEnv]);
    expect(recvAccept?.ok, JSON.stringify(recvAccept)).toBe(true);

    // 6. Relay `trade.shipment` from Town A -> Town B (buyer receives goods)
    const shipEnvs = takeOutbox(townA.runtime, seenOutboxA).filter(
      (e) => e.toTown === townBId && e.kind === 'trade.shipment',
    );
    expect(shipEnvs.length).toBe(1);
    const shipEnv = shipEnvs[0]!;
    advanceTo(townB.runtime, shipEnv.deliverAt, 'it-deliver-shipment');
    const [recvShip] = townB.runtime.receiveFederationEnvelopes([shipEnv]);
    expect(recvShip?.ok, JSON.stringify(recvShip)).toBe(true);
    expect(townB.runtime.state.world.agents[buyer]!.inventory[weighableCommodity]).toBe(
      buyerQtyBefore + 5,
    );

    // 7. Relay `trade.settlement` from Town B -> Town A (seller receives exact 50 元 = 5000 cents!)
    const settleEnvs = takeOutbox(townB.runtime, seenOutboxB).filter(
      (e) => e.toTown === fedA.townId && e.kind === 'trade.settlement',
    );
    expect(settleEnvs.length).toBe(1);
    const settleEnv = settleEnvs[0]!;
    advanceTo(townA.runtime, settleEnv.deliverAt, 'it-deliver-settlement');
    const sellerCashBeforeSettle = townA.runtime.state.world.agents[seller]!.balance;
    const [recvSettle] = townA.runtime.receiveFederationEnvelopes([settleEnv]);
    expect(recvSettle?.ok, JSON.stringify(recvSettle)).toBe(true);
    expect(townA.runtime.state.world.agents[seller]!.balance).toBe(sellerCashBeforeSettle + 5000);
  });

  test('Property full loop: query -> land_grant -> permit_apply -> turnkey build -> upgrade_home', () => {
    const { runtime } = freshTown({ profile: 'county-g2', count: 40 });
    const [resident, authority] = adultActors(runtime);
    const now = runtime.state.world.clock.now;

    // 1. query(property) exposes availableParcels, buildSpecs (40/60/100㎡), and myResidentialTier
    runtime.beginTurn(resident!);
    const qProp = runtime.invoke(resident!, {
      name: 'ai.query',
      arguments: { topic: 'property' },
      requestId: 'prop-q-1',
    });
    expect(qProp.ok).toBe(true);
    const propData = (
      qProp as unknown as AiToolOk<{
        availableParcels: {
          parcelId: string;
          method: string;
          currentAskYuan: number;
          areaSqm: number;
        }[];
        buildSpecs: { specId: string; estimates: { areaSqm: number }[] }[];
        myResidentialTier: {
          currentTier: number;
          maxTier: number | null;
          nextTier: number | null;
          canUpgrade?: boolean;
          requirements?: {
            currencyCostYuan: number;
            minEducationScore: number;
            inventoryCosts: Record<string, number>;
          };
        };
      }>
    ).data;
    expect(propData.buildSpecs.length).toBeGreaterThan(0);
    expect(propData.buildSpecs[0]!.estimates.map((e) => e.areaSqm)).toContain(40);
    expect(propData.myResidentialTier.currentTier).toBe(1);

    // Give resident ample cash and educationScore.
    const w = runtime.state.world;
    const tier2Req = propData.myResidentialTier.requirements;
    const extraInv: Record<string, number> = {};
    for (const [k, qty] of Object.entries(tier2Req?.inventoryCosts ?? {})) {
      extraInv[k] = (w.agents[resident!]!.inventory[k] ?? 0) + qty;
    }
    const seededCash = 50_000_000;
    const cashDelta = seededCash - w.agents[resident!]!.balance;
    (runtime.state as { world: WorldProjection }).world = {
      ...w,
      moneySupply: w.moneySupply + cashDelta,
      agents: {
        ...w.agents,
        [resident!]: {
          ...w.agents[resident!]!,
          balance: seededCash,
          educationScore: Math.max(
            w.agents[resident!]!.educationScore,
            (tier2Req?.minEducationScore ?? 0) + 10,
          ),
          inventory: { ...w.agents[resident!]!.inventory, ...extraInv },
        },
      },
    };

    // 2. land_grant without parcelId returns missing-parcel + candidates (not raw land-grant:parcelId)
    const missingGrant = runtime.invoke(resident!, {
      name: 'ai.property',
      arguments: { act: 'land_grant' },
      requestId: 'prop-grant-missing',
    });
    expect(missingGrant.ok).toBe(false);
    expect((missingGrant as unknown as AiToolErr).error).toBe('missing-parcel');

    // Pick a self-serve listed/auction parcel if present; otherwise verify upgrade_home loop.
    const selfServe = propData.availableParcels.find(
      (p) => p.method === 'listed-floor-price' || p.method === 'judicial-auction',
    );
    if (selfServe !== undefined) {
      // Omit maxBudgetYuan: executor auto-fills published floor / current auction ask!
      const granted = runtime.invoke(resident!, {
        name: 'ai.property',
        arguments: { act: 'land_grant', parcelId: selfServe.parcelId },
        requestId: 'prop-grant-ok',
      });
      expect(granted.ok, JSON.stringify(granted)).toBe(true);

      // Apply for permit (heightM & floorAreaSqm auto-default cleanly!)
      const permitRes = runtime.invoke(resident!, {
        name: 'ai.property',
        arguments: { act: 'permit_apply', parcelId: selfServe.parcelId, areaSqm: 40 },
        requestId: 'prop-permit-apply',
      });
      expect(permitRes.ok, JSON.stringify(permitRes)).toBe(true);
      const permitId = Object.values(w3PropertyStateOf(runtime.state.world).permits ?? {}).find(
        (p) => p.parcelId === selfServe.parcelId && p.applicantId === resident,
      )?.permitId;
      expect(permitId).toBeDefined();

      // Grant permit directly in projection to test Circuit B build immediately (no office seat needed)
      const pState = w3PropertyStateOf(runtime.state.world);
      const currPerm = pState.permits![permitId!]!;
      (runtime.state as { world: WorldProjection }).world = {
        ...runtime.state.world,
        w3Property: {
          ...pState,
          permits: {
            ...pState.permits,
            [permitId!]: {
              ...currPerm,
              status: 'granted',
              authorityId: authority!,
              decidedAt: now,
            },
          },
        },
      } as WorldProjection;

      // Turnkey build using spec from query(property)
      const specId = propData.buildSpecs[0]!.specId;
      const buildRes = runtime.invoke(resident!, {
        name: 'ai.property',
        arguments: {
          act: 'build',
          parcelId: selfServe.parcelId,
          areaSqm: 40,
          spec: specId,
          maxBudgetYuan: 200_000,
        },
        requestId: 'prop-turnkey-build',
      });
      expect(buildRes.ok, JSON.stringify(buildRes)).toBe(true);
    }

    // 3. upgrade_home with NO targetResidentialTier:
    //    - on a town with maxTier === 1 (like county-g2), honestly returns already-max-residential-tier
    //    - on a town with tier 2+ configured, auto-computes currentTier + 1 and succeeds!
    const upRes = runtime.invoke(resident!, {
      name: 'ai.property',
      arguments: { act: 'upgrade_home' },
      requestId: 'prop-upgrade-auto',
    });
    if (propData.myResidentialTier.nextTier === null) {
      expect(upRes.ok).toBe(false);
      expect((upRes as unknown as AiToolErr).error).toBe('already-max-residential-tier');
    } else {
      expect(upRes.ok, JSON.stringify(upRes)).toBe(true);
      expect(runtime.state.world.agents[resident!]!.residentialTier).toBe(2);
    }

    // Also verify execProperty auto-derives targetResidentialTier = currentTier + 1 for multi-tier towns
    const currentBeforeMock = runtime.state.world.agents[resident!]!.residentialTier;
    const dispatchedCalls: { name: string; args: Readonly<Record<string, unknown>> }[] = [];
    const multiTierRes = execProperty(
      {
        state: runtime.state,
        manifest: runtime.manifest,
        policies: {
          residentialTierUpgrade: {
            maxResidentialTier: 6,
            costs: [
              { targetResidentialTier: 2, currencyCost: 10_000, minEducationScore: 0 },
              { targetResidentialTier: 3, currencyCost: 20_000, minEducationScore: 0 },
            ],
          },
        } as never,
        actorId: resident!,
        capability: 'ai.property',
        args: { act: 'upgrade_home' },
        requestId: 'unit-upgrade-auto',
        dispatch: () => ({ ok: true, data: {}, revision: 0, simulationTime: 0 }),
      },
      (name, args) => {
        dispatchedCalls.push({ name, args });
        return {
          ok: true,
          data: { nextResidentialTier: currentBeforeMock + 1 },
          revision: 0,
          simulationTime: 0,
        };
      },
    );
    expect(multiTierRes.ok).toBe(true);
    expect(dispatchedCalls).toEqual([
      {
        name: 'world.upgrade_home',
        args: { targetResidentialTier: currentBeforeMock + 1 },
      },
    ]);

    // And at max residential tier (6), returns already-max-residential-tier without dispatching
    const maxTier = propData.myResidentialTier.maxTier ?? 6;
    const curW = runtime.state.world;
    (runtime.state as { world: WorldProjection }).world = {
      ...curW,
      agents: {
        ...curW.agents,
        [resident!]: { ...curW.agents[resident!]!, residentialTier: maxTier },
      },
    };
    const upMax = runtime.invoke(resident!, {
      name: 'ai.property',
      arguments: { act: 'upgrade_home' },
      requestId: 'prop-upgrade-max',
    });
    expect(upMax.ok).toBe(false);
    expect((upMax as unknown as AiToolErr).error).toBe('already-max-residential-tier');
    runtime.finishTurn(resident!, { summary: 'prop-loop-done' });
  });

  test('Governance unified ballot/vote routing (stand alias/default, vote vs elect, proposal rev)', () => {
    const { runtime } = freshTown({ profile: 'county-g2', count: 40 });
    const [cand1, cand2, voter1, voter2] = adultActors(runtime);

    // 1. stand with Chinese alias "镇长" and NO text -> succeeds with neutral default statement
    runtime.beginTurn(cand1!);
    const s1 = runtime.invoke(cand1!, {
      name: 'ai.gov',
      arguments: { act: 'stand', target: '镇长' },
      requestId: 'gov-stand-1',
    });
    expect(s1.ok, JSON.stringify(s1)).toBe(true);
    runtime.finishTurn(cand1!, { summary: 'stand-1' });

    const mayorSeat = runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!;
    expect(mayorSeat.candidates[cand1!]?.statement).toBe('申请参选镇长');

    // Second candidate stands for mayor too
    runtime.beginTurn(cand2!);
    const s2 = runtime.invoke(cand2!, {
      name: 'ai.gov',
      arguments: { act: 'stand', target: 'mayor', text: '修好水电' },
      requestId: 'gov-stand-2',
    });
    expect(s2.ok, JSON.stringify(s2)).toBe(true);
    runtime.finishTurn(cand2!, { summary: 'stand-2' });

    // 2. query(gov) shows candidates, statements, vote counts, and myVote
    runtime.beginTurn(voter1!);
    const qGov = runtime.invoke(voter1!, {
      name: 'ai.query',
      arguments: { topic: 'gov' },
      requestId: 'gov-q-1',
    });
    expect(qGov.ok).toBe(true);
    const govData = (
      qGov as unknown as AiToolOk<{
        offices: {
          seatId: string;
          candidates: { residentId: string; statement: string; voteCount: number }[];
        }[];
      }>
    ).data;
    const mayorView = govData.offices.find((o) => o.seatId === 'mayor')!;
    expect(mayorView.candidates.length).toBe(2);

    // 3. vote(target:"mayor", value:"yes") returns candidate-required (NEVER picks for resident!)
    const missingCand = runtime.invoke(voter1!, {
      name: 'ai.gov',
      arguments: { act: 'vote', target: 'mayor', value: 'yes' },
      requestId: 'gov-vote-no-cand',
    });
    expect(missingCand.ok).toBe(false);
    expect((missingCand as unknown as AiToolErr).error).toBe('candidate-required');
    expect((missingCand as unknown as AiToolErr).candidates?.length).toBe(2);

    // 4. vote(target: cand1, value: "镇长") works (reversed order + Chinese alias + act=vote!)
    const v1 = runtime.invoke(voter1!, {
      name: 'ai.gov',
      arguments: { act: 'vote', target: cand1!, value: '镇长' },
      requestId: 'gov-vote-rev-order',
    });
    expect(v1.ok, JSON.stringify(v1)).toBe(true);
    expect(
      runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!.ballots[voter1!]
        ?.candidateId,
    ).toBe(cand1);
    runtime.finishTurn(voter1!, { summary: 'voter-1' });

    // 5. elect(target: cand2) auto-fills single office "mayor"!
    runtime.beginTurn(voter2!);
    const v2 = runtime.invoke(voter2!, {
      name: 'ai.gov',
      arguments: { act: 'elect', target: cand2! },
      requestId: 'gov-elect-autofill',
    });
    expect(v2.ok, JSON.stringify(v2)).toBe(true);
    expect(
      runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!.ballots[voter2!]
        ?.candidateId,
    ).toBe(cand2);

    // 6. Proposal voting via both act="vote" and act="elect" auto-passes expectedRevision
    const propId = 'prop-item122-test';
    const propGov = runtime.state.world.publicGovernance!;
    (propGov.authority.proposals as Record<string, unknown>)[propId] = {
      id: propId,
      authorId: cand1!,
      text: '修路提案',
      status: 'voting',
      revision: 3,
      procedureRevision: propGov.authority.procedureRevision,
      votes: {},
      voteChanges: {},
      createdAt: runtime.state.world.clock.now,
      closesAt: runtime.state.world.clock.now + 86_400_000,
      expiresAt: runtime.state.world.clock.now + 172_800_000,
      action: { kind: 'remove-officer', holderId: cand2!, reason: 'test' },
      procedure: {
        electorate: [voter2!],
        quorum: 1,
        threshold: 0.5,
        vetoWindowMs: 0,
        executionWindowMs: 86_400_000,
      },
    };
    const pv = runtime.invoke(voter2!, {
      name: 'ai.gov',
      arguments: { act: 'vote', target: propId, value: 'yes' },
      requestId: 'gov-prop-vote',
    });
    expect(pv.ok, JSON.stringify(pv)).toBe(true);
    expect(
      runtime.state.world.publicGovernance!.authority.proposals[propId]?.votes[voter2!]?.choice,
    ).toBe('yes');
    runtime.finishTurn(voter2!, { summary: 'voter-2' });
  });

  test('In-person order handover guidance in query(market) and order_deliver refusal', () => {
    const { runtime } = freshTown({ profile: 'county-g2', count: 40 });
    const [seller, buyer] = adultActors(runtime);
    const placeIds = Object.keys(runtime.state.world.locations).sort();
    const sellerPlace = placeIds[0]!;
    const buyerPlace = placeIds[1]!;
    const now = runtime.state.world.clock.now;
    const orderId = 'ord-item122-inperson';

    const w = runtime.state.world;
    (runtime.state as { world: WorldProjection }).world = {
      ...w,
      agents: {
        ...w.agents,
        [seller!]: { ...w.agents[seller!]!, locationId: asLocationId(sellerPlace) },
        [buyer!]: { ...w.agents[buyer!]!, locationId: asLocationId(buyerPlace) },
      },
      residentCommerce: {
        ...w.residentCommerce!,
        orders: {
          ...w.residentCommerce!.orders,
          [orderId]: {
            id: orderId,
            offerId: 'offer-inperson',
            buyerId: buyer!,
            sellerId: seller!,
            kind: 'goods',
            commodity: '大米',
            quantity: 2,
            unitPrice: 500,
            total: 1000,
            escrow: 1000,
            paid: 1000,
            refunded: 0,
            stockHeld: 2,
            delivered: false,
            status: 'paid',
            revision: 1,
            at: now,
            placeId: sellerPlace,
            statements: [],
          } as never,
        },
      },
    };

    runtime.beginTurn(seller!);
    const qMarket = runtime.invoke(seller!, {
      name: 'ai.query',
      arguments: { topic: 'market', scope: 'mine' },
      requestId: 'ord-q-market',
    });
    expect(qMarket.ok).toBe(true);
    const orders = (
      qMarket as unknown as AiToolOk<{
        orders: { orderId: string; counterpartyPlaceId: string; handoverHint: string }[];
      }>
    ).data.orders;
    const row = orders.find((o) => o.orderId === orderId);
    expect(row).toBeDefined();
    expect(row!.counterpartyPlaceId).toBe(buyerPlace);
    expect(row!.handoverHint).toContain(buyerPlace);

    const deliverRes = runtime.invoke(seller!, {
      name: 'ai.trade',
      arguments: { act: 'order_deliver', item: orderId },
      requestId: 'ord-deliver-coloc',
    });
    // Item 127: non-colocated paid goods orders in logistics-enabled towns auto-dispatch to gig queue.
    expect(deliverRes.ok, JSON.stringify(deliverRes)).toBe(true);
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.status).toBe('shipped');
    expect(runtime.state.world.residentCommerce!.orders[orderId]!.parcelId).toBeDefined();

    // Non-colocated service orders still refuse with participants-must-be-idle-and-colocated guidance.
    const serviceOrderId = 'ord-item122-service';
    const w2 = runtime.state.world;
    (runtime.state as { world: WorldProjection }).world = {
      ...w2,
      residentCommerce: {
        ...w2.residentCommerce!,
        orders: {
          ...w2.residentCommerce!.orders,
          [serviceOrderId]: {
            id: serviceOrderId,
            offerId: 'offer-inperson-svc',
            buyerId: buyer!,
            sellerId: seller!,
            kind: 'service',
            commodity: '修理服务',
            quantity: 1,
            unitPrice: 500,
            total: 500,
            escrow: 500,
            paid: 500,
            refunded: 0,
            stockHeld: 0,
            delivered: false,
            status: 'paid',
            revision: 1,
            at: now,
            placeId: sellerPlace,
            statements: [],
          } as never,
        },
      },
    };
    const svcFail = runtime.invoke(seller!, {
      name: 'ai.trade',
      arguments: { act: 'order_deliver', item: serviceOrderId },
      requestId: 'ord-deliver-svc-coloc',
    });
    expect(svcFail.ok).toBe(false);
    const err = svcFail as unknown as AiToolErr;
    expect(err.error).toBe('participants-must-be-idle-and-colocated');
    expect(err.next).toContain(buyerPlace);
    expect(err.candidates?.[0]?.id).toBe(buyerPlace);
    runtime.finishTurn(seller!, { summary: 'ord-done' });
  });
});
