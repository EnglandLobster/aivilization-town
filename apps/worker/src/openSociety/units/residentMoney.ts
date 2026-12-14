/**
 * money-cents-v1 at the resident boundary: the world records every amount in whole cents, and a
 * resident reads and writes 元. This is the one place the two meet for every town (gen1 and gen2):
 *
 * - In: the money parameters of the typed tools (by name, at any depth, as the catalog declares
 *   them) are read in 元 — a number with at most two decimals or a text like "500元" — and handed
 *   to the capability in cents. A value that is not a readable amount stays as written, for the
 *   capability to refuse in its own words. The gen2 agreement and affordance tools read 元 with
 *   `human-units-v1` themselves and are left alone. A `feature.invoke` payload reads its money
 *   fields (`FEATURE_PAYLOAD_MONEY`) in 元 the same way; its `…Cents` fields stay cents.
 * - Out: `residentMoneyView` turns the world amounts in a tool result or context into 元 (a number
 *   in a gen1 town, `human-units-v1` text in a gen2 one).
 */
import { roundCents, yuanForDisplay } from '@aivilization/economy';
import { yuanText } from './humanUnits';

/** Typed-tool parameters that carry money, at any depth of the arguments. */
const MONEY_ARGUMENTS = new Set([
  'amount',
  'amountEach',
  'cap',
  'cashFloor',
  'currencyBudget',
  'dailySubsidyCap',
  'initialCapital',
  'maxCurrencyIn',
  'maxFare',
  'maxPrice',
  'maxSubsidy',
  'maxTotal',
  'maxUnitPrice',
  'minCurrencyOut',
  'minPrice',
  'minimumBalance',
  'minimumTreasuryReserve',
  'amountPerCadence',
  // Public action terms (set-courts, set-transit, set-logistics, set-tax, set-housing, …).
  'baseFee',
  'costPerDeparture',
  'currencyCost',
  'fare',
  'feePerHour',
  'feePerMinute',
  'feePerUnit',
  'filingFee',
  'landValueCoefficientPerHour',
  'maxOrderedPayment',
  'salaryPerDay',
  'upToAmount',
  'upkeepPerHour',
  'toClaimant',
  'unitPrice',
  'usePricePerHour',
  'wageOffer',
]);
/** Parameters whose every value is money (a wage per occupation). */
const MONEY_MAPS = new Set(['wagesPerHour', 'employeeWageOffers']);
const mapOf = (
  value: unknown,
  convert: (entry: number) => number | string | undefined,
): unknown => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      typeof entry === 'number' || typeof entry === 'string'
        ? (convert(entry as number) ?? entry)
        : entry,
    ]),
  );
};
/** Tool-specific money parameters (a price line a watch routine or habit triggers on). */
const MONEY_ARGUMENTS_BY_TOOL: Readonly<Record<string, readonly string[]>> = {
  'routines.set': ['value'],
  'routines.confirm': ['value'],
  'habits.set': ['value'],
};
/** Tools that read 元 themselves (`human-units-v1`) or carry money in their own payload. */
const OWN_UNITS = /^(agreements\.|obligations\.|cases\.|affordances\.|feature\.invoke$)/u;
/** The money fields of the `feature.invoke` operation payloads (as their catalogs declare them). */
const FEATURE_PAYLOAD_MONEY = new Set([
  'admittedAmount',
  'amount',
  'bid',
  'budget',
  'claimedAmount',
  'contribution',
  'deductible',
  'deposit',
  'fare',
  'farePerSegment',
  'fee',
  'feePerPeriod',
  'floorPrice',
  'franchiseFee',
  'monthlyRent',
  'offer',
  'premium',
  'price',
  'pricePerTrip',
  'principal',
  'rentPerPeriod',
  'replacementValue',
  'startingPrice',
  'unitPrice',
  'wagePerDay',
]);

const YUAN = /^\s*[¥￥]?\s*(-?\d+(?:\.\d+)?)\s*(?:元|块|yuan|CNY)?\s*$/iu;

/** Whether a terms path (`terms.filingFee`, `terms.wagesPerHour.farmer`) names an amount of money. */
export function isResidentMoneyPath(path: string): boolean {
  const segments = path.split(/[.[\]]+/u).filter((segment) => segment !== '');
  return (
    MONEY_ARGUMENTS.has(segments.at(-1) ?? '') ||
    segments.slice(0, -1).some((segment) => MONEY_MAPS.has(segment))
  );
}

/** Cents from a resident's 元 (a number or "500元"); undefined when it does not read as money. */
export function centsFromResident(value: unknown): number | undefined {
  const yuan =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(YUAN.exec(value)?.[1] ?? Number.NaN)
        : Number.NaN;
  if (!Number.isFinite(yuan)) return undefined;
  const cents = roundCents(yuan * 100);
  return Number.isSafeInteger(cents) ? cents : undefined;
}

/** A resident's tool arguments with every money parameter in cents. */
export function residentMoneyArguments(
  name: string,
  args: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (OWN_UNITS.test(name)) return args;
  const extra = new Set(MONEY_ARGUMENTS_BY_TOOL[name] ?? []);
  const walk = (value: unknown, top: boolean): unknown => {
    if (Array.isArray(value)) return value.map((entry) => walk(entry, false));
    if (value === null || typeof value !== 'object') return value;
    let out: Record<string, unknown> | undefined;
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const money = MONEY_ARGUMENTS.has(key) || (top && extra.has(key));
      const next = money
        ? (centsFromResident(entry) ?? entry)
        : MONEY_MAPS.has(key)
          ? mapOf(entry, (yuan) => centsFromResident(yuan))
          : walk(entry, false);
      if (next !== entry) (out ??= { ...(value as Record<string, unknown>) })[key] = next;
    }
    return out ?? value;
  };
  return walk(args, true) as Readonly<Record<string, unknown>>;
}

/** A `feature.invoke` payload a resident wrote (元) with every money field, at any depth, in cents. */
export function residentFeaturePayload(
  payload: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        FEATURE_PAYLOAD_MONEY.has(key) ? (centsFromResident(entry) ?? entry) : walk(entry),
      ]),
    );
  };
  return walk(payload) as Record<string, unknown>;
}

/**
 * The inverse of `residentMoneyArguments`: internal arguments (cents) as a resident would write
 * them (元). A body leg and the brain calling the same command must be the same call.
 */
export function residentWrittenArguments(
  name: string,
  args: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (OWN_UNITS.test(name)) return args;
  const extra = new Set(MONEY_ARGUMENTS_BY_TOOL[name] ?? []);
  const walk = (value: unknown, top: boolean): unknown => {
    if (Array.isArray(value)) return value.map((entry) => walk(entry, false));
    if (value === null || typeof value !== 'object') return value;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>))
      out[key] =
        (MONEY_ARGUMENTS.has(key) || (top && extra.has(key))) && typeof entry === 'number'
          ? yuanForDisplay(entry)
          : MONEY_MAPS.has(key)
            ? mapOf(entry, (cents) =>
                typeof cents === 'number' ? yuanForDisplay(cents) : undefined,
              )
            : walk(entry, false);
    return out;
  };
  return walk(args, true) as Readonly<Record<string, unknown>>;
}

/** 元 for a resident: a number in a gen1 town, `human-units-v1` text ("12.50 元") in a gen2 one. */
export type ResidentMoneyStyle =
  | { readonly kind: 'number' }
  | { readonly kind: 'text'; readonly currency: string };

export function residentMoney(cents: number, style: ResidentMoneyStyle): number | string {
  return style.kind === 'number' ? yuanForDisplay(cents) : yuanText(cents, style.currency);
}

/**
 * World amounts as residents read them, by key: each of these, when it holds a number in a tool
 * result or a context, is an amount of world money (cents) and is shown in 元. `…Cents` fields keep
 * their own reading (`human-units-v1` turns them into 元 in a gen2 town).
 */
const MONEY_RESULTS = new Set([
  ...MONEY_ARGUMENTS,
  ...FEATURE_PAYLOAD_MONEY,
  'accruedInterest',
  'admittedAmount',
  'anchor',
  'ask',
  'balance',
  'bankReserves',
  'baseFee',
  'baseWage',
  'bid',
  'budget',
  'budgetBalance',
  'cash',
  'cost',
  'costs',
  'cumulativeDividends',
  'cumulativePurchases',
  'cumulativeSales',
  'cumulativeWages',
  'currencyCost',
  'currencyReserve',
  'currentTierWage',
  'currentWage',
  'dailyCost',
  'debt',
  'deposit',
  'depositBalance',
  'directCurrencyCost',
  'earned',
  'educationAccount',
  'enterpriseCash',
  'fare',
  'farePerSegment',
  'fee',
  'feePerMinute',
  'feePerUnit',
  'floorPrice',
  'foregoneLaborIncome',
  'guardianBalance',
  'highestAllowed',
  'income',
  'initialPublicTuitionHeld',
  'inputCost',
  'inventoryValue',
  'lapsed',
  'legacyUnattributedAmount',
  'maxLoanAmount',
  'maxSalaryPerDay',
  'maxTuition',
  'maximumSubsidyBalanceFloor',
  'maximumTreasuryReserve',
  'moneySupply',
  'monthlyPrice',
  'monthlyRent',
  'nextBalance',
  'nextLevelMinTierWage',
  'openingAnnualRevenue',
  'operatingCostPaid',
  'outstanding',
  'ownQuotedWage',
  'ownTuitionHeld',
  'ownUnpaid',
  'owedToMe',
  'paid',
  'paidFromAccount',
  'paidGross',
  'paidNet',
  'pension',
  'pensionDue',
  'previousBalance',
  'price',
  'pricePerTrip',
  'principal',
  'protectedGrossRemaining',
  'quotedWage',
  'referenceMonthly',
  'referencePrice',
  'refund',
  'rent',
  'rentPerPeriod',
  'replacementValue',
  'reserves',
  'retainedEarnings',
  'returnedToTreasury',
  'revenue',
  'salaryPerDay',
  'spent',
  'spot',
  'spotPrice',
  'startingPrice',
  'subsidy',
  'totalCurrencyOpportunityCost',
  'trailingRevenue',
  'treatmentCurrencyPerSecond',
  'treasury',
  'tuition',
  'tuitionPerHour',
  'upkeepArrears',
  'wage',
  'wageArrears',
  'wages',
  'walletBalance',
  'you',
]);

/** A tool result or context with every world amount (by key) in 元 for a resident. */
export function residentMoneyView(value: unknown, style: ResidentMoneyStyle): unknown {
  if (Array.isArray(value)) return value.map((entry) => residentMoneyView(entry, style));
  if (value === null || typeof value !== 'object') return value;
  let out: Record<string, unknown> | undefined;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const next =
      typeof entry === 'number' && MONEY_RESULTS.has(key) && Number.isFinite(entry)
        ? residentMoney(entry, style)
        : MONEY_MAPS.has(key)
          ? mapOf(entry, (cents) =>
              typeof cents === 'number' && Number.isFinite(cents)
                ? residentMoney(cents, style)
                : undefined,
            )
          : residentMoneyView(entry, style);
    if (next !== entry) (out ??= { ...(value as Record<string, unknown>) })[key] = next;
  }
  return out ?? value;
}
