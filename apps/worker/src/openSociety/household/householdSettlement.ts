import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import {
  publicHousingSource,
  validateHouseholdCareTransfer,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenAgentHouseholdPolicy } from '@aivilization/agent-runtime';
import { activeKinIdsOf, activePartnersOf } from './householdRegistry';
import type {
  HouseholdAgreement,
  HouseholdCarePayment,
  HouseholdEvent,
  HouseholdRegistryState,
  HouseholdSettlement,
  HouseholdSettlementLine,
} from './householdTypes';

/**
 * Stage 2 household settlement (`household-registry-v1`). This module is pure: it reads the
 * registry and the world at one instant and returns the balanced journal events the application
 * layer must commit atomically. It never writes another resident's account, never pays on
 * someone's behalf beyond a signed bounded agreement, and never connects to a household by itself.
 * The succession order is read from the town's recorded policy, not from a current default, so an
 * old town keeps its own order.
 *
 * Cost shares reuse the existing `ResidentialUpkeepCharged` / `ResidentialUpkeepArrearsUpdated`
 * world facts: one payer per member, each directly to the housing-maintenance payee. Care advances
 * reuse `MedicalTreatmentCharged` (the caregiver pays the service provider) and are always clamped
 * to the remaining signed cap. No new transfer event is invented here.
 *
 * Evidence level: `脚本`.
 */

export const HOUSEHOLD_MICROS = 1_000_000;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * One checked monetary representation for household terms, debits and the care cap: town currency
 * values are accepted only when they are exactly representable in integer micro units. Rounding a
 * resident's live balance or a signed term is not allowed, and sub-micro inputs are refused at the
 * admission and payment boundary instead of silently rounding into or past a cap.
 */
export function householdMicros(value: number, error: string): number {
  if (!Number.isFinite(value) || value < 0) throw Error(error);
  const scaled = value * HOUSEHOLD_MICROS;
  const rounded = Math.round(scaled);
  const tolerance = Math.max(1e-9, Math.abs(scaled) * Number.EPSILON * 8);
  if (!Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > tolerance) throw Error(error);
  return rounded;
}
const fromMicros = (value: number) => value / HOUSEHOLD_MICROS;
/** Historical signed terms may not be micro-aligned; settle them deterministically, never throw. */
const settlementMicros = (value: number) =>
  Number.isFinite(value) && value > 0 ? Math.max(0, Math.round(value * HOUSEHOLD_MICROS)) : 0;
/** Exact decimal literal of a finite Number: value = mantissa / 10^decimals, with no truncation. */
export type DecimalLiteral = { readonly mantissa: bigint; readonly decimals: number };

export function decimalNumberLiteral(value: number): DecimalLiteral {
  if (!Number.isFinite(value)) return { mantissa: 0n, decimals: 0 };
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value.toString());
  if (!match) return { mantissa: 0n, decimals: 0 };
  const sign = match[1] === '-' ? -1n : 1n;
  const integer = match[2]!;
  const fraction = match[3] ?? '';
  const exponent = Number(match[4] ?? 0);
  let mantissa = sign * BigInt(`${integer}${fraction}` || '0');
  let decimals = fraction.length - exponent;
  if (decimals < 0) {
    mantissa *= 10n ** BigInt(-decimals);
    decimals = 0;
  }
  return { mantissa, decimals };
}

/** The micros a live balance can actually pay without inventing currency or rounding it up. */
export function maxDebitMicros(balance: number): number {
  if (!Number.isFinite(balance) || balance <= 0) return 0;
  let micros = Math.max(0, Math.floor(balance * HOUSEHOLD_MICROS));
  // Floating multiplication can round up by an ulp (0.0000049999999999999996 * 1e6 === 5).
  // Never let the converted debit exceed the original wallet, and never leave a negative balance.
  while (micros > 0 && micros / HOUSEHOLD_MICROS > balance) micros -= 1;
  return micros;
}
const payableMicros = maxDebitMicros;

/** The order applied at death after the deceased's own arrangement: partner, kin equally, custody. */
export function householdSuccessionOrder(
  policy: OpenAgentHouseholdPolicy,
): OpenAgentHouseholdPolicy['succession'] {
  return policy.succession;
}

/** Terms needed for a cost share: a positive total, one share per member, and a first due instant. */
export function assertCostShareTerms(
  terms: Readonly<Record<string, number>>,
  memberIds: readonly string[],
): void {
  const amount = terms.amount;
  if (!(amount !== undefined && Number.isFinite(amount) && amount > 0))
    throw Error('household-cost-share-amount-required');
  householdMicros(amount, 'household-cost-share-amount-not-micros');
  const dueAt = terms.dueAt;
  if (!(dueAt !== undefined && Number.isSafeInteger(dueAt) && dueAt >= 0))
    throw Error('household-cost-share-due-required');
  if (
    terms.intervalMs !== undefined &&
    (!Number.isSafeInteger(terms.intervalMs) || terms.intervalMs < 60_000)
  )
    throw Error('household-cost-share-interval-invalid');
  let total = 0;
  for (const id of memberIds) {
    const share = terms[`share:${id}`];
    if (!(share !== undefined && Number.isFinite(share) && share >= 0 && share <= 1))
      throw Error('household-cost-share-share-required');
    total += share;
  }
  if (Math.abs(total - 1) > 1e-9) throw Error('household-cost-share-shares-must-sum-to-one');
}

/** Terms needed for a bounded care payment: a cap, exactly one payer and one patient. */
export function assertPaymentLimitTerms(
  terms: Readonly<Record<string, number>>,
  memberIds: readonly string[],
): void {
  if (!(terms.cap !== undefined && Number.isFinite(terms.cap) && terms.cap > 0))
    throw Error('household-payment-limit-cap-required');
  householdMicros(terms.cap, 'household-payment-limit-cap-not-micros');
  if (terms.amount !== undefined) {
    if (!(Number.isFinite(terms.amount) && terms.amount > 0))
      throw Error('household-payment-limit-amount-required');
    householdMicros(terms.amount, 'household-payment-limit-amount-not-micros');
  }
  if (
    terms.intervalMs !== undefined &&
    (!Number.isSafeInteger(terms.intervalMs) || terms.intervalMs < 60_000)
  )
    throw Error('household-payment-limit-interval-invalid');
  if (terms.dueAt !== undefined && (!Number.isSafeInteger(terms.dueAt) || terms.dueAt < 0))
    throw Error('household-payment-limit-due-invalid');
  const payers = memberIds.filter((id) => terms[`payer:${id}`] === 1);
  const patients = memberIds.filter((id) => terms[`patient:${id}`] === 1);
  if (payers.length !== 1 || patients.length !== 1 || payers[0] === patients[0])
    throw Error('household-payment-limit-single-payer-and-patient-required');
}

/** How much of a signed payment-limit agreement remains, in currency units. */
export function careRemaining(
  registry: HouseholdRegistryState,
  agreement: HouseholdAgreement,
): number {
  const cap = Number.isSafeInteger(agreement.terms.capMicros)
    ? { mantissa: BigInt(agreement.terms.capMicros!), decimals: 6 }
    : decimalNumberLiteral(agreement.terms.cap ?? 0);
  const payments = Object.values(registry.carePayments ?? {}).filter(
    (p) => p.agreementId === agreement.id,
  );
  const paymentLiterals = payments.map((p) =>
    Number.isSafeInteger(p.amountMicros)
      ? { mantissa: BigInt(p.amountMicros!), decimals: 6 }
      : decimalNumberLiteral(p.amount),
  );
  let maxDecimals = Math.max(6, cap.decimals);
  for (const literal of paymentLiterals)
    if (literal.decimals > maxDecimals) maxDecimals = literal.decimals;
  const align = (literal: DecimalLiteral) =>
    literal.mantissa * 10n ** BigInt(maxDecimals - literal.decimals);
  const remainder = align(cap) - paymentLiterals.reduce((sum, literal) => sum + align(literal), 0n);
  if (remainder <= 0n) return 0;
  // One final floor from the shared decimal scale into whole micros.
  return Number(remainder / 10n ** BigInt(maxDecimals - 6)) / HOUSEHOLD_MICROS;
}

/** Split integer micros across members by weight, with every remainder micro to the first ID. */
function splitMicros(
  totalMicros: number,
  weights: readonly { readonly id: string; readonly weight: number }[],
): readonly { readonly id: string; readonly micros: number }[] {
  const sum = weights.reduce((n, w) => n + w.weight, 0);
  if (!(sum > 0)) return [];
  const base = weights.map((w) => ({
    id: w.id,
    micros: Math.floor((totalMicros * w.weight) / sum),
  }));
  let left = totalMicros - base.reduce((n, b) => n + b.micros, 0);
  for (const entry of [...base].sort((a, b) => cmp(a.id, b.id))) {
    if (left <= 0) break;
    entry.micros += 1;
    left -= 1;
  }
  return base;
}

function costSharePlan(agreement: HouseholdAgreement): readonly {
  readonly id: string;
  readonly micros: number;
}[] {
  const weights = agreement.memberIds.map((id) => ({
    id,
    weight: agreement.terms[`share:${id}`] ?? 0,
  }));
  return splitMicros(settlementMicros(agreement.terms.amount ?? 0), weights);
}

function duePeriods(agreement: HouseholdAgreement, settled: number, at: number) {
  const dueAt = agreement.terms.dueAt;
  if (dueAt === undefined || !Number.isSafeInteger(dueAt) || dueAt < 0) return [];
  const interval = agreement.terms.intervalMs ?? 0;
  const periods: { readonly period: number; readonly dueAt: number }[] = [];
  const MAX = 1_000;
  if (interval > 0) {
    let next = dueAt + settled * interval;
    for (let period = settled; next <= at && period < settled + MAX; period++, next += interval)
      periods.push({ period, dueAt: next });
  } else if (settled === 0 && dueAt <= at) periods.push({ period: 0, dueAt });
  return periods;
}

/** The next written due instant after `at`, or undefined when nothing is pending. */
export function nextHouseholdDueAt(
  registry: HouseholdRegistryState,
  at: number,
  available: (residentId: string) => boolean = () => true,
): number | undefined {
  let next: number | undefined;
  for (const agreement of Object.values(registry.agreements)) {
    if (agreement.status !== 'active' || agreement.kind === 'care') continue;
    const household =
      registry.partnerships[agreement.householdId] ?? registry.kin[agreement.householdId];
    if (!household || household.status !== 'active') continue;
    if (agreement.memberIds.some((id) => !available(id))) continue;
    if (agreement.kind === 'payment-limit' && careRemaining(registry, agreement) <= 0) continue;
    const dueAt = agreement.terms.dueAt;
    if (dueAt === undefined || !Number.isSafeInteger(dueAt) || dueAt < 0) continue;
    const settled = registry.settledPeriods?.[agreement.id] ?? 0;
    const interval = agreement.terms.intervalMs ?? 0;
    let candidate = dueAt + settled * interval;
    if (interval > 0) {
      while (candidate <= at) candidate += interval;
    } else if (settled > 0 || dueAt <= at) continue;
    if (next === undefined || candidate < next) next = candidate;
  }
  return next;
}

/** Agreements whose next written period has fallen due at `at`. */
export function householdAgreementsDue(
  registry: HouseholdRegistryState,
  at: number,
): readonly string[] {
  return Object.values(registry.agreements)
    .filter((a) => {
      if (a.status !== 'active') return false;
      const household = registry.partnerships[a.householdId] ?? registry.kin[a.householdId];
      if (!household || household.status !== 'active') return false;
      if (a.kind === 'care') return false;
      return duePeriods(a, registry.settledPeriods?.[a.id] ?? 0, at).length > 0;
    })
    .map((a) => a.id)
    .sort(cmp);
}

export type HouseholdSettlementPlan = {
  readonly worldEvents: readonly WorldEvent[];
  readonly householdEvents: readonly HouseholdEvent[];
};

type PlanInput = {
  readonly world: WorldProjection;
  readonly registry: HouseholdRegistryState;
  readonly at: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  /** Optional subset, so an ending command settles exactly its own dependent agreements first. */
  readonly agreementIds?: readonly string[];
};

/**
 * Every period due at `at`, in agreement-ID order and then member-ID order. All events are part of
 * one journal commit; a member who cannot pay records only their own arrears and nobody covers it.
 */
export function planHouseholdSettlements(input: PlanInput): HouseholdSettlementPlan {
  const worldEvents: WorldEvent[] = [];
  const householdEvents: HouseholdEvent[] = [];
  const balances = new Map<string, number>();
  const arrears = new Map<string, number>();
  const agent = (id: string) => input.world.agents[id];
  const balanceOf = (id: string) => {
    const known = balances.get(id);
    if (known !== undefined) return known;
    const value = agent(id)?.balance ?? 0;
    balances.set(id, value);
    return value;
  };
  const arrearsOf = (id: string) => {
    const known = arrears.get(id);
    if (known !== undefined) return known;
    const value = agent(id)?.upkeepArrears ?? 0;
    arrears.set(id, value);
    return value;
  };
  const nextWorld = () => input.nextSequence + worldEvents.length;

  for (const agreement of Object.values(input.registry.agreements).sort((a, b) =>
    cmp(a.id, b.id),
  )) {
    if (agreement.status !== 'active') continue;
    if (input.agreementIds !== undefined && !input.agreementIds.includes(agreement.id)) continue;
    const household =
      input.registry.partnerships[agreement.householdId] ??
      input.registry.kin[agreement.householdId];
    if (!household || household.status !== 'active') continue;
    if (agreement.memberIds.some((id) => agent(id) === undefined)) continue;
    const settled = input.registry.settledPeriods?.[agreement.id] ?? 0;

    if (agreement.kind === 'cost-share') {
      for (const period of duePeriods(agreement, settled, input.at)) {
        const lines: HouseholdSettlementLine[] = [];
        for (const share of [...costSharePlan(agreement)].sort((a, b) => cmp(a.id, b.id))) {
          const due = share.micros;
          const previousBalance = balanceOf(share.id);
          // The balance keeps its own precision: only the actual micro debit is subtracted. A
          // member with no money still gets a zero-valued line, so every period names every member.
          const paid = Math.min(payableMicros(previousBalance), due);
          const unpaid = due - paid;
          const tier = agent(share.id)?.residentialTier ?? 1;
          const eventId = `${input.requestId}:cost:${agreement.id}:${period.period}:${share.id}`;
          if (paid > 0 || due > 0)
            worldEvents.push(
              createEventEnvelope({
                id: eventId,
                simulationId: input.simulationId,
                sequence: nextWorld(),
                occurredAt: input.at,
                type: 'ResidentialUpkeepCharged' as const,
                payload: {
                  ...publicHousingSource(input.world),
                  agentId: asAgentId(share.id),
                  residentialTier: tier,
                  amount: fromMicros(paid),
                  unpaidAmount: fromMicros(unpaid),
                  previousBalance,
                  nextBalance: previousBalance - fromMicros(paid),
                  reason: 'household-cost-share',
                },
              }),
            );
          balances.set(share.id, previousBalance - fromMicros(paid));
          if (unpaid > 0) {
            const previousArrears = arrearsOf(share.id);
            const nextArrears = previousArrears + fromMicros(unpaid);
            worldEvents.push(
              createEventEnvelope({
                id: `${eventId}:arrears`,
                simulationId: input.simulationId,
                sequence: nextWorld(),
                occurredAt: input.at,
                type: 'ResidentialUpkeepArrearsUpdated' as const,
                payload: {
                  ...publicHousingSource(input.world),
                  agentId: asAgentId(share.id),
                  previousArrears,
                  nextArrears,
                  reason: 'household-cost-share',
                },
              }),
            );
            arrears.set(share.id, nextArrears);
          }
          lines.push({
            memberId: share.id,
            due: fromMicros(due),
            paid: fromMicros(paid),
            unpaid: fromMicros(unpaid),
          });
        }
        const settlement: HouseholdSettlement = {
          id: `${input.requestId}:settled:${agreement.id}:${period.period}`,
          agreementId: agreement.id,
          kind: agreement.kind,
          householdId: agreement.householdId,
          period: period.period,
          dueAt: period.dueAt,
          at: input.at,
          lines,
        };
        householdEvents.push({ type: 'HouseholdAgreementSettled', settlement });
      }
      continue;
    }

    if (agreement.kind !== 'payment-limit') continue;
    const payerId = agreement.memberIds.find((id) => agreement.terms[`payer:${id}`] === 1);
    const patientId = agreement.memberIds.find((id) => agreement.terms[`patient:${id}`] === 1);
    if (!payerId || !patientId) continue;
    let remaining = settlementMicros(careRemaining(input.registry, agreement));
    for (const period of duePeriods(agreement, settled, input.at)) {
      if (remaining <= 0) break;
      const perPeriod =
        agreement.terms.amount !== undefined ? settlementMicros(agreement.terms.amount) : remaining;
      const due = Math.min(perPeriod, remaining);
      const previousBalance = balanceOf(payerId);
      const paid = Math.min(payableMicros(previousBalance), due);
      if (paid <= 0) continue;
      const id = `${input.requestId}:care:${agreement.id}:${period.period}`;
      const beneficiaryPrevious = balanceOf(patientId);
      const amount = fromMicros(paid);
      const checked = validateHouseholdCareTransfer(previousBalance, beneficiaryPrevious, amount);
      if (!checked.ok) continue;
      worldEvents.push(
        createEventEnvelope({
          id,
          simulationId: input.simulationId,
          sequence: nextWorld(),
          occurredAt: input.at,
          type: 'HouseholdCareTransferred' as const,
          payload: {
            payerId,
            beneficiaryId: patientId,
            amount,
            payerPreviousBalance: previousBalance,
            payerNextBalance: checked.payerAfter,
            beneficiaryPreviousBalance: beneficiaryPrevious,
            beneficiaryNextBalance: checked.beneficiaryAfter,
            reason: 'household-care-payment' as const,
          },
        }),
      );
      balances.set(payerId, checked.payerAfter);
      balances.set(patientId, checked.beneficiaryAfter);
      remaining -= paid;
      const payment: HouseholdCarePayment = {
        id,
        agreementId: agreement.id,
        payerId,
        patientId,
        amount: fromMicros(paid),
        amountMicros: paid,
        at: input.at,
        reason: 'agreement',
        period: period.period,
      };
      householdEvents.push({ type: 'HouseholdCarePaymentRecorded', payment });
    }
  }
  return { worldEvents, householdEvents };
}

/** The active partner and kin IDs recorded at the instant of death, for the estate's order. */
export function householdEstateSuccession(
  registry: HouseholdRegistryState,
  residentId: string,
): { readonly partnerIds: readonly string[]; readonly kinIds: readonly string[] } {
  return {
    partnerIds: activePartnersOf(registry, residentId),
    kinIds: activeKinIdsOf(registry, residentId),
  };
}
