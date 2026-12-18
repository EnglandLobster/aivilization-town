/**
 * Body survival settles all residents needing a meal or sleep at one instant through their
 * ordinary world commands, but records the family in one journal commit per instant. The commit
 * must carry every resident's events in order, replay to the same town and keep the single-resident
 * result shape the loop checks read.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { isAgentOnOutwork, isResidentPresent } from '@aivilization/world';
import { digest } from '../journal';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { initialOpenSocietyState } from '../state';

const HOUR_MS = 3_600_000;
const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

describe('body settlement commits', () => {
  test('meals and sleep for several residents at one instant batch into one commit each and replay', () => {
    const life = townV2LifeFeatures(1);
    const base = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'body-settlement-batch',
      body: life.body,
      routines: life.routines,
      interrupts: life.interrupts,
      readableTime: life.readableTime,
    });
    const initial = initialOpenSocietyState(base);
    const now = initial.world.clock.now;
    const ids = Object.keys(initial.world.agents)
      .filter(
        (id) =>
          initial.lifeCourse?.residents[id]?.brain !== 'none' &&
          initial.world.transitByAgent?.[id] === undefined &&
          !isAgentOnOutwork(initial.world, id) &&
          isResidentPresent(initial.world, id) &&
          (initial.world.activityTimeByAgent[id]?.availableAt ?? now) <= now &&
          initial.world.residentRest?.activeByActor[id] === undefined &&
          initial.world.agents[id]?.locationId !== null,
      )
      .slice(0, 2);
    expect(ids).toHaveLength(2);
    const agents = { ...base.initialWorld.agents };
    for (const id of ids) {
      const agent = agents[id]!;
      agents[id] = {
        ...agent,
        physiology: { ...agent.physiology, energy: 22, satiety: 10, health: 100 },
        inventory: { ...agent.inventory, 大米: 5 },
      };
    }
    const manifest = {
      ...base,
      initialWorld: { ...base.initialWorld, agents },
    };
    const root = mkdtempSync(join(tmpdir(), 'body-settlement-batch-'));
    clean.push(() => rmSync(root, { recursive: true, force: true }));
    const runtime = new OpenSocietyRuntime(root, manifest);
    clean.push(() => runtime.close());

    expect(runtime.advanceTime(HOUR_MS, 'body-batch-hour').ok).toBe(true);
    const commits = runtime.journal.commits;
    const meal = commits.find((commit) => commit.capability === 'body.daily-meal');
    const sleep = commits.find((commit) => commit.capability === 'body.sleep');
    expect(meal?.requestId).toBe(`body-meals:${meal?.at}`);
    expect(sleep?.requestId).toBe(`body-sleeps:${sleep?.at}`);
    const residentIds = (commit: typeof meal) =>
      (
        commit?.result as {
          data?: { residentId?: string; residents?: readonly { residentId: string }[] };
        }
      )?.data;
    const mealData = residentIds(meal);
    const sleepData = residentIds(sleep);
    expect(mealData?.residents?.map((entry) => entry.residentId)).toEqual(
      expect.arrayContaining(ids),
    );
    expect(sleepData?.residents?.map((entry) => entry.residentId)).toEqual(
      expect.arrayContaining(ids),
    );

    const live = digest(runtime.state);
    expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
    runtime.close();
    const reopened = new OpenSocietyRuntime(root, manifest);
    clean.push(() => reopened.close());
    expect(digest(reopened.state)).toBe(live);
  }, 30_000);
});
