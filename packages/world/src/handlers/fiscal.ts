/**
 * `tax-collection-v1` world handlers (W4 block Ⅱ, RFC W4 §1 D10).
 *
 * The application edge of the fiscal ledger: it reads the committed state the governance decisions
 * need (a holding's latest committed sale in the W3 property registry, the holder of record, the
 * constitution's own rate table, the taxpayer's cash), calls the decision and returns the facts one
 * commit applies. It owns no rule. Monthly assessment covers only bases with no per-transaction
 * collector; withholding at the due date takes what the cash covers and the rest becomes an arrears
 * fact; the roll closes each month with the trailing twelve-month revenue the public debt reads.
 */
import { commercialBankOf } from './banking';
import {
  annualRateBps,
  committedHoldingValue,
  decidePropertyHoldingAssessment,
  decideTaxPayment,
  decideWithholding,
  dueAssessments,
  fiscalCalendar,
  fiscalPeriodIndex,
  fiscalPeriodLabel,
  monthRevenue,
  outstandingArrears,
  outstandingCents,
  rollFiscalRevenue,
  type ConstitutionTerms,
  type FiscalLedger,
  type TaxAssessment,
  type TaxCollectionTerms,
} from '@aivilization/governance';
import type { WorldProjection } from '../projection';
import { readW3InstitutionState } from '../w3InstitutionSidecar';
import { readW3PropertyProjection } from '../w3PropertyApplierState';
import { fiscalLedgerOf, readW4MetroState } from '../w4MetroApplier';
import type {
  FiscalRevenueRolledPayload,
  TaxArrearsRecordedPayload,
  TaxAssessedPayload,
  TaxPaidPayload,
} from '../w4MetroEvents';
import {
  TREASURY_PARTY_ID,
  eventBuilder,
  knownParty,
  partyBalance,
  rejected,
  transfer,
  type W3Command,
  type W3HandlerResult,
} from './custody';

type Builder = ReturnType<typeof eventBuilder>;

/** The constitution's rate table for a base, if the current constitution carries one. */
function constitutionRateTable(
  projection: WorldProjection,
  constitution: ConstitutionTerms | undefined,
  base: string,
): readonly { readonly from: number; readonly rateBps: number }[] | undefined {
  const components =
    readW3InstitutionState(projection)?.constitution?.components ??
    Object.fromEntries(
      (constitution?.openingComponents ?? []).map((component) => [
        component.componentId,
        component,
      ]),
    );
  const ids = Object.keys(components).sort();
  for (const id of ids) {
    const component = components[id] as
      | { readonly kind?: string; readonly taxBase?: string; readonly rateTable?: never }
      | undefined;
    if (component?.kind === 'tax-base' && component.taxBase === base) return component.rateTable;
  }
  return undefined;
}

/** The holder of record now: the W3 property record's holder when the holding names one. */
function holderOfRecord(
  projection: WorldProjection,
  holding: { readonly holderId: string; readonly propertyId?: string },
): string {
  if (holding.propertyId === undefined) return holding.holderId;
  return (
    readW3PropertyProjection(projection)?.property?.records[holding.propertyId]?.holderId ??
    holding.holderId
  );
}

/** `tax-assessment-month-start`: assess every registered holding for the month that starts. */
export function taxAssessmentFacts(
  projection: WorldProjection,
  builder: Builder,
  input: {
    readonly terms: TaxCollectionTerms;
    readonly constitution: ConstitutionTerms | undefined;
    readonly monthStart: number;
  },
): number {
  const { periodMs, basePeriod } = fiscalCalendar(input.terms);
  const period = fiscalPeriodLabel(fiscalPeriodIndex(input.monthStart, periodMs), basePeriod);
  let ledger: FiscalLedger = fiscalLedgerOf(projection);
  const table = constitutionRateTable(projection, input.constitution, 'property-holding');
  const lastPrices = readW3PropertyProjection(projection)?.property?.lastPrice ?? {};
  let count = 0;
  for (const registration of input.terms.openingRegister ?? []) {
    const holderId = holderOfRecord(projection, registration);
    if (!knownParty(projection, holderId) || holderId === TREASURY_PARTY_ID) continue;
    const sale =
      registration.propertyId === undefined ? undefined : lastPrices[registration.propertyId];
    const value = committedHoldingValue(registration, sale);
    const decided = decidePropertyHoldingAssessment({
      terms: input.terms,
      ledger,
      holding: { ...registration, holderId },
      value,
      rateBps: annualRateBps({
        ...(table === undefined ? {} : { rateTable: table }),
        ...(input.terms.propertyHolding === undefined
          ? {}
          : { fallbackBps: input.terms.propertyHolding.annualRateBps }),
        value: value.value,
      }),
      period,
      assessedAt: input.monthStart,
    });
    if (!decided.accepted) continue;
    const payload: TaxAssessedPayload = { assessment: decided.value, at: input.monthStart };
    builder.push('TaxAssessed', payload, input.monthStart);
    ledger = {
      ...ledger,
      assessments: { ...ledger.assessments, [decided.value.assessmentId]: decided.value },
    };
    count += 1;
  }
  return count;
}

function revenuePeriodAt(terms: TaxCollectionTerms, at: number): string {
  const { periodMs, basePeriod } = fiscalCalendar(terms);
  return fiscalPeriodLabel(fiscalPeriodIndex(at, periodMs), basePeriod);
}

function taxTransfer(
  projection: WorldProjection,
  transactionId: string,
  payerId: string,
  amount: number,
) {
  return transfer(projection, transactionId, 'tax-collection', payerId, [
    { partyId: TREASURY_PARTY_ID, amount },
  ]);
}

/**
 * `tax-due-day-end`: statutory withholding of every assessment due by the midnight reached. The
 * taxpayer's cash covers what it can (a `TaxPaid`); the rest is a `TaxArrearsRecorded` default fact.
 */
export function taxWithholdingFacts(
  projection: WorldProjection,
  builder: Builder,
  input: { readonly terms: TaxCollectionTerms; readonly at: number; readonly commandId: string },
): number {
  const ledger = fiscalLedgerOf(projection);
  const cash = new Map<string, number>();
  let count = 0;
  for (const assessment of dueAssessments(ledger, input.at)) {
    // A commercial bank pays from its vault `bank:<bankId>` (its cash is its reserves, W4.F).
    const bank = commercialBankOf(projection, assessment.taxpayerId);
    const payer = bank === undefined ? assessment.taxpayerId : `bank:${bank.bankId}`;
    if (bank === undefined && !knownParty(projection, payer)) continue;
    const available =
      cash.get(payer) ??
      (bank === undefined ? partyBalance(projection, payer) : bank.reservesCents);
    const decided = decideWithholding({
      ledger,
      assessmentId: assessment.assessmentId,
      cash: available,
    });
    if (decided === undefined) continue;
    if (decided.withheld > 0) {
      const transaction = taxTransfer(
        projection,
        `${input.commandId}:${assessment.assessmentId}:withheld`,
        payer,
        decided.withheld,
      );
      if (transaction !== undefined) {
        const payload: TaxPaidPayload = {
          assessmentId: assessment.assessmentId,
          taxpayerId: assessment.taxpayerId,
          base: assessment.base,
          period: assessment.period,
          amount: decided.withheld,
          transaction,
          at: input.at,
          revenuePeriod: revenuePeriodAt(input.terms, input.at),
          collection: 'withheld',
        };
        builder.push('TaxPaid', payload, input.at);
        cash.set(payer, available - decided.withheld);
        count += 1;
      }
    }
    if (decided.arrears > 0) {
      const payload: TaxArrearsRecordedPayload = {
        assessmentId: assessment.assessmentId,
        taxpayerId: assessment.taxpayerId,
        base: assessment.base,
        amount: assessment.amount,
        outstanding: decided.arrears,
        at: input.at,
      };
      builder.push('TaxArrearsRecorded', payload, input.at);
      count += 1;
    }
  }
  return count;
}

/** `fiscal-revenue-month-end`: close the month that ended at `monthStart`. */
export function fiscalRevenueRollFacts(
  projection: WorldProjection,
  builder: Builder,
  input: { readonly terms: TaxCollectionTerms; readonly monthStart: number },
): number {
  const { periodMs, basePeriod } = fiscalCalendar(input.terms);
  const closedIndex = fiscalPeriodIndex(input.monthStart, periodMs) - 1;
  const ledger = fiscalLedgerOf(projection);
  const firstIndex = ledger.firstIndex ?? 0;
  if (closedIndex < firstIndex) return 0;
  const roll = rollFiscalRevenue({
    ledger,
    closedIndex,
    basePeriod,
    openingAnnualRevenue: input.terms.openingAnnualRevenue,
    firstIndex,
  });
  if (ledger.lastRolledPeriod === roll.period) return 0;
  const payload: FiscalRevenueRolledPayload = { ...roll, at: input.monthStart };
  builder.push('FiscalRevenueRolled', payload, input.monthStart);
  return 1;
}

/** `tax.pay`: the taxpayer pays (part of) an assessment before withholding falls due. */
export function handleTaxPayCommand(input: {
  readonly command: W3Command;
  readonly projection: WorldProjection;
  readonly terms: TaxCollectionTerms;
  readonly assessmentId: string;
  readonly amount?: number;
}): W3HandlerResult {
  const ledger = fiscalLedgerOf(input.projection);
  // The taxpayer pays; the owner of an enterprise taxpayer pays from the enterprise's cash.
  const taxpayer = ledger.assessments[input.assessmentId]?.taxpayerId;
  const actor = input.command.actorId;
  const payer =
    taxpayer !== undefined && input.projection.enterprises[taxpayer]?.ownerAgentId === actor
      ? taxpayer
      : actor;
  const decided = decideTaxPayment({
    ledger,
    assessmentId: input.assessmentId,
    payerId: payer,
    ...(input.amount === undefined ? {} : { amount: input.amount }),
    cash: partyBalance(input.projection, payer),
  });
  if (!decided.accepted) return rejected(decided.reason);
  const transaction = taxTransfer(
    input.projection,
    `${input.command.id}:tax-pay`,
    payer,
    decided.value.amount,
  );
  if (transaction === undefined) return rejected('tax:nothing-due');
  const assessment = decided.value.assessment;
  const builder = eventBuilder(input.command);
  const payload: TaxPaidPayload = {
    assessmentId: assessment.assessmentId,
    taxpayerId: payer,
    base: assessment.base,
    period: assessment.period,
    amount: decided.value.amount,
    transaction,
    at: input.command.issuedAt,
    revenuePeriod: revenuePeriodAt(input.terms, input.command.issuedAt),
    collection: 'voluntary',
  };
  builder.push('TaxPaid', payload);
  const remaining = outstandingCents(ledger, assessment.assessmentId) - decided.value.amount;
  return {
    status: 'accepted',
    events: builder.events,
    data: {
      assessmentId: assessment.assessmentId,
      paid: decided.value.amount,
      outstanding: Math.max(0, remaining),
    },
  };
}

/** The taxpayers a resident answers for: themself and every enterprise they own. */
export function taxpayersOf(projection: WorldProjection, residentId: string): readonly string[] {
  return [
    residentId,
    ...Object.values(projection.enterprises)
      .filter((enterprise) => enterprise.ownerAgentId === residentId)
      .map((enterprise) => enterprise.enterpriseId)
      .sort(),
  ];
}

/** A taxpayer's own statement: assessments, payments and arrears (optionally one period). */
export function taxStatementOf(
  projection: WorldProjection,
  taxpayerId: string,
  period?: string,
): {
  readonly assessments: readonly (TaxAssessment & {
    readonly paid: number;
    readonly outstanding: number;
    readonly inArrears: boolean;
  })[];
  readonly arrears: number;
} {
  const ledger = fiscalLedgerOf(projection);
  const assessments = Object.values(ledger.assessments)
    .filter(
      (assessment) =>
        assessment.taxpayerId === taxpayerId &&
        (period === undefined || assessment.period === period),
    )
    .sort((a, b) => a.assessmentId.localeCompare(b.assessmentId, 'en'))
    .map((assessment) => ({
      ...assessment,
      paid: ledger.paid?.[assessment.assessmentId] ?? 0,
      outstanding: outstandingCents(ledger, assessment.assessmentId),
      inArrears: ledger.arrears[assessment.assessmentId] !== undefined,
    }));
  const arrears = outstandingArrears(ledger, taxpayerId).reduce(
    (sum, claim) => sum + claim.cents,
    0,
  );
  return { assessments, arrears };
}

/** The published fiscal ledger: monthly revenue by base, the rolled total and total arrears. */
export function fiscalLedgerReading(
  projection: WorldProjection,
  terms: TaxCollectionTerms,
  period?: string,
): {
  readonly trailingRevenue: number;
  readonly coveredMonths: number;
  readonly lastRolledPeriod?: string;
  readonly months: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly arrearsOutstanding: number;
  readonly openingAnnualRevenue: number;
} {
  const ledger = fiscalLedgerOf(projection);
  const periods = Object.keys(ledger.revenueByMonth)
    .filter((key) => period === undefined || key === period)
    .sort();
  let arrears = 0;
  for (const assessmentId of Object.keys(ledger.arrears))
    arrears += outstandingCents(ledger, assessmentId);
  return {
    trailingRevenue: ledger.trailingRevenue,
    coveredMonths: ledger.coveredMonths ?? 0,
    ...(ledger.lastRolledPeriod === undefined ? {} : { lastRolledPeriod: ledger.lastRolledPeriod }),
    months: Object.fromEntries(periods.map((key) => [key, monthRevenue(ledger, key)])),
    arrearsOutstanding: arrears,
    openingAnnualRevenue: terms.openingAnnualRevenue,
  };
}

/**
 * The trailing own revenue the public-debt ceiling reads under `tax-collection-v1`: the last roll,
 * or the opening calibration before the first roll. `undefined` when the town keeps no ledger.
 */
export function rolledTrailingRevenue(
  projection: WorldProjection,
  terms: TaxCollectionTerms | undefined,
): number | undefined {
  const fiscal = readW4MetroState(projection)?.fiscal;
  if (terms === undefined || fiscal === undefined) return undefined;
  // No month closed yet: the ledger has no committed history, so the calibration stands.
  return fiscal.lastRolledPeriod === undefined
    ? terms.openingAnnualRevenue
    : fiscal.trailingRevenue;
}

/** Outstanding tax claims against a debtor, in cents, each resting on its arrears fact. */
export function fiscalTaxClaims(
  projection: WorldProjection,
  debtorId: string,
): readonly { readonly claimId: string; readonly cents: number; readonly factId: string }[] {
  return outstandingArrears(fiscalLedgerOf(projection), debtorId).map((claim) => ({
    claimId: `tax-claim:${claim.assessmentId}`,
    cents: claim.cents,
    factId: `tax-arrears:${claim.assessmentId}`,
  }));
}
