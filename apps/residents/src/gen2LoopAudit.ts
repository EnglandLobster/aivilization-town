/**
 * Deterministic end-to-end audit of generation-2 life and business loops (`county-g2`).
 *
 * Every loop drives scripted residents strictly through the generation-2 resident surface
 * (`look`, `do`, `go`, `say`, `propose`, `respond`, `give`, `appeal`, `habit`, `note`, `wait`) —
 * never the `town` or `org` command tree — on a real founded `county-g2` town (`OpenSocietyRuntime`)
 * without calling any LLM. It checks both reachability through menus/tools and account correctness
 * (personal pocket vs. enterprise ledger, money conservation).
 *
 * Evidence level: deterministic script against a real founded town; proves mechanism reachability
 * and accounting invariants, not autonomous model behaviour.
 */
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type { ChatCompletionClient } from '@aivilization/llm';
import {
  ageDaysOf,
  courtFactsFor,
  createTownManifest,
  digest,
  dueResidents,
  guardianOfWard,
  legalCapacityOf,
  lightMindOf,
  visiblyHungry,
  wardsWithoutMind,
  OpenSocietyRuntime,
  townV2LifeFeatures,
} from '@aivilization/worker';
import {
  createInitialLeisureState,
  createInitialTownRules,
  practiceHoursOf,
  propertyRegistryOf,
  readAgentLaborCapacity,
  writeLeisureState,
  writeTownRulesState,
  readW3CityProjection,
  serviceStateOf,
  TOWN_PARTY,
  townDefinitionReference,
  type TownDefinition,
} from '@aivilization/world';
import { executeG2Tool } from './residentAgentToolsG2';
import { runResidentAgentWake } from './residentAgentWake';
import { GEN2_COMMONS_OUTWORK_LOOPS } from './gen2CommonsOutworkLoops';
import { GEN2_W3_LOOPS } from './gen2W3Loops';
import { GEN2_FISCAL_LOOP_DEFINITIONS } from './gen2FiscalLoops';
import { GEN2_SERVICE_LOOPS } from './gen2ServiceLoops';
import { GEN2_DEMAND_LOOPS } from './gen2DemandLoops';
import { GEN2_DEMAND_ACCOUNTS_SERVICE_LOOPS } from './gen2DemandAccountsServiceLoops';
import { GEN2_INDUSTRY_LOOPS } from './gen2IndustryLoops';
import { GEN2_EBIKE_LOOPS } from './gen2EbikeLoops';
import { GEN2_LEISURE_LOOPS } from './gen2LeisureLoops';
import { GEN2_MARKET_DAY_LOOPS } from './gen2MarketDayLoops';
import { GEN2_ONLINE_TRADE_LOOPS } from './gen2OnlineTradeLoops';
import { GEN2_RENQING_LOOPS } from './gen2RenqingLoops';
import type { TownConnection } from './townConnection';

export type LoopSeverity = 'P0' | 'P1' | 'P2';

export type KnownLoopGap = {
  readonly id: string;
  readonly severity: LoopSeverity;
  readonly domain: string;
  readonly summary: string;
  readonly rootCause: string;
  readonly remedy: string;
};

/**
 * Registered breakpoints discovered by the life & business loop audit and pending fix.
 * When a fix lands, the checker reports `fixed-gap` so the gap can be removed and promoted
 * into a strict regression gate without breaking CI during transition.
 */
export const KNOWN_GEN2_LOOP_GAPS: readonly KnownLoopGap[] = [];

const GAPS_BY_ID = new Map(KNOWN_GEN2_LOOP_GAPS.map((gap) => [gap.id, gap]));

export type LoopStepRecord = {
  readonly step: string;
  readonly ok: boolean;
  readonly detail: string;
};

export type LoopOutcome = 'passed' | 'known-gap' | 'fixed-gap' | 'failed';

export type LoopAuditResult = {
  readonly id: string;
  readonly domain: string;
  readonly title: string;
  readonly role: string;
  readonly outcome: LoopOutcome;
  readonly knownGapId?: string;
  readonly severity?: LoopSeverity;
  readonly brokenAtStep?: string;
  readonly reason?: string;
  readonly steps: readonly LoopStepRecord[];
};

export type Gen2LoopAuditReport = {
  readonly profile: 'county-g2';
  readonly seed: string;
  readonly total: number;
  readonly passed: number;
  readonly knownGaps: number;
  readonly fixedGaps: number;
  readonly failed: number;
  readonly results: readonly LoopAuditResult[];
};

type MenuItem = { readonly handle: string; readonly label: string };
type G2CallOutcome = {
  readonly ok: boolean;
  readonly capability?: string;
  readonly parsed: Record<string, unknown> | undefined;
  readonly raw: string;
  readonly error?: string;
};

const HOUR_MS = 3_600_000;

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function parseMenuLines(lines: readonly string[]): MenuItem[] {
  const items: MenuItem[] = [];
  for (const line of lines) {
    const match = /^\[(h[a-z0-9]+)\]\s*(.+)$/u.exec(line);
    if (match !== null) items.push({ handle: match[1]!, label: match[2]! });
  }
  return items;
}

/**
 * A deterministic resident harness restricted strictly to generation-2 tools (never `town`/`org`).
 */
export class Gen2Harness {
  readonly runtime: OpenSocietyRuntime;
  readonly dir: string;
  private readonly steps: LoopStepRecord[] = [];
  private seq = 0;
  private pageSeq = 0;

  constructor(
    seed: string,
    options: {
      readonly vitality?: boolean;
      readonly count?: 40 | 150 | 300;
      readonly withoutLife?: boolean;
      readonly customizeDefinition?: (definition: TownDefinition) => TownDefinition;
    } = {},
  ) {
    this.dir = mkdtempSync(join(tmpdir(), 'g2-loop-audit-'));
    const life = townV2LifeFeatures(1);
    const baseManifest = createTownManifest({
      profile: 'county-g2',
      count: options.count ?? 40,
      seed,
      // The minimal body group keeps walking/working for menus while skipping the optional
      // nearby/mood/ledger/social layers whose per-tick physiology costs dominate a month advance.
      ...(options.withoutLife === true
        ? {
            body: life.body,
            routines: life.routines,
            interrupts: life.interrupts,
            readableTime: life.readableTime,
          }
        : life),
      // A town whose bodies can die (as `pnpm residents init` founds county-g2): wills need it.
      ...(options.vitality === true ? { vitality: true } : {}),
    });
    const customDef =
      options.customizeDefinition === undefined || baseManifest.townDefinition === undefined
        ? undefined
        : options.customizeDefinition(baseManifest.townDefinition);
    const manifest =
      customDef === undefined
        ? baseManifest
        : {
            ...baseManifest,
            townDefinition: customDef,
            enabledG2Features: [
              ...new Set([
                ...(baseManifest.enabledG2Features ?? []),
                ...(customDef.gen2?.activities !== undefined ? (['gathering-v1'] as const) : []),
                ...(customDef.gen2?.renqing !== undefined ? (['renqing-customs-v1'] as const) : []),
              ]),
            ],
            enabledW2bFeatures: [
              ...new Set([
                ...(baseManifest.enabledW2bFeatures ?? []),
                ...(customDef.w2b?.commerce?.bundles !== undefined
                  ? (['bundles-v1'] as const)
                  : []),
              ]),
            ],
            enabledW3Features: [
              ...new Set([
                ...(baseManifest.enabledW3Features ?? []),
                ...(customDef.w3?.constitution !== undefined
                  ? (['constitution-grammar-v1'] as const)
                  : []),
                ...(customDef.w3?.publicDebt !== undefined ? (['public-debt-v1'] as const) : []),
                ...(customDef.w3?.patents !== undefined ? (['patents-v1'] as const) : []),
              ]),
            ],
            provenance: {
              ...baseManifest.provenance,
              townDefinition: townDefinitionReference(customDef),
            },
            ...(customDef.gen2?.activities !== undefined
              ? {
                  initialWorld: writeLeisureState(
                    writeTownRulesState(
                      baseManifest.initialWorld,
                      createInitialTownRules(
                        [
                          ...(customDef.gen2.townRules?.rules ?? []).map((rule) => ({
                            ruleId: rule.key,
                            value: structuredClone(rule.defaultValue),
                          })),
                          ...((customDef.gen2.townRules?.rules ?? []).some(
                            (rule) => rule.key === 'leisure.stakes',
                          )
                            ? []
                            : [
                                {
                                  ruleId: 'leisure.stakes',
                                  value: {
                                    mode: customDef.gen2.activities.game.initialRules.mode,
                                    maxStakeCents:
                                      customDef.gen2.activities.game.initialRules.maxStakeCents,
                                  },
                                },
                              ]),
                        ],
                        baseManifest.initialWorld.clock.now,
                      ),
                    ),
                    createInitialLeisureState(
                      customDef.gen2.activities,
                      baseManifest.initialWorld.clock.now,
                    ),
                  ),
                }
              : {}),
          };
    this.runtime = new OpenSocietyRuntime(this.dir, manifest);
  }

  close(): void {
    this.runtime.close();
    rmSync(this.dir, { recursive: true, force: true });
  }

  record(step: string, ok: boolean, detail: string): void {
    this.steps.push({ step, ok, detail });
  }

  recordedSteps(): readonly LoopStepRecord[] {
    return [...this.steps];
  }

  /** Execute one generation-2 tool call; `town` and `org` are explicitly forbidden. */
  async g2(
    actorId: string,
    toolName: string,
    args: Readonly<Record<string, unknown>>,
    requestId?: string,
  ): Promise<G2CallOutcome> {
    if (toolName === 'town' || toolName === 'org')
      throw new Error(`forbidden-tree-tool:${toolName}`);
    const dummyConnection: TownConnection = {
      endpoint: 'in-process://loop-audit',
      token: actorId,
    };
    const invoke = (request: OpenToolRequest) => {
      const result = this.runtime.invoke(actorId, {
        ...request,
        requestId: requestId ?? `loop-${++this.seq}`,
      });
      return Promise.resolve(result);
    };
    this.runtime.beginTurn(actorId);
    try {
      const outcome = await executeG2Tool(toolName, args, dummyConnection, invoke);
      const parsed = parseJsonObject(outcome.content);
      const error =
        typeof parsed?.error === 'string' ? parsed.error : outcome.ok ? undefined : outcome.content;
      return {
        ok: outcome.ok,
        ...(outcome.capability === undefined ? {} : { capability: outcome.capability }),
        parsed,
        raw: outcome.content,
        ...(error === undefined ? {} : { error }),
      };
    } finally {
      this.runtime.finishTurn(actorId, { summary: 'loop-audit' });
    }
  }

  async look(
    actorId: string,
    options: { readonly app?: string; readonly more?: boolean } = {},
  ): Promise<{
    readonly ok: boolean;
    readonly items: readonly MenuItem[];
    readonly lines: readonly string[];
    readonly raw: string;
  }> {
    const args: Record<string, unknown> = {};
    if (options.app !== undefined) args.app = options.app;
    if (options.more !== undefined) args.more = options.more;
    const lines: string[] = [];
    let raw = '';
    let cursor: string | undefined;
    let pages = 0;
    let ok = true;
    do {
      const res = await this.g2(
        actorId,
        'look',
        cursor === undefined ? args : { ...args, cursor },
        `look-page-${++this.pageSeq}`,
      );
      if (!res.ok && pages === 0) return { ok: false, items: [], lines: [], raw: res.raw };
      ok = res.ok;
      raw = raw === '' ? res.raw : `${raw}\n${res.raw}`;
      const data = res.parsed?.data as
        | { readonly menu?: readonly string[]; readonly nextCursor?: unknown }
        | undefined;
      if (Array.isArray(data?.menu))
        lines.push(...data.menu.filter((entry): entry is string => typeof entry === 'string'));
      cursor =
        options.more === true && typeof data?.nextCursor === 'string' ? data.nextCursor : undefined;
      pages++;
    } while (cursor !== undefined && pages < 60);
    return { ok, items: parseMenuLines(lines), lines, raw };
  }

  /** Collect every menu item visible to `actorId` across `此地` and all 6 apps. */
  async lookEverywhere(
    actorId: string,
  ): Promise<readonly (MenuItem & { readonly where: string })[]> {
    const apps = [undefined, '市集', '银行', '职场', '政务', '外地', '组织', '网购'] as const;
    const all: (MenuItem & { readonly where: string })[] = [];
    for (const app of apps) {
      const menu = await this.look(actorId, { ...(app === undefined ? {} : { app }), more: true });
      for (const item of menu.items) all.push({ ...item, where: app ?? '此地' });
    }
    return all;
  }

  async pickAndDo(
    actorId: string,
    input: {
      readonly step: string;
      readonly app?: string;
      readonly more?: boolean;
      readonly match: RegExp;
      readonly quantity?: string;
      readonly amount?: string;
      readonly maxPrice?: string;
      readonly to?: string;
      readonly when?: string;
      readonly text?: string;
    },
  ): Promise<{ readonly ok: boolean; readonly item?: MenuItem; readonly outcome?: G2CallOutcome }> {
    const menu = await this.look(actorId, {
      ...(input.app === undefined ? {} : { app: input.app }),
      ...(input.more === undefined ? {} : { more: input.more }),
    });
    const item = menu.items.find((candidate) => input.match.test(candidate.label));
    if (item === undefined) {
      this.record(
        input.step,
        false,
        `菜单(${input.app ?? '此地'})未找到匹配 ${String(input.match)}；现有 ${menu.items.length} 项：${menu.lines.slice(0, 4).join(' | ')}`,
      );
      return { ok: false };
    }
    const doArgs: Record<string, unknown> = { handle: item.handle };
    if (input.app !== undefined) doArgs.app = input.app;
    if (input.quantity !== undefined) doArgs.quantity = input.quantity;
    if (input.amount !== undefined) doArgs.amount = input.amount;
    if (input.maxPrice !== undefined) doArgs.maxPrice = input.maxPrice;
    if (input.to !== undefined) doArgs.to = input.to;
    if (input.when !== undefined) doArgs.when = input.when;
    if (input.text !== undefined) doArgs.text = input.text;
    const outcome = await this.g2(actorId, 'do', doArgs);
    this.record(
      input.step,
      outcome.ok,
      outcome.ok
        ? `[${item.handle}] ${item.label}`
        : `[${item.handle}] ${item.label} -> 失败: ${outcome.error ?? outcome.raw}`,
    );
    return { ok: outcome.ok, item, outcome };
  }

  /**
   * A job seeker applies from 职场 (an offer to the owner) and the owner answers it with `respond`.
   * True when both steps went through.
   */
  async applyAndAnswer(
    applicant: string,
    match: RegExp,
    owner: string,
    answer: 'accept' | 'decline',
  ): Promise<boolean> {
    const apply = await this.pickAndDo(applicant, {
      step: `${applicant} 在职场应聘`,
      app: '职场',
      more: true,
      match,
    });
    const ref = (apply.outcome?.parsed?.data as { proposed?: string } | undefined)?.proposed;
    if (!apply.ok || ref === undefined) return false;
    const pending = await this.look(owner);
    this.record(
      '店主的待你回应里有这份应聘',
      pending.raw.includes(ref),
      pending.raw.includes(ref) ? ref : pending.raw.slice(0, 200),
    );
    const res = await this.g2(owner, 'respond', { ref, answer });
    this.record(
      `店主${answer === 'accept' ? '答应' : '拒绝'}应聘 ${ref}`,
      res.ok,
      res.error ?? 'ok',
    );
    return res.ok;
  }

  /** Move via G2 `go` and advance simulated time until arrival (up to 4 hours). */
  async goAndArrive(
    actorId: string,
    to: string,
    how: 'walk' | 'ebike' | 'transit' | 'auto' = 'walk',
  ): Promise<{ readonly ok: boolean; readonly reason?: string }> {
    const planned = await this.g2(actorId, 'go', { to, how });
    if (!planned.ok) return { ok: false, reason: planned.error ?? planned.raw };
    const maxSteps = 48;
    for (let i = 0; i < maxSteps; i += 1) {
      if (
        this.runtime.state.world.agents[actorId]?.locationId === to &&
        this.runtime.state.world.transitByAgent?.[actorId] === undefined
      )
        return { ok: true };
      const intent = this.runtime.state.residents[actorId]?.body?.intent;
      if (
        intent?.status === 'stopped' ||
        intent?.status === 'cancelled' ||
        intent?.status === 'exited'
      ) {
        const reason = intent.stop?.reason ?? `body-${intent.status}`;
        return { ok: false, reason };
      }
      this.advance(5 * 60_000);
    }
    const at = this.runtime.state.world.agents[actorId]?.locationId ?? 'null';
    return { ok: at === to, ...(at === to ? {} : { reason: `still-at:${at}` }) };
  }

  /** One raw capability call, outside the gen2 tools: only to check the world's own rule. */
  invokeDirect(actorId: string, name: string, args: Readonly<Record<string, unknown>>): boolean {
    return this.invokeResult(actorId, name, args).ok === true;
  }

  /** The same direct call, with its error when refused. */
  invokeResult(
    actorId: string,
    name: string,
    args: Readonly<Record<string, unknown>>,
  ): { readonly ok?: boolean; readonly error?: string } {
    this.runtime.beginTurn(actorId);
    try {
      return this.runtime.invoke(actorId, {
        requestId: `loop-direct-${++this.seq}`,
        name,
        arguments: args,
      });
    } finally {
      this.runtime.finishTurn(actorId, { summary: 'loop-audit' });
    }
  }

  /** Move the clock on by `ms`: an advance the town shortens (a boundary on the way) continues. */
  advance(ms: number): void {
    this.advanceTo(this.runtime.state.world.clock.now + ms);
  }

  advanceTo(targetMs: number): void {
    const chunk = 6 * HOUR_MS;
    while (this.runtime.state.world.clock.now < targetMs) {
      const remaining = targetMs - this.runtime.state.world.clock.now;
      const step = Math.min(chunk, remaining);
      const res = this.runtime.advanceTime(step, `loop-adv-${++this.seq}`);
      if (!res.ok) throw new Error(`advance-failed:${res.error}`);
    }
  }

  /** Wait for an active `world.move` transit to arrive (up to 4 hours). */
  waitForArrival(actorId: string, to: string): boolean {
    for (let i = 0; i < 48; i += 1) {
      if (
        this.runtime.state.world.agents[actorId]?.locationId === to &&
        this.runtime.state.world.transitByAgent?.[actorId] === undefined
      )
        return true;
      this.advance(5 * 60_000);
    }
    return this.runtime.state.world.agents[actorId]?.locationId === to;
  }

  contactEntries(): readonly { readonly ownerId: string; readonly contactId: string }[] {
    const contacts = this.runtime.state.w2b?.families['contacts'];
    const entries = (contacts?.['entries'] ?? {}) as Record<
      string,
      { readonly ownerId: string; readonly contactId: string }
    >;
    return Object.values(entries);
  }

  agent(id: string) {
    const found = this.runtime.state.world.agents[id];
    if (found === undefined) throw new Error(`missing-agent:${id}`);
    return found;
  }

  enterprise(id: string) {
    const found = this.runtime.state.world.enterprises[id];
    if (found === undefined) throw new Error(`missing-enterprise:${id}`);
    return found;
  }

  /** passers-by-v1: the last meal time the town served people from outside at. */
  passersByServedAt(): number | undefined {
    return this.runtime.state.world.residentCommerce?.passersByServedAt;
  }

  /** perishable-loss-v1: what of a good one holder lost at the midnights after a sequence. */
  spoiledSince(
    afterSequence: number,
    holder: 'agent' | 'enterprise' | 'shelf',
    id: string,
    commodity: string,
  ): number {
    let total = 0;
    const journal = this.runtime.journal;
    for (let seq = 1; seq <= journal.commitCount; seq += 512)
      for (const commit of journal.readCommits(seq, 512))
        for (const event of commit.worldEvents ?? [])
          if (event.sequence > afterSequence && event.type === 'GoodsSpoiled')
            for (const item of event.payload.items)
              if (item.holder === holder && item.id === id && item.commodity === commodity)
                total += item.quantity;
    return total;
  }

  /** A copy of the town's directory, replayed from its journal, is the same town as the live one. */
  replayIsExact(): boolean {
    const copy = mkdtempSync(join(tmpdir(), 'g2-loop-replay-'));
    try {
      cpSync(this.dir, copy, { recursive: true });
      // The copy is a reader's: the live town's writer lock does not come with it.
      for (const name of readdirSync(copy))
        if (/lock/iu.test(name)) rmSync(join(copy, name), { force: true });
      const replayed = new OpenSocietyRuntime(copy);
      try {
        return digest(replayed.state) === digest(this.runtime.state);
      } finally {
        replayed.close();
      }
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  }

  moneySupply(): number {
    return this.runtime.state.world.moneySupply;
  }

  /** Adults, by id: a minor may not contract, judge, lend or vote in their own name. */
  adultIds(): string[] {
    return Object.keys(this.runtime.state.residents)
      .filter((id) => legalCapacityOf(this.runtime.state, id) === 'full')
      .sort();
  }

  adultAgents() {
    const adults = new Set(this.adultIds());
    return Object.values(this.runtime.state.world.agents).filter((a) => adults.has(a.agentId));
  }

  findUnemployed(minBalanceCents = 50_000): string {
    const contenders = new Set(
      (this.runtime.manifest.townDefinition?.gen2?.circumstances?.competitions ?? [])
        .filter((entry) => entry.kind === 'same-post')
        .flatMap((entry) => entry.contenderIds),
    );
    // An adult: a child without a job is not "unemployed" and may not contract in their own name.
    const adult = (id: string) => legalCapacityOf(this.runtime.state, id) === 'full';
    const workingAge = Object.values(this.runtime.state.world.agents).filter(
      (a) =>
        a.job === null &&
        a.balance >= minBalanceCents &&
        contenders.has(a.agentId) &&
        adult(a.agentId),
    );
    const pool =
      workingAge.length > 0
        ? workingAge
        : Object.values(this.runtime.state.world.agents).filter(
            (a) => a.job === null && a.balance >= minBalanceCents && adult(a.agentId),
          );
    const found = pool.sort(
      (a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'),
    )[0];
    if (found === undefined) throw new Error('no-unemployed-resident');
    return found.agentId;
  }

  /** The adults and elders (the opening records an income for each): who can be woken. */
  grownUps(): readonly string[] {
    const grown = new Set(
      (this.runtime.manifest.townDefinition?.gen2?.circumstances?.referenceIncomes ?? []).map(
        (entry) => entry.residentId,
      ),
    );
    return Object.keys(this.runtime.state.residents)
      .filter((id) => grown.has(id) && this.runtime.state.world.agents[id] !== undefined)
      .sort();
  }

  findPublicWorker(occupation: string): string {
    const found = Object.values(this.runtime.state.world.agents)
      .filter((a) => a.job === occupation)
      .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))[0];
    if (found === undefined) throw new Error(`no-public-worker:${occupation}`);
    return found.agentId;
  }
}

type LoopCheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly step: string;
      readonly reason: string;
      /** True when the failure occurred at the expected breakpoint rather than an earlier prerequisite. */
      readonly atRegisteredBreakpoint?: boolean;
    };

export type Gen2LoopDefinition = {
  readonly id: string;
  readonly domain: string;
  readonly title: string;
  readonly role: string;
  readonly knownGapId?: string;
  /** Found the town with resident vitality (bodies can die), as the operator CLI does. */
  readonly vitality?: true;
  /** Found the 150 opening (it has infants and small children) instead of the 40 fishbowl. */
  readonly count?: 150;
  /**
   * Keep only the body/routines/interrupts/readableTime group and skip the optional Stage-2
   * nearby/mood/city-ledger/social bundle when the loop only exercises a world cadence (e.g. a
   * 30-day monthly fiscal boundary); the county-g2 definition and fiscal/economy features stay on.
   */
  readonly withoutLife?: true;
  /** Optional definition parameter adjustment (e.g. shorter statutory windows for fast CI loops). */
  readonly customizeDefinition?: (definition: TownDefinition) => TownDefinition;
  readonly run: (h: Gen2Harness) => Promise<LoopCheckResult>;
};

/**
 * A home whose holder, once their partner has died, leaves it to two or more registered relatives
 * of one rank (they inherit in shares): the holder, the partner, the relatives and the home.
 */
function coHeirs(h: Gen2Harness):
  | {
      readonly propertyId: string;
      readonly home: string;
      readonly holder: string;
      readonly partner: string;
      readonly kin: readonly string[];
    }
  | undefined {
  const registry = h.runtime.state.households;
  const groups = [
    ...Object.values(registry?.partnerships ?? {}),
    ...Object.values(registry?.kin ?? {}),
  ].filter((g) => g.status === 'active');
  const permit = h.runtime.manifest.townDefinition?.society.housing.assignment.permit;
  for (const record of Object.values(propertyRegistryOf(h.runtime.state.world).records).sort(
    (a, b) => a.propertyId.localeCompare(b.propertyId),
  )) {
    const holder = record.holderId;
    const partner = Object.values(registry?.partnerships ?? {})
      .find((p) => p.status === 'active' && p.memberIds.includes(holder))
      ?.memberIds.find((id) => id !== holder);
    if (partner === undefined) continue;
    const kin = [
      ...new Set(
        Object.values(registry?.kin ?? {})
          .filter((g) => g.status === 'active' && g.memberIds.includes(holder))
          .flatMap((g) => g.memberIds),
      ),
    ]
      .filter((id) => id !== holder && id !== partner && h.grownUps().includes(id))
      .sort();
    const children = groups.some(
      (g) =>
        g.memberIds.includes(holder) &&
        g.memberIds.some((id) => id !== holder && id !== partner && !h.grownUps().includes(id)),
    );
    if (kin.length !== 2 || children) continue;
    const home = permit?.homes.find((x) => x.parcelId === record.parcelId)?.locationId;
    if (home === undefined) continue;
    return { propertyId: record.propertyId, home, holder, partner, kin };
  }
  return undefined;
}

/**
 * Offices are filled by the county (appointed-governance-v1), at once: nothing to wait for. Kept so
 * a loop reads the same where it used to wait out an election and a seating notice.
 */
function awaitSeats(_h: Gen2Harness, _offices: readonly string[]): void {
  void _h;
  void _offices;
}

/** The county transfers a resident into an office: the town has no candidacy or ballot. */
function elect(
  h: Gen2Harness,
  office: string,
  title: string,
  candidate: string,
  _voters: readonly string[],
): Promise<LoopCheckResult> {
  void _voters;
  const moved = h.runtime.appointByCounty(office, candidate);
  h.record(`县里任命${title}`, moved.ok, moved.ok ? candidate : `${moved.error}`);
  return Promise.resolve(
    moved.ok
      ? { ok: true as const }
      : { ok: false as const, step: `县里任命${title}`, reason: `${moved.error}` },
  );
}

/**
 * The item-by-item dependent body (satiety, energy and health of a child without a mind), for the
 * loops that still prove the guardian's care code: county-g2 runs it off (`dependentBodies`).
 */
const withDetailedDependentBodies = (definition: TownDefinition): TownDefinition => {
  const childhood = definition.gen2?.childhood;
  if (definition.gen2 === undefined || childhood === undefined) return definition;
  const { dependentBodies: _coarse, ...detailed } = childhood;
  void _coarse;
  return { ...definition, gen2: { ...definition.gen2, childhood: detailed } };
};

/**
 * The children's keep (`childhood.support`) buys from the same counters other loops watch item by
 * item; those loops run without it so a counter holds only what the loop put there.
 */
const withoutWardSupport = (definition: TownDefinition): TownDefinition => {
  const childhood = definition.gen2?.childhood;
  if (definition.gen2 === undefined || childhood === undefined) return definition;
  const { support: _keep, ...rest } = childhood;
  void _keep;
  return { ...definition, gen2: { ...definition.gen2, childhood: rest } };
};

export const GEN2_LOOP_DEFINITIONS: readonly Gen2LoopDefinition[] = [
  // ── 1. 零售店主 ─────────────────────────────────────────────────────────────────────────────
  {
    id: 'retail.shelve-and-sell',
    domain: '零售店主',
    title: '到店上架库存 → 顾客到店购买 → 货款入企业账',
    role: '惠民超市店主 + 普通居民',
    run: async (h) => {
      const shop = h.enterprise('supermarket');
      const owner = shop.ownerAgentId;
      const buyer = h.findUnemployed(50_000);
      const arriveOwner = await h.goAndArrive(owner, 'county-supermarket');
      h.record(
        '店主到店',
        arriveOwner.ok,
        arriveOwner.ok ? '已到惠民超市' : `${arriveOwner.reason}`,
      );
      if (!arriveOwner.ok) return { ok: false, step: '店主到店', reason: `${arriveOwner.reason}` };

      const shelve = await h.pickAndDo(owner, {
        step: '组织 App 上架大米',
        app: '组织',
        more: true,
        match: /惠民超市.*大米.*摆上柜台/u,
        amount: '8 元',
      });
      if (!shelve.ok) return { ok: false, step: '组织 App 上架大米', reason: 'shelve-failed' };

      const arriveBuyer = await h.goAndArrive(buyer, 'county-supermarket');
      h.record(
        '顾客到店',
        arriveBuyer.ok,
        arriveBuyer.ok ? '已到惠民超市' : `${arriveBuyer.reason}`,
      );
      if (!arriveBuyer.ok) return { ok: false, step: '顾客到店', reason: `${arriveBuyer.reason}` };

      // Snapshot accounts right before the counter trade (no clock advance during buy-now).
      const moneyBefore = h.moneySupply();
      const ownerCashBefore = h.agent(owner).balance;
      const shopCashBefore = h.enterprise('supermarket').balance;
      const buyerCashBefore = h.agent(buyer).balance;
      const buyerRiceBefore = h.agent(buyer).inventory['大米'] ?? 0;

      const buy = await h.pickAndDo(buyer, {
        step: '此地菜单柜台购买 2 份大米',
        match: /买 大米，每份 8 元/u,
        quantity: '2',
      });
      if (!buy.ok) return { ok: false, step: '此地菜单柜台购买 2 份大米', reason: 'buy-failed' };

      const shopCashDelta = h.enterprise('supermarket').balance - shopCashBefore;
      const ownerCashDelta = h.agent(owner).balance - ownerCashBefore;
      const buyerCashDelta = buyerCashBefore - h.agent(buyer).balance;
      const buyerRiceDelta = (h.agent(buyer).inventory['大米'] ?? 0) - buyerRiceBefore;
      const conserved = h.moneySupply() === moneyBefore;
      const ok =
        shopCashDelta === 1_600 &&
        ownerCashDelta === 0 &&
        buyerCashDelta === 1_600 &&
        buyerRiceDelta === 2 &&
        conserved;
      h.record(
        '核对账目与库存',
        ok,
        `企业收 ${shopCashDelta / 100}元 / 店主个人变 ${ownerCashDelta / 100}元 / 买家付 ${buyerCashDelta / 100}元 / 买家得大米 ${buyerRiceDelta} / 货币守恒=${conserved}`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '核对账目与库存', reason: 'accounting-mismatch' };
    },
  },
  {
    id: 'retail.restock-from-outside-into-enterprise',
    domain: '零售店主',
    title: '零售店通过「外地」App 以店名义进货补齐企业库存',
    role: '镇口小卖部店主',
    run: async (h) => {
      const shop = h.enterprise('grocery');
      const owner = shop.ownerAgentId;
      const shopCashBefore = shop.balance;
      const shopStockBefore = shop.inventory['日用品'] ?? 0;
      const ownerCashBefore = h.agent(owner).balance;
      const ownerStockBefore = h.agent(owner).inventory['日用品'] ?? 0;

      const buy = await h.pickAndDo(owner, {
        step: '外地 App 以店名义采购日用品',
        app: '外地',
        more: true,
        match: /以镇口小卖部的名义从外地进 日用品/u,
        quantity: '5',
      });
      if (!buy.ok)
        return {
          ok: false,
          step: '外地 App 以店名义采购日用品',
          reason: 'outside-enterprise-buy-failed',
        };

      const shopCashDelta = shopCashBefore - h.enterprise('grocery').balance;
      const shopStockDelta = (h.enterprise('grocery').inventory['日用品'] ?? 0) - shopStockBefore;
      const ownerCashDelta = ownerCashBefore - h.agent(owner).balance;
      const ownerStockDelta = (h.agent(owner).inventory['日用品'] ?? 0) - ownerStockBefore;
      const rightAccount =
        shopCashDelta > 0 && shopStockDelta === 5 && ownerCashDelta === 0 && ownerStockDelta === 0;
      h.record(
        '核对进货入账账户（企业 vs 个人）',
        rightAccount,
        `企业支出 ${shopCashDelta / 100}元、企业库存+${shopStockDelta}；个人支出 ${ownerCashDelta / 100}元、个人口袋+${ownerStockDelta}`,
      );
      return rightAccount
        ? { ok: true }
        : {
            ok: false,
            step: '核对进货入账账户（企业 vs 个人）',
            reason: 'wrong-account-for-enterprise-outside-buy',
          };
    },
  },
  {
    id: 'retail.wholesale-local-b2b',
    domain: '零售店主',
    title: '零售店向本镇农场批发蔬菜并进入企业库存',
    role: '镇口小卖部店主 + 丰收种植合作社',
    run: async (h) => {
      const farm = h.enterprise('farm-coop');
      const grocery = h.enterprise('grocery');
      const arriveFarm = await h.goAndArrive(farm.ownerAgentId, 'farm-fields');
      if (!arriveFarm.ok) return { ok: false, step: '农场主到场', reason: `${arriveFarm.reason}` };
      const shelve = await h.pickAndDo(farm.ownerAgentId, {
        step: '农场主上架蔬菜',
        app: '组织',
        more: true,
        match: /丰收种植合作社.*蔬菜.*摆上柜台/u,
        amount: '3 元',
      });
      if (!shelve.ok) return { ok: false, step: '农场主上架蔬菜', reason: 'farm-shelve-failed' };

      const arriveBuyer = await h.goAndArrive(grocery.ownerAgentId, 'farm-fields');
      if (!arriveBuyer.ok)
        return { ok: false, step: '小卖部店主到农场进货', reason: `${arriveBuyer.reason}` };

      const ownerCashBefore = h.agent(grocery.ownerAgentId).balance;
      const ownerVegBefore = h.agent(grocery.ownerAgentId).inventory['蔬菜'] ?? 0;
      const shopCashBefore = h.enterprise('grocery').balance;
      const shopVegBefore = h.enterprise('grocery').inventory['蔬菜'] ?? 0;
      const farmCashBefore = h.enterprise('farm-coop').balance;
      const purchasesBefore = h.enterprise('grocery').cumulativePurchases;
      const salesBefore = h.enterprise('grocery').cumulativeSales;
      const moneyBefore = h.moneySupply();
      const buy = await h.pickAndDo(grocery.ownerAgentId, {
        step: '小卖部店主在农场柜台以店的名义进 5 份蔬菜',
        more: true,
        match: /以镇口小卖部的名义进 蔬菜，每份 3 元/u,
        quantity: '5',
      });
      if (!buy.ok)
        return {
          ok: false,
          step: '小卖部店主在农场柜台以店的名义进 5 份蔬菜',
          reason: 'local-wholesale-failed',
        };
      const shopStockDelta = (h.enterprise('grocery').inventory['蔬菜'] ?? 0) - shopVegBefore;
      const shopCashDelta = shopCashBefore - h.enterprise('grocery').balance;
      const farmGain = h.enterprise('farm-coop').balance - farmCashBefore;
      const ownerUntouched =
        h.agent(grocery.ownerAgentId).balance === ownerCashBefore &&
        (h.agent(grocery.ownerAgentId).inventory['蔬菜'] ?? 0) === ownerVegBefore;
      // The shop's books: the 15 yuan is a purchase (进货), not a sale.
      const booked =
        h.enterprise('grocery').cumulativePurchases - purchasesBefore === 1_500 &&
        h.enterprise('grocery').cumulativeSales === salesBefore;
      const ok =
        shopStockDelta === 5 &&
        shopCashDelta === 1_500 &&
        farmGain === 1_500 &&
        ownerUntouched &&
        booked &&
        h.moneySupply() === moneyBefore;
      h.record(
        '核对本镇批发入企业库存、走企业账、记入账本的进货',
        ok,
        `小卖部库存 +${shopStockDelta}、现金 -${shopCashDelta / 100} 元、账本进货 +${(h.enterprise('grocery').cumulativePurchases - purchasesBefore) / 100} 元；合作社 +${farmGain / 100} 元；店主个人账与口袋不变=${ownerUntouched}`,
      );
      if (!ok)
        return { ok: false, step: '核对本镇批发入企业库存、走企业账', reason: 'wrong-account' };
      // The shop then sells it on: at the shop, onto its counter.
      await h.goAndArrive(grocery.ownerAgentId, 'county-grocery');
      const reshelve = await h.pickAndDo(grocery.ownerAgentId, {
        step: '回店把进来的蔬菜摆上柜台',
        app: '组织',
        more: true,
        match: /镇口小卖部的 蔬菜 摆上柜台/u,
        amount: '4 元',
      });
      return reshelve.ok
        ? { ok: true }
        : { ok: false, step: '回店把进来的蔬菜摆上柜台', reason: 'reshelve-failed' };
    },
  },
  {
    id: 'retail.restock-sold-out-shelf',
    domain: '零售店主',
    title: '柜台卖空后隐藏空架 → 外地以店名义进货 → 店里补上柜台 → 顾客再次买到',
    role: '惠民超市店主 + 顾客',
    run: async (h) => {
      const shop = h.enterprise('supermarket');
      const owner = shop.ownerAgentId;
      const buyer = h.findUnemployed(100_000);
      await h.goAndArrive(owner, 'county-supermarket');
      const shelve = await h.pickAndDo(owner, {
        step: '上架全部 2 台家电',
        app: '组织',
        more: true,
        match: /惠民超市.*家电.*摆上柜台/u,
        amount: '100 元',
      });
      if (!shelve.ok) return { ok: false, step: '上架全部 2 台家电', reason: 'shelve-failed' };

      await h.goAndArrive(buyer, 'county-supermarket');
      const buyAll = await h.pickAndDo(buyer, {
        step: '顾客买空全部 2 台家电',
        match: /买 家电，每份 100 元/u,
        quantity: '2',
      });
      if (!buyAll.ok) return { ok: false, step: '顾客买空全部 2 台家电', reason: 'buy-failed' };

      const buyerMenuAfter = await h.look(buyer, { more: true });
      const stillAdvertised = buyerMenuAfter.items.some((item) => /买 家电/u.test(item.label));
      h.record(
        '核对售罄后顾客菜单隐藏空柜台',
        !stillAdvertised,
        `架上0仍对顾客展示=${stillAdvertised}`,
      );
      if (stillAdvertised)
        return { ok: false, step: '核对售罄后顾客菜单隐藏空柜台', reason: 'empty-shelf-shown' };

      const importMore = await h.pickAndDo(owner, {
        step: '外地 App 以惠民超市名义进 2 台家电',
        app: '外地',
        more: true,
        match: /以惠民超市的名义从外地进 家电/u,
        quantity: '2',
      });
      if (!importMore.ok)
        return { ok: false, step: '外地 App 以惠民超市名义进 2 台家电', reason: 'import-failed' };

      const restock = await h.pickAndDo(owner, {
        step: '组织 App 把家电补上柜台',
        app: '组织',
        more: true,
        match: /把惠民超市的 家电 补上柜台/u,
        quantity: '2',
      });
      if (!restock.ok)
        return { ok: false, step: '组织 App 把家电补上柜台', reason: 'restock-failed' };

      const shopCashBefore = h.enterprise('supermarket').balance;
      const buyAgain = await h.pickAndDo(buyer, {
        step: '顾客再次购买 1 台补货后的家电',
        match: /买 家电，每份 100 元/u,
        quantity: '1',
      });
      if (!buyAgain.ok)
        return { ok: false, step: '顾客再次购买 1 台补货后的家电', reason: 'rebuy-failed' };

      const shopGain = h.enterprise('supermarket').balance - shopCashBefore;
      const ok = shopGain === 10_000;
      h.record('核对补货后再次成交入企业账', ok, `企业入账 ${shopGain / 100}元`);
      return ok
        ? { ok: true }
        : { ok: false, step: '核对补货后再次成交入企业账', reason: 'rebuy-accounting-mismatch' };
    },
  },
  {
    id: 'retail.withdraw-or-reprice-counter',
    domain: '零售店主',
    title: '柜台上架后店主可通过「组织」App 撤下或调价',
    role: '惠民超市店主',
    run: async (h) => {
      const shop = h.enterprise('supermarket');
      const owner = shop.ownerAgentId;
      await h.goAndArrive(owner, 'county-supermarket');
      const shelve = await h.pickAndDo(owner, {
        step: '上架家电',
        app: '组织',
        more: true,
        match: /惠民超市.*家电.*摆上柜台/u,
        amount: '100 元',
      });
      if (!shelve.ok) return { ok: false, step: '上架家电', reason: 'shelve-failed' };

      const reprice = await h.pickAndDo(owner, {
        step: '组织 App 把家电改价为 90 元',
        app: '组织',
        more: true,
        match: /给惠民超市的 家电 改价/u,
        amount: '90 元',
      });
      if (!reprice.ok)
        return { ok: false, step: '组织 App 把家电改价为 90 元', reason: 'reprice-failed' };
      const buyer = h.findUnemployed(100_000);
      await h.goAndArrive(buyer, 'county-supermarket');
      const seen = await h.look(buyer, { more: true });
      const newPrice = seen.items.some((i) => /买 家电，每份 90 元/u.test(i.label));
      h.record('顾客看到新价格', newPrice, newPrice ? '每份 90 元' : seen.lines.join(' | '));
      if (!newPrice) return { ok: false, step: '顾客看到新价格', reason: 'price-not-changed' };
      const stockBefore = h.enterprise('supermarket').inventory['家电'] ?? 0;
      const withdraw = await h.pickAndDo(owner, {
        step: '组织 App 把家电撤下柜台',
        app: '组织',
        more: true,
        match: /把惠民超市的 家电 撤下柜台/u,
      });
      if (!withdraw.ok)
        return { ok: false, step: '组织 App 把家电撤下柜台', reason: 'withdraw-failed' };
      const back = (h.enterprise('supermarket').inventory['家电'] ?? 0) - stockBefore;
      const gone = !(await h.look(buyer, { more: true })).items.some((i) =>
        /买 家电/u.test(i.label),
      );
      h.record(
        '撤下后货回企业库存、顾客菜单不再有',
        back === 2 && gone,
        `回库 ${back} 台，顾客菜单已无=${gone}`,
      );
      return back === 2 && gone
        ? { ok: true }
        : { ok: false, step: '撤下后货回企业库存、顾客菜单不再有', reason: 'withdraw-mismatch' };
    },
  },
  {
    id: 'retail.remote-shelve-from-home',
    domain: '零售店主',
    title: '店主在家打开远程「组织」App 不误展到店上架句柄',
    role: '张木匠家具铺店主',
    run: async (h) => {
      const shop = h.enterprise('carpentry');
      const owner = shop.ownerAgentId;
      const home = h.agent(owner).residenceLocationId;
      if (home === null || home === undefined)
        return { ok: false, step: '定位店主住处', reason: 'no-residence' };
      const atHome = await h.goAndArrive(owner, home);
      if (!atHome.ok) return { ok: false, step: '店主回家', reason: `${atHome.reason}` };

      const orgMenu = await h.look(owner, { app: '组织', more: true });
      const shelveItem = orgMenu.items.find((item) => /家具.*摆上柜台/u.test(item.label));
      if (shelveItem === undefined) {
        h.record('在家看组织 App', true, '未在远程 App 展示到店才可用的上架句柄');
        return { ok: true };
      }
      const attempt = await h.g2(owner, 'do', {
        handle: shelveItem.handle,
        app: '组织',
        amount: '200 元',
      });
      h.record(
        '在家点组织 App 上架句柄',
        attempt.ok,
        attempt.ok ? '成功' : `被拒: ${attempt.error ?? attempt.raw}`,
      );
      return attempt.ok
        ? { ok: true }
        : {
            ok: false,
            step: '在家点组织 App 上架句柄',
            reason: attempt.error ?? 'remote-shelve-refused',
            atRegisteredBreakpoint: true,
          };
    },
  },
  {
    id: 'retail.found-fund-close-enterprise',
    domain: '零售店主',
    title:
      '在空作坊开新店（有地点）→ 注资 → 进料、自己做货 → 上柜台 → 看账本 → 老板提现 → 撤柜台、关门',
    role: '有积蓄的居民',
    run: async (h) => {
      const founder = h.findUnemployed(500_000);
      const site = 'county-oil-press';
      const arrive = await h.goAndArrive(founder, site);
      if (!arrive.ok) return { ok: false, step: '走到老油坊', reason: `${arrive.reason}` };
      const cashBefore = h.agent(founder).balance;
      const found = await h.pickAndDo(founder, {
        step: '组织 App 在老油坊开一家食品加工作坊（本钱 2000 元）',
        app: '组织',
        more: true,
        match: /在老油坊开一家做 .*食用油.* 的店（行当 food-processing/u,
        amount: '2000 元',
      });
      const firm = Object.values(h.runtime.state.world.enterprises).find(
        (e) => e.ownerAgentId === founder && e.status === 'active',
      );
      const sited = found.ok && firm?.placeId === site && firm.industryTag === 'food-processing';
      h.record(
        '新店记下了地点和行当',
        sited,
        `placeId=${firm?.placeId} industryTag=${firm?.industryTag}`,
      );
      if (!sited || firm === undefined)
        return { ok: false, step: '新店记下了地点和行当', reason: 'new-firm-has-no-place' };
      const fund = await h.pickAndDo(founder, {
        step: '注资 1000 元',
        app: '组织',
        more: true,
        match: new RegExp(`往${firm.name}注资`, 'u'),
        amount: '1000 元',
      });
      if (!fund.ok) return { ok: false, step: '注资 1000 元', reason: 'fund-failed' };
      const oilRecipe = h.runtime.manifest.townDefinition?.w1?.production.recipes.find(
        (recipe) => recipe.id === 'press-oil',
      );
      if (oilRecipe === undefined)
        return { ok: false, step: '找榨油配方', reason: 'press-oil-recipe-missing' };
      for (const [good, perSession] of Object.entries(oilRecipe.inputs)) {
        const n = Math.max(1, Math.ceil(perSession * 5));
        const buy = await h.pickAndDo(founder, {
          step: `外地以店名义进 ${good}`,
          app: '外地',
          more: true,
          match: new RegExp(`以${firm.name}的名义从外地进 ${good}，`, 'u'),
          quantity: String(n),
        });
        if (!buy.ok) return { ok: false, step: `外地以店名义进 ${good}`, reason: 'import-failed' };
      }
      const openedLine = await h.pickAndDo(founder, {
        step: '组织 App 把种子配方 press-oil 开成新店的产线',
        app: '组织',
        more: true,
        match: new RegExp(`把 .*食用油.*开成${firm.name}的产线`, 'u'),
      });
      if (!openedLine.ok)
        return { ok: false, step: '给新店开榨油产线', reason: 'new-firm-no-line' };
      const make = await h.pickAndDo(founder, {
        step: '在自家新店榨油 4 小时',
        more: true,
        match: new RegExp(`在自家${firm.name}干活（不领工钱），做 食用油`, 'u'),
        quantity: '4',
      });
      if (!make.ok)
        return { ok: false, step: '在自家新店榨油 4 小时', reason: 'new-firm-cannot-produce' };
      h.advanceTo(h.runtime.state.world.clock.now + 4 * HOUR_MS + 60_000);
      const oil = Math.floor(h.enterprise(firm.enterpriseId).inventory['食用油'] ?? 0);
      h.record('榨出的油进新店库存', oil >= 1, `食用油 ${oil}`);
      if (oil < 1) return { ok: false, step: '榨出的油进新店库存', reason: 'no-output' };
      const shelve = await h.pickAndDo(founder, {
        step: '把油摆上新店柜台',
        app: '组织',
        more: true,
        match: new RegExp(`把${firm.name}的 食用油 摆上柜台`, 'u'),
        amount: '20 元',
      });
      if (!shelve.ok)
        return { ok: false, step: '把油摆上新店柜台', reason: 'new-firm-cannot-shelve' };
      const books = await h.look(founder, { app: '组织' });
      const hasBooks = books.raw.includes(`${firm.name}的账本`);
      h.record('组织 App 有新店账本', hasBooks, hasBooks ? '有' : books.raw.slice(0, 200));
      const ownerBeforeDraw = h.agent(founder).balance;
      const draw = await h.pickAndDo(founder, {
        step: '老板从店里提 300 元',
        app: '组织',
        more: true,
        match: new RegExp(`从${firm.name}提钱给自己`, 'u'),
        amount: '300 元',
      });
      const drawn = h.agent(founder).balance - ownerBeforeDraw;
      h.record('提现进老板个人账', draw.ok && drawn === 30_000, `+${drawn / 100} 元`);
      if (!(draw.ok && drawn === 30_000) || !hasBooks)
        return { ok: false, step: '提现进老板个人账', reason: 'draw-failed' };
      const withdraw = await h.pickAndDo(founder, {
        step: '撤下柜台',
        app: '组织',
        more: true,
        match: new RegExp(`把${firm.name}的 食用油 撤下柜台`, 'u'),
      });
      const close = await h.pickAndDo(founder, {
        step: '关门',
        app: '组织',
        more: true,
        match: new RegExp(`关掉${firm.name}`, 'u'),
      });
      const closed = withdraw.ok && close.ok && h.enterprise(firm.enterpriseId).status === 'closed';
      const back = h.agent(founder).balance - cashBefore;
      h.record(
        '关门后店里的钱回到老板手上',
        closed,
        `开店至今老板现金净变化 ${back / 100} 元（进料与税花掉的不回来）`,
      );
      return closed
        ? { ok: true }
        : { ok: false, step: '关门后店里的钱回到老板手上', reason: 'close-failed' };
    },
  },

  // ── 2. 生产者 ───────────────────────────────────────────────────────────────────────────────
  {
    id: 'production.work-and-produce-output',
    domain: '生产者',
    title:
      '磨坊雇工到磨坊上班选「做面粉」→ 小麦等原料出企业库存、面粉进企业库存 → 雇工领工资；在别的作坊不能上磨坊的班',
    role: '老周磨坊雇工',
    run: async (h) => {
      const mill = h.enterprise('mill');
      const worker = mill.employeeAgentIds[0]!;
      const away = await h.goAndArrive(worker, 'county-tofu');
      if (!away.ok) return { ok: false, step: '雇工去豆腐坊', reason: `${away.reason}` };
      const wrong = (await h.look(worker, { more: true })).items.find((i) =>
        /上班做/u.test(i.label),
      );
      h.record('在别家作坊没有「上班」', wrong === undefined, wrong?.label ?? '无');
      if (wrong !== undefined)
        return { ok: false, step: '在别家作坊没有「上班」', reason: 'work-anywhere' };
      const arrive = await h.goAndArrive(worker, 'county-mill');
      if (!arrive.ok) return { ok: false, step: '雇工到磨坊', reason: `${arrive.reason}` };
      const before = h.enterprise('mill');
      const flourBefore = before.inventory['面粉'] ?? 0;
      const wheatBefore = before.inventory['小麦'] ?? 0;
      const workerCashBefore = h.agent(worker).balance;
      const work = await h.pickAndDo(worker, {
        step: '磨坊雇工上班 4 小时做面粉',
        more: true,
        match: /上班做磨坊工，做 面粉/u,
        quantity: '4',
      });
      if (!work.ok) return { ok: false, step: '磨坊雇工上班 4 小时做面粉', reason: 'work-failed' };
      h.advanceTo(h.runtime.state.world.clock.now + 4 * HOUR_MS + 60_000);
      const after = h.enterprise('mill');
      const flourMade = (after.inventory['面粉'] ?? 0) - flourBefore;
      const wheatUsed = wheatBefore - (after.inventory['小麦'] ?? 0);
      const wage = h.agent(worker).balance - workerCashBefore;
      const ok = flourMade >= 1 && wheatUsed > 0 && wage > 0 && after.balance < before.balance;
      h.record(
        '核对面粉进企业库存、原料出库、工资由企业付',
        ok,
        `面粉 +${flourMade}、小麦 -${Math.round(wheatUsed * 100) / 100}、雇工 +${wage / 100} 元、磨坊现金 -${(before.balance - after.balance) / 100} 元`,
      );
      return ok
        ? { ok: true }
        : {
            ok: false,
            step: '核对面粉进企业库存、原料出库、工资由企业付',
            reason: 'work-yields-no-goods',
          };
    },
  },
  {
    id: 'production.shift-habit-makes-goods',
    domain: '生产者',
    title:
      '磨坊老板在「组织」给雇工排班 → 雇工只答应一次、之后不再操作 → 身体照班去上工 → 一天后面粉按配方进磨坊库存、小麦出库、雇工领到工钱',
    role: '老周磨坊老板 + 雇工',
    run: async (h) => {
      const mill = h.enterprise('mill');
      const owner = mill.ownerAgentId;
      const worker = mill.employeeAgentIds[0]!;
      // The board: the mill opens making flour (the opening's line); 组织 says so.
      const board = await h.look(owner, { app: '组织' });
      const told = /现在做 面粉/u.test(board.raw);
      h.record('组织 App 写明磨坊现在做什么', told, told ? '现在做 面粉' : board.raw.slice(0, 300));
      if (!told) return { ok: false, step: '组织 App 写明磨坊现在做什么', reason: 'no-line' };
      const propose = await h.pickAndDo(owner, {
        step: '老板给雇工排班 08:00-16:00',
        app: '组织',
        more: true,
        match: new RegExp(`给 .*（${worker}）排班`, 'u'),
        when: '08:00-16:00',
      });
      const ref = (propose.outcome?.parsed?.data as { proposed?: string } | undefined)?.proposed;
      if (!propose.ok || ref === undefined)
        return { ok: false, step: '老板给雇工排班 08:00-16:00', reason: 'shift-not-proposed' };
      const accept = await h.g2(worker, 'respond', { ref, answer: 'accept' });
      h.record(
        '雇工答应排班（之后不再操作）',
        accept.ok,
        accept.ok ? `协议 ${ref}` : `${accept.error}`,
      );
      if (!accept.ok) return { ok: false, step: '雇工答应排班', reason: `${accept.error}` };
      const before = h.enterprise('mill');
      const flourBefore = before.inventory['面粉'] ?? 0;
      const wheatBefore = before.inventory['小麦'] ?? 0;
      const cashBefore = h.agent(worker).balance;
      const sequenceBefore = h.runtime.state.worldSequence;
      // A whole day and a half: the next 08:00-16:00 shift is run by the body alone.
      h.advance(36 * HOUR_MS);
      const after = h.enterprise('mill');
      // perishable-loss-v1: what spoiled in the mill's stock overnight was made all the same.
      const flourMade =
        (after.inventory['面粉'] ?? 0) -
        flourBefore +
        h.spoiledSince(sequenceBefore, 'enterprise', 'mill', '面粉');
      const wheatUsed =
        wheatBefore -
        (after.inventory['小麦'] ?? 0) -
        h.spoiledSince(sequenceBefore, 'enterprise', 'mill', '小麦');
      const wage = h.agent(worker).balance - cashBefore;
      const recipe = h.runtime.manifest.townDefinition?.w1?.production.recipes.find(
        (r) => r.id === 'mill-flour',
      );
      const perUnitWheat = recipe?.inputs['小麦'] ?? 0;
      const perUnitFlour = recipe?.outputs['面粉'] ?? 0;
      const units = perUnitFlour > 0 ? flourMade / perUnitFlour : 0;
      const byRecipe =
        units >= 1 && Math.abs(wheatUsed - units * perUnitWheat) < 1e-6 * Math.max(1, wheatUsed);
      const ok = flourMade >= 1 && byRecipe && wage > 0;
      h.record(
        '一天后核对：面粉按配方进库存、小麦按配方出库、雇工领工钱',
        ok,
        `面粉 +${Math.round(flourMade * 100) / 100}（${Math.round(units)} 份）、小麦 -${Math.round(wheatUsed * 100) / 100}（每份 ${perUnitWheat}）、雇工 +${wage / 100} 元`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '一天后核对', reason: 'habit-shift-made-no-goods' };
    },
  },
  {
    id: 'retail.passers-by-eat-at-counter',
    domain: '零售店主',
    title:
      '面馆老板进料、自己下面、把面摆上柜台 → 中午路过的人按柜台价买走、钱从镇外进店里 → 定价高过路人愿付的，傍晚一碗也卖不掉',
    role: '陈记面馆老板',
    run: async (h) => {
      const shop = h.enterprise('noodle-shop');
      const owner = shop.ownerAgentId;
      await h.goAndArrive(owner, 'county-noodle-shop');
      const buyIn = await h.pickAndDo(owner, {
        step: '外地 App 以面馆名义进 2 份运输服务',
        app: '外地',
        more: true,
        match: /以陈记面馆的名义从外地进 运输服务/u,
        quantity: '2',
      });
      if (!buyIn.ok) return { ok: false, step: '以面馆名义进料', reason: 'cannot-source-inputs' };
      const cook = await h.pickAndDo(owner, {
        step: '老板在自家面馆下面 1 小时',
        more: true,
        match: /在自家陈记面馆干活（不领工钱），做 一碗面/u,
        quantity: '0.25',
      });
      if (!cook.ok) return { ok: false, step: '老板下面', reason: 'cannot-cook' };
      h.advanceTo(h.runtime.state.world.clock.now + HOUR_MS + 60_000);
      const bowls = Math.floor(h.enterprise('noodle-shop').inventory['一碗面'] ?? 0);
      h.record('做出一碗面', bowls >= 1, `一碗面 ${bowls} 碗`);
      if (bowls < 1) return { ok: false, step: '做出一碗面', reason: 'no-bowls' };
      const shelve = await h.pickAndDo(owner, {
        step: '把一碗面摆上柜台，每碗 12 元',
        app: '组织',
        more: true,
        match: /把陈记面馆的 一碗面 摆上柜台卖/u,
        amount: '12 元',
      });
      if (!shelve.ok) return { ok: false, step: '摆上柜台', reason: 'shelve-failed' };
      const dayMs = 86_400_000;
      const noon = Math.floor(h.runtime.state.world.clock.now / dayMs) * dayMs + 12 * HOUR_MS;
      const target = noon > h.runtime.state.world.clock.now ? noon : noon + dayMs;
      const cashBefore = h.enterprise('noodle-shop').balance;
      const moneyBefore = h.moneySupply();
      const offer = Object.values(h.runtime.state.world.residentCommerce?.offers ?? {}).find(
        (o) => o.active && o.commodity === '一碗面' && o.sellerAccount?.id === 'noodle-shop',
      );
      const shelfBefore = offer?.shelf ?? 0;
      h.advanceTo(target + 60_000);
      const shelfAfter =
        h.runtime.state.world.residentCommerce?.offers[offer?.id ?? '']?.shelf ?? shelfBefore;
      const sold = shelfBefore - shelfAfter;
      const earned = h.enterprise('noodle-shop').balance - cashBefore;
      const ok = sold >= 1 && earned === sold * 1_200 && h.moneySupply() - moneyBefore === earned;
      h.record(
        '中午路过的人买走、钱从镇外进店里',
        ok,
        `卖出 ${sold} 碗、面馆 +${earned / 100} 元、镇上货币总量 +${(h.moneySupply() - moneyBefore) / 100} 元`,
      );
      if (!ok) return { ok: false, step: '中午路过的人买走', reason: 'no-passers-by' };
      if (shelfAfter < 1) return { ok: true };
      const reprice = await h.pickAndDo(owner, {
        step: '把一碗面改价到 20 元',
        app: '组织',
        more: true,
        match: /给陈记面馆的 一碗面 改价/u,
        amount: '20 元',
      });
      if (!reprice.ok) return { ok: false, step: '改价', reason: 'reprice-failed' };
      const left = h.runtime.state.world.residentCommerce?.offers[offer!.id]?.shelf ?? 0;
      h.advanceTo(target + 6 * HOUR_MS + 60_000);
      const after = h.runtime.state.world.residentCommerce?.offers[offer!.id]?.shelf ?? 0;
      const none = after === left;
      h.record('高过路人愿付的价钱，傍晚一碗也卖不掉', none, `架上 ${left} → ${after}`);
      return none ? { ok: true } : { ok: false, step: '高价没人买', reason: 'overpriced-sold' };
    },
  },
  {
    id: 'production.perishables-daily-loss',
    domain: '生产者',
    title:
      '豆腐坊把一半豆腐摆上柜台 →「组织」写明豆腐每天夜里坏一半 → 过了半夜，库存和柜台上的豆腐都按这个比例少了、钱不动',
    role: '豆香豆腐坊主',
    customizeDefinition: withoutWardSupport,
    run: async (h) => {
      const owner = h.enterprise('tofu').ownerAgentId;
      const rate = h.runtime.manifest.townDefinition?.gen2?.perishables?.dailyLoss['豆腐'] ?? 0;
      await h.goAndArrive(owner, 'county-tofu');
      const shelve = await h.pickAndDo(owner, {
        step: '把 6 块豆腐摆上柜台',
        app: '组织',
        more: true,
        match: /把豆香豆腐坊的 豆腐 摆上柜台卖/u,
        amount: '8 元',
        quantity: '6',
      });
      if (!shelve.ok) return { ok: false, step: '摆上柜台', reason: 'shelve-failed' };
      const told = (await h.look(owner, { app: '组织' })).raw.includes(
        `豆腐 ${Math.round(rate * 100)}%`,
      );
      h.record('「组织」写明豆腐每天坏多少', told, `每天 ${Math.round(rate * 100)}%`);
      const offer = Object.values(h.runtime.state.world.residentCommerce?.offers ?? {}).find(
        (o) => o.active && o.commodity === '豆腐' && o.sellerAccount?.id === 'tofu',
      )!;
      const stock = h.enterprise('tofu').inventory['豆腐'] ?? 0;
      const shelf = offer.shelf ?? 0;
      const cash = h.enterprise('tofu').balance;
      const dayMs = 86_400_000;
      h.advanceTo((Math.floor(h.runtime.state.world.clock.now / dayMs) + 1) * dayMs + 60_000);
      const stockAfter = h.enterprise('tofu').inventory['豆腐'] ?? 0;
      const shelfAfter = h.runtime.state.world.residentCommerce?.offers[offer.id]?.shelf ?? 0;
      const ok =
        told &&
        rate > 0 &&
        Math.abs(stockAfter - stock * (1 - rate)) < 1e-6 &&
        shelfAfter === shelf - Math.round(shelf * rate) &&
        h.enterprise('tofu').balance === cash;
      h.record(
        '过了半夜，库存和柜台按比例少了，钱不动',
        ok,
        `库存 ${stock} → ${stockAfter}，柜台 ${shelf} → ${shelfAfter}`,
      );
      return ok ? { ok: true } : { ok: false, step: '每天损耗', reason: 'no-daily-loss' };
    },
  },
  {
    id: 'production.equipment-depreciates-in-books',
    domain: '生产者',
    title:
      '豆腐坊主在「组织」的账本看到设备现值和每天折多少 → 过了半夜，设备现值少了一天的折旧、累计盈亏跟着少、现金不动 → 账本写明已折旧多少',
    role: '豆香豆腐坊主',
    run: async (h) => {
      const owner = h.enterprise('tofu').ownerAgentId;
      const before = h.enterprise('tofu');
      const shown = (await h.look(owner, { app: '组织' })).raw;
      const told =
        before.equipmentValue !== undefined &&
        shown.includes(`设备现值 ${(before.equipmentValue / 100).toFixed(0)}`) &&
        shown.includes('每天折掉约');
      h.record(
        '「组织」账本写明设备现值和每天折旧',
        told,
        `设备 ${(before.equipmentValue ?? 0) / 100} 元`,
      );
      const dayMs = 86_400_000;
      h.advanceTo((Math.floor(h.runtime.state.world.clock.now / dayMs) + 1) * dayMs + 60_000);
      const after = h.enterprise('tofu');
      const worn = (before.equipmentValue ?? 0) - (after.equipmentValue ?? 0);
      const booked = (before.retainedEarnings ?? 0) - (after.retainedEarnings ?? 0);
      const again = (await h.look(owner, { app: '组织' })).raw.includes('设备折旧');
      const ok =
        told &&
        worn > 0 &&
        (after.equipmentDepreciation ?? 0) - (before.equipmentDepreciation ?? 0) === worn &&
        booked === worn &&
        after.balance === before.balance &&
        again;
      h.record(
        '过了半夜，设备少一天折旧、累计盈亏跟着少、现金不动',
        ok,
        `设备 -${worn / 100} 元、累计盈亏 -${booked / 100} 元、现金 ${before.balance / 100} → ${after.balance / 100} 元`,
      );
      return ok ? { ok: true } : { ok: false, step: '设备折旧', reason: 'no-depreciation' };
    },
  },
  {
    id: 'production.novice-makes-less',
    domain: '生产者',
    title:
      '豆腐坊主在「组织」看到各人熟练度 → 招一个没干过这一行的新手 → 坊主和新手各上 2 小时班做豆腐，新手做得少 → 新手的练习时数记下，「职场」写明练到多少算熟',
    role: '豆香豆腐坊主 + 一个失业居民',
    run: async (h) => {
      const terms = h.runtime.manifest.townDefinition?.gen2?.proficiency;
      if (terms === undefined) return { ok: false, step: '熟练度条款', reason: 'no-proficiency' };
      const firm = h.enterprise('tofu');
      const owner = firm.ownerAgentId;
      const novice = h.findUnemployed(10_000);
      const shown = (await h.look(owner, { app: '组织' })).raw;
      const facts = shown.includes(`${firm.name}这一行的熟练度`) && shown.includes('熟手');
      h.record('「组织」写明各人熟练度', facts, facts ? '有' : '无');
      if (!facts) return { ok: false, step: '「组织」写明熟练度', reason: 'no-proficiency-facts' };
      const post = await h.pickAndDo(owner, {
        step: '豆腐坊贴招工启事（日薪 120 元）',
        app: '组织',
        more: true,
        match: new RegExp(`${firm.name} 贴招工启事`, 'u'),
        amount: '120 元',
      });
      if (!post.ok) return { ok: false, step: '贴招工启事', reason: 'post-job-failed' };
      const hired = await h.applyAndAnswer(
        novice,
        new RegExp(`应聘 ${firm.name}`, 'u'),
        owner,
        'accept',
      );
      const onRoster =
        hired && (h.enterprise('tofu').employeeAgentIds as readonly string[]).includes(novice);
      h.record('新手被坊主雇上', onRoster, `${novice}`);
      if (!onRoster) return { ok: false, step: '应聘豆腐坊', reason: 'join-failed' };
      const told = (await h.look(novice, { app: '职场' })).raw.includes(
        `${terms.steps[0]!.label}（这一行练了 0 小时`,
      );
      h.record('「职场」写明自己是新手', told, told ? '有' : '无');
      const shift = async (who: string, step: string) => {
        const arrive = await h.goAndArrive(who, 'county-tofu');
        if (!arrive.ok) return undefined;
        const before = h.enterprise('tofu').inventory['豆腐'] ?? 0;
        const work = await h.pickAndDo(who, { step, more: true, match: /做 豆腐/u, quantity: '2' });
        if (!work.ok) return undefined;
        h.advanceTo(h.runtime.state.world.clock.now + 2 * HOUR_MS + 60_000);
        return (h.enterprise('tofu').inventory['豆腐'] ?? 0) - before;
      };
      // The firm lacks one input of tofu (运输服务): the owner buys it in from outside first.
      await h.goAndArrive(owner, 'county-tofu');
      const buyIn = await h.pickAndDo(owner, {
        step: '外地 App 以作坊名义进 5 份运输服务',
        app: '外地',
        more: true,
        match: /以豆香豆腐坊的名义从外地进 运输服务/u,
        quantity: '5',
      });
      if (!buyIn.ok) return { ok: false, step: '进料', reason: 'cannot-source-inputs' };
      const practised = await shift(owner, '坊主自己上 2 小时班做豆腐');
      const newcomer = await shift(novice, '新手上 2 小时班做豆腐');
      const hours = practiceHoursOf(h.runtime.state.world, novice, firm.industryTag!);
      const ok =
        told &&
        practised !== undefined &&
        newcomer !== undefined &&
        newcomer > 0 &&
        newcomer < practised &&
        Math.abs(hours - 2) < 0.05;
      h.record(
        '新手做得比熟手少，练习时数记下',
        ok,
        `坊主豆腐 +${practised}、新手豆腐 +${newcomer}、新手练了 ${Math.round(hours * 100) / 100} 小时`,
      );
      return ok ? { ok: true } : { ok: false, step: '新手做得少', reason: 'no-proficiency-effect' };
    },
  },
  {
    id: 'production.owner-self-work-and-export',
    domain: '生产者',
    title: '单人作坊主在自家作坊做豆腐（不领工钱）→ 豆腐进企业库存 → 以作坊名义卖给外地、钱进作坊',
    role: '豆香豆腐坊主（0 雇员）',
    run: async (h) => {
      const owner = h.enterprise('tofu').ownerAgentId;
      await h.goAndArrive(owner, 'county-tofu');
      // The firm lacks one input of tofu (运输服务): the 组织 app says so, and 外地 buys it in.
      const status = await h.look(owner, { app: '组织' });
      const told = /做 豆腐.*还缺：[^。]*运输服务/u.test(status.raw);
      h.record(
        '组织 App 说清做豆腐还缺什么',
        told,
        told ? '缺 运输服务' : status.raw.slice(0, 300),
      );
      const buyIn = await h.pickAndDo(owner, {
        step: '外地 App 以作坊名义进 2 份运输服务',
        app: '外地',
        more: true,
        match: /以豆香豆腐坊的名义从外地进 运输服务/u,
        quantity: '2',
      });
      if (!told || !buyIn.ok)
        return {
          ok: false,
          step: '外地 App 以作坊名义进 2 份运输服务',
          reason: 'cannot-source-inputs',
        };
      const before = h.enterprise('tofu');
      const ownerCashBefore = h.agent(owner).balance;
      const make = await h.pickAndDo(owner, {
        step: '在自家作坊做豆腐 4 小时',
        more: true,
        match: /在自家豆香豆腐坊干活（不领工钱），做 豆腐/u,
        quantity: '4',
      });
      if (!make.ok)
        return { ok: false, step: '在自家作坊做豆腐 4 小时', reason: 'owner-cannot-produce' };
      h.advanceTo(h.runtime.state.world.clock.now + 4 * HOUR_MS + 60_000);
      const after = h.enterprise('tofu');
      const tofuMade = (after.inventory['豆腐'] ?? 0) - (before.inventory['豆腐'] ?? 0);
      const soyUsed = (before.inventory['大豆'] ?? 0) - (after.inventory['大豆'] ?? 0);
      const ownerUnpaid = h.agent(owner).balance === ownerCashBefore;
      const firmCashSame = after.balance === before.balance;
      const made = tofuMade >= 3 && soyUsed > 0 && ownerUnpaid && firmCashSame;
      h.record(
        '核对豆腐进企业库存、店主不领工钱',
        made,
        `豆腐 +${tofuMade}、大豆 -${Math.round(soyUsed * 100) / 100}、店主个人账不变=${ownerUnpaid}、作坊现金不变=${firmCashSame}`,
      );
      if (!made)
        return {
          ok: false,
          step: '核对豆腐进企业库存、店主不领工钱',
          reason: 'owner-production-mismatch',
        };
      const cashBefore = h.enterprise('tofu').balance;
      const stockBefore = h.enterprise('tofu').inventory['豆腐'] ?? 0;
      const sell = await h.pickAndDo(owner, {
        step: '外地 App 以作坊名义卖 3 块豆腐',
        app: '外地',
        more: true,
        match: /以豆香豆腐坊的名义把 豆腐 卖给外地/u,
        quantity: '3',
      });
      if (!sell.ok)
        return {
          ok: false,
          step: '外地 App 以作坊名义卖 3 块豆腐',
          reason: 'enterprise-export-failed',
        };
      const gain = h.enterprise('tofu').balance - cashBefore;
      const sold = stockBefore - (h.enterprise('tofu').inventory['豆腐'] ?? 0);
      const ok = gain > 0 && sold === 3 && h.agent(owner).balance === ownerCashBefore;
      h.record('核对出口走企业账', ok, `作坊 +${gain / 100} 元、库存 -${sold}`);
      return ok
        ? { ok: true }
        : { ok: false, step: '核对出口走企业账', reason: 'export-wrong-account' };
    },
  },
  {
    id: 'retail.owner-work-must-not-drain-treasury',
    domain: '零售店主',
    title: '私企店主在自己店里没有「上班领公岗工资」，镇财政不为私企老板发薪',
    role: '全部 10 家私企店主',
    run: async (h) => {
      const leaks: string[] = [];
      for (const firm of Object.values(h.runtime.state.world.enterprises).sort((a, b) =>
        a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
      )) {
        const owner = firm.ownerAgentId;
        const menu = await h.look(owner, { more: true });
        const handle = menu.items.find((i) => /上班做/u.test(i.label));
        if (handle !== undefined) leaks.push(`${firm.name}:${handle.label}`);
        // The world's own rule, not only the menu: public work for an owner's job is refused.
        const job = h.agent(owner).job;
        if (job !== null) {
          const treasuryBefore = h.runtime.state.world.treasury ?? 0;
          const direct = h.invokeDirect(owner, 'world.work', {
            occupationName: job,
            laborSeconds: 3600,
          });
          if (direct || (h.runtime.state.world.treasury ?? 0) < treasuryBefore)
            leaks.push(`${firm.name}:world.work 被接受`);
        }
      }
      h.record(
        '核对私企店主不能走公岗领财政工资',
        leaks.length === 0,
        leaks.join('；') || '无一可领',
      );
      if (leaks.length > 0)
        return {
          ok: false,
          step: '核对私企店主不能走公岗领财政工资',
          reason: 'private-owner-paid-by-public-treasury',
        };
      // The grocer at her own shop: no 上班 handle there either.
      const grocer = h.enterprise('grocery').ownerAgentId;
      await h.goAndArrive(grocer, 'county-grocery');
      const atShop = await h.look(grocer, { more: true });
      const work = atShop.items.find((i) => /上班做店主/u.test(i.label));
      h.record('店主在店里没有「上班做店主」', work === undefined, work?.label ?? '无');
      return work === undefined
        ? { ok: true }
        : { ok: false, step: '店主在店里没有「上班做店主」', reason: 'owner-public-work-handle' };
    },
  },

  // ── 3. 打工者与雇佣 ─────────────────────────────────────────────────────────────────────────
  {
    id: 'employment.post-hire-work-pay',
    domain: '打工者',
    title:
      '雇主招工 → 两个没工作的人应聘 → 店主拒一个、答应一个（雇谁由店主定）→ 被雇上的去上班 → 干活领工资扣个税',
    role: '镇口小卖部店主 + 两个失业居民',
    run: async (h) => {
      const shop = h.enterprise('grocery');
      const owner = shop.ownerAgentId;
      const worker = h.findUnemployed(10_000);
      const other = Object.values(h.runtime.state.world.agents)
        .filter((a) => a.job === null && a.agentId !== worker && a.agentId !== owner)
        .sort(
          (a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'),
        )[0]?.agentId;
      const beforeJoin = h.agent(worker);
      h.record('选定求职者', true, `${worker} loc=${beforeJoin.locationId} job=${beforeJoin.job}`);

      const post = await h.pickAndDo(owner, {
        step: '组织 App 发布招工（日薪 160 元）',
        app: '组织',
        more: true,
        match: /镇口小卖部.*招一个店主/u,
        amount: '160 元',
      });
      if (!post.ok) return { ok: false, step: '组织 App 发布招工', reason: 'post-job-failed' };

      // Applying asks the owner; the owner turns one applicant down and takes the other.
      if (other !== undefined) {
        const declined = await h.applyAndAnswer(other, /应聘 镇口小卖部/u, owner, 'decline');
        const stillJobless =
          declined &&
          !(h.enterprise('grocery').employeeAgentIds as readonly string[]).includes(other);
        h.record('店主拒了另一个应聘的人，那人仍没有工作', stillJobless, `${other}`);
        if (!stillJobless) return { ok: false, step: '店主拒绝应聘', reason: 'decline-hired' };
      }
      const hired = await h.applyAndAnswer(worker, /应聘 镇口小卖部/u, owner, 'accept');
      const onRoster =
        hired && (h.enterprise('grocery').employeeAgentIds as readonly string[]).includes(worker);
      h.record('店主答应后才进名册', onRoster, `job=${h.agent(worker).job}`);
      if (!onRoster) return { ok: false, step: '职场 App 应聘镇口小卖部', reason: 'join-failed' };

      const goWork = await h.pickAndDo(worker, {
        step: '此地菜单点击去上班',
        match: /去 日杂店 上班/u,
      });
      if (!goWork.ok) return { ok: false, step: '此地菜单点击去上班', reason: 'go-to-work-failed' };
      const arrived = h.waitForArrival(worker, 'county-grocery');
      const afterArrive = h.agent(worker);
      const act = h.runtime.state.world.activityTimeByAgent?.[worker];
      h.record(
        '到达日杂店',
        arrived,
        `loc=${afterArrive.locationId} job=${afterArrive.job} busy=${act?.activity ?? 'none'}@${act?.availableAt ?? 0}/now=${h.runtime.state.world.clock.now}`,
      );
      if (!arrived) return { ok: false, step: '到达日杂店', reason: 'not-arrived' };

      const shopCashBefore = h.enterprise('grocery').balance;
      const workerCashBefore = h.agent(worker).balance;
      const work = await h.pickAndDo(worker, {
        step: '到岗后上班 4 小时',
        match: /上班做店主/u,
        quantity: '4',
      });
      if (!work.ok) return { ok: false, step: '到岗后上班 4 小时', reason: 'work-failed' };
      h.advance(4 * HOUR_MS + 60_000);

      const wagePaid = h.agent(worker).balance - workerCashBefore;
      const shopSpent = shopCashBefore - h.enterprise('grocery').balance;
      const ok = wagePaid > 0 && shopSpent >= wagePaid;
      h.record(
        '核对工资结算与企业扣款',
        ok,
        `雇工净得 ${wagePaid / 100}元 / 企业支出 ${shopSpent / 100}元`,
      );
      return ok ? { ok: true } : { ok: false, step: '核对工资结算与企业扣款', reason: 'no-wage' };
    },
  },
  {
    id: 'employment.continuing-wage-arrears-claim-and-sue',
    domain: '打工者',
    title:
      '店主用「长期雇工」约定按日薪雇人（定期结）→ 对方答应即进名册并照班上工 → 店里没钱，工钱欠下 → 发薪日镇上结不清，过宽限期记欠薪违约 → 雇工在职场讨薪、起诉 → 店主注资后讨薪讨回',
    role: '镇口小卖部店主 + 失业居民',
    run: async (h) => {
      const shop = h.enterprise('grocery');
      const owner = shop.ownerAgentId;
      const worker = h.findUnemployed(10_000);
      // The menu's line proposes it with a 30-day payday; the loop writes a one-day payday to
      // reach it within the run (the same template, through propose).
      const menu = await h.look(owner, { app: '组织', more: true });
      const line = menu.items.find((i) => /长期雇一个人来镇口小卖部/u.test(i.label));
      h.record('组织 App 有「长期雇一个人」', line !== undefined, line?.label ?? '无');
      if (line === undefined)
        return { ok: false, step: '组织 App 有「长期雇一个人」', reason: 'no-employ-line' };
      const prop = await h.g2(owner, 'propose', {
        to: worker,
        text: '雇你来镇口小卖部，每天 08:00 到 16:00，日薪 160 元，每天结，干到第 10 天',
        template: 'employ',
        values: {
          occupation: '店主',
          place: 'county-grocery',
          leaveAt: '08:00',
          workUntil: '16:00',
          wage: '160 元',
          payEvery: 1,
          until: '10 天后',
        },
      });
      const ref = (prop.parsed?.data as { proposed?: string } | undefined)?.proposed;
      h.record('店主提出长期雇工约定', prop.ok && ref !== undefined, ref ?? `${prop.error}`);
      if (!prop.ok || ref === undefined)
        return { ok: false, step: '店主提出长期雇工约定', reason: `${prop.error}` };
      const acc = await h.g2(worker, 'respond', { ref, answer: 'accept' });
      const joined =
        acc.ok &&
        (h.enterprise('grocery').employeeAgentIds as readonly string[]).includes(worker) &&
        h.enterprise('grocery').employeeWageOffers?.[worker] === 16_000;
      h.record(
        '答应后进名册、日薪 160 元',
        joined,
        acc.ok ? `job=${h.agent(worker).job}` : `${acc.error}`,
      );
      if (!joined) return { ok: false, step: '答应后进名册、日薪 160 元', reason: `${acc.error}` };
      // The owner empties the till before any wage is owed (an owner's draw).
      const till = Math.floor(h.enterprise('grocery').balance / 100);
      const draw = await h.pickAndDo(owner, {
        step: '店主把店里现金提光',
        app: '组织',
        more: true,
        match: /从镇口小卖部提钱给自己/u,
        amount: `${till} 元`,
      });
      if (!draw.ok) return { ok: false, step: '店主把店里现金提光', reason: 'draw-failed' };
      const obligationId = `${ref}.1`;
      // The body keeps the shift; the payday comes; the grace runs out.
      const payday = h.runtime.state.agreements?.obligations[obligationId];
      if (payday === undefined)
        return { ok: false, step: '发薪日义务', reason: 'missing-wages-obligation' };
      h.advanceTo(payday.graceUntil + 60_000);
      const arrears = h.enterprise('grocery').wageArrears ?? 0;
      const defaulted =
        h.runtime.state.agreements?.obligations[obligationId]?.status === 'defaulted';
      h.record(
        '照班上工、店里没钱：欠薪，过宽限期记违约',
        arrears > 0 && defaulted,
        `欠薪 ${arrears / 100} 元，义务 ${obligationId} ${h.runtime.state.agreements?.obligations[obligationId]?.status}`,
      );
      if (!(arrears > 0 && defaulted))
        return {
          ok: false,
          step: '照班上工、店里没钱：欠薪，过宽限期记违约',
          reason: 'no-arrears',
        };
      // The worker sues on the default, and claims the wage once the owner puts money in.
      const file = await h.g2(worker, 'appeal', {
        action: 'file',
        ref: obligationId,
        text: '镇口小卖部欠我工钱不付，请求裁决付清',
      });
      const caseId = (file.parsed?.data as { case?: string } | undefined)?.case;
      h.record('雇工就欠薪起诉', file.ok && caseId !== undefined, caseId ?? `${file.error}`);
      if (!file.ok || caseId === undefined)
        return { ok: false, step: '雇工就欠薪起诉', reason: `${file.error}` };
      const fund = await h.pickAndDo(owner, {
        step: '店主往店里注资',
        app: '组织',
        more: true,
        match: /往镇口小卖部注资/u,
        amount: '1000 元',
      });
      if (!fund.ok) return { ok: false, step: '店主往店里注资', reason: 'fund-failed' };
      const workerBefore = h.agent(worker).balance;
      const claim = await h.pickAndDo(worker, {
        step: '雇工在职场讨薪',
        app: '职场',
        more: true,
        match: /向镇口小卖部讨要欠你的工钱/u,
      });
      const got = h.agent(worker).balance - workerBefore;
      const ok = claim.ok && got > 0 && (h.enterprise('grocery').wageArrears ?? 0) < arrears;
      h.record(
        '讨薪讨回',
        ok,
        `雇工收到 ${got / 100} 元，店里还欠 ${(h.enterprise('grocery').wageArrears ?? 0) / 100} 元`,
      );
      return ok ? { ok: true } : { ok: false, step: '讨薪讨回', reason: 'claim-failed' };
    },
  },
  {
    id: 'employment.public-post-menu-visibility',
    domain: '打工者',
    title: '失业者打开默认「职场」菜单能看到唯一开放公岗（护士）',
    role: '失业居民',
    run: async (h) => {
      const seeker = h.findUnemployed(10_000);
      const defaultJobs = await h.look(seeker, { app: '职场', more: false });
      const nurseVisible = defaultJobs.items.some((item) => /申请公岗：护士/u.test(item.label));
      h.record(
        '查看默认职场菜单（前 7 项）',
        nurseVisible,
        nurseVisible
          ? '护士在默认菜单中可见'
          : `默认前 ${defaultJobs.items.length} 项全为 0 名额职业：${defaultJobs.items.map((i) => i.label).join(' | ')}`,
      );
      return nurseVisible
        ? { ok: true }
        : {
            ok: false,
            step: '查看默认职场菜单（前 7 项）',
            reason: 'open-public-post-buried-under-zero-capacity-occupations',
            atRegisteredBreakpoint: true,
          };
    },
  },
  {
    id: 'employment.public-worker-commute-and-work',
    domain: '打工者',
    title: '公岗员工（医生）在家点「去上班」到卫生院 → 上班领公岗工资；在别处不能上公岗的班',
    role: '镇卫生院医生',
    run: async (h) => {
      const doctor = h.findPublicWorker('医生');
      const elsewhere = await h.goAndArrive(doctor, 'county-noodle-shop');
      if (!elsewhere.ok) return { ok: false, step: '医生去面馆', reason: `${elsewhere.reason}` };
      const wrong = (await h.look(doctor, { more: true })).items.find((i) =>
        /上班做医生/u.test(i.label),
      );
      h.record('在面馆没有「上班做医生」', wrong === undefined, wrong?.label ?? '无');
      if (wrong !== undefined)
        return { ok: false, step: '在面馆没有「上班做医生」', reason: 'public-work-anywhere' };
      const home = h.agent(doctor).residenceLocationId;
      if (home === null || home === undefined)
        return { ok: false, step: '定位医生住处', reason: 'no-residence' };
      await h.goAndArrive(doctor, home);
      const go = await h.pickAndDo(doctor, {
        step: '在家点去卫生院上班',
        more: true,
        match: /去 镇卫生院 上班/u,
      });
      if (!go.ok)
        return {
          ok: false,
          step: '在家点去卫生院上班',
          reason: 'public-worker-missing-commute-handle',
        };
      if (!h.waitForArrival(doctor, 'county-clinic'))
        return { ok: false, step: '到达卫生院', reason: 'not-arrived' };
      const cashBefore = h.agent(doctor).balance;
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const work = await h.pickAndDo(doctor, {
        step: '卫生院上班做医生 4 小时',
        match: /上班做医生/u,
        quantity: '4',
      });
      if (!work.ok) return { ok: false, step: '卫生院上班做医生 4 小时', reason: 'work-failed' };
      h.advanceTo(h.runtime.state.world.clock.now + 4 * HOUR_MS + 60_000);
      const paid = h.agent(doctor).balance - cashBefore;
      const fromTreasury = treasuryBefore - (h.runtime.state.world.treasury ?? 0);
      const ok = paid > 0 && fromTreasury >= paid;
      h.record(
        '核对公岗工资由财政发给医生',
        ok,
        `医生 +${paid / 100} 元 / 财政 -${fromTreasury / 100} 元`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '核对公岗工资由财政发给医生', reason: 'no-public-wage' };
    },
  },
  {
    id: 'employment.quit-switch-layoff-claim',
    domain: '打工者',
    title: '雇工辞职 → 应聘别家（换工作）→ 新东家辞退；公岗员工辞去公岗；在岗的人有离职入口',
    role: '磨坊雇工 + 小卖部店主 + 医生',
    run: async (h) => {
      const mill = h.enterprise('mill');
      const worker = mill.employeeAgentIds[0]!;
      const quit = await h.pickAndDo(worker, {
        step: '职场 App 辞去磨坊的工作',
        app: '职场',
        more: true,
        match: /辞去在老周磨坊的工作/u,
      });
      const left =
        quit.ok &&
        h.agent(worker).job === null &&
        !(h.enterprise('mill').employeeAgentIds as readonly string[]).includes(worker);
      h.record('辞职后不在磨坊名册、没有工作', left, `job=${h.agent(worker).job}`);
      if (!left) return { ok: false, step: '辞职后不在磨坊名册、没有工作', reason: 'quit-failed' };
      const grocer = h.enterprise('grocery').ownerAgentId;
      const post = await h.pickAndDo(grocer, {
        step: '小卖部贴招工启事',
        app: '组织',
        more: true,
        match: /镇口小卖部 贴招工启事/u,
        amount: '150 元',
      });
      const joined = await h.applyAndAnswer(worker, /应聘 镇口小卖部/u, grocer, 'accept');
      const switched =
        post.ok &&
        joined &&
        (h.enterprise('grocery').employeeAgentIds as readonly string[]).includes(worker);
      h.record('换到小卖部', switched, `job=${h.agent(worker).job}`);
      if (!switched) return { ok: false, step: '换到小卖部', reason: 'switch-failed' };
      const layoff = await h.pickAndDo(grocer, {
        step: '小卖部店主辞退新雇工',
        app: '组织',
        more: true,
        match: new RegExp(`辞退镇口小卖部的 .*（${worker}`, 'u'),
      });
      const laidOff =
        layoff.ok &&
        h.agent(worker).job === null &&
        !(h.enterprise('grocery').employeeAgentIds as readonly string[]).includes(worker);
      h.record('被辞退后不在名册、没有工作', laidOff, `job=${h.agent(worker).job}`);
      if (!laidOff)
        return { ok: false, step: '被辞退后不在名册、没有工作', reason: 'layoff-failed' };
      const doctor = h.findPublicWorker('医生');
      const resign = await h.pickAndDo(doctor, {
        step: '医生辞去公岗',
        app: '职场',
        more: true,
        match: /辞去公岗：医生/u,
      });
      const resigned = resign.ok && h.agent(doctor).job === null;
      h.record('辞去公岗后没有工作', resigned, `job=${h.agent(doctor).job}`);
      return resigned
        ? { ok: true }
        : { ok: false, step: '辞去公岗后没有工作', reason: 'public-resign-failed' };
    },
  },

  // ── 4. 普通消费者 ───────────────────────────────────────────────────────────────────────────
  {
    id: 'consumer.eat-and-sleep',
    domain: '普通消费者',
    title: '在家吃饭恢复饱腹、在家睡觉恢复精力',
    role: '普通居民',
    run: async (h) => {
      const actor = h
        .adultAgents()
        .filter((a) => (a.inventory['大米'] ?? 0) >= 1 && a.residenceLocationId !== null)
        .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))[0]!.agentId;
      const home = h.agent(actor).residenceLocationId!;
      await h.goAndArrive(actor, home);
      // Advance 6 hours so satiety and energy decay below 100.
      h.advance(6 * HOUR_MS);
      const satBefore = h.agent(actor).physiology.satiety;
      const riceBefore = h.agent(actor).inventory['大米'] ?? 0;

      const eat = await h.pickAndDo(actor, {
        step: '此地菜单吃大米',
        match: /吃自己的 大米/u,
        quantity: '1',
      });
      if (!eat.ok) return { ok: false, step: '此地菜单吃大米', reason: 'eat-failed' };
      const satAfter = h.agent(actor).physiology.satiety;
      const riceAfter = h.agent(actor).inventory['大米'] ?? 0;

      const energyBefore = h.agent(actor).physiology.energy;
      const sleep = await h.pickAndDo(actor, {
        step: '此地菜单在家睡 4 小时',
        match: /在家睡觉/u,
        quantity: '4',
      });
      if (!sleep.ok) return { ok: false, step: '此地菜单在家睡 4 小时', reason: 'sleep-failed' };
      h.advance(4 * HOUR_MS + 60_000);
      const energyAfter = h.agent(actor).physiology.energy;

      const ok = satAfter > satBefore && riceAfter === riceBefore - 1 && energyAfter > energyBefore;
      h.record(
        '核对吃睡生理恢复与消耗',
        ok,
        `饱腹 ${satBefore.toFixed(1)}->${satAfter.toFixed(1)}, 大米 ${riceBefore}->${riceAfter}, 精力 ${energyBefore.toFixed(1)}->${energyAfter.toFixed(1)}`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '核对吃睡生理恢复与消耗', reason: 'no-recovery' };
    },
  },
  {
    id: 'consumer.study-at-school',
    domain: '普通消费者',
    title: '步行到学校 → 此地菜单学习 → 学历分提升',
    role: '普通居民',
    run: async (h) => {
      const student = h.findUnemployed(50_000);
      const arrive = await h.goAndArrive(student, 'county-school');
      if (!arrive.ok) return { ok: false, step: '走到中心小学', reason: `${arrive.reason}` };
      const eduBefore = h.agent(student).educationScore;
      const study = await h.pickAndDo(student, {
        step: '此地菜单学习 2 小时',
        match: /在这里学习/u,
        quantity: '2',
      });
      if (!study.ok) return { ok: false, step: '此地菜单学习 2 小时', reason: 'study-failed' };
      h.advance(2 * HOUR_MS + 60_000);
      const eduAfter = h.agent(student).educationScore;
      const ok = eduAfter > eduBefore;
      h.record('核对学历分增长', ok, `educationScore ${eduBefore} -> ${eduAfter}`);
      return ok ? { ok: true } : { ok: false, step: '核对学历分增长', reason: 'edu-unchanged' };
    },
  },
  {
    id: 'consumer.habit-sleep-eat-commute',
    domain: '普通消费者',
    title: '用二代 habit 工具设置睡觉、吃饭与通勤上班习惯',
    role: '有工作的居民',
    run: async (h) => {
      const mill = h.enterprise('mill');
      const worker = mill.employeeAgentIds[0]!;
      const sleepH = await h.g2(worker, 'habit', {
        action: 'set',
        kind: 'sleep',
        at: '22:00',
        until: '06:30',
      });
      h.record('设置睡觉习惯', sleepH.ok, sleepH.ok ? '成功' : `${sleepH.error}`);
      if (!sleepH.ok) return { ok: false, step: '设置睡觉习惯', reason: `${sleepH.error}` };

      const eatH = await h.g2(worker, 'habit', {
        action: 'set',
        kind: 'eat',
        food: '大米',
        below: 45,
      });
      h.record('设置吃饭习惯', eatH.ok, eatH.ok ? '成功' : `${eatH.error}`);
      if (!eatH.ok) return { ok: false, step: '设置吃饭习惯', reason: `${eatH.error}` };

      const commuteH = await h.g2(worker, 'habit', {
        action: 'set',
        kind: 'commute-work',
        at: '08:00',
        until: '16:00',
        place: 'county-mill',
      });
      h.record('设置通勤上班习惯', commuteH.ok, commuteH.ok ? '成功' : `${commuteH.error}`);
      if (!commuteH.ok) return { ok: false, step: '设置通勤上班习惯', reason: `${commuteH.error}` };

      const listH = await h.g2(worker, 'habit', { action: 'list' });
      h.record('查看习惯列表', listH.ok, listH.ok ? '3 条习惯已登记' : `${listH.error}`);
      return listH.ok
        ? { ok: true }
        : { ok: false, step: '查看习惯列表', reason: `${listH.error}` };
    },
  },
  {
    id: 'consumer.habit-buy',
    domain: '普通消费者',
    title: '柜台有大米时，用二代 habit 工具设置自动买米习惯 → 身体按习惯去买 → 钱进店、米进口袋',
    role: '普通居民',
    customizeDefinition: withoutWardSupport,
    run: async (h) => {
      const shop = h.enterprise('supermarket');
      await h.goAndArrive(shop.ownerAgentId, 'county-supermarket');
      const shelve = await h.pickAndDo(shop.ownerAgentId, {
        step: '超市上架大米',
        app: '组织',
        more: true,
        match: /惠民超市.*大米.*摆上柜台/u,
        amount: '8 元',
      });
      if (!shelve.ok) return { ok: false, step: '超市上架大米', reason: 'shelve-failed' };

      const buyer = h.findUnemployed(50_000);
      const riceBefore = h.agent(buyer).inventory['大米'] ?? 0;
      const setBuy = await h.g2(buyer, 'habit', {
        action: 'set',
        kind: 'buy',
        food: '大米',
        below: riceBefore + 2,
        upTo: riceBefore + 5,
        maxPrice: '10 元',
      });
      h.record(
        '用 habit set kind=buy 设置买米习惯',
        setBuy.ok,
        setBuy.ok ? '成功' : `被拒: ${setBuy.error ?? setBuy.raw}`,
      );
      if (!setBuy.ok)
        return {
          ok: false,
          step: '用 habit set kind=buy 设置买米习惯',
          reason: setBuy.error ?? 'habit-buy-failed',
        };
      const shopCashBefore = h.enterprise('supermarket').balance;
      const buyerCashBefore = h.agent(buyer).balance;
      for (let i = 0; i < 24 && (h.agent(buyer).inventory['大米'] ?? 0) <= riceBefore; i += 1)
        h.advance(HOUR_MS);
      const bought = (h.agent(buyer).inventory['大米'] ?? 0) - riceBefore;
      const paid = buyerCashBefore - h.agent(buyer).balance;
      const shopGain = h.enterprise('supermarket').balance - shopCashBefore;
      const ok = bought > 0 && paid === bought * 800 && shopGain === paid;
      h.record(
        '身体按习惯到柜台买米，货款进企业账',
        ok,
        `买到 ${bought} 份、付 ${paid / 100} 元、超市入账 ${shopGain / 100} 元`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '身体按习惯到柜台买米，货款进企业账', reason: 'habit-buy-not-run' };
    },
  },
  {
    id: 'consumer.habit-buy-supplier-exception',
    domain: '普通消费者',
    title:
      '用二代 habit 工具指定供应商设补货习惯 → 身体正常自动买日用品 → 涨价超过上限时停下并把事实交还大脑 → 居民改高上限后按新价买成 → 取消习惯不再自动买',
    role: '超市店主 + 普通居民',
    customizeDefinition: withoutWardSupport,
    run: async (h) => {
      const shop = h.enterprise('supermarket');
      const owner = shop.ownerAgentId;
      const arriveOwner = await h.goAndArrive(owner, 'county-supermarket');
      if (!arriveOwner.ok)
        return { ok: false, step: '店主到惠民超市', reason: `${arriveOwner.reason}` };
      const shelve = await h.pickAndDo(owner, {
        step: '超市上架日用品',
        app: '组织',
        more: true,
        match: /惠民超市.*日用品.*摆上柜台/u,
        amount: '8 元',
      });
      if (!shelve.ok) return { ok: false, step: '超市上架日用品', reason: 'shelve-failed' };

      const buyer = h.findUnemployed(50_000);
      const heldBefore = h.agent(buyer).inventory['日用品'] ?? 0;
      const setBuy = await h.g2(buyer, 'habit', {
        action: 'set',
        kind: 'buy',
        food: '日用品',
        below: heldBefore + 2,
        upTo: heldBefore + 5,
        maxPrice: '10 元',
        supplier: owner,
      });
      h.record(
        '用 habit set kind=buy 指定供应商设置买日用品习惯',
        setBuy.ok,
        setBuy.ok ? '成功' : `被拒: ${setBuy.error ?? setBuy.raw}`,
      );
      if (!setBuy.ok)
        return {
          ok: false,
          step: '用 habit set kind=buy 指定供应商设置买日用品习惯',
          reason: setBuy.error ?? 'habit-buy-set-failed',
        };

      const liveOffer = () =>
        Object.values(h.runtime.state.world.residentCommerce?.offers ?? {}).find(
          (offer) =>
            offer.counter === true &&
            offer.active &&
            offer.commodity === '日用品' &&
            offer.sellerId === owner,
        );
      const shelfBefore = liveOffer()?.shelf;
      const offerId = liveOffer()?.id;
      const newCounterOrders = (since: ReadonlySet<string>) =>
        Object.values(h.runtime.state.world.residentCommerce?.orders ?? {}).filter(
          (order) =>
            !since.has(order.id) &&
            order.buyerId === buyer &&
            order.offerId === offerId &&
            order.status === 'completed',
        );
      const counterPayment = (fromSequence: number, orderId: string) => {
        const commits = h.runtime.journal.readCommits(
          fromSequence,
          h.runtime.state.revision - fromSequence + 1,
        );
        for (const commit of commits) {
          for (const event of commit.worldEvents ?? []) {
            if (event.type !== 'ResidentCommerceCommitted') continue;
            const payload = event.payload as unknown as {
              readonly events?: readonly {
                readonly type: string;
                readonly order?: { readonly id?: string };
              }[];
              readonly transactions?: readonly {
                readonly reason: string;
                readonly entries: readonly {
                  readonly account: { readonly accountId: string };
                  readonly amount: number;
                }[];
              }[];
            };
            if (
              !(payload.events ?? []).some(
                (entry) => entry.type === 'OrderChanged' && entry.order?.id === orderId,
              )
            )
              continue;
            const payment = (payload.transactions ?? []).find(
              (entry) => entry.reason === 'orders.buy-now',
            );
            if (payment !== undefined) return payment;
          }
        }
        return undefined;
      };
      const paymentOk = (
        payment: ReturnType<typeof counterPayment>,
        orderId: string,
        amount: number,
        sellerEnterpriseId: string,
      ) =>
        payment !== undefined &&
        payment.entries.reduce((sum, entry) => sum + entry.amount, 0) === 0 &&
        payment.entries.some(
          (entry) => entry.account.accountId === `agent:${buyer}` && entry.amount === -amount,
        ) &&
        payment.entries.some(
          (entry) =>
            entry.account.accountId === `enterprise:${sellerEnterpriseId}` &&
            entry.amount === amount,
        );
      const sequenceBefore = h.runtime.state.revision;
      const ordersBefore = new Set(
        Object.keys(h.runtime.state.world.residentCommerce?.orders ?? {}),
      );
      for (let i = 0; i < 24 && newCounterOrders(ordersBefore).length === 0; i += 1)
        h.advance(HOUR_MS);
      const bought = (h.agent(buyer).inventory['日用品'] ?? 0) - heldBefore;
      const orders = newCounterOrders(ordersBefore);
      const boughtByOrder = orders.reduce((sum, order) => sum + order.quantity, 0);
      const paid = orders.reduce((sum, order) => sum + order.total, 0);
      const shelfAfter = liveOffer()?.shelf;
      const paidOk =
        orders.length === 1 &&
        paymentOk(
          counterPayment(sequenceBefore, orders[0]!.id),
          orders[0]!.id,
          paid,
          'supermarket',
        );
      const normalOk =
        orders.length === 1 &&
        bought === boughtByOrder &&
        boughtByOrder > 0 &&
        paid === boughtByOrder * 800 &&
        paidOk &&
        (shelfBefore === undefined ||
          shelfAfter === undefined ||
          shelfBefore - shelfAfter === boughtByOrder);
      h.record(
        '身体按习惯向指定供应商自动买日用品，钱物守恒',
        normalOk,
        `买到 ${boughtByOrder} 份、付 ${paid / 100} 元、成交转账对平=${paidOk}`,
      );
      if (!normalOk)
        return {
          ok: false,
          step: '身体按习惯向指定供应商自动买日用品，钱物守恒',
          reason: 'habit-buy-conservation-failed',
        };

      const list = await h.g2(buyer, 'habit', { action: 'list' });
      const routines =
        (
          list.parsed?.data as
            | {
                readonly routines?: readonly {
                  readonly id: string;
                  readonly revision: number;
                  readonly kind: string;
                  readonly spec?: { readonly supplierId?: string };
                }[];
              }
            | undefined
        )?.routines ?? [];
      const routine = routines.find((entry) => entry.kind === 'buy');
      if (routine === undefined || routine.spec?.supplierId !== owner)
        return {
          ok: false,
          step: 'habit list 找到指定供应商的买日用品习惯',
          reason: 'habit-not-listed',
        };
      const heldAfterBuy = h.agent(buyer).inventory['日用品'] ?? 0;
      const modified = await h.g2(buyer, 'habit', {
        action: 'set',
        kind: 'buy',
        food: '日用品',
        id: routine.id,
        revision: routine.revision,
        below: heldAfterBuy + 1,
        upTo: heldAfterBuy + 2,
        maxPrice: '10 元',
      });
      const changedSpec = (
        modified.parsed?.data as {
          readonly routine?: { readonly spec?: { readonly supplierId?: string } };
        }
      )?.routine?.spec;
      const modifyOk = modified.ok && changedSpec?.supplierId === owner;
      h.record(
        '居民改习惯阈值时未写供应商，已写明的供应商保持不变',
        modifyOk,
        modifyOk ? `供应商=${owner}` : `失败: ${modified.error ?? modified.raw}`,
      );
      if (!modifyOk)
        return { ok: false, step: '居民改习惯阈值时保留供应商', reason: 'habit-modify-failed' };

      const reprice = await h.pickAndDo(owner, {
        step: '店主把日用品改价为 12 元（超过习惯上限 10 元）',
        app: '组织',
        more: true,
        match: /给惠民超市的 日用品 改价/u,
        amount: '12 元',
      });
      if (!reprice.ok)
        return { ok: false, step: '店主把日用品改价为 12 元', reason: 'reprice-failed' };

      const exceptionOf = (reason?: string) =>
        (h.runtime.state.residents[buyer]?.attention?.pending ?? []).find(
          (signal) =>
            signal.type === 'habit-exception' &&
            (reason === undefined || signal.key.endsWith(`:${reason}`)),
        );
      for (let i = 0; i < 48 && exceptionOf('price-out-of-bounds') === undefined; i += 1)
        h.advance(HOUR_MS);
      const exception = exceptionOf('price-out-of-bounds');
      const buyerResident = h.runtime.state.residents[buyer];
      const handbackOk =
        exception !== undefined &&
        exception.urgency === 'immediate' &&
        buyerResident?.wakeReason?.startsWith('interrupt:habit-exception:') === true &&
        buyerResident.nextWakeAt <= h.runtime.state.world.clock.now;
      h.record(
        '涨价超过上限时身体停下并立即把事实交还大脑',
        handbackOk,
        exception?.summary ?? '没有 habit-exception 信号',
      );
      if (!handbackOk)
        return { ok: false, step: '涨价超过上限时交还大脑', reason: 'no-price-exception' };

      const listAfterException = await h.g2(buyer, 'habit', { action: 'list' });
      const current = (
        listAfterException.parsed?.data as
          | {
              readonly routines?: readonly {
                readonly id: string;
                readonly revision: number;
                readonly lastOccurrence?: { readonly outcome?: string; readonly reason?: string };
              }[];
            }
          | undefined
      )?.routines?.find((entry) => entry.id === routine.id);
      if (
        current === undefined ||
        current.lastOccurrence?.outcome !== 'skipped' ||
        current.lastOccurrence.reason !== 'price-out-of-bounds'
      )
        return { ok: false, step: '习惯记录本次因价格跳过', reason: 'exception-not-recorded' };

      const raised = await h.g2(buyer, 'habit', {
        action: 'set',
        kind: 'buy',
        food: '日用品',
        id: routine.id,
        revision: current.revision,
        maxPrice: '12 元',
      });
      const raisedSpec = (
        raised.parsed?.data as
          | {
              readonly routine?: {
                readonly spec?: {
                  readonly maxUnitPrice?: number | string;
                  readonly supplierId?: string;
                };
              };
            }
          | undefined
      )?.routine?.spec;
      const raisedCap = raisedSpec?.maxUnitPrice;
      const raisedCapIs12 =
        raisedCap === 1_200 ||
        (typeof raisedCap === 'string' && /(?:^|\D)12(?:\.0+)?\s*元/u.test(raisedCap));
      const raisedOk = raised.ok && raisedCapIs12 && raisedSpec?.supplierId === owner;
      h.record(
        '居民决定改高最高单价到 12 元，其余条款和供应商保持',
        raisedOk,
        raisedOk ? '最高单价 12 元，供应商不变' : `失败: ${raised.error ?? raised.raw}`,
      );
      if (!raisedOk) return { ok: false, step: '居民改高最高单价', reason: 'habit-raise-failed' };

      const sequenceBeforeRetry = h.runtime.state.revision;
      const heldBeforeRetry = h.agent(buyer).inventory['日用品'] ?? 0;
      const retryOfferId = Object.values(h.runtime.state.world.residentCommerce?.offers ?? {}).find(
        (offer) =>
          offer.counter === true &&
          offer.active &&
          offer.commodity === '日用品' &&
          offer.sellerId === owner,
      )?.id;
      const retryOrdersSince = (since: ReadonlySet<string>) =>
        Object.values(h.runtime.state.world.residentCommerce?.orders ?? {}).filter(
          (order) =>
            !since.has(order.id) &&
            order.buyerId === buyer &&
            order.offerId === retryOfferId &&
            order.status === 'completed',
        );
      const retryOrdersBefore = new Set(
        Object.keys(h.runtime.state.world.residentCommerce?.orders ?? {}),
      );
      for (let i = 0; i < 72 && retryOrdersSince(retryOrdersBefore).length === 0; i += 1)
        h.advance(HOUR_MS);
      const boughtRetry = (h.agent(buyer).inventory['日用品'] ?? 0) - heldBeforeRetry;
      const retryOrders = retryOrdersSince(retryOrdersBefore);
      const retryQuantity = retryOrders.reduce((sum, order) => sum + order.quantity, 0);
      const paidRetry = retryOrders.reduce((sum, order) => sum + order.total, 0);
      const retryPaidOk =
        retryOrders.length === 1 &&
        paymentOk(
          counterPayment(sequenceBeforeRetry, retryOrders[0]!.id),
          retryOrders[0]!.id,
          paidRetry,
          'supermarket',
        );
      const retryOk =
        retryOrders.length === 1 &&
        retryQuantity > 0 &&
        paidRetry === retryQuantity * 1_200 &&
        retryPaidOk &&
        boughtRetry > 0;
      h.record(
        '改高上限后第二天按新价 12 元自动买成，钱物守恒',
        retryOk,
        `买到 ${retryQuantity} 份、付 ${paidRetry / 100} 元、成交转账对平=${retryPaidOk}`,
      );
      if (!retryOk)
        return { ok: false, step: '改高上限后按新价买成', reason: 'habit-retry-failed' };

      const listBeforeCancel = await h.g2(buyer, 'habit', { action: 'list' });
      const latest = (
        listBeforeCancel.parsed?.data as
          | { readonly routines?: readonly { readonly id: string; readonly revision: number }[] }
          | undefined
      )?.routines?.find((entry) => entry.id === routine.id);
      if (latest === undefined)
        return { ok: false, step: '取消前读取习惯版本', reason: 'habit-not-found' };
      // Arm the threshold above the stock on hand so an active habit would fire on the next
      // occurrence; cancelling it must then keep the stock and cash untouched.
      const heldBeforeArm = h.agent(buyer).inventory['日用品'] ?? 0;
      const armed = await h.g2(buyer, 'habit', {
        action: 'set',
        kind: 'buy',
        food: '日用品',
        id: latest.id,
        revision: latest.revision,
        below: heldBeforeArm + 1,
        upTo: heldBeforeArm + 2,
        maxPrice: '12 元',
      });
      const armedRoutine = (
        armed.parsed?.data as
          | {
              readonly routine?: {
                readonly id: string;
                readonly revision: number;
                readonly spec?: { readonly supplierId?: string; readonly whenBelow?: number };
              };
            }
          | undefined
      )?.routine;
      const armedOk =
        armed.ok &&
        armedRoutine?.spec?.supplierId === owner &&
        (armedRoutine?.spec?.whenBelow ?? 0) > heldBeforeArm;
      if (!armedOk || armedRoutine === undefined)
        return {
          ok: false,
          step: '取消前把补货阈值抬到现有库存之上',
          reason: 'habit-arm-failed',
        };
      const cancelled = await h.g2(buyer, 'habit', {
        action: 'cancel',
        id: armedRoutine.id,
        revision: armedRoutine.revision,
      });
      const cancelledRoutine = h.runtime.state.residents[buyer]?.routines?.find(
        (entry) => entry.id === routine.id,
      );
      const cancelOk = cancelled.ok && cancelledRoutine?.status === 'cancelled';
      const pendingBeforeCancel = (
        h.runtime.state.residents[buyer]?.attention?.pending ?? []
      ).filter((signal) => signal.type === 'habit-exception');
      const cancelOfferId = Object.values(
        h.runtime.state.world.residentCommerce?.offers ?? {},
      ).find(
        (offer) =>
          offer.counter === true &&
          offer.active &&
          offer.commodity === '日用品' &&
          offer.sellerId === owner,
      )?.id;
      const heldAfterCancel = h.agent(buyer).inventory['日用品'] ?? 0;
      const ordersBeforeCancel = new Set(
        Object.keys(h.runtime.state.world.residentCommerce?.orders ?? {}),
      );
      h.advanceTo(h.runtime.state.world.clock.now + 25 * HOUR_MS);
      const heldAfterCancelFinal = h.agent(buyer).inventory['日用品'] ?? 0;
      const cashAfterCancelFinal = h.agent(buyer).balance;
      const pendingAfterCancel = (
        h.runtime.state.residents[buyer]?.attention?.pending ?? []
      ).filter((signal) => signal.type === 'habit-exception');
      const noNewOrder = Object.values(h.runtime.state.world.residentCommerce?.orders ?? {}).every(
        (order) =>
          ordersBeforeCancel.has(order.id) ||
          order.buyerId !== buyer ||
          order.offerId !== cancelOfferId ||
          order.status !== 'completed',
      );
      const noNewException = pendingAfterCancel.length <= pendingBeforeCancel.length;
      const stockQuiet = heldAfterCancelFinal === heldAfterCancel;
      const cancelQuiet = cancelOk && noNewOrder && noNewException && stockQuiet;
      h.record(
        '居民取消习惯后不再自动买，也不产生新的交还信号',
        cancelQuiet,
        cancelQuiet
          ? `已取消，25 小时内无自动买入（库存=${heldAfterCancelFinal}、余额=${cashAfterCancelFinal / 100}元）`
          : `取消失败或仍有自动执行: ${cancelled.error ?? cancelled.raw}`,
      );
      return cancelQuiet
        ? { ok: true }
        : { ok: false, step: '居民取消习惯', reason: 'habit-cancel-failed' };
    },
  },
  {
    id: 'consumer.wear-out-and-replace',
    domain: '普通消费者',
    title:
      '家里的日用洗护用完（东西会用完、会坏）→「此地」写明日子里缺着什么 → 到小卖部柜台买日用品 →「此地」用上 → 不再缺',
    role: '镇口小卖部店主 + 一个居民',
    run: async (h) => {
      const now = () => h.runtime.state.world.clock.now;
      const lastOf = (id: string) =>
        Math.max(
          0,
          ...(h.agent(id).durableGoods ?? [])
            .filter((lot) => lot.commodityName === '日用品' || lot.commodityName === '日化用品')
            .map((lot) => lot.expiresAt),
        );
      const grocer = h.enterprise('grocery').ownerAgentId;
      const resident = Object.values(h.runtime.state.world.agents)
        .filter((a) => a.agentId !== grocer && lastOf(a.agentId) > 0 && a.balance > 300_000)
        .sort(
          (a, b) => lastOf(a.agentId) - lastOf(b.agentId) || a.agentId.localeCompare(b.agentId),
        )[0];
      if (resident === undefined) return { ok: false, step: '找人', reason: 'no-resident' };
      const who = resident.agentId;
      await h.goAndArrive(grocer, 'county-grocery');
      const shelve = await h.pickAndDo(grocer, {
        step: '小卖部把日用品摆上柜台',
        app: '组织',
        more: true,
        match: /把镇口小卖部的 日用品 摆上柜台卖/u,
        amount: '30 元',
        quantity: '20',
      });
      if (!shelve.ok) return { ok: false, step: '摆上日用品', reason: 'shelve-failed' };
      h.advanceTo(Math.max(now(), lastOf(who)) + HOUR_MS);
      const before = await h.look(who);
      const missing = /日子里缺着：[^。]*日用洗护/u.test(before.raw);
      h.record(
        '东西用完，「此地」写明缺着日用洗护',
        missing,
        before.raw.match(/日子里缺着[^"]*/u)?.[0] ?? before.raw.slice(0, 200),
      );
      if (!missing) return { ok: false, step: '写明缺着', reason: 'need-not-shown' };
      const go = await h.goAndArrive(who, 'county-grocery');
      if (!go.ok) return { ok: false, step: '去小卖部', reason: `${go.reason}` };
      const buy = await h.pickAndDo(who, {
        step: '在小卖部柜台买 1 份日用品',
        more: true,
        match: /买 日用品/u,
        quantity: '1',
      });
      if (!buy.ok) return { ok: false, step: '买日用品', reason: 'buy-failed' };
      const use = await h.pickAndDo(who, {
        step: '「此地」用上自己的日用品',
        more: true,
        match: /用上自己的 日用品/u,
        quantity: '1',
      });
      const after = await h.look(who);
      const met = use.ok && !/日用洗护/u.test(after.raw) && lastOf(who) > now();
      h.record('用上以后不再缺', met, `用到 第 ${Math.floor(lastOf(who) / 86_400_000)} 天`);
      return met ? { ok: true } : { ok: false, step: '用上', reason: 'still-missing' };
    },
  },
  {
    id: 'consumer.see-doctor',
    domain: '普通消费者',
    title: '镇卫生院医生在班 → 居民到卫生院「此地」看病 → 诊费进镇财政 → 体力恢复',
    role: '普通居民 + 卫生院医生（公岗）',
    run: async (h) => {
      const patient = h.findUnemployed(50_000);
      const doctor = h.findPublicWorker('医生');
      const home = h.agent(doctor).residenceLocationId;
      if (home === undefined || home === null)
        return { ok: false, step: '医生下班回家', reason: 'doctor-has-no-home' };
      const doctorHome = await h.goAndArrive(doctor, home);
      if (!doctorHome.ok)
        return { ok: false, step: '医生下班回家', reason: `${doctorHome.reason}` };
      const arrive = await h.goAndArrive(patient, 'county-clinic');
      if (!arrive.ok) return { ok: false, step: '走到镇卫生院', reason: `${arrive.reason}` };
      const before = await h.look(patient, { more: true });
      const unstaffed = before.items.some((i) => /在这里看病/u.test(i.label));
      h.record(
        '医生不在班时没有看病句柄',
        !unstaffed,
        unstaffed ? `无人在班却能看病：${before.lines.join(' | ')}` : '无人在班',
      );
      if (unstaffed)
        return { ok: false, step: '医生不在班时没有看病句柄', reason: 'unstaffed-care' };
      const doctorArrive = await h.goAndArrive(doctor, 'county-clinic');
      if (!doctorArrive.ok)
        return { ok: false, step: '医生到卫生院', reason: `${doctorArrive.reason}` };
      const moneyBefore = h.moneySupply();
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const cashBefore = h.agent(patient).balance;
      const healthBefore = h.agent(patient).physiology.health;
      const seen = await h.pickAndDo(patient, {
        step: '此地菜单看病 1 小时',
        more: true,
        match: /在这里看病/u,
        quantity: '1',
      });
      if (!seen.ok) return { ok: false, step: '此地菜单看病 1 小时', reason: 'see-doctor-failed' };
      const paid = cashBefore - h.agent(patient).balance;
      const treasuryGot = (h.runtime.state.world.treasury ?? 0) - treasuryBefore;
      const conserved = h.moneySupply() === moneyBefore;
      const healed = h.agent(patient).physiology.health >= healthBefore;
      const ok = paid > 0 && treasuryGot === paid && conserved && healed;
      h.record(
        '核对诊费入镇财政与体力',
        ok,
        `病人付 ${paid / 100}元 / 财政收 ${treasuryGot / 100}元 / 货币守恒=${conserved} / 体力 ${healthBefore}→${h.agent(patient).physiology.health}`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '核对诊费入镇财政与体力', reason: 'clinic-accounts' };
    },
  },
  {
    id: 'consumer.ride-transit',
    domain: '普通消费者',
    title:
      'go(how=transit)：走到本区车站 → 订上镇上的公交线路 → 车到点开走 → 下车步行到目的地；车票进镇财政',
    role: '普通居民',
    run: async (h) => {
      const rider = h.findUnemployed(50_000);
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const cashBefore = h.agent(rider).balance;
      const ride = await h.goAndArrive(rider, 'county-warehouse', 'transit');
      h.record(
        '调用 go(how=transit) 跨区乘车',
        ride.ok,
        ride.ok ? '乘车到达' : `失败: ${ride.reason}`,
      );
      if (!ride.ok)
        return {
          ok: false,
          step: '调用 go(how=transit) 跨区乘车',
          reason: ride.reason ?? 'transit-unavailable',
        };
      const rides = Object.values(
        readW3CityProjection(h.runtime.state.world)?.transit?.rides ?? {},
      ).filter((r) => r.riderId === rider);
      const rode = rides.some((r) => r.status === 'departed');
      const fare = cashBefore - h.agent(rider).balance;
      const treasuryGot = (h.runtime.state.world.treasury ?? 0) - treasuryBefore;
      // Time passes on the way (upkeep, public wages), so the fare is checked by its own record.
      const ticket = rides.find((r) => r.status === 'departed')?.fare ?? 0;
      const ok = rode && ticket > 0 && fare >= ticket;
      h.record(
        '核对真坐了车、车票进财政',
        ok,
        `坐车=${rode} 车票 ${ticket / 100}元 乘客付 ${fare / 100}元 财政变化 ${treasuryGot / 100}元`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '核对真坐了车、车票进财政', reason: 'ride-not-taken' };
    },
  },

  // ── 5. 借贷 ─────────────────────────────────────────────────────────────────────────────────
  {
    id: 'credit.bank-deposit-and-withdraw',
    domain: '借贷',
    title: '通过「银行」App 向镇银行存钱再取钱',
    role: '普通居民',
    run: async (h) => {
      const actor = h.findUnemployed(50_000);
      const cashBefore = h.agent(actor).balance;
      const bankBefore = h.runtime.state.world.bank?.balance ?? 0;

      const dep = await h.pickAndDo(actor, {
        step: '银行 App 存入 200 元',
        app: '银行',
        match: /存钱到镇银行/u,
        amount: '200 元',
      });
      if (!dep.ok) return { ok: false, step: '银行 App 存入 200 元', reason: 'deposit-failed' };

      const wd = await h.pickAndDo(actor, {
        step: '银行 App 取出 150 元',
        app: '银行',
        match: /从镇银行取钱/u,
        amount: '150 元',
      });
      if (!wd.ok) return { ok: false, step: '银行 App 取出 150 元', reason: 'withdraw-failed' };

      const cashDelta = cashBefore - h.agent(actor).balance;
      const bankDelta = (h.runtime.state.world.bank?.balance ?? 0) - bankBefore;
      const ok = cashDelta === 5_000 && bankDelta === 5_000;
      h.record(
        '核对银行存取账目',
        ok,
        `现金净减 ${cashDelta / 100}元 / 银行净增 ${bankDelta / 100}元`,
      );
      return ok ? { ok: true } : { ok: false, step: '核对银行存取账目', reason: 'bank-mismatch' };
    },
  },
  {
    id: 'credit.bank-borrow-and-repay',
    domain: '借贷',
    title: '通过「银行」App 向镇银行借款（world.borrow）→ 每天从账上自动还本息',
    role: '需要资金的居民',
    run: async (h) => {
      const borrower = h.findUnemployed(10_000);
      const cashBefore = h.agent(borrower).balance;
      const bankBefore = h.runtime.state.world.bank?.balance ?? 0;
      const moneyBefore = h.moneySupply();
      const borrow = await h.pickAndDo(borrower, {
        step: '银行 App 向镇银行借 1000 元',
        app: '银行',
        more: true,
        match: /向镇银行借钱/u,
        amount: '1000 元',
      });
      if (!borrow.ok)
        return { ok: false, step: '银行 App 向镇银行借 1000 元', reason: 'borrow-failed' };
      const got = h.agent(borrower).balance - cashBefore;
      const lent = bankBefore - (h.runtime.state.world.bank?.balance ?? 0);
      const conserved = h.moneySupply() === moneyBefore;
      h.record(
        '核对放贷账目',
        got === 100_000 && lent === 100_000 && conserved,
        `居民 +${got / 100} 元 / 银行 -${lent / 100} 元 / 货币总量不变=${conserved}`,
      );
      if (!(got === 100_000 && lent === 100_000 && conserved))
        return { ok: false, step: '核对放贷账目', reason: 'loan-accounting-mismatch' };
      const status = await h.look(borrower, { app: '银行' });
      const shown = status.raw.includes('你欠镇银行');
      h.record('银行 App 显示所欠贷款', shown, shown ? '有' : status.raw.slice(0, 200));
      const loan = () =>
        Object.values(h.runtime.state.world.bank?.loans ?? {}).find(
          (l) => l.borrowerAgentId === borrower,
        );
      const principalBefore = loan()?.principal ?? 0;
      h.advanceTo(h.runtime.state.world.clock.now + 26 * HOUR_MS);
      const principalAfter = loan()?.principal ?? 0;
      const repaying = principalAfter < principalBefore;
      h.record(
        '一天后自动扣还本息',
        repaying,
        `本金 ${principalBefore / 100} → ${principalAfter / 100} 元`,
      );
      return shown && repaying
        ? { ok: true }
        : { ok: false, step: '一天后自动扣还本息', reason: 'loan-not-repaying' };
    },
  },
  {
    id: 'credit.bank-default-repay-and-borrow-again',
    domain: '借贷',
    title:
      '向镇银行借钱 → 手头没钱、每天的扣款扣不上，贷款记拖欠 → 银行不再借给他 → 有了钱在「银行」还清拖欠 → 又能借了',
    role: '向镇银行借钱的居民 + 给他钱的亲戚',
    run: async (h) => {
      const borrower = h.findUnemployed(10_000);
      const helper = Object.values(h.runtime.state.world.agents)
        .filter((a) => a.agentId !== borrower && a.balance > 500_000)
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'))[0]!
        .agentId;
      const borrow = await h.pickAndDo(borrower, {
        step: '银行 App 向镇银行借 1000 元',
        app: '银行',
        more: true,
        match: /向镇银行借钱/u,
        amount: '1000 元',
      });
      if (!borrow.ok) return { ok: false, step: '向镇银行借钱', reason: 'borrow-failed' };
      // Everything in hand goes elsewhere (a gift to the family), so the daily repayment fails.
      const all = h.agent(borrower).balance;
      const gave = await h.g2(borrower, 'give', {
        to: helper,
        amount: `${all / 100} 元`,
        note: '家里急用',
      });
      if (!gave.ok) return { ok: false, step: '把钱都给了家里', reason: `${gave.error}` };
      const loan = () =>
        Object.values(h.runtime.state.world.bank?.loans ?? {}).find(
          (l) => l.borrowerAgentId === borrower,
        );
      for (let i = 0; i < 24 && loan()?.status !== 'defaulted'; i += 1) h.advance(12 * HOUR_MS);
      const defaulted = loan()?.status === 'defaulted';
      const blocked = !(await h.look(borrower, { app: '银行', more: true })).items.some((i) =>
        /向镇银行借钱/u.test(i.label),
      );
      h.record(
        '扣款扣不上记拖欠，银行不再借给他',
        defaulted && blocked,
        `贷款 ${loan()?.status}，借钱入口${blocked ? '已收起' : '还在'}`,
      );
      if (!(defaulted && blocked))
        return { ok: false, step: '记拖欠', reason: 'no-default-or-still-lending' };
      const back = await h.g2(helper, 'give', { to: borrower, amount: '1500 元', note: '还银行' });
      if (!back.ok) return { ok: false, step: '亲戚给钱', reason: `${back.error}` };
      const money = h.moneySupply();
      const owedBefore = (loan()?.principal ?? 0) + (loan()?.accruedInterest ?? 0);
      const repay = await h.pickAndDo(borrower, {
        step: '银行 App 还清拖欠的贷款',
        app: '银行',
        more: true,
        match: /还镇银行拖欠的贷款/u,
        amount: `${Math.ceil(owedBefore / 100)} 元`,
      });
      // A default stays a fact; what is cleared is the debt.
      const owedAfter = (loan()?.principal ?? 0) + (loan()?.accruedInterest ?? 0);
      const cleared = repay.ok && owedAfter === 0;
      h.record(
        '还清拖欠（钱从居民到银行，货币总量不变）',
        cleared && h.moneySupply() === money,
        `欠 ${owedBefore / 100} → ${owedAfter / 100} 元，货币总量不变=${h.moneySupply() === money}`,
      );
      if (!cleared) return { ok: false, step: '还清拖欠', reason: 'repay-refused' };
      const again = (await h.look(borrower, { app: '银行', more: true })).items.some((i) =>
        /向镇银行借钱/u.test(i.label),
      );
      h.record('还清后又能向镇银行借钱', again, again ? '借钱入口回来了' : '仍没有');
      return again ? { ok: true } : { ok: false, step: '又能借', reason: 'still-blocked' };
    },
  },
  {
    id: 'credit.private-loan-and-repay',
    domain: '借贷',
    title: '私人之间 propose(loan) 借钱 → respond(accept) → respond(pay) 还清',
    role: '出借人 + 借款人',
    run: async (h) => {
      const sorted = h
        .adultAgents()
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'));
      const lender = sorted[0]!.agentId;
      const borrower = sorted[1]!.agentId;
      const lenderBefore = h.agent(lender).balance;
      const borrowerBefore = h.agent(borrower).balance;

      const prop = await h.g2(lender, 'propose', {
        to: borrower,
        text: '借你 300 元，明天还 310 元',
        template: 'loan',
        values: { amount: '300 元', repay: '310 元', due: '1 天后' },
      });
      const ref = (prop.parsed?.data as { proposed?: string } | undefined)?.proposed;
      h.record('提出借钱协议', prop.ok && ref !== undefined, ref ? `协议 ${ref}` : `${prop.error}`);
      if (!prop.ok || ref === undefined)
        return { ok: false, step: '提出借钱协议', reason: `${prop.error}` };

      const acc = await h.g2(borrower, 'respond', { ref, answer: 'accept' });
      h.record('借款人接受协议', acc.ok, acc.ok ? '本金已当场划转' : `${acc.error}`);
      if (!acc.ok) return { ok: false, step: '借款人接受协议', reason: `${acc.error}` };

      const repay = await h.g2(borrower, 'respond', { ref: `${ref}.2`, answer: 'pay' });
      h.record('借款人提前还清本息', repay.ok, repay.ok ? '已结清' : `${repay.error}`);
      if (!repay.ok) return { ok: false, step: '借款人提前还清本息', reason: `${repay.error}` };

      const lenderDelta = h.agent(lender).balance - lenderBefore;
      const borrowerDelta = borrowerBefore - h.agent(borrower).balance;
      const ok = lenderDelta === 1_000 && borrowerDelta === 1_000;
      h.record(
        '核对借贷净利息',
        ok,
        `出借人净得 ${lenderDelta / 100}元 / 借款人净付 ${borrowerDelta / 100}元`,
      );
      return ok ? { ok: true } : { ok: false, step: '核对借贷净利息', reason: 'interest-mismatch' };
    },
  },
  {
    id: 'credit.secured-loan-enforce-on-default',
    domain: '借贷',
    title: '押货借钱违约后，债权人通过二代 respond 工具收走押品',
    role: '出借人 + 押大米的借款人',
    run: async (h) => {
      const sorted = h
        .adultAgents()
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'));
      const lender = sorted[0]!.agentId;
      const borrower = h
        .adultAgents()
        .filter((a) => a.agentId !== lender && (a.inventory['大米'] ?? 0) >= 2)
        .sort((a, b) => a.balance - b.balance)[0]!.agentId;

      const prop = await h.g2(lender, 'propose', {
        to: borrower,
        text: '借你 100 元押 2 份大米',
        template: 'secured-loan',
        values: {
          amount: '100 元',
          repay: `${Math.ceil((h.agent(borrower).balance + 50_000) / 100)} 元`,
          due: '2 小时后',
          collateral: '大米',
          collateralQuantity: '2',
        },
      });
      const ref = (prop.parsed?.data as { proposed?: string } | undefined)?.proposed;
      if (!prop.ok || ref === undefined)
        return { ok: false, step: '提出押货借钱协议', reason: `${prop.error}` };
      const acc = await h.g2(borrower, 'respond', { ref, answer: 'accept' });
      if (!acc.ok) return { ok: false, step: '接受押货借钱', reason: `${acc.error}` };

      // Advance to graceUntil so the obligation defaults cleanly.
      const graceUntil = h.runtime.state.agreements?.obligations[`${ref}.2`]?.graceUntil;
      if (graceUntil === undefined)
        return { ok: false, step: '查找义务宽限截止时刻', reason: 'missing-obligation' };
      h.advanceTo(graceUntil);
      const status = h.runtime.state.agreements?.obligations[`${ref}.2`]?.status;
      h.record('等待逾期违约', status === 'defaulted', `义务 ${ref}.2 状态=${status}`);
      if (status !== 'defaulted')
        return { ok: false, step: '等待逾期违约', reason: `not-defaulted:${status}` };

      // The creditor takes the pledge through the generation-2 `respond` tool.
      const lenderRiceBefore = h.agent(lender).inventory['大米'] ?? 0;
      const moneyBefore = h.moneySupply();
      const enforce = await h.g2(lender, 'respond', { ref: `${ref}.2`, answer: 'enforce' });
      const lenderRiceGain = (h.agent(lender).inventory['大米'] ?? 0) - lenderRiceBefore;
      const ok = enforce.ok && lenderRiceGain === 2 && h.moneySupply() === moneyBefore;
      h.record(
        '债权人用 respond(enforce) 收走押品',
        ok,
        enforce.ok
          ? `债权人大米 +${lenderRiceGain}，货币总量不变=${h.moneySupply() === moneyBefore}`
          : `被拒: ${enforce.error ?? enforce.raw}`,
      );
      return ok
        ? { ok: true }
        : {
            ok: false,
            step: '债权人用 respond(enforce) 收走押品',
            reason: enforce.error ?? 'enforce-mismatch',
          };
    },
  },

  // ── 6. 房东租客与家庭 ───────────────────────────────────────────────────────────────────────
  {
    id: 'housing.rent-and-lease',
    domain: '房东与租客',
    title:
      '房东在家「此地」发布房间使用权出租（服务订单报价）→ 租客到这里看报价下单 → 房东答应生成服务订单与使用权并收房租 → 租客「搬到这里住」',
    role: '房东 + 租客',
    run: async (h) => {
      const agents = h.adultAgents();
      const tenant = h.findUnemployed(50_000);
      const tenantHome = h.agent(tenant).residenceLocationId;
      const permit = h.runtime.manifest.townDefinition?.society.housing.assignment.permit;
      const registry = propertyRegistryOf(h.runtime.state.world);
      const titledHomes = new Set(
        Object.values(registry.records)
          .filter((record) => record.rightKind === 'building-title')
          .map((record) => {
            const home = permit?.homes.find((entry) => entry.parcelId === record.parcelId);
            return home === undefined ? undefined : `${home.locationId}|${record.holderId}`;
          })
          .filter((entry): entry is string => entry !== undefined),
      );
      const landlord = agents
        .filter(
          (a) =>
            a.agentId !== tenant &&
            a.lifeStage !== 'child' &&
            a.residenceLocationId !== undefined &&
            a.residenceLocationId !== null &&
            a.residenceLocationId !== tenantHome &&
            h.runtime.state.residents[a.agentId] !== undefined &&
            titledHomes.has(`${a.residenceLocationId}|${a.agentId}`),
        )
        .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))[0];
      if (landlord === undefined) return { ok: false, step: '找房东', reason: 'no-landlord' };
      const home = landlord.residenceLocationId!;
      await h.goAndArrive(landlord.agentId, home);
      const menu = await h.look(landlord.agentId, { more: true });
      const item = menu.items.find((i) => /^出租你在这里的房子\/房间/u.test(i.label));
      if (item === undefined)
        return { ok: false, step: '房东挂出租房', reason: 'no-room-offer-item' };
      const offer = await h.g2(landlord.agentId, 'do', {
        handle: item.handle,
        amount: '300 元',
        when: '7 天后',
      });
      const offerRecorded = Object.values(serviceStateOf(h.runtime.state.world).offers).some(
        (entry) =>
          entry.providerId === landlord.agentId &&
          entry.effect.kind === 'use-right' &&
          entry.effect.asset.kind === 'room' &&
          entry.effect.asset.id === home,
      );
      h.record(
        '房东在服务订单里发布房间使用权报价',
        offer.ok && offerRecorded,
        offer.ok ? `房间=${home}` : `${offer.error}`,
      );
      if (!offer.ok || !offerRecorded)
        return { ok: false, step: '房东发布房间使用权报价', reason: `${offer.error}` };
      await h.goAndArrive(tenant, home);
      const moneyBefore = h.moneySupply();
      const tenantBefore = h.agent(tenant).balance;
      const landlordBefore = h.agent(landlord.agentId).balance;
      const ordered = await h.pickAndDo(tenant, {
        step: '租客在房东这里选服务订单报价下单',
        more: true,
        match: /^租下这里的房子\/房间/u,
      });
      const ref = (ordered.outcome?.parsed?.data as { readonly agreement?: string } | undefined)
        ?.agreement;
      if (!ordered.ok || ref === undefined)
        return { ok: false, step: '租客下单', reason: 'room-service-order-propose-failed' };
      const accept = await h.g2(landlord.agentId, 'respond', { ref, answer: 'accept' });
      if (!accept.ok)
        return { ok: false, step: '房东答应租房服务订单', reason: accept.error ?? 'accept-failed' };
      const order = Object.values(serviceStateOf(h.runtime.state.world).orders).find(
        (entry) =>
          entry.agreementId === ref &&
          entry.effect.kind === 'use-right' &&
          entry.effect.asset.kind === 'room' &&
          entry.effect.asset.id === home &&
          entry.customerId === tenant &&
          entry.providerId === landlord.agentId,
      );
      const grant = Object.values(serviceStateOf(h.runtime.state.world).useRights).find(
        (entry) =>
          entry.orderId === order?.orderId &&
          entry.customerId === tenant &&
          entry.locationId === home &&
          entry.status === 'active',
      );
      const paid = tenantBefore - h.agent(tenant).balance;
      const got = h.agent(landlord.agentId).balance - landlordBefore;
      const conserved =
        order?.status === 'fulfilled' &&
        grant !== undefined &&
        paid === 30_000 &&
        got === 30_000 &&
        h.moneySupply() === moneyBefore;
      h.record(
        '核对服务订单与房间使用权、房租从租客进房东',
        conserved,
        `订单=${order?.orderId ?? '无'} 使用权=${grant?.grantId ?? '无'} 租客付 ${paid / 100}元 / 房东收 ${got / 100}元`,
      );
      if (!conserved) return { ok: false, step: '核对房租从租客进房东', reason: 'rent-mismatch' };
      const move = await h.pickAndDo(tenant, {
        step: '租客凭房间使用权搬进来',
        more: true,
        match: /^搬到这里住/u,
      });
      if (!move.ok) return { ok: false, step: '租客搬进来', reason: 'move-failed' };
      const moved = h.agent(tenant).residenceLocationId === home;
      h.record('租客的家改到房东那里', moved, `家=${h.agent(tenant).residenceLocationId}`);
      return moved
        ? { ok: true }
        : { ok: false, step: '租客的家改到房东那里', reason: 'residence-unchanged' };
    },
  },
  {
    id: 'housing.rent-monthly-recurring',
    domain: '房东与租客',
    title:
      '房东在家按月挂出租房约定（带每 30 天付款腿）→ 租客答应并搬入 → 银行菜单列出周期付款事实 → 到期自动付房租、货币守恒',
    role: '房东 + 租客',
    withoutLife: true,
    run: async (h) => {
      const DAY = 86_400_000;
      // Start a minute into the day so the monthly due instant does not land on midnight, where
      // the town's daily cadence also moves residents' balances.
      h.advance(60_000);
      const tenant = h.findUnemployed(20_000);
      const tenantHome = h.agent(tenant).residenceLocationId;
      const permit = h.runtime.manifest.townDefinition?.society.housing.assignment.permit;
      const registry = propertyRegistryOf(h.runtime.state.world);
      const titledHomes = new Set(
        Object.values(registry.records)
          .filter((record) => record.rightKind === 'building-title')
          .map((record) => {
            const home = permit?.homes.find((entry) => entry.parcelId === record.parcelId);
            return home === undefined ? undefined : `${home.locationId}|${record.holderId}`;
          })
          .filter((entry): entry is string => entry !== undefined),
      );
      const landlord = h
        .adultAgents()
        .filter(
          (a) =>
            a.agentId !== tenant &&
            a.lifeStage !== 'child' &&
            a.residenceLocationId !== undefined &&
            a.residenceLocationId !== null &&
            a.residenceLocationId !== tenantHome &&
            h.runtime.state.residents[a.agentId] !== undefined &&
            titledHomes.has(`${a.residenceLocationId}|${a.agentId}`),
        )
        .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))[0];
      if (landlord === undefined) return { ok: false, step: '找房东', reason: 'no-landlord' };
      const home = landlord.residenceLocationId!;
      await h.goAndArrive(landlord.agentId, home);
      const menu = await h.look(landlord.agentId, { more: true });
      const item = menu.items.find((i) => /^按月出租你在这里的房子/u.test(i.label));
      if (item === undefined)
        return { ok: false, step: '房东挂按月出租', reason: 'no-monthly-rent-item' };
      const offered = await h.g2(landlord.agentId, 'do', {
        handle: item.handle,
        to: tenant,
        amount: '100 元',
        when: '90 天后',
      });
      const ref = (offered.parsed?.data as { proposed?: string } | undefined)?.proposed;
      h.record('房东按月出租房间', offered.ok && ref !== undefined, ref ?? `${offered.error}`);
      if (!offered.ok || ref === undefined)
        return { ok: false, step: '房东按月出租房间', reason: `${offered.error}` };
      const accepted = await h.pickAndDo(tenant, {
        step: '租客答应按月租房',
        more: true,
        match: new RegExp(`^答应 ${ref}（`, 'u'),
      });
      if (!accepted.ok) return { ok: false, step: '租客答应按月租房', reason: 'accept-failed' };
      const agreement = h.runtime.state.agreements?.agreements[ref];
      const payIndex = agreement?.legs.findIndex((leg) => leg.kind === 'pay-every') ?? -1;
      const payLeg = payIndex >= 0 ? agreement?.legs[payIndex] : undefined;
      const termsOk =
        agreement?.status === 'accepted' &&
        payLeg?.kind === 'pay-every' &&
        payLeg.from === tenant &&
        payLeg.to === landlord.agentId &&
        payLeg.amountCents === 10_000 &&
        payLeg.everyMs === 30 * DAY &&
        payLeg.until !== undefined &&
        payLeg.until > payLeg.start;
      h.record('租房约定生效且带按月付款腿', termsOk, JSON.stringify(agreement?.legs));
      if (!termsOk) return { ok: false, step: '租房约定成形', reason: 'terms-mismatch' };
      await h.goAndArrive(tenant, home);
      const move = await h.pickAndDo(tenant, {
        step: '租客搬进按月租的房子',
        more: true,
        match: /^搬到这里住/u,
      });
      if (!move.ok) return { ok: false, step: '租客搬进按月租的房子', reason: 'move-failed' };
      const bank = await h.look(tenant, { app: '银行', more: true });
      const line = bank.items.find((entry) => entry.label.startsWith(`周期付款（约定 ${ref}）`));
      const listed =
        line !== undefined &&
        line.label.includes('付给') &&
        line.label.includes('100 元') &&
        line.label.includes('下次') &&
        line.label.includes('还剩');
      h.record('银行菜单列出按月房租周期付款', listed, line?.label ?? '未列出');
      if (!listed) return { ok: false, step: '银行菜单列出按月房租', reason: 'not-listed' };
      const first = h.runtime.state.agreements?.obligations[`${ref}.${payIndex + 1}.1`];
      if (first === undefined)
        return { ok: false, step: '查找首月房租义务', reason: 'no-obligation' };
      h.advanceTo(first.dueAt - 1_000);
      const seqBefore = h.runtime.journal.commitCount;
      const tenantBefore = h.agent(tenant).balance;
      const landlordBefore = h.agent(landlord.agentId).balance;
      const moneyBefore = h.moneySupply();
      h.advanceTo(first.dueAt + 60_000);
      // The town pays pensions at the month boundary as money entering from outside; the rent
      // payment itself must not create or destroy money, so subtract those outside injections.
      const outsideIn = h.runtime.journal.commits
        .filter((c) => c.sequence > seqBefore)
        .flatMap((c) => c.worldEvents ?? [])
        .reduce(
          (sum, event) =>
            sum +
            (event.type === 'TransferSchedulePosted' && event.payload.kind === 'pension'
              ? event.payload.amount
              : 0),
          0,
        );
      const paid = tenantBefore - h.agent(tenant).balance;
      const got = h.agent(landlord.agentId).balance - landlordBefore;
      const settled = h.runtime.journal.commits.some((commit) =>
        (commit.worldEvents ?? []).some(
          (event) =>
            event.type === 'ResidentAgreementSettled' &&
            event.payload.ref === first.id &&
            event.payload.transfers.some(
              (t) => t.from === tenant && t.to === landlord.agentId && t.amount === 10_000,
            ),
        ),
      );
      const fulfilled = h.runtime.state.agreements?.obligations[first.id]?.status;
      const conserved = h.moneySupply() - outsideIn === moneyBefore;
      const ok = settled && paid === 10_000 && fulfilled === 'fulfilled' && conserved;
      h.record(
        '到期房租从租客进房东，货币守恒',
        ok,
        `结算划款=${String(settled)} 租客付 ${paid / 100}元 / 房东收 ${got / 100}元（含同期其他收支）/ 义务=${String(fulfilled)} / 守恒=${String(conserved)}（同期镇外养老金入 ${outsideIn / 100}元）`,
      );
      if (!ok) return { ok: false, step: '到期自动付房租', reason: 'rent-payment-mismatch' };
      // Second month: the tenant moves the cash away before the due and grace boundaries, so the
      // period defaults as an ordinary obligation and the landlord files a case from 政务.
      const secondDue = first.dueAt + 30 * DAY;
      const secondId = `${ref}.${payIndex + 1}.2`;
      const sink = h
        .adultAgents()
        .filter(
          (a) =>
            a.agentId !== tenant &&
            a.agentId !== landlord.agentId &&
            h.runtime.state.residents[a.agentId] !== undefined,
        )
        .sort((x, y) => x.agentId.localeCompare(y.agentId, 'en'))[0]!;
      const drainTenant = async (note: string) => {
        const left = h.agent(tenant).balance;
        if (left <= 0) return true;
        const gave = await h.g2(tenant, 'give', {
          to: sink.agentId,
          amount: `${left / 100} 元`,
          note,
        });
        return gave.ok;
      };
      h.advanceTo(secondDue - 1_000);
      if (!(await drainTenant('到期前先把现金放朋友那里')))
        return { ok: false, step: '租客转走现金', reason: 'drain-failed' };
      h.advanceTo(secondDue + 60_000);
      const second = h.runtime.state.agreements?.obligations[secondId];
      if (second === undefined)
        return { ok: false, step: '生成第二期房租义务', reason: 'no-second-obligation' };
      if (second.status !== 'open')
        return { ok: false, step: '第二期房租义务应未付', reason: `unexpected-${second.status}` };
      if (!(await drainTenant('宽限期里攒到的也先放朋友那里')))
        return { ok: false, step: '租客转走现金', reason: 'drain-failed' };
      h.advanceTo(second.graceUntil - 60_000);
      if (!(await drainTenant('宽限期结束前再放朋友那里')))
        return { ok: false, step: '租客转走现金', reason: 'drain-failed' };
      h.advanceTo(second.graceUntil + 60_000);
      const defaulted = h.runtime.state.agreements?.obligations[secondId]?.status === 'defaulted';
      h.record(
        '第二个月付不出过宽限记违约',
        defaulted,
        `义务 ${secondId} 状态 ${h.runtime.state.agreements?.obligations[secondId]?.status}`,
      );
      if (!defaulted)
        return { ok: false, step: '第二个月付不出过宽限记违约', reason: 'not-defaulted' };
      const incumbent =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['judge']?.holder
          ?.residentId;
      if (incumbent === undefined) {
        const judge = h
          .adultAgents()
          .filter(
            (a) =>
              ![tenant, landlord.agentId, sink.agentId].includes(a.agentId) &&
              h.runtime.state.residents[a.agentId] !== undefined,
          )
          .sort((x, y) => x.agentId.localeCompare(y.agentId, 'en'))[0];
        if (judge === undefined || !h.runtime.appointByCounty('judge', judge.agentId).ok)
          return { ok: false, step: '县里任命法官', reason: 'judge-appoint' };
      }
      const filed = await h.pickAndDo(landlord.agentId, {
        step: '房东从政务菜单起诉欠租',
        app: '政务',
        more: true,
        match: new RegExp(`^起诉 .*${secondId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`, 'u'),
        text: '第二个月房租到期没付，请判付清',
      });
      const caseId = (filed.outcome?.parsed?.data as { case?: string } | undefined)?.case;
      const filedCase =
        caseId === undefined ? undefined : h.runtime.state.agreements?.cases[caseId];
      const filedOk =
        filed.ok && filedCase?.subject.kind === 'obligation' && filedCase.subject.id === secondId;
      h.record(
        '欠租违约可起诉并立案',
        filedOk,
        filedOk ? `案件 ${caseId}` : `${filed.outcome?.error ?? 'no-case'}`,
      );
      return filedOk
        ? { ok: true }
        : { ok: false, step: '欠租违约起诉立案', reason: 'file-failed' };
    },
  },
  {
    id: 'housing.property-title-and-public-rent',
    domain: '房东与租客',
    title:
      '开局房产登记在产权簿（每户一处，h12 的屋子归房东 h14，开局租约与欠租对上），铺面向镇上租地，到期从店里账户收租进镇财政',
    role: '开局住户 + 店主',
    run: (h) => {
      const definition = h.runtime.manifest.townDefinition!;
      const tenure = definition.gen2?.tenure;
      const registry = propertyRegistryOf(h.runtime.state.world);
      const households = Object.keys(h.runtime.state.households?.kin ?? {}).length;
      const titles = Object.values(registry.records).filter(
        (record) => record.rightKind === 'building-title',
      );
      const registered =
        tenure !== undefined &&
        titles.length === tenure.titles.length &&
        tenure.titles.every((t) =>
          titles.some((r) => r.parcelId === t.parcelId && r.holderId === t.holderId),
        );
      h.record(
        '开局产权登记',
        registered,
        `产权簿 ${titles.length} 处房产（开局 ${tenure?.titles.length ?? 0} 处；登记亲属 ${households} 组）`,
      );
      if (!registered)
        return Promise.resolve({ ok: false, step: '开局产权登记', reason: 'titles-missing' });
      const tenancy = tenure.tenancies[0];
      const agreement =
        tenancy === undefined ? undefined : h.runtime.state.agreements?.agreements[tenancy.id];
      const arrears =
        tenancy?.arrearsObligationId === undefined
          ? undefined
          : h.runtime.state.agreements?.obligations[tenancy.arrearsObligationId];
      const matched =
        tenancy !== undefined &&
        agreement?.status === 'accepted' &&
        agreement.proposerId === tenancy.landlordId &&
        agreement.counterpartyId === tenancy.tenantId &&
        registry.records[`property:building-title:${tenancy.parcelId}`]?.holderId ===
          tenancy.landlordId &&
        arrears?.debtorId === tenancy.tenantId &&
        arrears.creditorId === tenancy.landlordId &&
        arrears.content.kind === 'money' &&
        arrears.content.amountCents === 2 * tenancy.monthlyRent;
      h.record(
        '开局租约与欠租对上',
        matched,
        tenancy === undefined
          ? '无开局租约'
          : `${tenancy.tenantId} 租 ${tenancy.landlordId} 的房（${tenancy.parcelId}），月租 ${tenancy.monthlyRent / 100} 元，欠租 ${arrears?.content.kind === 'money' ? arrears.content.amountCents / 100 : '?'} 元`,
      );
      if (!matched)
        return Promise.resolve({ ok: false, step: '开局租约与欠租对上', reason: 'tenancy' });
      const leases = Object.values(h.runtime.state.w1?.leases.leases ?? {});
      const homesLeased = leases.filter((lease) => lease.use === 'residence').length;
      const lease = leases
        .filter((l) => l.lessorId === 'public' && h.runtime.state.world.enterprises[l.lesseeId])
        .sort(
          (a, b) => a.due.firstDueAt - b.due.firstDueAt || a.leaseId.localeCompare(b.leaseId),
        )[0];
      if (lease === undefined || homesLeased > 0) {
        h.record('镇上的地只租给店铺', false, `住宅公租 ${homesLeased} 份`);
        return Promise.resolve({ ok: false, step: '镇上的地只租给店铺', reason: 'leases' });
      }
      const firmBefore = h.enterprise(lease.lesseeId).balance;
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      h.advanceTo(lease.due.firstDueAt);
      const paid = (h.runtime.state.w1?.leases.rentFacts ?? []).find(
        (fact) => fact.leaseId === lease.leaseId && fact.paid,
      );
      const firmPaid = firmBefore - h.enterprise(lease.lesseeId).balance;
      const ok = paid !== undefined && paid.amount === lease.rentPerPeriod;
      h.record(
        '到期收租进镇财政',
        ok,
        `${lease.lesseeId} 第一期地租 ${lease.rentPerPeriod / 100} 元于 ${lease.due.firstDueAt / HOUR_MS} 小时到期：${paid === undefined ? '未收' : '已收'}；店里账户少了 ${firmPaid / 100} 元（含这期间的工钱等），财政变化 ${((h.runtime.state.world.treasury ?? 0) - treasuryBefore) / 100} 元`,
      );
      return Promise.resolve(
        ok
          ? ({ ok: true } as const)
          : ({ ok: false, step: '到期收租进镇财政', reason: 'rent-not-collected' } as const),
      );
    },
  },
  {
    id: 'housing.buy-home',
    domain: '房东与租客',
    title:
      '房主在家「此地」卖房（写明哪天前搬走交房）→ 买家答应 → 钱和产权同时过户（守恒），卖家欠一份「搬走交房」承诺 → 买家搬进新房 → 到日子卖家没搬，买家起诉',
    role: '卖房户 + 买房人',
    run: async (h) => {
      const registry = propertyRegistryOf(h.runtime.state.world);
      const sale = Object.values(registry.records)
        .filter((r) => r.rightKind === 'building-title' && h.runtime.state.residents[r.holderId])
        .sort((a, b) => a.propertyId.localeCompare(b.propertyId))[0];
      if (sale === undefined) return { ok: false, step: '找房主', reason: 'no-title' };
      const seller = sale.holderId;
      const home = h.agent(seller).residenceLocationId!;
      const buyer = h
        .adultAgents()
        .filter(
          (a) =>
            a.agentId !== seller &&
            a.residenceLocationId !== home &&
            h.grownUps().includes(a.agentId),
        )
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId))[0]!.agentId;
      const price = 200_000;
      await h.goAndArrive(seller, home);
      const menu = await h.look(seller, { more: true });
      const item = menu.items.find((i) => /^把你在这里的房子.*卖给一个人/u.test(i.label));
      if (item === undefined) return { ok: false, step: '房主挂出卖房', reason: 'no-sell-item' };
      const offer = await h.g2(seller, 'do', {
        handle: item.handle,
        to: buyer,
        amount: '2000 元',
        when: '2 小时后',
      });
      h.record('房主提出卖房', offer.ok, offer.ok ? '已提出' : `${offer.error}`);
      if (!offer.ok) return { ok: false, step: '房主提出卖房', reason: `${offer.error}` };
      const money = h.moneySupply();
      const sellerBefore = h.agent(seller).balance;
      const buyerBefore = h.agent(buyer).balance;
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const accept = await h.pickAndDo(buyer, { step: '买家答应', more: true, match: /^答应 /u });
      if (!accept.ok) return { ok: false, step: '买家答应', reason: 'accept-failed' };
      const holder = propertyRegistryOf(h.runtime.state.world).records[sale.propertyId]?.holderId;
      const fee = (h.runtime.state.world.treasury ?? 0) - treasuryBefore;
      const got = h.agent(seller).balance - sellerBefore;
      const paid = buyerBefore - h.agent(buyer).balance;
      const ok =
        holder === buyer && paid === price && got + fee === price && h.moneySupply() === money;
      h.record(
        '钱和产权同时过户',
        ok,
        `产权人=${holder}；买家付 ${paid / 100} 元，卖家得 ${got / 100} 元，过户费 ${fee / 100} 元进财政；货币总量不变=${h.moneySupply() === money}`,
      );
      if (!ok) return { ok: false, step: '钱和产权同时过户', reason: 'sale-mismatch' };
      await h.goAndArrive(buyer, home);
      const move = await h.pickAndDo(buyer, {
        step: '买家搬进自己的房子',
        more: true,
        match: /^搬到这里住（这里有你的房子/u,
      });
      const moved = move.ok && h.agent(buyer).residenceLocationId === home;
      h.record('买家的家改到新房', moved, `家=${h.agent(buyer).residenceLocationId}`);
      if (!moved) return { ok: false, step: '买家的家改到新房', reason: 'not-moved' };
      // The seller's promise to move out by the agreed day: an obligation the buyer holds.
      const handover = Object.values(h.runtime.state.agreements?.obligations ?? {}).find(
        (o) => o.debtorId === seller && o.creditorId === buyer && o.content.kind === 'deed',
      );
      h.record(
        '卖家欠「搬走交房」的承诺',
        handover !== undefined,
        handover === undefined ? '没有' : `${handover.id} 到期 ${handover.dueAt / HOUR_MS} 小时`,
      );
      if (handover === undefined)
        return { ok: false, step: '卖家欠「搬走交房」的承诺', reason: 'no-handover' };
      h.advanceTo(handover.dueAt + 60_000);
      const stayed = h.agent(seller).residenceLocationId === home;
      const sue = await h.g2(buyer, 'appeal', {
        action: 'file',
        ref: handover.id,
        text: '卖家到日子没搬走，不交房',
      });
      const caseId = (sue.parsed?.data as { case?: string } | undefined)?.case;
      const filed = caseId === undefined ? undefined : h.runtime.state.agreements?.cases[caseId];
      const ok2 = stayed && sue.ok && filed?.respondentId === seller;
      h.record(
        '到日子卖家没搬，买家起诉',
        ok2,
        sue.ok
          ? `卖家仍住原处=${stayed}；立案 ${caseId}（被告 ${filed?.respondentId}）`
          : `${sue.error}`,
      );
      return ok2 ? { ok: true } : { ok: false, step: '到日子卖家没搬，买家起诉', reason: 'sue' };
    },
  },
  {
    id: 'housing.mortgage-default-foreclose',
    domain: '借贷',
    title:
      '房主在家「此地」拿房子作抵押借钱 → 出借人答应、钱到账、产权上记抵押 → 到期不还违约 → 出借人用 respond(enforce) 收走房子',
    role: '房主 + 出借人',
    run: async (h) => {
      const registry = propertyRegistryOf(h.runtime.state.world);
      const title = Object.values(registry.records)
        .filter((r) => r.rightKind === 'building-title' && h.runtime.state.residents[r.holderId])
        .sort((a, b) => b.propertyId.localeCompare(a.propertyId))[0];
      if (title === undefined) return { ok: false, step: '找房主', reason: 'no-title' };
      const borrower = title.holderId;
      const home = h.agent(borrower).residenceLocationId!;
      const lender = h
        .adultAgents()
        .filter((a) => a.agentId !== borrower && h.grownUps().includes(a.agentId))
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId))[0]!.agentId;
      await h.goAndArrive(borrower, home);
      const menu = await h.look(borrower, { more: true });
      const item = menu.items.find((i) => /^拿你在这里的房子.*作抵押/u.test(i.label));
      if (item === undefined) return { ok: false, step: '房主提出押房借钱', reason: 'no-item' };
      // Repay more than the borrower will have, so the loan defaults.
      const repay = Math.ceil((h.agent(borrower).balance + 100_000) / 100);
      const offer = await h.g2(borrower, 'do', {
        handle: item.handle,
        to: lender,
        amount: '500 元',
        when: '2 小时后',
        text: `${repay} 元`,
      });
      const ref = (offer.parsed?.data as { proposed?: string } | undefined)?.proposed;
      h.record('房主提出押房借钱', offer.ok, offer.ok ? `已提出 ${ref ?? ''}` : `${offer.error}`);
      if (!offer.ok) return { ok: false, step: '房主提出押房借钱', reason: `${offer.error}` };
      const before = h.agent(borrower).balance;
      const accept = await h.pickAndDo(lender, {
        step: '出借人答应',
        more: true,
        match: /^答应 /u,
      });
      if (!accept.ok) return { ok: false, step: '出借人答应', reason: 'accept-failed' };
      const liened = propertyRegistryOf(h.runtime.state.world).records[title.propertyId]?.liens;
      const lent = h.agent(borrower).balance - before;
      const ok1 = lent === 50_000 && liened?.length === 1 && liened[0]!.holderId === lender;
      h.record('钱到账、产权记抵押', ok1, `到账 ${lent / 100} 元；抵押 ${liened?.length ?? 0} 笔`);
      if (!ok1) return { ok: false, step: '钱到账、产权记抵押', reason: 'mortgage' };
      const agreementId = Object.values(h.runtime.state.agreements?.agreements ?? {}).find(
        (a) => a.proposerId === borrower && a.counterpartyId === lender && a.status === 'accepted',
      )?.id;
      const obligation = Object.values(h.runtime.state.agreements?.obligations ?? {}).find(
        (o) =>
          o.source.kind === 'agreement' &&
          o.source.id === agreementId &&
          o.debtorId === borrower &&
          o.content.kind === 'money',
      );
      if (obligation === undefined) return { ok: false, step: '找还款义务', reason: 'none' };
      h.advanceTo(obligation.graceUntil);
      const status = h.runtime.state.agreements?.obligations[obligation.id]?.status;
      h.record('到期不还违约', status === 'defaulted', `义务 ${obligation.id} 状态=${status}`);
      if (status !== 'defaulted') return { ok: false, step: '到期不还违约', reason: `${status}` };
      const moneyAtEnforce = h.moneySupply();
      const enforce = await h.g2(lender, 'respond', { ref: obligation.id, answer: 'enforce' });
      const after = propertyRegistryOf(h.runtime.state.world).records[title.propertyId];
      const ok2 =
        enforce.ok &&
        after?.holderId === lender &&
        after.liens.length === 0 &&
        h.moneySupply() === moneyAtEnforce;
      h.record(
        '出借人收走房子',
        ok2,
        enforce.ok
          ? `产权人=${after?.holderId}，抵押已清=${after?.liens.length === 0}，货币总量不变=${h.moneySupply() === moneyAtEnforce}`
          : `被拒: ${enforce.error ?? enforce.raw}`,
      );
      return ok2 ? { ok: true } : { ok: false, step: '出借人收走房子', reason: 'foreclosure' };
    },
  },
  {
    id: 'housing.public-rent-unpaid',
    domain: '房东与租客',
    title:
      '店里没钱交地租 → 记违约 → 这期地租转成店主欠镇上的债 → 从店主自己兜里结进镇财政（守恒）',
    role: '店主',
    run: async (h) => {
      const lease = Object.values(h.runtime.state.w1?.leases.leases ?? {})
        .filter((l) => l.lessorId === 'public' && h.runtime.state.world.enterprises[l.lesseeId])
        .sort(
          (a, b) => a.due.firstDueAt - b.due.firstDueAt || a.leaseId.localeCompare(b.leaseId),
        )[0];
      if (lease === undefined) return { ok: false, step: '找租地的店', reason: 'no-lease' };
      const firm = h.enterprise(lease.lesseeId);
      const owner = firm.ownerAgentId;
      const cash = Math.floor(firm.balance / 100);
      const draw = await h.pickAndDo(owner, {
        step: '店主把店里的钱都提走',
        app: '组织',
        more: true,
        match: new RegExp(`从${firm.name}提钱给自己`, 'u'),
        amount: `${cash} 元`,
      });
      if (!draw.ok) return { ok: false, step: '店主把店里的钱都提走', reason: 'draw' };
      h.advanceTo(lease.due.firstDueAt - 1);
      const money = h.moneySupply();
      const ownerBefore = h.agent(owner).balance;
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      h.advanceTo(lease.due.firstDueAt);
      const breach = (h.runtime.state.w1?.leases.rentFacts ?? []).find(
        (fact) => fact.leaseId === lease.leaseId && !fact.paid,
      );
      const debt = Object.values(h.runtime.state.agreements?.obligations ?? {}).find(
        (o) => o.source.kind === 'lease' && o.source.id === lease.leaseId,
      );
      h.record(
        '交不起地租记违约、转成欠债',
        breach !== undefined && debt !== undefined && debt.debtorId === owner,
        `违约=${breach !== undefined}；欠债 ${debt?.id ?? '无'}（${debt?.debtorId} 欠 ${debt?.creditorId} ${debt?.content.kind === 'money' ? debt.content.amountCents / 100 : '?'} 元，状态 ${debt?.status}）`,
      );
      if (breach === undefined || debt === undefined)
        return { ok: false, step: '交不起地租记违约、转成欠债', reason: 'no-breach-or-debt' };
      const paidByOwner = ownerBefore - h.agent(owner).balance;
      const toTreasury = (h.runtime.state.world.treasury ?? 0) - treasuryBefore;
      const ok =
        debt.status === 'fulfilled' &&
        paidByOwner === lease.rentPerPeriod &&
        h.moneySupply() === money;
      h.record(
        '欠债从店主兜里结进镇财政',
        ok,
        `店主付 ${paidByOwner / 100} 元，财政变化 ${toTreasury / 100} 元（含同期其他收支），货币总量不变=${h.moneySupply() === money}`,
      );
      return ok ? { ok: true } : { ok: false, step: '欠债从店主兜里结进镇财政', reason: 'debt' };
    },
  },
  {
    id: 'housing.town-sues-unpaid-rent',
    domain: '房东与租客',
    title:
      '店主交不起地租、欠镇上的债 → 镇长在「政务」以职位身份代镇上起诉（诉讼费财政出）→ 法官判划款进财政（守恒）',
    role: '店主 + 镇长 + 法官',
    run: async (h) => {
      const lease = Object.values(h.runtime.state.w1?.leases.leases ?? {})
        .filter((l) => l.lessorId === 'public' && h.runtime.state.world.enterprises[l.lesseeId])
        .sort(
          (a, b) => a.due.firstDueAt - b.due.firstDueAt || a.leaseId.localeCompare(b.leaseId),
        )[0];
      if (lease === undefined) return { ok: false, step: '找租地的店', reason: 'no-lease' };
      const firm = h.enterprise(lease.lesseeId);
      const owner = firm.ownerAgentId;
      // The shop's cash out to the owner, and the owner's pocket to family but for 50 元.
      const draw = await h.pickAndDo(owner, {
        step: '店主把店里的钱都提走',
        app: '组织',
        more: true,
        match: new RegExp(`从${firm.name}提钱给自己`, 'u'),
        amount: `${Math.floor(firm.balance / 100)} 元`,
      });
      if (!draw.ok) return { ok: false, step: '店主把店里的钱都提走', reason: 'draw' };
      const keep = Math.floor(lease.rentPerPeriod / 2);
      const give = await h.pickAndDo(owner, {
        step: '店主把钱垫给家里人，只留一点',
        more: true,
        match: /^给家里人 /u,
        amount: `${Math.floor((h.agent(owner).balance - keep) / 100)} 元`,
      });
      if (!give.ok) return { ok: false, step: '店主把钱垫给家里人，只留一点', reason: 'give' };
      const ids = h.grownUps().filter((id) => id !== owner);
      const mayor = ids[0]!;
      const judge = ids[1]!;
      for (const [who, office, title] of [
        [mayor, 'mayor', '镇长'],
        [judge, 'judge', '法官'],
      ] as const) {
        const elected = await elect(h, office, title, who, ids.slice(2, 7));
        if (!elected.ok) return elected;
      }
      awaitSeats(h, ['mayor', 'judge']);
      h.advanceTo(Math.max(h.runtime.state.world.clock.now, lease.due.firstDueAt));
      const seats = h.runtime.state.world.publicGovernance?.authority.offices?.seats;
      const seated =
        seats?.['mayor']?.holder?.residentId === mayor &&
        seats['judge']?.holder?.residentId === judge;
      h.record(
        '镇长、法官选出',
        seated,
        `镇长=${seats?.['mayor']?.holder?.residentId}，法官=${seats?.['judge']?.holder?.residentId}`,
      );
      if (!seated) return { ok: false, step: '镇长、法官选出', reason: 'not-seated' };
      const debt = Object.values(h.runtime.state.agreements?.obligations ?? {}).find(
        (o) => o.source.kind === 'lease' && o.source.id === lease.leaseId,
      );
      h.record(
        '交不起地租成了欠镇上的债',
        debt !== undefined && debt.status === 'open' && debt.debtorId === owner,
        `${debt?.id ?? '无'}：${debt?.debtorId} 欠 ${debt?.creditorId}，状态 ${debt?.status}`,
      );
      if (debt === undefined || debt.status !== 'open')
        return { ok: false, step: '交不起地租成了欠镇上的债', reason: 'no-open-debt' };
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const file = await h.pickAndDo(mayor, {
        step: '镇长代镇上起诉',
        app: '政务',
        more: true,
        match: /^以镇长身份代镇上起诉/u,
      });
      const filed = Object.values(h.runtime.state.agreements?.cases ?? {}).find(
        (x) => x.subject.kind === 'obligation' && x.subject.id === debt.id,
      );
      const feeFromTreasury = (h.runtime.state.world.treasury ?? 0) - treasuryBefore;
      const okFile = file.ok && filed?.filerId === 'public' && filed.respondentId === owner;
      h.record(
        '立案在镇上名下',
        okFile,
        `原告=${filed?.filerId}，被告=${filed?.respondentId}，财政因立案变化 ${feeFromTreasury / 100} 元（诉讼费由财政出给财政自己）`,
      );
      if (!okFile || filed === undefined)
        return { ok: false, step: '立案在镇上名下', reason: 'not-filed-for-town' };
      const money = h.moneySupply();
      const before = h.runtime.state.world.treasury ?? 0;
      const ownerBefore = h.agent(owner).balance;
      const rule = await h.g2(judge, 'appeal', {
        action: 'rule',
        ref: filed.id,
        text: '欠镇上的地租先付能付的部分',
        remedies: [{ kind: 'transfer', from: owner, to: 'public', amount: `${keep / 100} 元` }],
      });
      const toTreasury = (h.runtime.state.world.treasury ?? 0) - before;
      const fromOwner = ownerBefore - h.agent(owner).balance;
      // Paid up to what the owner holds now (the rest a judgment debt), all into the treasury.
      const ok =
        rule.ok &&
        toTreasury > 0 &&
        toTreasury === fromOwner &&
        fromOwner <= keep &&
        h.moneySupply() === money;
      h.record(
        '判决划款进财政',
        ok,
        rule.ok
          ? `店主付 ${fromOwner / 100} 元，财政收 ${toTreasury / 100} 元，货币总量不变=${h.moneySupply() === money}`
          : `${rule.error}`,
      );
      return ok ? { ok: true } : { ok: false, step: '判决划款进财政', reason: 'ruling' };
    },
  },
  {
    id: 'housing.move-without-right-refused',
    domain: '房东与租客',
    title: '没有房产、租约或家里人的地方：「此地」不列搬家，直接调世界搬家也被世界层拒',
    role: '想搬家的居民',
    run: async (h) => {
      const mover = h.findUnemployed(0);
      const homes = new Set(
        Object.values(h.runtime.state.world.agents).map((a) => a.residenceLocationId),
      );
      const own = h.agent(mover).residenceLocationId;
      const permit = h.runtime.manifest.townDefinition?.society.housing.assignment.permit;
      const registry = propertyRegistryOf(h.runtime.state.world);
      const titled = new Set(
        (permit?.homes ?? [])
          .filter((home) =>
            Object.values(registry.records).some(
              (r) => r.parcelId === home.parcelId && r.holderId === mover,
            ),
          )
          .map((home) => home.locationId),
      );
      const family = [
        ...Object.values(h.runtime.state.households?.kin ?? {}),
        ...Object.values(h.runtime.state.households?.partnerships ?? {}),
      ];
      const target = Object.values(h.runtime.state.world.locations)
        .filter(
          (l) =>
            l.kind === 'residence' &&
            l.locationId !== own &&
            homes.has(l.locationId) &&
            !titled.has(l.locationId),
        )
        .map((l) => l.locationId)
        .sort()
        .find(
          (loc) =>
            !Object.values(h.runtime.state.world.agents).some(
              (a) =>
                a.residenceLocationId === loc &&
                family.some((k) => k.memberIds.includes(a.agentId) && k.memberIds.includes(mover)),
            ),
        );
      if (target === undefined) return { ok: false, step: '找没有权利的住处', reason: 'none' };
      await h.goAndArrive(mover, target);
      const menu = await h.look(mover, { more: true });
      const listed = menu.items.some((i) => /^搬到这里住/u.test(i.label));
      h.record('菜单不列搬家', !listed, listed ? '仍列出搬家' : `在 ${target} 没有搬家这一行`);
      const moved = h.invokeDirect(mover, 'world.choose_residence', { locationId: target });
      const still = h.agent(mover).residenceLocationId === own;
      h.record(
        '世界层拒绝无许可搬家',
        !moved && still,
        `调用成功=${moved}，家仍是 ${h.agent(mover).residenceLocationId}`,
      );
      return !listed && !moved && still
        ? { ok: true }
        : { ok: false, step: '世界层拒绝无许可搬家', reason: 'moved-without-right' };
    },
  },
  {
    id: 'lifecourse.infant-never-woken-minor-limited',
    domain: '家庭',
    title:
      '没有心智的婴幼儿不被调度唤醒、自己什么也做不了；未成年人只做日常的事：菜单不列公岗，直接申请公岗、提约定也被世界层拒；成人向未成年人提他签不了的约定当场被拒，未成年人的待回应里也不列',
    role: '婴儿、小学生',
    count: 150,
    run: async (h) => {
      const ledger = h.runtime.state.lifeCourse;
      if (ledger === undefined) return { ok: false, step: '人生阶段账', reason: 'no-life-course' };
      const ids = Object.keys(ledger.residents).sort();
      const infant = ids.find((id) => ledger.residents[id]!.brain === 'none');
      const minor = ids.find(
        (id) => ledger.residents[id]!.brain === 'light' && ledger.residents[id]!.stage === 'child',
      );
      if (infant === undefined || minor === undefined)
        return { ok: false, step: '找婴儿和小学生', reason: 'none-in-opening' };
      // 1. The scheduler never names a body without a mind, though its wake time has come.
      h.advance(2 * HOUR_MS);
      const wakeCame =
        h.runtime.state.residents[infant]!.nextWakeAt <= h.runtime.state.world.clock.now;
      const due = dueResidents(h.runtime.state, h.runtime.manifest.policy);
      const infantDue = due.includes(infant);
      h.record(
        '调度不唤醒婴儿',
        wakeCame && !infantDue && due.length > 0,
        `${infant} 醒来时刻${wakeCame ? '已到' : '未到'}，${infantDue ? '在' : '不在'}到期名单里（到期 ${due.length} 人）`,
      );
      let woke = true;
      try {
        h.runtime.beginTurn(infant);
      } catch {
        woke = false;
      }
      h.record('婴儿不能开始醒来', !woke, woke ? '开了一次醒来' : 'beginTurn 拒绝');
      // 2. The world refuses an act in an infant's name, whoever asks (here: an unattended step).
      const imported = h.runtime.invoke(
        infant,
        {
          name: 'world.import',
          arguments: { commodityName: '大米', quantity: 1 },
          requestId: 'loop-infant-import',
        },
        { body: true },
      );
      h.record(
        '世界层拒绝婴儿的行为',
        imported.error === 'no-legal-capacity',
        `结果 ${imported.ok ? '成功' : imported.error}`,
      );
      // 3. A child (a mind, a minor): no public post on the menu; applying and contracting are
      //    refused by the world; an everyday act (a note) is theirs.
      const jobs = await h.look(minor, { app: '职场', more: true });
      const postListed = jobs.lines.some((line) => /申请/u.test(line));
      h.record('小学生的职场菜单不列申请', !postListed, jobs.lines.join(' / ') || '（空）');
      const applied = h.invokeDirect(minor, 'world.apply_job', { occupationName: '教师' });
      const adult = ids.find((id) => legalCapacityOf(h.runtime.state, id) === 'full')!;
      const proposed = await h.g2(minor, 'propose', {
        to: adult,
        template: 'iou',
        text: '借我 10 元',
        values: { amount: '10 元', due: '1 天后' },
      });
      const note = await h.g2(minor, 'note', { key: 'school', text: '明天去上学' });
      h.record(
        '世界层拒绝小学生申请公岗和提约定，日常的事照做',
        !applied && proposed.error === 'no-legal-capacity' && note.ok,
        `申请公岗=${applied}，提约定=${proposed.ok ? '成功' : proposed.error}，记笔记=${note.ok}`,
      );
      // 4. An adult's offer the child could not sign is refused to the adult on the spot, with the
      //    reason, and never waits among the child's answers (live run 7: one minor accepted 16).
      const offered = await h.g2(adult, 'propose', {
        to: minor,
        template: 'iou',
        text: '欠你 10 元',
        values: { amount: '10 元', due: '1 天后' },
      });
      const after = await h.look(minor, {});
      const waiting = after.raw.includes('waitingForYou');
      const refusedOffer = offered.error === 'agreement:counterparty-cannot-sign' && !waiting;
      h.record(
        '成人向小学生提约定被世界层当场拒绝，小学生的待回应里没有它',
        refusedOffer,
        `提约定=${offered.ok ? '成功' : offered.error}，小学生${waiting ? '有' : '没有'}待回应`,
      );
      const ok =
        wakeCame &&
        !infantDue &&
        !woke &&
        imported.error === 'no-legal-capacity' &&
        !postListed &&
        !applied &&
        proposed.error === 'no-legal-capacity' &&
        note.ok &&
        refusedOffer;
      return ok
        ? { ok: true }
        : { ok: false, step: '人生阶段与行为能力', reason: 'capacity-not-held' };
    },
  },
  {
    id: 'household.birth-pregnancy-and-aging',
    domain: '家庭',
    title:
      '伴侣在家庭菜单商量要孩子 → 对方答应 → 怀孕：干活能力减半、每天从自己账上付孕期开销 → 到期孩子出生（登记成镇上居民、父母监护）；人一天天变老，老人健康随年龄下降',
    role: '一对伴侣 + 镇上的老人',
    run: async (h) => {
      const state = () => h.runtime.state;
      const registry = state().households;
      const couple = Object.values(registry?.partnerships ?? {})
        .filter((p) => p.status === 'active')
        .map((p) => p.memberIds)
        .find(
          (ids) =>
            ids.every((id) => legalCapacityOf(state(), id) === 'full') &&
            !Object.values(state().lifeCourse!.pregnancies).some(
              (pg) => pg.status === 'expecting' && ids.includes(pg.carryingPartnerId),
            ),
        );
      if (couple === undefined) return { ok: false, step: '找伴侣', reason: 'no-couple' };
      const [x, y] = couple as [string, string];
      const asked = await h.pickAndDo(x, {
        step: '家庭菜单商量要孩子',
        more: true,
        match: new RegExp(`^和伴侣 .*（${y}）商量要个孩子`, 'u'),
      });
      if (!asked.ok) return { ok: false, step: '商量要孩子', reason: 'no-line' };
      const brief = h.runtime.context(y) as { pendingRequests?: { lines: readonly string[] } };
      const line = brief.pendingRequests?.lines.find((l) => /要个孩子/u.test(l)) ?? '';
      const handle = /答应 do \[(h[0-9a-z]+)\]/u.exec(line)?.[1];
      const agreed = handle === undefined ? undefined : await h.g2(y, 'do', { handle });
      const pregnancy = Object.values(state().lifeCourse!.pregnancies).find(
        (pg) => pg.status === 'expecting' && couple.includes(pg.carryingPartnerId),
      );
      h.record(
        '对方答应，怀上了',
        agreed?.ok === true && pregnancy !== undefined,
        `${line || '待回应里没有'}；答应=${agreed?.ok ?? false}`,
      );
      if (pregnancy === undefined) return { ok: false, step: '怀孕', reason: 'no-pregnancy' };
      const carrier = pregnancy.carryingPartnerId;
      const cash = h.agent(carrier).balance;
      const oldest = Object.keys(state().lifeCourse!.residents)
        .filter((id) => state().lifeCourse!.residents[id]!.stage === 'elder')
        .sort(
          (l, r) =>
            state().lifeCourse!.residents[r]!.measuredAgeDays! -
            state().lifeCourse!.residents[l]!.measuredAgeDays!,
        )[0];
      const elderHealth = oldest === undefined ? undefined : h.agent(oldest).physiology.health;
      // The town's gestation is two days (`growthClock.ts`): one day in, the carrier works slow and
      // has paid one day's care; after the due instant the child is born.
      h.advance(24 * HOUR_MS);
      const capacity = readAgentLaborCapacity(h.agent(carrier));
      // Each whole day's prenatal care is charged to the carrier, once a day.
      const charges = h.runtime.journal.commits.filter(
        (e) =>
          e.capability === 'life-course.prenatal-care' &&
          (e.result as { data?: { pregnancyId?: string } }).data?.pregnancyId ===
            pregnancy.pregnancyId,
      ).length;
      const paid = cash - h.agent(carrier).balance;
      h.record(
        '孕期：干活慢、每天付开销',
        capacity === pregnancy.laborCapacityMultiplier && charges === 1,
        `干活能力 ${capacity ?? 1}（定义 ${pregnancy.laborCapacityMultiplier}）；一天付了 ${charges} 次孕期开销（每天 ${pregnancy.dailyCost / 100} 元；一天账上共少 ${paid / 100} 元，含日常开销）`,
      );
      const residentsBefore = new Set(Object.keys(state().residents));
      h.advance(pregnancy.dueAt - h.runtime.state.world.clock.now + HOUR_MS);
      const newborn =
        Object.keys(state().residents).find(
          (id) => !residentsBefore.has(id) && id.includes(pregnancy.pregnancyId),
        ) ??
        Object.keys(state().residents).find((id) => !residentsBefore.has(id)) ??
        '';
      const born =
        newborn !== '' &&
        h.agent(newborn) !== undefined &&
        state().lifeCourse!.residents[newborn]?.stage === 'infant' &&
        state().lifeCourse!.pregnancies[pregnancy.pregnancyId]?.status !== 'expecting';
      const guardian = guardianOfWard(state(), h.runtime.townDefinition, newborn)?.guardianId;
      h.record(
        '到期孩子出生：登记成镇上的居民、父母监护',
        born && guardian !== undefined && couple.includes(guardian),
        `${newborn} 监护人=${guardian ?? '无'}；孕妇干活能力 ${readAgentLaborCapacity(h.agent(carrier)) ?? 1}`,
      );
      const aged =
        oldest !== undefined &&
        elderHealth !== undefined &&
        (h.agent(oldest).physiology.health < elderHealth ||
          state().residents[oldest]?.deceased !== undefined);
      h.record(
        '老人健康随年龄下降',
        aged,
        `${oldest ?? '没有老人'} 健康 ${elderHealth} → ${oldest === undefined ? '—' : h.agent(oldest).physiology.health}`,
      );
      return agreed?.ok === true &&
        capacity === pregnancy.laborCapacityMultiplier &&
        charges === 1 &&
        born &&
        guardian !== undefined &&
        couple.includes(guardian) &&
        aged
        ? { ok: true }
        : { ok: false, step: '生育与衰老', reason: 'life-course-not-held' };
    },
  },
  {
    id: 'household.form-family-at-home',
    domain: '家庭',
    title:
      '两个没成家的成年人在其中一人家里碰面 → 一方在家庭菜单提议结为伴侣 → 对方在「待你回应」答应 → 登记成一家（之后才轮得到商量要孩子）',
    role: '两个单身成年居民',
    run: async (h) => {
      const state = () => h.runtime.state;
      const partnered = new Set(
        Object.values(state().households?.partnerships ?? {})
          .filter((p) => p.status === 'active')
          .flatMap((p) => [...p.memberIds]),
      );
      const singles = h.adultIds().filter((id) => !partnered.has(id));
      if (singles.length < 2) return { ok: false, step: '找两个单身成年人', reason: 'no-singles' };
      const [x, y] = singles as [string, string];
      const home = h.agent(x).residenceLocationId;
      if (home === null || home === undefined)
        return { ok: false, step: '去其中一人家里', reason: 'no-home' };
      for (const id of [x, y]) {
        const arrived = await h.goAndArrive(id, home);
        if (!arrived.ok) return { ok: false, step: '两人到同一个家', reason: `${arrived.reason}` };
      }
      const asked = await h.pickAndDo(x, {
        step: '家庭菜单提议结为伴侣',
        more: true,
        match: new RegExp(`^向 .*（${y}）提议结为伴侣`, 'u'),
      });
      if (!asked.ok) return { ok: false, step: '提议结为伴侣', reason: 'no-line' };
      const brief = h.runtime.context(y) as { pendingRequests?: { lines: readonly string[] } };
      const answered = await h.pickAndDo(y, {
        step: '对方在家庭菜单答应',
        more: true,
        match: new RegExp(`^答应 .*（${x}）结为伴侣`, 'u'),
      });
      const registered = Object.values(state().households?.partnerships ?? {}).some(
        (p) => p.status === 'active' && p.memberIds.includes(x) && p.memberIds.includes(y),
      );
      h.record(
        '两人登记成一家',
        answered.ok && registered,
        `待回应 ${brief.pendingRequests?.lines.length ?? 0} 条；答应=${answered.ok}`,
      );
      return answered.ok && registered
        ? { ok: true }
        : { ok: false, step: '登记成一家', reason: 'partnership-not-registered' };
    },
  },
  {
    id: 'household.newborn-fed-three-days',
    domain: '家庭',
    title:
      '伴侣商量要孩子、对方答应、孕满出生 → 父母此后什么都不做 → 新生儿和开局的婴儿一样：登记在家里、有监护记录、没有心智，由家里日常照料连着三天喂饱，监护人的账上写着孩子在家',
    role: '一对伴侣 + 新生儿',
    count: 150,
    customizeDefinition: withDetailedDependentBodies,
    run: async (h) => {
      const state = () => h.runtime.state;
      const couple = Object.values(state().households?.partnerships ?? {})
        .filter((p) => p.status === 'active')
        .map((p) => p.memberIds)
        .find(
          (ids) =>
            ids.every((id) => legalCapacityOf(state(), id) === 'full') &&
            !Object.values(state().lifeCourse!.pregnancies).some(
              (pg) => pg.status === 'expecting' && ids.includes(pg.carryingPartnerId),
            ),
        );
      if (couple === undefined) return { ok: false, step: '找伴侣', reason: 'no-couple' };
      const [x, y] = couple as [string, string];
      const asked = await h.pickAndDo(x, {
        step: '家庭菜单商量要孩子',
        more: true,
        match: new RegExp(`^和伴侣 .*（${y}）商量要个孩子`, 'u'),
      });
      if (!asked.ok) return { ok: false, step: '商量要孩子', reason: 'no-line' };
      const answered = await h.pickAndDo(y, {
        step: '对方答应',
        more: true,
        match: /^答应 .*要个孩子/u,
      });
      const pregnancy = Object.values(state().lifeCourse!.pregnancies).find(
        (pg) => pg.status === 'expecting' && couple.includes(pg.carryingPartnerId),
      );
      if (!answered.ok || pregnancy === undefined)
        return { ok: false, step: '怀孕', reason: 'no-pregnancy' };
      // Both are at home when the child comes (the family's home: where a night is spent).
      const home = h.agent(pregnancy.carryingPartnerId).residenceLocationId;
      if (home === null || home === undefined)
        return { ok: false, step: '回家', reason: 'no-home' };
      for (const id of couple) await h.goAndArrive(id, home);
      const before = new Set(Object.keys(state().residents));
      h.advance(pregnancy.dueAt - h.runtime.state.world.clock.now + HOUR_MS);
      // (Opening pregnancies come due in these days too: this couple's child is the one.)
      const newborn = Object.values(state().lifeCourse!.births).find(
        (b) => !before.has(b.residentId) && b.partnerIds.every((id) => couple.includes(id)),
      )?.residentId;
      if (newborn === undefined) return { ok: false, step: '出生', reason: 'no-newborn' };
      // Indistinguishable from an opening infant: a place, a guardian on record, no mind, and
      // inside the household feeding's reach.
      const agent = h.agent(newborn);
      const found = guardianOfWard(state(), h.runtime.townDefinition, newborn);
      const asInfant =
        agent.locationId === home &&
        agent.residenceLocationId === home &&
        state().lifeCourse!.residents[newborn]?.brain === 'none' &&
        found !== undefined &&
        found.recorded &&
        couple.includes(found.guardianId) &&
        wardsWithoutMind(state()).includes(newborn);
      h.record(
        '新生儿登记成家里的婴儿（在家、监护记录、没有心智、归日常照料管）',
        asInfant,
        `位置=${agent.locationId ?? '无'}；住处=${agent.residenceLocationId ?? '无'}；监护=${found?.guardianId ?? '无'}（已登记=${String(found?.recorded)}，夫妻=${couple.join('+')}，家=${home}）；心智=${state().lifeCourse!.residents[newborn]?.brain}；归照料=${wardsWithoutMind(state()).includes(newborn)}`,
      );
      if (!asInfant) return { ok: false, step: '新生儿登记', reason: 'not-like-opening-infant' };
      // The parents do nothing for three days; the household feeding carries the child.
      const care = state().childhood!.care;
      const since = h.runtime.journal.commits.length;
      let lowest = agent.physiology.satiety;
      for (let step = 0; step < 12; step++) {
        h.advance(6 * HOUR_MS);
        lowest = Math.min(lowest, h.agent(newborn).physiology.satiety);
      }
      const cares = h.runtime.journal.commits
        .slice(since)
        .filter(
          (c) =>
            c.capability === 'household.ward-care' &&
            (c.result as { data?: { wardId?: string } }).data?.wardId === newborn,
        );
      const ledger = (
        (
          h.runtime.context(found.guardianId) as {
            stakes?: { lines: readonly { text: string }[] };
          }
        ).stakes?.lines ?? []
      )
        .map((line) => line.text)
        .join('\n');
      const fed = lowest >= care.hungryBelowSatiety && cares.length > 0;
      const told = ledger.includes(newborn);
      h.record(
        '父母什么都不做，新生儿连着三天有人喂',
        fed && told,
        `最低饱腹 ${Math.round(lowest)}（饿的线 ${care.hungryBelowSatiety}）；日常照料喂了 ${cares.length} 次；监护人账上${told ? '写着' : '没写'}孩子`,
      );
      return fed && told
        ? { ok: true }
        : { ok: false, step: '新生儿照料', reason: 'newborn-not-fed' };
    },
  },
  {
    id: 'household.dependents-alive-seven-days',
    domain: '家庭',
    title:
      '两个没有心智的幼儿，监护人什么都不做，过 7 天：都活着、饱腹精力健康原样不动（二代镇按 ROI 粗化，孩子不逐项模拟身体），年龄照常增长',
    role: '两个幼儿 + 不作为的监护人',
    count: 150,
    run: (h) => {
      const state = () => h.runtime.state;
      const children = wardsWithoutMind(state())
        .filter((id) => state().lifeCourse!.residents[id]!.stage === 'infant')
        .slice(0, 2);
      if (children.length < 2)
        return Promise.resolve({ ok: false, step: '找两个幼儿', reason: 'few-children' });
      const age = (id: string) => ageDaysOf(state(), id) ?? 0;
      const before = children.map(age);
      const bodyBefore = children.map((id) => ({ ...h.agent(id).physiology }));
      for (let step = 0; step < 28; step++) h.advance(6 * HOUR_MS);
      const alive = children.every(
        (id) => h.agent(id) !== undefined && state().residents[id]?.deceased === undefined,
      );
      const body = children.map((id) => h.agent(id)?.physiology);
      // Not simulated item by item: nothing of the body moved in the week.
      const intact = body.every(
        (b, i) =>
          b !== undefined &&
          b.satiety === bodyBefore[i]!.satiety &&
          b.energy === bodyBefore[i]!.energy &&
          b.health === bodyBefore[i]!.health,
      );
      const grew = children.every((id, i) => age(id) - before[i]! >= 6.9);
      h.record(
        '7 天后两个孩子都活着、年龄增长',
        alive && intact && grew,
        `活着=${alive}；原样=${intact}；长大=${grew}；起初=${bodyBefore.map((b) => `${Math.round(b.satiety)}/${Math.round(b.energy)}/${Math.round(b.health)}`).join('，')}；身体=${body.map((b) => (b === undefined ? '无' : `${Math.round(b.satiety)}/${Math.round(b.energy)}/${Math.round(b.health)}`)).join('，')}；长了 ${children.map((id, i) => (age(id) - before[i]!).toFixed(1)).join('、')} 天`,
      );
      return Promise.resolve(
        alive && intact && grew
          ? { ok: true }
          : { ok: false, step: '幼儿 7 天', reason: 'dependents-not-held' },
      );
    },
  },
  {
    id: 'consumer.exhausted-adult-put-to-bed',
    domain: '消费者日常',
    title:
      '成年居民没设睡觉习惯、精力耗到接近见底 → 身体层让他睡下（和日常吃饭一样托底）→ 醒来精力恢复，健康没被耗',
    role: '没有睡觉习惯的成年居民',
    count: 150,
    run: (h) => {
      const adult = h.adultIds()[0]!;
      /** The script stands in for a long day awake: this adult's energy is nearly out. */
      (h.agent(adult).physiology as { energy: number }).energy = 22;
      const health = h.agent(adult).physiology.health;
      const trace: number[] = [];
      for (let i = 0; i < 12; i++) {
        h.advance(HOUR_MS);
        trace.push(Math.round(h.agent(adult).physiology.energy));
      }
      const slept = h.runtime.journal.commits.some((c) => {
        if (c.capability !== 'body.sleep') return false;
        const data = (
          c.result as {
            data?: { residentId?: string; residents?: readonly { residentId?: string }[] };
          }
        ).data;
        return (
          data?.residentId === adult ||
          data?.residents?.some((resident) => resident.residentId === adult) === true
        );
      });
      const body = h.agent(adult).physiology;
      // Sleep recovers less than its nominal rate (sleep quality), and the floor puts the body to
      // bed only when it is nearly out: rested enough is clear of the exhaustion line (20).
      const ok =
        slept && body.energy >= 30 && Math.min(...trace) >= 20 && body.health >= health - 1;
      h.record(
        '精力见底的成年人被身体层按去睡',
        ok,
        `睡了=${slept}；轨迹=${trace.join(',')}；精力 22 → ${Math.round(body.energy)}；健康 ${Math.round(health)} → ${Math.round(body.health)}`,
      );
      return Promise.resolve(
        ok ? { ok: true } : { ok: false, step: '托底睡觉', reason: 'adult-not-put-to-bed' },
      );
    },
  },
  {
    id: 'consumer.founding-work-habit',
    domain: '消费者日常',
    title: '开镇前的劳动合同记成上班习惯草稿 → 居民在「职场」菜单确认 → 习惯生效，身体每天照做',
    role: '开局有雇佣合同的居民',
    run: async (h) => {
      const worker = h
        .adultIds()
        .find((id) =>
          (h.runtime.state.residents[id]!.routines ?? []).some(
            (r) => r.status === 'draft' && r.spec.kind === 'commute-work',
          ),
        );
      if (worker === undefined) return { ok: false, step: '找草稿', reason: 'no-draft' };
      const confirmed = await h.pickAndDo(worker, {
        step: '职场菜单确认开局上班钟点',
        app: '职场',
        more: true,
        match: /^开镇前你的上班钟点/u,
      });
      const active = (h.runtime.state.residents[worker]!.routines ?? []).some(
        (r) => r.status === 'active' && r.spec.kind === 'commute-work',
      );
      h.record('习惯生效', active, active ? '上班习惯已生效' : '没有生效');
      return confirmed.ok && active
        ? { ok: true }
        : { ok: false, step: '开局习惯', reason: 'draft-not-confirmed' };
    },
  },
  {
    id: 'household.guardian-dies-child-still-fed',
    domain: '家庭',
    title:
      '婴儿的监护人去世：监护按家里的顺序登记移交给下一位大人，孩子照样有人喂；家里大人都不在了，由镇上接手，镇财政出钱，孩子照样吃上饭（守恒）',
    role: '婴儿 + 家里的大人',
    count: 150,
    customizeDefinition: withDetailedDependentBodies,
    vitality: true,
    run: async (h) => {
      const state = () => h.runtime.state;
      const def = () => h.runtime.townDefinition;
      const record = (ward: string) => state().lifeCourse?.guardianships.records[ward]?.guardianId;
      // An infant whose family has a second adult after the first guardian.
      const infant = wardsWithoutMind(state()).find((id) => {
        if (state().lifeCourse!.residents[id]!.stage !== 'infant') return false;
        const first = guardianOfWard(state(), def(), id)?.guardianId;
        if (first === undefined || first === TOWN_PARTY) return false;
        const next = guardianOfWard(state(), def(), id, new Set([first]))?.guardianId;
        return next !== undefined && next !== TOWN_PARTY;
      });
      if (infant === undefined) return { ok: false, step: '找婴儿', reason: 'no-infant' };
      const care = state().childhood!.care;
      const home = h.agent(infant).locationId!;
      // The first care writes the guardianship down.
      for (let step = 0; step < 16 && record(infant) === undefined; step++) {
        const g = guardianOfWard(state(), def(), infant)!.guardianId;
        if (h.agent(g).locationId !== home) await h.goAndArrive(g, home);
        h.advance(6 * HOUR_MS);
      }
      const first = record(infant);
      if (first === undefined) return { ok: false, step: '监护登记', reason: 'never-recorded' };
      /** The script stands in for nature: this adult's health reaches zero. */
      const dies = (id: string) => {
        (h.agent(id).physiology as { health: number }).health = 0;
        h.advance(60_000);
        return state().world.agents[id] === undefined;
      };
      const handedOver = (from: string) =>
        h.runtime.journal.commits.some(
          (c) =>
            c.capability === 'system.death' &&
            (c.worldEvents ?? []).some(
              (e) =>
                e.type === 'GuardianshipEstablished' &&
                e.payload.wardId === infant &&
                e.payload.succeeds === from,
            ),
        );
      /** Two days in six-hour steps: the lowest satiety, and who fed the child. */
      const twoDays = async (guardian: string) => {
        const since = h.runtime.journal.commits.length;
        let lowest = h.agent(infant).physiology.satiety;
        for (let step = 0; step < 8; step++) {
          if (guardian !== TOWN_PARTY && h.agent(guardian).locationId !== home)
            await h.goAndArrive(guardian, home);
          h.advance(6 * HOUR_MS);
          lowest = Math.min(lowest, h.agent(infant).physiology.satiety);
        }
        const fedBy = h.runtime.journal.commits
          .slice(since)
          .filter((c) => c.capability === 'household.ward-care')
          .map((c) => (c.result as { data?: { wardId?: string; guardianId?: string } }).data)
          .filter((d) => d?.wardId === infant && (d as { outcome?: string }).outcome !== 'no-food')
          .map((d) => d?.guardianId);
        return { lowest, fedBy };
      };
      // 1. The guardian dies: the family's next adult takes over, as a registered fact.
      const died = dies(first);
      const second = record(infant);
      const passed =
        died &&
        second !== undefined &&
        second !== first &&
        second !== TOWN_PARTY &&
        handedOver(first);
      h.record(
        '监护人去世，监护按家里的顺序登记移交',
        passed,
        `去世=${died}；监护从 ${first} 移交给 ${second ?? '无人'}；登记=${handedOver(first)}`,
      );
      if (!passed) return { ok: false, step: '监护移交', reason: 'not-handed-over' };
      const a = await twoDays(second);
      const fedA =
        a.lowest >= care.hungryBelowSatiety &&
        a.fedBy.length > 0 &&
        a.fedBy.every((g) => g === second);
      h.record(
        '新监护人照样喂',
        fedA,
        `最低饱腹 ${Math.round(a.lowest)}（饿的线 ${care.hungryBelowSatiety}）；喂了 ${a.fedBy.length} 次`,
      );
      // 2. Every adult of the family dies in turn: the town takes the child over.
      let guardian = second;
      for (let n = 0; n < 8 && guardian !== TOWN_PARTY; n++) {
        if (!dies(guardian)) break;
        guardian = record(infant) ?? guardian;
      }
      const commitsBefore = h.runtime.journal.commits.length;
      const town = guardian === TOWN_PARTY;
      h.record('家里大人都不在了，镇上接手', town, `监护人=${guardian}`);
      if (!town) return { ok: false, step: '镇上接手', reason: 'not-the-town' };
      const b = await twoDays(TOWN_PARTY);
      // What the treasury paid for the child's food (the ward-care settlements).
      const paid = h.runtime.journal.commits
        .slice(commitsBefore)
        .flatMap((c) => c.worldEvents ?? [])
        .flatMap((e) =>
          e.type === 'ResidentAgreementSettled' && e.payload.reason === 'ward-care'
            ? e.payload.transfers
            : [],
        )
        .reduce((sum, t) => sum + t.amount, 0);
      const fedB =
        b.lowest >= care.hungryBelowSatiety &&
        b.fedBy.length > 0 &&
        b.fedBy.every((g) => g === TOWN_PARTY);
      h.record(
        '镇上接手后孩子照样吃上饭',
        fedB,
        `最低饱腹 ${Math.round(b.lowest)}；镇上喂了 ${b.fedBy.length} 次；镇财政为孩子的饭出了 ${paid / 100} 元`,
      );
      return fedA && fedB
        ? { ok: true }
        : { ok: false, step: '监护人去世后的照料', reason: 'child-not-fed' };
    },
  },
  {
    id: 'household.infant-fed-three-days',
    domain: '家庭',
    title:
      '没有心智的婴儿连着三天由监护人从家里的存粮或用家里的钱买来喂，饱腹度不掉；监护人出门不在，孩子饿得直哭，在场的人看得见，监护人的账上写着',
    role: '婴儿 + 监护人',
    count: 150,
    customizeDefinition: withDetailedDependentBodies,
    run: async (h) => {
      const state = () => h.runtime.state;
      const infant = wardsWithoutMind(state()).find(
        (id) => state().lifeCourse!.residents[id]!.stage === 'infant',
      );
      if (infant === undefined) return { ok: false, step: '找婴儿', reason: 'no-infant' };
      const guardian = guardianOfWard(state(), h.runtime.townDefinition, infant)?.guardianId;
      if (guardian === undefined) return { ok: false, step: '找监护人', reason: 'no-guardian' };
      const home = h.agent(infant).locationId!;
      if (h.agent(guardian).locationId !== home) await h.goAndArrive(guardian, home);
      const care = state().childhood!.care;
      // Three days in six-hour steps: the satiety at every step.
      let lowest = h.agent(infant).physiology.satiety;
      for (let step = 0; step < 12; step++) {
        h.advance(6 * HOUR_MS);
        lowest = Math.min(lowest, h.agent(infant).physiology.satiety);
      }
      const fed = lowest >= care.hungryBelowSatiety;
      // The ward-care commits: the child's food came from the guardian (handed or bought by them).
      const cares = h.runtime.journal.commits.filter(
        (e) => e.capability === 'household.ward-care' && e.actorId === 'system',
      );
      const paidByGuardian =
        cares.length > 0 &&
        cares.every(
          (e) =>
            (e.result as { data?: { wardId?: string; guardianId?: string } }).data?.guardianId ===
              guardian || (e.result as { data?: { wardId?: string } }).data?.wardId !== infant,
        );
      const recorded = guardianOfWard(state(), h.runtime.townDefinition, infant)?.recorded === true;
      h.record(
        '连着三天有人喂',
        fed && paidByGuardian && recorded,
        `最低饱腹 ${Math.round(lowest)}（饿的线 ${care.hungryBelowSatiety}）；监护人喂了 ${cares.length} 次；监护记录已立=${recorded}`,
      );
      // The guardian goes out for a day: nobody feeds the child, and it shows.
      const away = Object.values(state().world.locations)
        .map((l) => l.locationId)
        .find((l) => l !== home && state().world.locations[l]!.kind !== 'residence')!;
      await h.goAndArrive(guardian, away);
      for (let step = 0; step < 16 && !visiblyHungry(state(), infant); step++)
        h.advance(6 * HOUR_MS);
      const hungry = visiblyHungry(state(), infant);
      const neighbour = Object.values(state().world.agents).find(
        (a) =>
          a.locationId === home &&
          a.agentId !== infant &&
          legalCapacityOf(state(), a.agentId) === 'full',
      )?.agentId;
      const seen =
        neighbour !== undefined &&
        (
          h.runtime.context(neighbour) as {
            nearbyPeople?: { items: readonly { id: string; crying?: string }[] };
          }
        ).nearbyPeople?.items.some((p) => p.id === infant && p.crying === 'hungry') === true;
      const ledger = (
        (h.runtime.context(guardian) as { stakes?: { lines: readonly { text: string }[] } }).stakes
          ?.lines ?? []
      )
        .map((line) => line.text)
        .join('\n');
      const told = ledger.includes(infant) && ledger.includes('饿得直哭');
      h.record(
        '监护人不在：孩子饿、看得见、账上写着',
        hungry && (seen || neighbour === undefined) && told,
        `饱腹 ${Math.round(h.agent(infant).physiology.satiety)}；在场的人${neighbour === undefined ? '没有' : seen ? '看见孩子饿得直哭' : '没看见'}；监护人账上${told ? '写着' : '没写'}`,
      );
      return fed &&
        paidByGuardian &&
        recorded &&
        hungry &&
        told &&
        (seen || neighbour === undefined)
        ? { ok: true }
        : { ok: false, step: '婴儿照料', reason: 'ward-care-not-held' };
    },
  },
  {
    id: 'lifecourse.working-age-and-child-mind',
    domain: '家庭',
    title:
      '打工年龄按定义条款：不满 16 岁不能入职，16–18 岁只做轻活（不超过 4 小时、不做重活）；有心智的孩子醒来档案小、与其他醒来共用步数护栏',
    role: '少年 + 小学生',
    count: 150,
    run: async (h) => {
      const state = () => h.runtime.state;
      const work = state().childhood!.work;
      const minors = Object.keys(state().lifeCourse!.residents)
        .filter((id) => state().lifeCourse!.residents[id]!.brain === 'light')
        .sort();
      const age = (id: string) => ageDaysOf(state(), id) ?? 0;
      const young = minors.find((id) => age(id) < work.minAgeDays);
      const working = minors.find(
        (id) => age(id) >= work.minAgeDays && age(id) < work.lightWorkUntilAgeDays,
      );
      if (young === undefined || working === undefined)
        return { ok: false, step: '找少年', reason: 'none-in-opening' };
      const firm = Object.values(state().world.enterprises)
        .filter((e) => e.status === 'active')
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
      const light = firm.find((e) => !work.heavyOccupations.includes(e.occupationName))!;
      const heavy = firm.find((e) => work.heavyOccupations.includes(e.occupationName));
      // What the under-16 sees of jobs (the menu lists nothing the world would refuse them).
      const youngJobs = await h.look(young, { app: '职场', more: true });
      const youngJoined = h.invokeDirect(young, 'world.join_enterprise', {
        enterpriseId: light.enterpriseId,
      });
      const heavyJoined =
        heavy === undefined
          ? false
          : h.invokeDirect(working, 'world.join_enterprise', { enterpriseId: heavy.enterpriseId });
      const longShift = h.invokeDirect(working, 'world.work', {
        occupationName: light.occupationName,
        laborSeconds: (work.lightWorkMaxHoursPerDay + 2) * 3_600,
        enterpriseId: light.enterpriseId,
      });
      // The cap is a day's, not a session's: three hours, then two more the same day is refused.
      // Employment is an agreement: the 16-year-old asks the owner for a four-hour shift, the
      // owner accepts; then three hours today, and two more the same day are refused.
      const shop = light.placeId ?? 'county-market';
      const asked = await h.g2(working, 'propose', {
        to: light.ownerAgentId,
        template: 'apply-job',
        text: '想在您店里打工，每天四小时',
        values: {
          occupation: light.occupationName,
          place: shop,
          leaveAt: '08:00',
          workUntil: '12:00',
          wage: '60 元',
          payEvery: '7',
          until: '30 天后',
        },
      });
      const ref = (asked.parsed?.data as { proposed?: string } | undefined)?.proposed;
      const hired =
        ref !== undefined &&
        (await h.g2(light.ownerAgentId, 'respond', { ref, answer: 'accept' })).ok;
      const joinedLight =
        asked.ok &&
        hired &&
        (
          (h.runtime.state.world.enterprises[light.enterpriseId]?.employeeAgentIds ??
            []) as readonly string[]
        ).includes(working);
      const occupation = light.occupationName;
      await h.goAndArrive(working, shop);
      const first = h.invokeResult(working, 'world.work', {
        occupationName: occupation,
        laborSeconds: 3 * 3_600,
        enterpriseId: light.enterpriseId,
      });
      const firstShift = first.ok === true;
      h.advance(3 * HOUR_MS + 5 * 60_000);
      const second = h.invokeResult(working, 'world.work', {
        occupationName: occupation,
        laborSeconds: 2 * 3_600,
        enterpriseId: light.enterpriseId,
      });
      const secondShift = second.ok === true;
      h.record(
        '16–18 岁一天最多 4 小时',
        joinedLight && firstShift && !secondShift,
        `应聘轻活=${asked.ok ? '提了' : asked.error}、店主答应入职=${joinedLight}；先干 3 小时=${firstShift ? '成' : first.error}；同一天再干 2 小时=${secondShift ? '成' : second.error}`,
      );
      const longHabit = h.invokeDirect(working, 'habits.set', {
        kind: 'commute-work',
        placeId: light.placeId ?? 'county-market',
        leaveAt: '08:00',
        workUntil: '16:00',
        occupationName: light.occupationName,
      });
      h.record(
        '不满 16 岁不入职，16–18 岁不做重活、不做长班',
        !youngJoined && !heavyJoined && !longShift && !longHabit,
        `${young} 入职=${youngJoined}（职场菜单 ${youngJobs.items.length} 行）；${working} 入职重活=${heavyJoined}、上 ${work.lightWorkMaxHoursPerDay + 2} 小时班=${longShift}、设 8 小时上班习惯=${longHabit}`,
      );
      const child = minors[0]!;
      const mind = lightMindOf(state(), child);
      const context = h.runtime.context(child) as {
        mind?: { dossierTokens: number; wakeTokens: number };
        budget?: { maxCallsPerTurn: number };
      };
      const guardrail = h.runtime.manifest.policy.maxCallsPerTurn;
      const small =
        mind !== undefined &&
        context.mind?.dossierTokens === mind.dossierTokens &&
        context.mind?.wakeTokens === mind.wakeTokens &&
        guardrail === 40 &&
        context.budget?.maxCallsPerTurn === guardrail;
      h.record(
        '孩子的心智小且共用同一个步数护栏',
        small,
        `档案 ${context.mind?.dossierTokens ?? '—'}/${context.mind?.wakeTokens ?? '—'} token、护栏 ${context.budget?.maxCallsPerTurn ?? '—'} 步（默认 40，与成人/回话同源）`,
      );
      return !youngJoined &&
        !heavyJoined &&
        !longShift &&
        !longHabit &&
        small &&
        joinedLight &&
        firstShift &&
        !secondShift
        ? { ok: true }
        : { ok: false, step: '打工年龄与孩子的心智', reason: 'childhood-not-held' };
    },
  },
  {
    id: 'household.will-succession',
    domain: '家庭',
    title:
      '有家室的人在家庭菜单立遗嘱（现金留给外人，另请执行人）→ 受益人、执行人各自在菜单上答应 → 本人去世 → 遗嘱先付，余下照家里的继承顺序（守恒）',
    role: '立遗嘱的人 + 受益人 + 执行人',
    vitality: true,
    run: async (h) => {
      const agents = h.adultAgents();
      const family = (id: string) =>
        new Set(
          [
            ...Object.values(h.runtime.state.households?.kin ?? {}),
            ...Object.values(h.runtime.state.households?.partnerships ?? {}),
          ]
            .filter((g) => g.memberIds.includes(id))
            .flatMap((g) => g.memberIds),
        );
      // Adults and elders: those the opening records an income for.
      const grown = new Set(
        (h.runtime.manifest.townDefinition?.gen2?.circumstances?.referenceIncomes ?? []).map(
          (entry) => entry.residentId,
        ),
      );
      const owner = agents
        .filter((a) => grown.has(a.agentId) && family(a.agentId).size > 1)
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId))[0];
      if (owner === undefined) return { ok: false, step: '找立遗嘱的人', reason: 'none' };
      const kin = family(owner.agentId);
      const outsiders = agents
        .filter(
          (a) =>
            !kin.has(a.agentId) &&
            grown.has(a.agentId) &&
            h.runtime.state.residents[a.agentId] !== undefined,
        )
        .map((a) => a.agentId)
        .sort();
      const [beneficiary, executor] = outsiders;
      if (beneficiary === undefined || executor === undefined)
        return { ok: false, step: '找受益人和执行人', reason: 'none' };
      const willMenu = await h.look(owner.agentId, { more: true });
      const write = willMenu.items.find((i) => /^立遗嘱/u.test(i.label));
      if (write === undefined) return { ok: false, step: '立遗嘱', reason: 'no-will-item' };
      const made = await h.g2(owner.agentId, 'do', {
        handle: write.handle,
        amount: '500 元',
        to: `${beneficiary},${executor}`,
      });
      h.record(
        '立遗嘱',
        made.ok,
        made.ok ? `受益人 ${beneficiary}，执行人 ${executor}` : `${made.error}`,
      );
      if (!made.ok) return { ok: false, step: '立遗嘱', reason: `${made.error}` };
      for (const [who, role] of [
        [beneficiary, '受益人'],
        [executor, '执行人'],
      ] as const) {
        const yes = await h.pickAndDo(who, {
          step: `${role}答应`,
          more: true,
          match: new RegExp(`^答应 .*的遗嘱，做${role}`, 'u'),
        });
        if (!yes.ok) return { ok: false, step: `${role}答应`, reason: 'respond-failed' };
      }
      const arrangement = Object.values(
        h.runtime.state.world.residentExits?.arrangements.arrangements ?? {},
      ).find((a) => a.ownerId === owner.agentId);
      h.record('遗嘱生效', arrangement?.status === 'ready', `状态=${arrangement?.status}`);
      if (arrangement?.status !== 'ready')
        return { ok: false, step: '遗嘱生效', reason: 'not-ready' };
      const estate = h.agent(owner.agentId).balance;
      const beneficiaryBefore = h.agent(beneficiary).balance;
      const heirs = [...kin].filter((id) => id !== owner.agentId);
      const heirsBefore = heirs.reduce((sum, id) => sum + h.agent(id).balance, 0);
      // The script stands in for nature: the owner's health reaches zero; the death and the estate
      // are the world's own settlement.
      (h.agent(owner.agentId).physiology as { health: number }).health = 0;
      h.advance(60_000);
      const dead = h.runtime.state.world.agents[owner.agentId] === undefined;
      const toBeneficiary = h.agent(beneficiary).balance - beneficiaryBefore;
      const toHeirs =
        heirs.reduce((sum, id) => sum + (h.runtime.state.world.agents[id]?.balance ?? 0), 0) -
        heirsBefore;
      const expected = Math.min(50_000, estate);
      const ok = dead && toBeneficiary === expected && toBeneficiary + toHeirs === estate;
      h.record(
        '遗嘱先付，余下归家里人',
        ok,
        `去世=${dead}；遗产现金 ${estate / 100} 元，受益人得 ${toBeneficiary / 100} 元，家里人共得 ${toHeirs / 100} 元，分完正好=${toBeneficiary + toHeirs === estate}`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '遗嘱先付，余下归家里人', reason: 'succession' };
    },
  },
  {
    id: 'household.home-succession',
    domain: '家庭',
    title:
      '房主在家庭菜单立遗嘱把房子留给外人 → 受益人、执行人答应 → 房主去世，房子过户给受益人；另一位房主没立遗嘱去世，房子照继承顺序归伴侣',
    role: '两位房主 + 受益人 + 执行人 + 伴侣',
    vitality: true,
    run: async (h) => {
      const registry = () => propertyRegistryOf(h.runtime.state.world);
      const partnersOf = (id: string) =>
        Object.values(h.runtime.state.households?.partnerships ?? {})
          .filter((p) => p.status === 'active' && p.memberIds.includes(id))
          .flatMap((p) => p.memberIds.filter((m) => m !== id));
      const family = (id: string) =>
        new Set(
          [
            ...Object.values(h.runtime.state.households?.kin ?? {}),
            ...Object.values(h.runtime.state.households?.partnerships ?? {}),
          ]
            .filter((g) => g.memberIds.includes(id))
            .flatMap((g) => g.memberIds),
        );
      const holders = Object.values(registry().records)
        .filter((r) => r.rightKind === 'building-title' && partnersOf(r.holderId).length > 0)
        .sort((a, b) => a.propertyId.localeCompare(b.propertyId));
      const [willed, intestate] = holders;
      if (willed === undefined || intestate === undefined)
        return { ok: false, step: '找两位有伴侣的房主', reason: 'none' };
      const owner = willed.holderId;
      const kin = family(owner);
      const outsiders = h
        .grownUps()
        .filter(
          (id) => !kin.has(id) && id !== intestate.holderId && !family(intestate.holderId).has(id),
        );
      const [beneficiary, executor] = outsiders;
      if (beneficiary === undefined || executor === undefined)
        return { ok: false, step: '找受益人和执行人', reason: 'none' };
      const menu = await h.look(owner, { more: true });
      const item = menu.items.find((i) =>
        new RegExp(`^立遗嘱：身后把你的房子（产权 ${willed.propertyId}）`, 'u').test(i.label),
      );
      if (item === undefined) return { ok: false, step: '立遗嘱留房子', reason: 'no-item' };
      const made = await h.g2(owner, 'do', {
        handle: item.handle,
        to: `${beneficiary},${executor}`,
      });
      h.record(
        '立遗嘱留房子',
        made.ok,
        made.ok ? `${willed.propertyId} 留给 ${beneficiary}` : `${made.error}`,
      );
      if (!made.ok) return { ok: false, step: '立遗嘱留房子', reason: `${made.error}` };
      for (const [who, role] of [
        [beneficiary, '受益人'],
        [executor, '执行人'],
      ] as const) {
        const yes = await h.pickAndDo(who, {
          step: `${role}答应`,
          more: true,
          match: new RegExp(`^答应 .*的遗嘱，做${role}`, 'u'),
        });
        if (!yes.ok) return { ok: false, step: `${role}答应`, reason: 'respond-failed' };
      }
      // The script stands in for nature (health to zero); death and estate are the world's own.
      (h.agent(owner).physiology as { health: number }).health = 0;
      h.advance(60_000);
      const toBeneficiary = registry().records[willed.propertyId]?.holderId;
      h.record(
        '房主去世，房子照遗嘱过户',
        toBeneficiary === beneficiary,
        `产权人=${toBeneficiary}`,
      );
      if (toBeneficiary !== beneficiary)
        return { ok: false, step: '房主去世，房子照遗嘱过户', reason: 'will' };
      const other = intestate.holderId;
      const partner = partnersOf(other)[0]!;
      (h.agent(other).physiology as { health: number }).health = 0;
      h.advance(60_000);
      const toPartner = registry().records[intestate.propertyId]?.holderId;
      h.record(
        '没遗嘱的房主去世，房子归伴侣',
        toPartner === partner,
        `产权人=${toPartner}，伴侣=${partner}`,
      );
      return toPartner === partner
        ? { ok: true }
        : { ok: false, step: '没遗嘱的房主去世，房子归伴侣', reason: 'household-order' };
    },
  },
  {
    id: 'housing.co-owned-inheritance-sale',
    domain: '房东与租客',
    title:
      '房主身后无伴侣、两位亲属同一顺位 → 按份共有（各一半），两人都能搬进去 → 一位共有人押自己的份额借钱、违约后出借人收走这份份额 → 共有人都同意后整套卖掉，钱按份分（守恒）',
    role: '两位共有人 + 出借人 + 买家',
    vitality: true,
    run: async (h) => {
      const heirs = coHeirs(h);
      if (heirs === undefined) return { ok: false, step: '找会留下共有产权的房主', reason: 'none' };
      const { propertyId, home, partner, holder, kin } = heirs;
      // The script stands in for nature (health to zero); deaths and estates are the world's own.
      (h.agent(partner).physiology as { health: number }).health = 0;
      h.advance(60_000);
      (h.agent(holder).physiology as { health: number }).health = 0;
      h.advance(60_000);
      const record = () => propertyRegistryOf(h.runtime.state.world).records[propertyId]!;
      const shares = record().shares ?? [];
      const [a, b] = kin as [string, string];
      const co =
        shares.length === 2 &&
        shares.every((s) => s.bps === 5_000 && (s.holderId === a || s.holderId === b));
      h.record(
        '同一顺位的两位亲属按份共有',
        co,
        shares.map((s) => `${s.holderId} ${s.bps / 100}%`).join('，'),
      );
      if (!co) return { ok: false, step: '同一顺位的两位亲属按份共有', reason: 'shares' };
      // Either co-owner may live there.
      const mover = h.agent(b).residenceLocationId === home ? a : b;
      await h.goAndArrive(mover, home);
      const moveIn = await h.pickAndDo(mover, {
        step: '共有人搬进共有的房子',
        more: true,
        match: /^搬到这里住（这里有你的房子/u,
      });
      if (!moveIn.ok) return { ok: false, step: '共有人搬进共有的房子', reason: 'move-in' };
      // One co-owner pledges their own share for a loan, and defaults.
      const lender = h
        .grownUps()
        .filter((id) => id !== a && id !== b)
        .sort((x, y) => h.agent(y).balance - h.agent(x).balance || x.localeCompare(y))[0]!;
      const pledger = mover;
      const other = pledger === a ? b : a;
      const menu = await h.look(pledger, { more: true });
      const pledge = menu.items.find((i) => /^拿你在这套共有房子里的份额/u.test(i.label));
      if (pledge === undefined) return { ok: false, step: '押份额借钱', reason: 'no-item' };
      const offer = await h.g2(pledger, 'do', {
        handle: pledge.handle,
        to: lender,
        amount: '100 元',
        when: '2 小时后',
        text: `${Math.ceil((h.agent(pledger).balance + 100_000) / 100)} 元`,
      });
      if (!offer.ok) return { ok: false, step: '押份额借钱', reason: `${offer.error}` };
      const lent = await h.pickAndDo(lender, { step: '出借人答应', more: true, match: /^答应 / });
      if (!lent.ok) return { ok: false, step: '出借人答应', reason: 'accept' };
      const lien = record().liens.find((l) => l.holderId === lender);
      h.record(
        '抵押只记在这份份额上',
        lien?.shareOf === pledger,
        `抵押=${lien?.lienId}，份额属于 ${lien?.shareOf}`,
      );
      if (lien?.shareOf !== pledger)
        return { ok: false, step: '抵押只记在这份份额上', reason: 'lien' };
      const owed = Object.values(h.runtime.state.agreements?.obligations ?? {}).find(
        (o) => o.debtorId === pledger && o.creditorId === lender && o.content.kind === 'money',
      )!;
      h.advanceTo(owed.graceUntil);
      const enforce = await h.g2(lender, 'respond', { ref: owed.id, answer: 'enforce' });
      const afterLoan = record().shares ?? [];
      const took =
        enforce.ok &&
        afterLoan.some((s) => s.holderId === lender && s.bps === 5_000) &&
        record().liens.length === 0;
      h.record(
        '违约后出借人收走这份份额',
        took,
        enforce.ok
          ? afterLoan.map((s) => `${s.holderId} ${s.bps / 100}%`).join('，')
          : `${enforce.error}`,
      );
      if (!took) return { ok: false, step: '违约后出借人收走这份份额', reason: 'foreclosure' };
      // Both co-owners (the remaining heir and the lender) agree to sell the whole.
      const buyer = h
        .grownUps()
        .filter((id) => id !== other && id !== lender && id !== pledger)
        .sort((x, y) => h.agent(y).balance - h.agent(x).balance || x.localeCompare(y))[0]!;
      await h.goAndArrive(other, home);
      await h.goAndArrive(lender, home);
      const ownMenu = await h.look(other, { more: true });
      const consentItem = ownMenu.items.find((i) =>
        /^同意把你们共有的这套房子整套卖掉/u.test(i.label),
      );
      if (consentItem === undefined)
        return { ok: false, step: '共有人同意整套卖', reason: 'no-item' };
      const c1 = await h.g2(other, 'do', {
        handle: consentItem.handle,
        to: buyer,
        amount: '3000 元',
      });
      if (!c1.ok) return { ok: false, step: '共有人同意整套卖', reason: `${c1.error}` };
      const c2 = await h.pickAndDo(lender, {
        step: '另一位共有人也同意',
        more: true,
        match: /^共有人 .*同意把这套房子按 3000 元 ?整套卖给/u,
      });
      if (!c2.ok) return { ok: false, step: '另一位共有人也同意', reason: 'consent' };
      const sell = await h.look(other, { more: true });
      const sellItem = sell.items.find((i) =>
        /^共有人都同意了：把这套房子按 3000 元 ?整套卖给/u.test(i.label),
      );
      if (sellItem === undefined) return { ok: false, step: '共有人提出整套卖', reason: 'no-item' };
      const proposed = await h.g2(other, 'do', { handle: sellItem.handle, when: '3 天后' });
      if (!proposed.ok) return { ok: false, step: '共有人提出整套卖', reason: `${proposed.error}` };
      const money = h.moneySupply();
      const before = [other, lender, buyer].map((id) => h.agent(id).balance);
      const accept = await h.pickAndDo(buyer, { step: '买家答应', more: true, match: /^答应 / });
      if (!accept.ok) return { ok: false, step: '买家答应', reason: 'accept' };
      const [gotOther, gotLender, paid] = [other, lender, buyer].map(
        (id, i) => (h.agent(id).balance - before[i]!) * (i === 2 ? -1 : 1),
      );
      const sold =
        record().holderId === buyer &&
        record().shares === undefined &&
        paid === 300_000 &&
        gotOther === gotLender &&
        gotOther! > 0 &&
        h.moneySupply() === money;
      h.record(
        '整套过户，钱按份分',
        sold,
        `产权人=${record().holderId}；买家付 ${paid! / 100} 元，两位共有人各得 ${gotOther! / 100}、${gotLender! / 100} 元（过户费按份摊）；货币总量不变=${h.moneySupply() === money}`,
      );
      return sold ? { ok: true } : { ok: false, step: '整套过户，钱按份分', reason: 'sale' };
    },
  },
  {
    id: 'housing.co-owned-buyout-court',
    domain: '纠纷',
    title:
      '按份共有的两位亲属：一位开价卖自己的份额给另一位，对方嫌贵拒绝 → 谈不拢起诉 → 选出的法官判买断（钱和份额同时过户）→ 一人独有',
    role: '两位共有人 + 法官',
    vitality: true,
    run: async (h) => {
      const heirs = coHeirs(h);
      if (heirs === undefined) return { ok: false, step: '找会留下共有产权的房主', reason: 'none' };
      const { propertyId, home, partner, holder, kin } = heirs;
      (h.agent(partner).physiology as { health: number }).health = 0;
      h.advance(60_000);
      (h.agent(holder).physiology as { health: number }).health = 0;
      h.advance(60_000);
      const record = () => propertyRegistryOf(h.runtime.state.world).records[propertyId]!;
      const [seller, buyer] = kin as [string, string];
      if ((record().shares ?? []).length !== 2)
        return { ok: false, step: '按份共有', reason: 'not-co-owned' };
      await h.goAndArrive(seller, home);
      const sellerMenu = await h.look(seller, { more: true });
      const line = sellerMenu.items.find((i) => /^把你在这套共有房子.*里的份额/u.test(i.label));
      if (line === undefined)
        return { ok: false, step: '共有人开价卖自己的份额给另一位', reason: 'no-item' };
      // An asking price the buyer could pay but finds too high; the court's price is lower.
      const asking = Math.floor((h.agent(buyer).balance * 0.9) / 100);
      const fair = Math.floor((h.agent(buyer).balance * 0.3) / 100);
      const sent = await h.g2(seller, 'do', {
        handle: line.handle,
        to: buyer,
        amount: `${asking} 元`,
      });
      h.record('开价卖份额', sent.ok, sent.ok ? `开价 ${asking} 元` : `${sent.error}`);
      if (!sent.ok) return { ok: false, step: '开价卖份额', reason: `${sent.error}` };
      const no = await h.pickAndDo(buyer, { step: '对方嫌贵拒绝', more: true, match: /^拒绝 / });
      if (!no.ok) return { ok: false, step: '对方嫌贵拒绝', reason: 'decline' };
      const sue = await h.g2(buyer, 'appeal', {
        action: 'file',
        against: seller,
        cite: propertyId,
        text: '共有的房子谈不拢，请法官按市价判我买断对方的份额',
      });
      const caseId = (sue.parsed?.data as { case?: string } | undefined)?.case;
      h.record(
        '谈不拢起诉',
        sue.ok && caseId !== undefined,
        sue.ok ? `立案 ${caseId}` : `${sue.error}`,
      );
      if (!sue.ok || caseId === undefined) return { ok: false, step: '谈不拢起诉', reason: 'sue' };
      const ids = h.grownUps().filter((id) => id !== seller && id !== buyer);
      const judge = ids[0]!;
      const elected = await elect(h, 'judge', '法官', judge, ids.slice(1, 6));
      if (!elected.ok) return elected;
      awaitSeats(h, ['judge']);
      const money = h.moneySupply();
      const sellerBefore = h.agent(seller).balance;
      const buyerBefore = h.agent(buyer).balance;
      const rule = await h.g2(judge, 'appeal', {
        action: 'rule',
        ref: caseId,
        text: '按市价判买断：一方付钱，另一方的份额归他',
        remedies: [
          {
            kind: 'share-transfer',
            property: propertyId,
            from: seller,
            to: buyer,
            amount: `${fair} 元`,
          },
        ],
      });
      const ok =
        rule.ok &&
        record().holderId === buyer &&
        record().shares === undefined &&
        h.agent(seller).balance - sellerBefore === fair * 100 &&
        buyerBefore - h.agent(buyer).balance === fair * 100 &&
        h.moneySupply() === money;
      h.record(
        '法官判买断',
        ok,
        rule.ok
          ? `产权人=${record().holderId}（独有=${record().shares === undefined}）；卖方得 ${(h.agent(seller).balance - sellerBefore) / 100} 元，买方付 ${(buyerBefore - h.agent(buyer).balance) / 100} 元`
          : `${rule.error}`,
      );
      return ok ? { ok: true } : { ok: false, step: '法官判买断', reason: 'ruling' };
    },
  },
  {
    id: 'governance.town-pays-judgment',
    domain: '政务',
    title:
      '居民起诉镇上 → 法官判镇上赔钱 → 先从财政划能划的（不超过一半），其余记成镇上的判决债，政务 App 人人可见 → 下一期再从财政还一笔（守恒）',
    role: '起诉的居民 + 法官',
    run: async (h) => {
      const ids = h.grownUps();
      const filer = ids[0]!;
      const judge = ids[1]!;
      const sue = await h.g2(filer, 'appeal', {
        action: 'file',
        against: 'public',
        cite: 'county-home-1',
        text: '镇上修路挖断了我家的水管，请判镇上赔',
      });
      const caseId = (sue.parsed?.data as { case?: string } | undefined)?.case;
      h.record(
        '起诉镇上',
        sue.ok && caseId !== undefined,
        sue.ok ? `立案 ${caseId}` : `${sue.error}`,
      );
      if (!sue.ok || caseId === undefined) return { ok: false, step: '起诉镇上', reason: 'sue' };
      const elected = await elect(h, 'judge', '法官', judge, ids.slice(2, 7));
      if (!elected.ok) return elected;
      awaitSeats(h, ['judge']);
      const treasury = () => h.runtime.state.world.treasury ?? 0;
      const award = Math.floor(treasury() / 100) * 100;
      const money = h.moneySupply();
      const t0 = treasury();
      const f0 = h.agent(filer).balance;
      const rule = await h.g2(judge, 'appeal', {
        action: 'rule',
        ref: caseId,
        text: '镇上赔偿',
        remedies: [{ kind: 'transfer', from: 'public', to: filer, amount: `${award / 100} 元` }],
      });
      if (!rule.ok) return { ok: false, step: '法官判镇上赔', reason: `${rule.error}` };
      const paidNow = t0 - treasury();
      const debt = Object.values(h.runtime.state.agreements?.obligations ?? {}).find(
        (o) => o.debtorId === 'public' && o.creditorId === filer,
      );
      const first =
        paidNow > 0 &&
        paidNow <= Math.ceil(t0 / 2) &&
        h.agent(filer).balance - f0 === paidNow &&
        debt !== undefined &&
        debt.content.kind === 'money' &&
        debt.content.amountCents === award - paidNow &&
        h.moneySupply() === money;
      h.record(
        '先从财政划一半，其余记镇上的判决债',
        first,
        `判 ${award / 100} 元：财政当场付 ${paidNow / 100} 元；判决债 ${debt?.id} 还剩 ${debt?.content.kind === 'money' ? debt.content.amountCents / 100 : '?'} 元，下一期 ${debt === undefined ? '' : debt.dueAt / HOUR_MS} 小时`,
      );
      if (!first || debt === undefined)
        return { ok: false, step: '先从财政划一半，其余记镇上的判决债', reason: 'first' };
      const seen = await h.look(ids[3]!, { app: '政务', more: true });
      const visible = seen.items.some(
        (i) => i.label.startsWith(`镇上欠 `) && i.label.includes(debt.id),
      );
      h.record(
        '判决债政务 App 人人可见',
        visible,
        visible ? '看得到' : seen.lines.slice(0, 3).join(' | '),
      );
      if (!visible) return { ok: false, step: '判决债政务 App 人人可见', reason: 'not-visible' };
      const owedBefore = debt.content.kind === 'money' ? debt.content.amountCents : 0;
      const f1 = h.agent(filer).balance;
      // The debt the ruling left waits for its next installment, a day on.
      h.advance(60_000);
      const next = h.runtime.state.agreements?.obligations[debt.id]?.dueAt ?? debt.dueAt;
      h.advanceTo(next + 60_000);
      const after = h.runtime.state.agreements?.obligations[debt.id];
      const owedAfter =
        after?.status === 'fulfilled'
          ? 0
          : after?.content.kind === 'money'
            ? after.content.amountCents
            : owedBefore;
      // (The resident also spends on living meanwhile: the installment is what the debt fell by.)
      const second = owedAfter < owedBefore && h.agent(filer).balance > f1;
      h.record(
        '下一期再从财政还一笔',
        second,
        `判决债 ${owedBefore / 100} → ${owedAfter / 100} 元（${after?.status}），这期间居民账户 +${(h.agent(filer).balance - f1) / 100} 元`,
      );
      return second
        ? { ok: true }
        : { ok: false, step: '下一期再从财政还一笔', reason: 'installment' };
    },
  },
  {
    id: 'household.cost-share-care-succession',
    domain: '家庭',
    title: '开局家庭登记在册（伴侣、亲属）→ 给家里人垫钱 → 和伴侣签分摊开销约定',
    role: '开局夫妻',
    run: async (h) => {
      const hh = h.runtime.state.households;
      const couple = Object.values(hh?.partnerships ?? {}).sort((a, b) =>
        a.id.localeCompare(b.id, 'en'),
      )[0];
      const kinCount = Object.keys(hh?.kin ?? {}).length;
      h.record(
        '开局家庭登记',
        couple !== undefined && kinCount > 0,
        `伴侣 ${Object.keys(hh?.partnerships ?? {}).length} 对，亲属 ${kinCount} 组`,
      );
      if (couple === undefined || kinCount === 0)
        return { ok: false, step: '开局家庭登记', reason: 'households-unregistered' };
      const [a, b] = couple.memberIds;
      const home = h.agent(a).residenceLocationId;
      if (home === undefined || home === null)
        return { ok: false, step: '回家', reason: 'no-home' };
      await h.goAndArrive(a, home);
      const moneyBefore = h.moneySupply();
      const aBefore = h.agent(a).balance;
      const bBefore = h.agent(b).balance;
      const care = await h.pickAndDo(a, {
        step: '给家里人垫钱',
        more: true,
        match: new RegExp(`^给家里人 .*（${b}）垫钱`, 'u'),
        amount: '20 元',
      });
      if (!care.ok) return { ok: false, step: '给家里人垫钱', reason: 'care-failed' };
      const moved = aBefore - h.agent(a).balance;
      const got = h.agent(b).balance - bBefore;
      const conserved = moved === 2_000 && got === 2_000 && h.moneySupply() === moneyBefore;
      h.record('核对垫钱入账与守恒', conserved, `付 ${moved / 100}元 / 收 ${got / 100}元`);
      if (!conserved) return { ok: false, step: '核对垫钱入账与守恒', reason: 'care-mismatch' };
      const menu = await h.look(a, { more: true });
      const item = menu.items.find((m) => /^和伴侣 .*对半分摊/u.test(m.label));
      if (item === undefined)
        return { ok: false, step: '提议分摊开销', reason: 'no-cost-share-item' };
      const proposed = await h.g2(a, 'do', {
        handle: item.handle,
        amount: '300 元',
        when: '2 天后',
      });
      const ref = (proposed.parsed?.data as { proposed?: string } | undefined)?.proposed;
      h.record(
        '提议分摊开销',
        proposed.ok && ref !== undefined,
        ref === undefined ? `${proposed.error}` : `约定 ${ref}`,
      );
      if (!proposed.ok || ref === undefined)
        return { ok: false, step: '提议分摊开销', reason: `${proposed.error}` };
      const sign = await h.pickAndDo(b, {
        step: '伴侣答应分摊约定',
        more: true,
        match: new RegExp(`^答应 ${ref}（`, 'u'),
      });
      if (!sign.ok) return { ok: false, step: '伴侣答应分摊约定', reason: 'accept-failed' };
      const agreement = h.runtime.state.agreements?.agreements[ref];
      const periodic = agreement?.legs.find((leg) => leg.kind === 'pay-every');
      const active =
        agreement?.status === 'accepted' &&
        periodic?.kind === 'pay-every' &&
        periodic.from === a &&
        periodic.to === b &&
        periodic.amountCents === 30_000 &&
        periodic.everyMs === 7 * 86_400_000;
      h.record(
        '分摊约定生效为普通约定里的周期付款腿',
        active,
        `active=${String(active)} legs=${JSON.stringify(agreement?.legs)}`,
      );
      if (!active) return { ok: false, step: '分摊约定生效', reason: 'not-active' };
      const bank = await h.look(a, { app: '银行', more: true });
      const listed = bank.items.find((entry) => entry.label.startsWith(`周期付款（约定 ${ref}）`));
      const factsOk =
        listed !== undefined &&
        listed.label.includes('付给') &&
        listed.label.includes('300 元') &&
        listed.label.includes('下次') &&
        listed.label.includes('还剩');
      h.record('银行菜单列出周期付款事实', factsOk, listed?.label ?? '未列出');
      if (!factsOk) return { ok: false, step: '银行菜单列出周期付款事实', reason: 'not-listed' };
      const first = h.runtime.state.agreements?.obligations[`${ref}.1.1`];
      if (first === undefined)
        return { ok: false, step: '查找第一期分摊义务', reason: 'no-obligation' };
      h.advanceTo(first.dueAt - 1_000);
      const aBeforeDue = h.agent(a).balance;
      const bBeforeDue = h.agent(b).balance;
      const moneyBeforeDue = h.moneySupply();
      h.advanceTo(first.dueAt + 60_000);
      const paidDue = aBeforeDue - h.agent(a).balance;
      const gotDue = h.agent(b).balance - bBeforeDue;
      const settled = h.runtime.journal.commits.some((commit) =>
        (commit.worldEvents ?? []).some(
          (event) =>
            event.type === 'ResidentAgreementSettled' &&
            event.payload.ref === first.id &&
            event.payload.transfers.some((t) => t.from === a && t.to === b && t.amount === 30_000),
        ),
      );
      const fulfilled = h.runtime.state.agreements?.obligations[first.id]?.status === 'fulfilled';
      const conservedDue =
        paidDue === 30_000 && gotDue === 30_000 && h.moneySupply() === moneyBeforeDue;
      h.record(
        '到期自动从一方付给伴侣、货币守恒',
        settled && fulfilled && conservedDue,
        `已付=${String(settled)} 付 ${paidDue / 100}元 / 收 ${gotDue / 100}元 / 状态=${h.runtime.state.agreements?.obligations[first.id]?.status} / 守恒=${String(h.moneySupply() === moneyBeforeDue)}`,
      );
      if (!settled || !fulfilled || !conservedDue)
        return { ok: false, step: '到期自动付分摊款', reason: 'payment-missing' };
      // Next week's share cannot be paid: it defaults as an ordinary obligation and the other
      // partner files a case from 政务.
      const secondDue = first.dueAt + 7 * 86_400_000;
      const secondId = `${ref}.1.2`;
      const sink = h
        .adultAgents()
        .filter(
          (adult) =>
            adult.agentId !== a &&
            adult.agentId !== b &&
            h.runtime.state.residents[adult.agentId] !== undefined,
        )
        .sort((x, y) => x.agentId.localeCompare(y.agentId, 'en'))[0]!;
      const drainPayer = async (note: string) => {
        const left = h.agent(a).balance;
        if (left <= 0) return true;
        const gave = await h.g2(a, 'give', {
          to: sink.agentId,
          amount: `${left / 100} 元`,
          note,
        });
        return gave.ok;
      };
      h.advanceTo(secondDue - 1_000);
      if (!(await drainPayer('到期前先把现金放朋友那里')))
        return { ok: false, step: '付款方转走现金', reason: 'drain-failed' };
      h.advanceTo(secondDue + 60_000);
      const second = h.runtime.state.agreements?.obligations[secondId];
      if (second === undefined)
        return { ok: false, step: '生成第二期分摊义务', reason: 'no-second-obligation' };
      if (second.status !== 'open')
        return { ok: false, step: '第二期分摊义务应未付', reason: `unexpected-${second.status}` };
      if (!(await drainPayer('宽限期里攒到的也先放朋友那里')))
        return { ok: false, step: '付款方转走现金', reason: 'drain-failed' };
      h.advanceTo(second.graceUntil - 60_000);
      if (!(await drainPayer('宽限期结束前再放朋友那里')))
        return { ok: false, step: '付款方转走现金', reason: 'drain-failed' };
      h.advanceTo(second.graceUntil + 60_000);
      const defaulted = h.runtime.state.agreements?.obligations[secondId]?.status === 'defaulted';
      h.record(
        '第二期分摊付不出过宽限记违约',
        defaulted,
        `义务 ${secondId} 状态 ${h.runtime.state.agreements?.obligations[secondId]?.status}`,
      );
      if (!defaulted)
        return { ok: false, step: '第二期分摊付不出过宽限记违约', reason: 'not-defaulted' };
      const incumbent =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['judge']?.holder
          ?.residentId;
      if (incumbent === undefined) {
        const judge = h
          .adultAgents()
          .filter(
            (adult) =>
              ![a, b, sink.agentId].includes(adult.agentId) &&
              h.runtime.state.residents[adult.agentId] !== undefined,
          )
          .sort((x, y) => x.agentId.localeCompare(y.agentId, 'en'))[0];
        if (judge === undefined || !h.runtime.appointByCounty('judge', judge.agentId).ok)
          return { ok: false, step: '县里任命法官', reason: 'judge-appoint' };
      }
      const filed = await h.pickAndDo(b, {
        step: '伴侣从政务菜单起诉欠分摊款',
        app: '政务',
        more: true,
        match: new RegExp(`^起诉 .*${secondId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`, 'u'),
        text: '第二期分摊款到期没付，请判付清',
      });
      const caseId = (filed.outcome?.parsed?.data as { case?: string } | undefined)?.case;
      const filedCase =
        caseId === undefined ? undefined : h.runtime.state.agreements?.cases[caseId];
      const filedOk =
        filed.ok && filedCase?.subject.kind === 'obligation' && filedCase.subject.id === secondId;
      h.record(
        '分摊违约可起诉并立案',
        filedOk,
        filedOk ? `案件 ${caseId}` : `${filed.outcome?.error ?? 'no-case'}`,
      );
      return filedOk
        ? { ok: true }
        : { ok: false, step: '分摊违约起诉立案', reason: 'file-failed' };
    },
  },

  // ── 7. 政务 ─────────────────────────────────────────────────────────────────────────────────
  {
    id: 'governance.acting-mayor-pays-no-ballots-in-an-ordinary-term',
    domain: '政务',
    title:
      '开局空缺由县里临时指定镇长和法官 → 任期中间普通居民的政务菜单里没有参选、投票，简报里没有政务 → 镇长直接从镇财政付一笔钱，当场入账、货币守恒',
    role: '镇民 + 县里临时指定的镇长',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const seatsOf = () => h.runtime.state.world.publicGovernance?.authority.offices?.seats ?? {};
      const mayor = seatsOf()['mayor']?.holder?.residentId;
      const judge = seatsOf()['judge']?.holder?.residentId;
      h.record(
        '镇长和法官由县里任命就位',
        mayor !== undefined && judge !== undefined,
        `${mayor} / ${judge}`,
      );
      if (mayor === undefined || judge === undefined)
        return { ok: false, step: '县里任命就位', reason: 'not-appointed' };

      const ids = h.adultIds();
      const citizen = ids.find((id) => id !== mayor && id !== judge)!;
      const govMenu = await h.look(citizen, { app: '政务', more: true });
      const ballot = govMenu.items.filter((i) =>
        /^(报名当|投票选|发起提案|对提案|全镇各户表决|联名支持|退出.*竞选)/u.test(i.label),
      );
      h.record(
        '任期中间政务菜单没有参选、投票',
        ballot.length === 0,
        ballot.map((i) => i.label).join('；') || '无',
      );
      if (ballot.length > 0)
        return {
          ok: false,
          step: '任期中间政务菜单没有参选、投票',
          reason: 'ballot-lines-offered',
        };
      const petition = govMenu.items.some((i) => /^向镇政府镇长/u.test(i.label));
      h.record('居民有信访入口', petition, petition ? '有' : '没有');
      if (!petition) return { ok: false, step: '信访入口', reason: 'no-petition-line' };

      const recipient = h.findUnemployed(0);
      const mayorMenu = await h.look(mayor, { app: '政务', more: true });
      const item = mayorMenu.items.find((i) => /^以镇长的身份从镇财政付一笔钱/u.test(i.label));
      if (item === undefined) return { ok: false, step: '镇长付款入口', reason: 'no-pay-item' };
      const moneyBefore = h.moneySupply();
      const treasuryBefore = h.runtime.state.world.treasury ?? 0;
      const cashBefore = h.agent(recipient).balance;
      const paid = await h.g2(mayor, 'do', {
        handle: item.handle,
        app: '政务',
        amount: '50 元',
        to: recipient,
      });
      h.record('镇长直接拨款', paid.ok, paid.ok ? '已付' : `${paid.error}`);
      if (!paid.ok) return { ok: false, step: '镇长直接拨款', reason: `${paid.error}` };
      const got = h.agent(recipient).balance - cashBefore;
      const out = treasuryBefore - (h.runtime.state.world.treasury ?? 0);
      const ok = got === 5_000 && out === 5_000 && h.moneySupply() === moneyBefore;
      h.record('核对镇长拨款入账与守恒', ok, `财政付 ${out / 100}元 / 收款人得 ${got / 100}元`);
      return ok
        ? { ok: true }
        : { ok: false, step: '核对镇长拨款入账与守恒', reason: 'pay-mismatch' };
    },
  },

  // ── 8. 纠纷 ─────────────────────────────────────────────────────────────────────────────────
  {
    id: 'disputes.arbitrated-case-ruling',
    domain: '纠纷',
    title: '约定仲裁人的协议违约 → 起诉 → 答辩 → 仲裁人裁决执行',
    role: '债权人 + 债务人 + 仲裁人',
    run: async (h) => {
      const sorted = h
        .adultAgents()
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'));
      const creditor = sorted[0]!.agentId;
      const arbitrator = sorted[1]!.agentId;
      const debtor = sorted.at(-1)!.agentId;
      const impossibleRepayYuan = Math.ceil((h.agent(debtor).balance + 100_000) / 100);

      const prop = await h.g2(creditor, 'propose', {
        to: debtor,
        text: '借款并约定仲裁人',
        template: 'loan',
        values: { amount: '100 元', repay: `${impossibleRepayYuan} 元`, due: '2 小时后' },
        arbitrator,
      });
      const ref = (prop.parsed?.data as { proposed?: string } | undefined)?.proposed;
      if (!prop.ok || ref === undefined)
        return { ok: false, step: '提出含仲裁人的借款协议', reason: `${prop.error}` };
      const acc = await h.g2(debtor, 'respond', { ref, answer: 'accept' });
      if (!acc.ok) return { ok: false, step: '接受协议', reason: `${acc.error}` };

      const graceUntil = h.runtime.state.agreements?.obligations[`${ref}.2`]?.graceUntil;
      if (graceUntil === undefined)
        return { ok: false, step: '查找义务宽限截止时刻', reason: 'missing-obligation' };
      h.advanceTo(graceUntil);
      const file = await h.g2(creditor, 'appeal', {
        action: 'file',
        ref: `${ref}.2`,
        text: '到期未还，请求裁决退还 50 元',
      });
      const caseId = (file.parsed?.data as { case?: string } | undefined)?.case;
      h.record(
        '提起仲裁起诉',
        file.ok && caseId !== undefined,
        caseId ? `案件 ${caseId}` : `${file.error}`,
      );
      if (!file.ok || caseId === undefined)
        return { ok: false, step: '提起仲裁起诉', reason: `${file.error}` };

      const ans = await h.g2(debtor, 'appeal', {
        action: 'answer',
        ref: caseId,
        text: '手头紧，同意先赔 50 元',
      });
      h.record('被告答辩', ans.ok, ans.ok ? '已答辩' : `${ans.error}`);
      if (!ans.ok) return { ok: false, step: '被告答辩', reason: `${ans.error}` };

      const creditorBefore = h.agent(creditor).balance;
      const rule = await h.g2(arbitrator, 'appeal', {
        action: 'rule',
        ref: caseId,
        text: '裁定债务人先支付 50 元',
        remedies: [{ kind: 'transfer', from: debtor, to: creditor, amount: '50 元' }],
      });
      h.record('仲裁人裁决执行', rule.ok, rule.ok ? '已裁决并划转 50 元' : `${rule.error}`);
      if (!rule.ok) return { ok: false, step: '仲裁人裁决执行', reason: `${rule.error}` };

      const moved = h.agent(creditor).balance - creditorBefore;
      const ok = moved === 5_000;
      h.record('核对裁决赔款到账', ok, `债权人收到 ${moved / 100}元`);
      return ok
        ? { ok: true }
        : { ok: false, step: '核对裁决赔款到账', reason: 'ruling-transfer-mismatch' };
    },
  },
  {
    id: 'disputes.opening-debt-court-appeal',
    domain: '纠纷',
    title:
      '开局欠款起诉（法官位子空着时立案等待）→ 县里任命法官 → 法官裁决划款；开局旧账（方桌尾款）按 against/cite 起诉',
    role: '开局欠款债权人 + 债务人 + 县里任命的法官 + 旧账双方',
    run: async (h) => {
      const openingObs = Object.values(h.runtime.state.agreements?.obligations ?? {}).sort(
        (a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id, 'en'),
      );
      const target = openingObs[0];
      if (target === undefined)
        return { ok: false, step: '查找开局欠款', reason: 'no-opening-obligation' };
      const file = await h.g2(target.creditorId, 'appeal', {
        action: 'file',
        ref: target.id,
        text: '请求镇上法官审理这笔开局欠款',
      });
      const caseId = (file.parsed?.data as { case?: string } | undefined)?.case;
      h.record(
        '就开局欠款向镇上起诉（法官位子空着）',
        file.ok && caseId !== undefined,
        file.ok ? `立案 ${caseId}，等法官` : `被拒: ${file.error ?? file.raw}`,
      );
      if (!file.ok || caseId === undefined)
        return {
          ok: false,
          step: '就开局欠款向镇上起诉（法官位子空着）',
          reason: file.error ?? 'appeal-refused',
        };

      const dispute = h.runtime.manifest.townDefinition?.gen2?.circumstances?.disputes?.[0];
      if (dispute === undefined) return { ok: false, step: '查找开局旧账', reason: 'no-dispute' };
      const [sideA, sideB] = dispute.accounts.map((a) => a.residentId);
      const wrong = await h.g2(sideA!, 'appeal', {
        action: 'file',
        against: sideB,
        cite: dispute.id,
        text: '方桌尾款一直没给，请法官判',
      });
      h.record('旧账按 against/cite 起诉', wrong.ok, wrong.ok ? '已立案' : `${wrong.error}`);
      if (!wrong.ok)
        return { ok: false, step: '旧账按 against/cite 起诉', reason: `${wrong.error}` };

      // The county appoints the judge (no candidacy, no ballot); a party cannot hear their own case.
      const parties = new Set([target.creditorId, target.debtorId, sideA!, sideB!]);
      h.advanceTo(h.runtime.state.world.clock.now + 60_000);
      const appointed =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['judge']?.holder
          ?.residentId;
      let judge = appointed;
      if (judge === undefined || parties.has(judge)) {
        judge = h.adultIds().find((id) => !parties.has(id) && h.agent(id).lifeStage !== 'child');
        if (judge === undefined) return { ok: false, step: '找法官人选', reason: 'no-candidate' };
        const moved = h.runtime.appointByCounty('judge', judge);
        if (!moved.ok) return { ok: false, step: '县里任命法官', reason: `${moved.error}` };
      }
      const seated =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['judge']?.holder
          ?.residentId;
      h.record('县里任命法官就任', seated === judge, `法官=${seated ?? '空'}`);
      if (seated !== judge) return { ok: false, step: '县里任命法官就任', reason: 'not-seated' };

      const moneyBefore = h.moneySupply();
      const creditorBefore = h.agent(target.creditorId).balance;
      const rule = await h.g2(judge, 'appeal', {
        action: 'rule',
        ref: caseId,
        text: '裁定债务人先付 10 元',
        remedies: [
          { kind: 'transfer', from: target.debtorId, to: target.creditorId, amount: '10 元' },
        ],
      });
      h.record('当选法官裁决', rule.ok, rule.ok ? '已裁决' : `${rule.error}`);
      if (!rule.ok) return { ok: false, step: '当选法官裁决', reason: `${rule.error}` };
      const moved = h.agent(target.creditorId).balance - creditorBefore;
      const ok = moved === 1_000 && h.moneySupply() === moneyBefore;
      h.record('核对裁决划款与守恒', ok, `债权人收 ${moved / 100}元`);
      return ok
        ? { ok: true }
        : { ok: false, step: '核对裁决划款与守恒', reason: 'ruling-mismatch' };
    },
  },

  {
    id: 'disputes.owed-money-file-rule-collect',
    domain: '纠纷',
    title:
      '被欠钱：欠条到期扣不到、过宽限期记违约 → 债权人简报和政务 App 都看到可起诉 → 从政务菜单起诉立案 → 法官简报和政务 App 看到可以判了 → 法官用 appeal 判还款并解除原义务 → 执行到账、钱守恒',
    role: '债权人 + 债务人 + 帮债务人周转的朋友 + 法官',
    run: async (h) => {
      const incumbent =
        h.runtime.state.world.publicGovernance?.authority.offices?.seats['judge']?.holder
          ?.residentId;
      const adults = h
        .adultAgents()
        .filter((a) => a.agentId !== incumbent)
        .sort((a, b) => b.balance - a.balance || a.agentId.localeCompare(b.agentId, 'en'));
      if (adults.length < 4)
        return { ok: false, step: '找债权人和债务人', reason: 'not-enough-adults' };
      const creditor: string = adults[0]!.agentId;
      const benefactor: string = adults[1]!.agentId;
      const debtor: string =
        adults.slice(2).find((a) => a.job === null)?.agentId ?? adults[2]!.agentId;
      const judge: string =
        incumbent === undefined
          ? adults.find((a) => ![creditor, benefactor, debtor].includes(a.agentId))!.agentId
          : String(incumbent);
      if ([creditor, benefactor, debtor].includes(judge))
        return { ok: false, step: '找法官人选', reason: 'no-judge-candidate' };
      if (incumbent === undefined) {
        const appointed = h.runtime.appointByCounty('judge', judge);
        h.record('县里任命法官就任', appointed.ok, appointed.ok ? judge : `${appointed.error}`);
        if (!appointed.ok)
          return { ok: false, step: '县里任命法官就任', reason: `${appointed.error}` };
      }

      // The debtor acknowledges a 5000 元 debt, due in two hours.
      const prop = await h.g2(debtor, 'propose', {
        to: creditor,
        text: '我欠你 5000 元，两小时后还清',
        template: 'iou',
        values: { amount: '5000 元', due: '2 小时后' },
      });
      const ref = (prop.parsed?.data as { proposed?: string } | undefined)?.proposed;
      h.record('提出欠条约定', prop.ok && ref !== undefined, ref ?? `${prop.error}`);
      if (!prop.ok || ref === undefined)
        return { ok: false, step: '提出欠条约定', reason: `${prop.error}` };
      const acc = await h.g2(creditor, 'respond', { ref, answer: 'accept' });
      const obligationId = `${ref}.1`;
      const owed =
        h.runtime.state.agreements?.obligations[obligationId] ??
        Object.values(h.runtime.state.agreements?.obligations ?? {}).find(
          (o) => o.source.kind === 'agreement' && o.source.id === ref,
        );
      h.record(
        '对方答应，欠款义务成立',
        acc.ok && owed !== undefined && owed.content.kind === 'money',
        owed?.id ?? `${acc.error}`,
      );
      if (!acc.ok || owed === undefined || owed.content.kind !== 'money')
        return {
          ok: false,
          step: '对方答应，欠款义务成立',
          reason: `${acc.error ?? 'no-obligation'}`,
        };
      // The debtor sends every yuan away, so the due settlement cannot collect and it defaults.
      const all = h.agent(debtor).balance;
      if (all > 0) {
        const gave = await h.g2(debtor, 'give', {
          to: benefactor,
          amount: `${all / 100} 元`,
          note: '先把现金放你这里',
        });
        h.record('债务人把钱转给朋友', gave.ok, gave.ok ? `转走 ${all / 100} 元` : `${gave.error}`);
        if (!gave.ok) return { ok: false, step: '债务人把钱转给朋友', reason: `${gave.error}` };
      }
      // In the last minute before the grace ends, send any money that arrived meanwhile away too,
      // so the grace boundary cannot collect and the obligation defaults.
      h.advanceTo(owed.graceUntil - 60_000);
      const left = h.agent(debtor).balance;
      if (left > 0) {
        const again = await h.g2(debtor, 'give', {
          to: benefactor,
          amount: `${left / 100} 元`,
          note: '宽限期内攒到的也先放你这里',
        });
        if (!again.ok) return { ok: false, step: '债务人把钱转给朋友', reason: `${again.error}` };
      }
      h.advanceTo(owed.graceUntil + 60_000);
      const defaulted =
        h.runtime.state.agreements?.obligations[obligationId]?.status === 'defaulted';
      h.record(
        '到期扣不到、过宽限期记违约',
        defaulted,
        `义务 ${obligationId} 状态 ${h.runtime.state.agreements?.obligations[obligationId]?.status}`,
      );
      if (!defaulted)
        return { ok: false, step: '到期扣不到、过宽限期记违约', reason: 'not-defaulted' };

      // The creditor's brief and the 政务 menu both state they can sue.
      const creditorBrief = h.runtime.context(creditor) as {
        readonly pendingRequests?: { readonly lines?: readonly string[] };
      };
      const briefLine =
        creditorBrief.pendingRequests?.lines?.find(
          (line) => line.includes(obligationId) && line.includes('可起诉'),
        ) ?? '';
      const sawSue = briefLine.includes('appeal') && briefLine.includes('"action":"file"');
      h.record(
        '债权人简报看到可起诉和 appeal 写法',
        sawSue,
        briefLine === '' ? '无这一行' : briefLine,
      );
      if (!sawSue)
        return { ok: false, step: '债权人简报看到可起诉和 appeal 写法', reason: 'not-visible' };
      const creditorGov = await h.look(creditor, { app: '政务', more: true });
      const sueItem = creditorGov.items.find(
        (item) => item.label.startsWith('起诉 ') && item.label.includes(obligationId),
      );
      h.record(
        '债权人政务 App 菜单看到起诉项',
        sueItem !== undefined,
        sueItem === undefined
          ? creditorGov.lines.slice(0, 4).join(' | ')
          : `[${sueItem.handle}] ${sueItem.label}`,
      );
      if (sueItem === undefined)
        return { ok: false, step: '债权人政务 App 菜单看到起诉项', reason: 'no-menu-item' };

      const filed = await h.pickAndDo(creditor, {
        step: '债权人从政务菜单起诉立案',
        app: '政务',
        more: true,
        match: /^起诉 .*欠你/u,
        text: '你欠我 5000 元，到期不还，请法官判还并解除原欠条',
      });
      const caseId = (filed.outcome?.parsed?.data as { case?: string } | undefined)?.case;
      const filedCase =
        caseId === undefined ? undefined : h.runtime.state.agreements?.cases[caseId];
      const filedOk =
        filed.ok &&
        caseId !== undefined &&
        filedCase !== undefined &&
        filedCase.filerId === creditor &&
        filedCase.respondentId === debtor &&
        filedCase.subject.kind === 'obligation' &&
        filedCase.subject.id === obligationId &&
        filedCase.status === 'open';
      h.record(
        '债权人从政务菜单起诉立案',
        filedOk,
        filedOk ? `案件 ${caseId}` : `${filed.outcome?.error ?? 'no-case'}`,
      );
      if (!filedOk || caseId === undefined)
        return { ok: false, step: '债权人从政务菜单起诉立案', reason: 'file-failed' };

      // The judge's brief and 政务 menu show the case is ready to rule, with the appeal call.
      const judgeBrief = h.runtime.context(judge) as {
        readonly pendingRequests?: { readonly lines?: readonly string[] };
      };
      const judgeLine =
        judgeBrief.pendingRequests?.lines?.find(
          (line) => line.includes(caseId) && line.includes('可以判了') && line.includes('请你裁决'),
        ) ?? '';
      const sawCanRule = judgeLine.includes('appeal') && judgeLine.includes('"action":"rule"');
      h.record(
        '法官简报看到可以判了和 appeal 写法',
        sawCanRule,
        judgeLine === '' ? '无这一行' : judgeLine,
      );
      if (!sawCanRule)
        return { ok: false, step: '法官简报看到可以判了和 appeal 写法', reason: 'not-visible' };
      const judgeGov = await h.look(judge, { app: '政务', more: true });
      const ruleItem = judgeGov.items.find(
        (item) =>
          item.label.includes(`案件 ${caseId}`) &&
          item.label.includes('可以判了') &&
          item.label.includes('"action":"rule"'),
      );
      h.record(
        '法官政务 App 菜单看到待裁案件',
        ruleItem !== undefined,
        ruleItem === undefined
          ? judgeGov.lines.slice(0, 4).join(' | ')
          : `[${ruleItem.handle}] ${ruleItem.label}`,
      );
      if (ruleItem === undefined)
        return { ok: false, step: '法官政务 App 菜单看到待裁案件', reason: 'no-menu-item' };

      // The debtor borrows enough from a friend before the ruling so the ordered payment executes.
      const loanBack = await h.g2(benefactor, 'give', {
        to: debtor,
        amount: '6000 元',
        note: '先借你周转',
      });
      if (!loanBack.ok)
        return { ok: false, step: '朋友借钱给债务人周转', reason: `${loanBack.error}` };
      const moneyBefore = h.moneySupply();
      const creditorBefore = h.agent(creditor).balance;
      const debtorBefore = h.agent(debtor).balance;
      const rule = await h.g2(judge, 'appeal', {
        action: 'rule',
        ref: caseId,
        text: '欠款属实：判返还 5000 元，并解除原欠条义务',
        remedies: [
          { kind: 'transfer', from: debtor, to: creditor, amount: '5000 元' },
          { kind: 'discharge', obligation: obligationId },
        ],
      });
      const ruled = h.runtime.state.agreements?.cases[caseId];
      const obligationAfter = h.runtime.state.agreements?.obligations[obligationId];
      const movedCreditor = h.agent(creditor).balance - creditorBefore;
      const movedDebtor = debtorBefore - h.agent(debtor).balance;
      const executed =
        rule.ok &&
        ruled?.status === 'ruled' &&
        obligationAfter?.status === 'discharged' &&
        movedCreditor === 500_000 &&
        movedDebtor === 500_000 &&
        h.moneySupply() === moneyBefore;
      h.record(
        '法官裁决执行：5000 元到账、原义务解除、钱守恒',
        executed,
        rule.ok
          ? `案件 ${caseId} 已裁决；债权人 +${movedCreditor / 100} 元，债务人 -${movedDebtor / 100} 元；义务 ${obligationAfter?.status ?? '缺失'}；货币总量不变=${h.moneySupply() === moneyBefore}`
          : `裁决失败：${rule.error ?? rule.raw}`,
      );
      return executed
        ? { ok: true }
        : { ok: false, step: '法官裁决执行：5000 元到账、原义务解除、钱守恒', reason: 'execution' };
    },
  },

  // ── 9. 外部 ─────────────────────────────────────────────────────────────────────────────────
  {
    id: 'external.personal-import-and-export',
    domain: '外部',
    title: '个人通过「外地」App 进口与出口商品',
    role: '普通居民',
    run: async (h) => {
      const trader = h.findUnemployed(50_000);
      const cashBefore = h.agent(trader).balance;
      const qtyBefore = h.agent(trader).inventory['日用品'] ?? 0;

      const imp = await h.pickAndDo(trader, {
        step: '外地 App 买 2 份日用品',
        app: '外地',
        more: true,
        match: /从外地买 日用品/u,
        quantity: '2',
      });
      if (!imp.ok) return { ok: false, step: '外地 App 买 2 份日用品', reason: 'import-failed' };

      const exp = await h.pickAndDo(trader, {
        step: '外地 App 卖 1 份日用品',
        app: '外地',
        more: true,
        match: /卖给外地 日用品/u,
        quantity: '1',
      });
      if (!exp.ok) return { ok: false, step: '外地 App 卖 1 份日用品', reason: 'export-failed' };

      const qtyDelta = (h.agent(trader).inventory['日用品'] ?? 0) - qtyBefore;
      const cashSpent = cashBefore - h.agent(trader).balance;
      const ok = qtyDelta === 1 && cashSpent > 0;
      h.record(
        '核对个人进出口余额与库存',
        ok,
        `日用品净增 ${qtyDelta} / 现金净支出 ${cashSpent / 100}元`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '核对个人进出口余额与库存', reason: 'trade-mismatch' };
    },
  },
  {
    id: 'external.migrant-hire-and-rent',
    domain: '外部',
    title:
      '外来务工者到镇 → 居民在「职场」请他干活（对方在自己的会话里答应，约定带按天周期付款腿）→ 到期工钱自动进他的钱包；在家把屋子租给他',
    role: '雇主 / 房东 + 外来务工者（轻量会话）',
    run: async (h) => {
      const cohort = h.runtime.townDefinition.w3?.migrantLabor;
      if (cohort === undefined) return { ok: false, step: '外来务工条款', reason: 'no-cohort' };
      const visitor = `${cohort.cohortId}-0001`;
      const came = h.runtime.migrantInvoke(visitor, {
        requestId: 'loop-migrant-come',
        operation: 'migrant.consider',
        payload: JSON.stringify({ decision: 'come' }),
      });
      h.record('外来务工者决定来镇上', came.ok, came.ok ? visitor : `${came.error}`);
      if (!came.ok) return { ok: false, step: '外来务工者决定来镇上', reason: `${came.error}` };
      const employer = h.findUnemployed(50_000);
      const hire = await h.pickAndDo(employer, {
        step: '职场请外来务工者干活',
        app: '职场',
        more: true,
        match: /^请外来务工的 /u,
        amount: '80 元',
      });
      if (!hire.ok) return { ok: false, step: '职场请外来务工者干活', reason: 'hire-offer-failed' };
      const brief = h.runtime.migrantInvoke(visitor, {
        requestId: 'loop-migrant-brief',
        operation: 'migrant.brief',
      });
      const offer = (
        brief.data as { offers?: { accept: { operation: string; payload: unknown } }[] } | undefined
      )?.offers?.find((o) => o.accept.operation === 'migrant.hire');
      h.record('外来务工者的简报里看到招工', offer !== undefined, offer ? '看到了' : '没有');
      if (offer === undefined)
        return { ok: false, step: '外来务工者的简报里看到招工', reason: 'no-offer-in-brief' };
      const accept = h.runtime.migrantInvoke(visitor, {
        requestId: 'loop-migrant-accept',
        operation: 'migrant.hire',
        payload: JSON.stringify({ visitorId: visitor, employerId: employer, wagePerDay: 80 }),
      });
      h.record('外来务工者答应', accept.ok, accept.ok ? '成约' : `${accept.error}`);
      if (!accept.ok) return { ok: false, step: '外来务工者答应', reason: `${accept.error}` };
      const city = () => readW3CityProjection(h.runtime.state.world);
      const wageAgreement = Object.values(h.runtime.state.agreements?.agreements ?? {}).find(
        (a) =>
          a.status === 'accepted' &&
          a.counterpartyId === visitor &&
          a.legs.some((leg) => leg.kind === 'pay-every' && leg.from === employer),
      );
      const payLeg = wageAgreement?.legs.find((leg) => leg.kind === 'pay-every');
      const firstWage =
        wageAgreement === undefined
          ? undefined
          : h.runtime.state.agreements?.obligations[
              `${wageAgreement.id}.${wageAgreement.legs.indexOf(payLeg!) + 1}.1`
            ];
      const wageTerms =
        wageAgreement !== undefined &&
        payLeg?.kind === 'pay-every' &&
        payLeg.amountCents === 8_000 &&
        payLeg.everyMs === 86_400_000 &&
        firstWage !== undefined;
      h.record(
        '雇佣约定带按天周期付款腿并生成第一期欠薪义务',
        wageTerms,
        `约定=${wageAgreement?.id ?? '无'} 义务=${firstWage?.id ?? '无'} 金额=${firstWage?.content.kind === 'money' ? firstWage.content.amountCents : '?'}`,
      );
      if (!wageTerms || firstWage === undefined)
        return { ok: false, step: '雇佣约定按天付工钱', reason: 'no-periodic-wage-leg' };
      const bank = await h.look(employer, { app: '银行', more: true });
      const line = bank.items.find((entry) =>
        entry.label.startsWith(`周期付款（约定 ${wageAgreement.id}）`),
      );
      const factsOk =
        line !== undefined &&
        line.label.includes(visitor) &&
        line.label.includes('80 元') &&
        line.label.includes('下次') &&
        line.label.includes('还剩');
      h.record('雇主银行菜单列出按天工钱周期', factsOk, line?.label ?? '未列出');
      if (!factsOk) return { ok: false, step: '银行菜单列出周期工钱', reason: 'not-listed' };
      const walletBefore = city()?.migrants?.[visitor]?.walletBalance ?? 0;
      const cashBefore = h.agent(employer).balance;
      h.advanceTo(firstWage.dueAt + 60_000);
      const paid = cashBefore - h.agent(employer).balance;
      const got = (city()?.migrants?.[visitor]?.walletBalance ?? 0) - walletBefore;
      const fulfilled = h.runtime.state.agreements?.obligations[firstWage.id]?.status;
      const ok = paid === 8_000 && got === 8_000 && fulfilled === 'fulfilled';
      h.record(
        '到期工钱自动从雇主账户进外来务工者钱包',
        ok,
        `雇主付 ${paid / 100}元 / 钱包收 ${got / 100}元 / 义务=${String(fulfilled)}`,
      );
      if (!ok) return { ok: false, step: '到期工钱自动进外来务工者钱包', reason: 'wage-mismatch' };
      const home = h.agent(employer).residenceLocationId;
      if (home === undefined || home === null)
        return { ok: false, step: '回家', reason: 'no-home' };
      await h.goAndArrive(employer, home);
      const rent = await h.pickAndDo(employer, {
        step: '在家把屋子租给外来务工者',
        more: true,
        match: /^把你家（这里）的一间屋租给外来务工的 /u,
        amount: '200 元',
      });
      if (!rent.ok)
        return { ok: false, step: '在家把屋子租给外来务工者', reason: 'rent-offer-failed' };
      const landlordBefore = h.agent(employer).balance;
      const walletBeforeRent = city()?.migrants?.[visitor]?.walletBalance ?? 0;
      const moveIn = h.runtime.migrantInvoke(visitor, {
        requestId: 'loop-migrant-rent',
        operation: 'migrant.rent',
        payload: JSON.stringify({
          visitorId: visitor,
          landlordId: employer,
          placeId: home,
          monthlyRent: 200,
          floorAreaM2: 12,
        }),
      });
      const rentPaid = walletBeforeRent - (city()?.migrants?.[visitor]?.walletBalance ?? 0);
      const rentGot = h.agent(employer).balance - landlordBefore;
      const housed = moveIn.ok && rentPaid === 20_000 && rentGot === 20_000;
      h.record(
        '外来务工者答应租屋，房租从钱包进房东账户',
        housed,
        moveIn.ok ? `钱包付 ${rentPaid / 100}元 / 房东收 ${rentGot / 100}元` : `${moveIn.error}`,
      );
      if (!housed)
        return { ok: false, step: '外来务工者答应租屋', reason: moveIn.error ?? 'rent-mismatch' };
      // A later day's wage cannot be paid: it becomes a defaulted ordinary obligation on the
      // worker's court docket (the lightweight migrant session has no resident filing shell yet).
      const secondDue = firstWage.dueAt + 86_400_000;
      const secondWageId = `${wageAgreement.id}.${wageAgreement.legs.indexOf(payLeg) + 1}.2`;
      const sink = h
        .adultAgents()
        .filter(
          (adult) =>
            adult.agentId !== employer &&
            adult.agentId !== visitor &&
            h.runtime.state.residents[adult.agentId] !== undefined,
        )
        .sort((x, y) => x.agentId.localeCompare(y.agentId, 'en'))[0]!;
      const drainEmployer = async (note: string) => {
        const left = h.agent(employer).balance;
        if (left <= 0) return true;
        const gave = await h.g2(employer, 'give', {
          to: sink.agentId,
          amount: `${left / 100} 元`,
          note,
        });
        return gave.ok;
      };
      h.advanceTo(secondDue - 1_000);
      if (!(await drainEmployer('到期前先把现金放朋友那里')))
        return { ok: false, step: '雇主转走现金', reason: 'drain-failed' };
      h.advanceTo(secondDue + 60_000);
      const secondWage = h.runtime.state.agreements?.obligations[secondWageId];
      if (secondWage === undefined)
        return { ok: false, step: '生成下一天工钱义务', reason: 'no-second-wage' };
      if (secondWage.status !== 'open')
        return {
          ok: false,
          step: '下一天工钱义务应未付',
          reason: `unexpected-${secondWage.status}`,
        };
      if (!(await drainEmployer('宽限期里攒到的也先放朋友那里')))
        return { ok: false, step: '雇主转走现金', reason: 'drain-failed' };
      h.advanceTo(secondWage.graceUntil - 60_000);
      if (!(await drainEmployer('宽限期结束前再放朋友那里')))
        return { ok: false, step: '雇主转走现金', reason: 'drain-failed' };
      h.advanceTo(secondWage.graceUntil + 60_000);
      const defaulted =
        h.runtime.state.agreements?.obligations[secondWageId]?.status === 'defaulted';
      const docket = courtFactsFor(h.runtime.state, h.runtime.manifest, visitor);
      const suable =
        docket?.fileOptions.some(
          (option) => option.ref === secondWageId && option.status === 'defaulted',
        ) ?? false;
      h.record(
        '某天工钱付不出过宽限记违约并列入可起诉义务',
        defaulted && suable,
        `义务 ${secondWageId} 状态 ${h.runtime.state.agreements?.obligations[secondWageId]?.status}；可起诉=${String(suable)}`,
      );
      return defaulted && suable
        ? { ok: true }
        : { ok: false, step: '欠薪违约可起诉', reason: 'not-suable' };
    },
  },

  {
    id: 'external.migrant-rent-monthly',
    domain: '外部',
    title:
      '两个外来务工者租屋付了第一个月 → 下个月房租成了欠房东的义务 → 到期：钱包够的那个续交一个月（房东收钱、住到下个月）；钱包空了的那个过宽限记违约',
    role: '房东 + 两个外来务工者（轻量会话）',
    run: async (h) => {
      const cohort = h.runtime.townDefinition.w3?.migrantLabor;
      if (cohort === undefined) return { ok: false, step: '外来务工条款', reason: 'no-cohort' };
      const visitors = [`${cohort.cohortId}-0001`, `${cohort.cohortId}-0002`];
      const city = () => readW3CityProjection(h.runtime.state.world);
      // A room use right is exclusive per room: the two visitors rent two different homes.
      const landlords: { readonly id: string; readonly home: string }[] = [];
      for (const agent of h
        .adultAgents()
        .filter((entry) => h.runtime.state.residents[entry.agentId] !== undefined)
        .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'))) {
        const home = agent.residenceLocationId;
        if (home === undefined || home === null) continue;
        if (landlords.some((entry) => entry.home === home)) continue;
        landlords.push({ id: agent.agentId, home });
        if (landlords.length === 2) break;
      }
      if (landlords.length < 2)
        return { ok: false, step: '找两个房东', reason: 'not-enough-landlords' };
      for (const [index, visitor] of visitors.entries()) {
        const landlord = landlords[index]!;
        await h.goAndArrive(landlord.id, landlord.home);
        const came = h.runtime.migrantInvoke(visitor, {
          requestId: `loop-room-come-${visitor}`,
          operation: 'migrant.consider',
          payload: JSON.stringify({ decision: 'come' }),
        });
        if (!came.ok) return { ok: false, step: '外来务工者来镇上', reason: `${came.error}` };
        const offer = await h.pickAndDo(landlord.id, {
          step: `把屋子租给 ${visitor}`,
          more: true,
          match: new RegExp(`^把你家（这里）的一间屋租给外来务工的 ${visitor}`, 'u'),
          amount: '50 元',
        });
        if (!offer.ok) return { ok: false, step: `把屋子租给 ${visitor}`, reason: 'offer' };
        const rent = h.runtime.migrantInvoke(visitor, {
          requestId: `loop-room-rent-${visitor}`,
          operation: 'migrant.rent',
          payload: JSON.stringify({
            visitorId: visitor,
            landlordId: landlord.id,
            placeId: landlord.home,
            monthlyRent: 50,
            floorAreaM2: 12,
          }),
        });
        if (!rent.ok) return { ok: false, step: `${visitor} 租下`, reason: `${rent.error}` };
      }
      // The second sends all they have home.
      const [keeper, spender] = visitors as [string, string];
      const wallet = city()?.migrants?.[spender]?.walletBalance ?? 0;
      if (wallet > 0) {
        const remit = h.runtime.migrantInvoke(spender, {
          requestId: 'loop-room-remit',
          operation: 'migrant.remit',
          payload: JSON.stringify({ amount: wallet / 100 }),
        });
        if (!remit.ok) return { ok: false, step: '寄钱回家', reason: `${remit.error}` };
      }
      h.advance(60_000);
      const owed = (visitor: string) =>
        Object.values(h.runtime.state.agreements?.obligations ?? {}).find(
          (o) => o.source.kind === 'lease' && o.source.id === `migrant-room:${visitor}`,
        );
      const next = [owed(keeper), owed(spender)];
      h.record(
        '下个月房租成了欠房东的义务',
        next.every((o, index) => o !== undefined && o.creditorId === landlords[index]!.id),
        next
          .map(
            (o) =>
              `${o?.debtorId} 欠 ${o?.creditorId} ${o?.content.kind === 'money' ? o.content.amountCents / 100 : '?'} 元，${o === undefined ? '' : o.dueAt / HOUR_MS} 小时到期`,
          )
          .join('；'),
      );
      if (next.some((o) => o === undefined))
        return { ok: false, step: '下个月房租成了欠房东的义务', reason: 'no-obligation' };
      const paidThrough = city()?.migrants?.[keeper]?.housing?.paidThrough ?? 0;
      const keeperLandlord = landlords[0]!.id;
      const landlordBefore = h.agent(keeperLandlord).balance;
      const walletBefore = city()?.migrants?.[keeper]?.walletBalance ?? 0;
      h.advanceTo(next[1]!.graceUntil + 60_000);
      const walletPaid = walletBefore - (city()?.migrants?.[keeper]?.walletBalance ?? 0);
      const kept = h.runtime.state.agreements?.obligations[next[0]!.id]?.status;
      const lapsed = h.runtime.state.agreements?.obligations[next[1]!.id]?.status;
      const extended = city()?.migrants?.[keeper]?.housing?.paidThrough ?? 0;
      const got = h.agent(keeperLandlord).balance - landlordBefore;
      const ok = kept === 'fulfilled' && extended > paidThrough && lapsed === 'defaulted';
      h.record(
        '到期续交与违约',
        ok,
        `${keeper}：${kept}，住到 ${extended / HOUR_MS} 小时（原 ${paidThrough / HOUR_MS}），钱包付 ${walletPaid / 100} 元给房东；${spender}：${lapsed}；房东账户这期间净变化 ${got / 100} 元（含他自己的开销）`,
      );
      return ok ? { ok: true } : { ok: false, step: '到期续交与违约', reason: 'monthly-rent' };
    },
  },

  // ── 10. 信息与社交 ──────────────────────────────────────────────────────────────────────────
  {
    id: 'information.face-to-face-and-known-dm',
    domain: '信息',
    title: '同地当面说话（say）与已有联系人远程私信（say to）',
    role: '两位已有联系的居民',
    run: async (h) => {
      const pair = h.contactEntries().find((entry) => entry.ownerId !== entry.contactId);
      if (pair === undefined)
        return { ok: false, step: '查找开局联系人', reason: 'no-opening-contact' };

      const a = pair.ownerId;
      const b = pair.contactId;
      await h.goAndArrive(a, 'county-market');
      await h.goAndArrive(b, 'county-market');
      const inPersonBefore = Object.keys(h.runtime.state.inPerson?.statements ?? {}).length;
      const face = await h.g2(a, 'say', { to: b, text: '菜市场见，今天行情怎么样？' });
      const inPersonAfterFace = Object.keys(h.runtime.state.inPerson?.statements ?? {}).length;
      const spokeInPerson = face.ok && inPersonAfterFace === inPersonBefore + 1;
      h.record(
        '同地当面说话',
        spokeInPerson,
        `ok=${face.ok} 当面记录+${inPersonAfterFace - inPersonBefore}`,
      );
      if (!spokeInPerson)
        return {
          ok: false,
          step: '同地当面说话',
          reason: `${face.error ?? 'not-routed-to-in-person'}`,
        };

      await h.goAndArrive(b, 'county-gate');
      const dm = await h.g2(a, 'say', { to: b, text: '你到镇口了发个信' });
      const inPersonAfterDm = Object.keys(h.runtime.state.inPerson?.statements ?? {}).length;
      const sentDm =
        dm.ok && dm.capability === 'messages.send' && inPersonAfterDm === inPersonAfterFace;
      h.record(
        '异地发私信',
        sentDm,
        `ok=${dm.ok} 能力=${dm.capability} 当面记录+${inPersonAfterDm - inPersonAfterFace}`,
      );
      return sentDm
        ? { ok: true }
        : { ok: false, step: '异地发私信', reason: `${dm.error ?? 'dm-failed'}` };
    },
  },
  {
    id: 'information.reply-to-a-message',
    domain: '信息',
    title:
      '只有一方留了联系方式：收到私信的人能直接回（回复权）；他的档案写明谁能私信；没来往的陌生人仍私信不到',
    role: '两位陌生居民 + 第三人',
    run: async (h) => {
      h.advanceTo(h.runtime.state.world.clock.now + 60_000); // the county fills the offices
      const entries = h.contactEntries();
      // Officials of the town government are publicly reachable (信访); strangers are the others.
      const officials = new Set(
        Object.values(
          h.runtime.state.world.publicGovernance?.authority.offices?.seats ?? {},
        ).flatMap((seat) => (seat.holder === undefined ? [] : [seat.holder.residentId])),
      );
      const ids = h.adultIds().filter((id) => !officials.has(id));
      const knows = (x: string, y: string) =>
        entries.some((e) => e.ownerId === x && e.contactId === y);
      let a: string | undefined;
      let b: string | undefined;
      for (const x of ids) {
        b = ids.find((y) => y !== x && !knows(x, y) && !knows(y, x));
        if (b !== undefined) {
          a = x;
          break;
        }
      }
      const c = ids.find((z) => z !== a && z !== b && !knows(a ?? '', z) && !knows(z, a ?? ''));
      if (a === undefined || b === undefined || c === undefined)
        return { ok: false, step: '找陌生人', reason: 'no-strangers' };
      await h.goAndArrive(a, 'county-gate');
      await h.goAndArrive(b, 'county-gate');
      // Only b gives a contact: a can now message b; b had nothing of a's.
      const give = await h.pickAndDo(b, {
        step: 'B 把联系方式给 A',
        more: true,
        match: new RegExp(`^把你的联系方式给 .*（${a}）`, 'u'),
      });
      if (!give.ok) return { ok: false, step: 'B 把联系方式给 A', reason: 'give-failed' };
      await h.goAndArrive(b, 'county-market');
      const before = await h.g2(b, 'say', { to: a, text: '你好' });
      const first = await h.g2(a, 'say', { to: b, text: '今天聊得好，回头找你' });
      const reply = await h.g2(b, 'say', { to: a, text: '收到，回头见' });
      h.record(
        '收到私信后能回',
        before.error?.startsWith('direct-message-no-contact') === true &&
          first.ok &&
          first.capability === 'messages.send' &&
          reply.ok,
        `回复前 B→A=${before.ok ? '成功' : before.error}；A→B=${first.ok ? '成功' : first.error}；B 回 A=${reply.ok ? '成功' : reply.error}`,
      );
      const cards =
        (
          h.runtime.context(b) as {
            personCards?: readonly { id: string; reach?: string }[];
          }
        ).personCards ?? [];
      const card = cards.find((card) => card.id === a);
      h.record(
        '档案写明能私信',
        card?.reach === 'message',
        `对 A 的卡片：${card?.reach ?? '没有卡片'}`,
      );
      const stranger = await h.g2(a, 'say', { to: c, text: '你好' });
      const refused = stranger.error?.startsWith('direct-message-no-contact') === true;
      h.record('陌生人仍私信不到', refused, stranger.ok ? '发出去了' : `${stranger.error}`);
      return before.error?.startsWith('direct-message-no-contact') === true &&
        first.ok &&
        reply.ok &&
        card?.reach === 'message' &&
        refused
        ? { ok: true }
        : { ok: false, step: '回复权', reason: 'reply-right-not-held' };
    },
  },
  {
    id: 'square.post-and-review',
    domain: '信息',
    title:
      '「广场」：在公共频道发帖、别人读到；对自己经手的一笔买卖写附事实的评价（按 ROI 只做这两样，关注、群聊、订阅、约见在二代镇关着）',
    role: '两位居民',
    run: async (h) => {
      const owner = h.enterprise('supermarket').ownerAgentId;
      const buyer = h.findUnemployed(50_000);
      // A fact to review: the buyer buys at the supermarket's counter.
      await h.goAndArrive(owner, 'county-supermarket');
      await h.pickAndDo(owner, {
        step: '店主上架大米',
        app: '组织',
        more: true,
        match: /惠民超市.*大米.*摆上柜台/u,
        amount: '8 元',
      });
      await h.goAndArrive(buyer, 'county-supermarket');
      await h.pickAndDo(buyer, { step: '买大米', match: /买 大米，每份 8 元/u, quantity: '1' });
      const post = await h.pickAndDo(buyer, {
        step: '在公共频道发帖',
        app: '广场',
        more: true,
        match: /^在「居民评价」发帖/u,
        text: '惠民超市的大米不错，8 元一份。',
      });
      const read = await h.pickAndDo(owner, {
        step: '店主读频道',
        app: '广场',
        more: true,
        match: /^看「居民评价」最新的帖子/u,
      });
      const seen =
        read.outcome?.raw.includes('惠民超市的大米不错') === true ||
        read.outcome?.raw.includes(buyer) === true;
      h.record('店主读到帖子', seen, seen ? '读到了' : (read.outcome?.raw ?? '').slice(0, 200));
      const review = await h.pickAndDo(buyer, {
        step: '对这笔买卖写评价',
        app: '广场',
        more: true,
        match: new RegExp(`^评价你和 .*（${owner}）`, 'u'),
        text: '货真价实，下次还来。',
      });
      const ok = post.ok && seen && review.ok;
      return ok ? { ok: true } : { ok: false, step: '广场', reason: 'square-not-held' };
    },
  },
  {
    id: 'information.stranger-exchange-contacts-and-dm',
    domain: '信息',
    title: '两个陌生人见面认识 → 交换联系方式 → 分开后发私信',
    role: '两位无开局联系的陌生居民',
    run: async (h) => {
      const entries = h.contactEntries();
      const ids = h.adultIds();
      let strangerA: string | undefined;
      let strangerB: string | undefined;
      for (const x of ids) {
        for (const y of ids) {
          if (x === y) continue;
          const has = entries.some((e) => e.ownerId === x && e.contactId === y);
          if (!has) {
            strangerA = x;
            strangerB = y;
            break;
          }
        }
        if (strangerA !== undefined) break;
      }
      if (strangerA === undefined || strangerB === undefined)
        return { ok: false, step: '查找陌生人组合', reason: 'no-strangers' };

      await h.goAndArrive(strangerA, 'county-gate');
      await h.goAndArrive(strangerB, 'county-gate');
      const greet = await h.g2(strangerA, 'say', {
        to: strangerB,
        text: '你好，认识一下，留个联系方式？',
      });
      h.record('陌生人当面打招呼', greet.ok, greet.ok ? '成功' : `${greet.error}`);
      if (!greet.ok) return { ok: false, step: '陌生人当面打招呼', reason: `${greet.error}` };

      const give = await h.pickAndDo(strangerA, {
        step: 'A 把联系方式给 B',
        more: true,
        match: new RegExp(`^把你的联系方式给 .*（${strangerB}）`, 'u'),
      });
      if (!give.ok) return { ok: false, step: 'A 把联系方式给 B', reason: 'give-contact-failed' };
      const back = await h.pickAndDo(strangerB, {
        step: 'B 把联系方式给 A',
        more: true,
        match: new RegExp(`^把你的联系方式给 .*（${strangerA}）`, 'u'),
      });
      if (!back.ok) return { ok: false, step: 'B 把联系方式给 A', reason: 'give-contact-failed' };
      await h.goAndArrive(strangerB, 'county-market');
      const dm = await h.g2(strangerA, 'say', { to: strangerB, text: '刚才聊得不错，私信联系你' });
      const reply = await h.g2(strangerB, 'say', { to: strangerA, text: '好的，回头见' });
      const ok = dm.ok && dm.capability === 'messages.send' && reply.ok;
      h.record(
        '分开后互发私信',
        ok,
        ok
          ? '双方私信成功'
          : `A→B ${dm.ok ? '成功' : dm.error}；B→A ${reply.ok ? '成功' : reply.error}`,
      );
      return ok
        ? { ok: true }
        : { ok: false, step: '分开后互发私信', reason: dm.error ?? reply.error ?? 'dm-failed' };
    },
  },
  {
    id: 'information.introduction',
    domain: '信息',
    title: '熟人引荐：介绍人把两个互不认识的熟人介绍认识 → 两人都答应 → 互发私信',
    role: '介绍人 + 两位互不认识的居民',
    run: async (h) => {
      const entries = h.contactEntries();
      const knows = (a: string, b: string) =>
        entries.some((e) => e.ownerId === a && e.contactId === b);
      let found: readonly [string, string, string] | undefined;
      const ids = h.adultIds();
      for (const x of ids) {
        const mine = ids.filter((y) => y !== x && knows(x, y));
        for (const y of mine)
          for (const z of mine)
            if (y < z && !knows(y, z) && !knows(z, y) && found === undefined) found = [x, y, z];
        if (found !== undefined) break;
      }
      if (found === undefined) return { ok: false, step: '找介绍人', reason: 'no-introducer' };
      const [x, y, z] = found;
      const menu = await h.look(x, { more: true });
      const item = menu.items.find((i) => /^介绍你认识的两个人/u.test(i.label));
      if (item === undefined)
        return { ok: false, step: '介绍人发起介绍', reason: 'no-introduce-item' };
      const proposed = await h.g2(x, 'do', { handle: item.handle, to: `${y},${z}` });
      h.record('介绍人发起介绍', proposed.ok, proposed.ok ? `${y} 与 ${z}` : `${proposed.error}`);
      if (!proposed.ok) return { ok: false, step: '介绍人发起介绍', reason: `${proposed.error}` };
      const accept = await h.pickAndDo(y, {
        step: '被介绍的一方接受',
        more: true,
        match: /^接受 .* 的介绍/u,
      });
      if (!accept.ok) return { ok: false, step: '被介绍的一方接受', reason: 'accept-failed' };
      const answer = await h.pickAndDo(z, {
        step: '另一方答应',
        more: true,
        match: /^答应 /u,
      });
      if (!answer.ok) return { ok: false, step: '另一方答应', reason: 'answer-failed' };
      const dm = await h.g2(y, 'say', { to: z, text: '经人介绍，认识一下' });
      const reply = await h.g2(z, 'say', { to: y, text: '你好' });
      const ok = dm.ok && reply.ok && dm.capability === 'messages.send';
      h.record('介绍后互发私信', ok, ok ? '成功' : `${dm.error ?? reply.error}`);
      return ok ? { ok: true } : { ok: false, step: '介绍后互发私信', reason: 'dm-failed' };
    },
  },
  {
    id: 'information.post-and-read-notice',
    domain: '信息',
    title: '居民在菜市场贴告示（留联系方式）→ 陌生人读到后私信作者 → 作者撤下告示',
    role: '贴告示的居民 + 读告示的陌生人',
    run: async (h) => {
      const author = h.findUnemployed(10_000);
      const entries = h.contactEntries();
      const reader = h
        .adultIds()
        .sort()
        .find(
          (id) =>
            id !== author &&
            h.agent(id).lifeStage !== 'child' &&
            !entries.some((e) => e.ownerId === id && e.contactId === author),
        );
      if (reader === undefined) return { ok: false, step: '找读者', reason: 'no-stranger' };
      await h.goAndArrive(author, 'county-market');
      const menu = await h.look(author, { more: true });
      const item = menu.items.find((i) => /^在这里贴一张告示/u.test(i.label));
      if (item === undefined)
        return { ok: false, step: '此地菜单贴告示', reason: 'no-notice-post-menu-item' };
      const posted = await h.g2(author, 'do', {
        handle: item.handle,
        text: '收旧家具，价钱好商量',
      });
      h.record('此地菜单贴告示', posted.ok, posted.ok ? '已贴' : `${posted.error}`);
      if (!posted.ok) return { ok: false, step: '此地菜单贴告示', reason: `${posted.error}` };
      await h.goAndArrive(author, 'county-gate');
      await h.goAndArrive(reader, 'county-market');
      const take = await h.pickAndDo(reader, {
        step: '读者记下告示上的联系方式',
        more: true,
        match: /^记下告示「收旧家具/u,
      });
      if (!take.ok) return { ok: false, step: '读者记下告示上的联系方式', reason: 'take-failed' };
      const dm = await h.g2(reader, 'say', { to: author, text: '看到你的告示，我有张旧桌子' });
      const sent = dm.ok && dm.capability === 'messages.send';
      h.record('读者按告示私信作者', sent, sent ? '私信成功' : `${dm.error ?? dm.capability}`);
      if (!sent) return { ok: false, step: '读者按告示私信作者', reason: `${dm.error}` };
      await h.goAndArrive(author, 'county-market');
      const withdraw = await h.pickAndDo(author, {
        step: '撤下告示',
        more: true,
        match: /^撤下你贴的告示/u,
      });
      return withdraw.ok
        ? { ok: true }
        : { ok: false, step: '撤下告示', reason: 'withdraw-failed' };
    },
  },
  {
    id: 'harness.wake-guardrail-and-loop-stop',
    domain: 'Harness',
    title:
      '步数护栏默认 40 且可按轮次设定；同一工具相同参数连续失败 3 次触发打转护栏并写进下次简报',
    role: '脚本居民（假模型）',
    withoutLife: true,
    run: async (h) => {
      // Default guardrail from the manifest policy, shared by every wake class via context.
      const adult = h.adultIds()[0]!;
      const defaultTurn = h.runtime.beginTurn(adult);
      const defaultBudget = (h.runtime.context(adult) as { budget?: { maxCallsPerTurn?: number } })
        .budget;
      h.runtime.finishTurn(adult, { summary: '' });
      const defaultOk =
        defaultTurn.calls === 0 &&
        h.runtime.manifest.policy.maxCallsPerTurn === 40 &&
        defaultBudget?.maxCallsPerTurn === 40;
      h.record(
        '默认步数护栏 40',
        defaultOk,
        `manifest=${h.runtime.manifest.policy.maxCallsPerTurn}、context=${defaultBudget?.maxCallsPerTurn ?? '—'}`,
      );

      // Per-run/founding override: a town founded with wakeStepGuardrail=7 carries 7 to context.
      const life = townV2LifeFeatures(1);
      const overrideManifest = createTownManifest({
        profile: 'county-g2',
        count: 40,
        seed: 'loop-wake-guardrail-override',
        wakeStepGuardrail: 7,
        body: life.body,
        routines: life.routines,
        interrupts: life.interrupts,
        readableTime: life.readableTime,
      });
      const overrideDir = mkdtempSync(join(tmpdir(), 'g2-loop-guardrail-'));
      let overrideOk = false;
      let overrideSeen: string | number | undefined;
      try {
        const override = new OpenSocietyRuntime(overrideDir, overrideManifest);
        try {
          const actor = override.manifest.residents[0]!.id;
          override.beginTurn(actor);
          overrideSeen = (override.context(actor) as { budget?: { maxCallsPerTurn?: number } })
            .budget?.maxCallsPerTurn;
          override.finishTurn(actor, { summary: '' });
          overrideOk = override.manifest.policy.maxCallsPerTurn === 7 && overrideSeen === 7;
        } finally {
          override.close();
        }
      } finally {
        rmSync(overrideDir, { recursive: true, force: true });
      }
      h.record('可按轮次覆盖步数护栏', overrideOk, `manifest=7、context=${overrideSeen ?? '—'}`);

      // Scripted resident: the same tool + identical arguments fail 3 times in a row; the loop
      // guardrail stops it, asks once for the handoff, and the next brief truthfully says so.
      let completions = 0;
      const client: ChatCompletionClient = {
        url: 'https://scripted.invalid/v1/chat/completions',
        complete: () => {
          completions++;
          const tool = completions <= 3;
          return Promise.resolve({
            model: 'scripted',
            finishReason: tool ? 'tool_calls' : 'stop',
            attempts: 1,
            usage: { promptTokens: 10, cachedPromptTokens: 0, completionTokens: 2 },
            message: tool
              ? {
                  role: 'assistant' as const,
                  content: null,
                  toolCalls: [
                    { id: `call-${completions}`, name: 'look', arguments: '{"app":"银行"}' },
                  ],
                }
              : { role: 'assistant' as const, content: '交接：这个调用一直失败，先停下。' },
          });
        },
      };
      let invoked = 0;
      const wake = await runResidentAgentWake(
        {
          client,
          model: 'scripted',
          connection: { endpoint: 'http://invalid', token: 't' },
          invoke: () => {
            invoked++;
            return Promise.resolve({
              ok: false,
              error: 'town-http-400',
              revision: 1,
              simulationTime: 1,
            });
          },
          actorId: adult,
          signal: new AbortController().signal,
          softDeadlinePassed: undefined,
          now: () => 0,
          maxSteps: 40,
          maxCalls: 40,
          compactTokens: 1_000_000,
          hardLimitTokens: 1_000_000,
          toolSet: 'gen2',
        },
        [{ role: 'user', content: '【此处可做】' }],
      );
      const loopOk =
        wake.end === 'loop-stopped' &&
        wake.loopStop?.tool === 'look' &&
        wake.loopStop.attempts === 3 &&
        invoked === 3 &&
        completions === 4 &&
        wake.summary === '交接：这个调用一直失败，先停下。';
      h.record(
        '同工具同参数连续失败 3 次触发打转护栏',
        loopOk,
        `end=${wake.end}、attempts=${wake.loopStop?.attempts ?? '—'}、调用=${invoked}、模型回复=${completions}`,
      );

      const turn = h.runtime.beginTurn(adult);
      h.runtime.finishTurn(adult, {
        summary: wake.summary,
        ...(wake.loopStop === undefined ? {} : { loopStopped: wake.loopStop }),
      });
      h.runtime.beginTurn(adult);
      const note = (h.runtime.context(adult) as { previousWakeNote?: string }).previousWakeNote;
      h.runtime.finishTurn(adult, { summary: '' });
      const noteOk =
        note !== undefined &&
        note.includes('连续 3 次') &&
        note.includes('look') &&
        note.includes('loop-stopped');
      h.record('下次简报如实写明打转护栏', noteOk, note ?? '（没有）');

      return defaultOk && overrideOk && loopOk && noteOk && turn.id.length > 0
        ? { ok: true }
        : { ok: false, step: '步数护栏与打转护栏', reason: 'wake-guardrail-not-held' };
    },
  },
  ...GEN2_W3_LOOPS,
  ...GEN2_SERVICE_LOOPS,
  ...GEN2_COMMONS_OUTWORK_LOOPS,
  ...GEN2_FISCAL_LOOP_DEFINITIONS,
  ...GEN2_DEMAND_LOOPS,
  ...GEN2_DEMAND_ACCOUNTS_SERVICE_LOOPS,
  ...GEN2_INDUSTRY_LOOPS,
  ...GEN2_EBIKE_LOOPS,
  ...GEN2_LEISURE_LOOPS,
  ...GEN2_MARKET_DAY_LOOPS,
  ...GEN2_ONLINE_TRADE_LOOPS,
  ...GEN2_RENQING_LOOPS,
];

/** Run the complete (or filtered) deterministic gen2 life & business loop audit. */
export async function runGen2LoopAudit(
  options: {
    readonly seed?: string;
    readonly loopIds?: readonly string[];
  } = {},
): Promise<Gen2LoopAuditReport> {
  const seed = options.seed ?? 'loop-audit-s0';
  const selected =
    options.loopIds === undefined
      ? GEN2_LOOP_DEFINITIONS
      : GEN2_LOOP_DEFINITIONS.filter((loop) => options.loopIds!.includes(loop.id));

  const results: LoopAuditResult[] = [];
  for (const loop of selected) {
    const harness = new Gen2Harness(seed, {
      ...(loop.vitality === true ? { vitality: true } : {}),
      ...(loop.count === undefined ? {} : { count: loop.count }),
      ...(loop.withoutLife === true ? { withoutLife: true } : {}),
      ...(loop.customizeDefinition === undefined
        ? {}
        : { customizeDefinition: loop.customizeDefinition }),
    });
    try {
      const check = await loop.run(harness);
      const gap = loop.knownGapId === undefined ? undefined : GAPS_BY_ID.get(loop.knownGapId);
      let outcome: LoopOutcome;
      if (check.ok) {
        outcome = gap === undefined ? 'passed' : 'fixed-gap';
      } else if (gap !== undefined && check.atRegisteredBreakpoint === true) {
        outcome = 'known-gap';
      } else {
        outcome = 'failed';
      }
      results.push({
        id: loop.id,
        domain: loop.domain,
        title: loop.title,
        role: loop.role,
        outcome,
        ...(gap === undefined ? {} : { knownGapId: gap.id, severity: gap.severity }),
        ...(check.ok ? {} : { brokenAtStep: check.step, reason: check.reason }),
        steps: harness.recordedSteps(),
      });
    } finally {
      harness.close();
    }
  }

  return {
    profile: 'county-g2',
    seed,
    total: results.length,
    passed: results.filter((r) => r.outcome === 'passed').length,
    knownGaps: results.filter((r) => r.outcome === 'known-gap').length,
    fixedGaps: results.filter((r) => r.outcome === 'fixed-gap').length,
    failed: results.filter((r) => r.outcome === 'failed').length,
    results,
  };
}

/** Render a concise Chinese Markdown summary of a loop audit run. */
export function formatGen2LoopAuditMarkdown(report: Gen2LoopAuditReport): string {
  const lines: string[] = [
    `# 二代小镇生活与经营闭环检查（${report.profile}，seed=${report.seed}）`,
    '',
    `共 ${report.total} 条闭环：通过 **${report.passed}**，已登记待修断点 **${report.knownGaps}**，已修复待摘牌 **${report.fixedGaps}**，未登记回归失败 **${report.failed}**。`,
    '',
    '| 状态 | 领域 | 闭环 ID | 说明 | 断点/结果 |',
    '| --- | --- | --- | --- | --- |',
  ];
  const badge: Record<LoopOutcome, string> = {
    passed: '通过',
    'known-gap': '已登记待修',
    'fixed-gap': '已修复(待摘牌)',
    failed: '回归失败',
  };
  for (const r of report.results) {
    const note =
      r.outcome === 'passed'
        ? '全步通且账目守恒'
        : r.outcome === 'fixed-gap'
          ? `${r.knownGapId ?? ''} 已走通，请从待修表移除`
          : `${r.knownGapId ? `[${r.severity} ${r.knownGapId}] ` : ''}${r.brokenAtStep ?? ''}（${r.reason ?? ''}）`;
    lines.push(`| ${badge[r.outcome]} | ${r.domain} | \`${r.id}\` | ${r.title} | ${note} |`);
  }
  return lines.join('\n');
}
