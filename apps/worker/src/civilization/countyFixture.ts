/** The three real towns of a county, run epoch by epoch, for the tests of what passes between them. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CIVILIZATION_2024_G2_ID, civilizationOf } from '@aivilization/content/civilization2024G2';
import { readInterTownTradeState, type InterTownTradeState } from '@aivilization/world';
import { expect } from 'vitest';
import { townLifeFeatures } from '../openSociety/runProfile';
import { OpenSocietyRuntime } from '../openSociety/runtime';
import { auditTown } from '../openSociety/townAudit';
import { openCivLedger, type CivLedger } from './civLedger';
import {
  recoverCivCoordinator,
  runCivEpoch,
  type CivCoordinatorState,
  type CivTownHandle,
} from './epochLoop';
import { openSocietyTownHandle } from './townHandle';
import { createTownManifest } from '../openSociety/testFixtures/manifests';

export const HOUR = 3_600_000;
export const SELLER = 'lingkou';
export const BUYER = 'chengguan';
/** Thousands of bricks, two and a half tonnes each. */
export const BRICKS = 4;
export const PRICE_CENTS = BRICKS * 1_000;
export const SHELF = 20;
export const { definition, towns } = civilizationOf(CIVILIZATION_2024_G2_ID, {
  seed: 'd',
  residentsPerTown: 40,
});
const clock = { startsAt: definition.startsAt, epochMs: definition.epochMs };

const cleanup: (() => void)[] = [];
/** Closes and removes every county a test opened: `afterEach(closeCounties)`. */
export function closeCounties(): void {
  for (const undo of cleanup.splice(0).reverse()) undo();
}

export class County {
  readonly root = mkdtempSync(join(tmpdir(), 'between-towns-'));
  readonly runtimes: Record<string, OpenSocietyRuntime> = {};
  ledger: CivLedger;
  state: CivCoordinatorState;
  private calls = 0;
  /** All three towns, or those a test has something to do with. */
  constructor(readonly members: readonly string[] = Object.keys(towns)) {
    cleanup.push(() => {
      for (const runtime of Object.values(this.runtimes)) runtime.close();
      rmSync(this.root, { recursive: true, force: true });
    });
    for (const id of members)
      this.runtimes[id] = new OpenSocietyRuntime(
        join(this.root, id),
        // Founded whole, as `civ init` founds its members: with their families.
        createTownManifest({ definition: towns[id]!, ...townLifeFeatures(), vitality: true }),
      );
    this.ledger = this.openLedger();
    this.state = recoverCivCoordinator(this.ledger.records(), this.members);
  }
  private openLedger = () =>
    openCivLedger({ genesisHash: 'between-towns', path: join(this.root, 'ledger.jsonl') });
  private handles = (wrap: (handle: CivTownHandle) => CivTownHandle = (one) => one) =>
    Object.entries(this.runtimes).map(([townId, runtime]) =>
      wrap(openSocietyTownHandle({ townId, runtime })),
    );

  town = (id: string) => this.runtimes[id]!;
  now = () => this.state.epoch * HOUR;
  trade = (id: string): InterTownTradeState => readInterTownTradeState(this.town(id).state.world)!;

  async until(hour: number): Promise<void> {
    while (this.state.epoch < hour)
      ({ state: this.state } = await runCivEpoch({
        clock,
        towns: this.handles(),
        ledger: this.ledger,
        state: this.state,
      }));
  }

  /** Until it is so, or until the hour it must be so by. */
  async untilSo(isSo: () => boolean, latest: number): Promise<void> {
    while (!isSo() && this.state.epoch < latest) await this.until(this.state.epoch + 1);
  }

  /** The epoch runs in every town, and everything stops before the ledger hears of it. */
  async stopsBeforeCheckpoint(): Promise<void> {
    const broken = new Error('power cut');
    await expect(
      runCivEpoch({
        clock,
        towns: this.handles((handle) => ({
          ...handle,
          reading: () => {
            throw broken;
          },
        })),
        ledger: this.ledger,
        state: this.state,
      }),
    ).rejects.toBe(broken);
    for (const [id, runtime] of Object.entries(this.runtimes)) {
      runtime.close();
      this.runtimes[id] = new OpenSocietyRuntime(join(this.root, id));
    }
    this.ledger = this.openLedger();
    this.state = recoverCivCoordinator(this.ledger.records(), this.members);
  }

  call(town: string, actorId: string, name: string, args: Record<string, unknown>) {
    const runtime = this.town(town);
    runtime.beginTurn(actorId);
    const answer = runtime.invoke(actorId, {
      name,
      arguments: args,
      requestId: `call-${++this.calls}`,
    });
    if (runtime.state.residents[actorId]?.activeTurnId !== undefined)
      runtime.finishTurn(actorId, { summary: 'done' });
    return answer;
  }
}

export const boss = (runtime: OpenSocietyRuntime, firm: string) =>
  String(runtime.state.world.enterprises[firm]!.ownerAgentId);

/** The brickworks asks ten yuan for a brick over its counter, and the others have heard of it. */
export async function bricksOnTheCounter(
  members?: readonly string[],
): Promise<{ county: County; counterId: string }> {
  const county = new County(members);
  await county.until(9);
  const priced = county.call(SELLER, boss(county.town(SELLER), 'brickworks'), 'set_shop_policy', {
    firm_id: 'brickworks',
    skus: [{ commodity: '砖', retail_price_yuan: 10, target_shelf: SHELF }],
  });
  expect(priced, JSON.stringify(priced)).toMatchObject({ ok: true });
  await county.until(12);
  const [counter] = Object.values(county.trade(BUYER).elsewhere[SELLER]!.counters).filter(
    (one) => one.commodity === '砖',
  );
  expect(counter).toMatchObject({ unitPriceCents: 1_000, left: SHELF });
  return { county, counterId: `${SELLER}/${counter!.offerId}` };
}
export const buys = (
  county: County,
  town: string,
  counterId: string,
  quantity: number,
  also: Readonly<Record<string, unknown>> = {},
) => {
  const bought = county.call(town, boss(county.town(town), 'grocery'), 'market_buy', {
    item_or_offer_id: counterId,
    quantity,
    as_enterprise_id: 'grocery',
    ...also,
  });
  expect(bought, JSON.stringify(bought)).toMatchObject({ ok: true });
};
export const ordersOf = (county: County, town: string) => Object.values(county.trade(town).orders);
export const audits = (county: County) =>
  county.members.flatMap((id) => auditTown(county.town(id), join(county.root, id)));
