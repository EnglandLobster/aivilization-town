import { yuanForDisplay } from '@aivilization/economy';
import { formatTownClock, type PaidBy, type TownMailPayload } from '@aivilization/society';
import {
  affairsElsewhereOf,
  civTownText,
  parseEnterprisePartyId,
  readInterTownTradeState,
  type AgreementSettlementTransfer,
  type RecipeMakingEndedPayload,
} from '@aivilization/world';
import { makingEndText } from './industry/ownRecipes';
import type { OpenSocietyCommit, OpenSocietyState, ResidentTurn } from './types';

/**
 * What came of something a resident set going, told to them once: in the first wake they read
 * after it. One rule for every kind of thing. A result is taken from the committed event itself, so
 * a replay or a restart finds the same ones; it waits in the resident's own list and leaves it when
 * a wake that opened with it has ended (as private messages do), so one that came in the middle of a
 * wake, or before one the model never answered, is still to be told. Nobody is woken for it, and
 * nobody else reads it. What a resident did with their own call they have read in its receipt.
 *
 * What an obligation came to is told by the agreements' own history (`ledger/necessaryFacts.ts`).
 */
export type ToldResult = { readonly id: string; readonly at: number } & (
  | { readonly kind: 'making'; readonly end: RecipeMakingEndedPayload }
  | { readonly kind: 'exam'; readonly level: number; readonly admitted: boolean }
  | {
      readonly kind: 'public-post';
      readonly post: string;
      readonly accepted: boolean;
      /** They had a job by then. */
      readonly employed: boolean;
      /** Who got it instead. */
      readonly taken: readonly string[];
    }
  | {
      readonly kind: 'paid-at-signing';
      readonly agreementId: string;
      readonly transfers: readonly Pick<AgreementSettlementTransfer, 'from' | 'to' | 'amount'>[];
    }
  /** Money or goods out of a firm that came to them, by whoever's hand. */
  | {
      readonly kind: 'from-firm';
      readonly firmName: string;
      readonly why: 'dividend' | 'closed' | 'payment' | 'partners';
      readonly cents: number;
      readonly goods?: Readonly<Record<string, number>>;
    }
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
  /** Money of theirs came from another town they are known in, or went there for what they owe. */
  | {
      readonly kind: 'purse-elsewhere';
      readonly town: string;
      readonly cents: number;
      /** Whom it pays there; absent: it came. */
      readonly paidTo?: string;
      readonly paidBy?: readonly PaidBy[];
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

/** What came of an order between towns, for the person who placed or offered it. */
function withTown(
  state: OpenSocietyState,
  contractId: string,
  came: Pick<Extract<ToldResult, { kind: 'with-town' }>, 'id' | 'at' | 'came' | 'why'>,
): readonly Told[] {
  const contract = readInterTownTradeState(state.world)?.contracts[contractId];
  if (contract === undefined) return [];
  const bought = contract.side === 'buyer';
  const firmId = bought ? contract.buyerEnterpriseId : contract.sellerEnterpriseId;
  const firm = firmId === undefined ? undefined : state.world.enterprises[firmId];
  return [
    {
      residentId: bought ? contract.buyerId : contract.sellerId,
      result: {
        ...came,
        kind: 'with-town',
        town: civTownText(state.world, bought ? contract.sellerTown : contract.buyerTown),
        commodity: contract.commodity,
        quantity: contract.quantity,
        cents: came.came === 'refund' ? contract.totalCents! : contract.escrowCents,
        ...(firm === undefined ? {} : { firmName: firm.name }),
      },
    },
  ];
}

function resultsOf(state: OpenSocietyState, commit: OpenSocietyCommit): readonly Told[] {
  const events = commit.worldEvents ?? [];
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
    switch (event.type) {
      case 'RecipeMakingEnded':
        return [
          {
            residentId: event.payload.actorId,
            result: { ...of, at: event.payload.at, kind: 'making', end: event.payload },
          },
        ];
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
        const { agentId, occupationName: post, status, reason } = event.payload;
        const taken = events.flatMap((other) =>
          other.type === 'JobApplicationResolved' &&
          other.payload.occupationName === post &&
          other.payload.status === 'accepted' &&
          other.payload.agentId !== agentId
            ? [String(other.payload.agentId)]
            : [],
        );
        const accepted = status === 'accepted';
        return [
          {
            residentId: agentId,
            result: {
              ...of,
              kind: 'public-post',
              post,
              accepted,
              employed: reason === 'agent-matched-elsewhere',
              taken: accepted ? [] : taken,
            },
          },
        ];
      }
      case 'EnterpriseDividendPaid':
        return event.payload.payments.map(({ agentId, amount }) => ({
          residentId: agentId,
          result: fromFirm(event.payload.enterpriseId, 'dividend', amount),
        }));
      case 'EnterpriseClosed':
        return (event.payload.capitalDistributions ?? []).map(
          ({ agentId, balance, inventory }) => ({
            residentId: agentId,
            result: fromFirm(event.payload.enterpriseId, 'closed', balance, inventory),
          }),
        );
      case 'EnterprisePartnersChanged':
        return event.payload.moves
          .filter(({ takenOut }) => takenOut > 0)
          .map(({ agentId, takenOut, goodsOut }) => ({
            residentId: agentId,
            result: fromFirm(event.payload.enterpriseId, 'partners', takenOut, goodsOut),
          }));
      case 'InterTownShipmentArrived':
        return withTown(state, event.payload.contractId, { ...of, came: 'goods' });
      case 'InterTownSettlementReceived':
        return withTown(state, event.payload.contractId, { ...of, came: 'money' });
      case 'InterTownEscrowRefunded': {
        const { contractId, why } = event.payload;
        return withTown(state, contractId, {
          ...of,
          came: 'refund',
          ...(why === undefined ? {} : { why }),
        });
      }
      case 'TownMailCame': {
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
        if (settles === undefined) return [];
        const mail = envelope.payload as TownMailPayload['people.money'];
        const debt = affairsElsewhereOf(state.world, mail.personId).find(
          ({ affair, townId }) => townId === envelope.toTown && affair.id === mail.affairId,
        )?.affair;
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
        const { ref: agreementId, reason, transfers } = event.payload;
        if (reason === 'firm-payment')
          return transfers.map(({ to, amount }) => ({
            residentId: personOf(state, to),
            result: fromFirm(agreementId, 'payment', amount),
          }));
        if (reason !== 'agreement-leg' || transfers.length === 0) return [];
        const people = new Set(
          transfers.flatMap((one) => [personOf(state, one.from), personOf(state, one.to)]),
        );
        return [...people].map((residentId) => ({
          residentId,
          result: {
            ...of,
            kind: 'paid-at-signing',
            agreementId,
            transfers: transfers
              .filter((one) =>
                [one.from, one.to].some((party) => personOf(state, party) === residentId),
              )
              .map(({ from, to, amount }) => ({
                from,
                ...(to === undefined ? {} : { to }),
                amount,
              })),
          },
        }));
      }
      default:
        return [];
    }
  });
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
  for (const { residentId, result } of resultsOf(state, commit)) {
    if (residentId === undefined || residentId === commit.actorId) continue;
    if (state.residents[residentId] === undefined) continue;
    next[residentId] = [...(next[residentId] ?? []), result];
    changed = true;
  }
  return changed ? { ...state, resultsToTell: next } : state;
}

/** What a resident is told in the wake they are in, or would be in the next one. */
export function resultsToTell(state: OpenSocietyState, actorId: string): readonly ToldResult[] {
  const waiting = state.resultsToTell?.[actorId] ?? [];
  const active = state.residents[actorId]?.activeTurnId;
  const turn = active === undefined ? undefined : state.turns[active];
  return turn?.status === 'running'
    ? waiting.filter((one) => turn.openedWithResultIds?.includes(one.id))
    : waiting;
}

/** Why an order to a neighbour town was not filled, as the buyer hears it. */
const NOT_SENT: Readonly<Record<string, string>> = {
  'trade:offer-taken': '先被别人买走了',
  'trade:offer-withdrawn': '对方已经不卖了',
  'trade:offer-expired': '挂单过期了',
  'trade:stock-short': '对方没有这么多货了',
  'trade:over-capacity': '那天的货车装满了',
  'trade:not-authorized': '卖家的店关了，或已经换人管了',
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
    const firmId = parseEnterprisePartyId(partyId);
    if (firmId !== undefined) {
      const firm = state.world.enterprises[firmId];
      return firm?.ownerAgentId === actorId ? `你的${firm.name}` : (firm?.name ?? firmId);
    }
    return partyId === actorId ? '你' : `${nameOf(partyId)}（${partyId}）`;
  };
  switch (result.kind) {
    case 'making':
      return `${when} ${makingEndText(result.end)}`;
    case 'exam':
      return `${when} 你考的 ${result.level} 级考试${result.admitted ? '录取了' : '没录取'}，学历档现在是 ${state.world.agents[actorId]?.educationLevel ?? 0}`;
    case 'public-post':
      return `${when} 你申请的公职「${result.post}」${
        result.accepted
          ? '录上了'
          : result.employed
            ? '没录上：放榜时你已经有工作了，一个人只能有一份'
            : `没录上${result.taken.length === 0 ? '' : `，录的是${result.taken.map(who).join('、')}`}`
      }`;
    case 'from-firm': {
      const got = [
        ...(result.cents > 0 ? [`${yuanForDisplay(result.cents).toLocaleString('en-US')} 元`] : []),
        ...Object.entries(result.goods ?? {}).map(([good, units]) => `${good} ×${units}`),
      ].join('、');
      const why = {
        dividend: '分红',
        closed: '散伙关门',
        payment: '付款',
        partners: '退股或改份额',
      };
      return `${when} 「${result.firmName}」${why[result.why]}，${got === '' ? '你没有分到东西' : `你收到 ${got}`}`;
    }
    case 'purse-elsewhere': {
      const money = `${yuanForDisplay(result.cents).toLocaleString('en-US')} 元`;
      if (result.paidTo !== undefined)
        return `${when} 从你手里汇了 ${money}去${result.town}，还你欠 ${result.paidTo} 的钱`;
      const from = (result.paidBy ?? []).map(
        (one) =>
          `${one.displayName}（${one.id}）${yuanForDisplay(one.amountCents).toLocaleString('en-US')} 元「${one.note}」`,
      );
      return `${when} 从${result.town}汇来 ${money}，在你手里${from.length === 0 ? '' : `：${from.join('、')}`}`;
    }
    case 'with-town': {
      const goods = `${result.commodity} ×${result.quantity}`;
      const money = `${yuanForDisplay(result.cents).toLocaleString('en-US')} 元`;
      const mine = result.firmName === undefined ? '你手里' : `「${result.firmName}」`;
      if (result.came === 'goods') return `${when} 从${result.town}买的 ${goods} 到了，在${mine}`;
      if (result.came === 'money')
        return `${when} 卖给${result.town}的 ${goods} 对方收到了，货款 ${money} 进了${mine}`;
      return `${when} 从${result.town}买的 ${goods} 没有发货${
        result.why === undefined ? '' : `（${NOT_SENT[result.why] ?? '对方办不了'}）`
      }，连运费 ${money} 退回${mine}`;
    }
    case 'paid-at-signing':
      return `${when} 约定 ${result.agreementId} 签成，钱当场就付了：${result.transfers
        .map(
          (one) =>
            `${who(one.from)}付给${who(one.to)} ${yuanForDisplay(one.amount).toLocaleString('en-US')} 元`,
        )
        .join('；')}。这笔不用再付`;
  }
}
