/**
 * W4 block Ⅰ's world-event family: commercial banks, the liquidity window, deposit insurance, bank
 * resolution and pledge enforcement (27 types, RFC W4 §5).
 *
 * Registered once in `worldAppliers.ts` (`projection.ts` never moves). Z2: every type outside
 * `W4_BANKING_EVENT_TYPES` returns `undefined`, so no other family is shadowed and no legacy replay
 * changes. The applier decides nothing: each fact carries its final amounts, its ledger moves go
 * through the `credit` mutations (which refuse an impossible fold by name) and its money moves go
 * through one balanced transaction. A deposit is never a money account: only the vault
 * `bank:<bankId>` and the cash accounts move M0, and only an outside counterpart changes the supply.
 */
import {
  bankDepositAccountIdOf,
  emptyCommercialBankLedger,
  withDepositAccountOpened,
  withDepositDelta,
  withInterbankPosition,
  withLenderOfLastResortDelta,
  withLoanDelta,
  withLoanIssued,
  withLoanRemoved,
  withTermDepositClosed,
  withTermDepositOpened,
  withoutInterbankPosition,
  type CommercialBankLedger,
  type DepositInsuranceAccount,
  type InterbankPosition,
} from '@aivilization/credit';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';
import { cowSet } from './projectionDraft';
import { readW3InstitutionState, writeW3InstitutionState } from './w3InstitutionSidecar';
import { moveHolderStock, moveLocatedHolderStock, settleFiscalTaxClaims } from './w4MetroApplier';
import {
  W4_BANKING_EVENT_TYPES,
  type W4BankingEventPayloadByType,
  type W4BankingEventType,
} from './w4BankingEvents';
import {
  applyW4BankingTransfer,
  bankRefusalKey,
  w4BankingStateOf,
  withBank,
  writeW4BankingState,
  type W4BankRecord,
  type W4BankingState,
} from './handlers/banking';

const FAMILY: ReadonlySet<string> = new Set<string>(W4_BANKING_EVENT_TYPES);

function bankOrThrow(state: W4BankingState, bankId: string, type: string): W4BankRecord {
  const bank = state.banks[bankId];
  if (bank === undefined) throw new Error(`w4-bank-unknown:${type}:${bankId}`);
  return bank;
}

function updateBank(
  projection: WorldProjection,
  bankId: string,
  type: string,
  change: (bank: W4BankRecord) => W4BankRecord,
): WorldProjection {
  const state = w4BankingStateOf(projection);
  return writeW4BankingState(projection, withBank(state, change(bankOrThrow(state, bankId, type))));
}

const withLedger = (bank: W4BankRecord, ledger: CommercialBankLedger): W4BankRecord => ({
  ...bank,
  ledger,
});

function withoutKeys(
  record: Readonly<Record<string, number>>,
  keys: readonly string[],
): Record<string, number> {
  const next = { ...record };
  for (const key of keys) delete next[key];
  return next;
}

function addPending(bank: W4BankRecord, id: string, cents: number): W4BankRecord {
  const value = (bank.pendingInterest[id] ?? 0) + cents;
  const pendingInterest = { ...bank.pendingInterest };
  if (value === 0) delete pendingInterest[id];
  else pendingInterest[id] = value;
  return { ...bank, pendingInterest };
}

/** Take cents from a holder's deposits at one bank: the demand account first, then terms in id order. */
function takeDeposits(bank: W4BankRecord, holderId: string, amountCents: number): W4BankRecord {
  let remaining = amountCents;
  let ledger = bank.ledger;
  const accountId = bankDepositAccountIdOf(bank.bankId, holderId);
  const account = ledger.deposits[accountId];
  if (account !== undefined && remaining > 0) {
    const take = Math.min(account.balanceCents, remaining);
    if (take > 0) ledger = withDepositDelta(ledger, accountId, -take);
    remaining -= take;
  }
  for (const termId of Object.keys(ledger.termDeposits).sort()) {
    if (remaining === 0) break;
    const term = ledger.termDeposits[termId]!;
    if (term.holderId !== holderId) continue;
    const take = Math.min(term.principalCents, remaining);
    remaining -= take;
    ledger =
      take === term.principalCents
        ? withTermDepositClosed(ledger, termId)
        : {
            ...ledger,
            termDeposits: {
              ...ledger.termDeposits,
              [termId]: { ...term, principalCents: term.principalCents - take },
            },
          };
  }
  if (remaining > 0) throw new Error(`w4-bank-deposit-claim-overpaid:${bank.bankId}:${holderId}`);
  return withLedger(bank, ledger);
}

/** Change one interbank position on both banks' ledgers (principal reduced, or removed at zero). */
function reduceInterbank(
  state: W4BankingState,
  position: InterbankPosition,
  paidCents: number,
): W4BankingState {
  let next = state;
  for (const bankId of [position.lenderBankId, position.borrowerBankId]) {
    const bank = next.banks[bankId];
    if (bank === undefined || bank.ledger.interbank[position.positionId] === undefined) continue;
    const principalCents = position.principalCents - paidCents;
    const ledger =
      principalCents <= 0
        ? withoutInterbankPosition(bank.ledger, position.positionId)
        : {
            ...bank.ledger,
            interbank: {
              ...bank.ledger.interbank,
              [position.positionId]: { ...position, principalCents },
            },
          };
    next = withBank(next, withLedger(bank, ledger));
  }
  return next;
}

function insuranceOf(state: W4BankingState, bankId: string): DepositInsuranceAccount {
  return (
    state.insurance[bankId] ?? {
      version: 'deposit-insurance-v1',
      bankId,
      insuredDepositsCents: 0,
      premiumsPaidCents: 0,
      payoutsCents: 0,
      subrogatedClaims: {},
    }
  );
}

function withInsurance(state: W4BankingState, account: DepositInsuranceAccount): W4BankingState {
  return { ...state, insurance: { ...state.insurance, [account.bankId]: account } };
}

/** Move goods between two holders (`enterprise:<id>[@branch]`, an enterprise id or a resident). */
function moveGoods(
  projection: WorldProjection,
  fromHolder: string,
  toId: string,
  lines: readonly { readonly commodity: string; readonly quantity: number }[],
  type: string,
): WorldProjection {
  const fromId = fromHolder.startsWith('enterprise:')
    ? fromHolder.slice('enterprise:'.length).split('@')[0]!
    : fromHolder;
  let next = projection;
  const adjust = (partyId: string, commodity: string, delta: number) => {
    const agent = next.agents[partyId];
    if (agent !== undefined) {
      const quantity = (agent.inventory[commodity] ?? 0) + delta;
      if (quantity < -1e-9) throw new Error(`w4-pledge-goods-overdrawn:${type}:${partyId}`);
      const inventory = { ...agent.inventory, [commodity]: quantity };
      if (Math.abs(quantity) <= 1e-9) delete inventory[commodity];
      next = { ...next, agents: cowSet('agents', next.agents, partyId, { ...agent, inventory }) };
      return;
    }
    const enterprise = next.enterprises[partyId];
    if (enterprise === undefined) throw new Error(`w4-pledge-unknown-holder:${type}:${partyId}`);
    const quantity = (enterprise.inventory[commodity] ?? 0) + delta;
    if (quantity < -1e-9) throw new Error(`w4-pledge-goods-overdrawn:${type}:${partyId}`);
    const inventory = { ...enterprise.inventory, [commodity]: quantity };
    if (Math.abs(quantity) <= 1e-9) delete inventory[commodity];
    next = {
      ...next,
      enterprises: cowSet('enterprises', next.enterprises, partyId, { ...enterprise, inventory }),
    };
  };
  for (const line of lines) {
    adjust(fromId, line.commodity, -line.quantity);
    adjust(toId, line.commodity, line.quantity);
  }
  return next;
}

/**
 * A municipal bond the window seized leaves the town (W4.F): the W3 claim register names the outside
 * lender of last resort as its holder, so later debt service pays out through the boundary.
 */
function withSeizedBondsOutside(
  projection: WorldProjection,
  claimIds: readonly string[],
): WorldProjection {
  const institutions = readW3InstitutionState(projection);
  const register = institutions?.claims;
  if (institutions === undefined || register === undefined || claimIds.length === 0)
    return projection;
  const entries = { ...register.entries };
  let changed = false;
  for (const claimId of claimIds) {
    const entry = entries[claimId];
    if (entry === undefined) continue;
    entries[claimId] = { ...entry, holderId: SEIZED_BOND_HOLDER_ID };
    changed = true;
  }
  return changed
    ? writeW3InstitutionState(projection, {
        ...institutions,
        claims: { ...register, entries },
      })
    : projection;
}

/** The outside holder of a bond the liquidity window seized (paid through the boundary). */
export const SEIZED_BOND_HOLDER_ID = 'outside:lender-of-last-resort';

type Payload<T extends W4BankingEventType> = W4BankingEventPayloadByType[T];

function applyBankingFact(projection: WorldProjection, event: WorldEvent): WorldProjection {
  const type = event.type as W4BankingEventType;
  const raw: unknown = event.payload;
  switch (type) {
    case 'BankChartered': {
      const p = raw as Payload<'BankChartered'>;
      const state = w4BankingStateOf(projection);
      if (state.banks[p.bankId] !== undefined) throw new Error(`w4-bank-duplicate:${p.bankId}`);
      const bank: W4BankRecord = {
        bankId: p.bankId,
        name: p.name,
        headOfficePlaceId: p.headOfficePlaceId,
        officerIds: [...p.officerIds],
        paidInCapitalCents: p.paidInCapitalCents,
        charteredAt: p.at,
        // An opening bank (no transaction) is endowed at founding; a chartered one is paid in.
        reservesCents: p.transaction === undefined ? p.paidInCapitalCents : 0,
        ledger: emptyCommercialBankLedger(p.bankId),
        rates: [],
        offers: {},
        pendingInterest: {},
        sheets: {},
        status: 'active',
      };
      const next = writeW4BankingState(projection, withBank(state, bank));
      if (p.transaction === undefined)
        return { ...next, moneySupply: next.moneySupply + p.paidInCapitalCents / 100 };
      return applyW4BankingTransfer(next, p.transaction, type);
    }
    case 'BankDepositAccountOpened': {
      const p = raw as Payload<'BankDepositAccountOpened'>;
      return updateBank(projection, p.bankId, type, (bank) =>
        withLedger(
          bank,
          withDepositAccountOpened(bank.ledger, {
            accountId: p.accountId,
            bankId: p.bankId,
            holderId: p.holderId,
            openedAt: p.at,
          }),
        ),
      );
    }
    case 'BankDepositMade':
    case 'BankWithdrawalPaid': {
      const p = raw as Payload<'BankDepositMade'>;
      const sign = type === 'BankDepositMade' ? 1 : -1;
      const next = updateBank(projection, p.bankId, type, (bank) =>
        withLedger(bank, withDepositDelta(bank.ledger, p.accountId, sign * p.amountCents)),
      );
      return applyW4BankingTransfer(next, p.transaction, type);
    }
    case 'BankPaymentRefused':
    case 'BankReserveShortfallRecorded': {
      if (type === 'BankPaymentRefused') {
        const p = raw as Payload<'BankPaymentRefused'>;
        const state = w4BankingStateOf(projection);
        const key = bankRefusalKey(p.bankId, p.accountId);
        const prior = state.refusals?.[key];
        return writeW4BankingState(projection, {
          ...state,
          refusals: {
            ...(state.refusals ?? {}),
            [key]: {
              bankId: p.bankId,
              accountId: p.accountId,
              holderId: p.holderId,
              firstAt: prior?.firstAt ?? p.at,
              lastAt: p.at,
              count: (prior?.count ?? 0) + 1,
            },
          },
        });
      }
      const p = raw as Payload<'BankReserveShortfallRecorded'>;
      return updateBank(projection, p.bankId, type, (bank) => ({
        ...bank,
        shortfall: { reservesCents: p.reservesCents, requiredCents: p.requiredCents, at: p.at },
      }));
    }
    case 'BankTransferSettled': {
      const p = raw as Payload<'BankTransferSettled'>;
      let next = updateBank(projection, p.fromBankId, type, (bank) =>
        withLedger(bank, withDepositDelta(bank.ledger, p.fromAccountId, -p.amountCents)),
      );
      next = updateBank(next, p.toBankId, type, (bank) =>
        withLedger(bank, withDepositDelta(bank.ledger, p.toAccountId, p.amountCents)),
      );
      return applyW4BankingTransfer(next, p.reserveTransaction, type);
    }
    case 'BankTermDepositOpened': {
      const p = raw as Payload<'BankTermDepositOpened'>;
      return updateBank(projection, p.bankId, type, (bank) =>
        withLedger(
          bank,
          withTermDepositOpened(withDepositDelta(bank.ledger, p.fromAccountId, -p.principalCents), {
            termId: p.termId,
            bankId: p.bankId,
            holderId: p.holderId,
            principalCents: p.principalCents,
            rateBps: p.rateBps,
            openedAt: p.at,
            maturesAt: p.maturesAt,
          }),
        ),
      );
    }
    case 'BankTermDepositClosed': {
      const p = raw as Payload<'BankTermDepositClosed'>;
      return updateBank(projection, p.bankId, type, (bank) => {
        const ledger = withDepositDelta(
          withTermDepositClosed(bank.ledger, p.termId),
          p.toAccountId,
          p.principalCents + p.interestCents,
        );
        return {
          ...bank,
          ledger: {
            ...ledger,
            accrualRemainders: withoutKeys(ledger.accrualRemainders ?? {}, [p.termId]),
          },
          pendingInterest: withoutKeys(bank.pendingInterest, [p.termId]),
        };
      });
    }
    case 'BankRatesPosted': {
      const p = raw as Payload<'BankRatesPosted'>;
      return updateBank(projection, p.bankId, type, (bank) => ({
        ...bank,
        rates: p.rates.map((rate) => ({ product: rate.product, rateBps: rate.rateBps })),
      }));
    }
    case 'BankLoanOffered': {
      const p = raw as Payload<'BankLoanOffered'>;
      return updateBank(projection, p.bankId, type, (bank) => {
        if (bank.offers[p.offerId] !== undefined)
          throw new Error(`w4-bank-duplicate-offer:${p.offerId}`);
        return { ...bank, offers: { ...bank.offers, [p.offerId]: { ...p, status: 'open' } } };
      });
    }
    case 'BankLoanIssued': {
      const p = raw as Payload<'BankLoanIssued'>;
      return updateBank(projection, p.loan.bankId, type, (bank) => {
        const ledger = withDepositDelta(
          withLoanIssued(bank.ledger, p.loan),
          p.depositAccountId,
          p.loan.principalCents,
        );
        const offer = p.offerId === undefined ? undefined : bank.offers[p.offerId];
        return {
          ...bank,
          ledger,
          offers:
            offer === undefined
              ? bank.offers
              : { ...bank.offers, [offer.offerId]: { ...offer, status: 'accepted' } },
        };
      });
    }
    case 'BankLoanRepaid': {
      const p = raw as Payload<'BankLoanRepaid'>;
      const next = updateBank(projection, p.bankId, type, (bank) => {
        let ledger = bank.ledger;
        if (p.fromAccountId !== undefined)
          ledger = withDepositDelta(ledger, p.fromAccountId, -(p.principalCents + p.interestCents));
        if (p.principalCents > 0) ledger = withLoanDelta(ledger, p.loanId, -p.principalCents);
        const paidOff = ledger.loans[p.loanId] === undefined;
        const updated = addPending(withLedger(bank, ledger), p.loanId, -p.interestCents);
        return paidOff
          ? {
              ...updated,
              pendingInterest: withoutKeys(updated.pendingInterest, [p.loanId]),
              ledger: {
                ...updated.ledger,
                accrualRemainders: withoutKeys(updated.ledger.accrualRemainders ?? {}, [p.loanId]),
              },
            }
          : updated;
      });
      return applyW4BankingTransfer(next, p.transaction, type);
    }
    case 'BankLoanWrittenOff': {
      const p = raw as Payload<'BankLoanWrittenOff'>;
      return updateBank(projection, p.bankId, type, (bank) => {
        const loan = bank.ledger.loans[p.loanId];
        if (loan === undefined || loan.outstandingCents !== p.amountCents)
          throw new Error(`w4-bank-writeoff-mismatch:${p.loanId}`);
        const ledger = withLoanRemoved(bank.ledger, p.loanId);
        return {
          ...bank,
          ledger: {
            ...ledger,
            accrualRemainders: withoutKeys(ledger.accrualRemainders ?? {}, [p.loanId]),
          },
          pendingInterest: withoutKeys(bank.pendingInterest, [p.loanId]),
        };
      });
    }
    case 'BankInterestAccrued': {
      const p = raw as Payload<'BankInterestAccrued'>;
      return updateBank(projection, p.bankId, type, (bank) => {
        let next: W4BankRecord = {
          ...bank,
          interestThrough: p.at,
          ledger: {
            ...bank.ledger,
            accrualRemainders: {
              ...(bank.ledger.accrualRemainders ?? {}),
              ...(p.remainders ?? {}),
            },
          },
        };
        for (const line of p.lines ?? []) next = addPending(next, line.instrumentId, line.cents);
        for (const line of p.capitalizedLines ?? []) {
          const ledger =
            line.kind === 'deposit'
              ? withDepositDelta(next.ledger, line.instrumentId, line.cents)
              : withLoanDelta(next.ledger, line.instrumentId, line.cents);
          next = addPending(withLedger(next, ledger), line.instrumentId, -line.cents);
        }
        return next;
      });
    }
    case 'BankDividendPaid': {
      const p = raw as Payload<'BankDividendPaid'>;
      bankOrThrow(w4BankingStateOf(projection), p.bankId, type);
      return applyW4BankingTransfer(projection, p.transaction, type);
    }
    case 'BankSheetPublished': {
      const p = raw as Payload<'BankSheetPublished'>;
      return updateBank(projection, p.sheet.bankId, type, (bank) => ({
        ...bank,
        sheets: { ...bank.sheets, [p.period]: p.sheet },
      }));
    }
    case 'InterbankLoanSettled': {
      const p = raw as Payload<'InterbankLoanSettled'>;
      let state = w4BankingStateOf(projection);
      const lender = bankOrThrow(state, p.position.lenderBankId, type);
      const borrower = bankOrThrow(state, p.position.borrowerBankId, type);
      const offer = p.offerId === undefined ? undefined : lender.offers[p.offerId];
      state = withBank(state, {
        ...withLedger(lender, withInterbankPosition(lender.ledger, p.position)),
        offers:
          offer === undefined
            ? lender.offers
            : { ...lender.offers, [offer.offerId]: { ...offer, status: 'accepted' } },
      });
      state = withBank(
        state,
        withLedger(borrower, withInterbankPosition(borrower.ledger, p.position)),
      );
      return applyW4BankingTransfer(writeW4BankingState(projection, state), p.transaction, type);
    }
    case 'InterbankLoanRepaid': {
      const p = raw as Payload<'InterbankLoanRepaid'>;
      let state = w4BankingStateOf(projection);
      for (const bankId of [p.lenderBankId, p.borrowerBankId]) {
        const bank = bankOrThrow(state, bankId, type);
        state = withBank(
          state,
          withLedger(bank, withoutInterbankPosition(bank.ledger, p.positionId)),
        );
      }
      return applyW4BankingTransfer(writeW4BankingState(projection, state), p.transaction, type);
    }
    case 'LiquidityWindowDrawn': {
      const p = raw as Payload<'LiquidityWindowDrawn'>;
      let state = w4BankingStateOf(projection);
      if (state.facilities[p.facility.facilityId] !== undefined)
        throw new Error(`w4-liquidity-duplicate:${p.facility.facilityId}`);
      const bank = bankOrThrow(state, p.facility.bankId, type);
      state = withBank(
        { ...state, facilities: { ...state.facilities, [p.facility.facilityId]: p.facility } },
        withLedger(bank, withLenderOfLastResortDelta(bank.ledger, p.facility.principalCents)),
      );
      return applyW4BankingTransfer(writeW4BankingState(projection, state), p.transaction, type);
    }
    case 'LiquidityWindowRepaid': {
      const p = raw as Payload<'LiquidityWindowRepaid'>;
      let state = w4BankingStateOf(projection);
      const facility = state.facilities[p.facilityId];
      if (facility === undefined || facility.status !== 'open')
        throw new Error(`w4-liquidity-not-open:${p.facilityId}`);
      const bank = bankOrThrow(state, p.bankId, type);
      state = withBank(
        {
          ...state,
          facilities: { ...state.facilities, [p.facilityId]: { ...facility, status: 'repaid' } },
        },
        withLedger(bank, withLenderOfLastResortDelta(bank.ledger, -facility.principalCents)),
      );
      return applyW4BankingTransfer(writeW4BankingState(projection, state), p.transaction, type);
    }
    case 'LiquidityCollateralSeized': {
      const p = raw as Payload<'LiquidityCollateralSeized'>;
      let state = w4BankingStateOf(projection);
      const facility = state.facilities[p.facilityId];
      if (facility === undefined || facility.status !== 'open')
        throw new Error(`w4-liquidity-not-open:${p.facilityId}`);
      const bank = bankOrThrow(state, p.bankId, type);
      let ledger = withLenderOfLastResortDelta(bank.ledger, -facility.principalCents);
      const taken: string[] = [];
      const seizedBondClaims: string[] = [];
      for (const line of p.collateral) {
        if (line.kind === 'performing-mortgage' && ledger.loans[line.instrumentId] !== undefined) {
          ledger = withLoanRemoved(ledger, line.instrumentId);
          taken.push(line.instrumentId);
        } else if (line.kind === 'public-bond' && ledger.bonds[line.instrumentId] !== undefined) {
          const bonds = { ...ledger.bonds };
          delete bonds[line.instrumentId];
          ledger = { ...ledger, bonds };
          seizedBondClaims.push(line.instrumentId);
        }
      }
      state = withBank(
        {
          ...state,
          facilities: { ...state.facilities, [p.facilityId]: { ...facility, status: 'seized' } },
        },
        {
          ...bank,
          ledger: {
            ...ledger,
            accrualRemainders: withoutKeys(ledger.accrualRemainders ?? {}, taken),
          },
          pendingInterest: withoutKeys(bank.pendingInterest, taken),
        },
      );
      return withSeizedBondsOutside(writeW4BankingState(projection, state), seizedBondClaims);
    }
    case 'DepositInsurancePremiumPaid': {
      const p = raw as Payload<'DepositInsurancePremiumPaid'>;
      let state = w4BankingStateOf(projection);
      bankOrThrow(state, p.bankId, type);
      const account = insuranceOf(state, p.bankId);
      state = withInsurance(state, {
        ...account,
        insuredDepositsCents: p.insuredDepositsCents,
        premiumsPaidCents: account.premiumsPaidCents + p.premiumCents,
      });
      return applyW4BankingTransfer(writeW4BankingState(projection, state), p.transaction, type);
    }
    case 'DepositInsurancePaid': {
      const p = raw as Payload<'DepositInsurancePaid'>;
      let state = w4BankingStateOf(projection);
      let bank = bankOrThrow(state, p.bankId, type);
      const account = insuranceOf(state, p.bankId);
      const subrogated: Record<string, number> = { ...account.subrogatedClaims };
      for (const payout of p.payouts) {
        bank = takeDeposits(bank, payout.holderId, payout.amountCents);
        subrogated[payout.holderId] = (subrogated[payout.holderId] ?? 0) + payout.amountCents;
      }
      for (const line of p.distribution?.lines ?? []) {
        if (line.claimId.startsWith('subrogated:')) {
          const holderId = line.claimId.slice('subrogated:'.length);
          const left = (subrogated[holderId] ?? 0) - line.amountCents;
          if (left < 0) throw new Error(`w4-insurance-subrogation-overpaid:${holderId}`);
          if (left === 0) delete subrogated[holderId];
          else subrogated[holderId] = left;
        } else if (line.claimId.startsWith('deposit:'))
          bank = takeDeposits(bank, line.claimId.slice('deposit:'.length), line.amountCents);
      }
      state = withBank(state, {
        ...bank,
        status: p.closesCaseId === undefined ? bank.status : 'closed',
      });
      // Ordinary lines pay the failed bank's interbank lenders, oldest position first.
      for (const line of p.distribution?.lines ?? []) {
        if (line.tier !== 'ordinary') continue;
        let remaining = line.amountCents;
        const failed = state.banks[p.bankId]!;
        for (const positionId of Object.keys(failed.ledger.interbank).sort()) {
          if (remaining === 0) break;
          const position = failed.ledger.interbank[positionId]!;
          if (position.borrowerBankId !== p.bankId || position.lenderBankId !== line.partyId)
            continue;
          const paid = Math.min(remaining, position.principalCents);
          state = reduceInterbank(state, position, paid);
          remaining -= paid;
        }
      }
      state = withInsurance(state, {
        ...account,
        payoutsCents: account.payoutsCents + p.totalCents,
        subrogatedClaims: subrogated,
      });
      if (p.closesCaseId !== undefined) {
        const entry = Object.values(state.resolutions).find(
          (resolution) => resolution.bankId === p.bankId && resolution.status !== 'closed',
        );
        if (entry !== undefined)
          state = {
            ...state,
            resolutions: {
              ...state.resolutions,
              [entry.resolutionId]: {
                ...entry,
                tool: 'payout-liquidation',
                insuredShortfallCents: p.totalCents,
                status: 'paid-out',
              },
            },
          };
      }
      let next = applyW4BankingTransfer(
        writeW4BankingState(projection, state),
        p.transaction,
        type,
      );
      next = applyW4BankingTransfer(next, p.distribution?.transaction, type);
      // Tax-tier lines paid `TaxClaimPort` claims: their assessments are paid in the fiscal ledger.
      const taxLines = (p.distribution?.lines ?? []).filter((line) => line.tier === 'tax');
      return taxLines.length === 0
        ? next
        : settleFiscalTaxClaims(
            next,
            taxLines.map((line) => ({ claimId: line.claimId, amount: line.amountCents / 100 })),
            p.at,
          );
    }
    case 'BankResolutionFiled': {
      const p = raw as Payload<'BankResolutionFiled'>;
      const state = w4BankingStateOf(projection);
      bankOrThrow(state, p.resolution.bankId, type);
      if (state.resolutions[p.resolution.resolutionId] !== undefined)
        throw new Error(`w4-bank-resolution-duplicate:${p.resolution.resolutionId}`);
      return writeW4BankingState(projection, {
        ...state,
        resolutions: { ...state.resolutions, [p.resolution.resolutionId]: p.resolution },
      });
    }
    case 'BankDepositsAssumed': {
      const p = raw as Payload<'BankDepositsAssumed'>;
      let state = w4BankingStateOf(projection);
      const failed = bankOrThrow(state, p.failedBankId, type);
      let acquirer = bankOrThrow(state, p.acquiringBankId, type);
      let ledger = acquirer.ledger;
      const pending: Record<string, number> = { ...acquirer.pendingInterest };
      for (const line of p.accounts) {
        const accountId = bankDepositAccountIdOf(acquirer.bankId, line.holderId);
        if (ledger.deposits[accountId] === undefined)
          ledger = withDepositAccountOpened(ledger, {
            accountId,
            bankId: acquirer.bankId,
            holderId: line.holderId,
            openedAt: p.at,
          });
        if (line.amountCents > 0) ledger = withDepositDelta(ledger, accountId, line.amountCents);
      }
      for (const termId of p.termIds ?? []) {
        const term = failed.ledger.termDeposits[termId];
        if (term === undefined) throw new Error(`w4-bank-assume-unknown-term:${termId}`);
        ledger = withTermDepositOpened(ledger, { ...term, bankId: acquirer.bankId });
        if (failed.pendingInterest[termId] !== undefined)
          pending[termId] = failed.pendingInterest[termId]!;
      }
      for (const loanId of p.loanIds ?? []) {
        const loan = failed.ledger.loans[loanId];
        if (loan === undefined) throw new Error(`w4-bank-assume-unknown-loan:${loanId}`);
        ledger = withLoanIssued(ledger, { ...loan, bankId: acquirer.bankId });
        if (failed.pendingInterest[loanId] !== undefined)
          pending[loanId] = failed.pendingInterest[loanId]!;
      }
      acquirer = { ...acquirer, ledger, pendingInterest: pending };
      state = withBank(state, acquirer);
      for (const positionId of p.interbankAssetIds ?? []) {
        const position = failed.ledger.interbank[positionId];
        if (position === undefined)
          throw new Error(`w4-bank-assume-unknown-interbank:${positionId}`);
        const moved = { ...position, lenderBankId: acquirer.bankId };
        const borrower = state.banks[position.borrowerBankId];
        if (borrower !== undefined)
          state = withBank(state, {
            ...borrower,
            ledger: {
              ...borrower.ledger,
              interbank: { ...borrower.ledger.interbank, [positionId]: moved },
            },
          });
        const current = state.banks[acquirer.bankId]!;
        state = withBank(state, {
          ...current,
          ledger:
            position.borrowerBankId === acquirer.bankId
              ? withoutInterbankPosition(
                  {
                    ...current.ledger,
                    interbank: { ...current.ledger.interbank, [positionId]: moved },
                  },
                  positionId,
                )
              : {
                  ...current.ledger,
                  interbank: { ...current.ledger.interbank, [positionId]: moved },
                },
        });
      }
      for (const line of p.writtenOffInterbank ?? []) {
        const lender = state.banks[line.lenderBankId];
        if (lender !== undefined && lender.ledger.interbank[line.positionId] !== undefined)
          state = withBank(
            state,
            withLedger(lender, withoutInterbankPosition(lender.ledger, line.positionId)),
          );
      }
      state = withBank(state, {
        ...failed,
        ledger: emptyCommercialBankLedger(failed.bankId),
        pendingInterest: {},
        offers: {},
        reservesCents: failed.reservesCents,
        status: 'closed',
      });
      const insurance = insuranceOf(state, failed.bankId);
      state = withInsurance(state, {
        ...insurance,
        payoutsCents: insurance.payoutsCents + p.insuredShortfallCents,
      });
      const entry = state.resolutions[p.resolutionId];
      if (entry !== undefined)
        state = {
          ...state,
          resolutions: {
            ...state.resolutions,
            [p.resolutionId]: {
              ...entry,
              tool: 'purchase-and-assumption',
              insuredShortfallCents: p.insuredShortfallCents,
              status: 'assumed',
            },
          },
        };
      let next = applyW4BankingTransfer(
        writeW4BankingState(projection, state),
        p.reserveTransaction,
        type,
      );
      next = applyW4BankingTransfer(next, p.transaction, type);
      return next;
    }
    case 'PledgeEnforced': {
      const p = raw as Payload<'PledgeEnforced'>;
      const state = w4BankingStateOf(projection);
      if (state.pledgeEnforcements[p.pledgeId] !== undefined)
        throw new Error(`w4-pledge-already-enforced:${p.pledgeId}`);
      const next = writeW4BankingState(projection, {
        ...state,
        pledgeEnforcements: { ...state.pledgeEnforcements, [p.pledgeId]: p },
      });
      if (p.method !== 'automatic-transfer' || p.lines === undefined || p.lines.length === 0)
        return next;
      // A located holder (`enterprise:<id>@<branchId>`, W4.F) gives up that branch's own stock.
      if (p.holderId.includes('@'))
        return moveHolderStock(
          moveLocatedHolderStock(next, p.holderId, p.lines, -1, type),
          p.securedPartyId,
          p.lines,
          1,
          type,
        );
      return moveGoods(next, p.holderId, p.securedPartyId, p.lines, type);
    }
  }
}

export function applyW4BankingEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (!FAMILY.has(event.type)) return undefined;
  return applyBankingFact(projection, event);
}

registerWorldEventApplier(applyW4BankingEvent);

/** True for a type of this family (the Z2 scan and the translators use it). */
export const isW4BankingEventType = (type: string): boolean => FAMILY.has(type);
