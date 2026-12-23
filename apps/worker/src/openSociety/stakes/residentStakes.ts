import { yuanForDisplay } from '@aivilization/economy';
import { formatTownClock } from '@aivilization/society';
import {
  firmRecipeUnitsInStock,
  isSiteCrew,
  parseEnterprisePartyId,
  readDemandCallProjection,
  sitesOfFirm,
  utilityNetworkLedgerOf,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { effectiveDemandCallStatus } from '@aivilization/commerce';
import { demandCallBriefLine } from '../demandCalls/brief';
import { publicPostDecision, recruitmentCycleNow } from '../publicPostDecision';
import type { OpenAgentStakesFeedPolicy } from '@aivilization/agent-runtime';
import { countyV3FamilyOpeningOfDefinition } from '../countyG2Founding';
type PublicSpeechItem = {
  readonly kind: 'post' | 'review' | 'reply';
  readonly id: string;
  readonly authorId: string;
  readonly at: number;
  readonly text: string;
  readonly summary: string;
  readonly documentSpaceId?: string;
  readonly documentPath?: string;
};

const firstSpeechLine = (text: string): string => (text.split(/\r?\n/u, 1)[0] ?? '').slice(0, 240);

function allPublicSpeech(state: OpenSocietyState): readonly PublicSpeechItem[] {
  const found = new Map<string, PublicSpeechItem>();
  const add = (item: PublicSpeechItem) => found.set(`${item.kind}|${item.id}`, item);
  for (const document of Object.values(state.information.documents)) {
    if (document.deleted) continue;
    const space = state.information.spaces[document.spaceId];
    if (space === undefined || space.visibility !== 'public') continue;
    add({
      kind: 'post',
      id: document.id,
      authorId: document.authorId,
      at: document.createdAt,
      text: document.content,
      summary: document.title ?? firstSpeechLine(document.content),
      documentSpaceId: document.spaceId,
      documentPath: document.path,
    });
  }
  for (const review of Object.values(state.reviews?.reviews ?? {}))
    add({
      kind: 'review',
      id: review.id,
      authorId: review.authorId,
      at: review.at,
      text: review.text,
      summary: firstSpeechLine(review.text),
    });
  for (const reply of Object.values(state.reviews?.replies ?? {}))
    add({
      kind: 'reply',
      id: `reply:${reply.reviewId}`,
      authorId: reply.authorId,
      at: reply.at,
      text: reply.text,
      summary: firstSpeechLine(reply.text),
    });
  for (const review of Object.values(state.world.residentCommerce?.market?.reviews ?? {})) {
    add({
      kind: 'review',
      id: review.id,
      authorId: review.reviewerId,
      at: review.at,
      text: review.content,
      summary: firstSpeechLine(review.content),
    });
    if (review.reply)
      add({
        kind: 'reply',
        id: `${review.id}:reply`,
        authorId: review.sellerId,
        at: review.reply.at,
        text: review.reply.content,
        summary: firstSpeechLine(review.reply.content),
      });
  }
  return [...found.values()].sort(
    (a, b) => b.at - a.at || a.kind.localeCompare(b.kind, 'en') || a.id.localeCompare(b.id, 'en'),
  );
}
import { householdContext } from '../household/householdContext';
import { householdResolver, myPetitions, openPetitionGroups } from '../gen2/petitions';
import {
  ballotOpen,
  factsLine,
  householdVoting,
  officialFacts,
  proposalProgress,
  voiceTerms,
} from '../gen2/townVoice';
import { townNumbers, yuanText as numberYuan } from '../gen2/townNumbers';
import { formatTownStatsBriefLine } from '../gen2/townStats';
import { PUBLIC_CREDITOR } from '../housing/publicRent';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

/**
 * stakes-feed-v1 (owner-approved 2026-12-12; architecture §5, audit C §3 C1/C3): a resident's
 * stakes as the town's committed facts show them, and the public facts about the parties of those
 * stakes since their last wake.
 *
 * A party is chosen by an objective relation only, never a score: the other side of an open
 * payment request, order or deposit; my employer and the people I employ; another seller of a good
 * I sell; a rival candidate for a seat I stand for or an applicant for the same public job in the
 * same cycle; the other side of a court case; my household. The ledger lists those relations; the
 * feed lists what those parties did in public (posts, reviews and replies, archive lines naming
 * them, their offers of the goods I sell, cases filed with them) since my last wake, newest first,
 * capped, with the real total. Read side only: nothing here is written back to the world, and the
 * observer's analyses never enter it.
 */
export const STAKES_VERSION = 'stake-relations-v1';

type Relation =
  | 'owes-me'
  | 'i-owe'
  | 'order'
  | 'deposit'
  | 'employer'
  | 'employee'
  | 'firm-stock'
  | 'same-good-seller'
  | 'election-rival'
  | 'governance-vote'
  | 'job-rival'
  | 'court'
  | 'petition'
  | 'town-duty'
  | 'household'
  | 'renqing'
  | 'connection';
export type StakeLine = {
  readonly relation: Relation;
  readonly at?: number;
  readonly text: string;
};
export type ResidentStakes = {
  readonly version: typeof STAKES_VERSION;
  /** Ledger lines, in a fixed order of relation, each by time then record ID. */
  readonly lines: readonly StakeLine[];
  readonly totalLines: number;
  /** Every stake party, by ID (the feed's selection). */
  readonly parties: readonly string[];
};
export type StakesFeedItem = {
  readonly at: number;
  readonly kind: 'speech' | 'archive' | 'offer' | 'court-case' | 'demand-call';
  readonly partyId: string;
  readonly text: string;
  readonly id: string;
};
export type StakesFeed = {
  readonly version: 'stakes-feed-v1';
  readonly since: number;
  readonly items: readonly StakesFeedItem[];
  readonly total: number;
};

const OPEN_ORDER = new Set(['completed', 'cancelled', 'refunded', 'settled']);
/** World money (cents) as yuan in a line a resident reads. */
const amount = (cents: number) => String(Number(yuanForDisplay(cents).toFixed(2)));

/** My stakes: the ledger lines and the party set, from committed state only. */
/** The town calendar's day length (24 simulated hours without a calendar). */
const calendarDayMs = (manifest: OpenSocietyManifest): number => {
  const calendar = manifest.worldPolicies.calendar as { readonly dayLengthMs?: number } | undefined;
  return calendar?.dayLengthMs ?? 86_400_000;
};

const listingCall = (firmId: string, good: string) =>
  `market_sell(action="list", commodity="${good}", quantity=1, unit_price_yuan=<单价>, as_enterprise_id="${firmId}")`;

export function residentStakes(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  policy: OpenAgentStakesFeedPolicy,
  policies?: Pick<WorldCommandPolicies, 'firmRecipes' | 'useSpace'>,
): ResidentStakes {
  const name = (id: string) => {
    const display = residentIdentity(state, manifest, id)?.displayName;
    return display === undefined || display === id ? id : `${display}（${id}）`;
  };
  const lines: StakeLine[] = [];
  const parties = new Set<string>();
  const party = (id: string | undefined) => {
    if (id !== undefined && id !== actorId) parties.add(id);
  };
  const commerce = state.world.residentCommerce;
  if (commerce !== undefined) {
    for (const request of Object.values(commerce.requests).sort(byAtThenId)) {
      if (request.closed) continue;
      if (request.payers.includes(actorId) && !request.paidBy.includes(actorId)) {
        party(request.requesterId);
        lines.push({
          relation: 'i-owe',
          at: request.at,
          text: `你欠 ${name(request.requesterId)} ${amount(request.amountEach)} 元：${request.description}（收款请求 ${request.id}）`,
        });
      } else if (request.requesterId === actorId) {
        const unpaid = request.payers.filter((id) => !request.paidBy.includes(id));
        unpaid.forEach(party);
        if (unpaid.length > 0)
          lines.push({
            relation: 'owes-me',
            at: request.at,
            text: `${unpaid.map(name).join('、')} 各欠你 ${amount(request.amountEach)} 元：${request.description}（收款请求 ${request.id}）`,
          });
      }
    }
    for (const order of Object.values(commerce.orders).sort(byAtThenId)) {
      if (OPEN_ORDER.has(order.status)) continue;
      const buyer = order.buyerId === actorId;
      if (!buyer && order.sellerId !== actorId) continue;
      const other = buyer ? order.sellerId : order.buyerId;
      party(other);
      lines.push({
        relation: 'order',
        at: order.at,
        text: `你${buyer ? '向' : '卖给'} ${name(other)}${buyer ? '买' : ''} ${order.commodity} ×${order.quantity}，共 ${amount(order.total)} 元，状态 ${order.status}（订单 ${order.id}）`,
      });
    }
    for (const deposit of Object.values(commerce.deposits).sort(byAtThenId)) {
      if (deposit.status !== 'held') continue;
      if (deposit.payerId !== actorId && deposit.beneficiaryId !== actorId) continue;
      const mine = deposit.payerId === actorId;
      const other = mine ? deposit.beneficiaryId : deposit.payerId;
      party(other);
      lines.push({
        relation: 'deposit',
        at: deposit.at,
        text: `${mine ? `你押在 ${name(other)} 处` : `${name(other)} 押在你处`} ${amount(deposit.held)} 元：${deposit.purpose}（押金 ${deposit.id}）`,
      });
    }
  }
  for (const enterprise of Object.values(state.world.enterprises).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  )) {
    if (enterprise.status === 'closed') continue;
    const employees: readonly string[] = enterprise.employeeAgentIds;
    if (employees.includes(actorId) && enterprise.ownerAgentId !== actorId) {
      party(enterprise.ownerAgentId);
      lines.push({
        relation: 'employer',
        text: `你受雇于 ${enterprise.name}，东家 ${name(enterprise.ownerAgentId)}`,
      });
    }
    if (enterprise.ownerAgentId === actorId) {
      // Surface objective raw-material stockouts / low stock and sold-out counters BEFORE the
      // employee list and same-good rivals so dossier trimming never hides them (live-run-12:
      // 96.1% of boss stakes blocks were truncated behind agreements & rival lists).
      const recipes = policies?.firmRecipes ?? [];
      const recipe =
        recipes.find(
          (r) => r.id === enterprise.productionRecipeId && r.industryTag === enterprise.industryTag,
        ) ?? recipes.find((r) => r.industryTag === enterprise.industryTag);
      if (recipe !== undefined) {
        const units = firmRecipeUnitsInStock(recipe, enterprise.inventory, policies?.useSpace);
        const outputs = Object.keys(recipe.outputs).join('、');
        if (units === 0) {
          const missing = Object.entries(recipe.inputs)
            .filter(([good, need]) => need > 0 && (enterprise.inventory[good] ?? 0) < need)
            .map(([good]) => good);
          if (missing.length > 0)
            lines.push({
              relation: 'firm-stock',
              text: `店里缺料：你的 ${enterprise.name} 做 ${outputs} 缺料停产（缺：${missing.join('、')}；店里现金 ${amount(enterprise.balance)} 元，外地或市集可以店名义进货，进不进由你定）`,
            });
        } else if (units < 5) {
          const low = Object.entries(recipe.inputs)
            .filter(([good, need]) => need > 0 && (enterprise.inventory[good] ?? 0) < need * 5)
            .map(([good]) => good);
          lines.push({
            relation: 'firm-stock',
            text: `店里料紧：你的 ${enterprise.name} 做 ${outputs} 的料只够做 ${units} 份（偏少：${low.join('、')}；店里现金 ${amount(enterprise.balance)} 元）`,
          });
        }
      }
      if (commerce !== undefined) {
        const firmCounters = Object.values(commerce.offers).filter(
          (offer) =>
            offer.active &&
            offer.counter === true &&
            ((offer.sellerAccount?.kind === 'enterprise' &&
              offer.sellerAccount.id === enterprise.enterpriseId) ||
              (offer.sellerId === actorId && offer.placeId === enterprise.placeId)),
        );
        const soldOutGoods = [
          ...new Set(
            firmCounters.filter((offer) => (offer.shelf ?? 0) <= 0).map((offer) => offer.commodity),
          ),
        ].sort((a, b) => a.localeCompare(b, 'zh'));
        const soldOutWithBackroom = soldOutGoods.filter(
          (good) => (enterprise.inventory[good] ?? 0) >= 1,
        );
        const soldOutEmpty = soldOutGoods.filter((good) => (enterprise.inventory[good] ?? 0) < 1);
        if (soldOutWithBackroom.length > 0) {
          const detail = soldOutWithBackroom
            .map((good) => `${good}（库房 ${Math.floor(enterprise.inventory[good] ?? 0)}）`)
            .join('、');
          lines.push({
            relation: 'firm-stock',
            text: `柜台售空：你的 ${enterprise.name} 柜台已卖空 ${detail}（可用 set_shop_policy 设零售价与 target_shelf 自动上架库存，或 ${listingCall(enterprise.enterpriseId, soldOutWithBackroom[0]!)} 上架，补不补由你定）`,
          });
        }
        if (soldOutEmpty.length > 0)
          lines.push({
            relation: 'firm-stock',
            text: `柜台售空：你的 ${enterprise.name} 柜台已卖空 ${soldOutEmpty.join('、')}（库房也没货了，进不进货由你定）`,
          });
        // Retail / non-recipe firms: surface when nothing is on sale at all so a sold-out shop
        // owner knows whether to shelve backroom stock or procure from market/port.
        // A crew that is there to put up a building has nothing to sell.
        const isCrew = sitesOfFirm(state.world, enterprise.enterpriseId).some((site) =>
          isSiteCrew(enterprise, site),
        );
        if (
          recipe === undefined &&
          !isCrew &&
          !firmCounters.some((offer) => (offer.shelf ?? 0) > 0)
        ) {
          const onHand = Object.keys(enterprise.inventory)
            .filter((good) => enterprise.inventory[good]! >= 1)
            .sort((a, b) => a.localeCompare(b, 'zh'))
            .slice(0, 4);
          const backroom = onHand.map(
            (good) => `${good} ${Math.floor(enterprise.inventory[good]!)}`,
          );
          lines.push({
            relation: 'firm-stock',
            text:
              backroom.length > 0
                ? `店铺未上架：你的 ${enterprise.name} 柜台眼下没有在卖的货（库房有 ${backroom.join('、')}，可用 set_shop_policy 设零售价与 target_shelf 自动上架库存，或 ${listingCall(enterprise.enterpriseId, onHand[0]!)} 上架，上不上由你定）`
                : `店里无货：你的 ${enterprise.name} 库房和柜台都空了（店里现金 ${amount(enterprise.balance)} 元，进不进货由你定）`,
          });
        }
      }
      const staff = employees.filter((id) => id !== actorId);
      staff.forEach(party);
      if (staff.length > 0)
        lines.push({
          relation: 'employee',
          text: `你的 ${enterprise.name} 雇着：${staff.map(name).join('、')}`,
        });
    }
  }
  if (commerce !== undefined) {
    const mine = new Set(
      Object.values(commerce.offers)
        .filter((offer) => offer.active && offer.sellerId === actorId)
        .map((offer) => offer.commodity),
    );
    for (const commodity of [...mine].sort()) {
      const rivals = [
        ...new Set(
          Object.values(commerce.offers)
            .filter(
              (offer) =>
                offer.active && offer.commodity === commodity && offer.sellerId !== actorId,
            )
            .map((offer) => offer.sellerId),
        ),
      ].sort();
      rivals.forEach(party);
      if (rivals.length > 0)
        lines.push({
          relation: 'same-good-seller',
          text: `和你同卖 ${commodity} 的：${rivals.map(name).join('、')}`,
        });
    }
  }
  const governance = state.world.publicGovernance?.authority;
  const now = state.world.clock.now;
  const dayMs = calendarDayMs(manifest);
  const clockAt = (at: number) => formatTownClock(at, dayMs).label;
  // Open governance proposals touching the resident's money, office, tax or town rules (live-run-10:
  // governance.vote went completely unused because voters never saw active proposals in stakes).
  // town-voice-v1: a household is asked to vote only inside a term's last stretch, or once a
  // petition has its share of households; the line carries the facts the voter judges by.
  const townVoice = manifest.townDefinition?.gen2?.governance !== undefined;
  const ballotHolder = townVoice ? householdVoting(state, manifest).voterOf(actorId) : actorId;
  const voiceHome = householdResolver(manifest);
  const recordOf = (officeId: string, holderId: string | undefined, since: number) =>
    holderId === undefined
      ? ''
      : `（${name(holderId)}的记录：${factsLine(officeId, officialFacts(state, { residentId: holderId, since }, voiceHome), numberYuan)}）`;
  for (const proposal of Object.values(governance?.proposals ?? {}).sort(
    (a, b) => a.closesAt - b.closesAt || a.id.localeCompare(b.id, 'en'),
  )) {
    if (proposal.status !== 'voting' || proposal.closesAt <= now) continue;
    if (ballotHolder === undefined || proposal.votes[ballotHolder] !== undefined) continue;
    if (townVoice && !proposalProgress(state, manifest, proposal).ballotOpen) continue;
    const action = proposal.action;
    if (townVoice) {
      const target =
        action.kind === 'remove-officer'
          ? governance?.offices?.seats[action.officeId]?.holder
          : undefined;
      if (action.kind === 'remove-officer') party(action.holderId);
      lines.push({
        relation: 'governance-vote',
        at: proposal.closesAt,
        text: `全镇表决：「${proposal.text}」${action.kind === 'remove-officer' ? recordOf(action.officeId, target?.residentId, target?.since ?? 0) : ''}（联名的户数已够，请每户投一票，${clockAt(proposal.closesAt)} 截止；用 civic_governance(action="vote_bill", bill_id="${proposal.id}", choice="yes|no") 投，投什么由你家定）`,
      });
      continue;
    }
    const why =
      action.kind === 'pay' &&
      action.recipient.kind === 'resident' &&
      action.recipient.id === actorId
        ? '直接涉及付给你款项'
        : action.kind === 'pay'
          ? '涉及动用镇财政款项'
          : action.kind === 'remove-officer' && action.holderId === actorId
            ? '涉及罢免你的公职'
            : action.kind === 'remove-officer'
              ? '涉及镇上公职罢免'
              : action.kind === 'set-tax'
                ? '涉及全镇税率'
                : action.kind === 'set-budget' ||
                    action.kind === 'set-services' ||
                    action.kind === 'set-relief' ||
                    action.kind === 'set-subsidy'
                  ? '涉及镇财政支出与公共服务'
                  : '涉及镇上公共规则';
    if (action.kind === 'remove-officer') party(action.holderId);
    if (action.kind === 'pay' && action.recipient.kind === 'resident') party(action.recipient.id);
    party(proposal.authorId);
    lines.push({
      relation: 'governance-vote',
      at: proposal.closesAt,
      text: `提案投票：「${proposal.text}」（${why}；已投 ${Object.keys(proposal.votes).length} 票，${clockAt(proposal.closesAt)} 截止；想投就 civic_governance(action="vote_bill", bill_id="${proposal.id}", choice="yes|no")，投不投由你定）`,
    });
  }
  const offices = governance?.offices;
  const officeTitle = (officeId: string) =>
    offices?.offices.find((o) => o.id === officeId)?.title ?? officeId;
  for (const seat of Object.values(offices?.seats ?? {}).sort((a, b) =>
    a.officeId.localeCompare(b.officeId, 'en'),
  )) {
    const candidateIds = Object.keys(seat.candidates).sort();
    if (townVoice) {
      if (!ballotOpen(seat, now, voiceTerms(manifest).ballotWindowMs)) continue;
      candidateIds.forEach(party);
      if (Object.hasOwn(seat.candidates, actorId))
        lines.push({
          relation: 'election-rival',
          at: seat.electionClosesAt,
          text: `你在竞选 ${officeTitle(seat.officeId)}（${clockAt(seat.electionClosesAt)} 全镇各户投票）；对手：${
            candidateIds
              .filter((id) => id !== actorId)
              .map(name)
              .join('、') || '暂无'
          }`,
        });
      else if (ballotHolder !== undefined && seat.ballots[ballotHolder] === undefined)
        lines.push({
          relation: 'governance-vote',
          at: seat.electionClosesAt,
          text: `换届投票：${officeTitle(seat.officeId)} 任期将满（${clockAt(seat.electionClosesAt)} 截止，每户一票）。候选人：${candidateIds
            .map((id) => {
              const sitting = seat.holder?.residentId === id ? seat.holder : undefined;
              return `${name(id)}（${id}）「${seat.candidates[id]!.statement}」${sitting === undefined ? '' : recordOf(seat.officeId, id, sitting.since)}`;
            })
            .join(
              '；',
            )}；用 civic_governance(action="vote_election", office="${seat.officeId}", candidate_id="<候选人ID>") 投，投谁由你家定`,
        });
      continue;
    }
    if (Object.hasOwn(seat.candidates, actorId)) {
      const rivals = candidateIds.filter((id) => id !== actorId);
      rivals.forEach(party);
      lines.push({
        relation: 'election-rival',
        at: seat.electionClosesAt,
        text: `你在竞选 ${officeTitle(seat.officeId)}，${rivals.length === 0 ? '暂无对手' : `对手：${rivals.map(name).join('、')}`}；${clockAt(seat.electionClosesAt)} 截止`,
      });
    } else if (
      seat.electionClosesAt > now &&
      candidateIds.length > 0 &&
      seat.ballots[actorId] === undefined
    ) {
      candidateIds.forEach(party);
      lines.push({
        relation: 'governance-vote',
        at: seat.electionClosesAt,
        text: `选举投票：${officeTitle(seat.officeId)} 正在选举（候选人：${candidateIds.map((id) => `${name(id)}（${id}）`).join('、')}；${clockAt(seat.electionClosesAt)} 截止；想投就 civic_governance(action="vote_election", office="${seat.officeId}", candidate_id="<候选人ID>")，投不投由你定）`,
      });
    }
  }
  const applications = state.world.jobApplications.filter((a) => a.status === 'pending');
  for (const own of applications.filter((a) => a.agentId === actorId)) {
    const rivals = applications
      .filter(
        (a) =>
          a.agentId !== actorId &&
          a.occupationName === own.occupationName &&
          a.cycleNumber === own.cycleNumber,
      )
      .map((a) => String(a.agentId))
      .sort();
    rivals.forEach(party);
    const decision = publicPostDecision(state.world, own.cycleNumber, dayMs);
    lines.push({
      relation: 'job-rival',
      at: own.submittedAt,
      text: `你申请了公职「${own.occupationName}」${decision === undefined ? '' : `，${decision.at} 出结果（${decision.how}）`}；一起申请的还有 ${rivals.length} 人${rivals.length === 0 ? '' : `：${rivals.map(name).join('、')}`}`,
    });
  }
  // How the last round came out, told for a day to whoever was in it.
  const lastRound = recruitmentCycleNow(state.world) - 1;
  for (const own of state.world.jobApplications) {
    if (own.agentId !== actorId || own.status === 'pending' || own.cycleNumber !== lastRound)
      continue;
    const taken = state.world.jobApplications
      .filter(
        (a) =>
          a.occupationName === own.occupationName &&
          a.cycleNumber === lastRound &&
          a.status === 'accepted',
      )
      .map((a) => String(a.agentId));
    if (own.status !== 'accepted') taken.forEach(party);
    lines.push({
      relation: 'job-rival',
      at: own.submittedAt,
      text:
        own.status === 'accepted'
          ? `你申请的公职「${own.occupationName}」录上了`
          : `你申请的公职「${own.occupationName}」没录上${taken.length === 0 ? '' : `，录的是${taken.map(name).join('、')}`}`,
    });
  }
  for (const courtCase of Object.values(state.world.publicCourts?.cases ?? {}).sort(
    (a, b) => a.n - b.n,
  )) {
    if (courtCase.status !== 'pending') continue;
    if (courtCase.filerId !== actorId && courtCase.respondentId !== actorId) continue;
    const filer = courtCase.filerId === actorId;
    const other = filer ? courtCase.respondentId : courtCase.filerId;
    party(other);
    lines.push({
      relation: 'court',
      at: courtCase.filedAt,
      text: `${filer ? `你起诉了 ${name(other)}` : `${name(other)} 起诉了你`}，待裁（案件 ${courtCase.id}）`,
    });
  }
  // agreements-v1 (gen2): obligations still owed (defaults included) and open cases, by record.
  const agreements = state.agreements;
  const utilityLedger = utilityNetworkLedgerOf(state.world);
  const opening =
    manifest.townDefinition === undefined
      ? undefined
      : countyV3FamilyOpeningOfDefinition(manifest.townDefinition);
  const myHousehold = opening?.households.find((h) => h.memberIds.includes(actorId));
  const partyLabel = (id: string) => {
    const entId = parseEnterprisePartyId(id);
    if (entId !== undefined) return state.world.enterprises[entId]?.name ?? entId;
    if (id === PUBLIC_CREDITOR) return '镇公共账户';
    return name(id);
  };
  for (const id of agreements?.openObligations ?? []) {
    const o = agreements!.obligations[id]!;
    const utilityConn =
      o.source.kind === 'utility' ? utilityLedger?.connections[o.source.id] : undefined;
    const householdUtilityArrears =
      o.debtorId !== actorId &&
      o.source.kind === 'utility' &&
      myHousehold !== undefined &&
      utilityConn?.accountId === myHousehold.householdId;
    if (o.debtorId !== actorId && !householdUtilityArrears && o.creditorId !== actorId) continue;
    const owe = o.debtorId === actorId || householdUtilityArrears;
    const other = owe ? o.creditorId : o.debtorId;
    if (other !== PUBLIC_CREDITOR && parseEnterprisePartyId(other) === undefined) party(other);
    // A promised deed is not a debt: what waits is its doing, its confirmation, its pay.
    if (o.content.kind === 'deed') {
      const pay = o.priceCents === undefined ? '' : `，做到了付 ${amount(o.priceCents)} 元`;
      lines.push({
        relation: owe ? 'i-owe' : 'owes-me',
        at: o.dueAt,
        text: `${owe ? `你答应 ${partyLabel(other)}` : `${partyLabel(other)} 答应你`}「${o.content.text}」${pay}，${formatTownClock(o.dueAt, calendarDayMs(manifest)).label} ${o.dueAt <= now ? `已到期，等${owe ? '对方' : '你'}确认` : '到期'}（义务 ${o.id}${owe ? '' : `，做到了：respond_agreement(ref_id="${o.id}", answer="confirm")`}）`,
      });
      continue;
    }
    const what =
      o.content.kind === 'money'
        ? o.source.kind === 'utility'
          ? `${utilityConn?.carrier ?? '水电'}费 ${amount(o.content.amountCents)} 元`
          : `${amount(o.content.amountCents)} 元`
        : o.content.kind === 'goods'
          ? `${o.content.commodity} ×${o.content.quantity}`
          : `${state.world.enterprises[o.content.enterpriseId]?.name ?? o.content.enterpriseId}欠下的工钱`;
    const utilityNote =
      o.source.kind === 'utility'
        ? householdUtilityArrears
          ? `；家庭欠费挂在 ${name(o.debtorId)} 名下，断不断供由镇上公职/规则定`
          : '；断不断供由镇上公职/规则定'
        : '';
    lines.push({
      relation: owe ? 'i-owe' : 'owes-me',
      at: o.dueAt,
      text: `${owe ? (householdUtilityArrears ? `家里欠 ${partyLabel(other)}` : `你欠 ${partyLabel(other)}`) : `${partyLabel(other)} 欠你`} ${what}${o.status === 'defaulted' ? '，已违约' : `，${formatTownClock(o.dueAt, calendarDayMs(manifest)).label} 到期`}（义务 ${o.id}${o.debtorId === actorId && o.content.kind === 'money' && o.content.amountCents <= (state.world.agents[actorId]?.balance ?? 0) ? `，提前还：respond_agreement(ref_id="${o.id}", answer="pay")` : ''}${!owe && (o.status === 'defaulted' || o.dueAt <= now) ? `，可起诉：court_case(action="file", against="${o.id}", text="<发生了什么、要法官怎么判>")` : ''}${utilityNote}）`,
    });
  }
  for (const id of agreements?.openCases ?? []) {
    const c = agreements!.cases[id]!;
    if (c.filerId !== actorId && c.respondentId !== actorId) continue;
    const filer = c.filerId === actorId;
    const other = filer ? c.respondentId : c.filerId;
    party(other);
    lines.push({
      relation: 'court',
      at: c.filedAt,
      text: `${filer ? `你起诉了 ${name(other)}` : `${name(other)} 起诉了你`}，待裁（案件 ${c.id}，关于 ${c.subject.kind === 'wrong' ? c.subject.refs.join('、') : c.subject.id}）`,
    });
  }
  // appointed-governance-v1: my petitions and their answers (anyone); the town's numbers and the
  // merged open petitions (an official's own duty, shown to no one else).
  const duty: StakeLine[] = [];
  if (manifest.townDefinition?.gen2?.governance !== undefined) {
    const homeOf = householdResolver(manifest);
    for (const p of myPetitions(state, actorId, homeOf, now, 3 * calendarDayMs(manifest))) {
      party(p.officialId);
      lines.push({
        relation: 'petition',
        text: `你向 ${name(p.officialId)} 反映的「${p.topic}」：${
          p.answer === undefined
            ? `还没有答复（有 ${p.households} 户反映同一件事）`
            : `已答复：${p.answer}`
        }`,
      });
    }
    const holds = Object.values(governance?.offices?.seats ?? {}).some(
      (seat) => seat.holder?.residentId === actorId,
    );
    if (holds)
      for (const seat of Object.values(governance?.offices?.seats ?? {}))
        if (seat.holder?.residentId === actorId)
          duty.push({
            relation: 'town-duty',
            at: seat.holder.until,
            text: `你的任期 ${clockAt(seat.holder.until)} 满，到时全镇各户投票；${seat.candidates[actorId] === undefined ? `想连任就在最后一天内用 civic_governance(action="stand", office="${seat.officeId}") 报名` : '你已经报名连任'}，票多的上任。镇上的人能看到你任内办了什么：${factsLine(seat.officeId, officialFacts(state, seat.holder, homeOf), numberYuan)}`,
          });
    if (holds) {
      const n = townNumbers(state, homeOf);
      const groups = openPetitionGroups(state, actorId, homeOf);
      duty.push({
        relation: 'town-duty',
        text: `全镇底数：镇财政 ${numberYuan(n.treasuryCents)} 元；吃不上饭的 ${n.hungryHouseholds} 户；失业 ${n.unemployed} 人；欠费 ${n.arrearsHouseholds} 户；缺货 ${n.firmsOutOfStock} 家；待办反映 ${groups.length} 条（能调的政策见 query_table(topic="gov")，再用 civic_governance 颁布、拨款或提案）`,
      });
      const latestStats = state.townStats?.bulletins.at(-1);
      if (latestStats !== undefined) {
        duty.push({
          relation: 'town-duty',
          at: latestStats.periodEndAt,
          text: formatTownStatsBriefLine(latestStats),
        });
      }
      for (const g of groups)
        duty.push({
          relation: 'town-duty',
          at: g.firstAt,
          text: `待办反映「${g.topic}」：有 ${g.households} 户反映（如「${g.sample}」）；办不办、怎么办由你定`,
        });
    }
  }
  const household = householdContext(state, actorId);
  for (const id of [
    ...(household?.partners.map((p) => p.id) ?? []),
    ...(household?.kin.flatMap((k) => k.members) ?? []),
  ])
    if (id !== actorId) parties.add(id);
  return {
    version: STAKES_VERSION,
    lines: [...duty, ...lines].slice(0, policy.maxLines),
    totalLines: duty.length + lines.length,
    parties: [...parties].sort(),
  };
}

function byAtThenId<T extends { readonly at: number; readonly id: string }>(a: T, b: T): number {
  return a.at - b.at || a.id.localeCompare(b.id, 'en');
}

/** Every public speech record of a state, newest first (one scan per committed state). */
const speechOf = new WeakMap<OpenSocietyState, ReturnType<typeof allPublicSpeech>>();
function publicSpeech(state: OpenSocietyState) {
  let speech = speechOf.get(state);
  if (speech === undefined) {
    speech = allPublicSpeech(state);
    speechOf.set(state, speech);
  }
  return speech;
}

/**
 * The public facts about my stake parties since `since`, newest first (ties by record ID),
 * at most `policy.maxItems`, with the real total.
 */
export function stakesFeed(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  actorId: string,
  stakes: ResidentStakes,
  since: number,
  policy: OpenAgentStakesFeedPolicy,
): StakesFeed {
  const parties = new Set(stakes.parties);
  const name = (id: string) => residentIdentity(state, manifest, id)?.displayName ?? id;
  const items: StakesFeedItem[] = [];
  if (parties.size > 0) {
    for (const speech of publicSpeech(state)) {
      if (speech.at < since) break;
      if (!parties.has(speech.authorId)) continue;
      items.push({
        at: speech.at,
        kind: 'speech',
        partyId: speech.authorId,
        id: speech.id,
        text: `${name(speech.authorId)} 公开${speech.kind === 'post' ? '发帖' : speech.kind === 'review' ? '写了评价' : '回复了评价'}：「${speech.summary}」`,
      });
    }
    const archive = state.townArchive;
    if (archive !== undefined) {
      const seen = new Set<number>();
      const size = archive.policy.itemsPerPage;
      for (const id of parties) {
        const index = archive.byPerson[id];
        if (index === undefined) continue;
        // Newest first within the person's index until the lines are older than `since`.
        for (let i = index.total - 1; i >= 0; i--) {
          const n = index.pages[String(Math.floor(i / size))]?.[i % size];
          if (n === undefined) continue;
          // The index holds each line's number, 1-based; the log holds line n at position n - 1.
          const item = archive.items.pages[String(Math.floor((n - 1) / size))]?.[(n - 1) % size];
          if (item === undefined || item.at < since) break;
          if (seen.has(n) || item.people.includes(actorId)) continue;
          seen.add(n);
          items.push({ at: item.at, kind: 'archive', partyId: id, id: item.id, text: item.fact });
        }
      }
    }
    const commerce = state.world.residentCommerce;
    if (commerce !== undefined) {
      const mine = new Set(
        Object.values(commerce.offers)
          .filter((offer) => offer.active && offer.sellerId === actorId)
          .map((offer) => offer.commodity),
      );
      for (const offer of Object.values(commerce.offers))
        if (
          offer.at >= since &&
          offer.sellerId !== actorId &&
          mine.has(offer.commodity) &&
          parties.has(offer.sellerId)
        )
          items.push({
            at: offer.at,
            kind: 'offer',
            partyId: offer.sellerId,
            id: offer.id,
            text: `${name(offer.sellerId)} ${offer.active ? `挂出 ${offer.commodity}，${amount(offer.unitPrice)} 元一份` : `撤下了 ${offer.commodity} 的报价`}（报价 ${offer.id}）`,
          });
    }
    for (const courtCase of Object.values(state.world.publicCourts?.cases ?? {}))
      if (
        courtCase.filedAt >= since &&
        courtCase.filerId !== actorId &&
        courtCase.respondentId !== actorId &&
        (parties.has(courtCase.filerId) || parties.has(courtCase.respondentId))
      )
        items.push({
          at: courtCase.filedAt,
          kind: 'court-case',
          partyId: parties.has(courtCase.respondentId) ? courtCase.respondentId : courtCase.filerId,
          id: courtCase.id,
          text: `${name(courtCase.filerId)} 起诉了 ${name(courtCase.respondentId)}（案件 ${courtCase.id}）`,
        });
  }
  const demandCalls = readDemandCallProjection(state.world);
  if (demandCalls !== undefined) {
    const now = state.world.clock.now;
    for (const [callId, notice] of Object.entries(demandCalls.notices)) {
      if (!notice.recipientIds.includes(actorId)) continue;
      if (notice.at < since) continue;
      const call = demandCalls.calls[callId];
      if (call === undefined) continue;
      const status = effectiveDemandCallStatus(call, now);
      if (status !== 'open' && status !== 'partially-filled') continue;
      items.push({
        at: notice.at,
        kind: 'demand-call',
        partyId: call.publisherId,
        id: `${callId}:${notice.at}`,
        text: `与你相关的新需求：${demandCallBriefLine(state, manifest, call, now)}（需求单 ${callId}${state.residents[call.publisherId] === undefined ? '' : `，能供就 propose_agreement(template="supply", my_side="provide", to_person="${call.publisherId}", …)`}）`,
      });
    }
  }
  items.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'));
  return {
    version: 'stakes-feed-v1',
    since,
    items: items.slice(0, policy.maxItems),
    total: items.length,
  };
}
