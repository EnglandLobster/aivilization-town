/**
 * The experiment substrate's founding facts (track ④): the fishbowl opens with its obligations on
 * the ordinary loan book and no money moving; each settles at its due instant from the debtor's
 * cash or as a breach that stays owed; the stakes ledger shows both sides; and a replay from
 * genesis reproduces the live state byte for byte.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { digest, verifyOpenSocietyJournal } from '../journal';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { stakesFor, stakesLines } from './stakes';
import { moodSocialByAgent, unmetNeedsOf } from './moodSocial';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const step of clean.reverse()) step();
  clean.length = 0;
});

test('fishbowl obligations: on the book at founding, settled at their due instants, replayed exactly', () => {
  const root = mkdtempSync(join(tmpdir(), 'g2-substrate-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({ profile: 'county-g2', count: 40, seed: 's1' });
  const obligations = manifest.townDefinition!.gen2!.circumstances!.obligations;
  const founded = Object.fromEntries(
    manifest.townDefinition!.founding.population.kind === 'explicit'
      ? manifest.townDefinition!.founding.population.residents.map((r) => [r.id, r.balance])
      : [],
  );
  const runtime = new OpenSocietyRuntime(root, manifest);
  let open = true;
  clean.push(() => open && runtime.close());

  // Founding books every obligation as an agreements-v1 obligation and moves no money.
  const book = runtime.state.agreements!.obligations;
  const opening = Object.values(book).filter((o) => o.source.kind === 'opening');
  expect(opening.map((o) => o.id).sort()).toEqual(obligations.map((o) => o.contractId).sort());
  // opening-tenure-v1: the rest is the opening tenancy's own rent agreement (h12 rents from h14).
  const tenancy = manifest.townDefinition!.gen2!.tenure!.tenancies[0]!;
  expect(
    Object.values(book).every(
      (o) =>
        o.source.kind === 'opening' ||
        (o.source.kind === 'agreement' && o.source.id === tenancy.id),
    ),
  ).toBe(true);
  for (const [id, balance] of Object.entries(founded))
    expect(runtime.state.world.agents[id]!.balance, id).toBe(balance);

  const day = 86_400_000;
  const end = 6 * day;
  while (runtime.state.world.clock.now < end) {
    const step = Math.min(day / 4, end - runtime.state.world.clock.now);
    expect(runtime.advanceTime(step, `g2-${runtime.state.world.clock.now}`).ok).toBe(true);
  }
  // Past their grace, every due obligation is met or a default fact, never silently dropped.
  const grace = 24 * 3_600_000;
  const due = obligations.filter((o) => o.dueAt + grace <= end);
  expect(due.length).toBeGreaterThan(3);
  const after = runtime.state.agreements!.obligations;
  for (const obligation of due) {
    const o = after[obligation.contractId]!;
    if (o.status === 'defaulted') {
      expect(o.defaultedAt).toBeDefined();
      const ledger = stakesFor(runtime.state, runtime.manifest, obligation.debtorId)!;
      const line = stakesLines(ledger).find((text) => text.includes(obligation.label))!;
      expect(line).toContain('已到期未清');
    } else expect(o.status).toBe('fulfilled');
  }
  // Obligations not yet due stay on both parties' ledgers.
  const later = obligations.find((o) => o.dueAt > end)!;
  expect(
    stakesFor(runtime.state, runtime.manifest, later.creditorId)!.owedToMe.map((d) => d.contractId),
  ).toContain(later.contractId);

  const live = digest(runtime.state);
  runtime.close();
  open = false;
  expect(verifyOpenSocietyJournal(root).stateDigest).toBe(live);
}, 240_000);

test('living-needs-v1: things wear out on their dates and an unmet need reaches resident-mood-v3', () => {
  const root = mkdtempSync(join(tmpdir(), 'g2-needs-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 's1',
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const definition = manifest.townDefinition!;
  const needs = definition.gen2!.needs!;
  // The opening has clothes, shoes, sundries and home furnishings in use: nothing is missing.
  const adults = Object.keys(runtime.state.residents).filter(
    (id) => runtime.state.lifeCourse?.residents[id]?.stage === 'adult',
  );
  expect(adults.length).toBeGreaterThan(0);
  for (const id of adults) expect(unmetNeedsOf(runtime.state, needs, id)).toEqual([]);
  const social = moodSocialByAgent(runtime.state, manifest, definition)!;
  expect(social[adults[0]!]!.unmetNeeds).toBe(0);
  // The first adult whose month's sundries run out: the day after, that need is unmet.
  const lastSundries = (id: string) =>
    Math.max(
      ...(runtime.state.world.agents[id]!.durableGoods ?? [])
        .filter((lot) => lot.commodityName === '日用品' || lot.commodityName === '日化用品')
        .map((lot) => lot.expiresAt),
    );
  const someone = [...adults].sort((a, b) => lastSundries(a) - lastSundries(b))[0]!;
  for (let i = 0; runtime.state.world.clock.now <= lastSundries(someone); i += 1)
    runtime.advanceTime(6 * 3_600_000, `wear-${i}`);
  expect(
    unmetNeedsOf(runtime.state, needs, someone).some((category) => category.id === 'hygiene'),
  ).toBe(true);
  expect(
    moodSocialByAgent(runtime.state, manifest, definition)![someone!]!.unmetNeeds,
  ).toBeGreaterThan(0);
}, 120_000);
