/**
 * Deterministic acceptance driver for the three-town generation-2 preset (`civilization-2024-g2`):
 * opens a founded civilization, runs its 168 one-hour epochs, and scripts a few residents strictly
 * through the generation-2 tools (`look`/`do`/`go`/`habit`; never `town`/`org`) for one neighbour
 * trade (enterprise buyer and seller), one sojourn and return, and one neighbour gazette read.
 * Everyone else keeps their own habits (sleep, eat, work) run by their bodies; the run reports
 * populations, deaths, output and trade amounts. Evidence: deterministic script, no model.
 */
import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import {
  civilizationPaths,
  civLedgerGenesisHash,
  forEachCommittedRecord,
  legalCapacityOf,
  OpenSocietyRuntime,
  openCivLedger,
  openSocietyTownHandle,
  readCivilizationManifest,
  recoverCivCoordinator,
  runCivEpoch,
  type CivTownHandle,
  type OpenSocietyCommit,
} from '@aivilization/worker';
import { civPopulationOf, isResidentPresent, readInterTownTradeState } from '@aivilization/world';
import { executeG2Tool } from './residentAgentToolsG2';
import type { TownConnection } from './townConnection';

const EPOCHS = 7 * 24;

type MenuItem = { readonly handle: string; readonly label: string };
type G2Result = {
  readonly ok: boolean;
  readonly parsed: Record<string, unknown> | undefined;
  readonly raw: string;
  readonly error?: string;
};
type StepRecord = {
  readonly at: number;
  readonly townId: string;
  readonly actorId: string;
  readonly step: string;
  readonly ok: boolean;
  readonly detail: string;
};

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text) as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function parseItems(lines: readonly string[]): MenuItem[] {
  const items: MenuItem[] = [];
  for (const line of lines) {
    const match = /^\[(h[a-z0-9]+)\]\s*(.+)$/u.exec(line);
    if (match !== null) items.push({ handle: match[1]!, label: match[2]! });
  }
  return items;
}

type TownRun = {
  readonly townId: string;
  readonly root: string;
  readonly runtime: OpenSocietyRuntime;
  readonly handle: CivTownHandle;
};

class MultiTownScript {
  readonly towns: ReadonlyMap<string, TownRun>;
  readonly steps: StepRecord[] = [];
  private seq = 0;
  private pageSeq = 0;

  constructor(towns: ReadonlyMap<string, TownRun>) {
    this.towns = towns;
  }

  private town(townId: string): TownRun {
    const found = this.towns.get(townId);
    if (found === undefined) throw new Error(`unknown-town:${townId}`);
    return found;
  }

  now(townId = 'lingkou'): number {
    return this.town(townId).runtime.state.world.clock.now;
  }

  async g2(
    townId: string,
    actorId: string,
    toolName: string,
    args: Readonly<Record<string, unknown>>,
    requestId?: string,
  ): Promise<G2Result> {
    const { runtime } = this.town(townId);
    const connection: TownConnection = { endpoint: 'in-process://multi-town', token: actorId };
    const invoke = (request: OpenToolRequest) => {
      const result = runtime.invoke(actorId, {
        ...request,
        requestId: requestId ?? `mt-${++this.seq}`,
      });
      return Promise.resolve(result);
    };
    runtime.beginTurn(actorId);
    try {
      const outcome = await executeG2Tool(toolName, args, connection, invoke);
      const parsed = parseJson(outcome.content);
      const error =
        typeof parsed?.error === 'string' ? parsed.error : outcome.ok ? undefined : outcome.content;
      return {
        ok: outcome.ok,
        parsed,
        raw: outcome.content,
        ...(error === undefined ? {} : { error }),
      };
    } finally {
      runtime.finishTurn(actorId, { summary: 'multi-town-acceptance' });
    }
  }

  record(townId: string, actorId: string, step: string, ok: boolean, detail: string): void {
    this.steps.push({ at: this.now(townId), townId, actorId, step, ok, detail });
  }

  async look(
    townId: string,
    actorId: string,
    options: {
      readonly app?: string;
      readonly more?: boolean;
      readonly object?: string;
      readonly category?: string;
      readonly place?: string;
    } = {},
  ): Promise<{ readonly ok: boolean; readonly items: readonly MenuItem[]; readonly raw: string }> {
    const lines: string[] = [];
    let raw = '';
    let cursor: string | undefined;
    let ok = true;
    let pages = 0;
    do {
      const args: Record<string, unknown> = {};
      if (options.app !== undefined) args.app = options.app;
      if (options.more !== undefined) args.more = options.more;
      if (options.object !== undefined) args.object = options.object;
      if (options.category !== undefined) args.category = options.category;
      if (options.place !== undefined) args.place = options.place;
      if (cursor !== undefined) args.cursor = cursor;
      const res = await this.g2(townId, actorId, 'look', args, `mt-look-${++this.pageSeq}`);
      if (!res.ok && pages === 0) return { ok: false, items: [], raw: res.raw };
      ok = res.ok;
      raw = raw === '' ? res.raw : `${raw}\n${res.raw}`;
      const data = res.parsed?.data as
        | { readonly menu?: readonly string[]; readonly nextCursor?: unknown }
        | undefined;
      if (Array.isArray(data?.menu))
        lines.push(...data.menu.filter((entry): entry is string => typeof entry === 'string'));
      cursor = typeof data?.nextCursor === 'string' ? data.nextCursor : undefined;
      pages += 1;
    } while (cursor !== undefined && pages < 60);
    return { ok, items: parseItems(lines), raw };
  }

  async pickAndDo(
    townId: string,
    actorId: string,
    input: {
      readonly step: string;
      readonly app?: string;
      readonly more?: boolean;
      readonly object?: string;
      readonly category?: string;
      readonly place?: string;
      readonly match: RegExp;
      readonly quantity?: string;
      readonly amount?: string;
      readonly maxPrice?: string;
    },
  ): Promise<{ readonly ok: boolean; readonly outcome?: G2Result; readonly item?: MenuItem }> {
    const menu = await this.look(townId, actorId, {
      ...(input.app === undefined ? {} : { app: input.app }),
      ...(input.more === undefined ? {} : { more: input.more }),
      ...(input.object === undefined ? {} : { object: input.object }),
      ...(input.category === undefined ? {} : { category: input.category }),
      ...(input.place === undefined ? {} : { place: input.place }),
    });
    const item = menu.items.find((candidate) => input.match.test(candidate.label));
    if (item === undefined) {
      this.record(
        townId,
        actorId,
        input.step,
        false,
        `菜单(${input.app ?? '此地'})未找到 ${String(input.match)}；现有 ${menu.items.length} 项：${menu.items
          .slice(0, 5)
          .map((entry) => entry.label)
          .join(' | ')}`,
      );
      return { ok: false };
    }
    const doArgs: Record<string, unknown> = { handle: item.handle };
    if (input.app !== undefined) doArgs.app = input.app;
    if (input.quantity !== undefined) doArgs.quantity = input.quantity;
    if (input.amount !== undefined) doArgs.amount = input.amount;
    if (input.maxPrice !== undefined) doArgs.maxPrice = input.maxPrice;
    const outcome = await this.g2(townId, actorId, 'do', doArgs);
    this.record(
      townId,
      actorId,
      input.step,
      outcome.ok,
      outcome.ok
        ? `[${item.handle}] ${item.label}`
        : `[${item.handle}] ${item.label} -> ${outcome.error ?? outcome.raw}`,
    );
    return { ok: outcome.ok, outcome, item };
  }

  async setupHabits(): Promise<void> {
    for (const [townId, town] of this.towns) {
      const state = town.runtime.state;
      const ids = Object.keys(state.residents).sort();
      for (const actorId of ids) {
        const resident = state.residents[actorId];
        if (resident === undefined || resident.deceased !== undefined) continue;
        const agent = state.world.agents[actorId];
        if (agent === undefined) continue;
        const capacity = legalCapacityOf(state, actorId);
        if (capacity !== 'full') continue;
        const sleep = await this.g2(townId, actorId, 'habit', {
          action: 'set',
          kind: 'sleep',
          at: '22:00',
          until: '06:30',
        });
        if (!sleep.ok)
          this.record(townId, actorId, '设置睡觉习惯', false, sleep.error ?? sleep.raw);
        const eat = await this.g2(townId, actorId, 'habit', {
          action: 'set',
          kind: 'eat',
          food: '大米',
          below: 45,
        });
        if (!eat.ok) this.record(townId, actorId, '设置吃饭习惯', false, eat.error ?? eat.raw);
      }
      // Draft work habits from opening contracts are confirmed through the jobs app menu.
      for (const actorId of ids) {
        const stateNow = town.runtime.state;
        const drafts = (stateNow.residents[actorId]?.routines ?? []).filter(
          (routine) => routine.status === 'draft' && routine.spec.kind === 'commute-work',
        );
        if (drafts.length === 0) continue;
        if (legalCapacityOf(stateNow, actorId) !== 'full') continue;
        const confirm = await this.pickAndDo(townId, actorId, {
          step: '职场菜单确认开镇前上班钟点',
          app: '职场',
          more: true,
          match: /^开镇前你的上班钟点/u,
        });
        if (!confirm.ok) break;
      }
    }
  }
}

export type MultiTownAcceptanceResult = {
  readonly root: string;
  readonly epochs: number;
  readonly steps: readonly StepRecord[];
  readonly towns: readonly {
    readonly townId: string;
    readonly population: number;
    readonly alive: number;
    readonly deaths: number;
    readonly deathCauses: Readonly<Record<string, number>>;
    readonly output: Readonly<Record<string, number>>;
    readonly m0InitialCents: number;
    readonly m0FinalCents: number;
    readonly trade: {
      readonly offers: number;
      readonly completedContracts: number;
      readonly goodsCents: number;
      readonly freightCents: number;
      readonly totalCents: number;
      readonly counterparties: readonly string[];
    };
  }[];
  readonly tradeSummary: {
    readonly commodity: string;
    readonly quantity: number;
    readonly goodsCents: number;
    readonly freightCents: number;
    readonly totalCents: number;
    readonly buyerTown: string;
    readonly sellerTown: string;
    readonly buyerEnterpriseId: string;
    readonly sellerEnterpriseId: string;
    readonly buyerStatus: string;
    readonly sellerStatus: string;
    readonly completed: boolean;
  };
  readonly migration: {
    readonly actorId: string;
    readonly fromTown: string;
    readonly toTown: string;
    readonly departed: boolean;
    readonly arrived: boolean;
    readonly returned: boolean;
  };
  readonly gazette: {
    readonly townId: string;
    readonly day: number | undefined;
    readonly values: unknown;
  };
  readonly observatoryReadOnly: boolean;
  readonly conservation: {
    readonly verified: boolean;
    readonly failures: readonly string[];
  };
};

export async function runMultiTownAcceptance(input: {
  readonly root: string;
  readonly epochs?: number;
}): Promise<MultiTownAcceptanceResult> {
  const root = input.root;
  const epochs = input.epochs ?? EPOCHS;
  const civ = readCivilizationManifest(root);
  const paths = civilizationPaths(root);
  const ledger = openCivLedger({
    genesisHash: civLedgerGenesisHash(civ.definitionDigest),
    path: paths.ledger,
  });
  const townIds = Object.keys(civ.towns).sort();
  const towns = new Map<string, TownRun>();
  const handles: CivTownHandle[] = [];
  for (const townId of townIds) {
    const townRoot = join(root, civ.towns[townId] ?? `towns/${townId}`);
    const runtime = new OpenSocietyRuntime(townRoot);
    const run: TownRun = { townId, root: townRoot, runtime, handle: undefined as never };
    const handle = openSocietyTownHandle({ townId, runtime });
    (run as { handle: CivTownHandle }).handle = handle;
    towns.set(townId, run);
    handles.push(handle);
  }
  const script = new MultiTownScript(towns);
  const initialM0 = Object.fromEntries(
    townIds.map((townId) => [townId, towns.get(townId)!.runtime.manifest.initialWorld.moneySupply]),
  ) as Record<string, number>;

  let migrationActor: string | undefined;
  const migrationFrom = 'lingkou';
  const migrationTo = 'hewan';
  let migrationPhase: 'waiting' | 'go' | 'at-origin' | 'at-destination' | 'returned' | 'failed' =
    'waiting';
  let migrationGoIssued = false;
  let migrationReturnIssued = false;
  let migrationArrived = false;
  const presentIn = (state: OpenSocietyRuntime['state'], actorId: string): boolean =>
    state.world.agents[actorId] !== undefined && isResidentPresent(state.world, actorId);
  let gazetteRead: { townId: string; day: number | undefined; values: unknown } = {
    townId: 'lingkou',
    day: undefined,
    values: null,
  };
  const tradeCommodity = '黏土';
  const tradeQuantity = 10;
  const resultSteps = () => script.steps;

  const migrationCandidate = (): string | undefined => {
    const town = towns.get(migrationFrom)!;
    const state = town.runtime.state;
    const partnerships = new Set(
      Object.values(state.households?.partnerships ?? {}).flatMap((entry) => entry.memberIds),
    );
    const seats = new Set(
      Object.values(state.world.publicGovernance?.authority.offices?.seats ?? {})
        .map((seat) => seat.holder?.residentId)
        .filter((id): id is string => typeof id === 'string'),
    );
    const guardianIds = new Set(
      Object.values(state.lifeCourse?.guardianships.records ?? {}).map(
        (record) => record.guardianId,
      ),
    );
    const adults = Object.values(state.world.agents)
      .filter((agent) => {
        const resident = state.residents[agent.agentId];
        return (
          resident !== undefined &&
          resident.deceased === undefined &&
          legalCapacityOf(state, agent.agentId) === 'full' &&
          agent.job === null &&
          agent.balance > 200_000
        );
      })
      .sort((a, b) => a.agentId.localeCompare(b.agentId, 'en'));
    return (
      adults.find(
        (agent) =>
          !partnerships.has(agent.agentId) &&
          !seats.has(agent.agentId) &&
          !guardianIds.has(agent.agentId),
      )?.agentId ?? adults[0]?.agentId
    );
  };

  const scriptedAt = async (epoch: number): Promise<void> => {
    // T = 26h: read a neighbour's gazette through the 外地 app (arrived after one day's delay).
    if (epoch === 26) {
      const hewanState = towns.get('hewan')!.runtime.state;
      const reader = Object.values(hewanState.world.agents).find((agent) => {
        const resident = hewanState.residents[agent.agentId];
        return (
          resident !== undefined &&
          resident.deceased === undefined &&
          legalCapacityOf(hewanState, agent.agentId) === 'full'
        );
      })?.agentId;
      if (reader !== undefined) {
        const read = await script.pickAndDo('hewan', reader, {
          step: '外地 App 读岭口镇公报',
          app: '外地',
          more: true,
          match: /读岭口镇公报/u,
        });
        if (read.ok) {
          const data = read.outcome?.parsed?.data as
            | { readonly gazette?: { readonly day?: number; readonly values?: unknown } }
            | undefined;
          gazetteRead = {
            townId: 'lingkou',
            day: data?.gazette?.day,
            values: data?.gazette?.values ?? null,
          };
        }
      }
    }

    // T = 27h: 岭口 brickworks offers clay to neighbours through the 外地 app.
    if (epoch === 27) {
      const seller =
        towns.get('lingkou')!.runtime.state.world.enterprises['brickworks']?.ownerAgentId;
      if (seller !== undefined) {
        await script.pickAndDo('lingkou', seller, {
          step: '外地 App 以岭口砖瓦窑名义挂单卖黏土',
          app: '外地',
          more: true,
          match: /挂到邻镇卖 黏土（岭口砖瓦窑的货/u,
          quantity: String(tradeQuantity),
          amount: '60 元',
        });
      }
    }

    // T = 28h: 河湾 cement works buys the clay as an enterprise through the 外地 app.
    if (epoch === 28) {
      const buyer =
        towns.get('hewan')!.runtime.state.world.enterprises['cement-works']?.ownerAgentId;
      if (buyer !== undefined) {
        await script.pickAndDo('hewan', buyer, {
          step: '外地 App 以河湾水泥作坊名义买邻镇黏土',
          app: '外地',
          more: true,
          match: /以河湾水泥作坊的名义买邻镇岭口 .*黏土/u,
        });
      }
    }

    // T = 31h: the migrant walks to the passenger station; once there, leaves for 河湾 on sojourn.
    if (epoch >= 31) {
      if (migrationActor === undefined && epoch === 31) {
        migrationActor = migrationCandidate();
        if (migrationActor === undefined) {
          migrationPhase = 'failed';
          script.record('lingkou', 'system', '找搬镇候选居民', false, '没有合适的成年人');
        }
      }
      if (
        migrationActor !== undefined &&
        migrationPhase !== 'returned' &&
        migrationPhase !== 'failed'
      ) {
        const origin = towns.get(migrationFrom)!;
        const destination = towns.get(migrationTo)!;
        const originState = origin.runtime.state;
        const destState = destination.runtime.state;
        const originPresent = presentIn(originState, migrationActor);
        const destPresent = presentIn(destState, migrationActor);
        const agent = originState.world.agents[migrationActor];
        const stationId = originState.world.locations
          ? origin.runtime.manifest.townDefinition?.civ?.trade?.federation?.passengerStationId
          : undefined;
        if (!destPresent && originPresent) {
          if (!migrationGoIssued && agent !== undefined && agent.locationId !== stationId) {
            migrationGoIssued = true;
            const go = await script.g2(migrationFrom, migrationActor, 'go', {
              to: stationId,
              how: 'walk',
            });
            script.record(
              migrationFrom,
              migrationActor,
              '去客运站',
              go.ok,
              go.ok ? `去 ${stationId}` : (go.error ?? go.raw),
            );
          } else if (agent?.locationId === stationId) {
            const depart = await script.pickAndDo(migrationFrom, migrationActor, {
              step: '客运站此地菜单暂住迁往河湾',
              match: /从客运站暂住去河湾/u,
              amount: '100 元',
            });
            if (depart.ok) migrationPhase = 'at-origin';
          }
        } else if (destPresent && !originPresent) {
          migrationPhase = 'at-destination';
          migrationArrived = true;
          if (!migrationReturnIssued) {
            const destAgent = destState.world.agents[migrationActor];
            const destStation =
              destination.runtime.manifest.townDefinition?.civ?.trade?.federation
                ?.passengerStationId;
            if (destAgent !== undefined && destAgent.locationId === destStation) {
              const route =
                destination.runtime.manifest.townDefinition?.civ?.trade?.federation?.routes?.find(
                  (entry) => entry.towns.includes(migrationFrom),
                );
              const fareCents =
                route === undefined ? 0 : Math.round(route.distanceKm * route.passenger.farePerKm);
              const bringHomeCents = destAgent.balance - fareCents;
              if (bringHomeCents >= 0) {
                const yuan = Number((bringHomeCents / 100).toFixed(2));
                const back = await script.pickAndDo(migrationTo, migrationActor, {
                  step: '河湾客运站此地菜单结束暂住返回岭口',
                  match: /结束暂住，从客运站返回岭口/u,
                  amount: `${yuan} 元`,
                });
                if (back.ok) {
                  migrationReturnIssued = true;
                  migrationPhase = 'returned';
                }
              }
            }
          }
        }
      }
    }
  };

  try {
    await script.setupHabits();
    let state = recoverCivCoordinator(ledger.records(), townIds);
    const clock = { startsAt: civ.foundedAt, epochMs: civ.epochMs };
    for (let epoch = 0; epoch < epochs; epoch += 1) {
      await scriptedAt(epoch);
      const step = await runCivEpoch({ clock, towns: handles, ledger, state });
      state = step.state;
    }

    // Read-only observatory check: SHA-256 of every file in the civ directory before and after.
    const digestDirectory = (dir: string): Record<string, string> => {
      const out: Record<string, string> = {};
      const buffer = Buffer.allocUnsafe(1 << 20);
      const walk = (current: string) => {
        for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) =>
          a.name < b.name ? -1 : 1,
        )) {
          const full = join(current, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.isFile()) {
            const hash = createHash('sha256');
            const fd = openSync(full, 'r');
            try {
              for (;;) {
                const read = readSync(fd, buffer, 0, buffer.length, null);
                if (read === 0) break;
                hash.update(buffer.subarray(0, read));
              }
            } finally {
              closeSync(fd);
            }
            out[full.slice(dir.length)] = hash.digest('hex');
          }
        }
      };
      walk(dir);
      return out;
    };
    const before = digestDirectory(root);
    const { observeCivilization } = await import('@aivilization/worker');
    const observation = observeCivilization(root, { scorecard: true });
    const after = digestDirectory(root);
    const observatoryReadOnly = JSON.stringify(before) === JSON.stringify(after);

    // Read final town facts: population, deaths, output, trade flows and contracts.
    const summarizeTown = (run: TownRun) => {
      const stateNow = run.runtime.state;
      const present = civPopulationOf(stateNow.world).present;
      let deaths = 0;
      const deathCauses: Record<string, number> = {};
      const output: Record<string, number> = {};
      const factoryOutputs = new Map<string, Record<string, number>>();
      const addOutputs = (
        target: Record<string, number>,
        produced: Readonly<Record<string, number>>,
      ) => {
        for (const [good, quantity] of Object.entries(produced))
          if (typeof quantity === 'number' && quantity > 0)
            target[good] = (target[good] ?? 0) + quantity;
      };
      forEachCommittedRecord(run.root, (commit: OpenSocietyCommit) => {
        for (const event of commit.worldEvents ?? []) {
          const payload = event.payload as Record<string, unknown>;
          if (event.type === 'AgentDied') {
            deaths += 1;
            const cause = typeof payload.cause === 'string' ? payload.cause : 'unknown';
            deathCauses[cause] = (deathCauses[cause] ?? 0) + 1;
          }
          if (event.type === 'CommodityProduced') {
            const produced = (payload.produced as Record<string, number> | undefined) ?? {};
            addOutputs(output, produced);
          }
          if (event.type === 'FactoryBatchStarted') {
            const session = payload.session as
              | {
                  readonly sessionId?: string;
                  readonly evaluation?: {
                    readonly kind?: string;
                    readonly produced?: Record<string, number>;
                    readonly byproducts?: Record<string, number>;
                    readonly evaluation?: { readonly output?: { readonly quantity?: number } };
                  };
                }
              | undefined;
            if (session?.sessionId !== undefined && session.evaluation !== undefined) {
              const made: Record<string, number> = {};
              if (session.evaluation.kind === 'recipe') {
                addOutputs(made, session.evaluation.produced ?? {});
                addOutputs(made, session.evaluation.byproducts ?? {});
              } else if ((session.evaluation.evaluation?.output?.quantity ?? 0) > 0) {
                const id =
                  (payload.session as { readonly source?: { readonly definitionId?: string } })
                    .source?.definitionId ?? 'product';
                made[id] = session.evaluation.evaluation!.output!.quantity!;
              }
              factoryOutputs.set(session.sessionId, made);
            }
          }
          if (event.type === 'FactoryBatchCompleted') {
            const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : undefined;
            const made = sessionId === undefined ? undefined : factoryOutputs.get(sessionId);
            if (made !== undefined) addOutputs(output, made);
          }
        }
      });
      const tradeState = readInterTownTradeState(stateNow.world);
      const contracts = Object.values(tradeState?.contracts ?? {});
      const completed = contracts.filter(
        (contract) => contract.status === 'arrived' || contract.status === 'settled',
      );
      const goodsCents = completed.reduce((sum, contract) => sum + contract.escrowCents, 0);
      const freightCents = completed.reduce(
        (sum, contract) => sum + (contract.freightCents ?? 0),
        0,
      );
      return {
        townId: run.townId,
        population: present.length,
        alive: present.length,
        deaths,
        deathCauses,
        output,
        m0InitialCents: initialM0[run.townId]!,
        m0FinalCents: stateNow.world.moneySupply,
        trade: {
          offers: Object.keys(tradeState?.offers ?? {}).length,
          completedContracts: completed.length,
          goodsCents,
          freightCents,
          totalCents: goodsCents + freightCents,
          counterparties: [
            ...new Set(
              completed.map((contract) =>
                contract.side === 'buyer' ? contract.sellerTown : contract.buyerTown,
              ),
            ),
          ].sort(),
        },
      };
    };
    const townSummaries = townIds.map((townId) => summarizeTown(towns.get(townId)!));
    const buyerContract = Object.values(
      readInterTownTradeState(towns.get('hewan')!.runtime.state.world)?.contracts ?? {},
    ).find((contract) => contract.side === 'buyer');
    const sellerContract =
      buyerContract === undefined
        ? undefined
        : readInterTownTradeState(towns.get('lingkou')!.runtime.state.world)?.contracts[
            buyerContract.contractId
          ];
    const buyerStatus = buyerContract?.status ?? 'none';
    const sellerStatus = sellerContract?.status ?? 'none';
    const tradeSummary = {
      commodity: buyerContract?.commodity ?? tradeCommodity,
      quantity: buyerContract?.quantity ?? tradeQuantity,
      goodsCents: buyerContract?.escrowCents ?? 0,
      freightCents: buyerContract?.freightCents ?? 0,
      totalCents: buyerContract?.totalCents ?? 0,
      buyerTown: 'hewan',
      sellerTown: 'lingkou',
      buyerEnterpriseId: buyerContract?.buyerEnterpriseId ?? '',
      sellerEnterpriseId: buyerContract?.sellerEnterpriseId ?? '',
      buyerStatus,
      sellerStatus,
      completed: buyerStatus === 'arrived' && sellerStatus === 'settled',
    };
    const migrationReturned =
      migrationActor !== undefined &&
      presentIn(towns.get(migrationFrom)!.runtime.state, migrationActor) &&
      !presentIn(towns.get(migrationTo)!.runtime.state, migrationActor);
    const migration = {
      actorId: migrationActor ?? '',
      fromTown: migrationFrom,
      toTown: migrationTo,
      departed: script.steps.some(
        (entry) => entry.step === '客运站此地菜单暂住迁往河湾' && entry.ok,
      ),
      arrived: migrationArrived,
      returned: migrationReturned,
    };
    return {
      root,
      epochs,
      steps: resultSteps(),
      towns: townSummaries,
      tradeSummary,
      migration,
      gazette: gazetteRead,
      observatoryReadOnly,
      conservation: {
        verified: observation.lamps.CV5 === 'ok',
        failures: [...(observation.details.CV5 ?? [])],
      },
    };
  } finally {
    for (const town of towns.values()) {
      try {
        town.runtime.close();
      } catch {
        // ignore close failure after a failed run
      }
    }
  }
}
