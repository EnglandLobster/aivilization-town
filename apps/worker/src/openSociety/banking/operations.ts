/**
 * W4 block Ⅰ's 22 `feature.invoke` operations (RFC W4 §6): commercial banks, the liquidity window,
 * deposit insurance, bank resolution and pledge enforcement.
 *
 * Each operation parses its payload, reads what only committed state can tell (the town's clauses,
 * which party the actor may act for, the W1 pledge ledgers) and calls the owning `world` handler,
 * which composes the `credit` decision into one commit. A malformed or unauthorised call is refused
 * by name and commits nothing. Every `bank.*` call names its commercial bank explicitly and never
 * resolves to the public town bank (whose static `town bank` commands stay as they are).
 */
import {
  commercialBankOf,
  commercialBankSheet,
  DEMAND_DEPOSIT_PRODUCT,
  TERM_DEPOSIT_PRODUCT,
  handleBankAccountOpenCommand,
  handleBankCharterCommand,
  handleBankDepositCommand,
  handleBankDividendCommand,
  handleBankLoanAcceptCommand,
  handleBankLoanOfferCommand,
  handleBankLoanRepayCommand,
  handleBankLoanWriteOffCommand,
  handleBankRatesPostCommand,
  handleBankResolutionBidCommand,
  handleBankTermCloseCommand,
  handleBankTermOpenCommand,
  handleBankTransferCommand,
  handleBankWithdrawCommand,
  handleInterbankAcceptCommand,
  handleLiquidityDrawCommand,
  handleLiquidityRepayCommand,
  handlePledgeEnforceCommand,
  propertyRegistryOf,
  w4BankingStateOf,
  type W4BankingTerms,
} from '@aivilization/world';
import {
  bankCapitalRatioBps,
  bankDistributableCents,
  bankDepositAccountIdOf,
  insuredDepositsCents,
  requiredReservesCents,
} from '@aivilization/credit';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { outcomeOf, read, refuse, w3Command } from '../institutions/context';

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function bankingOf(context: FeatureOperationContext): W4BankingTerms | undefined {
  return context.definition.w4?.banking;
}

/** The party a call acts for: the actor, or an enterprise the actor owns (`holderId`). */
function holderOf(context: FeatureOperationContext): string | undefined {
  const given = context.payload['holderId'];
  if (given === undefined) return context.actorId;
  if (!isName(given)) return undefined;
  const world = context.state.world;
  const owner = world.enterprises[given]?.ownerAgentId ?? given;
  return owner === context.actorId ? given : undefined;
}

type Prepared =
  | { readonly ok: true; readonly bankId: string; readonly terms: W4BankingTerms }
  | { readonly ok: false; readonly outcome: FeatureOperationOutcome };

/** The banking clause and an explicit commercial `bankId` (never the public town bank). */
function prepare(context: FeatureOperationContext): Prepared {
  const terms = bankingOf(context);
  if (terms?.bank === undefined || terms.regulator === undefined)
    return { ok: false, outcome: refuse('feature-not-defined') };
  const bankId = context.payload['bankId'];
  if (!isName(bankId)) return { ok: false, outcome: refuse('bank:bankId') };
  return { ok: true, bankId, terms };
}

const commitOf =
  (context: FeatureOperationContext, capability: string) =>
  (result: Parameters<typeof outcomeOf>[2]) =>
    outcomeOf(context, `feature.${capability}`, result);

function bankCharter(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = bankingOf(context);
  if (terms?.bank === undefined || terms.regulator === undefined)
    return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['enterpriseId'])) return refuse('bank:enterpriseId');
  if (!isName(p['name'])) return refuse('bank:name');
  if (!isName(p['premisesId'])) return refuse('bank:premisesId');
  if (!isCents(p['capitalCents'])) return refuse('bank:capitalCents');
  const world = context.state.world;
  const location = world.locations[p['premisesId']];
  const property = propertyRegistryOf(world).records[p['premisesId']];
  const controls =
    property === undefined ||
    property.holderId === context.actorId ||
    property.holderId === p['enterpriseId'];
  return commitOf(
    context,
    'bank-charter',
  )(
    handleBankCharterCommand({
      command: w3Command(context),
      projection: world,
      terms: terms.bank,
      enterpriseId: p['enterpriseId'],
      name: p['name'],
      premisesId: p['premisesId'],
      premisesType: location?.kind,
      founderControlsPremises: location !== undefined && controls,
      capitalCents: p['capitalCents'],
    }),
  );
}

function bankAccountOpen(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const holderId = holderOf(context);
  if (holderId === undefined) return refuse('bank:not-your-account');
  return commitOf(
    context,
    'bank-account-open',
  )(
    handleBankAccountOpenCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      holderId,
    }),
  );
}

function bankDeposit(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const holderId = holderOf(context);
  if (holderId === undefined) return refuse('bank:not-your-account');
  if (!isCents(context.payload['amountCents'])) return refuse('bank:amountCents');
  return commitOf(
    context,
    'bank-deposit',
  )(
    handleBankDepositCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      holderId,
      amountCents: context.payload['amountCents'],
    }),
  );
}

function bankWithdraw(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const holderId = holderOf(context);
  if (holderId === undefined) return refuse('bank:not-your-account');
  if (!isCents(context.payload['amountCents'])) return refuse('bank:amountCents');
  return commitOf(
    context,
    'bank-withdraw',
  )(
    handleBankWithdrawCommand({
      command: w3Command(context),
      projection: context.state.world,
      regulator: prepared.terms.regulator,
      bankId: prepared.bankId,
      holderId,
      amountCents: context.payload['amountCents'],
    }),
  );
}

function bankTransfer(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const holderId = holderOf(context);
  if (holderId === undefined) return refuse('bank:not-your-account');
  const p = context.payload;
  if (!isName(p['toBankId'])) return refuse('bank:toBankId');
  if (!isName(p['toAccountId'])) return refuse('bank:toAccountId');
  if (!isCents(p['amountCents'])) return refuse('bank:amountCents');
  return commitOf(
    context,
    'bank-transfer',
  )(
    handleBankTransferCommand({
      command: w3Command(context),
      projection: context.state.world,
      regulator: prepared.terms.regulator,
      bankId: prepared.bankId,
      holderId,
      toBankId: p['toBankId'],
      toAccountId: p['toAccountId'],
      amountCents: p['amountCents'],
    }),
  );
}

function bankTermOpen(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const holderId = holderOf(context);
  if (holderId === undefined) return refuse('bank:not-your-account');
  const p = context.payload;
  if (!isCents(p['amountCents'])) return refuse('bank:amountCents');
  if (!isCount(p['termDays'])) return refuse('bank:termDays');
  return commitOf(
    context,
    'bank-term-open',
  )(
    handleBankTermOpenCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      holderId,
      amountCents: p['amountCents'],
      termDays: p['termDays'],
    }),
  );
}

function bankTermClose(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const holderId = holderOf(context);
  if (holderId === undefined) return refuse('bank:not-your-account');
  if (!isName(context.payload['termId'])) return refuse('bank:termId');
  return commitOf(
    context,
    'bank-term-close',
  )(
    handleBankTermCloseCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      holderId,
      termId: context.payload['termId'],
    }),
  );
}

/**
 * What a posted product drives (harness-v2 soak P1): only `demand-deposit` (interest on demand
 * deposits) and `term-deposit` (every new term deposit, any length) are read by the mechanism.
 * Officers write products as they would say them (`活期存款`, `定期存款30天`, `term-30d`), so the
 * common names map to the two the mechanism reads; the first term name sets the one term rate and
 * any other product is posted under its own name as a public notice. The receipt says which is
 * which, so no officer believes a rate applies that does not.
 */
const DEMAND_ALIASES = new Set([
  'demand-deposit',
  'demand-deposits',
  'demand',
  'current',
  'current-account',
  'savings',
  'checking',
  '活期',
  '活期存款',
  '活期储蓄',
]);
const TERM_NAME =
  /^(?:(?:\d+-?(?:天|日|d|days?)-?)?(?:定期(?:存款)?|定存|整存整取)(?:-?\d+-?(?:天|日|d|days?))?|(?:term|time|fixed)(?:-deposits?)?(?:-?\d+-?(?:d|days?)?)?)$/u;
const productKey = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/gu, '-');

/** The product the mechanism reads for a name an officer gave, or undefined for a notice. */
export function canonicalBankProduct(name: string): string | undefined {
  const key = productKey(name);
  if (DEMAND_ALIASES.has(key)) return DEMAND_DEPOSIT_PRODUCT;
  if (TERM_NAME.test(key)) return TERM_DEPOSIT_PRODUCT;
  return undefined;
}

function bankRatesPost(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const rates = context.payload['rates'];
  if (!Array.isArray(rates) || rates.length === 0) return refuse('bank:rates');
  const parsed: { product: string; rateBps: number }[] = [];
  const receipt: Record<string, unknown>[] = [];
  const taken = new Set<string>();
  for (const rate of rates as unknown[]) {
    if (!isRecord(rate) || !isName(rate['product']) || !isBps(rate['rateBps']))
      return refuse('bank:rates');
    const given = rate['product'];
    const canonical = canonicalBankProduct(given);
    const applies = canonical !== undefined && !taken.has(canonical);
    const product = applies ? canonical : given;
    if (applies) taken.add(canonical);
    parsed.push({ product, rateBps: rate['rateBps'] });
    receipt.push({
      product,
      ...(product === given ? {} : { given }),
      rateBps: rate['rateBps'],
      applies:
        product === DEMAND_DEPOSIT_PRODUCT
          ? 'interest on every demand deposit at this bank'
          : product === TERM_DEPOSIT_PRODUCT
            ? 'every new term deposit at this bank, whatever its length'
            : canonical !== undefined
              ? 'notice only: this town pays one term rate, already set by an earlier line'
              : 'notice only: loans carry the rate written in each bank.loan.offer',
    });
  }
  const outcome = commitOf(
    context,
    'bank-rates-post',
  )(
    handleBankRatesPostCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      rates: parsed,
    }),
  );
  if (outcome.kind !== 'commit') return outcome;
  const missing = [DEMAND_DEPOSIT_PRODUCT, TERM_DEPOSIT_PRODUCT].filter((p) => !taken.has(p));
  return {
    ...outcome,
    data: {
      bankId: prepared.bankId,
      posted: receipt,
      // Each post replaces the bank's whole rate list: a product not in this one now pays 0.
      ...(missing.length === 0 ? {} : { notPosted: missing, notPostedPays: 0 }),
    },
  };
}

function bankLoanOffer(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const p = context.payload;
  if (!isName(p['borrowerId'])) return refuse('bank:borrowerId');
  if (!isCents(p['principalCents'])) return refuse('bank:principalCents');
  if (!isBps(p['rateBps'])) return refuse('bank:rateBps');
  if (!isCount(p['termDays'])) return refuse('bank:termDays');
  const kind = p['kind'] ?? 'loan';
  if (kind !== 'loan' && kind !== 'mortgage') return refuse('bank:kind');
  if (p['collateralRef'] !== undefined && !isName(p['collateralRef']))
    return refuse('bank:collateralRef');
  return commitOf(
    context,
    'bank-loan-offer',
  )(
    handleBankLoanOfferCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      borrowerId: p['borrowerId'],
      kind,
      principalCents: p['principalCents'],
      rateBps: p['rateBps'],
      termDays: p['termDays'],
      ...(p['collateralRef'] === undefined ? {} : { collateralRef: p['collateralRef'] }),
    }),
  );
}

function bankLoanAccept(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  if (!isName(context.payload['offerId'])) return refuse('bank:offerId');
  const borrowerId = holderOf(context);
  if (borrowerId === undefined) return refuse('bank:not-your-account');
  return commitOf(
    context,
    'bank-loan-accept',
  )(
    handleBankLoanAcceptCommand({
      command: w3Command(context),
      projection: context.state.world,
      regulator: prepared.terms.regulator!,
      bankId: prepared.bankId,
      offerId: context.payload['offerId'],
      borrowerId,
    }),
  );
}

function bankLoanRepay(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const p = context.payload;
  if (!isName(p['loanId'])) return refuse('bank:loanId');
  if (!isCents(p['amountCents'])) return refuse('bank:amountCents');
  const payerId = holderOf(context);
  if (payerId === undefined) return refuse('bank:not-your-account');
  const fromDeposit = p['fromDeposit'] === undefined ? true : p['fromDeposit'] === true;
  return commitOf(
    context,
    'bank-loan-repay',
  )(
    handleBankLoanRepayCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      loanId: p['loanId'],
      payerId,
      amountCents: p['amountCents'],
      fromDeposit,
    }),
  );
}

function bankLoanWriteOff(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  if (!isName(context.payload['loanId'])) return refuse('bank:loanId');
  return commitOf(
    context,
    'bank-loan-writeoff',
  )(
    handleBankLoanWriteOffCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      loanId: context.payload['loanId'],
    }),
  );
}

function bankDividend(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  if (!isCents(context.payload['amountCents'])) return refuse('bank:amountCents');
  return commitOf(
    context,
    'bank-dividend',
  )(
    handleBankDividendCommand({
      command: w3Command(context),
      projection: context.state.world,
      regulator: prepared.terms.regulator!,
      bankId: prepared.bankId,
      amountCents: context.payload['amountCents'],
      ...(distributionGuarded(context) ? { retainedEarningsOnly: true } : {}),
    }),
  );
}

/** `bank-capital-distribution-v1` (RFC W5 §7.2): chosen at founding, never implied. */
function distributionGuarded(context: FeatureOperationContext): boolean {
  return (context.manifest.enabledW5Features ?? []).includes('bank-capital-distribution-v1');
}

/** With the guard on, an officer reads what a dividend may pay now (retained earnings). */
function distributableOf(
  context: FeatureOperationContext,
  bank: NonNullable<ReturnType<typeof commercialBankOf>>,
): { readonly distributableCents?: number } {
  if (!distributionGuarded(context) || !bank.officerIds.includes(context.actorId)) return {};
  return {
    distributableCents: bankDistributableCents(
      bank.ledger,
      bank.reservesCents,
      bank.paidInCapitalCents,
    ),
  };
}

/** The caller's own accounts, term deposits and loans at one bank. */
function bankStatement(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const holderId = holderOf(context);
  if (holderId === undefined) return refuse('bank:not-your-account');
  const bank = commercialBankOf(context.state.world, prepared.bankId);
  if (bank === undefined) return refuse('bank:not-chartered');
  const accountId = bankDepositAccountIdOf(bank.bankId, holderId);
  const account = bank.ledger.deposits[accountId];
  return read({
    bankId: bank.bankId,
    status: bank.status,
    account: account === undefined ? null : { ...account },
    terms: Object.values(bank.ledger.termDeposits).filter((term) => term.holderId === holderId),
    loans: Object.values(bank.ledger.loans)
      .filter((loan) => loan.borrowerId === holderId)
      .map((loan) => ({ ...loan, pendingInterestCents: bank.pendingInterest[loan.loanId] ?? 0 })),
    offers: Object.values(bank.offers).filter(
      (offer) => offer.borrowerId === holderId && offer.status === 'open',
    ),
    rates: bank.rates,
    ...distributableOf(context, bank),
  });
}

/** A bank's published monthly summary (one month late): the only public balance-sheet signal. */
function bankSheet(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const bank = commercialBankOf(context.state.world, prepared.bankId);
  if (bank === undefined) return refuse('bank:not-chartered');
  const period = context.payload['period'];
  if (period !== undefined && !isName(period)) return refuse('bank:period');
  const periods = Object.keys(bank.sheets).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const chosen = period ?? periods.at(-1);
  const sheet = chosen === undefined ? undefined : bank.sheets[chosen];
  // An officer also reads the live sheet of their own bank (it is their books).
  const officer = bank.officerIds.includes(context.actorId);
  const regulator = prepared.terms.regulator!;
  return read({
    bankId: bank.bankId,
    name: bank.name,
    status: bank.status,
    period: chosen ?? null,
    published: sheet ?? null,
    periods,
    ...(officer
      ? {
          live: commercialBankSheet(bank),
          requiredReservesCents: requiredReservesCents(bank.ledger, regulator),
          capitalRatioBps: bankCapitalRatioBps(bank.ledger, bank.reservesCents, regulator) ?? null,
          ...distributableOf(context, bank),
        }
      : {}),
  });
}

function bankInterbankOffer(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const p = context.payload;
  if (!isName(p['toBankId'])) return refuse('bank:toBankId');
  if (!isCents(p['principalCents'])) return refuse('bank:principalCents');
  if (!isBps(p['rateBps'])) return refuse('bank:rateBps');
  if (!isCount(p['termDays'])) return refuse('bank:termDays');
  return commitOf(
    context,
    'bank-interbank-offer',
  )(
    handleBankLoanOfferCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      borrowerId: p['toBankId'],
      kind: 'loan',
      principalCents: p['principalCents'],
      rateBps: p['rateBps'],
      termDays: p['termDays'],
      interbank: true,
    }),
  );
}

function bankInterbankAccept(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  if (!isName(context.payload['offerId'])) return refuse('bank:offerId');
  return commitOf(
    context,
    'bank-interbank-accept',
  )(
    handleInterbankAcceptCommand({
      command: w3Command(context),
      projection: context.state.world,
      regulator: prepared.terms.regulator!,
      bankId: prepared.bankId,
      offerId: context.payload['offerId'],
    }),
  );
}

function bankWindowDraw(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const window = prepared.terms.liquidity;
  if (window === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isCents(p['amountCents'])) return refuse('bank:amountCents');
  if (!isCount(p['termDays'])) return refuse('bank:termDays');
  const collateral = p['collateral'];
  if (!Array.isArray(collateral) || collateral.length === 0) return refuse('bank:collateral');
  const lines: { kind: string; instrumentId: string }[] = [];
  for (const line of collateral as unknown[]) {
    if (!isRecord(line) || !isName(line['kind']) || !isName(line['instrumentId']))
      return refuse('bank:collateral');
    lines.push({ kind: line['kind'], instrumentId: line['instrumentId'] });
  }
  return commitOf(
    context,
    'bank-window-draw',
  )(
    handleLiquidityDrawCommand({
      command: w3Command(context),
      projection: context.state.world,
      regulator: prepared.terms.regulator!,
      terms: window,
      bankId: prepared.bankId,
      amountCents: p['amountCents'],
      collateral: lines,
      termDays: p['termDays'],
    }),
  );
}

function bankWindowRepay(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  if (prepared.terms.liquidity === undefined) return refuse('feature-not-defined');
  if (!isName(context.payload['facilityId'])) return refuse('bank:facilityId');
  return commitOf(
    context,
    'bank-window-repay',
  )(
    handleLiquidityRepayCommand({
      command: w3Command(context),
      projection: context.state.world,
      bankId: prepared.bankId,
      facilityId: context.payload['facilityId'],
    }),
  );
}

function bankInsuranceStatus(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const insurance = prepared.terms.depositInsurance;
  if (insurance === undefined) return refuse('feature-not-defined');
  const bank = commercialBankOf(context.state.world, prepared.bankId);
  if (bank === undefined) return refuse('bank:not-chartered');
  const account = w4BankingStateOf(context.state.world).insurance[bank.bankId];
  return read({
    bankId: bank.bankId,
    coverageLimitCents: insurance.coverageLimitCents,
    annualPremiumBps: insurance.annualPremiumBps,
    insuredDepositsCents: insuredDepositsCents(bank.ledger, insurance.coverageLimitCents),
    premiumsPaidCents: account?.premiumsPaidCents ?? 0,
    payoutsCents: account?.payoutsCents ?? 0,
    subrogatedClaims: account?.subrogatedClaims ?? {},
  });
}

function bankResolutionBid(context: FeatureOperationContext): FeatureOperationOutcome {
  const prepared = prepare(context);
  if (!prepared.ok) return prepared.outcome;
  const resolution = prepared.terms.bankResolution;
  if (resolution === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['resolutionId'])) return refuse('bank:resolutionId');
  if (
    typeof p['bidCents'] !== 'number' ||
    !Number.isSafeInteger(p['bidCents']) ||
    p['bidCents'] < 0
  )
    return refuse('bank:bidCents');
  return commitOf(
    context,
    'bank-resolution-bid',
  )(
    handleBankResolutionBidCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms: resolution,
      regulator: prepared.terms.regulator!,
      ...(prepared.terms.depositInsurance === undefined
        ? {}
        : { insurance: prepared.terms.depositInsurance }),
      acquiringBankId: prepared.bankId,
      resolutionId: p['resolutionId'],
      bidCents: p['bidCents'],
    }),
  );
}

function pledgeEnforce(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = bankingOf(context)?.pledgeEnforcement;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['pledgeId'])) return refuse('pledge:pledgeId');
  if (p['method'] !== 'automatic-transfer' && p['method'] !== 'judicial-auction')
    return refuse('pledge:method');
  const lines: { commodity: string; quantity: number }[] = [];
  if (p['lines'] !== undefined) {
    if (!Array.isArray(p['lines'])) return refuse('pledge:lines');
    for (const line of p['lines'] as unknown[]) {
      if (
        !isRecord(line) ||
        !isName(line['commodity']) ||
        typeof line['quantity'] !== 'number' ||
        !(line['quantity'] > 0)
      )
        return refuse('pledge:lines');
      lines.push({ commodity: line['commodity'], quantity: line['quantity'] });
    }
  }
  if (p['placeId'] !== undefined && !isName(p['placeId'])) return refuse('pledge:placeId');
  const w1 = context.state.w1;
  if (w1 === undefined) return refuse('pledge:no-default-fact');
  const custody = context.definition.w3?.custody;
  return commitOf(
    context,
    'pledge-enforce',
  )(
    handlePledgeEnforceCommand({
      command: w3Command(context),
      projection: context.state.world,
      terms,
      ...(custody === undefined ? {} : { custody }),
      pledges: w1.pledges,
      loans: w1.loans,
      pledgeId: p['pledgeId'],
      method: p['method'],
      ...(lines.length === 0 ? {} : { lines }),
      ...(p['placeId'] === undefined ? {} : { placeId: p['placeId'] }),
      definition: context.definition,
    }),
  );
}

export const W4_BANKING_OPERATION_TABLE: Readonly<
  Record<string, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'bank.charter': bankCharter,
  'bank.account.open': bankAccountOpen,
  'bank.deposit': bankDeposit,
  'bank.withdraw': bankWithdraw,
  'bank.transfer': bankTransfer,
  'bank.term.open': bankTermOpen,
  'bank.term.close': bankTermClose,
  'bank.rates.post': bankRatesPost,
  'bank.loan.offer': bankLoanOffer,
  'bank.loan.accept': bankLoanAccept,
  'bank.loan.repay': bankLoanRepay,
  'bank.loan.writeoff': bankLoanWriteOff,
  'bank.dividend': bankDividend,
  'bank.statement': bankStatement,
  'bank.sheet': bankSheet,
  'bank.interbank.offer': bankInterbankOffer,
  'bank.interbank.accept': bankInterbankAccept,
  'bank.window.draw': bankWindowDraw,
  'bank.window.repay': bankWindowRepay,
  'bank.insurance.status': bankInsuranceStatus,
  'bank.resolution.bid': bankResolutionBid,
  'pledge.enforce': pledgeEnforce,
};
