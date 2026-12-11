/**
 * W4 block Ⅰ's operation surface: R3 (keys off → `feature-not-enabled`, no state read), a clause
 * the definition lacks → `feature-not-defined`, every malformed payload refused by name with no
 * commit, and the cadence property that one long advance and its day-by-day segments produce the
 * same banking facts at the same instants.
 */
import { describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { w4BankingStateOf, type W4BankingTerms } from '@aivilization/world';
import { METRO_V4_REGULATOR } from '@aivilization/content/metro2024V4';
import { createTownManifest } from '../runProfile';
import { initialOpenSocietyState } from '../state';
import { verifiedTownDefinition } from '../townDefinition';
import { runW4FeatureOperation } from '../w4FeatureOperations';
import { W4_BANKING_FEATURE_OPERATION_KEYS } from '../w4BankingCatalog';
import { W4_BANKING_OPERATION_TABLE } from './operations';
import {
  bankingDefinition,
  bankingManifest,
  bankingScriptRunner,
  DAY,
  electorateOf,
} from './goldenHarness';

const SEED = 'w4-banking-ops';
const NAMES = Object.keys(W4_BANKING_FEATURE_OPERATION_KEYS);

function terms(officer: string, extra: Partial<W4BankingTerms> = {}): W4BankingTerms {
  return {
    regulator: METRO_V4_REGULATOR,
    bank: {
      version: 'local-commercial-bank-v1',
      minimumPaidInCapitalCents: 1_000_000,
      eligiblePremisesTypes: ['market'],
      sheetLagMonths: 1,
      openingBanks: [
        {
          bankId: 'ops-bank',
          name: 'ops bank',
          headOfficePlaceId: 'ops-head',
          paidInCapitalCents: 5_000_000,
          officerIds: [officer],
        },
      ],
    },
    ...extra,
  };
}

// C1/C2 (2-core CI): each test founds a county-v3 town of 150; at least 120 s each.
describe('W4 block Ⅰ operations', { timeout: 120_000 }, () => {
  test('every one of the 22 names has an operation', () => {
    expect(NAMES).toHaveLength(22);
    expect(Object.keys(W4_BANKING_OPERATION_TABLE).sort()).toEqual([...NAMES].sort());
  });

  test('R3: with the keys off every name is refused as feature-not-enabled before any state read', () => {
    const manifest = createTownManifest({ profile: 'county-v3', count: 150, seed: SEED });
    const state = initialOpenSocietyState(manifest);
    const definition = verifiedTownDefinition(manifest);
    for (const name of NAMES) {
      const outcome = runW4FeatureOperation(name, {
        state,
        manifest,
        definition,
        actorId: 'anyone',
        requestId: 'r',
        payload: {},
      });
      expect(outcome, name).toEqual({ kind: 'refused', reason: 'feature-not-enabled' });
    }
  });

  test('missing clauses and malformed payloads are refused by name with no commit', () => {
    const e = electorateOf(
      bankingManifest({ seed: SEED, definition: bankingDefinition(SEED, {}) }),
    );
    const officer = e[0]!;
    const holder = e[1]!;
    // The bank clause alone: the window, insurance and resolution keys are off for this town.
    const town = bankingScriptRunner(
      bankingManifest({ seed: SEED, definition: bankingDefinition(SEED, terms(officer)) }),
    );
    const revision = town.state.revision;
    const refusedAs = (
      actor: string,
      name: string,
      payload: Record<string, unknown>,
      reason: string,
    ) => {
      const result = town.invoke(actor, name, payload);
      expect(result, `${name} ${JSON.stringify(payload)}`).toMatchObject({ ok: false, reason });
    };
    for (const name of [
      'bank.window.draw',
      'bank.window.repay',
      'bank.insurance.status',
      'bank.resolution.bid',
      'pledge.enforce',
    ])
      refusedAs(holder, name, { bankId: 'ops-bank' }, 'feature-not-enabled');
    const malformed: readonly [string, Record<string, unknown>, string][] = [
      ['bank.account.open', {}, 'bank:bankId'],
      [
        'bank.account.open',
        { bankId: 'ops-bank', holderId: 'someone-else' },
        'bank:not-your-account',
      ],
      ['bank.deposit', { bankId: 'ops-bank', amountCents: 1.5 }, 'bank:amountCents'],
      ['bank.deposit', { bankId: 'ops-bank', amountCents: -3 }, 'bank:amountCents'],
      ['bank.withdraw', { bankId: 'ops-bank', amountCents: 10 }, 'bank:no-account'],
      ['bank.transfer', { bankId: 'ops-bank', amountCents: 10 }, 'bank:toBankId'],
      [
        'bank.transfer',
        { bankId: 'ops-bank', toBankId: 'ops-bank', amountCents: 10 },
        'bank:toAccountId',
      ],
      ['bank.term.open', { bankId: 'ops-bank', amountCents: 10 }, 'bank:termDays'],
      ['bank.term.close', { bankId: 'ops-bank' }, 'bank:termId'],
      [
        'bank.rates.post',
        { bankId: 'ops-bank', rates: [{ product: '', rateBps: 1 }] },
        'bank:rates',
      ],
      [
        'bank.rates.post',
        { bankId: 'ops-bank', rates: [{ product: 'x', rateBps: 1 }] },
        'bank:grant-suspended',
      ],
      [
        'bank.loan.offer',
        {
          bankId: 'ops-bank',
          borrowerId: holder,
          principalCents: 10,
          rateBps: 1,
          termDays: 1,
          kind: 'lease',
        },
        'bank:kind',
      ],
      [
        'bank.loan.offer',
        { bankId: 'ops-bank', borrowerId: holder, principalCents: 10, rateBps: 1, termDays: 1 },
        'bank:grant-suspended',
      ],
      ['bank.loan.accept', { bankId: 'ops-bank' }, 'bank:offerId'],
      ['bank.loan.accept', { bankId: 'ops-bank', offerId: 'nope' }, 'bank:unknown-offer'],
      [
        'bank.loan.repay',
        { bankId: 'ops-bank', loanId: 'nope', amountCents: 5 },
        'bank:unknown-loan',
      ],
      ['bank.loan.writeoff', { bankId: 'ops-bank', loanId: 'nope' }, 'bank:grant-suspended'],
      ['bank.dividend', { bankId: 'ops-bank', amountCents: 5 }, 'bank:grant-suspended'],
      ['bank.statement', { bankId: 'unknown-bank' }, 'bank:not-chartered'],
      ['bank.sheet', { bankId: 'ops-bank', period: 3 }, 'bank:period'],
      [
        'bank.interbank.offer',
        { bankId: 'ops-bank', toBankId: 'x', principalCents: 0, rateBps: 1, termDays: 1 },
        'bank:principalCents',
      ],
      ['bank.interbank.accept', { bankId: 'ops-bank', offerId: 'nope' }, 'bank:grant-suspended'],
      ['bank.charter', { enterpriseId: 'x', name: 'x', premisesId: 'x' }, 'bank:capitalCents'],
      [
        'bank.charter',
        { enterpriseId: 'x', name: 'x', premisesId: 'x', capitalCents: 5 },
        'bank:unknown-enterprise',
      ],
    ];
    for (const [name, payload, reason] of malformed) refusedAs(holder, name, payload, reason);
    // The officer posts rates and offers; an offer on terms the regulator does not care about is free.
    expect(
      town.invoke(officer, 'bank.rates.post', {
        bankId: 'ops-bank',
        rates: [{ product: 'demand-deposit', rateBps: 10_000 }],
      }).ok,
    ).toBe(true);
    expect(town.state.revision).toBe(revision + 1);
    // The statement and sheet reads commit nothing.
    expect(town.invoke(holder, 'bank.statement', { bankId: 'ops-bank' })).toMatchObject({
      ok: true,
    });
    expect(town.invoke(officer, 'bank.sheet', { bankId: 'ops-bank' }).data?.['live']).toBeDefined();
    expect(town.state.revision).toBe(revision + 1);
    // Insurance status without the insurance clause (key off) is refused: the beat's named refusal.
    const insured = bankingScriptRunner(
      bankingManifest({ seed: SEED, definition: bankingDefinition(SEED, terms(officer)) }),
    );
    expect(insured.invoke(holder, 'bank.insurance.status', { bankId: 'ops-bank' }).reason).toBe(
      'feature-not-enabled',
    );
  });

  test('one long advance and its daily segments produce the same banking facts', () => {
    const e = electorateOf(
      bankingManifest({ seed: SEED, definition: bankingDefinition(SEED, {}) }),
    );
    const [officer, saver, borrower] = [e[0]!, e[1]!, e[2]!];
    const build = () => {
      const town = bankingScriptRunner(
        bankingManifest({
          seed: SEED,
          definition: bankingDefinition(SEED, terms(officer)),
          topUps: { [saver]: 100_000 },
        }),
      );
      const ok = (actor: string, name: string, payload: Record<string, unknown>) => {
        const result = town.invoke(actor, name, payload);
        expect(result.ok, `${name}: ${result.reason}`).toBe(true);
        return result.data ?? {};
      };
      ok(officer, 'bank.rates.post', {
        bankId: 'ops-bank',
        rates: [
          { product: 'demand-deposit', rateBps: 120 },
          { product: 'term-deposit', rateBps: 275 },
        ],
      });
      ok(saver, 'bank.deposit', { bankId: 'ops-bank', amountCents: 3_333_333 });
      ok(saver, 'bank.term.open', { bankId: 'ops-bank', amountCents: 1_000_001, termDays: 20 });
      const offer = ok(officer, 'bank.loan.offer', {
        bankId: 'ops-bank',
        borrowerId: borrower,
        principalCents: 7_777_777,
        rateBps: 655,
        termDays: 365,
      });
      ok(borrower, 'bank.loan.accept', { bankId: 'ops-bank', offerId: offer['offerId'] });
      return town;
    };
    const whole = build();
    const daily = build();
    whole.advance(31 * DAY);
    daily.advance(31 * DAY, 31);
    const facts = (town: ReturnType<typeof build>) =>
      town.commits
        .flatMap((commit) => commit.worldEvents ?? [])
        .filter((event) => event.type.startsWith('Bank'))
        .map((event) => ({ type: event.type, at: event.occurredAt, payload: event.payload }));
    expect(facts(daily)).toEqual(facts(whole));
    expect(canonicalJsonDigest(w4BankingStateOf(daily.state.world))).toBe(
      canonicalJsonDigest(w4BankingStateOf(whole.state.world)),
    );
    const bank = w4BankingStateOf(whole.state.world).banks['ops-bank']!;
    // A month of interest was capitalised; the matured term came back with its interest.
    expect(Object.keys(bank.ledger.termDeposits)).toEqual([]);
    expect(bank.sheets['m0']).toBeDefined();
    for (const check of whole.checks) expect(check.moneyGapCents).toBe(0);
  });
});
