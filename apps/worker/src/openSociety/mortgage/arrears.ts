/**
 * A house loan that is not paid. Every instalment that comes up short is told to the borrower;
 * when the loan has defaulted (the town's `graceMissedPayments` in a row), the bank sues, and a
 * judge decides. A ruling for the bank puts the house up for sale (`courtSale.ts`).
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
  dueInstallment,
  isUnresolvedDefault,
  mortgageLienIdFor,
  outstandingLoanDebt,
  TOWN_BANK_ACCOUNT_OWNER_ID,
  type LoanState,
} from '@aivilization/credit';
import {
  handlePropertyLienRelease,
  mortgagedTitleOf,
  propertyRegistryOf,
  type WorldCommandPolicies,
  type WorldProjection,
  type TownDefinition,
} from '@aivilization/world';
import { nextCaseId } from '../agreements/agreementIds';
import { agreementRulesOf, courtJudgeOf, townHasCourt } from '../agreements/agreementPolicy';
import { mergeStepEffects, propertyFacts } from '../agreements/settlement';
import { TOWN } from '../agreements/townDebt';
import { centsToYuan } from '../aiNative/selfHeal';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { propertyName } from '../housing/homeNames';
import { courtSaleEffects, courtSales } from './courtSale';
import { estimateCollateralValueCents } from './mortgage';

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
 * and the suit with it; over a loan in default it sues once; and a house nobody here bought by the
 * end of its sale goes to somebody from outside. Undefined: nothing to do.
 */
export function settleMortgages(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
}): OpenSocietyEffects | undefined {
  const { manifest, policies, requestId } = input;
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
  for (const sale of courtSales(running, manifest))
    if (at >= sale.closesAt)
      step(
        courtSaleEffects({
          state: running,
          manifest,
          policies,
          sale,
          requestId: `${requestId}:sale-${sale.caseId}`,
        }),
      );
  const onSale = new Set(courtSales(running, manifest).map(({ loan }) => loan.loanId));
  const terms = manifest.townDefinition?.gen2?.agreements;
  if (terms !== undefined && townHasCourt(running.world))
    for (const { record, loan } of pledgedLoans(running.world)) {
      if (loan === undefined || !isUnresolvedDefault(loan) || onSale.has(loan.loanId)) continue;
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
          answerMs: agreementRulesOf(manifest.townDefinition!, policies).answerMs,
          filerId: TOWN,
          subject: { kind: 'wrong', respondentId: borrowerId, refs: [loanRef(loanId)] },
          claim: `镇银行：房贷 ${loanId} 连着 ${loan.missedPayments} 期没还够，还欠 ${centsToYuan(owedCents(loan))} 元。请判把抵押的房产 ${record.propertyId} 卖掉还贷，还完剩下的钱归房主。`,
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
  return { loan, record, debtCents, worthCents };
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
      ? '已经违约，银行要去法院请求卖房还贷。房子卖掉之前还清，就还是你的'
      : `连着 ${credit.graceMissedPayments + 1} 期不够就算违约，银行会去法院请求卖房还贷。下一期约 ${centsToYuan(Math.ceil(due))} 元，会从你的现金和存款里扣`;
  return `房贷没还够，这是连着第 ${loan.missedPayments} 期：抵押的是 ${propertyName(world, definition, record.propertyId)}，一共还欠 ${centsToYuan(owedCents(loan))} 元。${next}。`;
}
