/**
 * Scale track S3: a town definition's `scale` part sets the policy bounds that depend on how large
 * the town's money and population are. A town priced in yuan (court payments of 50,000, office
 * salaries of 2,000 a day, a 150 fare) founds, runs, reopens and replays on the scaled versions
 * (town-courts-v2, public-offices-v2, town-transit-v2, public-services-v2, its material caps);
 * decisions are checked against the scaled bounds; town consistency refuses a world whose recorded
 * policy or grant is not the one its definition gives, in either direction. v0 records no scale and
 * keeps its v1 versions and bounds, which the v0 pins prove byte for byte.
 *
 * Mechanism evidence only: scripted residents, no model. Not run evidence.
 */
import { residentWrittenArguments } from './units/residentMoney';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import {
  PUBLIC_COURTS_GRANT,
  PUBLIC_OFFICES_POLICY,
  TOWN_COURTS_POLICY,
  townCourtsPolicy,
} from '@aivilization/governance';
import { PUBLIC_SERVICES_POLICY, PUBLIC_TRANSIT_POLICY } from '@aivilization/society';
import {
  assertTownDefinition,
  townDefinitionDigest,
  type TownDefinition,
} from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { digest, verifyOpenSocietyJournal } from './journal';
import { openWorldPolicies } from './manifest';
import { createTownManifest, TOWN_INTERDEPENDENT_PROFILE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { assertTownConsistency } from './townConsistency';
import type { OpenSocietyManifest } from './types';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});

const v0 = TOWN_DEFINITION_V0;
const SCALE = {
  courts: { maxOrderedPayment: 8_000_000 },
  offices: { maxSalaryPerDay: 500_000 },
  transit: { maxFare: 30_000 },
  publicServices: { maxWagePerHour: 200_000, maxCareFeePerHour: 150_000 },
  materials: { maxStocks: 12_000, maxJobs: 30_000 },
};
/** v0 with yuan-scale institutions: none of these terms is within v0's v1 bounds. */
const INSTITUTIONS = {
  ...v0.institutions,
  courts: { ...v0.institutions.courts!, maxOrderedPayment: 5_000_000 },
  transit: { ...v0.institutions.transit!, fare: 15_000 },
  offices: v0.institutions.offices!.map((office) => ({ ...office, salaryPerDay: 200_000 })),
};
const YUAN_TOWN: TownDefinition = {
  ...v0,
  id: 'yuan-scale-test-v1',
  institutions: INSTITUTIONS,
  scale: SCALE,
};

function found(definition: TownDefinition = YUAN_TOWN) {
  return createTownManifest({
    profile: TOWN_INTERDEPENDENT_PROFILE,
    definition,
    count: 8,
    districts: 2,
    seed: 'yuan-scale',
    publicPayments: true,
    publicOffices: true,
    courts: true,
    transit: true,
    publicServices: true,
  });
}
function open(manifest?: OpenSocietyManifest, root = mkdtempSync(join(tmpdir(), 'yuan-scale-'))) {
  if (manifest) cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  return { root, runtime };
}
const policiesOf = (m: OpenSocietyManifest, definition: TownDefinition) =>
  openWorldPolicies(m.seed, m.initialWorld, m.rhythm, m.canonicalPolicyContinuation, definition);

describe('definition-scaled policy bounds', () => {
  test('v0 has no scale; a scaled definition is valid and its terms need the scale', () => {
    expect(v0.scale).toBeUndefined();
    expect(Object.keys(v0)).not.toContain('scale');
    expect(() => assertTownDefinition(YUAN_TOWN)).not.toThrow();
    // The same yuan terms without the scale are outside the v1 bounds.
    const unscaled: TownDefinition = { ...v0, id: 'yuan-unscaled', institutions: INSTITUTIONS };
    expect(() => assertTownDefinition(unscaled)).toThrow('invalid-town-definition:institutions:');
    // A scale is checked by its owner, and no unknown entry is accepted.
    for (const [scale, detail] of [
      [{ ...SCALE, courts: { maxOrderedPayment: 0 } }, 'scale:courts:invalid-court-scale'],
      [{ ...SCALE, transit: { maxFare: 1.5 } }, 'scale:transit:invalid-public-transit-scale'],
      [{ ...SCALE, materials: { maxStocks: 10, maxJobs: -1 } }, 'scale:materials:'],
      [{ ...SCALE, offices: { maxSalaryPerDay: 9, extra: 1 } }, 'scale:offices:'],
      [{ ...SCALE, logistics: {} }, 'scale:unknown:logistics'],
    ] as const)
      expect(() => assertTownDefinition({ ...YUAN_TOWN, scale } as TownDefinition)).toThrow(
        `invalid-town-definition:${detail}`,
      );
    // A scale entry the town does not use changes nothing else; adding a scale changes the digest.
    expect(townDefinitionDigest(YUAN_TOWN)).not.toBe(
      townDefinitionDigest({ ...YUAN_TOWN, scale: { courts: SCALE.courts } }),
    );
  });

  test('a yuan town founds on the scaled versions and runs within the scaled bounds', () => {
    const manifest = found();
    const world = manifest.initialWorld;
    const authority = world.publicGovernance!.authority;
    expect(world.publicCourts!.policy).toEqual({
      ...TOWN_COURTS_POLICY,
      version: 'town-courts-v2',
      bounds: { ...TOWN_COURTS_POLICY.bounds, maxOrderedPayment: { min: 0, max: 8_000_000 } },
    });
    expect(world.publicCourts!.terms.terms.maxOrderedPayment).toBe(5_000_000);
    expect(authority.grant.courts).toEqual({
      ...PUBLIC_COURTS_GRANT,
      version: 'town-courts-v2',
      scale: SCALE.courts,
    });
    expect(authority.offices!.policy).toEqual({
      ...PUBLIC_OFFICES_POLICY,
      version: 'public-offices-v2',
      maxSalaryPerDay: 500_000,
    });
    expect(authority.offices!.offices.every((o) => o.salaryPerDay === 200_000)).toBe(true);
    expect(authority.grant.offices).toMatchObject({ version: 'public-offices-v2' });
    expect(world.publicTransit!.policy).toEqual({
      ...PUBLIC_TRANSIT_POLICY,
      version: 'town-transit-v2',
      maxFare: 30_000,
    });
    expect(world.publicTransit!.current.terms.fare).toBe(15_000);
    expect(authority.grant.transit).toMatchObject({
      version: 'town-transit-v2',
      scale: SCALE.transit,
    });
    expect(world.publicServices!.policy).toEqual({
      ...PUBLIC_SERVICES_POLICY,
      version: 'public-services-v2',
      ...SCALE.publicServices,
    });
    expect(authority.grant.services).toMatchObject({ version: 'public-services-v2' });
    expect(world.materials?.policy).toMatchObject({ maxStocks: 12_000, maxJobs: 30_000 });
    expect(manifest.provenance).toMatchObject({
      courts: 'town-courts-v2',
      transit: 'town-transit-v2',
      publicServices: 'public-services-v2',
      publicOffices: 'public-offices-v2',
    });

    const { root, runtime } = open(manifest);
    let r = runtime;
    const ids = manifest.residents.map((resident) => resident.id);
    let n = 0;
    const call = (actor: string, name: string, args: Record<string, unknown>) => {
      r.beginTurn(actor);
      const v = r.invoke(actor, { name, arguments: args, requestId: `yuan-${++n}` });
      r.finishTurn(actor, { summary: 'scripted' });
      return v;
    };
    const gov = () => r.state.world.publicGovernance!.authority;
    const propose = (id: string, action: Record<string, unknown>) =>
      call(ids[0]!, 'governance.propose', {
        id,
        text: '直接表决。',
        action,
        closesAt: r.state.world.clock.now + gov().procedure.minimumVotingMs,
        expectedProcedureRevision: gov().procedureRevision,
      });
    const courtTerms = (maxOrderedPayment: number) => ({
      kind: 'set-courts',
      expectedRevision: 1,
      // A resident writes the terms in yuan.
      terms: {
        ...residentWrittenArguments('governance.propose', INSTITUTIONS.courts),
        maxOrderedPayment,
      },
    });
    // Beyond the town's scale: refused as outside the grant, like any out-of-bounds term.
    expect(propose('too-much', courtTerms(90_000)).error).toBe(
      'public-action-outside-grant-or-invalid',
    );
    expect(
      propose('fare', {
        kind: 'set-transit',
        expectedRevision: 1,
        terms: {
          ...residentWrittenArguments('governance.propose', INSTITUTIONS.transit),
          fare: 301,
        },
      }).error,
    ).toBe('public-action-outside-grant-or-invalid');
    // Within it (and far beyond v1's 5,000): enacted by a direct vote.
    const proposed = propose('raise', courtTerms(60_000));
    expect(proposed.ok, proposed.error).toBe(true);
    const rev = () => gov().proposals.raise!.revision;
    for (const voter of ids.slice(0, gov().procedure.minimumYes)) {
      const v = call(voter, 'governance.vote', {
        id: 'raise',
        expectedRevision: rev(),
        choice: 'yes',
      });
      expect(v.ok, v.error).toBe(true);
    }
    expect(r.advanceTime(gov().procedure.minimumVotingMs, 'yuan-close').ok).toBe(true);
    expect(call(ids[1]!, 'governance.close', { id: 'raise', expectedRevision: rev() }).ok).toBe(
      true,
    );
    const executed = call(ids[2]!, 'governance.execute', { id: 'raise', expectedRevision: rev() });
    expect(executed.ok, executed.error).toBe(true);
    expect(r.state.world.publicCourts!.terms).toMatchObject({
      revision: 2,
      terms: { maxOrderedPayment: 6_000_000 },
    });

    const state = digest(r.state);
    r.close();
    r = open(undefined, root).runtime;
    expect(digest(r.state)).toBe(state);
    r.close();
    expect(verifyOpenSocietyJournal(root).stateDigest).toBe(state);
  });

  test('town consistency refuses a recorded policy or grant its definition does not give', () => {
    const scaled = found();
    const unscaled = found(v0);
    const scaledPolicies = policiesOf(scaled, YUAN_TOWN);
    const v0Policies = policiesOf(unscaled, v0);
    // Each world against its own definition.
    expect(() =>
      assertTownConsistency(scaled.initialWorld, scaled, scaledPolicies, YUAN_TOWN),
    ).not.toThrow();
    expect(() =>
      assertTownConsistency(unscaled.initialWorld, unscaled, v0Policies, v0),
    ).not.toThrow();
    // A v1 court in a scaled town, or a v2 court in a v0 town.
    const withCourt = (
      world: OpenSocietyManifest['initialWorld'],
      policy: NonNullable<OpenSocietyManifest['initialWorld']['publicCourts']>,
    ) => ({
      ...world,
      publicCourts: policy,
    });
    expect(() =>
      assertTownConsistency(
        withCourt(scaled.initialWorld, {
          ...scaled.initialWorld.publicCourts!,
          policy: TOWN_COURTS_POLICY,
        }),
        scaled,
        scaledPolicies,
        YUAN_TOWN,
      ),
    ).toThrow('unsupported-town-courts-policy');
    expect(() =>
      assertTownConsistency(
        withCourt(unscaled.initialWorld, {
          ...unscaled.initialWorld.publicCourts!,
          policy: townCourtsPolicy(SCALE.courts),
        }),
        unscaled,
        v0Policies,
        v0,
      ),
    ).toThrow('unsupported-town-courts-policy');
    // A raised bound recorded in the world is not a way past the check.
    expect(() =>
      assertTownConsistency(
        withCourt(scaled.initialWorld, {
          ...scaled.initialWorld.publicCourts!,
          policy: townCourtsPolicy({ maxOrderedPayment: 10_000_000 }),
        }),
        scaled,
        scaledPolicies,
        YUAN_TOWN,
      ),
    ).toThrow('unsupported-town-courts-policy');
    // A grant that does not match: the v1 grant in a scaled town.
    const governance = scaled.initialWorld.publicGovernance!;
    expect(() =>
      assertTownConsistency(
        {
          ...scaled.initialWorld,
          publicGovernance: {
            ...governance,
            authority: {
              ...governance.authority,
              grant: { ...governance.authority.grant, transit: v0Grant(unscaled, 'transit') },
            },
          },
        },
        scaled,
        scaledPolicies,
        YUAN_TOWN,
      ),
    ).toThrow('inconsistent-public-transit-grant');
    // Terms in force beyond the recorded bound.
    expect(() =>
      assertTownConsistency(
        {
          ...scaled.initialWorld,
          publicTransit: {
            ...scaled.initialWorld.publicTransit!,
            current: {
              ...scaled.initialWorld.publicTransit!.current,
              terms: { ...INSTITUTIONS.transit, fare: 30_001 },
            },
          },
        },
        scaled,
        scaledPolicies,
        YUAN_TOWN,
      ),
    ).toThrow('public-transit-terms-outside-bounds');
    // Material caps other than the definition's.
    const materials = scaled.initialWorld.materials;
    expect(materials).toBeDefined();
    if (materials)
      expect(() =>
        assertTownConsistency(
          {
            ...scaled.initialWorld,
            materials: { ...materials, policy: { ...materials.policy, maxStocks: 2_000 } },
          },
          scaled,
          scaledPolicies,
          YUAN_TOWN,
        ),
      ).toThrow('inconsistent-materials-caps');
  });
});

function v0Grant(manifest: OpenSocietyManifest, key: 'transit') {
  return manifest.initialWorld.publicGovernance!.authority.grant[key]!;
}
