/**
 * `metro-town-2024-v4` with block Ⅱ's clauses at N = 500: founding materialises the opening sector,
 * the fiscal ledger, the district offices and the branch networks with money conserved; the founding
 * gates hold (FS1, PS1, MT1, definition-audit-v2 counted); and a deterministic 62-day script of the
 * live cadences (two month starts: assessment, withholding, arrears, the roll, district budgets,
 * school terms) conserves money at every commit and replays from genesis to the same digest.
 *
 * Evidence grade: **scripted fixture** (no resident acts, no model). C1: one of the two W4 tests
 * that open a town of N ≥ 150; timeout 180 s.
 */
import { describe, expect, test } from 'vitest';
import { canonicalJsonDigest, createEventEnvelope } from '@aivilization/sim-core';
import { metroTownV4BlockIIDefinitionFor } from '@aivilization/content/metro2024V4';
import { fiscalOpeningWithinTolerance } from '@aivilization/governance';
import {
  assertTownDefinition,
  auditTownDefinitionV2,
  readW4MetroState,
  referralTiersReachable,
  rolledTrailingRevenue,
  trailingOwnRevenue,
  type WorldEvent,
} from '@aivilization/world';
import { createOpenSocietyManifest } from '../manifest';
import { createTownManifest } from '../runProfile';
import { applyOpenSocietyCommit, initialOpenSocietyState } from '../state';
import {
  OPEN_SOCIETY_SCHEMA_VERSION,
  type OpenSocietyCommit,
  type OpenSocietyState,
} from '../types';
import { advanceW3Cadences } from '../w3Cadences';
import { advanceW4Cadences } from '../w4Cadences';
import { moneyGap } from '../goldenTown/w3Block1Harness';

const DAY = 86_400_000;

describe('metro-town-2024-v4 N = 500 with block Ⅱ', () => {
  test('founds, passes the gates, and a 62-day cadence script conserves and replays', () => {
    const definition = metroTownV4BlockIIDefinitionFor(500);
    expect(() => assertTownDefinition(definition)).not.toThrow();
    // FS1 through the governance function (independent of the content's own arithmetic).
    expect(fiscalOpeningWithinTolerance(definition.w4!.metro!.tax!)).toBe(true);
    // PS1: every referral or completion tier is reachable from the tier below over the links.
    const spatial = definition.spatial;
    if (spatial.layout !== 'explicit-areas') throw new Error('explicit layout expected');
    const adjacency = new Map<string, string[]>();
    for (const link of spatial.links) {
      adjacency.set(link.from, [...(adjacency.get(link.from) ?? []), link.to]);
      adjacency.set(link.to, [...(adjacency.get(link.to) ?? []), link.from]);
    }
    const reachable = (from: string, to: string) => {
      const seen = new Set([from]);
      const queue = [from];
      while (queue.length > 0)
        for (const next of adjacency.get(queue.shift()!) ?? [])
          if (!seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
      return seen.has(to);
    };
    expect(
      referralTiersReachable(definition, definition.w4!.metro!.publicServices!, reachable),
    ).toEqual([]);
    // definition-audit-v2 runs on the metro; its findings are recorded, errors only from the parts
    // the Wave 0 skeleton does not mount (W1 gate), never from block Ⅱ's clauses.
    const audit = auditTownDefinitionV2({ definition });
    for (const finding of audit.findings.filter((entry) => entry.severity === 'error'))
      expect(JSON.stringify(finding)).not.toMatch(/w4|metro|tax|branch|district-office/u);

    const manifest = createOpenSocietyManifest({ definition, simulationId: 'metro-v4-block-2' });
    expect(manifest.enabledW4Features).toEqual([
      'tax-collection-v1',
      'tiered-public-services-v1',
      'multi-branch-enterprise-v1',
      'district-administration-v1',
    ]);
    expect(manifest.enabledW3Features).toContain('live-cadences-v1');
    const world = manifest.initialWorld;
    expect(Object.keys(world.agents)).toHaveLength(500);
    expect(Object.keys(world.enterprises)).toHaveLength(80);
    const metro = readW4MetroState(world)!;
    expect(Object.keys(metro.branches!)).toHaveLength(3);
    expect(Object.keys(metro.offices!).sort()).toEqual([
      'office-district-cbd',
      'office-district-west',
    ]);
    for (const office of Object.values(metro.offices!)) expect(office.holderIds).toHaveLength(1);
    expect(metro.fiscal!.firstIndex).toBe(0);

    let state: OpenSocietyState = initialOpenSocietyState(manifest);
    const genesis = state;
    expect(moneyGap(state)).toBeCloseTo(0, 6);
    const commits: OpenSocietyCommit[] = [];
    const commit = (requestId: string, events: readonly WorldEvent[]) => {
      const record = {
        worldEvents: [...events],
        schemaVersion: OPEN_SOCIETY_SCHEMA_VERSION,
        sequence: state.revision + 1,
        actorId: 'system',
        requestId,
        fingerprint: canonicalJsonDigest({ requestId }),
        at: state.world.clock.now,
        capability: 'metro.script',
        result: {
          ok: true,
          data: null,
          revision: state.revision + 1,
          simulationTime: state.world.clock.now,
        },
        previousHash: commits.at(-1)?.hash ?? 'genesis',
        hash: canonicalJsonDigest({ sequence: state.revision + 1, requestId }),
      } as unknown as OpenSocietyCommit;
      state = applyOpenSocietyCommit(state, record);
      commits.push(record);
      expect(moneyGap(state), requestId).toBeCloseTo(0, 6);
    };
    for (let day = 1; day <= 62; day += 1) {
      const from = state.world.clock.now;
      const requestId = `metro-day-${day}`;
      commit(requestId, [
        createEventEnvelope({
          id: `${requestId}:time`,
          simulationId: manifest.simulationId,
          commandId: requestId,
          type: 'SimulationTimeAdvanced',
          occurredAt: from + DAY,
          sequence: state.worldSequence + 1,
          payload: {
            previous: state.world.clock,
            next: { ...state.world.clock, now: from + DAY },
            deltaMs: DAY,
            socialRelationDecayPolicyVersion: 'social-relation-decay-v1',
          },
        }),
      ]);
      const input = { state, manifest, from, now: state.world.clock.now };
      const w3 = advanceW3Cadences({ ...input, requestId: `${requestId}-w3` });
      if (w3 !== undefined) commit(`${requestId}-w3`, w3.worldEvents ?? []);
      const w4 = advanceW4Cadences({ ...input, state, requestId: `${requestId}-w4` });
      if (w4 !== undefined) commit(`${requestId}-w4`, w4.worldEvents ?? []);
    }
    const after = readW4MetroState(state.world)!;
    const ledger = after.fiscal!;
    // Two month starts: day 30 assesses month 2024-02 (and closes 2024-01), day 60 the next.
    expect(Object.keys(ledger.assessments).length).toBeGreaterThan(80);
    expect(ledger.lastRolledPeriod).toBe('2024-02');
    expect(Object.values(ledger.paid ?? {}).reduce((sum, paid) => sum + paid, 0)).toBeGreaterThan(
      0,
    );
    // The public debt ceiling now reads the rolled revenue, not the static opening value.
    const terms = definition.w3!.publicDebt!;
    expect(trailingOwnRevenue(terms, state.world)).toBe(ledger.trailingRevenue);
    expect(rolledTrailingRevenue(state.world, definition.w4!.metro!.tax)).toBe(
      ledger.trailingRevenue,
    );
    expect(trailingOwnRevenue(terms)).toBe(terms.openingTrailingRevenue);
    for (const office of Object.values(after.offices!))
      expect(Object.keys(office.appropriated).sort()).toEqual(['2024-02', '2024-03']);

    // Genesis replay: the same commits from the same genesis give the same bytes.
    let replay = genesis;
    for (const record of commits)
      replay = applyOpenSocietyCommit(
        replay,
        JSON.parse(JSON.stringify(record)) as OpenSocietyCommit,
      );
    expect(canonicalJsonDigest(replay.world)).toBe(canonicalJsonDigest(state.world));

    // W4.F: the published metro profile founds every W4 key (block Ⅱ's four among them).
    expect(createTownManifest({ profile: 'metro-v4' }).enabledW4Features).toEqual(
      expect.arrayContaining([...(manifest.enabledW4Features ?? [])]),
    );
  }, 180_000);
});
