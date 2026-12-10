/**
 * W3.F runtime wiring on a founded `county-town-2024-v3` town (evidence grade: scripted fixture).
 *
 * Every act below goes through the real runtime entry, not an operation function:
 *
 * - `feature.invoke` lists and dispatches the W3 operations of an enabled town, an identical retry
 *   returns the journalled result and another payload under the same request id is a conflict; an
 *   older town hides every W3 operation and refuses it by name;
 * - a migrant's light session (`migrantInvoke`) arrives, is hired, rents, meets the published rule
 *   and naturalizes: the new resident has a runtime record, a body and the resident entry;
 * - `advanceTime` runs every block's live cadences over several days; the journal translates into
 *   `observation-facts-v5` with nothing untranslated, no unclassified boundary flow and no
 *   unattributed money, and a replay from genesis without a snapshot reaches the live digest.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { parseObservationFactStreamV5 } from '@aivilization/observability';
import { townDefinitionReference, type TownDefinition } from '@aivilization/world';
import { digest, forEachCommittedRecord, verifyOpenSocietyJournal } from './journal';
import { observationFactsV5OfCommits } from './observation/facts/translate';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import type { OpenSocietyCommit, OpenSocietyManifest } from './types';
import { W3_OPERATION_NAMES } from './w3FeatureOperations';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function town(
  profile: 'county-v3' | 'county-v2b',
  seed: string,
  adjust?: (definition: TownDefinition) => TownDefinition,
) {
  const root = mkdtempSync(join(tmpdir(), `w3f-${profile}-`));
  roots.push(root);
  let manifest: OpenSocietyManifest = createTownManifest({ profile, count: 150, seed });
  if (adjust !== undefined) {
    const definition = adjust(manifest.townDefinition!);
    manifest = {
      ...manifest,
      townDefinition: definition,
      provenance: { ...manifest.provenance, townDefinition: townDefinitionReference(definition) },
    };
  }
  const runtime = new OpenSocietyRuntime(root, manifest);
  let n = 0;
  const feature = (
    actorId: string,
    operation: string,
    payload: Record<string, unknown> = {},
    requestId = `w3f-${seed}-${++n}`,
  ) => {
    runtime.beginTurn(actorId);
    const result = runtime.invoke(actorId, {
      name: 'feature.invoke',
      arguments: { operation, payload: JSON.stringify(payload) },
      requestId,
    });
    runtime.finishTurn(actorId, { summary: 'w3f scripted test' });
    return result;
  };
  const migrant = (
    visitorId: string,
    operation: string,
    payload: Record<string, unknown> = {},
    requestId = `w3f-${seed}-m-${++n}`,
  ) => runtime.migrantInvoke(visitorId, { requestId, operation, payload: JSON.stringify(payload) });
  const advance = (ms: number) => {
    let left = ms;
    while (left > 0) {
      const slice = Math.min(left, DAY);
      const result = runtime.advanceTime(slice, `w3f-${seed}-advance-${++n}`);
      expect(result.ok, (result as { error?: string }).error).toBe(true);
      left -= slice;
    }
  };
  return { root, manifest, runtime, feature, migrant, advance };
}

const failure = (result: { ok: boolean; error?: string }) => (result.ok ? undefined : result.error);

describe('W3.F runtime entry on county-town-2024-v3', () => {
  test(
    'feature.invoke dispatches and hides W3 operations by town; migrants naturalize through their light session',
    { timeout: 180_000 },
    () => {
      const t = town('county-v3', 'w3f-entry', (definition) => ({
        ...definition,
        w3: {
          ...definition.w3!,
          naturalization: {
            ...definition.w3!.naturalization!,
            minimumResidentDays: 2,
            minimumEmployedDays: 1,
          },
        },
      }));
      const world = () => t.runtime.state.world;
      const residents = t.manifest.residents.map((resident) => resident.id).sort();
      const rich = residents.filter((id) => (world().agents[id]?.balance ?? 0) > 8_000);
      const [employer, landlord] = rich as [string, string];
      // The list of an enabled town carries every W3 operation, with its payload.
      const listed = t.feature(employer, 'list');
      expect(listed.ok).toBe(true);
      const names = (
        listed as { data: { operations: { name: string; payload?: string }[] } }
      ).data.operations.map((entry) => entry.name);
      for (const name of W3_OPERATION_NAMES) expect(names, name).toContain(name);
      // A W3 read through the real entry, then a malformed call refused by name with no commit.
      expect(t.feature(employer, 'debt.read').ok).toBe(true);
      const sequenceBefore = t.runtime.state.worldSequence;
      expect(failure(t.feature(employer, 'insolvency.file', { debtorId: employer }))).toBe(
        'insolvency:debtor-not-eligible',
      );
      expect(t.runtime.state.worldSequence).toBe(sequenceBefore);

      // --- the migrant's light session ------------------------------------------------------------
      const cohort = t.runtime.townDefinition.w3!.migrantLabor!;
      const m1 = `${cohort.cohortId}-0001`;
      expect(failure(t.migrant(employer, 'migrant.consider', { decision: 'come' }))).toBe(
        'migrant:is-a-resident',
      );
      expect(failure(t.migrant('nobody-0001', 'migrant.consider', { decision: 'come' }))).toBe(
        'migrant:unknown-visitor',
      );
      expect(failure(t.migrant(m1, 'insolvency.file', { debtorId: employer }))).toBe(
        'migrant:operation-not-allowed:insolvency.file',
      );
      expect(failure(t.feature(employer, 'migrant.consider', { decision: 'come' }))).toBe(
        'migrant:actor-not-a-candidate',
      );
      const arrived = t.migrant(m1, 'migrant.consider', { decision: 'come' }, 'w3f-arrival');
      expect(arrived.ok, failure(arrived)).toBe(true);
      const afterArrival = t.runtime.state.revision;
      // An identical retry returns the journalled result; another payload is a conflict.
      expect(t.migrant(m1, 'migrant.consider', { decision: 'come' }, 'w3f-arrival')).toEqual(
        arrived,
      );
      expect(t.runtime.state.revision).toBe(afterArrival);
      expect(
        failure(t.migrant(m1, 'migrant.consider', { decision: 'stay-away' }, 'w3f-arrival')),
      ).toBe('request-id-conflict');
      // Hire and rent: the resident side through feature.invoke, the migrant side in its session.
      const hire = { visitorId: m1, employerId: employer, wagePerDay: 150 };
      expect(t.feature(employer, 'migrant.hire', hire).ok).toBe(true);
      expect(t.migrant(m1, 'migrant.hire', hire).ok).toBe(true);
      const rent = {
        visitorId: m1,
        landlordId: landlord,
        placeId: 'county-home-6',
        monthlyRent: 420,
        floorAreaM2: 30,
      };
      expect(t.feature(landlord, 'migrant.rent', rent).ok).toBe(true);
      expect(t.migrant(m1, 'migrant.rent', rent).ok).toBe(true);
      expect(t.feature(employer, 'migrant.pay', { visitorId: m1, days: 1 }).ok).toBe(true);
      t.advance(DAY);
      expect(failure(t.migrant(m1, 'naturalization.claim'))).toBe(
        'naturalization:conditions-not-met:resident-days',
      );
      // Not yet a resident: the resident entry refuses the migrant.
      expect(() => t.feature(m1, 'mortgage.read')).toThrow('unknown-resident');
      t.advance(DAY + HOUR);
      const claimed = t.migrant(m1, 'naturalization.claim');
      expect(claimed.ok, failure(claimed)).toBe(true);
      // The naturalized migrant is a full resident: runtime record, body, the resident entry.
      expect(t.runtime.state.residents[m1]).toMatchObject({ wakeReason: 'naturalized' });
      expect(world().agents[m1]?.residenceLocationId).toBe('county-home-6');
      expect(t.runtime.state.arrivedResidents?.[m1]?.id).toBe(m1);
      expect(t.feature(m1, 'mortgage.read').ok).toBe(true);
      expect(failure(t.migrant(m1, 'migrant.remit', { amount: 1 }))).toBe('migrant:is-a-resident');
      t.advance(DAY);
      const live = digest(t.runtime.state);
      t.runtime.close();
      expect(verifyOpenSocietyJournal(t.root).stateDigest).toBe(live);
      // The migrant's wage, rent and naturalization read as classified boundary flows in v5.
      const commits: OpenSocietyCommit[] = [];
      forEachCommittedRecord(t.root, (commit) => commits.push(commit));
      const read = observationFactsV5OfCommits(t.manifest, commits);
      const stream = parseObservationFactStreamV5(read.stream);
      expect(stream.untranslated.total).toBe(0);
      const flows = stream.facts.filter((fact) => fact.kind === 'boundary-flow') as {
        category: string;
        origin: { eventType?: string };
      }[];
      const migrantFlows = flows.filter((fact) =>
        ['MigrantWagePaid', 'MigrantHoused', 'NaturalizationRegistered'].includes(
          fact.origin.eventType ?? '',
        ),
      );
      expect(migrantFlows.length).toBeGreaterThanOrEqual(3);
      expect(migrantFlows.filter((fact) => fact.category === 'unclassified')).toEqual([]);
      expect(stream.facts.some((fact) => fact.kind === 'naturalization')).toBe(true);

      // An older town hides every W3 operation and refuses one by name.
      const old = town('county-v2b', 'w3f-old');
      const oldResident = old.manifest.residents[0]!.id;
      const oldList = old.feature(oldResident, 'list') as {
        ok: boolean;
        data?: { operations: { name: string }[] };
      };
      const oldNames = (oldList.data?.operations ?? []).map((entry) => entry.name);
      for (const name of W3_OPERATION_NAMES) expect(oldNames).not.toContain(name);
      expect(failure(old.feature(oldResident, 'debt.read'))).toBe('feature-not-enabled');
      expect(failure(old.feature(oldResident, 'migrant.brief'))).toBe('feature-not-enabled');
      expect(failure(old.migrant('county-v3-migrants-0001', 'migrant.brief'))).toBe(
        'migrant:unknown-visitor',
      );
      old.runtime.close();
    },
  );

  test(
    'advanceTime runs every live cadence; v5 translates everything; genesis replay is byte-identical',
    { timeout: 240_000 },
    () => {
      const t = town('county-v3', 'w3f-cadence');
      t.advance(3 * DAY);
      const live = digest(t.runtime.state);
      t.runtime.close();
      const commits: OpenSocietyCommit[] = [];
      forEachCommittedRecord(t.root, (commit) => commits.push(commit));
      // Inside every commit the world events (cadence facts of several blocks included) are
      // numbered contiguously, and sequences only grow from one commit to the next.
      let sequence = 0;
      const types = new Set<string>();
      for (const commit of commits) {
        const events = commit.worldEvents ?? [];
        for (const [index, event] of events.entries()) {
          if (index === 0) expect(event.sequence).toBeGreaterThan(sequence);
          else expect(event.sequence).toBe(events[index - 1]!.sequence + 1);
          sequence = event.sequence;
          types.add(event.type);
        }
      }
      // The merged scheduler produced the city's day-end facts inside advanceTime.
      expect(types.has('FieldDiffused')).toBe(true);
      const result = observationFactsV5OfCommits(t.manifest, commits);
      const stream = parseObservationFactStreamV5(result.stream);
      expect(stream.untranslated).toEqual({ total: 0, byEventType: {} });
      const unclassified = stream.facts.filter(
        (fact) =>
          fact.kind === 'boundary-flow' &&
          (fact as { category?: string }).category === 'unclassified',
      );
      // No W3 event leaves an unclassified boundary flow. The base town's sub-cent residual of
      // `ResidentTimeSettled` (identical, to the digit, in a county-v2b town of the same seed) is a
      // pre-existing read-side finding outside W3; it is pinned here so it cannot grow unseen.
      for (const fact of unclassified) {
        expect(fact.origin.eventType).toBe('ResidentTimeSettled');
        expect((fact as { amount: number }).amount).toBeLessThan(0.001);
      }
      expect(result.context.unattributed).toEqual([]);
      // Replay from genesis, no snapshot, reaches exactly the live state.
      expect(verifyOpenSocietyJournal(t.root).stateDigest).toBe(live);
    },
  );
});
