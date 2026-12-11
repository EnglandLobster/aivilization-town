/**
 * W4 block Ⅰ on golden town v5's banking beats, end to end, then replayed from genesis (evidence:
 * scripted fixture).
 *
 * One `county-v3` town whose definition gains the W4 banking part (all six block Ⅰ keys on) runs
 * through the resident entry's operation functions and the live cadences:
 *
 * - bank A is chartered by a resident (objective conditions; a capital shortfall is refused by
 *   name), banks B and C are opening banks; accounts open, cash is deposited into the vaults;
 * - bank A lends (a loan and a mortgage credited to deposits: M0 does not move, M2 does), refuses a
 *   third loan at the capital floor, transfers across banks (reserves migrate by RTGS);
 * - a run: withdrawals drain the vault, the reserve shortfall is recorded, a payment is refused
 *   (a committed default fact), a new loan is refused at the reserve floor;
 * - the outside liquidity window lends against a performing mortgage at the penalty rate and is
 *   repaid; a second draw is not, so at maturity the window seizes the collateral and the upper
 *   supervisor files a resolution in the same commit (with the W3 case); the officer writes off a
 *   bad loan (loans and equity fall together, no money moves);
 * - a sitting judge accepts through the unchanged W3 acceptance, which suspends the officers'
 *   grants; bank B buys the book by purchase and assumption, the fund covering the gap at least
 *   cost, and must still meet both floors (BA4);
 * - bank C fails at month end (negative equity after a write-off), nobody bids, and after the
 *   window the fund pays every insured depositor up to the cap and the vault is divided by the v2
 *   order with the fund subrogated beside the depositors;
 * - monthly sheets and premiums, daily interest with remainders, every refusal named with no
 *   commit;
 *
 * with BC1 (money held, vaults included, equals the supply to the cent), BC2 (each bank balances to
 * the cent) and BC4 (the aggregates fold) after every commit, and a replay from genesis reaching the
 * same state digest byte for byte.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import type { W4BankingTerms } from '@aivilization/world';
import {
  commercialBankOf,
  commercialBankSheet,
  readW3InstitutionState,
  w4BankingStateOf,
} from '@aivilization/world';
import {
  bankBalanceSheetOf,
  bankDepositAccountIdOf,
  INSOLVENCY_PRIORITY_TIERS_V2,
} from '@aivilization/credit';
import { METRO_V4_REGULATOR } from '@aivilization/content/metro2024V4';
import { W4_BANKING_EVENT_TYPES } from '@aivilization/world';
import {
  bankingDefinition,
  bankingManifest,
  bankingScriptRunner,
  DAY,
  electorateOf,
  monetaryAggregatesOf,
  replayBankingFromGenesis,
} from './goldenHarness';
import { translateW4BankingFact } from '../observation/facts/w4Banking';
import { W4_BANKING_BEATS } from '../goldenTown/w4BankingBeats';

const SEED = 'w4-block1-golden';
const BANK_A = 'w4-bank-a';
const BANK_B = 'w4-bank-b';
const BANK_C = 'w4-bank-c';

function terms(officerB: string, officerC: string): W4BankingTerms {
  return {
    regulator: METRO_V4_REGULATOR,
    bank: {
      version: 'local-commercial-bank-v1',
      minimumPaidInCapitalCents: 1_000_000,
      eligiblePremisesTypes: ['market', 'social', 'production', 'food', 'residence'],
      sheetLagMonths: 1,
      openingBanks: [
        {
          bankId: BANK_B,
          name: '商业银行乙',
          headOfficePlaceId: 'cbd-bank-b-head',
          paidInCapitalCents: 3_000_000,
          officerIds: [officerB],
        },
        {
          bankId: BANK_C,
          name: '商业银行丙',
          headOfficePlaceId: 'west-bank-c',
          paidInCapitalCents: 1_000_000,
          officerIds: [officerC],
        },
      ],
    },
    liquidity: {
      version: 'bank-liquidity-v1',
      penaltySpreadBps: 100,
      maximumTermMs: 7 * DAY,
      haircutsBps: { 'public-bond': 500, 'performing-mortgage': 3_000 },
    },
    depositInsurance: {
      version: 'deposit-insurance-v1',
      coverageLimitCents: 10_000_000,
      annualPremiumBps: 25,
      expectedDefaultBps: 50,
      lossGivenDefaultBps: 4_000,
    },
    bankResolution: {
      version: 'bank-resolution-v1',
      tools: ['purchase-and-assumption', 'payout-liquidation'],
      supervisorId: 'outside:bank-supervisor',
      auctionWindowDays: 7,
    },
    pledgeEnforcement: {
      version: 'pledge-enforcement-v1',
      methods: ['automatic-transfer', 'judicial-auction'],
      graceDays: 0,
    },
    insolvencyV2: {
      version: 'insolvency-procedure-v2',
      tiers: [...INSOLVENCY_PRIORITY_TIERS_V2],
      lienedPropertyInEstate: true,
    },
  };
}

function roles(e: readonly string[]) {
  return {
    judge: e[0]!,
    proposer: e[1]!,
    voters: e.slice(2, 10),
    officerA: e[10]!,
    officerB: e[11]!,
    officerC: e[12]!,
    d1: e[13]!,
    d2: e[14]!,
    d3: e[15]!,
    d4: e[16]!,
    d5: e[17]!,
    borrower: e[18]!,
    borrower2: e[19]!,
    borrower3: e[20]!,
    admin: e[21]!,
    admin2: e[22]!,
  };
}

function runScript() {
  // The electorate comes from the founding population, which the banking part does not change.
  const electorate = electorateOf(
    bankingManifest({ seed: SEED, definition: bankingDefinition(SEED, {}) }),
  );
  const r = roles(electorate);
  const manifest = bankingManifest({
    seed: SEED,
    definition: bankingDefinition(SEED, terms(r.officerB, r.officerC)),
    enterprises: [
      { enterpriseId: BANK_A, name: '商业银行甲', ownerAgentId: r.officerA, balance: 0 },
    ],
    topUps: Object.fromEntries(
      [r.officerA, r.d1, r.d2, r.d3, r.d4, r.d5].map((id) => [id, 200_000]),
    ),
  });
  const town = bankingScriptRunner(manifest);
  const trace: Record<string, unknown> = {};
  const refusals = new Set<string>();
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
    refusals.add(reason);
  };
  const bank = (bankId: string) => commercialBankOf(town.state.world, bankId)!;
  const sheet = (bankId: string) => commercialBankSheet(bank(bankId));
  const cash = (id: string) => town.state.world.agents[id]?.balance ?? 0;
  const location = Object.values(town.state.world.locations).find((entry) =>
    ['market', 'social', 'production', 'food'].includes(entry.kind),
  )!;

  // --- opening: banks B and C are chartered at founding, with their officers' grants -----------
  expect(bank(BANK_B).reservesCents).toBe(3_000_000);
  expect(bank(BANK_C).reservesCents).toBe(1_000_000);
  expect(town.manifest.enabledW4Features).toEqual([
    'local-commercial-bank-v1',
    'bank-liquidity-v1',
    'deposit-insurance-v1',
    'bank-resolution-v1',
    'pledge-enforcement-v1',
    'insolvency-procedure-v2',
  ]);

  // --- charter: objective conditions only ------------------------------------------------------
  refused(
    r.d1,
    'bank.charter',
    { enterpriseId: BANK_A, name: 'x', premisesId: location.locationId, capitalCents: 2_000_000 },
    'bank:not-the-owner',
  );
  refused(
    r.officerA,
    'bank.charter',
    {
      enterpriseId: BANK_A,
      name: '商业银行甲',
      premisesId: location.locationId,
      capitalCents: 500_000,
    },
    'bank:capital-below-minimum',
  );
  const supplyBefore = town.state.world.moneySupply;
  ok(r.officerA, 'bank.charter', {
    enterpriseId: BANK_A,
    name: '商业银行甲',
    premisesId: location.locationId,
    capitalCents: 2_000_000,
  });
  expect(town.state.world.moneySupply).toBe(supplyBefore);
  expect(bank(BANK_A).reservesCents).toBe(2_000_000);
  expect(sheet(BANK_A).equityCents).toBe(2_000_000);

  // --- accounts and deposits (BA1, BA2) --------------------------------------------------------
  refused(
    r.officerA,
    'bank.account.open',
    { bankId: BANK_A, holderId: BANK_A },
    'bank:self-account',
  );
  refused(r.d1, 'bank.account.open', { bankId: BANK_A, holderId: BANK_A }, 'bank:not-your-account');
  refused(r.d1, 'bank.deposit', { bankId: 'town-bank', amountCents: 100 }, 'bank:not-chartered');
  ok(r.d1, 'bank.deposit', { bankId: BANK_A, amountCents: 5_000_000 });
  ok(r.d2, 'bank.deposit', { bankId: BANK_A, amountCents: 3_000_000 });
  ok(r.d3, 'bank.account.open', { bankId: BANK_B });
  ok(r.d5, 'bank.deposit', { bankId: BANK_C, amountCents: 15_000_000 });
  expect(bank(BANK_A).reservesCents).toBe(10_000_000);
  const m2BeforeLoans = monetaryAggregatesOf(town.state).m2Cents;

  // --- credit creation: loans credit deposits (M0 flat, M2 up) and the capital floor ------------
  ok(r.officerA, 'bank.rates.post', {
    bankId: BANK_A,
    rates: [
      { product: 'demand-deposit', rateBps: 35 },
      { product: 'term-deposit', rateBps: 150 },
    ],
  });
  refused(
    r.borrower,
    'bank.loan.offer',
    { bankId: BANK_A, borrowerId: r.borrower, principalCents: 1, rateBps: 1, termDays: 1 },
    'bank:grant-suspended',
  );
  const offer = ok(r.officerA, 'bank.loan.offer', {
    bankId: BANK_A,
    borrowerId: r.borrower,
    principalCents: 12_000_000,
    rateBps: 600,
    termDays: 365,
  });
  const supplyBeforeLoan = town.state.world.moneySupply;
  refused(
    r.d1,
    'bank.loan.accept',
    { bankId: BANK_A, offerId: offer['offerId'] },
    'bank:not-the-borrower',
  );
  const loan = ok(r.borrower, 'bank.loan.accept', { bankId: BANK_A, offerId: offer['offerId'] });
  const mortgageOffer = ok(r.officerA, 'bank.loan.offer', {
    bankId: BANK_A,
    borrowerId: r.borrower2,
    principalCents: 4_000_000,
    rateBps: 420,
    termDays: 3_650,
    kind: 'mortgage',
  });
  const mortgage = ok(r.borrower2, 'bank.loan.accept', {
    bankId: BANK_A,
    offerId: mortgageOffer['offerId'],
  });
  expect(town.state.world.moneySupply).toBe(supplyBeforeLoan);
  expect(monetaryAggregatesOf(town.state).m2Cents - m2BeforeLoans).toBe(16_000_000);
  // A repayment from the deposit at the same bank: deposits and loans fall together, M0 flat.
  ok(r.borrower2, 'bank.loan.repay', {
    bankId: BANK_A,
    loanId: mortgage['loanId'],
    amountCents: 100_000,
  });
  refused(
    r.borrower,
    'bank.loan.repay',
    { bankId: BANK_A, loanId: mortgage['loanId'], amountCents: 1 },
    'bank:not-the-borrower',
  );
  expect(town.state.world.moneySupply).toBe(supplyBeforeLoan);
  const third = ok(r.officerA, 'bank.loan.offer', {
    bankId: BANK_A,
    borrowerId: r.borrower3,
    principalCents: 8_000_000,
    rateBps: 600,
    termDays: 365,
  });
  refused(
    r.borrower3,
    'bank.loan.accept',
    { bankId: BANK_A, offerId: third['offerId'] },
    'bank:capital-floor',
  );
  trace['afterLending'] = { ...sheet(BANK_A) };

  // --- a term deposit and a cross-bank transfer (RTGS reserve migration) -----------------------
  const term = ok(r.d2, 'bank.term.open', { bankId: BANK_A, amountCents: 1_000_000, termDays: 3 });
  const reservesB = bank(BANK_B).reservesCents;
  ok(r.borrower, 'bank.transfer', {
    bankId: BANK_A,
    toBankId: BANK_B,
    toAccountId: bankDepositAccountIdOf(BANK_B, r.d3),
    amountCents: 3_000_000,
  });
  expect(bank(BANK_A).reservesCents).toBe(7_000_000);
  expect(bank(BANK_B).reservesCents).toBe(reservesB + 3_000_000);

  // --- the run: shortfall recorded, a refused payment, the reserve floor ------------------------
  ok(r.d1, 'bank.withdraw', { bankId: BANK_A, amountCents: 5_000_000 });
  ok(r.borrower2, 'bank.withdraw', { bankId: BANK_A, amountCents: 1_500_000 });
  expect(bank(BANK_A).shortfall?.reservesCents).toBe(500_000);
  // A cash repayment flows into the vault (an M0 domestic transfer).
  ok(r.borrower2, 'bank.loan.repay', {
    bankId: BANK_A,
    loanId: mortgage['loanId'],
    amountCents: 50_000,
    fromDeposit: false,
  });
  expect(bank(BANK_A).reservesCents).toBe(550_000);
  refused(
    r.d2,
    'bank.withdraw',
    { bankId: BANK_A, amountCents: 99_000_000 },
    'bank:withdrawal-above-deposit',
  );
  const cashBeforeRefusal = cash(r.d2);
  const reservesBeforeRefusal = bank(BANK_A).reservesCents;
  const refusedPay = ok(r.d2, 'bank.withdraw', { bankId: BANK_A, amountCents: 2_000_000 });
  expect(refusedPay).toMatchObject({ refused: true, reason: 'bank:vault-cannot-pay' });
  expect(cash(r.d2)).toBe(cashBeforeRefusal);
  expect(bank(BANK_A).reservesCents).toBe(reservesBeforeRefusal);
  const small = ok(r.officerA, 'bank.loan.offer', {
    bankId: BANK_A,
    borrowerId: r.borrower3,
    principalCents: 10_000,
    rateBps: 600,
    termDays: 30,
  });
  refused(
    r.borrower3,
    'bank.loan.accept',
    { bankId: BANK_A, offerId: small['offerId'] },
    'bank:reserve-floor',
  );

  // --- the outside window: a draw repaid, then a draw that defaults ----------------------------
  const collateral = [{ kind: 'performing-mortgage', instrumentId: mortgage['loanId'] }];
  refused(
    r.officerA,
    'bank.window.draw',
    { bankId: BANK_A, amountCents: 3_000_000, collateral, termDays: 3 },
    'liquidity:above-collateral-value',
  );
  refused(
    r.officerA,
    'bank.window.draw',
    { bankId: BANK_A, amountCents: 100, collateral, termDays: 9 },
    'liquidity:term-above-maximum',
  );
  const supplyBeforeDraw = town.state.world.moneySupply;
  const draw1 = ok(r.officerA, 'bank.window.draw', {
    bankId: BANK_A,
    amountCents: 1_000_000,
    collateral,
    termDays: 7,
  });
  expect(draw1['penaltyRateBps']).toBe(400);
  expect(Math.round((town.state.world.moneySupply - supplyBeforeDraw) * 100)).toBe(1_000_000);
  refused(
    r.officerA,
    'bank.window.draw',
    { bankId: BANK_A, amountCents: 100, collateral, termDays: 3 },
    `liquidity:collateral-encumbered:${String(mortgage['loanId'])}`,
  );
  ok(r.d2, 'bank.withdraw', { bankId: BANK_A, amountCents: 1_400_000 });
  ok(r.d4, 'bank.deposit', { bankId: BANK_A, amountCents: 2_000_000 });
  ok(r.officerA, 'bank.window.repay', { bankId: BANK_A, facilityId: draw1['facilityId'] });
  expect(w4BankingStateOf(town.state.world).facilities[draw1['facilityId'] as string]?.status).toBe(
    'repaid',
  );
  const draw2 = ok(r.officerA, 'bank.window.draw', {
    bankId: BANK_A,
    amountCents: 2_500_000,
    collateral,
    termDays: 3,
  });
  ok(r.d4, 'bank.withdraw', { bankId: BANK_A, amountCents: 2_000_000 });
  ok(r.d2, 'bank.withdraw', { bankId: BANK_A, amountCents: 600_000 });
  refused(
    r.officerA,
    'bank.window.repay',
    { bankId: BANK_A, facilityId: draw2['facilityId'] },
    'liquidity:insufficient-reserves',
  );
  // The borrower stops paying: the officer writes the loan off (loans and equity fall together).
  const equityBefore = sheet(BANK_A).equityCents;
  const loanBook = bank(BANK_A).ledger.loans[loan['loanId'] as string]!.outstandingCents;
  const supplyBeforeWriteOff = town.state.world.moneySupply;
  ok(r.officerA, 'bank.loan.writeoff', { bankId: BANK_A, loanId: loan['loanId'] });
  expect(sheet(BANK_A).equityCents).toBe(equityBefore - loanBook);
  expect(town.state.world.moneySupply).toBe(supplyBeforeWriteOff);

  // Four days: interest accrues daily, the term matures, the draw defaults and is seized.
  town.advance(4 * DAY, 4);
  const state = w4BankingStateOf(town.state.world);
  expect(state.facilities[draw2['facilityId'] as string]?.status).toBe('seized');
  expect(bank(BANK_A).ledger.termDeposits[term['termId'] as string]).toBeUndefined();
  const resolutionA = Object.values(state.resolutions).find((entry) => entry.bankId === BANK_A)!;
  expect(resolutionA).toMatchObject({
    filer: 'upper-supervisor',
    trigger: 'liquidity-window-default',
    status: 'filed',
  });
  const caseA = readW3InstitutionState(town.state.world)?.insolvency?.[
    resolutionA.insolvencyCaseId!
  ];
  expect(caseA?.record.status).toBe('filed');
  trace['seizure'] = { resolutionId: resolutionA.resolutionId, sheet: { ...sheet(BANK_A) } };

  // --- a judge: appointed by the constitution procedure ----------------------------------------
  const appoint = ok(r.proposer, 'constitution.propose', {
    components: [
      {
        componentId: 'office-judge',
        kind: 'office',
        publicActs: ['rule-case', 'set-courts'],
        selection: 'appointment',
        termMs: 4 * 365 * DAY,
        holderId: r.judge,
      },
    ],
  });
  for (const voter of r.voters)
    ok(voter, 'constitution.vote', { measureId: appoint['measureId'], approve: true });
  town.advance(7 * DAY);
  expect(ok(r.proposer, 'constitution.decide', { measureId: appoint['measureId'] })).toMatchObject({
    phase: 'effective',
  });

  // --- acceptance: the unchanged W3 acceptance on the supervisor's ground ----------------------
  refused(
    r.d1,
    'insolvency.accept',
    { caseId: resolutionA.insolvencyCaseId, administratorId: r.admin },
    'insolvency:not-a-sitting-judge',
  );
  ok(r.judge, 'insolvency.accept', {
    caseId: resolutionA.insolvencyCaseId,
    administratorId: r.admin,
  });
  refused(
    r.officerA,
    'bank.rates.post',
    { bankId: BANK_A, rates: [{ product: 'loan', rateBps: 1 }] },
    'bank:grant-suspended',
  );
  refused(r.d2, 'bank.withdraw', { bankId: BANK_A, amountCents: 100 }, 'bank:in-resolution');

  // --- purchase and assumption by bank B (least cost, BA4) --------------------------------------
  const failed = sheet(BANK_A);
  const gap =
    failed.demandDepositsCents +
    failed.termDepositsCents -
    failed.reservesCents -
    failed.loansCents -
    failed.bondsCents -
    failed.interbankAssetsCents;
  expect(gap).toBeGreaterThan(0);
  refused(
    r.officerB,
    'bank.resolution.bid',
    { bankId: BANK_B, resolutionId: resolutionA.resolutionId, bidCents: gap + 1 },
    'bank-resolution:bid-above-gap',
  );
  refused(
    r.officerA,
    'bank.resolution.bid',
    { bankId: BANK_A, resolutionId: resolutionA.resolutionId, bidCents: 0 },
    'bank-resolution:self-bid',
  );
  const equityB = sheet(BANK_B).equityCents;
  const supplyBeforePa = town.state.world.moneySupply;
  const holdersA = Object.values(bank(BANK_A).ledger.deposits).map(
    (account) => [account.holderId, account.balanceCents] as const,
  );
  const bid = 100_000;
  const pa = ok(r.officerB, 'bank.resolution.bid', {
    bankId: BANK_B,
    resolutionId: resolutionA.resolutionId,
    bidCents: bid,
  });
  expect(pa['subsidyCents']).toBe(gap - bid);
  // BC5: the acquirer's equity falls by exactly its bid; the fund's cover is an outside inflow.
  expect(sheet(BANK_B).equityCents).toBe(equityB - bid);
  expect(Math.round((town.state.world.moneySupply - supplyBeforePa) * 100)).toBe(gap - bid);
  expect(bank(BANK_A).status).toBe('closed');
  expect(sheet(BANK_A)).toMatchObject({
    reservesCents: 0,
    loansCents: 0,
    demandDepositsCents: 0,
    equityCents: 0,
  });
  for (const [holderId, cents] of holdersA)
    if (cents > 0)
      expect(
        bank(BANK_B).ledger.deposits[bankDepositAccountIdOf(BANK_B, holderId)]?.balanceCents ?? 0,
      ).toBeGreaterThanOrEqual(cents);
  const resolvedA = w4BankingStateOf(town.state.world).resolutions[resolutionA.resolutionId]!;
  expect(resolvedA).toMatchObject({ status: 'assumed', tool: 'purchase-and-assumption' });
  expect(
    readW3InstitutionState(town.state.world)?.insolvency?.[resolutionA.insolvencyCaseId!]?.record
      .status,
  ).toBe('closed');
  refused(
    r.officerB,
    'bank.resolution.bid',
    { bankId: BANK_B, resolutionId: resolutionA.resolutionId, bidCents: 0 },
    'bank-resolution:not-open',
  );
  trace['purchaseAndAssumption'] = { gap, bid, subsidy: pa['subsidyCents'] };

  // --- interbank: settled in reserves, repaid with interest -----------------------------------
  const ib1 = ok(r.officerB, 'bank.interbank.offer', {
    bankId: BANK_B,
    toBankId: BANK_C,
    principalCents: 100_000,
    rateBps: 300,
    termDays: 1,
  });
  refused(
    r.officerB,
    'bank.interbank.accept',
    { bankId: BANK_C, offerId: ib1['offerId'] },
    'bank:grant-suspended',
  );
  const position = ok(r.officerC, 'bank.interbank.accept', {
    bankId: BANK_C,
    offerId: ib1['offerId'],
  });
  ok(r.officerC, 'bank.loan.repay', {
    bankId: BANK_C,
    loanId: position['positionId'],
    amountCents: 1,
  });
  const ib2 = ok(r.officerB, 'bank.interbank.offer', {
    bankId: BANK_B,
    toBankId: BANK_C,
    principalCents: 200_000,
    rateBps: 300,
    termDays: 30,
  });
  ok(r.officerC, 'bank.interbank.accept', { bankId: BANK_C, offerId: ib2['offerId'] });
  refused(
    r.officerB,
    'bank.dividend',
    { bankId: BANK_B, amountCents: 999_000_000 },
    'bank:reserve-floor',
  );
  ok(r.officerB, 'bank.dividend', { bankId: BANK_B, amountCents: 10_000 });

  // --- bank C lends, the loan goes bad: negative equity at month end -------------------------
  const offerC = ok(r.officerC, 'bank.loan.offer', {
    bankId: BANK_C,
    borrowerId: r.borrower3,
    principalCents: 9_000_000,
    rateBps: 700,
    termDays: 90,
  });
  const loanC = ok(r.borrower3, 'bank.loan.accept', { bankId: BANK_C, offerId: offerC['offerId'] });
  ok(r.borrower3, 'bank.withdraw', { bankId: BANK_C, amountCents: 9_000_000 });
  ok(r.officerC, 'bank.loan.writeoff', { bankId: BANK_C, loanId: loanC['loanId'] });
  expect(sheet(BANK_C).equityCents).toBeLessThan(0);
  const statement = ok(r.d5, 'bank.statement', { bankId: BANK_C });
  expect((statement['account'] as { balanceCents: number }).balanceCents).toBe(15_000_000);
  refused(
    r.d5,
    'pledge.enforce',
    { pledgeId: 'pledge:none', method: 'automatic-transfer' },
    'pledge:no-default-fact',
  );
  refused(r.d5, 'pledge.enforce', { pledgeId: 'pledge:none', method: 'seize' }, 'pledge:method');

  // To the month boundary in one advance (daily interest, sheets, premiums, the capital reading).
  town.advance(30 * DAY - town.state.world.clock.now);
  const resolutions = w4BankingStateOf(town.state.world).resolutions;
  const resolutionC = Object.values(resolutions).find((entry) => entry.bankId === BANK_C)!;
  expect(resolutionC).toMatchObject({
    filer: 'upper-supervisor',
    trigger: 'negative-equity',
    status: 'filed',
  });
  expect(Object.keys(bank(BANK_B).sheets)).toEqual(['m0']);
  expect(w4BankingStateOf(town.state.world).insurance[BANK_B]?.premiumsPaidCents).toBeGreaterThan(
    0,
  );
  const published = ok(r.d1, 'bank.sheet', { bankId: BANK_B });
  expect(published['period']).toBe('m0');
  expect(published['live']).toBeUndefined();
  const insurance = ok(r.d5, 'bank.insurance.status', { bankId: BANK_C });
  expect(insurance['coverageLimitCents']).toBe(10_000_000);

  // --- bank C: accepted, no bidder, payout after the window, the fund subrogated -------------
  ok(r.judge, 'insolvency.accept', {
    caseId: resolutionC.insolvencyCaseId,
    administratorId: r.admin2,
  });
  const vaultC = bank(BANK_C).reservesCents;
  const cashD5 = cash(r.d5);
  const supplyBeforePayout = town.state.world.moneySupply;
  town.advance(8 * DAY, 2);
  const paidOut = w4BankingStateOf(town.state.world).resolutions[resolutionC.resolutionId]!;
  expect(paidOut).toMatchObject({
    status: 'paid-out',
    tool: 'payout-liquidation',
    insuredShortfallCents: 10_000_000,
  });
  expect(bank(BANK_C).status).toBe('closed');
  expect(bank(BANK_C).reservesCents).toBe(0);
  const fund = w4BankingStateOf(town.state.world).insurance[BANK_C]!;
  // Depositor tier: d5's uninsured 5 000 000 beside the fund's 10 000 000, sharing the vault 1:2.
  const fundRecovered = 10_000_000 - (fund.subrogatedClaims[r.d5] ?? 0);
  const depositorRecovered = vaultC - fundRecovered;
  expect(fundRecovered + depositorRecovered).toBe(vaultC);
  expect(Math.round((cash(r.d5) - cashD5) * 100)).toBe(10_000_000 + depositorRecovered);
  expect(depositorRecovered).toBe(Math.floor((vaultC * 5_000_000) / 15_000_000));
  // BC1: the supply moved by exactly the fund's net (payout in, recovery out).
  expect(Math.round((town.state.world.moneySupply - supplyBeforePayout) * 100)).toBe(
    10_000_000 - fundRecovered,
  );
  expect(
    readW3InstitutionState(town.state.world)?.insolvency?.[resolutionC.insolvencyCaseId!]?.record
      .status,
  ).toBe('closed');
  trace['payout'] = { vaultC, fundRecovered, depositorRecovered };
  return { town, r, trace, refusals };
}

// C1/C2 (2-core CI): a county-v3 town of 150 is founded once per file, inside a timed hook.
describe('W4 block Ⅰ golden replay (scripted fixture)', { timeout: 120_000 }, () => {
  let run: ReturnType<typeof runScript>;
  let town: ReturnType<typeof runScript>['town'];
  beforeAll(() => {
    run = runScript();
    town = run.town;
  }, 180_000);

  test('BC1, BC2 and BC4 hold after every commit', () => {
    expect(town.checks.length).toBeGreaterThan(60);
    for (const check of town.checks) {
      expect(check.moneyGapCents, `BC1 at revision ${check.revision}`).toBe(0);
      expect(check.bankGapCents, `BC2 at revision ${check.revision}`).toBe(0);
    }
    // BC4: the aggregates fold passed its identities at every commit (it throws otherwise).
    expect(monetaryAggregatesOf(town.state).m0Cents).toBe(
      Math.round(town.state.world.moneySupply * 100),
    );
  });

  test('a replay from genesis without any snapshot reaches the same state byte for byte', () => {
    const replayed = replayBankingFromGenesis(town.genesis, town.commits);
    expect(canonicalJsonDigest(replayed)).toBe(canonicalJsonDigest(town.state));
    expect(canonicalJsonDigest(replayed.world)).toBe(canonicalJsonDigest(town.state.world));
  });

  test('every block Ⅰ key has a success beat and a named refusal; script refusals match the beats', () => {
    const keys = new Set(town.manifest.enabledW4Features ?? []);
    for (const key of keys) {
      expect(
        W4_BANKING_BEATS.some((beat) => beat.feature === key && beat.kind === 'success'),
        key,
      ).toBe(true);
      expect(
        W4_BANKING_BEATS.some((beat) => beat.feature === key && beat.kind === 'refusal'),
        key,
      ).toBe(true);
    }
    for (const beat of W4_BANKING_BEATS) {
      if (beat.kind !== 'refusal' || beat.trace['test'] !== undefined) continue;
      expect(run.refusals.has(beat.refusal!), beat.beat).toBe(true);
    }
  });

  test('the committed banking events cover the family and translate with nothing untranslated', () => {
    const seen = new Set<string>();
    for (const commit of town.commits)
      for (const event of commit.worldEvents ?? []) {
        if (!W4_BANKING_EVENT_TYPES.includes(event.type as never)) continue;
        seen.add(event.type);
        const result = translateW4BankingFact({
          type: event.type,
          payload: event.payload,
          at: event.occurredAt,
          eventIndex: 0,
        });
        expect(result?.untranslated, event.type).toBeUndefined();
        expect(result?.facts.length, event.type).toBeGreaterThan(0);
      }
    // PledgeEnforced is reproduced by the world-level pledge test (it needs W1 pledges).
    const missing = W4_BANKING_EVENT_TYPES.filter((type) => !seen.has(type));
    expect(missing).toEqual(['PledgeEnforced']);
  });

  test('the bank books close: every closed bank holds nothing, the survivor balances', () => {
    for (const bankId of [BANK_A, BANK_C]) {
      const closed = commercialBankOf(town.state.world, bankId)!;
      expect(closed.status).toBe('closed');
      expect(closed.reservesCents).toBe(0);
    }
    const survivor = commercialBankSheet(commercialBankOf(town.state.world, BANK_B)!);
    expect(
      bankBalanceSheetOf(
        commercialBankOf(town.state.world, BANK_B)!.ledger,
        survivor.reservesCents,
      ),
    ).toEqual(survivor);
    expect(survivor.equityCents).toBeGreaterThan(0);
  });
});
