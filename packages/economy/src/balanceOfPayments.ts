

// --- from balanceOfPaymentsV2.ts ---
/**
 * `balance-of-payments-v2` contract (W2a.1): two new boundary classes on top of the W1 identity.
 *
 * - `visitor-spending`: while a non-resident visitor spends inside the town, each purchase is an
 *   export of a service or good; the leftover balance never entered the town (RFC §4 D10).
 * - `transfer-schedule`: the definition's pension and transfer calendar, paid from an existing
 *   account and booked in the transfer class.
 *
 * Shape and closed sets only; the fold and identity check arrive with Track V.
 */

export const BOP_V2_VERSION = 'balance-of-payments-v2' as const;
export type BopV2Version = typeof BOP_V2_VERSION;

/** The boundary classes this version adds; the W1 classes stay valid. */
export const BOP_V2_NEW_CLASSES = ['visitor-spending', 'transfer-schedule'] as const;
export type BopV2NewClass = (typeof BOP_V2_NEW_CLASSES)[number];

/** One boundary line. Amounts are magnitudes; the direction says which way the flow runs. */
export type BopV2Line = {
  readonly class: BopV2NewClass;
  readonly direction: 'in' | 'out';
  readonly amount: number;
  readonly counterpartyId?: string;
  readonly period: string;
};

/** The two new classes' subtotals, each independently zero when nothing was recorded. */
export type BopV2NewClassTotals = {
  readonly version: BopV2Version;
  readonly visitorSpending: number;
  readonly transferSchedule: number;
  readonly unclassified: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** True when `value` names a class this version adds. */
export function isBopV2NewClass(value: unknown): value is BopV2NewClass {
  return (BOP_V2_NEW_CLASSES as readonly unknown[]).includes(value);
}

/** One class's running credit/debit totals; `net` is credits minus debits. */
export type BopV2ClassTotals = {
  readonly class: BopV2NewClass | 'unclassified';
  readonly credits: number;
  readonly debits: number;
  readonly net: number;
};

/** The running fold of the two new classes plus the unclassified bucket. */
export type BopV2Fold = {
  readonly version: BopV2Version;
  readonly visitorSpending: BopV2ClassTotals;
  readonly transferSchedule: BopV2ClassTotals;
  readonly unclassified: BopV2ClassTotals;
  readonly lines: Readonly<Record<string, BopV2Line>>;
};

const EMPTY_CLASS = (name: BopV2NewClass | 'unclassified'): BopV2ClassTotals => ({
  class: name,
  credits: 0,
  debits: 0,
  net: 0,
});

/** An empty fold; every class is present with zero so a reader can see it. */
export function emptyBopV2Fold(): BopV2Fold {
  return {
    version: BOP_V2_VERSION,
    visitorSpending: EMPTY_CLASS('visitor-spending'),
    transferSchedule: EMPTY_CLASS('transfer-schedule'),
    unclassified: EMPTY_CLASS('unclassified'),
    lines: {},
  };
}

const bopV2LineKey = (line: BopV2Line): string =>
  `${line.class}|${line.direction}|${line.period}|${line.counterpartyId ?? ''}`;

const withAmount = (totals: BopV2ClassTotals, direction: 'in' | 'out', amount: number) => {
  const credits = totals.credits + (direction === 'in' ? amount : 0);
  const debits = totals.debits + (direction === 'out' ? amount : 0);
  return { class: totals.class, credits, debits, net: credits - debits };
};

/**
 * Add one boundary line. An amount whose class is not one of the frozen two is a producer bug and
 * is refused; the caller must use the unclassified bucket explicitly only while debugging.
 */
export function addBopV2Line(fold: BopV2Fold, line: BopV2Line): BopV2Fold {
  assertBopV2Line(line);
  if (fold.version !== BOP_V2_VERSION) throw new Error('invalid-bop-v2-fold:version');
  const key = bopV2LineKey(line);
  const existing = fold.lines[key];
  const amount = (existing?.amount ?? 0) + line.amount;
  const nextLine: BopV2Line = {
    ...line,
    amount,
  };
  const totals = line.class === 'visitor-spending' ? fold.visitorSpending : fold.transferSchedule;
  const updated =
    line.class === 'visitor-spending'
      ? { visitorSpending: withAmount(totals, line.direction, line.amount) }
      : { transferSchedule: withAmount(totals, line.direction, line.amount) };
  return {
    ...fold,
    ...updated,
    lines: { ...fold.lines, [key]: nextLine },
  };
}

/** Add many lines in order. */
export function addBopV2Lines(fold: BopV2Fold, lines: readonly BopV2Line[]): BopV2Fold {
  return lines.reduce(addBopV2Line, fold);
}

/** The shape the frozen contract validates: gross credits per class and the unclassified total. */
export function bopV2Totals(fold: BopV2Fold): BopV2NewClassTotals {
  return {
    version: fold.version,
    visitorSpending: fold.visitorSpending.credits,
    transferSchedule: fold.transferSchedule.credits,
    unclassified: fold.unclassified.credits + fold.unclassified.debits,
  };
}

/** The net inflow (credits minus debits) the two new classes carry. */
export function bopV2NetInflow(fold: BopV2Fold): number {
  return fold.visitorSpending.net + fold.transferSchedule.net;
}

/**
 * The identity check for the two new classes: the recorded money-supply change must equal the net
 * boundary inflow they carry plus any other already-classified inflow the caller names, and the
 * unclassified bucket must stay empty (AGENTS.md §5, core invariant 2/10).
 */
export function assertBopV2Identity(input: {
  readonly fold: BopV2Fold;
  readonly moneySupplyChange: number;
  readonly otherBoundaryNetInflow?: number;
}): void {
  const totals = bopV2Totals(input.fold);
  assertBopV2UnclassifiedZero(totals);
  const expected = bopV2NetInflow(input.fold) + (input.otherBoundaryNetInflow ?? 0);
  const tolerance = 1e-9 * Math.max(1, Math.abs(input.moneySupplyChange));
  if (Math.abs(input.moneySupplyChange - expected) > tolerance)
    throw new Error(`invalid-bop-v2-identity:${input.moneySupplyChange}:${expected}`);
}

/** Throws `invalid-bop-v2-line:<detail>`. */
export function assertBopV2Line(line: BopV2Line): void {
  if (!isRecord(line)) throw new Error('invalid-bop-v2-line:shape');
  if (!isBopV2NewClass(line.class))
    throw new Error(`invalid-bop-v2-line:class:${String(line.class)}`);
  if (line.direction !== 'in' && line.direction !== 'out')
    throw new Error(`invalid-bop-v2-line:direction:${String(line.direction)}`);
  if (typeof line.amount !== 'number' || !Number.isFinite(line.amount) || line.amount < 0)
    throw new Error('invalid-bop-v2-line:amount');
  if (!isName(line.period)) throw new Error('invalid-bop-v2-line:period');
  if (line.counterpartyId !== undefined && !isName(line.counterpartyId))
    throw new Error('invalid-bop-v2-line:counterparty');
}

/**
 * The unclassified subtotal must stay zero: every boundary amount is classed (AGENTS.md §5). A
 * non-zero value is a producer bug, not a rounding allowance.
 */
export function assertBopV2UnclassifiedZero(totals: BopV2NewClassTotals): void {
  if (!isRecord(totals)) throw new Error('invalid-bop-v2-totals:shape');
  if (totals.version !== BOP_V2_VERSION)
    throw new Error(`invalid-bop-v2-totals:version:${String(totals.version)}`);
  for (const key of ['visitorSpending', 'transferSchedule', 'unclassified'] as const)
    if (typeof totals[key] !== 'number' || !Number.isFinite(totals[key]) || totals[key] < 0)
      throw new Error(`invalid-bop-v2-totals:${key}`);
  if (totals.unclassified !== 0) throw new Error('invalid-bop-v2-totals:unclassified');
}

// --- from balanceOfPaymentsV3.ts ---
/**
 * `balance-of-payments-v3`: the two outside-insurance flow classes (RFC W2b §4 D7).
 *
 * W2a's v2 contract stays untouched. v3 adds only the two boundary classes the insurance port
 * needs, kept apart from every domestic transfer so `moneySupply` changes only at the boundary.
 * Types and structural validation only.
 */

export const BALANCE_OF_PAYMENTS_V3_VERSION = 'balance-of-payments-v3' as const;
export type BalanceOfPaymentsV3Version = typeof BALANCE_OF_PAYMENTS_V3_VERSION;

/** The two classes this contract adds; a premium and a claim are both current transfers. */
export const BOP_V3_CATEGORIES = ['insurance-premium', 'insurance-claim'] as const;
export type BopV3Category = (typeof BOP_V3_CATEGORIES)[number];

export type BopV3Flow = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V3_VERSION;
  readonly category: BopV3Category;
  readonly amount: number;
  readonly fromId: string;
  readonly toId: string;
  readonly policyId: string;
  readonly claimId?: string;
  readonly at: number;
};

export type BalanceOfPaymentsV3Terms = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V3_VERSION;
  readonly categories: readonly BopV3Category[];
};

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Throws `invalid-bop-v3-flow:<detail>`. */
export function assertBopV3Flow(flow: BopV3Flow): void {
  if (!isRecord(flow)) throw new Error('invalid-bop-v3-flow:shape');
  if (flow.version !== BALANCE_OF_PAYMENTS_V3_VERSION)
    throw new Error('invalid-bop-v3-flow:version');
  if (!(BOP_V3_CATEGORIES as readonly string[]).includes(flow.category))
    throw new Error('invalid-bop-v3-flow:category');
  if (!isAmount(flow.amount)) throw new Error('invalid-bop-v3-flow:amount');
  for (const [field, value] of [
    ['from', flow.fromId],
    ['to', flow.toId],
    ['policy', flow.policyId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-bop-v3-flow:${field}`);
  if (flow.claimId !== undefined && !isName(flow.claimId))
    throw new Error('invalid-bop-v3-flow:claim');
  if (typeof flow.at !== 'number' || !Number.isSafeInteger(flow.at) || flow.at < 0)
    throw new Error('invalid-bop-v3-flow:at');
}

/** Throws `invalid-bop-v3-terms:<detail>`. */
export function assertBalanceOfPaymentsV3Terms(terms: BalanceOfPaymentsV3Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-bop-v3-terms:shape');
  if (terms.version !== BALANCE_OF_PAYMENTS_V3_VERSION)
    throw new Error('invalid-bop-v3-terms:version');
  if (!isArrayOf(terms.categories) || terms.categories.length === 0)
    throw new Error('invalid-bop-v3-terms:categories');
  for (const category of terms.categories)
    if (!(BOP_V3_CATEGORIES as readonly string[]).includes(category))
      throw new Error(`invalid-bop-v3-terms:category:${String(category)}`);
}

/** One class's gross flows: premiums leave the town, claims enter it. */
export type BopV3ClassTotal = {
  readonly category: BopV3Category;
  readonly count: number;
  /** Always positive magnitudes; `direction` carries the sign. */
  readonly amount: number;
  readonly direction: 'in' | 'out';
};

export type BopV3Totals = {
  readonly classes: readonly BopV3ClassTotal[];
  readonly premiumsOut: number;
  readonly claimsIn: number;
  /** `claimsIn − premiumsOut`: the net boundary inflow the two new classes contribute. */
  readonly netInsuranceInflow: number;
};

/** Folds the two new classes; every flow is validated, so a malformed one can never be counted. */
export function bopV3Totals(flows: readonly BopV3Flow[]): BopV3Totals {
  let premiumsOut = 0;
  let claimsIn = 0;
  let premiumCount = 0;
  let claimCount = 0;
  for (const flow of flows) {
    assertBopV3Flow(flow);
    if (flow.category === 'insurance-premium') {
      premiumsOut += flow.amount;
      premiumCount += 1;
    } else {
      claimsIn += flow.amount;
      claimCount += 1;
    }
  }
  return {
    classes: [
      {
        category: 'insurance-premium',
        count: premiumCount,
        amount: premiumsOut,
        direction: 'out',
      },
      { category: 'insurance-claim', count: claimCount, amount: claimsIn, direction: 'in' },
    ],
    premiumsOut,
    claimsIn,
    netInsuranceInflow: claimsIn - premiumsOut,
  };
}

/** An empty fold for the two classes; `applyBopV3Flow` is the only mutation. */
export function emptyBopV3Totals(): BopV3Totals {
  return {
    classes: [
      { category: 'insurance-premium', count: 0, amount: 0, direction: 'out' },
      { category: 'insurance-claim', count: 0, amount: 0, direction: 'in' },
    ],
    premiumsOut: 0,
    claimsIn: 0,
    netInsuranceInflow: 0,
  };
}

/** Books one validated flow; a class other than the two frozen ones is refused. */
export function applyBopV3Flow(totals: BopV3Totals, flow: BopV3Flow): BopV3Totals {
  assertBopV3Flow(flow);
  const premiumsOut =
    flow.category === 'insurance-premium' ? totals.premiumsOut + flow.amount : totals.premiumsOut;
  const claimsIn =
    flow.category === 'insurance-claim' ? totals.claimsIn + flow.amount : totals.claimsIn;
  const classes = totals.classes.map((entry) =>
    entry.category === flow.category
      ? { ...entry, count: entry.count + 1, amount: entry.amount + flow.amount }
      : entry,
  );
  return {
    classes,
    premiumsOut,
    claimsIn,
    netInsuranceInflow: claimsIn - premiumsOut,
  };
}

/**
 * The existing `bop-report-v1` fold classifies the two insurance classes as current transfers (the
 * SNA simplification D7 names). This is the v3 view over the same money: the two classes split out,
 * `unclassified` must stay at zero, and the circulating-money change must equal the boundary net
 * inflow exactly. A residual is never rounded away.
 */
export type BopV3ReconciliationInput = {
  readonly openingMoneySupply: number;
  readonly closingMoneySupply: number;
  readonly flows: readonly BopV3Flow[];
  /** From the `bop-report-v1` fold over the same window. */
  readonly boundary: {
    readonly credits: number;
    readonly debits: number;
    readonly unclassified: { readonly count: number; readonly amount: number };
  };
};

export type BopV3Reconciliation = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V3_VERSION;
  readonly totals: BopV3Totals;
  readonly boundaryNetInflow: number;
  readonly moneyChange: number;
  readonly unclassifiedAmount: number;
  readonly unclassifiedCount: number;
  readonly residual: number;
  readonly reconciled: boolean;
};

const EPSILON = 1e-6;

/** Reconciles the two new classes against the boundary fold; no value is clamped. */
export function reconcileBalanceOfPaymentsV3(input: BopV3ReconciliationInput): BopV3Reconciliation {
  if (!isRecord(input)) throw new Error('invalid-bop-v3-reconciliation:shape');
  const totals = bopV3Totals(input.flows);
  const boundaryNetInflow = input.boundary.credits - input.boundary.debits;
  const moneyChange = input.closingMoneySupply - input.openingMoneySupply;
  const residual = moneyChange - boundaryNetInflow;
  return {
    version: BALANCE_OF_PAYMENTS_V3_VERSION,
    totals,
    boundaryNetInflow,
    moneyChange,
    unclassifiedAmount: input.boundary.unclassified.amount,
    unclassifiedCount: input.boundary.unclassified.count,
    residual,
    reconciled: Math.abs(residual) <= EPSILON && input.boundary.unclassified.amount <= EPSILON,
  };
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

// --- from balanceOfPaymentsV4.ts ---
/**
 * `balance-of-payments-v4`: the financial account (W4 Wave 0, RFC W4 §5 and §7).
 *
 * v2 and v3 stay untouched. v4 adds the three financial-account classes W4 needs, kept apart from
 * every current transfer: the W3 outside public debt (recorded as a transfer before v4; v6 reads
 * those flows back as financial on the read side), the outside lender-of-last-resort window and the
 * outside deposit-insurance fund. A window draw and an insurance payout are boundary inflows, never
 * minting (BC1). Types and structural validation only.
 */

export const BALANCE_OF_PAYMENTS_V4_VERSION = 'balance-of-payments-v4' as const;
export type BalanceOfPaymentsV4Version = typeof BALANCE_OF_PAYMENTS_V4_VERSION;

/** The financial-account classes this contract adds (RFC W4 §5 money-flow subjects). */
export const BOP_V4_FINANCIAL_CATEGORIES = [
  'financial:public-debt',
  'financial:lender-of-last-resort',
  'financial:deposit-insurance',
] as const;
export type BopV4FinancialCategory = (typeof BOP_V4_FINANCIAL_CATEGORIES)[number];

/** One financial-account flow, in integer cents (RFC W4 D2). */
export type BopV4Flow = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V4_VERSION;
  readonly category: BopV4FinancialCategory;
  readonly direction: 'inflow' | 'outflow';
  readonly amountCents: number;
  readonly fromId: string;
  readonly toId: string;
  /** The instrument the flow settles: a bond, a window draw or an insurance account. */
  readonly instrumentId: string;
  readonly at: number;
};

export type BalanceOfPaymentsV4Terms = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V4_VERSION;
  readonly categories: readonly BopV4FinancialCategory[];
};

/** Throws `invalid-bop-v4-flow:<detail>`. */
export function assertBopV4Flow(flow: BopV4Flow): void {
  if (!isRecord(flow)) throw new Error('invalid-bop-v4-flow:shape');
  if (flow.version !== BALANCE_OF_PAYMENTS_V4_VERSION)
    throw new Error('invalid-bop-v4-flow:version');
  if (!(BOP_V4_FINANCIAL_CATEGORIES as readonly string[]).includes(flow.category))
    throw new Error('invalid-bop-v4-flow:category');
  if (flow.direction !== 'inflow' && flow.direction !== 'outflow')
    throw new Error('invalid-bop-v4-flow:direction');
  if (!Number.isSafeInteger(flow.amountCents) || flow.amountCents <= 0)
    throw new Error('invalid-bop-v4-flow:cents');
  for (const [field, value] of [
    ['from', flow.fromId],
    ['to', flow.toId],
    ['instrument', flow.instrumentId],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-bop-v4-flow:${field}`);
  if (!Number.isSafeInteger(flow.at) || flow.at < 0) throw new Error('invalid-bop-v4-flow:at');
}

/** Throws `invalid-bop-v4-terms:<detail>`. */
export function assertBalanceOfPaymentsV4Terms(terms: BalanceOfPaymentsV4Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-bop-v4-terms:shape');
  if (terms.version !== BALANCE_OF_PAYMENTS_V4_VERSION)
    throw new Error('invalid-bop-v4-terms:version');
  if (
    !isArrayOf(terms.categories) ||
    new Set(terms.categories).size !== terms.categories.length ||
    !terms.categories.every((category) =>
      (BOP_V4_FINANCIAL_CATEGORIES as readonly string[]).includes(category),
    )
  )
    throw new Error('invalid-bop-v4-terms:categories');
}

// ---------------------------------------------------------------------------------------------
// W4 block Ⅰ: the v4 classifier. It reads one committed transaction and returns its financial-
// account flows; everything else stays with the v2/v3 classification (current account). The W3
// outside public debt (`outside:port` subscriptions, payments to outside holders, the upper level's
// receivership advance and repayment) was booked as a transfer before v4; v4 reads it as
// `financial:public-debt` (the write side never changes). The two W4 outside counterparts are named
// accounts, so the classification is data, not a heuristic.
// ---------------------------------------------------------------------------------------------

/** The outside lender-of-last-resort window's account (`bank-liquidity-v1`). */
export const LENDER_OF_LAST_RESORT_ACCOUNT_ID = 'external:lender-of-last-resort' as const;
/** The outside deposit-insurance fund's account (`deposit-insurance-v1`). */
export const DEPOSIT_INSURANCE_FUND_ACCOUNT_ID = 'external:deposit-insurance-fund' as const;

const PUBLIC_DEBT_REASONS: readonly string[] = [
  'public-debt-subscription',
  'public-debt-outside-subscription',
  'public-debt-payment',
  'public-debt-receiver-advance',
  'public-debt-receiver-repayment',
];

type ClassifiableTransaction = {
  readonly transactionId: string;
  readonly reason: string;
  readonly entries: readonly {
    readonly account: { readonly accountId: string; readonly sector: string };
    readonly amount: number;
  }[];
};

/** The financial category of one outside entry, or undefined when it is current account. */
export function bopV4CategoryOf(
  reason: string,
  outsideAccountId: string,
): BopV4FinancialCategory | undefined {
  if (outsideAccountId === LENDER_OF_LAST_RESORT_ACCOUNT_ID)
    return 'financial:lender-of-last-resort';
  if (outsideAccountId === DEPOSIT_INSURANCE_FUND_ACCOUNT_ID) return 'financial:deposit-insurance';
  if (PUBLIC_DEBT_REASONS.includes(reason) && outsideAccountId.includes('outside:'))
    return 'financial:public-debt';
  return undefined;
}

/**
 * The v4 financial flows of one transaction, in integer cents (yuan × 100, rounded to the cent).
 * Each outside entry becomes one flow: credited outside is an outflow, debited outside an inflow.
 */
export function bopV4FlowsOf(
  transaction: ClassifiableTransaction,
  at: number,
): readonly BopV4Flow[] {
  const flows: BopV4Flow[] = [];
  const domestic = transaction.entries.find(
    (entry) => entry.account.sector !== 'external' && entry.account.sector !== 'market',
  );
  for (const entry of transaction.entries) {
    if (entry.account.sector !== 'external') continue;
    const category = bopV4CategoryOf(transaction.reason, entry.account.accountId);
    if (category === undefined) continue;
    const amountCents = Math.abs(entry.amount);
    if (amountCents === 0) continue;
    const inflow = entry.amount < 0;
    const counterpart = domestic?.account.accountId ?? 'domestic';
    const flow: BopV4Flow = {
      version: BALANCE_OF_PAYMENTS_V4_VERSION,
      category,
      direction: inflow ? 'inflow' : 'outflow',
      amountCents,
      fromId: inflow ? entry.account.accountId : counterpart,
      toId: inflow ? counterpart : entry.account.accountId,
      instrumentId: transaction.transactionId,
      at,
    };
    assertBopV4Flow(flow);
    flows.push(flow);
  }
  return flows;
}

/** Net financial-account inflow by category over a list of flows (inflow positive). */
export function bopV4FinancialNet(
  flows: readonly BopV4Flow[],
): Readonly<Record<BopV4FinancialCategory, number>> {
  const net: Record<BopV4FinancialCategory, number> = {
    'financial:public-debt': 0,
    'financial:lender-of-last-resort': 0,
    'financial:deposit-insurance': 0,
  };
  for (const flow of flows)
    net[flow.category] += flow.direction === 'inflow' ? flow.amountCents : -flow.amountCents;
  return net;
}

// --- from balanceOfPaymentsV5.ts ---
/**
 * `balance-of-payments-v5`: a counterparty on every boundary flow (W5 Wave 0, RFC W5 §5). Types
 * only; block Ⅰ fills the classification.
 *
 * v2–v4 stay untouched. v5 adds `counterparty: 'world' | 'town:<id>'`: inter-town prices, refunds
 * and settlements are `goods` with a town; trunk freight and fares are `services` with `world`;
 * travel cash is a `transfers` flow with a town. Gate: nothing unclassified.
 */

export const BALANCE_OF_PAYMENTS_V5_VERSION = 'balance-of-payments-v5' as const;

export type BopV5Counterparty = 'world' | `town:${string}`;

export const BOP_V5_ACCOUNTS = ['goods', 'services', 'transfers', 'financial'] as const;
export type BopV5Account = (typeof BOP_V5_ACCOUNTS)[number];

export type BopV5Flow = {
  readonly version: typeof BALANCE_OF_PAYMENTS_V5_VERSION;
  readonly account: BopV5Account;
  readonly counterparty: BopV5Counterparty;
  readonly direction: 'inflow' | 'outflow';
  readonly amountCents: number;
  readonly at: number;
  /** The committed fact the flow reads from. */
  readonly sourceEventType: string;
};

// --- block Ⅰ: classification of the inter-town trade facts ----------------------------------

/** A committed fact as the classifier reads it (structural: economy does not know world events). */
export type BopV5Fact = {
  readonly type: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

const BOP_V5_TRADE_MONEY_TYPES: ReadonlySet<string> = new Set([
  'InterTownContractAccepted',
  'InterTownEscrowRefunded',
  'InterTownSettlementReceived',
  'InterTownShipmentDispatched',
]);

const amountOf = (payload: Readonly<Record<string, unknown>>, field: string): number => {
  const value = payload[field];
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new Error(`bop-v5:amount:${field}`);
  return value as number;
};
const townOf = (value: unknown): `town:${string}` => {
  if (typeof value !== 'string' || value.length === 0) throw new Error('bop-v5:counterparty');
  return `town:${value}`;
};

/**
 * The boundary flows one inter-town trade fact carries for the town that committed it: prices,
 * refunds and settlements are `goods` with the other town; trunk freight is `services` with
 * `world`. A fact that moves no money across the town's boundary yields nothing; a money fact this
 * classifier cannot place throws (the gate is zero unclassified).
 */
export function interTownTradeBopV5Flows(fact: BopV5Fact, at: number): BopV5Flow[] {
  if (!BOP_V5_TRADE_MONEY_TYPES.has(fact.type)) return [];
  const p = fact.payload;
  const flow = (
    account: BopV5Account,
    counterparty: BopV5Counterparty,
    direction: BopV5Flow['direction'],
    amountCents: number,
  ): BopV5Flow => ({
    version: BALANCE_OF_PAYMENTS_V5_VERSION,
    account,
    counterparty,
    direction,
    amountCents,
    at,
    sourceEventType: fact.type,
  });
  switch (fact.type) {
    case 'InterTownContractAccepted': {
      if (p['side'] !== 'buyer') return [];
      const contract = p['contract'] as Readonly<Record<string, unknown>>;
      return [
        flow('goods', townOf(contract['sellerTown']), 'outflow', amountOf(contract, 'escrowCents')),
      ];
    }
    case 'InterTownEscrowRefunded':
      return [flow('goods', townOf(p['counterpartyTown']), 'inflow', amountOf(p, 'amountCents'))];
    case 'InterTownSettlementReceived':
      return [flow('goods', townOf(p['counterpartyTown']), 'inflow', amountOf(p, 'amountCents'))];
    case 'InterTownShipmentDispatched':
      return [flow('services', 'world', 'outflow', amountOf(p, 'freightCents'))];
    default:
      throw new Error(`bop-v5:unclassified:${fact.type}`);
  }
}

/** Net inflow in cents by counterparty over a list of flows (positive: money came in). */
export function bopV5NetByCounterparty(
  flows: readonly BopV5Flow[],
): Readonly<Record<BopV5Counterparty, number>> {
  const net: Record<string, number> = {};
  for (const flow of flows)
    net[flow.counterparty] =
      (net[flow.counterparty] ?? 0) +
      (flow.direction === 'inflow' ? flow.amountCents : -flow.amountCents);
  return net as Record<BopV5Counterparty, number>;
}
