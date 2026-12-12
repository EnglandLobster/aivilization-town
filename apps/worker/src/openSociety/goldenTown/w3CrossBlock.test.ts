/**
 * W3.F cross-block end to end on `county-town-2024-v3` (evidence grade: scripted fixture).
 *
 * One founded county-v3 town (150 residents, every W3 key on) runs resident acts through the same
 * unified `feature.invoke` dispatch the runtime uses, commits each outcome as a journal commit,
 * advances time through the one W3 cadence call point, and checks after every commit that the
 * money every domestic account holds (custody accounts and land funds included) equals the
 * recorded supply:
 *
 * 1. an enterprise holding a real property goes insolvent: the creditor files, the judge accepts
 *    (stay, custody), claims are admitted, liquidation is voted, the property is listed on block Ⅰ's
 *    judicial ladder, a buyer takes it (block Ⅱ's title moves in the same commit) and the estate is
 *    distributed in priority order with fee + distributions + residual = what was realized;
 * 2. municipal bonds are authorized and subscribed, the treasury pays a builder, the builder takes
 *    a development permit on the property it bought and builds it through the construction ledger,
 *    while the land fund keeps every grant price and the bond pays its coupon on the cadence;
 *
 * and the whole script replays from genesis to the same state digest.
 */
import { translateW3Fact } from '../observation/facts/w3';
import { describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { constructionLedgerConserves } from '@aivilization/materials';
import {
  createW3PortBindings,
  readW3InstitutionState,
  readW3PropertyProjection,
} from '@aivilization/world';
import { DAY, moneyGap, openingManifest, replayFromGenesis, scriptRunner } from './w3Block1Harness';
import type { OpenSocietyManifest } from '../types';
import { sweepW3Operations, sweepW3RecordValidators, sweepW3Translators } from './w3ContractSweep';
import { runW3FeatureOperation } from '../w3FeatureOperations';
import { W3_FEATURE_OPERATIONS } from '../w3OperationCatalog';

const SEED = 'w3f-cross-block';
const WORKSHOP = 'w3f-workshop';
const LODGE = 'w3f-lodge';
const CENTRE = 'parcel-grant-centre-1';
const EAST = 'parcel-grant-east-1';
const CENTRE_PROPERTY = `property:use-right:${CENTRE}`;
const EAST_PROPERTY = `property:use-right:${EAST}`;
const LODGE_PROPERTY = 'property:building-title:w3f-lodge-plot';

function electorate(manifest: OpenSocietyManifest): string[] {
  return [...(manifest.initialWorld.publicGovernance?.authority.grant.residents ?? [])].sort();
}

function buildTown() {
  const e = electorate(openingManifest({ seed: SEED, enterprises: [] }));
  const roles = {
    judge: e[0]!,
    mayor: e[1]!,
    admin: e[2]!,
    proposer: e[3]!,
    voters: e.slice(4, 12),
    workshopOwner: e[12]!,
    workshopCook: e[13]!,
    lodgeOwner: e[14]!,
    lodgeCook: e[15]!,
    builder: e[16]!,
    borrower: e[17]!,
    lender: e[18]!,
    auctionBuyer: e[19]!,
    lodgeLender: e[20]!,
    subscriber1: e[21]!,
    subscriber2: e[22]!,
  };
  const base = openingManifest({
    seed: SEED,
    enterprises: [
      {
        enterpriseId: WORKSHOP,
        name: 'workshop',
        ownerAgentId: roles.workshopOwner as never,
        occupationName: 'carpenter',
        balance: 50_000,
        inventory: {},
        employeeAgentIds: [roles.workshopCook] as never,
        wageArrears: 30_000,
      },
      {
        enterpriseId: LODGE,
        name: 'lodge',
        ownerAgentId: roles.lodgeOwner as never,
        occupationName: 'innkeeper',
        balance: 3_000,
        inventory: {},
        employeeAgentIds: [roles.lodgeCook] as never,
        wageArrears: 8_000,
      },
    ],
    topUps: {
      [roles.builder]: 80_000,
      [roles.borrower]: 108_000,
      [roles.lender]: 60_000,
      [roles.auctionBuyer]: 60_000,
      [roles.lodgeLender]: 30_000,
      [roles.subscriber1]: 20_000,
      [roles.subscriber2]: 20_000,
    },
  });
  // Opening slice (data, not behaviour): the builder holds the materials of one old-brick building.
  // The permit authority is the constitution's seated mayor (a county-v3 town has no base offices).
  const definition = base.townDefinition!;
  const spec = definition.w2!.builtStock.specs.find((entry) => entry.specId === 'old-brick')!;
  const materials = Object.fromEntries(
    Object.entries(spec.materialCosts).map(([good, perSqm]) => [good, perSqm * 120]),
  );
  const world = base.initialWorld;
  const builder = world.agents[roles.builder]!;
  const manifest: OpenSocietyManifest = {
    ...base,
    initialWorld: {
      ...world,
      agents: {
        ...world.agents,
        [roles.builder]: { ...builder, inventory: { ...builder.inventory, ...materials } },
      },
    },
  };
  return { manifest, roles };
}

function runScript() {
  const { manifest, roles } = buildTown();
  const town = scriptRunner(manifest);
  const ok = (actor: string, operation: string, payload: Record<string, unknown> = {}) => {
    const result = town.invoke(actor, operation, payload);
    expect(result.ok, `${operation}: ${result.reason}`).toBe(true);
    // Money held (custody accounts and land funds included) equals the supply after every commit.
    expect(moneyGap(town.state)).toBeCloseTo(0, 6);
    return result.data ?? {};
  };
  const refused = (
    actor: string,
    operation: string,
    payload: Record<string, unknown>,
    reason: string,
  ) => {
    const revision = town.state.revision;
    const result = town.invoke(actor, operation, payload);
    expect(result.ok, `${operation} should be refused`).toBe(false);
    expect(result.reason).toBe(reason);
    expect(town.state.revision).toBe(revision);
  };
  const balance = (id: string) =>
    town.state.world.agents[id]?.balance ?? town.state.world.enterprises[id]?.balance ?? 0;
  const sidecar = () => readW3InstitutionState(town.state.world)!;
  const property = () => readW3PropertyProjection(town.state.world)!;
  const ports = () => createW3PortBindings(town.state.world, town.definition);
  const trace: Record<string, unknown> = {};
  expect(moneyGap(town.state)).toBeCloseTo(0, 6);

  // --- opening slice: the lodge's own building -------------------------------------------------
  town.openingFacts([
    {
      type: 'PropertyRegistered',
      payload: {
        record: {
          version: 'property-transfer-v1',
          propertyId: LODGE_PROPERTY,
          parcelId: 'w3f-lodge-plot',
          rightKind: 'building-title',
          holderId: LODGE,
          liens: [],
          registeredAt: 0,
        },
        price: { price: 40_000, at: 0, factId: 'opening:w3f-lodge' },
      },
    },
  ]);

  // --- the constitution seats a judge and a mayor ---------------------------------------------
  const appoint = ok(roles.proposer, 'constitution.propose', {
    components: [
      {
        componentId: 'office-judge',
        kind: 'office',
        publicActs: ['rule-case', 'set-courts'],
        selection: 'appointment',
        termMs: 4 * 365 * DAY,
        holderId: roles.judge,
      },
      {
        componentId: 'office-mayor',
        kind: 'office',
        publicActs: ['set-tax', 'set-budget', 'pay', 'issue-debt', 'spend-budget'],
        selection: 'appointment',
        termMs: 2 * 365 * DAY,
        holderId: roles.mayor,
      },
    ],
  });
  for (const voter of roles.voters)
    ok(voter, 'constitution.vote', { measureId: appoint['measureId'], approve: true });
  town.advance(7 * DAY);
  expect(
    ok(roles.proposer, 'constitution.decide', { measureId: appoint['measureId'] }),
  ).toMatchObject({ phase: 'effective' });

  // --- land grants feed the land fund; the workshop and the borrower take public parcels ------
  ok(roles.workshopOwner, 'land.grant', { parcelId: CENTRE, offer: 45_000, granteeId: WORKSHOP });
  const eastAsk = (
    ok(roles.borrower, 'land.read', {})['parcels'] as {
      parcelId: string;
      currentAsk?: number;
      ask?: number;
    }[]
  ).find((parcel) => parcel.parcelId === EAST);
  // The read is world cents; the offer is written in 元.
  const eastOffer = (eastAsk?.currentAsk ?? eastAsk?.ask ?? 6_000_000) / 100;
  ok(roles.borrower, 'land.grant', { parcelId: EAST, offer: eastOffer });
  expect(ports().property.holderOf(CENTRE_PROPERTY)).toBe(WORKSHOP);
  expect(ports().property.holderOf(EAST_PROPERTY)).toBe(roles.borrower);
  const landFund = ports().landFund.balanceOf();
  expect(landFund).toBe((45_000 + eastOffer) * 100);
  expect(ports().landFund.isDedicated()).toBe(true);

  // --- scenario 1: the workshop's insolvency, its property sold on the judicial ladder --------
  town.advance(31 * DAY);
  const filed = ok(roles.workshopCook, 'insolvency.file', {
    debtorId: WORKSHOP,
    factRefs: [`wages:${WORKSHOP}`],
  });
  const caseId = filed['caseId'] as string;
  const accepted = ok(roles.judge, 'insolvency.accept', { caseId, administratorId: roles.admin });
  const custodyId = accepted['custodyId'] as string;
  expect(balance(WORKSHOP)).toBe(0);
  expect(ports().insolvency.isIndividualRecoverySuspended(caseId)).toBe(true);
  // The stay freezes the estate: the debtor cannot sell its property.
  refused(
    roles.workshopOwner,
    'property.sell',
    { propertyId: CENTRE_PROPERTY, counterpartyId: roles.builder, price: 1 },
    'insolvency:stay',
  );
  ok(roles.workshopCook, 'insolvency.claim', {
    caseId,
    tier: 'wages',
    amount: 30_000,
    factRefs: [`wages:${WORKSHOP}`],
  });
  for (const claimId of Object.keys(sidecar().insolvency![caseId]!.claims).sort())
    ok(roles.admin, 'insolvency.review', { caseId, claimId, verdict: 'admit' });
  town.advance(30 * DAY);
  ok(roles.admin, 'insolvency.plan', { caseId, kind: 'liquidation' });
  ok(roles.workshopCook, 'insolvency.vote', { caseId, approve: true });
  town.advance(15 * DAY);
  expect(sidecar().insolvency![caseId]!.record.status).toBe('plan-voted');
  refused(
    roles.admin,
    'insolvency.liquidate',
    { caseId, lots: [{ propertyId: EAST_PROPERTY, startingPrice: 50_000, floorPrice: 30_000 }] },
    `insolvency:lot-not-held:${EAST_PROPERTY}`,
  );
  const liquidated = ok(roles.admin, 'insolvency.liquidate', {
    caseId,
    lots: [{ propertyId: CENTRE_PROPERTY, startingPrice: 50_000, floorPrice: 30_000 }],
  });
  const [propertyAuction] = liquidated['auctions'] as string[];
  expect(ports().auction.readingFor(propertyAuction!)?.status).toBe('listed');
  refused(
    roles.workshopCook,
    'auction.buy',
    { auctionId: propertyAuction, bid: 50_000 },
    'auction:buyer-insufficient-funds',
  );
  const estateBefore = ports().custody.balanceOf({ custodyId });
  // The borrower buys the workshop's lot: block Ⅰ's sale and block Ⅱ's title
  // in one commit, the price into the case custody.
  const sale = ok(roles.borrower, 'auction.buy', { auctionId: propertyAuction, bid: 50_000 });
  expect(sale).toMatchObject({ price: 5_000_000, propertyId: CENTRE_PROPERTY });
  expect(ports().property.holderOf(CENTRE_PROPERTY)).toBe(roles.borrower);
  expect(property().property!.lastPrice[CENTRE_PROPERTY]?.price).toBe(5_000_000);
  expect(ports().custody.balanceOf({ custodyId })).toBe(estateBefore + 5_000_000);
  const realized = ports().custody.balanceOf({ custodyId });
  const cookBefore = balance(roles.workshopCook);
  const distributed = ok(roles.admin, 'insolvency.distribute', { caseId, fee: 500 });
  // fee + distributions + residual = the estate the custody realized, to the cent.
  expect(distributed['estate']).toBeCloseTo(realized, 6);
  expect(
    (distributed['fee'] as number) +
      (distributed['paidToClaims'] as number) +
      (distributed['residual'] as number),
  ).toBeCloseTo(realized, 6);
  const paidOut = distributed['paidToClaims'] as number;
  expect(ports().custody.balanceOf({ custodyId })).toBeCloseTo(0, 6);
  expect(balance(roles.workshopCook) - cookBefore).toBeGreaterThan(0);
  trace['insolvency'] = {
    realized,
    paidOut,
    status: sidecar().insolvency![caseId]!.record.status,
    enterprise: town.state.world.enterprises[WORKSHOP]?.status,
  };
  expect(sidecar().insolvency![caseId]!.record.status).toBe('closed');

  // --- scenario 3: bonds → the treasury pays the builder → permit → construction ------------
  const resolution = ok(roles.mayor, 'debt.propose', {
    principal: 20_000,
    couponBps: 600,
    termDays: 365,
    purpose: ['infrastructure'],
  });
  for (const voter of roles.voters)
    ok(voter, 'constitution.vote', { measureId: resolution['measureId'], approve: true });
  town.advance(7 * DAY);
  ok(roles.mayor, 'constitution.decide', { measureId: resolution['measureId'] });
  const issued = ok(roles.mayor, 'debt.issue', { resolutionId: resolution['measureId'] });
  const issuanceId = issued['issuanceId'] as string;
  const treasury0 = town.state.world.treasury ?? 0;
  ok(roles.subscriber1, 'debt.subscribe', { issuanceId, amount: 12_000 });
  ok(roles.subscriber2, 'debt.subscribe', { issuanceId, amount: 8_000 });
  expect((town.state.world.treasury ?? 0) - treasury0).toBe(2_000_000);
  // The bond proceeds pay the builder's contract (a public spending fact, not minted money).
  const builderBefore = balance(roles.builder);
  ok(roles.mayor, 'public.spend', { service: 'roads', payeeId: roles.builder, amount: 15_000 });
  expect(balance(roles.builder) - builderBefore).toBe(1_500_000);
  // The builder buys the centre lot from the borrower (a consensual sale) and builds on it.
  ok(roles.borrower, 'property.sell', {
    propertyId: CENTRE_PROPERTY,
    counterpartyId: roles.builder,
    price: 52_000,
  });
  ok(roles.builder, 'property.sell', {
    propertyId: CENTRE_PROPERTY,
    counterpartyId: roles.borrower,
    price: 52_000,
  });
  expect(ports().property.holderOf(CENTRE_PROPERTY)).toBe(roles.builder);
  const permitBase = { parcelId: CENTRE, floorAreaSqm: 120, heightM: 7 };
  refused(roles.borrower, 'permit.apply', permitBase, 'permit:applicant-not-holder');
  ok(roles.builder, 'permit.apply', { ...permitBase, use: 'commercial', permitId: 'w3f-permit' });
  refused(
    roles.borrower,
    'permit.decide',
    { permitId: 'w3f-permit', decision: 'grant' },
    'permit:authority-not-competent',
  );
  {
    ok(roles.mayor, 'permit.decide', { permitId: 'w3f-permit', decision: 'grant' });
    const startPayload = {
      parcelId: CENTRE,
      specId: 'old-brick',
      floors: [
        { level: 0, areaM2: 60, use: 'commercial' },
        { level: 1, areaM2: 60, use: 'residential' },
      ],
      durationDays: 30,
      permitId: 'w3f-permit',
      processId: 'w3f-build',
    };
    ok(roles.builder, 'build.start', startPayload);
    town.advance(46 * DAY);
    const completed = ok(roles.builder, 'build.complete', { processId: 'w3f-build' });
    const built = property().construction!.completed['w3f-build']!;
    expect(constructionLedgerConserves(built)).toBe(true);
    expect(ports().property.holderOf(completed['propertyId'] as string)).toBe(roles.builder);
    trace['construction'] = { propertyId: completed['propertyId'] };
  }
  // The land fund still holds exactly the grant prices: it is dedicated, nobody spent it.
  expect(ports().landFund.balanceOf()).toBeCloseTo(landFund, 6);
  const coupons = town.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .filter((event) => event.type === 'PublicDebtPaymentMade');
  trace['coupons'] = coupons.length;

  return { town, trace, roles };
}

describe('W3.F cross-block end to end on county-town-2024-v3', () => {
  test(
    'insolvency with real property, bonds to construction; replay is identical',
    { timeout: 240_000 },
    () => {
      const { town, trace, roles } = runScript();
      expect(town.gaps.every((gap) => Math.abs(gap) < 1e-6)).toBe(true);
      const replayed = replayFromGenesis(town.genesis, town.commits);
      expect(canonicalJsonDigest(replayed)).toBe(canonicalJsonDigest(town.state));
      expect(trace['insolvency']).toMatchObject({ status: 'closed' });
      // Every record a W3 validator accepts in these payloads survives a one-field corruption sweep.
      const sweep = sweepW3RecordValidators(
        town.commits.flatMap((commit) => (commit.worldEvents ?? []).map((event) => event.payload)),
      );
      expect(sweep.crashes).toEqual([]);
      const read = sweepW3Translators(
        town.commits.flatMap((commit) => commit.worldEvents ?? []),
        translateW3Fact,
      );
      expect(read.throws).toEqual([]);
      expect(read.types).toBeGreaterThanOrEqual(15);
      expect(sweep.matched.length).toBeGreaterThanOrEqual(10);
      // Every operation, called by every role with real committed ids and wrong values on the
      // final state, refuses by name or reads or commits; nothing throws, nothing is mutated.
      const state = town.state;
      const before = canonicalJsonDigest(state.world);
      const institutions = readW3InstitutionState(state.world)!;
      const props = readW3PropertyProjection(state.world)!;
      const ids = [
        ...Object.keys(institutions.insolvency ?? {}),
        ...Object.keys(institutions.auctions ?? {}),
        ...Object.keys(institutions.custody ?? {}),
        ...Object.keys(institutions.claims?.entries ?? {}),
        ...Object.keys(props.property?.records ?? {}),
        ...Object.keys(props.permits?.permits ?? {}),
        WORKSHOP,
        LODGE,
        CENTRE,
        EAST,
        'old-brick',
        ...Object.values(roles).flat(),
      ];
      const actors = [roles.judge, roles.mayor, roles.admin, roles.builder, roles.lender];
      const operations = sweepW3Operations({
        operations: W3_FEATURE_OPERATIONS,
        actors,
        ids,
        call: (actorId, operation, payload) =>
          runW3FeatureOperation(operation, {
            state,
            manifest: town.manifest,
            definition: town.definition,
            actorId,
            requestId: `sweep-${operation}`,
            payload,
          }),
      });
      expect(operations.throws).toEqual([]);
      expect(operations.calls).toBeGreaterThan(20_000);
      expect(operations.reasons.size).toBeGreaterThan(150);
      expect(canonicalJsonDigest(state.world)).toBe(before);
      expect(trace['construction']).toBeDefined();
      expect(trace['coupons'] as number).toBeGreaterThan(0);
    },
  );
});
