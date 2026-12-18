/**
 * P0-B: `PeerFactLedger`, a deterministic, read-only, zero-LLM projection of every fact the
 * viewer may see, grouped by the other person involved.
 *
 * It is not a second book: every entry names the committed ledger entry or domain record it came
 * from, and nothing here moves money, changes a relationship or ranks a resident. All channels
 * apply the same single-resident cognitive boundary: only facts the viewer is a party to (or is
 * allowed to observe) enter the ledger. Messages, whispers, orders, loans, gifts and private
 * invitations between A and B never appear in C's ledger.
 *
 * Dual time: `occurredAt` is when the fact happened; `learnedAt` is when this viewer learned it.
 * A firsthand interaction has `learnedAt === occurredAt`; an event the viewer has no right to see,
 * or has not learned yet, is never included. `invalidatedAt`, when known, is the instant a relation
 * or obligation objectively ended (a departure, a settlement/default, a cancelled or ended event).
 */
import type { Agreement, Case, Obligation } from '@aivilization/agreements';
import type { Order } from '@aivilization/commerce';
import type { ContactEntry } from '@aivilization/information';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';
import {
  ledgerGoodsViewsFor,
  ledgerMoneyViewsFor,
  type LedgerMoneyView,
  type LedgerParty,
} from './ledger';
import type { AuthorizedFactRole, FactPermissionScope } from './authorizedFactTypes';

export const PEER_FACT_LEDGER_VERSION = 'peer-fact-ledger-v1' as const;

export const PEER_FACT_CHANNELS = [
  'ledger-v1',
  'order',
  'credit',
  'employment',
  'agreement',
  'court-ruling',
  'review',
  'message-inbox',
  'message-sent',
  'inPerson',
  'encounterRecall',
  'household',
  'follow',
  'contact-book',
  'activity-v1',
] as const;
export type PeerFactChannel = (typeof PEER_FACT_CHANNELS)[number];

export type PeerFact = {
  readonly sourceId: string;
  readonly channel: PeerFactChannel;
  readonly occurredAt: number;
  readonly learnedAt: number;
  readonly invalidatedAt?: number;
  /** One short objective Chinese sentence; no score, preference or advice. */
  readonly summary: string;
};

export type PeerFactSummary = {
  readonly peerId: string;
  readonly peerName: string;
  /** Objective relation tags only (伴侣/亲戚/雇主/员工/同事/同户/通讯录); no score or rank. */
  readonly relationTags: readonly string[];
  readonly lastInteractionAt: number;
  /** Total facts for this peer before `limitPerPeer` truncates the returned list. */
  readonly interactionCount: number;
  /** Compact list, chronological ascending, capped by `limitPerPeer`. */
  readonly facts: readonly PeerFact[];
};

export type PeerFactLedger = {
  readonly viewerId: string;
  readonly peers: readonly PeerFactSummary[];
};

export type PeerFactLedgerOptions = {
  /**
   * Optional presentation limit per peer. Absent means the complete authorised history; callers
   * that need a bounded brief (such as `buildPeerFactsContext`) pass their own explicit limit.
   */
  readonly limitPerPeer?: number;
  /** Only include these peers (unknown/self IDs are ignored). */
  readonly peerIds?: readonly string[];
};

/** One peer fact together with the provenance needed for a full authorised fact. */
export type CollectedPeerFact = {
  readonly peerId: string;
  readonly fact: PeerFact;
  readonly role: AuthorizedFactRole;
  readonly recordKind: string;
  readonly fullSummary: string;
  readonly originalText?: string;
  readonly permissionScope?: FactPermissionScope;
};

const TAG_ORDER = ['伴侣', '亲戚', '雇主', '员工', '同事', '同户', '通讯录'] as const;
const TOWN_BANK_PEER_ID = 'town-bank';
const ACTIVITY_KIND_LABELS: Readonly<Record<string, string>> = {
  wedding: '结婚',
  'full-month': '满月',
  school: '升学',
  move: '乔迁',
  birthday: '做寿',
  funeral: '丧事',
  'market-day': '集市',
  festival: '节庆',
  game: '牌局',
};
const activityKindLabel = (kind: string): string => ACTIVITY_KIND_LABELS[kind] ?? kind;

const clip = (text: string, max = 80): string => {
  const oneLine = text.replace(/\s+/gu, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

type FactMeta = {
  readonly role: AuthorizedFactRole;
  readonly recordKind?: string;
  readonly fullSummary?: string;
  readonly originalText?: string;
  readonly permissionScope?: FactPermissionScope;
};
type FactAdder = (peerId: string, fact: PeerFact, meta: FactMeta) => void;
type TagAdder = (peerId: string, tag: string) => void;

const DEFAULT_RECORD_KIND: Readonly<Record<PeerFactChannel, string>> = {
  'ledger-v1': 'ledger-entry',
  order: 'order',
  credit: 'bank-loan',
  employment: 'employment-roster',
  agreement: 'agreement',
  'court-ruling': 'case-ruling',
  review: 'review',
  'message-inbox': 'message',
  'message-sent': 'message',
  inPerson: 'in-person-statement',
  encounterRecall: 'encounter',
  household: 'household-link',
  follow: 'follow',
  'contact-book': 'contact',
  'activity-v1': 'activity',
};

function ownerOfEnterprise(state: OpenSocietyState, enterpriseId: string): string | undefined {
  const id = enterpriseId.startsWith('enterprise:')
    ? enterpriseId.slice('enterprise:'.length)
    : enterpriseId;
  const owner = state.world.enterprises[id]?.ownerAgentId;
  return owner === undefined ? undefined : String(owner);
}

/** True when the party id names the viewer themself or an enterprise the viewer owns. */
function partyIsViewer(state: OpenSocietyState, viewerId: string, partyId: string): boolean {
  if (partyId === viewerId) return true;
  if (partyId.startsWith('enterprise:') || state.world.enterprises[partyId] !== undefined)
    return ownerOfEnterprise(state, partyId) === viewerId;
  return false;
}

function displayNameOf(state: OpenSocietyState, manifest: OpenSocietyManifest, id: string): string {
  if (id === TOWN_BANK_PEER_ID) return '镇银行';
  return (
    residentIdentity(state, manifest, id)?.displayName ??
    state.world.agents[id]?.registration?.displayName ??
    id
  );
}

/** Resolve an agreement/case party (resident, firm or public) to the resident peer, if any. */
function residentPeerOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  partyId: string,
): string | undefined {
  if (partyId === viewerId) return undefined;
  if (partyId === 'public' || partyId.startsWith('public:')) return undefined;
  if (state.world.enterprises[partyId] !== undefined || partyId.startsWith('enterprise:')) {
    const owner = ownerOfEnterprise(state, partyId);
    return owner === undefined || owner === viewerId ? undefined : owner;
  }
  if (
    state.residents[partyId] !== undefined ||
    state.world.agents[partyId] !== undefined ||
    manifest.residents.some((resident) => resident.id === partyId) ||
    state.arrivedResidents?.[partyId] !== undefined
  )
    return partyId;
  return undefined;
}

function peerFromLedgerParty(
  state: OpenSocietyState,
  viewerId: string,
  party: LedgerParty,
): string | undefined {
  if (party.kind === 'resident') return party.id === viewerId ? undefined : party.id;
  if (party.kind === 'enterprise') {
    const owner = ownerOfEnterprise(state, party.id);
    return owner === undefined || owner === viewerId ? undefined : owner;
  }
  return undefined;
}

function ledgerMoneySummary(
  viewerIsPayer: boolean,
  peerName: string,
  view: LedgerMoneyView,
  clippedText = true,
): string {
  const amount = yuanText(view.amountCents);
  const trim = (text: string, max: number): string => (clippedText ? clip(text, max) : text);
  const details = [
    `用途：${view.purposeLabel}`,
    ...(view.note === undefined || view.note.trim() === '' || view.note.trim() === view.purposeLabel
      ? []
      : [`备注：${trim(view.note, 40)}`]),
    ...(view.ref === undefined || view.ref.trim() === '' ? [] : [`关联：${trim(view.ref, 40)}`]),
  ].join('；');
  return viewerIsPayer
    ? `你向${peerName}支付 ${amount}（${details}）`
    : `${peerName}向你支付 ${amount}（${details}）`;
}

function ledgerMoneySourceId(view: LedgerMoneyView): string {
  const suffix = `:${view.accountId}`;
  return view.id.endsWith(suffix) ? view.id.slice(0, -suffix.length) : view.id;
}

function addLedgerChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  for (const view of ledgerMoneyViewsFor(state, viewerId)) {
    const peerId = peerFromLedgerParty(state, viewerId, view.counterparty);
    if (peerId === undefined) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    addFact(
      peerId,
      {
        sourceId: ledgerMoneySourceId(view),
        channel: 'ledger-v1',
        occurredAt: view.at,
        learnedAt: view.at,
        summary: ledgerMoneySummary(view.direction === 'out', peerName, view),
      },
      {
        role: view.direction === 'out' ? 'payer' : 'payee',
        recordKind: 'ledger-money-entry',
        fullSummary: ledgerMoneySummary(view.direction === 'out', peerName, view, false),
        ...(view.note === undefined || view.note.trim() === '' ? {} : { originalText: view.note }),
      },
    );
  }
  for (const view of ledgerGoodsViewsFor(state, viewerId)) {
    const peerId = peerFromLedgerParty(state, viewerId, view.counterparty);
    if (peerId === undefined) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    const note =
      view.note === undefined || view.note.trim() === '' ? '' : `（备注：${clip(view.note, 40)}）`;
    const fullNote =
      view.note === undefined || view.note.trim() === '' ? '' : `（备注：${view.note}）`;
    const what = `${view.quantity} ${view.commodity}`;
    addFact(
      peerId,
      {
        sourceId: view.id,
        channel: 'ledger-v1',
        occurredAt: view.at,
        learnedAt: view.at,
        summary:
          view.direction === 'out'
            ? `你交给${peerName} ${what}${note}`
            : `${peerName}交给你 ${what}${note}`,
      },
      {
        role: view.direction === 'out' ? 'giver' : 'receiver',
        recordKind: 'ledger-goods-entry',
        fullSummary:
          view.direction === 'out'
            ? `你交给${peerName} ${what}${fullNote}`
            : `${peerName}交给你 ${what}${fullNote}`,
        ...(view.note === undefined || view.note.trim() === '' ? {} : { originalText: view.note }),
      },
    );
  }
}

const ORDER_STATUS_LABELS: Readonly<Record<Order['status'], string>> = {
  pending: '待确认',
  accepted: '已接单',
  paid: '已付款',
  shipped: '已发货',
  delivered: '已送达',
  completed: '已完成',
  cancelled: '已取消',
  disputed: '有争议',
  refunded: '已退款',
  settled: '已结清',
};

function viewerIsOrderSide(
  state: OpenSocietyState,
  viewerId: string,
  order: Order,
): { readonly isBuyer: boolean; readonly isSeller: boolean } {
  const ownsAccount = (account: Order['sellerAccount']): boolean =>
    account?.kind === 'enterprise' && ownerOfEnterprise(state, account.id) === viewerId;
  const isBuyer = order.buyerId === viewerId || ownsAccount(order.buyerAccount);
  const isSeller = order.sellerId === viewerId || ownsAccount(order.sellerAccount);
  return { isBuyer, isSeller };
}

function orderSidePeer(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  order: Order,
  side: 'buyer' | 'seller',
): string | undefined {
  const account = side === 'buyer' ? order.buyerAccount : order.sellerAccount;
  if (account?.kind === 'enterprise') {
    const owner = ownerOfEnterprise(state, account.id);
    if (owner !== undefined && owner !== viewerId) return owner;
  }
  const rawId = side === 'buyer' ? order.buyerId : order.sellerId;
  return residentPeerOf(state, manifest, viewerId, rawId);
}

function orderInvalidatedAt(order: Order): number | undefined {
  if (
    order.status !== 'cancelled' &&
    order.status !== 'refunded' &&
    order.status !== 'completed' &&
    order.status !== 'settled'
  )
    return undefined;
  // Order records carry no separate cancelledAt/settledAt; use the latest explicit fact instant.
  const times = [
    order.deliveredAt,
    order.settlement?.at,
    ...order.statements.map((statement) => statement.at),
  ].filter((at): at is number => typeof at === 'number' && at > order.at);
  return times.length === 0 ? undefined : Math.max(...times);
}

function addOrderChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  const orders = state.world.residentCommerce?.orders ?? {};
  for (const order of Object.values(orders)) {
    const side = viewerIsOrderSide(state, viewerId, order);
    if (side.isBuyer === side.isSeller) continue;
    const peerId = side.isBuyer
      ? orderSidePeer(state, manifest, viewerId, order, 'seller')
      : orderSidePeer(state, manifest, viewerId, order, 'buyer');
    if (peerId === undefined) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    const status = ORDER_STATUS_LABELS[order.status];
    const what = `${order.commodity} ${order.quantity}`;
    const price = yuanText(order.total);
    const invalidatedAt = orderInvalidatedAt(order);
    addFact(
      peerId,
      {
        sourceId: order.id,
        channel: 'order',
        occurredAt: order.at,
        learnedAt: order.at,
        ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
        summary: side.isBuyer
          ? `你向${peerName}下单购买${what}（${price}，状态：${status}）`
          : `${peerName}向你下单购买${what}（${price}，状态：${status}）`,
      },
      {
        role: side.isBuyer ? 'buyer' : 'seller',
        recordKind: 'order',
        ...(order.terms.trim() === '' ? {} : { originalText: order.terms }),
      },
    );
  }
}

const OPENING_LOAN_KINDS = new Set(['private-loan', 'family-loan', 'trade-credit']);
const LOAN_TEMPLATE_HINT = /loan|mortgage|credit|iou|borrow/iu;

function openingObligationKind(
  manifest: OpenSocietyManifest,
  sourceId: string,
): string | undefined {
  const obligations = manifest.townDefinition?.gen2?.circumstances?.obligations;
  if (obligations === undefined) return undefined;
  return obligations.find((obligation) => obligation.contractId === sourceId)?.kind;
}

export function isCreditObligation(
  obligation: Obligation,
  agreements: Readonly<Record<string, Agreement>>,
  manifest: OpenSocietyManifest,
): boolean {
  if (obligation.content.kind !== 'money') return false;
  if (obligation.source.kind === 'opening') {
    const kind = openingObligationKind(manifest, obligation.source.id);
    if (kind !== undefined) return OPENING_LOAN_KINDS.has(kind);
    return /loan|credit|borrow/iu.test(obligation.source.id);
  }
  if (obligation.source.kind === 'agreement') {
    const templateId = agreements[obligation.source.id]?.templateId;
    return templateId !== undefined && LOAN_TEMPLATE_HINT.test(templateId);
  }
  return false;
}

const AGREEMENT_STATUS_LABELS: Readonly<Record<Agreement['status'], string>> = {
  open: '待答复',
  accepted: '已达成',
  declined: '已拒绝',
  countered: '已反提议',
  withdrawn: '已撤回',
  expired: '已过期',
};

const OBLIGATION_STATUS_LABELS: Readonly<Record<Obligation['status'], string>> = {
  open: '未结',
  fulfilled: '已履行',
  defaulted: '已违约',
  forgiven: '已免除',
  discharged: '已解除',
};

function obligationWhat(
  state: OpenSocietyState,
  obligation: Obligation,
  clippedText = true,
): string {
  const content = obligation.content;
  if (content.kind === 'money') return yuanText(content.amountCents);
  if (content.kind === 'goods') return `${content.commodity} ${content.quantity}`;
  if (content.kind === 'wages')
    return `${state.world.enterprises[content.enterpriseId]?.name ?? content.enterpriseId} 的工钱`;
  return `「${clippedText ? clip(content.text, 50) : content.text}」`;
}

function caseRemedySummary(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  c: Case,
): string {
  const nameOf = (id: string): string => {
    const firmId = id.startsWith('enterprise:') ? id.slice('enterprise:'.length) : id;
    const firm = state.world.enterprises[firmId];
    if (firm !== undefined) return firm.name;
    return displayNameOf(state, manifest, id);
  };
  const remedies = c.ruling?.remedies ?? [];
  return remedies
    .map((remedy) => {
      if (remedy.kind === 'transfer')
        return `${nameOf(remedy.from)} 向 ${nameOf(remedy.to)} 支付 ${yuanText(remedy.amountCents)}`;
      if (remedy.kind === 'fine')
        return `${nameOf(remedy.from)} 被罚 ${yuanText(remedy.amountCents)}`;
      if (remedy.kind === 'judgment-obligation')
        return `${nameOf(remedy.debtorId)} 应向 ${nameOf(remedy.creditorId)} 支付 ${yuanText(remedy.amountCents)}`;
      if (remedy.kind === 'share-transfer')
        return `${nameOf(remedy.to)} 以 ${yuanText(remedy.amountCents)} 取得 ${nameOf(remedy.from)} 的房产份额`;
      if (remedy.kind === 'discharge') return `解除义务 ${remedy.obligationId}`;
      return '驳回请求';
    })
    .join('；');
}

function addAgreementChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  const s = state.agreements;
  if (s === undefined) return;

  for (const agreement of Object.values(s.agreements)) {
    const viewerProposed = partyIsViewer(state, viewerId, agreement.proposerId);
    const viewerAnswered = partyIsViewer(state, viewerId, agreement.counterpartyId);
    if (!viewerProposed && !viewerAnswered) continue;
    const otherPartyId = viewerProposed ? agreement.counterpartyId : agreement.proposerId;
    const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
    if (peerId === undefined) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    const invalidatedAt =
      agreement.status === 'declined' ||
      agreement.status === 'withdrawn' ||
      agreement.status === 'expired' ||
      agreement.status === 'countered'
        ? agreement.decidedAt
        : undefined;
    const verb = viewerProposed ? `你向${peerName}提出约定` : `${peerName}向你提出约定`;
    const statusLabel = AGREEMENT_STATUS_LABELS[agreement.status];
    addFact(
      peerId,
      {
        sourceId: agreement.id,
        channel: 'agreement',
        occurredAt: agreement.proposedAt,
        learnedAt: agreement.proposedAt,
        ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
        summary: `${verb}：${clip(agreement.text, 60)}（状态：${statusLabel}）`,
      },
      {
        role: viewerProposed ? 'proposer' : 'counterparty',
        recordKind: 'agreement',
        fullSummary: `${verb}：${agreement.text}（状态：${statusLabel}）`,
        originalText: agreement.text,
      },
    );
  }

  for (const obligation of Object.values(s.obligations)) {
    const viewerCreditor = partyIsViewer(state, viewerId, obligation.creditorId);
    const viewerDebtor = partyIsViewer(state, viewerId, obligation.debtorId);
    if (!viewerCreditor && !viewerDebtor) continue;
    const otherPartyId = viewerCreditor ? obligation.debtorId : obligation.creditorId;
    const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
    if (peerId === undefined) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    const status = OBLIGATION_STATUS_LABELS[obligation.status];
    const credit = isCreditObligation(obligation, s.agreements, manifest);
    const invalidatedAt =
      obligation.status === 'open'
        ? undefined
        : (obligation.closedAt ?? obligation.defaultedAt ?? undefined);
    const defaulted =
      obligation.defaultedAt === undefined || obligation.status === 'defaulted' ? '' : '，曾违约';
    const obligationLine = (what: string): string =>
      credit
        ? viewerCreditor
          ? `你借给${peerName} ${what}（状态：${status}${defaulted}）`
          : `你向${peerName}借入 ${what}（状态：${status}${defaulted}）`
        : viewerDebtor
          ? `你应向${peerName}履行 ${what}（状态：${status}${defaulted}）`
          : `${peerName}应向你履行 ${what}（状态：${status}${defaulted}）`;
    const fullWhat = obligationWhat(state, obligation, false);
    addFact(
      peerId,
      {
        sourceId: obligation.id,
        channel: credit ? 'credit' : 'agreement',
        occurredAt: obligation.createdAt,
        learnedAt: obligation.createdAt,
        ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
        summary: obligationLine(obligationWhat(state, obligation)),
      },
      {
        role: viewerCreditor ? 'creditor' : 'debtor',
        recordKind: 'obligation',
        fullSummary: obligationLine(fullWhat),
        ...(obligation.content.kind === 'deed' ? { originalText: obligation.content.text } : {}),
      },
    );
  }

  for (const c of Object.values(s.cases)) {
    const viewerIsFiler = partyIsViewer(state, viewerId, c.filerId);
    const viewerIsRespondent = partyIsViewer(state, viewerId, c.respondentId);
    const viewerIsJudge =
      c.judgeId !== undefined &&
      partyIsViewer(state, viewerId, c.judgeId) &&
      !viewerIsFiler &&
      !viewerIsRespondent;
    if (!viewerIsFiler && !viewerIsRespondent && !viewerIsJudge) continue;

    const status = c.status === 'ruled' ? '已裁决' : c.status === 'withdrawn' ? '已撤回' : '审理中';
    const when = c.ruling?.at ?? c.filedAt;
    const ruling = c.ruling;
    const remedies = ruling === undefined ? '' : caseRemedySummary(state, manifest, c);
    const outcome =
      ruling === undefined
        ? ''
        : `；裁决：${clip(ruling.text, 60)}${remedies === '' ? '' : `；救济：${clip(remedies, 80)}`}`;
    const fullOutcome =
      ruling === undefined
        ? ''
        : `；裁决：${ruling.text}${remedies === '' ? '' : `；救济：${remedies}`}`;
    const viewerRole: AuthorizedFactRole = viewerIsFiler
      ? 'filer'
      : viewerIsRespondent
        ? 'respondent'
        : 'judge';

    const factsForPeer = (peerId: string, desc: string, fullDesc: string) => {
      addFact(
        peerId,
        {
          sourceId: c.id,
          channel: 'court-ruling',
          occurredAt: when,
          learnedAt: when,
          summary: `${desc}（${status}）${outcome}`,
        },
        {
          role: viewerRole,
          recordKind: 'case-ruling',
          fullSummary: `${fullDesc}（${status}）${fullOutcome}`,
          ...(c.ruling === undefined ? {} : { originalText: c.ruling.text }),
        },
      );
    };

    if (viewerIsFiler || viewerIsRespondent) {
      const otherPartyId = viewerIsFiler ? c.respondentId : c.filerId;
      const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
      if (peerId !== undefined) {
        const peerName = displayNameOf(state, manifest, peerId);
        factsForPeer(
          peerId,
          viewerIsFiler
            ? `你就「${clip(c.claim, 50)}」起诉${peerName}`
            : `${peerName}就「${clip(c.claim, 50)}」起诉你`,
          viewerIsFiler ? `你就「${c.claim}」起诉${peerName}` : `${peerName}就「${c.claim}」起诉你`,
        );
      }
    } else {
      const filerId = residentPeerOf(state, manifest, viewerId, c.filerId);
      const respondentId = residentPeerOf(state, manifest, viewerId, c.respondentId);
      if (filerId !== undefined) {
        const filerName = displayNameOf(state, manifest, filerId);
        const respondentName =
          respondentId === undefined
            ? c.respondentId
            : displayNameOf(state, manifest, respondentId);
        factsForPeer(
          filerId,
          `你审理${filerName}与${respondentName}的案件「${clip(c.claim, 50)}」`,
          `你审理${filerName}与${respondentName}的案件「${c.claim}」`,
        );
      }
      if (respondentId !== undefined && respondentId !== filerId) {
        const respondentName = displayNameOf(state, manifest, respondentId);
        const filerName =
          filerId === undefined ? c.filerId : displayNameOf(state, manifest, filerId);
        factsForPeer(
          respondentId,
          `你审理${filerName}与${respondentName}的案件「${clip(c.claim, 50)}」`,
          `你审理${filerName}与${respondentName}的案件「${c.claim}」`,
        );
      }
    }
  }
}

function addBankLoanChannel(state: OpenSocietyState, viewerId: string, addFact: FactAdder): void {
  const loans = state.world.bank?.loans;
  if (loans === undefined) return;
  for (const loan of Object.values(loans)) {
    if (String(loan.borrowerAgentId) !== viewerId) continue;
    const status =
      loan.status === 'active'
        ? '还款中'
        : loan.status === 'repaid'
          ? '已还清'
          : loan.status === 'defaulted'
            ? '已违约'
            : '已核销';
    const overdue =
      loan.missedPayments > 0 && loan.status !== 'repaid' ? `，逾期 ${loan.missedPayments} 次` : '';
    const invalidatedAt =
      loan.status === 'active' ? undefined : Math.max(loan.issuedAt, loan.lastAccrualAt);
    const summary = `你在镇银行的借款（剩余本金 ${yuanText(loan.principal)}，状态：${status}${overdue}）`;
    addFact(
      TOWN_BANK_PEER_ID,
      {
        sourceId: loan.loanId,
        channel: 'credit',
        occurredAt: loan.issuedAt,
        learnedAt: loan.issuedAt,
        ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
        summary,
      },
      { role: 'debtor', recordKind: 'bank-loan', fullSummary: summary },
    );
  }
}

type EmploymentKey = string;
const employmentKey = (enterpriseId: string, a: string, b: string) =>
  `${enterpriseId}\u0000${a}\u0000${b}`;

function isFirmOperating(status: string): boolean {
  return status === 'active' || status === 'insolvent';
}

function addEmploymentChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
  addTag: TagAdder,
): void {
  const now = state.world.clock.now;
  const covered = new Set<EmploymentKey>();

  for (const agreement of Object.values(state.agreements?.agreements ?? {})) {
    if (agreement.status !== 'accepted') continue;
    for (const [index, leg] of agreement.legs.entries()) {
      if (leg.kind !== 'employ') continue;
      if (leg.from !== viewerId && leg.to !== viewerId) continue;
      const peerId = leg.from === viewerId ? leg.to : leg.from;
      if (peerId === viewerId) continue;
      const peerName = displayNameOf(state, manifest, peerId);
      const firm = state.world.enterprises[leg.enterpriseId];
      const firmName = firm?.name ?? leg.enterpriseId;
      const operating = firm !== undefined && isFirmOperating(firm.status);
      const onRoster = firm?.employeeAgentIds.some((id) => String(id) === leg.to) === true;
      const occurredAt = agreement.decidedAt ?? agreement.proposedAt;
      const contractEnded = leg.until <= now;
      const active = operating && onRoster && !contractEnded;
      const endCandidates: number[] = [];
      if (firm?.closedAt !== undefined && firm.closedAt >= occurredAt)
        endCandidates.push(firm.closedAt);
      if (contractEnded && leg.until >= occurredAt) endCandidates.push(leg.until);
      const endAt = endCandidates.length === 0 ? undefined : Math.min(...endCandidates);
      const invalidatedAt = active ? undefined : endAt;
      const status = active ? '在职' : '已离职';
      const viewerEmployer = leg.from === viewerId;
      const summary = viewerEmployer
        ? `你在「${firmName}」雇佣${peerName}任${clip(leg.occupation, 30)}，日薪 ${yuanText(leg.dailyCents)}（${status}）`
        : `你在「${firmName}」为${peerName}工作，任${clip(leg.occupation, 30)}，日薪 ${yuanText(leg.dailyCents)}（${status}）`;
      const fullSummary = viewerEmployer
        ? `你在「${firmName}」雇佣${peerName}任${leg.occupation}，日薪 ${yuanText(leg.dailyCents)}（${status}）`
        : `你在「${firmName}」为${peerName}工作，任${leg.occupation}，日薪 ${yuanText(leg.dailyCents)}（${status}）`;
      addFact(
        peerId,
        {
          sourceId: `agreement:${agreement.id}:leg:${index}`,
          channel: 'employment',
          occurredAt,
          learnedAt: occurredAt,
          ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
          summary,
        },
        {
          role: viewerEmployer ? 'employer' : 'employee',
          recordKind: 'employment-contract',
          fullSummary,
          ...(viewerEmployer
            ? { permissionScope: { kind: 'enterprise', id: leg.enterpriseId } }
            : {}),
        },
      );
      covered.add(employmentKey(leg.enterpriseId, leg.from, leg.to));
      if (active) addTag(peerId, leg.from === viewerId ? '员工' : '雇主');
    }
  }

  for (const firm of Object.values(state.world.enterprises)) {
    const enterpriseId = firm.enterpriseId;
    const firmName = firm.name;
    const operating = isFirmOperating(firm.status);
    const ownerId = String(firm.ownerAgentId);
    const employeeIds = firm.employeeAgentIds.map(String);
    const endAt = operating || firm.closedAt === undefined ? undefined : firm.closedAt;
    const status = operating ? '在职' : '已离职';

    if (ownerId === viewerId) {
      for (const employeeId of employeeIds) {
        if (employeeId === viewerId) continue;
        const key = employmentKey(enterpriseId, ownerId, employeeId);
        if (covered.has(key)) continue;
        covered.add(key);
        const peerName = displayNameOf(state, manifest, employeeId);
        addFact(
          employeeId,
          {
            sourceId: `employment:${enterpriseId}:${ownerId}:${employeeId}`,
            channel: 'employment',
            occurredAt: firm.foundedAt,
            learnedAt: firm.foundedAt,
            ...(endAt === undefined ? {} : { invalidatedAt: endAt }),
            summary: `你在「${firmName}」雇佣${peerName}，任${clip(firm.occupationName, 30)}（${status}）`,
          },
          {
            role: 'employer',
            recordKind: 'employment-roster',
            fullSummary: `你在「${firmName}」雇佣${peerName}，任${firm.occupationName}（${status}）`,
            permissionScope: { kind: 'enterprise', id: enterpriseId },
          },
        );
        if (operating) addTag(employeeId, '员工');
      }
      continue;
    }

    if (!employeeIds.includes(viewerId)) continue;
    if (ownerId !== viewerId) {
      const key = employmentKey(enterpriseId, ownerId, viewerId);
      if (!covered.has(key)) {
        covered.add(key);
        const ownerName = displayNameOf(state, manifest, ownerId);
        addFact(
          ownerId,
          {
            sourceId: `employment:${enterpriseId}:${ownerId}:${viewerId}`,
            channel: 'employment',
            occurredAt: firm.foundedAt,
            learnedAt: firm.foundedAt,
            ...(endAt === undefined ? {} : { invalidatedAt: endAt }),
            summary: `你在「${firmName}」为${ownerName}工作，任${clip(firm.occupationName, 30)}（${status}）`,
          },
          {
            role: 'employee',
            recordKind: 'employment-roster',
            fullSummary: `你在「${firmName}」为${ownerName}工作，任${firm.occupationName}（${status}）`,
          },
        );
        if (operating) addTag(ownerId, '雇主');
      }
    }
    for (const employeeId of employeeIds) {
      if (employeeId === viewerId) continue;
      const a = viewerId < employeeId ? viewerId : employeeId;
      const b = viewerId < employeeId ? employeeId : viewerId;
      const key = employmentKey(enterpriseId, a, b);
      if (covered.has(key)) continue;
      covered.add(key);
      const peerName = displayNameOf(state, manifest, employeeId);
      addFact(
        employeeId,
        {
          sourceId: `employment:${enterpriseId}:${a}:${b}`,
          channel: 'employment',
          occurredAt: firm.foundedAt,
          learnedAt: firm.foundedAt,
          ...(endAt === undefined ? {} : { invalidatedAt: endAt }),
          summary: `你与${peerName}在「${firmName}」同为员工（${status}）`,
        },
        { role: 'colleague', recordKind: 'employment-roster' },
      );
      if (operating) addTag(employeeId, '同事');
    }
  }
}

const HOUSEHOLD_AGREEMENT_LABELS: Readonly<Record<string, string>> = {
  'cost-share': '分摊开销',
  care: '照护',
  'payment-limit': '支付限额',
};

function addHouseholdChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
  addTag: TagAdder,
): void {
  const households = state.households;
  if (households === undefined) return;

  for (const partnership of Object.values(households.partnerships)) {
    if (!partnership.memberIds.includes(viewerId)) continue;
    const peerId = partnership.memberIds.find((id) => id !== viewerId);
    if (peerId === undefined) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    const ended = partnership.status === 'ended';
    addFact(
      peerId,
      {
        sourceId: partnership.id,
        channel: 'household',
        occurredAt: partnership.since,
        learnedAt: partnership.since,
        ...(ended && partnership.endedAt !== undefined
          ? { invalidatedAt: partnership.endedAt }
          : {}),
        summary: ended ? `你与${peerName}登记为伴侣，关系已结束` : `你与${peerName}登记为伴侣`,
      },
      { role: 'member', recordKind: 'household-partnership' },
    );
    if (!ended) addTag(peerId, '伴侣');
  }

  for (const kin of Object.values(households.kin)) {
    if (!kin.memberIds.includes(viewerId)) continue;
    for (const peerId of kin.memberIds) {
      if (peerId === viewerId) continue;
      const peerName = displayNameOf(state, manifest, peerId);
      const ended = kin.status === 'ended';
      addFact(
        peerId,
        {
          sourceId: kin.id,
          channel: 'household',
          occurredAt: kin.registeredAt,
          learnedAt: kin.registeredAt,
          ...(ended && kin.endedAt !== undefined ? { invalidatedAt: kin.endedAt } : {}),
          summary: ended ? `你与${peerName}登记为亲属，关系已结束` : `你与${peerName}登记为亲属`,
        },
        { role: 'member', recordKind: 'household-kin' },
      );
      if (!ended) addTag(peerId, '亲戚');
    }
  }

  for (const agreement of Object.values(households.agreements)) {
    if (agreement.status === 'proposed' || !agreement.memberIds.includes(viewerId)) continue;
    const label = HOUSEHOLD_AGREEMENT_LABELS[agreement.kind] ?? agreement.kind;
    const endedAt =
      agreement.status !== 'ended'
        ? undefined
        : (households.partnerships[agreement.householdId]?.endedAt ??
          households.kin[agreement.householdId]?.endedAt);
    for (const peerId of agreement.memberIds) {
      if (peerId === viewerId) continue;
      const peerName = displayNameOf(state, manifest, peerId);
      addFact(
        peerId,
        {
          sourceId: agreement.id,
          channel: 'agreement',
          occurredAt: agreement.signedAt,
          learnedAt: agreement.signedAt,
          ...(endedAt === undefined ? {} : { invalidatedAt: endedAt }),
          summary: `你与${peerName}签订家庭${label}约定（状态：${
            agreement.status === 'active' ? '生效中' : '已结束'
          }）`,
        },
        { role: 'member', recordKind: 'household-agreement' },
      );
    }
  }
}

function addReviewChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  for (const review of Object.values(state.reviews?.reviews ?? {})) {
    const viewerIsAuthor = review.authorId === viewerId;
    const viewerIsSubject = review.subjectId === viewerId;
    if (!viewerIsAuthor && !viewerIsSubject) continue;
    const peerId = viewerIsAuthor ? review.subjectId : review.authorId;
    if (peerId === viewerId) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    addFact(
      peerId,
      {
        sourceId: review.id,
        channel: 'review',
        occurredAt: review.at,
        learnedAt: review.at,
        summary: viewerIsAuthor
          ? `你评价了${peerName}：${clip(review.text, 80)}`
          : `${peerName}评价了你：${clip(review.text, 80)}`,
      },
      {
        role: viewerIsAuthor ? 'author' : 'subject',
        recordKind: 'review',
        fullSummary: viewerIsAuthor
          ? `你评价了${peerName}：${review.text}`
          : `${peerName}评价了你：${review.text}`,
        originalText: review.text,
      },
    );
  }
  for (const review of Object.values(state.world.residentCommerce?.market?.reviews ?? {})) {
    const viewerIsReviewer = review.reviewerId === viewerId;
    const viewerIsSeller = partyIsViewer(state, viewerId, review.sellerId);
    if (!viewerIsReviewer && !viewerIsSeller) continue;
    const peerId = viewerIsReviewer
      ? residentPeerOf(state, manifest, viewerId, review.sellerId)
      : residentPeerOf(state, manifest, viewerId, review.reviewerId);
    if (peerId === undefined) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    const subject = review.kind === 'service' ? '服务' : '商品';
    addFact(
      peerId,
      {
        sourceId: review.id,
        channel: 'review',
        occurredAt: review.at,
        learnedAt: review.at,
        summary: viewerIsReviewer
          ? `你评价了${peerName}的${subject}：${clip(review.content, 80)}`
          : `${peerName}评价了你的${subject}：${clip(review.content, 80)}`,
      },
      {
        role: viewerIsReviewer ? 'author' : 'subject',
        recordKind: 'market-review',
        fullSummary: viewerIsReviewer
          ? `你评价了${peerName}的${subject}：${review.content}`
          : `${peerName}评价了你的${subject}：${review.content}`,
        originalText: review.content,
      },
    );
  }
}

function addMessageChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  for (const message of Object.values(state.information?.messages ?? {})) {
    if (message.senderId !== viewerId && message.recipientId !== viewerId) continue;
    const viewerIsSender = message.senderId === viewerId;
    const peerId = viewerIsSender ? message.recipientId : message.senderId;
    if (peerId === viewerId) continue;
    const peerName = displayNameOf(state, manifest, peerId);
    addFact(
      peerId,
      {
        sourceId: message.id,
        channel: viewerIsSender ? 'message-sent' : 'message-inbox',
        occurredAt: message.sentAt,
        learnedAt: message.sentAt,
        summary: viewerIsSender
          ? `你向${peerName}发送私信：${clip(message.content, 80)}`
          : `${peerName}向你发送私信：${clip(message.content, 80)}`,
      },
      {
        role: viewerIsSender ? 'sender' : 'recipient',
        recordKind: 'message',
        fullSummary: viewerIsSender
          ? `你向${peerName}发送私信：${message.content}`
          : `${peerName}向你发送私信：${message.content}`,
        originalText: message.content,
        ...(message.mandateId === undefined
          ? {}
          : { permissionScope: { kind: 'mandate', id: message.mandateId } }),
      },
    );
  }
}

function addInPersonChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  const statements = state.inPerson?.statements;
  if (statements === undefined) return;
  for (const statement of Object.values(statements)) {
    const isSpeaker = statement.speakerId === viewerId;
    const isRecipient = statement.recipientIds.includes(viewerId);
    const isOverhearer =
      !isSpeaker && !isRecipient && (statement.overheardBy ?? []).includes(viewerId);
    if (!isSpeaker && !isRecipient && !isOverhearer) continue;

    if (isSpeaker) {
      for (const recipientId of statement.recipientIds) {
        if (recipientId === viewerId) continue;
        const peerName = displayNameOf(state, manifest, recipientId);
        addFact(
          recipientId,
          {
            sourceId: statement.id,
            channel: 'inPerson',
            occurredAt: statement.at,
            learnedAt: statement.at,
            summary: statement.whisper
              ? `你当面对${peerName}低声说：${clip(statement.content, 80)}`
              : `你当面对${peerName}说：${clip(statement.content, 80)}`,
          },
          {
            role: 'speaker',
            recordKind: 'in-person-statement',
            fullSummary: statement.whisper
              ? `你当面对${peerName}低声说：${statement.content}`
              : `你当面对${peerName}说：${statement.content}`,
            originalText: statement.content,
          },
        );
      }
      continue;
    }

    if (isRecipient) {
      const speakerId = statement.speakerId;
      if (speakerId === viewerId) continue;
      const speakerName = displayNameOf(state, manifest, speakerId);
      addFact(
        speakerId,
        {
          sourceId: statement.id,
          channel: 'inPerson',
          occurredAt: statement.at,
          learnedAt: statement.at,
          summary: statement.whisper
            ? `${speakerName}对你低声说：${clip(statement.content, 80)}`
            : `${speakerName}当面对你说：${clip(statement.content, 80)}`,
        },
        {
          role: 'addressee',
          recordKind: 'in-person-statement',
          fullSummary: statement.whisper
            ? `${speakerName}对你低声说：${statement.content}`
            : `${speakerName}当面对你说：${statement.content}`,
          originalText: statement.content,
        },
      );
      continue;
    }

    // Bystander: a whisper's text is never exposed; a spoken statement was actually heard.
    const speakerId = statement.speakerId;
    if (speakerId === viewerId) continue;
    const speakerName = displayNameOf(state, manifest, speakerId);
    const summary = statement.whisper
      ? `你看见${speakerName}低声说话，没有听见内容`
      : `你听见${speakerName}当众说：${clip(statement.content, 80)}`;
    addFact(
      speakerId,
      {
        sourceId: statement.id,
        channel: 'inPerson',
        occurredAt: statement.at,
        learnedAt: statement.at,
        summary,
      },
      {
        role: 'bystander',
        recordKind: 'in-person-statement',
        fullSummary: statement.whisper
          ? `你看见${speakerName}低声说话，没有听见内容`
          : `你听见${speakerName}当众说：${statement.content}`,
        // A whisper's bystander learned only that it was said; the text is never attached.
        ...(statement.whisper ? {} : { originalText: statement.content }),
      },
    );
  }
}

function addEncounterChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  const sightings = state.w2b?.families['encounters']?.['sightings'];
  if (!isRecord(sightings)) return;
  const own = sightings[viewerId];
  if (!isRecord(own)) return;
  for (const [otherId, raw] of Object.entries(own)) {
    if (otherId === viewerId || !isRecord(raw)) continue;
    const metCount = typeof raw['metCount'] === 'number' ? raw['metCount'] : 0;
    const lastSeenAt = typeof raw['lastSeenAt'] === 'number' ? raw['lastSeenAt'] : 0;
    const lastPlaceId = typeof raw['lastPlaceId'] === 'string' ? raw['lastPlaceId'] : undefined;
    const placeName =
      lastPlaceId === undefined
        ? ''
        : `，最近在${state.world.locations[lastPlaceId]?.name ?? lastPlaceId}`;
    addFact(
      otherId,
      {
        sourceId: `encounter:${viewerId}:${otherId}`,
        channel: 'encounterRecall',
        occurredAt: lastSeenAt,
        learnedAt: lastSeenAt,
        summary: `你与${displayNameOf(state, manifest, otherId)}同地偶遇记录：共 ${metCount} 次${placeName}`,
      },
      { role: 'observer', recordKind: 'encounter' },
    );
  }
}

function addFollowChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  const follow = state.followEdges;
  if (follow === undefined) return;
  // The follow state stores edges without an edge timestamp (cursors are read boundaries, not
  // follow times), so the fact keeps the epoch as its honest time rather than inventing one.
  for (const [subjectId, followers] of Object.entries(follow.followers)) {
    if (subjectId === viewerId) {
      for (const followerId of followers) {
        if (followerId === viewerId) continue;
        addFact(
          followerId,
          {
            sourceId: `follow:${followerId}:${subjectId}`,
            channel: 'follow',
            occurredAt: 0,
            learnedAt: 0,
            summary: `${displayNameOf(state, manifest, followerId)}关注了你`,
          },
          { role: 'subject', recordKind: 'follow' },
        );
      }
      continue;
    }
    if (!followers.includes(viewerId)) continue;
    addFact(
      subjectId,
      {
        sourceId: `follow:${viewerId}:${subjectId}`,
        channel: 'follow',
        occurredAt: 0,
        learnedAt: 0,
        summary: `你关注了${displayNameOf(state, manifest, subjectId)}`,
      },
      { role: 'follower', recordKind: 'follow' },
    );
  }
}

function addContactChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
  addTag: TagAdder,
): void {
  const entries = state.w2b?.families['contacts']?.['entries'];
  if (!isRecord(entries)) return;
  for (const entry of Object.values(entries) as ContactEntry[]) {
    if (!isRecord(entry) || entry.ownerId !== viewerId) continue;
    const peerId = entry.contactId;
    if (peerId === viewerId || typeof peerId !== 'string') continue;
    const peerName = displayNameOf(state, manifest, peerId);
    addFact(
      peerId,
      {
        sourceId: `contact:${viewerId}:${peerId}`,
        channel: 'contact-book',
        occurredAt: entry.addedAt,
        learnedAt: entry.addedAt,
        summary: `你将${peerName}加入通讯录（来源：${entry.source}）`,
      },
      { role: 'owner', recordKind: 'contact' },
    );
    addTag(peerId, '通讯录');
  }
}

const INVITATION_STATUS_LABELS: Readonly<Record<string, string>> = {
  pending: '待答复',
  attending: '答应赴宴',
  declined: '婉拒',
};

function addActivityChannel(
  state: OpenSocietyState,
  viewerId: string,
  manifest: OpenSocietyManifest,
  addFact: FactAdder,
): void {
  const activity = state.activity;
  if (activity === undefined) return;

  const invitedActivityIds = new Set<string>();
  for (const invitation of Object.values(activity.invitations)) {
    const viewerIsHost = invitation.hostId === viewerId;
    const viewerIsGuest = invitation.guestId === viewerId;
    if (!viewerIsHost && !viewerIsGuest) continue;
    const item = activity.activities[invitation.activityId];
    if (item === undefined) continue;
    const rawPeerId = viewerIsHost ? invitation.guestId : invitation.hostId;
    const peerId = residentPeerOf(state, manifest, viewerId, rawPeerId);
    if (peerId === undefined) continue;
    invitedActivityIds.add(item.id);
    const peerName = displayNameOf(state, manifest, peerId);
    const kind = activityKindLabel(item.kind);
    const title =
      item.title === undefined || item.title.trim() === '' ? '' : `「${clip(item.title, 30)}」`;
    const invalidatedAt =
      item.status === 'cancelled'
        ? item.cancelledAt
        : item.status === 'held'
          ? item.endAt
          : undefined;
    const status =
      item.status === 'cancelled'
        ? '活动已取消'
        : item.status === 'held'
          ? `${INVITATION_STATUS_LABELS[invitation.status] ?? invitation.status}，活动已举办`
          : (INVITATION_STATUS_LABELS[invitation.status] ?? invitation.status);
    const fullTitle =
      item.title === undefined || item.title.trim() === '' ? '' : `「${item.title}」`;
    addFact(
      peerId,
      {
        sourceId: invitation.id,
        channel: 'activity-v1',
        occurredAt: invitation.invitedAt,
        learnedAt: invitation.invitedAt,
        ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
        summary: viewerIsHost
          ? `你邀请${peerName}参加${kind}${title}（状态：${status}）`
          : `${peerName}邀请你参加${kind}${title}（状态：${status}）`,
      },
      {
        role: viewerIsHost ? 'host' : 'guest',
        recordKind: 'activity-invitation',
        fullSummary: viewerIsHost
          ? `你邀请${peerName}参加${kind}${fullTitle}（状态：${status}）`
          : `${peerName}邀请你参加${kind}${fullTitle}（状态：${status}）`,
        ...(item.title === undefined || item.title.trim() === ''
          ? {}
          : { originalText: item.title }),
      },
    );
  }

  for (const item of Object.values(activity.activities)) {
    if (item.visibility !== 'public') continue;
    if (item.hostId === viewerId) continue;
    if (invitedActivityIds.has(item.id)) continue;
    const peerId = residentPeerOf(state, manifest, viewerId, item.hostId);
    if (peerId === undefined) continue;
    const hostName = displayNameOf(state, manifest, peerId);
    const kind = activityKindLabel(item.kind);
    const title =
      item.title === undefined || item.title.trim() === '' ? '' : `「${clip(item.title, 30)}」`;
    const status =
      item.status === 'held' ? '已举办' : item.status === 'cancelled' ? '已取消' : '已预告';
    const occurredAt = item.heldAt ?? item.createdAt;
    const invalidatedAt =
      item.status === 'cancelled'
        ? item.cancelledAt
        : item.status === 'held'
          ? item.endAt
          : undefined;
    const fullTitle =
      item.title === undefined || item.title.trim() === '' ? '' : `「${item.title}」`;
    addFact(
      peerId,
      {
        sourceId: item.id,
        channel: 'activity-v1',
        occurredAt,
        learnedAt: item.createdAt,
        ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
        summary: `${hostName}的公开${kind}活动${title}（状态：${status}）`,
      },
      {
        role: 'observer',
        recordKind: 'activity',
        fullSummary: `${hostName}的公开${kind}活动${fullTitle}（状态：${status}）`,
        ...(item.title === undefined || item.title.trim() === ''
          ? {}
          : { originalText: item.title }),
      },
    );
  }
}

type PeerFactCollection = {
  readonly factsByPeer: Map<string, Map<string, CollectedPeerFact>>;
  readonly tagsByPeer: Map<string, Set<string>>;
};

function collectPeerFactState(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
): PeerFactCollection {
  const factsByPeer = new Map<string, Map<string, CollectedPeerFact>>();
  const tagsByPeer = new Map<string, Set<string>>();

  const addFact: FactAdder = (peerId, fact, meta) => {
    if (typeof peerId !== 'string' || peerId.length === 0 || peerId === viewerId) return;
    const key = `${fact.channel}\u0000${fact.sourceId}`;
    let facts = factsByPeer.get(peerId);
    if (facts === undefined) {
      facts = new Map();
      factsByPeer.set(peerId, facts);
    }
    if (facts.has(key)) return;
    facts.set(key, {
      peerId,
      fact,
      role: meta.role,
      recordKind: meta.recordKind ?? DEFAULT_RECORD_KIND[fact.channel],
      fullSummary: meta.fullSummary ?? fact.summary,
      ...(meta.originalText === undefined ? {} : { originalText: meta.originalText }),
      ...(meta.permissionScope === undefined ? {} : { permissionScope: meta.permissionScope }),
    });
  };
  const addTag: TagAdder = (peerId, tag) => {
    if (peerId === viewerId) return;
    let tags = tagsByPeer.get(peerId);
    if (tags === undefined) {
      tags = new Set();
      tagsByPeer.set(peerId, tags);
    }
    tags.add(tag);
  };

  addLedgerChannel(state, viewerId, manifest, addFact);
  addOrderChannel(state, viewerId, manifest, addFact);
  addBankLoanChannel(state, viewerId, addFact);
  addAgreementChannel(state, viewerId, manifest, addFact);
  addEmploymentChannel(state, viewerId, manifest, addFact, addTag);
  addHouseholdChannel(state, viewerId, manifest, addFact, addTag);
  addReviewChannel(state, viewerId, manifest, addFact);
  addMessageChannel(state, viewerId, manifest, addFact);
  addInPersonChannel(state, viewerId, manifest, addFact);
  addEncounterChannel(state, viewerId, manifest, addFact);
  addFollowChannel(state, viewerId, manifest, addFact);
  addContactChannel(state, viewerId, manifest, addFact, addTag);
  addActivityChannel(state, viewerId, manifest, addFact);

  return { factsByPeer, tagsByPeer };
}

const comparePeerFact = (a: PeerFact, b: PeerFact): number =>
  a.occurredAt - b.occurredAt ||
  a.sourceId.localeCompare(b.sourceId, 'en') ||
  a.channel.localeCompare(b.channel, 'en');

/**
 * The complete authorised peer facts for one viewer, before any presentation truncation. Sorted
 * by peerId, then occurredAt/sourceId/channel. Deterministic and read-only.
 */
export function collectPeerFacts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
): readonly CollectedPeerFact[] {
  const { factsByPeer } = collectPeerFactState(state, manifest, viewerId);
  const collected: CollectedPeerFact[] = [];
  for (const [peerId, factMap] of factsByPeer) {
    const sorted = [...factMap.values()].sort((a, b) => comparePeerFact(a.fact, b.fact));
    collected.push(...sorted.map((entry) => ({ ...entry, peerId })));
  }
  collected.sort(
    (a, b) => a.peerId.localeCompare(b.peerId, 'en') || comparePeerFact(a.fact, b.fact),
  );
  return collected;
}

/**
 * Build the viewer's peer fact ledger from committed state only. Deterministic: same state and
 * manifest always yield byte-identical facts, sorted by peerId then occurredAt/sourceId/channel.
 * Without `limitPerPeer` every authorised fact is returned; an explicit `limitPerPeer` is a
 * presentation choice applied after generation and never affects the underlying history.
 */
export function buildPeerFactLedger(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  options: PeerFactLedgerOptions = {},
): PeerFactLedger {
  const { factsByPeer, tagsByPeer } = collectPeerFactState(state, manifest, viewerId);
  const limitRaw = options.limitPerPeer;
  const limit =
    limitRaw === undefined || !Number.isFinite(limitRaw)
      ? undefined
      : Math.max(0, Math.floor(limitRaw));
  const peerFilter = options.peerIds === undefined ? undefined : new Set(options.peerIds);
  const viewerHomeRaw = state.world.agents[viewerId]?.residenceLocationId;
  const viewerHome =
    typeof viewerHomeRaw === 'string' && viewerHomeRaw.length > 0 ? viewerHomeRaw : null;

  const peers: PeerFactSummary[] = [];
  for (const [peerId, factMap] of factsByPeer) {
    if (peerFilter !== undefined && !peerFilter.has(peerId)) continue;
    const allFacts = [...factMap.values()].map((entry) => entry.fact).sort(comparePeerFact);
    const facts =
      limit === undefined
        ? allFacts
        : limit === 0
          ? []
          : allFacts.slice(Math.max(0, allFacts.length - limit));
    const tags = new Set(tagsByPeer.get(peerId) ?? []);
    const peerHomeRaw = state.world.agents[peerId]?.residenceLocationId;
    const peerHome = typeof peerHomeRaw === 'string' && peerHomeRaw.length > 0 ? peerHomeRaw : null;
    if (viewerHome !== null && peerHome !== null && viewerHome === peerHome) tags.add('同户');
    const relationTags = TAG_ORDER.filter((tag) => tags.has(tag));
    const lastInteractionAt = allFacts.reduce(
      (latest, fact) => Math.max(latest, fact.occurredAt),
      allFacts[0]?.occurredAt ?? 0,
    );
    peers.push({
      peerId,
      peerName: displayNameOf(state, manifest, peerId),
      relationTags,
      lastInteractionAt,
      interactionCount: allFacts.length,
      facts,
    });
  }
  peers.sort((a, b) => a.peerId.localeCompare(b.peerId, 'en'));
  return { viewerId, peers };
}
