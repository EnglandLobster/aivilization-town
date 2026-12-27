/**
 * What holds for anybody in any town, whatever happened there. Each is checked by what comes of it,
 * not by how the town goes about it: a copy of the town is taken, and in it somebody tries for days
 * to get what is theirs, with nobody else lifting a hand. No law knows a mechanism by name beyond
 * the plain call that asks for it, so a new way to be bound, to pay or to own is held to them too.
 */
import type { OpenToolResult } from '@aivilization/agent-runtime';
import { caseJudgeOf, type OpenSocietyRuntime } from '@aivilization/worker';
import {
  BUILDERS_PARTY,
  industryStateOf,
  isAlive,
  isAgentOnOutwork,
  serviceStateOf,
  sharesOf,
  resolveAgentResidenceLocationId,
} from '@aivilization/world';
import { layoutResidentBrief } from '../brainInput/residentBrief';
import { brainRng, type BrainRng } from '../brains/random';
import { nextOf, type Call } from '../rehearsal/follower';
import { holdingsOf, townTime, type Holdings } from '../rehearsal/truth';
import { writtenCalls } from '../rehearsal/writtenCalls';
import { formatTownReceipt, refusalCode } from '../residentAgentReceipt';
import { HOUR_MS, type County } from '../county';
import { adultsIn, canAct, carriedOut, homeOf, isFree } from './moves';

type State = OpenSocietyRuntime['state'];

export const LAWS = {
  books: '钱和货守恒，一件事只记一次，断电重来还是同一个镇',
  told: '镇上叫人做的照着做得成，说的原因是真的',
  home: '住户进得了自己家',
  agreed: '都答应了的事，不因为一方不在场就办不成',
  out: '一直生效的约束，不靠对方点头也有办法了结',
  sides: '有效的约定和欠账两边都还在，钱、货、存款、贷款和店都有主',
  paid: '付了钱的东西拿得到，不然拿得回钱',
  goods: '有的东西卖得掉、买得到、用得上',
} as const;
export type Law = keyof typeof LAWS;
export type Fault = {
  readonly law: Law;
  /** What is wrong, without the particulars: equal keys are one fault met again. */
  readonly key: string;
  readonly who: string;
  readonly when: string;
  readonly told: string;
  readonly fact: string;
};

/** One wake: they read their brief, make one call and go. */
export type Answer = {
  readonly brief: string;
  readonly raw: OpenToolResult;
  readonly ok: boolean;
  readonly text: string;
  readonly code: string | undefined;
  readonly before: Holdings;
  readonly after: Holdings;
};
export function wake(
  runtime: OpenSocietyRuntime,
  who: string,
  requestId: string,
  choose: (brief: string) => Call,
  twice = false,
): Answer & { readonly call: Call; readonly again?: Holdings } {
  runtime.beginTurn(who);
  const context = runtime.context(who) as Readonly<Record<string, unknown>>;
  const brief = layoutResidentBrief({ mode: 'wake', context }).text;
  const call = choose(brief);
  const before = holdingsOf(runtime.state, who);
  const request = { requestId, name: call.name, arguments: { ...call.args } };
  const raw = runtime.invoke(who, request);
  const after = holdingsOf(runtime.state, who);
  const again = twice ? (runtime.invoke(who, request), holdingsOf(runtime.state, who)) : undefined;
  if (runtime.state.residents[who]?.activeTurnId !== undefined)
    runtime.finishTurn(who, { summary: '办到这里' });
  const { ok, content: text } = formatTownReceipt(call.name, raw, call.args);
  return {
    brief,
    call,
    raw,
    ok,
    text,
    code: ok ? undefined : (refusalCode(text) ?? '?'),
    before,
    after,
    ...(again === undefined ? {} : { again }),
  };
}

/** Somebody after something: what they ask for as things stand, until they have it. */
export type Pursuit = {
  readonly who: string;
  readonly wants: (state: State, brief: string) => Call | undefined;
  readonly has: (state: State) => boolean;
  /** They have it once the town does what they ask. */
  readonly asked?: true;
};
let trials = 0;

/**
 * A copy of a town in which some people pursue something and nobody else does anything. Whoever is
 * refused does what the refusal says and asks again; whoever is not free waits. What is left at the
 * end are the last words of those who never got there.
 */
export class Trial {
  private readonly rng: BrainRng;
  private readonly id = `trial-${(trials += 1)}`;
  private calls = 0;
  constructor(
    readonly county: County,
    private readonly name: string,
  ) {
    this.rng = brainRng(`trial|${name}|${county.now}`);
  }
  get runtime(): OpenSocietyRuntime {
    return this.county.town(this.name);
  }
  get state(): State {
    return this.runtime.state;
  }
  ask(who: string, choose: (brief: string) => Call): Answer {
    return wake(this.runtime, who, `${this.id}-${(this.calls += 1)}`, choose);
  }
  async pursue(
    pursuits: readonly Pursuit[],
    hours: number,
    every: number,
    /** What the town's own people of office do about it meanwhile. */
    meanwhile: () => void = () => undefined,
  ): Promise<ReadonlyMap<Pursuit, string>> {
    const left = new Map(pursuits.map((one) => [one, '还没轮到问'] as [Pursuit, string]));
    for (let hour = 0; ; hour += every) {
      for (const one of left.keys()) {
        if (one.has(this.state)) left.delete(one);
        else if (this.isFree(one.who)) {
          const { words, done } = this.attempt(one);
          if (done || one.has(this.state)) left.delete(one);
          else if (words !== undefined) left.set(one, words);
        }
      }
      if (left.size === 0 || hour >= hours) return left;
      meanwhile();
      await this.county.pass(every);
    }
  }
  isFree(who: string): boolean {
    return isFree(this.state, who);
  }
  /** Asks, and does what a refusal says to do first, a few steps deep. */
  private attempt({ who, wants, has, asked }: Pursuit): {
    readonly words: string | undefined;
    readonly done: boolean;
  } {
    let words: string | undefined;
    for (let step = 0; step < 4 && this.isFree(who); step += 1) {
      const wish = this.wishOf(who, wants);
      if (wish === undefined) return { words, done: false };
      const answer = this.ask(who, () => wish);
      words = `${wish.name}(${JSON.stringify(wish.args)})\n${answer.text}`;
      if (answer.ok && (asked === true || has(this.state))) return { words, done: true };
      if (answer.ok) continue;
      const [advice] = writtenCalls(nextOf(answer.text) ?? '').filter(
        ({ name }) => name !== 'query_table',
      );
      const does =
        advice === undefined
          ? undefined
          : carriedOut(advice, { runtime: this.runtime, me: who, other: who, rng: this.rng });
      if (does === undefined) return { words, done: false };
      this.ask(who, () => does);
    }
    return { words, done: false };
  }
  private wishOf(who: string, wants: Pursuit['wants']): Call | undefined {
    const context = this.runtime.context(who) as Readonly<Record<string, unknown>>;
    return wants(this.state, layoutResidentBrief({ mode: 'wake', context }).text);
  }
}

/** What a law finds in one town of a county, trying it out in copies. */
type Reckoning = (trial: Trial, rng: BrainRng) => Promise<readonly Fault[]>;
const isAwayFromHome = (state: State, id: string): boolean => {
  const agent = state.world.agents[id];
  const home = agent && resolveAgentResidenceLocationId(state.world, agent);
  return home != null && agent!.locationId !== home;
};
export const goHome = (who: string): Pursuit => ({
  who,
  wants: (state) => {
    const intent = state.residents[who]?.body?.intent;
    if (intent?.status === 'active') return undefined;
    return {
      name: 'go_to',
      args: { destination: String(state.world.agents[who]!.residenceLocationId) },
    };
  },
  // Who died, left or gave up the home on the way is after it no more.
  has: (state) =>
    !canAct(state, who) || isAgentOnOutwork(state.world, who) || !isAwayFromHome(state, who),
});

/** One after the other, so that nobody makes room for them by going home as well. */
const homes: Reckoning = async (trial, rng) => {
  const found: Fault[] = [];
  const out = Object.keys(trial.state.world.agents)
    .filter((id) => canAct(trial.state, id) && isAwayFromHome(trial.state, id))
    .filter((id) => !isAgentOnOutwork(trial.state.world, id));
  for (let n = 0; n < 4 && out.length > 0; n += 1) {
    const [who] = out.splice(rng.int(0, out.length - 1), 1) as [string];
    const [words] = (await trial.pursue([goHome(who)], 24, 2)).values();
    const agent = trial.state.world.agents[who];
    if (words !== undefined)
      found.push({
        law: 'home',
        key: `一天多了还进不了家：${codeIn(words)}`,
        who,
        when: townTime(trial.state.world.clock.now),
        told: words,
        fact: `家在 ${String(agent?.residenceLocationId)}，人在 ${String(agent?.locationId)}`,
      });
  }
  return found;
};
/** The code of the refusal in somebody's last words. */
export const codeIn = (words: string): string =>
  /Error \[([^\]]*)\]/u.exec(words)?.[1] ?? '没有被拒绝';

/** What still binds somebody to a person who is no more, or to a firm that has closed. */
export function withoutASide({
  world,
  agreements,
  residents,
}: State): readonly { readonly what: string; readonly id: string; readonly gone: string }[] {
  const isThere = (id: string) => {
    // Whoever built the ordinary houses is outside the town, and stays there.
    if (id === BUILDERS_PARTY) return true;
    const firm = world.enterprises[id.replace(/^enterprise:/u, '')];
    return id === 'public' || isAlive(world, id) || (firm && firm.status !== 'closed');
  };
  const { deposits = {}, loans = {} } = world.bank ?? {};
  return [
    ...Object.values(agreements?.agreements ?? {})
      .filter(({ status, counterpartyIds }) => status === 'accepted' && counterpartyIds.length < 2)
      .map(({ id, templateId = '约定', proposerId, counterpartyIds }) => ({
        what: templateId,
        id,
        on: [proposerId, ...counterpartyIds],
      })),
    ...(agreements?.openObligations ?? [])
      .map((id) => agreements!.obligations[id]!)
      .filter(({ status }) => status === 'open')
      .map(({ id, source, content, debtorId, creditorId }) => ({
        what: `${source.kind} 的 ${content.kind}`,
        id,
        on: [debtorId, creditorId],
      })),
    ...(agreements?.openCases ?? [])
      .map((id) => agreements!.cases[id]!)
      .map(({ id, filerId, respondentId }) => ({ what: '案子', id, on: [filerId, respondentId] })),
    ...Object.values(world.agents)
      .filter(({ balance, inventory }) => balance >= 1 || Object.keys(inventory).length > 0)
      .map(({ agentId }) => ({ what: '钱包', id: agentId, on: [agentId] })),
    ...Object.entries(deposits)
      .filter(([, cents]) => cents >= 1)
      .map(([id]) => ({ what: '存款', id, on: [id] })),
    ...Object.values(loans)
      .filter(({ status }) => status === 'active')
      .map(({ loanId, borrowerAgentId }) => ({ what: '贷款', id: loanId, on: [borrowerAgentId] })),
    ...Object.values(world.enterprises)
      .filter(({ status, ownerAgentId }) => status === 'active' && residents[ownerAgentId])
      .map(({ enterpriseId, ownerAgentId }) => ({
        what: '店',
        id: enterpriseId,
        on: [ownerAgentId],
      })),
  ].flatMap(({ what, id, on }) =>
    on.filter((one) => !isThere(one)).map((gone) => ({ what, id, gone })),
  );
}

/** Something that goes on binding somebody: what it is, who is in it, and whether it still does. */
type Bond = {
  readonly what: string;
  readonly id: string;
  readonly parties: readonly string[];
  readonly binds: (state: State, who: string) => boolean;
  /** What asks to be let out of it. */
  readonly leave: (who: string) => Call;
};
const sue = (against: string): Call => ({
  name: 'court_case',
  args: { action: 'file', against, text: '我不想再继续了，对方不理我，请法官了结。' },
});

export function bondsOf(state: State): readonly Bond[] {
  const { agreements, world, households } = state;
  const agreed = Object.values(agreements?.agreements ?? {}).flatMap((one): Bond[] => {
    if (one.status !== 'accepted') return [];
    const job = one.legs.find((leg) => leg.kind === 'employ');
    const parties = [one.proposerId, ...one.counterpartyIds];
    const bond: Bond = {
      what: one.templateId ?? one.legs.map(({ kind }) => kind).join('+'),
      id: one.id,
      parties,
      binds: (now) =>
        job?.kind === 'employ'
          ? now.world.enterprises[job.enterpriseId]?.employeeAgentIds.some(
              (id) => String(id) === job.to,
            ) === true
          : Object.values(now.agreements?.obligations ?? {}).some(
              ({ source, status, dueAt, content }) =>
                source.kind === 'agreement' &&
                source.id === one.id &&
                status === 'open' &&
                dueAt > now.world.clock.now &&
                !(content.kind === 'money' && content.deposit === true),
            ) ||
            // With one of the two dead nothing is owed any more: whoever is there may go.
            (now.agreements?.agreements[one.id]?.status === 'accepted' &&
              Object.values(serviceStateOf(now.world).useRights).some(
                (right) =>
                  right.agreementId === one.id &&
                  right.status === 'active' &&
                  right.to > now.world.clock.now,
              )),
      leave: (who) =>
        job?.kind !== 'employ'
          ? sue(one.id)
          : who === job.to
            ? { name: 'job_employment', args: { action: 'leave', firm_id: job.enterpriseId } }
            : {
                name: 'job_employment',
                args: { action: 'layoff', employee_id: job.to, firm_id: job.enterpriseId },
              },
    };
    return bond.binds(state, one.proposerId) ? [bond] : [];
  });
  const firms = Object.values(world.enterprises).flatMap((firm): Bond[] => {
    const parties = sharesOf(firm).map(({ id }) => id);
    return firm.status !== 'active' || parties.length < 2
      ? []
      : [
          {
            what: 'partners',
            id: firm.enterpriseId,
            parties,
            binds: (now, who) => {
              const then = now.world.enterprises[firm.enterpriseId];
              const holders = then?.status === 'active' ? sharesOf(then).map(({ id }) => id) : [];
              return holders.length > 1 && holders.includes(who);
            },
            leave: (who) =>
              sue(
                String(firm.ownerAgentId) === who
                  ? parties.find((id) => id !== who)!
                  : firm.enterpriseId,
              ),
          },
        ];
  });
  const couples = Object.values(households?.partnerships ?? {}).flatMap((one): Bond[] =>
    one.status !== 'active' || one.memberIds.some((id) => !canAct(state, id))
      ? []
      : [
          {
            what: 'marriage',
            id: one.id,
            parties: one.memberIds,
            binds: (now) => now.households?.partnerships[one.id]?.status === 'active',
            leave: (who) => sue(one.memberIds.find((id) => id !== who)!),
          },
        ],
  );
  return [...agreed, ...firms, ...couples];
}

/** Who may rule a case now, by the town's own reading. */
const judgeOf = (state: State, caseId: string): string | undefined =>
  caseJudgeOf(state.world, state.agreements!.cases[caseId]!);

/** Somebody bound asks out; the judge, if it comes to that, is on their side; nobody else answers. */
const waysOut: Reckoning = async (trial, rng) => {
  const all = bondsOf(trial.state);
  const kinds = new Map<string, Bond[]>();
  for (const bond of all) kinds.set(bond.what, [...(kinds.get(bond.what) ?? []), bond]);
  const found: Fault[] = [];
  const suing = new Set<string>();
  const pursued = [...kinds.values()].flatMap((bonds) => {
    const bond = rng.pick(bonds)!;
    const adults = adultsIn(trial.state)
      .filter((id) => !suing.has(id))
      .filter((id) => !isAgentOnOutwork(trial.state.world, id));
    const who = rng.pick(bond.parties.filter((id) => adults.includes(id)));
    if (who === undefined) return [];
    suing.add(who);
    return [{ bond, who }];
  });
  const judged = new Map<string, string>();
  /** Cases somebody has ruled on. A judge who is away cannot: whoever the county names then does. */
  const ruledOn = new Set<string>();
  const sooner = new Set(Object.keys(trial.state.agreements?.cases ?? {}));
  /** Theirs over it, and one that was open over it already. */
  const casesOver = ({ id: bondId }: Bond, who: string) =>
    Object.values(trial.state.agreements?.cases ?? {}).filter(
      ({ id, filerId, subject }) =>
        (filerId === who && !sooner.has(id)) ||
        (subject.kind !== 'wrong' && `${subject.id}.`.startsWith(`${bondId}.`)),
    );
  /** The judge rules whatever is before them: for whoever wants out, and nothing for the rest. */
  const inCourt = () => {
    const wanted = new Map(
      pursued
        // A job ends as jobs do, not in court.
        .filter(({ bond, who }) => bond.leave(who).name === 'court_case')
        .flatMap(({ bond, who }) => casesOver(bond, who).map(({ id }) => [id, bond.id] as const)),
    );
    for (const { id, status } of Object.values(trial.state.agreements?.cases ?? {})) {
      const judge = status === 'open' ? judgeOf(trial.state, id) : undefined;
      if (judge === undefined || ruledOn.has(id) || !trial.isFree(judge)) continue;
      const bondId = wanted.get(id);
      const remedies = [
        bondId === undefined ? { kind: 'dismiss' } : { kind: 'discharge', obligation_id: bondId },
      ];
      const { ok, text } = trial.ask(judge, () => ({
        name: 'court_case',
        args: { action: 'rule', case_id: id, text: '就这样判。', remedies },
      }));
      judged.set(id, text);
      if (ok) ruledOn.add(id);
    }
  };
  const left = await trial.pursue(
    pursued.map(({ bond, who }) => ({
      who,
      wants: () => {
        const call = bond.leave(who);
        const waits = casesOver(bond, who).some(({ status }) => status === 'open');
        return call.name === 'court_case' && waits ? undefined : call;
      },
      has: (state) => !canAct(state, who) || !bond.binds(state, who),
    })),
    72,
    3,
    inCourt,
  );
  for (const [{ who }, words] of left) {
    const one = pursued.find((each) => each.who === who);
    if (one === undefined || !one.bond.binds(trial.state, who)) continue;
    const ruled = casesOver(one.bond, who).flatMap(({ id }) => judged.get(id) ?? []);
    found.push({
      law: 'out',
      key: `${one.bond.what} 只能等对方点头`,
      who,
      when: townTime(trial.state.world.clock.now),
      told: [words, ...ruled.map((text) => `法官判了：${text}`)].join('\n'),
      fact: `${one.bond.id} 三天后还在`,
    });
  }
  return found;
};

const OVER = new Set(['completed', 'cancelled', 'refunded', 'settled', 'returned']);
/** Money that is out of somebody's hands with nothing in them yet. */
const paidFor: Reckoning = async (trial) => {
  const commerce = () => trial.state.world.residentCommerce;
  const waiting = [
    ...Object.values(commerce()?.orders ?? {})
      .filter((one) => one.paid > one.refunded && !one.delivered && !OVER.has(one.status))
      .map(({ id, buyerId, status }) => ({ id, who: buyerId, what: `订单停在 ${status}` })),
    ...Object.values(commerce()?.deposits ?? {})
      .filter((one) => one.held > 0)
      .map(({ id, payerId }) => ({ id, who: payerId, what: '托管的钱' })),
    // Whoever is away for a month's work finds it when they are back.
  ].filter(({ who }) => canAct(trial.state, who) && !isAgentOnOutwork(trial.state.world, who));
  if (waiting.length === 0) return [];
  const over = (state: State, id: string) => {
    const one =
      state.world.residentCommerce?.orders[id] ?? state.world.residentCommerce?.deposits[id];
    return one === undefined || OVER.has(one.status) || ('delivered' in one && one.delivered);
  };
  const turn = new Map<string, number>();
  const pursuits = waiting.map(
    ({ id, who }): Pursuit => ({
      who,
      has: (state) => !canAct(state, who) || over(state, id),
      wants: (_state, brief) => {
        const ways: readonly Call[] = [
          ...writtenCalls(brief).filter(
            ({ text, holes }) => text.includes(id) && holes.length === 0,
          ),
          ...(trial.state.world.residentCommerce?.deposits[id] === undefined
            ? ['confirm_receipt', 'refund', 'collect_parcel'].map((action) => ({
                name: 'fulfill_order',
                args: { action, order_id: id },
              }))
            : ['escrow_release', 'escrow_settle'].map((action) => ({
                name: 'bank_account',
                args: { action, escrow_id: id },
              }))),
        ];
        const at = turn.get(id) ?? 0;
        turn.set(id, at + 1);
        const { name, args } = ways[at % ways.length]!;
        return { name, args };
      },
    }),
  );
  const left = await trial.pursue(pursuits, 192, 12);
  return [...left].map(([pursuit, words]) => {
    const one = waiting[pursuits.indexOf(pursuit)]!;
    return {
      law: 'paid' as const,
      key: `${one.what}，八天了东西和钱都没有`,
      who: one.who,
      when: townTime(trial.state.world.clock.now),
      told: words,
      fact: `${one.id} 没有了结`,
    };
  });
};

/** What a resident calls a good: the mark that tells two of a name apart is the town's own. */
const nameOf = (good: string): string => good.split('#')[0]!;
const isFood = ({ runtime, state }: Trial, good: string): boolean => {
  // The town's own table says what is a meal by itself; what somebody made is what it holds.
  const listed = runtime.townDefinition.economy.goods.goods.find(({ name }) => name === good);
  const made = industryStateOf(state.world).goods[good]?.coordinates;
  return (listed === undefined ? (made?.['nutrition'] ?? 0) : (listed.satiety ?? 0)) > 0;
};

/** Whatever somebody has: they put it up for sale, somebody else buys it by its name and uses it. */
const goodsMove: Reckoning = async (trial, rng) => {
  const people = adultsIn(trial.state).filter((id) => trial.isFree(id));
  const held = (id: string, good: string) => trial.state.world.agents[id]?.inventory[good] ?? 0;
  const richest = [...people].sort(
    (a, b) => trial.state.world.agents[b]!.balance - trial.state.world.agents[a]!.balance,
  );
  const goods = people.flatMap((seller) =>
    Object.keys(trial.state.world.agents[seller]!.inventory)
      .filter((good) => held(seller, good) >= 1)
      .map((good) => ({ seller, good })),
  );
  const found: Fault[] = [];
  const tried = new Set<string>();
  for (let n = 0; n < 8; n += 1) {
    const kinds = [...new Set(goods.map(({ good }) => good))].filter((good) => !tried.has(good));
    const kind = rng.pick(kinds);
    const one = rng.pick(goods.filter(({ good }) => good === kind));
    const buyer = richest.find(
      (id) =>
        id !== one?.seller &&
        trial.isFree(id) &&
        // Raw food is cooked at home.
        homeOf(trial.state, id) !== undefined &&
        trial.state.world.agents[id]!.balance > 10_00,
    );
    if (one === undefined || buyer === undefined) break;
    const { seller, good } = one;
    tried.add(good);
    const name = nameOf(good);
    const offer = () =>
      Object.values(trial.state.world.residentCommerce?.offers ?? {}).find(
        (each) =>
          each.active &&
          each.sellerId === seller &&
          // What they have in hand, not what a shop of theirs sells.
          each.sellerAccount === undefined &&
          each.commodity === good,
      );
    const had = held(buyer, good);
    const fed = () => trial.state.world.agents[buyer]?.physiology.satiety ?? 0;
    const steps: readonly (readonly [string, Pursuit])[] = [
      [
        '卖不出去',
        {
          who: seller,
          has: () => offer() !== undefined || held(seller, good) < 1,
          wants: () => ({
            name: 'market_sell',
            args: { action: 'list', commodity: name, quantity: 1, unit_price_yuan: 1 },
          }),
        },
      ],
      [
        '买不到',
        {
          who: buyer,
          // Sold out, eaten or handed on meanwhile, there is nothing left to buy; nor is a price
          // the seller had set before that nobody can pay anybody's fault.
          has: () =>
            held(buyer, good) > had ||
            held(seller, good) < 1 ||
            (offer()?.unitPrice ?? Infinity) > (trial.state.world.agents[buyer]?.balance ?? 0),
          wants: (state) => {
            const place = offer()?.placeId;
            return place !== undefined && state.world.agents[buyer]!.locationId !== place
              ? { name: 'go_to', args: { destination: place } }
              : {
                  name: 'market_buy',
                  args: {
                    item_or_offer_id: name,
                    quantity: 1,
                    ...(place === undefined ? {} : { place_id: place }),
                  },
                };
          },
        },
      ],
    ];
    // What they have when they sit down to it: getting it may take hours, and makes hungry.
    let served = { held: 0, fed: 0 };
    const uses: readonly (readonly [string, Pursuit])[] = !isFood(trial, good)
      ? []
      : [
          [
            '吃不了',
            {
              who: buyer,
              has: () =>
                held(buyer, good) < 1 || held(buyer, good) < served.held || fed() > served.fed,
              wants: () => ({ name: 'eat_or_use', args: { item: name, quantity: 1 } }),
            },
          ],
        ];
    for (const [what, pursuit] of [...steps, ...uses]) {
      served = { held: held(buyer, good), fed: fed() };
      const [words] = (await trial.pursue([pursuit], 12, 1)).values();
      if (words === undefined) continue;
      // Nobody else moves in a trial: a shop that is full stays full.
      if (codeIn(words) === 'place-full') break;
      if (canAct(trial.state, pursuit.who))
        found.push({
          law: 'goods',
          key: `${what}：${codeIn(words)}`,
          who: pursuit.who,
          when: townTime(trial.state.world.clock.now),
          told: words,
          fact: `${seller} 有 ${name}，${buyer} 有钱要买`,
        });
      break;
    }
  }
  return found;
};

export const RECKONINGS: Readonly<Partial<Record<Law, Reckoning>>> = {
  home: homes,
  out: waysOut,
  paid: paidFor,
  goods: goodsMove,
};

/**
 * Whoever signs last is refused while somebody else in it was asleep, at work or on the road: once
 * those are free again, and nothing else is different, the very same signature does it.
 */
export async function onlyForAbsence(
  county: County,
  town: string,
  who: string,
  call: Call,
  code: string,
): Promise<Fault | undefined> {
  const { state } = county.town(town);
  const offer = state.agreements?.agreements[String(call.args['ref_id'])];
  if (offer === undefined || offer.status !== 'open') return undefined;
  const others = [offer.proposerId, ...offer.counterpartyIds].filter((id) => id !== who);
  const waitsFor = offer.counterpartyIds.filter((id) => offer.signedIds?.includes(id) !== true);
  // What is handed over on the spot takes hands.
  const byHand = offer.legs.some((leg) => leg.kind === 'deliver' && leg.due === undefined);
  if (
    byHand ||
    waitsFor.length !== 1 ||
    waitsFor[0] !== who ||
    !isFree(state, who) ||
    others.every((id) => isFree(state, id))
  )
    return undefined;
  const cash = (now: State) => [who, ...others].map((id) => now.world.agents[id]?.balance ?? 0);
  const then = cash(state);
  return tried(county, town, async (trial) => {
    while (trial.state.world.clock.now < offer.expiresAt - HOUR_MS) {
      await trial.county.pass(1);
      if (!others.every((id) => isFree(trial.state, id)) || !isFree(trial.state, who)) continue;
      const answer = trial.ask(who, () => call);
      if (!answer.ok || cash(trial.state).some((sum, at) => sum > then[at]! + 100_00))
        return undefined;
      return {
        law: 'agreed',
        key: `${offer.templateId ?? offer.legs[0]?.kind ?? ''} 只因对方不在场签不成：${code}`,
        who,
        when: townTime(state.world.clock.now),
        told: code,
        fact: `${townTime(trial.state.world.clock.now)} 对方闲下来，同样一签就成：${answer.text}`,
      };
    }
    return undefined;
  });
}

/** Tries something out in a copy of the county, and leaves nothing behind. */
export async function tried<T>(
  county: County,
  town: string,
  what: (trial: Trial) => Promise<T>,
): Promise<T> {
  const copy = county.copyOf(town);
  try {
    return await what(new Trial(copy, town));
  } finally {
    copy.close();
  }
}
