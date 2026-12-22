/**
 * `local-commercial-bank-v1` at the world boundary (W4 block Ⅰ, RFC W4 §1 D2–D4, §4 BC1–BC5).
 *
 * The optional `w4Banking` projection slice (attached the first time a banking fact applies, so a
 * town with every banking key off never carries it and its bytes never move), the money
 * application of every banking transaction, and the handlers of the everyday bank acts.
 *
 * - A bank's reserves are the balance of the circulating account `bank:<bankId>`, held in this
 *   slice (one truth; `credit` reads it, never mirrors it) and counted in the money held.
 * - A deposit is a liability in the bank's `credit` ledger and never a money account: opening an
 *   account, issuing a loan, a transfer inside one bank, accruing interest and capitalising it move
 *   no money. A cash deposit and a withdrawal move M0 between the holder and the vault; a transfer
 *   across banks moves reserves between two vaults (real-time gross settlement).
 * - Only an outside counterpart (the liquidity window, the insurance fund) changes the money supply,
 *   and then by exactly the transaction's circulating delta (BC1).
 *
 * `credit` decides every rule (BC2, BC3, the interest arithmetic); this edge names accounts, builds
 * the balanced transactions and the envelopes, and refuses by name.
 */
import {
  accrueDailyInterest,
  bankBalanceSheetOf,
  bankDepositAccountIdOf,
  bankDepositTotals,
  bankReserveAccountId,
  decideBankCharter,
  decideBankDistribution,
  decideBankRiskAddition,
  emptyCommercialBankLedger,
  insuredDepositsByHolder,
  meetsReserveFloor,
  requiredReservesCents,
  riskWeightedAssetsCents,
  simpleInterestCents,
  withDepositAccountOpened,
  withDepositDelta,
  withInterbankPosition,
  withLoanDelta,
  withLoanIssued,
  withLoanRemoved,
  withTermDepositClosed,
  withTermDepositOpened,
  withoutInterbankPosition,
  type BankBalanceSheet,
  type BankLoan,
  type BankRegulatorTerms,
  type BankResolutionCase,
  type CommercialBankCharterTerms,
  type CommercialBankLedger,
  type DepositInsuranceAccount,
  type InterbankPosition,
  type LiquidityFacility,
} from '@aivilization/credit';
import {
  calculateCirculatingMoneyDelta,
  createAccountingTransaction,
  type AccountingTransaction,
  type EconomicAccount,
} from '@aivilization/economy';
import { isCents, refusal } from '@aivilization/sim-core';
import type { WorldProjection } from '../projection';
import { cowSet } from '../projectionDraft';
import { charterProjectionOf } from '../gApplier';
import type { BankInterestLine, BankLoanOfferedPayload } from '../w4BankingEvents';
import {
  eventBuilder,
  knownParty,
  partyAccount,
  partyBalance,
  rejected,
  type W3Command,
  type W3HandlerResult,
} from './custody';
import { insolvencyStayActiveFor } from './insolvency';
import { propertyRegistryOf } from './property';

/** The lien a bank mortgage registers on its collateral property (W3 base debt: public lender path). */
export const bankMortgageLienId = (loanId: string): string => `lien:bank-loan:${loanId}`;

export const DAY_MS = 86_400_000;
/** A banking month is thirty simulated days (the same month the W3 cadences settle on). */
export const BANK_MONTH_MS = 30 * DAY_MS;

/** The period label of the month an instant falls in. */
export const bankPeriodOf = (at: number): string => `m${Math.floor(at / BANK_MONTH_MS)}`;

/** The two outside counterparts of block Ⅰ (financial account, BoP v4). */
export const LENDER_OF_LAST_RESORT_ID = 'external:lender-of-last-resort';
export const DEPOSIT_INSURANCE_FUND_PARTY_ID = 'external:deposit-insurance-fund';

// --- the slice --------------------------------------------------------------------------------

export type W4LoanOffer = BankLoanOfferedPayload & { readonly status: 'open' | 'accepted' };

export type W4BankRecord = {
  readonly bankId: string;
  readonly name: string;
  readonly headOfficePlaceId: string;
  readonly officerIds: readonly string[];
  readonly paidInCapitalCents: number;
  readonly charteredAt: number;
  /** The balance of `bank:<bankId>` (an M0 account inside the money supply). */
  readonly reservesCents: number;
  readonly ledger: CommercialBankLedger;
  readonly rates: readonly { readonly product: string; readonly rateBps: number }[];
  readonly offers: Readonly<Record<string, W4LoanOffer>>;
  /** Interest accrued per instrument and not yet capitalised (or paid at a term's close). */
  readonly pendingInterest: Readonly<Record<string, number>>;
  /** The last committed shortfall fact while reserves stayed below `R_min`. */
  readonly shortfall?: {
    readonly reservesCents: number;
    readonly requiredCents: number;
    readonly at: number;
  };
  readonly sheets: Readonly<Record<string, BankBalanceSheet>>;
  readonly status: 'active' | 'closed';
  /** The last midnight the interest cadence settled. */
  readonly interestThrough?: number;
};

export type W4BankingState = {
  readonly banks: Readonly<Record<string, W4BankRecord>>;
  readonly facilities: Readonly<Record<string, LiquidityFacility>>;
  readonly insurance: Readonly<Record<string, DepositInsuranceAccount>>;
  readonly resolutions: Readonly<Record<string, BankResolutionCase>>;
  /**
   * W4.F: committed refusals by `<bankId>/<accountId>` (D4: a default fact a depositor cites as
   * `bank-refusal:<bankId>/<accountId>` to file insolvency on the W3 path). `firstAt` is the first
   * refusal of the account; absent on every town that never refused a payment.
   */
  readonly refusals?: Readonly<Record<string, W4BankRefusal>>;
};

export type W4BankRefusal = {
  readonly bankId: string;
  readonly accountId: string;
  readonly holderId: string;
  readonly firstAt: number;
  readonly lastAt: number;
  readonly count: number;
};

/** The refusal key a depositor cites (`bank-refusal:<key>`). */
export const bankRefusalKey = (bankId: string, accountId: string): string =>
  `${bankId}/${accountId}`;

type WorldProjectionWithW4Banking = WorldProjection & { readonly w4Banking?: W4BankingState };

export const EMPTY_W4_BANKING_STATE: W4BankingState = {
  banks: {},
  facilities: {},
  insurance: {},
  resolutions: {},
};

/** The slice, or undefined on every town that never applied a banking fact. */
export function readW4BankingState(projection: WorldProjection): W4BankingState | undefined {
  return (projection as WorldProjectionWithW4Banking).w4Banking;
}

export function w4BankingStateOf(projection: WorldProjection): W4BankingState {
  return readW4BankingState(projection) ?? EMPTY_W4_BANKING_STATE;
}

export function writeW4BankingState(
  projection: WorldProjection,
  state: W4BankingState,
): WorldProjection {
  return { ...projection, w4Banking: state } as WorldProjectionWithW4Banking;
}

export function commercialBankOf(
  projection: WorldProjection,
  bankId: string,
): W4BankRecord | undefined {
  return readW4BankingState(projection)?.banks[bankId];
}

/** Money every commercial bank vault holds, in cents (part of the money supply, BC1). */
export function w4BankingHeldMoney(projection: WorldProjection): number {
  const banks = readW4BankingState(projection)?.banks ?? {};
  let cents = 0;
  for (const bank of Object.values(banks)) cents += bank.reservesCents;
  return cents;
}

/**
 * W4.F: one M0 movement on a commercial bank vault from another context's transaction (a municipal
 * bond subscription or payment). Throws when the bank is unknown or the vault would be overdrawn.
 */
export function commercialBankReservesDelta(
  projection: WorldProjection,
  bankId: string,
  amountCents: number,
  eventType: string,
): WorldProjection {
  const state = w4BankingStateOf(projection);
  const bank = state.banks[bankId];
  if (bank === undefined) throw new Error(`w4-bank-unknown-vault:${eventType}:${bankId}`);
  const reservesCents = bank.reservesCents + amountCents;
  if (reservesCents < 0) throw new Error(`w4-bank-vault-overdrawn:${eventType}:${bankId}`);
  return writeW4BankingState(projection, withBank(state, { ...bank, reservesCents }));
}

/**
 * W4.F: a commercial bank's municipal bond position (keyed by the W3 holding claim id), enlarged by
 * a subscription and shrunk by repaid principal; a position repaid to zero leaves the book. A
 * payment on a position the bank no longer holds (seized by the window) moves nothing here.
 */
export function commercialBankBondDelta(
  projection: WorldProjection,
  bankId: string,
  claimId: string,
  amountCents: number,
  eventType: string,
): WorldProjection {
  const state = w4BankingStateOf(projection);
  const bank = state.banks[bankId];
  if (bank === undefined) throw new Error(`w4-bank-unknown-bond-holder:${eventType}:${bankId}`);
  const current = bank.ledger.bonds[claimId];
  if (current === undefined && amountCents < 0) return projection;
  const faceCents = (current?.faceCents ?? 0) + amountCents;
  if (faceCents < 0) throw new Error(`w4-bank-bond-overdrawn:${eventType}:${claimId}`);
  const bonds = { ...bank.ledger.bonds };
  if (faceCents === 0) delete bonds[claimId];
  else bonds[claimId] = { bondId: claimId, bankId, faceCents };
  return writeW4BankingState(
    projection,
    withBank(state, { ...bank, ledger: { ...bank.ledger, bonds } }),
  );
}

/**
 * W4.F: whether a commercial bank may subscribe a municipal bond for `amountCents` now: an officer
 * with `bank.liquidity`, an active bank outside resolution, whole cents, the vault pays, and BC3
 * after the bond (reserve floor; bonds carry the definition's risk weight). Undefined = allowed.
 */
export function commercialBankBondRefusal(
  projection: WorldProjection,
  input: {
    readonly bankId: string;
    readonly actorId: string;
    readonly claimId: string;
    readonly amountCents: number;
    readonly regulator: BankRegulatorTerms | undefined;
  },
): string | undefined {
  const checked = activeBank(projection, input.bankId);
  if (!checked.ok) return checked.reason;
  if (input.regulator === undefined) return 'bank:no-regulator';
  if (!bankOfficerMay(projection, input.bankId, input.actorId, 'bank.liquidity'))
    return 'bank:grant-suspended';
  const amountCents = input.amountCents;
  if (!isCents(amountCents)) return 'bank:whole-cents';
  if (amountCents > checked.bank.reservesCents) return 'bank:insufficient-reserves';
  const current = checked.bank.ledger.bonds[input.claimId]?.faceCents ?? 0;
  const ledgerAfter: CommercialBankLedger = {
    ...checked.bank.ledger,
    bonds: {
      ...checked.bank.ledger.bonds,
      [input.claimId]: {
        bondId: input.claimId,
        bankId: input.bankId,
        faceCents: current + amountCents,
      },
    },
  };
  return riskGate(
    projection,
    input.regulator,
    input.bankId,
    ledgerAfter,
    checked.bank.reservesCents - amountCents,
  );
}

/** The BC2 reading of one bank against its vault. */
export function commercialBankSheet(bank: W4BankRecord): BankBalanceSheet {
  return bankBalanceSheetOf(bank.ledger, bank.reservesCents);
}

export function withBank(state: W4BankingState, bank: W4BankRecord): W4BankingState {
  return { ...state, banks: { ...state.banks, [bank.bankId]: bank } };
}

// --- money ------------------------------------------------------------------------------------

export const reserveAccount = (bankId: string): EconomicAccount => ({
  accountId: bankReserveAccountId(bankId),
  sector: 'bank',
});

export const outsideAccount = (accountId: string): EconomicAccount => ({
  accountId,
  sector: 'external',
});

/** One balanced transaction in cents; zero lines dropped. */
export function centsTransaction(
  transactionId: string,
  reason: string,
  lines: readonly { readonly account: EconomicAccount; readonly cents: number }[],
): AccountingTransaction | undefined {
  const merged = new Map<string, { account: EconomicAccount; cents: number }>();
  for (const line of lines) {
    const current = merged.get(line.account.accountId);
    merged.set(line.account.accountId, {
      account: line.account,
      cents: (current?.cents ?? 0) + line.cents,
    });
  }
  const kept = [...merged.values()].filter((line) => line.cents !== 0);
  if (kept.length < 2) return undefined;
  return createAccountingTransaction({
    transactionId,
    reason,
    entries: kept.map((line) => ({ account: line.account, amount: line.cents })),
  });
}

/** A transaction that moves nothing (a fact whose money already moved, or none at all). */
export const noMoney = (transactionId: string, reason: string): AccountingTransaction => ({
  transactionId,
  reason,
  entries: [],
});

/**
 * Apply one banking transaction: residents, enterprises and the treasury on their balances, each
 * bank's vault in this slice, outside accounts nowhere; the money supply moves by exactly the
 * circulating delta (zero for every domestic transfer). Throws when a balance would go negative.
 */
export function applyW4BankingTransfer(
  projection: WorldProjection,
  transaction: AccountingTransaction | undefined,
  eventType: string,
): WorldProjection {
  if (transaction === undefined || transaction.entries.length === 0) return projection;
  const delta = calculateCirculatingMoneyDelta(transaction);
  let next = projection;
  for (const entry of transaction.entries) {
    const { sector, accountId } = entry.account;
    const ownerId = accountId.slice(sector.length + 1);
    if (sector === 'external') continue;
    if (sector === 'bank') {
      const state = w4BankingStateOf(next);
      const bank = state.banks[ownerId];
      if (bank === undefined) throw new Error(`w4-bank-unknown-vault:${eventType}:${ownerId}`);
      const reservesCents = bank.reservesCents + entry.amount;
      if (reservesCents < 0) throw new Error(`w4-bank-vault-overdrawn:${eventType}:${ownerId}`);
      next = writeW4BankingState(next, withBank(state, { ...bank, reservesCents }));
      continue;
    }
    if (sector === 'treasury') {
      const treasury = (next.treasury ?? 0) + entry.amount;
      if (treasury < 0) throw new Error(`w4-bank-treasury-overdrawn:${eventType}`);
      next = { ...next, treasury };
      continue;
    }
    if (sector === 'agent') {
      const agent = next.agents[ownerId];
      if (agent === undefined) throw new Error(`w4-bank-unknown-agent:${eventType}:${ownerId}`);
      if (agent.balance + entry.amount < 0)
        throw new Error(`w4-bank-agent-overdrawn:${eventType}:${ownerId}`);
      next = {
        ...next,
        agents: cowSet('agents', next.agents, ownerId, {
          ...agent,
          balance: agent.balance + entry.amount,
        }),
      };
      continue;
    }
    if (sector === 'enterprise') {
      const enterprise = next.enterprises[ownerId];
      if (enterprise === undefined)
        throw new Error(`w4-bank-unknown-enterprise:${eventType}:${ownerId}`);
      if (enterprise.balance + entry.amount < 0)
        throw new Error(`w4-bank-enterprise-overdrawn:${eventType}:${ownerId}`);
      next = {
        ...next,
        enterprises: cowSet('enterprises', next.enterprises, ownerId, {
          ...enterprise,
          balance: enterprise.balance + entry.amount,
        }),
      };
      continue;
    }
    throw new Error(`w4-bank-unsupported-sector:${eventType}:${sector}`);
  }
  return delta === 0 ? next : { ...next, moneySupply: next.moneySupply + delta };
}

// --- reading helpers ---------------------------------------------------------------------------

/** A party's cash in cents (residents, enterprises, the treasury). */
export function cashCentsOf(projection: WorldProjection, partyId: string): number {
  return partyBalance(projection, partyId);
}

/** The demand account a holder keeps at a bank, if opened. */
export function depositAccountOf(bank: W4BankRecord, holderId: string) {
  return bank.ledger.deposits[bankDepositAccountIdOf(bank.bankId, holderId)];
}

/** The bank's posted rate for a product (0 when the bank posted none). */
export function postedRateBps(bank: W4BankRecord, product: string): number {
  return bank.rates.find((rate) => rate.product === product)?.rateBps ?? 0;
}

/** True when an open resolution covers the bank (filed or accepted, not yet closed). */
export function bankInResolution(projection: WorldProjection, bankId: string): boolean {
  return Object.values(w4BankingStateOf(projection).resolutions).some(
    (entry) => entry.bankId === bankId && entry.status !== 'closed',
  );
}

/**
 * D3: a bank officer acts through an active charter grant on the bank naming the scope. A grant
 * suspended by an accepted resolution (the W3 acceptance suspends every grant of the debtor) is
 * never usable.
 */
export function bankOfficerMay(
  projection: WorldProjection,
  bankId: string,
  actorId: string,
  scope: 'bank.lend' | 'bank.rates' | 'bank.liquidity',
): boolean {
  const grants = charterProjectionOf(projection)?.grants ?? {};
  return Object.values(grants).some(
    (grant) =>
      grant.subjectId === bankId &&
      grant.actorId === actorId &&
      grant.status === 'active' &&
      grant.operationIds.includes(scope),
  );
}

type BankCheck =
  | { readonly ok: true; readonly bank: W4BankRecord }
  | { readonly ok: false; readonly reason: string };

/** A chartered, active commercial bank (never the public town bank). */
export function activeBank(projection: WorldProjection, bankId: string): BankCheck {
  const bank = commercialBankOf(projection, bankId);
  if (bank === undefined) return { ok: false, reason: 'bank:not-chartered' };
  if (bank.status !== 'active') return { ok: false, reason: 'bank:in-resolution' };
  return { ok: true, bank };
}

/** BC3 on a ledger and vault after a proposed act, plus the in-resolution bar. */
export function riskGate(
  projection: WorldProjection,
  regulator: BankRegulatorTerms,
  bankId: string,
  ledgerAfter: CommercialBankLedger,
  reservesAfterCents: number,
): string | undefined {
  if (bankInResolution(projection, bankId)) return 'bank:in-resolution';
  const decided = decideBankRiskAddition({
    ledgerAfter,
    reservesAfterCents,
    regulator,
  });
  return decided.accepted ? undefined : decided.reason;
}

/** A recorded shortfall fact when the vault after an act sits below `R_min` (BC3, D4). */
function shortfallFact(
  builder: ReturnType<typeof eventBuilder>,
  bank: W4BankRecord,
  ledgerAfter: CommercialBankLedger,
  reservesAfterCents: number,
  regulator: BankRegulatorTerms | undefined,
  at: number,
): void {
  if (regulator === undefined) return;
  if (meetsReserveFloor(ledgerAfter, reservesAfterCents, regulator)) return;
  builder.push('BankReserveShortfallRecorded', {
    bankId: bank.bankId,
    reservesCents: reservesAfterCents,
    requiredCents: requiredReservesCents(ledgerAfter, regulator),
    at,
  });
}

const accepted = (
  builder: ReturnType<typeof eventBuilder>,
  data: Readonly<Record<string, unknown>>,
): W3HandlerResult => ({ status: 'accepted', events: builder.events, data });

const isCentsAmount = (value: number): boolean => Number.isSafeInteger(value) && value > 0;

// --- charter ---------------------------------------------------------------------------------

export const BANK_OFFICER_GRANT_SCOPES = ['bank.lend', 'bank.rates', 'bank.liquidity'] as const;

/** The charter grant id an officer of a bank holds. */
export const bankOfficerGrantId = (bankId: string, officerId: string): string =>
  `grant:bank:${bankId}:${officerId}`;

/** `bank.charter`: register a commercial bank on objective conditions (D3). */
export function handleBankCharterCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: CommercialBankCharterTerms;
  readonly enterpriseId: string;
  readonly name: string;
  readonly premisesId: string;
  readonly premisesType: string | undefined;
  readonly founderControlsPremises: boolean;
  readonly capitalCents: number;
}): W3HandlerResult {
  const { projection, command } = input;
  const enterprise = projection.enterprises[input.enterpriseId];
  if (enterprise === undefined || enterprise.status !== 'active')
    return rejected('bank:unknown-enterprise');
  const founderId = command.actorId;
  if (enterprise.ownerAgentId !== founderId) return rejected('bank:not-the-owner');
  const decided = decideBankCharter({
    terms: input.terms,
    bankId: input.enterpriseId,
    alreadyChartered: commercialBankOf(projection, input.enterpriseId) !== undefined,
    capitalCents: input.capitalCents,
    founderCashCents: cashCentsOf(projection, founderId),
    founderInOpenInsolvency:
      insolvencyStayActiveFor(projection, founderId) ||
      insolvencyStayActiveFor(projection, input.enterpriseId),
    premisesType: input.premisesType,
    founderControlsPremises: input.founderControlsPremises,
  });
  if (!decided.accepted) return rejected(decided.reason);
  const bankId = input.enterpriseId;
  const transaction = centsTransaction(`${command.id}:bank-capital`, 'bank-paid-in-capital', [
    { account: partyAccount(projection, founderId), cents: -input.capitalCents },
    { account: reserveAccount(bankId), cents: input.capitalCents },
  ]);
  const builder = eventBuilder(command);
  builder.push('BankChartered', {
    bankId,
    name: input.name,
    enterpriseId: input.enterpriseId,
    headOfficePlaceId: input.premisesId,
    paidInCapitalCents: input.capitalCents,
    officerIds: [founderId],
    ...(transaction === undefined ? {} : { transaction }),
    at: command.issuedAt,
    founderId,
  });
  pushOfficerGrants(builder, projection, bankId, [founderId], command.issuedAt);
  return accepted(builder, { bankId, reserveAccountId: bankReserveAccountId(bankId) });
}

/** The W2a kernel grants that let a bank's officers act for it (suspended by a W3 acceptance). */
export function pushOfficerGrants(
  builder: ReturnType<typeof eventBuilder>,
  projection: WorldProjection,
  bankId: string,
  officerIds: readonly string[],
  at: number,
): void {
  const existing = charterProjectionOf(projection)?.grants ?? {};
  for (const officerId of officerIds) {
    const grantId = bankOfficerGrantId(bankId, officerId);
    if (existing[grantId] !== undefined) continue;
    builder.push('CharterGrantIssued', {
      grantId,
      revision: 1,
      at,
      grant: {
        grantId,
        roleId: 'bank-officer',
        actorId: officerId,
        subjectId: bankId,
        operationIds: [...BANK_OFFICER_GRANT_SCOPES],
        source: 'charter-grant',
        status: 'active',
        grantedAt: at,
        revision: 1,
      },
    });
  }
}

// --- accounts, deposits, withdrawals and transfers ---------------------------------------------

function openAccountFact(
  builder: ReturnType<typeof eventBuilder>,
  bank: W4BankRecord,
  holderId: string,
  at: number,
): string {
  const accountId = bankDepositAccountIdOf(bank.bankId, holderId);
  if (bank.ledger.deposits[accountId] === undefined)
    builder.push('BankDepositAccountOpened', { accountId, bankId: bank.bankId, holderId, at });
  return accountId;
}

/** `bank.account.open`: BA2 refuses a bank's account in itself. */
export function handleBankAccountOpenCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly holderId: string;
}): W3HandlerResult {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  if (input.holderId === input.bankId) return rejected('bank:self-account');
  if (!knownParty(input.projection, input.holderId)) return rejected('bank:unknown-holder');
  if (depositAccountOf(checked.bank, input.holderId) !== undefined)
    return rejected('bank:account-exists');
  if (bankInResolution(input.projection, input.bankId)) return rejected('bank:in-resolution');
  const builder = eventBuilder(input.command);
  const accountId = openAccountFact(builder, checked.bank, input.holderId, input.command.issuedAt);
  return accepted(builder, { accountId, bankId: input.bankId });
}

/**
 * Shared commercial-bank preconditions used by both command handlers and affordance menus so menus
 * never offer actions a commercial bank will unconditionally reject.
 */
export function commercialBankDepositRefusal(input: {
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly holderId: string;
  readonly amountCents?: number;
}): string | undefined {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return checked.reason;
  if (bankInResolution(input.projection, input.bankId)) return 'bank:in-resolution';
  const amountCents = input.amountCents ?? 1;
  if (!isCentsAmount(amountCents)) return 'bank:amount';
  if (input.holderId === input.bankId) return 'bank:self-account';
  if (!knownParty(input.projection, input.holderId)) return 'bank:unknown-holder';
  if (cashCentsOf(input.projection, input.holderId) < amountCents)
    return refusal('bank:insufficient-cash');
  return undefined;
}

export function commercialBankWithdrawRefusal(input: {
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly holderId: string;
  readonly amountCents?: number;
}): string | undefined {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return checked.reason;
  if (bankInResolution(input.projection, input.bankId)) return 'bank:in-resolution';
  const amountCents = input.amountCents ?? 1;
  if (!isCentsAmount(amountCents)) return 'bank:amount';
  const account = depositAccountOf(checked.bank, input.holderId);
  if (account === undefined) return 'bank:no-account';
  if (account.balanceCents < amountCents) return 'bank:withdrawal-above-deposit';
  return undefined;
}

/** `bank.deposit`: cash into the vault (M0 domestic) and the deposit up by the same (BA1). */
export function handleBankDepositCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly holderId: string;
  readonly amountCents: number;
}): W3HandlerResult {
  const refusal = commercialBankDepositRefusal({
    projection: input.projection,
    bankId: input.bankId,
    holderId: input.holderId,
    amountCents: input.amountCents,
  });
  if (refusal !== undefined) return rejected(refusal);
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  const builder = eventBuilder(input.command);
  const accountId = openAccountFact(builder, checked.bank, input.holderId, input.command.issuedAt);
  const transaction = centsTransaction(`${input.command.id}:bank-deposit`, 'bank-deposit', [
    { account: partyAccount(input.projection, input.holderId), cents: -input.amountCents },
    { account: reserveAccount(input.bankId), cents: input.amountCents },
  ])!;
  builder.push('BankDepositMade', {
    accountId,
    bankId: input.bankId,
    holderId: input.holderId,
    amountCents: input.amountCents,
    transaction,
    at: input.command.issuedAt,
  });
  return accepted(builder, { accountId, amountCents: input.amountCents });
}

/**
 * `bank.withdraw`: the vault pays cash out of the deposit. A vault that cannot pay commits a
 * `BankPaymentRefused` default fact (D4), never a mint; a payment that leaves the vault below
 * `R_min` records the shortfall and bars new risk assets, forcing nothing.
 */
export function handleBankWithdrawCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly regulator: BankRegulatorTerms | undefined;
  readonly bankId: string;
  readonly holderId: string;
  readonly amountCents: number;
}): W3HandlerResult {
  const refusal = commercialBankWithdrawRefusal({
    projection: input.projection,
    bankId: input.bankId,
    holderId: input.holderId,
    amountCents: input.amountCents,
  });
  if (refusal !== undefined) return rejected(refusal);
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  const bank = checked.bank;
  const account = depositAccountOf(bank, input.holderId)!;
  const builder = eventBuilder(input.command);
  if (bank.reservesCents < input.amountCents) {
    builder.push('BankPaymentRefused', {
      bankId: input.bankId,
      accountId: account.accountId,
      holderId: input.holderId,
      requestedCents: input.amountCents,
      reservesCents: bank.reservesCents,
      at: input.command.issuedAt,
    });
    return accepted(builder, {
      refused: true,
      reason: 'bank:vault-cannot-pay',
      defaultFactId: `bank-refusal:${input.command.id}`,
    });
  }
  const transaction = centsTransaction(`${input.command.id}:bank-withdrawal`, 'bank-withdrawal', [
    { account: reserveAccount(input.bankId), cents: -input.amountCents },
    { account: partyAccount(input.projection, input.holderId), cents: input.amountCents },
  ])!;
  builder.push('BankWithdrawalPaid', {
    accountId: account.accountId,
    bankId: input.bankId,
    holderId: input.holderId,
    amountCents: input.amountCents,
    transaction,
    at: input.command.issuedAt,
  });
  const ledgerAfter = withDepositDelta(bank.ledger, account.accountId, -input.amountCents);
  shortfallFact(
    builder,
    bank,
    ledgerAfter,
    bank.reservesCents - input.amountCents,
    input.regulator,
    input.command.issuedAt,
  );
  return accepted(builder, { accountId: account.accountId, amountCents: input.amountCents });
}

/** `bank.transfer`: inside one bank a ledger move; across banks the reserves move at once (RTGS). */
export function handleBankTransferCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly regulator: BankRegulatorTerms | undefined;
  readonly bankId: string;
  readonly holderId: string;
  readonly toBankId: string;
  readonly toAccountId: string;
  readonly amountCents: number;
}): W3HandlerResult {
  const from = activeBank(input.projection, input.bankId);
  if (!from.ok) return rejected(from.reason);
  const to = activeBank(input.projection, input.toBankId);
  if (!to.ok) return rejected(`to-${to.reason}`);
  if (bankInResolution(input.projection, input.bankId)) return rejected('bank:in-resolution');
  if (bankInResolution(input.projection, input.toBankId)) return rejected('bank:to-in-resolution');
  if (!isCentsAmount(input.amountCents)) return rejected('bank:amount');
  const account = depositAccountOf(from.bank, input.holderId);
  if (account === undefined) return rejected('bank:no-account');
  if (account.balanceCents < input.amountCents) return rejected('bank:withdrawal-above-deposit');
  const target = to.bank.ledger.deposits[input.toAccountId];
  if (target === undefined) return rejected('bank:unknown-to-account');
  if (target.accountId === account.accountId) return rejected('bank:same-account');
  const builder = eventBuilder(input.command);
  const across = input.bankId !== input.toBankId;
  if (across && from.bank.reservesCents < input.amountCents) {
    builder.push('BankPaymentRefused', {
      bankId: input.bankId,
      accountId: account.accountId,
      holderId: input.holderId,
      requestedCents: input.amountCents,
      reservesCents: from.bank.reservesCents,
      at: input.command.issuedAt,
    });
    return accepted(builder, { refused: true, reason: 'bank:vault-cannot-pay' });
  }
  const transferId = `bank-transfer:${input.command.id}`;
  const reserveTransaction = across
    ? centsTransaction(`${input.command.id}:rtgs`, 'bank-rtgs-settlement', [
        { account: reserveAccount(input.bankId), cents: -input.amountCents },
        { account: reserveAccount(input.toBankId), cents: input.amountCents },
      ])
    : undefined;
  builder.push('BankTransferSettled', {
    transferId,
    fromBankId: input.bankId,
    fromAccountId: account.accountId,
    toBankId: input.toBankId,
    toAccountId: input.toAccountId,
    amountCents: input.amountCents,
    ...(reserveTransaction === undefined ? {} : { reserveTransaction }),
    at: input.command.issuedAt,
  });
  if (across) {
    const ledgerAfter = withDepositDelta(from.bank.ledger, account.accountId, -input.amountCents);
    shortfallFact(
      builder,
      from.bank,
      ledgerAfter,
      from.bank.reservesCents - input.amountCents,
      input.regulator,
      input.command.issuedAt,
    );
  }
  return accepted(builder, { transferId, amountCents: input.amountCents, acrossBanks: across });
}

// --- term deposits ---------------------------------------------------------------------------

export const TERM_DEPOSIT_PRODUCT = 'term-deposit';
export const DEMAND_DEPOSIT_PRODUCT = 'demand-deposit';

export function handleBankTermOpenCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly holderId: string;
  readonly amountCents: number;
  readonly termDays: number;
}): W3HandlerResult {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  if (bankInResolution(input.projection, input.bankId)) return rejected('bank:in-resolution');
  if (!isCentsAmount(input.amountCents)) return rejected('bank:amount');
  if (!Number.isSafeInteger(input.termDays) || input.termDays < 1)
    return rejected('bank:term-days');
  const account = depositAccountOf(checked.bank, input.holderId);
  if (account === undefined) return rejected('bank:no-account');
  if (account.balanceCents < input.amountCents) return rejected('bank:withdrawal-above-deposit');
  const termId = `term:${input.command.id}`;
  const builder = eventBuilder(input.command);
  builder.push('BankTermDepositOpened', {
    termId,
    bankId: input.bankId,
    holderId: input.holderId,
    fromAccountId: account.accountId,
    principalCents: input.amountCents,
    rateBps: postedRateBps(checked.bank, TERM_DEPOSIT_PRODUCT),
    maturesAt: input.command.issuedAt + input.termDays * DAY_MS,
    at: input.command.issuedAt,
  });
  return accepted(builder, { termId });
}

/** Close a term into its holder's demand account; interest is paid only at maturity. */
export function termCloseFact(
  builder: ReturnType<typeof eventBuilder>,
  bank: W4BankRecord,
  termId: string,
  at: number,
  occurredAt = at,
): boolean {
  const term = bank.ledger.termDeposits[termId];
  if (term === undefined) return false;
  const matured = at >= term.maturesAt;
  builder.push(
    'BankTermDepositClosed',
    {
      termId,
      bankId: bank.bankId,
      holderId: term.holderId,
      toAccountId: bankDepositAccountIdOf(bank.bankId, term.holderId),
      principalCents: term.principalCents,
      interestCents: matured ? (bank.pendingInterest[termId] ?? 0) : 0,
      reason: matured ? 'matured' : 'early',
      at,
    },
    occurredAt,
  );
  return true;
}

export function handleBankTermCloseCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly holderId: string;
  readonly termId: string;
}): W3HandlerResult {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  if (bankInResolution(input.projection, input.bankId)) return rejected('bank:in-resolution');
  const term = checked.bank.ledger.termDeposits[input.termId];
  if (term === undefined || term.holderId !== input.holderId) return rejected('bank:unknown-term');
  const builder = eventBuilder(input.command);
  const openedAccount = openAccountFact(
    builder,
    checked.bank,
    input.holderId,
    input.command.issuedAt,
  );
  void openedAccount;
  termCloseFact(builder, checked.bank, input.termId, input.command.issuedAt);
  return accepted(builder, { termId: input.termId });
}

// --- rates, loans, interbank ---------------------------------------------------------------------

export function handleBankRatesPostCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly rates: readonly { readonly product: string; readonly rateBps: number }[];
}): W3HandlerResult {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  if (!bankOfficerMay(input.projection, input.bankId, input.command.actorId, 'bank.rates'))
    return rejected('bank:grant-suspended');
  const products = new Set<string>();
  for (const rate of input.rates) {
    if (typeof rate.product !== 'string' || rate.product.trim().length === 0)
      return rejected('bank:rate-product');
    if (!Number.isSafeInteger(rate.rateBps) || rate.rateBps < 0) return rejected('bank:rate-bps');
    if (products.has(rate.product)) return rejected('bank:rate-duplicate');
    products.add(rate.product);
  }
  if (input.rates.length === 0) return rejected('bank:rates');
  const builder = eventBuilder(input.command);
  builder.push('BankRatesPosted', {
    bankId: input.bankId,
    officerId: input.command.actorId,
    rates: input.rates.map((rate) => ({ product: rate.product, rateBps: rate.rateBps })),
    at: input.command.issuedAt,
  });
  return accepted(builder, { bankId: input.bankId, products: [...products] });
}

/** `bank.loan.offer` / `bank.interbank.offer`: an officer's terms to a named borrower. */
export function handleBankLoanOfferCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly borrowerId: string;
  readonly kind: 'loan' | 'mortgage';
  readonly principalCents: number;
  readonly rateBps: number;
  readonly termDays: number;
  readonly collateralRef?: string;
  readonly interbank?: boolean;
  readonly validDays?: number;
}): W3HandlerResult {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  if (!bankOfficerMay(input.projection, input.bankId, input.command.actorId, 'bank.lend'))
    return rejected('bank:grant-suspended');
  if (bankInResolution(input.projection, input.bankId)) return rejected('bank:in-resolution');
  if (input.borrowerId === input.bankId) return rejected('bank:self-loan');
  if (input.interbank === true) {
    const borrower = activeBank(input.projection, input.borrowerId);
    if (!borrower.ok) return rejected('bank:interbank-borrower-not-a-bank');
  } else if (!knownParty(input.projection, input.borrowerId))
    return rejected('bank:unknown-borrower');
  if (!isCentsAmount(input.principalCents)) return rejected('bank:principal');
  if (!Number.isSafeInteger(input.rateBps) || input.rateBps < 0) return rejected('bank:rate-bps');
  if (!Number.isSafeInteger(input.termDays) || input.termDays < 1)
    return rejected('bank:term-days');
  const offerId = `offer:${input.command.id}`;
  const builder = eventBuilder(input.command);
  builder.push('BankLoanOffered', {
    offerId,
    bankId: input.bankId,
    officerId: input.command.actorId,
    borrowerId: input.borrowerId,
    kind: input.kind,
    principalCents: input.principalCents,
    rateBps: input.rateBps,
    termDays: input.termDays,
    ...(input.collateralRef === undefined ? {} : { collateralRef: input.collateralRef }),
    validUntil: input.command.issuedAt + (input.validDays ?? 7) * DAY_MS,
    at: input.command.issuedAt,
    ...(input.interbank === true ? { interbank: true as const } : {}),
  });
  return accepted(builder, { offerId });
}

/** The insider set of a bank (BA3): its owners and its officers. */
export function bankInsiders(projection: WorldProjection, bank: W4BankRecord): ReadonlySet<string> {
  const enterprise = projection.enterprises[bank.bankId];
  return new Set([
    ...bank.officerIds,
    ...(enterprise === undefined
      ? []
      : [enterprise.ownerAgentId, ...Object.keys(enterprise.ownershipShares ?? {})]),
  ]);
}

/**
 * `bank.loan.accept`: the borrower takes the offer; the principal is credited to the borrower's
 * deposit at the bank (loans create deposits, M0 unchanged, D2). BC3 is checked on the ledger after.
 */
export function handleBankLoanAcceptCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly regulator: BankRegulatorTerms;
  readonly bankId: string;
  readonly offerId: string;
  readonly borrowerId: string;
}): W3HandlerResult {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  const bank = checked.bank;
  const offer = bank.offers[input.offerId];
  if (offer === undefined || offer.interbank === true) return rejected('bank:unknown-offer');
  if (offer.status !== 'open') return rejected('bank:offer-taken');
  if (offer.borrowerId !== input.borrowerId) return rejected('bank:not-the-borrower');
  if (input.command.issuedAt > offer.validUntil) return rejected('bank:offer-expired');
  if (!bankOfficerMay(input.projection, input.bankId, offer.officerId, 'bank.lend'))
    return rejected('bank:grant-suspended');
  const at = input.command.issuedAt;
  const loan: BankLoan = {
    loanId: `loan:${input.offerId}`,
    bankId: input.bankId,
    borrowerId: offer.borrowerId,
    kind: offer.kind,
    principalCents: offer.principalCents,
    outstandingCents: offer.principalCents,
    rateBps: offer.rateBps,
    issuedAt: at,
    maturesAt: at + offer.termDays * DAY_MS,
    insider: bankInsiders(input.projection, bank).has(offer.borrowerId),
    ...(offer.collateralRef === undefined ? {} : { collateralRef: offer.collateralRef }),
  };
  const accountId = bankDepositAccountIdOf(bank.bankId, offer.borrowerId);
  let ledgerAfter = bank.ledger;
  if (ledgerAfter.deposits[accountId] === undefined)
    ledgerAfter = withDepositAccountOpened(ledgerAfter, {
      accountId,
      bankId: bank.bankId,
      holderId: offer.borrowerId,
      openedAt: at,
    });
  ledgerAfter = withDepositDelta(withLoanIssued(ledgerAfter, loan), accountId, loan.principalCents);
  const gate = riskGate(
    input.projection,
    input.regulator,
    bank.bankId,
    ledgerAfter,
    bank.reservesCents,
  );
  if (gate !== undefined) return rejected(gate);
  // A bank mortgage on a registered property the borrower holds liens it in the same commit, so
  // the house cannot be sold while the loan is owed (the price is paid from the deposit, D2).
  const property =
    offer.kind === 'mortgage' && offer.collateralRef !== undefined
      ? propertyRegistryOf(input.projection).records[offer.collateralRef]
      : undefined;
  if (property !== undefined) {
    if (property.holderId !== offer.borrowerId) return rejected('bank:collateral-not-held');
    if (property.liens.length > 0) return rejected('bank:collateral-liened');
  }
  const builder = eventBuilder(input.command);
  openAccountFact(builder, bank, offer.borrowerId, at);
  builder.push('BankLoanIssued', { loan, offerId: input.offerId, depositAccountId: accountId, at });
  if (property !== undefined)
    builder.push('PropertyLienRegistered', {
      propertyId: property.propertyId,
      lienId: bankMortgageLienId(loan.loanId),
      kind: 'mortgage',
      holderId: bank.bankId,
      amount: loan.principalCents,
      at,
    });
  return accepted(builder, {
    loanId: loan.loanId,
    depositAccountId: accountId,
    insider: loan.insider,
  });
}

/** `bank.interbank.accept`: the borrowing bank's officer takes an interbank offer (RTGS reserves). */
export function handleInterbankAcceptCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly regulator: BankRegulatorTerms;
  readonly bankId: string;
  readonly offerId: string;
}): W3HandlerResult {
  const borrower = activeBank(input.projection, input.bankId);
  if (!borrower.ok) return rejected(borrower.reason);
  if (!bankOfficerMay(input.projection, input.bankId, input.command.actorId, 'bank.liquidity'))
    return rejected('bank:grant-suspended');
  const lenderBank = Object.values(w4BankingStateOf(input.projection).banks).find(
    (bank) => bank.offers[input.offerId] !== undefined,
  );
  const offer = lenderBank?.offers[input.offerId];
  if (lenderBank === undefined || offer === undefined || offer.interbank !== true)
    return rejected('bank:unknown-offer');
  if (offer.status !== 'open') return rejected('bank:offer-taken');
  if (offer.borrowerId !== input.bankId) return rejected('bank:not-the-borrower');
  if (input.command.issuedAt > offer.validUntil) return rejected('bank:offer-expired');
  if (lenderBank.status !== 'active') return rejected('bank:lender-in-resolution');
  if (!bankOfficerMay(input.projection, lenderBank.bankId, offer.officerId, 'bank.lend'))
    return rejected('bank:grant-suspended');
  if (lenderBank.reservesCents < offer.principalCents) return rejected('bank:reserve-floor');
  const at = input.command.issuedAt;
  const position: InterbankPosition = {
    positionId: `interbank:${input.offerId}`,
    lenderBankId: lenderBank.bankId,
    borrowerBankId: input.bankId,
    principalCents: offer.principalCents,
    rateBps: offer.rateBps,
    openedAt: at,
    maturesAt: at + offer.termDays * DAY_MS,
  };
  const lenderAfter = withInterbankPosition(lenderBank.ledger, position);
  const gate = riskGate(
    input.projection,
    input.regulator,
    lenderBank.bankId,
    lenderAfter,
    lenderBank.reservesCents - offer.principalCents,
  );
  if (gate !== undefined) return rejected(gate);
  const transaction = centsTransaction(`${input.command.id}:interbank`, 'interbank-loan', [
    { account: reserveAccount(lenderBank.bankId), cents: -offer.principalCents },
    { account: reserveAccount(input.bankId), cents: offer.principalCents },
  ])!;
  const builder = eventBuilder(input.command);
  builder.push('InterbankLoanSettled', { position, transaction, at, offerId: input.offerId });
  return accepted(builder, { positionId: position.positionId });
}

/**
 * `bank.loan.repay`: a borrower pays pending interest first, then principal, from its deposit at
 * the bank (a ledger move) or in cash (into the vault). An interbank position is repaid by the
 * borrowing bank's officer from reserves with simple interest for the days it ran.
 */
export function handleBankLoanRepayCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly loanId: string;
  readonly payerId: string;
  readonly amountCents: number;
  readonly fromDeposit: boolean;
}): W3HandlerResult {
  const bank = commercialBankOf(input.projection, input.bankId);
  if (bank === undefined) return rejected('bank:not-chartered');
  if (!isCentsAmount(input.amountCents)) return rejected('bank:amount');
  const at = input.command.issuedAt;
  const builder = eventBuilder(input.command);
  const position = bank.ledger.interbank[input.loanId];
  if (position !== undefined) {
    if (position.borrowerBankId !== input.bankId) return rejected('bank:not-the-borrower');
    if (!bankOfficerMay(input.projection, input.bankId, input.command.actorId, 'bank.liquidity'))
      return rejected('bank:grant-suspended');
    const days = Math.max(1, Math.ceil((at - position.openedAt) / DAY_MS));
    const interestCents = simpleInterestCents(position.principalCents, position.rateBps, days);
    const due = position.principalCents + interestCents;
    if (bank.reservesCents < due) return rejected('bank:insufficient-reserves');
    const transaction = centsTransaction(
      `${input.command.id}:interbank-repay`,
      'interbank-repayment',
      [
        { account: reserveAccount(input.bankId), cents: -due },
        { account: reserveAccount(position.lenderBankId), cents: due },
      ],
    )!;
    builder.push('InterbankLoanRepaid', {
      positionId: position.positionId,
      lenderBankId: position.lenderBankId,
      borrowerBankId: position.borrowerBankId,
      principalCents: position.principalCents,
      interestCents,
      transaction,
      at,
    });
    return accepted(builder, { positionId: position.positionId, paidCents: due });
  }
  const loan = bank.ledger.loans[input.loanId];
  if (loan === undefined) return rejected('bank:unknown-loan');
  if (loan.borrowerId !== input.payerId) return rejected('bank:not-the-borrower');
  const pending = bank.pendingInterest[loan.loanId] ?? 0;
  const owed = loan.outstandingCents + pending;
  const amount = Math.min(input.amountCents, owed);
  const interestCents = Math.min(amount, pending);
  const principalCents = amount - interestCents;
  if (input.fromDeposit) {
    const account = depositAccountOf(bank, input.payerId);
    if (account === undefined) return rejected('bank:no-account');
    if (account.balanceCents < amount) return rejected('bank:withdrawal-above-deposit');
    builder.push('BankLoanRepaid', {
      loanId: loan.loanId,
      bankId: bank.bankId,
      borrowerId: loan.borrowerId,
      principalCents,
      interestCents,
      fromAccountId: account.accountId,
      at,
    });
  } else {
    if (cashCentsOf(input.projection, input.payerId) < amount)
      return rejected(refusal('bank:insufficient-cash'));
    const transaction = centsTransaction(`${input.command.id}:loan-repay`, 'bank-loan-repayment', [
      { account: partyAccount(input.projection, input.payerId), cents: -amount },
      { account: reserveAccount(bank.bankId), cents: amount },
    ])!;
    builder.push('BankLoanRepaid', {
      loanId: loan.loanId,
      bankId: bank.bankId,
      borrowerId: loan.borrowerId,
      principalCents,
      interestCents,
      transaction,
      at,
    });
  }
  if (owed - amount === 0 && loan.collateralRef !== undefined) {
    const record = propertyRegistryOf(input.projection).records[loan.collateralRef];
    const lien = record?.liens.find((entry) => entry.lienId === bankMortgageLienId(loan.loanId));
    if (record !== undefined && lien !== undefined)
      builder.push('PropertyLienReleased', {
        propertyId: record.propertyId,
        lienId: lien.lienId,
        kind: lien.kind,
        holderId: lien.holderId,
        amount: lien.amount,
        at,
      });
  }
  return accepted(builder, {
    loanId: loan.loanId,
    principalCents,
    interestCents,
    remainingCents: owed - amount,
  });
}

/** `bank.loan.writeoff`: the loan and the bank's equity fall together; no money moves (BC5). */
export function handleBankLoanWriteOffCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly bankId: string;
  readonly loanId: string;
}): W3HandlerResult {
  const bank = commercialBankOf(input.projection, input.bankId);
  if (bank === undefined) return rejected('bank:not-chartered');
  if (!bankOfficerMay(input.projection, input.bankId, input.command.actorId, 'bank.lend'))
    return rejected('bank:grant-suspended');
  const loan = bank.ledger.loans[input.loanId];
  if (loan === undefined) return rejected('bank:unknown-loan');
  const builder = eventBuilder(input.command);
  builder.push('BankLoanWrittenOff', {
    loanId: loan.loanId,
    bankId: bank.bankId,
    amountCents: loan.outstandingCents,
    officerId: input.command.actorId,
    at: input.command.issuedAt,
  });
  return accepted(builder, { loanId: loan.loanId, amountCents: loan.outstandingCents });
}

/**
 * `bank.dividend`: reserves to the owners by share; bounded by both BC3 floors like a risk asset.
 * With `bank-capital-distribution-v1` (`retainedEarningsOnly`) the dividend must also come out of
 * retained earnings (`decideBankDistribution`, RFC W5 §7.2); without it the W4 rule is unchanged.
 */
export function handleBankDividendCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly regulator: BankRegulatorTerms;
  readonly bankId: string;
  readonly amountCents: number;
  readonly retainedEarningsOnly?: boolean;
}): W3HandlerResult {
  const checked = activeBank(input.projection, input.bankId);
  if (!checked.ok) return rejected(checked.reason);
  if (!bankOfficerMay(input.projection, input.bankId, input.command.actorId, 'bank.lend'))
    return rejected('bank:grant-suspended');
  if (!isCentsAmount(input.amountCents)) return rejected('bank:amount');
  const bank = checked.bank;
  if (input.retainedEarningsOnly === true) {
    const guarded = decideBankDistribution({
      ledger: bank.ledger,
      reservesCents: bank.reservesCents,
      paidInCapitalCents: bank.paidInCapitalCents,
      amountCents: input.amountCents,
      regulator: input.regulator,
      inResolution: bankInResolution(input.projection, bank.bankId),
      shortfallRecorded: bank.shortfall !== undefined,
    });
    if (!guarded.accepted) return rejected(guarded.reason);
  }
  if (bank.reservesCents < input.amountCents) return rejected('bank:reserve-floor');
  const gate = riskGate(
    input.projection,
    input.regulator,
    bank.bankId,
    bank.ledger,
    bank.reservesCents - input.amountCents,
  );
  if (gate !== undefined) return rejected(gate);
  const enterprise = input.projection.enterprises[bank.bankId];
  const shares =
    enterprise?.ownershipShares ??
    (enterprise === undefined ? {} : { [enterprise.ownerAgentId]: 1 });
  const owners = Object.keys(shares)
    .filter((id) => (shares[id] ?? 0) > 0 && knownParty(input.projection, id) && id !== bank.bankId)
    .sort();
  if (owners.length === 0) return rejected('bank:no-owner');
  const weights = owners.map((id) => Math.round((shares[id] ?? 0) * 1_000_000));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let given = 0;
  const lines = owners.map((id, index) => {
    const share =
      index === owners.length - 1
        ? input.amountCents - given
        : Math.floor((input.amountCents * weights[index]!) / total);
    given += share;
    return { account: partyAccount(input.projection, id), cents: share };
  });
  const transaction = centsTransaction(`${input.command.id}:bank-dividend`, 'bank-dividend', [
    { account: reserveAccount(bank.bankId), cents: -input.amountCents },
    ...lines,
  ])!;
  const builder = eventBuilder(input.command);
  builder.push('BankDividendPaid', {
    bankId: bank.bankId,
    amountCents: input.amountCents,
    transaction,
    at: input.command.issuedAt,
  });
  return accepted(builder, { amountCents: input.amountCents });
}

// --- cadence facts --------------------------------------------------------------------------

/** Every midnight in `(from, now]`, ascending. */
export function midnightsBetween(from: number, now: number): readonly number[] {
  const out: number[] = [];
  for (let at = (Math.floor(from / DAY_MS) + 1) * DAY_MS; at <= now; at += DAY_MS) out.push(at);
  return out;
}

/** Every month boundary in `(from, now]`, ascending. */
export function monthBoundariesBetween(from: number, now: number): readonly number[] {
  const out: number[] = [];
  for (
    let at = (Math.floor(from / BANK_MONTH_MS) + 1) * BANK_MONTH_MS;
    at <= now;
    at += BANK_MONTH_MS
  )
    out.push(at);
  return out;
}

/**
 * One bank's daily accrual at `midnight`: each demand account at the posted demand rate, each
 * term at its own rate, each loan at its own rate, remainders carried; at a month boundary the
 * pending demand and loan interest is capitalised (terms keep theirs until maturity). Undefined
 * when nothing accrues and nothing is capitalised.
 */
export function bankInterestFact(
  bank: W4BankRecord,
  midnight: number,
): Record<string, unknown> | undefined {
  const remainders: Record<string, number> = { ...(bank.ledger.accrualRemainders ?? {}) };
  const lines: BankInterestLine[] = [];
  const changed: Record<string, number> = {};
  const accrue = (
    instrumentId: string,
    kind: BankInterestLine['kind'],
    principal: number,
    rate: number,
  ) => {
    if (principal <= 0 || rate <= 0) return;
    const step = accrueDailyInterest({
      principalCents: principal,
      rateBps: rate,
      remainder: remainders[instrumentId] ?? 0,
    });
    remainders[instrumentId] = step.remainder;
    changed[instrumentId] = step.remainder;
    if (step.cents > 0) lines.push({ instrumentId, kind, cents: step.cents });
  };
  const demandRate = postedRateBps(bank, DEMAND_DEPOSIT_PRODUCT);
  for (const id of Object.keys(bank.ledger.deposits).sort())
    accrue(id, 'deposit', bank.ledger.deposits[id]!.balanceCents, demandRate);
  for (const id of Object.keys(bank.ledger.termDeposits).sort()) {
    const term = bank.ledger.termDeposits[id]!;
    if (midnight <= term.maturesAt) accrue(id, 'term', term.principalCents, term.rateBps);
  }
  for (const id of Object.keys(bank.ledger.loans).sort()) {
    const loan = bank.ledger.loans[id]!;
    accrue(id, 'loan', loan.outstandingCents, loan.rateBps);
  }
  const capitalize = midnight % BANK_MONTH_MS === 0;
  const capitalizedLines: BankInterestLine[] = [];
  if (capitalize) {
    const pending: Record<string, number> = { ...bank.pendingInterest };
    for (const line of lines)
      pending[line.instrumentId] = (pending[line.instrumentId] ?? 0) + line.cents;
    for (const id of Object.keys(pending).sort()) {
      const amount = pending[id]!;
      if (amount <= 0) continue;
      if (bank.ledger.deposits[id] !== undefined)
        capitalizedLines.push({ instrumentId: id, kind: 'deposit', cents: amount });
      else if (bank.ledger.loans[id] !== undefined)
        capitalizedLines.push({ instrumentId: id, kind: 'loan', cents: amount });
    }
  }
  if (lines.length === 0 && capitalizedLines.length === 0 && Object.keys(changed).length === 0)
    return undefined;
  const sumKind = (list: readonly BankInterestLine[], kinds: readonly string[]) =>
    list.filter((line) => kinds.includes(line.kind)).reduce((sum, line) => sum + line.cents, 0);
  return {
    bankId: bank.bankId,
    period: bankPeriodOf(midnight - 1),
    depositInterestCents: sumKind(lines, ['deposit', 'term']),
    loanInterestCents: sumKind(lines, ['loan']),
    capitalized: capitalizedLines.length > 0,
    remainders: changed,
    at: midnight,
    lines,
    ...(capitalizedLines.length === 0 ? {} : { capitalizedLines }),
  };
}

/** Deposits above zero at a bank, for the M1/M2 fold. */
export function commercialDepositTotals(projection: WorldProjection): {
  readonly demandCents: number;
  readonly termCents: number;
  readonly reservesCents: number;
} {
  let demandCents = 0;
  let termCents = 0;
  let reservesCents = 0;
  for (const bank of Object.values(w4BankingStateOf(projection).banks)) {
    const totals = bankDepositTotals(bank.ledger);
    demandCents += totals.demandCents;
    termCents += totals.termCents;
    reservesCents += bank.reservesCents;
  }
  return { demandCents, termCents, reservesCents };
}

/** The loan removal helper the resolution path shares (re-exported for the applier). */
export const removeLoan = withLoanRemoved;
export const changeLoan = withLoanDelta;
export const closeTerm = withTermDepositClosed;
export const openTerm = withTermDepositOpened;
export const dropInterbank = withoutInterbankPosition;
export { emptyCommercialBankLedger };

// --- month-end and maturity cadence facts --------------------------------------------------------

/** Term deposits matured by `now`, each closed into its holder's demand account at maturity. */
export function termMaturityFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  now: number,
): number {
  let count = 0;
  const banks = w4BankingStateOf(projection).banks;
  const due: { bank: W4BankRecord; termId: string; at: number }[] = [];
  for (const bankId of Object.keys(banks).sort()) {
    const bank = banks[bankId]!;
    if (bank.status !== 'active') continue;
    for (const termId of Object.keys(bank.ledger.termDeposits).sort()) {
      const term = bank.ledger.termDeposits[termId]!;
      if (term.maturesAt <= now) due.push({ bank, termId, at: term.maturesAt });
    }
  }
  due.sort((a, b) => a.at - b.at || a.termId.localeCompare(b.termId));
  for (const entry of due) {
    if (
      depositAccountOf(entry.bank, entry.bank.ledger.termDeposits[entry.termId]!.holderId) ===
      undefined
    )
      continue;
    if (termCloseFact(builder, entry.bank, entry.termId, entry.at)) count += 1;
  }
  return count;
}

/** The month's balance-sheet summary of every active bank, published at the boundary (D4). */
export function bankSheetFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  boundary: number,
  /** W4.F: the readings the money panel needs beside the sheet (absent: the sheet alone). */
  readings: {
    readonly regulator?: BankRegulatorTerms;
    readonly coverageLimitCents?: number;
  } = {},
): number {
  let count = 0;
  const banks = w4BankingStateOf(projection).banks;
  for (const bankId of Object.keys(banks).sort()) {
    const bank = banks[bankId]!;
    if (bank.status !== 'active') continue;
    const insured =
      readings.coverageLimitCents === undefined
        ? undefined
        : Object.values(insuredDepositsByHolder(bank.ledger, readings.coverageLimitCents)).reduce(
            (sum, value) => sum + value,
            0,
          );
    builder.push(
      'BankSheetPublished',
      {
        sheet: commercialBankSheet(bank),
        period: bankPeriodOf(boundary - 1),
        at: boundary,
        ...(readings.regulator === undefined
          ? {}
          : {
              riskWeightedAssetsCents: riskWeightedAssetsCents(
                bank.ledger,
                bank.reservesCents,
                readings.regulator.riskWeightsBps,
              ),
            }),
        ...(insured === undefined ? {} : { insuredDepositsCents: insured }),
      },
      boundary,
    );
    count += 1;
  }
  return count;
}
