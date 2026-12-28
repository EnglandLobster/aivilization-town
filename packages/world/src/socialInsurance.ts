/**
 * `social-insurance-v1`: one social-insurance account separate from the treasury, and one set of
 * benefits paid from it (pension, clinic reimbursement, work injury, loss-of-capacity grant).
 *
 * Money never comes into existence here (AGENTS.md §5):
 * - contributions move existing money from an employee and their firm into the social-insurance
 *   account; an employer's share that firm cash cannot cover is booked as firm arrears, never as a
 *   negative balance;
 * - benefits move money from the social-insurance account to the resident. When the fund is short,
 *   the treasury tops it up by a balanced domestic transfer limited to treasury cash; what neither
 *   fund can pay is booked as benefit arrears owed to that resident and paid later.
 *
 * Decisions are pure functions of `(world, terms, ...)`. Appliers re-check the carried balanced
 * transactions and final values on the pre-state and move balances; replay never re-decides.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  assertMoneySupplyDelta,
  createAccountingTransaction,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import {
  PENSION_PERIOD_MS,
  SOCIAL_INSURANCE_TERMS_VERSION,
  assertSocialInsuranceTerms,
  type SocialInsuranceTerms,
} from '@aivilization/society';
import type { TownDefinition } from './townDefinition';
import { townRuleValue, type TownRulesTerms } from './townRules';
import type { WorldEventOf } from './events';
import type { WorldProjection } from './projection';

export const SOCIAL_INSURANCE_STATE_VERSION = 'social-insurance-state-v1' as const;

/** The social-insurance fund's own circulating account, separate from `treasury:public-treasury`. */
export const SOCIAL_INSURANCE_ACCOUNT = economicAccount('social-insurance', 'town');
export const SOCIAL_INSURANCE_ACCOUNT_ID = SOCIAL_INSURANCE_ACCOUNT.accountId;

export const TOP_UP_REASON = 'social-insurance-treasury-top-up';
export const FIRM_ARREARS_REASON = 'social-insurance-firm-arrears';

export const SOCIAL_INSURANCE_BENEFIT_REASON = {
  medical: 'social-insurance-medical',
  'work-injury': 'social-insurance-work-injury',
  disability: 'social-insurance-disability',
  pension: 'social-insurance-pension',
  arrears: 'social-insurance-arrears',
} as const;

export type SocialInsuranceBenefitKind = keyof typeof SOCIAL_INSURANCE_BENEFIT_REASON;

export type SocialInsuranceState = {
  readonly version: typeof SOCIAL_INSURANCE_STATE_VERSION;
  /** Cash held in the social-insurance account, in whole cents. */
  readonly balanceCents: number;
  readonly treasuryTopUpsCents: number;
  /** Cumulative personal contributions withheld from each resident's wages, in whole cents. */
  readonly personalContributedCents: Readonly<Record<string, number>>;
  /** Benefits due to each resident that neither fund could pay yet, in whole cents. */
  readonly owedBenefitCents: Readonly<Record<string, number>>;
  /** Employer contributions a firm could not pay in cash yet, in whole cents. */
  readonly firmArrearsCents: Readonly<Record<string, number>>;
  /** Last pension period index settled per resident (retirement instant is index 0). */
  readonly pensionSettledIndex: Readonly<Record<string, number>>;
};

export function initialSocialInsuranceState(): SocialInsuranceState {
  return {
    version: SOCIAL_INSURANCE_STATE_VERSION,
    balanceCents: 0,
    treasuryTopUpsCents: 0,
    personalContributedCents: {},
    owedBenefitCents: {},
    firmArrearsCents: {},
    pensionSettledIndex: {},
  };
}

export function readSocialInsuranceState(world: WorldProjection): SocialInsuranceState {
  return world.socialInsurance ?? initialSocialInsuranceState();
}

export function writeSocialInsuranceState(
  world: WorldProjection,
  state: SocialInsuranceState,
): WorldProjection {
  return { ...world, socialInsurance: state };
}

/** Definition rule keys holding social-insurance rates and benefits; public decisions set them. */
export const SOCIAL_INSURANCE_RULE_KEYS = {
  employeeRate: 'social_ins.employeeRate',
  employerRate: 'social_ins.employerRate',
  medicalReimburseRate: 'social_ins.medicalReimburseRate',
  workInjuryPayRate: 'social_ins.workInjuryPayRate',
  disabilityMinIncapacityDays: 'social_ins.disabilityMinIncapacityDays',
  disabilityGrantCents: 'social_ins.disabilityGrant',
  pensionMonthlyCents: 'social_ins.pensionMonthly',
} as const;

export { PENSION_PERIOD_MS };

/** Current social-insurance terms from definition town rules, or undefined where the town has none. */
export function socialInsuranceTermsOf(
  definition: TownDefinition | undefined,
  world: WorldProjection,
): SocialInsuranceTerms | undefined {
  const rules: TownRulesTerms | undefined = definition?.gen2?.townRules;
  if (
    rules === undefined ||
    !rules.rules.some((rule) => rule.key === SOCIAL_INSURANCE_RULE_KEYS.employeeRate)
  )
    return undefined;
  const value = (key: string): number => Number(townRuleValue(rules, world, key));
  const terms: SocialInsuranceTerms = {
    version: SOCIAL_INSURANCE_TERMS_VERSION,
    employeeRate: value(SOCIAL_INSURANCE_RULE_KEYS.employeeRate) / 100,
    employerRate: value(SOCIAL_INSURANCE_RULE_KEYS.employerRate) / 100,
    medicalReimburseRate: value(SOCIAL_INSURANCE_RULE_KEYS.medicalReimburseRate) / 100,
    workInjuryPayRate: value(SOCIAL_INSURANCE_RULE_KEYS.workInjuryPayRate) / 100,
    disabilityMinIncapacityDays: value(SOCIAL_INSURANCE_RULE_KEYS.disabilityMinIncapacityDays),
    disabilityGrantCents: value(SOCIAL_INSURANCE_RULE_KEYS.disabilityGrantCents),
    pensionMonthlyCents: value(SOCIAL_INSURANCE_RULE_KEYS.pensionMonthlyCents),
  };
  assertSocialInsuranceTerms(terms);
  return terms;
}

/** Insured residents: currently on an active firm's staff, or have paid personal social insurance before. */
export function isSocialInsuranceInsured(
  world: WorldProjection,
  residentId: string,
  state: SocialInsuranceState = readSocialInsuranceState(world),
): boolean {
  if ((state.personalContributedCents[residentId] ?? 0) > 0) return true;
  return Object.values(world.enterprises).some(
    (firm) =>
      firm.status === 'active' && firm.employeeAgentIds.some((id) => String(id) === residentId),
  );
}

export type SocialInsuranceBenefitPaidPayload = {
  readonly benefitId: string;
  readonly kind: SocialInsuranceBenefitKind;
  readonly residentId: string;
  /** New benefit accrued by this event (0 for a pure arrears repayment). */
  readonly benefitCents: number;
  /** Cash actually paid from social insurance to the resident now. */
  readonly amount: number;
  /** Treasury cash paid into social insurance right before, to fund this payout. */
  readonly topUpCents: number;
  /** Total benefit debt still owed to this resident after this event (final value). */
  readonly owedCents: number;
  readonly pensionSettledIndex?: number;
  readonly at: number;
  readonly transaction?: AccountingTransaction;
  readonly topUpTransaction?: AccountingTransaction;
};

export type SocialInsuranceFirmPaidPayload = {
  readonly firmId: string;
  readonly amount: number;
  /** Employer contribution arrears the firm still owes after this event (final value). */
  readonly arrearsCents: number;
  readonly at: number;
  readonly transaction: AccountingTransaction;
};

/**
 * Plan one social benefit payment from `world` (with current fund balance, treasury cash and prior
 * debt). The fund pays first; treasury tops up what is missing from its own cash; any remainder
 * stays owed to the resident. Nothing is minted and neither account can go below zero.
 */
export function socialInsuranceBenefitEvent(input: {
  readonly world: WorldProjection;
  readonly benefitId: string;
  readonly eventId: string;
  readonly simulationId: string;
  readonly sequence: number;
  readonly at: number;
  readonly kind: SocialInsuranceBenefitKind;
  readonly residentId: string;
  readonly benefitCents: number;
  readonly pensionSettledIndex?: number;
  readonly commandId?: string;
}): WorldEventOf<'SocialInsuranceBenefitPaid'> {
  const si = readSocialInsuranceState(input.world);
  const prevOwed = si.owedBenefitCents[input.residentId] ?? 0;
  const liability = prevOwed + input.benefitCents;
  const treasuryCash = Math.max(0, Math.floor(input.world.treasury ?? 0));
  const topUpCents = Math.min(Math.max(0, liability - si.balanceCents), treasuryCash);
  const amount = Math.min(liability, si.balanceCents + topUpCents);
  const owedCents = liability - amount;
  const reason = SOCIAL_INSURANCE_BENEFIT_REASON[input.kind];
  const transaction =
    amount > 0
      ? createMoneyTransfer({
          transactionId: `${input.eventId}:benefit`,
          reason,
          from: SOCIAL_INSURANCE_ACCOUNT,
          to: economicAccount('agent', input.residentId),
          amount,
        })
      : undefined;
  const topUpTransaction =
    topUpCents > 0
      ? createMoneyTransfer({
          transactionId: `${input.eventId}:top-up`,
          reason: TOP_UP_REASON,
          from: economicAccount('treasury', 'public-treasury'),
          to: SOCIAL_INSURANCE_ACCOUNT,
          amount: topUpCents,
        })
      : undefined;
  const payload: SocialInsuranceBenefitPaidPayload = {
    benefitId: input.benefitId,
    kind: input.kind,
    residentId: input.residentId,
    benefitCents: input.benefitCents,
    amount,
    topUpCents,
    owedCents,
    ...(input.pensionSettledIndex === undefined
      ? {}
      : { pensionSettledIndex: input.pensionSettledIndex }),
    at: input.at,
    ...(transaction === undefined ? {} : { transaction }),
    ...(topUpTransaction === undefined ? {} : { topUpTransaction }),
  };
  return createEventEnvelope({
    id: input.eventId,
    simulationId: input.simulationId,
    commandId: input.commandId ?? input.benefitId,
    type: 'SocialInsuranceBenefitPaid' as const,
    occurredAt: input.at,
    sequence: input.sequence,
    payload,
  }) as WorldEventOf<'SocialInsuranceBenefitPaid'>;
}

/** Collect employer social-insurance arrears from a firm's cash, only up to what it holds. */
export function socialInsuranceFirmArrearsEvent(input: {
  readonly limitCents?: number;
  readonly world: WorldProjection;
  readonly firmId: string;
  readonly eventId: string;
  readonly simulationId: string;
  readonly sequence: number;
  readonly at: number;
}): WorldEventOf<'SocialInsuranceFirmPaid'> | undefined {
  const firm = input.world.enterprises[input.firmId];
  const prevArrears = readSocialInsuranceState(input.world).firmArrearsCents[input.firmId] ?? 0;
  if (firm === undefined || prevArrears <= 0) return undefined;
  const amount = Math.min(
    input.limitCents ?? prevArrears,
    prevArrears,
    Math.max(0, Math.floor(firm.balance)),
  );
  if (amount <= 0) return undefined;
  const transaction = createMoneyTransfer({
    transactionId: `${input.eventId}:firm-arrears`,
    reason: FIRM_ARREARS_REASON,
    from: economicAccount('enterprise', input.firmId),
    to: SOCIAL_INSURANCE_ACCOUNT,
    amount,
  });
  const payload: SocialInsuranceFirmPaidPayload = {
    firmId: input.firmId,
    amount,
    arrearsCents: prevArrears - amount,
    at: input.at,
    transaction,
  };
  return createEventEnvelope({
    id: input.eventId,
    simulationId: input.simulationId,
    commandId: input.eventId,
    type: 'SocialInsuranceFirmPaid' as const,
    occurredAt: input.at,
    sequence: input.sequence,
    payload,
  }) as WorldEventOf<'SocialInsuranceFirmPaid'>;
}

const nonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function assertTransfer(
  tx: AccountingTransaction | undefined,
  reason: string,
  fromAccountId: string,
  fromSector: string,
  toAccountId: string,
  toSector: string,
  amount: number,
  code: string,
): void {
  if (amount === 0) {
    if (tx !== undefined) throw new Error(code);
    return;
  }
  if (tx === undefined || tx.reason !== reason) throw new Error(code);
  assertMoneySupplyDelta({ transaction: tx, moneySupplyDelta: 0 });
  const txChecked = createAccountingTransaction(tx);
  if (txChecked.entries.length !== 2) throw new Error(code);
  const [debit, credit] = txChecked.entries;
  if (
    debit?.account.accountId !== fromAccountId ||
    debit.account.sector !== fromSector ||
    debit.amount !== -amount ||
    credit?.account.accountId !== toAccountId ||
    credit.account.sector !== toSector ||
    credit.amount !== amount
  )
    throw new Error(code);
}

export function applySocialInsuranceBenefitProjection(
  world: WorldProjection,
  event: WorldEventOf<'SocialInsuranceBenefitPaid'>,
): WorldProjection {
  const p = event.payload;
  const agent = world.agents[p.residentId];
  if (
    agent === undefined ||
    p.at !== event.occurredAt ||
    ![p.benefitCents, p.amount, p.topUpCents, p.owedCents].every(nonNegativeInt)
  )
    throw new Error('social-benefit-payload-invalid');
  const si = readSocialInsuranceState(world);
  const prevOwed = si.owedBenefitCents[p.residentId] ?? 0;
  if (p.owedCents !== prevOwed + p.benefitCents - p.amount || p.owedCents < 0)
    throw new Error('social-benefit-owed-mismatch');
  const nextBalance = si.balanceCents + p.topUpCents - p.amount;
  if (nextBalance < 0) throw new Error('social-benefit-fund-overdrawn');
  assertTransfer(
    p.topUpTransaction,
    TOP_UP_REASON,
    'treasury:public-treasury',
    'treasury',
    SOCIAL_INSURANCE_ACCOUNT_ID,
    SOCIAL_INSURANCE_ACCOUNT.sector,
    p.topUpCents,
    'social-benefit-top-up-transaction',
  );
  assertTransfer(
    p.transaction,
    SOCIAL_INSURANCE_BENEFIT_REASON[p.kind],
    SOCIAL_INSURANCE_ACCOUNT_ID,
    SOCIAL_INSURANCE_ACCOUNT.sector,
    `agent:${p.residentId}`,
    'agent',
    p.amount,
    'social-benefit-transaction',
  );
  if (p.topUpCents > 0 && (world.treasury ?? 0) < p.topUpCents)
    throw new Error('social-benefit-treasury-overdrawn');
  const owedBenefitCents = { ...si.owedBenefitCents };
  if (p.owedCents > 0) owedBenefitCents[p.residentId] = p.owedCents;
  else delete owedBenefitCents[p.residentId];
  const next: WorldProjection = {
    ...world,
    ...(world.treasury !== undefined || p.topUpCents > 0
      ? { treasury: (world.treasury ?? 0) - p.topUpCents }
      : {}),
    agents: {
      ...world.agents,
      [p.residentId]: { ...agent, balance: agent.balance + p.amount },
    },
  };
  return writeSocialInsuranceState(next, {
    ...si,
    balanceCents: nextBalance,
    treasuryTopUpsCents: si.treasuryTopUpsCents + p.topUpCents,
    owedBenefitCents,
    ...(p.pensionSettledIndex === undefined
      ? {}
      : {
          pensionSettledIndex: {
            ...si.pensionSettledIndex,
            [p.residentId]: Math.max(
              si.pensionSettledIndex[p.residentId] ?? -1,
              p.pensionSettledIndex,
            ),
          },
        }),
  });
}

export function applySocialInsuranceFirmProjection(
  world: WorldProjection,
  event: WorldEventOf<'SocialInsuranceFirmPaid'>,
): WorldProjection {
  const p = event.payload;
  const firm = world.enterprises[p.firmId];
  if (
    firm === undefined ||
    p.at !== event.occurredAt ||
    !nonNegativeInt(p.amount) ||
    p.amount === 0
  )
    throw new Error('social-firm-payment-invalid');
  const si = readSocialInsuranceState(world);
  const prevArrears = si.firmArrearsCents[p.firmId] ?? 0;
  if (p.arrearsCents !== prevArrears - p.amount || p.arrearsCents < 0)
    throw new Error('social-firm-arrears-mismatch');
  assertTransfer(
    p.transaction,
    FIRM_ARREARS_REASON,
    `enterprise:${p.firmId}`,
    'enterprise',
    SOCIAL_INSURANCE_ACCOUNT_ID,
    SOCIAL_INSURANCE_ACCOUNT.sector,
    p.amount,
    'social-firm-transaction',
  );
  if (firm.balance < p.amount) throw new Error('social-firm-cash-short');
  const firmArrearsCents = { ...si.firmArrearsCents };
  if (p.arrearsCents > 0) firmArrearsCents[p.firmId] = p.arrearsCents;
  else delete firmArrearsCents[p.firmId];
  const next: WorldProjection = {
    ...world,
    enterprises: {
      ...world.enterprises,
      [p.firmId]: { ...firm, balance: firm.balance - p.amount },
    },
  };
  return writeSocialInsuranceState(next, {
    ...si,
    balanceCents: si.balanceCents + p.amount,
    firmArrearsCents,
  });
}
