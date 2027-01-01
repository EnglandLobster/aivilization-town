/**
 * What a loop of `verifyLoops.ts` has in hand: a town, its people, and the calls they make in it
 * through the same entry a resident's model uses. Every call is tried out first (`tryOut.ts`).
 */
import { join } from 'node:path';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  isTownTool,
  type OpenSocietyManifest,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { freightFor } from '@aivilization/world';
import { layoutResidentBrief } from './brainInput/residentBrief';
import { createResidentMemorySession } from './memory/memorySession';
import { loadWorkingMemory } from './memory/memoryLog';
import { prepareResidentMemoryGraph } from './memory/shadowRecall';
import { noteHeld, type Seen } from './offlineSeen';
import {
  executeResidentAgentTool,
  MEMORY_TOOLS,
  type ResidentAgentToolOutcome,
} from './residentAgentTools';
import { inProcessConnection } from './residentRoutes';
import type { TownConnection } from './townConnection';
import type { TryOut, Wrong } from './rehearsal/tryOut';

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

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

type CallResult = ResidentAgentToolOutcome & { readonly raw: unknown };

export class LoopContext {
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
    private readonly tryOut: TryOut,
    private readonly wrongs: Wrong[],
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
      this.wrongs.push(...this.tryOut.look(this.runtime, actorId, req));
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
        { debugFeedback: true, ...(memory === undefined ? {} : { memory }) },
      );
      this.onCall?.(toolName, args, out.content);
      // What they have beside the town's tools: their memory, and what they say of the town.
      if (!isTownTool(toolName) && out.ok) this.tryOut.note(toolName, args);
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
  /** Pays somebody for nothing in particular, and says which payment it was. */
  async gives(from: string, to: string, amount_yuan = 5): Promise<string> {
    await this.mustOk(from, 'transfer_pay', { to_account: to, amount_yuan, for_id: 'none' });
    return `T${Object.values(this.runtime.state.world.residentCommerce!.receipts!).at(-1)!.no}`;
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

export function mustHave<T>(value: T | undefined | null, what: string): NonNullable<T> {
  if (value === undefined || value === null) throw new Error(what);
  return value as NonNullable<T>;
}

export function findWakeableAdults(runtime: OpenSocietyRuntime, minCount = 12): string[] {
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

/** Grown people without a job or a firm, in one order: two who build, then those they may hire. */
export function buildersIn({ initialWorld }: OpenSocietyManifest): readonly string[] {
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

export const withHome = (manifest: OpenSocietyManifest): readonly string[] =>
  buildersIn(manifest).filter(
    (id) => manifest.initialWorld.agents[id]?.residenceLocationId != null,
  );
