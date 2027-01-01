/**
 * What people of a long rehearsal have to do with each other and with the bank, the town and the
 * neighbours, once the day's work is done (`livelihood.ts`): they save and borrow, sign contracts by
 * the month, lend and pay back in parts, take a partner, stand for office and see to it, write,
 * send money home, go to a neighbour town and back, move there, send the children to school. Who
 * does what follows from their place in the list of the town's grown people, and what they put into
 * words is what is so. It walks the paths that take a month; it says nothing of how people live.
 */
import {
  buildInfrastructureProjectsView,
  canMessage,
  familyOf,
  legalCapacityOf,
  publicMoneyToday,
  residentIdentity,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import {
  countersNextDoor,
  isResidentPresent,
  livesInTown,
  propertyRegistryOf,
  readCivMigration,
  readInterTownTradeState,
  residentStudyPlace,
  settlingElsewhereBlocker,
  stateOwnedRecordOf,
  type WorldProjection,
} from '@aivilization/world';
import { holderOf, isAt } from './dealers';
import type { Call, Move } from './follower';
import type { Slip } from './slips';

type State = OpenSocietyRuntime['state'];
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const STAY_HOURS = 20;
/** The days on which somebody moves to another town for good. */
const MOVING_DAYS = [1, 6, 13, 20, 27, 34];

export type Asked = {
  readonly actorId: string;
  readonly day: number;
  readonly hour: number;
  readonly once: (key: string, call: () => Call | undefined) => Call | undefined;
  readonly at: (place: string, key: string, call: () => Call | undefined) => Call | undefined;
};

/** What people here eat as it is or cook, the filling first. */
export const EDIBLE = ['熟食', '一碗面', '豆腐', '大米', '挂面', '鸡蛋', '蔬菜'];

const call = (name: string, args: Readonly<Record<string, unknown>>): Call => ({ name, args });
const wholeYuan = (cents: number) => Math.floor(cents / 100);

export class Affairs {
  /** Everybody grown who was here when it opened, in order. */
  private readonly places: ReadonlyMap<string, number>;
  /** Things done once in a life here. */
  private readonly past = new Set<string>();
  /** Who moves to another town, and the moving day it was settled on. */
  private mover: { readonly id: string; readonly day: number } | undefined;
  constructor(private readonly runtime: OpenSocietyRuntime) {
    const { state, manifest } = runtime;
    this.places = new Map(
      manifest.residents
        .map(({ id }) => id)
        .filter((id) => legalCapacityOf(state, id) === 'full')
        .sort()
        .map((id, index) => [id, index]),
    );
  }
  private get state(): State {
    return this.runtime.state;
  }
  private nameOf(id: string): string {
    return residentIdentity(this.state, this.runtime.manifest, id)?.displayName ?? id;
  }
  /** Whether this is one of every `n` people, the `k`th. */
  private isOne(id: string, k: number, n: number): boolean {
    return (this.places.get(id) ?? Number(id.replace(/\D/gu, '')) + 3) % n === k;
  }
  private ever(key: string, made: () => Call | undefined): Call | undefined {
    if (this.past.has(key)) return undefined;
    const one = made();
    if (one !== undefined) this.past.add(key);
    return one;
  }

  /** Somebody from another town: they look round, buy something, and go home. */
  guest({ actorId, once }: Asked): Call | undefined {
    const { world } = this.state;
    const stay = readCivMigration(world)?.sojourners[actorId];
    if (stay === undefined) return undefined;
    if (world.clock.now >= stay.since + STAY_HOURS * HOUR_MS)
      return once(`home:${Math.floor(world.clock.now / HOUR_MS / 3)}`, () =>
        call('go_to', { destination: this.townName(stay.homeTown) }),
      );
    const shop = Object.values(world.residentCommerce?.offers ?? {}).find(
      (one) => one.active && one.counter === true && (one.shelf ?? 0) > 1 && one.placeId,
    );
    if (shop === undefined) return undefined;
    return isAt(this.state, actorId, shop.placeId)
      ? once('souvenir', () => call('market_buy', { item_or_offer_id: shop.id, quantity: 1 }))
      : once('look round', () => call('go_to', { destination: shop.placeId }));
  }
  private townName(townId: string): string {
    return (
      readInterTownTradeState(this.state.world)?.federation.townNames[townId] ?? String(townId)
    );
  }

  /** Whoever is not grown up yet, but goes about by themselves: school. */
  pupil(asked: Asked): Call | undefined {
    if (asked.hour < 7 || asked.hour >= 15 || asked.day % 7 >= 5) return undefined;
    return this.lesson(asked, 3);
  }
  private lesson({ actorId, at }: Asked, hours: number): Call | undefined {
    const { world } = this.state;
    const schools = Object.keys(world.locations).filter((id) => residentStudyPlace(world, id));
    const school = schools.find((id) => isAt(this.state, actorId, id)) ?? schools.sort()[0];
    return school === undefined
      ? undefined
      : at(school, 'lesson', () => call('health_or_study', { action: 'study', hours }));
  }

  /** Whoever in the family has nothing to eat on is given some by one who has it. */
  home({ actorId, once }: Asked): Call | undefined {
    const { world } = this.state;
    if (world.agents[actorId]!.balance < 30_000) return undefined;
    const short = familyOf(this.state, actorId).find(
      ({ id }) => isResidentPresent(world, id) && (world.agents[id]?.balance ?? Infinity) < 3_000,
    );
    return short === undefined
      ? undefined
      : once(`home:${short.id}`, () =>
          call('transfer_pay', {
            to_account: short.id,
            amount_yuan: 60,
            purpose: '家里吃饭用',
            for_id: 'none',
          }),
        );
  }

  /** What the holder of an office does in it, and what a town without one needs. */
  office({ actorId, day, once }: Asked): Call | undefined {
    const seats = this.state.world.publicGovernance?.authority.offices?.seats ?? {};
    for (const [index, office] of ['mayor', 'judge'].entries()) {
      const seat = seats[office];
      const holder = holderOf(this.state, office);
      if (
        seat !== undefined &&
        this.isOne(actorId, 2 + index, 9) &&
        Object.values(seats).every((one) => one.candidates[actorId] === undefined) &&
        !['mayor', 'judge'].some((one) => holderOf(this.state, one) === actorId) &&
        (holder === undefined || Object.keys(seat.candidates).length === 0)
      ) {
        const stands = once(`stand:${office}`, () =>
          call('civic_governance', { action: 'stand', office }),
        );
        if (stands !== undefined) return stands;
      }
    }
    if (holderOf(this.state, 'mayor') !== actorId || day < 3) return undefined;
    // What the town is owed, the mayor asks for in court; next to nothing they let go.
    const {
      openObligations = [],
      obligations = {},
      openCases = [],
      cases = {},
    } = this.state.agreements ?? {};
    const owed = openObligations
      .map((id) => obligations[id]!)
      .find(
        ({ id, creditorId, status }) =>
          creditorId === 'public' &&
          status === 'defaulted' &&
          !openCases.some((one) => {
            const { subject } = cases[one]!;
            return subject.kind === 'obligation' && subject.id === id;
          }),
      );
    if (owed?.content.kind === 'money') {
      const small = owed.content.amountCents < 1_500;
      const asked = once('owed to the town', () =>
        small
          ? call('respond_agreement', { ref_id: owed.id, answer: 'forgive' })
          : call('court_case', {
              action: 'file',
              against: owed.id,
              text: '欠镇上的钱过了期没有付，请判还。',
            }),
      );
      if (asked !== undefined) return asked;
    }
    return (
      this.ever('relief line', () =>
        call('civic_governance', {
          action: 'decree',
          policy_key: 'relief.below',
          policy_value: '30',
          text: '饿着的人，镇上接济一点。',
        }),
      ) ??
      (day < 4
        ? undefined
        : this.ever('relief', () =>
            call('civic_governance', {
              action: 'decree',
              policy_key: 'relief.amount_yuan',
              policy_value: '15',
              text: '饱腹低于 30 的人，每天发 15 元买吃的。',
            }),
          )) ??
      this.works(actorId, day)
    );
  }

  /** One of the town's own places made larger, as soon as a day's money reaches for one. */
  private works(mayorId: string, day: number): Call | undefined {
    const today = publicMoneyToday(this.state.world);
    if (day < 5 || today === undefined) return undefined;
    const { manifest } = this.runtime;
    const project = buildInfrastructureProjectsView(this.state, manifest, mayorId).find(
      ({ estimatedCostYuan, investCommand }) =>
        investCommand !== undefined &&
        estimatedCostYuan !== null &&
        estimatedCostYuan * 100 <= today.capCents - today.paidCents,
    );
    return project === undefined
      ? undefined
      : this.ever('works', () =>
          call('civic_governance', {
            action: 'public_spend',
            to_account: project.commandTarget,
            amount_yuan: project.estimatedCostYuan!,
            text: `${project.label}。`,
          }),
        );
  }

  /** What an owner settles with the people of the firm: contracts, a bonus, a partner. */
  firm(
    firm: WorldProjection['enterprises'][string],
    { actorId, day, once }: Asked,
    makes: boolean,
  ): Call | undefined {
    const { agreements, world } = this.state;
    const { enterpriseId: firm_id } = firm;
    const skus = firm.operatingPolicy?.skus ?? {};
    // They eat what they sell, and think it dear at the price their customers pay.
    const dish = EDIBLE.find((food) => skus[food]?.retailPriceCents !== undefined);
    const eats =
      dish === undefined
        ? undefined
        : this.ever(`eats:${actorId}`, () =>
            call('manage_habit', {
              action: 'set',
              kind: 'eat',
              item: dish,
              below_threshold: 50,
              max_price_yuan: Math.round(skus[dish]!.retailPriceCents! * 0.7) / 100,
            }),
          );
    if (eats !== undefined) return eats;
    // Who runs a station of the town's asks more than it did, within what the town allows.
    const station = stateOwnedRecordOf(world, firm_id);
    const dearer =
      station &&
      this.ever(`station:${firm_id}`, () =>
        call('set_shop_policy', {
          firm_id,
          skus: [
            {
              commodity: station.commodity,
              retail_price_yuan: Math.round((station.defaultPrice + station.maxPrice) / 2) / 100,
            },
          ],
        }),
      );
    if (dearer !== undefined) return dearer;
    const contracts = Object.values(agreements?.agreements ?? {}).filter(
      ({ status }) => status === 'open' || status === 'accepted',
    );
    // Two of the staff on a contract, by the month or every ten days; some for four weeks, and again.
    const signed = contracts.filter((one) =>
      one.legs.some((leg) => leg.kind === 'employ' && leg.enterpriseId === firm_id),
    );
    if (signed.length < 2 && firm.balance > 200_000) {
      const hand = this.friends(actorId).find(
        (id) =>
          world.agents[id]!.job === null &&
          !contracts.some((one) =>
            one.legs.some((leg) => leg.kind === 'employ' && leg.to === id),
          ) &&
          !Object.values(world.enterprises).some(
            (one) => one.status === 'active' && String(one.ownerAgentId) === id,
          ),
      );
      const monthly = !this.isOne(actorId, 0, 3);
      const offered =
        hand === undefined
          ? undefined
          : once(`contract:${firm_id}`, () =>
              call('job_employment', {
                action: 'hire',
                firm_id,
                employee_id: hand,
                daily_wage_yuan: 130,
                payday_days: monthly ? 30 : 10,
                until_time: this.isOne(hand, 1, 2) ? '28 天后' : '90 天后',
                text: `来我店里做工，一天 130 元，${monthly ? '一个月' : '十天'}结一次。`,
              }),
            );
      if (offered !== undefined) return offered;
    }
    if (makes && day >= 2 && firm.employeeAgentIds.length > 0) {
      const bonus = this.ever(`bonus:${firm_id}`, () =>
        call('set_shop_policy', { firm_id, piece_bonus_yuan: 0.5 }),
      );
      if (bonus !== undefined) return bonus;
    }
    if (day < 3 || !this.isOne(actorId, 1, 4) || Object.keys(firm.ownershipShares ?? {}).length > 1)
      return undefined;
    const partner = this.grownFamily(actorId).find(
      (id) => (world.agents[id]?.balance ?? 0) > 150_000 && isResidentPresent(world, id),
    );
    return partner === undefined
      ? undefined
      : this.ever(`partner:${firm_id}`, () =>
          call('manage_enterprise', {
            action: 'partners',
            firm_id,
            partners: [
              { person: partner, amount_yuan: 1_000, share_percent: 25 },
              { person: actorId, share_percent: 75 },
            ],
            run_by: actorId,
          }),
        );
  }

  /** Somebody without work asks a friend with a firm for a contract by the month. */
  seeksWork({ actorId, once }: Asked): Call | undefined {
    const { world, agreements } = this.state;
    const asked = Object.values(agreements?.agreements ?? {}).some(
      ({ status, proposerId, legs }) =>
        status === 'open' && proposerId === actorId && legs.some(({ kind }) => kind === 'employ'),
    );
    const friends = new Set(this.friends(actorId));
    const firm = Object.values(world.enterprises).find(
      (one) =>
        one.status === 'active' &&
        friends.has(String(one.ownerAgentId)) &&
        one.balance > 500_000 &&
        one.employeeAgentIds.length < 3 &&
        (one.jobPosting?.openSlots ?? 0) <= one.employeeAgentIds.length,
    );
    return asked || firm === undefined || !this.isOne(actorId, 0, 2)
      ? undefined
      : once('asks for work', () =>
          call('job_employment', {
            action: 'apply',
            firm_id: firm.enterpriseId,
            daily_wage_yuan: 120,
            payday_days: this.isOne(actorId, 0, 4) ? 30 : 10,
            until_time: '28 天后',
            text: '我想来您店里做工，一天 120 元，按月结也行。',
          }),
        );
  }

  private grownFamily(actorId: string): readonly string[] {
    return familyOf(this.state, actorId)
      .map(({ id }) => id)
      .filter((id) => legalCapacityOf(this.state, id) === 'full');
  }
  private friends(actorId: string): readonly string[] {
    return Object.keys(this.state.world.agents)
      .sort()
      .filter(
        (id) =>
          id !== actorId &&
          legalCapacityOf(this.state, id) === 'full' &&
          isResidentPresent(this.state.world, id) &&
          canMessage(this.state, actorId, id),
      );
  }

  /** Money: put away, borrowed from the bank or a friend, and given back. */
  money({ actorId, day, once }: Asked): Call | undefined {
    const { world, agreements } = this.state;
    const cash = world.agents[actorId]!.balance;
    const saved = world.bank?.deposits[actorId] ?? 0;
    const loans = Object.values(world.bank?.loans ?? {}).filter(
      (one) => one.borrowerAgentId === actorId && one.status === 'active',
    );
    if (cash < 20_000 && saved >= 1_000)
      return once('withdraw', () =>
        call('bank_account', { action: 'withdraw', amount_yuan: Math.min(500, wholeYuan(saved)) }),
      );
    if (cash > 500_000 && saved === 0 && this.isOne(actorId, 0, 3))
      return once('deposit', () =>
        call('bank_account', { action: 'deposit', amount_yuan: wholeYuan(cash * 0.4) }),
      );
    const house = Object.values(propertyRegistryOf(world).records).find(
      (one) => one.holderId === actorId && one.rightKind !== 'use-right' && one.liens.length === 0,
    );
    if (day >= 1 && this.isOne(actorId, 1, 5)) {
      const borrowed = this.ever(`borrow:${actorId}`, () =>
        call('bank_account', { action: 'borrow', amount_yuan: 2_000 }),
      );
      if (borrowed !== undefined) return borrowed;
    }
    if (day >= 2 && house !== undefined && this.isOne(actorId, 2, 5)) {
      const pledged = this.ever(`mortgage:${actorId}`, () =>
        call('bank_account', {
          action: 'borrow',
          amount_yuan: 20_000,
          collateral_id: house.propertyId,
        }),
      );
      if (pledged !== undefined) return pledged;
    }
    // One in ten borrows on the house and gives it all away: the instalments come up short.
    if (this.past.has(`mortgage:${actorId}`) && this.isOne(actorId, 2, 10) && cash > 5_000) {
      const friend = this.friends(actorId)[0];
      const gone =
        friend === undefined
          ? undefined
          : once('gives away', () =>
              call('transfer_pay', {
                to_account: friend,
                amount_yuan: wholeYuan(cash),
                purpose: '帮朋友救急',
                for_id: 'none',
              }),
            );
      if (gone !== undefined) return gone;
    }
    if (day >= 18 && loans.length > 0 && cash > 200_000 && this.isOne(actorId, 1, 2)) {
      const repaid = this.ever(`repay:${actorId}`, () =>
        call('bank_account', { action: 'repay', amount_yuan: 500 }),
      );
      if (repaid !== undefined) return repaid;
    }
    const friend = this.friends(actorId).find((id) => !this.grownFamily(actorId).includes(id));
    if (friend === undefined || agreements === undefined) return undefined;
    if (day >= 2 && cash > 300_000 && this.isOne(actorId, 3, 8))
      return this.ever(`lend:${actorId}`, () =>
        call('propose_agreement', {
          template: 'lend',
          to_person: friend,
          text: '借你六百周转，二十天后还我六百二。',
          amount_yuan: 600,
          repay_yuan: 620,
          due_time: '20 天后',
        }),
      );
    if (day >= 3 && this.isOne(actorId, 5, 8))
      return this.ever(`instalments:${actorId}`, () =>
        call('propose_agreement', {
          template: 'pay',
          to_person: friend,
          text: '以前承你照应，我分三回还你，十天一回，每回一百五。',
          amount_yuan: 150,
          due_time: '7 天后',
          every_days: 10,
          times: 3,
        }),
      );
    return undefined;
  }

  /**
   * On a moving day the first who can go does, and leaves the day's work for it: who has a job, a
   * house or a shop is another in every run, that somebody moves is not.
   */
  moves({ actorId, day, at }: Asked): Call | undefined {
    const { world } = this.state;
    const federation = readCivMigration(world)?.federation;
    const near = this.neighbour();
    if (federation === undefined || near === undefined) return undefined;
    if (MOVING_DAYS.includes(day) && this.mover?.day !== day) {
      const id = [...this.places.keys()].find(
        (one) =>
          isResidentPresent(world, one) &&
          this.grownFamily(one).length > 0 &&
          settlingElsewhereBlocker({ projection: world, residentId: one }) === undefined,
      );
      if (id !== undefined) this.mover = { id, day };
    }
    return this.mover?.id === actorId
      ? at(federation.passengerStationId, 'move', () =>
          call('leave_town', { action: 'migrate', to_town_id: near, with_children: true }),
        )
      : undefined;
  }
  /** The nearest town one can go to by bus. */
  private neighbour(): string | undefined {
    const federation = readCivMigration(this.state.world)?.federation;
    return federation?.routes
      .flatMap(({ towns }) => towns)
      .find((one) => one !== federation.townId);
  }

  /** Letters and money to family elsewhere, a word with a friend, a visit. */
  others(asked: Asked, free: boolean): Call | undefined {
    const { actorId, day, hour, once } = asked;
    const { world } = this.state;
    const cash = world.agents[actorId]!.balance;
    const away = this.grownFamily(actorId).find(
      (id) => livesInTown(world, id) !== undefined && canMessage(this.state, actorId, id),
    );
    if (away !== undefined && day % 5 === 0) {
      const wrote = once('letter', () =>
        call('talk', { to_person: away, text: this.news(actorId, day) }),
      );
      if (wrote !== undefined) return wrote;
      if (cash > 60_000) {
        const sent = once('remittance', () =>
          call('transfer_pay', {
            to_account: away,
            amount_yuan: 80,
            purpose: '给家里人用',
            for_id: 'none',
          }),
        );
        if (sent !== undefined) return sent;
      }
    }
    if (hour >= 17 && (day + (this.places.get(actorId) ?? 0)) % 3 === 0) {
      const friends = this.friends(actorId);
      const friend = friends[(day + (this.places.get(actorId) ?? 0)) % Math.max(1, friends.length)];
      const said =
        friend === undefined
          ? undefined
          : once('friend', () =>
              call('talk', { to_person: friend, text: this.news(actorId, day) }),
            );
      if (said !== undefined) return said;
    }
    const near = this.neighbour();
    if (!free || near === undefined || hour < 8 || hour >= 15) return undefined;
    if (day < 1 || cash < 40_000 || !this.isOne(actorId, day % 12, 12)) return undefined;
    return once('visit', () =>
      call('go_to', {
        destination: this.townName(near),
        cash_yuan: Math.min(400, wholeYuan(cash)),
      }),
    );
  }

  /** What somebody has to tell of themselves, as the town's own records have it. */
  private news(actorId: string, day: number): string {
    const { world } = this.state;
    const me = world.agents[actorId]!;
    const firm = Object.values(world.enterprises).find(
      (one) => one.status === 'active' && String(one.ownerAgentId) === actorId,
    );
    const work =
      firm !== undefined
        ? `我还在忙「${firm.name}」，账上有 ${wholeYuan(firm.balance)} 元`
        : me.job === null
          ? '我眼下没有活干'
          : `我还在做${me.job}`;
    const body = me.physiology.health < 60 ? '，这两天身体不大好' : '，身体还行';
    return `我是${this.nameOf(actorId)}。今天第 ${day + 1} 天，${work}${body}。你那边怎么样？`;
  }

  /** An evening class now and then, and something for the house once a week. */
  leisure(asked: Asked): Move | undefined {
    const { actorId, day, hour, at, once } = asked;
    if (this.isOne(actorId, 4, 9) && hour >= 16 && hour < 19 && day % 2 === 0)
      return this.lesson(asked, 2);
    const me = this.state.world.agents[actorId]!;
    if (hour < 9 || hour >= 20) return undefined;
    // Of what the next town's counters have, one thing comes by the lorry.
    if (this.isOne(actorId, 2, 7)) {
      const [there] = countersNextDoor({
        projection: this.state.world,
        definition: this.runtime.townDefinition,
      });
      if (there !== undefined && there.quote(1).totalCents * 10 < me.balance) {
        const bought = once(`next door:${there.id}`, () =>
          call('market_buy', { item_or_offer_id: there.id, quantity: 1 }),
        );
        // The first who does adds, as some did in a real run, that it is to be ordered online.
        const inHaste = bought && this.ever('online too', () => bought);
        if (inHaste === undefined) return bought;
        const is: Slip = {
          ...{ way: 'one-too-many', about: 'online', meant: inHaste },
          ...{ value: undefined, mustAsk: false },
        };
        const { name, args } = inHaste;
        return { name, args: { ...args, online: true }, slip: { is, meant: [inHaste] } };
      }
    }
    if (!this.isOne(actorId, day % 7, 7)) return undefined;
    const wanted = Object.values(this.state.world.residentCommerce?.offers ?? {})
      .filter(
        (one) =>
          one.active &&
          one.counter === true &&
          one.placeId !== undefined &&
          one.sellerId !== actorId &&
          (one.shelf ?? 0) >= 1 &&
          ['日用品', '日化用品', '衣服', '鞋', '药品', '五金件'].includes(one.commodity) &&
          one.unitPrice * 10 < me.balance,
      )
      .sort((a, b) => a.unitPrice - b.unitPrice || (a.id < b.id ? -1 : 1));
    const offer = wanted[day % Math.max(1, Math.min(3, wanted.length))];
    return offer === undefined
      ? undefined
      : at(offer.placeId!, 'for the house', () =>
          call('market_buy', { item_or_offer_id: offer.id, quantity: 1 }),
        );
  }
}

const DAY_OF = (at: number) => Math.floor(at / DAY_MS);
/** Whether an obligation is somebody's to see to now: a payment that is due, a promise whose day has come. */
export function isDueNow(state: State, ref: unknown): boolean {
  const one = state.agreements?.obligations[String(ref)];
  return one === undefined || DAY_OF(one.dueAt) <= DAY_OF(state.world.clock.now);
}
