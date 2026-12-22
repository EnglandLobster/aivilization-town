import { estateTitleFacts } from './residentEstateTitles';
import {
  effectiveController,
  inheritPrincipalControl,
  initialResourceControl,
  resourcePrincipalSnapshot,
  sameResourceControl,
  ESTATE_SETTLEMENT_SOURCE_VERSION,
  type EstateSettlementSource,
  type PrincipalControlChanged,
  type ResourcePrincipal,
} from '@aivilization/authority';
import {
  applyCommerceEvent,
  closeCommerceOfDeceased,
  closeCommerceOfEnterprise,
  commerceEscrowBalance,
  commerceEscrowStock,
  type CommerceEvent,
  type Order,
} from '@aivilization/commerce';
import {
  applyCreditEvent,
  closeIdleDepositAccrualEvent,
  isUnresolvedDefault,
  splitLoanPayment,
  type CreditEvent,
} from '@aivilization/credit';
import {
  applyEstateCashEvent,
  calculateCirculatingMoneyDelta,
  createMoneyTransfer,
  economicAccount,
  estateCashBalance,
  type AccountingTransaction,
  type Inventory,
} from '@aivilization/economy';
import {
  applyEnterpriseCommerceCash,
  applyEnterpriseDomainEvent,
  hasProtectedEarnedLabor,
  isEnterpriseOperational,
  isStateOwnedEnterprise,
  unpaidEarnedCents,
  type EnterpriseDomainEvent,
  type EnterpriseState,
} from '@aivilization/enterprise';
import {
  applyEstateMaterialEvent,
  applyMaterialCommit,
  type MaterialEvent,
  type MaterialStock,
} from '@aivilization/materials';
import {
  asAgentId,
  asLoanId,
  canonicalJsonDigest,
  createEventEnvelope,
  refusal,
} from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import { applyWorldEvent, type WorldProjection } from './projection';
import { settleDepartedProductiveWageEvent } from './productiveWages';
import { applyPrincipalResourceControlEffects } from './resourcePrincipalControlEffects';
import { residentLaborCommit } from './residentLabor';
import {
  householdEstateClaims,
  planHouseholdEstateCash,
  type HouseholdEstateSuccession,
} from './residentHouseholdSuccession';

/**
 * resident-vitality-v1: what a resident who has just died, or left for good (`townDeparture.ts`),
 * had is settled in the same commit by one public rule, so nothing they owned, controlled or were
 * party to is locked. Whoever left takes the rest along; the dead leave it to the public. First what has a counterparty closes; then everything left passes to the public: cash to
 * the treasury, goods into one public stock at the place they were, and control of the stocks and
 * buildings they controlled to the public controller that public governance manages.
 */
const VERSION = 'resident-vitality-v1' as const;
type Context = {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

/** Where money or goods are held. `estate` is the settling resident's estate custody. */
export type EstateHolder =
  | {
      readonly kind: 'resident' | 'estate' | 'enterprise' | 'stock' | 'parcel';
      readonly id: string;
    }
  /** `outside`: with somebody who left, and took what was theirs along. */
  | { readonly kind: 'escrow' | 'bank' | 'treasury' | 'outside' };
export type EstateCashMove = {
  readonly from: EstateHolder;
  readonly to: EstateHolder;
  readonly amount: number;
  readonly reason: string;
};
export type EstateGoodsMove = {
  readonly from: EstateHolder;
  readonly to: EstateHolder;
  readonly commodity: string;
  readonly quantity: number;
  readonly reason: string;
};
/** A debt nobody can pay, written off as the named creditor's recorded loss. */
export type EstateLoss = {
  readonly kind: 'loan' | 'bank-deposit' | 'earned-wage';
  readonly id: string;
  readonly creditor: string;
  readonly debtor: string;
  readonly amount: number;
};
/** What could not pass, with the reason; nothing of it was moved. */
export type EstateKept = { readonly kind: string; readonly id: string; readonly reason: string };
export type ResidentEstateSettledPayload = {
  readonly policyVersion: typeof VERSION;
  readonly residentId: string;
  readonly populationEventId: string;
  /** The public principal that receives control (public governance's jurisdiction). */
  readonly publicId: string;
  readonly commerce: readonly CommerceEvent[];
  readonly bank: readonly CreditEvent[];
  readonly wageWriteOffs: readonly {
    readonly enterpriseId: string;
    readonly event: Extract<EnterpriseDomainEvent, { type: 'EnterpriseEarnedWageWrittenOff' }>;
  }[];
  /** Enterprises the dead resident founded and wholly owned, closed with their estate. */
  readonly closedEnterprises: readonly string[];
  /** The public stock made for the estate's goods at the place they were (none without goods). */
  readonly stocks: readonly MaterialStock[];
  /** Control of stocks and buildings passing to the public. */
  readonly control: readonly PrincipalControlChanged[];
  readonly cash: readonly EstateCashMove[];
  readonly goods: readonly EstateGoodsMove[];
  /** The money somebody who left took out of the town. */
  readonly takenOut?: AccountingTransaction;
  readonly losses: readonly EstateLoss[];
  readonly kept: readonly EstateKept[];
  /** In-flight parcels cancelled with a closing enterprise, with the goods they held. */
  readonly recalledParcels?: readonly {
    readonly id: string;
    readonly enterpriseId: string;
    readonly commodity: string;
    readonly quantity: number;
  }[];
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** The enterprise whose goods a parcel carries; old ship-order records have no senderAccount. */
function parcelEnterpriseId(
  w: WorldProjection,
  parcel: {
    readonly senderAccount?: { readonly kind: 'enterprise'; readonly id: string };
    readonly orderId?: string;
  },
): string | undefined {
  if (parcel.senderAccount?.kind === 'enterprise') return parcel.senderAccount.id;
  return parcel.orderId === undefined
    ? undefined
    : w.residentCommerce?.orders[parcel.orderId]?.sellerAccount?.id;
}
const holderKey = (h: EstateHolder) => ('id' in h ? `${h.kind}:${h.id}` : h.kind);

/**
 * The settlement as one atomic batch, right after the death: first, with existing events, the
 * wages the dead resident earned are paid into the estate from what each employer has; then
 * `ResidentEstateSettled`:
 *
 * 1. open dealings close by their rule (`closeCommerceOfDeceased`), paying the estate or the living;
 * 2. the bank deposit is paid into the estate; bank loans are repaid from it, interest first; what
 *    the estate cannot pay, and the unpaid rest of the wages owed to it, are written off as the
 *    creditor's recorded loss;
 * 3. an enterprise the dead resident wholly owned, with nobody employed and nothing owed, closes:
 *    its cash and goods join the estate (any other enterprise is kept, and reported);
 * 4. the rest passes to the public, or leaves with whoever left.
 *
 * Money and goods are only moved; the totals and the money supply are asserted unchanged.
 */
export function prepareResidentEstateSettlement(
  input: Context & {
    readonly residentId: string;
    /** household-registry-v1: present only when the town recorded the household policy. */
    readonly householdSuccession?: HouseholdEstateSuccession;
  },
): readonly WorldEvent[] {
  const id = input.residentId;
  let w = input.projection;
  const exit = w.residentExits?.records[id];
  if (
    !w.residentVitality ||
    !exit ||
    exit.at !== w.clock.now ||
    w.residentExits!.cash.accounts[exit.cashAccountId]?.status !== 'held'
  )
    throw Error('resident-estate-not-due');
  const before = input.projection;
  const events: WorldEvent[] = [];
  const append = (e: WorldEvent) => {
    w = applyWorldEvent(w, e);
    events.push(e);
  };
  // Wages the dead resident earned, paid into the estate from what each employer has now, by the
  // existing departed-creditor payments.
  for (const e of Object.values(w.enterprises).sort((a, b) => cmp(a.enterpriseId, b.enterpriseId)))
    for (const c of Object.values(e.earnedPayroll?.claims ?? {}).sort((a, b) => cmp(a.id, b.id))) {
      const enterprise = w.enterprises[e.enterpriseId]!;
      if (c.actorId !== id || c.status !== 'ended' || unpaidEarnedCents(c) <= 0) continue;
      if (Math.floor(enterprise.balance) < 1) continue;
      const context = {
        projection: w,
        simulationId: input.simulationId,
        requestId: `${input.requestId}:wage:${events.length}`,
        nextSequence: input.nextSequence + events.length,
      };
      if (w.residentLabor?.process.sessions[c.id])
        append(residentLaborCommit({ ...context, actorId: 'system', sessionId: c.id, pay: true }));
      else if (w.productiveEmployment?.claims[c.id])
        append(
          settleDepartedProductiveWageEvent({
            ...context,
            id: c.id,
            expectedRevision: enterprise.earnedPayroll!.claims[c.id]!.revision,
          }),
        );
    }
  const settled = settlementPayload(w, id, exit.populationEventId, input.householdSuccession);
  append(
    createEventEnvelope({
      id: `${input.requestId}:estate`,
      simulationId: input.simulationId,
      sequence: input.nextSequence + events.length,
      occurredAt: w.clock.now,
      type: 'ResidentEstateSettled' as const,
      payload: settled,
    }),
  );
  // The registered properties pass on in the same settlement: a will first, then the household.
  for (const fact of estateTitleFacts({
    projection: w,
    residentId: id,
    populationEventId: exit.populationEventId,
    ...(input.householdSuccession === undefined
      ? {}
      : { householdSuccession: input.householdSuccession }),
  }))
    append(
      // eslint-disable-next-line no-restricted-syntax -- validated envelope boundary: a block Ⅱ local fact, applied by its own applier
      createEventEnvelope({
        id: `${input.requestId}:title:${fact.payload.propertyId}`,
        simulationId: input.simulationId,
        sequence: input.nextSequence + events.length,
        occurredAt: w.clock.now,
        type: fact.type,
        payload: fact.payload,
      }) as unknown as WorldEvent,
    );
  assertEstateConserves(before, w, settled);
  return events;
}

function settlementPayload(
  w: WorldProjection,
  id: string,
  populationEventId: string,
  householdSuccession?: HouseholdEstateSuccession,
): ResidentEstateSettledPayload {
  const at = w.clock.now;
  const exits = w.residentExits!;
  const record = exits.records[id]!;
  const custody = exits.materials.records[record.backpackCustodyId]!;
  const estate: EstateHolder = { kind: 'estate', id };
  const cash: EstateCashMove[] = [];
  const goods: EstateGoodsMove[] = [];
  const losses: EstateLoss[] = [];
  const kept: EstateKept[] = [];
  let estateCash = exits.cash.accounts[record.cashAccountId]!.balance;
  const estateGoods: Record<string, number> = { ...custody.held };
  // A party is a living body, the settling estate, or someone who died before: their estate has
  // already passed to the public, so what would be theirs goes to the treasury (goods with the
  // estate's into the public stock).
  const party = (p: string): EstateHolder =>
    w.agents[p] ? { kind: 'resident', id: p } : p === id ? estate : { kind: 'treasury' };
  // 1. Open dealings.
  const commerce = w.residentCommerce
    ? closeCommerceOfDeceased(
        w.residentCommerce,
        id,
        at,
        (p) => Object.hasOwn(w.agents, p),
        (enterpriseId) => {
          const e = w.enterprises[enterpriseId];
          return e !== undefined && isEnterpriseOperational(e);
        },
      )
    : { events: [], cash: [], goods: [] };
  // Their own enterprise commerce is closed with the enterprise below, before its assets move.
  const enterpriseCommerceEvents: CommerceEvent[] = [];
  const recalledParcels: NonNullable<ResidentEstateSettledPayload['recalledParcels']>[number][] =
    [];
  for (const m of commerce.cash) {
    const to =
      m.kind === 'enterprise' ? ({ kind: 'enterprise', id: m.to } as EstateHolder) : party(m.to);
    cash.push({ from: { kind: 'escrow' }, to, amount: m.amount, reason: 'commerce-closed' });
    if (to.kind === 'estate') estateCash += m.amount;
  }
  for (const m of commerce.goods) {
    const to =
      m.kind === 'enterprise'
        ? ({ kind: 'enterprise', id: m.to } as EstateHolder)
        : w.agents[m.to]
          ? party(m.to)
          : estate;
    goods.push({
      from: { kind: 'escrow' },
      to,
      commodity: m.commodity,
      quantity: m.quantity,
      reason: 'commerce-closed',
    });
    if (to.kind === 'estate')
      estateGoods[m.commodity] = (estateGoods[m.commodity] ?? 0) + m.quantity;
  }
  // 2. The bank deposit into the estate; loans repaid from it.
  const bank: CreditEvent[] = [];
  if (w.bank) {
    const deposit = w.bank.deposits[id] ?? 0;
    const withdrawn = Math.min(deposit, w.bank.balance);
    if (withdrawn > 0) {
      bank.push({
        type: 'TimedWithdrawalMade',
        agentId: asAgentId(id),
        amount: withdrawn,
        withdrawnAt: at,
      });
      cash.push({ from: { kind: 'bank' }, to: estate, amount: withdrawn, reason: 'bank-deposit' });
      estateCash += withdrawn;
    }
    if (deposit > withdrawn) {
      bank.push({
        type: 'DepositForfeited',
        agentId: asAgentId(id),
        forfeitedAmount: deposit - withdrawn,
        forfeitedAt: at,
      });
      losses.push({
        kind: 'bank-deposit',
        id,
        creditor: id,
        debtor: 'bank',
        amount: deposit - withdrawn,
      });
    }
    for (const loan of Object.values(w.bank.loans)
      .filter((l) => l.borrowerAgentId === id && (l.status === 'active' || isUnresolvedDefault(l)))
      .sort((a, b) => cmp(a.loanId, b.loanId))) {
      const defaulted = loan.status === 'defaulted';
      let principal = loan.principal,
        interest = loan.accruedInterest;
      const pay = Math.min(estateCash, principal + interest);
      if (pay > 0) {
        const split = splitLoanPayment(loan, pay);
        bank.push(
          defaulted
            ? {
                type: 'DefaultedLoanRecovered',
                loanId: asLoanId(loan.loanId),
                borrowerAgentId: asAgentId(id),
                recoveredAt: at,
                paidAmount: split.paidAmount,
                interestPaid: split.interestPaid,
                principalPaid: split.principalPaid,
              }
            : {
                type: 'LoanRepaid',
                loanId: asLoanId(loan.loanId),
                borrowerAgentId: asAgentId(id),
                settledAt: at,
                interestAccrued: 0,
                paidAmount: split.paidAmount,
                interestPaid: split.interestPaid,
                principalPaid: split.principalPaid,
                missedPayments: loan.missedPayments,
                status: split.status,
              },
        );
        cash.push({
          from: estate,
          to: { kind: 'bank' },
          amount: split.paidAmount,
          reason: 'loan-repaid',
        });
        estateCash -= split.paidAmount;
        if (split.status === 'repaid') continue;
        principal = split.nextPrincipal;
        interest = split.nextAccruedInterest;
      }
      bank.push(
        defaulted
          ? {
              type: 'DefaultedLoanWrittenOff',
              loanId: asLoanId(loan.loanId),
              borrowerAgentId: asAgentId(id),
              writtenOffAt: at,
              outstandingPrincipal: principal,
              outstandingInterest: interest,
            }
          : {
              type: 'LoanWrittenOff',
              loanId: asLoanId(loan.loanId),
              borrowerAgentId: asAgentId(id),
              writtenOffAt: at,
              outstandingPrincipal: principal,
              outstandingInterest: interest,
            },
      );
      losses.push({
        kind: 'loan',
        id: loan.loanId,
        creditor: 'bank',
        debtor: id,
        amount: principal + interest,
      });
    }
    // A fully withdrawn deposit leaves an open zero-balance interest period: close it, so the
    // dead leave no entry in the bank's ledger.
    const settled = bank.reduce<ReturnType<typeof applyCreditEvent>>(applyCreditEvent, w.bank);
    const idle = closeIdleDepositAccrualEvent(settled, asAgentId(id), at);
    if (idle) bank.push(idle);
  }
  // Wages still owed to the dead resident that no employer could pay.
  const wageWriteOffs: ResidentEstateSettledPayload['wageWriteOffs'][number][] = [];
  for (const e of Object.values(w.enterprises).sort((a, b) =>
    cmp(a.enterpriseId, b.enterpriseId),
  )) {
    let revision = e.earnedPayroll?.revision ?? 0;
    for (const c of Object.values(e.earnedPayroll?.claims ?? {}).sort((a, b) => cmp(a.id, b.id))) {
      const unpaid = unpaidEarnedCents(c);
      if (c.actorId !== id || c.status !== 'ended' || unpaid <= 0) continue;
      wageWriteOffs.push({
        enterpriseId: e.enterpriseId,
        event: {
          type: 'EnterpriseEarnedWageWrittenOff',
          previousRevision: revision++,
          claimId: c.id,
          actorId: asAgentId(id),
          amountCents: unpaid,
        },
      });
      losses.push({
        kind: 'earned-wage',
        id: c.id,
        creditor: id,
        debtor: e.enterpriseId,
        amount: unpaid,
      });
    }
  }
  // 3. Enterprises the dead resident founded and wholly own close when nobody works there and
  // nothing is owed; their cash and goods join the estate.
  const closing: string[] = [];
  for (const e of Object.values(w.enterprises).sort((a, b) =>
    cmp(a.enterpriseId, b.enterpriseId),
  )) {
    if (e.status === 'closed' || e.ownerAgentId !== id || isStateOwnedEnterprise(e)) continue;
    const reason = enterpriseClosureBlocker(w, e);
    if (reason) {
      kept.push({ kind: 'enterprise', id: e.enterpriseId, reason });
      continue;
    }
    closing.push(e.enterpriseId);
    const inventory = { ...e.inventory };
    for (const parcel of Object.values(w.residentLogistics?.parcels ?? {})) {
      if (parcelEnterpriseId(w, parcel) !== e.enterpriseId || parcel.status !== 'sent') continue;
      recalledParcels.push({
        id: parcel.id,
        enterpriseId: e.enterpriseId,
        commodity: parcel.commodity,
        quantity: parcel.quantity,
      });
      goods.push({
        from: { kind: 'parcel', id: parcel.id },
        to: { kind: 'enterprise', id: e.enterpriseId },
        commodity: parcel.commodity,
        quantity: parcel.quantity,
        reason: 'parcel-cancelled',
      });
      inventory[parcel.commodity] = (inventory[parcel.commodity] ?? 0) + parcel.quantity;
    }
    if (w.residentCommerce) {
      const closure = closeCommerceOfEnterprise(w.residentCommerce, e.enterpriseId, at);
      enterpriseCommerceEvents.push(...closure.events);
      for (const m of closure.cash)
        cash.push({
          from: { kind: 'escrow' },
          to: { kind: 'resident', id: m.to },
          amount: m.amount,
          reason: 'commerce-closed',
        });
      for (const m of closure.goods) {
        goods.push({
          from: { kind: 'escrow' },
          to: { kind: 'enterprise', id: e.enterpriseId },
          commodity: m.commodity,
          quantity: m.quantity,
          reason: 'commerce-closed',
        });
        inventory[m.commodity] = (inventory[m.commodity] ?? 0) + m.quantity;
      }
    }
    if (e.balance > 0) {
      cash.push({
        from: { kind: 'enterprise', id: e.enterpriseId },
        to: estate,
        amount: e.balance,
        reason: 'enterprise-closed',
      });
      estateCash += e.balance;
    }
    for (const [commodity, quantity] of Object.entries(inventory).sort(([a], [b]) => cmp(a, b)))
      if (quantity > 0) {
        goods.push({
          from: { kind: 'enterprise', id: e.enterpriseId },
          to: estate,
          commodity,
          quantity,
          reason: 'enterprise-closed',
        });
        estateGoods[commodity] = (estateGoods[commodity] ?? 0) + quantity;
      }
  }
  // 4. The rest is still theirs when they left; the dead leave it to the public, unless the town
  // recorded a household succession order.
  const takenOut =
    record.cause === 'emigration' && estateCash > 0
      ? createMoneyTransfer({
          transactionId: `${populationEventId}:taken-along`,
          reason: 'moved-away-with-money',
          from: economicAccount('estate', record.cashAccountId),
          to: economicAccount('external', 'outside-town'),
          amount: estateCash,
        })
      : undefined;
  if (takenOut !== undefined) {
    cash.push({
      from: estate,
      to: { kind: 'outside' },
      amount: estateCash,
      reason: 'taken-along',
    });
    estateCash = 0;
  }
  if (record.cause === 'emigration')
    for (const [commodity, quantity] of Object.entries(estateGoods).sort(([a], [b]) => cmp(a, b))) {
      if (quantity > 0)
        goods.push({
          from: estate,
          to: { kind: 'outside' },
          commodity,
          quantity,
          reason: 'taken-along',
        });
      delete estateGoods[commodity];
    }
  if (estateCash > 0 && householdSuccession) {
    const plan = planHouseholdEstateCash({
      total: estateCash,
      order: householdSuccession.order,
      ownClaims: householdEstateClaims(w, id, populationEventId),
      partnerIds: householdSuccession.partnerIds,
      kinIds: householdSuccession.kinIds,
      available: (residentId) =>
        !householdSuccession.excludedIds?.includes(residentId) &&
        Object.hasOwn(w.agents, residentId),
    });
    // The plan splits integer cents; any sub-cent difference stays with the first beneficiary
    // (or custody) so the estate account empties to exactly zero and money is conserved.
    const planned = plan.shares.reduce((n, s) => n + s.amount, plan.custody);
    const residual = estateCash - planned;
    const shares = plan.shares.map((s, index) =>
      index === 0 ? { ...s, amount: s.amount + residual } : s,
    );
    let custody = plan.custody;
    if (!shares.length) custody += residual;
    for (const share of shares) {
      cash.push({
        from: estate,
        to: { kind: 'resident', id: share.beneficiaryId },
        amount: share.amount,
        reason: share.step === 'partner' ? 'household-partner' : 'household-succession',
      });
      estateCash -= share.amount;
    }
    if (custody > 0)
      cash.push({
        from: estate,
        to: { kind: 'treasury' },
        amount: custody,
        reason: 'escheat',
      });
    estateCash = 0;
  } else if (estateCash > 0)
    cash.push({ from: estate, to: { kind: 'treasury' }, amount: estateCash, reason: 'escheat' });
  const publicId = w.publicGovernance?.authority.grant.id ?? 'town';
  const publicPrincipal: ResourcePrincipal = { kind: 'public', id: publicId };
  const publicCanControl =
    !!w.publicGovernance?.authority.grant.resourceCustody &&
    w.publicGovernance.authority.grant.id === publicId;
  const source: EstateSettlementSource = {
    kind: 'estate',
    policyVersion: ESTATE_SETTLEMENT_SOURCE_VERSION,
    residentId: id,
    populationEventId,
    settledAt: at,
  };
  const stocks: MaterialStock[] = [];
  const control: PrincipalControlChanged[] = [];
  const left = Object.fromEntries(Object.entries(estateGoods).filter(([, q]) => q > 0));
  const location = custody.locationId ?? Object.keys(w.locations).sort(cmp)[0];
  if (Object.keys(left).length) {
    if (!w.materials || !location) throw Error('resident-estate-goods-need-materials');
    {
      // Made in the dead resident's name (the only way a stock begins) and passed with the rest.
      const stock: MaterialStock = {
        id: `estate-${record.cashAccountId.slice('estate-'.length)}`,
        ownerId: id,
        control: initialResourceControl(id, at, w.materials.policy.control),
        title: `Estate of ${id}`,
        locationId: location,
        contributors: [id],
        readers: [id],
        inventory: left,
        status: 'open',
        revision: 1,
        at,
      };
      stocks.push(stock);
      for (const [commodity, quantity] of Object.entries(left).sort(([a], [b]) => cmp(a, b)))
        goods.push({
          from: estate,
          to: { kind: 'stock', id: stock.id },
          commodity,
          quantity,
          reason: 'escheat',
        });
      if (!w.materials.resourcePrincipals || !publicCanControl)
        kept.push({ kind: 'stock', id: stock.id, reason: 'public-cannot-control-stocks' });
      else
        control.push(
          inheritPrincipalControl({
            snapshot: resourcePrincipalSnapshot(stock),
            resourceKind: 'stock',
            resourceId: stock.id,
            resourceRevision: 1,
            target: publicPrincipal,
            source,
          }),
        );
    }
  }
  // Control of what the dead resident (or an enterprise closing with them) controlled.
  const from = (p: ResourcePrincipal) =>
    (p.kind === 'resident' && p.id === id) || (p.kind === 'enterprise' && closing.includes(p.id));
  for (const s of Object.values(w.materials?.stocks ?? {}).sort((a, b) => cmp(a.id, b.id))) {
    if (s.status === 'closed' || !from(effectiveController(s))) continue;
    const reason =
      !w.materials?.resourcePrincipals || !publicCanControl
        ? 'public-cannot-control-stocks'
        : undefined;
    if (reason) kept.push({ kind: 'stock', id: s.id, reason });
    else
      control.push(
        inheritPrincipalControl({
          snapshot: resourcePrincipalSnapshot(s),
          resourceKind: 'stock',
          resourceId: s.id,
          resourceRevision: s.revision,
          target: publicPrincipal,
          source,
        }),
      );
  }
  for (const b of Object.values(w.premises?.buildings ?? {}).sort((x, y) => cmp(x.id, y.id))) {
    if ((b.status === 'demolished' && b.footprintReleased) || !from(effectiveController(b)))
      continue;
    const reason =
      !w.premises?.resourcePrincipals || !publicCanControl
        ? 'public-cannot-control-buildings'
        : Object.values(w.premises.projects).some(
              (p) => p.buildingId === b.id && p.status === 'open',
            )
          ? 'premises-construction-in-progress'
          : undefined;
    if (reason) kept.push({ kind: 'premises', id: b.id, reason });
    else
      control.push(
        inheritPrincipalControl({
          snapshot: resourcePrincipalSnapshot(b),
          resourceKind: 'premises',
          resourceId: b.id,
          resourceRevision: b.revision,
          target: publicPrincipal,
          source,
        }),
      );
  }
  for (const p of Object.values(w.premises?.projects ?? {}).sort((a, b) => cmp(a.id, b.id)))
    if (p.status === 'open' && from(p.controller))
      kept.push({
        kind: 'construction-project',
        id: p.id,
        reason: 'open-project-keeps-its-controller',
      });
  return {
    policyVersion: VERSION,
    residentId: id,
    populationEventId,
    publicId,
    commerce: [...commerce.events, ...enterpriseCommerceEvents],
    bank,
    wageWriteOffs,
    closedEnterprises: closing,
    stocks,
    control,
    cash,
    goods,
    ...(takenOut === undefined ? {} : { takenOut }),
    losses,
    kept,
    ...(recalledParcels.length ? { recalledParcels } : {}),
  };
}
/** Why a dead owner's wholly-owned enterprise cannot close with the estate; undefined: it closes. */
function enterpriseClosureBlocker(
  w: WorldProjection,
  enterprise: EnterpriseState,
): string | undefined {
  if (enterprise.control) return 'enterprise-under-explicit-management';
  if (enterprise.employeeAgentIds.length) return 'enterprise-has-employees';
  if (hasProtectedEarnedLabor(enterprise)) return 'enterprise-earned-wages-unpaid';
  if (hasOpenEnterpriseObligations(w, enterprise.enterpriseId))
    return 'enterprise-resource-obligations-open';
  return undefined;
}
function hasOpenEnterpriseObligations(w: WorldProjection, enterpriseId: string) {
  return (
    Object.values(w.materials?.reservations?.records ?? {}).some(
      (r) =>
        r.principalVersion === 'resource-principals-v2' &&
        r.status !== 'settled' &&
        r.beneficiary.kind === 'enterprise' &&
        r.beneficiary.id === enterpriseId,
    ) ||
    Object.values(w.premises?.projects ?? {}).some(
      (p) =>
        p.status === 'open' &&
        p.controller.kind === 'enterprise' &&
        p.controller.id === enterpriseId,
    )
  );
}

// ------------------------------------------------------------------------------------- replay

/** Applies the recorded facts through each owning domain; it never re-decides the settlement. */
export function applyResidentEstateProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentEstateSettled') return undefined;
  const fail = (reason: string): never => {
    throw Error(reason);
  };
  const p = e.payload,
    id = p.residentId,
    exits = w.residentExits ?? fail('resident-estate-settlement-source-mismatch'),
    record = exits.records[id] ?? fail('resident-estate-settlement-source-mismatch');
  if (
    !w.residentVitality ||
    p.policyVersion !== VERSION ||
    e.occurredAt !== w.clock.now ||
    record.at !== w.clock.now ||
    record.populationEventId !== p.populationEventId ||
    exits.cash.accounts[record.cashAccountId]?.status !== 'held'
  )
    fail('resident-estate-settlement-source-mismatch');
  const at = w.clock.now;
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  const near = (a: number, b: number) =>
    Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  const sameBag = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => near(a[k] ?? 0, b[k] ?? 0));
  // Every movement, netted per holder; holders a domain owns must match that domain's events.
  const cashDelta = new Map<string, number>();
  const goodsDelta = new Map<string, Record<string, number>>();
  for (const m of p.cash) {
    if (!positive(m.amount) || holderKey(m.from) === holderKey(m.to))
      fail('invalid-estate-cash-move');
    cashDelta.set(holderKey(m.from), (cashDelta.get(holderKey(m.from)) ?? 0) - m.amount);
    cashDelta.set(holderKey(m.to), (cashDelta.get(holderKey(m.to)) ?? 0) + m.amount);
  }
  for (const m of p.goods) {
    if (!positive(m.quantity) || holderKey(m.from) === holderKey(m.to))
      fail('invalid-estate-goods-move');
    for (const [h, sign] of [
      [m.from, -1],
      [m.to, 1],
    ] as const) {
      const bag = goodsDelta.get(holderKey(h)) ?? {};
      bag[m.commodity] = (bag[m.commodity] ?? 0) + sign * m.quantity;
      goodsDelta.set(holderKey(h), bag);
    }
  }
  const expectedClosedEnterpriseIds = Object.values(w.enterprises)
    .filter(
      (enterprise) =>
        enterprise.status !== 'closed' &&
        !isStateOwnedEnterprise(enterprise) &&
        enterprise.ownerAgentId === id &&
        enterpriseClosureBlocker(w, enterprise) === undefined,
    )
    .map((enterprise) => enterprise.enterpriseId)
    .sort();
  const recordedClosedEnterpriseIds = [...p.closedEnterprises].sort();
  if (
    expectedClosedEnterpriseIds.length !== recordedClosedEnterpriseIds.length ||
    expectedClosedEnterpriseIds.some((id, index) => id !== recordedClosedEnterpriseIds[index])
  )
    fail('estate-closed-enterprise-set-mismatch');
  const closing = new Set(expectedClosedEnterpriseIds);
  for (const recalled of p.recalledParcels ?? [])
    if (!closing.has(recalled.enterpriseId)) fail('estate-recalled-parcel-of-open-enterprise');
  // Replay asks the owning commerce rules what every order must become; it never keeps a second
  // hand-written final-state table that can drift from the decision.
  const expectedOrders = new Map<string, Order>();
  const expectedClosureCash: { from: string; to: string; amount: number }[] = [];
  const expectedClosureGoods: {
    from: string;
    to: string;
    commodity: string;
    quantity: number;
  }[] = [];
  const expectedHolder = (holderId: string, enterprise = false): string =>
    enterprise
      ? `enterprise:${holderId}`
      : Object.hasOwn(w.agents, holderId)
        ? `resident:${holderId}`
        : holderId === id
          ? `estate:${holderId}`
          : 'treasury';
  if (w.residentCommerce) {
    const sellerOperational = (enterpriseId: string) => {
      const enterprise = w.enterprises[enterpriseId];
      return enterprise !== undefined && isEnterpriseOperational(enterprise);
    };
    const buyerClosure = closeCommerceOfDeceased(
      w.residentCommerce,
      id,
      at,
      (residentId) => Object.hasOwn(w.agents, residentId),
      sellerOperational,
    );
    for (const event of buyerClosure.events)
      if (event.type === 'OrderChanged') expectedOrders.set(event.order.id, event.order);
    for (const move of buyerClosure.cash)
      expectedClosureCash.push({
        from: 'escrow',
        to: expectedHolder(move.to, move.kind === 'enterprise'),
        amount: move.amount,
      });
    for (const move of buyerClosure.goods)
      expectedClosureGoods.push({
        from: 'escrow',
        to: expectedHolder(move.to, move.kind === 'enterprise'),
        commodity: move.commodity,
        quantity: move.quantity,
      });
    for (const enterpriseId of expectedClosedEnterpriseIds) {
      const closure = closeCommerceOfEnterprise(w.residentCommerce, enterpriseId, at);
      for (const event of closure.events)
        if (event.type === 'OrderChanged') expectedOrders.set(event.order.id, event.order);
      for (const move of closure.cash)
        expectedClosureCash.push({
          from: 'escrow',
          to: expectedHolder(move.to),
          amount: move.amount,
        });
      for (const move of closure.goods)
        expectedClosureGoods.push({
          from: 'escrow',
          to: `enterprise:${enterpriseId}`,
          commodity: move.commodity,
          quantity: move.quantity,
        });
    }
  }
  for (const recalled of p.recalledParcels ?? [])
    expectedClosureGoods.push({
      from: `parcel:${recalled.id}`,
      to: `enterprise:${recalled.enterpriseId}`,
      commodity: recalled.commodity,
      quantity: recalled.quantity,
    });
  const actualClosureCash = p.cash
    .filter((move) => move.reason === 'commerce-closed')
    .map((move) => ({ from: holderKey(move.from), to: holderKey(move.to), amount: move.amount }));
  const actualClosureGoods = p.goods
    .filter((move) => move.from.kind === 'parcel' || move.from.kind === 'escrow')
    .map((move) => ({
      from: holderKey(move.from),
      to: holderKey(move.to),
      commodity: move.commodity,
      quantity: move.quantity,
    }));
  const cashKey = (move: { from: string; to: string; amount: number }) =>
    `${move.from}|${move.to}|${move.amount}`;
  const goodsKey = (move: { from: string; to: string; commodity: string; quantity: number }) =>
    `${move.from}|${move.to}|${move.commodity}|${move.quantity}`;
  if (
    actualClosureCash.map(cashKey).sort().join('\n') !==
      expectedClosureCash.map(cashKey).sort().join('\n') ||
    actualClosureGoods.map(goodsKey).sort().join('\n') !==
      expectedClosureGoods.map(goodsKey).sort().join('\n')
  )
    fail('estate-commerce-closure-ledger-mismatch');
  const expectedOrderIds = [...expectedOrders.keys()].sort();
  const actualOrderIds = p.commerce
    .filter(
      (event): event is Extract<CommerceEvent, { type: 'OrderChanged' }> =>
        event.type === 'OrderChanged',
    )
    .map((event) => event.order.id)
    .sort();
  if (
    expectedOrderIds.length !== actualOrderIds.length ||
    expectedOrderIds.some((orderId, index) => orderId !== actualOrderIds[index])
  )
    fail('estate-commerce-order-set-mismatch');
  let next: WorldProjection = w;
  // 1. Commerce: escrow and held goods move only as its own events record.
  if (p.commerce.length) {
    let state = next.residentCommerce ?? fail('commerce-not-enabled');
    for (const ev of p.commerce) {
      const parties =
        ev.type === 'OrderChanged'
          ? [ev.order.buyerId, ev.order.sellerId]
          : ev.type === 'OfferChanged'
            ? [ev.offer.sellerId]
            : ev.type === 'DepositChanged'
              ? [ev.deposit.payerId, ev.deposit.beneficiaryId]
              : ev.type === 'PaymentRequestChanged'
                ? [ev.request.requesterId, ...ev.request.payers]
                : [];
      const sellerEnterprise =
        ev.type === 'OrderChanged'
          ? ev.order.sellerAccount?.id
          : ev.type === 'OfferChanged'
            ? ev.offer.sellerAccount?.id
            : undefined;
      if (!parties.includes(id) && !(sellerEnterprise && closing.has(sellerEnterprise)))
        fail('estate-commerce-must-involve-the-dead');
      if (ev.type === 'OrderChanged') {
        const previous = state.orders[ev.order.id];
        const expected = expectedOrders.get(ev.order.id);
        if (expected && canonicalJsonDigest(expected) !== canonicalJsonDigest(ev.order))
          fail('estate-commerce-order-rule-mismatch');
        const seller = previous?.sellerAccount && w.enterprises[previous.sellerAccount.id];
        if (previous && seller && !isEnterpriseOperational(seller)) {
          // No escrow may be recorded as received by a stopped enterprise.
          if ((cashDelta.get(`enterprise:${previous.sellerAccount!.id}`) ?? 0) > 1e-9)
            fail('estate-commerce-stopped-enterprise-payee');
        }
      }
      state = applyCommerceEvent(state, ev);
    }
    const was = commerceEscrowStock(next.residentCommerce),
      now = commerceEscrowStock(state);
    const delta: Record<string, number> = {};
    for (const k of new Set([...Object.keys(was), ...Object.keys(now)]))
      delta[k] = (now[k] ?? 0) - (was[k] ?? 0);
    if (
      !near(
        commerceEscrowBalance(state) - commerceEscrowBalance(next.residentCommerce!),
        cashDelta.get('escrow') ?? 0,
      ) ||
      !sameBag(delta, goodsDelta.get('escrow') ?? {})
    )
      fail('estate-commerce-escrow-mismatch');
    next = { ...next, residentCommerce: state };
  } else if (cashDelta.has('escrow') || goodsDelta.has('escrow'))
    fail('estate-commerce-escrow-mismatch');
  // 1b. In-flight parcels of a closing enterprise end here; their goods are now the enterprise's.
  if (p.recalledParcels?.length) {
    let logistics = next.residentLogistics ?? fail('estate-recalled-parcel-without-logistics');
    const open = { ...logistics.open };
    const custody = { ...logistics.custody };
    const parcels = { ...logistics.parcels };
    for (const recalled of p.recalledParcels) {
      const parcel = parcels[recalled.id];
      if (
        !parcel ||
        parcelEnterpriseId(w, parcel) !== recalled.enterpriseId ||
        parcel.status !== 'sent' ||
        parcel.commodity !== recalled.commodity ||
        !near(parcel.quantity, recalled.quantity)
      )
        throw Error('estate-recalled-parcel-mismatch');
      const found = parcel;
      parcels[recalled.id] = {
        ...found,
        revision: found.revision + 1,
        status: 'cancelled',
        cancelledAt: at,
        cancelledReason: 'enterprise-estate-closed',
      };
      for (const id of new Set([found.senderId, found.recipientId])) {
        const left = (open[id] ?? []).filter((parcelId) => parcelId !== recalled.id);
        if (left.length) open[id] = left;
        else delete open[id];
      }
      const held = (custody[recalled.commodity] ?? 0) - recalled.quantity;
      if (held < -1e-9) fail('estate-recalled-parcel-custody');
      if (Math.abs(held) <= 1e-9) delete custody[recalled.commodity];
      else custody[recalled.commodity] = held;
      const parcelDelta = goodsDelta.get(`parcel:${recalled.id}`) ?? {};
      if (!sameBag(parcelDelta, { [recalled.commodity]: -recalled.quantity }))
        fail('estate-recalled-parcel-goods');
    }
    logistics = { ...logistics, parcels, open, custody };
    next = { ...next, residentLogistics: logistics };
  }
  // 2. The bank.
  if (p.bank.length || cashDelta.has('bank')) {
    let bank = next.bank ?? fail(refusal('bank-unavailable'));
    for (const ev of p.bank) {
      const subjects: readonly string[] =
        ev.type === 'WithdrawalMade' ||
        ev.type === 'TimedWithdrawalMade' ||
        ev.type === 'DepositForfeited'
          ? [ev.agentId]
          : ev.type === 'LoanRepaid' ||
              ev.type === 'LoanWrittenOff' ||
              ev.type === 'DefaultedLoanRecovered' ||
              ev.type === 'DefaultedLoanWrittenOff'
            ? [ev.borrowerAgentId]
            : // The dead's idle interest period closes with nothing paid.
              ev.type === 'TimeWeightedDepositInterestPaid' &&
                ev.settlements.every((x) => x.amount === 0)
              ? ev.settlements.map((x) => x.agentId)
              : fail('estate-bank-event-unsupported');
      if (subjects.length === 0 || subjects.some((subject) => subject !== id))
        fail('estate-bank-event-must-concern-the-dead');
      bank = applyCreditEvent(bank, ev);
    }
    if (!near(bank.balance - next.bank!.balance, cashDelta.get('bank') ?? 0))
      fail('estate-bank-cash-mismatch');
    next = { ...next, bank };
  }
  // Wages owed to the dead, written off.
  for (const x of p.wageWriteOffs) {
    if (x.event.actorId !== id) fail('estate-write-off-must-concern-the-dead');
    const e = next.enterprises[x.enterpriseId] ?? fail('estate-write-off-enterprise-missing');
    next = {
      ...next,
      enterprises: {
        ...next.enterprises,
        [x.enterpriseId]: applyEnterpriseDomainEvent(e, x.event),
      },
    };
  }
  // 3. Enterprises closing with the estate: everything they hold leaves with the recorded moves.
  for (const enterpriseId of expectedClosedEnterpriseIds) {
    const e = next.enterprises[enterpriseId];
    if (
      !e ||
      e.ownerAgentId !== id ||
      e.control ||
      e.status === 'closed' ||
      e.employeeAgentIds.length
    )
      fail('estate-enterprise-closure-source-mismatch');
    const expectedParcels = Object.values(w.residentLogistics?.parcels ?? {})
      .filter(
        (parcel) => parcelEnterpriseId(w, parcel) === enterpriseId && parcel.status === 'sent',
      )
      .map((parcel) => parcel.id)
      .sort();
    const recordedParcels = (p.recalledParcels ?? [])
      .filter((parcel) => parcel.enterpriseId === enterpriseId)
      .map((parcel) => parcel.id)
      .sort();
    if (
      expectedParcels.length !== recordedParcels.length ||
      expectedParcels.some((parcelId, index) => parcelId !== recordedParcels[index])
    )
      fail('estate-recalled-parcel-set-mismatch');
    const out: Record<string, number> = {};
    for (const [k, q] of Object.entries(e!.inventory)) if (q) out[k] = -q;
    if (
      !near(-e!.balance, cashDelta.get(`enterprise:${enterpriseId}`) ?? 0) ||
      !sameBag(out, goodsDelta.get(`enterprise:${enterpriseId}`) ?? {})
    )
      fail('estate-enterprise-assets-mismatch');
    next = {
      ...next,
      enterprises: {
        ...next.enterprises,
        [enterpriseId]: applyEnterpriseDomainEvent(e, { type: 'EnterpriseClosed', closedAt: at }),
      },
    };
  }
  // Holders this event owns: living residents (receive only), the treasury (receives only) and
  // the settling estate, which ends empty.
  const agents = { ...next.agents };
  let treasury = next.treasury;
  const takenAlong = cashDelta.get('outside') ?? 0;
  if (
    ((takenAlong !== 0 || goodsDelta.has('outside')) && record.cause !== 'emigration') ||
    !near(-takenAlong, p.takenOut === undefined ? 0 : calculateCirculatingMoneyDelta(p.takenOut))
  )
    fail('estate-taken-out-mismatch');
  for (const [key, delta] of cashDelta) {
    const [kind, ...rest] = key.split(':');
    const hid = rest.join(':');
    if (
      kind === 'escrow' ||
      kind === 'bank' ||
      kind === 'outside' ||
      (kind === 'enterprise' && closing.has(hid))
    )
      continue;
    if (kind === 'enterprise') {
      // commerce-enterprise-sellers-v1: an enterprise that is not closing still receives what an
      // order owed it.
      const e = next.enterprises[hid] ?? fail('estate-cash-recipient-unknown-enterprise');
      if (delta < 0) fail('estate-cannot-take-from-the-living');
      next = {
        ...next,
        enterprises: {
          ...next.enterprises,
          [hid]: applyEnterpriseCommerceCash(e, delta),
        },
      };
      continue;
    }
    if (kind === 'resident') {
      const a = agents[hid] ?? fail('estate-cash-recipient-without-body');
      if (delta < 0) fail('estate-cannot-take-from-the-living');
      agents[hid] = { ...a, balance: a.balance + delta };
    } else if (kind === 'treasury') {
      if (delta < 0) fail('estate-cannot-take-from-the-treasury');
      treasury = (treasury ?? 0) + delta;
    } else if (key !== `estate:${id}`) fail('estate-cash-holder-unsupported');
  }
  const account = exits.cash.accounts[record.cashAccountId]!;
  const cash = applyEstateCashEvent(exits.cash, {
    type: 'EstateCashDistributed',
    id: account.id,
    previousRevision: account.revision,
    at,
    policyVersion: VERSION,
    received: p.cash.filter((m) => m.to.kind === 'estate').reduce((n, m) => n + m.amount, 0),
    paid: p.cash.filter((m) => m.from.kind === 'estate').reduce((n, m) => n + m.amount, 0),
  });
  const created = new Map(p.stocks.map((s) => [s.id, s]));
  for (const [key, delta] of goodsDelta) {
    const [kind, ...rest] = key.split(':');
    const hid = rest.join(':');
    if (
      kind === 'escrow' ||
      kind === 'parcel' ||
      kind === 'outside' ||
      (kind === 'enterprise' && closing.has(hid)) ||
      key === `estate:${id}`
    )
      continue;
    if (kind === 'enterprise') {
      const e = next.enterprises[hid] ?? fail('estate-goods-recipient-unknown-enterprise');
      const inventory = { ...e.inventory };
      for (const [k, q] of Object.entries(delta)) {
        if (q < 0) fail('estate-cannot-take-from-the-living');
        inventory[k] = (inventory[k] ?? 0) + q;
      }
      next = { ...next, enterprises: { ...next.enterprises, [hid]: { ...e, inventory } } };
      continue;
    }
    if (kind === 'resident') {
      const a = agents[hid] ?? fail('estate-goods-recipient-without-body');
      const inventory = { ...a.inventory };
      for (const [k, q] of Object.entries(delta)) {
        if (q < 0) fail('estate-cannot-take-from-the-living');
        inventory[k] = (inventory[k] ?? 0) + q;
      }
      agents[hid] = { ...a, inventory };
    } else if (kind === 'stock') {
      const s = created.get(hid) ?? fail('estate-goods-stock-not-made-by-the-estate');
      if (!sameBag(delta, s.inventory)) fail('estate-stock-goods-mismatch');
    } else fail('estate-goods-holder-unsupported');
  }
  const bag = (to: boolean) =>
    p.goods
      .filter((m) => holderKey(to ? m.to : m.from) === `estate:${id}`)
      .reduce<
        Record<string, number>
      >((r, m) => ({ ...r, [m.commodity]: (r[m.commodity] ?? 0) + m.quantity }), {});
  const materials = applyEstateMaterialEvent(exits.materials, {
    type: 'EstateBackpackDistributed',
    id: record.backpackCustodyId,
    at,
    policyVersion: VERSION,
    received: bag(true),
    released: bag(false),
  });
  next = {
    ...next,
    agents,
    ...(treasury === undefined ? {} : { treasury }),
    moneySupply: next.moneySupply - takenAlong,
    residentExits: { ...exits, cash, materials },
  };
  // 4. The public stock for the goods, made in the dead resident's name; then control passes.
  for (const s of p.stocks) {
    if (
      !next.materials ||
      next.materials.stocks[s.id] ||
      s.ownerId !== id ||
      s.revision !== 1 ||
      s.at !== at ||
      s.status !== 'open' ||
      s.control.policyVersion === 'resource-principals-v2' ||
      !sameResourceControl(s.control, initialResourceControl(id, at, next.materials.policy.control))
    )
      fail('estate-stock-source-mismatch');
    const events: MaterialEvent[] = [
      { type: 'MaterialStockChanged', stock: s },
      {
        type: 'MaterialReceiptRecorded',
        receipt: {
          id: `${s.id}:estate`,
          actorId: 'system',
          at,
          operation: 'estate-settlement',
          stockId: s.id,
          transfers: [
            { from: { kind: 'resident', id }, to: { kind: 'stock', id: s.id }, items: s.inventory },
          ],
          conversions: [],
          efforts: [],
        },
      },
    ];
    next = { ...next, materials: applyMaterialCommit(next.materials, events).state };
  }
  for (const change of p.control) {
    const auth = change.control.authorization;
    if (
      change.request.command.type !== 'inherit' ||
      change.request.command.target.kind !== 'public' ||
      change.request.command.target.id !== p.publicId ||
      auth.source.kind !== 'estate' ||
      auth.source.residentId !== id ||
      auth.source.populationEventId !== p.populationEventId ||
      !(
        (auth.principal.kind === 'resident' && auth.principal.id === id) ||
        (auth.principal.kind === 'enterprise' && closing.has(auth.principal.id))
      )
    )
      fail('estate-control-source-mismatch');
    next = applyPrincipalResourceControlEffects(next, change);
  }
  return next;
}

/**
 * Money and goods held anywhere (residents, enterprises, treasury, bank, commerce escrow, common
 * accounts, estate custody, stocks) add up to the same totals, and so does the money supply, but
 * for exactly what somebody who left took along.
 */
export function assertEstateConserves(
  before: WorldProjection,
  after: WorldProjection,
  settled: Pick<ResidentEstateSettledPayload, 'cash' | 'goods'>,
) {
  const money = (w: WorldProjection) =>
    Object.values(w.agents).reduce((n, a) => n + a.balance, 0) +
    Object.values(w.enterprises).reduce((n, e) => n + e.balance, 0) +
    (w.treasury ?? 0) +
    (w.bank?.balance ?? 0) +
    Object.values(w.commonAccounts?.accounts ?? {}).reduce((n, a) => n + a.balance, 0) +
    (w.residentCommerce ? commerceEscrowBalance(w.residentCommerce) : 0) +
    estateCashBalance(w.residentExits?.cash);
  const goods = (w: WorldProjection) => {
    const totals = new Map<string, number>();
    const add = (items: Inventory) => {
      for (const [k, q] of Object.entries(items)) totals.set(k, (totals.get(k) ?? 0) + q);
    };
    for (const a of Object.values(w.agents)) add(a.inventory);
    for (const e of Object.values(w.enterprises)) add(e.inventory);
    for (const s of Object.values(w.materials?.stocks ?? {})) add(s.inventory);
    for (const o of Object.values(w.residentCommerce?.orders ?? {}))
      if (o.stockHeld > 0) add({ [o.commodity]: o.stockHeld });
    for (const o of Object.values(w.residentCommerce?.offers ?? {}))
      if (o.counter && (o.shelf ?? 0) > 0) add({ [o.commodity]: o.shelf! });
    for (const r of Object.values(w.residentExits?.materials.records ?? {})) add(r.held);
    for (const p of Object.values(w.residentLogistics?.parcels ?? {}))
      if (p.status === 'sent') add({ [p.commodity]: p.quantity });
    return totals;
  };
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));
  const [g0, g1] = [goods(before), goods(after)];
  const taken = settled.cash
    .filter((m) => m.to.kind === 'outside')
    .reduce((n, m) => n + m.amount, 0);
  for (const m of settled.goods)
    if (m.to.kind === 'outside') g1.set(m.commodity, (g1.get(m.commodity) ?? 0) + m.quantity);
  if (
    before.moneySupply !== after.moneySupply + taken ||
    !near(money(before), money(after) + taken) ||
    [...new Set([...g0.keys(), ...g1.keys()])].some((k) => !near(g0.get(k) ?? 0, g1.get(k) ?? 0))
  )
    throw Error('resident-estate-must-conserve-money-and-goods');
}
