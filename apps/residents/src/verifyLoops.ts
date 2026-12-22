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
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import { auditTown, OpenSocietyRuntime } from '@aivilization/worker';
import { foundingManifest } from './operator/founding';
import { createResidentMemorySession } from './memory/memorySession';
import { loadWorkingMemory } from './memory/memoryLog';
import { executeResidentAgentTool, type ResidentAgentToolOutcome } from './residentAgentTools';
import type { TownConnection } from './townConnection';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export type VerifyLoopResult = {
  readonly id: string;
  readonly domain:
    | 'daily-life'
    | 'employment-business'
    | 'online-logistics'
    | 'household-property-bank'
    | 'outwork'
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
  readonly run: (ctx: LoopContext) => Promise<void>;
};

export type VerifyLoopReport = {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly moneyConservationOk: boolean;
  readonly results: readonly VerifyLoopResult[];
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
      conn = { endpoint: 'in-process://verify-loops', token: actorId };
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
      const dt = Math.min(30 * 60_000, until - now());
      const res = this.runtime.advanceTime(dt, `vl-adv-${++this.reqSeq}`);
      if (!res.ok) throw new Error(`advanceTime(${dt}) failed: ${res.error ?? 'unknown'}`);
    }
  }

  async call(
    actorId: string,
    toolName: string,
    args: Readonly<Record<string, unknown>> = {},
    options: { readonly useMemory?: boolean } = {},
  ): Promise<CallResult> {
    this.steps += 1;
    let raw: unknown;
    const invoke = (req: OpenToolRequest) => {
      raw = this.runtime.invoke(actorId, {
        ...req,
        requestId: req.requestId || `vl-${++this.reqSeq}`,
      });
      return Promise.resolve(raw);
    };
    const memory = options.useMemory
      ? createResidentMemorySession({
          directory: join(this.memoryDir, actorId),
          context: {
            simulationTime: this.runtime.state.world.clock.now,
            identity: { id: actorId },
          },
          memory: loadWorkingMemory(join(this.memoryDir, actorId)),
          turnId: `vl-turn-${this.steps}`,
        })
      : undefined;

    this.runtime.beginTurn(actorId);
    try {
      const out = await executeResidentAgentTool(
        { name: toolName, arguments: JSON.stringify(args) },
        this.connectionFor(actorId),
        invoke,
        memory === undefined ? {} : { memory },
      );
      this.onCall?.(toolName, args, out.content);
      return { ...out, raw };
    } finally {
      this.runtime.finishTurn(actorId, { summary: `verify-loops:${toolName}` });
    }
  }

  async mustOk(
    actorId: string,
    toolName: string,
    args: Readonly<Record<string, unknown>> = {},
    options: { readonly useMemory?: boolean } = {},
  ): Promise<CallResult> {
    const res = await this.call(actorId, toolName, args, options);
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

  async goToAndArrive(actorId: string, destination: string): Promise<void> {
    const agent = this.runtime.state.world.agents[actorId];
    if (agent?.locationId === destination) return;
    await this.mustOk(actorId, 'go_to', { destination });
    for (let i = 0; i < 8; i++) {
      this.advance(30 * 60_000);
      if (this.runtime.state.world.agents[actorId]?.locationId === destination) return;
    }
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
    });
  }

  assertMoneyConserved(beforeCents: number, label: string, maxExternalDriftCents = 0): number {
    const afterCents = this.totalDomesticMoneyCents();
    const delta = afterCents - beforeCents;
    if (maxExternalDriftCents === 0 && delta !== 0) {
      throw new Error(`money conservation violated in ${label}: delta=${delta} cents`);
    }
    if (maxExternalDriftCents > 0 && Math.abs(delta) > maxExternalDriftCents) {
      throw new Error(
        `money drift too large in ${label}: delta=${delta} cents (limit=${maxExternalDriftCents})`,
      );
    }
    return delta;
  }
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

export const VERIFY_LOOP_DEFINITIONS: readonly VerifyLoopDefinition[] = [
  {
    id: 'daily-life-cycle',
    domain: 'daily-life',
    description: 'Query market, travel, buy food, eat, sleep, and study',
    async run(ctx) {
      const actor = ctx.adult(0);
      const before = ctx.totalDomesticMoneyCents();
      await ctx.mustOk(actor, 'query_table', { topic: 'market' });
      await ctx.mustOk(actor, 'query_table', { topic: 'places' });

      const offers = Object.values(ctx.runtime.state.world.residentCommerce?.offers ?? {}).filter(
        (o) => o.active && o.sellerId !== actor && (o.shelf ?? o.maxQuantity) > 0,
      );
      if (offers.length === 0) throw new Error('no active offers found on Day 0');
      const edibleOffer =
        offers.find((o) =>
          ['大米', '面粉', '蔬菜', '大米饭', '面条', '馒头', '豆腐'].includes(o.commodity),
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
      ctx.assertMoneyConserved(before, 'daily-life-cycle', 10_000_00);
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

      const occupiedPlaces = new Set(
        Object.values(ctx.runtime.state.world.enterprises)
          .filter((e) => e.status !== 'closed' && e.placeId !== undefined)
          .map((e) => e.placeId!),
      );
      const workPlace =
        Object.values(ctx.runtime.state.world.locations).find(
          (l) => l.activityAffinities.includes('work') && !occupiedPlaces.has(l.locationId),
        )?.locationId ??
        Object.values(ctx.runtime.state.world.locations).find((l) =>
          l.activityAffinities.includes('work'),
        )?.locationId ??
        Object.keys(ctx.runtime.state.world.locations).sort()[0]!;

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

      await ctx.mustOk(founder, 'manage_enterprise', {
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
        prefer_local: true,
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

      await ctx.mustOk(founder, 'port_or_intertown_trade', {
        action: 'import',
        commodity: '大米',
        quantity: 2,
        as_enterprise_id: firm.enterpriseId,
      });
      await ctx.goToAndArrive(worker, workPlace);
      await ctx.mustOk(worker, 'work_shift', {
        action: 'start',
        firm_id: firm.enterpriseId,
        hours: 1,
      });
      ctx.advance(HOUR_MS);
      await ctx.mustOk(founder, 'manage_enterprise', {
        action: 'dividend',
        firm_id: firm.enterpriseId,
        amount_yuan: 1,
      });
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
      ctx.advance(order.arrivesAt - ctx.runtime.state.world.clock.now);
      await ctx.goToAndArrive(buyer, order.pickupLocationId);
      await ctx.mustOk(buyer, 'fulfill_order', { action: 'collect_parcel', order_id: order.id });
      const after = ctx.runtime.state.world.agents[buyer]?.inventory[onlineCommodity] ?? 0;
      if (after <= before) throw new Error('collected parcel did not reach the inventory');
    },
  },
  {
    id: 'household-property-bank',
    domain: 'household-property-bank',
    description:
      'Propose/accept loan and paid job, confirm and pay it, bank deposit, mortgage collateral guard, property query',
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
        template: 'loan',
        text: '借 50 元 3 天后还 52 元',
        amount_yuan: 50,
        repay_yuan: 52,
        due_time: '3 天后',
      });

      const openAgreements = Object.values(ctx.runtime.state.agreements?.agreements ?? {}).filter(
        (a) => a.status === 'open' && a.counterpartyId === bob,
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
        template: 'hire',
        text: '帮我打扫院子，20 元，扫完就付。',
        my_side: 'pay',
        task: '打扫院子',
        price_yuan: 20,
        place_id: place,
        due_time: '3 小时后',
      });
      const hire = Object.values(ctx.runtime.state.agreements?.agreements ?? {}).at(-1)!.id;
      await ctx.mustOk(bob, 'respond_agreement', { ref_id: hire, answer: 'accept' });
      const cash = () => ctx.runtime.state.world.agents[bob]!.balance;
      const had = cash();
      await ctx.mustOk(alice, 'respond_agreement', { ref_id: `${hire}.1`, answer: 'confirm' });
      if (cash() - had !== 2_000) throw new Error('the confirmed job was not paid');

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
      ctx.assertMoneyConserved(before, 'household-property-bank', 0);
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
      await ctx.mustOk(migrant, 'outwork_trip', {
        action: 'depart',
        destination_id: destId,
      });
      ctx.advance(2 * DAY_MS);
      await ctx.mustOk(migrant, 'outwork_trip', { action: 'return' });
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
        await ctx.mustOk(plaintiff!, 'civic_governance', {
          action: 'vote_election',
          office,
          candidate_id: person,
        });
      }
      // The first office holders sit until the count closes; then the winners take their seats.
      const elected = () =>
        seats().mayor?.holder?.residentId === mayor && seats().judge?.holder?.residentId === judge;
      for (let hours = 0; hours < 96 && !elected(); hours += 6) ctx.advance(6 * HOUR_MS);
      if (!elected())
        throw new Error(`the only candidates were not elected: ${JSON.stringify(seats())}`);

      const tax = async () =>
        (await ctx.mustOk(mayor!, 'query_table', { topic: 'gov' })).content.match(
          /^tax\.trade_percent\t[^\t]*\t([^\t]*)/mu,
        )?.[1];
      if ((await tax()) !== '5') throw new Error('trade tax is not 5% at founding');
      await ctx.mustOk(mayor!, 'civic_governance', {
        action: 'decree',
        policy_key: 'tax.trade_percent',
        policy_value: '6',
        text: '修路要用钱',
      });
      ctx.advance(3 * HOUR_MS); // A new tax is announced before it takes effect.
      if ((await tax()) !== '6') throw new Error('the decree did not change the trade tax');
      const petition = await ctx.mustOk(plaintiff!, 'civic_governance', {
        action: 'propose_bill',
        policy_key: 'market.stall_fee',
        policy_value: '3',
        text: '摊位费太高',
      });
      const billId = /bill_id=([\w-]+)/u.exec(petition.content)?.[1];
      if (billId === undefined) throw new Error(`the bill was not filed: ${petition.content}`);
      await ctx.mustOk(defendant!, 'civic_governance', {
        action: 'vote_bill',
        bill_id: billId,
        choice: 'yes',
      });

      await ctx.fundFromRichest(plaintiff!, 200);
      await ctx.fundFromRichest(defendant!, 100);
      const before = ctx.totalDomesticMoneyCents();
      await ctx.mustOk(plaintiff!, 'court_case', {
        action: 'file',
        against: defendant!,
        amount_yuan: 50,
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
      ctx.assertMoneyConserved(before, 'governance-and-court', 0);
    },
  },
  {
    id: 'memory-and-habits',
    domain: 'memory-habits',
    description: 'remember_note, recall_memory, and wait_until round-trip with strict ok',
    async run(ctx) {
      const actor = ctx.adult(9);
      const before = ctx.totalDomesticMoneyCents();
      await ctx.mustOk(
        actor,
        'remember_note',
        { text: '明天上午去集市看看大米价格', about: actor },
        { useMemory: true },
      );
      const recalled = await ctx.mustOk(
        actor,
        'recall_memory',
        { query: '大米' },
        { useMemory: true },
      );
      if (!recalled.content.includes('看看大米价格')) {
        throw new Error(`the note just written was not recalled: ${recalled.content}`);
      }
      const wait = await ctx.mustOk(actor, 'wait_until', {
        until_time: '明天 08:00',
        summary: '等待明天集市开市',
      });
      if (!wait.content.includes('等待')) {
        throw new Error(`unexpected wait_until receipt: ${wait.content}`);
      }
      ctx.assertMoneyConserved(before, 'memory-and-habits', 0);
    },
  },
];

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

  for (const loop of selected) {
    const started = Date.now();
    const root = mkdtempSync(join(tmpdir(), `verify-loop-${loop.id}-`));
    // The town `residents init` founds, with nothing left out.
    const manifest = foundingManifest({
      count: '40',
      ...(options.seed === undefined ? {} : { seed: `${options.seed}:${loop.id}` }),
    });
    const runtime = new OpenSocietyRuntime(root, manifest);
    let moneyDeltaCents = 0;
    const ctx = new LoopContext(root, runtime, findWakeableAdults(runtime, 12), options.onCall);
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
  };
}
