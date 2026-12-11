/**
 * `bank-capital-distribution-v1` (W5 block Ⅰ, RFC W5 §7.2): the Item 27 dividend hole, reproduced
 * and closed (evidence: scripted fixture).
 *
 * One `county-v3` town with the W4 banking part. A resident charters a bank with 2,000,000 yuan of
 * paid-in capital and is its officer and sole owner. With no loans the bank's RWA is 0 and with no
 * deposits the reserve floor is 0, so under W4's BC3-only rule the officer pays the whole capital to
 * themself and the bank is left with zero equity, still "compliant". With the guard (chosen at
 * founding) that dividend is refused by name; after the bank earns interest X, a dividend of X + 1
 * cent is refused and X is paid, leaving equity exactly at paid-in capital. BC1 (money held equals
 * the supply) and BC2 (every bank balances) hold after every commit, and the guarded script replays
 * from genesis to the same digest.
 */
import { describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { commercialBankOf, commercialBankSheet, type W4BankingTerms } from '@aivilization/world';
import { METRO_V4_REGULATOR } from '@aivilization/content/metro2024V4';
import {
  bankingDefinition,
  bankingManifest,
  bankingScriptRunner,
  DAY,
  electorateOf,
  replayBankingFromGenesis,
} from './goldenHarness';
import type { OpenSocietyManifest } from '../types';

const SEED = 'w5-bank-distribution';
const BANK = 'w5-bank-item27';
const CAPITAL_CENTS = 200_000_000; // 2,000,000 yuan

const TERMS: W4BankingTerms = {
  regulator: METRO_V4_REGULATOR,
  bank: {
    version: 'local-commercial-bank-v1',
    minimumPaidInCapitalCents: 1_000_000,
    eligiblePremisesTypes: ['market', 'social', 'production', 'food', 'residence'],
    sheetLagMonths: 1,
    openingBanks: [],
  },
};

function founded(guard: boolean): {
  manifest: OpenSocietyManifest;
  officer: string;
  borrower: string;
} {
  const definition = bankingDefinition(SEED, TERMS);
  const electorate = electorateOf(bankingManifest({ seed: SEED, definition }));
  const officer = electorate[10]!;
  const borrower = electorate[18]!;
  const base = bankingManifest({
    seed: SEED,
    definition,
    enterprises: [{ enterpriseId: BANK, name: '行长甲的银行', ownerAgentId: officer, balance: 0 }],
    topUps: { [officer]: 2_100_000 },
  });
  // `init --bank-distribution-guard` adds exactly the policy and the key (w5Seams pins this).
  const manifest: OpenSocietyManifest = guard
    ? {
        ...base,
        policy: { ...base.policy, bankDistribution: { version: 'bank-capital-distribution-v1' } },
        enabledW5Features: ['bank-capital-distribution-v1'],
      }
    : base;
  return { manifest, officer, borrower };
}

function charteredTown(guard: boolean) {
  const { manifest, officer, borrower } = founded(guard);
  const town = bankingScriptRunner(manifest);
  const location = Object.values(town.state.world.locations).find((entry) =>
    ['market', 'social', 'production', 'food'].includes(entry.kind),
  )!;
  const result = town.invoke(officer, 'bank.charter', {
    enterpriseId: BANK,
    name: '行长甲的银行',
    premisesId: location.locationId,
    capitalCents: CAPITAL_CENTS,
  });
  expect(result.ok, result.reason).toBe(true);
  const sheet = () => commercialBankSheet(commercialBankOf(town.state.world, BANK)!);
  expect(sheet().equityCents).toBe(CAPITAL_CENTS);
  expect(sheet().loansCents + sheet().demandDepositsCents).toBe(0);
  return { town, officer, borrower, sheet };
}

const conserved = (town: ReturnType<typeof bankingScriptRunner>) => {
  for (const check of town.checks) {
    expect(check.moneyGapCents, `BC1 at revision ${check.revision}`).toBe(0);
    expect(check.bankGapCents, `BC2 at revision ${check.revision}`).toBe(0);
  }
};

describe('bank-capital-distribution-v1: dividends only from retained earnings', () => {
  test('key off: the W4 rule still lets a loan-free bank pay out its whole capital (the old hole)', () => {
    const { town, officer, sheet } = charteredTown(false);
    const cashBefore = town.state.world.agents[officer]!.balance;
    const paid = town.invoke(officer, 'bank.dividend', {
      bankId: BANK,
      amountCents: CAPITAL_CENTS,
    });
    expect(paid.ok, paid.reason).toBe(true);
    expect(sheet().equityCents).toBe(0);
    expect(town.state.world.agents[officer]!.balance - cashBefore).toBeCloseTo(2_000_000, 6);
    conserved(town);
  }, 60_000);

  test('key on: the capital is refused by name; interest X pays X and refuses X + 1 cent', () => {
    const { town, officer, borrower, sheet } = charteredTown(true);
    const refused = (amountCents: number, reason: string) => {
      const revision = town.state.revision;
      const result = town.invoke(officer, 'bank.dividend', { bankId: BANK, amountCents });
      expect(result.ok).toBe(false);
      expect(result.reason).toBe(reason);
      expect(town.state.revision).toBe(revision);
    };
    const distributable = () =>
      town.invoke(officer, 'bank.sheet', { bankId: BANK }).data?.['distributableCents'];

    // Item 27, verbatim: the whole 2,000,000 yuan, then even one cent, out of zero earnings.
    refused(CAPITAL_CENTS, 'bank:distribution-exceeds-retained-earnings');
    refused(1, 'bank:distribution-exceeds-retained-earnings');
    expect(distributable()).toBe(0);
    expect(sheet().equityCents).toBe(CAPITAL_CENTS);

    // The bank lends and earns interest X, paid by the borrower from the deposit the loan credited.
    const offer = town.invoke(officer, 'bank.loan.offer', {
      bankId: BANK,
      borrowerId: borrower,
      principalCents: 10_000_000,
      rateBps: 600,
      termDays: 365,
    });
    expect(offer.ok, offer.reason).toBe(true);
    const loan = town.invoke(borrower, 'bank.loan.accept', {
      bankId: BANK,
      offerId: offer.data!['offerId'],
    });
    expect(loan.ok, loan.reason).toBe(true);
    town.advance(10 * DAY, 10);
    const pending = commercialBankOf(town.state.world, BANK)!.pendingInterest[
      loan.data!['loanId'] as string
    ]!;
    expect(pending).toBeGreaterThan(0);
    const repaid = town.invoke(borrower, 'bank.loan.repay', {
      bankId: BANK,
      loanId: loan.data!['loanId'],
      amountCents: pending,
    });
    expect(repaid.ok, repaid.reason).toBe(true);
    const x = repaid.data!['interestCents'] as number;
    expect(x).toBe(pending);
    expect(sheet().equityCents).toBe(CAPITAL_CENTS + x);
    expect(distributable()).toBe(x);

    refused(x + 1, 'bank:distribution-exceeds-retained-earnings');
    const officerCash = town.state.world.agents[officer]!.balance;
    const paid = town.invoke(officer, 'bank.dividend', { bankId: BANK, amountCents: x });
    expect(paid.ok, paid.reason).toBe(true);
    expect(town.state.world.agents[officer]!.balance - officerCash).toBeCloseTo(x / 100, 6);
    expect(sheet().equityCents).toBe(CAPITAL_CENTS);
    expect(distributable()).toBe(0);
    refused(1, 'bank:distribution-exceeds-retained-earnings');

    conserved(town);
    const replayed = replayBankingFromGenesis(town.genesis, town.commits);
    expect(canonicalJsonDigest(replayed)).toBe(canonicalJsonDigest(town.state));
  }, 120_000);
});
