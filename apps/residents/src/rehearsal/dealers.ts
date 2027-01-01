/**
 * Some residents of the rehearsal have something to see through: a shopkeeper and somebody without
 * work (one job that is confirmed, one nobody confirms, which goes to the judge), two shopkeepers
 * over goods, three who sign one table of payments, and those who build (`builders.ts`). They make their offers themselves; every answer, confirmation,
 * claim and ruling is a call their own brief wrote out. Where a brief does not write it, or the
 * call does nothing, the deal stops there and the rehearsal says so.
 */
import { DEAL_FORMS, legalCapacityOf, type OpenSocietyRuntime } from '@aivilization/worker';
import { livesInTown } from '@aivilization/world';
import { buildersOf } from './builders';
import { mistakesOf } from './mistakes';
import { newcomersOf } from './newcomers';
import type { Because, Call, Move } from './follower';
import type { Way } from './slips';
import { writtenCalls } from './writtenCalls';

type State = OpenSocietyRuntime['state'];
export type Step = {
  /** A resident, or `judge` or `mayor`: whoever holds that office now. */
  readonly who: string;
  /** Whoever it turned out to be; `who` only says what they are. */
  readonly whoNow?: (state: State) => string | undefined;
  /** What this step brings about; the next one waits for it. */
  readonly brings: string;
  readonly reached: (state: State) => boolean;
  /** The record whose settlement moved money with this step, and into whose hands. */
  readonly paid?: (state: State) => { readonly ref: string | undefined; readonly to: string };
} &
  /** Nothing: there is only waiting to be done. */
  (| {
        readonly call: (state: State) => Call | undefined;
        /** How they put it the first time, as somebody did in a real run, and what is wrong with it. */
        readonly atFirst?: (state: State) =>
          | {
              readonly call: Call;
              readonly way: Way;
              readonly about: string;
              /** What they are after, where that argument is not in what they mean. */
              readonly value?: string;
            }
          | undefined;
      }
    /** The call as the resident's own brief writes it. */
    | { readonly written: (state: State) => RegExp }
  );
export type Deal = {
  readonly name: string;
  readonly steps: readonly Step[];
  /** Time enough for it, in hours from the founding. */
  readonly hours: number;
  /** What the resident writes where a call leaves something open. */
  readonly fills: Readonly<Record<string, unknown>>;
};

export const agreementOf = (state: State, proposerId: string, template: string) =>
  Object.values(state.agreements?.agreements ?? {}).find(
    (one) => one.proposerId === proposerId && one.templateId === template,
  );
export const obligationOf = (state: State, proposerId: string, template: string, part: string) => {
  const agreement = agreementOf(state, proposerId, template);
  return agreement === undefined
    ? undefined
    : state.agreements?.obligations[`${agreement.id}.${part}`];
};
const caseOver = (state: State, obligationId: string | undefined) =>
  Object.values(state.agreements?.cases ?? {}).find(
    ({ subject }) => subject.kind === 'obligation' && subject.id === obligationId,
  );
export const isAt = (state: State, id: string, place: string | undefined) =>
  place !== undefined &&
  state.world.agents[id]?.locationId === place &&
  state.world.transitByAgent?.[id] === undefined;
/** Who holds an office now. */
export const holderOf = (state: State, office: string): string | undefined =>
  state.world.publicGovernance?.authority.offices?.seats[office]?.holder?.residentId;
// With a judge in office from the first evening, a day and a half is enough.
export const SETTLED = { hours: 30, fills: { text: '活干完了。' } };
/** Of age, and living here: a town knows its people's relatives in the others too. */
export const isAdultHere = (state: State, id: string): boolean =>
  legalCapacityOf(state, id) === 'full' && livesInTown(state.world, id) === undefined;

/** One offers it, and the other agrees by the call their own brief writes. */
export const offer = (
  who: string,
  signs: string,
  template: keyof typeof DEAL_FORMS,
  args: Readonly<Record<string, unknown>>,
): readonly Step[] => {
  const { form } = DEAL_FORMS[template];
  return [
    {
      who,
      brings: '提出约定',
      reached: (now) => agreementOf(now, who, form) !== undefined,
      call: () => ({
        name: 'propose_agreement',
        args: { template, to_person: signs, ...args },
      }),
    },
    {
      who: signs,
      brings: '对方答应',
      reached: (now) => agreementOf(now, who, form)?.status === 'accepted',
      written: (now) =>
        new RegExp(`ref_id="${agreementOf(now, who, form)?.id}", answer="accept"`, 'u'),
    },
  ];
};

/** The deals of this town, between people who are there from its founding. */
export function dealsOf(runtime: OpenSocietyRuntime): readonly Deal[] {
  const { state } = runtime;
  const { enterprises, agents } = state.world;
  const all = Object.values(enterprises);
  const shops = all.filter(
    (one) =>
      one.status === 'active' &&
      one.placeId !== undefined &&
      legalCapacityOf(state, String(one.ownerAgentId)) === 'full' &&
      all.filter((other) => other.ownerAgentId === one.ownerAgentId).length === 1,
  );
  const most = (shop: (typeof shops)[number]) =>
    Object.entries(shop.inventory).sort(([, a], [, b]) => b - a)[0] ?? ['', 0];
  const [seller, buyer, employer] = shops.sort((a, b) => most(b)[1] - most(a)[1]);
  const hand = Object.keys(agents)
    .sort()
    .find(
      (id) =>
        agents[id]!.job === null &&
        isAdultHere(state, id) &&
        !all.some((one) => String(one.ownerAgentId) === id),
    );
  if (seller === undefined || buyer === undefined || employer === undefined || hand === undefined)
    return [];
  const [sellerId, buyerId, boss] = [seller, buyer, employer].map((one) =>
    String(one.ownerAgentId),
  ) as [string, string, string];
  const go = (who: string, place: string): Step => ({
    who,
    brings: `${who} 到了 ${place}`,
    reached: (now) => isAt(now, who, place),
    call: () => ({ name: 'go_to', args: { destination: place } }),
  });
  const shop = employer.placeId!;
  const job = { text: '洗菜、打下手', amount_yuan: 5, place_id: shop, due_time: '1 小时后' };
  const first = (now: State) => obligationOf(now, boss, 'paid_task', '1');
  const second = (now: State) => obligationOf(now, hand, 'paid_task', '1');
  const [commodity] = most(seller);
  // Three who run no shop share one agreement: who pays whom and when, signed by all. The building
  // sites hire from the head of this list and find their customers at its end (`builders.ts`):
  // nobody can be at the meeting and at work.
  const three = Object.keys(agents)
    .sort()
    .filter((id) => isAdultHere(state, id) && !all.some((one) => String(one.ownerAgentId) === id))
    .slice(0, -3)
    .filter((id) => id !== hand && agents[id]!.balance >= 5_000)
    .slice(-3);
  return [
    ...(three.length < 3 ? [] : [signedByThree(three as [string, string, string])]),
    {
      ...SETTLED,
      name: '临时工：先一次确认付钱，再一次没人确认、去讨',
      steps: [
        go(boss, shop),
        go(hand, shop),
        ...offer(boss, hand, 'pay_for_task', job),
        {
          who: boss,
          brings: '老板确认，工钱付了',
          reached: (now) => first(now)?.status === 'fulfilled',
          paid: (now) => ({ ref: first(now)?.id, to: hand }),
          written: (now) => new RegExp(`ref_id="${first(now)?.id}", answer="confirm"`, 'u'),
        },
        ...offer(hand, boss, 'do_task', job),
        {
          who: hand,
          brings: '到期没人确认，起诉讨工钱',
          reached: (now) => caseOver(now, second(now)?.id) !== undefined,
          written: (now) => new RegExp(`action="file", against="${second(now)?.id}"`, 'u'),
        },
        {
          who: boss,
          brings: '老板答辩',
          reached: (now) => caseOver(now, second(now)?.id)?.answer !== undefined,
          written: (now) =>
            new RegExp(`action="answer", case_id="${caseOver(now, second(now)?.id)?.id}"`, 'u'),
        },
        {
          who: 'judge',
          brings: '法官判了，工钱付了',
          reached: (now) => caseOver(now, second(now)?.id)?.status === 'ruled',
          paid: (now) => ({ ref: caseOver(now, second(now)?.id)?.id, to: hand }),
          written: (now) =>
            new RegExp(
              `action="rule", case_id="${caseOver(now, second(now)?.id)?.id}".*transfer`,
              'u',
            ),
        },
      ],
    },
    {
      ...SETTLED,
      name: '供货：交了货，付了钱',
      steps: [
        go(buyerId, buyer.placeId!),
        go(sellerId, buyer.placeId!),
        ...offer(sellerId, buyerId, 'sell', {
          to_person: buyer.enterpriseId,
          text: `${commodity}一次两份，每份一块，明天再送一次，货到付钱。`,
          as_enterprise_id: seller.enterpriseId,
          commodity,
          quantity: 2,
          amount_yuan: 2,
          due_time: '2 小时后',
          every_days: 1,
          times: 2,
        }),
        {
          who: sellerId,
          brings: '第一批货到了，钱付了',
          reached: (now) => obligationOf(now, sellerId, 'sale', '1.1')?.status === 'fulfilled',
          paid: (now) => ({
            ref: obligationOf(now, sellerId, 'sale', '1.1')?.id,
            to: `enterprise:${seller.enterpriseId}`,
          }),
          call: () => ({ name: 'wait_until', args: { summary: '等交货', until_time: '1 小时后' } }),
        },
      ],
    },
  ];
}

const MEETING_PLACE = 'county-gate';

/** One puts the table to the two others; each signs what they read; the clock pays each row. */
function signedByThree([proposer, second, third]: readonly [string, string, string]): Deal {
  // Whoever comes first may have walked on when the last one arrives: they come back.
  const missing = (state: State) =>
    [proposer, second, third].find((id) => !isAt(state, id, MEETING_PLACE));
  const signed = (state: State) =>
    Object.values(state.agreements?.agreements ?? {}).find(
      (one) => one.proposerId === proposer && one.counterpartyIds.length === 2,
    );
  const signs = (who: string): Step => ({
    who,
    brings: '看过整张付款表，签了',
    reached: (now) => signed(now)?.signedIds?.includes(who) === true,
    written: (now) => new RegExp(`ref_id="${signed(now)?.id}", answer="accept"`, 'u'),
  });
  const paidTo = (row: string, to: string): Step => {
    const owed = (now: State) => now.agreements?.obligations[`${signed(now)?.id}.${row}`];
    return {
      who: to,
      brings: `付款表第 ${row} 笔到期，钱到了`,
      reached: (now) => owed(now)?.status === 'fulfilled',
      paid: (now) => ({ ref: owed(now)?.id, to }),
      call: () => ({ name: 'wait_until', args: { summary: '等到期', until_time: '1 小时后' } }),
    };
  };
  const row = (from_person: string, to_person: string, amount_yuan: number, due_time: string) => ({
    from_person,
    to_person,
    amount_yuan,
    due_time,
  });
  return {
    ...SETTLED,
    name: '三个人签同一张付款表：签齐了才算，到期各付各的',
    steps: [
      {
        who: proposer,
        whoNow: (now) => missing(now) ?? proposer,
        brings: '三个人到齐，提出约定',
        reached: (now) => signed(now) !== undefined,
        call: (now) =>
          missing(now) !== undefined
            ? { name: 'go_to', args: { destination: MEETING_PLACE } }
            : {
                name: 'propose_agreement',
                args: {
                  template: 'joint',
                  to_person: `${second}、${third}`,
                  text: '钱先给我用，明天起我按这张表还你们；谁家有急事先说一声。',
                  payments: [
                    row(second, proposer, 5, '5 小时后'),
                    row(third, proposer, 4, '5 小时后'),
                    { ...row(proposer, second, 2.5, '7 小时后'), every_days: 1, times: 2 },
                    { ...row(proposer, third, 2, '7 小时后'), every_days: 1, times: 2 },
                  ],
                },
              },
      },
      signs(second),
      signs(third),
      paidTo('1', proposer),
      paidTo('2', proposer),
      paidTo('3.1', second),
      paidTo('4.1', third),
    ],
  };
}

/** What the people of a town that stands alone see through between them. */
export function townDeals(runtime: OpenSocietyRuntime): readonly (() => readonly Deal[])[] {
  const settling = [...dealsOf(runtime), ...newcomersOf(runtime), ...mistakesOf(runtime)];
  return [() => settling, buildersOf(runtime)];
}

/** Plays the deals: whose turn it is, and what they do. */
export class Dealers {
  private readonly progress = new Map<Deal, number>();
  private readonly tries = new Map<Step, number>();
  /** Each source is asked again whenever it matters: a deal may begin as the town goes on. */
  constructor(
    private readonly runtime: OpenSocietyRuntime,
    private readonly sources: readonly (() => readonly Deal[])[],
  ) {}
  private get deals(): readonly Deal[] {
    return this.sources.flatMap((source) => source());
  }

  private stepOf(deal: Deal): Step | undefined {
    // What was reached once stays so: people walk on after they met, goods are sold.
    const { state } = this.runtime;
    let next = this.progress.get(deal) ?? 0;
    for (const [at, step] of deal.steps.entries())
      if (at >= next && step.reached(state)) next = at + 1;
    this.progress.set(deal, next);
    return deal.steps[next];
  }

  /** Whether this resident has a part in a deal that is not over, and lives for that meanwhile. */
  has(actorId: string): boolean {
    return this.deals.some(
      (deal) =>
        this.stepOf(deal) !== undefined && deal.steps.some((step) => this.is(step, actorId)),
    );
  }

  /** What they do next about it, if it is their turn; `brief` is what this wake opened with. */
  next(actorId: string, brief: string): Move | undefined {
    for (const deal of this.deals) {
      const step = this.stepOf(deal);
      if (step === undefined || !this.is(step, actorId)) continue;
      if ('call' in step) {
        const call = step.call(this.runtime.state);
        if (call === undefined) continue;
        const wrong = this.tries.has(step) ? undefined : step.atFirst?.(this.runtime.state);
        if (wrong === undefined) return call;
        this.tries.set(step, 1);
        const { way, about, value = call.args[about] } = wrong;
        const is = { way, about, meant: call, value, mustAsk: false };
        return { ...wrong.call, slip: { is, meant: [call] } };
      }
      const pattern = step.written(this.runtime.state);
      const written = writtenCalls(brief).find((call) => pattern.test(call.text));
      if (written === undefined || (this.tries.get(step) ?? 0) >= 3) continue;
      this.tries.set(step, (this.tries.get(step) ?? 0) + 1);
      const args = {
        ...written.args,
        ...Object.fromEntries(
          written.holes.filter(Boolean).map((hole): [string, unknown] => [
            hole,
            // No two say the same: whose words are whose can be told.
            hole === 'text'
              ? `我是 ${actorId}。${String(deal.fills[hole] ?? '照办')}`
              : (deal.fills[hole] ?? '照办'),
          ]),
        ),
      };
      const because: Because = { written, source: brief, filled: written.holes.length > 0 };
      return { name: written.name, args, because };
    }
    return undefined;
  }

  /** The deals that never came to their end in `hours`, and what did not happen. */
  unfinished(hours: number): readonly {
    readonly deal: string;
    readonly who: string;
    readonly missing: string;
  }[] {
    const { state, journal } = this.runtime;
    // What the ledger says was paid, by the record it settled.
    const paid = new Set(
      journal.commits
        .flatMap((commit) => commit.worldEvents ?? [])
        .flatMap((event) =>
          event.type === 'ResidentAgreementSettled'
            ? event.payload.transfers.map(({ to }) => `${event.payload.ref}>${to ?? ''}`)
            : [],
        ),
    );
    return this.deals.flatMap((deal) => {
      if (hours < deal.hours) return [];
      const next = this.stepOf(deal);
      const unpaid = deal.steps.find((step) => {
        const due = step.paid?.(state);
        return due !== undefined && !paid.has(`${due.ref ?? ''}>${due.to}`);
      });
      const step = next ?? unpaid;
      return step === undefined
        ? []
        : [
            {
              deal: deal.name,
              who: this.whoOf(step) ?? '-',
              missing: next === undefined ? `${step.brings}（账上没有这笔钱）` : step.brings,
            },
          ];
    });
  }

  private whoOf = ({ who, whoNow }: Step) =>
    whoNow !== undefined
      ? whoNow(this.runtime.state)
      : who === 'judge' || who === 'mayor'
        ? holderOf(this.runtime.state, who)
        : who;
  private is = (step: Step, actorId: string) => this.whoOf(step) === actorId;
}
