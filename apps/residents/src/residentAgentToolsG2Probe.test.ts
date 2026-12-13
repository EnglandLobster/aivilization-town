/**
 * Regression (live-run-1 harness probe): what a small model naturally wrote with the generation-2
 * tools, run through the adapter against a real county-g2 town. Each case was refused or misread
 * in the first live run: a habit in plain words, a note without a key, money given to a creditor
 * of exactly the debt (it paid nothing off), and words said to someone standing next to the speaker
 * (sent as a private message and refused for want of a contact).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createTownManifest, OpenSocietyRuntime, townV2LifeFeatures } from '@aivilization/worker';
import { executeG2Tool } from './residentAgentToolsG2';
import type { TownConnection } from './townConnection';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test(
  'natural gen2 calls: habit, keyless note, repaying by give, saying to someone here',
  { timeout: 180_000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'g2-probe-'));
    roots.push(dir);
    const runtime = new OpenSocietyRuntime(
      dir,
      createTownManifest({ profile: 'county-g2', count: 40, ...townV2LifeFeatures(1) }),
    );
    try {
      const run = async (actor: string, name: string, args: Record<string, unknown>) => {
        const outcome = await executeG2Tool(
          name,
          args,
          { actorId: actor } as unknown as TownConnection,
          (request) => Promise.resolve(runtime.invoke(actor, request)),
        );
        return { ...outcome, data: JSON.parse(outcome.content) as Record<string, unknown> };
      };
      const debt = Object.values(runtime.state.agreements!.obligations).find(
        (o) => o.status === 'open' && o.content.kind === 'money',
      )!;
      const debtor = debt.debtorId;
      runtime.beginTurn(debtor);
      const habit = await run(debtor, 'habit', {
        action: 'set',
        kind: 'sleep',
        at: '22:00',
        until: '06:30',
      });
      expect(habit.ok, habit.content).toBe(true);
      const note = await run(debtor, 'note', { key: '计划', text: '明天去面馆问工作' });
      expect(note.ok, note.content).toBe(true);
      // Round 3: a key alone is how a resident reads a page back.
      const read = await run(debtor, 'note', { key: '计划' });
      expect(read.ok, read.content).toBe(true);
      expect(read.content).toContain('明天去面馆问工作');
      const yuan = debt.content.kind === 'money' ? debt.content.amountCents / 100 : 0;
      const give = await run(debtor, 'give', {
        to: debt.creditorId,
        amount: `${yuan} 元`,
        note: '还账',
      });
      expect(give.ok, give.content).toBe(true);
      // The town decides it (gen2 routing), at no cost to the resident's call budget.
      expect(runtime.state.agreements!.obligations[debt.id]!.status).toBe('fulfilled');
      runtime.finishTurn(debtor, { summary: '还了' });

      // A commute habit names the resident's own job without writing it (live run 2).
      const worker = Object.entries(runtime.state.world.agents).find(([, a]) => a.job !== null)!;
      runtime.beginTurn(worker[0]);
      const commute = await run(worker[0], 'habit', {
        action: 'set',
        kind: 'commute-work',
        at: '07:00',
        until: '15:00',
        place: worker[1].locationId,
      });
      expect(commute.ok, commute.content).toBe(true);
      runtime.finishTurn(worker[0], { summary: '定了上班习惯' });

      // Two residents at the same place: say with to is said to the face, with no contact needed.
      const byPlace = new Map<string, string[]>();
      for (const [id, agent] of Object.entries(runtime.state.world.agents))
        if (agent.locationId)
          byPlace.set(agent.locationId, [...(byPlace.get(agent.locationId) ?? []), id]);
      const [speaker, listener] = [...byPlace.values()].find((ids) => ids.length >= 2)!;
      runtime.beginTurn(speaker!);
      const said = await run(speaker!, 'say', { to: listener, text: '你好，我是邻居。' });
      expect(said.ok, said.content).toBe(true);
      expect((said.data.data as { recipientIds?: string[] }).recipientIds).toEqual([listener]);
      runtime.finishTurn(speaker!, { summary: '打了招呼' });
    } finally {
      runtime.close();
    }
  },
);
