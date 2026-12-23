/** The longest agreement several people can be asked to sign is read whole by each of them. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { OpenSocietyRuntime } from '@aivilization/worker';
import { foundingManifest } from '../operator/founding';
import { layoutResidentBrief } from './residentBrief';

test('eight people and twenty-four rows fit in what each of them reads', () => {
  const root = mkdtempSync(join(tmpdir(), 'longest-table-'));
  const town = new OpenSocietyRuntime(root, foundingManifest({ count: '40' }));
  try {
    const { lifeCourse, world } = town.state;
    const people = Object.keys(world.agents)
      .filter((id) => lifeCourse?.residents[id]?.stage === 'adult')
      .sort()
      .slice(0, 8);
    const [proposer, ...others] = people as [string, ...string[]];
    for (const id of people)
      Object.assign(town.state.world.agents[id]!, { locationId: 'county-gate' });
    const words = '这笔钱大家轮着用，先说好，后不争。'.repeat(23).slice(0, 380);
    const payments = Array.from({ length: 24 }, (_, index) => ({
      from_person: people[index % 8]!,
      to_person: people[(index + 1 + Math.floor(index / 8)) % 8]!,
      amount_yuan: 1234.56 + index,
      due_time: `${10 + index} 天后`,
      every_days: 30,
      times: 2,
    }));
    town.beginTurn(proposer);
    const offered = town.invoke(proposer, {
      name: 'propose_agreement',
      arguments: { template: 'joint', to_person: others.join('、'), text: words, payments },
      requestId: 'longest',
    });
    town.finishTurn(proposer, { summary: '提了' });
    expect(offered.ok, JSON.stringify(offered)).toBe(true);
    for (const id of others) {
      town.beginTurn(id);
      const context = town.context(id) as Readonly<Record<string, unknown>>;
      const { text } = layoutResidentBrief({ mode: 'wake', context, limitTokens: 10_000 });
      town.finishTurn(id, { summary: '看了' });
      expect(text).toContain(words);
      expect(/付款表：(.*?)。镇上算的合计/u.exec(text)?.[1]?.split('；')).toHaveLength(24);
      expect(text).toContain('answer="accept"');
      expect(text).toContain('每个人重新签');
    }
  } finally {
    town.close();
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
