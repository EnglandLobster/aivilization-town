/**
 * `pledge-enforcement-v1` end to end on a county-v3 town with the W4 banking part (evidence:
 * scripted fixture; W3 base debt "a W1 pledge default has no enforcement point").
 *
 * A W1 bilateral loan secured by a pledge falls due unpaid: the day-end cadence records only the
 * default fact (no transfer), the secured party then enforces by automatic transfer (the W1 title
 * fact plus the named goods moving from the holder), refusals are named with no commit, and the
 * script replays from genesis byte for byte with money held equal to the supply throughout.
 */
import { describe, expect, test } from 'vitest';
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { w4BankingStateOf, type W4BankingTerms } from '@aivilization/world';
import {
  bankingDefinition,
  bankingManifest,
  bankingScriptRunner,
  DAY,
  electorateOf,
  replayBankingFromGenesis,
} from './goldenHarness';

const SEED = 'w4-pledge-golden';

const TERMS: W4BankingTerms = {
  pledgeEnforcement: {
    version: 'pledge-enforcement-v1',
    methods: ['automatic-transfer', 'judicial-auction'],
    graceDays: 1,
  },
};

function run() {
  const e = electorateOf(bankingManifest({ seed: SEED, definition: bankingDefinition(SEED, {}) }));
  const [lender, pledgor, stranger] = [e[0]!, e[1]!, e[2]!];
  const manifest = bankingManifest({
    seed: SEED,
    definition: bankingDefinition(SEED, TERMS),
    topUps: { [lender]: 5_000 },
  });
  const town = bankingScriptRunner(manifest);
  expect(town.manifest.enabledW4Features).toEqual(['pledge-enforcement-v1']);
  const pledgorAgent = town.state.world.agents[pledgor]!;
  const commodity = Object.keys(pledgorAgent.inventory).find(
    (key) => (pledgorAgent.inventory[key] ?? 0) >= 1,
  );
  town.openingFacts([
    {
      type: 'PledgeRegistered',
      payload: {
        pledgeId: 'pledge-w4-1',
        assetId: 'batch-w4-1',
        assetKind: 'inventory-batch',
        debtorId: pledgor,
        lenderId: lender,
        value: 50_000,
        at: 0,
      },
    },
  ]);
  const contract = {
    version: 'secured-credit-v1',
    contractId: 'contract-w4-1',
    lenderId: lender,
    borrowerId: pledgor,
    principal: 300,
    currency: 'CNY',
    interestRateBps: 0,
    dueAt: 2 * DAY,
    pledgeIds: ['pledge-w4-1'],
    defaultAfterMissed: 1,
  };
  const due = { version: 'due-schedule-v1', cadence: 'one-off', firstDueAt: 2 * DAY, graceMs: 0 };
  const consent = town.invoke(lender, 'loan.issue', { contract, due });
  expect(consent.ok, consent.reason).toBe(true);
  const issued = town.invoke(pledgor, 'loan.issue', { contract, due });
  expect(issued.ok, issued.reason).toBe(true);
  const refusedBy = (actor: string, payload: Record<string, unknown>, reason: string) => {
    const revision = town.state.revision;
    const result = town.invoke(actor, 'pledge.enforce', payload);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe(reason);
    expect(town.state.revision).toBe(revision);
  };
  // Before the due instant there is no default fact.
  refusedBy(
    lender,
    { pledgeId: 'pledge-w4-1', method: 'automatic-transfer' },
    'pledge:no-default-fact',
  );
  // The pledgor does not repay by the due instant (repaying is its own act); the cadence records only.
  town.advance(3 * DAY, 3);
  const defaulted = town.state.w1?.loans.loans['contract-w4-1'];
  expect(defaulted?.status).toBe('defaulted');
  // The W1 default clause moved nothing by itself: the pledge is still the pledgor's.
  expect(town.state.w1?.pledges.pledges['pledge-w4-1']?.status).toBe('active');
  refusedBy(
    stranger,
    { pledgeId: 'pledge-w4-1', method: 'automatic-transfer' },
    'pledge:not-secured-party',
  );
  refusedBy(
    lender,
    {
      pledgeId: 'pledge-w4-1',
      method: 'automatic-transfer',
      lines: [{ commodity: 'nothing-held', quantity: 5 }],
    },
    'pledge:goods-not-held:nothing-held',
  );
  const lines = commodity === undefined ? [] : [{ commodity, quantity: 1 }];
  const before = town.state.world.agents[lender]!.inventory[commodity ?? ''] ?? 0;
  const enforced = town.invoke(lender, 'pledge.enforce', {
    pledgeId: 'pledge-w4-1',
    method: 'automatic-transfer',
    lines,
  });
  expect(enforced.ok, enforced.reason).toBe(true);
  expect(town.state.w1?.pledges.pledges['pledge-w4-1']?.status).toBe('defaulted');
  expect(w4BankingStateOf(town.state.world).pledgeEnforcements['pledge-w4-1']).toMatchObject({
    method: 'automatic-transfer',
    securedPartyId: lender,
    holderId: pledgor,
  });
  if (commodity !== undefined)
    expect(town.state.world.agents[lender]!.inventory[commodity]).toBe(before + 1);
  refusedBy(
    lender,
    { pledgeId: 'pledge-w4-1', method: 'automatic-transfer' },
    'pledge:already-enforced',
  );
  return town;
}

// C1/C2 (2-core CI): each test founds a county-v3 town of 150; at least 120 s each.
describe('pledge-enforcement-v1 (scripted fixture)', { timeout: 120_000 }, () => {
  test('default fact by the cadence, enforcement by the secured party, replay identical', () => {
    const town = run();
    for (const check of town.checks) expect(check.moneyGapCents, `BC1 r${check.revision}`).toBe(0);
    const replayed = replayBankingFromGenesis(town.genesis, town.commits);
    expect(canonicalJsonDigest(replayed)).toBe(canonicalJsonDigest(town.state));
  });
});
