/**
 * `mortgage-v1` at the world boundary (RFC W3 §4 D10, invariants 2, 3, 8).
 *
 * - An issue is a two-party agreement (the consent gate runs before this): the principal moves from
 *   the lender to the borrower and the lien is registered on the borrower's property in the same
 *   commit, so a pledged property cannot be sold.
 * - Instalments are collected on the daily cadence, each at its own due instant: paid when the
 *   borrower holds the whole amount, otherwise one default fact.
 * - On default the lender asks for enforcement; the property is then sold through the judicial
 *   auction port (block Ⅰ's interface; its double or the ladder stand-in until the merge binds the
 *   real one). The sale is one commit: the lien is released, the buyer pays the ask, the lender
 *   takes the debt, the owner takes the surplus, any shortfall stays an ordinary claim, and the
 *   title moves to the buyer. Money and title are conserved.
 */
import {
  collectMortgageInstallment,
  decideMortgageEnforcement,
  decideMortgageIssue,
  dueMortgageInstallments,
  emptyMortgageLedger,
  mortgageEnforcementSplit,
  type MortgageLedgerState,
  type MortgageTerms,
} from '@aivilization/credit';
import { decideEnforcedTransfer, PROPERTY_TRANSFER_VERSION } from '@aivilization/premises';
import type { WorldProjection } from '../projection';
import type { MortgageClauseTerms } from '../w3Terms';
import type { JudicialAuctionPort } from '../w3Ports';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import {
  balancedTransaction,
  propertyPartyAccount,
  propertyPartyBalance,
  propertyRegistryOf,
  round2,
  w3Accepted,
  w3Refused,
  type W3PropertyHandlerResult,
} from './property';

export function mortgagesOf(projection: WorldProjection): MortgageLedgerState {
  return w3PropertyStateOf(projection).mortgages ?? emptyMortgageLedger();
}

export const mortgageLienId = (mortgageId: string): string => `lien:mortgage:${mortgageId}`;

export function handleMortgageIssue(input: {
  readonly projection: WorldProjection;
  readonly clause: MortgageClauseTerms;
  readonly terms: MortgageTerms;
  readonly publicLender: boolean;
}): W3PropertyHandlerResult {
  const { projection, terms } = input;
  const registry = propertyRegistryOf(projection);
  const collateral = registry.records[terms.collateralId];
  const lenderBalance = propertyPartyBalance(projection, terms.lenderId);
  if (lenderBalance === undefined) return w3Refused('mortgage:unknown-lender');
  if (propertyPartyBalance(projection, terms.borrowerId) === undefined)
    return w3Refused('mortgage:unknown-borrower');
  const comparable = registry.lastPrice[terms.collateralId]?.price;
  const decision = decideMortgageIssue({
    state: mortgagesOf(projection),
    terms,
    collateralHolderId: collateral?.holderId,
    collateralLienCount: collateral?.liens.length ?? 0,
    lenderBalance,
    publicLender: input.publicLender,
    caps: {
      maximumLoanToValueBps: input.clause.maximumLoanToValueBps,
      minimumEquityBps: input.clause.minimumEquityBps,
    },
    ...(comparable === undefined ? {} : { comparablePrice: comparable }),
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  const lienId = mortgageLienId(terms.mortgageId);
  const transaction = balancedTransaction(`${terms.mortgageId}:principal`, 'mortgage-principal', [
    { account: propertyPartyAccount(projection, terms.lenderId), amount: -terms.principal },
    { account: propertyPartyAccount(projection, terms.borrowerId), amount: terms.principal },
  ]);
  if (transaction === undefined) return w3Refused('mortgage:principal');
  return w3Accepted(
    [
      { type: 'MortgageIssued', payload: { terms, transaction, lienId } },
      {
        type: 'PropertyLienRegistered',
        payload: {
          propertyId: terms.collateralId,
          lienId,
          kind: 'mortgage',
          holderId: terms.lenderId,
          amount: terms.principal,
          at: terms.startedAt,
        },
      },
    ],
    { mortgageId: terms.mortgageId, lienId },
  );
}

/**
 * The collection facts due in `(from, to]`, instalment by instalment in due order across every
 * active mortgage. Balances carry forward within one call, so one long window and its segments
 * produce the same facts.
 */
export function mortgageInstallmentFacts(
  projection: WorldProjection,
  from: number,
  to: number,
  transactionIdFor: (mortgageId: string, index: number) => string,
): readonly { readonly type: string; readonly payload: unknown }[] {
  const ledger = mortgagesOf(projection);
  const due = Object.values(ledger.mortgages)
    .flatMap((record) =>
      dueMortgageInstallments(record, from, to).map((installment) => ({ record, installment })),
    )
    .sort((left, right) =>
      left.installment.dueAt !== right.installment.dueAt
        ? left.installment.dueAt - right.installment.dueAt
        : left.record.terms.mortgageId < right.record.terms.mortgageId
          ? -1
          : left.record.terms.mortgageId > right.record.terms.mortgageId
            ? 1
            : left.installment.index - right.installment.index,
    );
  const balances = new Map<string, number>();
  const balanceOf = (partyId: string) =>
    balances.get(partyId) ?? propertyPartyBalance(projection, partyId) ?? 0;
  const defaulted = new Set<string>();
  const paidCount = new Map<string, number>();
  const facts: { type: string; payload: unknown }[] = [];
  for (const { record, installment } of due) {
    const id = record.terms.mortgageId;
    if (defaulted.has(id)) continue;
    const current = { ...record, paidInstallments: paidCount.get(id) ?? record.paidInstallments };
    const collected = collectMortgageInstallment({
      record: current,
      installment,
      borrowerBalance: balanceOf(record.terms.borrowerId),
    });
    if (collected.kind === 'skipped') continue;
    if (collected.kind === 'defaulted') {
      defaulted.add(id);
      facts.push({ type: 'MortgageDefaulted', payload: { mortgageId: id, at: installment.dueAt } });
      continue;
    }
    const transaction = balancedTransaction(
      transactionIdFor(id, installment.index),
      'mortgage-installment',
      [
        {
          account: propertyPartyAccount(projection, record.terms.borrowerId),
          amount: -collected.amount,
        },
        {
          account: propertyPartyAccount(projection, record.terms.lenderId),
          amount: collected.amount,
        },
      ],
    );
    if (transaction === undefined) continue;
    balances.set(
      record.terms.borrowerId,
      round2(balanceOf(record.terms.borrowerId) - collected.amount),
    );
    balances.set(
      record.terms.lenderId,
      round2(balanceOf(record.terms.lenderId) + collected.amount),
    );
    paidCount.set(id, installment.index + 1);
    facts.push({ type: 'MortgageInstallmentPaid', payload: { installment, transaction } });
  }
  return facts;
}

export function handleMortgageEnforce(input: {
  readonly projection: WorldProjection;
  readonly mortgageId: string;
  readonly lenderId: string;
  readonly auctionId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const decision = decideMortgageEnforcement({
    record: mortgagesOf(input.projection).mortgages[input.mortgageId],
    lenderId: input.lenderId,
  });
  if (!decision.accepted) return w3Refused(decision.reason);
  return w3Accepted(
    [
      {
        type: 'MortgageEnforced',
        payload: { mortgageId: input.mortgageId, auctionId: input.auctionId, at: input.at },
      },
    ],
    { mortgageId: input.mortgageId, auctionId: input.auctionId },
  );
}

/** The buyer takes the enforced property at the auction's current ask. */
export function handleMortgageAuctionSale(input: {
  readonly projection: WorldProjection;
  readonly mortgageId: string;
  readonly buyerId: string;
  readonly auction: JudicialAuctionPort;
  readonly transferId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection } = input;
  const record = mortgagesOf(projection).mortgages[input.mortgageId];
  if (record === undefined) return w3Refused('mortgage:unknown-mortgage');
  if (record.status !== 'enforced' || record.enforcement === undefined)
    return w3Refused('mortgage:not-enforced');
  const reading = input.auction.readingFor(record.enforcement.auctionId);
  if (reading === undefined) return w3Refused('mortgage:auction-not-listed');
  if (reading.status === 'sold' || reading.status === 'withdrawn')
    return w3Refused(`mortgage:auction-${reading.status}`);
  const price = round2(reading.askPrice);
  const buyerBalance = propertyPartyBalance(projection, input.buyerId);
  if (buyerBalance === undefined) return w3Refused('mortgage:unknown-buyer');
  if (buyerBalance + 1e-9 < price) return w3Refused('mortgage:buyer-cannot-pay');
  const ownerId = record.terms.borrowerId;
  const enforced = decideEnforcedTransfer({
    state: propertyRegistryOf(projection),
    propertyId: record.terms.collateralId,
    enforcingLienId: record.lienId,
    buyerId: input.buyerId,
    at: input.at,
  });
  if (!enforced.accepted) return w3Refused(enforced.reason);
  const split = mortgageEnforcementSplit({ record, salePrice: price, at: input.at });
  const transaction = balancedTransaction(input.transferId, 'mortgage-enforcement-sale', [
    { account: propertyPartyAccount(projection, input.buyerId), amount: -price },
    { account: propertyPartyAccount(projection, record.terms.lenderId), amount: split.toLender },
    { account: propertyPartyAccount(projection, ownerId), amount: split.toOwner },
  ]);
  if (transaction === undefined) return w3Refused('mortgage:price');
  const lien = propertyRegistryOf(projection).records[record.terms.collateralId]!.liens.find(
    (entry) => entry.lienId === record.lienId,
  )!;
  return w3Accepted(
    [
      {
        type: 'PropertyLienReleased',
        payload: {
          propertyId: record.terms.collateralId,
          lienId: record.lienId,
          kind: lien.kind,
          holderId: lien.holderId,
          amount: lien.amount,
          at: input.at,
        },
      },
      {
        type: 'PropertyTransferred',
        payload: {
          transfer: {
            version: PROPERTY_TRANSFER_VERSION,
            transferId: input.transferId,
            propertyId: record.terms.collateralId,
            sellerId: ownerId,
            buyerId: input.buyerId,
            price,
            custodyId: `custody:auction:${record.enforcement.auctionId}`,
            at: input.at,
          },
          record: enforced.value,
          transaction,
          enforcement: {
            mortgageId: input.mortgageId,
            lienId: record.lienId,
            toLender: split.toLender,
            toOwner: split.toOwner,
            shortfall: split.shortfall,
          },
        },
      },
    ],
    { mortgageId: input.mortgageId, price, ...split },
  );
}
