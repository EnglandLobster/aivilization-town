/**
 * `insolvency-procedure-v2`: a liened property inside the estate (W3 base debt "a liened property
 * cannot enter the estate", RFC W4 §7; evidence: scripted fixture).
 *
 * The same lodge scenario runs twice on county-v3: without v2 (the W3 boundary: the liquidation
 * refuses the mortgaged building by name) and with v2 chosen at founding (the building is listed,
 * sold on the judicial ladder, its mortgage settled in the sale's commit, the price kept in the
 * case's custody, and the distribution pays the lender as a secured claim up to the realisation,
 * marked `priorityVersion: 'v2'`). Money held equals the supply after every commit and the v2 run
 * replays from genesis byte for byte.
 */
import { describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { INSOLVENCY_PRIORITY_TIERS_V2 } from '@aivilization/credit';
import {
  insolvencyV2Active,
  readW3InstitutionState,
  readW3PropertyProjection,
  type W4BankingTerms,
} from '@aivilization/world';
import {
  bankingDefinition,
  bankingManifest,
  bankingScriptRunner,
  DAY,
  electorateOf,
  replayBankingFromGenesis,
} from './goldenHarness';

const SEED = 'w4-insolvency-v2';
const LODGE = 'w4v2-lodge';
const LODGE_PROPERTY = 'property:building-title:w4v2-lodge-plot';

const V2: W4BankingTerms = {
  insolvencyV2: {
    version: 'insolvency-procedure-v2',
    tiers: [...INSOLVENCY_PRIORITY_TIERS_V2],
    lienedPropertyInEstate: true,
  },
};

function run(v2: boolean) {
  const e = electorateOf(bankingManifest({ seed: SEED, definition: bankingDefinition(SEED, {}) }));
  const roles = {
    judge: e[0]!,
    proposer: e[1]!,
    voters: e.slice(2, 10),
    owner: e[10]!,
    cook: e[11]!,
    lender: e[12]!,
    admin: e[13]!,
    buyer: e[14]!,
  };
  const manifest = bankingManifest({
    seed: SEED,
    definition: bankingDefinition(SEED, v2 ? V2 : {}),
    enterprises: [
      {
        enterpriseId: LODGE,
        name: 'lodge',
        ownerAgentId: roles.owner,
        balance: 3_000,
        employeeAgentIds: [roles.cook],
        wageArrears: 8_000,
      },
    ],
    topUps: { [roles.lender]: 30_000, [roles.buyer]: 60_000 },
  });
  const town = bankingScriptRunner(manifest);
  expect(insolvencyV2Active(town.state.world)).toBe(v2);
  const ok = (actor: string, operation: string, payload: Record<string, unknown> = {}) => {
    const result = town.invoke(actor, operation, payload);
    expect(result.ok, `${operation}: ${result.reason}`).toBe(true);
    return result.data ?? {};
  };
  const sidecar = () => readW3InstitutionState(town.state.world)!;
  town.openingFacts([
    {
      type: 'PropertyRegistered',
      payload: {
        record: {
          version: 'property-transfer-v1',
          propertyId: LODGE_PROPERTY,
          parcelId: 'w4v2-lodge-plot',
          rightKind: 'building-title',
          holderId: LODGE,
          liens: [],
          registeredAt: 0,
        },
        price: { price: 40_000, at: 0, factId: 'opening:w4v2-lodge' },
      },
    },
  ]);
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
    ],
  });
  for (const voter of roles.voters)
    ok(voter, 'constitution.vote', { measureId: appoint['measureId'], approve: true });
  town.advance(7 * DAY);
  ok(roles.proposer, 'constitution.decide', { measureId: appoint['measureId'] });
  const terms = {
    propertyId: LODGE_PROPERTY,
    principal: 10_000,
    installmentCount: 10,
    termMonths: 10,
  };
  ok(roles.owner, 'mortgage.issue', { ...terms, counterpartyId: roles.lender });
  const mortgageId = ok(roles.lender, 'mortgage.issue', { ...terms, counterpartyId: LODGE })[
    'mortgageId'
  ] as string;
  const caseId = ok(roles.cook, 'insolvency.file', {
    debtorId: LODGE,
    factRefs: [`wages:${LODGE}`],
  })['caseId'] as string;
  ok(roles.judge, 'insolvency.accept', { caseId, administratorId: roles.admin });
  ok(roles.cook, 'insolvency.claim', {
    caseId,
    tier: 'wages',
    amount: 8_000,
    factRefs: [`wages:${LODGE}`],
  });
  ok(roles.lender, 'insolvency.claim', {
    caseId,
    tier: 'secured',
    amount: 10_000,
    factRefs: [`mortgage:${mortgageId}`],
    collateralLotIds: [LODGE_PROPERTY],
  });
  for (const claimId of Object.keys(sidecar().insolvency![caseId]!.claims).sort())
    ok(roles.admin, 'insolvency.review', { caseId, claimId, verdict: 'admit' });
  town.advance(31 * DAY, 2);
  ok(roles.admin, 'insolvency.plan', { caseId, kind: 'liquidation' });
  ok(roles.cook, 'insolvency.vote', { caseId, approve: true });
  ok(roles.lender, 'insolvency.vote', { caseId, approve: true });
  town.advance(15 * DAY);
  const lots = [{ propertyId: LODGE_PROPERTY, startingPrice: 30_000, floorPrice: 10_000 }];
  return { town, roles, ok, caseId, mortgageId, lots, sidecar };
}

// C1/C2 (2-core CI): each test founds a county-v3 town of 150; at least 120 s each.
describe(
  'insolvency-procedure-v2: the liened property in the estate (scripted fixture)',
  { timeout: 120_000 },
  () => {
    test('without v2 the W3 boundary stands: the mortgaged building is refused by name', () => {
      const { town, roles, caseId, lots } = run(false);
      const revision = town.state.revision;
      const result = town.invoke(roles.admin, 'insolvency.liquidate', { caseId, lots });
      expect(result).toMatchObject({
        ok: false,
        reason: `insolvency:property-lien-outstanding:${LODGE_PROPERTY}`,
      });
      expect(town.state.revision).toBe(revision);
    });

    test('with v2 it is sold in the procedure, the mortgage settles in the sale, the lender is paid as secured', () => {
      const { town, roles, ok, caseId, mortgageId, lots, sidecar } = run(true);
      const listed = ok(roles.admin, 'insolvency.liquidate', { caseId, lots });
      const [auctionId] = listed['auctions'] as string[];
      const custodyId = sidecar().insolvency![caseId]!.custodyId!;
      const estateBefore = sidecar().custody![custodyId]!.balance;
      const sale = ok(roles.buyer, 'auction.buy', { auctionId, bid: 30_000 });
      expect(sale).toMatchObject({ price: 30_000, mortgageId, priorityVersion: 'v2' });
      const property = readW3PropertyProjection(town.state.world)!;
      expect(property.property!.records[LODGE_PROPERTY]).toMatchObject({
        holderId: roles.buyer,
        liens: [],
      });
      expect(property.mortgages!.mortgages[mortgageId]!.status).toBe('settled');
      expect(sidecar().custody![custodyId]!.balance).toBeCloseTo(estateBefore + 30_000, 6);
      const lenderBefore = town.state.world.agents[roles.lender]!.balance;
      const distributed = ok(roles.admin, 'insolvency.distribute', { caseId, fee: 0 });
      const lines = distributed['lines'] as { claimId: string; tier: string; amount: number }[];
      const secured = lines.filter((line) => line.tier === 'secured');
      expect(secured.reduce((sum, line) => sum + line.amount, 0)).toBe(10_000);
      expect(town.state.world.agents[roles.lender]!.balance - lenderBefore).toBeCloseTo(10_000, 6);
      const fact = town.commits
        .flatMap((commit) => commit.worldEvents ?? [])
        .find((event) => event.type === 'InsolvencyDistributionRecorded');
      expect((fact?.payload as { priorityVersion?: string }).priorityVersion).toBe('v2');
      expect(sidecar().insolvency![caseId]!.record.status).toBe('closed');
      for (const check of town.checks)
        expect(check.moneyGapCents, `BC1 r${check.revision}`).toBe(0);
      const replayed = replayBankingFromGenesis(town.genesis, town.commits);
      expect(canonicalJsonDigest(replayed)).toBe(canonicalJsonDigest(town.state));
    });
  },
);
