/**
 * W4.F: every W4 contract validator, fed one-field mutations of a real committed record or the
 * published metro's terms, either accepts or refuses by name (`invalid-…`), and never crashes on
 * malformed input (no `TypeError` from reading into `null`). The valid records come from a short
 * scripted run of the published `metro-town-2024-v4`, so they are exactly what the town commits.
 *
 * Evidence: mechanism (robustness of the frozen W0 contracts that every W4 fact passes through).
 */
import { beforeAll, describe, expect, test } from 'vitest';
import {
  assertBalancedBankEntry,
  assertBankBalanceSheet,
  assertBankDepositAccount,
  assertBankLoan,
  assertBankRegulatorTerms,
  assertBankResolutionCase,
  assertBankResolutionTerms,
  assertCommercialBankCharterTerms,
  assertDepositInsuranceAccount,
  assertDepositInsuranceTerms,
  assertInsolvencyProcedureV2Terms,
  assertLiquidityFacility,
  assertLiquidityWindowTerms,
  assertPledgeEnforcementRequest,
  assertPledgeEnforcementTerms,
} from '@aivilization/credit';
import { assertTaxAssessment, assertTaxCollectionTerms } from '@aivilization/governance';
import { assertDistrictAdministrationTerms } from '@aivilization/governance';
import { assertBranchNetwork, assertMultiBranchEnterpriseTerms } from '@aivilization/enterprise';
import { assertTieredPublicServicesTerms } from '@aivilization/society';
import { assertBopV4Flow } from '@aivilization/economy';
import {
  assertMetroOpeningSectorTerms,
  assertW4BankingTerms,
  assertW4BrainTerms,
  assertW4MetroTerms,
  commercialBankOf,
  commercialBankSheet,
  readW4MetroState,
  w4BankingStateOf,
} from '@aivilization/world';
import { metroTownV4DefinitionFor } from '@aivilization/content/metro2024V4';
import { createTownManifest } from './runProfile';
import { DAY, bankingScriptRunner } from './banking/goldenHarness';

/** Values a malformed record might carry in place of any field. */
const ODD: readonly unknown[] = [
  undefined,
  null,
  -1,
  1.5,
  Number.NaN,
  Number.MAX_SAFE_INTEGER * 4,
  '',
  ' x ',
  'x',
  true,
  [],
  [null],
  {},
];

/** Every one-field mutation of a value, at most `depth` levels deep (arrays: first element). */
function mutations(value: unknown, depth: number): unknown[] {
  const out: unknown[] = [...ODD];
  if (depth === 0 || value === null || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    const list = value as readonly unknown[];
    if (list.length === 0) return out;
    out.push([]);
    for (const inner of mutations(list[0], depth - 1)) out.push([inner, ...list.slice(1)]);
    out.push([...list, list[0]]);
    return out;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const { [key]: _dropped, ...without } = record;
    void _dropped;
    out.push(without);
    for (const inner of mutations(record[key], depth - 1)) out.push({ ...record, [key]: inner });
  }
  out.push({ ...record, unexpectedField: 1 });
  return out;
}

type Check = {
  readonly name: string;
  readonly assert: (value: never) => void;
  readonly valid: unknown;
};

/** Runs every mutation; returns the crashes (non-named errors), refusals and acceptances. */
function probe(check: Check, depth = 3) {
  const crashes: string[] = [];
  let refused = 0;
  let accepted = 0;
  for (const variant of mutations(check.valid, depth)) {
    try {
      check.assert(variant as never);
      accepted += 1;
    } catch (error) {
      if (!(error instanceof Error) || error instanceof TypeError || error instanceof RangeError)
        crashes.push(`${check.name}: ${String(error)}`);
      else refused += 1;
    }
  }
  return { crashes, refused, accepted };
}

describe('W4 contract validators under one-field mutations', () => {
  const checks: Check[] = [];

  beforeAll(() => {
    const definition = metroTownV4DefinitionFor(500);
    const banking = definition.w4!.banking!;
    const metro = definition.w4!.metro!;
    const brain = definition.w4!.brain!;
    const manifest = createTownManifest({ profile: 'metro-v4', simulationId: 'w4f-mutations' });
    const officerA = banking.bank!.openingBanks![0]!.officerIds[0]!;
    const people = Object.keys(manifest.initialWorld.agents)
      .sort()
      .filter((id) => id !== officerA);
    const town = bankingScriptRunner({
      ...manifest,
      initialWorld: {
        ...manifest.initialWorld,
        agents: {
          ...manifest.initialWorld.agents,
          [people[0]!]: {
            ...manifest.initialWorld.agents[people[0]! as never]!,
            balance: 500_000,
          },
        },
        moneySupply: manifest.initialWorld.moneySupply + 500_000 - 0,
      },
    });
    // The depositor's opening balance above is a test fixture (supply raised to match).
    const bankId = banking.bank!.openingBanks![0]!.bankId;
    town.invoke(people[0]!, 'bank.deposit', { bankId, amountCents: 1_000_000 });
    const offer = town.invoke(officerA, 'bank.loan.offer', {
      bankId,
      borrowerId: people[1],
      principalCents: 2_000_000,
      rateBps: 400,
      termDays: 3_650,
      kind: 'mortgage',
    });
    const loan = town.invoke(people[1]!, 'bank.loan.accept', {
      bankId,
      offerId: offer.data?.['offerId'],
    });
    town.invoke(officerA, 'bank.window.draw', {
      bankId,
      amountCents: 100_000,
      collateral: [{ kind: 'performing-mortgage', instrumentId: loan.data?.['loanId'] }],
      termDays: 7,
    });
    town.advance(31 * DAY, 31);
    const bank = commercialBankOf(town.state.world, bankId)!;
    const state = w4BankingStateOf(town.state.world);
    const metroState = readW4MetroState(town.state.world)!;
    const deposit = Object.values(bank.ledger.deposits)[0]!;
    const facility = Object.values(state.facilities)[0]!;
    const assessment = Object.values(metroState.fiscal!.assessments)[0]!;
    const network = Object.values(metroState.branches!)[0]!;
    const insurance = Object.values(state.insurance)[0];
    const flow = {
      version: 'balance-of-payments-v4',
      category: 'financial:lender-of-last-resort',
      direction: 'inflow',
      amountCents: 100_000,
      fromId: 'external:lender-of-last-resort',
      toId: `bank:${bankId}`,
      instrumentId: 'tx-1',
      at: 0,
    };
    const resolution = {
      version: 'bank-resolution-v1',
      resolutionId: 'resolution:case-1',
      bankId,
      insolvencyCaseId: 'case-1',
      filer: 'creditor',
      trigger: 'creditor-default-fact',
      factRefs: ['bank-refusal:x'],
      filedAt: 0,
      status: 'filed',
    };
    checks.push(
      { name: 'banking', assert: assertW4BankingTerms, valid: banking },
      { name: 'regulator', assert: assertBankRegulatorTerms, valid: banking.regulator },
      { name: 'charter', assert: assertCommercialBankCharterTerms, valid: banking.bank },
      { name: 'window', assert: assertLiquidityWindowTerms, valid: banking.liquidity },
      { name: 'insurance', assert: assertDepositInsuranceTerms, valid: banking.depositInsurance },
      {
        name: 'resolution-terms',
        assert: assertBankResolutionTerms,
        valid: banking.bankResolution,
      },
      {
        name: 'pledge-terms',
        assert: assertPledgeEnforcementTerms,
        valid: banking.pledgeEnforcement,
      },
      {
        name: 'insolvency-v2',
        assert: assertInsolvencyProcedureV2Terms,
        valid: banking.insolvencyV2,
      },
      { name: 'metro', assert: assertW4MetroTerms, valid: { ...metro, openingSector: undefined } },
      { name: 'tax-terms', assert: assertTaxCollectionTerms, valid: metro.tax },
      { name: 'services', assert: assertTieredPublicServicesTerms, valid: metro.publicServices },
      { name: 'branch-terms', assert: assertMultiBranchEnterpriseTerms, valid: metro.branches },
      {
        name: 'district-terms',
        assert: assertDistrictAdministrationTerms,
        valid: metro.districtAdmin,
      },
      { name: 'opening-sector', assert: assertMetroOpeningSectorTerms, valid: metro.openingSector },
      { name: 'brain', assert: assertW4BrainTerms, valid: brain },
      { name: 'deposit', assert: assertBankDepositAccount, valid: deposit },
      { name: 'loan', assert: assertBankLoan, valid: Object.values(bank.ledger.loans)[0] },
      { name: 'sheet', assert: assertBankBalanceSheet, valid: commercialBankSheet(bank) },
      {
        name: 'entry',
        assert: assertBalancedBankEntry,
        valid: [
          { accountId: 'reserves', amountCents: 100 },
          { accountId: 'deposits', amountCents: -100 },
        ],
      },
      { name: 'facility', assert: assertLiquidityFacility, valid: facility },
      { name: 'resolution-case', assert: assertBankResolutionCase, valid: resolution },
      { name: 'assessment', assert: assertTaxAssessment, valid: assessment },
      { name: 'network', assert: assertBranchNetwork, valid: network },
      { name: 'bop-v4', assert: assertBopV4Flow, valid: flow },
      {
        name: 'pledge-request',
        assert: assertPledgeEnforcementRequest,
        valid: {
          pledgeId: 'pl-1',
          securedPartyId: 'lender',
          method: 'automatic-transfer',
          at: 0,
        },
      },
    );
    if (insurance !== undefined)
      checks.push({
        name: 'insurance-account',
        assert: assertDepositInsuranceAccount,
        valid: insurance,
      });
  }, 120_000);

  test('the real records and the published terms validate as committed', () => {
    for (const check of checks.filter(
      (entry) => !['metro', 'pledge-request', 'entry'].includes(entry.name),
    ))
      expect(() => check.assert(check.valid as never), check.name).not.toThrow();
  });

  test('every mutation is accepted or refused by name; none crashes', () => {
    const crashes: string[] = [];
    let refused = 0;
    for (const check of checks) {
      const result = probe(check);
      crashes.push(...result.crashes);
      refused += result.refused;
      // Each validator refuses at least the wholesale malformed values (null, a number, a list).
      expect(result.refused, check.name).toBeGreaterThan(0);
    }
    expect(crashes).toEqual([]);
    expect(refused).toBeGreaterThan(1_000);
  });
});
