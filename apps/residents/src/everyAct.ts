/**
 * Loops for what people seldom do: every form a deal between two can take and every answer to one,
 * what the bank keeps for somebody, and what a shop, a stall, a parcel or an office can be asked
 * besides what the loops of `verifyLoops.ts` go through. Each act is asked once as somebody would;
 * every other way to ask it is tried beside it (`rehearsal/tryOut.ts`), and `verify:orphans` holds
 * that none is missing.
 */
import { serializableWorldPolicy } from '@aivilization/worker';
import {
  commerceFreedomStateOf,
  propertyRegistryOf,
  utilityNetworkLedgerOf,
  w3PropertyStateOf,
} from '@aivilization/world';
import { buildersIn, HOUR_MS, mustHave, type VerifyLoopDefinition } from './loopContext';

export const EVERY_ACT: readonly VerifyLoopDefinition[] = [
  {
    id: 'every-deal',
    domain: 'household-property-bank',
    description:
      'Two at the gate propose each other every form of a deal and answer in every way; money is kept at the bank for somebody; a home is pledged and let go',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const book = () => runtime.state.agreements!;
      const last = () => Object.keys(book().agreements).at(-1)!;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      // Somebody with a shop, who may deal for it as well.
      const a = String(world().enterprises['mill']!.ownerAgentId);
      const [b, c] = buildersIn(runtime.manifest).filter((id) => id !== a) as [string, string];
      for (const id of [a, b, c]) {
        await ctx.fundFromRichest(id, 2_000);
        await ctx.goToAndArrive(id, 'county-gate');
      }
      await ctx.fromPort(a, { 大米: 30 });
      const offers = async (template: string, args: object, by = a) => {
        await ctx.mustOk(by, 'propose_agreement', {
          template,
          to_person: by === a ? b : a,
          text: '照我们刚才说的。',
          ...args,
        });
        return last();
      };
      const answers = (by: string, ref_id: string, answer: string, more: object = {}) =>
        ctx.mustOk(by, 'respond_agreement', { ref_id, answer, ...more });
      const signed = async (template: string, args: object, by = a) => {
        const id = await offers(template, args, by);
        await answers(by === a ? b : a, id, 'accept');
        return id;
      };
      const asks = async (template: string, args: object) =>
        answers(a, await offers(template, args), 'withdraw');
      const due = { due_time: '明天 12:00' };
      const often = { ...due, every_days: 1, times: 3 };

      // Something each gave the other before: counted in, or not meant for this.
      const byMe = { already_paid: [await ctx.gives(a, b)] };
      const byThem = { already_paid: [await ctx.gives(b, a)] };
      const rice = { commodity: '大米', quantity: 2 };
      const task = { amount_yuan: 20, place_id: 'county-gate', ...often };
      const loan = { amount_yuan: 50, repay_yuan: 52, collateral: '大米', collateral_quantity: 3 };
      // Something they agreed on before, which any of these may take the place of.
      await signed('promise', due);
      await asks('buy', { ...rice, amount_yuan: 10, ...often, ...byMe });
      await asks('buy', { ...rice, amount_yuan: 10, pay_time: '后天 12:00', ...byMe });
      await asks('sell', { ...rice, amount_yuan: 10, ...due, ...byThem });
      await asks('entrust', { ...rice, ...often });
      await asks('charge', { amount_yuan: 20, ...often, ...byThem });
      await asks('pay_for_task', { ...task, ...byMe });
      await asks('do_task', { ...task, ...byThem });
      // The same for the shop, which neither paid nor was paid.
      const forShop = { as_enterprise_id: 'mill' };
      await asks('buy', { ...rice, amount_yuan: 10, ...due, ...forShop });
      await asks('charge', { amount_yuan: 20, ...due, ...forShop });
      await asks('pay_for_task', { ...task, ...forShop });
      await asks('do_task', { ...task, ...forShop });
      await asks('lend', { amount_yuan: 50, repay_yuan: 52, ...due, ...forShop });
      await asks('meet', { ...due, expires_time: '2 小时后' });
      await asks('promise', { ...due, expires_time: '2 小时后' });
      await asks('borrow', { ...loan, ...due, ...byThem });

      // What is owed: paid before its day, put off, let go, passed on to somebody else.
      const cash = ctx.balanceOf(b);
      const pays = { amount_yuan: 30, ...due, already_paid: [] };
      await answers(a, `${await signed('pay', pays)}.1`, 'pay');
      need(ctx.balanceOf(b) === cash + 3_000, 'paid before its day, and the money is not there');
      const later = `${await signed('pay', pays)}.1`;
      await answers(b, later, 'extend', { due_time: '3 天后' });
      await answers(b, later, 'assign', { to_person: c });
      need(book().obligations[later]!.creditorId === c, 'passed on, and still owed to the first');
      await answers(c, later, 'forgive');
      need(book().obligations[later]!.status !== 'open', 'let go, and still owed');

      // What was pledged for a loan is taken once it is not paid back: nothing was left to pay with.
      await ctx.mustOk(a, 'transfer_pay', { to_account: c, commodity: '大米', quantity: 3 });
      await ctx.mustOk(b, 'propose_agreement', {
        template: 'lend',
        to_person: c,
        text: '三斤米押我这儿。',
        ...loan,
        due_time: '1 小时后',
      });
      const lent = last();
      await answers(c, lent, 'accept');
      await ctx.mustOk(c, 'transfer_pay', {
        to_account: a,
        amount_yuan: Math.floor(ctx.balanceOf(c) / 100),
        for_id: 'none',
      });
      const held = () => world().agents[b]!.inventory['大米'] ?? 0;
      const had = held();
      // The day of grace after it fell due goes by as well.
      ctx.advance(26 * HOUR_MS);
      const owed = Object.values(book().obligations).find(
        ({ source, debtorId, status }) =>
          source.id === lent && debtorId === c && status !== 'fulfilled',
      );
      need(owed !== undefined, 'a loan not paid back is on no record');
      await answers(b, owed!.id, 'enforce');
      need(held() >= had + 3, 'what was pledged did not go to the lender');

      await ctx.mustOk(a, 'bank_account', { action: 'deposit', amount_yuan: 300 });
      await ctx.mustOk(a, 'bank_account', { action: 'withdraw', amount_yuan: 200 });
      const lock = async () => {
        await ctx.mustOk(a, 'bank_account', {
          action: 'escrow_lock',
          amount_yuan: 20,
          to_person: b,
          purpose: '借梯子的押金',
        });
        return Object.keys(world().residentCommerce!.deposits).at(-1)!;
      };
      await ctx.mustOk(b, 'bank_account', { action: 'escrow_release', escrow_id: await lock() });
      await ctx.mustOk(a, 'bank_account', { action: 'escrow_settle', escrow_id: await lock() });
    },
  },
  {
    id: 'every-trade',
    domain: 'commerce',
    description:
      'A mill opens its floor to visitors, drops a good, lets one of its staff run it and owes them a wage it had not the money for; what people sell each other goes by parcel, is carried round for pay and sent back',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const mill = () => world().enterprises['mill']!;
      const owner = String(mill().ownerAgentId);
      const place = mill().placeId!;
      const [guest, rider] = buildersIn(runtime.manifest).filter((id) => id !== owner) as [
        string,
        string,
      ];
      const hand = String(
        mustHave(
          mill().employeeAgentIds.find((id) => String(id) !== owner),
          'nobody works at the mill',
        ),
      );
      for (const id of [owner, guest]) {
        await ctx.fundFromRichest(id, 1_000);
        await ctx.goToAndArrive(id, place);
      }
      const policy = (change: object) =>
        ctx.mustOk(owner, 'set_shop_policy', { firm_id: 'mill', ...change });

      await policy({ service_name: '看磨坊', service_price_yuan: 5, service_minutes: 60 });
      const venue = Object.values(commerceFreedomStateOf(world())!.venues.venues).find(
        ({ serviceLabel, active }) => active && serviceLabel === '看磨坊',
      )!.venueId;
      const inside = { venue_id: venue, hours: 1 };
      await ctx.mustOk(guest, 'sleep_or_rest', { action: 'play', ...inside });
      ctx.advance(HOUR_MS);
      await ctx.mustOk(guest, 'health_or_study', { action: 'study', ...inside });
      await policy({ remove_skus: [Object.keys(mill().operatingPolicy!.skus)[0]] });
      await policy({ manager_ids: [hand] });

      // Sold by one to another who is not there: sent, and brought by whoever wants to earn it.
      await ctx.fromPort(owner, { 大米: 6 });
      const offer = async () => {
        await ctx.mustOk(owner, 'market_sell', {
          action: 'list',
          commodity: '大米',
          quantity: 6,
          unit_price_yuan: 4,
        });
        return Object.values(world().residentCommerce!.offers)
          .filter((one) => one.sellerId === owner && one.sellerAccount === undefined && one.active)
          .at(-1)!.id;
      };
      const offered = await offer();
      await ctx.mustOk(owner, 'market_sell', {
        action: 'reprice',
        offer_id: offered,
        unit_price_yuan: 5,
      });
      await ctx.goToAndArrive(guest, 'county-gate');
      await ctx.mustOk(guest, 'query_table', { topic: 'market', side: 'buy' });
      await ctx.mustOk(guest, 'market_buy', { item_or_offer_id: offered, quantity: 2 });
      const order = () =>
        Object.values(world().residentCommerce!.orders).find(
          ({ offerId, buyerId }) => offerId === offered && buyerId === guest,
        )!;
      await ctx.mustOk(owner, 'fulfill_order', { action: 'deliver', order_id: order().id });
      const parcel = () => world().residentLogistics!.parcels[order().parcelId!]!;
      need(parcel() !== undefined, 'sent, and no parcel is on its way');
      ctx.advance(parcel().arrivesAt - world().clock.now + 60_000);
      await ctx.mustOk(rider, 'fulfill_order', {
        action: 'deliver_gig',
        order_id: order().parcelId,
      });
      need(order().status === 'delivered', `brought, and it is ${order().status}`);
      // Not as good as it was said to be: something off the price, and the rice stays.
      await ctx.mustOk(owner, 'fulfill_order', {
        action: 'refund',
        order_id: order().id,
        refund_yuan: 4,
      });
      need(order().refunded === 400, `four yuan back, and it was ${order().refunded}`);

      // Somebody asks for work there at a wage of their own, and then for a little less.
      for (const daily_wage_yuan of [260, 240])
        await ctx.mustOk(guest, 'job_employment', {
          action: 'apply',
          firm_id: 'mill',
          daily_wage_yuan,
        });

      // A wage the mill had not the money for is fetched once it has.
      await ctx.mustOk(owner, 'transfer_pay', {
        as_enterprise_id: 'mill',
        to_account: guest,
        amount_yuan: Math.floor(mill().balance / 100),
        for_id: 'none',
      });
      await ctx.goToAndArrive(hand, place);
      await ctx.mustOk(hand, 'work_shift', { action: 'start', firm_id: 'mill', hours: 4 });
      ctx.advance(5 * HOUR_MS);
      await ctx.mustOk(owner, 'manage_enterprise', {
        action: 'fund',
        firm_id: 'mill',
        amount_yuan: 500,
      });
      // Whoever runs it says what is made, and tries out something of their own there.
      await ctx.mustOk(owner, 'cook_or_craft', {
        action: 'try',
        firm_id: 'mill',
        recipe_name: '油面',
        method: 'mix',
        materials: [
          { commodity: '面粉', quantity: 1 },
          { commodity: '食用油', quantity: 0.1 },
        ],
      });
      ctx.advance(HOUR_MS);
      const line = mustHave(mill().productionRecipeId, 'the mill makes nothing');
      await ctx.mustOk(owner, 'work_shift', { action: 'start', recipe_id: line, hours: 1 });
      const purse = ctx.balanceOf(hand);
      await ctx.mustOk(hand, 'job_employment', { action: 'claim_wage', firm_id: 'mill' });
      need(ctx.balanceOf(hand) > purse, 'the wage fetched did not come');
    },
  },
  {
    id: 'every-say',
    domain: 'memory-habits',
    description:
      'Habits are set, paused, taken up and dropped; what one remembers and holds is noted and found again; somebody asks for land and leave to build, and what an office did is opposed in every way there is',
    town: (manifest) => {
      const { agents, enterprises } = manifest.initialWorld;
      const id = String(enterprises['mill']!.employeeAgentIds.at(-1));
      const learnt = { ...agents[id]!, educationScore: 2_000 };
      const initialWorld = { ...manifest.initialWorld, agents: { ...agents, [id]: learnt } };
      const { seed, rhythm, townDefinition } = manifest;
      return {
        ...manifest,
        initialWorld,
        // What an exam asks for hangs on how much everybody has learnt.
        worldPolicies: serializableWorldPolicy(seed, initialWorld, rhythm, townDefinition),
      };
    },
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      // Somebody with a job, who learnt enough for the next exam (`town`).
      const one = String(world().enterprises['mill']!.employeeAgentIds.at(-1));
      const habit = (action: string, args: object) =>
        ctx.mustOk(one, 'manage_habit', { action, ...args });
      const counter = Object.values(world().residentCommerce!.offers).find(
        (offer) => offer.active && offer.counter === true && offer.sellerId !== one,
      );
      const sleep = { kind: 'sleep' };
      const buy = { kind: 'buy', item: mustHave(counter, 'no counter').commodity };
      const work = { kind: 'commute-work', place_id: 'county-mill' };
      const hours = { at_time: '09:00', until_time: '16:00' };
      await habit('set', { ...sleep, at_time: '22:30', until_time: '06:30' });
      await habit('set', { kind: 'eat', item: '大米', below_threshold: 50, max_price_yuan: 8 });
      await habit('set', { ...buy, below_threshold: 3, max_price_yuan: 30 });
      await habit('set', { ...work, ...hours });
      for (const which of [sleep, buy, work])
        for (const action of ['pause', 'resume', 'cancel']) await habit(action, which);

      const notes = (args: Readonly<Record<string, unknown>>) =>
        ctx.mustOk(one, 'remember_note', args);
      const { content: noted } = await notes({
        ...{ text: '想开一家面馆', kind: 'intention', about: '面馆', horizon: 'long' },
      });
      const ref_id = mustHave(/\bI\d+\b/u.exec(noted)?.[0], `no ID to name it by: ${noted}`);
      await notes({ text: '面馆先放一放', kind: 'intention', ref_id, status: 'shelved' });
      await notes({ text: '去看铺面', when: '明天 08:00' });
      await ctx.mustOk(one, 'submit_feedback', {
        kind: 'ux_friction',
        target: 'query_table',
        what: '铺面太多，翻不过来',
        suggestion: '按租金排',
      });
      await ctx.mustOk(one, 'recall_memory', {
        query: '面馆',
        about: '面馆',
        provenance: 'witnessed',
        offset: 0,
        limit: 5,
      });
      await ctx.mustOk(one, 'recall_memory', { query: '路', place: 'county-gate' });
      await ctx.mustOk(one, 'health_or_study', {
        action: 'exam',
        exam_level: (world().agents[one]?.educationLevel ?? 0) + 1,
      });
      await ctx.mustOk(one, 'post_public', {
        action: 'post',
        board_id: 'app-shops',
        title: '找铺面',
        text: '想开面馆，谁有铺面？',
      });

      // Land asked for, granted by the office, and leave to build on it.
      const seats = () => world().publicGovernance!.authority.offices!.seats;
      const mayor = String(seats().mayor!.holder!.residentId);
      const asks = buildersIn(runtime.manifest).find((id) => id !== mayor && id !== one)!;
      await ctx.fundFromRichest(asks, 9_000);
      const lot = 'parcel-grant-west-1';
      await ctx.mustOk(asks, 'build_on_land', { action: 'land_grant', parcel_id: lot });
      const last = () => Object.keys(runtime.state.agreements!.agreements).at(-1)!;
      await ctx.mustOk(mayor, 'respond_agreement', { ref_id: last(), answer: 'accept' });
      await ctx.mustOk(asks, 'build_on_land', {
        action: 'permit_apply',
        parcel_id: lot,
        house_type: 'eu-h60-v1',
      });
      const permit = Object.keys(w3PropertyStateOf(world()).permits ?? {}).at(-1)!;
      await ctx.mustOk(mayor, 'build_on_land', {
        action: 'permit_decide',
        permit_id: permit,
        decision: 'grant',
        reason: '地是你的，房子也不高。',
      });

      // The land is pledged to somebody who lends on it, and free again when they say so.
      const pledge = { property_id: lot, amount_yuan: 200 };
      const pledges = (by: string, to_person: string) =>
        ctx.mustOk(by, 'manage_property', { action: 'pledge', to_person, ...pledge });
      await pledges(asks, one);
      await pledges(one, asks);
      const lien = Object.values(propertyRegistryOf(world()).records)
        .flatMap(({ liens }) => liens)
        .find(({ holderId }) => holderId === one)!;
      await ctx.mustOk(one, 'manage_property', {
        action: 'release_pledge',
        pledge_id: lien.lienId,
      });
      // A firm builds it for a price, or they do, as far as the money goes.
      const joiner = world().enterprises['carpentry']!;
      const boss = String(joiner.ownerAgentId);
      for (const id of [asks, boss]) await ctx.goToAndArrive(id, 'county-gate');
      await ctx.mustOk(asks, 'build_on_land', {
        action: 'build_contract',
        parcel_id: lot,
        house_type: 'eu-h60-v1',
        firm_id: joiner.enterpriseId,
        price_yuan: 60_000,
        advance_yuan: 100,
        due_time: '20 天后',
        already_paid: [await ctx.gives(asks, 'enterprise:carpentry')],
      });
      await ctx.mustOk(asks, 'build_on_land', {
        action: 'build',
        parcel_id: lot,
        house_type: 'eu-h60-v1',
        budget_yuan: 2_500,
        daily_wage_yuan: 170,
        open_slots: 2,
        buy_from: 'cheapest',
      });

      // A court may say several things at once, and to whom.
      const judge = String(seats().judge!.holder!.residentId);
      const wronged = mustHave(
        buildersIn(runtime.manifest).find((id) => id !== asks && id !== judge && id !== mayor),
        'nobody to go to court',
      );
      const sues = { to_person: asks, due_time: '3 小时后', text: '把借的梯子还来。' };
      await ctx.goToAndArrive(wronged, 'county-gate');
      await ctx.mustOk(wronged, 'propose_agreement', { template: 'promise', ...sues });
      const promise = last();
      await ctx.mustOk(asks, 'respond_agreement', { ref_id: promise, answer: 'accept' });
      const files = { action: 'file', against: promise, text: '梯子没还。' };
      await ctx.mustOk(wronged, 'court_case', files);
      const case_id = Object.keys(runtime.state.agreements!.cases).at(-1)!;
      await ctx.mustOk(asks, 'court_case', { action: 'answer', case_id, text: '断了一级。' });
      await ctx.mustOk(judge, 'court_case', {
        action: 'rule',
        case_id,
        text: '梯子修好再还，先赔五块。',
        remedies: [
          { kind: 'transfer', from_id: asks, to_id: wronged, amount_yuan: 5 },
          { kind: 'order', from_id: asks, to_id: wronged, text: '把梯子修好', due_time: '7 天后' },
          { kind: 'discharge', obligation_id: promise },
        ],
      });

      // What an office does, and every way to be against it.
      const civic = (by: string, args: object) => ctx.mustOk(by, 'civic_governance', { ...args });
      await civic(one, { action: 'stand', office: 'judge', text: '断事公道。' });
      await civic(one, { action: 'withdraw_candidacy', office: 'judge' });
      const bill = await civic(one, {
        action: 'propose_bill',
        to_account: asks,
        amount_yuan: 50,
        text: '谢他修好了路灯。',
      });
      await civic(asks, {
        action: 'object_bill',
        bill_id: /bill_id=([\w-]+)/u.exec(bill.content)![1],
        text: '不用给我钱。',
      });
      const decree = await civic(mayor, {
        action: 'decree',
        policy_key: 'market.stall_fee',
        policy_value: '3',
        text: '摊位费低一点。',
      });
      await civic(one, {
        action: 'petition_overturn',
        decision_id: /decision_id=([\w-]+)/u.exec(decree.content)?.[1],
        text: '没有先问过大家。',
      });
      await civic(one, { action: 'petition_remove', person_id: mayor, text: '不听大家的。' });

      // A shop has the water laid on that it did without.
      const dry = mustHave(
        Object.values(utilityNetworkLedgerOf(world())!.connections).find(
          ({ accountId, activeAt }) =>
            activeAt === undefined &&
            ctx.wakeableIds.includes(String(world().enterprises[accountId]?.ownerAgentId)),
        ),
        'every shop has water',
      );
      await ctx.mustOk(
        String(world().enterprises[dry.accountId]!.ownerAgentId),
        'manage_property',
        {
          action: 'utility_connect',
          connection_id: dry.connectionId,
        },
      );
      need(
        utilityNetworkLedgerOf(world())!.connections[dry.connectionId]!.activeAt !== undefined,
        'connected, and no water',
      );
    },
  },
];
