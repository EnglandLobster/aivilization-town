/**
 * opening-tenure-v1 pins: the fishbowl opens with every home titled, its one tenancy founded as an
 * accepted rent agreement, and the town's land rent collected at each due instant into the
 * treasury (or a breach and a debt), replayed exactly; a change of residence needs a right to live
 * there on every path (residence-permit-v1).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { propertyRegistryOf } from '@aivilization/world';
import { digest, verifyOpenSocietyJournal } from '../journal';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const step of clean.splice(0)) step();
});

function fishbowl() {
  const root = mkdtempSync(join(tmpdir(), 'g2-tenure-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 's0',
    ...townV2LifeFeatures(1),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  let open = true;
  clean.push(() => open && runtime.close());
  return {
    root,
    runtime,
    close: () => {
      runtime.close();
      open = false;
    },
  };
}

test('the fishbowl opens titled, with its tenancy; land rent is collected at its instant and replays', () => {
  const { root, runtime, close } = fishbowl();
  const tenure = runtime.manifest.townDefinition!.gen2!.tenure!;
  const records = propertyRegistryOf(runtime.state.world).records;
  expect(Object.keys(records)).toHaveLength(tenure.titles.length);
  for (const title of tenure.titles)
    expect(records[`property:building-title:${title.parcelId}`]?.holderId).toBe(title.holderId);
  const tenancy = tenure.tenancies[0]!;
  expect(runtime.state.agreements!.agreements[tenancy.id]?.status).toBe('accepted');
  const arrears = runtime.state.agreements!.obligations[tenancy.arrearsObligationId!]!;
  expect(arrears.content).toEqual({ kind: 'money', amountCents: 2 * tenancy.monthlyRent });

  const lease = Object.values(runtime.state.w1!.leases.leases)
    .filter((l) => l.lessorId === 'public')
    .sort((a, b) => a.due.firstDueAt - b.due.firstDueAt)[0]!;
  while (runtime.state.world.clock.now < lease.due.firstDueAt)
    expect(runtime.advanceTime(6 * 3_600_000, `t-${runtime.state.world.clock.now}`).ok).toBe(true);
  // The advance stopped at the due instant and the rent was decided there, once.
  const facts = runtime.state.w1!.leases.rentFacts.filter((f) => f.leaseId === lease.leaseId);
  expect(facts).toEqual([
    expect.objectContaining({
      amount: lease.rentPerPeriod,
      dueAt: lease.due.firstDueAt,
      paid: true,
    }),
  ]);
  expect(runtime.state.w1!.lastRentCheckpointAt).toBe(lease.due.firstDueAt);
  const live = digest(runtime.state);
  close();
  expect(verifyOpenSocietyJournal(root).stateDigest).toBe(live);
}, 120_000);

test('a change of residence needs a title, a tenancy in force or family there, on every path', () => {
  const { runtime } = fishbowl();
  const w = runtime.state.world;
  const permit = runtime.manifest.townDefinition!.society.housing.assignment.permit!;
  const tenancy = runtime.manifest.townDefinition!.gen2!.tenure!.tenancies[0]!;
  // A resident standing in a residence block where they hold nothing and have no family.
  const kinOf = (id: string) =>
    new Set(
      [
        ...Object.values(runtime.state.households!.kin),
        ...Object.values(runtime.state.households!.partnerships),
      ]
        .filter((g) => g.memberIds.includes(id))
        .flatMap((g) => g.memberIds),
    );
  const mover = tenancy.tenantId;
  const own = w.agents[mover]!.residenceLocationId;
  const target = permit.homes
    .map((home) => home.locationId)
    .filter((loc) => loc !== own)
    .find(
      (loc) =>
        !Object.values(w.agents).some(
          (a) => a.residenceLocationId === loc && kinOf(mover).has(a.agentId),
        ) &&
        !Object.values(propertyRegistryOf(w).records).some(
          (r) =>
            r.holderId === mover &&
            permit.homes.some((h) => h.parcelId === r.parcelId && h.locationId === loc),
        ),
    )!;
  const call = (actorId: string, locationId: string) => {
    runtime.beginTurn(actorId);
    try {
      return runtime.invoke(actorId, {
        requestId: `move-${actorId}-${locationId}`,
        name: 'world.choose_residence',
        arguments: { locationId },
      });
    } finally {
      runtime.finishTurn(actorId, { summary: 'pin' });
    }
  };
  // Put the mover there (as if they had walked) and ask the world directly, as the command tree would.
  (runtime.state.world.agents[mover] as { locationId: string }).locationId = target;
  const refused = call(mover, target);
  expect(refused.ok).toBe(false);
  expect(JSON.stringify(refused)).toContain('residence-not-permitted');
  expect(runtime.state.world.agents[mover]!.residenceLocationId).toBe(own);
}, 60_000);
