/**
 * What falls due in a town by the day, the month or the term, reckoned after the fact: for each kind,
 * how often the contracts, the law and the calendar say it was to happen, how often the journal says
 * it did, for how much, what became of the rest, and whether whoever it concerned read of it when
 * they next woke. Beside it, where the money went: over the town's edge, by firm, and in people's
 * hands as the days went by. It replays the journal of a stopped town from its first commit and
 * reads what its people were told; it changes nothing.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyOpenSocietyCommit,
  forEachCommittedRecord,
  initialOpenSocietyState,
  type OpenSocietyCommit,
  type OpenSocietyManifest,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import {
  firmSalesBetween,
  parseEnterprisePartyId,
  propertyRegistryOf,
  type WorldEvent,
} from '@aivilization/world';
import { residentDriverDirectory } from '../residentDriver';

type State = OpenSocietyRuntime['state'];
type Agreements = NonNullable<State['agreements']>;
type Obligation = Agreements['obligations'][string];
type AgreementLeg = Agreements['agreements'][string]['legs'][number];
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MONTH_MS = 30 * DAY_MS;
/** Told within so many of their wakes. */
const WAKES_TO_TELL = 3;

export type Due = {
  readonly what: string;
  due: number;
  done: number;
  cents: number;
  /** What became of the ones that were due and did not happen, or why none were due. */
  readonly rest: Record<string, number>;
  /** How many of what happened concerned somebody who woke after it, and how many read of it. */
  concerned: number;
  told: number;
  /** One that was not read of. */
  untold?: string;
};
export type MonthBooks = {
  readonly days: number;
  readonly dues: readonly Due[];
  /** Over the town's edge, in yuan. */
  readonly outside: Readonly<Record<string, number>>;
  /** With the neighbour towns, in yuan: + in, − out. */
  readonly neighbours: Readonly<Record<string, number>>;
  readonly firms: readonly {
    readonly id: string;
    readonly name: string;
    readonly trade: string;
    readonly status: string;
    readonly sales: number;
    readonly purchases: number;
    readonly wages: number;
    /** Money put in or taken out by its holders, taxes and rents: what the rest does not say. */
    readonly profit: number;
    readonly cash: number;
  }[];
  readonly cash: readonly {
    readonly day: number;
    readonly people: number;
    readonly low: number;
    readonly quarter: number;
    readonly middle: number;
    readonly upper: number;
    readonly top: number;
    /** The richest tenth's part of all cash and savings. */
    readonly topTenthShare: number;
    readonly penniless: number;
    readonly firmsCash: number;
    readonly treasury: number;
  }[];
};

type Happened = {
  readonly due: Due;
  readonly who: string;
  readonly at: number;
  readonly cents: number;
  /** What tells of it, where no sum does. */
  readonly words?: string;
};

export function monthOf(root: string): MonthBooks {
  const manifest = JSON.parse(
    readFileSync(join(root, 'manifest.json'), 'utf8'),
  ) as OpenSocietyManifest;
  const dues = new Map<string, Due>();
  const of = (what: string): Due => {
    let one = dues.get(what);
    if (one === undefined)
      dues.set(what, (one = { what, due: 0, done: 0, cents: 0, rest: {}, concerned: 0, told: 0 }));
    return one;
  };
  const but = (due: Due, why: string, times = 1) => {
    due.rest[why] = (due.rest[why] ?? 0) + times;
  };
  const happened: Happened[] = [];
  const paid = (
    what: string,
    who: readonly (string | undefined)[],
    at: number,
    cents: number,
    words?: string,
  ) => {
    const due = of(what);
    due.done += 1;
    due.cents += cents;
    for (const id of who)
      if (id !== undefined)
        happened.push({ due, who: id, at, cents, ...(words === undefined ? {} : { words }) });
  };
  /** The person a party is: themselves, or whoever runs the firm. */
  const personOf = (state: State, party: string): string | undefined => {
    const firm = parseEnterprisePartyId(party) ?? party;
    return state.world.enterprises[firm]?.ownerAgentId ?? (party === 'public' ? undefined : party);
  };

  let state = initialOpenSocietyState(manifest) as State;
  const opened = state.world.clock.now;
  const cash: MonthBooks['cash'][number][] = [];
  const neighbours: Record<string, number> = {};
  const wagesFirst = new Map<string, Obligation>();
  const paydays = new Map<string, number>();
  const endedAt = new Map<string, number>();
  const closedAt = new Map<string, number>();
  const cases = { filed: 0, ruled: 0, withdrawn: 0 };
  /** Jobs and leases signed before, by who signed them. */
  const signed = new Set<string>();

  const kindOf = (state_: State, { source, content }: Obligation): string => {
    if (source.kind === 'case') return '判决的赔付';
    if (source.kind === 'utility') return '欠下的水电费补缴';
    if (source.kind === 'support') return '孩子口粮欠账';
    if (source.kind === 'lease') return '欠下的地租补缴';
    if (source.kind === 'wage') return '离开的人没结的工钱';
    if (source.kind === 'opening') return '开镇时的欠账';
    if (content.kind === 'money' && content.deposit === true) return '退押金';
    const { templateId } = state_.agreements!.agreements[source.id] ?? {};
    if (templateId === 'rent') return '月租（住处和铺面）';
    if (templateId === 'loan') return '私人借款到期还';
    if (templateId === 'payment' || templateId === 'joint') return '分期付款';
    return `${templateId ?? '别的约定'}的付款`;
  };

  const look = (day: number) => {
    const { world } = state;
    const people = Object.keys(state.residents)
      .filter((id) => state.residents[id]!.gone === undefined && world.agents[id] !== undefined)
      .map((id) => world.agents[id]!.balance + (world.bank?.deposits[id] ?? 0))
      .sort((a, b) => a - b);
    if (people.length === 0) return;
    const at = (share: number) =>
      Math.round(people[Math.min(people.length - 1, Math.floor(share * people.length))]! / 100);
    const all = people.reduce((sum, one) => sum + one, 0);
    const top = people.slice(-Math.ceil(people.length / 10)).reduce((sum, one) => sum + one, 0);
    cash.push({
      day,
      people: people.length,
      low: at(0.1),
      quarter: at(0.25),
      middle: at(0.5),
      upper: at(0.75),
      top: at(0.9),
      topTenthShare: Math.round((100 * top) / Math.max(1, all)),
      penniless: people.filter((one) => one < 5_000).length,
      firmsCash: Math.round(
        Object.values(world.enterprises).reduce((sum, { balance }) => sum + balance, 0) / 100,
      ),
      treasury: Math.round((world.treasury ?? 0) / 100),
    });
  };
  look(0);

  /** What the clock brings at a month's end, judged on the town as it was before. */
  const monthEnds = (before: State, boundary: number) => {
    const policy = manifest.townDefinition?.enterprise.firms;
    const dividend = of('店的分红（每 30 天）');
    for (const enterprise of Object.values(before.world.enterprises)) {
      if (enterprise.status !== 'active' || policy === undefined) continue;
      if ((enterprise.retainedEarnings ?? 0) <= 0) but(dividend, '没有盈利');
      else if (enterprise.balance <= (policy.dividend?.minimumCashReserve ?? 0))
        but(dividend, '现金不到要留的底');
      else dividend.due += 1;
    }
    const tax = of('行业税（每 30 天）');
    const month = boundary / MONTH_MS;
    const terms = manifest.townDefinition?.w2?.sectorTax ?? manifest.townDefinition?.w1?.sectorTax;
    for (const firm of Object.values(before.world.enterprises)) {
      const line = terms?.items.find((one) => one.industryTag === firm.industryTag);
      if (firm.status !== 'active') continue;
      const sold = firmSalesBetween(before.world, firm.enterpriseId, (month - 1) * 30, month * 30);
      if (line === undefined || line.rate <= 0) but(tax, '这一行不收');
      else if (sold <= (line.threshold ?? 0)) but(tax, '营业额不到起征点');
      else tax.due += 1;
    }
  };

  const worldEvent = (before: State, event: WorldEvent, at: number) => {
    const firmOwner = (id: string) => personOf(before, id);
    if ((event.type as string) === 'EnterprisePieceBonusPaid') {
      const { workerId, bonusCents } = event.payload as unknown as {
        readonly workerId: string;
        readonly bonusCents: number;
      };
      of('计件奖金').due += 1;
      paid('计件奖金', [workerId], at, bonusCents, '计件奖金');
      return;
    }
    switch (event.type) {
      case 'LeaseRentDue': {
        const { lesseeId, rentPerPeriod } = event.payload;
        paid('镇上的地租（每 30 天）', [firmOwner(lesseeId)], at, rentPerPeriod ?? 0);
        break;
      }
      case 'LeaseBreached':
        but(of('镇上的地租（每 30 天）'), '付不起，记成欠账');
        break;
      case 'EnterpriseDividendPaid':
        if (event.payload.returnedCapital === undefined)
          paid(
            event.payload.paidAt % MONTH_MS === 0 ? '店的分红（每 30 天）' : '店主自己分的红',
            event.payload.payments.map(({ agentId }) => String(agentId)),
            at,
            event.payload.totalAmount,
          );
        break;
      case 'DividendTaxCharged':
        paid('分红税', [], at, event.payload.amount);
        of('分红税').due += 1;
        break;
      case 'SectorTaxCharged':
        paid('行业税（每 30 天）', [firmOwner(event.payload.payerId)], at, event.payload.amount);
        break;
      case 'SectorSubsidyPaid':
      case 'SectorSubsidyRefused':
        of('行业补贴').due += 1;
        if (event.type === 'SectorSubsidyPaid')
          paid('行业补贴', [firmOwner(event.payload.recipientId)], at, event.payload.amount);
        else but(of('行业补贴'), event.payload.reason);
        break;
      case 'DefinitionTransferPosted': {
        const { kind, amount, accountId } = event.payload;
        const [sector, id] = accountId.split(':');
        paid(
          kind === 'remittance' ? '在外家人的汇款（每 30 天）' : '上级拨款（每天）',
          sector === 'agent' ? [id] : [],
          at,
          amount,
        );
        break;
      }
      case 'TransferSchedulePosted':
        paid('养老金（每 30 天）', [event.payload.beneficiaryId], at, event.payload.amount);
        break;
      case 'PublicReliefSettled': {
        const { payments } = event.payload.settlement;
        const relief = of('救济金（每天，饿着的人）');
        relief.due += payments.length;
        for (const { residentId, paid: got } of payments)
          if (got > 0) paid(relief.what, [residentId], at, got);
          else but(relief, '公家没钱');
        break;
      }
      case 'LoanInstallmentCollected': {
        const { loanId, borrowerAgentId, cashPaid, depositSetOff, missedPayments } = event.payload;
        const pledged = Object.values(propertyRegistryOf(before.world).records).some(({ liens }) =>
          liens.some(({ lienId }) => lienId.includes(String(loanId))),
        );
        const due = of(pledged ? '房贷（每天扣）' : '银行贷款（每天扣）');
        if (missedPayments > 0) {
          but(due, '没够');
          of('房贷没够的那几期').due += pledged ? 1 : 0;
          if (pledged)
            paid('房贷没够的那几期', [String(borrowerAgentId)], at, cashPaid + depositSetOff);
        } else {
          due.done += 1;
          due.cents += cashPaid + depositSetOff;
        }
        due.due += 1;
        break;
      }
      case 'TimeWeightedDepositInterestPaid':
        for (const { amount } of event.payload.settlements) {
          of('存款利息（每天）').due += 1;
          if (amount > 0) paid('存款利息（每天）', [], at, amount);
          else but(of('存款利息（每天）'), '不满一分钱');
        }
        break;
      case 'NetworkUsageBilled': {
        const bills = of(event.payload.carrier === '水' ? '水费（每 2 天）' : '电费（每 2 天）');
        bills.due += 1;
        if (event.payload.unpaid === true) but(bills, '付不起，记成欠账');
        else
          paid(
            bills.what,
            [firmOwner(event.payload.payerAccountId ?? '')],
            at,
            event.payload.amount ?? 0,
          );
        break;
      }
      case 'ResidentStudyCommitted': {
        const { session } = event.payload.event;
        if (session.status !== 'active' || session.elapsedMs > 0) break;
        const { residentCents, treasuryCents } = session.terms.allocation;
        const course = of(residentCents > 0 ? '学费（自己出）' : '学费（镇上出）');
        course.due += 1;
        paid(course.what, [], at, residentCents > 0 ? residentCents : treasuryCents);
        break;
      }
      case 'ClinicFeeCharged':
        of('看病的挂号费').due += 1;
        paid('看病的挂号费', [], at, event.payload.amount);
        break;
      case 'GoodsSpoiled':
        paid('货物过期（每天）', [], at, 0);
        break;
      case 'ResidentOutworkWageSettled':
        of('外出打工的工钱（每天）').due += 1;
        paid('外出打工的工钱（每天）', [], at, 0);
        break;
      case 'PublicOfficesSettled':
        for (const { paid: got } of event.payload.settlement.salaries) {
          of('镇长法官的薪水（每天）').due += 1;
          if (got > 0) paid('镇长法官的薪水（每天）', [], at, got);
          else but(of('镇长法官的薪水（每天）'), '公家没钱');
        }
        break;
      case 'EnterpriseClosed':
        closedAt.set(event.payload.enterpriseId, at);
        break;
      default:
        break;
    }
  };

  const across = (event: WorldEvent) => {
    if (!('transactions' in event.payload)) return;
    const { transactions } = event.payload as {
      readonly transactions?: readonly {
        readonly reason: string;
        readonly entries: readonly {
          readonly account: { readonly accountId: string };
          readonly amount: number;
        }[];
      }[];
    };
    for (const { reason, entries } of transactions ?? [])
      for (const { account, amount } of entries)
        if (/town:|inter-town-carrier/u.test(account.accountId))
          neighbours[reason] = (neighbours[reason] ?? 0) - amount / 100;
  };

  forEachCommittedRecord(root, (commit: OpenSocietyCommit) => {
    const before = state;
    state = applyOpenSocietyCommit(before, commit) as State;
    const [from, to] = [before.world.clock.now, state.world.clock.now];
    for (let month = Math.floor(from / MONTH_MS) + 1; month * MONTH_MS <= to; month += 1)
      monthEnds(before, month * MONTH_MS);
    for (let day = Math.floor(from / DAY_MS) + 1; day * DAY_MS <= to; day += 1)
      if (day % 5 === 0) look(day);
    for (const event of commit.worldEvents ?? []) {
      worldEvent(before, event, event.occurredAt);
      across(event);
    }
    for (const event of commit.agreementEvents ?? []) {
      if (event.type === 'CaseChanged') {
        if (event.change === 'filed') cases.filed += 1;
        else if (event.change === 'ruled') {
          cases.ruled += 1;
          paid(
            '官司判下来',
            [event.case.filerId, event.case.respondentId].map((id) => personOf(state, id)),
            to,
            0,
            `[${event.case.id}] 已裁决`,
          );
        } else if (event.change === 'withdrawn') cases.withdrawn += 1;
      } else if (event.type === 'AgreementChanged' && event.change === 'accepted') {
        const { templateId, legs, proposerId, counterpartyIds } = event.agreement;
        const job = legs.some(({ kind }) => kind === 'employ');
        const lease = legs.some((leg) => leg.kind === 'act' && leg.operation === 'place.rent');
        if (!job && !lease && templateId !== 'rent') continue;
        const kind = job ? '雇工合同' : '租约';
        const key = `${kind}|${[proposerId, ...counterpartyIds].sort().join()}`;
        if (signed.has(key)) paid(`${kind}到期前后续签`, [], to, 0);
        signed.add(key);
      } else if (event.type === 'AgreementChanged' && event.change === 'ended') {
        const { id, legs, proposerId, counterpartyIds } = event.agreement;
        endedAt.set(id, to);
        if (event.by !== 'term') continue;
        const what = legs.some(({ kind }) => kind === 'employ') ? '雇工合同到期' : '租约到期';
        of(what).due += 1;
        of(`${what}前后续签`).due += 1;
        paid(
          what,
          [proposerId, ...counterpartyIds].map((party) => personOf(state, party)),
          to,
          0,
          `${id} 到期`,
        );
      } else if (event.type === 'ObligationChanged') {
        const { obligation, change } = event;
        if (obligation.content.kind === 'wages') {
          if (change === 'created') wagesFirst.set(obligation.id, obligation);
          else if (change === 'extended' || change === 'fulfilled') {
            paydays.set(obligation.id, (paydays.get(obligation.id) ?? 0) + 1);
            paid('合同工资到发薪日', [obligation.creditorId], to, 0);
          } else if (change === 'defaulted') but(of('合同工资到发薪日'), '过了宽限还欠着');
        } else if (change === 'fulfilled' && obligation.content.kind === 'money')
          paid(
            kindOf(state, obligation),
            [personOf(state, obligation.debtorId), personOf(state, obligation.creditorId)],
            to,
            obligation.content.amountCents,
          );
        else if (change === 'defaulted' && obligation.content.kind === 'money') {
          but(of(kindOf(state, obligation)), '过了宽限没付，违约');
          of('违约让两边都知道').due += 1;
          paid(
            '违约让两边都知道',
            [personOf(state, obligation.debtorId), personOf(state, obligation.creditorId)],
            to,
            obligation.content.amountCents,
          );
        }
      }
    }
  });
  const now = state.world.clock.now;
  if (now % (5 * DAY_MS) !== 0) look(Math.round((now / DAY_MS) * 10) / 10);

  // How often each was to happen, from the contracts and the calendar alone.
  const days = Math.floor(now / DAY_MS) - Math.floor(opened / DAY_MS);
  const months = Math.floor(now / MONTH_MS);
  for (const lease of Object.values(state.w1?.leases?.leases ?? {})) {
    if (lease.lessorId !== 'public') continue;
    const firm = state.world.enterprises[lease.lesseeId];
    // A firm that nobody took over closes with the death of its owner.
    const closed =
      closedAt.get(lease.lesseeId) ??
      (firm?.status === 'closed' ? state.residents[firm.ownerAgentId]?.gone?.at : undefined);
    const until = Math.min(now, lease.to, closed ?? Infinity);
    for (let at = lease.due.firstDueAt; at <= until; at += MONTH_MS)
      if (at >= lease.from) of('镇上的地租（每 30 天）').due += 1;
  }
  const rules = manifest.townDefinition?.w1?.transfers?.rules ?? [];
  of('上级拨款（每天）').due += days * rules.filter(({ cadence }) => cadence === 'daily').length;
  of('在外家人的汇款（每 30 天）').due +=
    months * rules.filter(({ cadence }) => cadence === 'monthly').length;
  for (const one of Object.values(state.lifeCourse?.retirements ?? {})) {
    if (one.pensionElsewhere === true) continue;
    const { residentId, retiredAt } = one;
    const until = Math.min(now, state.residents[residentId]?.gone?.at ?? Infinity);
    of('养老金（每 30 天）').due += Math.floor((until - retiredAt) / MONTH_MS) + 1;
  }
  of('货物过期（每天）').due += days;
  for (const [id, first] of wagesFirst) {
    const { content, source, dueAt } = first;
    if (content.kind !== 'wages') continue;
    const until = Math.min(now, endedAt.get(source.id) ?? Infinity);
    for (let at = dueAt; at <= until; at = Math.min(at + content.everyMs, content.until)) {
      of('合同工资到发薪日').due += 1;
      if (at >= content.until) break;
    }
    void id;
  }
  const { obligations = {}, agreements = {} } = state.agreements ?? {};
  for (const agreement of Object.values(agreements)) {
    if (agreement.decidedAt === undefined || !['accepted', 'ended'].includes(agreement.status))
      continue;
    const until = endedAt.get(agreement.id) ?? Infinity;
    agreement.legs.forEach((leg, index) => {
      for (const { at, id } of paymentsIn(agreement.id, leg, index)) {
        const one = obligations[id];
        // Paid before its day: by hand, or out of the estate of whoever owed it.
        const early = one?.status === 'fulfilled' && (at > now || at > until);
        if (early) but(of(kindOf(state, one)), '提前还清');
        if (!early && (at > now || at > until)) continue;
        const due = of(one === undefined ? '约定的付款没有立账' : kindOf(state, one));
        due.due += 1;
        if (one?.status === 'open') but(due, '宽限期里还没付');
        else if (one?.status === 'forgiven' || one?.status === 'discharged')
          but(due, '免了或随约定了结');
      }
    });
  }
  for (const one of Object.values(obligations))
    if (one.source.kind !== 'agreement' && one.content.kind === 'money' && one.dueAt <= now)
      of(kindOf(state, one)).due += 1;
  const suits = of('违约之后起诉');
  suits.due = Object.values(obligations).filter(
    ({ defaultedAt }) => defaultedAt !== undefined,
  ).length;
  suits.done = cases.filed;
  of('官司判下来').due = cases.filed;
  if (cases.withdrawn > 0) but(of('官司判下来'), '撤诉或随人了结', cases.withdrawn);
  const waiting = (state.agreements?.openCases ?? []).length;
  if (waiting > 0) but(of('官司判下来'), '还没判', waiting);

  toldOf(root, happened);
  const abroad = (name: keyof NonNullable<State['outsideBop']>['lifetime']) =>
    (state.outsideBop?.lifetime[name] ?? 0) / 100;
  return {
    days: Math.round((now / DAY_MS) * 100) / 100,
    dues: [...dues.values()],
    outside: {
      出口: abroad('exportInflowCents'),
      外来客人花的: abroad('visitorSpendInflowCents'),
      客人救急: abroad('rescueSpendInflowCents'),
      外出打工挣回: abroad('outworkRemittanceInflowCents'),
      '上级拨款、汇款、养老金': abroad('fiscalTransferInflowCents'),
      '别的进项（邻镇、搬来的人）': abroad('otherInflowCents'),
      口岸进货: -abroad('portImportOutflowCents'),
      网购: -abroad('onlineImportOutflowCents'),
      盖房进料: -abroad('housingImportOutflowCents'),
      公共工程: -abroad('publicWorksOutflowCents'),
      '别的出项（邻镇、路费、学费医药）': -abroad('otherOutflowCents'),
    },
    neighbours,
    firms: Object.values(state.world.enterprises).map((one) => ({
      id: one.enterpriseId,
      name: one.name,
      trade: one.industryTag ?? '-',
      status: one.status,
      sales: one.cumulativeSales / 100,
      purchases: one.cumulativePurchases / 100,
      wages: one.cumulativeWages / 100,
      profit: (one.retainedEarnings ?? 0) / 100,
      cash: one.balance / 100,
    })),
    cash,
  };
}

/** Every payment a leg comes to, with the obligation it is kept under. */
function paymentsIn(
  agreementId: string,
  leg: AgreementLeg,
  index: number,
): readonly { readonly at: number; readonly id: string }[] {
  if (leg.kind !== 'pay' || leg.due === undefined) return [];
  const { due, repeat } = leg;
  const id = `${agreementId}.${index + 1}`;
  return repeat === undefined
    ? [{ at: due, id }]
    : Array.from({ length: repeat.count }, (_, period) => ({
        at: due + period * repeat.everyMs,
        id: `${id}.${period + 1}`,
      }));
}

/** Whether each of these was in what the person read in their next wakes. */
function toldOf(root: string, happened: readonly Happened[]): void {
  const by = new Map<string, Happened[]>();
  for (const one of happened) by.set(one.who, [...(by.get(one.who) ?? []), one]);
  for (const [who, theirs] of by) {
    const directory = residentDriverDirectory(root, 'agent', who);
    if (!existsSync(directory)) continue;
    const wakes = readdirSync(directory)
      .filter((file) => /^turn-.*\.json$/u.test(file))
      .map((file) => {
        const { simulationTime, messages = [] } = JSON.parse(
          readFileSync(join(directory, file), 'utf8'),
        ) as {
          readonly simulationTime: number;
          readonly messages?: readonly { readonly role: string; readonly content?: string }[];
        };
        return {
          at: simulationTime,
          text: messages
            .filter(({ role }) => role !== 'assistant')
            .map(({ content }) => content ?? '')
            .join('\n')
            .replace(/(?<=\d),(?=\d{3})/gu, ''),
        };
      })
      .sort((a, b) => a.at - b.at);
    /** What came of one kind before the wake that tells it: it is told as one sum. */
    const sums = new Map<string, number>();
    const firstAfter = (at: number) => wakes.findIndex((wake) => wake.at >= at);
    for (const { due, at, cents } of theirs) {
      const key = `${due.what}|${firstAfter(at)}`;
      sums.set(key, (sums.get(key) ?? 0) + cents);
    }
    const says = (text: string, cents: number) =>
      new RegExp(`(?<![\\d.])${String(cents / 100).replace('.', '\\.')}0?(?!\\d|\\.\\d)`, 'u').test(
        text,
      );
    for (const { due, at, cents, words } of theirs) {
      const first = firstAfter(at);
      if (first < 0) continue;
      const next = wakes.slice(first, first + WAKES_TO_TELL);
      const together = sums.get(`${due.what}|${first}`)!;
      due.concerned += 1;
      const reads = (text: string) =>
        words === undefined
          ? cents === 0 || says(text, cents) || says(text, together)
          : text.includes(words);
      if (next.some(({ text }) => reads(text))) due.told += 1;
      else due.untold ??= `${who} 第 ${(at / DAY_MS + 1).toFixed(2)} 天 ${cents / 100} 元`;
    }
  }
}

export function monthText({ days, dues, outside, neighbours, firms, cash }: MonthBooks): string {
  const yuan = (value: number) => Math.round(value).toLocaleString('en-US');
  const flows = (all: Readonly<Record<string, number>>) =>
    Object.entries(all)
      .filter(([, value]) => Math.round(value) !== 0)
      .map(([name, value]) => `${name} ${value > 0 ? '+' : ''}${yuan(value)}`)
      .join('；');
  return [
    `过了 ${days} 天`,
    '该发生 / 发生了 / 金额（元）/ 当事人看到',
    ...dues.map(({ what, due, done, cents, rest, concerned, told, untold }) =>
      [
        `${what}：${due} / ${done} / ${yuan(cents / 100)} / ${concerned === 0 ? '-' : `${told}/${concerned}`}`,
        ...Object.entries(rest).map(([why, times]) => `${why} ${times}`),
        ...(untold === undefined ? [] : [`没看到的例子：${untold}`]),
      ].join('；'),
    ),
    `镇外：${flows(outside)}`,
    `邻镇：${flows(neighbours)}`,
    '店（卖出 / 进货 / 工钱 / 攒下的盈亏 / 现金）：',
    ...[...firms]
      .sort((a, b) => b.profit - a.profit)
      .map(
        (one) =>
          `  ${one.name}（${one.trade}${one.status === 'active' ? '' : '，关了'}）${[one.sales, one.purchases, one.wages, one.profit, one.cash].map(yuan).join(' / ')}`,
      ),
    '居民现金加存款（人数；第 10、25、50、75、90 百分位；最富一成占比；不到 50 元的人）｜店里现金｜公家',
    ...cash.map(
      (one) =>
        `  第 ${one.day} 天末：${one.people} 人；${[one.low, one.quarter, one.middle, one.upper, one.top].map(yuan).join(' ')}；${one.topTenthShare}%；${one.penniless} 人｜${yuan(one.firmsCash)}｜${yuan(one.treasury)}`,
    ),
  ].join('\n');
}
