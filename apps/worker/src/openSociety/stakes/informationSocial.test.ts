/**
 * Information made social (owner-approved 2026-12-12; scripted evidence): overhearing-v1 and
 * stakes-feed-v1 switched on by a definition's `gen2` clauses.
 *
 * - Words said face to face reach the others awake at the place; a sleeper hears nothing; a
 *   whisper shows bystanders that it happened and no words; the record replays byte for byte.
 * - A stake party is chosen by an objective relation (the other side of a debt, a seller of the
 *   same good); the feed lists their public acts since the resident's last wake, nobody else's.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { asLocationId } from '@aivilization/sim-core';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import type { TownDefinition } from '@aivilization/world';
import { stableJson } from '../journal';
import { createOpenSocietyManifest, serializableWorldPolicy } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import { TOWN_BODY_TERMS } from '../townBodyTerms';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const GEN2: TownDefinition = {
  ...TOWN_DEFINITION_V0,
  id: 'information-social-test',
  gen2: {
    version: 'gen2-v1',
    overhearing: { version: 'overhearing-v1', maxOverhearers: 6, maxShown: 8 },
    stakesFeed: { version: 'stakes-feed-v1', maxLines: 12, maxItems: 12 },
  },
};

function town(definition: TownDefinition = GEN2, count = 4) {
  const root = mkdtempSync(join(tmpdir(), 'information-social-'));
  roots.push(root);
  const base = createOpenSocietyManifest({
    definition,
    count,
    seed: 'information-social',
    simulationId: 'information-social',
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    interrupts: TOWN_BODY_TERMS.interrupts,
    publicRegistries: true,
    marketStreet: true,
    nearby: true,
    residentMemory: true,
  });
  const world = {
    ...base.initialWorld,
    agents: Object.fromEntries(
      Object.entries(base.initialWorld.agents).map(([id, agent]) => [
        id,
        { ...agent, locationId: asLocationId('workshop'), job: null },
      ]),
    ),
  };
  const runtime = new OpenSocietyRuntime(root, {
    ...base,
    initialWorld: world,
    worldPolicies: serializableWorldPolicy(base.seed, world, base.rhythm),
  });
  runtimes.push(runtime);
  const ids = base.residents.map((resident) => resident.id);
  let ordinal = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, {
      name,
      arguments: args,
      requestId: `social-${++ordinal}`,
    });
    runtime.finishTurn(actor, { summary: '' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result;
  };
  return { root, runtime, ids, call };
}

test('words said here are heard by the others awake here; a whisper only by the named', () => {
  const t = town();
  const [a, b, c, d] = t.ids as [string, string, string, string];
  expect(t.runtime.manifest.enabledG2Features).toEqual(['overhearing-v1', 'stakes-feed-v1']);
  // d sleeps at the workshop: no words reach a sleeper.
  t.call(d, 'world.sleep', { durationSeconds: 3_600 });
  t.call(a, 'nearby.speak', { recipientIds: [b], content: '明天米要涨价。' });
  t.call(a, 'nearby.speak', { recipientIds: [b], content: '别告诉别人。', whisper: true });
  const heard = t.runtime.context(c) as unknown as {
    overheard: { items: { text: string }[]; total: number };
  };
  expect(heard.overheard.total).toBe(2);
  const texts = heard.overheard.items.map((item) => item.text).join('\n');
  expect(texts).toContain('明天米要涨价');
  expect(texts).toContain('低声说了话');
  expect(texts).not.toContain('别告诉别人');
  expect(
    (t.runtime.context(d) as unknown as { overheard: { total: number } }).overheard.total,
  ).toBe(0);
  // Read back: the bystander reads the words said aloud and not the whisper's.
  const speech = t.call(c, 'nearby.speech').data as { items: { content: string }[] };
  expect(speech.items.map((item) => item.content)).toEqual(['', '明天米要涨价。']);
  // The recipient of the whisper reads it whole.
  const own = t.call(b, 'nearby.speech').data as { items: { content: string }[] };
  expect(own.items.map((item) => item.content)).toContain('别告诉别人。');
  // Replay: the statements and who stood beside them come back byte for byte.
  const live = stableJson(t.runtime.state.inPerson);
  t.runtime.close();
  runtimes.splice(runtimes.indexOf(t.runtime), 1);
  const reopened = new OpenSocietyRuntime(t.root);
  runtimes.push(reopened);
  expect(stableJson(reopened.state.inPerson)).toBe(live);
});

test('naming a table of more than three: the first three are spoken to, the rest hear it, none refused', () => {
  const t = town(GEN2, 6);
  const [a, b, c, d, e, f] = t.ids as [string, string, string, string, string, string];
  // f sleeps at the workshop: named, but a sleeper hears nothing.
  t.call(f, 'world.sleep', { durationSeconds: 3_600 });
  const said = t.call(a, 'nearby.speak', { recipientIds: [b, c, d, e, f], content: '各位好。' })
    .data as {
    recipientIds: string[];
    overheardBy: string[];
    alsoHeard: string[];
    asleepDidNotHear: string[];
  };
  expect(said.recipientIds).toEqual([b, c, d]);
  expect(said.alsoHeard).toEqual([e]);
  expect(said.asleepDidNotHear).toEqual([f]);
  expect(said.overheardBy).toEqual([e]);
  const heard = t.runtime.context(e) as unknown as { overheard: { items: { text: string }[] } };
  expect(heard.overheard.items.map((item) => item.text).join('\n')).toContain('各位好');
  // Without overhearing the cap stays a refusal (no place for the rest to hear it).
  const off = town({ ...TOWN_DEFINITION_V0, id: 'information-social-off' }, 5);
  off.runtime.beginTurn(off.ids[0]!);
  const refused = off.runtime.invoke(off.ids[0]!, {
    name: 'nearby.speak',
    arguments: { recipientIds: off.ids.slice(1), content: '各位好。' },
    requestId: 'social-off-1',
  });
  expect(refused.error).toBe('too-many-recipients');
});

test('without the gen2 clause the words stay between speaker and recipients, bytes as before', () => {
  const t = town({ ...TOWN_DEFINITION_V0, id: 'information-social-off' });
  const [a, b, c] = t.ids as [string, string, string];
  t.call(a, 'nearby.speak', { recipientIds: [b], content: '明天米要涨价。' });
  const statement = Object.values(t.runtime.state.inPerson!.statements)[0]!;
  expect('overheardBy' in statement).toBe(false);
  expect('overheard' in (t.runtime.context(c) as unknown as object)).toBe(false);
  expect('stakesFeed' in (t.runtime.context(c) as unknown as object)).toBe(false);
});

test('a stake party is chosen by relation, and the feed lists only their public acts since the last wake', () => {
  const t = town();
  const [a, b, c] = t.ids as [string, string, string];
  // a asks b for money: b owes a, so a is b's stake party and b is a's.
  t.call(a, 'payments.request', { id: 'pr-1', payers: [b], amountEach: 30, description: '茶钱' });
  const stakes = t.runtime.context(b) as unknown as {
    stakes: { lines: { text: string }[] };
    stakesFeed: { items: { text: string; partyId: string }[] };
  };
  expect(stakes.stakes.lines.map((line) => line.text).join('\n')).toMatch(/你欠 .*30 元：茶钱/u);
  // a and c both post in public; only a is b's stake party.
  t.call(c, 'spaces.create', {
    id: 'square',
    title: '广场',
    visibility: 'public',
    posting: 'everyone',
  });
  t.call(a, 'files.create', { spaceId: 'square', path: 'a.md', content: '我收茶钱只收现金' });
  t.call(c, 'files.create', { spaceId: 'square', path: 'c.md', content: '今天天气好' });
  const feed = (t.runtime.context(b) as unknown as typeof stakes).stakesFeed.items;
  expect(feed.map((item) => item.partyId)).toEqual([a]);
  expect(feed[0]!.text).toContain('我收茶钱只收现金');
});

test('the generation-2 fishbowl founds with overhearing, the stakes feed and the contact book', () => {
  const g2 = COUNTY_TOWN_2024_G2_DEFINITION;
  expect(g2.gen2?.overhearing?.version).toBe('overhearing-v1');
  expect(g2.gen2?.stakesFeed?.version).toBe('stakes-feed-v1');
  // Direct messages only to people met or introduced (contact-book-v1, from county-v2b).
  expect(g2.w2b?.information?.['contact-book-v1']).toBeDefined();
});
