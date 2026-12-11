/**
 * Regression (harness-v2 soak P1): a bank president posted `活期存款 1%`, `定期存款30天 4%`,
 * `定期存款90天 6%` and two loan products, got `ok`, and the mechanism read none of them: it reads
 * only `demand-deposit` and `term-deposit`, so the bank kept paying 0 on deposits. Common names now
 * map to the two products the mechanism reads, the receipt says what each line drives, and a new
 * term deposit pays the posted rate.
 */
import { expect, test } from 'vitest';
import { commercialBankOf, w4BankingStateOf } from '@aivilization/world';
import { INSOLVENCY_PRIORITY_TIERS_V2 } from '@aivilization/credit';
import { METRO_V4_REGULATOR } from '@aivilization/content/metro2024V4';
import { bankingDefinition, bankingManifest, bankingScriptRunner, DAY } from './goldenHarness';
import { canonicalBankProduct } from './operations';

const SEED = 'w4-rates-aliases';
const BANK = 'w4-bank-b';

test('common product names reach the two products the mechanism reads', () => {
  expect(canonicalBankProduct('活期存款')).toBe('demand-deposit');
  expect(canonicalBankProduct('demand')).toBe('demand-deposit');
  expect(canonicalBankProduct('定期存款30天')).toBe('term-deposit');
  expect(canonicalBankProduct('30 天定期')).toBe('term-deposit');
  expect(canonicalBankProduct('term-90d')).toBe('term-deposit');
  expect(canonicalBankProduct('Term Deposit')).toBe('term-deposit');
  expect(canonicalBankProduct('流动资金贷款')).toBeUndefined();
  expect(canonicalBankProduct('termination')).toBeUndefined();
});

test('a post in Chinese product names applies, and the receipt says what each line drives', () => {
  const electorate = bankingManifest({ seed: SEED, definition: bankingDefinition(SEED, {}) })
    .initialWorld.publicGovernance!.authority.grant.residents;
  const [officer, depositor] = [...electorate].sort();
  const manifest = bankingManifest({
    seed: SEED,
    definition: bankingDefinition(SEED, {
      regulator: METRO_V4_REGULATOR,
      bank: {
        version: 'local-commercial-bank-v1',
        minimumPaidInCapitalCents: 1_000_000,
        eligiblePremisesTypes: ['market'],
        sheetLagMonths: 1,
        openingBanks: [
          {
            bankId: BANK,
            name: '商业银行乙',
            headOfficePlaceId: 'cbd-bank-b-head',
            paidInCapitalCents: 3_000_000,
            officerIds: [officer!],
          },
        ],
      },
      insolvencyV2: {
        version: 'insolvency-procedure-v2',
        tiers: [...INSOLVENCY_PRIORITY_TIERS_V2],
        lienedPropertyInEstate: true,
      },
    }),
    topUps: { [depositor!]: 200_000 },
  });
  const town = bankingScriptRunner(manifest);
  const posted = town.invoke(officer!, 'bank.rates.post', {
    bankId: BANK,
    rates: [
      { product: '活期存款', rateBps: 100 },
      { product: '定期存款30天', rateBps: 400 },
      { product: '定期存款90天', rateBps: 600 },
      { product: '流动资金贷款', rateBps: 1200 },
    ],
  });
  expect(posted.ok, posted.reason).toBe(true);
  expect(posted.data).toMatchObject({
    bankId: BANK,
    posted: [
      { product: 'demand-deposit', given: '活期存款', rateBps: 100 },
      { product: 'term-deposit', given: '定期存款30天', rateBps: 400 },
      { product: '定期存款90天', rateBps: 600 },
      { product: '流动资金贷款', rateBps: 1200 },
    ],
  });
  const lines = (posted.data as { posted: { applies: string }[] }).posted;
  expect(lines.map((line) => line.applies.startsWith('notice only'))).toEqual([
    false,
    false,
    true,
    true,
  ]);
  expect(commercialBankOf(town.state.world, BANK)!.rates).toEqual([
    { product: 'demand-deposit', rateBps: 100 },
    { product: 'term-deposit', rateBps: 400 },
    { product: '定期存款90天', rateBps: 600 },
    { product: '流动资金贷款', rateBps: 1200 },
  ]);
  // The term deposit a resident opens now pays the posted 4%, not 0.
  expect(town.invoke(depositor!, 'bank.deposit', { bankId: BANK, amountCents: 1_000_000 }).ok).toBe(
    true,
  );
  const term = town.invoke(depositor!, 'bank.term.open', {
    bankId: BANK,
    amountCents: 500_000,
    termDays: 30,
  });
  expect(term.ok, term.reason).toBe(true);
  const termId = (term.data as { termId: string }).termId;
  const bank = w4BankingStateOf(town.state.world).banks[BANK]!;
  expect(bank.ledger.termDeposits[termId]).toMatchObject({ rateBps: 400 });
  expect(bank.ledger.termDeposits[termId]!.maturesAt - town.state.world.clock.now).toBe(30 * DAY);
});
