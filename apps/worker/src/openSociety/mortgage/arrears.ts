/**
 * A house loan that is not paid. Every instalment that comes up short is told to the borrower;
 * when the loan has defaulted (the town's `graceMissedPayments` in a row), the bank sues, and a
 * judge decides. A ruling for the bank gives the town the house at what it is worth: the bank is
 * paid from the treasury as far as it reaches, and what the house was worth beyond the debt is owed
 * to whoever it belonged to.
 */
import {
  bankLoansOf,
  fileCase,
  loanRef,
  withdrawCase,
  type AgreementEvent,
  type Case,
} from '@aivilization/agreements';
import {
  CREDIT_RISK_POLICY,
  dueInstallment,
  isUnresolvedDefault,
  mortgageLienIdFor,
  outstandingLoanDebt,
  TOWN_BANK_ACCOUNT_OWNER_ID,
  type LoanState,
} from '@aivilization/credit';
import { propertyHolders } from '@aivilization/premises';
import { refusal } from '@aivilization/sim-core';
import {
  agreementSettlementEvent,
  handlePropertyLienRelease,
  handlePropertySecurityForeclosure,
  mortgagedTitleOf,
  propertyRegistryOf,
  type WorldCommandPolicies,
  type WorldProjection,
  type TownDefinition,
} from '@aivilization/world';
import { nextCaseId } from '../agreements/agreementIds';
import { courtJudgeOf, townHasCourt } from '../agreements/agreementPolicy';
import { mergeStepEffects, propertyFacts } from '../agreements/settlement';
import { TOWN, townSpendable } from '../agreements/townDebt';
import { centsToYuan } from '../aiNative/selfHeal';
import { ToolRefusal } from '../arguments';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { townDefinitionOf } from '../townDefinition';
import { propertyName } from '../housing/homeNames';
import { decideTownBankLoanRepay, estimateCollateralValueCents } from './mortgage';

/** How long the bank lets a borrower be whom the court, or the mayor, has let off. */
const SUES_AGAIN_AFTER_MS = 30 * 86_400_000;

const owedCents = (loan: LoanState): number => Math.ceil(outstandingLoanDebt(loan));
const isOver = (loan: LoanState | undefined): boolean =>
  loan === undefined || (loan.status !== 'active' && !isUnresolvedDefault(loan));

/** The cases the bank has brought over a loan, the latest last. */
const suitsOver = (state: OpenSocietyState, loanId: string): readonly Case[] =>
  Object.values(state.agreements?.cases ?? {})
    .filter((c) => bankLoansOf(c, TOWN).includes(loanId))
    .sort((a, b) => a.filedAt - b.filedAt);

/** Every loan a house is pledged for, with that house. */
function pledgedLoans(world: WorldProjection) {
  return Object.values(propertyRegistryOf(world).records).flatMap((record) =>
    record.liens
      .filter((lien) => lien.kind === 'mortgage' && lien.holderId === TOWN_BANK_ACCOUNT_OWNER_ID)
      .map((lien) => ({
        record,
        lien,
        loan: Object.values(world.bank?.loans ?? {}).find(
          (loan) => mortgageLienIdFor(loan.loanId) === lien.lienId,
        ),
      })),
  );
}

/**
 * What the bank does about its house loans now: a pledge ends with its loan, however that was paid,
 * and the suit with it; over a loan in default it sues once. Undefined: nothing to do.
 */
export function settleMortgages(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const { manifest, requestId } = input;
  const at = input.state.world.clock.now;
  let running = input.state;
  let effects: OpenSocietyEffects = {};
  const step = (next: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, next);
    running = applyOpenSocietyEffects(running, next);
  };
  const decided = (d: { readonly ok: boolean; readonly events?: readonly AgreementEvent[] }) => {
    if (d.ok) step({ agreementEvents: d.events! });
  };
  for (const { record, lien, loan } of pledgedLoans(input.state.world)) {
    if (!isOver(loan)) continue;
    const released = handlePropertyLienRelease({
      projection: running.world,
      propertyId: record.propertyId,
      lienId: lien.lienId,
      actorId: TOWN_BANK_ACCOUNT_OWNER_ID,
      at,
    });
    if (released.accepted)
      step(propertyFacts(running, manifest, `${requestId}:release-${lien.lienId}`, released.facts));
  }
  for (const id of input.state.agreements?.openCases ?? []) {
    const c = running.agreements!.cases[id]!;
    const loans = bankLoansOf(c, TOWN);
    if (loans.length > 0 && loans.every((loanId) => isOver(running.world.bank?.loans[loanId])))
      decided(withdrawCase({ state: running.agreements!, caseId: id, actorId: TOWN, at }));
  }
  const terms = manifest.townDefinition?.gen2?.agreements;
  if (terms !== undefined && townHasCourt(running.world))
    for (const { record, loan } of pledgedLoans(running.world)) {
      if (loan === undefined || !isUnresolvedDefault(loan)) continue;
      const { borrowerAgentId: borrowerId, loanId } = loan;
      const before = suitsOver(running, loanId).at(-1);
      if (running.world.agents[borrowerId] === undefined || before?.status === 'open') continue;
      if (before !== undefined && at < (before.ruling?.at ?? before.filedAt) + SUES_AGAIN_AFTER_MS)
        continue;
      const state = running.agreements!;
      const judge = courtJudgeOf(running.world, [TOWN, borrowerId]);
      decided(
        fileCase({
          state,
          id: nextCaseId(state),
          at,
          filerId: TOWN,
          subject: { kind: 'wrong', respondentId: borrowerId, refs: [loanRef(loanId)] },
          claim: `镇银行：房贷 ${loanId} 连着 ${loan.missedPayments} 期没还够，还欠 ${centsToYuan(owedCents(loan))} 元。请判把抵押的房产 ${record.propertyId} 收来还贷，房子值多出来的钱退给房主。`,
          ...(judge === undefined ? {} : { courtJudgeId: judge }),
          court: true,
          feeCents: running.world.treasury === undefined ? 0 : terms.filingFee,
          feeLater: true,
        }),
      );
    }
  return Object.keys(effects).length === 0 ? undefined : effects;
}

type LoanContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
};

/** What the judge weighs: the debt, and what the house comes to beside it. */
export function mortgageAtStake(input: LoanContext & { readonly loanId: string }) {
  const { world } = input.state;
  const loan = world.bank?.loans[input.loanId];
  const record = mortgagedTitleOf(world, input.loanId);
  if (loan === undefined || record === undefined || isOver(loan)) return undefined;
  const debtCents = owedCents(loan);
  const worthCents = estimateCollateralValueCents({
    ...input,
    actorId: record.holderId,
    record,
    asItStands: true,
  });
  return { loan, record, debtCents, worthCents, overCents: Math.max(0, worthCents - debtCents) };
}

/** What the borrower is told when an instalment came up short. */
export function shortInstalmentText(
  world: WorldProjection,
  definition: TownDefinition | undefined,
  loanId: string,
): string | undefined {
  const credit = definition?.credit.bank;
  const loan = world.bank?.loans[loanId];
  const record = mortgagedTitleOf(world, loanId);
  if (loan === undefined || record === undefined || credit === undefined || isOver(loan))
    return undefined;
  const { due } = dueInstallment(loan, credit, world.clock.now + credit.accrualCadenceMs);
  const next =
    loan.status === 'defaulted'
      ? '已经违约，银行要去法院请求收房还贷。判下来之前还清，房子就还是你的'
      : `连着 ${credit.graceMissedPayments + 1} 期不够就算违约，银行会去法院请求收房还贷。下一期约 ${centsToYuan(Math.ceil(due))} 元，会从你的现金和存款里扣`;
  return `房贷没还够，这是连着第 ${loan.missedPayments} 期：抵押的是 ${propertyName(world, definition, record.propertyId)}，一共还欠 ${centsToYuan(owedCents(loan))} 元。${next}。`;
}

/** A ruling for the bank, carried out: the title, the bank's money and what is owed to the owner. */
export function forecloseMortgage(
  input: LoanContext & {
    readonly loanId: string;
    readonly caseId: string;
    readonly requestId: string;
    readonly before: OpenSocietyEffects;
  },
) {
  const { manifest, policies, caseId, requestId } = input;
  let effects = input.before;
  let running = applyOpenSocietyEffects(input.state, effects);
  const step = (next: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, next);
    running = applyOpenSocietyEffects(running, next);
  };
  const at = running.world.clock.now;
  const stake = mortgageAtStake({ state: running, manifest, policies, loanId: input.loanId });
  if (stake === undefined) throw new ToolRefusal(refusal('case:loan-is-paid'));
  const { loan, record, debtCents, worthCents, overCents } = stake;
  const borrowerId = String(loan.borrowerAgentId);

  const taken = handlePropertySecurityForeclosure({
    projection: running.world,
    propertyId: record.propertyId,
    lienId: mortgageLienIdFor(loan.loanId),
    holderId: TOWN,
    transferId: `${requestId}:foreclosure`,
    at,
  });
  if (!taken.accepted) throw new ToolRefusal(taken.reason);
  step(propertyFacts(running, manifest, `${requestId}:foreclosure`, [taken]));

  // The town pays for the house what it is worth to the bank: through the borrower, whose debt it is.
  const paidCents = Math.min(
    debtCents,
    worthCents,
    townSpendable(running, townDefinitionOf(manifest)),
  );
  if (paidCents > 0) {
    const settled = agreementSettlementEvent({
      projection: running.world,
      ref: caseId,
      reason: 'case',
      transfers: [{ from: TOWN, to: borrowerId, amount: paidCents }],
      requestId: `${requestId}:price`,
      simulationId: manifest.simulationId,
      nextSequence: running.worldSequence + 1,
    });
    if (!settled.accepted) throw new ToolRefusal(settled.reason);
    step({ worldEvents: [settled.event] });
    const repaid = decideTownBankLoanRepay({
      state: running,
      manifest,
      policies,
      actorId: borrowerId,
      loanId: loan.loanId,
      amountCents: paidCents,
      requestId: `${requestId}:loan`,
      nextSequence: running.worldSequence + 1,
    });
    if (!repaid.ok) throw new ToolRefusal(repaid.error);
    step({ worldEvents: repaid.events });
  }
  // The house stood for the whole debt, as any pledge does: nothing more is asked for it.
  const left = running.world.bank!.loans[loan.loanId]!;
  if (!isOver(left))
    step(
      propertyFacts(running, manifest, `${requestId}:written-off`, [
        {
          type: 'DefaultedLoanWrittenOff',
          payload: {
            loanId: left.loanId,
            borrowerAgentId: left.borrowerAgentId,
            writtenOffAt: at,
            outstandingPrincipal: left.principal,
            outstandingInterest: left.accruedInterest,
            riskPolicyVersion: CREDIT_RISK_POLICY.version,
          },
        },
      ]),
    );

  // What the house was worth beyond the debt, to its owners by their shares, as any debt of the town.
  let number = Object.values(running.agreements?.obligations ?? {}).filter(
    ({ source }) => source.kind === 'case' && source.id === caseId,
  ).length;
  let unsharedCents = overCents;
  const owners = propertyHolders(record);
  for (const [index, { holderId, bps }] of owners.entries()) {
    const amountCents =
      index === owners.length - 1 ? unsharedCents : Math.floor((overCents * bps) / 10_000);
    unsharedCents -= amountCents;
    if (amountCents <= 0 || running.world.agents[holderId] === undefined) continue;
    step({
      agreementEvents: [
        {
          type: 'ObligationChanged',
          change: 'created',
          obligation: {
            id: `${caseId}.${++number}`,
            source: { kind: 'case', id: caseId },
            debtorId: TOWN,
            creditorId: holderId,
            content: { kind: 'money', amountCents },
            dueAt: at,
            graceUntil: at,
            status: 'open',
            createdAt: at,
          },
        },
      ],
    });
  }
  return {
    effects,
    taken: {
      propertyId: record.propertyId,
      worthYuan: centsToYuan(worthCents),
      debtYuan: centsToYuan(debtCents),
      bankPaidYuan: centsToYuan(paidCents),
      owedToOwnerYuan: centsToYuan(overCents),
    },
  };
}
