/**
 * Residents of a long rehearsal who mind their own living, so that a town is still at work after a
 * month: eat, sleep, find work and go to it, keep a shop in inputs, hands and money, find a home,
 * rent or build when they have the savings, and, as mayor, list more land once none is left. What
 * their brief writes out (an answer, a permit, a job, a home) they do as it is written; the rest
 * they choose by plain rules of thumb. This walks the paths of the town. It says nothing about how
 * people who think would live, and no rule of it reaches the town.
 */
import { legalCapacityOf, type OpenSocietyRuntime } from '@aivilization/worker';
import {
  enterpriseWorkRoom,
  interTownV2BoardView,
  isAgentOnOutwork,
  listedParcels,
  permitsOf,
  propertyRegistryOf,
  readInterTownTradeState,
  readTownRule,
  unplacedStartupFallbackPlace,
  vacantShopfronts,
  w3PropertyStateOf,
  type WorldProjection,
} from '@aivilization/world';
import { holderOf, isAt } from './dealers';
import type { Call, Move } from './follower';
import { writtenCalls } from './writtenCalls';

type EnterpriseState = WorldProjection['enterprises'][string];

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** What a brief writes that a sensible resident does when it is there. */
const DONE_AS_WRITTEN =
  /^(?:respond_agreement\(.*answer="(?:accept|confirm|pay|start|complete)"|manage_property\(action="home_move"|build_on_land\(action="(?:permit_decide|build)"|job_employment|propose_agreement\(template="rent"|fulfill_order|vote\(candidate_id|civic_governance\(action="(?:decree|tax_pay)"|go_to)/u;
/** What the rules of thumb are made of. */
const THUMB = {
  daysOfInputs: 3,
  shelf: 20,
  /** A firm hires one more when it can pay everybody this many days. */
  daysOfWages: 12,
  wageCents: 14_000,
  toRentCents: 600_000,
  buildSqm: 40,
  /** What building costs, a square metre. */
  buildCentsPerSqm: 95_000,
  releaseLots: 2,
};
const EDIBLE = ['熟食', '一碗面', '豆腐', '大米', '挂面', '鸡蛋', '蔬菜'];

type Today = { readonly day: number; readonly done: Set<string>; idleDays: number };
type Recipe = {
  readonly id: string;
  readonly industryTag?: string;
  readonly inputs: Readonly<Record<string, number>>;
  readonly outputs: Readonly<Record<string, number>>;
  readonly skillRequirements: readonly { readonly workMs: number }[];
};

export class Livelihood {
  private readonly today = new Map<string, Today>();
  private readonly recipes: ReadonlyMap<string, Recipe>;
  private readonly priceOf: (good: string) => number;
  constructor(private readonly runtime: OpenSocietyRuntime) {
    const { w1, founding } = runtime.townDefinition;
    this.recipes = new Map(
      ((w1?.production?.recipes ?? []) as readonly Recipe[]).map((one) => [one.id, one]),
    );
    const reserves = founding.endowment.marketReservesByGood ?? {};
    this.priceOf = (good) => {
      const pool = reserves[good];
      return pool === undefined ? 0 : pool.currencyReserve / pool.commodityReserve;
    };
  }

  /** What they do next, or nothing: then they wait. */
  next(actorId: string, brief: string): Move | undefined {
    const { state } = this.runtime;
    const { world } = state;
    const me = world.agents[actorId];
    if (me === undefined || isAgentOnOutwork(world, actorId)) return undefined;
    const now = world.clock.now;
    const day = Math.floor(now / DAY_MS);
    const hour = Math.floor((now % DAY_MS) / HOUR_MS);
    let mine = this.today.get(actorId);
    if (mine === undefined || mine.day !== day) {
      mine = { day, done: new Set(), idleDays: mine?.idleDays ?? 0 };
      this.today.set(actorId, mine);
    }
    const { done } = mine;
    /** Each thing once a day (or as often as its name changes). */
    const once = (key: string, call: () => Call | undefined): Call | undefined => {
      if (done.has(key)) return undefined;
      const made = call();
      if (made !== undefined) done.add(key);
      return made;
    };
    /** Done at a place: they go there first. */
    const at = (place: string, key: string, call: () => Call | undefined): Call | undefined =>
      done.has(key)
        ? undefined
        : isAt(state, actorId, place)
          ? once(key, call)
          : once(`go:${place}:${hour}`, () => ({ name: 'go_to', args: { destination: place } }));

    const { satiety, energy, health } = me.physiology;
    if (satiety < 45) {
      const meal = this.meal(actorId, hour, once, at);
      if (meal !== undefined) return meal;
    }
    if (hour >= 22 || hour < 6 || energy < 20) {
      const home = me.residenceLocationId;
      const part = hour < 12 ? 'morning' : 'evening';
      if (home != null && !isAt(state, actorId, home) && energy >= 20) {
        const homeward = once(`home:${part}`, () => ({
          name: 'go_to',
          args: { destination: home },
        }));
        if (homeward !== undefined) return homeward;
      }
      return once(`sleep:${part}`, () => ({ name: 'sleep_or_rest', args: { action: 'sleep' } }));
    }
    const written = this.asWritten(brief, me.balance, done);
    if (written !== undefined) return written;
    if (legalCapacityOf(state, actorId) !== 'full') return undefined;
    if (health < 60) {
      const doctor = at('county-clinic', 'doctor', () => ({
        name: 'health_or_study',
        args: { action: 'doctor' },
      }));
      if (doctor !== undefined) return doctor;
    }
    if (holderOf(state, 'mayor') === actorId) {
      const land = once('land', () => this.listLand());
      if (land !== undefined) return land;
    }
    const firms = Object.values(world.enterprises).filter(
      (firm) => String(firm.ownerAgentId) === actorId && firm.status === 'active',
    );
    for (const firm of firms) {
      const kept = this.keepShop(firm, me.balance, hour, once, at);
      if (kept !== undefined) return kept;
    }
    const savings = this.invest(actorId, me.balance, firms.length, once, at);
    if (savings !== undefined) return savings;
    if (firms.length > 0) return undefined;
    if (me.job !== null) {
      mine.idleDays = 0;
      if (hour < 7 || hour >= 16) return undefined;
      const employer = Object.values(world.enterprises).find((firm) =>
        firm.employeeAgentIds.map(String).includes(actorId),
      );
      const place =
        employer === undefined
          ? world.publicLabor?.configuration.occupationPlaces?.[me.job]?.[0]
          : (employer.placeId ?? unplacedStartupFallbackPlace(world, employer.enterpriseId));
      return place === undefined
        ? undefined
        : at(place, 'shift', () => ({ name: 'work_shift', args: { action: 'start', hours: 8 } }));
    }
    if (state.lifeCourse?.retirements[actorId] !== undefined) return undefined;
    return once('out of work', () => {
      mine.idleDays += 1;
      const [away] = (['prefecture-factory'] as const).filter(() => mine.idleDays % 4 === 0);
      return away === undefined
        ? undefined
        : {
            name: 'leave_town',
            args: { action: 'work_away', destination_id: away, days: 10 },
          };
    });
  }

  /** The first call of the brief that is there to be made and was not made today. */
  private asWritten(brief: string, cash: number, done: Set<string>): Move | undefined {
    for (const written of writtenCalls(brief)) {
      if (!DONE_AS_WRITTEN.test(written.text) || done.has(written.text)) continue;
      // Everybody met by chance is not an errand: they go where a home or a job is.
      if (written.name === 'go_to' && !/你没有住处|你租下了/u.test(brief)) continue;
      const rent = /最近一份房租是一个月 ([\d,]+(?:\.\d+)?) 元/u.exec(brief)?.[1];
      const fills: Readonly<Record<string, unknown>> = {
        amount_yuan: Math.min(
          rent === undefined ? 200 : Number(rent.replaceAll(',', '')),
          Math.floor(cash / 200),
        ),
        until_time: '30 天后',
        quantity: 1,
        text: '照镇上说的办。',
        max_budget_yuan: Math.floor(cash / 100),
      };
      if (written.holes.some((hole) => hole !== '' && fills[hole] === undefined)) continue;
      done.add(written.text);
      return {
        name: written.name,
        args: {
          ...written.args,
          ...Object.fromEntries(written.holes.filter(Boolean).map((hole) => [hole, fills[hole]])),
        },
        because: { written, source: brief, filled: written.holes.length > 0 },
      };
    }
    return undefined;
  }

  private meal(
    actorId: string,
    hour: number,
    once: (key: string, call: () => Call | undefined) => Call | undefined,
    at: (place: string, key: string, call: () => Call | undefined) => Call | undefined,
  ): Call | undefined {
    const { world } = this.runtime.state;
    const me = world.agents[actorId]!;
    const own = EDIBLE.find((food) => (me.inventory[food] ?? 0) >= 1);
    if (own !== undefined)
      return once(`eat:${hour}`, () => ({ name: 'eat_or_use', args: { item: own } }));
    const [offer] = Object.values(world.residentCommerce?.offers ?? {})
      .filter(
        (one) =>
          one.active &&
          one.placeId !== undefined &&
          EDIBLE.includes(one.commodity) &&
          (one.shelf ?? 0) >= 2 &&
          one.unitPrice * 2 <= me.balance,
      )
      .sort((a, b) => a.unitPrice - b.unitPrice || (a.id < b.id ? -1 : 1));
    if (offer !== undefined)
      return at(offer.placeId!, `buy:${hour}`, () => ({
        name: 'market_buy',
        args: { item_or_offer_id: offer.id, quantity: 2 },
      }));
    return once(`import food:${hour}`, () => ({
      name: 'port_or_intertown_trade',
      args: { action: 'import', commodity: '大米', quantity: 2 },
    }));
  }

  private keepShop(
    firm: EnterpriseState,
    ownCash: number,
    hour: number,
    once: (key: string, call: () => Call | undefined) => Call | undefined,
    at: (place: string, key: string, call: () => Call | undefined) => Call | undefined,
  ): Call | undefined {
    const { state } = this.runtime;
    const { world } = state;
    const { enterpriseId: id } = firm;
    const recipe = this.recipes.get(firm.productionRecipeId ?? '');
    const hands = firm.employeeAgentIds.length;
    const wage = firm.jobPosting?.wageOffer ?? THUMB.wageCents;
    const manage = (args: Readonly<Record<string, unknown>>): Call => ({
      name: 'manage_enterprise',
      args: { firm_id: id, ...args },
    });
    const staff = (args: Readonly<Record<string, unknown>>): Call => ({
      name: 'job_employment',
      args: { firm_id: id, ...args },
    });
    const trade = (action: string, commodity: string, quantity: number): Call => ({
      name: 'port_or_intertown_trade',
      args: { action, commodity, quantity, as_enterprise_id: id },
    });
    if (firm.balance < 3 * wage * Math.max(1, hands) && ownCash > 300_000) {
      const funded = once(`fund:${id}`, () =>
        manage({ action: 'fund', amount_yuan: Math.floor(ownCash / 300) }),
      );
      if (funded !== undefined) return funded;
    }
    const sells =
      recipe === undefined
        ? Object.keys(firm.inventory).filter((good) => this.priceOf(good) > 0)
        : Object.keys(recipe.outputs);
    const skus = firm.operatingPolicy?.skus ?? {};
    const unpriced = sells.filter((good) => skus[good] === undefined);
    if (unpriced.length > 0) {
      const priced = once(`price:${id}`, () => ({
        name: 'set_shop_policy',
        args: {
          firm_id: id,
          auto_restock: true,
          skus: unpriced.slice(0, 20).map((commodity) => ({
            commodity,
            retail_price_yuan: Math.max(1, Math.round(this.priceOf(commodity) * 1.25)) / 100,
            target_shelf: THUMB.shelf,
          })),
        },
      }));
      if (priced !== undefined) return priced;
    }
    if (recipe !== undefined) {
      // One is at work eight hours, slower than the recipe says.
      const batches = Math.max(
        1,
        Math.floor(
          (5.5 * HOUR_MS * (hands + 1)) /
            Math.max(
              1,
              recipe.skillRequirements.reduce((sum, one) => sum + one.workMs, 0),
            ),
        ),
      );
      const cost = Object.entries(recipe.inputs).reduce(
        (sum, [good, each]) => sum + each * this.priceOf(good) * 1.15,
        0,
      );
      const days = Math.min(
        THUMB.daysOfInputs,
        firm.balance / 2 / Math.max(1, cost * Math.min(batches, 400)),
      );
      const wanted = Math.min(batches, 400) * days;
      const kept = THUMB.shelf * 3;
      for (const good of Object.keys(recipe.outputs)) {
        const offered = once(`offer:${id}:${good}`, () => this.offerToTowns(firm, good));
        if (offered !== undefined) return offered;
      }
      // Where the shelves are full, the rest goes to the port before more is made.
      for (const good of Object.keys(recipe.outputs)) {
        const spare = Math.floor((firm.inventory[good] ?? 0) - kept);
        if (spare < 1) continue;
        const sold = once(`export:${id}:${good}`, () => trade('export', good, spare));
        if (sold !== undefined) return sold;
      }
      for (const [good, each] of Object.entries(recipe.inputs)) {
        const short = Math.ceil(each * wanted - (firm.inventory[good] ?? 0));
        if (short < 1 || (firm.inventory[good] ?? 0) >= each * wanted * 0.4) continue;
        const nearby = once(`nearby:${id}:${good}`, () => this.buyFromTowns(firm, good, short));
        if (nearby !== undefined) return nearby;
        const bought = once(`input:${id}:${good}`, () => trade('import', good, short));
        if (bought !== undefined) return bought;
      }
    }
    const holds = enterpriseWorkRoom(world, firm) ?? 0;
    const target = firm.jobPosting?.openSlots ?? 0;
    if (
      hands >= target &&
      hands < holds &&
      firm.balance > THUMB.daysOfWages * wage * (hands + 1) &&
      (recipe !== undefined || hands === 0)
    ) {
      const posted = once(`hire:${id}`, () =>
        staff({ action: 'post_job', open_slots: hands + 1, daily_wage_yuan: wage / 100 }),
      );
      if (posted !== undefined) return posted;
    }
    if (hands > 0 && firm.balance < 2 * wage * hands && ownCash < 300_000) {
      const less = once(`layoff:${id}`, () =>
        staff({ action: 'layoff', employee_id: String(firm.employeeAgentIds.at(-1)) }),
      );
      if (less !== undefined) return less;
    }
    if (ownCash < 100_000 && firm.balance > 1_000_000) {
      const taken = once(`dividend:${id}`, () =>
        manage({ action: 'dividend', amount_yuan: 1_000 }),
      );
      if (taken !== undefined) return taken;
    }
    const place = firm.placeId ?? unplacedStartupFallbackPlace(world, id);
    if (recipe === undefined || place === undefined || hour < 7 || hour >= 16) return undefined;
    return at(place, `shift:${id}`, () => ({
      name: 'work_shift',
      args: { action: 'start', firm_id: id, hours: 8 },
    }));
  }

  /** What a shelf does not need goes on offer to the neighbour towns, in a lot a small firm can use. */
  private offerToTowns(
    { enterpriseId: firmId, inventory }: EnterpriseState,
    good: string,
  ): Call | undefined {
    const trade = readInterTownTradeState(this.runtime.state.world);
    const quantity = Math.min(THUMB.shelf, Math.floor((inventory[good] ?? 0) - THUMB.shelf));
    const open = Object.values(trade?.offers ?? {}).some(
      ({ offer, status }) =>
        status === 'open' && offer.sellerEnterpriseId === firmId && offer.commodity === good,
    );
    if (trade === undefined || open || quantity < 1) return undefined;
    return {
      name: 'port_or_intertown_trade',
      args: {
        action: 'intertown_sell',
        commodity: good,
        quantity,
        unit_price_yuan: Math.max(1, Math.round(this.priceOf(good))) / 100,
        as_enterprise_id: firmId,
      },
    };
  }

  /** A neighbour's offer of what the firm is short of, when it lands cheaper than the port's. */
  private buyFromTowns(firm: EnterpriseState, good: string, short: number): Call | undefined {
    const { world } = this.runtime.state;
    const trade = readInterTownTradeState(world);
    if (trade === undefined) return undefined;
    const [best] = interTownV2BoardView({
      projection: world,
      definition: this.runtime.townDefinition,
      townId: trade.townId,
    })
      .filter(
        ({ offer, quote }) =>
          offer.commodity === good &&
          quote !== undefined &&
          offer.quantity <= short * 3 &&
          quote.totalCents <= firm.balance / 2 &&
          quote.landedUnitPriceCents <= this.priceOf(good) * 1.15,
      )
      .sort((a, b) => a.quote!.landedUnitPriceCents - b.quote!.landedUnitPriceCents);
    return best === undefined
      ? undefined
      : {
          name: 'port_or_intertown_trade',
          args: {
            action: 'intertown_buy',
            offer_id: best.offer.offerId,
            as_enterprise_id: firm.enterpriseId,
          },
        };
  }

  /** With savings: a shop of their own in an empty shop of the town's, or a building. */
  private invest(
    actorId: string,
    cash: number,
    firms: number,
    once: (key: string, call: () => Call | undefined) => Call | undefined,
    at: (place: string, key: string, call: () => Call | undefined) => Call | undefined,
  ): Call | undefined {
    const { state, townDefinition } = this.runtime;
    const { world } = state;
    const property = w3PropertyStateOf(world);
    const land = Object.values(propertyRegistryOf(world).records).find(
      (one) =>
        one.rightKind === 'use-right' &&
        one.holderId === actorId &&
        property.landGrants?.[one.parcelId] !== undefined,
    );
    if (land !== undefined) {
      const { parcelId } = land;
      const terms = townDefinition.w3?.landGrant?.parcels?.find((one) => one.parcelId === parcelId);
      const asked = Object.values(permitsOf(world)).some((one) => one.parcelId === parcelId);
      if (!asked)
        return once(`permit:${parcelId}`, () => ({
          name: 'build_on_land',
          args: {
            action: 'permit_apply',
            parcel_id: parcelId,
            building_use: terms?.use ?? 'residential',
            area_sqm: THUMB.buildSqm,
          },
        }));
    }
    const building = THUMB.buildSqm * THUMB.buildCentsPerSqm;
    if (land === undefined && cash > building) {
      const lots = listedParcels(world, townDefinition.w3!.landGrant!)
        .filter((one) => property.landGrants?.[one.parcelId] === undefined)
        .filter((one) => one.floorPrice + building < cash)
        .sort((a, b) => b.floorPrice - a.floorPrice || (a.parcelId < b.parcelId ? -1 : 1));
      const [lot] = lots;
      if (lot !== undefined) {
        const got = once('land', () => ({
          name: 'build_on_land',
          args: { action: 'land_grant', parcel_id: lot.parcelId },
        }));
        if (got !== undefined) return got;
      }
    }
    if (firms > 0 || cash < THUMB.toRentCents) return undefined;
    const taken = new Set(
      Object.values(world.enterprises)
        .filter((one) => one.status !== 'closed')
        .map((one) => one.productionRecipeId),
    );
    const [shop] = [...vacantShopfronts(world, townDefinition.w1?.land.shopfronts ?? [])].sort(
      (a, b) => a.rentPerPeriod - b.rentPerPeriod || (a.placeId < b.placeId ? -1 : 1),
    );
    const [trade] = [...this.recipes.values()]
      .filter((one) => !taken.has(one.id) && one.industryTag !== undefined)
      .map((one) => ({ one, gain: this.gainOf(one) }))
      .filter(({ gain }) => gain > 0)
      .sort((a, b) => b.gain - a.gain);
    if (shop === undefined || trade === undefined) return undefined;
    return at(shop.placeId, 'found', () => ({
      name: 'manage_enterprise',
      args: {
        action: 'found',
        firm_name: `${Object.keys(trade.one.outputs)[0]!}铺${actorId.replace(/\D/gu, '')}`,
        amount_yuan: Math.floor((cash * 0.8) / 100),
        industry_tag: trade.one.industryTag,
        place_id: shop.placeId,
      },
    }));
  }

  /** What an hour at a recipe brings in, in cents, bought at the port and sold there. */
  private gainOf({ inputs, outputs, skillRequirements }: Recipe): number {
    const worth = (goods: Readonly<Record<string, number>>, margin: number) =>
      Object.entries(goods).reduce(
        (sum, [good, each]) => sum + each * this.priceOf(good) * margin,
        0,
      );
    const hours = skillRequirements.reduce((sum, one) => sum + one.workMs, 0) / HOUR_MS;
    return (worth(outputs, 0.88) - worth(inputs, 1.12)) / Math.max(0.01, hours);
  }

  /** The mayor lists more land once every listed lot is taken. */
  private listLand(): Call | undefined {
    const { state, townDefinition } = this.runtime;
    const terms = townDefinition.w3?.landGrant;
    if (terms === undefined) return undefined;
    const granted = w3PropertyStateOf(state.world).landGrants ?? {};
    const free = listedParcels(state.world, terms).filter(
      ({ parcelId }) => granted[parcelId] === undefined,
    );
    const reserve = (terms.parcels ?? []).filter((one) => one.reserve !== undefined).length;
    const released = Number(readTownRule(state.world, 'land.releasedLots') ?? 0);
    if (free.length > 0 || released >= reserve) return undefined;
    return {
      name: 'civic_governance',
      args: {
        action: 'decree',
        policy_key: 'land.released_lots',
        policy_value: String(Math.min(reserve, released + THUMB.releaseLots)),
        text: '挂出的地都批完了，再放两块。',
      },
    };
  }
}
