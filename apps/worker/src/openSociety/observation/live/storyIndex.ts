/**
 * Matters that hang together, from committed events: each row belongs to the record that ties it to
 * the others (a loan, an agreement, a firm, a certificate, a plot, an act of office, one person's
 * dealing in one good), and to nothing else. Two agreements are one matter where the later replaces
 * the earlier, or its own words name it. That one thing followed another ties nothing.
 */
import type { Agreement, AgreementEvent, AgreementLeg, Obligation } from '@aivilization/agreements';
import { firmIdOfBorrower } from '@aivilization/credit';
import { percentOf, type Share } from '@aivilization/enterprise';
import type { StoryKind, StoryStep, StoryWords, TownStory } from '@aivilization/observability';
import {
  firmBookOf,
  lastClosedDay,
  parseEnterprisePartyId,
  readInterTownTradeState,
  TOWN_PARTY,
} from '@aivilization/world';
import { agreementStatusText } from '../../agreements/agreementStatus';
import { firmWhy } from '../../enterprise/firmWhy';
import {
  lifeSpineSourceEventsOfCommit,
  projectLifeSpine,
  remediesText,
  type LifeSpineCategory,
  type LifeSpineSourceEvent,
} from '../../lifeSpine';
import type { OpenSocietyCommit, OpenSocietyManifest, OpenSocietyState } from '../../types';
import { timeText, yuanText } from '../../units/humanUnits';
import { namesFor, plainWords } from './names';

export type StoryRow = Omit<StoryStep, 'times'> & {
  /** Who did it, and what the call they did it with names: their words of that moment are told with it. */
  readonly by?: string;
  readonly turn?: string;
  readonly named?: readonly string[];
  /** Rows of one matter with the same mark right after one another are told as one. */
  readonly fold?: { readonly mark: string; readonly cents: number; readonly text: Folded };
  /** It belongs in the lives of those it is about. */
  readonly life?: true;
};
type Folded = (times: number, cents: number, each: readonly number[]) => string;
export type Matter = Omit<TownStory, 'steps' | 'now' | 'people'> & {
  readonly rows: StoryRow[];
  /** Hiring, letting and the like: worth telling only where it went wrong. */
  readonly routine?: true;
};

const LIFE_KINDS: Readonly<Record<LifeSpineCategory, StoryKind>> = {
  employment: 'work',
  enterprise: 'firm',
  residence: 'home',
  family: 'family',
  health: 'health',
  contract: 'deal',
  court: 'trouble',
  office: 'office',
  death: 'trouble',
};
/** Told by the matters themselves, with who and what. */
const TOLD_BY_MATTERS: ReadonlySet<LifeSpineCategory> = new Set(['contract', 'court']);
/** Goods bought in for less than this are the shopping, not a trade. */
const TRADE_CENTS = 20_000;
/** A deal of this size is something in a life. */
const LIFE_CENTS = 100_000;

const sharesText = (rows: readonly Share[], name: (id: string) => string) =>
  rows.map(({ id, share }) => `${name(id)} ${percentOf(share)}%`).join('，');

/** Money now against more, or as much, later: what people call a loan. */
export function loanIn(legs: readonly AgreementLeg[]) {
  const given = legs.find((leg) => leg.kind === 'pay' && leg.due === undefined);
  if (given?.kind !== 'pay' || given.deposit !== undefined) return undefined;
  const back = legs.filter(
    (leg) =>
      leg.kind === 'pay' && leg.due !== undefined && leg.from === given.to && leg.to === given.from,
  );
  if (back.length === 0 || back.length + 1 !== legs.filter((l) => l.kind !== 'pledge').length)
    return undefined;
  return { lender: given.from, borrower: given.to, cents: given.amountCents };
}

export class StoryIndex {
  private readonly matters = new Map<string, Matter>();
  /** Orders that came to nothing: the row that placed each, and the commit that gave the money back. */
  private readonly undone = new Map<StoryRow, number>();
  private readonly placed = new Map<string, StoryRow>();
  private readonly links: {
    readonly commit: number;
    readonly from: string;
    readonly to: string;
  }[] = [];
  private readonly rows: StoryRow[] = [];
  private readonly spine: LifeSpineSourceEvent[] = [];
  private readonly spineCommits = new Map<string, number>();
  private readonly slept = new Map<
    string,
    { readonly commit: number; readonly at: number; readonly turn: string; readonly text: string }[]
  >();
  private readonly turns = new Map<number, { readonly id: string; readonly actorId: string }>();
  private readonly closed = new Map<string, number>();
  private nextSeq = 1;

  constructor(
    private readonly manifest: OpenSocietyManifest,
    private readonly openingHomes: ReadonlyMap<string, string>,
    private readonly dayMs: number,
    /** What people call a plot. */
    private readonly plotName: (parcelId: string) => string,
  ) {}

  /** Whether something was told that the replay must be able to stop at. */
  record(commit: OpenSocietyCommit, before: OpenSocietyState, state: OpenSocietyState): boolean {
    const told = this.rows.length;
    const { world } = state;
    const at = world.clock.now;
    const { sequence } = commit;
    const name = namesFor(state, this.manifest);
    const time = (when: number) => timeText(when, this.dayMs);
    const person = (id: string | undefined): string | undefined => {
      const firm = parseEnterprisePartyId(id);
      const who = firm === undefined ? id : world.enterprises[firm]?.ownerAgentId;
      return who !== undefined && name.isPerson(who) ? who : undefined;
    };
    const people = (...ids: (string | undefined)[]) => [
      ...new Set(ids.map(person).filter((id) => id !== undefined)),
    ];
    type More = Partial<Omit<StoryRow, 'commit' | 'at' | 'kind' | 'text' | 'people'>>;
    const tell = (
      matters: readonly (string | undefined)[],
      kind: StoryKind,
      text: string,
      who: readonly string[],
      more: More = {},
    ) => {
      const turn = commit.turns?.find(({ actorId }) => actorId === more.by)?.id;
      const row: StoryRow = {
        commit: sequence,
        at,
        kind,
        text,
        people: who,
        ...more,
        ...(turn === undefined ? {} : { turn }),
      };
      this.rows.push(row);
      for (const id of new Set(matters)) if (id !== undefined) this.matters.get(id)?.rows.push(row);
      return row;
    };
    const open = (id: string, title: string, tie: string, firm?: string) => {
      if (!this.matters.has(id))
        this.matters.set(id, {
          id,
          title,
          tie,
          rows: [],
          ...(firm === undefined ? {} : { firm }),
        });
      return id;
    };
    const ofFirm = (id: string | undefined) =>
      id === undefined || world.enterprises[id]?.ownership === 'state-owned'
        ? undefined
        : open(`firm:${id}`, `${name(id)}这家店`, '同一家店的账', id);
    const firmOfParty = (id: string) => ofFirm(parseEnterprisePartyId(id));

    const source = lifeSpineSourceEventsOfCommit(commit, this.nextSeq);
    this.nextSeq = source.nextSeq;
    for (const event of source.events) {
      this.spine.push(event);
      this.spineCommits.set(event.eventId, sequence);
      const turn = commit.turns?.find(({ actorId }) => actorId === commit.actorId);
      if (turn !== undefined) this.turns.set(sequence, turn);
    }
    for (const turn of commit.capability === 'turn.finished' ? (commit.turns ?? []) : []) {
      if (turn.status === 'running' || turn.requeued === true) continue;
      this.closed.set(turn.id, sequence);
      if (turn.summary === '') continue;
      const own = this.slept.get(turn.actorId) ?? [];
      own.push({ commit: sequence, at, turn: turn.id, text: turn.summary });
      this.slept.set(turn.actorId, own);
    }

    // The day of a shop is told when its books close, which is a moment after midnight.
    for (const firm of Object.values(world.enterprises)) {
      const { enterpriseId: id } = firm;
      const closed = lastClosedDay(firmBookOf(world, id));
      if (closed === undefined || firm.ownership === 'state-owned') continue;
      if (closed === lastClosedDay(firmBookOf(before.world, id))) continue;
      const why = firmWhy({ state, manifest: this.manifest }, firm);
      if (why === undefined) continue;
      // What was put in or taken out by hand is no part of how it did.
      const text = `账：${plainWords(why.text).replace(/；另有经手.*$/u, '')}`;
      tell([ofFirm(id)], 'money', text, people(firm.ownerAgentId), {
        fold: { mark: 'books', cents: 0, text: () => text },
      });
    }

    for (const event of commit.worldEvents ?? [])
      switch (event.type) {
        case 'LoanIssued': {
          const p = event.payload;
          const firm = firmIdOfBorrower(p.borrowerAgentId);
          const loan = open(
            `loan:${p.loanId}`,
            `${name(p.borrowerAgentId)}向镇银行借 ${yuanText(p.principal)}`,
            '同一笔借款',
          );
          const pledged =
            p.collateral === undefined
              ? ''
              : p.collateral.kind === 'goods'
                ? `，拿 ${p.collateral.commodity} ×${p.collateral.quantity} 作抵押`
                : p.collateral.kind === 'property'
                  ? '，拿房子作抵押'
                  : '，拿店里的设备作抵押';
          const surety = p.guarantorId === undefined ? '' : `，${name(p.guarantorId)}担保`;
          tell(
            [loan, ofFirm(firm)],
            'money',
            `${name(p.borrowerAgentId)}向镇银行借了 ${yuanText(p.principal)}，分 ${p.termDays} 天还${pledged}${surety}`,
            people(p.borrowerAgentId, p.guarantorId),
            {
              life: true,
              by: commit.actorId,
              named: ['borrow', String(p.principal / 100)],
            },
          );
          break;
        }
        case 'LoanInstallmentCollected': {
          const p = event.payload;
          const matters = [`loan:${p.loanId}`, ofFirm(firmIdOfBorrower(p.borrowerAgentId))];
          const missed = before.world.bank?.loans[p.loanId]?.missedPayments ?? 0;
          const paid = p.cashPaid + p.depositSetOff;
          if (p.status === 'defaulted')
            tell(
              matters,
              'trouble',
              `${name(p.borrowerAgentId)}的借款没还上，银行记了违约`,
              people(p.borrowerAgentId),
              { life: true },
            );
          else if (p.missedPayments > missed)
            tell(
              matters.slice(0, 1),
              'trouble',
              `账上的钱不够这天该还的，只扣走 ${yuanText(paid)}`,
              people(p.borrowerAgentId),
              {
                fold: {
                  mark: 'missed',
                  cents: paid,
                  text: (n, sum) => `连着 ${n} 天，账上的钱不够还的，只扣走 ${yuanText(sum)}`,
                },
              },
            );
          else if (p.status === 'repaid')
            tell(
              matters,
              'money',
              `${name(p.borrowerAgentId)}还清了这笔借款`,
              people(p.borrowerAgentId),
              { life: true },
            );
          else
            tell(
              matters.slice(0, 1),
              'money',
              `银行从账上扣走 ${yuanText(paid)}`,
              people(p.borrowerAgentId),
              {
                fold: {
                  mark: 'installment',
                  cents: paid,
                  text: (n, sum) => `银行每天从账上扣，已扣 ${n} 次，共 ${yuanText(sum)}`,
                },
              },
            );
          break;
        }
        case 'LoanRepaid': {
          const p = event.payload;
          tell(
            [`loan:${p.loanId}`, ofFirm(firmIdOfBorrower(p.borrowerAgentId))],
            'money',
            p.status === 'repaid'
              ? `${name(p.borrowerAgentId)}把这笔借款还清了，最后还了 ${yuanText(p.paidAmount)}`
              : `${name(p.borrowerAgentId)}${(commit.worldEvents ?? []).some((e) => e.type === 'EnterpriseLiquidated') ? '清算时' : '提前'}还了 ${yuanText(p.paidAmount)}`,
            people(p.borrowerAgentId),
            {
              by: commit.actorId,
              named: ['repay'],
              ...(p.status === 'repaid' ? { life: true } : {}),
            },
          );
          break;
        }
        case 'LoanDefaulted': {
          const p = event.payload;
          tell(
            [`loan:${p.loanId}`, ofFirm(firmIdOfBorrower(p.borrowerAgentId))],
            'trouble',
            `${name(p.borrowerAgentId)}的借款没还上，银行记了违约，还欠 ${yuanText(p.outstandingPrincipal + p.outstandingInterest)}`,
            people(p.borrowerAgentId),
            { life: true },
          );
          break;
        }
        case 'LoanWrittenOff':
          tell([`loan:${event.payload.loanId}`], 'money', '人不在了，这笔借款银行核销了', []);
          break;
        case 'EnterpriseFounded': {
          const p = event.payload;
          tell(
            [ofFirm(p.enterpriseId)],
            'firm',
            `${name(p.ownerAgentId)}开了${name(p.enterpriseId)}`,
            people(p.ownerAgentId),
            { by: commit.actorId, named: [p.name] },
          );
          break;
        }
        case 'EnterpriseFunded': {
          const p = event.payload;
          tell(
            [ofFirm(p.enterpriseId)],
            'money',
            `${name(p.funderAgentId)}往店里放了 ${yuanText(p.amount)}`,
            people(p.funderAgentId),
            { by: commit.actorId, named: [p.enterpriseId, String(p.amount / 100)] },
          );
          break;
        }
        case 'EnterprisePartnersChanged': {
          const p = event.payload;
          const firm = world.enterprises[p.enterpriseId];
          if (firm === undefined) break;
          const moves = p.moves.flatMap(({ agentId, paidIn, takenOut }) => [
            ...(paidIn > 0 ? [`${name(agentId)}出 ${yuanText(paidIn)}`] : []),
            ...(takenOut > 0 ? [`${name(agentId)}拿走 ${yuanText(takenOut)}`] : []),
          ]);
          const held = Object.entries(p.shares).map(([id, share]) => ({ id, share }));
          const was = Object.keys(before.world.enterprises[p.enterpriseId]?.ownershipShares ?? {});
          const shared = before.world.enterprises[p.enterpriseId]?.ownershipShares ?? {};
          const same =
            was.length === held.length && held.every(({ id, share }) => shared[id] === share);
          if (moves.length === 0 && (same || (held.length < 2 && was.length < 2))) break;
          const ids = [...held.map(({ id }) => id), ...p.moves.map(({ agentId }) => agentId)];
          tell(
            [ofFirm(p.enterpriseId)],
            'firm',
            `${name(p.enterpriseId)}${held.length < 2 ? (was.length < 2 ? '' : '归一个人了') : '的份额定成'}${held.length < 2 ? '' : `：${sharesText(held, name)}`}${moves.length === 0 ? '' : `${held.length < 2 && was.length < 2 ? '：' : '；'}${moves.join('，')}`}`,
            people(...ids),
            // A share bought as a certificate is told as that.
            (held.length > 1 || was.length > 1) &&
              !(commit.agreementEvents ?? []).some((e) => e.type === 'CertificateChanged')
              ? { life: true }
              : {},
          );
          break;
        }
        case 'EnterpriseDividendPaid': {
          const p = event.payload;
          tell(
            [ofFirm(p.enterpriseId)],
            'money',
            `店里拿出 ${yuanText(p.totalAmount)}分给${p.payments.map(({ agentId }) => name(agentId)).join('、')}`,
            people(...p.payments.map(({ agentId }) => agentId)),
            { by: commit.actorId, named: [p.enterpriseId] },
          );
          break;
        }
        case 'EnterpriseEmployeeLaidOff': {
          const p = event.payload;
          tell(
            [ofFirm(p.enterpriseId)],
            'work',
            `${name(p.enterpriseId)}辞了${name(p.agentId)}（${p.occupationName}）`,
            people(p.agentId, `enterprise:${p.enterpriseId}`),
            p.words === undefined
              ? {}
              : { words: [{ who: commit.actorId, how: '辞人时说', text: p.words }] },
          );
          break;
        }
        case 'EnterpriseMemberJoined': {
          const p = event.payload;
          tell(
            [ofFirm(p.enterpriseId)],
            'work',
            `${name(p.agentId)}来上工，做${p.occupationName}`,
            people(p.agentId),
            {
              fold: { mark: 'joined', cents: 0, text: (n) => `前后来了 ${n} 个人上工` },
            },
          );
          break;
        }
        case 'EnterpriseBankruptcyChanged': {
          const { enterpriseId, bankruptcy: b, notice } = event.payload;
          tell(
            [ofFirm(enterpriseId)],
            'trouble',
            notice === 'opened'
              ? `${name(b.openedBy)}申请${name(enterpriseId)}破产：店里共欠 ${yuanText(b.liabilitiesCents)}，其中到期没付 ${yuanText(b.overdueCents)}，家底值 ${yuanText(b.assetsCents)}`
              : notice === 'restructured'
                ? `债主过半同意，${name(enterpriseId)}的欠款重新安排了`
                : `${name(enterpriseId)}的破产往前走了一步`,
            people(b.openedBy, `enterprise:${enterpriseId}`),
            { life: true },
          );
          break;
        }
        case 'EnterpriseLiquidated': {
          const { enterpriseId, bankruptcy: b } = event.payload;
          const { totalRealizedCents = 0, totalClaimedCents = 0 } = b.liquidation ?? {};
          tell(
            [ofFirm(enterpriseId)],
            'trouble',
            `${name(enterpriseId)}清算了：家底卖得 ${yuanText(totalRealizedCents)}，债主们一共要 ${yuanText(totalClaimedCents)}`,
            people(
              `enterprise:${enterpriseId}`,
              ...(b.liquidation?.payouts ?? []).map((one) => one.creditorId),
            ),
          );
          break;
        }
        case 'EnterpriseClosed': {
          const p = event.payload;
          tell(
            [ofFirm(p.enterpriseId)],
            'firm',
            `${name(p.enterpriseId)}关门了${p.returnedBalance > 0 ? `，账上剩的 ${yuanText(p.returnedBalance)}退了出来` : ''}`,
            people(p.ownerAgentId, ...p.employeeAgentIds),
            { by: commit.actorId, named: [p.enterpriseId] },
          );
          break;
        }
        case 'LandGranted': {
          const { granteeId, parcelId, price } = event.payload.grant;
          const plot = open(
            `plot:${parcelId}`,
            `${name(granteeId)}要在${this.plotName(parcelId)}上安家`,
            '同一块地',
          );
          tell(
            [plot],
            'home',
            `${name(granteeId)}拿到${this.plotName(parcelId)}，花了 ${yuanText(price)}`,
            people(granteeId),
            { life: true, by: commit.actorId, named: [parcelId] },
          );
          break;
        }
        case 'ProductDefinitionRegistered': {
          const { registrantId, displayName } = event.payload.record;
          if (name.isPerson(registrantId))
            tell([], 'work', `登记了自己的做法「${plainWords(displayName)}」`, [registrantId], {
              life: true,
              by: commit.actorId,
              named: [displayName],
            });
          break;
        }
        case 'ResidentPublicGovernanceCommitted':
          for (const inner of event.payload.events) {
            if (inner.type === 'PublicOfficeCandidacyChanged' && inner.candidacy !== null) {
              const { residentId, statement } = inner.candidacy;
              tell([], 'office', `报名竞选${name.office(inner.officeId)}`, [residentId], {
                life: true,
                words: [{ who: residentId, how: '竞选时说', text: statement }],
              });
            }
            if (inner.type === 'PublicOfficeActed') {
              const { act } = inner;
              const paid =
                act.action.kind === 'pay' && act.action.recipient.kind === 'resident'
                  ? { to: act.action.recipient.id, cents: act.action.amount }
                  : undefined;
              const matter = open(
                `act:${act.id}`,
                paid === undefined
                  ? `${name(act.holderId)}在任上办的事`
                  : `镇里拿公款付给${name(paid.to)}`,
                '同一道公示',
              );
              tell(
                [matter],
                'office',
                `${name.office(act.officeId)}${name(act.holderId)}${act.status === 'pending-notice' ? '贴了公示' : '拍板'}${paid === undefined ? '' : `：从镇里的钱付给${name(paid.to)} ${yuanText(paid.cents)}`}`,
                people(act.holderId, paid?.to),
                {
                  ...(paid === undefined ? {} : { life: true }),
                  ...(act.text === undefined
                    ? {}
                    : { words: [{ who: act.holderId, how: '公示写的', text: act.text }] }),
                },
              );
              for (const [named] of (act.text ?? '').matchAll(/office-act-\d+/gu))
                if (named !== act.id)
                  this.links.push({ commit: sequence, from: matter, to: `act:${named}` });
            }
            if (inner.type === 'PublicOfficeNoticeEnded') {
              const act = world.publicGovernance?.authority.offices?.acts[inner.actId];
              tell(
                [`act:${inner.actId}`],
                'office',
                inner.outcome === 'in-force' ? '公示期满，照办了' : '公示没走完，作罢了',
                people(act?.holderId),
              );
            }
          }
          break;
        case 'ResidentArrivedFromTown': {
          const { journey: j } = event.payload;
          const settles = j.mode === 'settle';
          tell(
            [],
            'road',
            j.returning
              ? `从${name.town(j.fromTown)}回到${name.town(j.toTown)}`
              : `从${name.town(j.fromTown)}来到${name.town(j.toTown)}${settles ? '，在这里安家' : ''}`,
            [j.actorId],
            {
              life: true,
              ...(settles
                ? {}
                : { fold: { mark: 'road', cents: 0, text: (n) => `在几个镇之间跑了 ${n} 段路` } }),
            },
          );
          break;
        }
        case 'ResidentDepartedForTown': {
          const { journey: j } = event.payload;
          tell(
            [],
            'road',
            `从${name.town(j.fromTown)}${j.returning ? '回' : '去'}${name.town(j.toTown)}`,
            [j.actorId],
            {
              life: true,
              fold: { mark: 'road', cents: 0, text: (n) => `在几个镇之间跑了 ${n} 段路` },
            },
          );
          break;
        }
        case 'InterTownOrderPlaced':
          {
            const { order: o } = event.payload;
            if (o.buyerEnterpriseId !== undefined || !name.isPerson(o.buyerId)) break;
            const paid = o.goodsCents + o.freightCents;
            this.traded(o.buyerId, o.commodity, name, open);
            const row = tell(
              [`trade:${o.buyerId}:${o.commodity}`],
              'goods',
              `从${name.town(o.sellerTown)}进了${o.commodity} ×${o.quantity}，连运费 ${yuanText(paid)}`,
              [o.buyerId],
              {
                by: commit.actorId,
                named: [o.offerId ?? o.commodity],
                ...(paid >= LIFE_CENTS ? { life: true } : {}),
                fold: {
                  mark: `bought:${o.commodity}`,
                  cents: paid,
                  text: (n, sum) => `进了 ${n} 回${o.commodity}，一共花了 ${yuanText(sum)}`,
                },
              },
            );
            this.placed.set(o.orderId, row);
          }
          break;
        case 'InterTownOrderRefunded': {
          const order = readInterTownTradeState(before.world)?.orders[event.payload.orderId];
          const row = this.placed.get(event.payload.orderId);
          if (order === undefined || row === undefined) break;
          this.undone.set(row, sequence);
          const { commodity, quantity } = order;
          tell(
            [`trade:${order.buyerId}:${commodity}`],
            'goods',
            `想从${name.town(order.sellerTown)}进${commodity} ×${quantity}，没买成，钱退回来了`,
            people(order.buyerId),
            {
              fold: {
                mark: `refund:${commodity}`,
                cents: 0,
                text: (n) => `想进${commodity}，接连 ${n} 回没买成，钱都退回来了`,
              },
            },
          );
          break;
        }
        case 'PortTradeSettled': {
          const p = event.payload;
          const { actorId } = p;
          if (p.asEnterpriseId !== undefined || actorId === undefined || !name.isPerson(actorId))
            break;
          const bought = p.direction === 'import';
          this.traded(actorId, p.commodity, name, open);
          tell(
            [`trade:${actorId}:${p.commodity}`],
            'goods',
            bought
              ? `从口岸进了${p.commodity} ×${units(p.quantity)}，花了 ${yuanText(p.total)}`
              : `把${p.commodity} ×${units(p.quantity)} 卖给口岸，得了 ${yuanText(p.total)}`,
            [actorId],
            {
              by: commit.actorId,
              named: [p.commodity, String(p.quantity)],
              ...(p.total >= LIFE_CENTS ? { life: true } : {}),
              fold: {
                mark: `${bought ? 'bought' : 'exported'}:${p.commodity}`,
                cents: p.total,
                text: (n, sum) =>
                  bought
                    ? `进了 ${n} 回${p.commodity}，一共花了 ${yuanText(sum)}`
                    : `分 ${n} 回卖给口岸，一共得了 ${yuanText(sum)}`,
              },
            },
          );
          break;
        }
        case 'ResidentCommerceCommitted':
          for (const one of event.payload.events) {
            if (one.type === 'OfferChanged' && one.offer.sellerAccount?.kind !== 'enterprise') {
              const { sellerId, commodity, unitPrice, active, id } = one.offer;
              if (commodity === undefined) continue;
              const was = before.world.residentCommerce?.offers[id];
              if (!active || (was?.active === true && was.unitPrice === unitPrice)) continue;
              if (!name.isPerson(sellerId)) continue;
              this.traded(sellerId, commodity, name, open);
              tell(
                [`trade:${sellerId}:${commodity}`],
                'goods',
                `${was?.active === true ? '改挂' : '挂出去卖，'}${yuanText(unitPrice)}一份`,
                people(sellerId),
                {
                  by: commit.actorId,
                  named: [commodity],
                  fold: {
                    mark: `ask:${commodity}`,
                    cents: unitPrice,
                    text: (_n, _sum, each) => {
                      const asked = each.filter((one, i) => one !== each[i - 1]);
                      return `挂着卖，${asked.length < 2 ? '' : '一路改价：'}${asked.map((one) => one / 100).join(' → ')} 元一份`;
                    },
                  },
                },
              );
            }
            if (
              one.type === 'OrderChanged' &&
              one.order.status === 'completed' &&
              one.order.commodity !== undefined &&
              name.isPerson(one.order.buyerId) &&
              one.order.buyerAccount?.kind !== 'enterprise' &&
              before.world.residentCommerce?.orders[one.order.id]?.status !== 'completed'
            ) {
              const { buyerId, commodity, quantity, total, sellerId, sellerAccount } = one.order;
              this.traded(buyerId, commodity, name, open);
              tell(
                [`trade:${buyerId}:${commodity}`],
                'goods',
                `从${name(sellerAccount?.kind === 'enterprise' ? `enterprise:${sellerAccount.id}` : sellerId)}买进${commodity} ×${units(quantity)}，花了 ${yuanText(total)}`,
                [buyerId],
                {
                  by: commit.actorId,
                  named: [commodity],
                  ...(total >= LIFE_CENTS ? { life: true } : {}),
                  fold: {
                    mark: `bought:${commodity}`,
                    cents: total,
                    text: (n, sum) => `进了 ${n} 回${commodity}，一共花了 ${yuanText(sum)}`,
                  },
                },
              );
            }
            if (
              one.type === 'OrderChanged' &&
              one.order.status === 'completed' &&
              one.order.sellerAccount?.kind !== 'enterprise' &&
              before.world.residentCommerce?.orders[one.order.id]?.status !== 'completed'
            ) {
              const { sellerId, buyerId, commodity, quantity, total } = one.order;
              if (commodity === undefined) continue;
              tell(
                [`trade:${sellerId}:${commodity}`],
                'money',
                `${name(buyerId)}买走 ${units(quantity)} 份，收了 ${yuanText(total)}`,
                people(sellerId, buyerId),
                {
                  fold: {
                    mark: 'sold',
                    cents: total,
                    text: (n, sum) => `又卖出 ${n} 回，一共收了 ${yuanText(sum)}`,
                  },
                },
              );
            }
          }
          break;
      }
    // The property port journals its own envelopes beside the world's.
    for (const { type, payload } of (commit.worldEvents ?? []) as readonly {
      readonly type: string;
      readonly payload: unknown;
    }[]) {
      const p = payload as {
        readonly parcelId?: string;
        readonly principalId?: string;
        readonly enterpriseId?: string;
        readonly houseName?: string;
        readonly ownerId?: string;
        readonly ledger?: { readonly parcelId?: string };
        readonly record?: { readonly parcelId: string };
        readonly transfer?: {
          readonly buyerId: string;
          readonly sellerId: string;
          readonly price: number;
        };
      };
      const parcel = p.parcelId ?? p.ledger?.parcelId ?? p.record?.parcelId;
      if (parcel === undefined) continue;
      const plot = `plot:${parcel}`;
      const { transfer } = p;
      if (type === 'ConstructionStarted') {
        if (p.enterpriseId !== undefined)
          this.links.push({ commit: sequence, from: `firm:${p.enterpriseId}`, to: plot });
        open(plot, `${name(p.principalId ?? '')}在${this.plotName(parcel)}盖房`, '同一块地');
        tell(
          [plot],
          'home',
          `${name(p.principalId ?? '')}开工盖${p.houseName ?? '房'}`,
          people(p.principalId),
          { life: true, by: commit.actorId, named: [parcel] },
        );
      } else if (type === 'ConstructionStalled')
        tell([plot], 'trouble', '工地停下来了', people(p.principalId));
      else if (type === 'ConstructionCompleted')
        tell([plot], 'home', '房子盖好了', people(p.ownerId));
      else if (type === 'PropertyTransferred' && transfer !== undefined) {
        open(plot, `${this.plotName(parcel)}的房地`, '同一块地');
        tell(
          [plot],
          'home',
          `${name(transfer.sellerId)}把${this.plotName(parcel)}的房地转给${name(transfer.buyerId)}，${yuanText(transfer.price)}`,
          people(transfer.buyerId, transfer.sellerId),
        );
      }
    }

    if (state.arrivedResidents !== before.arrivedResidents)
      for (const id of Object.keys(state.arrivedResidents ?? {}))
        if (
          before.arrivedResidents?.[id] === undefined &&
          !(commit.worldEvents ?? []).some(
            (e) => e.type === 'ResidentArrivedFromTown' || e.type === 'ResidentBorn',
          )
        )
          tell([], 'road', '从外地搬来镇上', [id], { life: true });

    // An offer made and taken in one go is told once.
    const events = commit.agreementEvents ?? [];
    const taken = new Set(
      events.flatMap((e) =>
        e.type === 'AgreementChanged' && e.change === 'accepted' ? [e.agreement.id] : [],
      ),
    );
    for (const event of events)
      this.agreement(event, commit, state, taken, { tell, open, firmOfParty, people, name, time });
    return this.rows.length > told;
  }

  private traded(
    id: string,
    commodity: string,
    name: ReturnType<typeof namesFor>,
    open: (id: string, title: string, tie: string) => string,
  ) {
    open(
      `trade:${id}:${commodity}`,
      `${name(id)}做${plainWords(commodity)}买卖`,
      '同一个人买进卖出的同一种货',
    );
  }

  private agreement(
    event: AgreementEvent,
    commit: OpenSocietyCommit,
    state: OpenSocietyState,
    taken: ReadonlySet<string>,
    to: {
      readonly tell: (
        matters: readonly (string | undefined)[],
        kind: StoryKind,
        text: string,
        people: readonly string[],
        more?: Partial<Omit<StoryRow, 'commit' | 'at' | 'kind' | 'text' | 'people'>>,
      ) => void;
      readonly open: (id: string, title: string, tie: string) => string;
      readonly firmOfParty: (id: string) => string | undefined;
      readonly people: (...ids: (string | undefined)[]) => string[];
      readonly name: ReturnType<typeof namesFor>;
      readonly time: (at: number) => string;
    },
  ): void {
    const { tell, open, firmOfParty, people, name, time } = to;
    const deals = state.agreements?.agreements ?? {};
    /** The agreement a debt came from, wherever it has got to since. */
    const matterOf = (one: Obligation) =>
      one.source.kind === 'certificate' ? `cert:${one.source.id}` : `deal:${one.source.id}`;
    if (event.type === 'AgreementChanged') {
      const { agreement: one, change } = event;
      const parties = [one.proposerId, ...one.counterpartyIds];
      const [act] = one.legs;
      // What an institution wrote of its own act; everything else is the proposer's own hand.
      const written = act?.kind === 'act' && act.summary === one.text;
      const fromTown =
        !name.isPerson(one.proposerId) && parseEnterprisePartyId(one.proposerId) === undefined;
      const loan = loanIn(one.legs);
      const matter = open(`deal:${one.id}`, this.dealTitle(one, name), '同一份约定');
      if (fromTown || act?.kind === 'act' || act?.kind === 'employ')
        this.matters.set(matter, { ...this.matters.get(matter)!, routine: true });
      if (change === 'proposed') {
        for (const id of this.earlier(one, deals))
          this.links.push({ commit: commit.sequence, from: `deal:${one.id}`, to: `deal:${id}` });
        if (taken.has(one.id)) return;
      }
      const words: readonly StoryWords[] =
        written || fromTown ? [] : [{ who: one.proposerId, how: '约定里写的', text: one.text }];
      const terms = written ? plainWords(one.text) : dealText(one.legs, name, time);
      const others = one.counterpartyIds.map(name).join('、');
      const firms = parties.map(firmOfParty);
      if (change === 'proposed')
        tell(
          [matter],
          'deal',
          `${name(one.proposerId)}向${others}提出：${terms}`,
          people(...parties),
          {
            words,
            by: commit.actorId,
            named: [one.id],
          },
        );
      else if (change === 'accepted') {
        const at = taken.has(one.id) && this.matters.get(matter)!.rows.length === 0;
        const kept =
          one.legs.some((leg) => leg.kind === 'employ' || leg.kind === 'act') || fromTown;
        tell(
          [matter, ...(kept ? [] : firms)],
          'deal',
          at
            ? `${name(one.proposerId)}和${others}说定：${terms}`
            : `${others}答应了${kept ? '' : `：${terms}`}`,
          people(...parties),
          {
            ...(at ? { words } : {}),
            by: commit.actorId,
            named: [one.id],
            ...(loan === undefined ? {} : { life: true }),
          },
        );
      } else if (change === 'declined')
        tell(
          [matter],
          'deal',
          `${name(one.declinedBy ?? one.counterpartyIds[0]!)}没答应`,
          people(...parties),
          {
            by: commit.actorId,
            named: [one.id],
          },
        );
      else if (change === 'withdrawn' || change === 'expired')
        tell(
          [matter],
          'deal',
          change === 'expired' ? '过了日子没人答复，作罢了' : `${name(one.proposerId)}收回了`,
          people(...parties),
        );
      else if (change === 'ended')
        tell([matter], 'deal', agreementStatusText(one), people(...parties));
    } else if (event.type === 'ObligationChanged') {
      const { obligation: one, change } = event;
      if (one.content.kind === 'wages') {
        if (change === 'defaulted')
          tell(
            [matterOf(one), `firm:${one.content.enterpriseId}`],
            'trouble',
            `${name(one.debtorId)}发薪日没把${name(one.creditorId)}的工钱付清`,
            people(one.debtorId, one.creditorId),
            { life: true },
          );
        return;
      }
      const both = people(one.debtorId, one.creditorId);
      const what = owedText(one, name);
      const paid = one.priceCents === undefined ? '' : `，收了 ${yuanText(one.priceCents)}`;
      const matters = [matterOf(one)];
      const cents = one.content.kind === 'money' ? one.content.amountCents : (one.priceCents ?? 0);
      if (change === 'fulfilled')
        tell(
          matters,
          one.content.kind === 'goods' ? 'goods' : 'money',
          `${name(one.debtorId)}${what.done}${paid}`,
          both,
          {
            ...(event.by === 'auto' ? {} : { by: commit.actorId, named: [one.id] }),
            ...(cents >= LIFE_CENTS ? { life: true } : {}),
            fold: {
              mark: `done:${one.debtorId}:${one.content.kind}`,
              cents,
              text: (n: number, sum: number) =>
                `${name(one.debtorId)}照约定办到 ${n} 回${sum > 0 ? `，一共 ${yuanText(sum)}` : ''}`,
            },
          },
        );
      else if (change === 'defaulted')
        tell(
          [...matters, firmOfParty(one.debtorId), firmOfParty(one.creditorId)],
          'trouble',
          `过了日子，${name(one.debtorId)}还没${what.todo}${one.creditorId === TOWN_PARTY ? '' : `（该给${name(one.creditorId)}的）`}`,
          both,
          {
            life: true,
            fold: {
              mark: `late:${one.source.id}:${one.debtorId}`,
              cents,
              text: (n, sum) =>
                `过了日子，${name(one.debtorId)}还有 ${n} 笔没办到${sum > 0 ? `，一共 ${yuanText(sum)}` : ''}`,
            },
          },
        );
      else if (change === 'extended')
        tell(matters, 'deal', `宽限到 ${time(one.dueAt)}`, both, {
          by: commit.actorId,
          named: [one.id],
        });
      else if (change === 'forgiven')
        tell(matters, 'deal', `${name(one.creditorId)}说不用${what.todo}了`, both, {
          by: commit.actorId,
          named: [one.id],
        });
      else if (change === 'reduced') tell(matters, 'money', `先还了一部分，剩 ${what.left}`, both);
      else if (change === 'assigned')
        tell(matters, 'deal', `这笔账转到了${name(one.creditorId)}手里`, both);
    } else if (event.type === 'CaseChanged') {
      const { case: one, change } = event;
      const subject =
        one.subject.kind === 'wrong'
          ? one.subject.refs.find((ref) => ref.startsWith('loan:'))
          : `deal:${one.subject.id.replace(/\..*$/u, '')}`;
      const matters = [subject, firmOfParty(one.filerId), firmOfParty(one.respondentId)];
      const both = people(one.filerId, one.respondentId);
      if (change === 'filed')
        tell(
          matters,
          'trouble',
          `${name(one.filerId)}把${name(one.respondentId)}告到法官那里`,
          both,
          {
            life: true,
            words: [{ who: one.filerId, how: '状子上写的', text: one.claim }],
          },
        );
      else if (change === 'answered' && one.answer !== undefined)
        tell(matters, 'trouble', `${name(one.respondentId)}答辩了`, both, {
          words: [{ who: one.respondentId, how: '答辩写的', text: one.answer }],
        });
      else if (change === 'ruled' && one.ruling !== undefined) {
        const judge = one.actingJudgeId ?? one.judgeId;
        tell(
          matters,
          'trouble',
          `官司判了：${remediesText(one.ruling.remedies)}`,
          people(one.filerId, one.respondentId, judge),
          {
            life: true,
            words: [{ who: judge ?? '', how: '判词', text: one.ruling.text }],
          },
        );
      } else if (change === 'withdrawn') tell(matters, 'trouble', '状子撤了', both);
    } else if (event.type === 'CertificateChanged') {
      const { certificate: one, change } = event;
      const kind = { bond: '债券', share: '入股份额', policy: '保单' }[one.kind];
      const firm = firmOfParty(one.issuerId);
      const matter = open(`cert:${one.id}`, `${name(one.issuerId)}发的${kind}`, `同一批${kind}`);
      if (change === 'issued')
        tell(
          [matter, firm],
          'money',
          `${name(one.issuerId)}发了${kind}，每份 ${yuanText(one.priceCents)}，共 ${one.unitsTotal} 份${one.repayCents === undefined || one.dueAt === undefined ? '' : `，${time(one.dueAt)} 每份还 ${yuanText(one.repayCents)}`}`,
          people(one.issuerId),
          {
            words: [{ who: one.issuerId, how: '发的时候写的', text: one.text }],
            by: commit.actorId,
            named: [one.id],
          },
        );
      else if (change === 'bought' || change === 'resold') {
        const units = one.trades.at(-1)?.units ?? 0;
        tell(
          [matter, firm],
          'money',
          `${name(commit.actorId)}${change === 'bought' ? '买了' : '从别人手里接了'}${name(one.issuerId)}的 ${units} 份${kind}`,
          people(commit.actorId, one.issuerId),
          { life: true, by: commit.actorId, named: [one.id] },
        );
      } else if (change === 'closed')
        tell([matter], 'money', `这批${kind}了结了`, people(one.issuerId));
    } else if (event.type === 'CertificateClaimRecorded')
      tell(
        [`cert:${event.certificate.id}`],
        'trouble',
        `出了保单上说的事，该赔 ${yuanText(event.totalForLossCents)}`,
        people(event.certificate.issuerId, ...event.certificate.lots.map((lot) => lot.holderId)),
        {
          life: true,
          fold: {
            mark: `claim:${event.certificate.id}`,
            cents: event.totalForLossCents,
            text: (n, sum) => `保单上说的事出了 ${n} 回，一共该赔 ${yuanText(sum)}`,
          },
        },
      );
  }

  /** The agreements this one goes on from: those it takes the place of, and those its words name. */
  private earlier(one: Agreement, deals: Readonly<Record<string, Agreement>>): string[] {
    const parties = [one.proposerId, ...one.counterpartyIds];
    const same = (id: string) => {
      const other = deals[id];
      return (
        id !== one.id &&
        other !== undefined &&
        [other.proposerId, ...other.counterpartyIds].every((party) => parties.includes(party))
      );
    };
    const named = [...one.text.matchAll(/A\d+/gu)].map(([id]) => id);
    return [
      ...new Set([
        ...(one.replaces === undefined ? [] : [one.replaces.replace(/\..*$/u, '')]),
        ...named,
      ]),
    ].filter(same);
  }

  private dealTitle(one: Agreement, name: (id: string) => string): string {
    const loan = loanIn(one.legs);
    if (loan !== undefined)
      return `${name(loan.borrower)}向${name(loan.lender)}借 ${yuanText(loan.cents)}`;
    const [leg] = one.legs;
    switch (leg?.kind) {
      case 'employ':
        return `${name(leg.to)}到${name(leg.enterpriseId)}上工`;
      case 'deliver':
        return `${name(leg.from)}给${name(leg.to)}供${plainWords(leg.commodity)}`;
      case 'deed':
        return `${name(leg.from)}替${name(leg.to)}办事`;
      default:
        return `${name(one.proposerId)}和${one.counterpartyIds.map(name).join('、')}的约定`;
    }
  }

  /** Every matter up to a commit, those one agreement went on into another as one. */
  read(commit: number): readonly Matter[] {
    const into = new Map<string, string>();
    const root = (id: string): string => {
      const next = into.get(id);
      return next === undefined ? id : root(next);
    };
    for (const link of this.links)
      if (link.commit <= commit && root(link.from) !== root(link.to))
        into.set(root(link.from), root(link.to));
    const joined = new Map<string, Matter>();
    for (const matter of this.matters.values()) {
      const rows = matter.rows.filter((row) => this.stands(row, commit));
      if (rows.length === 0) continue;
      const id = root(matter.id);
      const first = joined.get(id);
      if (first === undefined) joined.set(id, { ...matter, id, rows });
      else
        joined.set(id, {
          ...first,
          tie: id.startsWith('plot:')
            ? '同一块地，和给它盖房的班子'
            : id.startsWith('act:')
              ? '后一道公示点名接着前一道'
              : '一份接一份的约定',
          rows: [...first.rows, ...rows].sort((a, b) => a.commit - b.commit),
          ...(first.firm === undefined && matter.firm !== undefined ? { firm: matter.firm } : {}),
        });
    }
    return [...joined.values()];
  }

  /** What became of somebody from their first day here on, up to a commit. */
  life(id: string, commit: number, state: OpenSocietyState): readonly StoryRow[] {
    const name = namesFor(state, this.manifest);
    const events = this.spine.filter(({ eventId }) => this.spineCommits.get(eventId)! <= commit);
    const spine = projectLifeSpine({ actorId: id, events, openingHomes: this.openingHomes })
      .filter(({ category }) => !TOLD_BY_MATTERS.has(category))
      .map(
        (one): StoryRow => ({
          ...this.ownDoing(this.spineCommits.get(one.eventId)!, id),
          commit: this.spineCommits.get(one.eventId)!,
          at: one.occurredAt,
          kind: LIFE_KINDS[one.category],
          text: name.inText(one.text),
          people: [id, ...one.peerIds.filter(name.isPerson)],
          named: [...one.text.matchAll(/[A-Za-z][\w-]{4,}|「([^」]+)」/gu)].map(
            ([all, inner]) => inner ?? all,
          ),
        }),
      );
    // A new contract for the job somebody has is written as leaving it and taking it up again.
    const renewed = new Set(
      spine
        .filter(({ kind }) => kind === 'work')
        .map(({ commit: at }) => at)
        .filter((at, i, all) => all.indexOf(at) !== i),
    );
    return [
      ...spine.filter(({ kind, commit: at }) => kind !== 'work' || !renewed.has(at)),
      ...this.rows.filter(
        (row) => row.life === true && this.stands(row, commit) && row.people.includes(id),
      ),
    ].sort((a, b) => a.commit - b.commit);
  }

  private stands(row: StoryRow, commit: number): boolean {
    return row.commit <= commit && (this.undone.get(row) ?? Infinity) > commit;
  }

  private ownDoing(commit: number, id: string): Pick<StoryRow, 'by' | 'turn'> {
    const turn = this.turns.get(commit);
    return turn?.actorId === id ? { by: id, turn: turn.id } : {};
  }

  /** Whether the wake something was done in had ended by then: its words are written down only at its end. */
  wasOver(turn: string, commit: number): boolean {
    return (this.closed.get(turn) ?? Infinity) <= commit;
  }

  /** What every wake of somebody's was closed with up to a commit, the latest first. */
  closings(id: string, commit: number) {
    return (this.slept.get(id) ?? []).filter((one) => one.commit <= commit).reverse();
  }
}

/** Rows of the same mark right after one another as one, at the last of them. */
export function foldRows(rows: readonly StoryRow[]): (StoryRow & { readonly times?: number })[] {
  const out: { row: StoryRow; each: number[] }[] = [];
  for (const row of rows) {
    const last = out.at(-1);
    const mark = row.fold?.mark;
    if (last !== undefined && mark !== undefined && last.row.fold?.mark === mark) {
      const people = [...new Set([...last.row.people, ...row.people])];
      out[out.length - 1] = { row: { ...row, people }, each: [...last.each, row.fold!.cents] };
    } else out.push({ row, each: [row.fold?.cents ?? 0] });
  }
  return out.map(({ row, each }) => {
    if (each.length === 1) return row;
    const times = each.length;
    const cents = each.reduce((sum, one) => sum + one, 0);
    const { mark, text } = row.fold!;
    return { ...row, ...(mark === 'books' ? {} : { times }), text: text(times, cents, each) };
  });
}

/**
 * A trade of their own, not the shopping: offered on or sold out of town, and worth telling by what
 * it cost or brought. What was bought on a visit to another town is in that town's records alone.
 */
export const isTrade = ({ rows }: Matter): boolean => {
  const sum = (...marks: string[]) =>
    rows.reduce(
      (all, { fold }) =>
        marks.some((mark) => fold?.mark.startsWith(mark)) ? all + fold!.cents : all,
      0,
    );
  return (
    Math.max(sum('bought:'), sum('sold', 'exported:')) >= TRADE_CENTS &&
    rows.some(({ fold }) => fold !== undefined && /^(?:ask|exported):/u.test(fold.mark))
  );
};

const units = (quantity: number) => String(Number(quantity.toFixed(2)));
const often = (repeat: { readonly count: number } | undefined) =>
  repeat === undefined ? '' : `，一共 ${repeat.count} 次`;

/** What the parts of an agreement say, from the record of it. */
export function dealText(
  legs: readonly AgreementLeg[],
  name: (id: string) => string,
  time: (at: number) => string,
): string {
  const parts = legs.flatMap((leg): string[] => {
    const priced = 'priceCents' in leg && leg.priceCents !== undefined;
    switch (leg.kind) {
      case 'pay':
        return [
          leg.due === undefined
            ? `${name(leg.from)}当场给${name(leg.to)} ${yuanText(leg.amountCents)}`
            : `${name(leg.from)}在 ${time(leg.due)} 前给${name(leg.to)} ${yuanText(leg.amountCents)}${often(leg.repeat)}`,
        ];
      case 'deliver':
        return [
          `${name(leg.from)}给${name(leg.to)} ${plainWords(leg.commodity)} ×${units(leg.quantity)}${priced ? `，货款 ${yuanText(leg.priceCents)}` : ''}${leg.due === undefined ? '' : `，${time(leg.due)} 前`}${often(leg.repeat)}`,
        ];
      case 'deed':
        return [
          `${name(leg.from)}替${name(leg.to)}办事${priced ? `，做完给 ${yuanText(leg.priceCents)}` : ''}，${time(leg.due)} 前`,
        ];
      case 'employ':
        return [
          `${name(leg.to)}去${name(leg.enterpriseId)}做${leg.occupation}，每天 ${yuanText(leg.dailyCents)}`,
        ];
      case 'pledge':
        return [
          `${name(leg.from)}拿${leg.asset.kind === 'goods' ? `${leg.asset.commodity} ×${leg.asset.quantity}` : '房子'}作抵押`,
        ];
      case 'act':
        return [plainWords(leg.summary)];
      case 'habit':
        return [];
    }
  });
  return parts.length === 0 ? '到此为止' : parts.join('；');
}

function owedText({ content, creditorId }: Obligation, name: (id: string) => string) {
  switch (content.kind) {
    case 'money': {
      const sum = yuanText(content.amountCents);
      return { done: `付给${name(creditorId)} ${sum}`, todo: `付 ${sum}`, left: sum };
    }
    case 'goods': {
      const goods = `${plainWords(content.commodity)} ×${units(content.quantity)}`;
      return { done: `交给${name(creditorId)} ${goods}`, todo: `交 ${goods}`, left: goods };
    }
    case 'deed':
      return { done: `把说好的事办完了`, todo: '把说好的事办完', left: '说好的事' };
    case 'wages':
      return { done: '发了工钱', todo: '发工钱', left: '工钱' };
  }
}
