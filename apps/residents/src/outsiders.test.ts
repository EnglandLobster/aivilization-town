/**
 * What the loops and the rehearsal do not reach: a full run, an empty town, a stopped one opened
 * again.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OpenSocietyRuntime } from '@aivilization/worker';
import { expect, test } from 'vitest';
import { foundingManifest } from './operator/founding';
import { askOutsiders, comes, populationLimitOf } from './outsiders';

const HOUR = 3_600_000;

test('at the limit of the run nobody is asked; whoever came and whoever left is still so when the town is opened again', async () => {
  const root = mkdtempSync(join(tmpdir(), 'outsiders-'));
  try {
    const manifest = foundingManifest({ count: '40' });
    let town = new OpenSocietyRuntime(root, manifest);
    expect(populationLimitOf(town)).toBe(60);
    const asked: string[] = [];
    const ask = (_: string, brief: string, id: string) => {
      asked.push(id);
      expect(brief).not.toMatch(/上限|名额/u);
      return Promise.resolve('搬');
    };
    // By day only: nobody is set down at the gate in the night.
    await askOutsiders({ runtime: town, populationLimit: 41, ask });
    expect(asked).toEqual([]);
    for (let half = 0; half < 16; half += 1) town.advanceTime(HOUR / 2, `morning-${half}`);
    await askOutsiders({ runtime: town, populationLimit: 41, ask });
    expect(asked).toHaveLength(1);
    const [one] = asked as [string];
    expect(town.state.world.agents[one]).toMatchObject({ job: null, residenceLocationId: null });

    town.beginTurn(one);
    const left = town.invoke(one, {
      name: 'civic_governance',
      arguments: { action: 'leave_town' },
      requestId: 'leave',
    });
    expect(left.ok, JSON.stringify(left)).toBe(true);
    const { moneySupply, agents } = town.state.world;
    expect(agents[one]).toBeUndefined();
    town.close();
    town = new OpenSocietyRuntime(root, manifest);
    expect(town.state.world.moneySupply).toBe(moneySupply);
    expect(Object.keys(town.state.world.agents)).toEqual(Object.keys(agents));
    expect(town.state.residents[one]?.gone?.cause).toBe('left-town');
    town.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an answer is yes or no, and anything else is not read as either', () => {
  expect(['搬', '「搬」', '不搬。', '**不搬**', '搬不搬都行', ''].map(comes)).toEqual([
    true,
    true,
    false,
    false,
    undefined,
    undefined,
  ]);
});
