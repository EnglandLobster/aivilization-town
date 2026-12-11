/**
 * W3 block Ⅰ on golden town v4, end to end, then replayed from genesis (evidence: scripted fixture).
 *
 * One `county-v3` town (every block Ⅰ key on, 150 residents; the 24-person v4 fixture's beats are
 * the script) runs through the resident entry's operation functions:
 *
 * - the constitution seats a judge and a mayor by appointment, adds an institution and a tax base,
 *   and refuses a measure beyond the higher law with a committed fact;
 * - an overdue noodle shop goes from a creditor's filing through acceptance (grants suspended, an
 *   adjudicated administrator, custody, the stay), claims with a dispute ruled by the judge, a
 *   liquidation vote, the auction ladder and a priority distribution whose sum equals the estate;
 * - a tea house self-files and reorganizes under a voted plan that restores its grants;
 * - an assigned insolvency claim and an assigned bond holding pay their new holders;
 * - a non-compete pays its consideration, a breach is recorded, and only the adjudicator's award
 *   (through custody) moves money;
 * - public debt is authorized by the procedure, subscribed at home and outside, refused above the
 *   ceiling, pays coupons, defaults, tightens, enters receivership and recovers;
 * - an escrow adjudication and a metered-access deposit sit in custody;
 *
 * with money held equal to the recorded supply after every commit, every malformed or unauthorized
 * act refused by name with no commit, and a replay from genesis reaching the same state digest.
 */
import { translateW3Fact } from '../observation/facts/w3';
import { describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  createW3InstitutionPorts,
  charterProjectionOf,
  readW3InstitutionState,
  insolvencyStayActiveFor,
} from '@aivilization/world';
import { waterfallRespectsPriority, type WaterfallClaim } from '@aivilization/credit';
import { foldBalanceSheet } from '@aivilization/enterprise';
import { W3_INSTITUTION_OPERATION_NAMES } from '../w3InstitutionOperations';
import { translateW3InstitutionFact } from '../observation/facts/w3Institution';
import { DAY, moneyGap, openingManifest, replayFromGenesis, scriptRunner } from './w3Block1Harness';
import { w3CountyFixture } from './w3CountyFixture';
import { sweepW3RecordValidators, sweepW3Translators } from './w3ContractSweep';

const SEED = 'w3-block1-golden';
const NOODLE = 'w3b1-noodle-shop';
const TEA = 'w3b1-tea-house';

function electorateOfManifest(manifest: ReturnType<typeof openingManifest>): string[] {
  const residents = manifest.initialWorld.publicGovernance?.authority.grant.residents ?? [];
  return [...residents].sort();
}

function buildTown() {
  const probe = openingManifest({ seed: SEED, enterprises: [] });
  const e = electorateOfManifest(probe);
  const roles = {
    judge: e[0]!,
    mayor: e[1]!,
    admin1: e[2]!,
    admin2: e[3]!,
    proposer: e[4]!,
    voters: e.slice(5, 13),
    noodleOwner: e[13]!,
    cook1: e[14]!,
    cook2: e[15]!,
    lender: e[16]!,
    supplier: e[17]!,
    claimBuyer: e[18]!,
    buyer1: e[19]!,
    buyer2: e[20]!,
    teaOwner: e[21]!,
    teaCreditor1: e[22]!,
    teaCreditor2: e[23]!,
    restricted: e[24]!,
    beneficiary: e[25]!,
    adjudicator: e[26]!,
    subscriber1: e[27]!,
    subscriber2: e[28]!,
    bondBuyer: e[29]!,
    contractor: e[30]!,
    escrowA: e[31]!,
    escrowB: e[32]!,
    escrowJudge: e[33]!,
    licensee: e[34]!,
  };
  const rich = [
    roles.claimBuyer,
    roles.buyer1,
    roles.buyer2,
    roles.beneficiary,
    roles.restricted,
    roles.subscriber1,
    roles.subscriber2,
    roles.bondBuyer,
    roles.escrowA,
    roles.licensee,
  ];
  const manifest = openingManifest({
    seed: SEED,
    enterprises: [
      {
        enterpriseId: NOODLE,
        name: '老街面馆',
        ownerAgentId: roles.noodleOwner as never,
        occupationName: 'chef',
        balance: 2_400,
        inventory: { flour: 40, grain: 30 },
        employeeAgentIds: [roles.cook1, roles.cook2] as never,
        wageArrears: 26_000,
      },
      {
        enterpriseId: TEA,
        name: '河边茶馆',
        ownerAgentId: roles.teaOwner as never,
        occupationName: 'waiter',
        balance: 5_000,
        inventory: {},
        employeeAgentIds: [],
      },
    ],
    topUps: Object.fromEntries(rich.map((id) => [id, 60_000])),
  });
  return { manifest, roles };
}

/** A W2a charter grant over a subject, committed in the opening slice. */
function grantFact(grantId: string, subjectId: string, actorId: string) {
  return {
    type: 'CharterGrantIssued',
    payload: {
      grantId,
      revision: 1,
      at: 0,
      grant: {
        grantId,
        roleId: 'owner',
        actorId,
        subjectId,
        operationIds: ['issue-directive'],
        source: 'charter-grant',
        status: 'active',
        grantedAt: 0,
        revision: 1,
      },
    },
  };
}

function runScript() {
  const { manifest, roles } = buildTown();
  const town = scriptRunner(manifest);
  const ok = (actor: string, operation: string, payload: Record<string, unknown> = {}) => {
    const gap = moneyGap(town.state);
    const result = town.invoke(actor, operation, payload);
    expect(result.ok, `${operation}: ${result.reason}`).toBe(true);
    expect(moneyGap(town.state)).toBeCloseTo(gap, 6);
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
  const trace: Record<string, unknown> = {};

  // --- opening slice: the two debtors' charter grants -----------------------------------------
  town.openingFacts([
    grantFact('grant-noodle-owner', NOODLE, roles.noodleOwner),
    grantFact('grant-tea-owner', TEA, roles.teaOwner),
  ]);

  // --- constitution: appoint the judge and the mayor; add an institution and a tax base -------
  refused(
    roles.proposer,
    'constitution.propose',
    { components: [{ componentId: 'militia', kind: 'militia' }] },
    'constitution:component-not-in-closed-set',
  );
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
  const reform = ok(roles.proposer, 'constitution.propose', {
    components: [
      {
        componentId: 'institution-sanitation',
        kind: 'institution',
        budget: 5_000,
        establishment: 2,
      },
      {
        componentId: 'tax-land-rent',
        kind: 'tax-base',
        taxBase: 'land-rent',
        rateTable: [{ from: 0, rateBps: 500 }],
      },
    ],
  });
  // Beyond the higher law: a confiscatory-scale tax rate is refused, and the refusal is a fact.
  const beyond = ok(roles.voters[0]!, 'constitution.propose', {
    components: [
      {
        componentId: 'tax-wages',
        kind: 'tax-base',
        taxBase: 'wages',
        rateTable: [{ from: 0, rateBps: 9_000 }],
      },
    ],
  });
  expect(beyond).toMatchObject({ refused: true, ruleId: 'HL5' });
  // Removing the courts' office is refused by HL4.
  const courtsGone = ok(roles.voters[1]!, 'constitution.propose', {
    components: [{ componentId: 'office-clerk', kind: 'office', publicActs: ['set-services'] }],
    repeals: ['office-judge'],
  });
  expect(courtsGone).toMatchObject({ refused: true, ruleId: 'HL4' });
  for (const voter of roles.voters) {
    ok(voter, 'constitution.vote', { measureId: appoint['measureId'], approve: true });
    ok(voter, 'constitution.vote', {
      measureId: reform['measureId'],
      approve: voter !== roles.voters[7],
    });
  }
  refused(
    roles.proposer,
    'constitution.decide',
    { measureId: appoint['measureId'] },
    'constitution:notice-not-elapsed',
  );
  town.advance(7 * DAY);
  expect(
    ok(roles.proposer, 'constitution.decide', { measureId: appoint['measureId'] }),
  ).toMatchObject({
    phase: 'effective',
  });
  expect(
    ok(roles.proposer, 'constitution.decide', { measureId: reform['measureId'] }),
  ).toMatchObject({
    phase: 'effective',
  });
  refused(
    roles.voters[2]!,
    'constitution.vote',
    { measureId: appoint['measureId'], approve: false },
    'constitution:measure-decided',
  );
  const constitution = sidecar().constitution!;
  expect(constitution.components['institution-sanitation']?.kind).toBe('institution');
  expect(constitution.components['tax-land-rent']?.kind).toBe('tax-base');
  expect(constitution.refusals.map((refusal) => refusal.ruleId)).toEqual(['HL5', 'HL4']);
  trace['constitution'] = {
    revision: constitution.revision,
    refusals: constitution.refusals.length,
  };

  // --- the noodle shop keeps double-entry books (opening balance) ----------------------------
  refused(
    roles.cook1,
    'ledger.post',
    { enterpriseId: NOODLE, lines: [], factRefs: [`opening:${NOODLE}`] },
    'ledger:not-the-bookkeeper',
  );
  refused(
    roles.noodleOwner,
    'ledger.post',
    {
      enterpriseId: NOODLE,
      lines: [
        { accountId: 'cash', side: 'debit', amount: 100 },
        { accountId: 'equity', side: 'credit', amount: 90 },
      ],
      factRefs: [`opening:${NOODLE}`],
    },
    'ledger:unbalanced',
  );
  ok(roles.noodleOwner, 'ledger.post', {
    enterpriseId: NOODLE,
    lines: [
      { accountId: 'cash', side: 'debit', amount: 2_400 },
      { accountId: 'inventory', side: 'debit', amount: 1_600 },
      { accountId: `loans-payable/${roles.lender}`, side: 'credit', amount: 3_000 },
      { accountId: `payables/${roles.supplier}`, side: 'credit', amount: 1_000 },
      { accountId: `wages-payable/${roles.cook1}`, side: 'credit', amount: 25_000 },
      { accountId: `wages-payable/${roles.cook2}`, side: 'credit', amount: 1_000 },
      { accountId: `owner-loans/${roles.noodleOwner}`, side: 'credit', amount: 500 },
      { accountId: 'equity', side: 'debit', amount: 26_500 },
    ],
    factRefs: [`opening:${NOODLE}`, `wages:${NOODLE}`],
  });
  const openingEntryId = sidecar().ledgers![NOODLE]!.entries[0]!.entryId;
  const sheet = foldBalanceSheet(sidecar().ledgers![NOODLE]!, town.state.world.clock.now);
  expect(sheet.assets).toBe(4_000);
  expect(sheet.liabilities).toBe(30_500);
  expect(sheet.assets).toBeCloseTo(sheet.liabilities + sheet.equity, 9);
  // The W2a report act now folds the committed entries instead of refusing.
  expect(
    ok(roles.noodleOwner, 'report.period', { enterpriseIds: [NOODLE] })['statements'],
  ).toHaveLength(1);

  // --- insolvency: filing (a refusal without a default fact, then the creditor's filing) ------
  town.advance(31 * DAY);
  refused(
    roles.supplier,
    'insolvency.file',
    { debtorId: NOODLE, factRefs: [] },
    'insolvency:no-default-fact',
  );
  refused(
    roles.supplier,
    'insolvency.file',
    { debtorId: roles.supplier, factRefs: [] },
    'insolvency:debtor-not-eligible',
  );
  refused(
    roles.supplier,
    'insolvency.file',
    { debtorId: NOODLE, factRefs: ['ledger:nope'] },
    'insolvency:unresolved-fact:ledger:nope',
  );
  const filed = ok(roles.lender, 'insolvency.file', {
    debtorId: NOODLE,
    factRefs: [`ledger:${openingEntryId}`],
  });
  const caseId = filed['caseId'] as string;
  refused(
    roles.voters[0]!,
    'insolvency.accept',
    { caseId, administratorId: roles.admin1 },
    'insolvency:not-a-sitting-judge',
  );
  expect(insolvencyStayActiveFor(town.state.world, NOODLE)).toBe(false);
  const accepted = ok(roles.judge, 'insolvency.accept', { caseId, administratorId: roles.admin1 });
  expect(accepted['suspendedGrantIds']).toEqual(['grant-noodle-owner']);
  expect(charterProjectionOf(town.state.world)!.grants['grant-noodle-owner']!.status).toBe(
    'suspended',
  );
  expect(insolvencyStayActiveFor(town.state.world, NOODLE)).toBe(true);
  const ports = createW3InstitutionPorts(town.state.world, {});
  expect(ports.insolvency.isIndividualRecoverySuspended(caseId)).toBe(true);
  expect(ports.custody.inMoneySupply(accepted['custodyId'] as string)).toBe(true);
  expect(ports.custody.balanceOf({ custodyId: accepted['custodyId'] as string })).toBe(2_400);
  expect(balance(NOODLE)).toBe(0);
  const custodyId = accepted['custodyId'] as string;
  expect(sidecar().insolvency![caseId]!.record.administratorGrant?.source).toBe('adjudicated');

  // --- claims: secured lender, two wage claims (one above the cap), an insider, a supplier ---
  refused(
    roles.cook1,
    'insolvency.claim',
    { caseId, tier: 'wages', amount: 1.5, factRefs: ['x'] },
    'insolvency:amount',
  );
  ok(roles.lender, 'insolvency.claim', {
    caseId,
    tier: 'secured',
    amount: 3_000,
    factRefs: [`ledger:${openingEntryId}`],
    collateralLotIds: [`${caseId}:lot:1`],
  });
  const cookClaim = ok(roles.cook1, 'insolvency.claim', {
    caseId,
    tier: 'wages',
    amount: 25_000,
    factRefs: [`wages:${NOODLE}`],
  });
  expect(cookClaim['claims']).toHaveLength(2); // capped at 20,000 + 5,000 ordinary
  ok(roles.cook2, 'insolvency.claim', {
    caseId,
    tier: 'wages',
    amount: 1_000,
    factRefs: [`wages:${NOODLE}`],
  });
  const insider = ok(roles.noodleOwner, 'insolvency.claim', {
    caseId,
    tier: 'ordinary',
    amount: 500,
    factRefs: [`ledger:${openingEntryId}`],
  });
  expect((insider['claims'] as { tier: string }[])[0]!.tier).toBe('subordinated');
  const supplierClaim = ok(roles.supplier, 'insolvency.claim', {
    caseId,
    tier: 'ordinary',
    amount: 1_000,
    factRefs: [`ledger:${openingEntryId}`],
  });
  const claimIds = Object.keys(sidecar().insolvency![caseId]!.claims).sort();
  const supplierClaimId = (supplierClaim['claims'] as { claimId: string }[])[0]!.claimId;
  refused(
    roles.supplier,
    'insolvency.review',
    { caseId, claimId: supplierClaimId, verdict: 'admit' },
    'insolvency:not-the-administrator',
  );
  for (const claimId of claimIds)
    ok(roles.admin1, 'insolvency.review', {
      caseId,
      claimId,
      verdict: claimId === supplierClaimId ? 'dispute' : 'admit',
    });
  refused(
    roles.supplier,
    'insolvency.rule',
    { caseId, claimId: supplierClaimId, admittedAmount: 700 },
    'insolvency:not-a-sitting-judge',
  );
  ok(roles.judge, 'insolvency.rule', { caseId, claimId: supplierClaimId, admittedAmount: 700 });
  // The supplier sells its admitted claim; the distribution will pay the registered holder.
  ok(roles.supplier, 'claim.assign', {
    claimId: supplierClaimId,
    assigneeId: roles.claimBuyer,
    price: 300,
  });
  const assigned = ok(roles.claimBuyer, 'claim.assign', {
    claimId: supplierClaimId,
    assignorId: roles.supplier,
    price: 300,
  });
  expect(assigned['holderId']).toBe(roles.claimBuyer);

  // --- plan and vote (liquidation), then the auction ladder --------------------------------
  refused(
    roles.admin1,
    'insolvency.plan',
    { caseId, kind: 'liquidation' },
    'insolvency:claims-window-open',
  );
  town.advance(30 * DAY);
  ok(roles.admin1, 'insolvency.plan', { caseId, kind: 'liquidation' });
  for (const voter of [roles.lender, roles.cook1, roles.cook2, roles.claimBuyer])
    ok(voter, 'insolvency.vote', { caseId, approve: true });
  refused(
    roles.noodleOwner,
    'insolvency.vote',
    { caseId, approve: false },
    'insolvency:not-a-voting-creditor',
  );
  town.advance(15 * DAY); // the deadline cadence closes the vote at the window's end
  expect(sidecar().insolvency![caseId]!.record.status).toBe('plan-voted');
  expect(sidecar().insolvency![caseId]!.path).toBe('liquidation');
  const liquidated = ok(roles.admin1, 'insolvency.liquidate', {
    caseId,
    lots: [
      { commodity: 'flour', quantity: 40, startingPrice: 1_200, floorPrice: 600 },
      { commodity: 'grain', quantity: 30, startingPrice: 500, floorPrice: 300 },
    ],
  });
  const [flourAuction, grainAuction] = liquidated['auctions'] as string[];
  refused(
    roles.buyer1,
    'auction.buy',
    { auctionId: flourAuction, bid: 1_000 },
    'auction:bid-below-ask',
  );
  ok(roles.buyer1, 'auction.buy', { auctionId: flourAuction, bid: 1_200 });
  expect(town.state.world.agents[roles.buyer1]!.inventory['flour']).toBe(40);
  refused(roles.admin1, 'insolvency.distribute', { caseId, fee: 0 }, 'insolvency:auctions-open');
  town.advance(8 * DAY, 8); // one window passes unsold: the ladder steps down once
  const grain = sidecar().auctions![grainAuction!]!.reading;
  expect(grain).toMatchObject({ status: 'lowered', askPrice: 450 });
  ok(roles.buyer2, 'auction.buy', { auctionId: grainAuction, bid: 450 });
  const estate = sidecar().custody![custodyId]!.balance;
  expect(estate).toBe(2_400 + 1_200 + 450);
  refused(
    roles.admin1,
    'insolvency.distribute',
    { caseId, fee: 1_000 },
    'insolvency:fee-above-cap',
  );
  const claimBuyerBefore = balance(roles.claimBuyer);
  const supplierBefore = balance(roles.supplier);
  const distributed = ok(roles.admin1, 'insolvency.distribute', { caseId, fee: 200 });
  const lines = distributed['lines'] as { claimId: string; tier: string; amount: number }[];
  expect(
    (distributed['fee'] as number) +
      (distributed['paidToClaims'] as number) +
      (distributed['residual'] as number),
  ).toBeCloseTo(estate, 9);
  expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(distributed['paidToClaims']);
  const entry = sidecar().insolvency![caseId]!;
  const waterfall: WaterfallClaim[] = Object.values(entry.claims)
    .filter((claim) => claim.status === 'admitted')
    .map((claim) => ({
      claimId: claim.claimId,
      creditorId: claim.creditorId,
      tier: claim.tier,
      amount: claim.admittedAmount,
      ...(claim.tier === 'secured' ? { collateralRecovery: 1_200 } : {}),
    }));
  expect(waterfallRespectsPriority(waterfall, entry.distribution)).toBe(true);
  // Secured up to its collateral (1,200), the administrator's 200, then wages pro rata.
  expect(lines.filter((line) => line.tier === 'secured').reduce((s, l) => s + l.amount, 0)).toBe(
    1_200,
  );
  expect(lines.filter((line) => line.tier === 'wages').reduce((s, l) => s + l.amount, 0)).toBe(
    estate - 200 - 1_200,
  );
  expect(lines.some((line) => line.tier === 'ordinary' || line.tier === 'subordinated')).toBe(
    false,
  );
  // The assigned claim got nothing (ordinary tier below the unpaid wages), and nobody was paid twice.
  expect(balance(roles.claimBuyer)).toBe(claimBuyerBefore);
  expect(balance(roles.supplier)).toBe(supplierBefore);
  expect(entry.record.status).toBe('closed');
  expect(entry.outcome).toBe('liquidated');
  expect(town.state.world.enterprises[NOODLE]!.status).toBe('closed');
  expect(sidecar().custody![custodyId]).toMatchObject({ balance: 0 });
  expect(sidecar().custody![custodyId]!.closedAt).toBeDefined();
  expect(insolvencyStayActiveFor(town.state.world, NOODLE)).toBe(false);
  refused(
    roles.admin1,
    'insolvency.review',
    { caseId, claimId: supplierClaimId, verdict: 'admit' },
    'insolvency:not-the-administrator',
  );
  trace['liquidation'] = { estate, fee: 200, paid: distributed['paidToClaims'] };

  // --- reorganization: the tea house self-files; the plan restores its grants -----------------
  const teaFiled = ok(roles.teaOwner, 'insolvency.file', { debtorId: TEA, factRefs: [] });
  const teaCase = teaFiled['caseId'] as string;
  ok(roles.judge, 'insolvency.accept', { caseId: teaCase, administratorId: roles.admin2 });
  expect(charterProjectionOf(town.state.world)!.grants['grant-tea-owner']!.status).toBe(
    'suspended',
  );
  const t1 = ok(roles.teaCreditor1, 'insolvency.claim', {
    caseId: teaCase,
    tier: 'ordinary',
    amount: 3_000,
    factRefs: ['invoice-1'],
  });
  const t2 = ok(roles.teaCreditor2, 'insolvency.claim', {
    caseId: teaCase,
    tier: 'ordinary',
    amount: 2_000,
    factRefs: ['invoice-2'],
  });
  const t1Id = (t1['claims'] as { claimId: string }[])[0]!.claimId;
  const t2Id = (t2['claims'] as { claimId: string }[])[0]!.claimId;
  // A transfer-restriction covenant binds creditor 1's claim: assigning it is refused by name.
  ok(roles.teaCreditor1, 'covenant.register', {
    kind: 'transfer-restriction',
    counterpartyId: roles.teaOwner,
    restrictedPartyId: roles.teaCreditor1,
    subjectId: t1Id,
    termDays: 120,
    adjudicatorId: roles.adjudicator,
    damagesCap: 0,
  });
  ok(roles.teaOwner, 'covenant.register', {
    kind: 'transfer-restriction',
    counterpartyId: roles.teaCreditor1,
    restrictedPartyId: roles.teaCreditor1,
    subjectId: t1Id,
    termDays: 120,
    adjudicatorId: roles.adjudicator,
    damagesCap: 0,
  });
  refused(
    roles.teaCreditor1,
    'claim.assign',
    { claimId: t1Id, assigneeId: roles.claimBuyer, price: 1 },
    'claims:transfer-restricted',
  );
  ok(roles.admin2, 'insolvency.review', { caseId: teaCase, claimId: t1Id, verdict: 'admit' });
  ok(roles.admin2, 'insolvency.review', { caseId: teaCase, claimId: t2Id, verdict: 'admit' });
  town.advance(31 * DAY);
  refused(
    roles.admin2,
    'insolvency.plan',
    {
      caseId: teaCase,
      kind: 'reorganization',
      reorganizationLines: [{ creditorId: roles.teaCreditor1, treatment: 'reduce', amount: 9_000 }],
    },
    'insolvency:plan:treats-more-than-admitted',
  );
  ok(roles.admin2, 'insolvency.plan', {
    caseId: teaCase,
    kind: 'reorganization',
    reorganizationLines: [
      { creditorId: roles.teaCreditor1, treatment: 'reduce', amount: 1_000 },
      { creditorId: roles.teaCreditor2, treatment: 'equity', amount: 500 },
    ],
  });
  ok(roles.teaCreditor1, 'insolvency.vote', { caseId: teaCase, approve: true });
  ok(roles.teaCreditor2, 'insolvency.vote', { caseId: teaCase, approve: true });
  expect(ok(roles.admin2, 'insolvency.tally', { caseId: teaCase })['path']).toBe('reorganization');
  const teaCreditor1Before = balance(roles.teaCreditor1);
  const reorganized = ok(roles.admin2, 'insolvency.distribute', { caseId: teaCase, fee: 0 });
  expect(reorganized).toMatchObject({
    outcome: 'reorganized',
    paidToClaims: 3_500,
    residual: 1_500,
  });
  expect(balance(roles.teaCreditor1) - teaCreditor1Before).toBe(2_000);
  expect(balance(TEA)).toBe(1_500);
  expect(charterProjectionOf(town.state.world)!.grants['grant-tea-owner']!.status).toBe('active');
  expect(sidecar().claims!.entries[`share:${teaCase}:2`]?.holderId).toBe(roles.teaCreditor2);
  trace['reorganization'] = { paid: 3_500, residual: 1_500 };

  // --- a non-compete: consideration, a breach fact, relief only through the adjudicator -------
  refused(
    roles.restricted,
    'covenant.register',
    {
      kind: 'non-compete',
      counterpartyId: roles.beneficiary,
      restrictedPartyId: roles.restricted,
      termDays: 180,
      compensationPerMonth: 150,
      adjudicatorId: roles.adjudicator,
      damagesCap: 2_000,
    },
    'covenant:scope-required',
  );
  const covenantTerms = {
    kind: 'non-compete',
    restrictedPartyId: roles.restricted,
    scope: { occupationTags: ['chef'] },
    termDays: 180,
    compensationPerMonth: 150,
    adjudicatorId: roles.adjudicator,
    damagesCap: 2_000,
  };
  ok(roles.restricted, 'covenant.register', {
    ...covenantTerms,
    counterpartyId: roles.beneficiary,
  });
  const restrictedBefore = balance(roles.restricted);
  const covenant = ok(roles.beneficiary, 'covenant.register', {
    ...covenantTerms,
    counterpartyId: roles.restricted,
  });
  expect(covenant['consideration']).toBe(900);
  expect(balance(roles.restricted) - restrictedBefore).toBe(900);
  const covenantId = covenant['covenantId'] as string;
  const breach = ok(roles.beneficiary, 'covenant.breach', {
    covenantId,
    factRefs: ['employment:rival-kitchen'],
  });
  expect(balance(roles.restricted) - restrictedBefore).toBe(900); // a breach moves no money
  refused(
    roles.beneficiary,
    'covenant.relief',
    { covenantId, breachId: breach['breachId'], amount: 800 },
    'covenant:not-the-adjudicator',
  );
  refused(
    roles.adjudicator,
    'covenant.relief',
    { covenantId, breachId: breach['breachId'], amount: 2_500 },
    'covenant:above-agreed-cap',
  );
  const relief = ok(roles.adjudicator, 'covenant.relief', {
    covenantId,
    breachId: breach['breachId'],
    amount: 800,
  });
  expect(sidecar().custody![relief['custodyId'] as string]!.balance).toBe(800);
  refused(
    roles.beneficiary,
    'covenant.enforce',
    { covenantId, breachId: breach['breachId'] },
    'covenant:appeal-window-open',
  );
  town.advance(3 * DAY);
  const beneficiaryBefore = balance(roles.beneficiary);
  ok(roles.beneficiary, 'covenant.enforce', { covenantId, breachId: breach['breachId'] });
  expect(balance(roles.beneficiary) - beneficiaryBefore).toBe(800);
  expect(balance(roles.restricted) - restrictedBefore).toBe(100);

  // --- public debt: resolution, issuance, subscriptions, ceiling, coupons -------------------
  refused(
    roles.proposer,
    'debt.propose',
    { principal: 50_000, couponBps: 600, termDays: 90, purpose: ['roads'] },
    'constitution:proposer-holds-no-debt-office',
  );
  const resolution = ok(roles.mayor, 'debt.propose', {
    principal: 14_000,
    couponBps: 600,
    termDays: 90,
    purpose: ['roads'],
  });
  const big = ok(roles.mayor, 'debt.propose', {
    principal: 200_000,
    couponBps: 600,
    termDays: 90,
    purpose: ['bridge'],
  });
  for (const voter of roles.voters) {
    ok(voter, 'constitution.vote', { measureId: resolution['measureId'], approve: true });
    ok(voter, 'constitution.vote', { measureId: big['measureId'], approve: true });
  }
  town.advance(7 * DAY);
  ok(roles.mayor, 'constitution.decide', { measureId: resolution['measureId'] });
  ok(roles.mayor, 'constitution.decide', { measureId: big['measureId'] });
  const issued = ok(roles.mayor, 'debt.issue', { resolutionId: resolution['measureId'] });
  refused(
    roles.mayor,
    'debt.issue',
    { resolutionId: big['measureId'] },
    'public-debt:above-ceiling',
  );
  refused(
    roles.mayor,
    'debt.issue',
    { resolutionId: resolution['measureId'] },
    'public-debt:resolution-already-used',
  );
  const issuanceId = issued['issuanceId'] as string;
  ok(roles.subscriber1, 'debt.subscribe', { issuanceId, amount: 5_000 });
  const sub2 = ok(roles.subscriber2, 'debt.subscribe', { issuanceId, amount: 3_000 });
  const placed = ok(roles.mayor, 'debt.place-outside', { issuanceId, amount: 6_000 });
  expect(placed['quoteBps']).toBe(400 + Math.floor((14_000 / 400_000) * 300));
  refused(
    roles.subscriber1,
    'debt.subscribe',
    { issuanceId, amount: 1 },
    'public-debt:above-issuance-principal',
  );
  // The second subscriber sells its holding: coupons now go to the buyer.
  ok(roles.subscriber2, 'claim.assign', {
    claimId: sub2['claimId'],
    assigneeId: roles.bondBuyer,
    price: 3_000,
  });
  ok(roles.bondBuyer, 'claim.assign', {
    claimId: sub2['claimId'],
    assignorId: roles.subscriber2,
    price: 3_000,
  });
  const buyerBefore = balance(roles.bondBuyer);
  const seller = balance(roles.subscriber2);
  town.advance(30 * DAY);
  const coupon = Math.floor((3_000 * 600 * 30 * 100) / (10_000 * 365)) / 100;
  expect(balance(roles.bondBuyer) - buyerBefore).toBeCloseTo(coupon, 9);
  expect(balance(roles.subscriber2)).toBe(seller);

  // --- tightening: drain the treasury, default at maturity, receivership, recovery -----------
  const treasury = town.state.world.treasury ?? 0;
  refused(
    roles.voters[0]!,
    'public.spend',
    { service: 'roads', payeeId: roles.contractor, amount: 10 },
    'public-spend:not-a-budget-office-holder',
  );
  refused(
    roles.mayor,
    'public.spend',
    { service: 'roads', payeeId: roles.mayor, amount: 10 },
    'public-spend:higher-law:HL1:self-dealing',
  );
  refused(
    roles.mayor,
    'public.spend',
    {
      service: 'sanitation',
      institutionId: 'institution-sanitation',
      payeeId: roles.contractor,
      amount: 6_000,
    },
    'public-spend:above-institution-budget',
  );
  ok(roles.mayor, 'public.spend', {
    service: 'sanitation',
    institutionId: 'institution-sanitation',
    payeeId: roles.contractor,
    amount: 4_000,
  });
  ok(roles.mayor, 'public.spend', {
    service: 'roads',
    payeeId: roles.contractor,
    amount: treasury - 4_000 - 500,
  });
  town.advance(60 * DAY, 2); // maturity: the treasury cannot pay principal + coupon
  const debt = () => sidecar().publicDebt!;
  expect(debt().status).toBe('defaulted');
  refused(
    roles.mayor,
    'public.spend',
    { service: 'roads', payeeId: roles.contractor, amount: 10 },
    'public-spend:statutory-tightening',
  );
  ok(roles.mayor, 'public.spend', { service: 'courts', payeeId: roles.contractor, amount: 10 });
  town.advance(91 * DAY, 2);
  expect(debt().status).toBe('receivership');
  expect(debt().upperLevelAdvance).toBeGreaterThan(0);
  expect(debt().issues[issuanceId]!.retired).toBe(true);
  // The constitution's fiscal grants are suspended under the receiver's fixed rule.
  refused(
    roles.mayor,
    'public.spend',
    { service: 'courts', payeeId: roles.contractor, amount: 10 },
    'public-spend:not-a-budget-office-holder',
  );
  const advance = debt().upperLevelAdvance;
  // Revenue arrives (a committed sector-tax fact); the treasury repays the upper level first.
  town.openingFacts([
    {
      type: 'SectorTaxCharged',
      payload: {
        assessmentId: 'w3b1-tax-1',
        industryTag: 'retail',
        base: 1_000_000,
        threshold: 0,
        rateBps: 1_000,
        amount: advance + 1_000,
        payerKind: 'agent',
        payerId: roles.contractor,
        treasuryAccountId: 'treasury:public-treasury',
        at: town.state.world.clock.now,
        transaction: {
          transactionId: 'w3b1-tax-1',
          reason: 'sector-tax',
          entries: [
            {
              account: { accountId: `agent:${roles.contractor}`, sector: 'agent' },
              amount: -(advance + 1_000),
            },
            {
              account: { accountId: 'treasury:public-treasury', sector: 'treasury' },
              amount: advance + 1_000,
            },
          ],
        },
      },
    },
  ]);
  town.advance(1 * DAY);
  expect(debt().status).toBe('recovered');
  expect(debt().upperLevelAdvance).toBe(0);
  ok(roles.mayor, 'public.spend', { service: 'roads', payeeId: roles.contractor, amount: 10 });
  trace['publicDebt'] = {
    issued: 14_000,
    subscribed: debt().issues[issuanceId]!.subscribed,
    advance,
  };

  // --- W2b escrow and the metered-access deposit sit in custody -----------------------------
  const escrowTerms = {
    adjudicatorId: roles.escrowJudge,
    escrowAmount: 300,
    fee: 10,
    consentCap: 300,
  };
  ok(roles.escrowA, 'adjudication.open', { ...escrowTerms, counterpartyId: roles.escrowB });
  const opened = ok(roles.escrowB, 'adjudication.open', {
    ...escrowTerms,
    counterpartyId: roles.escrowA,
    funderId: roles.escrowA,
  });
  const escrowCustody = `custody:adjudication:${opened['adjudicationId'] as string}`;
  expect(sidecar().custody![escrowCustody]!.balance).toBe(300);
  town.advance(2 * DAY);
  ok(roles.escrowJudge, 'adjudication.decide', {
    adjudicationId: opened['adjudicationId'],
    allocation: [
      { partyId: roles.escrowA, amount: 200 },
      { partyId: roles.escrowB, amount: 100 },
    ],
    fee: 10,
  });
  refused(
    roles.escrowA,
    'adjudication.enforce',
    { adjudicationId: opened['adjudicationId'] },
    'adjudication:appeal-window-open',
  );
  town.advance(3 * DAY);
  ok(roles.escrowA, 'adjudication.enforce', { adjudicationId: opened['adjudicationId'] });
  expect(sidecar().custody![escrowCustody]).toMatchObject({ balance: 0 });

  // The metered-access deposit is frozen in custody; only a sitting judge may divide it.
  const licensed = ok(roles.licensee, 'commons.license', {});
  const depositCustody = `custody:case:${licensed['licenseId'] as string}`;
  const deposit = sidecar().custody![depositCustody]!.balance;
  expect(deposit).toBe(town.definition.w2b?.meteredAccess?.defaultDeposit);
  refused(
    roles.licensee,
    'custody.release',
    { custodyId: depositCustody, allocation: [{ partyId: roles.licensee, amount: deposit }] },
    'custody:not-a-releaser',
  );
  ok(roles.judge, 'custody.release', {
    custodyId: depositCustody,
    allocation: [{ partyId: roles.licensee, amount: deposit }],
    close: true,
  });
  expect(sidecar().custody![depositCustody]).toMatchObject({ balance: 0 });

  return { town, trace, roles, caseId, teaCase };
}

describe('W3 block Ⅰ on golden town v4 (scripted fixture)', () => {
  const run = runScript();

  test('every commit keeps money held equal to the recorded supply', () => {
    const gaps = run.town.gaps;
    expect(gaps.length).toBe(run.town.commits.length + 1);
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0]!, 6);
    expect(Math.abs(gaps[0]!)).toBeLessThan(1e-6);
  });

  test('every refusal is named and commits nothing', () => {
    const refusals = run.town.steps.filter((step) => !step.ok);
    expect(refusals.length).toBeGreaterThan(30);
    for (const step of refusals) {
      expect(step.committed).toBe(false);
      expect(step.reason).toMatch(/^[a-z0-9.:-]+(:[A-Za-z0-9.:-]+)*$/);
    }
  });

  test('the v5 translator turns every block Ⅰ fact into neutral facts, none untranslated', () => {
    let translated = 0;
    run.town.commits.forEach((commit, commitIndex) =>
      (commit.worldEvents ?? []).forEach((event, eventIndex) => {
        const result = translateW3InstitutionFact({
          type: event.type,
          payload: event.payload,
          at: event.occurredAt,
          eventIndex: commitIndex * 100 + eventIndex,
        });
        if (!result.recognized) return;
        expect(result.untranslated).toBeUndefined();
        expect(result.facts.length).toBeGreaterThan(0);
        translated += result.facts.length;
      }),
    );
    expect(translated).toBeGreaterThan(100);
  });

  test('a replay from genesis reaches the same state, byte for byte', () => {
    const replayed = replayFromGenesis(run.town.genesis, run.town.commits);
    // W3.F: every record a W3 validator accepts here survives a one-field corruption sweep.
    const sweep = sweepW3RecordValidators(
      run.town.commits.flatMap((commit) => (commit.worldEvents ?? []).map((e) => e.payload)),
    );
    expect(sweep.crashes).toEqual([]);
    const translators = sweepW3Translators(
      run.town.commits.flatMap((c) => c.worldEvents ?? []),
      translateW3Fact,
    );
    expect(translators.throws).toEqual([]);
    expect(translators.types).toBeGreaterThanOrEqual(15);
    expect(sweep.matched.length).toBeGreaterThanOrEqual(8);
    expect(canonicalJsonDigest(replayed.world)).toBe(canonicalJsonDigest(run.town.state.world));
    expect(canonicalJsonDigest(replayed)).toBe(canonicalJsonDigest(run.town.state));
  });

  test('the script covers every block Ⅰ beat of the v4 fixture', () => {
    const beats = w3CountyFixture().scenario.filter((beat) =>
      [
        'court-custody-v1',
        'insolvency-procedure-v1',
        'transferable-claims-v1',
        'restrictive-covenants-v1',
        'constitution-grammar-v1',
        'public-debt-v1',
      ].includes(beat.feature),
    );
    expect(beats).toHaveLength(6);
    const used = new Set(run.town.steps.map((step) => step.operation));
    for (const name of [
      'insolvency.file',
      'insolvency.accept',
      'insolvency.distribute',
      'claim.assign',
      'covenant.relief',
      'constitution.decide',
      'debt.issue',
      'auction.buy',
    ])
      expect(used.has(name)).toBe(true);
    expect(W3_INSTITUTION_OPERATION_NAMES.length).toBeGreaterThanOrEqual(30);
    expect(run.trace).toMatchObject({
      liquidation: { fee: 200 },
      reorganization: { paid: 3_500, residual: 1_500 },
    });
  });
});
