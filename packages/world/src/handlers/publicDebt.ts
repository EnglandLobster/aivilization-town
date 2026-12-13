/**
 * `public-debt-v1` world handlers (RFC W3 §4 D7, invariants 2 and 7).
 *
 * Issuance needs a passed debt resolution of the constitution and room under the ceiling (checked
 * by the ledger and again by the higher law at execution). Subscriptions are real money into the
 * treasury: residents and enterprises pay from their balances; outside subscribers enter through
 * the boundary at the law's quote, never above the coupon. Debt service pays the registered holder
 * of each holding from the treasury before any discretionary spending; a shortfall defaults and
 * tightens; a default past the window brings receivership (the upper level pays the holders through
 * the boundary and is repaid first); paying everything back recovers the town.
 */
import { quoteExternalDebtRate } from '@aivilization/economy';
import {
  PUBLIC_DEBT_VERSION,
  decideDebtService,
  decidePublicDebtIssuance,
  decidePublicDebtSubscription,
  firstHigherLawViolation,
  institutionBudget,
  issuanceWithinLimits,
  publicDebtReading,
  publicSpendingAllowed,
  EMPTY_PUBLIC_DEBT_LEDGER,
  OUTSIDE_SUBSCRIBER_ID,
  UPPER_LEVEL_ID,
  type ConstitutionTerms,
  type HigherLawTerms,
  type PublicDebtIssuance,
  type PublicDebtLedger,
  type PublicDebtTerms,
} from '@aivilization/governance';
import type { WorldProjection } from '../projection';
import {
  readW3InstitutionState,
  type PublicDebtIssuedFact,
  type PublicDebtPaymentFact,
  type PublicDebtStatusFact,
  type PublicDebtSubscribedFact,
} from '../w3InstitutionSidecar';
import type { PublicSpendingRecordedPayload } from '../w3Events';
import { readW4MetroState } from '../w4MetroApplier';
import type { BankRegulatorTerms } from '@aivilization/credit';
import { commercialBankBondRefusal, commercialBankOf } from './banking';
import { claimPayee } from './claims';
import { constitutionStateOf } from './constitution';
import {
  COMMERCIAL_BANK_PARTY_PREFIX,
  TREASURY_PARTY_ID,
  eventBuilder,
  knownParty,
  partyBalance,
  rejected,
  sittingHoldersOf,
  transfer,
  type W3Command,
  type W3HandlerResult,
} from './custody';

function ledgerOf(projection: WorldProjection): PublicDebtLedger {
  return readW3InstitutionState(projection)?.publicDebt ?? EMPTY_PUBLIC_DEBT_LEDGER;
}

/**
 * Trailing twelve-month own revenue the ceiling reads. Under `tax-collection-v1` (W4 block Ⅱ, RFC
 * W4 §7) it is the fiscal ledger's last committed roll; before the first roll, and in every town
 * without the ledger, it is the opening calibration (v1), so a key-off town reads exactly as before.
 */
export function trailingOwnRevenue(terms: PublicDebtTerms, projection?: WorldProjection): number {
  const fiscal = projection === undefined ? undefined : readW4MetroState(projection)?.fiscal;
  if (fiscal?.lastRolledPeriod !== undefined) return fiscal.trailingRevenue;
  return terms.openingTrailingRevenue ?? 0;
}

export function handlePublicDebtIssueCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: PublicDebtTerms;
  readonly constitutionTerms: ConstitutionTerms;
  readonly higherLaw: HigherLawTerms;
  readonly resolutionId: string;
}): W3HandlerResult {
  const at = input.command.issuedAt;
  const { state } = constitutionStateOf(input.projection, input.constitutionTerms);
  if (
    !sittingHoldersOf(input.projection, 'issue-debt', at, input.constitutionTerms).includes(
      input.command.actorId,
    )
  )
    return rejected('public-debt:not-a-debt-office-holder');
  const measure = state.measures[input.resolutionId];
  if (
    measure === undefined ||
    measure.kind !== 'debt-resolution' ||
    measure.resolution === undefined
  )
    return rejected('public-debt:unknown-resolution');
  if (measure.usedBy !== undefined) return rejected('public-debt:resolution-already-used');
  const resolution = measure.resolution;
  const issuance: PublicDebtIssuance = {
    version: PUBLIC_DEBT_VERSION,
    issuanceId: `issuance:${input.resolutionId}`,
    principal: resolution.principal,
    couponBps: resolution.couponBps,
    termDays: resolution.termDays,
    purpose: [...resolution.purpose],
    authorizedBy: input.resolutionId,
    issuedAt: at,
  };
  const ledger = ledgerOf(input.projection);
  const revenue = trailingOwnRevenue(input.terms, input.projection);
  const reading = publicDebtReading(ledger, revenue);
  // Execution-stage higher-law check: borrowing only inside the ceiling and fully reserved.
  const violation = firstHigherLawViolation(
    input.higherLaw,
    {
      kind: 'debt',
      withinCeiling: issuanceWithinLimits(reading, issuance, input.terms),
      fullyReserved: true,
    },
    { current: state.components },
  );
  if (violation !== undefined) return rejected('public-debt:above-ceiling');
  const decided = decidePublicDebtIssuance(ledger, {
    issuance,
    resolutionPassed: measure.phase === 'passed',
    resolutionMatches: true,
    trailingRevenue: revenue,
    terms: input.terms,
    issuerId: TREASURY_PARTY_ID,
  });
  if (!decided.accepted) return rejected(`public-debt:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: PublicDebtIssuedFact = {
    issuance,
    bond: decided.value.bond,
    reading: publicDebtReading(
      { ...ledger, issues: { ...ledger.issues, [issuance.issuanceId]: decided.value } },
      revenue,
    ),
    issue: decided.value,
    resolutionId: input.resolutionId,
  };
  builder.push('PublicDebtIssued', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { issuanceId: issuance.issuanceId, principal: issuance.principal },
  };
}

/**
 * A resident or enterprise subscribes with its own money; the treasury receives it. Since W4.F a
 * commercial bank subscribes from its vault (`bank:<bankId>`, an officer acting with
 * `bank.liquidity`): reserves become a bond position on its book, gated by BC3 (D2, BC2–BC3).
 */
export function handlePublicDebtSubscribeCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly issuanceId: string;
  readonly subscriberId: string;
  readonly amount: number;
  /** The bank regulator terms; required when the subscriber is a commercial bank vault. */
  readonly bankRegulator?: BankRegulatorTerms;
}): W3HandlerResult {
  const bankId = input.subscriberId.startsWith(COMMERCIAL_BANK_PARTY_PREFIX)
    ? input.subscriberId.slice(COMMERCIAL_BANK_PARTY_PREFIX.length)
    : undefined;
  const bank = bankId === undefined ? undefined : commercialBankOf(input.projection, bankId);
  if (bankId !== undefined && bank === undefined) return rejected('public-debt:unknown-subscriber');
  if (
    bankId === undefined &&
    (!knownParty(input.projection, input.subscriberId) || input.subscriberId === TREASURY_PARTY_ID)
  )
    return rejected('public-debt:unknown-subscriber');
  const decided = decidePublicDebtSubscription(ledgerOf(input.projection), {
    issuanceId: input.issuanceId,
    subscriberId: input.subscriberId,
    amount: input.amount,
    payerBalance:
      bank === undefined ? partyBalance(input.projection, input.subscriberId) : bank.reservesCents,
    at: input.command.issuedAt,
  });
  if (!decided.accepted) return rejected(`public-debt:${decided.reason}`);
  if (bankId !== undefined) {
    const refusal = commercialBankBondRefusal(input.projection, {
      bankId,
      actorId: input.command.actorId,
      claimId: decided.value.claimId,
      amountCents: input.amount,
      regulator: input.bankRegulator,
    });
    if (refusal !== undefined) return rejected(refusal);
  }
  const builder = eventBuilder(input.command);
  const fact: PublicDebtSubscribedFact = {
    issuanceId: input.issuanceId,
    subscriberId: input.subscriberId,
    amount: input.amount,
    transaction: transfer(
      input.projection,
      `${input.command.id}:subscription`,
      'public-debt-subscription',
      input.subscriberId,
      [{ partyId: TREASURY_PARTY_ID, amount: input.amount }],
    )!,
    at: input.command.issuedAt,
    holding: decided.value,
  };
  builder.push('PublicDebtSubscribed', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { claimId: decided.value.claimId, holding: decided.value.principal },
  };
}

/** Outside subscribers buy only when the law's quote is at or below the coupon. */
export function handlePublicDebtPlaceOutsideCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: PublicDebtTerms;
  readonly constitutionTerms: ConstitutionTerms;
  readonly issuanceId: string;
  readonly amount: number;
}): W3HandlerResult {
  const law = input.terms.externalRateLaw;
  if (law === undefined) return rejected('public-debt:no-outside-rate-law');
  if (
    !sittingHoldersOf(
      input.projection,
      'issue-debt',
      input.command.issuedAt,
      input.constitutionTerms,
    ).includes(input.command.actorId)
  )
    return rejected('public-debt:not-a-debt-office-holder');
  const ledger = ledgerOf(input.projection);
  const reading = publicDebtReading(ledger, trailingOwnRevenue(input.terms, input.projection));
  const quote = quoteExternalDebtRate(law, {
    outstandingPrincipal: reading.outstandingPrincipal,
    trailingRevenue: reading.trailingRevenue,
    defaulted: ledger.status === 'defaulted' || ledger.status === 'receivership',
  });
  const decided = decidePublicDebtSubscription(ledger, {
    issuanceId: input.issuanceId,
    subscriberId: OUTSIDE_SUBSCRIBER_ID,
    amount: input.amount,
    payerBalance: Number.POSITIVE_INFINITY,
    at: input.command.issuedAt,
    outsideQuoteBps: quote.rateBps,
  });
  if (!decided.accepted) return rejected(`public-debt:${decided.reason}`);
  const builder = eventBuilder(input.command);
  const fact: PublicDebtSubscribedFact = {
    issuanceId: input.issuanceId,
    subscriberId: OUTSIDE_SUBSCRIBER_ID,
    amount: input.amount,
    transaction: transfer(
      input.projection,
      `${input.command.id}:outside-subscription`,
      'public-debt-outside-subscription',
      OUTSIDE_SUBSCRIBER_ID,
      [{ partyId: TREASURY_PARTY_ID, amount: input.amount }],
    )!,
    at: input.command.issuedAt,
    holding: decided.value,
  };
  builder.push('PublicDebtSubscribed', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { quoteBps: quote.rateBps, debtRatio: quote.debtRatio },
  };
}

/**
 * The debt-service cadence at `now`: every step the ledger decided, as facts at their own instant.
 * Returns the number of facts pushed.
 */
export function publicDebtServiceFacts(
  projection: WorldProjection,
  builder: ReturnType<typeof eventBuilder>,
  input: { readonly now: number; readonly terms: PublicDebtTerms; readonly commandId: string },
): number {
  const ledger = readW3InstitutionState(projection)?.publicDebt;
  if (ledger === undefined) return 0;
  const steps = decideDebtService(ledger, {
    treasury: projection.treasury ?? 0,
    now: input.now,
    terms: input.terms,
  });
  const before = builder.events.length;
  const essential = [...input.terms.essentialServices];
  for (const step of steps) {
    if (step.kind === 'pay') {
      const payer = step.by === 'treasury' ? TREASURY_PARTY_ID : UPPER_LEVEL_ID;
      for (const line of step.payment.lines) {
        const holderId = claimPayee(projection, line.claimId, line.subscriberId);
        const amount = line.coupon + line.principal;
        const fact: PublicDebtPaymentFact = {
          bondId: step.payment.issuanceId,
          holderId,
          coupon: line.coupon,
          principal: line.principal,
          transaction: transfer(
            projection,
            `${input.commandId}:debt-payment:${builder.events.length}`,
            'public-debt-payment',
            payer,
            [{ partyId: holderId, amount }],
          )!,
          at: step.payment.dueAt,
          issuanceId: step.payment.issuanceId,
          index: step.payment.index,
          claimId: line.claimId,
          by: step.by,
        };
        builder.push('PublicDebtPaymentMade', fact, step.payment.dueAt);
      }
      if (step.payment.lines.length === 0) {
        // A payment index with no holders (nothing subscribed) still settles its slot; it moves no
        // money, so the fact carries no transaction.
        // eslint-disable-next-line no-restricted-syntax -- a money-free slot fact, validated by the applier's optional transaction
        const fact = {
          bondId: step.payment.issuanceId,
          holderId: TREASURY_PARTY_ID,
          coupon: 0,
          principal: 0,
          at: step.payment.dueAt,
          issuanceId: step.payment.issuanceId,
          index: step.payment.index,
          by: step.by,
        } as unknown as PublicDebtPaymentFact;
        builder.push('PublicDebtPaymentMade', fact, step.payment.dueAt);
      }
    } else if (step.kind === 'default') {
      const reading = publicDebtReading(ledger, trailingOwnRevenue(input.terms, projection));
      builder.push(
        'PublicDebtDefaulted',
        {
          issuanceId: step.payment.issuanceId,
          reading: { ...reading, status: 'defaulted', defaultedAt: step.at },
          at: step.at,
        },
        step.at,
      );
      const tightening: PublicDebtStatusFact = {
        issuanceId: step.payment.issuanceId,
        status: 'defaulted',
        essentialServices: essential,
        at: step.at,
      };
      builder.push('PublicDebtTighteningStarted', tightening, step.at);
    } else if (step.kind === 'receivership') {
      const fact: PublicDebtStatusFact = {
        issuanceId: ledger.defaultedIssuanceId ?? '',
        status: 'receivership',
        essentialServices: essential,
        at: step.at,
        advance: step.advance,
      };
      builder.push('PublicDebtReceivershipStarted', fact, step.at);
    } else if (step.kind === 'repay-upper-level') {
      const fact: PublicDebtPaymentFact = {
        bondId: ledger.defaultedIssuanceId ?? 'receivership',
        holderId: UPPER_LEVEL_ID,
        coupon: 0,
        principal: step.amount,
        transaction: transfer(
          projection,
          `${input.commandId}:receiver-repayment:${builder.events.length}`,
          'public-debt-receiver-repayment',
          TREASURY_PARTY_ID,
          [{ partyId: UPPER_LEVEL_ID, amount: step.amount }],
        )!,
        at: step.at,
        issuanceId: ledger.defaultedIssuanceId ?? 'receivership',
        by: 'treasury',
        receiverRepayment: true,
      };
      builder.push('PublicDebtPaymentMade', fact, step.at);
    } else {
      const fact: PublicDebtStatusFact = {
        issuanceId: ledger.defaultedIssuanceId ?? '',
        status: 'recovered',
        essentialServices: essential,
        at: step.at,
      };
      builder.push('PublicDebtRecovered', fact, step.at);
    }
  }
  return builder.events.length - before;
}

/**
 * Spend from the treasury under the constitution: a sitting holder of `spend-budget` pays a payee
 * for a service, inside an institution's budget when one is named. While the town is in default
 * only debt service and the listed essential services may be funded (statutory tightening); the
 * higher law refuses spending beyond the treasury and paying oneself.
 */
export function handlePublicSpendCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: PublicDebtTerms;
  readonly constitutionTerms: ConstitutionTerms;
  readonly higherLaw: HigherLawTerms;
  readonly service: string;
  readonly payeeId: string;
  readonly amount: number;
  readonly institutionId?: string;
}): W3HandlerResult {
  const at = input.command.issuedAt;
  if (
    !sittingHoldersOf(input.projection, 'spend-budget', at, input.constitutionTerms).includes(
      input.command.actorId,
    )
  )
    return rejected('public-spend:not-a-budget-office-holder');
  if (!knownParty(input.projection, input.payeeId) || input.payeeId === TREASURY_PARTY_ID)
    return rejected('public-spend:unknown-payee');
  if (!(Number.isFinite(input.amount) && input.amount > 0)) return rejected('public-spend:amount');
  const sidecar = readW3InstitutionState(input.projection);
  if (!publicSpendingAllowed(sidecar?.publicDebt, input.service, input.terms))
    return rejected('public-spend:statutory-tightening');
  const { state } = constitutionStateOf(input.projection, input.constitutionTerms);
  if (input.institutionId !== undefined) {
    const budget = institutionBudget(state, input.institutionId);
    if (budget === undefined) return rejected('public-spend:unknown-institution');
    if ((sidecar?.spent?.[input.institutionId] ?? 0) + input.amount > budget + 1e-9)
      return rejected('public-spend:above-institution-budget');
  }
  const violation = firstHigherLawViolation(
    input.higherLaw,
    {
      kind: 'spend',
      amount: input.amount,
      treasuryBalance: partyBalance(input.projection, TREASURY_PARTY_ID),
      payeeId: input.payeeId,
      actorId: input.command.actorId,
    },
    { current: state.components },
  );
  if (violation !== undefined)
    return rejected(`public-spend:higher-law:${violation.ruleId}:${violation.reason}`);
  const builder = eventBuilder(input.command);
  const fact: PublicSpendingRecordedPayload = {
    spendingId: input.command.id,
    ...(input.institutionId === undefined ? {} : { institutionId: input.institutionId }),
    service: input.service,
    payeeId: input.payeeId,
    actorId: input.command.actorId,
    amount: input.amount,
    transaction: transfer(
      input.projection,
      `${input.command.id}:public-spending`,
      'public-spending',
      TREASURY_PARTY_ID,
      [{ partyId: input.payeeId, amount: input.amount }],
    )!,
    at,
  };
  builder.push('PublicSpendingRecorded', fact);
  return {
    status: 'accepted',
    events: builder.events,
    data: { service: input.service, amount: input.amount },
  };
}
