/**
 * Town-bank property mortgage origination, unified active/defaulted loan repayment with automatic
 * lien release. What happens to a loan that is not paid is in `arrears.ts`.
 *
 * Money conservation & replay invariants:
 * - Every loan disbursement emits the canonical `LoanIssued` event (bank -> borrower, M untouched).
 * - Every mortgage lien emits the canonical `PropertyLienRegistered` (`kind: 'mortgage'`,
 *   `holderId: TOWN_BANK_ACCOUNT_OWNER_ID`) in the exact same atomic commit as `LoanIssued`.
 * - Every active loan repayment emits `LoanRepaid` (borrower -> bank, M untouched); defaulted loans
 *   emit `DefaultedLoanRecovered` (borrower -> bank, M untouched).
 * - Paying a mortgage loan to zero atomically emits `PropertyLienReleased` in the same commit.
 * - Strictly enforces bank reserve ratio (`bank.balance - principal >= totalDeposits * reserveRatio`),
 *   unresolved-default block, loan concurrency cap, 30% minimum down payment, and 70% max LTV.
 */
import {
  countedLoansByBorrower,
  CREDIT_RISK_POLICY,
  decideRecoverDefaultedLoan,
  decideRepayLoan,
  isUnresolvedDefault,
  mortgageLienIdFor,
  outstandingLoanDebt,
  resolveCreditLimitForBank,
  totalDeposits,
  TOWN_BANK_ACCOUNT_OWNER_ID,
  type CreditPolicy,
} from '@aivilization/credit';
import { type PropertyRecord } from '@aivilization/premises';
import {
  asAgentId,
  asLoanId,
  createEventEnvelope,
  refusal,
  refusalCodeOf,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  handlePropertyLien,
  handlePropertyLienRelease,
  handlePropertySale,
  listedParcels,
  pricedParcel,
  permitsOf,
  propertyRegistryOf,
  w3PropertyStateOf,
  writeW3PropertyProjection,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { estimateBuildCents } from '../property/buildCost';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { explainRefusal } from '../aiNative/refusals';
import { centsToYuan, dayLengthOfState } from '../aiNative/selfHeal';

function wrapFacts(
  simulationId: string,
  requestId: string,
  startSequence: number,
  occurredAt: number,
  facts: readonly { readonly type: string; readonly payload: unknown }[],
): WorldEvent[] {
  return facts.map(
    (fact, index) =>
      createEventEnvelope({
        id: `${requestId}:${fact.type}:${index}`,
        simulationId,
        commandId: requestId,
        type: fact.type,
        occurredAt,
        sequence: startSequence + index,
        payload: fact.payload,
      }) as unknown as WorldEvent,
  );
}

export const MORTGAGE_DOWN_PAYMENT_RATIO = 0.3;
export const MORTGAGE_MAX_LTV_RATIO = 0.7;
export const MORTGAGE_RATE_MULTIPLIER = 0.75;

export type MortgagePlan = {
  readonly ref: string;
  readonly parcelId: string;
  readonly propertyId: string | null;
  readonly label: string;
  readonly floorAreaSqm: number;
  readonly estimatedTotalYuan: number;
  readonly downPaymentYuan: number;
  readonly maxLoanYuan: number;
  readonly annualRatePct: number;
  readonly termDays: number;
  readonly estimatedMonthlyPaymentYuan: number;
  readonly availableDownPaymentYuan: number;
  readonly eligible: boolean;
  readonly reason: string | null;
  /** The call that takes this plan up, when the resident can. */
  readonly callExample?: string;
};

/** Find a property record held by `actorId` matching either `propertyId` or `parcelId`. */
export function resolveHeldMortgageCollateral(
  world: WorldProjection,
  actorId: string,
  ref: string,
): PropertyRecord | undefined {
  const registry = propertyRegistryOf(world);
  const direct = registry.records[ref];
  if (direct !== undefined && direct.holderId === actorId) return direct;
  return Object.values(registry.records).find(
    (rec) => rec.parcelId === ref && rec.holderId === actorId,
  );
}

/**
 * What a property comes to: the land at its highest known price and a house on it at what building
 * one costs now. Land to build on counts with the house that is permitted there (else a common
 * one, `toBuildSqm`), since the loan is what builds it;
 * `asItStands` counts only a house that is there. A house that was sold is worth what it sold for.
 */
export function estimateCollateralValueCents(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly record: PropertyRecord;
  readonly asItStands?: true;
}): number {
  const w = input.state.world;
  const registry = propertyRegistryOf(w);
  const p = w3PropertyStateOf(w);
  const lastPrice = registry.lastPrice[input.record.propertyId]?.price ?? 0;
  if (input.record.rightKind === 'building-title' && lastPrice > 0) return lastPrice;
  const grantPrice = p.landGrants?.[input.record.parcelId]?.price ?? 0;
  const landTerm = input.manifest.townDefinition?.w3?.landGrant?.parcels?.find(
    (entry) => entry.parcelId === input.record.parcelId,
  );
  const asked = landTerm === undefined ? 0 : pricedParcel(w, landTerm).floorPrice;
  const landValue = Math.max(lastPrice, grantPrice, asked);
  const standing = Object.values(w.premises?.builtStock?.buildings ?? {}).find(
    (building) => building.parcelId === input.record.parcelId,
  );
  if (input.asItStands && standing === undefined && input.record.rightKind !== 'building-title')
    return Math.max(landValue, 1);
  const areaSqm =
    (input.asItStands
      ? standing?.floors.reduce((sum, { areaM2 }) => sum + areaM2, 0)
      : undefined) ?? toBuildSqm(input, input.record.parcelId);
  const buildEstimate = estimateBuildCents(input, areaSqm) ?? 0;
  return Math.max(landValue + buildEstimate, 1);
}

/** A town house for an ordinary household (2020 census: 42㎡ a person). */
const COMMON_HOUSE_SQM = 100;

/** The floor of the house a parcel is for: as built, as permitted, else a common one that fits. */
function toBuildSqm(
  { state, manifest }: { readonly state: OpenSocietyState; readonly manifest: OpenSocietyManifest },
  parcelId: string,
): number {
  const { world } = state;
  const standing = Object.values(world.premises?.builtStock?.buildings ?? {}).find(
    (building) => building.parcelId === parcelId,
  );
  if (standing !== undefined) return standing.floors.reduce((sum, { areaM2 }) => sum + areaM2, 0);
  const permit = Object.values(permitsOf(world)).find(
    (one) => one.parcelId === parcelId && one.status === 'granted',
  );
  const w3 = manifest.townDefinition?.w3;
  const land = w3?.landGrant?.parcels?.find((one) => one.parcelId === parcelId)?.areaSqm;
  return permit?.floorAreaSqm ?? Math.min(land ?? 60, COMMON_HOUSE_SQM);
}

export function mortgageTermsOf(policy: CreditPolicy): {
  readonly dailyInterestRate: number;
  readonly termDays: number;
} {
  return {
    dailyInterestRate:
      Math.round(policy.loanDailyInterestRate * MORTGAGE_RATE_MULTIPLIER * 1e9) / 1e9,
    termDays: policy.mortgageTermDays,
  };
}

function estimateMonthlyPaymentYuan(
  principalCents: number,
  dailyInterestRate: number,
  termDays: number,
): number {
  if (!(principalCents > 0) || !(termDays > 0)) return 0;
  const avgDailyPrincipal = principalCents / termDays;
  const dailyInterest = principalCents * dailyInterestRate;
  return centsToYuan(Math.round((avgDailyPrincipal + dailyInterest) * 30));
}

export function townBankMaxReserveLendableCents(
  world: WorldProjection,
  policy: CreditPolicy,
): number {
  const bank = world.bank;
  if (bank === undefined) return 0;
  const required = totalDeposits(bank) * policy.reserveRatio;
  return Math.max(0, Math.floor(bank.balance - required));
}

/** Compute actionable mortgage plans for `query(bank)` and `query(property)`. */
export function buildMortgagePlans(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
}): readonly MortgagePlan[] {
  const w = input.state.world;
  const bank = w.bank;
  const policy = input.policies.credit;
  if (bank === undefined || policy === undefined) return [];
  const terms = mortgageTermsOf(policy);
  const annualRatePct = Math.round(terms.dailyInterestRate * 365 * 1000) / 10;
  const me = w.agents[input.actorId];
  const cashCents = me?.balance ?? 0;
  const depositCents = bank.deposits[input.actorId] ?? 0;
  const liquidCents = cashCents + depositCents;
  const reserveCap = townBankMaxReserveLendableCents(w, policy);
  const registry = propertyRegistryOf(w);
  const p = w3PropertyStateOf(w);
  const openCount = countedLoansByBorrower(bank, asAgentId(input.actorId)).length;
  const hasDefault = Object.values(bank.loans).some(
    (loan) => loan.borrowerAgentId === input.actorId && isUnresolvedDefault(loan),
  );

  const plans: MortgagePlan[] = [];
  // 1. Plans for properties/parcels the actor already holds.
  for (const record of Object.values(registry.records)) {
    if (record.holderId !== input.actorId) continue;
    const ownCents = estimateCollateralValueCents({ ...input, record, asItStands: true });
    const areaSqm = toBuildSqm(input, record.parcelId);
    const totalCents = estimateCollateralValueCents({
      state: input.state,
      manifest: input.manifest,
      policies: input.policies,
      actorId: input.actorId,
      record,
    });
    const downRequiredCents = Math.ceil(totalCents * MORTGAGE_DOWN_PAYMENT_RATIO);
    const maxLtvCents = Math.floor(totalCents * MORTGAGE_MAX_LTV_RATIO);
    const maxLoanCents = Math.min(maxLtvCents, reserveCap);
    const availableEquityCents = liquidCents + ownCents;
    const hasLien = record.liens.length > 0;
    const reason = hasDefault
      ? '存在未结清违约贷款'
      : hasLien
        ? '已经抵押出去了'
        : openCount >= policy.maxLoansPerAgent
          ? `已达贷款笔数上限（${policy.maxLoansPerAgent} 笔）`
          : maxLoanCents <= 0
            ? '镇银行可贷准备金不足'
            : availableEquityCents < downRequiredCents
              ? `自有资金加已有的地和房不足 30% 首付（还差 ${centsToYuan(downRequiredCents - availableEquityCents)} 元）`
              : null;
    plans.push({
      ref: record.parcelId,
      parcelId: record.parcelId,
      propertyId: record.propertyId,
      label: `名下地块 ${record.parcelId}（${areaSqm}㎡ 抵押按揭）`,
      floorAreaSqm: areaSqm,
      estimatedTotalYuan: centsToYuan(totalCents),
      downPaymentYuan: centsToYuan(downRequiredCents),
      maxLoanYuan: centsToYuan(maxLoanCents),
      annualRatePct,
      termDays: terms.termDays,
      estimatedMonthlyPaymentYuan: estimateMonthlyPaymentYuan(
        maxLoanCents,
        terms.dailyInterestRate,
        terms.termDays,
      ),
      availableDownPaymentYuan: centsToYuan(availableEquityCents),
      eligible: reason === null,
      reason,
      ...(reason === null
        ? {
            callExample: `bank_account(action="borrow", amount_yuan=${centsToYuan(maxLoanCents)}, collateral_id="${record.parcelId}")`,
          }
        : {}),
    });
  }

  // 2. Illustrative 60㎡ build+land plan when resident holds no unliened property yet.
  if (plans.length === 0) {
    const sampleBuild = estimateBuildCents(input, 60) ?? 3_000_000;
    // A home goes up on land for homes, not on whatever lot stands first on the list.
    const landTerms = input.manifest.townDefinition?.w3?.landGrant;
    const [sampleParcel] = (landTerms === undefined ? [] : listedParcels(w, landTerms))
      .filter(
        (entry) => entry.use === 'residential' && p.landGrants?.[entry.parcelId] === undefined,
      )
      .sort((a, b) => a.floorPrice - b.floorPrice);
    const totalCents = sampleBuild + (sampleParcel?.floorPrice ?? 0);
    const downRequiredCents = Math.ceil(totalCents * MORTGAGE_DOWN_PAYMENT_RATIO);
    const maxLoanCents = Math.min(Math.floor(totalCents * MORTGAGE_MAX_LTV_RATIO), reserveCap);
    plans.push({
      ref: sampleParcel?.parcelId ?? 'parcel',
      parcelId: sampleParcel?.parcelId ?? 'parcel',
      propertyId: null,
      label: `参考置业方案：60㎡ 新房（要先拿地）`,
      floorAreaSqm: 60,
      estimatedTotalYuan: centsToYuan(totalCents),
      downPaymentYuan: centsToYuan(downRequiredCents),
      maxLoanYuan: centsToYuan(maxLoanCents),
      annualRatePct,
      termDays: terms.termDays,
      estimatedMonthlyPaymentYuan: estimateMonthlyPaymentYuan(
        maxLoanCents,
        terms.dailyInterestRate,
        terms.termDays,
      ),
      availableDownPaymentYuan: centsToYuan(liquidCents),
      eligible: false,
      reason:
        sampleParcel === undefined
          ? '当前无可申请公地'
          : `需先取得地块使用权（推荐 ${sampleParcel.parcelId}），且备齐 ≥30% 首付（${centsToYuan(downRequiredCents)} 元）`,
    });
  }

  return plans;
}

export type MortgageBorrowResult =
  | {
      readonly ok: true;
      readonly loanId: string;
      readonly propertyId: string;
      readonly parcelId: string;
      readonly lienId: string;
      readonly principalCents: number;
      readonly dailyInterestRate: number;
      readonly termDays: number;
      readonly estimatedTotalCents: number;
      readonly events: readonly WorldEvent[];
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly message: string;
    };

/**
 * Atomic town-bank mortgage origination:
 * validates collateral, 30% down payment, 70% LTV, credit standing, and bank reserve ratio,
 * then emits `LoanIssued` + `PropertyLienRegistered` (`kind: 'mortgage'`) in one commit.
 */
export function decideTownBankMortgageBorrow(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly collateralRef: string;
  readonly principalCents: number;
  readonly requestId: string;
  readonly nextSequence: number;
}): MortgageBorrowResult {
  const { state, manifest, policies, actorId } = input;
  const w = state.world;
  const bank = w.bank;
  const policy = policies.credit;
  if (bank === undefined || policy === undefined) {
    return {
      ok: false,
      error: refusal('bank-unavailable'),
      message: '镇银行未启用，无法办理按揭贷款。',
    };
  }
  const agent = w.agents[actorId];
  if (agent === undefined) {
    return { ok: false, error: 'agent-not-found', message: '找不到借款居民。' };
  }
  const principalCents = Math.round(input.principalCents);
  if (!(principalCents > 0)) {
    return { ok: false, error: 'invalid-amount', message: '按揭贷款金额必须大于 0。' };
  }

  // 1. Check unresolved default and loan concurrency cap.
  const borrowerId = asAgentId(actorId);
  const hasDefault = Object.values(bank.loans).some(
    (loan) => loan.borrowerAgentId === borrowerId && isUnresolvedDefault(loan),
  );
  if (hasDefault) {
    return {
      ok: false,
      error: refusal('defaulted-debt-outstanding'),
      message: '你当前有未结清违约贷款，请先还清后再申请房产按揭。',
    };
  }
  const openCount = countedLoansByBorrower(bank, borrowerId).length;
  if (openCount >= policy.maxLoansPerAgent) {
    return {
      ok: false,
      error: 'loan-limit-count-reached',
      message: `已达到同时持有贷款笔数上限（${policy.maxLoansPerAgent} 笔）。`,
    };
  }

  // 2. Collateral ownership & existing mortgage check.
  const record = resolveHeldMortgageCollateral(w, actorId, input.collateralRef);
  if (record === undefined) {
    return {
      ok: false,
      error: refusal('collateral-not-held'),
      message: `未在你名下找到地块或房产「${input.collateralRef}」。请先取得地块使用权后再申请抵押按揭。`,
    };
  }
  if (record.liens.length > 0) {
    return {
      ok: false,
      error: refusal('collateral-already-mortgaged'),
      message: `${record.propertyId} 已经抵押出去了，不能再抵押一次。`,
    };
  }

  // 3. LTV (<= 70%) & down-payment (>= 30%: cash, deposit and what the land and the house on it are worth).
  const registry = propertyRegistryOf(w);
  const p = w3PropertyStateOf(w);
  const ownCents = estimateCollateralValueCents({ ...input, record, asItStands: true });
  const estimatedTotalCents = estimateCollateralValueCents({
    state,
    manifest,
    policies,
    actorId,
    record,
  });
  const requiredDownCents = Math.ceil(estimatedTotalCents * MORTGAGE_DOWN_PAYMENT_RATIO);
  const maxLtvCents = Math.floor(estimatedTotalCents * MORTGAGE_MAX_LTV_RATIO);
  const availableEquity = agent.balance + (bank.deposits[actorId] ?? 0) + ownCents;
  if (availableEquity < requiredDownCents) {
    return {
      ok: false,
      error: refusal('insufficient-down-payment'),
      message: `首付不足 30%：项目估算 ${centsToYuan(estimatedTotalCents)} 元，需自有资金加已有的地和房 ≥${centsToYuan(requiredDownCents)} 元，当前 ${centsToYuan(availableEquity)} 元。`,
    };
  }
  if (principalCents > maxLtvCents) {
    return {
      ok: false,
      error: refusal('exceeds-mortgage-ltv'),
      message: `按揭额度超过 70% 成数上限：当前抵押物估算 ${centsToYuan(estimatedTotalCents)} 元，最高可贷 ${centsToYuan(maxLtvCents)} 元。`,
    };
  }

  // 4. Bank reserve ratio invariant (strictly conserved domestic lending pool).
  const requiredReserve = totalDeposits(bank) * policy.reserveRatio;
  if (bank.balance - principalCents < requiredReserve) {
    return {
      ok: false,
      error: refusal('insufficient-bank-reserves'),
      message: `镇银行可贷准备金不足：当前可贷 ${centsToYuan(Math.max(0, Math.floor(bank.balance - requiredReserve)))} 元。`,
    };
  }

  // 5. Build atomic `LoanIssued` + `PropertyLienRegistered`.
  const loanId = asLoanId(`${input.requestId}:mortgage:0`);
  const lienId = mortgageLienIdFor(loanId);
  const terms = mortgageTermsOf(policy);
  const at = w.clock.now;

  const lienResult = handlePropertyLien({
    projection: w,
    propertyId: record.propertyId,
    lienId,
    kind: 'mortgage',
    holderId: TOWN_BANK_ACCOUNT_OWNER_ID,
    amount: principalCents,
    at,
  });
  if (!lienResult.accepted) {
    return {
      ok: false,
      error: refusalCodeOf(lienResult.reason),
      message: `没能登记抵押：${explainRefusal(lienResult.reason, dayLengthOfState(state)).message}`,
    };
  }

  const loanEvent = createEventEnvelope({
    id: `${input.requestId}:loan`,
    simulationId: manifest.simulationId,
    sequence: input.nextSequence,
    occurredAt: at,
    type: 'LoanIssued' as const,
    payload: {
      loanId,
      borrowerAgentId: borrowerId,
      principal: principalCents,
      dailyInterestRate: terms.dailyInterestRate,
      termDays: terms.termDays,
      issuedAt: at,
      borrowerPreviousBalance: agent.balance,
      borrowerNextBalance: agent.balance + principalCents,
      bankPreviousBalance: bank.balance,
      bankNextBalance: bank.balance - principalCents,
      policyVersion: `${policy.policyVersion}:mortgage-v1`,
    },
  });
  const lienEvents = wrapFacts(
    manifest.simulationId,
    `${input.requestId}:lien`,
    input.nextSequence + 1,
    at,
    lienResult.facts,
  );
  return {
    ok: true,
    loanId,
    propertyId: record.propertyId,
    parcelId: record.parcelId,
    lienId,
    principalCents,
    dailyInterestRate: terms.dailyInterestRate,
    termDays: terms.termDays,
    estimatedTotalCents,
    events: [loanEvent, ...lienEvents],
  };
}

export type TownBankRepayResult =
  | {
      readonly ok: true;
      readonly loanId: string;
      readonly paidCents: number;
      readonly interestPaidCents: number;
      readonly principalPaidCents: number;
      readonly remainingDebtCents: number;
      readonly status: 'active' | 'repaid';
      readonly releasedLienId: string | null;
      readonly releasedPropertyId: string | null;
      readonly events: readonly WorldEvent[];
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly message: string;
    };

/** Find a mortgage lien registered for `loanId` held by the town bank. */
export function findMortgageLienForLoan(
  world: WorldProjection,
  loanId: string,
): { readonly propertyId: string; readonly lienId: string } | undefined {
  const expectedLienId = mortgageLienIdFor(loanId);
  const registry = propertyRegistryOf(world);
  for (const record of Object.values(registry.records)) {
    const hit = record.liens.find(
      (lien) => lien.lienId === expectedLienId && lien.holderId === TOWN_BANK_ACCOUNT_OWNER_ID,
    );
    if (hit !== undefined) return { propertyId: record.propertyId, lienId: hit.lienId };
  }
  return undefined;
}

/**
 * Unified town-bank repayment handler supporting both `active` loans (early/scheduled payoff) and
 * `defaulted` loans. When the loan is fully repaid, automatically releases its mortgage lien in
 * the exact same atomic commit.
 */
export function decideTownBankLoanRepay(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly loanId?: string;
  readonly amountCents?: number;
  readonly requestId: string;
  readonly nextSequence: number;
}): TownBankRepayResult {
  const { state, manifest, policies, actorId } = input;
  const w = state.world;
  const bank = w.bank;
  const policy = policies.credit;
  if (bank === undefined || policy === undefined) {
    return { ok: false, error: refusal('bank-unavailable'), message: '镇银行未启用。' };
  }
  const agent = w.agents[actorId];
  if (agent === undefined) {
    return { ok: false, error: 'agent-not-found', message: '找不到居民。' };
  }
  const borrowerId = asAgentId(actorId);
  const myLoans = Object.values(bank.loans)
    .filter(
      (l) => l.borrowerAgentId === borrowerId && (l.status === 'active' || isUnresolvedDefault(l)),
    )
    .sort((a, b) => {
      const aDefault = isUnresolvedDefault(a) ? 0 : 1;
      const bDefault = isUnresolvedDefault(b) ? 0 : 1;
      return (
        aDefault - bDefault || a.issuedAt - b.issuedAt || a.loanId.localeCompare(b.loanId, 'en')
      );
    });

  const targetLoan =
    input.loanId === undefined
      ? myLoans[0]
      : bank.loans[input.loanId]?.borrowerAgentId === borrowerId
        ? bank.loans[input.loanId]
        : undefined;
  if (targetLoan === undefined) {
    return {
      ok: false,
      error: refusal('loan-not-found'),
      message:
        input.loanId === undefined
          ? '你当前没有需要偿还的镇银行贷款。'
          : `找不到你名下的贷款「${input.loanId}」。`,
    };
  }
  const owed = Math.ceil(outstandingLoanDebt(targetLoan));
  if (owed <= 0) {
    return {
      ok: false,
      error: refusal('loan-already-repaid'),
      message: `贷款 ${targetLoan.loanId} 已还清。`,
    };
  }
  const payAmount =
    input.amountCents === undefined ? Math.min(owed, agent.balance) : Math.round(input.amountCents);
  if (!(payAmount > 0)) {
    return { ok: false, error: refusal('insufficient-balance'), message: '账户余额不足以还款。' };
  }
  if (agent.balance < payAmount) {
    return {
      ok: false,
      error: refusal('insufficient-balance'),
      message: `随身现金不足：需 ${centsToYuan(payAmount)} 元，当前 ${centsToYuan(agent.balance)} 元。`,
    };
  }
  const at = w.clock.now;
  const events: WorldEvent[] = [];
  let interestPaidCents = 0;
  let principalPaidCents = 0;
  let paidCents = 0;
  let remainingDebtCents = owed;
  let nextStatus: 'active' | 'repaid' = 'active';

  if (isUnresolvedDefault(targetLoan)) {
    const decision = decideRecoverDefaultedLoan({
      bank,
      loanId: targetLoan.loanId,
      amount: payAmount,
      recoveredAt: at,
      riskPolicy: CREDIT_RISK_POLICY,
    });
    if (decision.status === 'rejected') {
      return {
        ok: false,
        error: 'repay-rejected',
        message: explainRefusal(decision.reason, dayLengthOfState(state)).message,
      };
    }
    const ev = decision.events[0];
    if (ev?.type !== 'DefaultedLoanRecovered') {
      return { ok: false, error: 'unexpected-credit-decision', message: '还款决策异常。' };
    }
    paidCents = ev.paidAmount;
    interestPaidCents = ev.interestPaid;
    principalPaidCents = ev.principalPaid;
    remainingDebtCents = Math.max(0, owed - paidCents);
    nextStatus = remainingDebtCents <= 0 ? 'repaid' : 'active';
    events.push(
      createEventEnvelope({
        id: `${input.requestId}:repay`,
        simulationId: manifest.simulationId,
        sequence: input.nextSequence,
        occurredAt: at,
        type: 'DefaultedLoanRecovered' as const,
        payload: {
          loanId: ev.loanId,
          borrowerAgentId: ev.borrowerAgentId,
          recoveredAt: ev.recoveredAt,
          paidAmount: ev.paidAmount,
          interestPaid: ev.interestPaid,
          principalPaid: ev.principalPaid,
          borrowerPreviousBalance: agent.balance,
          borrowerNextBalance: agent.balance - ev.paidAmount,
          bankPreviousBalance: bank.balance,
          bankNextBalance: bank.balance + ev.paidAmount,
          riskPolicyVersion: CREDIT_RISK_POLICY.version,
        },
      }),
    );
  } else {
    const decision = decideRepayLoan({
      bank,
      loanId: targetLoan.loanId,
      amount: payAmount,
      repaidAt: at,
    });
    if (decision.status === 'rejected') {
      return {
        ok: false,
        error: 'repay-rejected',
        message: explainRefusal(decision.reason, dayLengthOfState(state)).message,
      };
    }
    const ev = decision.events[0];
    if (ev?.type !== 'LoanRepaid') {
      return { ok: false, error: 'unexpected-credit-decision', message: '还款决策异常。' };
    }
    paidCents = ev.paidAmount;
    interestPaidCents = ev.interestPaid;
    principalPaidCents = ev.principalPaid;
    nextStatus = ev.status;
    remainingDebtCents = nextStatus === 'repaid' ? 0 : Math.max(0, owed - paidCents);
    events.push(
      createEventEnvelope({
        id: `${input.requestId}:repay`,
        simulationId: manifest.simulationId,
        sequence: input.nextSequence,
        occurredAt: at,
        type: 'LoanRepaid' as const,
        payload: {
          loanId: ev.loanId,
          borrowerAgentId: ev.borrowerAgentId,
          settledAt: ev.settledAt,
          interestAccrued: ev.interestAccrued,
          paidAmount: ev.paidAmount,
          interestPaid: ev.interestPaid,
          principalPaid: ev.principalPaid,
          missedPayments: ev.missedPayments,
          status: ev.status,
          borrowerPreviousBalance: agent.balance,
          borrowerNextBalance: agent.balance - ev.paidAmount,
          bankPreviousBalance: bank.balance,
          bankNextBalance: bank.balance + ev.paidAmount,
          policyVersion: policy.policyVersion,
        },
      }),
    );
  }

  let releasedLienId: string | null = null;
  let releasedPropertyId: string | null = null;
  if (nextStatus === 'repaid') {
    const lien = findMortgageLienForLoan(w, targetLoan.loanId);
    if (lien !== undefined) {
      const release = handlePropertyLienRelease({
        projection: w,
        propertyId: lien.propertyId,
        lienId: lien.lienId,
        actorId: TOWN_BANK_ACCOUNT_OWNER_ID,
        at,
      });
      if (release.accepted) {
        releasedLienId = lien.lienId;
        releasedPropertyId = lien.propertyId;
        events.push(
          ...wrapFacts(
            manifest.simulationId,
            `${input.requestId}:release`,
            input.nextSequence + events.length,
            at,
            release.facts,
          ),
        );
      }
    }
  }

  return {
    ok: true,
    loanId: targetLoan.loanId,
    paidCents,
    interestPaidCents,
    principalPaidCents,
    remainingDebtCents,
    status: nextStatus,
    releasedLienId,
    releasedPropertyId,
    events,
  };
}

/** Credit-limit lookup for town bank view (re-uses domain policy). */
export function townBankBorrowerCreditLimitCents(
  world: WorldProjection,
  actorId: string,
  policy: CreditPolicy,
): number {
  const bank = world.bank;
  if (bank === undefined) return 0;
  const id = asAgentId(actorId);
  return resolveCreditLimitForBank({ bank, borrowerAgentId: id, policy });
}
