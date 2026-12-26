/**
 * A house the court sells over a loan of the town's bank. A ruling for the bank puts it up for sale:
 * whoever has the money may take it at what it is asked for, the price going down once as the town's
 * terms say (`court-sale-v1`); after that somebody from outside the town does. What it brings pays
 * the bank first and the rest is its owners'. The town's treasury has no part in it. Until it is
 * sold the borrower can still pay the loan off and keep it.
 *
 * Nothing is kept of a sale but the ruling: the price asked follows from it and the clock.
 */
import { bankLoansOf, type Case } from '@aivilization/agreements';
import {
  CREDIT_RISK_POLICY,
  isUnresolvedDefault,
  mortgageLienIdFor,
  outstandingLoanDebt,
  type LoanState,
} from '@aivilization/credit';
import { propertyHolders, type PropertyRecord } from '@aivilization/premises';
import { refusal } from '@aivilization/sim-core';
import {
  agreementSettlementEvent,
  BUILDERS_PARTY,
  handlePropertySecurityForeclosure,
  mortgagedTitleOf,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { mergeStepEffects, propertyFacts } from '../agreements/settlement';
import { TOWN } from '../agreements/townDebt';
import { ToolRefusal } from '../arguments';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { decideTownBankLoanRepay } from './mortgage';

const HOUR_MS = 3_600_000;

export type CourtSale = {
  readonly caseId: string;
  readonly loan: LoanState;
  readonly record: PropertyRecord;
  readonly worthCents: number;
  readonly askCents: number;
  /** When it is asked for less; absent: it is not. */
  readonly next?: { readonly at: number; readonly askCents: number };
  /** From then on it goes to somebody from outside. */
  readonly closesAt: number;
};

function saleOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  { id, status, ruling, ...rest }: Case,
): CourtSale | undefined {
  const terms = manifest.townDefinition?.gen2?.agreements?.courtSale;
  const remedy = ruling?.remedies.find((one) => one.kind === 'foreclose');
  if (terms === undefined || status !== 'ruled' || remedy?.kind !== 'foreclose') return undefined;
  const [loanId] = bankLoansOf({ id, status, ...rest }, TOWN);
  const loan = loanId === undefined ? undefined : state.world.bank?.loans[loanId];
  const record = loanId === undefined ? undefined : mortgagedTitleOf(state.world, loanId);
  if (loan === undefined || record === undefined || !isUnresolvedDefault(loan)) return undefined;
  const { shareBpsByRound } = terms;
  const roundMs = terms.roundHours * HOUR_MS;
  const ask = (round: number) =>
    Math.max(1, Math.round((remedy.worthCents * shareBpsByRound[round]!) / 10_000));
  const last = shareBpsByRound.length - 1;
  const round = Math.min(last, Math.floor((state.world.clock.now - ruling!.at) / roundMs));
  return {
    caseId: id,
    loan,
    record,
    worthCents: remedy.worthCents,
    askCents: ask(round),
    ...(round < last
      ? { next: { at: ruling!.at + (round + 1) * roundMs, askCents: ask(round + 1) } }
      : {}),
    closesAt: ruling!.at + shareBpsByRound.length * roundMs,
  };
}

/** The sale a case was ruled to, while it lasts. */
export function courtSaleOfCase(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  caseId: string,
): CourtSale | undefined {
  const c = state.agreements?.cases[caseId];
  return c === undefined ? undefined : saleOf(state, manifest, c);
}

/** Every house the court has for sale now. */
export const courtSales = (
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): readonly CourtSale[] =>
  Object.values(state.agreements?.cases ?? {}).flatMap((c) => saleOf(state, manifest, c) ?? []);

/** The house changes hands: its title, the bank's money and what is left for its owners. */
export function courtSaleEffects(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly sale: CourtSale;
  /** A resident; absent: somebody from outside the town. */
  readonly buyerId?: string;
  readonly requestId: string;
}): OpenSocietyEffects {
  const { manifest, policies, sale, requestId, buyerId = BUILDERS_PARTY } = input;
  const { record, loan, caseId, askCents } = sale;
  const at = input.state.world.clock.now;
  const borrowerId = String(loan.borrowerAgentId);
  let running = input.state;
  let effects: OpenSocietyEffects = {};
  const step = (next: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, next);
    running = applyOpenSocietyEffects(running, next);
  };
  if (
    buyerId !== BUILDERS_PARTY &&
    (input.state.world.agents[buyerId]?.balance ?? 0) + 1e-9 < askCents
  )
    throw new ToolRefusal(refusal('property:buyer-cannot-pay', { priceCents: askCents }));

  const title = handlePropertySecurityForeclosure({
    projection: running.world,
    propertyId: record.propertyId,
    lienId: mortgageLienIdFor(loan.loanId),
    holderId: buyerId,
    transferId: `${requestId}:court-sale`,
    at,
    soldForCents: askCents,
  });
  if (!title.accepted) throw new ToolRefusal(title.reason);
  step(propertyFacts(running, manifest, `${requestId}:title`, [title]));

  // The debt is paid through the borrower, whose it is; the rest is the owners', by their shares.
  const debtCents = Math.min(askCents, Math.ceil(outstandingLoanDebt(loan)));
  const owners = propertyHolders(record).filter(
    ({ holderId }) => running.world.agents[holderId] !== undefined,
  );
  const bps = owners.reduce((sum, one) => sum + one.bps, 0);
  let left = askCents - debtCents;
  const parts = owners.map((one, index) => {
    const amount =
      index === owners.length - 1
        ? left
        : Math.floor(((askCents - debtCents) * one.bps) / Math.max(1, bps));
    left -= amount;
    return { from: buyerId, to: one.holderId, amount };
  });
  const paid = agreementSettlementEvent({
    projection: running.world,
    ref: caseId,
    reason: 'case',
    transfers: [{ from: buyerId, to: borrowerId, amount: debtCents }, ...parts].filter(
      ({ amount, from, to }) => amount > 0 && from !== to,
    ),
    requestId: `${requestId}:price`,
    simulationId: manifest.simulationId,
    nextSequence: running.worldSequence + 1,
  });
  if (!paid.accepted) throw new ToolRefusal(paid.reason);
  step({ worldEvents: [paid.event] });
  const repaid = decideTownBankLoanRepay({
    state: running,
    manifest,
    policies,
    actorId: borrowerId,
    loanId: loan.loanId,
    amountCents: debtCents,
    requestId: `${requestId}:loan`,
    nextSequence: running.worldSequence + 1,
  });
  if (!repaid.ok) throw new ToolRefusal(repaid.error);
  step({ worldEvents: repaid.events });

  // The house stood for the whole debt, as any pledge does: nothing more is asked for it.
  const rest = running.world.bank!.loans[loan.loanId]!;
  if (isUnresolvedDefault(rest))
    step(
      propertyFacts(running, manifest, `${requestId}:written-off`, [
        {
          type: 'DefaultedLoanWrittenOff',
          payload: {
            loanId: rest.loanId,
            borrowerAgentId: rest.borrowerAgentId,
            writtenOffAt: at,
            outstandingPrincipal: rest.principal,
            outstandingInterest: rest.accruedInterest,
            riskPolicyVersion: CREDIT_RISK_POLICY.version,
          },
        },
      ]),
    );
  return effects;
}
