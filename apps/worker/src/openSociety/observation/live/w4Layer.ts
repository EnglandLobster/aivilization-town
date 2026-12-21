/**
 * The W4 panels of the observation document (RFC W4 §5; `society-observation-v1` `w4`).
 *
 * Three sources, three panels, never one table:
 * - `money` from committed state (M0 and the bank vault accounts) and the committed v6 `bank-sheet`
 *   facts (deposits and ratios, as the banks published them, lagged one month);
 * - `fiscal` from committed v6 `tax`, `fiscal-revenue` and `district-office` facts;
 * - `brainCost` from the `brain-ledger-v2` operator ledger (a provider injects it).
 *
 * A figure the sources do not support is `null`; a panel whose mechanism the town did not enable
 * is absent, and a town without W4 keys gets no `w4` at all (its document bytes do not change).
 */
import type {
  ObservationFactV6,
  ObservationW4Fact,
  SocietyW4BankRow,
  SocietyW4BrainCostPanel,
  SocietyW4FiscalPanel,
  SocietyW4Layer,
  SocietyW4MoneyPanel,
} from '@aivilization/observability';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';
import { enabledW4FeaturesOf } from '../../manifestFeatures';

const BANKING_KEYS = new Set([
  'local-commercial-bank-v1',
  'bank-liquidity-v1',
  'deposit-insurance-v1',
  'bank-resolution-v1',
]);
const FISCAL_KEYS = new Set(['tax-collection-v1', 'district-administration-v1']);

/** World money (cents, `money-cents-v1`); the web shows it in yuan. */
const cents = (value: number | undefined): number | null =>
  value === undefined ? null : Math.round(value);
const round = (value: number, digits = 6) => Math.round(value * 10 ** digits) / 10 ** digits;
const isW4 = (fact: ObservationFactV6): fact is ObservationW4Fact =>
  typeof (fact as { kind?: unknown }).kind === 'string' &&
  [
    'bank-sheet',
    'bank-liquidity',
    'deposit-insurance',
    'tax',
    'fiscal-revenue',
    'district-office',
  ].includes((fact as { kind: string }).kind);

export function buildW4MoneyPanel(input: {
  readonly state: OpenSocietyState;
  readonly facts: readonly ObservationFactV6[];
  readonly currency: string;
  /** The bank sector's balance (all vault accounts), from the composition payload. */
  readonly reserves: number;
}): SocietyW4MoneyPanel {
  const sheets = new Map<string, ObservationW4Fact>();
  for (const fact of input.facts)
    if (isW4(fact) && fact.kind === 'bank-sheet' && fact.bankId !== undefined && fact.sheet)
      sheets.set(fact.bankId, fact);
  const banks: SocietyW4BankRow[] = [...sheets.entries()]
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([bankId, fact]) => {
      const sheet = fact.sheet!;
      const deposits =
        sheet.demandDepositsCents === undefined || sheet.termDepositsCents === undefined
          ? undefined
          : sheet.demandDepositsCents + sheet.termDepositsCents;
      return {
        bankId,
        reserves: cents(sheet.reservesCents),
        demandDeposits: cents(sheet.demandDepositsCents),
        termDeposits: cents(sheet.termDepositsCents),
        reserveRatio:
          sheet.reservesCents === undefined || deposits === undefined || deposits === 0
            ? null
            : round(sheet.reservesCents / deposits),
        capitalRatio:
          sheet.equityCents === undefined ||
          sheet.riskWeightedAssetsCents === undefined ||
          sheet.riskWeightedAssetsCents === 0
            ? null
            : round(sheet.equityCents / sheet.riskWeightedAssetsCents),
        windowBalance: cents(sheet.windowBalanceCents),
        insuredDeposits: cents(sheet.insuredDepositsCents),
        ...(fact.period === undefined ? {} : { sheetPeriod: fact.period }),
      };
    });
  const m0 = input.state.world.moneySupply;
  const c = m0 - input.reserves;
  const demand = banks.every((bank) => bank.demandDeposits !== null) && banks.length > 0;
  const term = banks.every((bank) => bank.termDeposits !== null) && banks.length > 0;
  const m1 = demand ? c + banks.reduce((sum, bank) => sum + (bank.demandDeposits ?? 0), 0) : null;
  const m2 =
    m1 !== null && term
      ? m1 + banks.reduce((sum, bank) => sum + (bank.termDeposits ?? 0), 0)
      : null;
  return {
    currency: input.currency,
    m0: round(m0),
    reserves: round(input.reserves),
    currencyInCirculation: round(c),
    m1: m1 === null ? null : round(m1),
    m2: m2 === null ? null : round(m2),
    multiplier: m2 === null || m0 === 0 ? null : round(m2 / m0),
    banks,
  };
}

export function buildW4FiscalPanel(input: {
  readonly facts: readonly ObservationFactV6[];
  readonly currency: string;
}): SocietyW4FiscalPanel {
  const months = new Map<string, Map<string, number>>();
  let trailing: number | null = null;
  let arrearsCount = 0;
  let arrearsAmount = 0;
  const budgets = new Map<string, number>();
  for (const fact of input.facts) {
    if (!isW4(fact)) continue;
    const amount = fact.amount ?? fact.amountCents ?? 0;
    // A withheld tax is collected revenue as much as a paid one (block Ⅱ's `TaxPaid` collections).
    if (
      fact.kind === 'tax' &&
      (fact.change === 'paid' || fact.change === 'withheld') &&
      fact.period !== undefined
    ) {
      const month = months.get(fact.period) ?? new Map<string, number>();
      const base = fact.base ?? 'unspecified';
      month.set(base, (month.get(base) ?? 0) + amount);
      months.set(fact.period, month);
    } else if (fact.kind === 'tax' && fact.change === 'arrears') {
      arrearsCount++;
      arrearsAmount += amount;
    } else if (fact.kind === 'fiscal-revenue') trailing = amount;
    else if (
      fact.kind === 'district-office' &&
      fact.districtId !== undefined &&
      (fact.change === 'appropriated' || fact.change === 'budget')
    )
      budgets.set(fact.districtId, (budgets.get(fact.districtId) ?? 0) + amount);
  }
  return {
    currency: input.currency,
    months: [...months.entries()]
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
      .map(([period, bases]) => ({
        period,
        total: round([...bases.values()].reduce((sum, value) => sum + value, 0)),
        byBase: [...bases.entries()]
          .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
          .map(([base, value]) => ({ base, amount: round(value) })),
      })),
    trailingRevenue: trailing === null ? null : round(trailing),
    arrears: { count: arrearsCount, amount: round(arrearsAmount) },
    districtBudgets: [...budgets.entries()]
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
      .map(([districtId, value]) => ({ districtId, amount: round(value) })),
  };
}

/**
 * The document's `w4` field, or undefined for a town without W4 keys and without a brain-cost
 * panel (so older documents keep their bytes).
 */
export function buildW4Layer(input: {
  readonly manifest: OpenSocietyManifest;
  readonly state: OpenSocietyState;
  readonly facts: () => readonly ObservationFactV6[];
  readonly currency: string;
  readonly reserves: number;
  readonly brainCost?: SocietyW4BrainCostPanel;
}): SocietyW4Layer | undefined {
  const keys = new Set<string>(enabledW4FeaturesOf(input.manifest));
  const money = [...BANKING_KEYS].some((key) => keys.has(key));
  const fiscal = [...FISCAL_KEYS].some((key) => keys.has(key));
  if (!money && !fiscal && input.brainCost === undefined) return undefined;
  const facts = money || fiscal ? input.facts() : [];
  return {
    ...(money
      ? {
          money: buildW4MoneyPanel({
            state: input.state,
            facts,
            currency: input.currency,
            reserves: input.reserves,
          }),
        }
      : {}),
    ...(fiscal ? { fiscal: buildW4FiscalPanel({ facts, currency: input.currency }) } : {}),
    ...(input.brainCost === undefined ? {} : { brainCost: input.brainCost }),
  };
}

/** The brain-cost panel from `brain-ledger-v2` lines (operations metadata, never world facts). */
export function brainCostPanelOfLines(
  lines: readonly {
    readonly kind?: string;
    readonly residentId?: string;
    readonly from?: string | null;
    readonly to?: string;
    readonly basis?: string;
    readonly tier?: string;
    readonly routingId?: string;
    readonly promptTokens?: number;
    readonly completionTokens?: number;
    readonly revision?: number;
    readonly reason?: string;
  }[],
  throughRevision = Infinity,
): SocietyW4BrainCostPanel {
  const reasons = new Map<string, { wakes: number; promptTokens: number }>();
  const rank: Record<string, number> = { C: 0, B: 1, A: 2 };
  const last = new Map<string, string>();
  const rows = new Map<string, { wakes: number; promptTokens: number; completionTokens: number }>();
  for (const tier of ['A', 'B', 'C'])
    rows.set(tier, { wakes: 0, promptTokens: 0, completionTokens: 0 });
  const routing = new Set<string>();
  let promotions = 0;
  let upgrades = 0;
  let downgrades = 0;
  let significant = 0;
  let scanned = 0;
  for (const line of lines) {
    if ((line.revision ?? 0) > throughRevision) continue;
    const kind = line.kind ?? 'tier';
    if (kind === 'tier' && line.basis !== 'routing' && line.residentId && line.to) {
      last.set(line.residentId, line.to);
      if (line.from) {
        if ((rank[line.to] ?? 0) > (rank[line.from] ?? 0)) upgrades++;
        else if ((rank[line.to] ?? 0) < (rank[line.from] ?? 0)) downgrades++;
      }
    } else if (kind === 'wake' && line.tier) {
      const row = rows.get(line.tier);
      if (row) {
        row.wakes++;
        row.promptTokens += line.promptTokens ?? 0;
        row.completionTokens += line.completionTokens ?? 0;
      }
      if (line.routingId) routing.add(line.routingId);
      if (line.reason) {
        const entry = reasons.get(line.reason) ?? { wakes: 0, promptTokens: 0 };
        entry.wakes++;
        entry.promptTokens += line.promptTokens ?? 0;
        reasons.set(line.reason, entry);
      }
    } else if (kind === 'promotion') promotions++;
    else if (kind === 'significant') significant++;
    else if (kind === 'head') scanned = Math.max(scanned, line.revision ?? 0);
  }
  const residents: Record<string, number> = { A: 0, B: 0, C: 0 };
  for (const tier of last.values()) residents[tier] = (residents[tier] ?? 0) + 1;
  return {
    routingIds: [...routing].sort(),
    byTier: (['A', 'B', 'C'] as const).map((tier) => ({
      tier,
      residents: residents[tier] ?? 0,
      ...rows.get(tier)!,
    })),
    promotions,
    upgrades,
    downgrades,
    significantEvents: significant,
    scannedThrough: Number.isFinite(throughRevision) ? Math.min(scanned, throughRevision) : scanned,
    // Only a ledger whose wake lines name their reason (resident-harness-v2) adds these.
    ...(reasons.size === 0
      ? {}
      : {
          byReason: [...reasons]
            .sort((a, b) => b[1].wakes - a[1].wakes || a[0].localeCompare(b[0], 'en'))
            .map(([reason, entry]) => ({ reason, ...entry })),
          replyWakes: {
            wakes: reasons.get('reply-wake')?.wakes ?? 0,
            meanPromptTokens:
              (reasons.get('reply-wake')?.wakes ?? 0) === 0
                ? 0
                : reasons.get('reply-wake')!.promptTokens / reasons.get('reply-wake')!.wakes,
          },
        }),
  };
}
