/** A town to call the residents' tools in, and hands to set a scene with. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asLocationId } from '@aivilization/sim-core';
import type { TownDefinition } from '@aivilization/world';
import { expect } from 'vitest';
import type { AiToolErr, AiToolOk } from '../aiNative/selfHeal';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenSocietyState } from '../types';

const open: { readonly dir: string; readonly runtime: OpenSocietyRuntime }[] = [];

/** Closes every town booted since the last call; each test file does so after each test. */
export function closeTowns(): void {
  for (const { dir, runtime } of open.splice(0)) {
    runtime.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

export function bootTown(
  options: {
    readonly count?: 40 | 150;
    readonly seed?: string;
    readonly withLife?: boolean;
    readonly definition?: TownDefinition;
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'town-for-tools-'));
  const manifest = createTownManifest(
    options.definition === undefined
      ? {
          profile: 'county-g2',
          count: options.count ?? 150,
          ...(options.seed === undefined ? {} : { seed: options.seed }),
          ...(options.withLife === true ? townLifeFeatures(1) : {}),
        }
      : { definition: options.definition },
  );
  const runtime = new OpenSocietyRuntime(dir, manifest);
  open.push({ dir, runtime });
  return { root: dir, manifest, runtime };
}

let calls = 0;
export const reqId = (prefix: string): string =>
  `${prefix.replace(/[^a-zA-Z0-9_-]/gu, '-')}-${++calls}`;

export function callTool(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
) {
  runtime.beginTurn(actorId);
  const answer = runtime.invoke(actorId, { requestId: reqId(name), name, arguments: args });
  return answer as unknown as AiToolOk | AiToolErr;
}

export const adultsOf = (runtime: OpenSocietyRuntime, but: readonly string[] = []): string[] =>
  Object.keys(runtime.state.world.agents)
    .filter(
      (id) =>
        !but.includes(id) &&
        runtime.state.residents[id]?.gone === undefined &&
        legalCapacityOf(runtime.state, id) === 'full',
    )
    .sort((a, b) => a.localeCompare(b, 'en'));

export function setState(runtime: OpenSocietyRuntime, next: OpenSocietyState): void {
  (runtime as unknown as { journal: { current: OpenSocietyState } }).journal.current = next;
}

type World = OpenSocietyState['world'];
const changeAgent = (
  runtime: OpenSocietyRuntime,
  id: string,
  change: (agent: World['agents'][string]) => Partial<World['agents'][string]>,
): void => {
  const agent = runtime.state.world.agents[id]!;
  Object.assign(runtime.state.world, {
    agents: { ...runtime.state.world.agents, [id]: { ...agent, ...change(agent) } },
  });
};
const plus = (stock: Readonly<Record<string, number>>, good: string, quantity: number) => ({
  ...stock,
  [good]: (stock[good] ?? 0) + quantity,
});

export const moveTo = (runtime: OpenSocietyRuntime, id: string, placeId: string): void =>
  changeAgent(runtime, id, () => ({ locationId: asLocationId(placeId) }));

export const giveGoods = (
  runtime: OpenSocietyRuntime,
  id: string,
  good: string,
  quantity: number,
): void =>
  changeAgent(runtime, id, ({ inventory }) => ({ inventory: plus(inventory, good, quantity) }));

export function giveCash(runtime: OpenSocietyRuntime, id: string, cents: number): void {
  changeAgent(runtime, id, ({ balance }) => ({ balance: balance + cents }));
  Object.assign(runtime.state.world, { moneySupply: runtime.state.world.moneySupply + cents });
}

export function giveFirmGoods(
  runtime: OpenSocietyRuntime,
  id: string,
  good: string,
  quantity: number,
): void {
  const { enterprises } = runtime.state.world;
  const firm = enterprises[id]!;
  Object.assign(runtime.state.world, {
    enterprises: {
      ...enterprises,
      [id]: { ...firm, inventory: plus(firm.inventory, good, quantity) },
    },
  });
}

/** Every cent in the town, wherever it is held. */
export const totalMoneyCents = ({ world: w }: OpenSocietyState): number => {
  const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);
  return (
    (w.treasury ?? 0) +
    sum(Object.values(w.agents).map((one) => one.balance)) +
    sum(Object.values(w.enterprises).map((one) => one.balance)) +
    (w.bank === undefined ? 0 : w.bank.balance + sum(Object.values(w.bank.deposits))) +
    sum(Object.values(w.marketPools).map((one) => one.currencyReserve))
  );
};

/** Lets time pass up to an instant, a quarter of a day at a time. */
export function advanceTo(runtime: OpenSocietyRuntime, at: number, label: string): void {
  for (let step = 0; runtime.state.world.clock.now < at; step += 1) {
    const before = runtime.state.world.clock.now;
    const passed = runtime.advanceTime(Math.min(6 * 3_600_000, at - before), `${label}-${step}`);
    expect(passed.ok, passed.error).toBe(true);
    expect(runtime.state.world.clock.now).toBeGreaterThan(before);
  }
}
