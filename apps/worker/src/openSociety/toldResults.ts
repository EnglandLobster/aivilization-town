import { yuanForDisplay } from '@aivilization/economy';
import type { Obligation } from '@aivilization/agreements';
import { holdersOf, netOpenJobSlots } from '@aivilization/enterprise';
import { firmIdOfBorrower, outstandingLoanDebt } from '@aivilization/credit';
import { PAYMENT_PURPOSE_LABELS, type InterTownOrder } from '@aivilization/commerce';
import { officeTitle } from './publicOfficesView';
import type {
  PublicAction,
  PublicGovernanceEvent,
  PublicOfficeElection,
} from '@aivilization/governance';
import {
  formatTownClock,
  publicEmploymentAtCycle,
  type AnswerElsewhere,
  type PaidBy,
  type TownMailPayload,
} from '@aivilization/society';
import {
  affairsElsewhereOf,
  civTownText,
  isAlive,
  parseEnterprisePartyId,
  readInterTownTradeState,
  serviceStateOf,
  unplacedStartupFallbackPlace,
  type RecipeMakingEndedPayload,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { personOfParty } from './agreements/agreementPolicy';
import { jobsOverIn, type JobOver } from './agreements/jobsOver';
import { recurringText } from './agreements/regularCharges';
import { wagesOwedCents } from './enterprise/firmDues';
import { termOf } from './agreements/termsOver';
import { remediesText } from './lifeSpine';
import { landlordAccountOf } from './housing/residencePermit';
import { accountingTransactions } from './moneyTrace';
import { addedUp, paidWithoutTheirHand, type PaidTogether } from './paidByTheTown';
import { labelOfGood } from './industry/goodNames';
import { makingEndText } from './industry/ownRecipes';
import type { OpenSocietyCommit, OpenSocietyState, ResidentTurn } from './types';

const ANSWER_WORDS: Readonly<Record<AnswerElsewhere, string>> = {
  accept: '答应',
  decline: '不答应',
  withdraw: '撤回',
  confirm: '确认做到了',
  forgive: '免了',
  extend: '延期',
};

type Behind =
  | { readonly by: 'knowledge' | 'housing'; readonly own: number; readonly last: number }
  | { readonly by: 'submitted' };
/** The first thing the town ranks by in which they came after everybody it took. */
function behindLast(
  world: WorldProjection,
  agentId: string,
  taken: readonly string[],
  cycle: number,
): { readonly behind?: Behind } {
  const rules = world.publicEmployment;
  const me = world.agents[agentId];
  const others = taken.flatMap((id) => world.agents[id] ?? []);
  const terms = rules === undefined ? undefined : publicEmploymentAtCycle(rules, cycle)?.terms;
  if (terms === undefined || me === undefined || others.length === 0) return {};
  for (const by of terms.ranking) {
    if (by === 'submitted') return { behind: { by } };
    const of = (one: typeof me) => (by === 'knowledge' ? one.educationScore : one.residentialTier);
    const last = Math.min(...others.map(of));
    if (of(me) < last) return { behind: { by, own: of(me), last } };
    if (of(me) > last) return {};
  }
  return {};
}
const behindText = (behind: Behind | undefined): string =>
  behind === undefined
    ? ''
    : behind.by === 'submitted'
      ? '；别的一样，先申请的在前'
      : `；按${behind.by === 'knowledge' ? '教育分' : '住房等级'}排，你 ${Math.round(behind.own)}，录上的最低 ${Math.round(behind.last)}`;

/**
 * What came of something a resident set going, told to them once: in the first wake they read
 * after it. One rule for every kind of thing. A result is taken from the committed event itself, so
 * a replay or a restart finds the same ones; it waits in the resident's own list and leaves it when
 * a wake that opened with it has ended (as private messages do), so one that came in the middle of a
 * wake, or before one the model never answered, is still to be told. Nobody is woken for it, and
 * nobody else reads it. What a resident did with their own call they have read in its receipt.
 *
 * That a promise was broken, put off or let go is told by the agreements' own history
 * (`ledger/necessaryFacts.ts`); what an agreement stands at is said in its own line there.
 */
export type ToldResult = { readonly id: string; readonly at: number } & (
  | { readonly kind: 'making'; readonly end: RecipeMakingEndedPayload }
  | { readonly kind: 'exam'; readonly level: number; readonly admitted: boolean }
  | {
      readonly kind: 'public-post';
      readonly post: string;
      readonly accepted: boolean;
      /** They ran a firm by then. */
      readonly ownsFirm?: true;
      /** The other post they were given in the same round. */
      readonly gotInstead?: string;
      /** Who got it instead. */
      readonly taken: readonly string[];
      /** What put them behind the last one taken, as the town's rules ranked them. */
      readonly behind?: Behind;
    }
  /** The count of an election they stood in, or whose seat they held. */
  | { readonly kind: 'election'; readonly count: PublicOfficeElection; readonly seatsAt: number }
  /** What an office announced came to nothing, or a payment of it waits for another day. */
  | {
      readonly kind: 'announced';
      readonly text: string;
      readonly toId?: string;
      readonly cents?: number;
      /** It is paid then; absent: it is off. */
      readonly until?: number;
    }
  /** What of theirs went bad overnight, as far as it leaves them a portion less. */
  | {
      readonly kind: 'spoiled';
      readonly goods: Readonly<Record<string, { readonly before: number; readonly left: number }>>;
    }
  /** The body helped itself when hungry: of what it had, or of what it went and bought. */
  | {
      readonly kind: 'ate';
      readonly since: number;
      readonly goods: Readonly<Record<string, number>>;
      readonly cents: number;
    }
  /** Somebody of the family ate at home of what is theirs, or cooked with it. */
  | {
      readonly kind: 'eaten';
      readonly byId: string;
      readonly cooked?: true;
      readonly commodity: string;
      readonly quantity: number;
    }
  /** Paid by them or to them without their hand in it: at its due time, or as others signed. */
  | (PaidTogether & {
      readonly kind: 'paid';
      /** When the first of it was; the last at `at`. */
      readonly since: number;
      /** What was handed over against it. */
      readonly goods?: { readonly commodity: string; readonly quantity: number };
      /** What of the debt it did not cover. */
      readonly stillOwedCents?: number;
    })
  | {
      readonly kind: 'social-insurance';
      readonly what: string;
      readonly cents: number;
      readonly topUpCents: number;
      readonly owedCents: number;
    }
  /** Money or goods out of a firm that came to them, by whoever's hand. */
  | {
      readonly kind: 'from-firm';
      readonly firmName: string;
      readonly why: 'dividend' | 'capital' | 'closed' | 'payment' | 'partners';
      readonly cents: number;
      readonly goods?: Readonly<Record<string, number>>;
      readonly note?: string;
    }
  /** A firm of somebody who died is theirs, or theirs and others', and goes on as it stood. */
  | {
      readonly kind: 'firm-inherited';
      readonly firmName: string;
      readonly runs: boolean;
    }
  /** Somebody else is in charge of a firm of the town's: told to all who work there. */
  | { readonly kind: 'town-firm-head'; readonly firmName: string; readonly headId: string }
  | { readonly kind: 'credit'; readonly text: string }
  /** A dealing with a neighbour town came through, or came back. */
  | {
      readonly kind: 'with-town';
      readonly came: 'goods' | 'money' | 'refund';
      readonly town: string;
      readonly commodity: string;
      readonly quantity: number;
      readonly cents: number;
      /** The firm it was for; absent: themselves. */
      readonly firmName?: string;
      /** Why it came back (a refusal of the seller's town). */
      readonly why?: string;
    }
  /** What they bought at the port themselves was brought. */
  | {
      readonly kind: 'goods-came';
      readonly commodity: string;
      readonly quantity: number;
      /** The firm it was for; absent: themselves. */
      readonly firmName?: string;
    }
  /** A case they brought, or that was brought against them, has been ruled on. */
  | {
      readonly kind: 'ruled';
      readonly caseId: string;
      readonly filerId: string;
      readonly respondentId: string;
      readonly ruling: string;
      readonly words: string;
    }
  /** A lease of theirs has run out. */
  | {
      readonly kind: 'term-over';
      readonly ref: string;
      readonly tenantId: string;
      readonly placeId?: string;
      /** Nobody signed again: the tenant is no longer registered there. */
      readonly movedOut: boolean;
    }
  /** Somebody answered the posting of a firm of theirs and works there now. */
  | {
      readonly kind: 'job-taken';
      readonly enterpriseId: string;
      readonly workerId: string;
      readonly job: string;
      readonly dailyCents: number;
      /** How many more the posting still looks for. */
      readonly stillOpen: number;
    }
  /** A job is over, for whoever had it and whoever they had it from. */
  | (JobOver & {
      readonly kind: 'job-over';
      readonly firmName: string;
      /** Their contract, if they had one. */
      readonly ref?: string;
      /** What the firm still owed them for work done. */
      readonly owedCents: number;
    })
  /** A lease of theirs goes on with somebody else as its landlord: the house changed hands. */
  | {
      readonly kind: 'landlord-changed';
      readonly leaseId: string;
      readonly fromId: string;
      readonly toId: string;
      readonly tenantId: string;
    }
  /** The firm in a shop somebody had rented for it rents it itself, from the same landlord. */
  | {
      readonly kind: 'tenant-changed';
      readonly leaseId: string;
      readonly fromId: string;
      readonly landlordId: string;
      readonly tenantId: string;
    }
  /** What somebody who is no more was owed, or a closed firm owed, is somebody else's now. */
  | {
      readonly kind: 'debt-passed';
      readonly ref: string;
      readonly fromId: string;
      readonly debtorId: string;
      readonly creditorId: string;
      readonly what: Obligation['content'];
      readonly dueAt: number;
      /** Paid again and again, each time to them from now on. */
      readonly goesOn?: true;
    }
  /** What somebody who is no more could not pay them, all they left being given out. */
  | {
      readonly kind: 'debt-over';
      readonly ref: string;
      readonly debtorId: string;
      readonly cents: number;
    }
  /** Money of theirs came from another town they are known in, or went there for what they owe. */
  | {
      readonly kind: 'purse-elsewhere';
      readonly town: string;
      readonly cents: number;
      /** Whom it pays there; absent: it came. */
      readonly paidTo?: string;
      /** It pays there what somebody owed whose heir they are. */
      readonly ofTheDead?: true;
      readonly paidBy?: readonly PaidBy[];
    }
  /** What they said to a deal in another town got there, and was done or could not be. */
  | {
      readonly kind: 'answered-elsewhere';
      readonly town: string;
      readonly ref: string;
      readonly answer: AnswerElsewhere;
      readonly words: string;
      readonly refused?: true;
    }
);
export type ResultsToTell = Readonly<Record<string, readonly ToldResult[]>>;

/** The person who answers for a party: themselves, or a firm's owner. */
function personOf(state: OpenSocietyState, partyId: string | undefined): string | undefined {
  if (partyId === undefined) return undefined;
  const firmId = parseEnterprisePartyId(partyId);
  return firmId === undefined ? partyId : state.world.enterprises[firmId]?.ownerAgentId;
}

type Told = { readonly residentId: string | undefined; readonly result: ToldResult };

/** What came of an order between towns: for whoever ordered it, and whoever's counter served it. */
function withTown(
  state: OpenSocietyState,
  order: InterTownOrder | undefined,
  side: 'buyer' | 'seller',
  came: Pick<Extract<ToldResult, { kind: 'with-town' }>, 'id' | 'at' | 'came' | 'why'>,
): readonly Told[] {
  if (order === undefined) return [];
  const bought = side === 'buyer';
  // What the town's works wait for is nobody's own: it is in the table of them.
  if (bought && order.buyerWorksId !== undefined) return [];
  const firmId = bought ? order.buyerEnterpriseId : order.sellerEnterpriseId;
  const firm = firmId === undefined ? undefined : state.world.enterprises[firmId];
  return [
    {
      residentId: bought ? order.buyerId : (firm?.ownerAgentId ?? order.sellerId),
      result: {
        ...came,
        kind: 'with-town',
        town: civTownText(state.world, bought ? order.sellerTown : order.buyerTown),
        commodity: order.commodity,
        quantity: order.quantity,
        cents: order.goodsCents + (came.came === 'refund' ? order.freightCents : 0),
        ...(firm === undefined ? {} : { firmName: firm.name }),
      },
    },
  ];
}

/** What somebody paid at a counter in these events. */
const spentBy = (events: readonly WorldEvent[], residentId: string): number =>
  events
    .filter(({ type }) => type === 'ResidentCommerceCommitted')
    .flatMap((event) => accountingTransactions(event.payload).flatMap(({ entries }) => entries))
    .filter(({ account, amount }) => amount < 0 && account.accountId === `agent:${residentId}`)
    .reduce((sum, { amount }) => sum - amount, 0);

/** Who is in charge of a firm of the town's from now on, for everybody who works there. */
function newHead(
  state: OpenSocietyState,
  enterpriseId: string,
  of: { readonly id: string; readonly at: number },
): readonly Told[] {
  const { name, ownerAgentId, employeeAgentIds } = state.world.enterprises[enterpriseId]!;
  const headId = String(ownerAgentId);
  return [...new Set([headId, ...employeeAgentIds.map(String)])].map((residentId) => ({
    residentId,
    result: { ...of, kind: 'town-firm-head', firmName: name, headId },
  }));
}

/** The decision this governance event puts into force, if it does. */
function decidedBy(
  { world }: OpenSocietyState,
  event: PublicGovernanceEvent,
): PublicAction | undefined {
  const { proposals, offices } = world.publicGovernance!.authority;
  switch (event.type) {
    case 'PublicDecisionExecuted':
      return proposals[event.proposalId]?.action;
    case 'PublicOfficeActed':
      return event.act.status === 'in-force' ? event.act.action : undefined;
    case 'PublicOfficeNoticeEnded':
      return event.outcome === 'in-force' ? offices?.acts[event.actId]?.action : undefined;
    default:
      return undefined;
  }
}

function resultsOf(state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] {
  const events = commit.worldEvents ?? [];
  const orderOf = (id: string) => readInterTownTradeState(state.world)?.orders[id];
  return events.flatMap((event): readonly Told[] => {
    const of = { id: event.id, at: state.world.clock.now };
    const fromFirm = (
      enterpriseId: string,
      why: Extract<ToldResult, { kind: 'from-firm' }>['why'],
      cents: number,
      goods: Readonly<Record<string, number>> = {},
    ): ToldResult => ({
      ...of,
      kind: 'from-firm',
      firmName: state.world.enterprises[enterpriseId]?.name ?? enterpriseId,
      why,
      cents,
      ...(Object.keys(goods).length === 0 ? {} : { goods }),
    });
    const forPeople = (ids: readonly (string | undefined)[], text: string): readonly Told[] => {
      const unique = [...new Set(ids.filter((id): id is string => id !== undefined))];
      return unique.map((residentId) => ({
        residentId,
        result: { ...of, id: `${of.id}:${residentId}`, kind: 'credit' as const, text },
      }));
    };
    switch (event.type) {
      case 'LoanIssued': {
        const p = event.payload;
        const firmId = firmIdOfBorrower(p.borrowerAgentId);
        if (firmId === undefined) return [];
        const firm = state.world.enterprises[firmId];
        if (firm === undefined) return [];
        const g = p.guarantorId;
        const coll =
          p.collateral === undefined
            ? '无抵押'
            : p.collateral.kind === 'property'
              ? `抵押房产 ${p.collateral.propertyId}`
              : p.collateral.kind === 'equipment'
                ? '抵押店里设备'
                : `抵押存货 ${p.collateral.commodity}×${p.collateral.quantity}`;
        return forPeople(
          holdersOf(firm).map(String),
          `你的店「${firm.name}」从镇银行借了 ${yuanForDisplay(p.principal)} 元（编号 ${p.loanId}，年息约 ${(p.dailyInterestRate * 365 * 100).toFixed(2)}%，${p.termDays} 天期，${coll}），钱已进店账，由店还。${g === undefined ? '店还不上默认只到店的资产。' : `担保人 ${g} 一起签了字：抵押处置后仍还不上的部分由担保人承担。`}`,
        );
      }
      case 'LoanInstallmentCollected': {
        const p = event.payload;
        const firmId = firmIdOfBorrower(p.borrowerAgentId);
        if (firmId === undefined) return [];
        const firm = state.world.enterprises[firmId];
        if (firm === undefined || (p.missedPayments === 0 && p.status !== 'repaid')) return [];
        const who = [
          ...holdersOf(firm).map(String),
          ...(p.status === 'repaid' ? [] : [state.world.bank?.loans[p.loanId]?.guarantorId]),
        ];
        const text =
          p.status === 'repaid'
            ? `你的店「${firm.name}」的镇银行贷款 ${p.loanId} 已还清。`
            : p.status === 'defaulted'
              ? `你的店「${firm.name}」的镇银行贷款 ${p.loanId} 连着 ${p.missedPayments} 期没还够，已违约：还欠 ${yuanForDisplay(Math.ceil(outstandingLoanDebt(state.world.bank!.loans[p.loanId]!)))} 元；银行会按抵押和担保追偿（只追店和签了字的担保人）。`
              : `你的店「${firm.name}」的贷款 ${p.loanId} 这期没还够（已扣 ${yuanForDisplay(p.cashPaid)} 元），连着第 ${p.missedPayments} 期；有逾期后店再借新贷款会按公开逾期条款加息。`;
        return forPeople(who, text);
      }
      case 'LoanAssumed': {
        const p = event.payload;
        const firmId = firmIdOfBorrower(p.borrowerAgentId);
        const firmName = firmId === undefined ? '' : (state.world.enterprises[firmId]?.name ?? '');
        return forPeople(
          [p.heirAgentId],
          `你担保的${firmName === '' ? '一笔' : `「${firmName}」`}银行贷款 ${p.loanId} 在店财产处置后仍未还清的部分，现转由你承担：剩余欠款记在你名下的这笔银行贷款里，可用银行还款入口偿还（银行也会按规则处置）；未结清前会影响你自己的借款。`,
        );
      }
      case 'EnterpriseBankruptcyChanged': {
        const p = event.payload;
        const bk = p.bankruptcy;
        if (p.notice === undefined) return [];
        const firm = state.world.enterprises[p.enterpriseId];
        const firmName = firm?.name ?? p.enterpriseId;
        if (p.notice === 'opened' && bk.plan !== undefined) {
          const voters = [
            ...new Set(
              bk.claims.map((c) => c.voterId).filter((id) => state.world.agents[id] !== undefined),
            ),
          ];
          return voters.map((residentId) => {
            const myOwed = bk.claims
              .filter((c) => c.voterId === residentId)
              .reduce((sum, c) => sum + c.amountCents, 0);
            const text = `「${firmName}」破产重整案（案件号 ${bk.caseId}）待债主表决：拟将普通债延期 ${bk.plan!.extendDays} 天、减免 ${bk.plan!.reducePercent}%（欠薪不打折）。按欠款金额计票，无持股利益的债主欠款额过半同意才生效；你名下对应债权约 ${yuanForDisplay(myOwed)} 元。你同意就调用 respond_agreement(ref_id="${bk.caseId}", answer="accept")，不同意调用 respond_agreement(ref_id="${bk.caseId}", answer="decline")。`;
            return {
              residentId,
              result: {
                ...of,
                id: `${of.id}:${residentId}`,
                kind: 'credit' as const,
                text,
              },
            };
          });
        }
        const recipients = [
          ...new Set([
            ...bk.claims.map((c) => c.voterId).filter((id) => state.world.agents[id] !== undefined),
            ...(firm === undefined ? [] : holdersOf(firm).map(String)),
          ]),
        ];
        return forPeople(
          recipients,
          `「${firmName}」破产重整案（${bk.caseId}）已获欠款额过半债主同意并生效：普通债延期 ${bk.plan?.extendDays ?? 0} 天、减免 ${bk.plan?.reducePercent ?? 0}%（欠薪不打折），店继续经营。新欠款和到期日见银行与约定表。`,
        );
      }
      case 'EnterpriseLiquidated': {
        const p = event.payload;
        const rep = p.bankruptcy.liquidation;
        if (rep === undefined) return [];
        const firm = state.world.enterprises[p.enterpriseId];
        const firmName = firm?.name ?? p.enterpriseId;
        const classWords = (cls: string) =>
          cls === 'wages' ? '工钱' : cls === 'tax-social' ? '欠税社保' : '普通债';
        const holders = firm === undefined ? [] : holdersOf(firm).map(String);
        const residentCreditors = rep.payouts
          .map((row) => row.creditorId)
          .filter((id) => state.world.agents[id] !== undefined);
        const recipients = [...new Set([...residentCreditors, ...holders])].filter(
          (id) => state.world.agents[id] !== undefined,
        );
        return recipients.map((residentId) => {
          const mine = rep.payouts.filter((row) => row.creditorId === residentId);
          const owed = mine.reduce((s, row) => s + row.owedCents, 0);
          const paid = mine.reduce((s, row) => s + row.paidCents, 0);
          const short = mine.reduce((s, row) => s + row.shortfallCents, 0);
          const eq = rep.residualToHolders.find((r) => r.agentId === residentId)?.cents ?? 0;
          const isHolder = holders.includes(residentId);
          const rowText =
            mine.length === 0
              ? ''
              : mine.length === 1
                ? `你应得 ${yuanForDisplay(owed)} 元（${classWords(mine[0]!.class)}），实得 ${yuanForDisplay(paid)} 元，少了 ${yuanForDisplay(short)} 元`
                : `你的各项债权合计应得 ${yuanForDisplay(owed)} 元、实得 ${yuanForDisplay(paid)} 元、少了 ${yuanForDisplay(short)} 元（${mine.map((row) => `${classWords(row.class)}实得 ${yuanForDisplay(row.paidCents)}`).join('，')}）`;
          const eqText = isHolder
            ? `${rowText === '' ? '' : '；'}你作为出资人按份额分到剩余 ${yuanForDisplay(eq)} 元`
            : '';
          const tail =
            short > 0 ? '。没分到的部分按破产清偿规矩了结（有担保的银行贷款差额另见担保责任）' : '';
          return {
            residentId,
            result: {
              ...of,
              id: `${of.id}:${residentId}`,
              kind: 'credit' as const,
              text: `「${firmName}」破产清算已按次序分完（抵押→工钱→欠税社保→普通债主→出资人份额）：${rowText}${eqText}${tail}；明细见银行表。`,
            },
          };
        });
      }
      case 'SectorTaxCharged': {
        const p = event.payload;
        const firm = state.world.enterprises[p.payerId];
        return !firm
          ? []
          : forPeople(
              holdersOf(firm),
              `「${firm.name}」行业月税，实缴 ${yuanForDisplay(p.amount)} 元，还欠 ${yuanForDisplay(p.arrearsCents ?? 0)} 元。`,
            );
      }
      case 'TownBorrowingSettled': {
        const s = event.payload.settlement;
        const b = s.nextLoan;
        const mayorId =
          state.world.publicGovernance?.authority.offices?.seats.mayor?.holder?.residentId;
        if (s.missed)
          return forPeople(
            Object.keys(state.world.agents),
            `公开违约：镇子为工程「${b.project}」借的款（${b.loanId}）本期到期未足额还上，镇库实际只付了 ${yuanForDisplay(s.paidCents)} 元。现在累计违约 ${b.missedPayments} 期，还欠本金加利息约 ${yuanForDisplay(Math.ceil(b.outstandingPrincipalCents + b.accruedInterestCents))} 元；详表人人可查（政务表）。`,
          );
        if (b.status === 'repaid')
          return forPeople(
            Object.keys(state.world.agents),
            `镇子为工程「${b.project}」借的款（${b.loanId}）已全部还清，最后一期从镇库付了 ${yuanForDisplay(s.paidCents)} 元。`,
          );
        return forPeople(
          [mayorId],
          `镇子工程借款（${b.loanId}，工程 ${b.project}）本期已从镇库还 ${yuanForDisplay(s.paidCents)} 元，还欠本金加利息约 ${yuanForDisplay(Math.ceil(b.outstandingPrincipalCents + b.accruedInterestCents))} 元；下期还款日期见政务表。`,
        );
      }
      case 'RecipeMakingEnded':
        return [
          {
            residentId: event.payload.actorId,
            result: { ...of, at: event.payload.at, kind: 'making', end: event.payload },
          },
        ];
      case 'InventoryChanged': {
        const { agentId, itemName, delta, reason } = event.payload;
        return commit.capability === 'body.daily-meal' && reason === 'eat'
          ? [
              {
                residentId: agentId,
                result: {
                  ...of,
                  id: `${event.id}:ate`,
                  kind: 'ate',
                  since: of.at,
                  goods: { [itemName]: -delta },
                  cents: spentBy(events, agentId),
                },
              },
            ]
          : [];
      }
      case 'ResourceTransferred': {
        const { sourceAgentId, targetAgentId, commodityName, quantity } = event.payload;
        return event.payload.atHome === undefined
          ? []
          : [
              {
                residentId: sourceAgentId,
                result: {
                  ...of,
                  kind: 'eaten',
                  byId: targetAgentId,
                  ...(event.payload.atHome === 'cook' ? { cooked: true as const } : {}),
                  commodity: commodityName,
                  quantity,
                },
              },
            ];
      }
      case 'ResidentPublicGovernanceCommitted':
        return event.payload.events.flatMap((one): readonly Told[] => {
          if (one.type === 'PublicProposalAlreadySo') {
            const bill = state.world.publicGovernance!.authority.proposals[one.proposalId]!;
            return forPeople(
              [bill.authorId],
              `你提的议案 ${bill.id}「${clip(bill.text, 80)}」不用再表决，已经了结：别的决定先办成了，现在就是你要的那样`,
            );
          }
          const decided = decidedBy(state, one);
          const [, firmId, term] = (decided?.kind === 'set-state-owned' && decided.change) || [];
          if (term === 'managerAgentId') return newHead(state, String(firmId), of);
          const putOff = one.type === 'PublicOfficePaymentPutOff';
          if (!putOff && !(one.type === 'PublicOfficeNoticeEnded' && one.outcome === 'lapsed'))
            return [];
          const act = state.world.publicGovernance?.authority.offices?.acts[one.actId];
          if (act === undefined) return [];
          const { action } = act;
          const paidTo =
            action.kind !== 'pay'
              ? undefined
              : action.recipient.kind === 'resident'
                ? action.recipient.id
                : action.recipient.kind === 'enterprise'
                  ? state.world.enterprises[action.recipient.id]?.ownerAgentId
                  : undefined;
          return [act.holderId, paidTo].map((residentId) => ({
            residentId,
            result: {
              ...of,
              id: `${event.id}:announced`,
              kind: 'announced',
              text: act.text ?? '',
              ...(action.kind === 'pay' ? { cents: action.amount } : {}),
              ...(paidTo === undefined ? {} : { toId: paidTo }),
              ...(putOff ? { until: one.until } : {}),
            },
          }));
        });
      case 'PublicOfficesSettled':
        return event.payload.settlement.elections.flatMap((count): readonly Told[] => {
          const seat = state.world.publicGovernance?.authority.offices?.seats[count.officeId];
          const seatsAt = seat?.elect?.seatsAt ?? event.payload.settlement.at;
          return [
            ...new Set([
              ...count.tally.map(({ candidateId }) => candidateId),
              ...(seat?.holder === undefined ? [] : [seat.holder.residentId]),
            ]),
          ].map((residentId) => ({
            residentId,
            result: {
              ...of,
              id: `${event.id}:${count.officeId}`,
              kind: 'election',
              count,
              seatsAt,
            },
          }));
        });
      case 'GoodsSpoiled': {
        const lost = new Map<string, Record<string, { before: number; left: number }>>();
        for (const { holder, id, commodity, quantity } of event.payload.items) {
          if (holder !== 'agent') continue;
          // A tenth of a cabbage a night is not news; a portion less in the kitchen is.
          const left = state.world.agents[id]?.inventory[commodity] ?? 0;
          const before = left + quantity;
          if (Math.floor(before + 1e-6) > Math.floor(left + 1e-6))
            lost.set(id, { ...lost.get(id), [commodity]: { before, left } });
        }
        return [...lost].map(([residentId, goods]) => ({
          residentId,
          result: { ...of, kind: 'spoiled', goods },
        }));
      }
      case 'EducationExamResolved':
        return [
          {
            residentId: event.payload.agentId,
            result: {
              ...of,
              kind: 'exam',
              level: event.payload.targetLevel,
              admitted: event.payload.status === 'admitted',
            },
          },
        ];
      case 'JobApplicationResolved': {
        const { agentId, occupationName: post, status, reason, cycleNumber } = event.payload;
        const taken = events.flatMap((other) =>
          other.type === 'JobApplicationResolved' &&
          other.payload.occupationName === post &&
          other.payload.status === 'accepted' &&
          other.payload.agentId !== agentId
            ? [String(other.payload.agentId)]
            : [],
        );
        const accepted = status === 'accepted';
        const [insteadOf] = events.flatMap((other) =>
          other.type === 'JobAssigned' && other.payload.agentId === agentId
            ? [other.payload.occupationName]
            : [],
        );
        return [
          {
            residentId: agentId,
            result: {
              ...of,
              kind: 'public-post',
              post,
              accepted,
              ...(reason === 'not-eligible' ? { ownsFirm: true } : {}),
              ...(insteadOf === undefined || accepted ? {} : { gotInstead: insteadOf }),
              taken: accepted ? [] : taken,
              ...(accepted ? {} : behindLast(state.world, String(agentId), taken, cycleNumber)),
            },
          },
        ];
      }
      case 'EnterpriseDividendPaid':
        return event.payload.payments.map(({ agentId, amount }) => ({
          residentId: agentId,
          result: fromFirm(
            event.payload.enterpriseId,
            event.payload.returnedCapital === undefined ? 'dividend' : 'capital',
            amount,
          ),
        }));
      case 'EnterpriseMemberJoined': {
        // By a contract, its owner signed for them and reads of the signature.
        if (commit.agreementEvents !== undefined) return [];
        const { enterpriseId, agentId, occupationName, wageOffer = 0 } = event.payload;
        const firm = state.world.enterprises[enterpriseId];
        return [
          {
            residentId: firm?.ownerAgentId,
            result: {
              ...of,
              kind: 'job-taken',
              enterpriseId,
              workerId: agentId,
              job: occupationName,
              dailyCents: wageOffer,
              stillOpen: firm === undefined ? 0 : netOpenJobSlots(firm),
            },
          },
        ];
      }
      case 'EnterpriseClosed':
        return (event.payload.capitalDistributions ?? []).map(
          ({ agentId, balance, inventory }) => ({
            residentId: agentId,
            result: fromFirm(event.payload.enterpriseId, 'closed', balance, inventory),
          }),
        );
      case 'EnterprisePartnersChanged': {
        const { enterpriseId, shares, managerAgentId, moves, signedBy } = event.payload;
        const firmName = state.world.enterprises[enterpriseId]?.name ?? enterpriseId;
        if (state.world.enterprises[enterpriseId]?.ownership === 'state-owned')
          return newHead(state, enterpriseId, of);
        if (signedBy === undefined && moves.length === 0)
          return Object.keys(shares).map((residentId) => ({
            residentId,
            result: {
              ...of,
              kind: 'firm-inherited',
              firmName,
              runs: residentId === String(managerAgentId),
            },
          }));
        return event.payload.moves
          .filter(({ takenOut }) => takenOut > 0)
          .map(({ agentId, takenOut, goodsOut }) => ({
            residentId: agentId,
            result: fromFirm(event.payload.enterpriseId, 'partners', takenOut, goodsOut),
          }));
      }
      case 'FreightArrived':
        return event.payload.arrived.flatMap((one): readonly Told[] => {
          const order = orderOf(one.id);
          if (order !== undefined)
            return withTown(state, order, 'buyer', { ...of, id: one.id, came: 'goods' });
          if (one.asked !== true || one.receiver === undefined) return [];
          const firm =
            one.receiver.kind === 'enterprise'
              ? state.world.enterprises[one.receiver.id]
              : undefined;
          return [
            {
              residentId: one.for.kind === 'enterprise' ? one.for.buyerId : one.for.id,
              result: {
                ...of,
                id: one.id,
                kind: 'goods-came',
                commodity: one.goods,
                quantity: one.quantity,
                ...(firm === undefined ? {} : { firmName: firm.name }),
              },
            },
          ];
        });
      case 'InterTownOrderSent':
        return withTown(state, event.payload.order, 'seller', { ...of, came: 'money' });
      case 'InterTownOrderRefunded': {
        const { orderId, why, quantity, goodsCents, freightCents } = event.payload;
        const order = orderOf(orderId);
        return withTown(
          state,
          order === undefined ? undefined : { ...order, quantity, goodsCents, freightCents },
          'buyer',
          { ...of, came: 'refund', why },
        );
      }
      case 'TownMailCame': {
        if (event.payload.kind === 'people.answered') {
          const { personId, ...answered } = event.payload
            .mail as TownMailPayload['people.answered'];
          const town = civTownText(state.world, event.payload.fromTown);
          return [
            {
              residentId: personId,
              result: { ...of, kind: 'answered-elsewhere', town, ...answered },
            },
          ];
        }
        if (event.payload.kind !== 'people.money') return [];
        const mail = event.payload.mail as TownMailPayload['people.money'];
        // For a debt here it is not theirs to spend: their creditor is told of the payment.
        if (mail.affairId !== undefined) return [];
        return [
          {
            residentId: mail.personId,
            result: {
              ...of,
              kind: 'purse-elsewhere',
              town: civTownText(state.world, event.payload.fromTown),
              cents: mail.amountCents,
              ...(mail.paidBy === undefined ? {} : { paidBy: mail.paidBy }),
            },
          },
        ];
      }
      case 'TownMailSent': {
        const { envelope, settles } = event.payload;
        if (envelope.kind !== 'people.money') return [];
        const mail = envelope.payload as TownMailPayload['people.money'];
        const { fromId } = mail;
        if (fromId !== undefined && fromId !== 'public')
          return [
            {
              residentId: fromId,
              result: {
                ...of,
                kind: 'purse-elsewhere',
                town: civTownText(state.world, envelope.toTown),
                cents: mail.amountCents,
                ofTheDead: true,
              },
            },
          ];
        if (settles === undefined) return [];
        const owed = affairsElsewhereOf(state.world, mail.personId).find(
          ({ affair, townId }) => townId === envelope.toTown && affair.id === mail.affairId,
        )?.affair;
        const debt = owed?.kind === 'debt' ? owed : undefined;
        return [
          {
            residentId: mail.personId,
            result: {
              ...of,
              kind: 'purse-elsewhere',
              town: civTownText(state.world, envelope.toTown),
              cents: mail.amountCents,
              paidTo: debt?.withName ?? civTownText(state.world, envelope.toTown),
            },
          },
        ];
      }
      case 'ResidentAgreementSettled': {
        const { ref: firmId, reason, transfers, note } = event.payload;
        if (reason === 'firm-payment')
          return transfers.map(({ to, amount }) => ({
            residentId: personOf(state, to),
            result: {
              ...fromFirm(firmId, 'payment', amount),
              ...(note === undefined ? {} : { note }),
            } as ToldResult,
          }));
        return [];
      }
      default:
        return [];
    }
  });
}

/** Each lease that went with a house or with a firm, for its landlord and both others. */
const leasesPassed = (state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] =>
  (commit.agreementEvents ?? []).flatMap((event): readonly Told[] => {
    if (event.type !== 'AgreementChanged' || event.change !== 'passed') return [];
    const { agreement, fromId = '' } = event;
    const sides = landlordAccountOf(state, agreement);
    if (sides === undefined) return [];
    const { holderId: toId, tenantId } = sides;
    const at = state.world.clock.now;
    const id = `${commit.requestId}:landlord:${agreement.id}`;
    const rights = serviceStateOf(state.world).useRights;
    const withFirm = (commit.worldEvents ?? []).some(
      ({ type, payload }) =>
        type === 'ServiceUseRightPassed' && rights[payload.grantId]?.agreementId === agreement.id,
    );
    if (withFirm)
      return [
        ...new Set([fromId, toId, tenantId].map((one) => personOfParty(state.world, one))),
      ].map((residentId) => ({
        residentId,
        result: {
          kind: 'tenant-changed',
          id,
          at,
          leaseId: agreement.id,
          fromId,
          landlordId: toId,
          tenantId,
        },
      }));
    return [fromId, toId, tenantId].map((partyId) => ({
      residentId: personOfParty(state.world, partyId),
      result: { kind: 'landlord-changed', id, at, leaseId: agreement.id, fromId, toId, tenantId },
    }));
  });

/** Each debt that has another side now, for both; and what a dead debtor's estate did not cover. */
const debtsPassed = (state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] => {
  const at = state.world.clock.now;
  const { requestId, agreementEvents = [] } = commit;
  const isGone = (id: string) => state.residents[id] !== undefined && !isAlive(state.world, id);
  const passed = (one: Obligation, fromId: string, goesOn?: true): readonly Told[] =>
    // A closed firm's went through the hands of its owner who died with it.
    [one.debtorId, one.creditorId].some(isGone)
      ? []
      : [
          ...new Set(
            [one.debtorId, one.creditorId].map((partyId) => personOfParty(state.world, partyId)),
          ),
        ].map((residentId) => ({
          residentId,
          result: {
            kind: 'debt-passed',
            id: `${requestId}:debt-passed:${one.id}`,
            at,
            ref: one.id,
            fromId,
            debtorId: one.debtorId,
            creditorId: one.creditorId,
            what: one.content,
            dueAt: one.dueAt,
            ...(goesOn === undefined ? {} : { goesOn }),
          },
        }));
  return agreementEvents.flatMap((event): readonly Told[] => {
    if (event.type === 'AgreementChanged') {
      const { change, agreement, fromId } = event;
      if (change !== 'passed' || landlordAccountOf(state, agreement) !== undefined) return [];
      const next = agreementEvents.find(
        (one) =>
          one.type === 'ObligationChanged' &&
          one.change === 'passed' &&
          one.obligation.source.id === agreement.id,
      );
      return next?.type === 'ObligationChanged' ? passed(next.obligation, fromId ?? '', true) : [];
    }
    if (event.type !== 'ObligationChanged') return [];
    const { change, obligation: one, fromId, by } = event;
    if (
      one.source.kind === 'certificate' &&
      one.content.kind === 'money' &&
      (change === 'defaulted' || change === 'fulfilled')
    ) {
      const townDefault = one.debtorId === 'public' && change === 'defaulted';
      const text = `${townDefault ? '镇债公开违约' : change === 'defaulted' ? '凭证违约' : '凭证已兑付'} ${one.id}，${yuanForDisplay(one.content.amountCents)} 元，明细见凭证表。`;
      const who = townDefault
        ? Object.keys(state.world.agents)
        : [personOfParty(state.world, one.debtorId), personOfParty(state.world, one.creditorId)];
      return who.map((residentId) => ({
        residentId,
        result: { kind: 'credit' as const, at, id: requestId + ':certificate:' + one.id, text },
      }));
    }
    if (change === 'passed' && fromId !== undefined) return passed(one, fromId);
    return change === 'discharged' &&
      by === 'party-gone' &&
      one.content.kind === 'money' &&
      isGone(one.debtorId)
      ? [
          {
            residentId: personOfParty(state.world, one.creditorId),
            result: {
              kind: 'debt-over',
              id: `${requestId}:debt-over:${one.id}`,
              at,
              ref: one.id,
              debtorId: one.debtorId,
              cents: one.content.amountCents,
            },
          },
        ]
      : [];
  });
};

/** Each job that ended, for whoever had it and whoever they had it from. */
const jobsOver = (state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] =>
  jobsOverIn(state, commit.worldEvents ?? []).flatMap((over): readonly Told[] => {
    const { enterpriseId, workerId } = over;
    const firm = state.world.enterprises[enterpriseId];
    if (firm === undefined || firm.employeeAgentIds.some((id) => String(id) === workerId))
      return [];
    const ref = (commit.agreementEvents ?? []).flatMap((event) =>
      event.type === 'AgreementChanged' &&
      event.change === 'ended' &&
      event.agreement.legs.some(
        (leg) => leg.kind === 'employ' && leg.enterpriseId === enterpriseId && leg.to === workerId,
      )
        ? [event.agreement.id]
        : [],
    )[0];
    const result: ToldResult = {
      ...over,
      kind: 'job-over',
      id: `${commit.requestId}:job-over:${enterpriseId}:${workerId}`,
      at: state.world.clock.now,
      firmName: firm.name,
      ...(ref === undefined ? {} : { ref }),
      owedCents: wagesOwedCents(state, enterpriseId, workerId),
    };
    return [workerId, String(firm.ownerAgentId)].map((residentId) => ({ residentId, result }));
  });

/** Each lease that ran out, for both its sides. */
const termsOver = (state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] =>
  (commit.agreementEvents ?? []).flatMap((event): readonly Told[] => {
    if (event.type !== 'AgreementChanged' || event.agreement.ended?.why !== 'term') return [];
    const { agreement } = event;
    const term = termOf(state, agreement);
    if (term?.kind !== 'lease') return [];
    const result: ToldResult = {
      kind: 'term-over',
      id: `${commit.requestId}:term-over:${agreement.id}`,
      at: state.world.clock.now,
      ref: agreement.id,
      tenantId: term.tenantId,
      ...(term.placeId === undefined ? {} : { placeId: term.placeId }),
      movedOut: (commit.worldEvents ?? []).some(
        (one) => one.type === 'ResidentHousingVacated' && one.payload.actorId === term.tenantId,
      ),
    };
    return [agreement.proposerId, ...agreement.counterpartyIds].map((partyId) => ({
      residentId: personOfParty(state.world, partyId),
      result,
    }));
  });

/** What a judge ruled, for both sides: whoever ruled on it they did not hear it from. */
const rulingsOf = (state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] =>
  (commit.agreementEvents ?? []).flatMap((event): readonly Told[] => {
    if (event.type !== 'CaseChanged' || event.change !== 'ruled') return [];
    const { id, filerId, respondentId, ruling } = event.case;
    if (ruling === undefined) return [];
    const result: ToldResult = {
      kind: 'ruled',
      id: `${commit.requestId}:ruled:${id}`,
      at: state.world.clock.now,
      caseId: id,
      filerId,
      respondentId,
      ruling: remediesText(ruling.remedies),
      words: ruling.text,
    };
    return [filerId, respondentId].map((partyId) => ({
      residentId: personOfParty(state.world, partyId),
      result,
    }));
  });

/** Social insurance benefits and arrears paid from the fund, in words the beneficiary can read. */
function socialInsuranceOf(state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] {
  const at = state.world.clock.now;
  return (commit.worldEvents ?? []).flatMap((event, index): readonly Told[] => {
    if (event.type !== 'SocialInsuranceBenefitPaid') return [];
    const p = event.payload;
    const what =
      p.kind === 'medical'
        ? '社保医疗报销'
        : p.kind === 'work-injury'
          ? '社保工伤待遇'
          : p.kind === 'disability'
            ? '丧失劳动能力补助'
            : p.kind === 'pension'
              ? '养老金'
              : '社保欠付补发';
    return [
      {
        residentId: p.residentId,
        result: {
          id: `${commit.requestId}:si:${index}`,
          at,
          kind: 'social-insurance' as const,
          what,
          cents: p.amount,
          topUpCents: p.topUpCents,
          owedCents: p.owedCents,
        },
      },
    ];
  });
}

/** What was paid without their hand, for whoever paid it and whoever got it. */
function paymentsOf(state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] {
  const at = state.world.clock.now;
  return paidWithoutTheirHand(state, commit).flatMap((together, index): readonly Told[] => {
    const { ref, payments } = together;
    const debt = ref === undefined ? undefined : state.agreements?.obligations[ref];
    const goods = debt?.content.kind === 'goods' ? debt.content : undefined;
    // What an agreement pays the town, the mayor signed for.
    const agreed = debt !== undefined || state.agreements?.agreements[ref ?? ''] !== undefined;
    const partyOf = (id: string) => (agreed ? personOfParty(state.world, id) : personOf(state, id));
    return [...new Set(payments.flatMap(({ from, to }) => [partyOf(from), partyOf(to)]))]
      .filter((id) => id !== undefined && state.residents[id] !== undefined)
      .map((residentId) => ({
        residentId,
        result: {
          ...together,
          id: `${commit.requestId}:paid:${index}`,
          at,
          since: at,
          kind: 'paid',
          payments: addedUp(
            payments.filter(({ from, to }) => [from, to].some((id) => partyOf(id) === residentId)),
          ),
          ...(goods === undefined
            ? {}
            : { goods: { commodity: goods.commodity, quantity: goods.quantity } }),
          ...(debt?.content.kind === 'money' && debt.status !== 'fulfilled'
            ? { stillOwedCents: debt.content.amountCents }
            : {}),
        },
      }));
  });
}

/**
 * Wages come by the minute: what is paid again for the same thing before they have read of it is
 * one result, with the sum. What they are reading of now is left as it is.
 */
function withResult(
  waiting: readonly ToldResult[],
  reading: readonly string[],
  result: ToldResult,
): readonly ToldResult[] {
  if (result.kind === 'ate') {
    // One line for all the meals since they last read.
    const index = waiting.findIndex((one) => one.kind === 'ate' && !reading.includes(one.id));
    const before = waiting[index];
    if (before?.kind !== 'ate') return [...waiting, result];
    const goods: Record<string, number> = { ...before.goods };
    for (const [good, quantity] of Object.entries(result.goods))
      goods[good] = (goods[good] ?? 0) + quantity;
    const sum = {
      ...result,
      id: before.id,
      since: before.since,
      goods,
      cents: before.cents + result.cents,
    };
    return waiting.map((one, at) => (at === index ? sum : one));
  }
  if (result.kind !== 'paid') return [...waiting, result];
  const firmOf = (one: PaidTogether) =>
    one.payments.map(({ from }) => from).find((id) => parseEnterprisePartyId(id) !== undefined);
  const index = waiting.findIndex(
    (one) =>
      one.kind === 'paid' &&
      one.what === result.what &&
      one.ref === result.ref &&
      firmOf(one) === firmOf(result) &&
      !reading.includes(one.id),
  );
  const before = waiting[index];
  if (before?.kind !== 'paid') return [...waiting, result];
  const sum = {
    ...result,
    id: before.id,
    since: before.since,
    payments: addedUp([...before.payments, ...result.payments]),
  };
  return waiting.map((one, at) => (at === index ? sum : one));
}

/** A wake that ended, and in which the resident read what it opened with. */
const wasRead = (turn: ResidentTurn): boolean =>
  turn.status !== 'running' && turn.status !== 'provider-error' && turn.unreadSince === undefined;

/** The lists after a commit: what it brought about is added, what its ended wakes read is gone. */
export function recordResultsToTell(
  state: OpenSocietyState,
  commit: OpenSocietyCommit,
): OpenSocietyState {
  const next: Record<string, readonly ToldResult[]> = { ...state.resultsToTell };
  let changed = false;
  for (const turn of commit.turns ?? []) {
    const { [turn.actorId]: waiting } = next;
    if (waiting === undefined || turn.openedWithResultIds === undefined || !wasRead(turn)) continue;
    const left = waiting.filter((one) => !turn.openedWithResultIds!.includes(one.id));
    if (left.length === 0) delete next[turn.actorId];
    else next[turn.actorId] = left;
    changed = true;
  }
  for (const { residentId, result } of [
    ...socialInsuranceOf(state, commit),
    ...paymentsOf(state, commit),
    ...leasesPassed(state, commit),
    ...rulingsOf(state, commit),
    ...termsOver(state, commit),
    ...jobsOver(state, commit),
    ...debtsPassed(state, commit),
    ...resultsOf(state, commit),
  ]) {
    if (
      residentId === undefined ||
      (residentId === commit.actorId && result.kind !== 'social-insurance')
    )
      continue;
    const resident = state.residents[residentId];
    if (resident === undefined) continue;
    const turn =
      resident.activeTurnId === undefined ? undefined : state.turns[resident.activeTurnId];
    next[residentId] = withResult(
      next[residentId] ?? [],
      turn?.status === 'running' ? (turn.openedWithResultIds ?? []) : [],
      result,
    );
    changed = true;
  }
  return changed ? { ...state, resultsToTell: next } : state;
}

/** What a resident is told in the wake they are in, or would be in the next one. */
export function resultsToTell(state: OpenSocietyState, actorId: string): readonly ToldResult[] {
  // Wages are paid as the work goes on: the sum is told when the shift is over.
  const { residentLabor, publicLabor } = state.world;
  const atWork = (id: string) =>
    residentLabor?.process.activeByActor[id] !== undefined ||
    publicLabor?.process.activeByActor[id] !== undefined;
  const waiting = (state.resultsToTell?.[actorId] ?? []).filter(
    (one) =>
      one.kind !== 'paid' || one.purpose !== 'wages' || !one.payments.some(({ to }) => atWork(to)),
  );
  const active = state.residents[actorId]?.activeTurnId;
  const turn = active === undefined ? undefined : state.turns[active];
  return turn?.status === 'running'
    ? waiting.filter((one) => turn.openedWithResultIds?.includes(one.id))
    : waiting;
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** Why an order to a neighbour town, or a part of it, was not filled, as the buyer hears it. */
export const NOT_SENT: Readonly<Record<string, string>> = {
  'trade:counter-empty': '发车前柜台上没有货',
  'trade:counter-short': '发车前柜台上没补够',
  'trade:over-capacity': '这几天的货车都装满了',
  'trade:seller-has-none': '对方没有备足货',
  'trade:deal-over': '这份约定已经不在办了',
};

export function resultText(
  state: OpenSocietyState,
  actorId: string,
  result: ToldResult,
  dayMs: number,
  nameOf: (id: string) => string,
): string {
  const when = formatTownClock(result.at, dayMs).label;
  const who = (partyId: string | undefined) => {
    if (partyId === undefined || partyId === 'public') return '镇公共账户';
    if (partyId === 'outside') return '镇外';
    const firmId = parseEnterprisePartyId(partyId);
    if (firmId !== undefined) {
      const firm = state.world.enterprises[firmId];
      return firm?.ownerAgentId === actorId ? `你的${firm.name}` : (firm?.name ?? firmId);
    }
    return partyId === actorId ? '你' : `${nameOf(partyId)}（${partyId}）`;
  };
  switch (result.kind) {
    case 'credit':
      return `${when} ${result.text}`;
    case 'making':
      return `${when} ${makingEndText(result.end)}`;
    case 'exam':
      return `${when} 你考的 ${result.level} 级考试${result.admitted ? '录取了' : '没录取'}，学历档现在是 ${state.world.agents[actorId]?.educationLevel ?? 0}`;
    case 'public-post':
      return `${when} 你申请的公职「${result.post}」${
        result.accepted
          ? '录上了'
          : result.ownsFirm
            ? '没录上：放榜时你名下管着店，不能当公职'
            : result.gotInstead !== undefined
              ? `没有录：你录上了「${result.gotInstead}」，一个人只有一份`
              : `没录上${result.taken.length === 0 ? '' : `，录的是${result.taken.map(who).join('、')}`}${behindText(result.behind)}`
      }`;
    case 'from-firm': {
      const got = [
        ...(result.cents > 0 ? [`${yuanForDisplay(result.cents).toLocaleString('en-US')} 元`] : []),
        ...Object.entries(result.goods ?? {}).map(([good, units]) => `${good} ×${units}`),
      ].join('、');
      const why = {
        dividend: '分红',
        capital: '往外拿本钱',
        closed: '散伙关门',
        payment: '付款',
        partners: '退股或改份额',
      };
      const said = result.note === undefined ? '' : `（${clip(result.note, 60)}）`;
      return `${when} 「${result.firmName}」${why[result.why]}${said}，${got === '' ? '你没有分到东西' : `你收到 ${got}`}`;
    }
    case 'town-firm-head':
      return result.headId === actorId
        ? `${when} 镇上的企业「${result.firmName}」现在归你管，雇的人和账都照旧；不想管就辞工，由别人接着管`
        : `${when} 镇上的企业「${result.firmName}」现在归${who(result.headId)}管`;
    case 'firm-inherited':
      return `${when} 「${result.firmName}」的老板去世，店传给了你${result.runs ? '，由你来管' : '一份'}，雇的人和账都照旧`;
    case 'purse-elsewhere': {
      const money = `${yuanForDisplay(result.cents).toLocaleString('en-US')} 元`;
      if (result.ofTheDead)
        return `${when} 从你继承的钱里汇了 ${money}去${result.town}，还去世的人在那边欠的账`;
      if (result.paidTo !== undefined)
        return `${when} 从你手里汇了 ${money}去${result.town}，还你欠 ${result.paidTo} 的钱`;
      const from = (result.paidBy ?? []).map(
        (one) =>
          `${one.displayName}（${one.id}）${yuanForDisplay(one.amountCents).toLocaleString('en-US')} 元「${one.note}」`,
      );
      return `${when} 从${result.town}汇来 ${money}，在你手里${from.length === 0 ? '' : `：${from.join('、')}`}`;
    }
    case 'answered-elsewhere': {
      const { town, ref, answer, words, refused } = result;
      const said = `你对${town}的 ${ref} 说的「${ANSWER_WORDS[answer]}」`;
      return refused
        ? `${when} ${said}送到了，没有办成：${words}随信带去的钱会退回来`
        : `${when} ${said}送到了，已经办好${words === '' ? '' : `：${words}`}`;
    }
    case 'with-town': {
      const goods = `${result.commodity} ×${result.quantity}`;
      const money = `${yuanForDisplay(result.cents).toLocaleString('en-US')} 元`;
      const mine = result.firmName === undefined ? '你手里' : `「${result.firmName}」`;
      if (result.came === 'goods') return `${when} 从${result.town}买的 ${goods} 到了，在${mine}`;
      if (result.came === 'money')
        return `${when} 卖给${result.town}的 ${goods} 装车发走了，货款 ${money} 进了${mine}`;
      return `${when} 从${result.town}买的 ${goods} 没有发货${
        result.why === undefined ? '' : `（${NOT_SENT[result.why] ?? '对方办不了'}）`
      }，连运费 ${money} 退回${mine}`;
    }
    case 'goods-came':
      return `${when} 从口岸买的 ${result.commodity} ×${result.quantity} 到了，在${result.firmName === undefined ? '你手里' : `「${result.firmName}」`}`;
    case 'announced': {
      const what =
        result.cents === undefined
          ? `公布过的「${clip(result.text, 60)}」`
          : `镇库拨给${who(result.toId)}的 ${yuanForDisplay(result.cents).toLocaleString('en-US')} 元（${clip(result.text, 40)}）`;
      return result.until === undefined
        ? `${when} ${what}没有办成，原因见 query_table(topic="gov")；还要办得重新来`
        : `${when} ${what}今天拨不下了（一天最多拨镇库的一成），排到 ${formatTownClock(result.until, dayMs).label} 付`;
    }
    case 'election': {
      const { count, seatsAt } = result;
      const title = officeTitle(count.officeId);
      const votes = count.tally.map((one) => `${who(one.candidateId)} ${one.votes} 票`).join('，');
      const won = count.winnerId;
      return `${when} ${title}选举计完票：${
        won === null
          ? `没有人当选${votes === '' ? '，没人报名' : `（${votes}）`}，再选一次，${formatTownClock(count.electionClosesAt, dayMs).label} 截止`
          : `${who(won)}当选（${votes}）${seatsAt > count.at ? `，${formatTownClock(seatsAt, dayMs).label} 上任` : '，已经上任'}；表上 ${formatTownClock(count.electionClosesAt, dayMs).label} 截止的是下一届的选举，不是这次重来`
      }`;
    }
    case 'ate': {
      const what = Object.entries(result.goods)
        .map(
          ([good, quantity]) =>
            `${labelOfGood(state.world, good)} ×${Math.round(quantity * 100) / 100}`,
        )
        .join('、');
      const at =
        result.since === result.at
          ? when
          : `${formatTownClock(result.since, dayMs).label} 到 ${when}`;
      return `${at} 饿了，身体自己吃了：${what}${result.cents > 0 ? `，其中现买的花了 ${yuanForDisplay(result.cents).toLocaleString('en-US')} 元` : ''}。要留着的吃食挂上去卖或交给别人，就不会被吃掉`;
    }
    case 'spoiled': {
      const units = (quantity: number) => Math.round(quantity * 100) / 100;
      return `${when} 夜里放坏了一些吃食：${Object.entries(result.goods)
        .map(
          ([good, { before, left }]) =>
            `${labelOfGood(state.world, good)}从 ${units(before)} 份剩 ${units(left)} 份`,
        )
        .join('、')}。没有人拿走，是放着的损耗`;
    }
    case 'eaten': {
      const left = state.world.agents[actorId]?.inventory[result.commodity] ?? 0;
      return `${when} ${who(result.byId)}在家${result.cooked ? '做饭用了' : '吃了'}你的${labelOfGood(state.world, result.commodity)} ×${result.quantity}，还剩 ${Math.floor(left)} 份`;
    }
    case 'ruled': {
      const { caseId, filerId, respondentId, ruling, words } = result;
      const side =
        personOfParty(state.world, filerId) === actorId
          ? `你告${who(respondentId)}`
          : `${who(filerId)}告你`;
      return `${when} ${side}的案子 ${caseId} 判了：${ruling}。法官说「${clip(words, 80)}」`;
    }
    case 'term-over': {
      const { ref, tenantId, placeId, movedOut } = result;
      const place =
        placeId === undefined
          ? '那个地方'
          : `${state.world.locations[placeId]?.name ?? placeId}（${placeId}）`;
      return `${when} ${tenantId === actorId ? '你' : who(tenantId)}租${place}的租约 ${ref} 到期，结束了${
        movedOut
          ? tenantId === actorId
            ? '；没有续租，你不再住在那里'
            : '；没有续租，已经搬出，床空出来了'
          : ''
      }`;
    }
    case 'job-taken':
      return `${when} ${who(result.workerId)}看了招工牌，来「${state.world.enterprises[result.enterpriseId]?.name ?? result.enterpriseId}」上班了：做${result.job}，一天 ${yuanForDisplay(result.dailyCents)} 元；牌子上还招 ${result.stillOpen} 人`;
    case 'job-over': {
      const firm = state.world.enterprises[result.enterpriseId];
      const canHireAgain =
        firm !== undefined &&
        (firm.placeId !== undefined ||
          unplacedStartupFallbackPlace(state.world, firm.enterpriseId) !== undefined);
      return `${when} ${jobOverText(
        result,
        actorId,
        who,
        firm?.employeeAgentIds.some((id) => String(id) === result.workerId) ?? false,
        canHireAgain,
        firm?.bankruptcy?.outcome === 'liquidated',
      )}`;
    }
    case 'landlord-changed': {
      const to = who(result.toId);
      return `${when} 房子换了主人，租约 ${result.leaseId} 跟着过去：房东从${who(result.fromId)}换成${to}，租客还是${who(result.tenantId)}；租金、押金、到期日都不变，以后的租金付给${to}，押金也由${to}退`;
    }
    case 'tenant-changed':
      return `${when} 店换了管事的人，铺面跟着店走：租约 ${result.leaseId} 的租客从${who(result.fromId)}换成${who(result.tenantId)}，房东还是${who(result.landlordId)}；租金、到期日都不变，以后的租金从店里账上自动付`;
    case 'debt-passed': {
      const { ref, what } = result;
      const [from, debtor, creditor] = [result.fromId, result.debtorId, result.creditorId].map(who);
      const sum =
        what.kind === 'money'
          ? `${yuanForDisplay(what.amountCents).toLocaleString('en-US')} 元`
          : what.kind === 'goods'
            ? `${labelOfGood(state.world, what.commodity)} ×${what.quantity}`
            : '一件事';
      const due = `${formatTownClock(result.dueAt, dayMs).label} 到期${result.goesOn ? '，后面各期也一样' : ''}`;
      return `${when} ${from}不在了，这笔账由别人接着：${debtor}欠${creditor}${sum}（${ref}），${due}；日期和条件都不变`;
    }
    case 'debt-over':
      return `${when} ${who(result.debtorId)}不在了，留下的钱还完了能还的，欠你的还差 ${yuanForDisplay(result.cents).toLocaleString('en-US')} 元（${result.ref}），到此了结`;
    case 'paid':
      return paidText(state, actorId, result, dayMs, who);
    case 'social-insurance': {
      const yuan = (cents: number) => `${yuanForDisplay(cents).toLocaleString('en-US')} 元`;
      const head =
        result.cents > 0
          ? `${result.what} ${yuan(result.cents)}已到账`
          : `${result.what}这次没能付出现金`;
      const top = result.topUpCents > 0 ? `（镇库给社保补了 ${yuan(result.topUpCents)}）` : '';
      const owed = result.owedCents > 0 ? `；社保账还欠你 ${yuan(result.owedCents)}，以后补发` : '';
      return `${when} ${head}${top}${owed}`;
    }
  }
}

/** How a job ended and what that leaves, as either side reads it. */
export function jobOverText(
  over: Omit<Extract<ToldResult, { kind: 'job-over' }>, 'id' | 'at' | 'kind'>,
  actorId: string,
  who: (partyId: string) => string,
  /** They are on the staff again by the time this is read. */
  isBack = false,
  /** The firm has a place to work at now (`firm.placeId` or the owner's home). */
  canHireAgain = true,
  firmLiquidated = false,
): string {
  const { workerId, enterpriseId, firmName, why, words, ref, owedCents } = over;
  const mine = workerId === actorId;
  const worker = who(workerId);
  const said = words === undefined ? '' : `，说「${clip(words, 120)}」`;
  const how: Readonly<Record<string, string>> = {
    term: `${worker}在「${firmName}」的合同到期，结束了`,
    'laid-off': mine ? `「${firmName}」把你辞退了${said}` : `${worker}被「${firmName}」辞退了`,
    resigned: `${worker}从「${firmName}」辞工了${said}`,
    retired: `${worker}退休了，不再在「${firmName}」上班`,
    'firm-closed': `「${firmName}」关门了，${worker}在那里的活也结束了`,
    'party-gone': `${worker}不在镇上了，「${firmName}」少了这个人`,
  };
  const ended = how[why] ?? `${worker}不再在「${firmName}」上班`;
  if (isBack) return `${ended}；后来又回来了，现在是店里的人`;
  const owed = firmLiquidated
    ? '工钱已按破产清算分配发放，分不足的部分按破产清偿规矩核销（实得和差额见清算明细）'
    : owedCents > 0
      ? `还欠工钱 ${yuanForDisplay(owedCents)} 元，店里一有钱就自动补上`
      : '工钱已经付清';
  const next =
    mine || why === 'firm-closed' || why === 'party-gone' || why === 'retired'
      ? ''
      : canHireAgain
        ? `；要再用：job_employment(action="hire", firm_id="${enterpriseId}", employee_id="${workerId}")`
        : '；店眼下没有铺面或住处，有了地方才能再用人';
  return `${ended}。${mine ? '' : '已不在店里的名册上，'}${ref === undefined ? '' : `合同 ${ref} 和`}去那里上班的习惯一起停了；${owed}${next}`;
}

/** The agreement a firm hired somebody under, while it stands. */
export const contractOf = (state: OpenSocietyState, firmId: string | undefined, workerId: string) =>
  Object.values(state.agreements?.agreements ?? {}).find(
    ({ status, legs }) =>
      status === 'accepted' &&
      legs.some(
        (leg) => leg.kind === 'employ' && leg.enterpriseId === firmId && leg.to === workerId,
      ),
  )?.id;

/** The shifts a stretch of wages was paid for, as a whole: what they earned and what of it is paid. */
function shiftPay(
  state: OpenSocietyState,
  payerId: string,
  workerId: string,
  since: number,
  at: number,
): { readonly from: number; readonly earnedCents: number; readonly paidCents: number } | undefined {
  const { enterprises, publicLabor } = state.world;
  const firmId = parseEnterprisePartyId(payerId);
  const shifts =
    firmId !== undefined
      ? Object.values(enterprises[firmId]?.earnedPayroll?.claims ?? {})
      : payerId === 'public'
        ? // What is kept back for tax never comes to them.
          Object.values(publicLabor?.process.sessions ?? {}).map((one) => ({
            ...one,
            earnedCents: one.earnedCents - one.withheldCents,
            paidCents: one.paidCents - one.withheldCents,
          }))
        : [];
  const claims = shifts.filter(
    (one) => one.actorId === workerId && one.startedAt <= at && one.settledAt >= since,
  );
  return claims.length === 0
    ? undefined
    : {
        from: Math.min(...claims.map(({ startedAt }) => startedAt)),
        earnedCents: claims.reduce((sum, one) => sum + one.earnedCents, 0),
        paidCents: claims.reduce((sum, one) => sum + one.paidCents, 0),
      };
}

function paidText(
  state: OpenSocietyState,
  actorId: string,
  result: Extract<ToldResult, { kind: 'paid' }>,
  dayMs: number,
  who: (partyId: string | undefined) => string,
): string {
  const yuan = (cents: number) => `${yuanForDisplay(cents).toLocaleString('en-US')} 元`;
  const clock = (at: number) => formatTownClock(at, dayMs).label;
  const { purpose, ref, what } = result;
  const [day, last] = clock(result.at).split(/ (?=\d\d:)/u) as [string, string];
  const first = clock(result.since);
  const when =
    result.since === result.at
      ? clock(result.at)
      : `${first} 到 ${first.startsWith(`${day} `) ? last : clock(result.at)}`;
  const debt = ref === undefined ? undefined : state.agreements?.obligations[ref];
  const agreement =
    state.agreements?.agreements[debt?.source.kind === 'agreement' ? debt.source.id : (ref ?? '')];
  const words = agreement === undefined ? '' : `「${clip(agreement.text, 24)}」`;
  const why = result.atSigning
    ? `约定 ${ref}${words}签成，当场付的`
    : agreement !== undefined
      ? `按约定 ${agreement.id}${words}，${ref} 这一次`
      : `${what}${ref === undefined ? '' : `（${ref}）`}`;
  const paid = result.payments.map(({ from, to, cents }) => {
    const firmId = parseEnterprisePartyId(from);
    const hire = purpose === 'wages' ? contractOf(state, firmId, to) : undefined;
    const shift =
      what === PAYMENT_PURPOSE_LABELS.wages
        ? shiftPay(state, from, to, result.since, result.at)
        : undefined;
    // Wages come in parts: what one part was says nothing of whether the work is paid.
    return `${who(from)}付给${who(to)} ${yuan(cents)}${
      shift === undefined
        ? ''
        : `${shift.paidCents === cents ? '' : `，连同之前付过的一共 ${yuan(shift.paidCents)}`}；${clock(shift.from)} 起干的活共挣 ${yuan(shift.earnedCents)}，${
            shift.earnedCents > shift.paidCents
              ? `还欠 ${yuan(shift.earnedCents - shift.paidCents)}，账上有钱会自动补上`
              : '已经付清'
          }`
    }${hire === undefined ? '' : `（约定 ${hire}）`}`;
  });
  const goods =
    result.goods === undefined
      ? ''
      : `${result.goods.commodity} ×${result.goods.quantity} 已经交到${who(debt?.creditorId)}，`;
  const left = result.stillOwedCents === undefined ? '' : `，还欠 ${yuan(result.stillOwedCents)}`;
  const done = result.payments.some(({ from }) => personOf(state, from) === actorId)
    ? '这些钱镇上已经替你付出去了，不用再付'
    : '这些钱已经到你手里了';
  return `${when} ${why}：${goods}${paid.join('；')}${left}${recurringText(result.recurring, dayMs)}。${done}`;
}
