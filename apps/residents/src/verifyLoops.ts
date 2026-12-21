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
import { AI_NATIVE_TOOL_SET, executeAiNativeTool } from './residentAgentToolsAiNative';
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
            toolSet: AI_NATIVE_TOOL_SET,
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
    if (!res.ok) {
      throw new Error(`${toolName}(${JSON.stringify(args)}) failed: ${res.content}`);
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
    await this.call(richest, 'transfer_pay', {
      to_account: targetId,
      amount_yuan: Math.ceil(needed / 100),
      note: 'verify-loops funding',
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

      const places = Object.keys(ctx.runtime.state.world.locations).sort();
      const current = ctx.runtime.state.world.agents[actor]?.locationId;
      const targetPlace = places.find((p) => p !== current) ?? places[0]!;
      await ctx.goToAndArrive(actor, targetPlace);

      const offers = Object.values(ctx.runtime.state.world.residentCommerce?.offers ?? {}).filter(
        (o) => o.active && o.maxQuantity > 0,
      );
      if (offers.length > 0) {
        const offer = offers[0]!;
        if (offer.placeId !== undefined) await ctx.goToAndArrive(actor, offer.placeId);
        await ctx.fundFromRichest(actor, Math.max(20, Math.ceil((offer.unitPrice * 2) / 100)));
        const buy = await ctx.call(actor, 'market_buy', {
          item_or_offer_id: offer.id,
          quantity: 1,
        });
        if (buy.capability !== 'ai.trade') {
          throw new Error(`market_buy did not route to ai.trade: ${buy.content}`);
        }
        await ctx.call(actor, 'eat_or_use', { item: offer.commodity, quantity: 1 });
      }

      const sleep = await ctx.call(actor, 'sleep_or_rest', { action: 'sleep', hours: 2 });
      if (sleep.capability !== 'ai.live') {
        throw new Error(`sleep_or_rest did not route to ai.live: ${sleep.content}`);
      }
      ctx.advance(2 * HOUR_MS);

      const doc = await ctx.call(actor, 'health_or_study', { action: 'study', hours: 1 });
      if (doc.capability !== 'ai.live') {
        throw new Error(`health_or_study did not route to ai.live: ${doc.content}`);
      }
      ctx.advance(HOUR_MS);
      ctx.assertMoneyConserved(before, 'daily-life-cycle', 10_000_00);
    },
  },
  {
    id: 'employment-and-startup',
    domain: 'employment-business',
    description:
      'Query jobs, apply, work shift, found enterprise, set shop policy, import, dividend',
    async run(ctx) {
      const worker = ctx.adult(1);
      const founder = ctx.adult(2);
      const jobsRes = await ctx.mustOk(worker, 'query_table', { topic: 'jobs' });
      if (!jobsRes.content.includes('<system>topic=jobs')) {
        throw new Error(`missing jobs TSV footer: ${jobsRes.content}`);
      }

      const workPlaces = Object.keys(ctx.runtime.state.world.locations).sort();
      const firstFirm = Object.values(ctx.runtime.state.world.enterprises)[0];
      const targetFirmId = firstFirm?.enterpriseId ?? 'firm-missing';
      const apply = await ctx.call(worker, 'job_employment', {
        action: 'apply',
        firm_id: targetFirmId,
      });
      if (apply.capability !== 'ai.business') {
        throw new Error(`job_employment did not route to ai.business: ${apply.content}`);
      }

      await ctx.fundFromRichest(founder, 500);
      const found = await ctx.call(founder, 'manage_enterprise', {
        action: 'found',
        firm_name: '验证杂货铺',
        place_id: workPlaces[0]!,
        industry_tag: 'retail',
      });
      if (found.capability !== 'ai.business') {
        throw new Error(`manage_enterprise(found) failed to route`);
      }

      const firm = Object.values(ctx.runtime.state.world.enterprises).find(
        (e) => e.ownerAgentId === founder,
      );
      if (firm !== undefined) {
        await ctx.call(founder, 'set_shop_policy', {
          firm_id: firm.enterpriseId,
          auto_restock: true,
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
        await ctx.call(founder, 'port_or_intertown_trade', {
          action: 'import',
          commodity: '大米',
          quantity: 2,
          as_enterprise_id: firm.enterpriseId,
        });
        await ctx.call(founder, 'work_shift', {
          action: 'start',
          hours: 1,
          firm_id: firm.enterpriseId,
        });
        ctx.advance(HOUR_MS);
        await ctx.call(founder, 'manage_enterprise', {
          action: 'dividend',
          firm_id: firm.enterpriseId,
          amount_yuan: 1,
        });
      }
      await ctx.call(worker, 'job_employment', { action: 'claim_wage', firm_id: targetFirmId });
    },
  },
  {
    id: 'online-and-gig-logistics',
    domain: 'online-logistics',
    description: 'Remote online market_buy + fulfill_order contract verification',
    async run(ctx) {
      const buyer = ctx.adult(3);
      await ctx.fundFromRichest(buyer, 100);
      const offers = Object.values(ctx.runtime.state.world.residentCommerce?.offers ?? {}).filter(
        (o) => o.active && o.maxQuantity > 0,
      );
      if (offers.length > 0) {
        const offer = offers[0]!;
        const buy = await ctx.call(buyer, 'market_buy', {
          item_or_offer_id: offer.id,
          quantity: 1,
          online: true,
        });
        if (buy.capability !== 'ai.trade') {
          throw new Error(`online market_buy did not route to ai.trade`);
        }
      }
      const orderProbe = await ctx.call(buyer, 'fulfill_order', {
        action: 'confirm_receipt',
        order_id: 'order-missing',
      });
      if (orderProbe.capability !== 'ai.trade') {
        throw new Error(`fulfill_order did not route to ai.trade`);
      }
      const gigs = await ctx.mustOk(buyer, 'query_table', { topic: 'online' });
      if (!gigs.content.includes('<system>topic=online')) {
        throw new Error(`missing online TSV footer`);
      }
    },
  },
  {
    id: 'household-property-bank',
    domain: 'household-property-bank',
    description: 'Propose/respond loan agreement, bank deposit, property operations',
    async run(ctx) {
      const alice = ctx.adult(4);
      const bob = ctx.adult(5);
      const before = ctx.totalDomesticMoneyCents();
      await ctx.fundFromRichest(alice, 200);

      const prop = await ctx.call(alice, 'propose_agreement', {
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
      if (openAgreements.length > 0) {
        const resp = await ctx.call(bob, 'respond_agreement', {
          ref_id: openAgreements[0]!.id,
          decision: 'accept',
        });
        if (resp.capability !== 'ai.respond') {
          throw new Error(`respond_agreement did not route to ai.respond`);
        }
      }

      const bankQuery = await ctx.mustOk(alice, 'query_table', { topic: 'bank' });
      if (!bankQuery.content.includes('<system>topic=bank')) {
        throw new Error(`missing bank TSV footer`);
      }
      const dep = await ctx.call(alice, 'bank_account', { action: 'deposit', amount_yuan: 10 });
      if (dep.capability !== 'ai.bank') {
        throw new Error(`bank_account(deposit) did not route to ai.bank`);
      }
      const propQuery = await ctx.mustOk(alice, 'query_table', { topic: 'property' });
      if (!propQuery.content.includes('<system>topic=property')) {
        throw new Error(`missing property TSV footer`);
      }
      const propAct = await ctx.call(alice, 'manage_property', {
        action: 'upgrade_home',
        parcel_id: 'parcel-missing',
      });
      if (propAct.capability !== 'ai.property') {
        throw new Error(`manage_property did not route to ai.property`);
      }
      ctx.assertMoneyConserved(before, 'household-property-bank', 0);
    },
  },
  {
    id: 'outwork-trip',
    domain: 'outwork',
    description: 'Depart for outwork, advance time, and return with pro-rata settlement',
    async run(ctx) {
      const migrant = ctx.adult(6);
      const depart = await ctx.call(migrant, 'outwork_trip', { action: 'depart' });
      if (depart.capability !== 'ai.live') {
        throw new Error(`outwork_trip(depart) did not route to ai.live`);
      }
      ctx.advance(2 * DAY_MS);
      const ret = await ctx.call(migrant, 'outwork_trip', { action: 'return' });
      if (ret.capability !== 'ai.live') {
        throw new Error(`outwork_trip(return) did not route to ai.live`);
      }
    },
  },
  {
    id: 'governance-and-court',
    domain: 'governance-court',
    description: 'Stand/vote governance + file_case/rule_case court flow',
    async run(ctx) {
      const citizen = ctx.adult(7);
      const peer = ctx.adult(8);
      const govTable = await ctx.mustOk(citizen, 'query_table', { topic: 'gov' });
      if (!govTable.content.includes('<system>topic=gov')) {
        throw new Error(`missing gov TSV footer`);
      }
      const stand = await ctx.call(citizen, 'civic_governance', {
        action: 'stand',
        office: 'mayor',
      });
      if (stand.capability !== 'ai.gov') {
        throw new Error(`civic_governance(stand) did not route to ai.gov`);
      }
      const vote = await ctx.call(peer, 'civic_governance', {
        action: 'vote_election',
        office: 'mayor',
        candidate_id: citizen,
      });
      if (vote.capability !== 'ai.gov') {
        throw new Error(`civic_governance(vote_election) did not route to ai.gov`);
      }
      const file = await ctx.call(peer, 'court_case', {
        action: 'file_case',
        target_id: citizen,
        text: '测试立案纠纷',
      });
      if (file.capability !== 'ai.gov') {
        throw new Error(`court_case(file_case) did not route to ai.gov`);
      }
      const rule = await ctx.call(citizen, 'court_case', {
        action: 'rule_case',
        target_id: 'case-missing',
        text: '驳回',
        remedies: [{ kind: 'dismiss' }],
      });
      if (rule.capability !== 'ai.gov') {
        throw new Error(`court_case(rule_case) did not route to ai.gov`);
      }
    },
  },
  {
    id: 'memory-and-habits',
    domain: 'memory-habits',
    description: 'remember_note, recall_memory, manage_habit, and wait_until round-trip',
    async run(ctx) {
      const actor = ctx.adult(9);
      const before = ctx.totalDomesticMoneyCents();
      await ctx.mustOk(
        actor,
        'remember_note',
        { text: '明天上午去集市看看大米价格', about_people: actor },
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
      const habit = await ctx.call(actor, 'manage_habit', {
        action: 'set',
        kind: 'eat',
        summary: '饿了吃米饭',
      });
      if (habit.capability !== 'ai.habit') {
        throw new Error(`manage_habit did not route to ai.habit`);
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
    const runtime = new OpenSocietyRuntime(root, manifest, undefined, { toolSet: 'ai-native' });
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
