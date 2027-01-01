/**
 * Closed-loop verifier of the resident tools.
 *
 * Plays every core domain through the same entry a resident's model uses
 * (`executeResidentAgentTool`) against a real `county-g2` `OpenSocietyRuntime`, and checks both the
 * receipts and what actually changed in the town; each ends with the town's audit (`auditTown`):
 * money conserved to the cent and the journal replayed to the same state.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  auditTown,
  legalCapacityOf,
  OpenSocietyRuntime,
  residentIdentity,
  resultText,
  withStandingBuildings,
  type OpenSocietyManifest,
  ordinaryHomes,
  townShopLeases,
} from '@aivilization/worker';
import {
  builtPlaces,
  commerceFreedomStateOf,
  CONSTRUCTION_TRADE,
  factoryStateOf,
  firmSalesBetween,
  freightFor,
  heldFor,
  holdersOf,
  managingPartnersOf,
  dividedBy,
  industryStateOf,
  isMarketDayIndex,
  marketCalendarScheduleOf,
  practiceHoursOf,
  propertyRegistryOf,
  sharesOf,
  siteOnParcel,
  secondsOnFoot,
  isSocialInsuranceInsured,
  readSocialInsuranceState,
  sectorTaxScheduleOf,
  socialInsuranceTermsOf,
  townDefinitionReference,
  trafficOf,
  SOCIAL_INSURANCE_ACCOUNT_ID,
  serviceStateOf,
  settlementOf,
  vacantShopfronts,
  landPricesOf,
  shopRentCents,
  enterprisePartyId,
  townBorrowingList,
  publicServiceBalance,
  publicInfraTierOf,
} from '@aivilization/world';
import { layoutResidentBrief } from './brainInput/residentBrief';
import { townManifest } from './operator/init';
import { createResidentMemorySession } from './memory/memorySession';
import { loadWorkingMemory } from './memory/memoryLog';
import { prepareResidentMemoryGraph } from './memory/shadowRecall';
import { noteHeld, noteTown, nothingSeen, type Seen } from './offlineSeen';
import {
  executeResidentAgentTool,
  MEMORY_TOOLS,
  type ResidentAgentToolOutcome,
} from './residentAgentTools';
import { inProcessConnection } from './residentRoutes';
import type { TownConnection } from './townConnection';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export type VerifyLoopResult = {
  readonly id: string;
  readonly domain:
    | 'daily-life'
    | 'employment-business'
    | 'commerce'
    | 'online-logistics'
    | 'household-property-bank'
    | 'outwork'
    | 'moving-in'
    | 'building'
    | 'governance-court'
    | 'memory-habits';
  readonly ok: boolean;
  readonly steps: number;
  readonly durationMs: number;
  readonly moneyDeltaCents: number;
  readonly error?: string;
};

export type VerifyLoopDefinition = {
  readonly id: string;
  readonly domain: VerifyLoopResult['domain'];
  readonly description: string;
  /** What this town is like before anything happens in it, when the founded one will not do. */
  readonly town?: (manifest: OpenSocietyManifest) => OpenSocietyManifest;
  readonly run: (ctx: LoopContext) => Promise<void>;
};

export type VerifyLoopReport = {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly moneyConservationOk: boolean;
  readonly results: readonly VerifyLoopResult[];
  readonly seen: Seen;
};

type CallResult = ResidentAgentToolOutcome & { readonly raw: unknown };

class LoopContext {
  readonly runtime: OpenSocietyRuntime;
  readonly root: string;
  readonly wakeableIds: readonly string[];
  steps = 0;
  private reqSeq = 0;
  private readonly connections = new Map<string, TownConnection>();
  private readonly memoryDir: string;

  constructor(
    root: string,
    runtime: OpenSocietyRuntime,
    wakeableIds: readonly string[],
    private readonly seen: Seen,
    private readonly onCall?: (tool: string, args: unknown, receipt: string) => void,
  ) {
    this.root = root;
    this.runtime = runtime;
    this.wakeableIds = wakeableIds;
    this.memoryDir = join(root, 'memory');
  }

  private connectionFor(actorId: string): TownConnection {
    let conn = this.connections.get(actorId);
    if (conn === undefined) {
      // Numbered, not random: how a trial of a recipe turns out hangs on the request.
      conn = inProcessConnection(this.runtime, actorId, () => `vl-${++this.reqSeq}`);
      this.connections.set(actorId, conn);
    }
    return conn;
  }

  adult(index: number): string {
    const id = this.wakeableIds[index];
    if (id === undefined) throw new Error(`missing wakeable adult at index ${index}`);
    return id;
  }

  totalDomesticMoneyCents(): number {
    return this.runtime.state.world.moneySupply;
  }

  /** Moves the clock on by `ms`; the town may stop earlier on the way, where something happens. */
  advance(ms: number): void {
    const now = () => this.runtime.state.world.clock.now;
    const until = now() + Math.max(0, ms);
    while (now() < until) {
      // While everyone waits for a bill, let the runtime stop at each real boundary.
      // Short errands still check progress every half hour.
      const dt = Math.min(ms >= DAY_MS ? DAY_MS : 30 * 60_000, until - now());
      const res = this.runtime.advanceTime(dt, `vl-adv-${++this.reqSeq}`);
      if (!res.ok) throw new Error(`advanceTime(${dt}) failed: ${res.error ?? 'unknown'}`);
      noteHeld(this.seen, this.runtime);
    }
  }

  async call(
    actorId: string,
    toolName: string,
    args: Readonly<Record<string, unknown>> = {},
  ): Promise<CallResult> {
    this.steps += 1;
    let raw: unknown;
    const invoke = (req: OpenToolRequest) => {
      raw = this.runtime.invoke(actorId, req);
      return Promise.resolve(raw);
    };
    this.runtime.beginTurn(actorId);
    try {
      const memory = MEMORY_TOOLS.some(({ name }) => name === toolName)
        ? await this.memoryOf(actorId)
        : undefined;
      const out = await executeResidentAgentTool(
        { name: toolName, arguments: JSON.stringify(args) },
        this.connectionFor(actorId),
        invoke,
        memory === undefined ? {} : { memory },
      );
      this.onCall?.(toolName, args, out.content);
      if (raw !== null && typeof raw === 'object' && 'cause' in raw)
        throw new Error(`${toolName} was refused without a reason to give: ${String(raw.cause)}`);
      return { ...out, raw };
    } finally {
      this.runtime.finishTurn(actorId, { summary: `verify-loops:${toolName}` });
    }
  }

  /** A resident's own memory in a wake that begins now, with the graph of it a wake reads. */
  private async memoryOf(actorId: string) {
    const directory = join(this.memoryDir, actorId);
    const wake = {
      directory,
      context: this.runtime.context(actorId) as Readonly<Record<string, unknown>>,
      memory: loadWorkingMemory(directory),
      turnId: `vl-turn-${this.steps}`,
    };
    const connection = this.connectionFor(actorId);
    const graph = await prepareResidentMemoryGraph({ ...wake, actorId, connection });
    if (graph === undefined) throw new Error(`no memory graph for ${actorId}`);
    return createResidentMemorySession({ ...wake, ...graph });
  }

  async mustOk(
    actorId: string,
    toolName: string,
    args: Readonly<Record<string, unknown>> = {},
  ): Promise<CallResult> {
    const res = await this.call(actorId, toolName, args);
    if (!res.ok || res.content.startsWith('Error [')) {
      throw new Error(`${toolName}(${JSON.stringify(args)}) failed: ${res.content}`);
    }
    if (res.raw !== null && typeof res.raw === 'object' && 'ok' in res.raw && res.raw.ok !== true) {
      throw new Error(
        `${toolName}(${JSON.stringify(args)}) underlying ok!==true: ${JSON.stringify(res.raw)}`,
      );
    }
    return res;
  }

  /** Buys at the port, for oneself or a firm, and waits for the lorry. */
  async fromPort(
    actorId: string,
    goods: Readonly<Record<string, number>>,
    firmId?: string,
  ): Promise<void> {
    for (const [commodity, quantity] of Object.entries(goods))
      await this.mustOk(actorId, 'port_trade', {
        action: 'import',
        commodity,
        quantity,
        ...(firmId === undefined ? {} : { as_enterprise_id: firmId }),
      });
    this.untilHere(
      firmId === undefined ? { kind: 'agent', id: actorId } : { kind: 'enterprise', id: firmId },
    );
  }
  /** Until all that is on the way to somebody is there. */
  untilHere(whom: Parameters<typeof freightFor>[1]): void {
    for (;;) {
      const { world } = this.runtime.state;
      const last = freightFor(world, whom).at(-1);
      if (last === undefined) return;
      this.advance(Math.max(60_000, last.expectedAt - world.clock.now));
    }
  }

  async goToAndArrive(actorId: string, destination: string): Promise<void> {
    const agent = this.runtime.state.world.agents[actorId];
    if (agent?.locationId === destination) return;
    await this.mustOk(actorId, 'go_to', { destination });
    for (let i = 0; i < 8; i++) {
      this.advance(30 * 60_000);
      if (this.runtime.state.world.agents[actorId]?.locationId === destination) return;
    }
  }

  /** What this resident reads when they wake now, as the model gets it. */
  brief(actorId: string): string {
    this.runtime.beginTurn(actorId);
    const context = this.runtime.context(actorId) as Readonly<Record<string, unknown>>;
    this.runtime.finishTurn(actorId, { summary: 'verify-loops:brief' });
    return layoutResidentBrief({ mode: 'wake', context }).text;
  }

  balanceOf(actorId: string): number {
    return this.runtime.state.world.agents[actorId]?.balance ?? 0;
  }

  async fundFromRichest(targetId: string, amountYuan: number): Promise<void> {
    const targetCents = Math.round(amountYuan * 100);
    const current = this.balanceOf(targetId);
    if (current >= targetCents) return;
    const needed = targetCents - current;
    const richest = this.wakeableIds
      .filter((id) => id !== targetId)
      .sort((a, b) => this.balanceOf(b) - this.balanceOf(a))[0];
    if (richest === undefined || this.balanceOf(richest) < needed) return;
    await this.mustOk(richest, 'transfer_pay', {
      to_account: targetId,
      amount_yuan: Math.ceil(needed / 100),
      purpose: 'other',
      for_id: 'none',
    });
  }

  /** Nothing in this loop deals with outside: the town's money is what it was. */
  assertNoMoneyFromOutside(beforeCents: number, label: string): void {
    const delta = this.totalDomesticMoneyCents() - beforeCents;
    if (delta !== 0) throw new Error(`money came or went in ${label}: delta=${delta} cents`);
  }
}

function mustHave<T>(value: T | undefined | null, what: string): NonNullable<T> {
  if (value === undefined || value === null) throw new Error(what);
  return value as NonNullable<T>;
}

function findWakeableAdults(runtime: OpenSocietyRuntime, minCount = 12): string[] {
  const all = Object.keys(runtime.state.world.agents).sort();
  const out: string[] = [];
  for (const id of all) {
    const lc = runtime.state.lifeCourse?.residents[id];
    if (lc !== undefined && lc.stage !== 'adult' && lc.stage !== 'elder') continue;
    try {
      runtime.beginTurn(id);
      runtime.finishTurn(id, { summary: 'probe' });
      out.push(id);
      if (out.length >= minCount) break;
    } catch {
      // Skip non-wakeable/infant bodies.
    }
  }
  return out;
}

const SHOP_LOT = 'parcel-grant-centre-1';
const HOUSE_LOT = 'parcel-grant-west-1';
/** Grown people without a job or a firm, in one order: two who build, then those they may hire. */
function buildersIn({ initialWorld }: OpenSocietyManifest): readonly string[] {
  const firms = Object.values(initialWorld.enterprises);
  return Object.values(initialWorld.agents)
    .filter(
      (one) =>
        one.job === null &&
        one.balance >= 100_000 &&
        !firms.some((firm) => firm.ownerAgentId === one.agentId),
    )
    .map((one) => String(one.agentId))
    .sort();
}

const withHome = (manifest: OpenSocietyManifest): readonly string[] =>
  buildersIn(manifest).filter(
    (id) => manifest.initialWorld.agents[id]?.residenceLocationId != null,
  );

export const VERIFY_LOOP_DEFINITIONS: readonly VerifyLoopDefinition[] = [
  {
    id: 'daily-life-cycle',
    domain: 'daily-life',
    description: 'Query market, travel, buy food, eat, sleep, and study',
    async run(ctx) {
      const actor = ctx.adult(0);
      await ctx.mustOk(actor, 'query_table', { topic: 'market' });
      await ctx.mustOk(actor, 'query_table', { topic: 'places' });

      const offers = Object.values(ctx.runtime.state.world.residentCommerce?.offers ?? {}).filter(
        (o) => o.active && o.sellerId !== actor && (o.shelf ?? o.maxQuantity) > 0,
      );
      if (offers.length === 0) throw new Error('no active offers found on Day 0');
      const edibleOffer =
        offers.find((o) =>
          ['一碗面', '熟食', '大米饭', '面条', '馒头', '豆腐'].includes(o.commodity),
        ) ?? offers[0]!;
      if (edibleOffer.placeId !== undefined) await ctx.goToAndArrive(actor, edibleOffer.placeId);
      await ctx.fundFromRichest(actor, Math.max(20, Math.ceil((edibleOffer.unitPrice * 2) / 100)));
      const invBefore =
        ctx.runtime.state.world.agents[actor]?.inventory[edibleOffer.commodity] ?? 0;
      await ctx.mustOk(actor, 'market_buy', {
        item_or_offer_id: edibleOffer.id,
        quantity: 1,
      });
      const invAfter = ctx.runtime.state.world.agents[actor]?.inventory[edibleOffer.commodity] ?? 0;
      if (invAfter <= invBefore) {
        throw new Error(`expected inventory of ${edibleOffer.commodity} to increase after buy`);
      }
      await ctx.mustOk(actor, 'eat_or_use', { item: edibleOffer.commodity, quantity: 1 });

      await ctx.mustOk(actor, 'sleep_or_rest', { action: 'sleep', hours: 2 });
      ctx.advance(2 * HOUR_MS);

      const schoolPlace =
        Object.values(ctx.runtime.state.world.locations).find(
          (l) => l.activityAffinities.includes('study') || l.locationId.includes('school'),
        )?.locationId ?? 'county-school';
      if (ctx.runtime.state.world.locations[schoolPlace] !== undefined) {
        await ctx.goToAndArrive(actor, schoolPlace);
      }
      const eduBefore = ctx.runtime.state.world.agents[actor]?.educationScore ?? 0;
      await ctx.mustOk(actor, 'health_or_study', { action: 'study', hours: 1 });
      ctx.advance(HOUR_MS);
      const eduAfter = ctx.runtime.state.world.agents[actor]?.educationScore ?? 0;
      if (eduAfter < eduBefore) {
        throw new Error(`education score regressed: ${eduBefore} -> ${eduAfter}`);
      }
    },
  },
  {
    id: 'own-recipe',
    domain: 'daily-life',
    description:
      'Two bought ingredients tried out at home, registered, made again, sold, eaten; the same recipe at a firm',
    async run(ctx) {
      const world = () => ctx.runtime.state.world;
      const [cook, eater] = withHome(ctx.runtime.manifest);
      if (cook === undefined || eater === undefined) throw new Error('nobody free with a home');
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const held = (id: string, good: string) => world().agents[id]!.inventory[good] ?? 0;
      const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
      const satietyOfOne = (good: string) =>
        industryStateOf(world()).goods[good]!.coordinates['nutrition']!;
      const rest = () =>
        ctx.advance(
          Math.max(0, (world().activityTimeByAgent[cook]?.availableAt ?? 0) - world().clock.now),
        );
      const [GRAIN, GREENS, BRICK] = ['大米', '蔬菜', '砖'] as const;
      const BY_NAME = Object.fromEntries(
        [GRAIN, GREENS].map((good) => [
          good,
          ctx.runtime.manifest.townDefinition!.industry!.useSpace.points.find(
            (point) => point.definitionId === good,
          )!.coordinates['nutrition']!,
        ]),
      );
      await ctx.fromPort(cook, { [GRAIN]: 16, [GREENS]: 12 });
      const home = world().agents[cook]!.residenceLocationId!;
      const materials = [
        { commodity: GRAIN, quantity: 1.2 },
        { commodity: GREENS, quantity: 0.8 },
      ];
      const total = 1.2 * BY_NAME[GRAIN]! + 0.8 * BY_NAME[GREENS]!;
      /** How much there is in somebody's hands of what they call so. */
      const labels = (id: string): Record<string, number> =>
        Object.fromEntries(
          Object.entries(world().agents[id]!.inventory).map(([good, n]) => [good.split('#')[0], n]),
        );
      /** The recipe somebody got right under this name, as they were told when it was done. */
      const triedRight = (id: string, name: string) =>
        ctx.runtime
          .experiences(id)
          .filter((one) => one.summary.startsWith(`「${name}」做完了`))
          .map((one) => /recipe_id="([^"]+)"/u.exec(one.summary)?.[1])
          .find((one) => one !== undefined);
      const tryOut = (args: Readonly<Record<string, unknown>>) =>
        ctx.call(cook, 'cook_or_craft', { action: 'try', method: 'mix', ...args });

      // Where nobody has them in there is nowhere to do it.
      await ctx.goToAndArrive(cook, 'county-gate');
      const away = await tryOut({ recipe_name: '甲', materials });
      need(!away.ok && away.content.includes(home), `cooking away from home: ${away.content}`);
      await ctx.goToAndArrive(cook, home);

      const stock = { ...world().agents[cook]!.inventory };
      const inedible = await tryOut({
        recipe_name: '治百病',
        materials: [...materials, { commodity: BRICK, quantity: 1 }],
      });
      need(!inedible.ok && inedible.content.includes(BRICK), `inedible: ${inedible.content}`);
      const posing = await tryOut({ recipe_name: '家电', materials });
      need(!posing.ok && posing.content.includes('自制家电'), `a borrowed name: ${posing.content}`);
      need(
        JSON.stringify(world().agents[cook]!.inventory) === JSON.stringify(stock),
        'a refused recipe took something',
      );

      // Trying out may fail; what went in is gone either way.
      let recipeId: string | undefined;
      for (let time = 0; time < 5 && recipeId === undefined; time++) {
        const grain = held(cook, GRAIN);
        const tried = await ctx.mustOk(cook, 'cook_or_craft', {
          action: 'try',
          recipe_name: '甲',
          method: 'mix',
          materials,
        });
        need(near(grain - held(cook, GRAIN), 1.2), 'the ingredients did not leave the stock');
        need(
          (world().activityTimeByAgent[cook]?.availableAt ?? 0) > world().clock.now,
          'cooking took no time',
        );
        need(!('甲' in labels(cook)), 'the dish was there before it was done');
        need(tried.content.includes('做完才进'), `when it is done is not said: ${tried.content}`);
        rest();
        recipeId = triedRight(cook, '甲');
      }
      need(recipeId !== undefined, 'nothing came of five tries');
      // Put down half way: nothing made, and every ingredient back.
      const whole = { ...world().agents[cook]!.inventory };
      await ctx.mustOk(cook, 'cook_or_craft', {
        action: 'try',
        recipe_name: '半途',
        method: 'mix',
        materials,
      });
      ctx.advance(60_000);
      const stopped = await ctx.mustOk(cook, 'work_shift', { action: 'stop' });
      need(stopped.content.includes('退回'), `no word of the materials: ${stopped.content}`);
      need(
        JSON.stringify(world().agents[cook]!.inventory) === JSON.stringify(whole) ||
          [GRAIN, GREENS].every((good) => near(held(cook, good), whole[good]!)),
        'what was not used did not come back',
      );
      need(!('半途' in labels(cook)), 'something came of a trial put down');
      // What came right once is made again at home, registered or not.
      await ctx.mustOk(cook, 'cook_or_craft', { action: 'make', recipe_id: recipeId });
      await ctx.mustOk(cook, 'work_shift', { action: 'stop' });
      await ctx.mustOk(cook, 'cook_or_craft', {
        action: 'register',
        recipe_id: recipeId,
        recipe_name: '乙',
      });
      const stolen = await ctx.call(eater, 'cook_or_craft', {
        action: 'make',
        recipe_id: recipeId,
      });
      need(!stolen.ok, 'somebody made a recipe that was never opened to them');

      const makeAs = async (label: string) => {
        const had = { ...world().agents[cook]!.inventory };
        await ctx.mustOk(cook, 'cook_or_craft', {
          action: 'make',
          recipe_id: recipeId,
          times: 2,
        });
        rest();
        const good = Object.keys(world().agents[cook]!.inventory).find((one) =>
          one.startsWith(`${label}#`),
        );
        if (good === undefined) throw new Error(`no ${label} in stock`);
        need(near(held(cook, good) - (had[good] ?? 0), 4), 'not four portions out of two makings');
        need(near((had[GRAIN] ?? 0) - held(cook, GRAIN), 2.4), 'the ingredients do not add up');
        need(near(satietyOfOne(good) * 2, total), 'a portion does not hold what went into it');
        return good;
      };
      const dish = await makeAs('乙');
      // Another name is the same thing.
      await ctx.mustOk(cook, 'cook_or_craft', {
        action: 'register',
        recipe_id: recipeId,
        recipe_name: '治百病',
      });
      const renamed = await makeAs('治百病');
      need(satietyOfOne(renamed) === satietyOfOne(dish), 'a name changed what it does');

      // Worked over again it holds no more than it did.
      await ctx.mustOk(cook, 'cook_or_craft', {
        action: 'try',
        recipe_name: '丙',
        method: 'mix',
        materials: [{ commodity: renamed, quantity: 3 }],
      });
      rest();
      const reworked = Object.entries(world().agents[cook]!.inventory).filter(([good]) =>
        good.startsWith('丙#'),
      );
      need(
        reworked.reduce((sum, [good, n]) => sum + n * satietyOfOne(good), 0) <=
          3 * satietyOfOne(renamed) + 1e-6,
        'working a dish over made food out of nothing',
      );

      // Listed, bought, bundled, given and eaten by the name it goes by, which is all they read.
      await ctx.goToAndArrive(eater, home);
      const nameless = (told: string) => {
        need(!/#[0-9a-f]{8}/u.test(told), `a mark where the name says it: ${told}`);
      };
      const purse = { cook: ctx.balanceOf(cook), eater: ctx.balanceOf(eater) };
      const portions = held(cook, dish);
      nameless(
        (
          await ctx.mustOk(cook, 'market_sell', {
            action: 'list',
            commodity: '乙',
            quantity: 2,
            unit_price_yuan: 5,
          })
        ).content,
      );
      const offer = Object.values(world().residentCommerce?.offers ?? {}).find(
        (one) => one.active && one.commodity === dish,
      )!;
      const seen = await ctx.mustOk(eater, 'query_table', { topic: 'market', filter: '乙' });
      need(
        seen.content.includes(GRAIN) && seen.content.includes(GREENS),
        `the buyer cannot see what it is made of: ${seen.content}`,
      );
      need(!seen.content.includes(recipeId!), 'the way it is made was given away');
      nameless(seen.content);
      nameless(
        (await ctx.mustOk(eater, 'market_buy', { item_or_offer_id: '乙', quantity: 1 })).content,
      );
      nameless(ctx.brief(eater));
      const order = Object.values(world().residentCommerce?.orders ?? {}).find(
        (one) => one.buyerId === eater && one.commodity === dish,
      );
      if (held(eater, dish) === 0 && order !== undefined) {
        await ctx.mustOk(cook, 'fulfill_order', { action: 'deliver', order_id: order.id });
        if (held(eater, dish) === 0 || ctx.balanceOf(cook) === purse.cook)
          await ctx.call(eater, 'fulfill_order', {
            action: 'confirm_receipt',
            order_id: order.id,
          });
      }
      need(held(eater, dish) === 1, 'the buyer did not get the portion');
      need(ctx.balanceOf(eater) === purse.eater - 500, 'the buyer paid another price');
      need(ctx.balanceOf(cook) === purse.cook + 500, 'the cook was not paid the price');
      const hungry = world().agents[eater]!.physiology.satiety;
      await ctx.mustOk(eater, 'eat_or_use', { item: '乙' });
      const fed = world().agents[eater]!.physiology.satiety;
      need(fed > hungry && fed - hungry <= satietyOfOne(dish) + 1e-6, `fed ${hungry} -> ${fed}`);
      need(held(eater, dish) === 0, 'what was eaten is still there');
      await ctx.mustOk(cook, 'market_sell', { action: 'withdraw', offer_id: offer.id });
      need(near(held(cook, dish), portions - 1), 'the unsold portion did not come back');
      await ctx.mustOk(cook, 'market_sell', {
        action: 'list',
        bundle_items: [{ commodity: '乙', quantity: 1 }],
        unit_price_yuan: 4,
      });
      const [bundle] = Object.keys(commerceFreedomStateOf(world())!.bundles.bundles);
      await ctx.mustOk(eater, 'market_buy', { item_or_offer_id: bundle, quantity: 1 });
      need(held(eater, dish) === 1, 'what was in the bundle was not handed over');
      await ctx.mustOk(cook, 'transfer_pay', { to_account: eater, commodity: '乙', quantity: 1 });
      need(held(eater, dish) === 2, 'a gift by name did not arrive');

      // The same recipe in a firm: made by its owner's hand, then as what the firm makes.
      await ctx.mustOk(cook, 'manage_enterprise', {
        action: 'found',
        firm_name: '验证食堂',
        industry_tag: 'catering',
        amount_yuan: 1000,
      });
      const firmId = Object.values(world().enterprises).find(
        (one) => one.name === '验证食堂',
      )!.enterpriseId;
      const store = (good: string) => world().enterprises[firmId]!.inventory[good] ?? 0;
      for (const [commodity, quantity] of [
        [GRAIN, 4.8],
        [GREENS, 3.2],
      ] as const)
        await ctx.mustOk(cook, 'transfer_pay', {
          to_account: `enterprise:${firmId}`,
          commodity,
          quantity,
        });
      await ctx.mustOk(cook, 'cook_or_craft', {
        action: 'make',
        recipe_id: recipeId,
        firm_id: firmId,
      });
      rest();
      need(near(store(renamed), 2) && near(store(GRAIN), 3.6), 'the firm kitchen does not add up');
      await ctx.mustOk(cook, 'manage_enterprise', {
        action: 'set_line',
        firm_id: firmId,
        recipe_id: recipeId,
      });
      await ctx.mustOk(cook, 'work_shift', { action: 'start', firm_id: firmId, hours: 2 });
      ctx.advance(2 * HOUR_MS);
      need(
        store(renamed) > 2 && near(store(renamed) * 0.6 + store(GRAIN), 4.8),
        `the shift does not add up: ${JSON.stringify(world().enterprises[firmId]!.inventory)}`,
      );
      // A shift stopped half way: the batches done are there, the materials of the others back.
      await ctx.fromPort(cook, { [GRAIN]: 6, [GREENS]: 4 }, firmId);
      const [dishes, grain] = [store(renamed), store(GRAIN)];
      await ctx.mustOk(cook, 'work_shift', { action: 'start', firm_id: firmId, hours: 2 });
      const running = Object.values(factoryStateOf(world()).sessions).find(
        (one) => one.enterpriseId === firmId && one.status === 'active',
      )!;
      need(running.evaluation.batches > 1, 'the shift makes one batch: nothing to stop between');
      need(store(renamed) === dishes, 'what the shift makes was there at its start');
      ctx.advance(Math.floor((running.endsAt - running.startedAt) * 0.7));
      await ctx.mustOk(cook, 'work_shift', { action: 'stop' });
      const [more, gone] = [store(renamed) - dishes, grain - store(GRAIN)];
      need(
        more > 0 && more < running.evaluation.batches * 2 && near(gone, more * 0.6),
        `a stopped shift does not add up: ${more} made, ${gone} ${GRAIN} gone`,
      );
      const [shift] = Object.values(factoryStateOf(world()).sessions).filter(
        (one) => one.enterpriseId === firmId,
      );
      need(shift?.workerProficiency === 0.7, 'whoever is new at it works like an old hand');
      need(
        practiceHoursOf(world(), cook, 'catering') > 2,
        'cooking at home and in the shop are not in one book',
      );
      // Heat wants something to burn and something that heats. A home has both, for as little as
      // one likes; a firm burns what is in its store.
      const cooked = { method: 'heat', materials: [{ commodity: GRAIN, quantity: 0.5 }] };
      const cold = await tryOut({ ...cooked, recipe_name: '丁', firm_id: firmId });
      need(!cold.ok && cold.content.includes('电'), `heated without power: ${cold.content}`);
      const uncooked = held(cook, GRAIN);
      await ctx.fromPort(cook, { [GRAIN]: 2 });
      for (let time = 0; time < 4 && triedRight(cook, '丁') === undefined; time++) {
        await ctx.mustOk(cook, 'cook_or_craft', { action: 'try', recipe_name: '丁', ...cooked });
        rest();
      }
      const porridge = Object.keys(world().agents[cook]!.inventory).find((one) =>
        one.startsWith('丁#'),
      );
      need(porridge !== undefined, 'nothing cooked on the stove at home');
      need(held(cook, '电') === 0, 'power was put in a pocket');
      need(
        held(cook, porridge!) * satietyOfOne(porridge!) <= 0.5 * BY_NAME[GRAIN]! + 1e-6 &&
          held(cook, GRAIN) < uncooked + 2,
        'half a portion of rice made more than half a portion of food',
      );

      // Whoever gets the same thing right alone may make it, whoever registered it first.
      const theirs = world().agents[eater]!.residenceLocationId!;
      await ctx.fromPort(eater, { [GRAIN]: 8, [GREENS]: 5 });
      await ctx.goToAndArrive(eater, theirs);
      const copy = { action: 'try', recipe_name: '戊', method: 'mix', materials };
      for (let time = 0; time < 5; time++) {
        await ctx.mustOk(eater, 'cook_or_craft', copy);
        ctx.advance(2 * HOUR_MS);
        if (triedRight(eater, '戊') !== undefined) break;
      }
      const second = await ctx.call(eater, 'cook_or_craft', {
        action: 'register',
        recipe_id: recipeId,
      });
      need(!second.ok && second.content.includes(recipeId!), `registered twice: ${second.content}`);
      await ctx.mustOk(eater, 'cook_or_craft', { action: 'make', recipe_id: recipeId });
      ctx.advance(2 * HOUR_MS);

      // At somebody's home they use the stove while there is somebody in, as a pupil or a guest does.
      if (theirs !== home) {
        await ctx.fromPort(cook, { [GRAIN]: 2, [GREENS]: 2 });
        await ctx.goToAndArrive(cook, theirs);
        await ctx.mustOk(cook, 'cook_or_craft', { action: 'make', recipe_id: recipeId });
        rest();
        for (const [id, { locationId, residenceLocationId }] of Object.entries(world().agents))
          if (
            residenceLocationId === theirs &&
            locationId === theirs &&
            ctx.wakeableIds.includes(id)
          )
            await ctx.goToAndArrive(id, 'county-gate');
        const nobodyIn = Object.values(world().agents).every(
          (one) => one.residenceLocationId !== theirs || one.locationId !== theirs,
        );
        const alone = await ctx.call(cook, 'cook_or_craft', {
          action: 'make',
          recipe_id: recipeId,
        });
        need(!nobodyIn || !alone.ok, 'they cook in a house with nobody in');
      }
      // Opened to all, anybody may read it and make it.
      await ctx.mustOk(cook, 'cook_or_craft', {
        action: 'register',
        recipe_id: recipeId,
        is_public: true,
      });
      const mine = await ctx.mustOk(eater, 'query_table', { topic: 'business', scope: 'mine' });
      need(mine.content.includes(recipeId!), 'a public recipe is not to be read');
    },
  },
  {
    id: 'employment-and-startup',
    domain: 'employment-business',
    description:
      'Query jobs, found enterprise with place+industry, set shop policy incrementally, import, work shift, dividend',
    async run(ctx) {
      const worker = ctx.adult(1);
      const founder = ctx.adult(2);
      const jobsRes = await ctx.mustOk(worker, 'query_table', { topic: 'jobs' });
      if (!jobsRes.content.includes('<system>topic=jobs')) {
        throw new Error(`missing jobs TSV footer: ${jobsRes.content}`);
      }

      const [vacant] = vacantShopfronts(
        ctx.runtime.state.world,
        ctx.runtime.townDefinition.w1!.land.shopfronts!,
      );
      const workPlace = vacant!.placeId;

      await ctx.fundFromRichest(founder, 2000);
      await ctx.goToAndArrive(founder, workPlace);
      await ctx.mustOk(founder, 'manage_enterprise', {
        action: 'found',
        firm_name: '验证杂货铺',
        amount_yuan: 1000,
        place_id: workPlace,
        industry_tag: 'retail',
      });

      const firm = Object.values(ctx.runtime.state.world.enterprises).find(
        (e) => e.ownerAgentId === founder && e.name === '验证杂货铺',
      );
      if (firm === undefined) {
        throw new Error('founded enterprise not present in world state');
      }
      if (firm.placeId !== workPlace || firm.industryTag !== 'retail') {
        throw new Error(
          `founded enterprise lost place/industry: placeId=${firm.placeId}, industryTag=${firm.industryTag}`,
        );
      }

      await ctx.mustOk(founder, 'job_employment', {
        action: 'post_job',
        firm_id: firm.enterpriseId,
        open_slots: 1,
        daily_wage_yuan: 120,
      });

      // Worker leaves any existing job and applies to our newly founded enterprise.
      const workerAgent = ctx.runtime.state.world.agents[worker];
      if (workerAgent?.job !== null && workerAgent?.job !== undefined) {
        await ctx.mustOk(worker, 'job_employment', { action: 'leave' });
      }
      await ctx.mustOk(worker, 'job_employment', {
        action: 'apply',
        firm_id: firm.enterpriseId,
      });
      if (
        !(
          (ctx.runtime.state.world.enterprises[firm.enterpriseId]?.employeeAgentIds ??
            []) as readonly string[]
        ).includes(worker)
      ) {
        throw new Error('worker was not added to enterprise employeeAgentIds after apply');
      }

      await ctx.mustOk(founder, 'set_shop_policy', {
        firm_id: firm.enterpriseId,
        auto_restock: false,
        buy_from: 'town-first',
        cash_reserve_yuan: 100,
        skus: [
          {
            commodity: '大米',
            retail_price_yuan: 6.5,
            target_shelf: 10,
            target_stock: 20,
            max_buy_price_yuan: 5.5,
          },
        ],
      });
      // Incremental update must keep 大米 SKU and auto_restock=false intact!
      await ctx.mustOk(founder, 'set_shop_policy', {
        firm_id: firm.enterpriseId,
        cash_reserve_yuan: 120,
      });
      const mergedPolicy = ctx.runtime.state.world.enterprises[firm.enterpriseId]?.operatingPolicy;
      if (mergedPolicy?.skus['大米'] === undefined || mergedPolicy.autoRestock !== false) {
        throw new Error(
          `set_shop_policy did not merge incrementally: autoRestock=${mergedPolicy?.autoRestock}, skus=${Object.keys(mergedPolicy?.skus ?? {}).join(',')}`,
        );
      }

      await ctx.fromPort(founder, { 大米: 2 }, firm.enterpriseId);
      await ctx.goToAndArrive(worker, workPlace);
      await ctx.mustOk(worker, 'work_shift', {
        action: 'start',
        firm_id: firm.enterpriseId,
        hours: 1,
      });
      ctx.advance(HOUR_MS);
      // The hour is in the book, and both of them read it.
      const said = '1 小时（新手）';
      const own = await ctx.mustOk(worker, 'query_table', { topic: 'jobs' });
      if (!own.content.includes(said)) throw new Error(`no word of one's own practice: ${said}`);
      const seen = await ctx.mustOk(founder, 'query_table', { topic: 'people', filter: worker });
      if (!seen.content.includes(said)) throw new Error(`the owner cannot see it: ${seen.content}`);
      await ctx.mustOk(founder, 'manage_enterprise', {
        action: 'dividend',
        firm_id: firm.enterpriseId,
        amount_yuan: 1,
      });
    },
  },
  {
    id: 'goods-on-the-way',
    domain: 'employment-business',
    description:
      'Bought at the port: paid, on the way, there when the lorry is; a shift without materials waits for it and begins by itself',
    async run(ctx) {
      const world = () => ctx.runtime.state.world;
      const recipeOf = (id = '') => world().recipes?.find((one) => one.id === id);
      const firm = Object.values(world().enterprises)
        .sort((a, b) => (a.enterpriseId < b.enterpriseId ? -1 : 1))
        .find(
          ({ ownerAgentId, productionRecipeId, placeId, status }) =>
            status === 'active' &&
            placeId !== undefined &&
            ctx.wakeableIds.includes(String(ownerAgentId)) &&
            Object.keys(recipeOf(productionRecipeId)?.inputs ?? {}).length > 0,
        );
      if (firm === undefined) throw new Error('no firm makes something of anything');
      const { enterpriseId: firmId, ownerAgentId } = firm;
      const owner = String(ownerAgentId);
      const recipe = recipeOf(firm.productionRecipeId)!;
      const [[good, each], ...others] = Object.entries(recipe.inputs) as [
        [string, number],
        ...[string, number][],
      ];
      const stock = () => world().enterprises[firmId]!.inventory[good] ?? 0;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      await ctx.mustOk(owner, 'set_shop_policy', {
        firm_id: firmId,
        auto_restock: false,
        // More than there is, so that there is something to make.
        skus: Object.keys(recipe.outputs).map((made) => ({
          commodity: made,
          retail_price_yuan: 5,
          target_shelf: 0,
          target_stock: Math.ceil(world().enterprises[firmId]!.inventory[made] ?? 0) + 5_000,
        })),
      });
      await ctx.goToAndArrive(owner, firm.placeId!);
      if (others.length > 0)
        await ctx.fromPort(
          owner,
          Object.fromEntries(others.map(([one, n]) => [one, Math.ceil(n * 3)])),
          firmId,
        );
      if (stock() > 0)
        await ctx.mustOk(owner, 'port_trade', {
          action: 'export',
          commodity: good,
          quantity: stock(),
          as_enterprise_id: firmId,
        });
      const shift = { action: 'start', firm_id: firmId, hours: 6 };
      const idle = await ctx.call(owner, 'work_shift', shift);
      need(!idle.ok && idle.content.includes(good), `began on nothing: ${idle.content}`);

      const [till, supply] = [world().enterprises[firmId]!.balance, world().moneySupply];
      const quantity = Math.ceil(each * 3);
      const bought = await ctx.mustOk(owner, 'port_trade', {
        action: 'import',
        commodity: good,
        quantity,
        as_enterprise_id: firmId,
      });
      need(bought.content.includes('在路上'), `not told when it comes: ${bought.content}`);
      const paid = till - world().enterprises[firmId]!.balance;
      need(paid > 0 && supply - world().moneySupply === paid, 'the goods were not paid at once');
      need(stock() < each, 'the goods were there before the lorry');
      const [coming] = freightFor(world(), { kind: 'enterprise', id: firmId });
      need(coming?.quantity === quantity, 'the goods are nowhere');
      const books = await ctx.mustOk(owner, 'query_table', { topic: 'business', filter: firmId });
      need(books.content.includes('on_the_way'), 'the shop does not say what is on the way');

      const began = await ctx.mustOk(owner, 'work_shift', shift);
      need(began.content.includes('自动接着干'), `not told it waits: ${began.content}`);
      const making = () =>
        Object.values(factoryStateOf(world()).sessions).filter(
          (one) => one.enterpriseId === firmId && one.workerId === owner,
        );
      const before = making().length;
      ctx.untilHere({ kind: 'enterprise', id: firmId });
      need(making().length === before + 1, 'the work did not begin when the goods were there');
      const told = ctx.brief(owner);
      need(told.includes(`从口岸买的 ${good}`), 'nobody said the goods are there');
    },
  },
  {
    id: 'job-ends',
    domain: 'employment-business',
    description:
      'Laid off, given notice, closed: the contract, its payday, the way to work and the place on the posting go at once, both sides hear why, and what an owner pays himself is paid',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const [owner, hand] = buildersIn(runtime.manifest) as [string, string];
      const [vacant] = vacantShopfronts(
        runtime.state.world,
        runtime.townDefinition.w1!.land.shopfronts!,
      );
      const { placeId } = vacant!;
      await ctx.fundFromRichest(owner, 3_000);
      for (const id of [owner, hand]) await ctx.goToAndArrive(id, placeId);
      await ctx.mustOk(owner, 'manage_enterprise', {
        action: 'found',
        firm_name: '来去铺',
        amount_yuan: 1_000,
        place_id: placeId,
        industry_tag: 'retail',
      });
      const firmId = Object.values(runtime.state.world.enterprises).find(
        ({ name }) => name === '来去铺',
      )!.enterpriseId;
      const firm = () => runtime.state.world.enterprises[firmId]!;
      const staff = () => firm().employeeAgentIds.map(String);
      const contracts = () => Object.values(runtime.state.agreements!.agreements);
      const heard = (id: string) => ctx.brief(id);
      const job = (by: string, args: Record<string, unknown>) =>
        ctx.mustOk(by, 'job_employment', { firm_id: firmId, ...args });
      const hire = async (wage = 120) => {
        await job(owner, { action: 'hire', employee_id: hand, daily_wage_yuan: wage });
        const { id } = contracts().at(-1)!;
        await ctx.mustOk(hand, 'respond_agreement', { ref_id: id, answer: 'accept' });
        need(staff().includes(hand), 'signed, and not on the staff');
        return id;
      };
      const nothingLeft = (id: string, why: string) => {
        const { agreements, openObligations, obligations } = runtime.state.agreements!;
        need(agreements[id]!.ended?.why === why, `${id}: ${JSON.stringify(agreements[id]!.ended)}`);
        need(!staff().includes(hand), `${why}, and still on the staff`);
        need(
          !openObligations.some((one) => obligations[one]!.source.id === id),
          `${why}, and a payday is still to come`,
        );
        need(
          !(runtime.state.residents[hand]!.routines ?? []).some(
            ({ status, spec }) =>
              status === 'active' && spec.kind === 'commute-work' && spec.placeId === placeId,
          ),
          `${why}, and the body still goes there`,
        );
      };

      // Two hours at this wage cost more than the shop has left after its first rent.
      const first = await hire(3_200);
      await job(owner, { action: 'post_job', open_slots: 1, daily_wage_yuan: 120 });
      // The shop cannot pay next month's rent out as a dividend.
      const { balance } = firm();
      const drain = await ctx.call(owner, 'manage_enterprise', {
        action: 'dividend',
        firm_id: firmId,
        amount_yuan: balance / 100,
      });
      need(
        !drain.ok && drain.content.includes('firm-owes-first') && firm().balance === balance,
        'owner took the rent before closing',
      );
      await ctx.mustOk(hand, 'work_shift', { action: 'start', firm_id: firmId, hours: 2 });
      ctx.advance(2 * HOUR_MS);
      const owed = firm().wageArrears ?? 0;
      need(owed > 0, 'no wages are owed');
      const before = [ctx.balanceOf(owner), ctx.balanceOf(hand)];
      const commitsBeforePay = ctx.runtime.journal.commits.length;
      await ctx.mustOk(owner, 'transfer_pay', {
        to_account: hand,
        amount_yuan: owed / 100,
        for_id: 'wages',
      });
      const payLaborEvents = ctx.runtime.journal.commits
        .slice(commitsBeforePay)
        .flatMap((commit) => commit.worldEvents ?? [])
        .filter((event) => event.type === 'ResidentLaborCommitted');
      const payLaborTxs = payLaborEvents.flatMap((event) =>
        event.type === 'ResidentLaborCommitted' ? event.payload.transactions : [],
      );
      const grossPaidInTransfer = payLaborEvents
        .flatMap((event) => (event.type === 'ResidentLaborCommitted' ? event.payload.payroll : []))
        .filter((e) => e.type === 'EnterpriseEarnedWagePaid')
        .reduce((sum, e) => sum + (e.type === 'EnterpriseEarnedWagePaid' ? e.amountCents : 0), 0);
      const taxInTransfer = payLaborTxs
        .flatMap((tx) => tx.entries)
        .filter((entry) => entry.account.accountId === 'treasury:public-treasury')
        .reduce((sum, entry) => sum + entry.amount, 0);
      const socialInTransfer = payLaborTxs
        .filter((tx) => tx.reason === 'social-insurance-contribution')
        .reduce((sum, tx) => sum + (tx.entries[1]?.amount ?? 0), 0);
      const handNetDelta = ctx.balanceOf(hand) - before[1]!;
      need(
        before[0]! - ctx.balanceOf(owner) === owed &&
          handNetDelta + taxInTransfer + socialInTransfer === owed &&
          grossPaidInTransfer === owed,
        `wage paid from owner's pocket did not conserve gross = net + tax + personal social: owner paid ${before[0]! - ctx.balanceOf(owner)}, net ${handNetDelta}, tax ${taxInTransfer}, social ${socialInTransfer}, owed ${owed}`,
      );
      need((firm().wageArrears ?? 0) === 0, 'paid, and still owed');

      await job(owner, { action: 'layoff', employee_id: hand, text: '生意淡，养不起人' });
      nothingLeft(first, 'laid-off');
      need(heard(hand).includes('生意淡，养不起人'), 'nobody told them why');
      need(
        firm().jobPosting!.openSlots - staff().length === 1,
        'their place is on the posting again',
      );
      // Somebody let go does not walk back in: the owner is asked.
      await job(hand, { action: 'apply' });
      need(!staff().includes(hand), 'let go, and taken on again without a word of the owner');
      const again = contracts().at(-1)!.id;
      await ctx.mustOk(owner, 'respond_agreement', { ref_id: again, answer: 'accept' });
      need(staff().includes(hand), 'the owner said yes, and they are not taken on');

      // On the way home from the job they had lost.
      const { activityTimeByAgent, clock } = runtime.state.world;
      ctx.advance(Math.max(0, (activityTimeByAgent[hand]?.availableAt ?? 0) - clock.now) + 60_000);
      await job(hand, { action: 'leave', text: '家里有事' });
      nothingLeft(again, 'resigned');
      need(heard(owner).includes('家里有事'), 'the owner was not told');
      // Whoever left of their own accord comes back by the posting, and the owner hears of it.
      await job(owner, { action: 'post_job', open_slots: 2, daily_wage_yuan: 120 });
      await job(hand, { action: 'apply' });
      need(staff().includes(hand), 'the posting did not take them');
      need(heard(owner).includes('看了招工牌'), 'the owner was not told who came');
      // Gone and back before the owner looks: they read how it stands, not whom to hire again.
      await job(hand, { action: 'leave' });
      await job(hand, { action: 'apply' });
      const reads = heard(owner);
      need(
        staff().includes(hand) && reads.includes('后来又回来了') && !reads.includes('要再用'),
        `the owner is told to hire again somebody who is back: ${reads}`,
      );
      await job(hand, { action: 'leave' });
      const last = await hire();
      await ctx.mustOk(owner, 'transfer_pay', {
        to_account: `enterprise:${firmId}`,
        amount_yuan: 1000,
      });
      await ctx.mustOk(owner, 'manage_enterprise', { action: 'close', firm_id: firmId });
      nothingLeft(last, 'firm-closed');
      need(heard(hand).includes('关门了'), 'nobody told them the shop closed');
    },
  },
  {
    id: 'paid-once',
    domain: 'employment-business',
    description:
      'Money given before, between and after the signing, whole or in part, is paid once; a gift as large as a debt, and money for something else, pay nothing that was agreed',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const book = () => runtime.state.agreements!;
      const last = () => Object.values(book().agreements).at(-1)!;
      const [payee, payer] = buildersIn(runtime.manifest) as [string, string];
      for (const id of [payee, payer]) {
        await ctx.fundFromRichest(id, 6_000);
        await ctx.goToAndArrive(id, 'county-gate');
      }
      /** All the money that ever went from one of them to the other, in yuan. */
      const given = (from: string, to: string) =>
        (Object.values(runtime.state.world.residentCommerce?.receipts ?? {})
          .filter((one) => one.fromId === from && one.toId === to)
          .reduce((sum, { amount }) => sum + amount, 0) +
          runtime.journal.commits
            .flatMap((commit) => commit.worldEvents ?? [])
            .flatMap((event) =>
              event.type === 'ResidentAgreementSettled' ? event.payload.transfers : [],
            )
            .filter((one) => one.from === from && one.to === to)
            .reduce((sum, { amount }) => sum + amount, 0)) /
        100;
      /** Runs one order of things, and holds what went from the payer to the payee to the sum agreed. */
      const costs = async (what: string, yuan: number, run: () => Promise<void>) => {
        const before = given(payer, payee) - given(payee, payer);
        await run();
        const paid = given(payer, payee) - given(payee, payer) - before;
        need(Math.abs(paid - yuan) < 0.005, `${what}: ${yuan} was agreed, and ${paid} was paid`);
      };
      const gives = async (amount: number, purpose: string, for_id?: string) =>
        (
          await ctx.mustOk(payer, 'transfer_pay', {
            to_account: payee,
            amount_yuan: amount,
            purpose,
            ...(for_id === undefined ? {} : { for_id }),
          })
        ).content;
      const newest = () =>
        `T${Object.values(runtime.state.world.residentCommerce!.receipts!).at(-1)!.no}`;
      const pay = (amount: number, more: object = {}) => ({
        template: 'pay',
        to_person: payee,
        amount_yuan: amount,
        due_time: '2 小时后',
        text: '欠你的钱，立个字据。',
        ...more,
      });
      const signs = (by: string) =>
        ctx.mustOk(by, 'respond_agreement', { ref_id: last().id, answer: 'accept' });
      const due = () => ctx.advance(3 * HOUR_MS);

      // Paid, then written down. Nothing is guessed: the town asks, and both read what is counted.
      await costs('paid in full before it was written down', 300, async () => {
        const said = await gives(300, '还上回借的');
        need(said.includes(`already_paid=["${newest()}"]`), `no number to name it by: ${said}`);
        const asked = await ctx.call(payer, 'propose_agreement', pay(300));
        need(
          !asked.ok && asked.content.includes('还上回借的') && asked.content.includes(newest()),
          `offered without a word of what was paid: ${asked.content}`,
        );
        const offered = await ctx.mustOk(
          payer,
          'propose_agreement',
          pay(300, { already_paid: [newest()] }),
        );
        for (const [who, reads] of [
          ['payer', offered.content],
          ['payee', ctx.brief(payee)],
        ] as const)
          need(reads.includes('以前已经付过 300 元'), `the ${who} does not read it: ${reads}`);
        await signs(payee);
        need(
          book().obligations[`${last().id}.1`]?.status === 'fulfilled',
          'paid before, and still owed',
        );
        due();
      });
      await costs('paid in part before, and the payee writes it down', 500, async () => {
        await gives(200, '先还一部分');
        const part = newest();
        await ctx.mustOk(payee, 'propose_agreement', {
          ...pay(500, { already_paid: [part] }),
          template: 'charge',
          to_person: payer,
        });
        need(ctx.brief(payer).includes('只再付 300 元'), ctx.brief(payer));
        await signs(payer);
        due();
      });

      // Written down, paid while nobody has signed, then signed.
      await costs('paid between the offer and the signature', 120, async () => {
        await ctx.mustOk(payer, 'propose_agreement', pay(120, { already_paid: [] }));
        const { id } = last();
        const unsaid = await ctx.call(payer, 'transfer_pay', {
          to_account: payee,
          amount_yuan: 120,
        });
        need(!unsaid.ok && unsaid.content.includes(`${id}：`), unsaid.content);
        await gives(120, '那份约的钱', id);
        need(ctx.brief(payee).includes('签成时算进去'), ctx.brief(payee));
        await signs(payee);
        due();
      });

      // Signed, then paid in parts, the last by the clock.
      await costs('paid in part after it was signed', 400, async () => {
        await ctx.mustOk(payer, 'propose_agreement', pay(400));
        await signs(payee);
        const debt = `${last().id}.1`;
        const half = await gives(150, '先还一点', debt);
        need(half.includes('还欠 250 元'), half);
        const more = await ctx.call(payer, 'transfer_pay', {
          to_account: payee,
          amount_yuan: 300,
          for_id: debt,
        });
        need(!more.ok && more.content.includes('只要付 250 元'), more.content);
        due();
        need(book().obligations[debt]!.status === 'fulfilled', 'the rest was not taken');
        const again = await ctx.call(payer, 'transfer_pay', {
          to_account: payee,
          amount_yuan: 250,
          for_id: debt,
        });
        need(!again.ok && again.content.includes('已经付清'), `paid again: ${again.content}`);
      });

      // A present as large as the debt is a present, and the debt is paid when it falls due.
      await costs('a present as large as the debt, and the debt', 160, async () => {
        await ctx.mustOk(payer, 'propose_agreement', pay(80, { already_paid: [] }));
        await signs(payee);
        const debt = `${last().id}.1`;
        await gives(80, '给孩子的生日礼', 'none');
        need(book().obligations[debt]!.status === 'open', 'a present was taken for the debt');
        due();
      });
      // Nor does a new deal take what was given for something else, and the other side reads of it.
      await costs('money for something else, and a deal', 130, async () => {
        await gives(60, '替我买菜的钱');
        const other = newest();
        await ctx.mustOk(payer, 'propose_agreement', pay(70, { already_paid: [] }));
        const reads = ctx.brief(payee);
        need(reads.includes('没有算进这份的') && reads.includes(other), reads);
        ctx.advance(HOUR_MS);
        await signs(payee);
        due();
        // Asked about once: the next deal does not ask again.
        await ctx.mustOk(payer, 'propose_agreement', pay(10));
        await ctx.mustOk(payer, 'respond_agreement', { ref_id: last().id, answer: 'withdraw' });
      });

      // One payment is part of one deal, whichever is signed first.
      await costs('one payment named in two offers', 180, async () => {
        await gives(90, '押着的钱');
        const named = { already_paid: [newest()] };
        await ctx.mustOk(payer, 'propose_agreement', pay(90, named));
        const first = last().id;
        await ctx.mustOk(payer, 'propose_agreement', pay(90, { ...named, due_time: '3 小时后' }));
        const second = last().id;
        await signs(payee);
        const twice = await ctx.call(payee, 'respond_agreement', {
          ref_id: first,
          answer: 'accept',
        });
        need(!twice.ok && twice.content.includes('已经算进另一份'), twice.content);
        await ctx.mustOk(payer, 'propose_agreement', pay(90, { ref_id: first, already_paid: [] }));
        need(book().agreements[second]!.status === 'accepted', 'the first is not in force');
        await signs(payee);
        ctx.advance(4 * HOUR_MS);
      });

      // A loan handed over before the paper: it is not lent a second time, and all of it comes back.
      await costs('a loan written down after the money was given', -20, async () => {
        await gives(700, '借给你周转');
        await ctx.mustOk(payer, 'propose_agreement', {
          ...pay(700, { already_paid: [newest()] }),
          template: 'lend',
          repay_yuan: 720,
        });
        await signs(payee);
        need(given(payee, payer) < 720, 'paid back as it was signed');
        due();
      });

      // Three times a payment: what was given covers the first and some of the second.
      await costs('paid ahead for more than one time', 300, async () => {
        await gives(150, '先付一个半月的');
        await ctx.mustOk(
          payer,
          'propose_agreement',
          pay(100, { already_paid: [newest()], every_days: 1, times: 3 }),
        );
        await signs(payee);
        ctx.advance(3 * DAY_MS);
      });

      // Work paid for in part before it is done, then confirmed; and work called off, paid back.
      const work = {
        template: 'pay_for_task',
        amount_yuan: 200,
        text: '把院墙修好',
        due_time: '明天 18:00',
      };
      await costs('work paid in part, and then confirmed', 200, async () => {
        await ctx.mustOk(payer, 'propose_agreement', { ...work, to_person: payee });
        await signs(payee);
        await gives(50, '先付一点工钱', `${last().id}.1`);
        await ctx.mustOk(payer, 'respond_agreement', {
          ref_id: `${last().id}.1`,
          answer: 'confirm',
        });
      });
      await costs('work paid for and called off', 0, async () => {
        await gives(200, '修墙的工钱');
        const named = { to_person: payee, already_paid: [newest()] };
        await ctx.mustOk(payer, 'propose_agreement', { ...work, ...named });
        await signs(payee);
        await ctx.mustOk(payer, 'propose_agreement', {
          template: 'end',
          to_person: payee,
          ref_id: last().id,
          text: '墙不修了。',
        });
        need(ctx.brief(payee).includes('先付的 200 元'), ctx.brief(payee));
        await signs(payee);
        ctx.advance(2 * HOUR_MS);
      });
    },
  },
  {
    id: 'deal-changed',
    domain: 'employment-business',
    description:
      'A deal in force is swapped for a smaller one, one time of it is let go, it is called off, and somebody on the staff signs for better pay: each at once when both have signed',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const book = () => runtime.state.agreements!;
      const last = () => Object.values(book().agreements).at(-1)!;
      const open = (id: string) =>
        book().openObligations.filter((one) => book().obligations[one]!.source.id === id);
      const [seller, buyer] = buildersIn(runtime.manifest) as [string, string];
      for (const id of [seller, buyer]) {
        await ctx.fundFromRichest(id, 3_000);
        await ctx.goToAndArrive(id, 'county-gate');
      }
      const offer = (by: string, args: object) =>
        ctx.mustOk(by, 'propose_agreement', {
          to_person: by === seller ? buyer : seller,
          text: '照我们说好的。',
          ...args,
        });
      const signs = (by: string) =>
        ctx.mustOk(by, 'respond_agreement', { ref_id: last().id, answer: 'accept' });
      const supply = (quantity: number) => ({
        template: 'sell',
        commodity: '大米',
        quantity,
        amount_yuan: 6 * quantity,
        due_time: '明天 12:00',
        every_days: 1,
        times: 10,
      });
      await offer(seller, supply(30));
      const big = last().id;
      await signs(buyer);
      need(open(big).length === 1, 'the first delivery is not on record');

      // One side alone lets nobody off; both do, and the next one still comes.
      const alone = await ctx.call(buyer, 'respond_agreement', {
        ref_id: open(big)[0],
        answer: 'forgive',
      });
      need(!alone.ok && alone.content.includes('template="end"'), alone.content);
      const next = open(big)[0]!;
      await offer(buyer, { template: 'end', ref_id: next });
      need(ctx.brief(seller).includes('这一次就免了'), 'the seller does not read what it lets go');
      need(book().obligations[next]!.status === 'open', 'gone on one signature');
      await signs(seller);
      need(book().obligations[next]!.status === 'discharged', 'signed, and still owed');
      ctx.advance(30 * HOUR_MS);
      need(
        book().agreements[big]!.status === 'accepted' && open(big).length > 0,
        'one time let go ended the deal',
      );

      // Half as much from now on: the old one is over as the new one is signed.
      await offer(seller, { ...supply(15), ref_id: big });
      const small = last().id;
      need(ctx.brief(buyer).includes(`签成 ${big} 当场就停`), 'the buyer is not told what stops');
      await signs(buyer);
      need(
        book().agreements[big]!.ended?.why === 'renewed' && open(big).length === 0,
        `the old deal goes on: ${open(big).join(' ')}`,
      );
      ctx.advance(26 * HOUR_MS);
      need(
        !Object.values(book().obligations).some(
          ({ source, createdAt }) => source.id === big && createdAt >= last().decidedAt!,
        ),
        'the old deal still falls due',
      );
      await offer(buyer, { template: 'end', ref_id: small });
      await signs(seller);
      need(
        book().agreements[small]!.ended?.why === 'agreed' && open(small).length === 0,
        'called off by both, and it goes on',
      );

      // Better pay for one of the staff: an offer like any other, and the job goes on.
      const { world } = runtime.state;
      const firm = Object.values(world.enterprises).find(
        ({ ownerAgentId, employeeAgentIds, status }) =>
          status === 'active' &&
          ctx.wakeableIds.includes(String(ownerAgentId)) &&
          employeeAgentIds.some((id) => ctx.wakeableIds.includes(String(id))),
      )!;
      const owner = String(firm.ownerAgentId);
      const hand = String(firm.employeeAgentIds.find((id) => ctx.wakeableIds.includes(String(id))));
      await ctx.goToAndArrive(owner, 'county-gate');
      await ctx.goToAndArrive(hand, 'county-gate');
      const raise = (yuan: number) =>
        ctx.mustOk(owner, 'job_employment', {
          action: 'hire',
          firm_id: firm.enterpriseId,
          employee_id: hand,
          daily_wage_yuan: yuan,
        });
      await raise(230);
      const first = last().id;
      await raise(250);
      need(book().agreements[first]!.status === 'countered', 'two offers of one job wait');
      const reads = ctx.brief(hand);
      need(
        reads.includes(`ref_id="${last().id}", answer="accept"`),
        `one of the staff is told not to take better pay: ${reads}`,
      );
      await signs(hand);
      const now = runtime.state.world.enterprises[firm.enterpriseId]!;
      need(
        now.employeeAgentIds.some((id) => String(id) === hand) &&
          now.employeeWageOffers?.[hand as never] === 25_000,
        `signed for 250 and paid ${JSON.stringify(now.employeeWageOffers)}`,
      );
    },
  },
  {
    id: 'their-goods-in-hand',
    domain: 'commerce',
    description:
      'Wheat left with a mill stays whose it is: it is worked into what was ordered, paid by the piece, and what is left comes back; goods go from one firm to another of the same owner',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const world = () => runtime.state.world;
      const shop = world().enterprises['mill']!;
      const miller = String(shop.ownerAgentId);
      const customer = buildersIn(runtime.manifest).find((id) => id !== miller)!;
      const place = shop.placeId!;
      await ctx.fundFromRichest(customer, 4_000);
      await ctx.fromPort(customer, { 小麦: 40 });
      const wheat = () => world().agents[customer]!.inventory['小麦'] ?? 0;
      const theirs = (good: string) =>
        heldFor(world(), 'enterprise:mill', customer)[good]?.held ?? 0;
      const had = wheat();
      const ownWheat = () => world().enterprises['mill']!.inventory['小麦'] ?? 0;
      const own = ownWheat();
      for (const id of [customer, miller]) await ctx.goToAndArrive(id, place);
      const handed = await ctx.mustOk(customer, 'transfer_pay', {
        to_account: 'enterprise:mill',
        commodity: '小麦',
        quantity: 40,
        stays_mine: true,
        purpose: '来料磨面粉',
      });
      need(
        handed.content.includes('template="buy", to_person="mill"') &&
          ctx.brief(miller).includes('收加工费'),
        `neither reads how to agree on what is made of it: ${ctx.brief(miller)}`,
      );
      need(wheat() === had - 40 && theirs('小麦') === 40, 'the wheat is not with the miller');
      need(ownWheat() === own, 'the wheat became the miller’s');
      const sold = await ctx.call(miller, 'port_trade', {
        action: 'export',
        commodity: '小麦',
        quantity: Math.floor(own) + 10,
        as_enterprise_id: 'mill',
      });
      need(!sold.ok, 'the miller sold wheat that is not theirs');

      await ctx.mustOk(miller, 'propose_agreement', {
        template: 'sell',
        to_person: customer,
        as_enterprise_id: 'mill',
        text: '你来料，我磨二十斤，一斤 5 毛工钱。',
        commodity: '面粉',
        quantity: 20,
        amount_yuan: 10,
        due_time: '明天 20:00',
      });
      const deal = Object.values(runtime.state.agreements!.agreements).at(-1)!.id;
      await ctx.mustOk(customer, 'respond_agreement', { ref_id: deal, answer: 'accept' });
      const free = world().activityTimeByAgent[miller]?.availableAt ?? 0;
      ctx.advance(Math.max(0, free - world().clock.now) + 60_000);
      await ctx.goToAndArrive(miller, place);
      await ctx.mustOk(miller, 'work_shift', { action: 'start', firm_id: 'mill', hours: 4 });
      ctx.advance(4 * HOUR_MS);
      const used = 40 - theirs('小麦');
      const made = theirs('面粉');
      need(made >= 20, `made for them: ${made}`);
      need(used > 0, 'made of nothing of theirs');
      need(
        ctx.brief(customer).includes('做活用掉'),
        'the customer cannot read what became of the wheat',
      );
      const money = ctx.balanceOf(customer);
      ctx.advance(40 * HOUR_MS);
      const { status } = runtime.state.agreements!.obligations[`${deal}.1`]!;
      need(status === 'fulfilled', `what was made did not come: ${status}`);
      need(made - theirs('面粉') === 20, 'the miller’s own went to the customer');
      need(money - ctx.balanceOf(customer) >= 1_000, 'the work was not paid for');

      // What is left is fetched; then nothing of theirs is there.
      const left = theirs('小麦');
      const now = wheat();
      await ctx.mustOk(customer, 'transfer_pay', {
        to_account: customer,
        commodity: '小麦',
        quantity: left,
      });
      need(wheat() === now + left && theirs('小麦') === 0, 'the rest did not come back');

      // Between two firms of one owner goods are moved, not sold.
      await ctx.fundFromRichest(miller, 6_000);
      await ctx.mustOk(miller, 'manage_enterprise', {
        action: 'found',
        firm_name: '第二摊',
        amount_yuan: 500,
        industry_tag: 'retail',
      });
      const second = Object.values(world().enterprises).find(({ name }) => name === '第二摊')!;
      const cash = world().enterprises['mill']!.balance;
      const stock = ownWheat();
      await ctx.mustOk(miller, 'transfer_pay', {
        to_account: `enterprise:${second.enterpriseId}`,
        as_enterprise_id: 'mill',
        commodity: '小麦',
        quantity: 2,
      });
      need(
        ownWheat() === stock - 2 &&
          world().enterprises[second.enterpriseId]!.inventory['小麦'] === 2 &&
          world().enterprises['mill']!.balance === cash,
        'the goods did not go from one firm to the other',
      );
    },
  },
  {
    id: 'firm-of-several',
    domain: 'employment-business',
    description:
      'Two open a shop with their money, share out a profit, take in a third and let one go; what one may pay alone is limited; when its cash cannot cover wages ordinary close is refused and a worker petitions bankruptcy which pays wages first',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const world = () => runtime.state.world;
      const book = () => runtime.state.agreements!;
      const last = () => Object.values(book().agreements).at(-1)!;
      const answer = (by: string, ref_id: string, yes = true) =>
        ctx.mustOk(by, 'respond_agreement', { ref_id, answer: yes ? 'accept' : 'decline' });
      const manage = (by: string, args: object) => ctx.mustOk(by, 'manage_enterprise', { ...args });
      const held = (id: string) =>
        sharesOf(world().enterprises[id]!)
          .map((one) => `${one.id}:${Math.round(one.share * 10_000)}`)
          .join(' ');
      const shares = (...of: readonly (readonly [string, number])[]) =>
        [...of]
          .sort(([x], [y]) => (x < y ? -1 : 1))
          .map(([id, bps]) => `${id}:${bps}`)
          .join(' ');

      // The town opens with one such shop.
      const chens = world().enterprises['noodle-shop']!;
      const [partner] = holdersOf(chens).filter((id) => id !== String(chens.ownerAgentId));
      need(
        held('noodle-shop') === shares([String(chens.ownerAgentId), 6_000], [partner!, 4_000]),
        `the noodle shop is not held 60 to 40: ${held('noodle-shop')}`,
      );
      const theirs = await ctx.mustOk(partner!, 'query_table', {
        topic: 'business',
        scope: 'mine',
      });
      need(theirs.content.includes(chens.name), 'a partner cannot read their own shop');

      const [a, b, c, d] = buildersIn(runtime.manifest) as [string, string, string, string];
      const all = [a, b, c, d];
      for (const id of all) {
        await ctx.fundFromRichest(id, 6_000);
        await ctx.goToAndArrive(id, 'county-gate');
      }
      const cash = () => Object.fromEntries(all.map((id) => [id, ctx.balanceOf(id)]));
      const moved = (
        before: Readonly<Record<string, number>>,
        by: Readonly<Record<string, number>>,
      ) => {
        const now = cash();
        for (const id of all)
          need(
            now[id]! - before[id]! === (by[id] ?? 0),
            `${id} moved ${now[id]! - before[id]!} cents, not ${by[id] ?? 0}`,
          );
      };

      // Two put money together. One signature founds nothing and moves nothing.
      let before = cash();
      const found = (theirs: number) =>
        manage(a, {
          action: 'found',
          firm_name: '两人杂货',
          industry_tag: 'retail',
          amount_yuan: 3_000,
          partners: [{ person: b, amount_yuan: theirs }],
        });
      await found(2_500);
      const offered = last();
      // Answered with a deal about the money alone, the founding would be gone from what they sign.
      const moneyAlone = await ctx.call(b, 'propose_agreement', {
        template: 'joint',
        to_person: a,
        ref_id: offered.id,
        text: '我出两千，明天给你。',
        payments: [{ from_person: b, to_person: a, amount_yuan: 2_000, due_time: '1 天后' }],
      });
      need(
        !moneyAlone.ok && moneyAlone.content.includes('manage_enterprise'),
        `a payment took the place of a founding: ${moneyAlone.content}`,
      );
      await found(2_000);
      const founding = last();
      need(
        runtime.state.agreements!.agreements[offered.id]!.status === 'countered',
        'the first offer to found it is still open beside the second',
      );
      const mine = () => Object.values(world().enterprises).find((one) => one.name === '两人杂货');
      need(mine() === undefined, 'founded on one signature');
      moved(before, {});
      const brief = ctx.brief(b);
      need(
        ['占 60%', '占 40%', '出 2000 元', `ref_id="${founding.id}"`].every((one) =>
          brief.includes(one),
        ),
        `b does not read what they sign: ${brief}`,
      );
      await answer(b, founding.id);
      const firmId = mine()!.enterpriseId;
      const firm = () => world().enterprises[firmId]!;
      moved(before, { [a]: -300_000, [b]: -200_000 });
      need(
        firm().balance === 500_000 && held(firmId) === shares([a, 6_000], [b, 4_000]),
        held(firmId),
      );

      // Whoever runs it takes a shop for it, buys and sells without asking; the profit is shared by the shares.
      const taken = new Set(Object.values(world().enterprises).map((one) => one.placeId));
      const empty = runtime.manifest.townDefinition!.w1!.land.shopfronts!.find(
        ({ placeId }) => !taken.has(placeId),
      )!;
      await manage(a, { action: 'move', firm_id: firmId, place_id: empty.placeId });
      await ctx.fromPort(a, { 大米: 10 }, firmId);
      const outsider = await ctx.call(b, 'port_trade', {
        action: 'import',
        commodity: '大米',
        quantity: 1,
        as_enterprise_id: firmId,
      });
      need(!outsider.ok, 'a partner who does not run it trades for it');
      // What is the firm's and lies with somebody else is fetched by whoever runs it, partners or not.
      const lying = () => heldFor(world(), c, `enterprise:${firmId}`)['大米']?.held ?? 0;
      await ctx.goToAndArrive(a, empty.placeId);
      await ctx.goToAndArrive(c, empty.placeId);
      const move = { commodity: '大米', quantity: 4 };
      await ctx.mustOk(a, 'transfer_pay', {
        ...move,
        to_account: c,
        as_enterprise_id: firmId,
        stays_mine: true,
      });
      need(lying() === 4, 'the rice is not with whoever keeps it');
      await ctx.mustOk(a, 'transfer_pay', { ...move, to_account: `enterprise:${firmId}` });
      need(lying() === 0, 'the firm cannot have its rice back');
      for (const id of [a, c]) await ctx.goToAndArrive(id, 'county-gate');
      before = cash();
      // It has made nothing yet: what is taken out is what they put in, and that takes them all.
      const treasury = ctx.runtime.state.world.treasury;
      await manage(a, { action: 'dividend', firm_id: firmId, amount_yuan: 100.01 });
      moved(before, {});
      // Asleep by the time the other signs: their word was given when they asked.
      const dividend = last().id;
      await ctx.mustOk(a, 'sleep_or_rest', { action: 'sleep', hours: 1 });
      ctx.advance(60_000);
      await answer(b, dividend);
      await ctx.mustOk(a, 'sleep_or_rest', { action: 'wake' });
      moved(before, { [a]: 6_001, [b]: 4_000 });
      need(ctx.runtime.state.world.treasury === treasury, 'capital was taxed as a dividend');

      // A third comes in with money for a fifth of it; the two keep their proportion.
      before = cash();
      await manage(b, {
        action: 'partners',
        firm_id: firmId,
        partners: [{ person: c, amount_yuan: 1_000, share_percent: 20 }],
        solo_limit_yuan: 500,
      });
      const joining = last().id;
      await manage(b, {
        action: 'partners',
        firm_id: firmId,
        partners: [{ person: c, amount_yuan: 1_000, share_percent: 20 }],
        solo_limit_yuan: 500,
      });
      need(last().id === joining, 'the same offer was made twice');
      await answer(c, joining);
      moved(before, {});
      need(held(firmId) === shares([a, 6_000], [b, 4_000]), 'shares changed before all signed');
      await answer(a, joining);
      moved(before, { [c]: -100_000 });
      need(held(firmId) === shares([a, 4_800], [b, 3_200], [c, 2_000]), held(firmId));

      // Up to the limit whoever runs it pays alone; above it, by any tool, nobody does.
      const pay = (by: string, amount_yuan: number) =>
        ctx.mustOk(by, 'transfer_pay', {
          as_enterprise_id: firmId,
          to_account: d,
          amount_yuan,
          purpose: '修柜台',
        });
      before = cash();
      await pay(a, 300);
      moved(before, { [d]: 30_000 });
      // A payment to one of the partners is all of theirs to sign, however small.
      await ctx.mustOk(a, 'transfer_pay', {
        as_enterprise_id: firmId,
        to_account: b,
        amount_yuan: 10,
      });
      need(last().status === 'open', 'whoever runs it paid a partner on their own word');
      await answer(c, last().id, false);
      const wholesale = await ctx.call(a, 'port_trade', {
        action: 'import',
        commodity: '大米',
        quantity: 200,
        as_enterprise_id: firmId,
      });
      need(
        !wholesale.ok && wholesale.content.includes('above-solo-limit'),
        `the limit does not hold: ${wholesale.content}`,
      );
      before = cash();
      await pay(a, 800);
      await answer(b, last().id);
      moved(before, {});
      await answer(c, last().id, false);
      moved(before, {});
      need(firm().status === 'active', 'a no closed the shop');
      await pay(c, 800);
      await answer(a, last().id);
      await answer(b, last().id);
      moved(before, { [d]: 80_000 });

      // One goes, with what they agreed on; the others keep the proportion they had.
      before = cash();
      await manage(b, {
        action: 'partners',
        firm_id: firmId,
        partners: [{ person: b, share_percent: 0, takes_yuan: 1_200 }],
      });
      const leaving = last().id;
      await answer(a, leaving);
      moved(before, {});
      await answer(c, leaving);
      moved(before, { [b]: 120_000 });
      need(held(firmId) === shares([a, 7_059], [c, 2_941]), held(firmId));
      const gone = await ctx.call(b, 'manage_enterprise', { action: 'close', firm_id: firmId });
      need(!gone.ok, 'who has left still decides');

      // Its last hand has worked for wages its cash does not cover any more: at the end the holders
      // make them up by their shares, and what is left is shared the same way.
      await manage(a, { action: 'dividend', firm_id: firmId, amount_yuan: 400 });
      await answer(c, last().id);
      await ctx.mustOk(a, 'job_employment', {
        action: 'hire',
        firm_id: firmId,
        employee_id: d,
        daily_wage_yuan: 400,
      });
      await answer(d, last().id);
      await ctx.goToAndArrive(d, empty.placeId);
      // Their pay changes while they are at it: the first contract gives way to the second.
      const first = last().id;
      await ctx.mustOk(d, 'work_shift', { action: 'start', firm_id: firmId, hours: 4 });
      await ctx.mustOk(a, 'job_employment', {
        action: 'hire',
        firm_id: firmId,
        employee_id: d,
        daily_wage_yuan: 420,
      });
      await answer(d, last().id);
      const { employeeAgentIds: staff, employeeWageOffers: wages } = firm();
      need(
        wages?.[d] === 42_000 &&
          staff.filter((id) => id === d).length === 1 &&
          runtime.state.agreements!.agreements[first]!.status === 'ended',
        `a raise is not a raise: ${JSON.stringify({ staff, wages })}`,
      );
      while (firm().balance > 50_000) await pay(a, 500);
      if (firm().balance > 1_000) await pay(a, Math.floor(firm().balance / 100) - 10);
      ctx.advance(5 * HOUR_MS);
      const owed = firm().wageArrears ?? 0;
      need(owed > 0 && owed > firm().balance, `no wages are owed: ${owed} of ${firm().balance}`);
      const goods = firm().inventory['大米'] ?? 0;
      // Insolvent ordinary closure is refused on facts rather than topping up from partners or dumping debts.
      before = cash();
      const closeTry = await ctx.call(c, 'manage_enterprise', { action: 'close', firm_id: firmId });
      need(!closeTry.ok, `insolvent firm closed by ordinary close: ${closeTry.content}`);
      need(
        firm().status === 'active' && firm().wageArrears === owed,
        'refused close changed the firm',
      );
      need(cash().a === before.a && cash().c === before.c, 'refused close touched personal cash');

      // The unpaid worker, a creditor on the books, petitions formal liquidation instead.
      const wageOwedBefore = owed;
      await ctx.mustOk(d, 'manage_enterprise', { action: 'bankrupt', firm_id: firmId });
      need(firm().status === 'closed', 'bankruptcy liquidation did not close the insolvent firm');
      const bk = firm().bankruptcy;
      need(
        bk?.outcome === 'liquidated' && bk.liquidation !== undefined,
        'no liquidation report recorded',
      );
      const rep = bk!.liquidation!;
      need(
        rep.wagesOwedCents === wageOwedBefore,
        `wages claim mismatch: ${rep.wagesOwedCents} vs ${wageOwedBefore}`,
      );
      need(firm().wageArrears === 0, 'closed liquidated firm still carries wage arrears');
      need(ctx.balanceOf(d) >= before[d]!, 'worker lost money in liquidation');
      const wageRow = rep.byClass.find((row) => row.class === 'wages');
      need(
        wageRow !== undefined && rep.wagesPaidCents === wageRow.paidCents,
        'wage payout not first in waterfall',
      );
      need(
        Object.values(firm().inventory).every((q) => q <= 1e-9) && goods >= 0,
        'firm stock not sold/cleared',
      );
      const holderBrief = ctx.brief(a);
      need(
        holderBrief.includes('破产清算') && holderBrief.includes('分到'),
        `holder not told liquidation shares: ${holderBrief.slice(-600)}`,
      );
    },
  },
  {
    id: 'purse-of-several',
    domain: 'employment-business',
    description:
      'Three keep money together that none of them can touch alone; all sign and it is paid; one leaves town with their part, and the other two go on',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const world = () => runtime.state.world;
      const last = () => Object.values(runtime.state.agreements!.agreements).at(-1)!;
      const answer = (by: string, yes = true) =>
        ctx.mustOk(by, 'respond_agreement', {
          ref_id: last().id,
          answer: yes ? 'accept' : 'decline',
        });
      const free = buildersIn(runtime.manifest).filter(
        (id) =>
          !Object.values(propertyRegistryOf(world()).records).some(
            (one) =>
              one.holderId === id || one.shares?.some((share) => share.holderId === id) === true,
          ),
      );
      const [a, b, c, payee] = free as [string, string, string, string];
      for (const id of [a, b, c, payee]) {
        await ctx.fundFromRichest(id, 1_000);
        await ctx.goToAndArrive(id, 'county-gate');
      }
      await ctx.mustOk(a, 'manage_enterprise', {
        action: 'found',
        firm_name: '三家办事钱',
        amount_yuan: 200,
        partners: [
          { person: b, amount_yuan: 200 },
          { person: c, amount_yuan: 200 },
        ],
        solo_limit_yuan: 0,
      });
      await answer(b);
      need(
        Object.values(world().enterprises).every((one) => one.name !== '三家办事钱'),
        'opened with one signature missing',
      );
      await answer(c);
      const purseId = Object.values(world().enterprises).find(
        (one) => one.name === '三家办事钱',
      )!.enterpriseId;
      const held = () => world().enterprises[purseId]!.balance;
      need(held() === 60_000, `the purse holds ${held()}`);

      // Whatever way one of them tries it alone, nothing moves.
      for (const [tool, args] of [
        [
          'port_trade',
          { action: 'import', commodity: '大米', quantity: 1, as_enterprise_id: purseId },
        ],
        [
          'set_shop_policy',
          { firm_id: purseId, auto_restock: true, skus: [{ commodity: '大米', target_stock: 5 }] },
        ],
        [
          'job_employment',
          { action: 'post_job', firm_id: purseId, open_slots: 1, daily_wage_yuan: 500 },
        ],
        [
          'job_employment',
          { action: 'hire', firm_id: purseId, employee_id: payee, daily_wage_yuan: 500 },
        ],
        ['manage_enterprise', { action: 'move', firm_id: purseId, place_id: 'county-gate' }],
      ] as const) {
        const tried = await ctx.call(a, tool, args);
        need(!tried.ok, `${a} did ${tool} for the purse alone: ${tried.content}`);
      }
      need(held() === 60_000, 'money left the purse without its people');

      const pay = (by: string) =>
        ctx.mustOk(by, 'transfer_pay', {
          as_enterprise_id: purseId,
          to_account: payee,
          amount_yuan: 150,
          purpose: '请人写挽联',
        });
      const before = ctx.balanceOf(payee);
      await pay(b);
      await answer(a);
      need(held() === 60_000, 'paid with one signature missing');
      await answer(c, false);
      need(held() === 60_000 && ctx.balanceOf(payee) === before, 'paid against a no');
      await pay(a);
      await answer(c);
      await answer(b);
      need(held() === 45_000 && ctx.balanceOf(payee) === before + 15_000, 'signed by all, unpaid');

      // Who leaves the town for good takes their part along; it is the others' purse then.
      const moneyBefore = ctx.totalDomesticMoneyCents();
      const cBefore = ctx.balanceOf(c);
      await ctx.mustOk(c, 'leave_town', { action: 'leave_for_good' });
      need(world().agents[c] === undefined, 'c is still here');
      need(held() === 30_000, `the purse holds ${held()} after one of three left`);
      need(
        moneyBefore - ctx.totalDomesticMoneyCents() === cBefore + 15_000,
        `c took ${moneyBefore - ctx.totalDomesticMoneyCents()} along, not ${cBefore + 15_000}`,
      );
      await ctx.mustOk(a, 'manage_enterprise', { action: 'close', firm_id: purseId });
      await answer(b);
      need(world().enterprises[purseId]!.status === 'closed', 'the two cannot divide it');
    },
  },
  {
    id: 'public-post',
    domain: 'employment-business',
    description:
      'Apply for a public post, from a job or without one, be taken on at midnight, work a shift there and be paid; one person holds one job',
    async run(ctx) {
      const world = () => ctx.runtime.state.world;
      const post = '护士';
      const nurse = Object.values(world().enterprises)
        .flatMap((firm) => firm.employeeAgentIds.map(String))
        .find((id) => ctx.wakeableIds.includes(id))!;
      const firmOf = (id: string) =>
        Object.values(world().enterprises).find((firm) =>
          firm.employeeAgentIds.some((one) => String(one) === id),
        );
      const owner = String(firmOf(nurse)!.ownerAgentId);
      const asks = (id: string, action: string, public_post: string) =>
        ctx.mustOk(id, 'job_employment', { action, public_post });
      // Whoever has a job may ask for a post, think again, and goes over to one they are given.
      await asks(nurse, 'apply', post);
      await asks(nurse, 'leave', post);
      await asks(nurse, 'apply', post);
      ctx.advance(DAY_MS - (world().clock.now % DAY_MS));
      if (!ctx.brief(nurse).includes(`「${post}」录上了`))
        throw new Error('taken on, and not told so');
      if (world().agents[nurse]!.job !== post || firmOf(nurse) !== undefined)
        throw new Error('made a nurse, and still on the staff of the firm');
      if (!ctx.brief(owner).includes(`录上了公职「${post}」`))
        throw new Error('nobody told the owner where their hand went');
      const opens = await ctx.call(nurse, 'manage_enterprise', {
        action: 'found',
        firm_name: '护士开的店',
        amount_yuan: 100,
        industry_tag: 'retail',
      });
      if (!opens.content.includes('public-post-or-firm'))
        throw new Error(`a nurse opened a firm: ${opens.content}`);

      ctx.advance(9 * HOUR_MS);
      const place = world().publicLabor!.configuration.occupationPlaces![post]![0]!;
      await ctx.goToAndArrive(nurse, place);
      const before = ctx.balanceOf(nurse);
      await ctx.mustOk(nurse, 'work_shift', { action: 'start', hours: 4 });
      ctx.advance(5 * HOUR_MS);
      if (ctx.balanceOf(nurse) <= before) throw new Error('a shift at a public post paid nothing');
    },
  },
  {
    id: 'ordinary-people',
    domain: 'employment-business',
    description:
      'Rent a home among ordinary people and give it back, work a day at their building sites for their money, sell to them; the mayor stops their building',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need: (ok: unknown, why: string) => asserts ok = (ok, why) => {
        if (!ok) throw new Error(why);
      };
      const [tenant, hand] = buildersIn(runtime.manifest) as [string, string];
      const table = await ctx.mustOk(tenant, 'query_table', { topic: 'property' });
      const offered = ordinaryHomes(world(), runtime.townDefinition, tenant)!.homes;
      const [cheapest] = offered;
      need(cheapest !== undefined, 'no home among ordinary people to rent');
      need(
        offered.every(
          ({ houseId, why }) => table.content.includes(`普通楼 ${houseId}`) && why !== '',
        ),
        `homes to rent, and not which or why: ${table.content}`,
      );
      const month = cheapest.monthlyCents / 100;
      const rent = (yuan: number) => ({
        template: 'rent',
        place_id: `普通楼 ${cheapest.houseId}`,
        text: '租一套空房',
        amount_yuan: yuan,
        every_days: 30,
        times: 2,
      });
      const cheap = await ctx.call(tenant, 'propose_agreement', rent(1));
      need(cheap.content.includes('rent:below-asking'), `let for one yuan: ${cheap.content}`);
      const [cash, supply] = [ctx.balanceOf(tenant), world().moneySupply];
      const signed = await ctx.mustOk(tenant, 'propose_agreement', rent(month));
      const home = /(flat-[\w-]+)/u.exec(signed.content)?.[1];
      need(home !== undefined, `signed, and not told where it is: ${signed.content}`);
      need(ctx.balanceOf(tenant) === cash - month * 100, 'the first month is not what it says');
      need(world().moneySupply === supply - month * 100, 'the rent did not leave the town');
      // A place of the town's is not theirs to let: nothing else is let in its stead, or paid for.
      const shop = vacantShopfronts(world(), runtime.townDefinition.w1!.land.shopfronts!)[0]!;
      const wrong = await ctx.call(tenant, 'propose_agreement', {
        ...rent(month),
        to_person: '开发商',
        place_id: shop.placeId,
      });
      need(wrong.content.includes('rent:held-by'), `let what is not theirs: ${wrong.content}`);
      need(ctx.balanceOf(tenant) === cash - month * 100, 'paid for a place nobody let');
      // Nobody is told no and bound all the same.
      const signedNow = Object.keys(runtime.state.agreements!.agreements).length;
      const broke = { ...rent(ctx.balanceOf(tenant) / 100 + 1_000), place_id: '普通楼' };
      const short = await ctx.call(tenant, 'propose_agreement', broke);
      need(short.content.includes('payer-short'), `rented without the money: ${short.content}`);
      need(
        Object.keys(runtime.state.agreements!.agreements).length === signedNow,
        'refused, and an offer stands',
      );
      ctx.advance(HOUR_MS);
      await ctx.goToAndArrive(tenant, home);
      await ctx.mustOk(tenant, 'manage_property', { action: 'home_move', place_id: home });
      need(world().agents[tenant]!.residenceLocationId === home, 'paid for, and not moved in');

      // The next morning their sites take hands on, whom their builders pay and not the town.
      const dawn = (Math.floor(world().clock.now / DAY_MS) + 1) * DAY_MS + 7 * HOUR_MS;
      ctx.advance(dawn - world().clock.now);
      await ctx.mustOk(hand, 'job_employment', { action: 'apply', public_post: '建筑工' });
      await ctx.goToAndArrive(hand, 'county-gate');
      const [before, treasury] = [ctx.balanceOf(hand), world().treasury!];
      await ctx.mustOk(hand, 'work_shift', { action: 'start', hours: 2 });
      need(world().treasury! >= treasury, 'the town paid for a building site of others');
      ctx.advance(3 * HOUR_MS);
      need(ctx.balanceOf(hand) > before, 'a day at the building sites paid nothing');
      // Their hours are written down as they end and not by the minute, for the whole town with them.
      const written = ctx.runtime.journal.commits.flatMap(({ worldEvents }) =>
        (worldEvents ?? []).filter(({ type }) => type === 'PublicLaborCommitted'),
      );
      need(written.length < 20, `two hours of work were written down in ${written.length} lines`);

      const { trade, town } = settlementOf(world())!;
      need(trade.reduce((sum, day) => sum + day.households, 0) > 0, 'they bought of nobody');
      need(town.days.length > 0, 'no day of theirs passed');

      const mayor = Object.values(world().publicGovernance!.authority.offices!.seats).flatMap(
        ({ officeId, holder }) =>
          officeId === 'mayor' && holder !== undefined ? [holder.residentId] : [],
      )[0]!;
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'decree',
        policy_key: 'growth.zones',
        policy_value: 'none',
        text: '先停一停，把老街理顺。',
      });
      ctx.advance(DAY_MS + 6 * HOUR_MS);
      need(
        settlementOf(world())!.town.days.at(-1)!.started.length === 0,
        'the mayor stopped their building and they went on',
      );

      const over = await ctx.mustOk(tenant, 'propose_agreement', {
        template: 'end',
        to_person: '开发商',
        text: '不租了',
      });
      need(over.content.includes('当场签了'), `the lease is not over: ${over.content}`);

      // From outside: a road aslant out of town, along which they build by themselves.
      const { spatial } = runtime.townDefinition;
      need('roadNodes' in spatial && spatial.middle !== undefined, 'a town without streets');
      const { middle, roadNodes } = spatial;
      const road = roadNodes.reduce<ReturnType<typeof runtime.layRoad> | undefined>(
        (laid, { x, y }) => {
          if (laid !== undefined && 'road' in laid) return laid;
          const out = Math.atan2(y - middle.y, x - middle.x) + 0.6;
          return runtime.layRoad({
            roadId: 'loop',
            name: '斜街',
            kind: 'street',
            widthM: 10,
            zone: 'home',
            points: [0, 50, 100, 150].map((far) => ({
              x: x + Math.cos(out) * far,
              y: y + Math.sin(out) * far,
            })),
          });
        },
        undefined,
      );
      need(road !== undefined && 'road' in road, `no road can be laid: ${JSON.stringify(road)}`);
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'decree',
        policy_key: 'growth.zones',
        policy_value: 'home',
        text: '接着盖住家。',
      });
      runtime.setSettlementTap(0);
      const shutOn = Math.floor(world().clock.now / DAY_MS);
      const alongIt = () =>
        Object.values(settlementOf(world())!.town.houses).some(({ street }) => street === '斜街');
      for (let day = 0; day < 6 && (day < 2 || !alongIt()); day += 1) ctx.advance(DAY_MS);
      const { trade: since } = settlementOf(world())!;
      need(alongIt(), 'a road was laid and nobody built along it');
      need(
        since.every((day) => day.day <= shutOn || day.households === 0),
        'the tap is shut and they buy all the same',
      );
    },
  },
  {
    id: 'shop-of-the-town',
    domain: 'employment-business',
    description:
      'A month in a town whose treasury opens empty: a shop rented of the town, what it costs and until when, a lease that ends and goes on dearer; the monthly sector tax the mayor sets, paid at the new rate and told; a town loan nobody can pay, a public default',
    town: (m) => {
      const oldTreasury = m.initialWorld.treasury ?? 0;
      return {
        ...m,
        initialWorld: {
          ...m.initialWorld,
          treasury: 0,
          moneySupply: m.initialWorld.moneySupply - oldTreasury,
        },
      };
    },
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need: (ok: unknown, why: string) => asserts ok = (ok, why) => {
        if (!ok) throw new Error(why);
      };
      const until = (at: number) => ctx.advance(at - world().clock.now);
      const shops = runtime.townDefinition.w1!.land.shopfronts!;
      const leases = () => townShopLeases(runtime.state);
      const ownerOf = (firmId: string) => String(world().enterprises[firmId]!.ownerAgentId);
      const rentOf = (agreementId: string) =>
        runtime.state.agreements!.agreements[agreementId]!.legs.flatMap((leg) =>
          leg.kind === 'pay' ? [leg.amountCents] : [],
        )[0]!;

      // Every firm in a shop of the town's knows from the first day.
      const opening = leases();
      need(opening.length > 5, 'the town opens with its shops let to nobody');
      const next = [...opening]
        .filter(({ enterpriseId }) => ctx.wakeableIds.includes(ownerOf(enterpriseId)))
        .sort((a, b) => a.right.to - b.right.to)[0]!;
      const owner = ownerOf(next.enterpriseId);
      const rentYuan = rentOf(next.agreement.id) / 100;
      const first = ctx.brief(owner);
      need(
        first.includes(next.agreement.id) && first.includes(`每月 ${rentYuan} 元`),
        `opens with a lease and is not told: ${first}`,
      );
      const books = await ctx.mustOk(owner, 'query_table', { topic: 'ledger' });
      need(
        /regular_payments/u.test(books.content) && /租金/u.test(books.content),
        `no list of what is paid regularly: ${books.content}`,
      );

      // An empty shop at the going price, with the reason.
      const shop = vacantShopfronts(world(), shops)[0]!;
      const founder = ctx.adult(2);
      const asked = shopRentCents(world(), shop);
      const table = await ctx.mustOk(founder, 'query_table', { topic: 'property' });
      need(table.content.includes('比镇上一般的'), `prices without a reason: ${table.content}`);
      await ctx.fundFromRichest(founder, 4_000);
      await ctx.goToAndArrive(founder, shop.placeId);
      const treasury = world().treasury!;
      const opened = await ctx.mustOk(founder, 'manage_enterprise', {
        action: 'found',
        firm_name: '临街小店',
        amount_yuan: 2_000,
        place_id: shop.placeId,
        industry_tag: 'retail',
      });
      const mine = leases().find(({ placeId }) => placeId === shop.placeId)!;
      need(mine !== undefined && rentOf(mine.agreement.id) === asked, opened.content);
      need(world().treasury === treasury + asked, 'the first month is not in the treasury');

      // The mayor asks more from now on: what is empty costs more, what is signed does not.
      const [other] = vacantShopfronts(world(), shops);
      const before = shopRentCents(world(), other!);
      const mayor = Object.values(world().publicGovernance!.authority.offices!.seats).flatMap(
        ({ officeId, holder }) =>
          officeId === 'mayor' && holder !== undefined ? [holder.residentId] : [],
      )[0]!;
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'decree',
        policy_key: 'land.price_percent',
        policy_value: '150',
        text: '镇上的铺面按行情加五成收。',
      });

      // The monthly tax of its trade: read before and set by the mayor, and by nobody else.
      const seed = runtime.townDefinition.w2?.sectorTax ?? runtime.townDefinition.w1?.sectorTax;
      need(seed !== undefined, 'town has no sector tax schedule');
      const rateOf = (tag: string) =>
        sectorTaxScheduleOf(world(), seed!).items.find((one) => one.industryTag === tag)?.rate;
      const startRate = rateOf('retail');
      need(startRate !== undefined && startRate > 0, 'retail has no positive sector tax');

      const buyer = ctx.adult(4);
      need(mayor !== founder && buyer !== founder && buyer !== mayor, 'roles collide');
      const firmId = mine.enterpriseId;
      // Before any change the owner sees rate, threshold and when in their ledger.
      const ledgerBefore = await ctx.mustOk(founder, 'query_table', { topic: 'ledger' });
      const beforePercent = Math.round(startRate * 10_000) / 100;
      need(
        ledgerBefore.content.includes('行业税') &&
          ledgerBefore.content.includes('500') &&
          ledgerBefore.content.includes(String(beforePercent)),
        `owner cannot read the sector tax terms up front: ${ledgerBefore.content}`,
      );
      const govBefore = await ctx.mustOk(mayor, 'query_table', { topic: 'gov' });
      need(
        /^sector_tax\.retail_percent\t/mu.test(govBefore.content),
        `sector tax is not in the gov policy table: ${govBefore.content.slice(0, 2000)}`,
      );

      // Not the mayor's office -> refused; out of bounds -> refused.
      const outsider = await ctx.call(founder, 'civic_governance', {
        action: 'decree',
        policy_key: 'sector_tax.retail_percent',
        policy_value: '8',
      });
      need(!outsider.ok, 'a non-office resident decreed sector tax');
      const outOfRange = await ctx.call(mayor, 'civic_governance', {
        action: 'decree',
        policy_key: 'sector_tax.retail_percent',
        policy_value: '120',
      });
      need(!outOfRange.ok, 'sector tax of 120% was accepted');

      const newPercent = Math.round((startRate + 0.05) * 100);
      const newRate = newPercent / 100;
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'decree',
        policy_key: 'sector_tax.retail_percent',
        policy_value: String(newPercent),
        text: '本月起调整零售行业月税',
      });
      for (let hours = 0; hours < 48 && rateOf('retail') !== newRate; hours += 3)
        ctx.advance(3 * HOUR_MS);
      need(rateOf('retail') === newRate, `decreed rate is not in force: ${rateOf('retail')}`);

      // Real stock and a real counter sale well above the 500-yuan threshold.
      await ctx.mustOk(founder, 'set_shop_policy', {
        firm_id: firmId,
        auto_restock: true,
        buy_from: 'town-first',
        cash_reserve_yuan: 50,
        skus: [
          {
            commodity: '大米',
            retail_price_yuan: 30,
            target_shelf: 20,
            target_stock: 20,
            max_buy_price_yuan: 20,
          },
        ],
      });
      await ctx.fromPort(founder, { 大米: 20 }, firmId);
      ctx.advance(HOUR_MS);
      await ctx.fundFromRichest(buyer, 800);
      await ctx.goToAndArrive(buyer, shop.placeId);
      await ctx.mustOk(buyer, 'market_buy', {
        item_or_offer_id: '大米',
        quantity: 20,
        place_id: shop.placeId,
        max_price_yuan: 30,
      });
      const sales = firmSalesBetween(world(), firmId, 0, 10_000);
      need(sales > 50_000, `firm sales ${sales} did not clear the threshold`);

      // A loan voted for that the treasury cannot pay.
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'propose_borrow',
        amount_yuan: 75_000,
        monthly_payment_yuan: 70_000,
        project: 'road',
        lender: 'superior',
        text: '镇库收入（本镇库空将违约）',
      });
      const bill = Object.values(world().publicGovernance!.authority.proposals)
        .filter((p) => p.action.kind === 'town-borrow' && p.status === 'voting')
        .sort((x, y) => y.createdAt - x.createdAt)[0]!;
      for (const voter of bill.procedure.electorate)
        await ctx.mustOk(voter, 'vote', { bill_id: bill.id, choice: 'yes' });
      ctx.advance(bill.closesAt - world().clock.now + HOUR_MS);
      const loan = townBorrowingList(world())[0]!;
      need(loan !== undefined, 'the town loan was not disbursed');
      const fundBefore = publicServiceBalance(world(), loan.projectFundService);
      need(fundBefore === loan.principalCents, 'project fund principal missing before default');
      // The first month's rent that falls due, the month's end, the lease that ends and the loan's first
      // payment, each looked at as it comes.
      const due = Object.values(runtime.state.agreements!.obligations)
        .filter((one) => one.dueAt > world().clock.now + DAY_MS)
        .filter((one) => one.creditorId === 'public' && one.source.id.startsWith('g2-tl-'))
        .filter((one) => ctx.wakeableIds.includes(ownerOf(one.source.id.slice('g2-tl-'.length))))
        .sort((a, b) => a.dueAt - b.dueAt)[0]!;
      const priced = landPricesOf(world())!.at;
      const monthMs = 30 * DAY_MS;
      const moments: [number, () => Promise<void> | void][] = [
        [
          due.dueAt + HOUR_MS,
          () => {
            need(
              runtime.state.agreements!.obligations[due.id]!.status === 'fulfilled',
              'the rent fell due and nobody paid',
            );
            const told = ctx.brief(ownerOf(due.source.id.slice('g2-tl-'.length)));
            need(
              /算的是 .* 到 .*；每 30 天一次，下次/u.test(told),
              `paid, and not told what for: ${told}`,
            );
          },
        ],
        [
          (Math.floor(world().clock.now / monthMs) + 1) * monthMs,
          async () => {
            const taxEvents = runtime.journal.commits
              .flatMap((commit) => commit.worldEvents ?? [])
              .filter(
                (event) => event.type === 'SectorTaxCharged' && event.payload.payerId === firmId,
              );
            need(taxEvents.length === 1, `expected one sector tax charge, got ${taxEvents.length}`);
            const tax = taxEvents[0]!;
            need(tax.type === 'SectorTaxCharged', 'wrong event type');
            if (tax.type !== 'SectorTaxCharged') return;
            need(
              Math.abs(tax.payload.rate - newRate) < 1e-9 &&
                tax.payload.amount ===
                  Math.round((tax.payload.base - tax.payload.threshold) * newRate) &&
                tax.payload.amount > 0,
              `sector tax did not use the decreed rate: ${JSON.stringify(tax.payload)}`,
            );
            const entries = tax.payload.transaction?.entries ?? [];
            const firmDebit = entries.find(
              (entry) => entry.account.accountId === `enterprise:${firmId}`,
            );
            const purseCredit = entries.find(
              (entry) => entry.account.accountId === 'treasury:public-treasury',
            );
            need(
              firmDebit?.amount === -tax.payload.amount &&
                purseCredit?.amount === tax.payload.amount,
              `sector tax transaction does not debit firm and credit treasury: ${JSON.stringify(entries)}`,
            );
            // Below-threshold check: a firm with no sales over the threshold is not charged here.
            const told = ctx.brief(founder);
            const yuanText = (tax.payload.amount / 100).toLocaleString('en-US');
            need(
              told.includes(yuanText) && (told.includes('行业月税') || told.includes('行业税')),
              `owner is not told how much sector tax was paid: ${yuanText}\n${told}`,
            );
            const govAfter = await ctx.mustOk(mayor, 'query_table', { topic: 'gov' });
            need(
              govAfter.content.includes('行业月税'),
              `treasury books do not name sector-tax income: ${govAfter.content}`,
            );
            need(
              shopRentCents(world(), other!) > 1.3 * before,
              'the mayor asks more and nothing changes',
            );
            need(rentOf(mine.agreement.id) === asked, 'a signed lease costs more');

            // Given back on any day: nothing more is owed, and the shop is to let.
            const back = await ctx.mustOk(founder, 'propose_agreement', {
              template: 'end',
              to_person: '镇上',
              text: '不做了',
            });
            need(back.content.includes('退给镇上了'), back.content);
            need(
              vacantShopfronts(world(), [shop]).length === 1 &&
                Object.values(runtime.state.agreements!.obligations).every(
                  ({ source, status }) => source.id !== mine.agreement.id || status !== 'open',
                ),
              'given back, and still let or owed for',
            );
          },
        ],
        [
          next.right.to - 2 * DAY_MS,
          () => {
            const later = leases().find(
              ({ placeId, right }) => placeId === next.placeId && right.from === next.right.to,
            )!;
            need(later !== undefined, 'a lease ends in two days and does not go on');
            need(
              rentOf(later.agreement.id) > rentOf(next.agreement.id),
              'signed anew, and not at the new price',
            );
          },
        ],
        [
          next.right.to + HOUR_MS,
          () => {
            need(landPricesOf(world())!.at > priced, 'days went by and no price was reckoned');
            need(
              world().enterprises[next.enterpriseId]!.placeId === next.placeId,
              'the lease went on and the firm is out',
            );
          },
        ],
        [
          loan.nextPaymentAt + HOUR_MS,
          () => {
            const after = townBorrowingList(world())[0]!;
            need(
              after.status === 'defaulted' &&
                after.missedPayments >= 1 &&
                after.defaultedAt !== undefined,
              `unpaid town loan did not record default: ${JSON.stringify(after)}`,
            );
            need(
              publicServiceBalance(world(), after.projectFundService) === fundBefore,
              'default settlement touched ring-fenced project principal',
            );
            const witness = Object.keys(world().agents).find((id) => id !== mayor)!;
            need(
              ctx.brief(witness).includes('公开违约'),
              'a resident did not read the public loan default on waking',
            );
          },
        ],
      ];
      for (const [at, look] of moments.sort(([a], [b]) => a - b)) {
        until(at);
        await look();
      }
    },
  },
  {
    id: 'getting-about',
    domain: 'employment-business',
    description:
      'Read how long each way takes, go by bus with its fare to the town, and find the streets slower on a market day; the mayor lets the buses run less often',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need: (ok: unknown, why: string) => asserts ok = (ok, why) => {
        if (!ok) throw new Error(why);
      };
      const [rider] = buildersIn(runtime.manifest) as [string];
      const traffic = () => trafficOf(world())!;
      const { market, school } = traffic().terms;
      await ctx.goToAndArrive(rider, market);
      await ctx.fundFromRichest(rider, 50);
      const midday = (Math.floor(world().clock.now / DAY_MS) + 1) * DAY_MS + 10 * HOUR_MS;
      ctx.advance(midday - world().clock.now);
      if (world().agents[rider]!.locationId !== market) await ctx.goToAndArrive(rider, market);
      const told = await ctx.mustOk(rider, 'query_table', { topic: 'places', place_id: school });
      need(/transit/u.test(told.content), `no word of the bus: ${told.content}`);
      const cash = ctx.balanceOf(rider);
      const set = await ctx.mustOk(rider, 'go_to', { destination: school, mode: 'transit' });
      need(
        /坐班车约 \d+ 分钟.*车费 1 元/u.test(set.content),
        `not told what it takes: ${set.content}`,
      );
      ctx.advance(60_000);
      const trip = world().transitByAgent?.[rider];
      need(trip?.by === 'bus' && trip.legs.some(({ mode }) => mode === 'bus'), 'not on the bus');
      need(ctx.balanceOf(rider) === cash - 100, 'the fare is not what was said');
      need(traffic().days.at(-1)!.residents.fareCents >= 100, 'the fare is in no book');
      ctx.advance(trip.arrivesAt - world().clock.now);
      need(world().agents[rider]!.locationId === school, 'the bus took them nowhere');

      const mayor = Object.values(world().publicGovernance!.authority.offices!.seats).flatMap(
        ({ officeId, holder }) =>
          officeId === 'mayor' && holder !== undefined ? [holder.residentId] : [],
      )[0]!;
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'decree',
        policy_key: 'bus.headway',
        policy_value: '60',
        text: '班车一个钟头一班，省点钱。',
      });

      // A week has market days and others.
      const bothKinds = () => new Set(traffic().days.map(({ fair }) => fair)).size === 2;
      for (let day = 0; day < 4 && (day < 2 || !bothKinds()); day += 1) ctx.advance(DAY_MS);
      ctx.advance(DAY_MS - (world().clock.now % DAY_MS));
      const { days } = traffic();
      const slowest = (fair: boolean) =>
        Math.min(
          ...days
            .filter((day) => day.fair === fair)
            .flatMap(({ streets }) => Object.values(streets).map(({ wheels }) => wheels)),
        );
      need(slowest(true) < slowest(false), 'a market day is like any other on the streets');
      const read = await ctx.mustOk(mayor, 'query_table', { topic: 'gov' });
      need(/riding_takes_longer/u.test(read.content), 'the mayor reads nothing of the streets');
      need(
        traffic().terms.lines.every(({ headwayMinutes }) => headwayMinutes === 60),
        'the mayor said how often the buses run and they run as before',
      );
    },
  },
  {
    id: 'school-days',
    domain: 'daily-life',
    description:
      'A pupil goes to the public school two days and pays nothing; a grown person pays the course and finds it in their books',
    async run(ctx) {
      const world = () => ctx.runtime.state.world;
      const school = 'county-school';
      const pupil = Object.values(world().agents)
        .filter((one) => one.lifeStage === 'teen' && one.educationLevel === 2)
        .map((one) => String(one.agentId))
        .sort()[0];
      if (pupil === undefined) throw new Error('no pupil in town');
      const until = (day: number, hour: number) =>
        ctx.advance(day * DAY_MS + hour * HOUR_MS - world().clock.now);
      for (let day = 1; day <= 2; day++) {
        until(day, 7.5);
        await ctx.goToAndArrive(pupil, school);
        const { educationScore } = world().agents[pupil]!;
        const class_ = await ctx.mustOk(pupil, 'health_or_study', { action: 'study', hours: 3 });
        if (/现金 −/u.test(class_.content)) throw new Error(`a pupil paid: ${class_.content}`);
        until(day, 12);
        const now = world().agents[pupil]!;
        if (now.educationScore <= educationScore) throw new Error(`day ${day}: learnt nothing`);
        const lesson = Object.values(world().residentStudy!.process.sessions)
          .filter((one) => one.actorId === pupil)
          .sort((a, b) => b.startedAt - a.startedAt)[0]!;
        if (lesson.applied.residentCents > 0)
          throw new Error(`day ${day}: a pupil paid for school`);
        await ctx.goToAndArrive(pupil, now.residenceLocationId!);
      }

      const adult = String(
        Object.values(world().agents).find((one) => one.lifeStage === 'adult' && one.job === null)!
          .agentId,
      );
      await ctx.fundFromRichest(adult, 600);
      until(3, 8);
      await ctx.goToAndArrive(adult, school);
      // A pupil pays a small sum out of their pocket, face to face; a large one or one sent from
      // afar is for the grown-ups.
      const pay = { to_account: adult, amount_yuan: 20, purpose: '补课费' };
      const away = await ctx.call(pupil, 'transfer_pay', pay);
      if (!away.content.includes('minor-pays-in-hand'))
        throw new Error(`a pupil paid somebody who is not there: ${away.content}`);
      await ctx.goToAndArrive(pupil, school);
      await ctx.mustOk(adult, 'transfer_pay', { to_account: pupil, amount_yuan: 400 });
      const [pocket, purse] = [ctx.balanceOf(pupil), ctx.balanceOf(adult)];
      const large = await ctx.call(pupil, 'transfer_pay', { ...pay, amount_yuan: 390 });
      if (!large.content.includes('minor-pays-in-hand'))
        throw new Error(`a pupil made a large payment: ${large.content}`);
      await ctx.mustOk(pupil, 'transfer_pay', pay);
      if (ctx.balanceOf(pupil) !== pocket - 2_000 || ctx.balanceOf(adult) !== purse + 2_000)
        throw new Error('the small sum did not change hands');
      await ctx.mustOk(adult, 'health_or_study', { action: 'study', hours: 1 });
      const books = await ctx.mustOk(adult, 'query_table', { topic: 'ledger', scope: 'mine' });
      if (!books.content.includes('学费')) throw new Error(`no fee in the books: ${books.content}`);
    },
  },
  {
    id: 'online-and-gig-logistics',
    domain: 'online-logistics',
    description: 'Order online, wait for the parcel, collect it',
    async run(ctx) {
      const buyer = ctx.adult(3);
      await ctx.fundFromRichest(buyer, 200);
      const gigs = await ctx.mustOk(buyer, 'query_table', { topic: 'online' });
      if (!gigs.content.includes('<system>topic=online')) {
        throw new Error(`missing online TSV footer`);
      }
      // 日用品 is always on the outside shop's list (`channel=online` in the market table).
      const onlineCommodity = '日用品';
      const before = ctx.runtime.state.world.agents[buyer]?.inventory[onlineCommodity] ?? 0;
      await ctx.mustOk(buyer, 'market_buy', {
        item_or_offer_id: onlineCommodity,
        quantity: 1,
        online: true,
      });
      const orderOf = () =>
        Object.values(ctx.runtime.state.world.onlineTrade?.orders ?? {}).find(
          (o) => o.buyerId === buyer,
        );
      if (orderOf() === undefined) throw new Error('online order not created in world state');
      const order = orderOf()!;
      // For a firm: its money pays and its store gets the goods; nobody else may spend it.
      const world = () => ctx.runtime.state.world;
      const firm = world().enterprises['mill']!;
      const boss = String(firm.ownerAgentId);
      const order_ = {
        item_or_offer_id: onlineCommodity,
        quantity: 2,
        online: true,
        as_enterprise_id: firm.enterpriseId,
      };
      const stranger = ctx.wakeableIds.find(
        (id) => id !== boss && !firm.employeeAgentIds.some((one) => String(one) === id),
      )!;
      const purse = ctx.balanceOf(stranger);
      const refused = await ctx.call(stranger, 'market_buy', order_);
      if (!refused.content.startsWith('Error [') || ctx.balanceOf(stranger) !== purse)
        throw new Error(`a stranger ordered for a firm: ${refused.content}`);
      const till = () => world().enterprises[firm.enterpriseId]!;
      const [own, had, held] = [
        ctx.balanceOf(boss),
        till().balance,
        till().inventory[onlineCommodity] ?? 0,
      ];
      await ctx.mustOk(boss, 'market_buy', order_);
      const theirs = Object.values(world().onlineTrade!.orders).find((o) => o.buyerId === boss)!;
      if (ctx.balanceOf(boss) !== own || till().balance !== had - theirs.totalPaid)
        throw new Error('the order for the firm was not paid by the firm');
      // Both parcels are on the road together.
      ctx.untilHere({ kind: 'online-order', id: order.id });
      await ctx.goToAndArrive(buyer, order.pickupLocationId);
      await ctx.mustOk(buyer, 'fulfill_order', { action: 'collect_parcel', order_id: order.id });
      const after = ctx.runtime.state.world.agents[buyer]?.inventory[onlineCommodity] ?? 0;
      if (after <= before) throw new Error('collected parcel did not reach the inventory');

      ctx.untilHere({ kind: 'online-order', id: theirs.id });
      await ctx.goToAndArrive(boss, theirs.pickupLocationId);
      await ctx.mustOk(boss, 'fulfill_order', { action: 'collect_parcel', order_id: theirs.id });
      if ((till().inventory[onlineCommodity] ?? 0) !== held + 2)
        throw new Error('the parcel of the firm did not reach its store');
    },
  },
  {
    id: 'market-day',
    domain: 'commerce',
    description: 'Take a stall on market day, lay goods out, sell them to people from outside',
    town: (manifest) => {
      const [seller] = buildersIn(manifest);
      const { [seller!]: before } = manifest.initialWorld.agents;
      return {
        ...manifest,
        initialWorld: {
          ...manifest.initialWorld,
          agents: {
            ...manifest.initialWorld.agents,
            [seller!]: { ...before!, inventory: { ...before!.inventory, 蔬菜: 20 } },
          },
        },
      };
    },
    async run(ctx) {
      const [seller] = buildersIn(ctx.runtime.manifest) as [string];
      const { world } = ctx.runtime.state;
      const schedule = marketCalendarScheduleOf(ctx.runtime.manifest.townDefinition, world)!;
      const day = Math.floor(world.clock.now / DAY_MS);
      // What people passing through pay a shop is in its books like any other sale.
      ctx.advance(
        (Math.floor(world.clock.now / DAY_MS) + 1) * DAY_MS - 3 * HOUR_MS - world.clock.now,
      );
      const paidByShop = new Map<string, number>();
      for (const { worldEvents = [] } of ctx.runtime.journal.commits)
        for (const event of worldEvents)
          if (event.type === 'PassersByServed')
            for (const { transaction, amount } of event.payload.servings) {
              const [, firmId] =
                /^enterprise:(.+)$/u.exec(transaction.entries[1]!.account.accountId) ?? [];
              if (firmId !== undefined)
                paidByShop.set(firmId, (paidByShop.get(firmId) ?? 0) + amount);
            }
      if (paidByShop.size === 0) throw new Error('visitors bought in no shop');
      for (const [firmId, cents] of paidByShop) {
        const owner = String(ctx.runtime.state.world.enterprises[firmId]!.ownerAgentId);
        const { content } = await ctx.mustOk(owner, 'query_table', {
          topic: 'business',
          scope: 'mine',
          filter: firmId,
        });
        const sold = /sold_today_yuan=([\d.]+)/u.exec(content)?.[1];
        if (!(Number(sold) * 100 >= cents - 1))
          throw new Error(
            `${firmId} took ${cents / 100} 元 from visitors and reads of ${sold}: ${content.slice(0, 1500)}`,
          );
      }
      const away = Array.from({ length: 10 }, (_, i) => i + 1).find((i) =>
        isMarketDayIndex(schedule, day + i),
      )!;
      ctx.advance((day + away) * DAY_MS + 6 * HOUR_MS - ctx.runtime.state.world.clock.now);
      await ctx.goToAndArrive(seller, 'county-market');
      const held = () => ctx.runtime.state.world.agents[seller]!.inventory['蔬菜'] ?? 0;
      const goods = held();
      // One fee for the day: what is brought to the stall that is up goes on it.
      const fees = () => ctx.runtime.state.world.treasury ?? 0;
      const half = Math.floor(goods / 2);
      const lays = (quantity: number) =>
        ctx.mustOk(seller, 'market_sell', {
          action: 'stall',
          commodity: '蔬菜',
          quantity,
          unit_price_yuan: 1,
        });
      await lays(half);
      const treasury = fees();
      await lays(Math.floor(goods) - half);
      if (fees() !== treasury) throw new Error('the stall was paid for twice');
      const money = ctx.balanceOf(seller);
      ctx.advance(12 * HOUR_MS);
      const sales = (ctx.runtime.state.world.residentCommerce?.passersByRecent ?? []).filter(
        (sale) =>
          ctx.runtime.state.world.residentCommerce?.offers[sale.offerId]?.sellerId === seller,
      );
      const sold = sales.reduce((sum, sale) => sum + sale.quantity, 0);
      if (sold < 1) throw new Error('a market-day crowd bought nothing from the stall');
      if (held() > goods - sold + 1e-6)
        throw new Error('goods sold at the stall are still in hand');
      if (ctx.balanceOf(seller) <= money) throw new Error('the stall sold and was not paid');
    },
  },
  {
    id: 'kept-at-shop',
    domain: 'commerce',
    description: 'Pay for goods from afar, go to the shop and take them; the seller does nothing',
    async run(ctx) {
      const world = () => ctx.runtime.state.world;
      const farm = world().enterprises['farm-coop']!;
      const [buyer] = buildersIn(ctx.runtime.manifest) as [string];
      await ctx.mustOk(String(farm.ownerAgentId), 'market_sell', {
        action: 'list',
        commodity: '蔬菜',
        quantity: 3,
        unit_price_yuan: 2,
        as_enterprise_id: farm.enterpriseId,
      });
      const offer = Object.values(world().residentCommerce!.offers).find(
        (one) => one.sellerAccount?.id === farm.enterpriseId && one.counter !== true && one.active,
      )!;
      const paid = await ctx.mustOk(buyer, 'market_buy', {
        item_or_offer_id: offer.id,
        quantity: 3,
      });
      const [, place] = /go_to\(destination="([^"]+)"\)/u.exec(paid.content) ?? [];
      const [, orderId] = /order_id="([^"]+)"/u.exec(paid.content) ?? [];
      if (place === undefined || orderId === undefined)
        throw new Error(`the buyer is not told where their goods are: ${paid.content}`);
      const take = { action: 'confirm_receipt', order_id: orderId };
      const early = await ctx.call(buyer, 'fulfill_order', take);
      if (early.ok) throw new Error('goods kept at a shop were taken from afar');

      const cash = world().enterprises[farm.enterpriseId]!.balance;
      const before = world().agents[buyer]!.inventory['蔬菜'] ?? 0;
      await ctx.goToAndArrive(buyer, place);
      await ctx.mustOk(buyer, 'fulfill_order', take);
      if ((world().agents[buyer]!.inventory['蔬菜'] ?? 0) < before + 2)
        throw new Error('the goods paid for were not handed out');
      if (world().enterprises[farm.enterpriseId]!.balance < cash + 600)
        throw new Error('the seller was not paid');
      if ((await ctx.call(buyer, 'fulfill_order', take)).ok) throw new Error('taken twice');
    },
  },
  {
    id: 'told-results',
    domain: 'daily-life',
    description:
      'A making, a payment at signing and one at its due time: each side reads what came of it once',
    async run(ctx) {
      const world = () => ctx.runtime.state.world;
      const [cook, other] = withHome(ctx.runtime.manifest) as [string, string];
      const results = (id: string) =>
        ctx
          .brief(id)
          .split('\n')
          .filter((line) => line.startsWith('结果：'));
      // What the town pays them (a pension) they are told as well; it is not what is asked about.
      const about = (id: string, what: string) => results(id).filter((line) => line.includes(what));
      const once = (id: string, what: string) => {
        const told = about(id, what);
        if (told.length !== 1) throw new Error(`${id} read ${told.length} times of 「${what}」`);
        if (about(id, what).length > 0) throw new Error(`${id} was told twice of 「${what}」`);
      };

      await ctx.fromPort(cook, { 大米: 4 });
      await ctx.goToAndArrive(cook, world().agents[cook]!.residenceLocationId!);
      const started = await ctx.mustOk(cook, 'cook_or_craft', {
        action: 'try',
        method: 'mix',
        recipe_name: '试一试',
        materials: [{ commodity: '大米', quantity: 2 }],
      });
      const overAt = world().activityTimeByAgent[cook]!.availableAt;
      const [, hour, minute] = /第 \d+ 天 (\d\d):(\d\d) 结束/u.exec(started.content) ?? [];
      const toldAt = (Number(hour) * 60 + Number(minute)) * 60_000;
      if (!(toldAt >= overAt % DAY_MS))
        throw new Error(`told it is over too early: ${hour}:${minute}`);
      if (about(cook, '试一试').length > 0) throw new Error('told of a making that is not over');
      ctx.advance(overAt - world().clock.now + 60_000);
      if (about(other, '试一试').length > 0) throw new Error("read of somebody else's making");
      once(cook, '试一试');

      for (const id of [cook, other]) await ctx.goToAndArrive(id, 'county-market');
      await ctx.mustOk(cook, 'propose_agreement', {
        to_person: other,
        template: 'lend',
        text: '借 50 元 3 天后还 52 元',
        amount_yuan: 50,
        repay_yuan: 52,
        due_time: '3 天后',
      });
      const ref = Object.values(ctx.runtime.state.agreements!.agreements).at(-1)!.id;
      await ctx.mustOk(other, 'respond_agreement', { ref_id: ref, answer: 'accept' });
      once(cook, '50 元');
      if (about(other, '50 元').length > 0) throw new Error('told what their own call did');

      // What the clock pays at its due time, both sides read of once.
      ctx.advance(3 * DAY_MS + HOUR_MS);
      once(other, '52 元。这些钱镇上已经替你付出去了，不用再付');
      once(cook, '52 元。这些钱已经到你手里了');
    },
  },
  {
    id: 'family-meal',
    domain: 'daily-life',
    description:
      'What somebody cooked at home and left there feeds the family without being handed over, and they read who ate it',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const home = (id: string) => String(world().agents[id]!.residenceLocationId);
      const isGrown = (id: string) => legalCapacityOf(runtime.state, id) === 'full';
      const pair = Object.values(runtime.state.households!.kin)
        .flatMap(({ memberIds }) =>
          memberIds.flatMap((cook) => memberIds.map((child) => [cook, child] as const)),
        )
        .find(
          ([cook, child]) =>
            isGrown(cook) &&
            !isGrown(child) &&
            runtime.state.lifeCourse?.residents[child]?.brain !== 'none' &&
            home(cook) === home(child),
        );
      if (pair === undefined) throw new Error('no family with a child who acts for themselves');
      const [cook, child] = pair;
      const stranger = Object.keys(world().agents).find(
        (id) => isGrown(id) && home(id) !== home(cook),
      )!;
      await ctx.fromPort(cook, { 大米: 5 });
      await ctx.goToAndArrive(cook, home(cook));
      await ctx.mustOk(cook, 'cook_or_craft', {
        action: 'try',
        method: 'mix',
        recipe_name: '锅里的饭',
        materials: [{ commodity: '大米', quantity: 4 }],
      });
      ctx.advance(world().activityTimeByAgent[cook]!.availableAt - world().clock.now + 60_000);
      const pot = () =>
        Object.entries(world().agents[cook]!.inventory).find(([good]) => good.includes('锅里的饭'));
      const cooked = pot()?.[1] ?? 0;
      if (!(cooked >= 2)) throw new Error(`the cook made ${cooked}`);
      await ctx.goToAndArrive(cook, 'county-market');
      await ctx.goToAndArrive(child, home(child));
      const reads = ctx.brief(child);
      if (!reads.includes('家里有能吃的') || !reads.includes('锅里的饭'))
        throw new Error('the child does not read what there is to eat at home');
      const { content } = await ctx.mustOk(child, 'eat_or_use', { item: '锅里的饭', quantity: 1 });
      if (!content.includes('家里')) throw new Error(`whose meal it was is not said: ${content}`);
      if (pot()?.[1] !== cooked - 1) throw new Error('the meal did not come out of the pot');
      if (!ctx.brief(cook).includes('在家吃了你的锅里的饭 ×1'))
        throw new Error('the cook does not read who ate it');
      // The rice she had not cooked stayed in the kitchen too: she did not take it to market.
      await ctx.mustOk(child, 'eat_or_use', { item: '大米' });
      const gone = await ctx.call(child, 'eat_or_use', { item: '大米', quantity: 1 });
      if (gone.ok || !gone.content.includes('你自己吃了'))
        throw new Error(`where the rice went is not said: ${gone.content}`);
      await ctx.goToAndArrive(stranger, home(cook));
      if ((await ctx.call(stranger, 'eat_or_use', { item: '锅里的饭', quantity: 1 })).ok)
        throw new Error('somebody who is not of the family ate from their pot');
    },
  },
  {
    id: 'household-property-bank',
    domain: 'household-property-bank',
    description:
      'Propose/accept loan and paid job, confirm and pay it, bank deposit, mortgage collateral guard, property query; a couple fits out its home once and pays one upkeep',
    async run(ctx) {
      // An offer is said to somebody's face: two who are in one place.
      const placeOf = (id: string) => String(ctx.runtime.state.world.agents[id]!.locationId);
      const alice = ctx.adult(4);
      const place = placeOf(alice);
      const bob = ctx.wakeableIds.find((id) => id !== alice && placeOf(id) === place);
      if (bob === undefined) throw new Error('nobody is where alice is');
      const before = ctx.totalDomesticMoneyCents();
      await ctx.fundFromRichest(alice, 500);

      await ctx.mustOk(alice, 'propose_agreement', {
        to_person: bob,
        template: 'lend',
        text: '借 50 元 3 天后还 52 元',
        amount_yuan: 50,
        repay_yuan: 52,
        due_time: '3 天后',
      });

      const openAgreements = Object.values(ctx.runtime.state.agreements?.agreements ?? {}).filter(
        (a) => a.status === 'open' && a.counterpartyIds.includes(bob),
      );
      if (openAgreements.length === 0) {
        throw new Error('proposed loan agreement was not recorded as open');
      }
      await ctx.mustOk(bob, 'respond_agreement', {
        ref_id: openAgreements[0]!.id,
        answer: 'accept',
      });
      if (ctx.runtime.state.agreements?.agreements[openAgreements[0]!.id]?.status !== 'accepted') {
        throw new Error('loan agreement did not transition to accepted');
      }

      // A job for pay: the money moves when whoever pays confirms it, and not before.
      await ctx.mustOk(alice, 'propose_agreement', {
        to_person: bob,
        template: 'pay_for_task',
        text: '帮我打扫院子，20 元，扫完就付。',
        amount_yuan: 20,
        place_id: place,
      });
      const latest = () => Object.values(ctx.runtime.state.agreements?.agreements ?? {}).at(-1)!;
      // What was left out goes by custom, and stands in the terms: the work is what was said, within
      // a week.
      const [work] = latest().legs;
      if (
        work?.kind !== 'deed' ||
        !work.text.includes('打扫院子') ||
        work.due !== ctx.runtime.state.world.clock.now + 7 * DAY_MS
      )
        throw new Error(`a job without a date: ${JSON.stringify(work)}`);
      const hire = latest().id;
      await ctx.mustOk(bob, 'respond_agreement', { ref_id: hire, answer: 'accept' });
      const cash = () => ctx.runtime.state.world.agents[bob]!.balance;
      const had = cash();
      await ctx.mustOk(alice, 'respond_agreement', { ref_id: `${hire}.1`, answer: 'confirm' });
      if (cash() - had !== 2_000) throw new Error('the confirmed job was not paid');
      // A payment without a date is made as it is signed.
      const again = cash();
      await ctx.mustOk(alice, 'propose_agreement', {
        to_person: bob,
        template: 'pay',
        text: '旧账 30 元，签了就两清。',
        amount_yuan: 30,
      });
      await ctx.mustOk(bob, 'respond_agreement', { ref_id: latest().id, answer: 'accept' });
      if (cash() - again !== 3_000) throw new Error('the payment was not made at the signing');

      const bankQuery = await ctx.mustOk(alice, 'query_table', { topic: 'bank' });
      if (!bankQuery.content.includes('<system>topic=bank')) {
        throw new Error(`missing bank TSV footer`);
      }
      await ctx.mustOk(alice, 'bank_account', { action: 'deposit', amount_yuan: 10 });

      // Invalid collateral_id must be rejected, never silently downgraded to an unsecured loan!
      const badMortgage = await ctx.call(alice, 'bank_account', {
        action: 'borrow',
        amount_yuan: 1000,
        collateral_id: 'nonexistent-parcel-x',
      });
      if (badMortgage.ok) {
        throw new Error('mortgage borrow with nonexistent collateral_id must NOT succeed');
      }

      const propQuery = await ctx.mustOk(alice, 'query_table', { topic: 'property' });
      if (!propQuery.content.includes('<system>topic=property')) {
        throw new Error(`missing property TSV footer`);
      }
      ctx.assertNoMoneyFromOutside(before, 'household-property-bank');

      // Two who live together have one home: one has it fitted out, it is the other's as well, and
      // its upkeep is charged once.
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const agent = (id: string) => world().agents[id]!;
      const [keeper, other] = mustHave(
        Object.values(runtime.state.households!.partnerships)
          .filter(
            ({ status, memberIds: [a, b] }) =>
              status === 'active' &&
              agent(a!).residenceLocationId === agent(b!).residenceLocationId &&
              [a!, b!].every((id) => agent(id).residentialTier === 1),
          )
          .map(({ memberIds: [a, b] }) =>
            ctx.balanceOf(a!) >= ctx.balanceOf(b!) ? ([a!, b!] as const) : ([b!, a!] as const),
          )
          .sort(([a], [b]) => ctx.balanceOf(b) - ctx.balanceOf(a))[0],
        'no couple with a home to fit out',
      );
      const purse = { keeper: ctx.balanceOf(keeper), other: ctx.balanceOf(other) };
      const supply = ctx.totalDomesticMoneyCents();
      await ctx.mustOk(keeper, 'manage_property', { action: 'home_upgrade' });
      const cost = purse.keeper - ctx.balanceOf(keeper);
      if (
        cost <= 0 ||
        ctx.totalDomesticMoneyCents() !== supply - cost ||
        ctx.balanceOf(other) !== purse.other ||
        agent(other).residentialTier !== 2
      )
        throw new Error('a home fitted out by one is not the home of both, paid for once');
      const table = (await ctx.mustOk(other, 'query_table', { topic: 'property' })).content;
      if (
        !table.includes(
          `upkeep_paid_by=${residentIdentity(runtime.state, runtime.manifest, keeper)!.displayName}`,
        )
      )
        throw new Error(`who pays the upkeep is not said: ${table.slice(0, 600)}`);
      const since = runtime.journal.commits.length;
      ctx.advance(DAY_MS);
      const day = runtime.journal.commits
        .slice(since)
        .flatMap((commit) => commit.worldEvents ?? [])
        .flatMap((e) => (e.type === 'ResidentTimeSettled' ? [e.payload.upkeep] : []));
      const charged = (id: string) => day.reduce((sum, upkeep) => sum + (upkeep[id] ?? 0), 0);
      // One day of what the table says a month of it costs.
      const monthly = /benefits=[^|]*?monthly_upkeep_yuan=([\d.]+)/u.exec(table)?.[1];
      if (!(Number(monthly) > 0)) throw new Error('what the upkeep costs is not said');
      if (charged(keeper) !== (Number(monthly) * 100) / 30 || charged(other) !== 0)
        throw new Error(
          `the upkeep of one home is not charged once: ${charged(keeper)} and ${charged(other)}`,
        );
    },
  },
  {
    id: 'couple-and-child',
    domain: 'household-property-bank',
    description:
      'Two single people marry, both of their own will, have a child who is born and is family, and part',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const { lineage = {}, partnerships } = runtime.state.households!;
      const coupled = Object.values(partnerships).flatMap(({ memberIds }) => memberIds);
      const single = (gender: 'female' | 'male', apartFrom: readonly string[]) =>
        Object.keys(runtime.state.residents)
          .sort()
          .find(
            (id) =>
              lineage[id]?.gender === gender &&
              lineage[id].parentIds.length === 0 &&
              !coupled.includes(id) &&
              !apartFrom.includes(id) &&
              runtime.state.world.agents[id]!.lifeStage === 'adult',
          )!;
      const she = single('female', []);
      const he = single('male', []);
      for (const id of [she, he]) await ctx.goToAndArrive(id, 'county-market');
      const agree = async (template: string, text: string, yes: boolean) => {
        await ctx.mustOk(he, 'propose_agreement', { to_person: she, template, text });
        const { id } = Object.values(runtime.state.agreements!.agreements).at(-1)!;
        const brief = ctx.brief(she);
        need(brief.includes(text) && brief.includes(`ref_id="${id}"`), `not asked: ${brief}`);
        await ctx.mustOk(she, 'respond_agreement', {
          ref_id: id,
          answer: yes ? 'accept' : 'decline',
        });
      };
      const married = () =>
        Object.values(runtime.state.households!.partnerships).some(
          (one) => one.status === 'active' && one.memberIds.includes(he),
        );

      const early = await ctx.call(he, 'propose_agreement', {
        to_person: she,
        template: 'child',
        text: '我们要个孩子吧。',
      });
      need(!early.ok, 'two who are no couple can have a child');
      await agree('marriage', '我们结婚吧，往后一起过日子。', false);
      need(!married(), 'married against her no');
      await agree('marriage', '再问你一次，我们结婚吧。', true);
      need(married(), 'both said yes and nobody is married');
      need(ctx.brief(he).includes(`${she}`) && ctx.brief(he).includes('妻子'), 'he has no wife');
      const twice = await ctx.call(he, 'propose_agreement', {
        to_person: ctx.wakeableIds.find((id) => id !== he && id !== she)!,
        template: 'marriage',
        text: '也跟我结婚吧。',
      });
      need(!twice.ok, 'he can marry twice');

      const before = new Set(Object.keys(runtime.state.residents));
      await agree('child', '我们要个孩子吧。', true);
      ctx.advance(3 * DAY_MS);
      const child = Object.keys(runtime.state.residents).find((id) => !before.has(id));
      need(child !== undefined, 'the child was not born');
      for (const id of [she, he])
        need(
          ctx.brief(id).includes('（孩子，'),
          `${id} has no child in the family: ${ctx.brief(id)}`,
        );

      for (const id of [she, he]) await ctx.goToAndArrive(id, 'county-market');
      await agree('divorce', '我们过不到一起，分开吧。', true);
      need(!married(), 'they are still a couple');
    },
  },
  {
    id: 'public-words',
    domain: 'online-logistics',
    description:
      'A post is answered, changed and taken away; a notice hangs and comes down; who bought something reviews it',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const [a, b] = [ctx.adult(4), ctx.adult(5)];
      const posts = () => Object.values(runtime.state.information.documents);
      const post = (by: string, args: Readonly<Record<string, unknown>>) =>
        ctx.mustOk(by, 'post_public', args);
      await post(a, { action: 'post', title: '找伴', text: '周末去河边，谁一起？' });
      const first = posts().find((one) => one.authorId === a)!;
      await post(b, { action: 'reply', post_id: first.id, text: '算我一个。' });
      need(
        posts().some((one) => one.authorId === b && one.relatedTo === first.id),
        'the answer is not under the post',
      );
      await post(a, { action: 'edit', post_id: first.id, text: '改到周日去河边，谁一起？' });
      need(
        posts().some((one) => one.content.includes('改到周日')),
        'the post was not changed',
      );
      await post(a, { action: 'delete', post_id: first.id });
      need(posts().find((one) => one.id === first.id)!.deleted, 'the post is still there');

      for (const id of [a, b]) await ctx.goToAndArrive(id, 'county-market');
      const hung = await post(a, { action: 'notice', text: '丢了一把伞，捡到的找我。' });
      const notice = /notice_id=([^\s,]+)/u.exec(hung.content)?.[1];
      const shown = ctx.brief(b);
      need(
        shown.includes('丢了一把伞') && shown.includes(`talk(to_person="${a}", text=`),
        `who stands before the notice does not read it: ${shown}`,
      );
      await ctx.goToAndArrive(a, 'county-gate');
      await ctx.mustOk(b, 'talk', { to_person: a, text: '伞在我这里，回头还你。' });
      need(ctx.brief(a).includes('伞在我这里'), 'the finder could not write to them');
      await post(a, { action: 'take_down_notice', notice_id: notice });

      const counter = Object.values(runtime.state.world.residentCommerce!.offers).find(
        (offer) =>
          offer.active && offer.counter === true && (offer.shelf ?? 0) > 1 && offer.sellerId !== b,
      )!;
      await ctx.goToAndArrive(b, counter.placeId!);
      await ctx.mustOk(b, 'market_buy', { item_or_offer_id: counter.id, quantity: 1 });
      const order = Object.values(runtime.state.world.residentCommerce!.orders).find(
        (one) => one.buyerId === b && one.offerId === counter.id,
      )!;
      await post(b, { action: 'review', record_id: order.id, text: '东西实在，下回还来。' });
      need(
        Object.values(runtime.state.reviews!.reviews).some((one) => one.authorId === b),
        'the review is nowhere',
      );
    },
  },
  {
    id: 'bundle-and-card',
    domain: 'commerce',
    description:
      'A shop sells two goods as one bundle, and a card for several of them; a customer buys both, uses the card and gives it back',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const world = () => runtime.state.world;
      const freedom = () => commerceFreedomStateOf(world())!.bundles;
      const goodsOf = (firm: { readonly inventory: Readonly<Record<string, number>> }) =>
        Object.keys(firm.inventory).filter((good) => firm.inventory[good]! >= 8);
      const firm = Object.values(world().enterprises).find(
        (one) =>
          one.status === 'active' &&
          one.placeId !== undefined &&
          ctx.wakeableIds.includes(String(one.ownerAgentId)) &&
          goodsOf(one).length >= 1,
      )!;
      const owner = String(firm.ownerAgentId);
      const buyer = ctx.wakeableIds.find((id) => id !== owner)!;
      const [good] = goodsOf(firm) as [string];
      await ctx.fundFromRichest(buyer, 200);
      for (const id of [owner, buyer]) await ctx.goToAndArrive(id, firm.placeId!);
      await ctx.mustOk(owner, 'market_sell', {
        action: 'list',
        bundle_items: [{ commodity: good, quantity: 1 }],
        unit_price_yuan: 10,
        card_uses: 3,
        card_price_yuan: 24,
      });
      const bundle = Object.keys(freedom().bundles).at(-1)!;
      const had = () => world().agents[buyer]!.inventory[good] ?? 0;
      const start = had();
      // Each by the ID the market table has it under.
      const table = await ctx.mustOk(buyer, 'query_table', { topic: 'market' });
      const cardOffer = /card:[\w-]+/u.exec(table.content)?.[0];
      need(cardOffer !== undefined, `no card in the market: ${table.content.slice(0, 1500)}`);
      await ctx.mustOk(buyer, 'market_buy', { item_or_offer_id: bundle });
      need(had() === start + 1, 'the bundle did not come');
      await ctx.mustOk(buyer, 'market_buy', { item_or_offer_id: cardOffer });
      const card = Object.keys(freedom().cards).at(-1)!;
      await ctx.mustOk(buyer, 'fulfill_order', { action: 'use_card', order_id: `card:${card}` });
      need(had() === start + 2, 'the card brought nothing');
      const cash = ctx.balanceOf(buyer);
      const alone = await ctx.call(buyer, 'fulfill_order', {
        action: 'refund',
        order_id: `card:${card}`,
      });
      need(alone.content.includes(owner), `not told who gives the money back: ${alone.content}`);
      await ctx.mustOk(owner, 'fulfill_order', { action: 'refund', order_id: `card:${card}` });
      need(ctx.balanceOf(buyer) > cash, 'nothing back for the uses that were left');
    },
  },
  {
    id: 'group-chat',
    domain: 'online-logistics',
    description: 'Somebody opens a group; everybody in it is told, answers in it, and may leave it',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const [a, b, c, d] = [4, 5, 6, 7].map((index) => ctx.adult(index)) as [
        string,
        string,
        string,
        string,
      ];
      for (const id of [a, b, c, d]) await ctx.goToAndArrive(id, 'county-market');
      await ctx.mustOk(a, 'talk', {
        text: '明早一起去进货的在这里说一声。',
        new_group: '进货搭伙',
        to_person: `${b}、${c}`,
      });
      const { id: group } = Object.values(runtime.state.groups)[0]!;
      for (const id of [b, c]) {
        const brief = ctx.brief(id);
        need(
          brief.includes('进货搭伙') &&
            brief.includes('明早一起去进货') &&
            brief.includes(`talk(group_id="${group}", text=`),
          `${id} does not read what was said in the group: ${brief}`,
        );
      }
      await ctx.mustOk(b, 'talk', { text: '我去，六点门口见。', group_id: group });
      for (const id of [a, c])
        need(ctx.brief(id).includes('六点门口见'), `${id} does not read the answer`);
      await ctx.mustOk(b, 'talk', { text: '老四也来。', group_id: group, to_person: d });
      need(ctx.brief(d).includes('老四也来'), 'who was added reads nothing');
      need(!ctx.brief(d).includes('六点门口见'), 'who was added reads what was said before');
      const pupil = Object.keys(runtime.state.world.agents).find((id) =>
        legalCapacityOf(runtime.state, id).startsWith('everyday'),
      )!;
      await ctx.goToAndArrive(pupil, 'county-market');
      await ctx.mustOk(a, 'talk', { text: '小的也听着。', group_id: group, to_person: pupil });
      await ctx.mustOk(pupil, 'talk', { text: '我记下了。', group_id: group });
      need(
        ctx.brief(a).includes('我记下了'),
        'a child is not heard in the group they were added to',
      );
      await ctx.mustOk(c, 'talk', { text: '我先退了。', group_id: group, leave_group: true });
      const gone = await ctx.call(c, 'talk', { text: '还在吗？', group_id: group });
      need(!gone.ok, 'who has left still speaks in it');
      const seen = await ctx.mustOk(a, 'query_table', { topic: 'messages' });
      need(
        seen.content.split('明早一起去进货').length === 2 && seen.content.includes('六点门口见'),
        `the group reads wrong: ${seen.content}`,
      );
    },
  },
  {
    id: 'signed-by-several',
    domain: 'household-property-bank',
    description:
      'Three people take turns to be paid, and three share a rent, by the same table: all sign one version or nobody owes; one who does not pay is sued alone',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const [a, b, c] = [4, 5, 7].map((index) => ctx.adult(index)) as [string, string, string];
      const all = [a, b, c];
      for (const id of all) {
        await ctx.fundFromRichest(id, 600);
        await ctx.goToAndArrive(id, 'county-gate');
      }
      const book = () => runtime.state.agreements!;
      const last = () => Object.values(book().agreements).at(-1)!;
      const owedUnder = (id: string) =>
        Object.values(book().obligations).filter((one) => one.source.id === id);
      type Row = readonly [from: string, to: string, yuan: number, due: string, more?: object];
      const propose = async (by: string, text: string, rows: readonly Row[], counter?: string) => {
        const receipt = await ctx.mustOk(by, 'propose_agreement', {
          to_person: all.filter((id) => id !== by).join('、'),
          template: 'joint',
          text,
          payments: rows.map(([from_person, to_person, amount_yuan, due_time, more = {}]) => ({
            from_person,
            to_person,
            amount_yuan,
            due_time,
            ...more,
          })),
          ...(counter === undefined ? {} : { ref_id: counter }),
        });
        return { ref: last().id, receipt: receipt.content };
      };
      const answer = (by: string, ref_id: string, yes: boolean) =>
        ctx.mustOk(by, 'respond_agreement', { ref_id, answer: yes ? 'accept' : 'decline' });
      /** Everything the table comes to, in this reader's brief or receipt, to the cent. */
      const reads = (text: string, who: string, ref: string, words: string) => {
        const { legs } = book().agreements[ref]!;
        const sum = (side: 'from' | 'to') =>
          legs.reduce(
            (all_, leg) =>
              leg.kind === 'pay' && leg[side] === who
                ? all_ + (leg.amountCents / 100) * (leg.repeat?.count ?? 1)
                : all_,
            0,
          );
        for (const said of [
          words,
          `你共付 ${sum('from')} 元、共收 ${sum('to')} 元`,
          '没写进表的话，镇上不会自动执行',
        ])
          need(text.includes(said), `${who} does not read 「${said}」 of ${ref}: ${text}`);
        const table = /付款表：(.*?)。镇上算的合计/u.exec(text)?.[1] ?? '';
        need(
          table.split('；').length === legs.length && !table.includes('…'),
          `${who} does not read every row of ${ref}: ${table}`,
        );
      };

      // Three take turns. Words the table cannot hold are kept, and said to be only words.
      const days = ['5 小时后', '10 小时后', '15 小时后'];
      const turns = (yuan: number): Row[] =>
        [c, a, b].flatMap((taker, turn) =>
          all.filter((id) => id !== taker).map((id): Row => [id, taker, yuan, days[turn]!]),
        );
      const words =
        '三个人轮着用这笔钱，一人一天；谁家有急事，大家再商量换个先后，不许催得太难看。';
      const first = await propose(a, words, turns(100));
      reads(first.receipt, a, first.ref, '全部签了才生效');
      for (const id of [b, c]) {
        const brief = ctx.brief(id);
        reads(brief, id, first.ref, words);
        need(brief.includes(`ref_id="${first.ref}", answer="accept"`), `no way to sign: ${brief}`);
      }
      await answer(b, first.ref, true);
      need(owedUnder(first.ref).length === 0, 'somebody owes before all have signed');
      need(ctx.brief(b).includes('签齐才生效'), 'who has signed is not told who has not');
      // One figure is changed: nobody has signed that version, and the old one is gone.
      const second = await propose(c, words, turns(90), first.ref);
      need(ctx.brief(b).includes(`代替 ${first.ref}`), 'b does not read which version is gone');
      const stale = await ctx.call(b, 'respond_agreement', {
        ref_id: first.ref,
        answer: 'accept',
      });
      need(!stale.ok, 'the old version can still be signed');
      await answer(a, second.ref, true);
      need(owedUnder(second.ref).length === 0, 'an old signature counted for the new version');
      await answer(b, second.ref, true);
      need(owedUnder(second.ref).length === 6, 'the table is not six payments');

      // The same table for a rent one of them has paid: one no, and nobody owes anything.
      const rent: Row[] = [
        [b, a, 40, '20 小时后', { every_days: 1, times: 3 }],
        [c, a, 40, '20 小时后', { every_days: 1, times: 3 }],
      ];
      const say = '房子是我租的，房租三个人平摊，我先垫了，你们按天还我。';
      const refused = await propose(a, say, rent);
      await answer(b, refused.ref, true);
      await answer(c, refused.ref, false);
      need(owedUnder(refused.ref).length === 0, 'a refused agreement left something owed');
      need(ctx.brief(b).includes('整份作废'), 'who had signed is not told it is over');
      const shared = await propose(a, say, rent);
      for (const id of [b, c]) reads(ctx.brief(id), id, shared.ref, say);
      await answer(b, shared.ref, true);
      await answer(c, shared.ref, true);

      // The clock pays each on its day. Who was paid first spends it all and pays nobody back: only
      // their part is broken.
      const paid = (from: string, to: string) =>
        runtime.journal.commits
          .flatMap((commit) => commit.worldEvents ?? [])
          .flatMap((event) => (event.type === 'ResidentAgreementSettled' ? [event.payload] : []))
          .filter(({ ref }) => ref.startsWith(`${second.ref}.`) || ref.startsWith(`${shared.ref}.`))
          .flatMap(({ ref, transfers }) => transfers.map((one) => ({ ref, ...one })))
          .filter((one) => one.from === from && one.to === to);
      ctx.advance(6 * HOUR_MS);
      const richest = [...ctx.wakeableIds].filter((id) => !all.includes(id))[0]!;
      await ctx.mustOk(c, 'transfer_pay', {
        to_account: richest,
        amount_yuan: Math.floor(ctx.balanceOf(c) / 100),
        purpose: 'other',
        for_id: 'none',
      });
      ctx.advance(2 * DAY_MS + 16 * HOUR_MS);
      need(
        paid(b, a).length === 4 && new Set(paid(b, a).map(({ ref }) => ref)).size === 4,
        `b did not pay a four times, each once: ${JSON.stringify(paid(b, a))}`,
      );
      need(paid(a, b).length === 1 && paid(a, c).length === 1, 'a did not pay both once');
      const broken = [...owedUnder(second.ref), ...owedUnder(shared.ref)].filter(
        (one) => one.status === 'defaulted',
      );
      need(
        broken.length > 0 && broken.every((one) => one.debtorId === c),
        `not only c broke their word: ${JSON.stringify(broken)}`,
      );
      const debt = broken.find((one) => one.creditorId === a)!;
      need(ctx.brief(a).includes(`against="${debt.id}"`), 'a does not read how to claim it');
      const everybody = await ctx.call(a, 'court_case', {
        action: 'file',
        against: shared.ref,
        text: '没还钱',
      });
      need(!everybody.ok, 'a claim was filed against everybody at once');
      await ctx.mustOk(a, 'court_case', {
        action: 'file',
        against: debt.id,
        text: '说好平摊房租，到期没给。',
      });
      const filed = Object.values(book().cases).at(-1)!;
      need(
        filed.respondentId === c && filed.subject.kind === 'obligation',
        'the claim is not on c',
      );
    },
  },
  {
    id: 'shop-handed-on',
    domain: 'household-property-bank',
    description:
      'She rents a shop in her own name and opens in it; the firm passes to her husband and its lease with it, he works on and pays the rent; given back, the mayor will not let it again, and the court, asked about that lease, lets it and leaves an old debt alone',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need: (ok: unknown, why: string) => asserts ok = (ok, why) => {
        if (!ok) throw new Error(why);
      };
      const book = () => runtime.state.agreements!;
      const last = () => Object.values(book().agreements).at(-1)!;
      const holds = (office: string) =>
        Object.values(world().publicGovernance!.authority.offices!.seats).flatMap(
          ({ officeId, holder }) =>
            officeId === office && holder !== undefined ? [holder.residentId] : [],
        )[0]!;
      const [mayor, judge] = [holds('mayor'), holds('judge')];
      const [wife, husband] = ctx.wakeableIds.filter(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          ![mayor, judge].includes(id) &&
          world().agents[id]!.job === null &&
          Object.values(world().enterprises).every((one) => String(one.ownerAgentId) !== id),
      ) as [string, string];
      const signs = (by: string) =>
        ctx.mustOk(by, 'respond_agreement', { ref_id: last().id, answer: 'accept' });
      const rightOf = (lease: string) =>
        Object.values(serviceStateOf(world()).useRights).find(
          ({ agreementId }) => agreementId === lease,
        )!;
      const owedUnder = (ref: string) =>
        Object.values(book().obligations).filter(({ source }) => source.id === ref);

      // An old debt between the same two, due in its own time.
      await ctx.fundFromRichest(mayor, 200);
      await ctx.goToAndArrive(husband, 'county-gate');
      await ctx.goToAndArrive(mayor, 'county-gate');
      await ctx.mustOk(mayor, 'propose_agreement', {
        template: 'borrow',
        to_person: husband,
        text: '借我十块，二十天后还。',
        amount_yuan: 10,
        repay_yuan: 10,
        due_time: '20 天后',
      });
      await signs(husband);
      const debt = owedUnder(last().id)[0]!;
      need(debt.debtorId === mayor && debt.creditorId === husband, 'whoever borrows is not owing');

      const shop = vacantShopfronts(world(), runtime.townDefinition.w1!.land.shopfronts!)[0]!;
      const { placeId } = shop;
      await ctx.fundFromRichest(wife, 4_000);
      await ctx.fundFromRichest(husband, 500);
      for (const id of [mayor, wife, husband]) await ctx.goToAndArrive(id, placeId);
      const rent = {
        template: 'rent',
        text: '租这间铺面，两天付一次，先租三期。',
        place_id: placeId,
        amount_yuan: 120,
        every_days: 2,
        times: 3,
      };
      await ctx.mustOk(wife, 'propose_agreement', rent);
      const lease = last().id;
      await signs(mayor);
      await ctx.mustOk(wife, 'manage_enterprise', {
        action: 'found',
        firm_name: '夫妻熟食铺',
        industry_tag: 'catering',
        place_id: placeId,
        amount_yuan: 2_000,
      });
      const { enterpriseId } = Object.values(world().enterprises).find(
        (one) => one.placeId === placeId,
      )!;
      const firm = () => world().enterprises[enterpriseId]!;
      await ctx.mustOk(wife, 'manage_enterprise', {
        action: 'partners',
        firm_id: enterpriseId,
        partners: [
          { person: husband, share_percent: 100 },
          { person: wife, share_percent: 0 },
        ],
        run_by: husband,
      });
      need(ctx.brief(husband).includes(`租约 ${lease} 跟着店走`), 'he does not read of the lease');
      await signs(husband);
      const party = `enterprise:${enterpriseId}`;
      need(
        rightOf(lease).customerId === party,
        `the lease stays with ${rightOf(lease).customerId}`,
      );
      need(ctx.brief(mayor).includes('铺面跟着店走'), 'the landlord is not told who rents now');
      const work = await ctx.call(husband, 'work_shift', { action: 'start', hours: 1 });
      need(!work.content.includes('use-right'), `he may not work in his shop: ${work.content}`);

      // Three periods are three rents: hers at the signing, the shop's on their days.
      const rents = () =>
        runtime.journal.commits
          .flatMap(({ worldEvents }) => worldEvents ?? [])
          .flatMap((event) => (event.type === 'ResidentAgreementSettled' ? [event.payload] : []))
          .filter(({ ref }) => ref === lease || ref.startsWith(`${lease}.`))
          .flatMap(({ transfers }) => transfers);
      need(
        rents().length === 1 && rents()[0]!.from === wife && rents()[0]!.amount === 12_000,
        `not one rent of hers: ${JSON.stringify(rents())}`,
      );
      const next = owedUnder(lease).find(({ status }) => status === 'open')!;
      need(next.debtorId === party, `the next rent is owed by ${next.debtorId}`);
      need(
        book().agreements[lease]!.legs.reduce(
          (sum, leg) => sum + (leg.kind === 'pay' ? (leg.repeat?.count ?? 1) : 0),
          0,
        ) === 3,
        'three periods do not come to three rents',
      );
      ctx.advance(next.dueAt - world().clock.now + HOUR_MS);
      need(
        rents().length === 2 && rents()[1]!.from === party && rents()[1]!.amount === 12_000,
        `the shop did not pay its rent: ${JSON.stringify(rents())}`,
      );
      need(firm().placeId === placeId, 'he pays the rent and is out of the shop');

      // Given back, it is the town's to let again; the mayor will not, and it goes to court.
      await ctx.mustOk(husband, 'propose_agreement', {
        template: 'end',
        to_person: '镇上',
        text: '换个租法',
      });
      need(firm().placeId === undefined, 'out of its lease, and still in the shop');
      await ctx.mustOk(husband, 'propose_agreement', { ...rent, as_enterprise_id: enterpriseId });
      const offer = last().id;
      await ctx.mustOk(mayor, 'respond_agreement', { ref_id: offer, answer: 'decline' });
      const claim = { action: 'file', text: '铺面空着，请判镇上照约租给我的店。' };
      const early = await ctx.call(husband, 'court_case', { ...claim, against: debt.id });
      need(early.content.includes('case:not-due-yet'), `sued before its day: ${early.content}`);
      await ctx.mustOk(husband, 'court_case', { ...claim, against: offer });
      const suit = Object.values(book().cases).at(-1)!;
      need(ctx.brief(mayor).includes('可以答辩'), 'who is sued does not read that they may answer');
      const ruling = {
        action: 'rule',
        case_id: suit.id,
        text: '铺面空着，照约租给他。',
        remedies: [{ kind: 'sign' }],
      };
      const hasty = await ctx.call(judge, 'court_case', ruling);
      need(hasty.content.includes('case:answer-first'), `ruled unheard: ${hasty.content}`);
      ctx.advance(suit.answerBy - world().clock.now + 60_000);
      const docket = ctx.brief(judge);
      need(
        docket.includes('可以判了') && docket.includes('kind:"sign"'),
        `the judge does not read what can be ruled: ${docket}`,
      );
      const till = firm().balance;
      await ctx.mustOk(judge, 'court_case', ruling);
      need(
        book().agreements[offer]!.status === 'accepted' && rightOf(offer).customerId === party,
        'ruled, and the shop is not let',
      );
      need(
        till - firm().balance === 12_000,
        `the rent was not paid once: ${till - firm().balance}`,
      );
      need(book().obligations[debt.id]!.status === 'open', 'the case took a debt that was not due');
      await ctx.goToAndArrive(husband, placeId);
      await ctx.mustOk(husband, 'manage_enterprise', {
        action: 'move',
        firm_id: enterpriseId,
        place_id: placeId,
      });
      need(firm().placeId === placeId, 'the shop is not back in its place');
      ctx.advance(DAY_MS);
      need(firm().placeId === placeId, 'put out of a place it rents');
    },
  },
  {
    id: 'letting',
    domain: 'household-property-bank',
    description:
      "A landlord lets a bed by the day and the mayor a shop of the town: one lease, each rent paid once, the town's into the treasury",
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need: (ok: unknown, why: string) => asserts ok = (ok, why) => {
        if (!ok) throw new Error(why);
      };
      const last = () => Object.values(runtime.state.agreements!.agreements).at(-1)!;
      const book = runtime.townDefinition.society.housing.assignment.permit!.homes;
      const mayor = Object.values(world().publicGovernance!.authority.offices!.seats).flatMap(
        ({ officeId, holder }) =>
          officeId === 'mayor' && holder !== undefined ? [holder.residentId] : [],
      )[0]!;
      const table = (await ctx.mustOk(mayor, 'query_table', { topic: 'property' })).content;
      const placeId = /^(county-home-\d+)\t/mu.exec(table.split('homes_with_room')[1] ?? '')?.[1];
      need(placeId !== undefined && book.length > 0, 'no home has room');
      const people = Object.values(world().agents).filter(
        (one) => legalCapacityOf(runtime.state, String(one.agentId)) === 'full',
      );
      const landlord = Object.values(propertyRegistryOf(world()).records).find(
        ({ parcelId, holderId }) =>
          people.some((one) => one.agentId === holderId && one.residenceLocationId === placeId) &&
          book.some((home) => home.parcelId === parcelId && home.locationId === placeId),
      )!.holderId;
      const [tenant, other] = people
        .filter((one) => ![landlord, mayor].includes(one.agentId) && one.balance > 20_000)
        .filter((one) => one.residenceLocationId !== placeId)
        .map((one) => String(one.agentId)) as [string, string];
      for (const id of [landlord, tenant, other, mayor]) await ctx.goToAndArrive(id, 'county-gate');

      const paid = (ref: string, to: string) =>
        runtime.journal.commits
          .flatMap(({ worldEvents }) => worldEvents ?? [])
          .flatMap((event) => (event.type === 'ResidentAgreementSettled' ? [event.payload] : []))
          .filter((one) => one.ref.startsWith(ref))
          .flatMap(({ transfers }) => transfers)
          .filter((one) => one.from === tenant && (one.to ?? 'public') === to)
          .map(({ amount }) => amount);
      const lets = {
        to_person: tenant,
        template: 'rent_out',
        text: '租你一张床，一天十块。',
        place_id: placeId,
        quantity: 1,
        amount_yuan: 10,
        every_days: 1,
        times: 4,
      };
      const { content } = await ctx.call(other, 'propose_agreement', lets);
      need(content.includes('rent:held-by'), `somebody let a home of others: ${content}`);
      // A deposit is given with the first rent and comes back by itself when the time is over.
      const pocket = (id: string) => ctx.balanceOf(id);
      const kept = { ...lets, deposit_yuan: 30, every_days: 2, times: 1 };
      const offer = (by: string, terms: Record<string, unknown>) =>
        ctx.mustOk(by, 'propose_agreement', JSON.parse(JSON.stringify(terms)));
      await offer(landlord, { ...kept, to_person: other });
      const short = last().id;
      let [theirs, his] = [pocket(other), pocket(landlord)];
      await ctx.mustOk(other, 'respond_agreement', { ref_id: short, answer: 'accept' });
      need(pocket(other) === theirs - 4_000, 'rent and deposit were not both paid at the signing');
      need(pocket(landlord) === his + 4_000, 'the deposit is not with the landlord');
      const back = () =>
        Object.values(runtime.state.agreements!.obligations).find(
          ({ source, content }) =>
            source.id === short && content.kind === 'money' && content.deposit === true,
        )!;
      need(back().status === 'open', 'nobody owes the deposit back');
      // While a judge is to say whose it is, it stays where it is.
      await ctx.mustOk(landlord, 'court_case', {
        action: 'file',
        against: short,
        text: '床板压断了，押金想扣二十块。',
      });
      ctx.advance(2 * DAY_MS + HOUR_MS);
      need(back().status === 'open', 'the deposit went back while the case was open');
      const suit = Object.values(runtime.state.agreements!.cases).at(-1)!;
      await ctx.mustOk(landlord, 'court_case', { action: 'withdraw', case_id: suit.id });
      ctx.advance(HOUR_MS);
      need(back().status === 'fulfilled', `the deposit did not come back: ${back().status}`);

      // Over early, and part of it kept, only as both sign; no rent falls due after that.
      await offer(landlord, { ...kept, to_person: other, every_days: 1, times: 9 });
      const long = last().id;
      await ctx.mustOk(other, 'respond_agreement', { ref_id: long, answer: 'accept' });
      [theirs, his] = [pocket(other), pocket(landlord)];
      await offer(other, {
        to_person: landlord,
        template: 'end',
        text: '我提前搬走，押金退我二十就行。',
        deposit_yuan: 20,
      });
      need(pocket(other) === theirs, 'the deposit moved before the landlord signed');
      await ctx.mustOk(landlord, 'respond_agreement', { ref_id: last().id, answer: 'accept' });
      need(pocket(other) === theirs + 2_000, 'what both agreed on did not come back');
      need(pocket(landlord) === his - 2_000, 'the landlord did not give it back');
      need(
        Object.values(serviceStateOf(world()).useRights).every(
          (right) => right.agreementId !== long || right.status !== 'active',
        ) &&
          Object.values(runtime.state.agreements!.obligations).every(
            ({ source, status }) => source.id !== long || status !== 'open',
          ),
        'the lease goes on after both ended it',
      );

      await ctx.mustOk(landlord, 'propose_agreement', lets);
      const bed = last().id;
      await ctx.mustOk(tenant, 'respond_agreement', { ref_id: bed, answer: 'accept' });
      need(paid(bed, landlord).join() === '1000', 'the first rent was not paid once');
      await ctx.goToAndArrive(tenant, placeId);
      await ctx.mustOk(tenant, 'manage_property', { action: 'home_move', place_id: placeId });
      need(world().agents[tenant]!.residenceLocationId === placeId, 'they did not move in');

      await ctx.goToAndArrive(tenant, 'county-gate');
      const shop = vacantShopfronts(world(), runtime.townDefinition.w1!.land.shopfronts!)[0]!;
      const [cash, treasury] = [ctx.balanceOf(mayor), world().treasury!];
      const shopLease = {
        ...lets,
        text: '镇上的空铺租给你四天，一共三十块。',
        place_id: shop.placeId,
        quantity: undefined,
        every_days: 4,
        times: 1,
        amount_yuan: 30,
      };
      await ctx.mustOk(mayor, 'propose_agreement', JSON.parse(JSON.stringify(shopLease)));
      const lease = last().id;
      await ctx.mustOk(tenant, 'respond_agreement', { ref_id: lease, answer: 'accept' });
      need(paid(lease, 'public').join() === '3000', 'the rent of the town is not in its treasury');
      need(world().treasury === treasury + 3_000, 'the treasury did not take the rent');
      need(ctx.balanceOf(mayor) === cash, "the town's rent went through the mayor's pocket");
      need(
        !vacantShopfronts(world(), [shop]).length,
        'a shop somebody has rented is still offered as empty',
      );
      const taken = await ctx.call(other, 'manage_enterprise', {
        action: 'found',
        firm_name: '抢铺子',
        amount_yuan: 100,
        place_id: shop.placeId,
      });
      need(!taken.ok, 'somebody opened in a shop that another has rented');

      // Who rents it opens in it without another lease, and is out when the time is.
      await ctx.fundFromRichest(tenant, 1_100);
      await ctx.goToAndArrive(tenant, shop.placeId);
      await ctx.mustOk(tenant, 'manage_enterprise', {
        action: 'found',
        firm_name: '四天铺子',
        amount_yuan: 1_000,
        place_id: shop.placeId,
      });
      const opened = () =>
        Object.values(world().enterprises).find(({ name }) => name === '四天铺子')!;
      need(opened().placeId === shop.placeId, 'who rented the shop is not in it');
      need(paid(lease, 'public').join() === '3000', 'the town took its rent twice');
      await ctx.goToAndArrive(tenant, 'county-gate');

      // Several who share a place of the town's pay the town, not whoever signs for it.
      await ctx.mustOk(mayor, 'propose_agreement', {
        to_person: `${tenant}、${other}`,
        template: 'joint',
        text: '合租镇上的铺子，每家八块，交镇上。',
        payments: [tenant, other].map((from_person) => ({
          from_person,
          to_person: 'public',
          amount_yuan: 8,
          due_time: '1 小时后',
        })),
      });
      const shared = last().id;
      for (const id of [tenant, other])
        await ctx.mustOk(id, 'respond_agreement', { ref_id: shared, answer: 'accept' });
      ctx.advance(2 * HOUR_MS);
      need(paid(shared, 'public').join() === '800', 'a share did not reach the treasury');

      ctx.advance(4 * DAY_MS);
      need(opened().placeId === undefined, 'the firm stayed on after the lease');
      need(
        paid(bed, landlord).join() === '1000,1000,1000,1000',
        `four days are four rents, not ${paid(bed, landlord).join()}`,
      );
    },
  },
  {
    id: 'outwork-trip',
    domain: 'outwork',
    description: 'Depart for real outwork destination, advance time, and return with settlement',
    async run(ctx) {
      const migrant = ctx.adult(6);
      const migrantAgent = ctx.runtime.state.world.agents[migrant];
      if (migrantAgent?.job !== null && migrantAgent?.job !== undefined) {
        await ctx.mustOk(migrant, 'job_employment', { action: 'leave' });
      }
      const jobsRes = await ctx.mustOk(migrant, 'query_table', { topic: 'jobs' });
      const lines = jobsRes.content.split('\n');
      const owIdx = lines.findIndex((l) => l.startsWith('## outwork_jobs'));
      const owDataLine = owIdx >= 0 ? lines[owIdx + 2] : undefined;
      const destId = owDataLine?.split('\t')[0]?.trim();
      if (destId === undefined || destId === '' || destId === 'destination_id') {
        throw new Error('no outwork destination configured in county-g2');
      }
      await ctx.mustOk(migrant, 'leave_town', {
        action: 'work_away',
        destination_id: destId,
      });
      ctx.advance(2 * DAY_MS);
      await ctx.mustOk(migrant, 'leave_town', { action: 'return' });
    },
  },
  {
    id: 'moving-in',
    domain: 'moving-in',
    description:
      'Somebody from outside arrives, is hired face to face, works and is paid, rents and moves in, eats, pays the next rent, gets the vote, works away, and leaves for good',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const events = (type: string) =>
        runtime.journal.commits
          .flatMap((commit) => commit.worldEvents ?? [])
          .filter((e) => e.type === type);
      ctx.advance(8 * HOUR_MS);
      // What they read before they come is what the town has.
      const [asked, other] = runtime.outsidersToday();
      need(asked !== undefined && other !== undefined, 'nobody outside thinks about coming');
      const brief = runtime.outsiderBrief(asked!);
      need(/空 \d+ 个/u.test(brief), `no word about jobs: ${brief}`);
      need(/还能住 \d+ 人，房主/u.test(brief), `no word about homes: ${brief}`);
      const supply = ctx.totalDomesticMoneyCents();
      const people = Object.keys(world().agents).length;
      need(runtime.outsiderAnswers(other!.id, false).ok, 'a no is not heard');
      need(Object.keys(world().agents).length === people, 'somebody came who said no');
      const { id, displayName, savings } = asked!;
      need(runtime.outsiderAnswers(id, true).ok, 'a yes is not heard');
      need(runtime.outsidersToday().length === 0, 'somebody is asked twice');
      need(ctx.balanceOf(id) === savings, 'they did not bring their savings');
      need(ctx.totalDomesticMoneyCents() === supply + savings, 'the savings are not new money');

      // An owner who has what the work takes sees them in the table of people, and hires them.
      const firm = world().enterprises['mill'] ?? Object.values(world().enterprises)[0]!;
      const boss = String(firm.ownerAgentId);
      const table = await ctx.mustOk(boss, 'query_table', { topic: 'people' });
      need(table.content.includes(displayName), `${displayName} is not in the table of people`);
      need(
        table.content.includes(`${asked!.trade} 300 小时（熟手）`),
        'what they come from is not in the table',
      );
      await ctx.goToAndArrive(boss, 'county-gate');
      // Somebody who has set out is not here any more: they are met where they are going.
      const seconds = secondsOnFoot(world(), 'county-gate');
      const inn = Object.values(world().locations)
        .filter(({ locationId, kind }) => kind !== 'residence' && seconds(locationId)! > 180)
        .sort((x, y) => seconds(x.locationId)! - seconds(y.locationId)!)[0]!.locationId;
      await ctx.mustOk(id, 'go_to', { destination: inn });
      ctx.advance(60_000);
      need(world().transitByAgent?.[id] !== undefined, 'they did not set out');
      const row = (await ctx.mustOk(boss, 'query_table', { topic: 'people', filter: displayName }))
        .content;
      need(
        row.includes(inn) && row.includes('on_the_way_until'),
        `they are not on the way: ${row}`,
      );
      const card = { text: '师傅，加个联系方式。', to_person: id, swap_contacts: true };
      need(
        (await ctx.call(boss, 'talk', card)).content.startsWith('Error ['),
        'a contact reached somebody gone',
      );
      await ctx.mustOk(boss, 'go_to', { destination: id });
      ctx.advance(HOUR_MS);
      need(world().agents[boss]!.locationId === inn, 'who follows them does not find them');
      const book = () =>
        (runtime.state.w2b?.families['contacts']?.['entries'] ?? {}) as Record<string, unknown>;
      // Once, face to face, is enough for both to write to each other afterwards.
      await ctx.mustOk(boss, 'talk', { ...card, text: '师傅，来我这里干活吧。' });
      need(
        [`${boss}/${id}`, `${id}/${boss}`].every((one) => one in book()),
        'contacts were swapped one way only',
      );
      await ctx.mustOk(boss, 'job_employment', {
        action: 'post_job',
        firm_id: firm.enterpriseId,
        open_slots: firm.employeeAgentIds.length + 1,
        daily_wage_yuan: 120,
      });
      const accept = async (whose: string, by: string) => {
        const open = Object.values(runtime.state.agreements!.agreements).find(
          (one) =>
            one.status === 'open' && one.proposerId === whose && one.counterpartyIds.includes(by),
        );
        need(open !== undefined, `${whose} offered ${by} nothing`);
        await ctx.mustOk(by, 'respond_agreement', { ref_id: open!.id, answer: 'accept' });
      };
      await ctx.mustOk(boss, 'job_employment', {
        action: 'hire',
        employee_id: id,
        text: '来做工，一天 120 元。',
        occupation_name: '看门保洁',
        firm_id: firm.enterpriseId,
        work_from: '08:00',
        work_until: '16:00',
        daily_wage_yuan: 120,
        payday_days: 1,
        until_time: '第 20 天 18:00',
      });
      await accept(boss, id);
      need(
        world().enterprises[firm.enterpriseId]!.employeeAgentIds.map(String).includes(id),
        'they are not on the roster',
      );
      need(world().agents[id]!.job === '看门保洁', 'they are registered as something else');
      // For somebody on the staff the same call is about their hours.
      await ctx.mustOk(boss, 'job_employment', {
        action: 'hire',
        employee_id: id,
        work_from: '09:00',
        work_until: '15:00',
      });
      await accept(boss, id);
      need(
        runtime.state.residents[id]!.routines?.some((one) =>
          JSON.stringify(one.spec).includes('09:00'),
        ) === true,
        'their hours did not change',
      );

      // A landlord lets them a bed; they move in, and the next bed goes to somebody else.
      const homes = (await ctx.mustOk(id, 'query_table', { topic: 'property' })).content;
      const placeId = /^(county-home-\d+)\t/mu.exec(homes.split('homes_with_room')[1] ?? '')?.[1];
      need(placeId !== undefined, `no home with room in the table: ${homes.slice(0, 600)}`);
      const landlord = Object.values(world().agents).find(
        (one) => one.residenceLocationId === placeId && homes.includes(String(one.agentId)),
      )!;
      const landlordId = String(landlord.agentId);
      await ctx.goToAndArrive(id, String(landlord.locationId));
      await ctx.mustOk(id, 'propose_agreement', {
        to_person: landlordId,
        template: 'rent',
        deposit_yuan: 20,
        text: '租您家一张床，住十天，先付二十元。',
        place_id: placeId,
        quantity: 1,
        amount_yuan: 20,
        every_days: 10,
        times: 1,
      });
      const before = ctx.balanceOf(landlordId);
      await accept(id, landlordId);
      need(
        ctx.balanceOf(landlordId) === before + 4_000,
        'rent and deposit are not with the landlord',
      );
      const freeBeds = async () => {
        const table = (await ctx.mustOk(id, 'query_table', { topic: 'property' })).content;
        const [head, ...rows] = table.split('homes_with_room')[1]!.split('\n').slice(1);
        const row = rows.find((one) => one.startsWith(`${placeId}\t`));
        return row === undefined
          ? 0
          : Number(row.split('\t')[head!.split('\t').indexOf('free_beds')]);
      };
      // Whoever else lives there moves out: that bed is free again.
      const goes = Object.values(world().agents).find(
        (one) =>
          one.residenceLocationId === placeId &&
          ![id, boss, landlordId].includes(String(one.agentId)) &&
          one.balance > 0,
      )!;
      await ctx.mustOk(String(goes.agentId), 'manage_property', { action: 'home_leave' });
      const left = await freeBeds();
      need(left === 1, `not one bed is free after one was let and one left: ${left}`);
      const lodger = Object.values(world().agents)
        .map((one) => String(one.agentId))
        .find((one) => {
          const { residenceLocationId, balance } = world().agents[one]!;
          return (
            ![id, boss, landlordId].includes(one) &&
            residenceLocationId !== placeId &&
            balance > 50_000
          );
        })!;
      await ctx.goToAndArrive(lodger, String(world().agents[landlordId]!.locationId));
      const lease = {
        to_person: landlordId,
        template: 'rent',
        text: '也租您家的床，住十天。',
        place_id: placeId,
        amount_yuan: 20,
        every_days: 10,
        times: 1,
      };
      for (const [asked, code] of [
        [{ quantity: left + 1 }, 'beds-short'],
        [{}, 'already-let'],
      ] as const) {
        const { content } = await ctx.call(lodger, 'propose_agreement', { ...lease, ...asked });
        need(content.includes(code), `a lease beyond the free beds was offered: ${content}`);
      }
      await ctx.mustOk(lodger, 'propose_agreement', { ...lease, quantity: 1 });
      await accept(lodger, landlordId);
      need((await freeBeds()) === left - 1, 'a bed that is let is still offered');
      // The rent of the days after falls due by itself.
      await ctx.mustOk(id, 'propose_agreement', {
        to_person: landlordId,
        template: 'pay',
        text: '房租还有两笔，每天付十元。',
        amount_yuan: 10,
        every_days: 1,
        due_time: '2 天后',
        times: 2,
      });
      await accept(id, landlordId);
      await ctx.goToAndArrive(id, placeId!);
      await ctx.mustOk(id, 'manage_property', { action: 'home_move', place_id: placeId });
      need(world().agents[id]!.residenceLocationId === placeId, 'they did not move in');

      const filling = new Set(
        runtime.townDefinition.economy.goods.goods
          .filter((good) => (good.satiety ?? 0) > 0)
          .map((good) => good.name),
      );
      const meal = Object.values(world().residentCommerce?.offers ?? {}).find(
        (offer) =>
          offer.active &&
          offer.counter === true &&
          (offer.shelf ?? 0) > 0 &&
          filling.has(offer.commodity),
      );
      need(meal?.placeId !== undefined, 'nobody sells a meal');
      await ctx.goToAndArrive(id, meal!.placeId!);
      await ctx.mustOk(id, 'market_buy', { item_or_offer_id: meal!.id, quantity: 1 });
      // Some food is cooked at home, and now they have one.
      await ctx.goToAndArrive(id, placeId!);
      await ctx.mustOk(id, 'eat_or_use', { item: meal!.commodity, quantity: 1 });

      await ctx.goToAndArrive(id, firm.placeId!);
      const made = () =>
        Object.values(world().enterprises[firm.enterpriseId]!.inventory).reduce((a, b) => a + b, 0);
      const [stock, cash] = [made(), ctx.balanceOf(id)];
      await ctx.mustOk(id, 'work_shift', {
        action: 'start',
        firm_id: firm.enterpriseId,
        hours: 4,
      });
      ctx.advance(5 * HOUR_MS);
      need(made() !== stock, 'their work made nothing');
      need(ctx.balanceOf(id) > cash, 'their work was not paid');

      const vote = { action: 'stand', office: 'mayor', text: '为大家办事' };
      const early = await ctx.call(id, 'civic_governance', vote);
      need(early.content.includes('vote-not-yet'), `the vote came at once: ${early.content}`);
      ctx.advance(4 * DAY_MS);
      need(events('ResidentAgreementSettled').length > 0, 'no agreement was settled');
      const rents = Object.values(runtime.state.agreements!.obligations).filter(
        (one) => one.debtorId === id && one.creditorId === landlordId,
      );
      need(
        rents.length >= 2 && rents.every((one) => one.status === 'fulfilled'),
        `the rent that fell due was not paid: ${JSON.stringify(rents)}`,
      );
      await ctx.mustOk(id, 'civic_governance', vote);

      // Work away and back: still one of the town, still at home here.
      const count = Object.keys(world().agents).length;
      await ctx.mustOk(id, 'job_employment', { action: 'leave' });
      await ctx.mustOk(id, 'leave_town', {
        action: 'work_away',
        destination_id: 'prefecture-factory',
      });
      ctx.advance(DAY_MS);
      need(Object.keys(world().agents).length === count, 'somebody working away left the count');
      need(world().agents[id]!.residenceLocationId === placeId, 'they lost their room meanwhile');
      await ctx.mustOk(id, 'leave_town', { action: 'return' });
      ctx.advance(DAY_MS);

      await ctx.goToAndArrive(id, 'county-gate');
      const [taken, all] = [ctx.balanceOf(id), ctx.totalDomesticMoneyCents()];
      const theirs = ctx.balanceOf(landlordId);
      await ctx.mustOk(id, 'leave_town', { action: 'leave_for_good' });
      need(world().agents[id] === undefined, 'they left and are still here');
      need(ctx.balanceOf(landlordId) === theirs - 2_000, 'the landlord kept the deposit');
      need(
        ctx.totalDomesticMoneyCents() === all - taken - 2_000,
        'the money they took is still counted',
      );
      need(
        !Object.values(world().enterprises).some((one) =>
          one.employeeAgentIds.map(String).includes(id),
        ),
        'a firm still employs them',
      );
      const { agreements, obligations, openObligations } = runtime.state.agreements!;
      need(
        !Object.values(agreements).some(
          (one) =>
            [one.proposerId, ...one.counterpartyIds].includes(id) &&
            (one.status === 'open' || one.status === 'accepted'),
        ) &&
          !openObligations.some(
            (ref) =>
              obligations[ref]!.creditorId === id ||
              (obligations[ref]!.status === 'open' && obligations[ref]!.debtorId === id),
          ),
        'an agreement with them is still open',
      );
      need(
        !(await ctx.mustOk(boss, 'query_table', { topic: 'people' })).content.includes(displayName),
        'the table of people still names them',
      );
    },
  },
  {
    id: 'building',
    domain: 'building',
    description:
      'A crew builds with material from town and port, stops when the money is gone and goes on when more comes, a finished building opens as a shop; another firm finishes a house for a price',
    town: (manifest) => {
      const [shop, house] = buildersIn(manifest);
      // An explicit fire shock in this fixture: a newly completed house must be
      // covered only from the first whole day after the policy was purchased.
      const def = manifest.townDefinition!;
      const hazard = def.w2b!.hazard!;
      const fire = {
        ...hazard.fire,
        baseRatePpm: 1_000_000,
        minRatePpm: 1_000_000,
        maxRatePpm: 1_000_000,
      };
      const townDefinition = { ...def, w2b: { ...def.w2b!, hazard: { ...hazard, fire } } };
      return withStandingBuildings(
        {
          ...manifest,
          townDefinition,
          provenance: {
            ...manifest.provenance,
            townDefinition: townDefinitionReference(townDefinition),
          },
        },
        [
          { ownerId: shop!, parcelId: SHOP_LOT, use: 'commercial', hoursLeft: 40 },
          { ownerId: house!, parcelId: HOUSE_LOT, use: 'residential', hoursLeft: 12 },
        ],
      );
    },
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const [owner, client, ...others] = buildersIn(runtime.manifest) as [string, string];
      const hands = (others as string[]).slice(0, 3);
      const site = (parcelId: string) => siteOnParcel(world(), parcelId);
      const place = `built-bldg:${SHOP_LOT}`;
      /** One day of a site: those who are hired come, work and go on living. */
      const workDay = async (parcelId: string, who: readonly string[]) => {
        const day = Math.floor(world().clock.now / DAY_MS);
        ctx.advance(
          day * DAY_MS +
            (world().clock.now % DAY_MS > 8 * HOUR_MS ? 32 : 8) * HOUR_MS -
            world().clock.now,
        );
        for (const id of who) {
          if (world().residentRest?.activeByActor[id] !== undefined)
            await ctx.mustOk(id, 'sleep_or_rest', { action: 'wake' });
          await ctx.goToAndArrive(id, site(parcelId)!.place.locationId);
        }
        const answers = [];
        for (const id of who)
          answers.push(
            await ctx.call(id, 'work_shift', {
              action: 'start',
              firm_id: site(parcelId)!.enterpriseId,
              hours: 8,
            }),
          );
        ctx.advance(9 * HOUR_MS);
        return answers;
      };

      // The town shows both prices and what there is; the joiner has his repair goods on a counter.
      const joiner = world().enterprises['carpentry']!;
      const boss = String(joiner.ownerAgentId);
      ctx.advance(8 * HOUR_MS);
      await ctx.goToAndArrive(boss, joiner.placeId!);
      await ctx.mustOk(boss, 'set_shop_policy', {
        firm_id: joiner.enterpriseId,
        skus: [{ commodity: '修缮耗材', retail_price_yuan: 150, target_shelf: 4 }],
      });
      const facts = (await ctx.mustOk(owner, 'query_table', { topic: 'property' })).content;
      need(/^修缮耗材\t150\t4\t/mu.test(facts), `the counter is not in the table: ${facts}`);
      // For so many people, on this lot: what there is, what it comes to and how long it takes.
      const offered = await ctx.mustOk(client, 'build_on_land', {
        action: 'house_types',
        people: 2,
        budget_yuan: 100_000,
        parcel_id: HOUSE_LOT,
      });
      need(
        /「.+」.*住 [2-9] 人.*总价 \d+ 元.*天盖好/u.test(offered.content),
        `no house for two is offered: ${offered.content}`,
      );

      // A crew with money for part of what is left: it buys here what is cheaper here.
      const begin = { action: 'build', parcel_id: SHOP_LOT, daily_wage_yuan: 170, open_slots: 3 };
      const [soldFor, moneyIn] = [
        world().enterprises[joiner.enterpriseId]!.balance,
        world().moneySupply,
      ];
      const started = await ctx.mustOk(owner, 'build_on_land', {
        ...begin,
        budget_yuan: 2_500,
        buy_from: 'cheapest',
      });
      need(
        started.content.includes('只够盖到'),
        `it does not say the money is short: ${started.content}`,
      );
      need(
        world().enterprises[joiner.enterpriseId]!.balance > soldFor,
        'nothing was bought in town',
      );
      need(world().moneySupply < moneyIn, 'nothing was bought at the port');
      const crew = site(SHOP_LOT)!.enterpriseId;
      const before = site(SHOP_LOT)!.workedMs;
      for (const id of hands)
        await ctx.mustOk(id, 'job_employment', { action: 'apply', firm_id: crew });
      const cash = hands.map((id) => ctx.balanceOf(id));
      // Who is there before the lorry waits for it, and builds when it has been, asked once.
      const [early] = hands as [string];
      await ctx.goToAndArrive(early, site(SHOP_LOT)!.place.locationId);
      const waits = await ctx.mustOk(early, 'work_shift', {
        action: 'start',
        firm_id: crew,
        hours: 5,
      });
      need(waits.content.includes('自动接着干'), `not told it waits: ${waits.content}`);
      need(site(SHOP_LOT)!.workedMs === before, 'it was built of nothing');
      ctx.untilHere({ kind: 'enterprise', id: crew });
      need(site(SHOP_LOT)!.workedMs === before, 'it was built before the lorry was there');
      ctx.advance(2 * HOUR_MS);
      need(site(SHOP_LOT)!.workedMs > before, 'the material is there and nobody went on');
      await workDay(SHOP_LOT, hands);
      need(site(SHOP_LOT)!.workedMs > before, 'their work built nothing');
      need(
        hands.every((id, at) => ctx.balanceOf(id) > cash[at]!),
        'their work was not paid',
      );

      // The money is gone: nothing goes up, the owner is told, and with more of it they go on.
      const outOfMaterial = () => site(SHOP_LOT)?.stall?.commodities !== undefined;
      for (let days = 0; days < 7 && !outOfMaterial(); days += 1) await workDay(SHOP_LOT, hands);
      const idle = await workDay(SHOP_LOT, hands);
      need(
        idle.some((one) => one.content.includes('firm-lacks-inputs')),
        'they worked with nothing',
      );
      need(site(SHOP_LOT)?.stall?.reason === 'money', 'nobody noticed the money is gone');
      need(
        runtime.state.residents[owner]?.attention?.pending
          .concat()
          .some((one) => one.type === 'building-stalled') === true ||
          runtime.state.residents[owner]?.attention?.delivered.some((one) =>
            one.startsWith('building-stalled:'),
          ) === true,
        'the owner was not told',
      );
      await ctx.mustOk(owner, 'manage_enterprise', {
        action: 'fund',
        firm_id: crew,
        amount_yuan: 6_000,
      });
      for (let days = 0; days < 8 && site(SHOP_LOT) !== undefined; days += 1)
        await workDay(SHOP_LOT, hands);
      need(site(SHOP_LOT) === undefined, 'the building is not finished');
      need(world().enterprises[crew]!.status === 'closed', 'the crew is still there');
      need(
        hands.every((id) => practiceHoursOf(world(), id, CONSTRUCTION_TRADE) > 8),
        'their days on the site are not in the book of practice',
      );
      need(
        builtPlaces(world()).some((one) => one.locationId === place),
        'there is no building',
      );
      await ctx.goToAndArrive(owner, place);
      await ctx.mustOk(owner, 'manage_enterprise', {
        action: 'found',
        firm_name: '新楼里的店',
        amount_yuan: 2_000,
        industry_tag: 'retail',
        place_id: place,
      });

      // The house goes to the joiner for a price: part now, the rest when it stands.
      await ctx.mustOk(client, 'build_on_land', {
        action: 'build_contract',
        parcel_id: HOUSE_LOT,
        firm_id: joiner.enterpriseId,
        price_yuan: 3_000,
        advance_yuan: 1_000,
        due_time: '5 天后',
      });
      const job = Object.values(runtime.state.agreements!.agreements).at(-1)!.id;
      await ctx.mustOk(boss, 'respond_agreement', { ref_id: job, answer: 'accept' });
      need(site(HOUSE_LOT)!.enterpriseId === joiner.enterpriseId, 'the joiner does not build it');
      // He may work there himself, for no wage.
      for (let days = 0; days < 3 && site(HOUSE_LOT) !== undefined; days += 1)
        await workDay(HOUSE_LOT, [boss]);
      need(site(HOUSE_LOT) === undefined, 'the house is not finished');
      need(
        Object.values(propertyRegistryOf(world()).records).some(
          (one) =>
            one.parcelId === HOUSE_LOT &&
            one.rightKind === 'building-title' &&
            one.holderId === client,
        ),
        'the house is not whose it should be',
      );
      const built = world().premises?.builtStock?.buildings[`bldg:${HOUSE_LOT}`];
      const type = runtime.townDefinition.w3?.houseTypes?.find(
        ({ houseTypeId }) => houseTypeId === built?.houseTypeId,
      );
      need(
        type !== undefined &&
          world().locations[`built-bldg:${HOUSE_LOT}`]!.name === `${type.name}（${HOUSE_LOT}）` &&
          built!.floors.reduce((sum, { areaM2 }) => sum + areaM2, 0) === type.areaSqm,
        'the house is not the one that was picked',
      );
      const owed = Object.values(runtime.state.agreements!.obligations).find(
        (one) => one.source.id === job && one.status === 'open',
      );
      const had = world().enterprises[joiner.enterpriseId]!.balance;
      await ctx.mustOk(client, 'respond_agreement', { ref_id: owed!.id, answer: 'confirm' });
      need(
        world().enterprises[joiner.enterpriseId]!.balance === had + 200_000,
        'the rest of the price was not paid',
      );
      await ctx.mustOk(owner, 'propose_agreement', {
        template: 'policy',
        quantity: 1,
        amount_yuan: 1,
        payout_yuan: 10,
        deposit_yuan: 10,
        cover_for: 'fire',
        due_time: '5 天后',
        text: '房屋火险',
      });
      const policy = Object.values(runtime.state.agreements!.certificates!.series).find(
        (s) => s.text === '房屋火险',
      )!;
      await ctx.mustOk(client, 'market_buy', { item_or_offer_id: policy.id, quantity: 1 });
      ctx.advance(2 * DAY_MS + HOUR_MS);
      need(
        Object.values(runtime.state.agreements!.obligations).some(
          (o) =>
            o.source.kind === 'certificate' &&
            o.source.id === policy.id &&
            o.creditorId === client &&
            o.status === 'fulfilled' &&
            o.lossId?.includes('fire'),
        ),
        'fire insurance did not pay the title holder',
      );
    },
  },
  {
    id: 'governance-and-court',
    domain: 'governance-court',
    description: 'Elect a mayor and a judge; a decree, a bill, a lawsuit and a ruling take effect',
    async run(ctx) {
      const [mayor, judge, plaintiff, defendant] = [7, 8, 9, 10].map((index) => ctx.adult(index));
      const seats = () => ctx.runtime.state.world.publicGovernance!.authority.offices!.seats;
      for (const [person, office] of [
        [mayor!, 'mayor'],
        [judge!, 'judge'],
      ] as const) {
        await ctx.mustOk(person, 'civic_governance', {
          action: 'stand',
          office,
          text: '为大家办事',
        });
        // Whom they vote for says for which office; the same vote twice is one vote.
        await ctx.mustOk(plaintiff!, 'vote', { candidate_id: person });
        await ctx.mustOk(plaintiff!, 'vote', { candidate_id: person });
      }
      // The first office holders sit until the count closes; then the winners take their seats.
      const elected = () =>
        seats().mayor?.holder?.residentId === mayor && seats().judge?.holder?.residentId === judge;
      for (let hours = 0; hours < 96 && !elected(); hours += 6) ctx.advance(6 * HOUR_MS);
      if (!elected())
        throw new Error(`the only candidates were not elected: ${JSON.stringify(seats())}`);

      const tax = async () =>
        (await ctx.mustOk(mayor!, 'query_table', { topic: 'gov' })).content.match(
          /^tax\.dividend_percent\t[^\t]*\t([^\t]*)/mu,
        )?.[1];
      if ((await tax()) !== '10') throw new Error('dividend tax is not 10% at founding');
      await ctx.mustOk(mayor!, 'civic_governance', {
        action: 'decree',
        policy_key: 'tax.dividend_percent',
        policy_value: '12',
        text: '修路要用钱',
      });
      ctx.advance(3 * HOUR_MS); // A new tax is announced before it takes effect.
      if ((await tax()) !== '12') throw new Error('the decree did not change the dividend tax');
      const petition = await ctx.mustOk(plaintiff!, 'civic_governance', {
        action: 'propose_bill',
        policy_key: 'market.stall_fee',
        policy_value: '3',
        text: '摊位费太高',
      });
      const billId = /bill_id=([\w-]+)/u.exec(petition.content)?.[1];
      if (billId === undefined) throw new Error(`the bill was not filed: ${petition.content}`);
      await ctx.mustOk(defendant!, 'vote', {
        bill_id: billId,
        choice: 'yes',
      });

      await ctx.fundFromRichest(plaintiff!, 200);
      await ctx.fundFromRichest(defendant!, 100);
      const before = ctx.totalDomesticMoneyCents();
      await ctx.mustOk(plaintiff!, 'court_case', {
        action: 'file',
        against: defendant!,
        text: '修坏了我的车没有赔',
      });
      const caseId = Object.keys(ctx.runtime.state.agreements?.cases ?? {}).at(-1);
      if (caseId === undefined) throw new Error('filed court case missing in world state');
      await ctx.mustOk(defendant!, 'court_case', {
        action: 'answer',
        case_id: caseId,
        text: '我愿意赔',
      });
      const owner = ctx.balanceOf(plaintiff!);
      await ctx.mustOk(judge!, 'court_case', {
        action: 'rule',
        case_id: caseId,
        text: '双方都认，判赔 50 元',
        remedies: [{ kind: 'transfer', amount_yuan: 50 }],
      });
      // What was won, and the 20 yuan filing fee the winner had advanced.
      if (ctx.balanceOf(plaintiff!) !== owner + 7000)
        throw new Error('the ruling did not move the money');
      for (const id of [plaintiff!, defendant!])
        if (!JSON.stringify(ctx.runtime.context(id)).includes(`案子 ${caseId} 判了：判付 50 元`))
          throw new Error(`${id} does not find the ruling in their life`);
      for (const id of [plaintiff!, defendant!]) {
        const told = ctx
          .brief(id)
          .split('\n')
          .filter((line) => /判/u.test(line))
          .join('；');
        if (!told.includes(`案子 ${caseId} 判了`) || !told.includes('判决的赔付'))
          throw new Error(`${id} is not told of the ruling: ${told}`);
      }
      await ctx.mustOk(plaintiff!, 'post_public', {
        action: 'review',
        record_id: caseId,
        text: '判得公道。',
      });
      ctx.assertNoMoneyFromOutside(before, 'governance-and-court');
    },
  },
  {
    id: 'social-insurance-wages-and-care',
    domain: 'employment-business',
    description:
      'Long-term shop wage splits personal and employer social insurance into the separate fund with moneySupply unchanged; uninsured pays full clinic fee with no social payout, insured gets reimbursed',
    town: (manifest) => {
      const ids = Object.keys(manifest.initialWorld.agents).sort();
      const docId = ids.at(-1)!;
      return {
        ...manifest,
        initialWorld: {
          ...manifest.initialWorld,
          agents: {
            ...manifest.initialWorld.agents,
            [docId]: { ...manifest.initialWorld.agents[docId]!, job: '医生' },
          },
        },
      };
    },
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need: (ok: unknown, why: string) => asserts ok = (ok, why) => {
        if (!ok) throw new Error(why);
      };
      const doctorStaffId = Object.values(world().agents).find(
        (a) => a.job === '医生' || a.job === '护士',
      )?.agentId;
      need(doctorStaffId !== undefined, 'no doctor or nurse on books for the clinic');
      const ids = ctx.wakeableIds.filter((id) => id !== String(doctorStaffId));
      const founder = ids[0]!;
      const worker = ids[1]!;
      const bystander = ids.find(
        (id) =>
          id !== founder &&
          id !== worker &&
          Object.values(world().enterprises).every(
            (f) => !f.employeeAgentIds.map(String).includes(id),
          ),
      )!;
      need(bystander !== undefined, 'no non-employed resident for negative case');
      need(!isSocialInsuranceInsured(world(), bystander), 'bystander unexpectedly insured');

      const shop = vacantShopfronts(world(), runtime.townDefinition.w1!.land.shopfronts!)[0]!;
      await ctx.fundFromRichest(founder, 2_500);
      if (world().agents[founder]?.job !== null && world().agents[founder]?.job !== undefined)
        await ctx.mustOk(founder, 'job_employment', { action: 'leave' });
      await ctx.goToAndArrive(founder, shop.placeId);
      await ctx.mustOk(founder, 'manage_enterprise', {
        action: 'found',
        firm_name: '社保验证铺',
        amount_yuan: 1_500,
        place_id: shop.placeId,
        industry_tag: 'retail',
      });
      const firmId = Object.values(world().enterprises).find(
        (one) => one.ownerAgentId === founder && one.name === '社保验证铺',
      )!.enterpriseId;
      await ctx.mustOk(founder, 'job_employment', {
        action: 'post_job',
        firm_id: firmId,
        open_slots: 1,
        daily_wage_yuan: 120,
      });
      if (world().agents[worker]?.job !== null && world().agents[worker]?.job !== undefined)
        await ctx.mustOk(worker, 'job_employment', { action: 'leave' });
      await ctx.mustOk(worker, 'job_employment', { action: 'apply', firm_id: firmId });
      need(
        world().enterprises[firmId]!.employeeAgentIds.map(String).includes(worker),
        'worker not on shop roster',
      );

      const gov = await ctx.mustOk(founder, 'query_table', { topic: 'gov' });
      need(
        /^social_ins\.employee_rate\t/mu.test(gov.content) &&
          /^social_ins\.employer_rate\t/mu.test(gov.content),
        `social insurance parameters missing from gov table: ${gov.content.slice(0, 2000)}`,
      );
      need(isSocialInsuranceInsured(world(), worker), 'shop employee should be insured');

      await ctx.goToAndArrive(worker, shop.placeId);
      const beforeFund = readSocialInsuranceState(world()).balanceCents;
      const beforePersonal =
        readSocialInsuranceState(world()).personalContributedCents[worker] ?? 0;
      const commitsBeforeWage = runtime.journal.commits.length;
      await ctx.mustOk(worker, 'work_shift', { action: 'start', firm_id: firmId, hours: 4 });
      ctx.advance(HOUR_MS);
      await ctx.mustOk(worker, 'work_shift', { action: 'stop' });

      const newEvents = runtime.journal.commits
        .slice(commitsBeforeWage)
        .flatMap((commit) => commit.worldEvents ?? []);
      const laborTxs = newEvents.flatMap((event) =>
        event.type === 'ResidentLaborCommitted' || event.type === 'ResidentTimeSettled'
          ? event.payload.transactions.filter((tx) =>
              [
                'resident-earned-labor-payment',
                'social-insurance-contribution',
                'social-insurance-employer-contribution',
              ].includes(tx.reason),
            )
          : [],
      );
      const sumAccount = (accountId: string, reason?: string) =>
        laborTxs
          .filter((tx) => reason === undefined || tx.reason === reason)
          .flatMap((tx) => tx.entries)
          .filter((entry) => entry.account.accountId === accountId)
          .reduce((sum, entry) => sum + entry.amount, 0);
      const sumEmpSocial = sumAccount(SOCIAL_INSURANCE_ACCOUNT_ID, 'social-insurance-contribution');
      const sumErSocial = sumAccount(
        SOCIAL_INSURANCE_ACCOUNT_ID,
        'social-insurance-employer-contribution',
      );
      need(sumEmpSocial > 0 && sumErSocial > 0, 'missing personal or employer contribution');
      const fundDelta = readSocialInsuranceState(world()).balanceCents - beforeFund;
      need(
        fundDelta === sumEmpSocial + sumErSocial &&
          fundDelta === sumAccount(SOCIAL_INSURANCE_ACCOUNT_ID),
        `social fund delta ${fundDelta} != personal ${sumEmpSocial} + employer ${sumErSocial} or ledger ${sumAccount(SOCIAL_INSURANCE_ACCOUNT_ID)}`,
      );
      need(
        (readSocialInsuranceState(world()).personalContributedCents[worker] ?? 0) -
          beforePersonal ===
          sumEmpSocial,
        'personal contribution total not recorded for worker',
      );
      const grossWagePaid = -sumAccount(`enterprise:${firmId}`, 'resident-earned-labor-payment');
      const rates = socialInsuranceTermsOf(runtime.townDefinition, world())!;
      need(
        Math.abs(sumEmpSocial - grossWagePaid * rates.employeeRate) <= 1 &&
          Math.abs(sumErSocial - grossWagePaid * rates.employerRate) <= 1,
        `early stop used the day rate instead of paid wages: ${grossWagePaid} gross, ${sumEmpSocial} employee, ${sumErSocial} employer`,
      );
      const treasuryIn = laborTxs
        .flatMap((tx) => tx.entries)
        .filter((entry) => entry.account.accountId === 'treasury:public-treasury')
        .reduce((sum, entry) => sum + entry.amount, 0);
      const workerNet = sumAccount(`agent:${worker}`);
      need(
        workerNet + treasuryIn + sumEmpSocial === grossWagePaid && grossWagePaid > 0,
        `wage split does not conserve: net ${workerNet} + tax ${treasuryIn} + social ${sumEmpSocial} != gross ${grossWagePaid}`,
      );
      need(
        laborTxs.every((tx) => tx.entries.every((entry) => entry.account.sector !== 'external')),
        'wage or social payment crossed the town boundary',
      );

      // Medical: uninsured bystander pays full clinic fee with zero reimbursement; insured worker
      // is reimbursed by social insurance and both ledger/brief say so.
      const clinicLoc = Object.values(world().locations).find((loc) => loc.kind === 'healthcare');
      need(clinicLoc !== undefined, 'town has no clinic location');
      const clinicPlaceId = clinicLoc!.locationId;

      await ctx.goToAndArrive(bystander, clinicPlaceId);
      const byBefore = ctx.balanceOf(bystander);
      const commitsBeforeBy = runtime.journal.commits.length;
      await ctx.mustOk(bystander, 'health_or_study', { action: 'doctor', hours: 1 });
      const byAfter = ctx.balanceOf(bystander);
      const byEvents = runtime.journal.commits
        .slice(commitsBeforeBy)
        .flatMap((commit) => commit.worldEvents ?? []);
      need(
        !byEvents.some(
          (event) =>
            event.type === 'SocialInsuranceBenefitPaid' && event.payload.residentId === bystander,
        ),
        'uninsured bystander received social medical benefit',
      );
      const byLedgerDelta = byEvents
        .flatMap((event) =>
          'transaction' in event.payload && event.payload.transaction
            ? [event.payload.transaction]
            : [],
        )
        .flatMap((tx) => tx.entries)
        .filter((entry) => entry.account.accountId === `agent:${bystander}`)
        .reduce((sum, entry) => sum + entry.amount, 0);
      need(byAfter - byBefore === byLedgerDelta && byAfter < byBefore, 'bystander paid full fee');

      ctx.advance(2 * HOUR_MS);
      await ctx.goToAndArrive(worker, clinicPlaceId);
      await ctx.mustOk(founder, 'propose_agreement', {
        template: 'policy',
        quantity: 1,
        amount_yuan: 1,
        payout_yuan: 100,
        deposit_yuan: 100,
        cover_for: 'illness',
        due_time: '3 天后',
        text: '门诊实付',
      });
      const cover = Object.values(runtime.state.agreements!.certificates!.series).at(-1)!;
      await ctx.mustOk(worker, 'market_buy', { item_or_offer_id: cover.id, quantity: 1 });
      ctx.advance(HOUR_MS);
      const wBefore = ctx.balanceOf(worker);
      const commitsBeforeW = runtime.journal.commits.length;
      await ctx.mustOk(worker, 'health_or_study', { action: 'doctor', hours: 1 });
      const wAfter = ctx.balanceOf(worker);
      const wEvents = runtime.journal.commits
        .slice(commitsBeforeW)
        .flatMap((commit) => commit.worldEvents ?? []);
      const medEvents = wEvents.filter(
        (event) => event.type === 'SocialInsuranceBenefitPaid' && event.payload.kind === 'medical',
      );
      need(medEvents.length === 1, `expected one medical benefit, got ${medEvents.length}`);
      const med = medEvents[0]!;
      need(med.type === 'SocialInsuranceBenefitPaid', 'wrong medical event');
      if (med.type !== 'SocialInsuranceBenefitPaid') return;
      need(
        med.payload.benefitCents > 0 && med.payload.amount > 0,
        'medical reimbursement not paid',
      );
      const wLedgerDelta = wEvents
        .flatMap((event) => {
          const txsHere: unknown[] = [];
          if ('transaction' in event.payload && event.payload.transaction)
            txsHere.push(event.payload.transaction);
          if ('topUpTransaction' in event.payload && event.payload.topUpTransaction)
            txsHere.push(event.payload.topUpTransaction);
          return txsHere;
        })
        .flatMap(
          (tx) => (tx as { entries: { account: { accountId: string }; amount: number }[] }).entries,
        )
        .filter((entry) => entry.account.accountId === `agent:${worker}`)
        .reduce((sum, entry) => sum + entry.amount, 0);
      need(wAfter - wBefore === wLedgerDelta, 'worker clinic balance delta != fee + reimbursement');
      ctx.advance(2 * HOUR_MS);
      const fee = wEvents.find((e) => e.type === 'ClinicFeeCharged')!;
      const policy = Object.values(runtime.state.agreements!.obligations).find(
        (o) => o.source.kind === 'certificate' && o.source.id === cover.id,
      );
      need(
        fee.type === 'ClinicFeeCharged' &&
          policy?.status === 'fulfilled' &&
          policy.content.kind === 'money' &&
          policy.content.amountCents + med.payload.benefitCents === fee.payload.amount,
        'clinic reimbursement overpaid or short',
      );
      const workerBrief = ctx.brief(worker);
      need(
        workerBrief.includes('社保医疗报销'),
        `insured worker not told of medical reimbursement: ${workerBrief}`,
      );
      need(
        !((readSocialInsuranceState(world()).personalContributedCents[bystander] ?? 0) > 0),
        'unemployed bystander was forced to contribute',
      );
    },
  },
  {
    id: 'social-insurance-injury-and-pension',
    domain: 'employment-business',
    description:
      'Mayor decrees pension benefit by public decision; covered work injury pays injury and incapacity grants from social fund; retired gets domestic pension while younger non-retired gets none',
    town: (manifest) => {
      const def = manifest.townDefinition!;
      const hazard = def.w2b!.hazard!;
      const workInjury = {
        ...hazard.workInjury,
        baseRatePpm: 1_000_000,
        minRatePpm: 1_000_000,
        maxRatePpm: 1_000_000,
        severity: [
          { band: 'severe' as const, weightPpm: 999_996 },
          { band: 'catastrophic' as const, weightPpm: 4 },
        ],
      };
      const townDefinition = {
        ...def,
        w2b: { ...def.w2b!, hazard: { ...hazard, workInjury } },
      };
      return {
        ...manifest,
        townDefinition,
        provenance: {
          ...manifest.provenance,
          townDefinition: townDefinitionReference(townDefinition),
        },
      };
    },
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need: (ok: unknown, why: string) => asserts ok = (ok, why) => {
        if (!ok) throw new Error(why);
      };
      need(runtime.state.lifeCourse !== undefined, 'life course must be enabled for pension');
      const lcState = runtime.state.lifeCourse!;
      const approxAge = (id: string) => {
        const st = lcState.residents[id]!;
        return st.measuredAgeDays ?? (world().clock.now - st.bornAtMs) / DAY_MS;
      };
      const ids = ctx.wakeableIds;
      const elderId = [...ids].sort((a, b) => approxAge(b) - approxAge(a))[0]!;
      const mayor = world().publicGovernance!.authority.offices!.seats.mayor?.holder?.residentId;
      need(mayor !== undefined, 'no mayor in office');
      const worker = ids.find(
        (id) => id !== elderId && id !== mayor && approxAge(id) < approxAge(elderId) - 365,
      );
      need(worker !== undefined, 'no younger worker candidate');
      const workerId = worker!;

      // Public decision changes pension benefit: non-office resident refused, mayor sets 200 yuan.
      const refused = await ctx.call(workerId, 'civic_governance', {
        action: 'decree',
        policy_key: 'social_ins.pension_monthly',
        policy_value: '200',
      });
      need(!refused.ok, 'non-office resident decreed pension benefit');
      await ctx.mustOk(mayor!, 'civic_governance', {
        action: 'decree',
        policy_key: 'social_ins.pension_monthly',
        policy_value: '200',
        text: '提高养老待遇',
      });
      for (let hours = 0; hours < 48; hours += 2) {
        if (socialInsuranceTermsOf(runtime.townDefinition, world())?.pensionMonthlyCents === 20_000)
          break;
        ctx.advance(2 * HOUR_MS);
      }
      need(
        socialInsuranceTermsOf(runtime.townDefinition, world())?.pensionMonthlyCents === 20_000,
        'pension benefit decree not in force',
      );
      need(
        runtime.state.lifeCourse!.retirements[elderId] !== undefined ||
          (() => {
            ctx.advance(6 * HOUR_MS);
            return runtime.state.lifeCourse!.retirements[elderId] !== undefined;
          })(),
        'elder past default retirement age did not retire',
      );

      // Pension paid by domestic transfer from social insurance account (no external mint).
      const pensionEvents = () =>
        runtime.journal.commits
          .flatMap((commit) => commit.worldEvents ?? [])
          .filter(
            (event) =>
              event.type === 'SocialInsuranceBenefitPaid' &&
              event.payload.kind === 'pension' &&
              event.payload.residentId === elderId,
          );
      ctx.advance(HOUR_MS);
      const elderPensions = pensionEvents();
      need(elderPensions.length > 0, 'no pension benefit posted for retiree');
      for (const ev of elderPensions) {
        if (ev.type !== 'SocialInsuranceBenefitPaid') continue;
        const tx = ev.payload.transaction;
        if (ev.payload.amount > 0) {
          need(
            tx !== undefined &&
              tx.entries.some(
                (entry) =>
                  entry.account.accountId === SOCIAL_INSURANCE_ACCOUNT_ID && entry.amount < 0,
              ) &&
              tx.entries.every((entry) => entry.account.sector !== 'external'),
            'pension must come from social-insurance domestic account, not external mint',
          );
        }
      }
      const elderBrief = ctx.brief(elderId);
      need(elderBrief.includes('养老金'), `retiree is not told of pension: ${elderBrief}`);
      need(
        runtime.state.lifeCourse!.retirements[workerId] === undefined &&
          !runtime.journal.commits
            .flatMap((commit) => commit.worldEvents ?? [])
            .some(
              (event) =>
                event.type === 'SocialInsuranceBenefitPaid' &&
                event.payload.kind === 'pension' &&
                event.payload.residentId === workerId,
            ),
        'younger non-retired worker must not draw pension',
      );

      // Firm work and hazard: covered worker injured on the job receives work-injury and disability benefits.
      const shop = vacantShopfronts(world(), runtime.townDefinition.w1!.land.shopfronts!)[0]!;
      const founder = ids.find((id) => id !== workerId && id !== elderId && id !== mayor)!;
      await ctx.fundFromRichest(founder, 2_500);
      if (world().agents[founder]?.job !== null && world().agents[founder]?.job !== undefined)
        await ctx.mustOk(founder, 'job_employment', { action: 'leave' });
      await ctx.goToAndArrive(founder, shop.placeId);
      await ctx.mustOk(founder, 'manage_enterprise', {
        action: 'found',
        firm_name: '工伤验证铺',
        amount_yuan: 1_500,
        place_id: shop.placeId,
        industry_tag: 'retail',
      });
      const firmId = Object.values(world().enterprises).find(
        (one) => one.ownerAgentId === founder && one.name === '工伤验证铺',
      )!.enterpriseId;
      await ctx.mustOk(founder, 'job_employment', {
        action: 'post_job',
        firm_id: firmId,
        open_slots: 1,
        daily_wage_yuan: 120,
      });
      if (world().agents[workerId]?.job !== null && world().agents[workerId]?.job !== undefined)
        await ctx.mustOk(workerId, 'job_employment', { action: 'leave' });
      await ctx.mustOk(workerId, 'job_employment', { action: 'apply', firm_id: firmId });
      await ctx.goToAndArrive(workerId, shop.placeId);
      await ctx.mustOk(founder, 'propose_agreement', {
        template: 'policy',
        quantity: 1,
        amount_yuan: 1,
        payout_yuan: 100,
        deposit_yuan: 100,
        cover_for: 'injury',
        due_time: '3 天后',
        text: '工伤缺口',
      });
      const cover = Object.values(runtime.state.agreements!.certificates!.series).at(-1)!;
      await ctx.mustOk(workerId, 'market_buy', { item_or_offer_id: cover.id, quantity: 1 });
      await ctx.mustOk(workerId, 'work_shift', { action: 'start', firm_id: firmId, hours: 4 });
      ctx.advance(HOUR_MS);
      await ctx.mustOk(workerId, 'work_shift', { action: 'stop' });

      const nextMidnight = (Math.floor(world().clock.now / DAY_MS) + 1) * DAY_MS;
      ctx.advance(nextMidnight + HOUR_MS - world().clock.now);

      const siBenefits = runtime.journal.commits
        .flatMap((commit) => commit.worldEvents ?? [])
        .filter(
          (event) =>
            event.type === 'SocialInsuranceBenefitPaid' && event.payload.residentId === workerId,
        );
      const injuryBenefits = siBenefits.filter(
        (event) =>
          event.type === 'SocialInsuranceBenefitPaid' && event.payload.kind === 'work-injury',
      );
      const disabilityBenefits = siBenefits.filter(
        (event) =>
          event.type === 'SocialInsuranceBenefitPaid' && event.payload.kind === 'disability',
      );
      need(
        !Object.values(runtime.state.agreements!.obligations).some(
          (o) => o.source.kind === 'certificate' && o.source.id === cover.id,
        ),
        'injury paid twice',
      );
      need(injuryBenefits.length > 0, 'covered work injury got no work-injury benefit');
      need(disabilityBenefits.length > 0, 'severe work injury got no incapacity grant');
      const terms = socialInsuranceTermsOf(runtime.townDefinition, world())!;
      need(
        disabilityBenefits.every(
          (event) =>
            event.type === 'SocialInsuranceBenefitPaid' &&
            event.payload.benefitCents === terms.disabilityGrantCents,
        ),
        'disability grant amount differs from definition terms',
      );
      const workerBrief = ctx.brief(workerId);
      need(
        workerBrief.includes('工伤') && workerBrief.includes('丧失劳动能力'),
        `worker not told of injury and incapacity benefits: ${workerBrief}`,
      );
    },
  },
  {
    id: 'house-loan-unpaid',
    domain: 'governance-court',
    description:
      "Two borrow on their houses and stop paying: told each time, then sued; one pays up and keeps the house, the court sells the other's and what it brings beyond the debt is theirs",
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const titles = () => Object.values(propertyRegistryOf(world()).records);
      const loansOf = (id: string) =>
        Object.values(world().bank!.loans).filter((loan) => loan.borrowerAgentId === id);
      const suitOf = (id: string) =>
        Object.values(runtime.state.agreements!.cases).find((c) => c.respondentId === id);
      const judgeNow = () =>
        world().publicGovernance!.authority.offices!.seats.judge!.holder!.residentId;
      const { enterprises, agents } = world();
      const employed = new Set(Object.values(enterprises).flatMap((one) => one.employeeAgentIds));
      const isPaid = (id: string) => agents[id]?.job != null || employed.has(id as never);
      const owners = [...new Set(titles().map((one) => one.holderId))].filter(
        (id) => id !== judgeNow() && ctx.wakeableIds.includes(id),
      );
      // Nobody pays these two while the instalments fall due.
      owners.sort((a, b) => Number(isPaid(a)) - Number(isPaid(b)));
      const [keeps, loses] = owners as [string, string];
      const friend = ctx.wakeableIds.find((id) => id !== judgeNow() && !owners.includes(id))!;
      const houseOf = (id: string) => titles().find((one) => one.holderId === id)!;
      const pledged = [keeps, loses].map((id) => houseOf(id).propertyId);
      const meals = Object.values(world().residentCommerce!.offers)
        .filter((o) => o.active && o.placeId !== undefined)
        .filter((o) => ['大米', '挂面', '面粉'].includes(o.commodity))
        .sort((a, b) => (b.shelf ?? b.maxQuantity) - (a.shelf ?? a.maxQuantity))[0]!;
      for (const id of [keeps, loses]) await ctx.goToAndArrive(id, meals.placeId!);
      for (const id of [keeps, loses])
        await ctx.mustOk(id, 'market_buy', { item_or_offer_id: meals.id, quantity: 6 });
      for (const id of [keeps, loses])
        await ctx.goToAndArrive(id, world().agents[id]!.residenceLocationId!);
      for (const [index, id] of [keeps, loses].entries()) {
        const lend = 30_000;
        const borrowed = await ctx.call(id, 'bank_account', {
          action: 'borrow',
          amount_yuan: lend,
          collateral_id: pledged[index],
        });
        if (!borrowed.ok) throw new Error(`no loan on the house: ${borrowed.content}`);
        const again = await ctx.call(id, 'bank_account', {
          action: 'borrow',
          amount_yuan: lend,
          collateral_id: pledged[index],
        });
        if (again.ok) throw new Error('one house was pledged twice');
      }
      /** They eat and sleep, and whatever money they come by goes to the friend. */
      const pennilessDay = async () => {
        for (const id of [keeps, loses]) {
          await ctx.call(id, 'eat_or_use', { item: meals.commodity, quantity: 1 });
          const spare = Math.floor(ctx.balanceOf(id)) / 100;
          if (spare > 0)
            await ctx.mustOk(id, 'transfer_pay', {
              to_account: friend,
              amount_yuan: spare,
              purpose: 'gift',
              for_id: 'none',
            });
          await ctx.call(id, 'sleep_or_rest', { action: 'sleep', hours: 8 });
        }
        ctx.advance(24 * HOUR_MS);
      };
      const told = () =>
        [keeps, loses].map((id) => {
          const { pending = [], delivered = [] } = runtime.state.residents[id]?.attention ?? {};
          return (
            pending.some((one) => one.type === 'mortgage-short') ||
            delivered.some((one) => one.startsWith('mortgage-short:'))
          );
        });
      await pennilessDay();
      if (!told().every(Boolean)) throw new Error('nobody was told that an instalment fell short');
      if (suitOf(loses) !== undefined) throw new Error('sued over the first missed instalment');
      for (let day = 0; day < 5 && suitOf(loses) === undefined; day += 1) await pennilessDay();
      const missed = loansOf(loses)[0]!.missedPayments;
      const suit = suitOf(loses);
      if (suit?.status !== 'open' || missed < 4)
        throw new Error(`no suit after ${missed} missed instalments`);

      await ctx.mustOk(friend, 'transfer_pay', {
        to_account: keeps,
        amount_yuan: 30_100,
        purpose: 'gift',
        for_id: 'none',
      });
      await ctx.mustOk(keeps, 'bank_account', { action: 'repay', amount_yuan: 30_100 });
      ctx.advance(HOUR_MS);
      if (suitOf(keeps)?.status !== 'withdrawn' || houseOf(keeps).liens.length > 0)
        throw new Error('who paid up is still sued, or their house still pledged');

      const judge = judgeNow();
      const table = (await ctx.mustOk(judge, 'query_table', { topic: 'gov' })).content;
      if (!table.includes(suit.id)) throw new Error('the judge does not see the case');
      // They say nothing to it: once their time to answer is over, it is ruled without them.
      ctx.advance(Math.max(0, suit.answerBy - world().clock.now) + 60_000);
      const money = await ctx.call(judge, 'court_case', {
        action: 'rule',
        case_id: suit.id,
        text: '还钱',
        remedies: [{ kind: 'transfer', amount_yuan: 2_000 }],
      });
      if (money.ok) throw new Error('a sum was ordered beside the loan: owed twice');
      const before = ctx.totalDomesticMoneyCents();
      const ruled = await ctx.mustOk(judge, 'court_case', {
        action: 'rule',
        case_id: suit.id,
        text: '四期没还，房子收来还贷',
        remedies: [{ kind: 'foreclose' }],
      });
      ctx.assertNoMoneyFromOutside(before, 'house-loan-unpaid');
      if (!ruled.content.includes('由法院挂牌卖'))
        throw new Error(`the judge is not told what becomes of the house: ${ruled.content}`);
      const purse = world().treasury!;
      const listed = (await ctx.mustOk(friend, 'query_table', { topic: 'property' })).content;
      if (!listed.includes('sold_by_court') || !listed.includes(pledged[1]!))
        throw new Error(
          `the property table does not say how to buy the house: ${listed.slice(-1500)}`,
        );
      const had = ctx.balanceOf(loses);
      const debt = Math.ceil(loansOf(loses)[0]!.principal);
      const bought = await ctx.call(friend, 'market_buy', { item_or_offer_id: pledged[1] });
      // Who has not the money for it leaves it to somebody from outside.
      if (!bought.ok) {
        if (!bought.content.includes('元')) throw new Error(`no price told: ${bought.content}`);
        for (
          let day = 0;
          day < 6 && propertyRegistryOf(world()).records[pledged[1]!]!.holderId === loses;
          day += 1
        )
          ctx.advance(24 * HOUR_MS);
      }
      const house = propertyRegistryOf(world()).records[pledged[1]!]!;
      if (house.holderId === loses || house.liens.length > 0)
        throw new Error('the house was not sold');
      if (loansOf(loses).some((loan) => loan.principal + loan.accruedInterest > 0))
        throw new Error('the house is gone and the loan still stands');
      if (
        Object.values(runtime.state.agreements!.obligations).some(
          (o) => o.source.id === suit.id && o.debtorId === 'public',
        )
      )
        throw new Error('the town owes for a house that was sold');
      const price = propertyRegistryOf(world()).lastPrice[pledged[1]!]!.price;
      if (bought.ok && Math.abs(world().treasury! - purse) > 5_000)
        throw new Error('the treasury paid for a house the court sold');
      if (price > debt && !(ctx.balanceOf(loses) > had))
        throw new Error('what the house brought beyond the debt did not reach its owner');
    },
  },
  {
    id: 'firm-bank-loan',
    domain: 'household-property-bank',
    description:
      'A firm borrows at the town bank within and above its solo limit, pledges stock, gets its priced rate, repays, then defaults: collateral and a co-signed guarantor answer while an unguaranteed partner does not',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const book = () => runtime.state.agreements!;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const pool = buildersIn(runtime.manifest);
      const [a, b, c] = [pool[0]!, pool[1]!, pool[2]!];
      const friend = pool[3] ?? ctx.adult(8);
      for (const id of [a, b]) await ctx.fundFromRichest(id, 7_000);
      for (const id of [a, b, c]) await ctx.goToAndArrive(id, 'county-gate');
      await ctx.mustOk(a, 'talk', {
        text: '一起合伙开店，先换联系方式',
        to_person: b,
        swap_contacts: true,
      });
      await ctx.mustOk(a, 'talk', {
        text: '请以后帮我担保，先换联系方式',
        to_person: c,
        swap_contacts: true,
      });

      const bankCashLendable = () => {
        const bank = world().bank!;
        const deposits = Object.values(bank.deposits).reduce((s, x) => s + x, 0);
        const ratio = world().publicBank?.terms.reserveRatio ?? 0.2;
        return Math.max(0, Math.floor(bank.balance - deposits * ratio));
      };
      need(bankCashLendable() > 2_000_000, 'town bank has too little lendable cash for the test');

      // Found a firm of two with a 500-yuan solo limit; the second partner signs once to found it.
      await ctx.mustOk(a, 'manage_enterprise', {
        action: 'found',
        firm_name: '扩建借贷铺',
        industry_tag: 'retail',
        amount_yuan: 3_500,
        partners: [{ person: b, amount_yuan: 2_500, share_percent: 40 }],
      });
      const openOfferBy = (
        from: string,
        pred: (l: { kind: string; operation?: string; payload?: unknown }) => boolean,
      ) =>
        book()
          .openAgreements.map((id) => book().agreements[id]!)
          .filter((one) => one.proposerId === from && one.legs.some((leg) => pred(leg as never)))
          .at(-1);
      const foundOffer = openOfferBy(a, (l) => l.kind === 'act')!;
      need(foundOffer !== undefined, 'founding offer missing');
      await ctx.mustOk(b, 'respond_agreement', {
        ref_id: foundOffer.id,
        answer: 'accept',
      });
      const firmId = Object.values(world().enterprises).find(
        (e) => e.name === '扩建借贷铺',
      )!.enterpriseId;
      const firm = () => world().enterprises[firmId]!;
      const firmParty = enterprisePartyId(firmId);
      const firmLoans = () =>
        Object.values(world().bank!.loans)
          .filter((l) => l.borrowerAgentId === firmParty)
          .sort((x, y) => x.issuedAt - y.issuedAt || x.loanId.localeCompare(y.loanId));

      // Non-manager cannot borrow for the firm.
      const byNonManager = await ctx.call(b, 'bank_account', {
        action: 'borrow',
        firm_id: firmId,
        amount_yuan: 100,
      });
      need(!byNonManager.ok, 'a non-manager borrowed for the firm');

      // Buy stock from the port into the firm's own warehouse (firm cash pays) to pledge as collateral.
      const portGoods = runtime.manifest.townDefinition!.w1!.port!.goods;
      const materials = new Set(['水泥', '砂石', '砖', '钢材', '板材', '五金件']);
      const portGood = portGoods
        .filter(
          (g) => materials.has(g.commodity) && g.path.referencePrice > 0 && g.dailyImportDepth >= 1,
        )
        .sort((x, y) => x.path.referencePrice - y.path.referencePrice)[0]!;
      need(portGood !== undefined, 'no material good at port for collateral stock');
      const unitCents = portGood.path.referencePrice * (1 + (portGood.importMarkup ?? 0));
      const budgetCents = Math.min(Math.floor(firm().balance * 0.5), 350_000);
      const unitsToBuy = Math.max(
        1,
        Math.min(portGood.dailyImportDepth, Math.floor(budgetCents / unitCents)),
      );
      await ctx.fromPort(a, { [portGood.commodity]: unitsToBuy }, firmId);
      const stockCommodity = portGood.commodity;
      need(
        (firm().inventory[stockCommodity] ?? 0) > 0,
        `stock did not reach firm warehouse: ${JSON.stringify(firm().inventory)}`,
      );

      // Now partners set the 500-yuan solo limit together.
      await ctx.mustOk(a, 'manage_enterprise', {
        action: 'partners',
        firm_id: firmId,
        solo_limit_yuan: 500,
      });
      const soloLimitOffer = book()
        .openAgreements.map((id) => book().agreements[id]!)
        .filter((one) => one.proposerId === a && one.counterpartyIds.includes(b))
        .at(-1)!;
      await ctx.mustOk(b, 'respond_agreement', { ref_id: soloLimitOffer.id, answer: 'accept' });
      need(firm().soloLimit === 50_000, `solo limit not set to 500 yuan: ${firm().soloLimit}`);

      // Quote before borrowing: collateral lowers the rate on public terms, and quote rate is the loan rate.
      const qUnsecured = await ctx.mustOk(a, 'bank_account', {
        action: 'quote',
        firm_id: firmId,
        amount_yuan: 100,
      });
      const qSecured = await ctx.mustOk(a, 'bank_account', {
        action: 'quote',
        firm_id: firmId,
        amount_yuan: 1_000,
        collateral_id: stockCommodity,
      });
      const dataOf = (r: { raw: unknown }) =>
        ((r.raw as { data?: Record<string, unknown> })?.data ?? {}) as Record<string, number>;
      const unsecuredRate = Number(dataOf(qUnsecured).daily_interest_rate);
      const securedRate = Number(dataOf(qSecured).daily_interest_rate);
      need(
        unsecuredRate > securedRate,
        `unsecured rate ${unsecuredRate} not above secured ${securedRate}`,
      );

      // Above the unsecured cap fails by its own rule.
      const aboveCap = await ctx.call(a, 'bank_account', {
        action: 'borrow',
        firm_id: firmId,
        amount_yuan: 90_000,
      });
      need(
        !aboveCap.ok && aboveCap.content.includes('上限'),
        `above-cap loan not refused by cap: ${aboveCap.content}`,
      );

      // Small unsecured loan within solo limit: no partner needed, money enters firm account only.
      const aCashBefore = ctx.balanceOf(a);
      const firmCashBefore = firm().balance;
      await ctx.mustOk(a, 'bank_account', {
        action: 'borrow',
        firm_id: firmId,
        amount_yuan: 100,
      });
      const soloLoans = firmLoans();
      need(soloLoans.length === 1, `solo loan not issued directly: ${soloLoans.length}`);
      const smallLoan = soloLoans[0]!;
      need(
        firm().balance === firmCashBefore + smallLoan.principal && ctx.balanceOf(a) === aCashBefore,
        'loan proceeds did not land only in the firm account',
      );
      // Closing with an unpaid bank loan is refused (no escape by closing).
      const closeTry = await ctx.call(a, 'manage_enterprise', {
        action: 'close',
        firm_id: firmId,
      });
      need(
        !closeTry.ok && closeTry.content.includes('银行'),
        `close dodged a bank loan: ${closeTry.content}`,
      );

      // Partial repayment comes out of firm cash.
      const firmBeforeRepay = firm().balance;
      await ctx.mustOk(a, 'bank_account', {
        action: 'repay',
        firm_id: firmId,
        loan_id: smallLoan.loanId,
        amount_yuan: 50,
      });
      need(
        firm().balance < firmBeforeRepay && firm().balance >= firmBeforeRepay - 50_00,
        'firm repay did not debit firm cash',
      );

      // Secured loan above solo limit: partner and guarantor must both sign; nothing moves before.
      const bigQuote = await ctx.mustOk(a, 'bank_account', {
        action: 'quote',
        firm_id: firmId,
        amount_yuan: 1_000,
        collateral_id: stockCommodity,
      });
      const collateralValueYuan = Number(dataOf(bigQuote).collateral_value_yuan);
      const bigYuan = Math.min(
        Math.floor(collateralValueYuan * 0.55),
        Math.floor(bankCashLendable() / 100 / 3),
      );
      need(
        bigYuan > 500,
        `secured amount ${bigYuan} not above solo limit with collateral ${collateralValueYuan}`,
      );
      const bigQuoteExact = await ctx.mustOk(a, 'bank_account', {
        action: 'quote',
        firm_id: firmId,
        amount_yuan: bigYuan,
        collateral_id: stockCommodity,
      });
      const exactSecuredRate = Number(dataOf(bigQuoteExact).daily_interest_rate);
      const firmBeforeBig = firm().balance;
      await ctx.mustOk(a, 'bank_account', {
        action: 'borrow',
        firm_id: firmId,
        amount_yuan: bigYuan,
        collateral_id: stockCommodity,
        guarantor_id: c,
        purpose: '扩大经营',
      });
      need(firmLoans().length === 1, 'over-limit loan was issued on one signature');
      const loanOffer = openOfferBy(a, (l) => l.kind === 'act')!;
      need(
        loanOffer !== undefined &&
          loanOffer.counterpartyIds.includes(b) &&
          loanOffer.counterpartyIds.includes(c),
        `partner or guarantor missing from signers: ${JSON.stringify(loanOffer?.counterpartyIds)}`,
      );
      await ctx.mustOk(b, 'respond_agreement', { ref_id: loanOffer.id, answer: 'accept' });
      need(firmLoans().length === 1, 'loan issued before guarantor signed');
      await ctx.mustOk(c, 'respond_agreement', { ref_id: loanOffer.id, answer: 'accept' });
      const bigLoan = firmLoans().find((l) => l.loanId !== smallLoan.loanId)!;
      need(
        bigLoan !== undefined &&
          bigLoan.collateral?.kind === 'goods' &&
          bigLoan.guarantorId === c &&
          Math.abs(bigLoan.dailyInterestRate - exactSecuredRate) < 1e-12 &&
          firm().balance > firmBeforeBig,
        `secured loan terms wrong after signatures: ${JSON.stringify(bigLoan)}`,
      );

      need((firm().inventory[stockCommodity] ?? 0) === 0, 'pledged stock was left for sale');
      // Drain the firm's own cash out (each chunk within solo limit) so installments cannot be paid.
      for (let i = 0; i < 80 && firm().balance >= 1; i += 1) {
        const chunkYuan = Math.min(500, firm().balance / 100);
        const moved = await ctx.call(a, 'transfer_pay', {
          as_enterprise_id: firmId,
          to_account: friend,
          amount_yuan: Number(chunkYuan.toFixed(2)),
          purpose: 'other',
          for_id: 'none',
        });
        if (!moved.ok) throw new Error(`could not drain firm cash: ${moved.content}`);
      }
      need(firm().balance < 100, `firm still has cash ${firm().balance} after drain`);

      const grace = 3;
      for (let day = 0; day < grace + 4; day += 1) {
        ctx.advance(24 * HOUR_MS);
        const lA = world().bank!.loans[smallLoan.loanId];
        const lB = world().bank!.loans[bigLoan.loanId];
        if (lA?.status === 'defaulted' && lB?.borrowerAgentId !== firmParty) break;
      }
      const lA = world().bank!.loans[smallLoan.loanId]!;
      const lB = world().bank!.loans[bigLoan.loanId]!;
      // Unguaranteed, uncollateralized firm loan: defaults and stays on the firm's own name, never a holder's.
      need(lA.status === 'defaulted', `unsecured firm loan did not default: ${lA.status}`);
      need(lA.borrowerAgentId === firmParty, 'unsecured firm loan was pushed onto a person');
      // Guaranteed loan: collateral enforced and the remaining debt moved to guarantor c, never partner b.
      need(
        lB.borrowerAgentId === c || lB.principal + lB.accruedInterest <= 0,
        `guaranteed shortfall did not reach guarantor: ${JSON.stringify(lB)}`,
      );
      need(
        !Object.values(world().bank!.loans).some(
          (loan) =>
            loan.borrowerAgentId === b &&
            loan.loanId !== 'none' &&
            loan.loanId !== lA.loanId &&
            loan.loanId !== lB.loanId,
        ),
        'partner b got a personal bank loan from firm debt',
      );
      const bBrief = ctx.brief(c);
      need(
        bBrief.includes('担保'),
        `guarantor c was not told of taking over the guaranteed debt: ${bBrief.slice(-800)}`,
      );
    },
  },
  {
    id: 'town-project-loan',
    domain: 'governance-court',
    description:
      'Mayor proposes a ring-fenced project loan by referendum (refusals, failed vote, passed vote), spends from the project fund not the treasury, and pays from treasury on schedule; both town-bank and superior lenders work; a bond residents buy, resell and are paid for in full',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      for (let i = 0; i < 48; i += 1) {
        if (world().publicGovernance?.authority.offices?.seats.mayor?.holder !== undefined) break;
        ctx.advance(HOUR_MS);
      }
      const mayorSeat =
        world().publicGovernance?.authority.offices?.seats.mayor?.holder?.residentId;
      if (mayorSeat === undefined) throw new Error('no mayor took office');
      const mayor: string = mayorSeat;
      const other = ctx.adult(0) === mayor ? ctx.adult(1) : ctx.adult(0);

      const nonMayor = await ctx.call(other, 'civic_governance', {
        action: 'propose_borrow',
        amount_yuan: 20_000,
        monthly_payment_yuan: 1_500,
        project: 'road',
        text: '镇库税收',
      });
      need(!nonMayor.ok, 'non-mayor proposed a town borrowing');

      const tooSmall = await ctx.call(mayor, 'civic_governance', {
        action: 'propose_borrow',
        amount_yuan: 20_000,
        monthly_payment_yuan: 1,
        project: 'road',
        text: '镇库税收',
      });
      need(!tooSmall.ok, 'town loan with tiny monthly payment was proposed');

      const lendableYuan = Math.floor(
        (world().bank!.balance -
          Object.values(world().bank!.deposits).reduce((s, x) => s + x, 0) *
            (world().publicBank?.terms.reserveRatio ?? 0.2)) /
          100,
      );
      const aboveReserve = await ctx.call(mayor, 'civic_governance', {
        action: 'propose_borrow',
        amount_yuan: Math.min(200_000, lendableYuan + 500),
        monthly_payment_yuan: Math.max(1, Math.ceil((lendableYuan + 500) / 20)),
        project: 'road',
        text: '镇库税收',
      });
      need(
        !aboveReserve.ok && aboveReserve.content.includes('准备金'),
        `over-reserve town loan not refused by reserve rule: ${aboveReserve.content}`,
      );

      const currentBill = () =>
        Object.values(world().publicGovernance!.authority.proposals)
          .filter((p) => p.action.kind === 'town-borrow' && p.status === 'voting')
          .sort((x, y) => y.createdAt - x.createdAt)[0];

      // First proposal: residents do not back it, so nothing is borrowed.
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'propose_borrow',
        amount_yuan: 20_000,
        monthly_payment_yuan: 1_500,
        project: 'road',
        text: '镇库税收与摊位费',
      });
      const rejectedBill = currentBill()!;
      need(rejectedBill?.authorId === mayor, 'the mayor must personally propose the loan');
      ctx.advance(rejectedBill.closesAt - world().clock.now + HOUR_MS);
      need(
        world().publicGovernance!.authority.proposals[rejectedBill.id]!.status === 'rejected',
        'unvoted town loan bill was not rejected',
      );
      need(townBorrowingList(world()).length === 0, 'rejected town loan disbursed money');

      // Second proposal: electorate approves, principal lands only in the project's own account.
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'propose_borrow',
        amount_yuan: 20_000,
        monthly_payment_yuan: 1_500,
        project: 'road',
        text: '镇库税收与摊位费',
      });
      const roadBill = currentBill()!;
      for (const voter of roadBill.procedure.electorate) {
        await ctx.mustOk(voter, 'vote', { bill_id: roadBill.id, choice: 'yes' });
      }
      ctx.advance(roadBill.closesAt - world().clock.now + HOUR_MS);
      need(
        world().publicGovernance!.authority.proposals[roadBill.id]!.status === 'executed',
        `road loan bill not executed: ${world().publicGovernance!.authority.proposals[roadBill.id]!.status}`,
      );
      const roadLoan = townBorrowingList(world()).find((l) => l.project === 'road')!;
      need(roadLoan !== undefined, 'road town loan not recorded');
      need(roadLoan.lenderKind === 'town-bank', 'road loan lender not town bank');
      const roadFund0 = publicServiceBalance(world(), roadLoan.projectFundService);
      need(
        roadFund0 === roadLoan.principalCents,
        `project fund did not hold full principal: ${roadFund0}`,
      );

      // Spending on the named project draws from the project fund, leaving the treasury alone.
      const tierBefore = publicInfraTierOf(world(), 'road');
      const treasuryBeforeCall = world().treasury!;
      const spent = await ctx.call(mayor, 'civic_governance', {
        action: 'public_spend',
        to_account: 'road',
        amount_yuan: roadFund0 / 100,
        text: '借款修路',
      });
      need(spent.ok, `project spend from loan fund failed: ${spent.content}`);
      const fundAfterSpend = publicServiceBalance(world(), roadLoan.projectFundService);
      need(fundAfterSpend < roadFund0, 'project fund was not drawn down by project spend');
      need(
        world().treasury! === treasuryBeforeCall,
        `project spend moved treasury: ${world().treasury} vs ${treasuryBeforeCall}`,
      );
      for (let i = 0; i < 15 && publicInfraTierOf(world(), 'road') === tierBefore; i += 1)
        ctx.advance(6 * HOUR_MS);
      need(
        publicInfraTierOf(world(), 'road') > tierBefore,
        'road upgrade did not finish from loan-funded procurement',
      );

      // Superior lender: money crosses in from outside for its named project, principal repays monthly from treasury.
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'propose_borrow',
        amount_yuan: 5_000,
        monthly_payment_yuan: 900,
        project: 'clinic',
        lender: 'superior',
        text: '诊所专项收入与镇库',
      });
      const supBill = currentBill()!;
      for (const voter of supBill.procedure.electorate)
        await ctx.mustOk(voter, 'vote', { bill_id: supBill.id, choice: 'yes' });
      ctx.advance(supBill.closesAt - world().clock.now + HOUR_MS);
      const supLoan = townBorrowingList(world()).find((l) => l.project === 'clinic')!;
      need(
        supLoan !== undefined && supLoan.lenderKind === 'superior',
        'superior town loan not disbursed',
      );
      need(
        publicServiceBalance(world(), supLoan.projectFundService) === supLoan.principalCents,
        'superior principal not ring-fenced in project account',
      );

      // A bond needs the same vote; the money stays with its project, and units change hands.
      const ag = () => runtime.state.agreements!;
      // By now somebody else may hold the office.
      const issuer = world().publicGovernance!.authority.offices!.seats.mayor!.holder!.residentId;
      const citizen = ctx.adult(9);
      need(citizen !== issuer, 'roles collide');
      const terms = {
        action: 'propose_borrow',
        lender: 'residents',
        project: 'road',
        amount_yuan: 10000,
        monthly_payment_yuan: 10500,
        text: '修桥工程专款，靠税收还',
      };
      need(!(await ctx.call(citizen, 'civic_governance', terms)).ok, 'non-mayor issued bonds');
      await ctx.mustOk(issuer, 'civic_governance', terms);
      const proposal = currentBill()!;
      need(proposal !== undefined && !ag().certificates, 'issued before vote');
      for (const voter of proposal.procedure.electorate)
        await ctx.mustOk(voter, 'vote', { bill_id: proposal.id, choice: 'yes' });
      ctx.advance(proposal.closesAt - world().clock.now + HOUR_MS);
      const series = Object.values(ag().certificates!.series).find((s) => s.issuerId === 'public')!;
      need(series !== undefined && series.purpose !== undefined, 'town bond series missing');

      const buyer = ctx.adult(10);
      const holder2 = ctx.adult(11);
      await ctx.fundFromRichest(buyer, 2_000);
      await ctx.fundFromRichest(holder2, 2_000);
      const treasury0 = world().treasury!;
      await ctx.mustOk(buyer, 'market_buy', { item_or_offer_id: series.id, quantity: 3 });
      need(
        world().treasury === treasury0 &&
          publicServiceBalance(
            world(),
            townBorrowingList(world()).find((one) => one.lenderKind === 'residents')!
              .projectFundService,
          ) === 30000,
        'town bond was not ring fenced',
      );

      await ctx.mustOk(buyer, 'market_sell', {
        action: 'list',
        offer_id: series.id,
        quantity: 1,
        unit_price_yuan: 104,
      });
      const ask = Object.values(ag().certificates!.asks).find(
        (a) => a.seriesId === series.id && a.status === 'open',
      )!;
      await ctx.mustOk(holder2, 'market_buy', { item_or_offer_id: ask.id, quantity: 1 });

      // Cross the next monthly due date: treasury pays on schedule and project funds stay untouched.
      const roadAfterSpendFund = publicServiceBalance(world(), roadLoan.projectFundService);
      const supFundBefore = publicServiceBalance(world(), supLoan.projectFundService);
      const roadPaid0 = roadLoan.paidTotalCents;
      const supPaid0 = supLoan.paidTotalCents;
      ctx.advance(
        Math.max(roadLoan.nextPaymentAt, supLoan.nextPaymentAt, series.dueAt!) -
          world().clock.now +
          HOUR_MS,
      );
      const afterRoad = townBorrowingList(world()).find((l) => l.loanId === roadLoan.loanId)!;
      const afterSup = townBorrowingList(world()).find((l) => l.loanId === supLoan.loanId)!;
      need(
        afterRoad.paidTotalCents > roadPaid0 && afterSup.paidTotalCents > supPaid0,
        'monthly payments were not made by loans',
      );
      need(
        afterRoad.status !== 'defaulted' && afterSup.status !== 'defaulted',
        'funded treasury defaulted on town loans',
      );
      need(
        publicServiceBalance(world(), roadLoan.projectFundService) === roadAfterSpendFund &&
          publicServiceBalance(world(), supLoan.projectFundService) === supFundBefore,
        'monthly repayments drew on ring-fenced project funds',
      );

      // The bond is paid to whoever holds it now.
      const units = Object.values(ag().obligations).filter(
        (o) => o.source.kind === 'certificate' && o.source.id === series.id,
      );
      need(units.length === 3, 'expected 3 town bond units');
      for (const o of units)
        need(
          o.status === 'fulfilled',
          `town bond ${o.id} not paid in full at maturity: ${o.status}`,
        );
      const toBuyer2 = units.filter((o) => o.creditorId === holder2);
      need(toBuyer2.length === 1, 'maturity creditor was not the current holder');
      const ledger = await ctx.mustOk(holder2, 'query_table', { topic: 'ledger', scope: 'mine' });
      need(ledger.content.includes(toBuyer2[0]!.id), 'holder2 ledger lacks the bond repayment');
    },
  },
  {
    id: 'firm-bankruptcy-restructuring',
    domain: 'employment-business',
    description:
      'Insolvent firm opens restructuring by books facts: non-majority debt consent cannot pass even with several creditors, strict majority of debt amount binds extension and haircut on non-wage debt while wages and owners stay untouched',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const mayor = ctx.adult(7);
      await ctx.mustOk(mayor, 'civic_governance', {
        action: 'stand',
        office: 'mayor',
        text: '主持公共事务',
      });
      await ctx.mustOk(ctx.adult(8), 'vote', { candidate_id: mayor });
      for (
        let h = 0;
        h < 96 &&
        world().publicGovernance?.authority.offices?.seats.mayor?.holder?.residentId !== mayor;
        h += 6
      )
        ctx.advance(6 * HOUR_MS);
      const peoplePool = buildersIn(runtime.manifest).filter((id) => id !== mayor);
      const owner = mustHave(peoplePool[0], 'owner missing');
      const w1 = mustHave(peoplePool[1], 'w1 missing');
      const w2 = mustHave(peoplePool[2], 'w2 missing');
      const outsider = mustHave(peoplePool[3], 'outsider missing');
      const [vacant] = vacantShopfronts(world(), runtime.townDefinition.w1!.land.shopfronts!);
      const placeId = mustHave(vacant, 'no vacant shopfront').placeId;
      await ctx.fundFromRichest(owner, 7_000);
      for (const id of [owner, w1, w2]) await ctx.goToAndArrive(id, placeId);
      await ctx.mustOk(owner, 'manage_enterprise', {
        action: 'found',
        firm_name: '重整测试铺',
        amount_yuan: 3_000,
        place_id: placeId,
        industry_tag: 'retail',
      });
      const firmId = mustHave(
        Object.values(world().enterprises).find((e) => e.name === '重整测试铺'),
        'restructure firm not founded',
      ).enterpriseId;
      const firm = () => world().enterprises[firmId]!;

      // Solvent firm and non-party cannot open bankruptcy.
      const solventTry = await ctx.call(owner, 'manage_enterprise', {
        action: 'bankrupt',
        firm_id: firmId,
        extend_days: 30,
      });
      need(!solventTry.ok, 'solvent firm opened bankruptcy');
      const outsiderTry = await ctx.call(outsider, 'manage_enterprise', {
        action: 'bankrupt',
        firm_id: firmId,
      });
      need(!outsiderTry.ok && firm().bankruptcy === undefined, 'outsider opened firm bankruptcy');

      // Borrow from town bank and accrue unpaid wages so creditors have different vote weights.
      await ctx.mustOk(owner, 'bank_account', {
        action: 'borrow',
        firm_id: firmId,
        amount_yuan: 20_000,
      });
      const firmParty = enterprisePartyId(firmId);
      const bankLoansOfFirm = () =>
        Object.values(world().bank!.loans).filter((l) => l.borrowerAgentId === firmParty);
      const bankLoanId = mustHave(bankLoansOfFirm()[0], 'firm bank loan missing').loanId;
      for (const worker of [w1, w2]) {
        await ctx.mustOk(owner, 'job_employment', {
          action: 'hire',
          firm_id: firmId,
          employee_id: worker,
          daily_wage_yuan: 200,
        });
        const offerId = Object.values(runtime.state.agreements!.agreements).at(-1)!.id;
        await ctx.mustOk(worker, 'respond_agreement', { ref_id: offerId, answer: 'accept' });
      }
      // Drain firm cash BEFORE work so wages earned cannot be paid from firm cash and stay owed.
      for (let i = 0; i < 100 && firm().balance >= 1; i += 1) {
        const yuan = Math.min(500, firm().balance / 100);
        const r = await ctx.call(owner, 'transfer_pay', {
          as_enterprise_id: firmId,
          to_account: outsider,
          amount_yuan: Number(yuan.toFixed(2)),
          purpose: 'other',
          for_id: 'none',
        });
        if (!r.ok) throw new Error(`drain firm cash failed: ${r.content}`);
      }
      for (const worker of [w1, w2]) {
        await ctx.mustOk(worker, 'work_shift', { action: 'start', firm_id: firmId, hours: 2 });
      }
      ctx.advance(2 * HOUR_MS);
      need((firm().wageArrears ?? 0) > 0, 'no wage arrears accrued for workers');
      ctx.advance(24 * HOUR_MS);

      await ctx.mustOk(owner, 'manage_enterprise', {
        action: 'bankrupt',
        firm_id: firmId,
        extend_days: 30,
        reduce_percent: 25,
      });
      const bk = () => mustHave(firm().bankruptcy, 'bankruptcy case missing on firm');
      need(bk().phase === 'reorganizing', 'case did not enter reorganizing phase');
      const caseId = bk().caseId;
      // Workers (creditors on the books) have the vote notice waiting for their next wake brief.
      const dayMs = runtime.manifest.rhythm?.dayLengthMs ?? 86_400_000;
      const workerNotice = (runtime.state.resultsToTell?.[w1] ?? [])
        .map((one) => resultText(runtime.state, w1, one, dayMs, (party) => party))
        .join('\n');
      need(
        workerNotice.includes('重整') && workerNotice.includes(caseId),
        `worker wake notice lacks plan: ${workerNotice.slice(-600)}`,
      );
      const principalAtOpen = world().bank!.loans[bankLoanId]!.principal;

      // Only listed creditors vote on the plan; a bad answer is refused.
      const outsiderVote = await ctx.call(outsider, 'respond_agreement', {
        ref_id: caseId,
        answer: 'accept',
      });
      need(!outsiderVote.ok && bk().phase === 'reorganizing', 'non-creditor voted on plan');
      const badAnswer = await ctx.call(w1, 'respond_agreement', {
        ref_id: caseId,
        answer: 'forgive',
      });
      need(!badAnswer.ok && bk().phase === 'reorganizing', 'non yes/no answer accepted on plan');

      // Vote weights by voter from the recorded claims snapshot (sum partitions total weight).
      const weightOf = new Map<string, number>();
      for (const c of bk().claims)
        weightOf.set(c.voterId, (weightOf.get(c.voterId) ?? 0) + c.amountCents);
      const totalWeight = bk().claims.reduce((s, c) => s + c.amountCents, 0);
      const voters = [...weightOf.keys()].sort((a, b) => a.localeCompare(b));
      need(voters.length >= 2, 'expected at least two distinct creditor voters');
      const votesCast = new Set<string>();
      const vote = async (voterId: string, answer: 'accept' | 'decline') => {
        if (votesCast.has(voterId) && answer === 'accept') return;
        votesCast.add(voterId);
        await ctx.mustOk(voterId, 'respond_agreement', { ref_id: caseId, answer });
      };

      // Non-majority subset (weight*2 < total): pick voters other than largest if that is a minority, else smallest prefix.
      const weights = voters
        .map((id) => ({ id, w: weightOf.get(id)! }))
        .sort((a, b) => b.w - a.w || a.id.localeCompare(b.id));
      let minorityGroup: string[] = [];
      const withoutLargest = weights.slice(1);
      const withoutLargestSum = withoutLargest.reduce((s, r) => s + r.w, 0);
      if (withoutLargest.length > 0 && withoutLargestSum * 2 < totalWeight) {
        minorityGroup = withoutLargest.map((r) => r.id);
      } else {
        const ascending = [...weights].sort((a, b) => a.w - b.w || a.id.localeCompare(b.id));
        let acc = 0;
        for (const row of ascending) {
          if ((acc + row.w) * 2 >= totalWeight) break;
          acc += row.w;
          minorityGroup.push(row.id);
        }
      }
      if (minorityGroup.length > 0) {
        for (const voterId of minorityGroup) await vote(voterId, 'accept');
        need(bk().phase === 'reorganizing', 'plan passed without debt-amount majority');
        need(
          world().bank!.loans[bankLoanId]!.principal === principalAtOpen,
          'debt changed before majority passed',
        );
      }

      const wagesBeforePass = firm().wageArrears ?? 0;
      const termDaysBefore = world().bank!.loans[bankLoanId]!.termDays;
      const origPrincipal = world().bank!.loans[bankLoanId]!.principal;
      const ownerCashBeforeFinalVote = ctx.balanceOf(owner);
      for (const id of voters) {
        if (bk().phase !== 'reorganizing') break;
        await vote(id, 'accept');
      }
      need(
        bk().phase === 'done' && bk().outcome === 'restructured',
        'majority vote did not apply restructuring',
      );
      const loanAfter = world().bank!.loans[bankLoanId]!;
      need(
        loanAfter.status === 'active' && loanAfter.missedPayments === 0,
        'restructured bank loan not active again',
      );
      need(
        loanAfter.termDays === termDaysBefore + 30,
        `restructured term not extended: ${loanAfter.termDays} vs ${termDaysBefore}`,
      );
      need(
        Math.abs(loanAfter.principal - Math.round((origPrincipal * 75) / 100)) <= 1,
        `principal haircut mismatch: ${loanAfter.principal}`,
      );
      need(
        (firm().wageArrears ?? 0) === wagesBeforePass,
        'protected wage arrears were haircut or paid by plan',
      );
      need(
        ctx.balanceOf(owner) === ownerCashBeforeFinalVote,
        'restructuring took owners personal cash',
      );
    },
  },
  {
    id: 'firm-bankruptcy-liquidation',
    domain: 'employment-business',
    description:
      'A worker-creditor petitions liquidation of an insolvent firm: collateral pays its claim first, wages before unsecured creditors, partial payouts and shortfalls reported exactly, residual discharged, nobody personal money tapped',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const pool = buildersIn(runtime.manifest);
      const owner = mustHave(pool[0], 'owner missing');
      const w1 = mustHave(pool[1], 'w1 missing');
      const w2 = mustHave(pool[2], 'w2 missing');
      const outsider = mustHave(pool[3], 'outsider missing');
      const [vacant] = vacantShopfronts(world(), runtime.townDefinition.w1!.land.shopfronts!);
      const placeId = mustHave(vacant, 'no vacant shopfront').placeId;
      await ctx.fundFromRichest(owner, 7_000);
      for (const id of [owner, w1, w2]) await ctx.goToAndArrive(id, placeId);
      await ctx.mustOk(owner, 'manage_enterprise', {
        action: 'found',
        firm_name: '清算测试铺',
        amount_yuan: 3_000,
        place_id: placeId,
        industry_tag: 'retail',
      });
      const firmId = mustHave(
        Object.values(world().enterprises).find((e) => e.name === '清算测试铺'),
        'liquidation firm not founded',
      ).enterpriseId;
      const firm = () => world().enterprises[firmId]!;
      const firmParty = enterprisePartyId(firmId);

      // Stock warehouse with goods, pledge part of it to bank loan 1, take unsecured loan 2.
      const portGoods = runtime.manifest.townDefinition!.w1!.port!.goods;
      const portGood = mustHave(
        portGoods.find((g) => g.commodity === '钢材') ??
          portGoods.find((g) => g.path.referencePrice > 100 && g.commodity !== '垃圾'),
        'no port good for stock',
      );
      const unitCents = portGood.path.referencePrice * (1 + (portGood.importMarkup ?? 0)) * 1.25;
      const units = Math.max(
        1,
        Math.min(
          portGood.dailyImportDepth,
          Math.floor(Math.min(firm().balance * 0.5, 250_000) / unitCents),
        ),
      );
      await ctx.fromPort(owner, { [portGood.commodity]: units }, firmId);
      const good = portGood.commodity;
      const stockUnits = Math.floor(firm().inventory[good] ?? 0);
      need(stockUnits >= 10, `stock not in warehouse: ${firm().inventory[good]}`);
      const pledgeUnits = Math.max(1, Math.floor(stockUnits / 2));
      const collateralLoanYuan = Math.max(
        10,
        Math.floor(
          (pledgeUnits * portGood.path.referencePrice * (1 + (portGood.importMarkup ?? 0))) / 250,
        ),
      );
      await ctx.mustOk(owner, 'bank_account', {
        action: 'borrow',
        firm_id: firmId,
        amount_yuan: collateralLoanYuan,
        collateral_id: good,
        collateral_quantity: pledgeUnits,
      });
      await ctx.mustOk(owner, 'bank_account', {
        action: 'borrow',
        firm_id: firmId,
        amount_yuan: 12_000,
      });
      const loansAtBorrow = Object.values(world().bank!.loans).filter(
        (l) => l.borrowerAgentId === firmParty,
      );
      need(loansAtBorrow.length === 2, `expected 2 firm loans, got ${loansAtBorrow.length}`);

      // Hire two workers, drain firm cash to outsider, then work so wages stay owed on books.
      for (const worker of [w1, w2]) {
        await ctx.mustOk(owner, 'job_employment', {
          action: 'hire',
          firm_id: firmId,
          employee_id: worker,
          daily_wage_yuan: 300,
        });
        const offerId = Object.values(runtime.state.agreements!.agreements).at(-1)!.id;
        await ctx.mustOk(worker, 'respond_agreement', { ref_id: offerId, answer: 'accept' });
      }
      for (let i = 0; i < 100 && firm().balance >= 1; i += 1) {
        const yuan = Math.min(500, firm().balance / 100);
        const r = await ctx.call(owner, 'transfer_pay', {
          as_enterprise_id: firmId,
          to_account: outsider,
          amount_yuan: Number(yuan.toFixed(2)),
          purpose: 'other',
          for_id: 'none',
        });
        if (!r.ok) throw new Error(`drain firm cash failed: ${r.content}`);
      }
      for (const worker of [w1, w2]) {
        await ctx.mustOk(worker, 'work_shift', { action: 'start', firm_id: firmId, hours: 3 });
      }
      ctx.advance(3 * HOUR_MS);
      need((firm().wageArrears ?? 0) > 0, 'no wage arrears for liquidation test');
      need(firm().balance < 100, `firm still cash-rich before liquidation: ${firm().balance}`);

      const w1Before = ctx.balanceOf(w1);
      const w2Before = ctx.balanceOf(w2);
      const ownerBefore = ctx.balanceOf(owner);

      // Worker creditor petitions direct liquidation.
      await ctx.mustOk(w1, 'manage_enterprise', { action: 'bankrupt', firm_id: firmId });
      need(firm().status === 'closed', 'liquidation did not close firm');
      need(firm().balance === 0, `closed firm still holds cash: ${firm().balance}`);
      const bk = mustHave(firm().bankruptcy, 'liquidated firm missing bankruptcy record');
      need(
        bk.outcome === 'liquidated' && bk.liquidation !== undefined,
        'liquidation outcome not recorded',
      );
      const rep = bk.liquidation!;
      need(bk.phase === 'done', 'liquidated case not phase done');
      const caseId = bk.caseId;

      // Per-claim exact identities: paid + shortfall = owed, nobody overpaid.
      for (const p of rep.payouts) {
        need(
          p.paidCents >= 0 &&
            p.paidCents <= p.owedCents &&
            p.paidCents + p.shortfallCents === p.owedCents,
          `payout identity broken: ${JSON.stringify(p)}`,
        );
      }
      const sumPaid = rep.payouts.reduce((s, p) => s + p.paidCents, 0);
      need(
        sumPaid === rep.totalPaidToCreditorsCents,
        'sum of claim payouts differs from total paid',
      );
      const wagesSum = rep.payouts
        .filter((p) => p.class === 'wages')
        .reduce((s, p) => s + p.paidCents, 0);
      need(wagesSum === rep.wagesPaidCents, 'wages report mismatch');
      const unsecuredRow = rep.byClass.find((row) => row.class === 'unsecured');
      if (unsecuredRow !== undefined && unsecuredRow.paidCents > 0)
        need(
          rep.wagesPaidCents === rep.wagesOwedCents,
          'unsecured creditor paid before wages were cleared',
        );
      // No time passes inside the petition call: each worker's personal balance rises by exactly their reported payout.
      const paidToW1 = rep.payouts
        .filter((p) => p.creditorId === w1)
        .reduce((s, p) => s + p.paidCents, 0);
      const paidToW2 = rep.payouts
        .filter((p) => p.creditorId === w2)
        .reduce((s, p) => s + p.paidCents, 0);
      need(
        ctx.balanceOf(w1) - w1Before === paidToW1,
        `worker w1 balance delta ${ctx.balanceOf(w1) - w1Before} != reported payout ${paidToW1}`,
      );
      need(
        ctx.balanceOf(w2) - w2Before === paidToW2,
        `worker w2 balance delta ${ctx.balanceOf(w2) - w2Before} != reported payout ${paidToW2}`,
      );
      // All firm bank loans cleared from firm name (written off, repaid, or settled): none left open against closed shell.
      for (const loan of Object.values(world().bank!.loans))
        if (loan.borrowerAgentId === firmParty)
          need(
            loan.principal + loan.accruedInterest < 1e-6,
            `firm loan still carries debt after liquidation: ${JSON.stringify(loan)}`,
          );
      // Holders' personal cash never topped up losses (owner only gained residual or stayed whole in this call).
      need(ctx.balanceOf(owner) >= ownerBefore, 'owner personal money taken to pay firm debts');

      // Non-filer creditors and holders read exact paid/shortfall on waking; public bank table lists case.
      const dayMs = runtime.manifest.rhythm?.dayLengthMs ?? 86_400_000;
      const w2Brief = (runtime.state.resultsToTell?.[w2] ?? [])
        .map((one) => resultText(runtime.state, w2, one, dayMs, (party) => party))
        .join('\n');
      need(
        w2Brief.includes('破产清算') && w2Brief.includes('实得'),
        `worker w2 not told exact liquidation result: ${w2Brief.slice(-700)}`,
      );
      const tableAfter = await ctx.mustOk(outsider, 'query_table', { topic: 'bank' });
      need(
        tableAfter.content.includes(caseId),
        `bank table does not show liquidation case ${caseId}`,
      );
    },
  },
  {
    id: 'firm-bankruptcy-plan-expiry',
    domain: 'employment-business',
    description:
      'A restructuring plan that does not win debt-majority consent before its deadline moves to liquidation automatically and closes the firm by waterfall',
    async run(ctx) {
      const { runtime } = ctx;
      const world = () => runtime.state.world;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      // Unlike a just-founded shop, this opening business owns depreciating equipment.
      const firmId = 'tofu';
      const firm = () => world().enterprises[firmId]!;
      const owner = String(firm().ownerAgentId);
      const outsider = mustHave(
        buildersIn(runtime.manifest).find((id) => id !== owner),
        'payee missing',
      );
      need((firm().equipmentValue ?? 0) > 0, 'nothing to sell on liquidation');
      const firmParty = enterprisePartyId(firmId);
      await ctx.mustOk(owner, 'bank_account', {
        action: 'borrow',
        firm_id: firmId,
        amount_yuan: 12_000,
      });
      // Drain firm cash so liabilities exceed assets and firm cannot pay down the loan.
      for (let i = 0; i < 80 && firm().balance >= 1; i += 1) {
        const r = await ctx.call(owner, 'transfer_pay', {
          as_enterprise_id: firmId,
          to_account: outsider,
          amount_yuan: Number(Math.min(500, firm().balance / 100).toFixed(2)),
          purpose: 'other',
          for_id: 'none',
        });
        if (!r.ok) throw new Error(`drain failed: ${r.content}`);
      }
      await ctx.mustOk(owner, 'manage_enterprise', {
        action: 'bankrupt',
        firm_id: firmId,
        extend_days: 10,
        reduce_percent: 30,
      });
      const bk = mustHave(firm().bankruptcy, 'case missing');
      const expiresAt = mustHave(bk.plan, 'plan missing').expiresAt;
      need(bk.phase === 'reorganizing', 'expiry case not open');
      // Advance just past the voting deadline without majority consent: town settles it into liquidation.
      ctx.advance(expiresAt - world().clock.now + HOUR_MS);
      for (let i = 0; i < 12 && firm().status !== 'closed'; i += 1) ctx.advance(HOUR_MS);
      need(firm().status === 'closed', 'expired unapproved plan did not liquidate firm');
      need(firm().bankruptcy?.outcome === 'liquidated', 'expired case outcome not liquidation');
      const sold = runtime.journal.commits
        .flatMap((commit) => commit.worldEvents ?? [])
        .flatMap((event) =>
          event.type === 'FirmEquipmentDisposed' && event.payload.enterpriseId === firmId
            ? [event.payload]
            : [],
        );
      need(
        sold.length === 1 && sold[0]!.proceedsCents > 0 && firm().equipmentValue === 0,
        'equipment was not sold exactly once',
      );
      const report = mustHave(firm().bankruptcy?.liquidation, 'liquidation report missing');
      need(
        report.totalRealizedCents >= sold[0]!.proceedsCents &&
          report.totalPaidToCreditorsCents >= sold[0]!.proceedsCents,
        'equipment sale missing from creditor payments',
      );
      for (const loan of Object.values(world().bank!.loans))
        if (loan.borrowerAgentId === firmParty)
          need(
            loan.principal + loan.accruedInterest < 1e-6,
            'firm loan left open after expiry liquidation',
          );
    },
  },
  {
    id: 'memory-and-habits',
    domain: 'memory-habits',
    description:
      'What a resident notes and what the town has on record are both recalled; a reminder is set or said not to be',
    async run(ctx) {
      const actor = ctx.adult(9);
      const before = ctx.totalDomesticMoneyCents();
      await ctx.mustOk(actor, 'remember_note', {
        text: '明天上午去集市看看大米价格',
        about: actor,
      });
      const recalled = await ctx.mustOk(actor, 'recall_memory', { query: '大米' });
      if (!recalled.content.includes('看看大米价格')) {
        throw new Error(`the note just written was not recalled: ${recalled.content}`);
      }
      // What the town has on record between two people is found by the other's name.
      const other = ctx.adult(8);
      await ctx.mustOk(actor, 'transfer_pay', {
        to_account: other,
        amount_yuan: 13,
        purpose: 'other',
        for_id: 'none',
      });
      const between = await ctx.mustOk(actor, 'recall_memory', { person: other });
      if (!/13(?:\.00)? ?元/u.test(between.content))
        throw new Error(`the payment just made was not recalled: ${between.content}`);
      // Town-1: the second and third were noted, set no reminder, and the resident was not told.
      for (const [when, said] of [
        ['明天 08:00', '提醒设好了：第 2 天 08:00'],
        ['每天 15:40', '提醒没设成'],
        ['第 5 天 放学', '提醒没设成'],
      ] as const) {
        const noted = await ctx.call(actor, 'remember_note', { text: `去看看（${when}）`, when });
        const set = Object.values(ctx.runtime.state.reminders).some(
          (one) => one.ownerId === actor && one.text.includes(when),
        );
        if (!noted.content.includes(said) || set !== said.includes('设好了'))
          throw new Error(`reminder 「${when}」 (set: ${set}) was told as: ${noted.content}`);
      }
      const wait = await ctx.mustOk(actor, 'wait_until', {
        until_time: '明天 08:00',
        summary: '等待明天集市开市',
      });
      if (!wait.content.includes('等待')) {
        throw new Error(`unexpected wait_until receipt: ${wait.content}`);
      }
      ctx.assertNoMoneyFromOutside(before, 'memory-and-habits');
    },
  },
  {
    id: 'bond-offer-resale-default',
    domain: 'commerce',
    description:
      'A firm issues a public bond series, outsiders buy, one resells part and the maturity pays whoever holds it then; a personal bond left short defaults and its holder sues or assigns it',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const seriesOf = () => runtime.state.agreements?.certificates?.series ?? {};
      const asksOf = () => runtime.state.agreements?.certificates?.asks ?? {};
      const ag = () => runtime.state.agreements!;
      const firm = () => runtime.state.world.enterprises['noodle-shop']!;
      const manager = String(firm().ownerAgentId);
      const coManager = holdersOf(firm()).find((id) => id !== manager)!;
      const people = buildersIn(runtime.manifest).filter(
        (id) => id !== manager && id !== coManager,
      );
      const [buyer, buyer2, debtor, poor] = [people[0]!, people[1]!, people[2]!, people[3]!] as [
        string,
        string,
        string,
        string,
      ];
      for (const id of [buyer, buyer2, debtor]) await ctx.fundFromRichest(id, 2_000);

      // A firm bond is proposed by its manager and takes effect only when the other managing partner signs.
      await ctx.mustOk(manager, 'propose_agreement', {
        template: 'bond',
        as_enterprise_id: 'noodle-shop',
        quantity: 6,
        amount_yuan: 100,
        repay_yuan: 108,
        deposit_yuan: 20,
        due_time: '3 天后',
        text: '借钱备料修面坊',
      });
      const offerAg = Object.values(ag().agreements).find(
        (a) =>
          a.status === 'open' &&
          a.proposerId === manager &&
          a.legs.some((l) => l.kind === 'act' && l.operation === 'cert.issue'),
      );
      need(offerAg !== undefined, 'firm bond offering did not wait for partner signature');
      need(Object.keys(seriesOf()).length === 0, 'bond series appeared before signatures');
      await ctx.mustOk(coManager, 'respond_agreement', {
        ref_id: offerAg!.id,
        answer: 'accept',
      });
      const s1 = Object.values(seriesOf()).find((s) => s.kind === 'bond')!;
      need(
        s1.issuerId === `enterprise:${firm().enterpriseId}` && s1.unitsSold === 0,
        'bad series1',
      );

      // Price cap and public listing: nobody buys above their cap; buyer sees issuer facts.
      const capped = await ctx.call(buyer, 'market_buy', {
        item_or_offer_id: s1.id,
        quantity: 2,
        max_price_yuan: 90,
      });
      need(!capped.ok, 'bought bond above max_price_yuan cap');
      const table = await ctx.mustOk(buyer, 'query_table', {
        topic: 'certificates',
        scope: 'open',
      });
      need(table.content.includes(s1.id), 'public bond offering missing from certificates table');

      // Buyer buys 4 units: money to firm at once, 4 open bond obligations in buyer's name.
      const b0 = ctx.balanceOf(buyer);
      const f0 = firm().balance;
      await ctx.mustOk(buyer, 'market_buy', { item_or_offer_id: s1.id, quantity: 4 });
      need(
        b0 - ctx.balanceOf(buyer) === 40_000,
        `buyer paid wrong sum: ${b0 - ctx.balanceOf(buyer)}`,
      );
      need(
        firm().balance - f0 === 32_000 &&
          publicServiceBalance(runtime.state.world, 'certificate:' + s1.id) === 8000,
        'firm proceeds or segregated bond collateral wrong',
      );
      need(seriesOf()[s1.id]!.unitsSold === 4, 'unitsSold not updated');

      // Resale: seller lists 2 of 4 at 105, cannot oversell; buyer2 buys 1, then seller withdraws rest.
      await ctx.mustOk(buyer, 'market_sell', {
        action: 'list',
        offer_id: s1.id,
        quantity: 2,
        unit_price_yuan: 105,
      });
      const ask1 = Object.values(asksOf()).find(
        (a) => a.seriesId === s1.id && a.status === 'open',
      )!;
      const overList = await ctx.call(buyer, 'market_sell', {
        action: 'list',
        offer_id: s1.id,
        quantity: 3,
        unit_price_yuan: 105,
      });
      need(!overList.ok, 'seller listed more bond units than unlisted');
      const notHolder = await ctx.call(poor, 'market_sell', {
        action: 'list',
        offer_id: s1.id,
        quantity: 1,
        unit_price_yuan: 105,
      });
      need(!notHolder.ok, 'non-holder listed bond units they do not own');

      const sellerB0 = ctx.balanceOf(buyer);
      const b2B0 = ctx.balanceOf(buyer2);
      await ctx.mustOk(buyer2, 'market_buy', { item_or_offer_id: ask1.id, quantity: 1 });
      need(ctx.balanceOf(buyer) - sellerB0 === 10_500, 'resale seller did not receive 105 yuan');
      need(b2B0 - ctx.balanceOf(buyer2) === 10_500, 'resale buyer did not pay 105 yuan');
      const heldBy = (who: string) =>
        Object.values(ag().obligations).filter(
          (o) =>
            o.source.kind === 'certificate' &&
            o.source.id === s1.id &&
            (o.status === 'open' || o.status === 'defaulted') &&
            o.creditorId === who,
        );
      need(heldBy(buyer).length === 3 && heldBy(buyer2).length === 1, 'creditorIds not swapped');

      await ctx.mustOk(buyer, 'market_sell', { action: 'withdraw', offer_id: ask1.id });
      need(asksOf()[ask1.id]!.status === 'withdrawn', 'ask not withdrawn');

      // At maturity the town pays the CURRENT holders in full (buyer 3 units, buyer2 1 unit).
      const dueAt1 = s1.dueAt!;
      if (firm().balance < 60_000) {
        const donor = ctx.wakeableIds
          .filter((id) => id !== manager && ctx.balanceOf(id) > 100_000)
          .sort((a, b) => ctx.balanceOf(b) - ctx.balanceOf(a))[0]!;
        await ctx.mustOk(donor, 'transfer_pay', {
          to_account: `enterprise:${firm().enterpriseId}`,
          amount_yuan: 1_000,
        });
      }
      ctx.advance(Math.max(0, dueAt1 - runtime.state.world.clock.now + HOUR_MS));
      const allBond1 = Object.values(ag().obligations).filter(
        (o) => o.source.kind === 'certificate' && o.source.id === s1.id,
      );
      need(allBond1.length === 4, 'wrong number of unit obligations for series1');
      for (const o of allBond1)
        need(o.status === 'fulfilled', `bond unit ${o.id} not fulfilled at maturity: ${o.status}`);
      const ledgerB2 = await ctx.mustOk(buyer2, 'query_table', {
        topic: 'ledger',
        scope: 'mine',
      });
      const unitB2 = allBond1.find((o) => o.creditorId === buyer2)!;
      need(unitB2 !== undefined, 'buyer2 unit missing');
      need(
        JSON.stringify(ledgerB2.content).includes(unitB2.id) ||
          JSON.stringify(ledgerB2).includes(unitB2.id),
        `buyer2 ledger lacks bond unit repayment ${unitB2.id}`,
      );

      // Personal bond whose issuer spends the proceeds: default fact after grace, then suit and assignment.
      await ctx.mustOk(debtor, 'propose_agreement', {
        template: 'bond',
        quantity: 2,
        amount_yuan: 100,
        repay_yuan: 120,
        due_time: '1 天后',
        text: '个人短期周转',
      });
      const s2 = Object.values(seriesOf()).find((s) => s.issuerId === debtor)!;
      need(s2 !== undefined, 'personal bond did not open publicly without counterparty signature');
      await ctx.mustOk(buyer, 'market_buy', { item_or_offer_id: s2.id, quantity: 2 });
      const cashDebtor = ctx.balanceOf(debtor);
      await ctx.mustOk(debtor, 'transfer_pay', {
        to_account: buyer2,
        amount_yuan: Math.floor(cashDebtor / 100) - 2,
      });
      need(ctx.balanceOf(debtor) < 300, 'debtor was not left short of money');
      const s2Record = seriesOf()[s2.id]!;
      const graceMs =
        runtime.manifest.townDefinition!.gen2!.agreements!.defaultGraceHours * HOUR_MS;
      ctx.advance(
        Math.max(0, s2Record.dueAt! - runtime.state.world.clock.now + graceMs + 2 * HOUR_MS),
      );
      const s2Obs = Object.values(ag().obligations)
        .filter((o) => o.source.kind === 'certificate' && o.source.id === s2.id)
        .sort((a, b) => a.id.localeCompare(b.id, 'en'));
      need(s2Obs.length === 2, 'series2 obligations missing');
      for (const o of s2Obs)
        need(o.status === 'defaulted' && o.defaultedAt !== undefined, `${o.id} did not default`);
      const openTable = await ctx.mustOk(buyer, 'query_table', {
        topic: 'certificates',
        scope: 'all',
        filter: s2.id,
      });
      need(openTable.content.includes(s2.id), 'defaulted series not shown');

      await ctx.mustOk(buyer, 'court_case', {
        action: 'file',
        against: s2Obs[0]!.id,
        text: '债券到期未还，要求还本付息',
      });
      need(
        Object.values(ag().cases).some(
          (kase) =>
            kase.status === 'open' &&
            kase.subject.kind === 'obligation' &&
            kase.subject.id === s2Obs[0]!.id,
        ),
        'holder could not sue on defaulted bond unit',
      );
      await ctx.mustOk(buyer, 'respond_agreement', {
        ref_id: s2Obs[1]!.id,
        answer: 'assign',
        to_person: buyer2,
      });
      need(ag().obligations[s2Obs[1]!.id]!.creditorId === buyer2, 'defaulted claim not assigned');
    },
  },
  {
    id: 'passive-shareholders',
    domain: 'employment-business',
    description:
      'Managing partners sign an outside passive share offering; a passive holder gets dividends by share without signing, cannot run or close the firm, and resells units to another buyer',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const ag = () => runtime.state.agreements!;
      const seriesOf = () => ag().certificates?.series ?? {};
      const asksOf = () => ag().certificates?.asks ?? {};
      const [a, m, b, d] = [0, 1, 2, 3].map((i) => buildersIn(runtime.manifest)[i]!) as [
        string,
        string,
        string,
        string,
      ];
      for (const id of [a, m, b, d]) {
        await ctx.fundFromRichest(id, 3_000);
        await ctx.goToAndArrive(id, 'county-gate');
      }

      await ctx.mustOk(a, 'manage_enterprise', {
        action: 'found',
        firm_name: '合资分红铺',
        industry_tag: 'retail',
        amount_yuan: 2_000,
        partners: [
          { person: a, amount_yuan: 2_000, share_percent: 50 },
          { person: m, amount_yuan: 2_000, share_percent: 50 },
        ],
        run_by: a,
        solo_limit_yuan: 50,
      });
      const foundAg = Object.values(ag().agreements).find(
        (x) =>
          x.status === 'open' &&
          x.proposerId === a &&
          x.legs.some(
            (l) =>
              l.kind === 'act' &&
              l.operation === 'firm.decide' &&
              (l.payload as { name?: string }).name === '合资分红铺',
          ),
      )!;
      await ctx.mustOk(m, 'respond_agreement', { ref_id: foundAg.id, answer: 'accept' });
      const firmId = Object.values(runtime.state.world.enterprises).find(
        (e) => e.name === '合资分红铺',
      )!.enterpriseId;
      const firm = () => runtime.state.world.enterprises[firmId]!;

      // Offering 4 passive units of 5% each is offered to managing partner m (and only m) to sign.
      await ctx.mustOk(a, 'propose_agreement', {
        template: 'share',
        as_enterprise_id: firmId,
        quantity: 4,
        share_percent: 5,
        amount_yuan: 300,
        text: '放出两成只分红份额',
      });
      const shareAg = Object.values(ag().agreements).find(
        (x) =>
          x.status === 'open' &&
          x.proposerId === a &&
          x.legs.some((l) => l.kind === 'act' && l.operation === 'cert.issue'),
      )!;
      need(shareAg !== undefined, 'share offering was not gated on managing partner signature');
      await ctx.mustOk(m, 'respond_agreement', { ref_id: shareAg.id, answer: 'accept' });
      const s = Object.values(seriesOf()).find((one) => one.kind === 'share')!;

      const b0 = ctx.balanceOf(b);
      const firmCash0 = firm().balance;
      await ctx.mustOk(b, 'market_buy', { item_or_offer_id: s.id, quantity: 2 });
      need(b0 - ctx.balanceOf(b) === 60_000, 'passive buyer paid wrong amount');
      need(firm().balance - firmCash0 === 60_000, 'firm did not receive passive share money');
      need(Math.abs(shareOf(firm(), b) - 0.1) < 1e-9, `passive share wrong: ${shareOf(firm(), b)}`);
      const mgmtOf = () => managingPartnersOf(firm());
      need(!mgmtOf().includes(b), 'passive shareholder became managing partner');

      // Passive holder cannot close the firm or pay dividends, nor must they sign manager decisions.
      const bClose = await ctx.call(b, 'manage_enterprise', { action: 'close', firm_id: firmId });
      need(!bClose.ok, 'passive shareholder closed the firm');
      const bDiv = await ctx.call(b, 'manage_enterprise', {
        action: 'dividend',
        firm_id: firmId,
        amount_yuan: 10,
      });
      need(!bDiv.ok, 'passive shareholder ordered a dividend alone');

      const beforeDivShares = sharesOf(firm());
      const bBeforeDiv = ctx.balanceOf(b);
      await ctx.mustOk(a, 'manage_enterprise', {
        action: 'dividend',
        firm_id: firmId,
        amount_yuan: 200,
      });
      const divAg = Object.values(ag().agreements).find(
        (x) =>
          x.status === 'open' &&
          x.legs.some(
            (l) =>
              l.kind === 'act' &&
              l.operation === 'firm.decide' &&
              (l.payload as { act?: string }).act === 'dividend',
          ),
      )!;
      need(divAg !== undefined, 'dividend above solo limit did not ask managing partner');
      need(
        divAg.counterpartyIds.length === 1 && divAg.counterpartyIds[0] === m,
        `dividend asked wrong signers: ${divAg.counterpartyIds}`,
      );
      const bTrySign = await ctx.call(b, 'respond_agreement', {
        ref_id: divAg.id,
        answer: 'accept',
      });
      need(!bTrySign.ok, 'passive shareholder signed a managing partner agreement');
      await ctx.mustOk(m, 'respond_agreement', { ref_id: divAg.id, answer: 'accept' });
      const expectedB = dividedBy(200_00, beforeDivShares).find((p) => p.id === b)!.amount;
      need(
        ctx.balanceOf(b) - bBeforeDiv === expectedB,
        `passive dividend mismatch: ${ctx.balanceOf(b) - bBeforeDiv} vs ${expectedB}`,
      );

      // Secondary resale of 1 passive unit from b to d: shares, money and lots all move together.
      await ctx.mustOk(b, 'market_sell', {
        action: 'list',
        offer_id: s.id,
        quantity: 1,
        unit_price_yuan: 350,
      });
      const ask = Object.values(asksOf()).find((x) => x.seriesId === s.id && x.status === 'open')!;
      const bBeforeSale = ctx.balanceOf(b);
      const dBeforeBuy = ctx.balanceOf(d);
      const firmCashBeforeResale = firm().balance;
      await ctx.mustOk(d, 'market_buy', { item_or_offer_id: ask.id, quantity: 1 });
      need(ctx.balanceOf(b) - bBeforeSale === 35_000, 'passive seller proceeds wrong');
      need(dBeforeBuy - ctx.balanceOf(d) === 35_000, 'resale buyer cost wrong');
      need(firm().balance === firmCashBeforeResale, 'secondary share sale moved firm cash');
      need(Math.abs(shareOf(firm(), b) - 0.05) < 1e-9, 'seller firm share not reduced');
      need(Math.abs(shareOf(firm(), d) - 0.05) < 1e-9, 'resale buyer firm share not added');
      const sumShares = sharesOf(firm()).reduce((sum, one) => sum + one.share, 0);
      need(Math.abs(sumShares - 1) < 1e-9, `ownership shares no longer add to 1: ${sumShares}`);
      need(!mgmtOf().includes(d), 'resale buyer became managing partner');

      const oversell = await ctx.call(b, 'market_sell', {
        action: 'list',
        offer_id: s.id,
        quantity: 3,
        unit_price_yuan: 350,
      });
      need(!oversell.ok, 'passive holder listed more units than held');

      // Closing the firm too is signed by managing partners only, never passive holders b or d.
      await ctx.mustOk(a, 'manage_enterprise', { action: 'close', firm_id: firmId });
      const closeAg = Object.values(ag().agreements).find(
        (x) =>
          x.status === 'open' &&
          x.proposerId === a &&
          x.legs.some(
            (l) =>
              l.kind === 'act' &&
              l.operation === 'firm.decide' &&
              (l.payload as { act?: string }).act === 'close',
          ),
      )!;
      need(closeAg !== undefined, 'firm close did not go to managing partner signature');
      need(
        closeAg.counterpartyIds.length === 1 && closeAg.counterpartyIds[0] === m,
        `close asked wrong signers: ${closeAg.counterpartyIds}`,
      );
      await ctx.mustOk(a, 'respond_agreement', {
        ref_id: closeAg.id,
        answer: 'withdraw',
      });
    },
  },
  {
    id: 'policy-underwrite-claim-cap',
    domain: 'commerce',
    description:
      'Insurance on the same certificate series: cash collateral gates sales, verifiable losses pay automatically capped at the loss across policies, post-loss purchase never pays for the old loss, claims and defaults are ordinary debts and policies resell',
    async run(ctx) {
      const { runtime } = ctx;
      const need = (ok: boolean, what: string) => {
        if (!ok) throw new Error(what);
      };
      const ag = () => runtime.state.agreements!;
      const certs = () => ag().certificates!;
      const people = buildersIn(runtime.manifest);
      const insA = people[0]!;
      const insB = people[1]!;
      const insC = people[2]!;
      const holder = people[3]!;
      const late = people[4]!;
      const poorIns = people[5]!;
      const seriesObl = (id: string) =>
        Object.values(ag().obligations)
          .filter((o) => o.source.kind === 'certificate' && o.source.id === id)
          .sort((a, b) => a.id.localeCompare(b.id, 'en'));
      const untilGoodsLossFor = (person: string, known: ReadonlySet<string>) => {
        for (let i = 0; i < 24 * 8; i += 1) {
          const loss = certs().lossFacts.find(
            (l) =>
              l.kind === 'goods' &&
              !known.has(l.id) &&
              l.subjectIds.includes(person) &&
              l.amountCents > 0,
          );
          if (loss !== undefined) return loss;
          ctx.advance(30 * 60_000);
        }
        throw new Error('expected a verifiable goods spoilage loss did not happen');
      };

      // Two policies from different insurers for the same person.
      await ctx.mustOk(insA, 'propose_agreement', {
        template: 'policy',
        quantity: 5,
        amount_yuan: 1,
        payout_yuan: 3,
        cover_for: 'goods',
        deposit_yuan: 5,
        due_time: '10 天后',
        text: '菜货损保单甲',
      });
      await ctx.mustOk(insB, 'propose_agreement', {
        template: 'policy',
        quantity: 5,
        amount_yuan: 1,
        payout_yuan: 6,
        cover_for: 'goods',
        deposit_yuan: 6,
        due_time: '10 天后',
        text: '菜货损保单乙',
      });
      const seriesA = Object.values(certs().series).find((s) => s.text === '菜货损保单甲')!;
      const seriesB = Object.values(certs().series).find((s) => s.text === '菜货损保单乙')!;

      // Insurer offering far more than its locked cash reserve can cover cannot sell it.
      await ctx.mustOk(insC, 'propose_agreement', {
        template: 'policy',
        quantity: 2,
        amount_yuan: 5,
        payout_yuan: 50000,
        cover_for: 'goods',
        deposit_yuan: 50000,
        due_time: '10 天后',
        text: '天文保额试探保单',
      });
      const tooBig = Object.values(certs().series).find((s) => s.text === '天文保额试探保单')!;
      const holderB0 = ctx.balanceOf(holder);
      const noSale = await ctx.call(holder, 'market_buy', {
        item_or_offer_id: tooBig.id,
        quantity: 1,
      });
      need(
        !noSale.ok && noSale.content.includes('押'),
        `undercollateralized policy sold: ${noSale.content}`,
      );
      need(certs().series[tooBig.id]!.unitsSold === 0, 'unitsSold rose on refused policy');
      need(ctx.balanceOf(holder) === holderB0, 'money moved on refused policy purchase');

      const openView = await ctx.mustOk(holder, 'query_table', {
        topic: 'certificates',
        scope: 'open',
        filter: seriesA.id,
      });
      need(
        openView.content.includes('collateral_locked_yuan'),
        'policy collateral fact not shown to buyer',
      );

      await ctx.mustOk(holder, 'market_buy', { item_or_offer_id: seriesA.id, quantity: 1 });
      await ctx.mustOk(holder, 'market_buy', { item_or_offer_id: seriesB.id, quantity: 1 });
      const noLossYet = await ctx.call(holder, 'respond_agreement', {
        ref_id: seriesB.id,
        answer: 'claim',
      });
      need(!noLossYet.ok, 'claim paid with no loss on the ledger');

      // A real spoilage loss after purchase: two policies together pay exactly the loss, never more.
      await ctx.fromPort(holder, { 蔬菜: 30 });
      const knownBefore = new Set(certs().lossFacts.map((l) => l.id));
      const loss = untilGoodsLossFor(holder, knownBefore);
      const forThisLoss = [...seriesObl(seriesA.id), ...seriesObl(seriesB.id)].filter(
        (o) => o.lossId === loss.id,
      );
      const expectedTotal = Math.min(300 + 600, loss.amountCents);
      const sumObl = forThisLoss.reduce(
        (sum, o) => sum + (o.content.kind === 'money' ? o.content.amountCents : 0),
        0,
      );
      need(forThisLoss.length > 0, 'no claim obligations for the spoilage loss');
      need(
        forThisLoss.every((o) => o.status === 'fulfilled'),
        `claim obligations not paid in full: ${forThisLoss.map((o) => o.status).join(',')}`,
      );
      need(
        sumObl === expectedTotal && sumObl <= loss.amountCents,
        `two policies paid ${sumObl}, expected cap ${expectedTotal} for loss value ${loss.amountCents}`,
      );
      need(
        certs().lossPaidCents[loss.id] === sumObl,
        'global loss compensation ledger differs from paid claims',
      );

      // Asking again for the same loss does not pay a second time.
      const again = await ctx.call(holder, 'respond_agreement', {
        ref_id: seriesA.id,
        answer: 'claim',
      });
      need(!again.ok, 'second claim on already compensated loss paid again');

      // Policy units themselves are transferable on the same resale rails.
      await ctx.mustOk(holder, 'market_sell', {
        action: 'list',
        offer_id: seriesA.id,
        quantity: 1,
        unit_price_yuan: 2,
      });
      const polAsk = Object.values(certs().asks).find(
        (a) => a.seriesId === seriesA.id && a.status === 'open',
      )!;
      await ctx.fundFromRichest(poorIns, 500);
      const hbSale = ctx.balanceOf(holder);
      const rbBuy = ctx.balanceOf(poorIns);
      await ctx.mustOk(poorIns, 'market_buy', { item_or_offer_id: polAsk.id, quantity: 1 });
      need(ctx.balanceOf(holder) - hbSale === 200, 'policy resale price not paid to seller');
      need(rbBuy - ctx.balanceOf(poorIns) === 200, 'policy resale buyer not charged');
      need(
        certs().series[seriesA.id]!.lots.some((l) => l.holderId === poorIns && l.units === 1),
        'resold policy units did not land in new holder lots',
      );

      // Bought AFTER a loss already happened: the old loss never pays; a new loss after buying does.
      await ctx.fromPort(late, { 蔬菜: 30 });
      const lateKnown = new Set(certs().lossFacts.map((l) => l.id));
      untilGoodsLossFor(late, lateKnown);
      await ctx.mustOk(insA, 'propose_agreement', {
        template: 'policy',
        quantity: 5,
        amount_yuan: 2,
        payout_yuan: 50,
        cover_for: 'goods',
        deposit_yuan: 50,
        due_time: '10 天后',
        text: '后买的保单丙',
      });
      const seriesLate = Object.values(certs().series).find((s) => s.text === '后买的保单丙')!;
      await ctx.mustOk(late, 'market_buy', {
        item_or_offer_id: seriesLate.id,
        quantity: 2,
      });
      const oldClaim = await ctx.call(late, 'respond_agreement', {
        ref_id: seriesLate.id,
        answer: 'claim',
      });
      need(!oldClaim.ok, 'policy bought after loss paid for that old loss');
      ctx.advance(2 * HOUR_MS);
      need(
        seriesObl(seriesLate.id).length === 0,
        'auto-payout paid a loss that happened before purchase',
      );

      const afterBuyKnown = new Set(certs().lossFacts.map((l) => l.id));
      untilGoodsLossFor(late, afterBuyKnown);
      const lateClaims = seriesObl(seriesLate.id).filter(
        (o) => o.creditorId === late && o.status === 'fulfilled',
      );
      need(
        lateClaims.length > 0,
        `new loss after purchase was not auto-paid: ${seriesObl(seriesLate.id).map((o) => o.status)}`,
      );

      // Non-verifiable claim (fire policy with no fire loss on ledger): never auto-paid, refusal names court.
      await ctx.mustOk(insB, 'propose_agreement', {
        template: 'policy',
        quantity: 3,
        amount_yuan: 2,
        payout_yuan: 100,
        cover_for: 'fire',
        deposit_yuan: 100,
        due_time: '10 天后',
        text: '火灾保单测说不清的损失',
      });
      const fireSeries = Object.values(certs().series).find(
        (s) => s.text === '火灾保单测说不清的损失',
      )!;
      await ctx.mustOk(late, 'market_buy', { item_or_offer_id: fireSeries.id, quantity: 1 });
      const fireClaim = await ctx.call(late, 'respond_agreement', {
        ref_id: fireSeries.id,
        answer: 'claim',
      });
      need(
        !fireClaim.ok &&
          (fireClaim.content.includes('法院') || fireClaim.content.includes('court_case')),
        `unverifiable claim was not routed to agreement/court: ${fireClaim.content}`,
      );
      need(
        seriesObl(fireSeries.id).length === 0,
        'non-verifiable claim created an automatic payout obligation',
      );

      // Spending all available cash leaves pledged cash intact.
      await ctx.fromPort(holder, { 蔬菜: 30 });
      await ctx.fundFromRichest(insB, 500);
      await ctx.mustOk(insB, 'propose_agreement', {
        template: 'policy',
        quantity: 4,
        amount_yuan: 2,
        payout_yuan: 30,
        cover_for: 'goods',
        deposit_yuan: 30,
        due_time: '10 天后',
        text: '赔付违约测试保单',
      });
      const seriesC = Object.values(certs().series).find((s) => s.text === '赔付违约测试保单')!;
      await ctx.mustOk(holder, 'market_buy', {
        item_or_offer_id: seriesC.id,
        quantity: 1,
      });
      const insBNow = ctx.balanceOf(insB);
      await ctx.mustOk(insB, 'transfer_pay', {
        to_account: insA,
        amount_yuan: insBNow / 100,
      });
      need(ctx.balanceOf(insB) === 0, 'insurer was not drained to zero cash');
      let claimOb: string | undefined;
      for (let i = 0; i < 24 * 10 && claimOb === undefined; i += 1) {
        ctx.advance(30 * 60_000);
        claimOb = seriesObl(seriesC.id).find((o) => o.creditorId === holder)?.id;
      }
      need(claimOb !== undefined, 'no claim obligation created for underfunded insurer');
      need(
        ag().obligations[claimOb!]!.status === 'fulfilled',
        'escrow did not pay with empty issuer wallet',
      );
    },
  },
];

function shareOf(
  firm: { ownershipShares?: Readonly<Record<string, number>>; ownerAgentId: string },
  id: string,
): number {
  return firm.ownershipShares?.[id] ?? (firm.ownerAgentId === id ? 1 : 0);
}

export async function runVerifyLoops(
  options: {
    readonly seed?: string;
    readonly loopIds?: readonly string[];
    /** Sees every call as the resident made it and the receipt they got. */
    readonly onCall?: (tool: string, args: unknown, receipt: string) => void;
  } = {},
): Promise<VerifyLoopReport> {
  const selected =
    options.loopIds === undefined || options.loopIds.length === 0
      ? VERIFY_LOOP_DEFINITIONS
      : VERIFY_LOOP_DEFINITIONS.filter((loop) => options.loopIds!.includes(loop.id));

  const results: VerifyLoopResult[] = [];
  let moneyConservationOk = true;
  const seen = nothingSeen();

  for (const loop of selected) {
    const started = Date.now();
    const root = mkdtempSync(join(tmpdir(), `verify-loop-${loop.id}-`));
    // The town `residents init` founds, with nothing left out.
    const founded = townManifest(
      40,
      options.seed === undefined ? undefined : `${options.seed}:${loop.id}`,
    );
    const manifest = loop.town?.(founded) ?? founded;
    const runtime = new OpenSocietyRuntime(root, manifest);
    let moneyDeltaCents = 0;
    const ctx = new LoopContext(
      root,
      runtime,
      findWakeableAdults(runtime, 12),
      seen,
      options.onCall,
    );
    try {
      const before = ctx.totalDomesticMoneyCents();
      await loop.run(ctx);
      moneyDeltaCents = ctx.totalDomesticMoneyCents() - before;
      const faults = auditTown(runtime, root);
      if (faults.length > 0) throw new Error(`money conservation or replay: ${faults.join('; ')}`);
      results.push({
        id: loop.id,
        domain: loop.domain,
        ok: true,
        steps: ctx.steps,
        durationMs: Date.now() - started,
        moneyDeltaCents,
      });
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      if (message.includes('money conservation')) moneyConservationOk = false;
      results.push({
        id: loop.id,
        domain: loop.domain,
        ok: false,
        steps: ctx.steps,
        durationMs: Date.now() - started,
        moneyDeltaCents,
        error: message,
      });
    } finally {
      noteTown(seen, runtime);
      runtime.close();
      rmSync(root, { recursive: true, force: true });
    }
  }

  const passed = results.filter((r) => r.ok).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    moneyConservationOk,
    results,
    seen,
  };
}
