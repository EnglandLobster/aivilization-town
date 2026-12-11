/**
 * The W4 metropolitan layers of `society-observation-v1` (RFC W4 §5 "/ui/society 新增三个图层").
 *
 * Three panels, three sources, never merged into one table (AGENTS §3):
 *
 * - `money`: base money and the two-tier aggregates (M0, C, M1, M2, multiplier) and each bank's
 *   ratios, read from committed state and committed `observation-facts-v6` bank facts. A figure the
 *   facts do not support is `null` (shown as "—"), never 0.
 * - `fiscal`: monthly tax revenue by base, the rolling revenue, arrears and district budgets, read
 *   from committed v6 tax / fiscal / district facts.
 * - `brainCost`: operations metadata from the `brain-ledger-v2` operator ledger (wakes, tokens,
 *   tier changes and promotions per tier and run configuration). Not a world fact.
 *
 * Every panel is optional: a town without the mechanism has no panel, and a document without any
 * keeps its earlier bytes (the `w4` field is absent).
 */
import {
  checked,
  expectArray,
  expectNumber,
  expectRecord,
  expectString,
  expectStringArray,
  optionalString,
} from './validation';

export type SocietyW4BankRow = {
  readonly bankId: string;
  readonly reserves: number | null;
  readonly demandDeposits: number | null;
  readonly termDeposits: number | null;
  readonly reserveRatio: number | null;
  readonly capitalRatio: number | null;
  readonly windowBalance: number | null;
  readonly insuredDeposits: number | null;
  /** The period of the latest published sheet (monthly, lagged one month). */
  readonly sheetPeriod?: string;
};

export type SocietyW4MoneyPanel = {
  readonly currency: string;
  /** Every circulating account, bank vaults included (BC1). */
  readonly m0: number;
  /** Bank reserves: the vault accounts of every bank (the town bank included). */
  readonly reserves: number;
  /** C = M0 − reserves. */
  readonly currencyInCirculation: number;
  /** M1 = C + demand deposits; null while no bank sheet records deposits. */
  readonly m1: number | null;
  /** M2 = M1 + term deposits; null likewise. */
  readonly m2: number | null;
  readonly multiplier: number | null;
  readonly banks: readonly SocietyW4BankRow[];
};

export type SocietyW4FiscalMonth = {
  readonly period: string;
  readonly total: number;
  readonly byBase: readonly { readonly base: string; readonly amount: number }[];
};

export type SocietyW4FiscalPanel = {
  readonly currency: string;
  readonly months: readonly SocietyW4FiscalMonth[];
  /** The latest rolled 12-month revenue; null before the first roll. */
  readonly trailingRevenue: number | null;
  readonly arrears: { readonly count: number; readonly amount: number };
  readonly districtBudgets: readonly { readonly districtId: string; readonly amount: number }[];
};

export type SocietyW4BrainTierRow = {
  readonly tier: 'A' | 'B' | 'C';
  /** Residents whose last planned wake used this tier. */
  readonly residents: number;
  readonly wakes: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
};

export type SocietyW4BrainCostPanel = {
  /** The run configurations the wakes came from; more than one means runs reported apart. */
  readonly routingIds: readonly string[];
  readonly byTier: readonly SocietyW4BrainTierRow[];
  readonly promotions: number;
  readonly upgrades: number;
  readonly downgrades: number;
  readonly significantEvents: number;
  /** The journal revision the ledger was scanned through. */
  readonly scannedThrough: number;
  /** resident-harness-v2: wakes and input tokens by wake reason (only lines that name one). */
  readonly byReason?: readonly {
    readonly reason: string;
    readonly wakes: number;
    readonly promptTokens: number;
  }[];
  /** resident-harness-v2: reply wakes and their mean input tokens. */
  readonly replyWakes?: { readonly wakes: number; readonly meanPromptTokens: number };
};

export type SocietyW4Layer = {
  readonly money?: SocietyW4MoneyPanel;
  readonly fiscal?: SocietyW4FiscalPanel;
  readonly brainCost?: SocietyW4BrainCostPanel;
};

const nullableNumber = (record: Readonly<Record<string, unknown>>, key: string, path: string) => {
  const value = record[key];
  if (value === null) return;
  expectNumber(record, key, path);
};

/** Structural validation of the W4 layer (the viewer refuses a malformed panel). */
export function parseSocietyW4Layer(value: unknown): SocietyW4Layer {
  const record = expectRecord(value, 'w4');
  for (const key of Object.keys(record))
    if (key !== 'money' && key !== 'fiscal' && key !== 'brainCost')
      throw new Error(`invalid-contract:w4.${key}:unknown-panel`);
  if (record['money'] !== undefined) {
    const money = expectRecord(record['money'], 'w4.money');
    expectString(money, 'currency', 'w4.money', { nonEmpty: true });
    for (const key of ['m0', 'reserves', 'currencyInCirculation'] as const)
      expectNumber(money, key, 'w4.money');
    for (const key of ['m1', 'm2', 'multiplier'] as const) nullableNumber(money, key, 'w4.money');
    expectArray(money, 'banks', 'w4.money', (row, path) => {
      const bank = expectRecord(row, path);
      expectString(bank, 'bankId', path, { nonEmpty: true });
      for (const key of [
        'reserves',
        'demandDeposits',
        'termDeposits',
        'reserveRatio',
        'capitalRatio',
        'windowBalance',
        'insuredDeposits',
      ] as const)
        nullableNumber(bank, key, path);
      optionalString(bank, 'sheetPeriod', path, { nonEmpty: true });
      return bank;
    });
  }
  if (record['fiscal'] !== undefined) {
    const fiscal = expectRecord(record['fiscal'], 'w4.fiscal');
    expectString(fiscal, 'currency', 'w4.fiscal', { nonEmpty: true });
    expectArray(fiscal, 'months', 'w4.fiscal', (row, path) => {
      const month = expectRecord(row, path);
      expectString(month, 'period', path, { nonEmpty: true });
      expectNumber(month, 'total', path);
      expectArray(month, 'byBase', path, (line, linePath) => {
        const base = expectRecord(line, linePath);
        expectString(base, 'base', linePath, { nonEmpty: true });
        expectNumber(base, 'amount', linePath);
        return base;
      });
      return month;
    });
    nullableNumber(fiscal, 'trailingRevenue', 'w4.fiscal');
    const arrears = expectRecord(fiscal['arrears'], 'w4.fiscal.arrears');
    expectNumber(arrears, 'count', 'w4.fiscal.arrears', { integer: true, minimum: 0 });
    expectNumber(arrears, 'amount', 'w4.fiscal.arrears', { minimum: 0 });
    expectArray(fiscal, 'districtBudgets', 'w4.fiscal', (row, path) => {
      const budget = expectRecord(row, path);
      expectString(budget, 'districtId', path, { nonEmpty: true });
      expectNumber(budget, 'amount', path);
      return budget;
    });
  }
  if (record['brainCost'] !== undefined) {
    const brain = expectRecord(record['brainCost'], 'w4.brainCost');
    expectStringArray(brain, 'routingIds', 'w4.brainCost', { nonEmpty: true });
    expectArray(brain, 'byTier', 'w4.brainCost', (row, path) => {
      const tier = expectRecord(row, path);
      const name = expectString(tier, 'tier', path, { nonEmpty: true });
      if (name !== 'A' && name !== 'B' && name !== 'C')
        throw new Error(`invalid-contract:${path}.tier:expected-A-B-or-C`);
      for (const key of ['residents', 'wakes', 'promptTokens', 'completionTokens'] as const)
        expectNumber(tier, key, path, { integer: true, minimum: 0 });
      return tier;
    });
    for (const key of [
      'promotions',
      'upgrades',
      'downgrades',
      'significantEvents',
      'scannedThrough',
    ] as const)
      expectNumber(brain, key, 'w4.brainCost', { integer: true, minimum: 0 });
    if (brain['byReason'] !== undefined)
      expectArray(brain, 'byReason', 'w4.brainCost', (row, path) => {
        const entry = expectRecord(row, path);
        expectString(entry, 'reason', path, { nonEmpty: true });
        for (const key of ['wakes', 'promptTokens'] as const)
          expectNumber(entry, key, path, { integer: true, minimum: 0 });
        return entry;
      });
    if (brain['replyWakes'] !== undefined) {
      const reply = expectRecord(brain['replyWakes'], 'w4.brainCost.replyWakes');
      expectNumber(reply, 'wakes', 'w4.brainCost.replyWakes', { integer: true, minimum: 0 });
      expectNumber(reply, 'meanPromptTokens', 'w4.brainCost.replyWakes', { minimum: 0 });
    }
  }
  return checked<SocietyW4Layer>(record);
}
