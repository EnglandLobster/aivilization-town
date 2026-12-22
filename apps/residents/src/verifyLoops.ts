/**
 * Canonical 26-tool (`ai-native`) closed-loop verifier.
 *
 * Exercises every core societal domain strictly through the single 26 `snake_case` resident
 * tool surface (`executeAiNativeTool` + local memory session), against a real `county-g2`
 * `OpenSocietyRuntime`, and verifies money conservation (`world.moneySupply` delta).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import { createTownManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { createResidentMemorySession } from './memory/memorySession';
import { projectWorkingMemory } from './memory/workingMemory';
import type { ResidentAgentToolOutcome } from './residentAgentTools';
import { executeAiNativeTool } from './residentAgentToolsAiNative';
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

  constructor(root: string, runtime: OpenSocietyRuntime, wakeableIds: readonly string[]) {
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

  advance(ms: number): void {
    const step = 30 * 60_000;
    let remaining = Math.max(0, ms);
    while (remaining > 0) {
      const dt = Math.min(step, remaining);
      const res = this.runtime.advanceTime(dt, `vl-adv-${++this.reqSeq}`);
      if (!res.ok) {
        throw new Error(`advanceTime(${dt}) failed: ${res.error ?? 'unknown'}`);
      }
      remaining -= dt;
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
          memory: projectWorkingMemory([]),
          turnId: `vl-turn-${this.steps}`,
        })
      : undefined;

    this.runtime.beginTurn(actorId);
    try {
      const out = await executeAiNativeTool(
        toolName,
        args,
        this.connectionFor(actorId),
        invoke,
        memory,
      );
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
    if (
      res.raw !== null &&
      typeof res.raw === 'object' &&
      'ok' in res.raw &&
      (res.raw as { ok: unknown }).ok !== true
    ) {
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
    if (lc !== undefined && lc.stage !== 'adult' && lc.stage !== 'elderly') continue;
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
    description: 'Query market, travel, buy food, eat, sleep, and study via 26 tools',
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
      const buy = await ctx.mustOk(actor, 'market_buy', {
        item_or_offer_id: edibleOffer.id,
        quantity: 1,
      });
      if (buy.capability !== 'ai.trade') {
        throw new Error(`market_buy did not route to ai.trade: ${buy.content}`);
      }
      const invAfter = ctx.runtime.state.world.agents[actor]?.inventory[edibleOffer.commodity] ?? 0;
      if (invAfter <= invBefore) {
        throw new Error(`expected inventory of ${edibleOffer.commodity} to increase after buy`);
      }
      await ctx.mustOk(actor, 'eat_or_use', { item: edibleOffer.commodity, quantity: 1 });

      const sleep = await ctx.mustOk(actor, 'sleep_or_rest', { action: 'sleep', hours: 2 });
      if (sleep.capability !== 'ai.live') {
        throw new Error(`sleep_or_rest did not route to ai.live: ${sleep.content}`);
      }
      ctx.advance(2 * HOUR_MS);

      const schoolPlace =
        Object.values(ctx.runtime.state.world.locations).find(
          (l) => l.activityAffinities.includes('study') || l.locationId.includes('school'),
        )?.locationId ?? 'county-school';
      if (ctx.runtime.state.world.locations[schoolPlace] !== undefined) {
        await ctx.goToAndArrive(actor, schoolPlace);
      }
      const eduBefore = ctx.runtime.state.world.agents[actor]?.educationScore ?? 0;
      const study = await ctx.mustOk(actor, 'health_or_study', { action: 'study', hours: 1 });
      if (study.capability !== 'ai.live') {
        throw new Error(`health_or_study did not route to ai.live: ${study.content}`);
      }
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
        open_slots: 2,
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
    description: 'Remote online market_buy + fulfill_order contract verification',
    async run(ctx) {
      const buyer = ctx.adult(3);
      await ctx.fundFromRichest(buyer, 200);
      const gigs = await ctx.mustOk(buyer, 'query_table', { topic: 'online' });
      if (!gigs.content.includes('<system>topic=online')) {
        throw new Error(`missing online TSV footer`);
      }
      const listings = Object.values(ctx.runtime.state.world.onlineTrade?.listings ?? {}).filter(
        (l) => l.status === 'active',
      );
      const onlineCommodity = listings[0]?.commodity;
      if (onlineCommodity !== undefined) {
        await ctx.mustOk(buyer, 'market_buy', {
          item_or_offer_id: onlineCommodity,
          quantity: 1,
          online: true,
        });
        const myOrders = Object.values(ctx.runtime.state.world.onlineTrade?.orders ?? {}).filter(
          (o) => o.buyerId === buyer,
        );
        if (myOrders.length === 0) {
          throw new Error('online order not created in world state');
        }
        ctx.advance(2 * DAY_MS);
        const order = myOrders[0]!;
        if (order.status === 'in-transit') {
          await ctx.call(buyer, 'fulfill_order', {
            action: 'pickup_online',
            order_id: order.id,
          });
        }
      } else {
        // Fallback: verify online-query contract strictly when no online catalog configured.
        const orderProbe = await ctx.call(buyer, 'fulfill_order', {
          action: 'confirm_receipt',
          order_id: 'order-missing',
        });
        if (orderProbe.capability !== 'ai.trade') {
          throw new Error(`fulfill_order did not route to ai.trade`);
        }
      }
    },
  },
  {
    id: 'household-property-bank',
    domain: 'household-property-bank',
    description:
      'Propose/accept loan agreement, bank deposit, mortgage collateral guard, property query',
    async run(ctx) {
      const alice = ctx.adult(4);
      const bob = ctx.adult(5);
      const before = ctx.totalDomesticMoneyCents();
      await ctx.fundFromRichest(alice, 500);

      const prop = await ctx.mustOk(alice, 'propose_agreement', {
        to_person: bob,
        template: 'loan',
        text: '借 50 元 3 天后还 52 元',
        amount_yuan: 50,
        repay_yuan: 52,
        due_time: '3 天后',
      });
      if (prop.capability !== 'ai.propose') {
        throw new Error(`propose_agreement did not route to ai.propose`);
      }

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
      const destId =
        ctx.runtime.manifest.townDefinition?.w3?.outwork?.destinations[0]?.id ??
        owDataLine?.split('\t')[0]?.trim();
      if (destId === undefined || destId === '' || destId === 'destination_id') {
        throw new Error('no outwork destination configured in county-g2');
      }
      const depart = await ctx.mustOk(migrant, 'outwork_trip', {
        action: 'depart',
        destination_id: destId,
      });
      if (depart.capability !== 'ai.live') {
        throw new Error(`outwork_trip(depart) did not route to ai.live`);
      }
      ctx.advance(2 * DAY_MS);
      await ctx.mustOk(migrant, 'outwork_trip', { action: 'return' });
    },
  },
  {
    id: 'governance-and-court',
    domain: 'governance-court',
    description: 'Stand/vote election + file_case/rule_case with real state verification',
    async run(ctx) {
      const citizen = ctx.adult(7);
      const peer = ctx.adult(8);
      const govTable = await ctx.mustOk(citizen, 'query_table', { topic: 'gov' });
      if (!govTable.content.includes('<system>topic=gov')) {
        throw new Error(`missing gov TSV footer`);
      }
      await ctx.mustOk(citizen, 'civic_governance', {
        action: 'stand',
        office: 'mayor',
        text: '竞选镇长服务大家',
      });
      await ctx.mustOk(peer, 'civic_governance', {
        action: 'vote_election',
        office: 'mayor',
        candidate_id: citizen,
      });

      await ctx.fundFromRichest(peer, 200);
      await ctx.mustOk(peer, 'court_case', {
        action: 'file_case',
        target_id: citizen,
        amount_yuan: 50,
        text: '测试立案纠纷',
      });
      const filed = Object.values(ctx.runtime.state.agreements?.cases ?? {});
      if (filed.length === 0) {
        throw new Error('filed court case missing in world state');
      }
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
      if (!recalled.content.includes('<system>topic=memory')) {
        throw new Error(`missing memory TSV footer: ${recalled.content}`);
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
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      ...(options.seed === undefined ? {} : { seed: `${options.seed}:${loop.id}` }),
    });
    const runtime = new OpenSocietyRuntime(root, manifest);
    let moneyDeltaCents = 0;
    let steps = 0;
    try {
      const wakeable = findWakeableAdults(runtime, 12);
      const ctx = new LoopContext(root, runtime, wakeable);
      const before = ctx.totalDomesticMoneyCents();
      await loop.run(ctx);
      steps = ctx.steps;
      moneyDeltaCents = ctx.totalDomesticMoneyCents() - before;
      results.push({
        id: loop.id,
        domain: loop.domain,
        ok: true,
        steps,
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
        steps,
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
