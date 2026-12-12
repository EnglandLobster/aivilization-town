/**
 * W4.F cross-block end to end on the published `metro-town-2024-v4` (N = 500, default seed), then
 * replayed from genesis without a snapshot (evidence grade: **scripted fixture**; no model, no live
 * run). One town founded through the profile with the life layer (so brain tiers apply) runs:
 *
 * 1. two-tier money: depositors open accounts at commercial bank A; A lends (the loan credits a
 *    deposit: M2 rises, M0 does not move); BC1/BC2/BC4 hold to the cent after every commit;
 * 2. a seated mayor issues a municipal bond and bank A subscribes from its vault (reserves become a
 *    bond position, BC3 gated, officer only);
 * 3. the fiscal ledger assesses the bank's head office and withholds the tax from its vault; the
 *    rolled revenue replaces the static ceiling input; the bond's coupon is paid into the vault;
 * 4. the borrower withdraws the loan: a depositor's withdrawal is refused (a committed default fact)
 *    and that depositor files on it (the creditor path opens the bank's resolution); the bank draws
 *    the outside window against the bond, cannot repay, and the window seizes the bond (it leaves
 *    the town) while the vault is drained, so the next tax becomes arrears;
 * 5. the judge accepts, nobody bids, and after the auction window the payout liquidation pays the
 *    `TaxClaimPort` claim first (its assessment closes), the insured depositors from the outside fund,
 *    and divides the rest by the v2 order;
 * 6. a multi-branch chain dispatches stock between districts (`LocatedStockPort` names the branch
 *    holder), a cross-district departure pays its operating cost, enterprise owners stay off the
 *    public payroll;
 * 7. brain tiers: the depositor whose payment was refused is promoted, the operations ledger
 *    recomputes with zero mismatches (AC6), the tool table and prompt are untouched (AC1/AC2);
 * 8. `observation-facts-v6` translates every committed fact (untranslated 0) and the financial
 *    account classifies every outside financial flow; the whole run replays from genesis to the
 *    same state digest byte for byte.
 *
 * C1: one of the W4 tests that open a town of N ≥ 150 (timeout 180 s on 2-core CI); local
 * `CI=true` well under 40 s.
 */
import { describe, expect, test } from 'vitest';
import { PUBLIC_TRANSIT_POLICY } from '@aivilization/society';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { bankDepositAccountIdOf } from '@aivilization/credit';
import { metroTownV4DefinitionFor } from '@aivilization/content/metro2024V4';
import {
  commercialBankOf,
  commercialBankSheet,
  readW3CityProjection,
  readW3InstitutionState,
  readW4MetroState,
  w4BankingStateOf,
  createW4PortBindings,
  applyWorldEvent,
  SEIZED_BOND_HOLDER_ID,
  W4_EVENT_TYPES,
  type WorldEvent,
} from '@aivilization/world';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { withAgreementsClause } from '../testFixtures/gen2Agreements';
import { DAY, bankingScriptRunner, replayBankingFromGenesis } from '../banking/goldenHarness';
import { translateW4Fact } from '../observation/facts/w4';
import { W4_OPERATION_NAMES } from '../w4OperationCatalog';
import { OPEN_CAPABILITY_CATALOG_VERSION, OPEN_SOCIETY_TOOLS } from '../catalog';
import { observationFactsV6OfCommits } from '../observation/facts/translate';
import { significantEventsOf } from '../brainTier/significance';
import { brainTierOf } from '../brainTier/tier';
import { applyOpenSocietyCommit } from '../state';
import type { OpenSocietyManifest } from '../types';

/** The `OPEN_SOCIETY_TOOLS` digest every tier sees (pinned by the W4 seam test too). */
const W4_TOOLS_DIGEST = '72b91e9d2ac6511d570c1ac8d9d05ff97c02de2b1d11bea6938abbfd7a2d3d2d';
const BANK_A = 'mtv4-bank-a';
const BANK_B = 'mtv4-bank-b';

function foundMetro(): OpenSocietyManifest {
  const founded = createTownManifest({
    profile: 'metro-v4',
    simulationId: 'w4f-cross-block',
    ...townV2LifeFeatures(1),
    publicRegistries: true,
    marketStreet: true,
  });
  // gen2: with the agreements clause, the one way two-party acts run on the main line.
  return withAgreementsClause(founded);
}

/** Give a few residents cash at genesis (part of the opening, supply raised by the same amount). */
function withTopUps(
  manifest: OpenSocietyManifest,
  topUps: Readonly<Record<string, number>>,
  placed: Readonly<Record<string, string>> = {},
): OpenSocietyManifest {
  const world = manifest.initialWorld;
  const agents = { ...world.agents };
  let added = 0;
  for (const [id, amount] of Object.entries(topUps)) {
    const agent = agents[id as keyof typeof agents]!;
    agents[id as keyof typeof agents] = { ...agent, balance: agent.balance + amount };
    added += amount;
  }
  // An opening position: the resident starts the script standing at a district's stop.
  for (const [id, locationId] of Object.entries(placed)) {
    const agent = agents[id as keyof typeof agents]!;
    agents[id as keyof typeof agents] = { ...agent, locationId: locationId as never };
  }
  return {
    ...manifest,
    initialWorld: { ...world, agents, moneySupply: world.moneySupply + added },
  };
}

describe('W4.F cross-block end to end on metro-town-2024-v4', () => {
  test('banks, bonds, taxes, the window, resolution, branches and brain tiers replay from genesis', () => {
    const definition = metroTownV4DefinitionFor(500);
    const banks = definition.w4!.banking!.bank!.openingBanks!;
    const officerA = banks[0]!.officerIds[0]!;
    const officerB = banks[1]!.officerIds[0]!;
    const base = foundMetro();
    expect(base.enabledW4Features).toHaveLength(12);
    expect(base.policy.brainTiers).toBeDefined();
    // P2-3: a W4 town keeps enterprise owners off the initial public payroll.
    expect(base.initialWorld.publicLabor?.configuration.enterpriseOwnersExcluded).toBe(true);
    const owners = new Set(
      Object.values(base.initialWorld.enterprises).map((firm) => String(firm.ownerAgentId)),
    );
    const free = Object.keys(base.initialWorld.agents)
      .sort()
      .filter((id) => !owners.has(id) && id !== officerA && id !== officerB);
    const [judge, mayor, proposer, d1, d2, d3, borrower, admin, ...rest] = free;
    const voters = rest.slice(0, 8);
    const rider = rest[8]!;
    const lines = readW3CityProjection(base.initialWorld)!.transit!.lines;
    const lineId = Object.keys(lines).sort()[0]!;
    const districtOfLine = definition.w3!.districts!.districts.find(
      (district) => district.areaId === lines[lineId]!.fromAreaId,
    )!;
    const manifest = withTopUps(
      base,
      { [d1!]: 200_000, [d2!]: 200_000, [d3!]: 200_000, [rider]: 1_000 },
      { [rider]: districtOfLine.gatewayPlaceId! },
    );
    const town = bankingScriptRunner(manifest);
    const ok = (actor: string, operation: string, payload: Record<string, unknown> = {}) => {
      const result = town.invoke(actor, operation, payload);
      expect(result.ok, `${operation}: ${result.reason}`).toBe(true);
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
      expect(result.ok, `${operation} should be refused (${reason})`).toBe(false);
      expect(result.reason).toBe(reason);
      expect(town.state.revision).toBe(revision);
    };
    const bank = (bankId: string) => commercialBankOf(town.state.world, bankId)!;
    const sheet = (bankId: string) => commercialBankSheet(bank(bankId));
    const m0Cents = () => Math.round(town.state.world.moneySupply * 100);

    // --- 1. two-tier money -------------------------------------------------------------------
    expect(bank(BANK_A).reservesCents).toBe(banks[0]!.paidInCapitalCents);
    for (const depositor of [d1!, d2!, d3!])
      ok(depositor, 'bank.deposit', { bankId: BANK_A, amountCents: 15_000_000 });
    const m0Before = m0Cents();
    const m2Before = town.checks.at(-1)!.m2Cents;
    const offer = ok(officerA, 'bank.loan.offer', {
      bankId: BANK_A,
      borrowerId: borrower,
      principalCents: 230_000_000,
      rateBps: 500,
      termDays: 365,
    });
    ok(borrower!, 'bank.loan.accept', { bankId: BANK_A, offerId: offer['offerId'] });
    expect(m0Cents()).toBe(m0Before);
    expect(town.checks.at(-1)!.m2Cents - m2Before).toBe(230_000_000);
    // Lending moves no equity: assets and liabilities grow together (BC2).
    expect(sheet(BANK_A).equityCents).toBe(banks[0]!.paidInCapitalCents);

    // --- 2. a seated mayor and judge; a municipal bond the bank subscribes -------------------
    const appoint = ok(proposer!, 'constitution.propose', {
      components: [
        {
          componentId: 'office-judge',
          kind: 'office',
          publicActs: ['rule-case', 'set-courts'],
          selection: 'appointment',
          termMs: 4 * 365 * DAY,
          holderId: judge,
        },
        {
          componentId: 'office-mayor',
          kind: 'office',
          publicActs: ['set-tax', 'set-budget', 'pay', 'issue-debt', 'spend-budget'],
          selection: 'appointment',
          termMs: 2 * 365 * DAY,
          holderId: mayor,
        },
      ],
    });
    for (const voter of voters)
      ok(voter, 'constitution.vote', { measureId: appoint['measureId'], approve: true });
    town.advance(7 * DAY, 7);
    expect(ok(proposer!, 'constitution.decide', { measureId: appoint['measureId'] })).toMatchObject(
      { phase: 'effective' },
    );
    const principal = 100_000;
    const resolution = ok(mayor!, 'debt.propose', {
      principal,
      couponBps: 600,
      termDays: 360,
      purpose: ['infrastructure'],
    });
    for (const voter of voters)
      ok(voter, 'constitution.vote', { measureId: resolution['measureId'], approve: true });
    town.advance(7 * DAY, 7);
    ok(mayor!, 'constitution.decide', { measureId: resolution['measureId'] });
    const issuanceId = ok(mayor!, 'debt.issue', { resolutionId: resolution['measureId'] })[
      'issuanceId'
    ] as string;
    refused(
      d1!,
      'debt.subscribe',
      { issuanceId, amount: principal, bankId: BANK_A },
      'bank:grant-suspended',
    );
    const treasuryBefore = town.state.world.treasury ?? 0;
    const reservesBefore = bank(BANK_A).reservesCents;
    const subscribed = ok(officerA, 'debt.subscribe', {
      issuanceId,
      amount: principal,
      bankId: BANK_A,
    });
    const bondClaim = subscribed['claimId'] as string;
    expect(bank(BANK_A).ledger.bonds[bondClaim]?.faceCents).toBe(principal * 100);
    expect(bank(BANK_A).reservesCents).toBe(reservesBefore - principal * 100);
    expect((town.state.world.treasury ?? 0) - treasuryBefore).toBeCloseTo(principal, 6);

    // --- 3. taxes from the vault, the roll, the coupon ---------------------------------------
    ok(borrower!, 'bank.withdraw', { bankId: BANK_A, amountCents: 230_000_000 });
    town.advance(32 * DAY, 32);
    const fiscal = () => readW4MetroState(town.state.world)!.fiscal!;
    const bankAssessments = () =>
      Object.values(fiscal().assessments).filter((entry) => entry.taxpayerId === BANK_A);
    expect(bankAssessments().length).toBeGreaterThanOrEqual(1);
    expect(fiscal().lastRolledPeriod).toBeDefined();
    const paidByBank = Object.entries(fiscal().paid ?? {}).filter(([assessmentId]) =>
      bankAssessments().some((entry) => entry.assessmentId === assessmentId),
    );
    expect(paidByBank.length).toBeGreaterThanOrEqual(1);
    const coupon = town.commits
      .flatMap((commit) => commit.worldEvents ?? [])
      .filter(
        (event) =>
          event.type === 'PublicDebtPaymentMade' &&
          (event.payload as { holderId: string }).holderId === `bank:${BANK_A}`,
      );
    expect(coupon.length).toBeGreaterThanOrEqual(1);
    expect(town.checks.every((check) => check.bankGapCents === 0)).toBe(true);

    // --- 4. the run: a refused payment (a default fact), the window, the drain, the seizure ----
    const refusal = ok(d1!, 'bank.withdraw', { bankId: BANK_A, amountCents: 15_000_000 });
    expect(refusal).toMatchObject({ refused: true });
    expect(
      w4BankingStateOf(town.state.world).refusals?.[
        `${BANK_A}/${bankDepositAccountIdOf(BANK_A, d1!)}`
      ],
    ).toMatchObject({ holderId: d1, count: 1 });
    const supplyBeforeDraw = m0Cents();
    const draw = ok(officerA, 'bank.window.draw', {
      bankId: BANK_A,
      amountCents: 9_000_000,
      collateral: [{ kind: 'public-bond', instrumentId: bondClaim }],
      termDays: 7,
    });
    // The window is an outside financial inflow (BoP v4), never minted inside the town.
    expect(m0Cents() - supplyBeforeDraw).toBe(9_000_000);
    ok(d2!, 'bank.withdraw', { bankId: BANK_A, amountCents: 10_000_000 });
    ok(d3!, 'bank.withdraw', { bankId: BANK_A, amountCents: bank(BANK_A).reservesCents });
    expect(bank(BANK_A).reservesCents).toBe(0);
    refused(
      officerA,
      'bank.window.repay',
      { bankId: BANK_A, facilityId: draw['facilityId'] },
      'liquidity:insufficient-reserves',
    );
    town.advance(8 * DAY, 8);
    const afterSeizure = w4BankingStateOf(town.state.world);
    expect(afterSeizure.facilities[draw['facilityId'] as string]?.status).toBe('seized');
    // The seized bond leaves the town: the claim register names the outside lender of last resort.
    expect(readW3InstitutionState(town.state.world)?.claims?.entries[bondClaim]?.holderId).toBe(
      SEIZED_BOND_HOLDER_ID,
    );
    expect(bank(BANK_A).ledger.bonds[bondClaim]).toBeUndefined();
    const resolutionA = Object.values(afterSeizure.resolutions).find(
      (entry) => entry.bankId === BANK_A,
    )!;
    expect(resolutionA).toMatchObject({
      filer: 'upper-supervisor',
      trigger: 'liquidity-window-default',
    });

    // --- 5. the next tax falls into arrears; acceptance; payout with the tax tier first ------
    town.advance(18 * DAY, 18);
    const arrears = createW4PortBindings(
      town.state.world,
      definition,
    ).taxClaims.outstandingTaxClaims(BANK_A, town.state.world.clock.now);
    expect(arrears.length).toBeGreaterThanOrEqual(1);
    const taxDue = arrears.reduce((sum, claim) => sum + claim.cents, 0);
    // The borrower pays part of the loan back in cash: the vault has something to divide.
    ok(borrower!, 'bank.loan.repay', {
      bankId: BANK_A,
      loanId: offer['loanId'] ?? Object.keys(bank(BANK_A).ledger.loans)[0],
      amountCents: taxDue + 5_000_000,
      fromDeposit: false,
    });
    ok(judge!, 'insolvency.accept', {
      caseId: resolutionA.insolvencyCaseId,
      administratorId: admin,
    });
    town.advance(8 * DAY, 8);
    const payoutCommit = town.commits.findIndex((commit) =>
      (commit.worldEvents ?? []).some((event) => event.type === 'DepositInsurancePaid'),
    );
    expect(payoutCommit).toBeGreaterThan(0);
    const paidOut = town.commits[payoutCommit]!.worldEvents!.find(
      (event) => event.type === 'DepositInsurancePaid',
    );
    expect(paidOut).toBeDefined();
    const payout = paidOut!.payload as unknown as {
      totalCents: number;
      distribution?: { lines: { tier: string; claimId: string; amountCents: number }[] };
    };
    const taxLines = payout.distribution!.lines.filter((line) => line.tier === 'tax');
    expect(taxLines.reduce((sum, line) => sum + line.amountCents, 0)).toBe(taxDue);
    // The tax ranks first: the paid claims close their assessments (no second collection).
    expect(
      createW4PortBindings(town.state.world, definition).taxClaims.outstandingTaxClaims(
        BANK_A,
        town.state.world.clock.now,
      ),
    ).toEqual([]);
    expect(payout.totalCents).toBeGreaterThan(0);
    // BC5: the supply moved by exactly the fund's net outside flow (its payout in, its subrogated
    // share of the vault out); nothing is minted to save deposits.
    const fundShare = payout
      .distribution!.lines.filter((line) => line.claimId.startsWith('subrogated:'))
      .reduce((sum, line) => sum + line.amountCents, 0);
    const supplyAt = (count: number) =>
      Math.round(
        replayBankingFromGenesis(town.genesis, town.commits.slice(0, count)).world.moneySupply *
          100,
      );
    expect(supplyAt(payoutCommit + 1) - supplyAt(payoutCommit)).toBe(payout.totalCents - fundShare);
    expect(w4BankingStateOf(town.state.world).resolutions[resolutionA.resolutionId]?.status).toBe(
      'paid-out',
    );

    // --- creditor path on bank B: a refused depositor files and opens the resolution ---------
    ok(d2!, 'bank.deposit', { bankId: BANK_B, amountCents: 8_000_000 });
    const offerB = ok(officerB, 'bank.loan.offer', {
      bankId: BANK_B,
      borrowerId: borrower,
      principalCents: banks[1]!.paidInCapitalCents + 4_000_000,
      rateBps: 500,
      termDays: 365,
    });
    ok(borrower!, 'bank.loan.accept', { bankId: BANK_B, offerId: offerB['offerId'] });
    ok(borrower!, 'bank.withdraw', {
      bankId: BANK_B,
      amountCents: banks[1]!.paidInCapitalCents + 4_000_000,
    });
    expect(ok(d2!, 'bank.withdraw', { bankId: BANK_B, amountCents: 8_000_000 })).toMatchObject({
      refused: true,
    });
    refused(
      d2!,
      'insolvency.file',
      { debtorId: BANK_B, factRefs: ['bank-refusal:nowhere'] },
      'insolvency:unresolved-fact:bank-refusal:nowhere',
    );
    const filedB = ok(d2!, 'insolvency.file', {
      debtorId: BANK_B,
      factRefs: [`bank-refusal:${BANK_B}/${bankDepositAccountIdOf(BANK_B, d2!)}`],
    });
    expect(
      w4BankingStateOf(town.state.world).resolutions[filedB['resolutionId'] as string],
    ).toMatchObject({ bankId: BANK_B, filer: 'creditor', trigger: 'creditor-default-fact' });

    // --- 6. a chain moves stock between districts; LocatedStockPort names the branch ---------
    const networks = readW4MetroState(town.state.world)!.branches!;
    const [chainId, network] = Object.entries(networks).sort(([x], [y]) => x.localeCompare(y))[0]!;
    const branches = Object.values(network.branches).sort((x, y) => x.openedAt - y.openedAt);
    const chainOwner = String(town.state.world.enterprises[chainId]!.ownerAgentId);
    const good = Object.entries(town.state.world.enterprises[chainId]!.inventory).find(
      ([, quantity]) => quantity >= 2,
    )![0];
    const ports = createW4PortBindings(town.state.world, definition);
    expect(ports.locatedStock.stockHolderOf(chainId, branches[1]!.placeId)).toBe(
      `enterprise:${chainId}@${branches[1]!.branchId}`,
    );
    ok(chainOwner, 'branch.transfer', {
      enterpriseId: chainId,
      fromBranchId: branches[0]!.branchId,
      toBranchId: branches[1]!.branchId,
      lines: [{ commodity: good, quantity: 1 }],
    });
    town.advance(DAY, 1);
    expect(
      readW4MetroState(town.state.world)!.branches![chainId]!.located?.[branches[1]!.branchId]?.[
        good
      ],
    ).toBeGreaterThanOrEqual(1);

    // --- a cross-district departure pays its operating cost from the transit budget ---------
    const ride = ok(rider, 'transit-line.board', { lineId });
    const budget = () =>
      town.state.world.publicBudget?.serviceBalances[PUBLIC_TRANSIT_POLICY.budgetService] ?? 0;
    const budgetBefore = budget();
    town.advance((ride['departureAt'] as number) - town.state.world.clock.now + 60_000, 1);
    const departed = town.commits
      .flatMap((commit) => commit.worldEvents ?? [])
      .filter((event) => event.type === 'TransitDeparted')
      .at(-1)!.payload as {
      operatingCost?: { amount: number };
      stoppedForBudget?: { shortfall: number };
      seatsTaken: number;
    };
    const cost = definition.w4!.metro!.publicServices!.transitDepartureCost!;
    if (budgetBefore >= cost) {
      expect(departed.operatingCost?.amount).toBe(cost);
      expect(budget()).toBeCloseTo(budgetBefore - cost, 6);
    } else {
      expect(departed).toMatchObject({
        seatsTaken: 0,
        stoppedForBudget: { shortfall: cost - budgetBefore },
      });
      expect(budget()).toBe(budgetBefore);
    }

    // --- 7. brain tiers: significance from committed facts, the bank seat, determinism -------
    const policy = town.manifest.policy.brainTiers!;
    const significance = () => {
      let state = town.genesis;
      const hits: string[] = [];
      for (const [index, commit] of town.commits.entries()) {
        for (const hit of significantEventsOf({ before: state, effects: commit, policy }))
          hits.push(`${index}|${hit.residentId}|${hit.event}`);
        state = applyOpenSocietyCommit(state, commit);
      }
      return hits;
    };
    const hits = significance();
    const kind = 'deposit-bank-refused-or-in-resolution';
    const commitWith = (type: string, bankId: string) =>
      town.commits.findIndex((commit) =>
        (commit.worldEvents ?? []).some(
          (event) =>
            event.type === type && JSON.stringify(event.payload).includes(`"bankId":"${bankId}"`),
        ),
      );
    // The refused depositor is promoted by the refusal fact itself.
    expect(hits).toContain(`${commitWith('BankPaymentRefused', BANK_A)}|${d1}|${kind}`);
    // Every depositor still holding a deposit when bank A is put into resolution is promoted too
    // (the W4.F depositor reading); the borrower, who holds none, is not.
    const filedAt = commitWith('BankResolutionFiled', BANK_A);
    expect(hits).toContain(`${filedAt}|${d1}|${kind}`);
    expect(hits).toContain(`${filedAt}|${d2}|${kind}`);
    expect(hits).toContain(`${filedAt}|${d3}|${kind}`);
    expect(hits).not.toContain(`${filedAt}|${borrower}|${kind}`);
    // AC6: an independent recomputation from the committed record gives the same facts.
    expect(significance()).toEqual(hits);
    // The bank officer holds a tier-A seat by charter grant (a decision seat, never a script).
    expect(
      brainTierOf({
        residentId: officerB,
        policy,
        at: town.state.world.clock.now,
        state: town.state,
      }).tier,
    ).toBe('A');
    // AC1/AC2: the tools and the catalogue are the ones every tier sees.
    expect(OPEN_CAPABILITY_CATALOG_VERSION).toBe('open-capabilities-v95');
    expect(canonicalJsonDigest(OPEN_SOCIETY_TOOLS)).toBe(W4_TOOLS_DIGEST);

    // --- 8. observation-facts-v6: every fact translated, every outside flow classified -------
    const v6 = observationFactsV6OfCommits(town.manifest, town.commits);
    expect(v6.stream.untranslated.total).toBe(0);
    expect(
      v6.stream.facts.filter(
        (fact) =>
          (fact as { kind?: string }).kind === 'boundary-flow' &&
          (fact as { category?: string }).category === 'unclassified',
      ),
    ).toEqual([]);
    const financial = v6.context.financialAccount!.subjects;
    expect(financial['financial:lender-of-last-resort'].inflow).toBeCloseTo(90_000, 6);
    expect(financial['financial:deposit-insurance'].inflow).toBeGreaterThan(0);
    expect(financial['financial:public-debt'].outflow).toBeGreaterThan(0);

    // --- 8b. after the failures: banking acts on a closed or a resolving bank ----------------
    const lateRevision = town.state.revision;
    const late = {
      amountCents: 100,
      principalCents: 100,
      rateBps: 100,
      termDays: 1,
      borrowerId: d1,
      rates: [{ product: 'loan', rateBps: 1 }],
      offerId: offerB['offerId'],
      loanId: Object.keys(bank(BANK_B).ledger.loans)[0] ?? 'loan-x',
      termId: 'term-x',
      facilityId: draw['facilityId'],
      resolutionId: filedB['resolutionId'],
      bidCents: 1,
      collateral: [{ kind: 'public-bond', instrumentId: bondClaim }],
    };
    for (const bankId of [BANK_A, BANK_B])
      for (const operation of W4_OPERATION_NAMES.filter((name) => name.startsWith('bank.')))
        for (const actor of [officerA, officerB, d1!, d2!])
          town.invoke(actor, operation, {
            ...late,
            bankId,
            toBankId: bankId === BANK_A ? BANK_B : BANK_A,
            toAccountId: bankDepositAccountIdOf(bankId, d2!),
          });
    // Bank A is closed: nothing reaches it. Bank B is filed but not yet accepted, so its officer
    // still holds the grants (W3: acceptance suspends them) and may post rates or recognise a loss;
    // no money act (deposit, loan, transfer, window, dividend) commits on either bank.
    const lateCommits = town.commits.filter((commit) => commit.sequence > lateRevision);
    for (const commit of lateCommits) {
      expect(commit.actorId).toBe(officerB);
      expect(['feature.bank-rates-post', 'feature.bank-loan-writeoff']).toContain(
        commit.capability,
      );
    }

    // --- 9. applier guards: wrong but well-typed facts are refused by name, never crash -------
    const wrongValues = (value: unknown): unknown[] =>
      typeof value === 'string'
        ? ['unknown-id']
        : typeof value === 'number'
          ? [value + 1, -1, 0, value * 1_000 + 7]
          : typeof value === 'boolean'
            ? [!value]
            : [];
    const w4FactTypes = new Set<string>(W4_EVENT_TYPES);
    const crashes: string[] = [];
    let guarded = 0;
    let world = town.genesis.world;
    let replayState = town.genesis;
    for (const commit of town.commits) {
      for (const event of commit.worldEvents ?? []) {
        if (w4FactTypes.has(event.type)) {
          const payload = event.payload as unknown as Record<string, unknown>;
          const variants: [string, unknown][] = [];
          for (const [key, value] of Object.entries(payload)) {
            for (const wrong of wrongValues(value)) variants.push([key, wrong]);
            if (value !== null && typeof value === 'object' && !Array.isArray(value))
              for (const [inner, innerValue] of Object.entries(value as Record<string, unknown>))
                for (const wrong of wrongValues(innerValue))
                  variants.push([key, { ...(value as Record<string, unknown>), [inner]: wrong }]);
          }
          for (const [key, wrong] of variants) {
            try {
              applyWorldEvent(world, {
                ...event,
                payload: { ...payload, [key]: wrong },
              } as WorldEvent);
            } catch (error) {
              if (!(error instanceof Error) || error instanceof TypeError)
                crashes.push(`${event.type}.${key}: ${String(error)}`);
              else guarded += 1;
            }
          }
        }
        world = applyWorldEvent(world, event);
      }
      replayState = applyOpenSocietyCommit(replayState, commit);
      world = replayState.world;
    }
    expect([...new Set(crashes)]).toEqual([]);
    expect(guarded).toBeGreaterThan(50);

    // --- invariants and replay ---------------------------------------------------------------
    for (const check of town.checks) {
      expect(check.moneyGapCents, `BC1 @${check.revision}`).toBe(0);
      expect(check.bankGapCents, `BC2 @${check.revision}`).toBe(0);
    }
    const events: WorldEvent[] = town.commits.flatMap((commit) => commit.worldEvents ?? []);
    const w4Types = new Set<string>(W4_EVENT_TYPES);
    let untranslated = 0;
    for (const [index, event] of events.entries())
      if (w4Types.has(event.type)) {
        const result = translateW4Fact({
          type: event.type,
          payload: event.payload,
          at: event.occurredAt,
          eventIndex: index,
        });
        if (result?.untranslated === true) untranslated += 1;
      }
    expect(untranslated).toBe(0);
    const replayed = replayBankingFromGenesis(town.genesis, town.commits);
    expect(canonicalJsonDigest(replayed.world)).toBe(canonicalJsonDigest(town.state.world));
  }, 180_000);
});
