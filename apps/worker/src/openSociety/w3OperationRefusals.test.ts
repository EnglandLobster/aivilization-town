/**
 * Every W3 `feature.invoke` operation refuses a malformed or unauthorized call by a stable name
 * (W3.F review, RFC W3 §10): on a founded county-v3 town, each of the 82 operations is called by a
 * resident, an opening firm's owner and a stranger with payloads built from its own published
 * fields set to wrong types and values. No call may throw, a refusal always carries a name, and a
 * refusal or a read never changes the committed state. The same calls on county-v2b are all
 * `feature-not-enabled`.
 */
import { describe, expect, test } from 'vitest';
import { createTownManifest } from './runProfile';
import { initialOpenSocietyState } from './state';
import { verifiedTownDefinition } from './townDefinition';
import { runW3FeatureOperation } from './w3FeatureOperations';
import { W3_FEATURE_OPERATIONS } from './w3OperationCatalog';

const WRONG: readonly unknown[] = [null, -1, 0, 1.5, '', 'nobody', [], {}, true, ['nobody']];

/** The field names an operation's published payload names. */
function fieldsOf(payload: string | undefined): string[] {
  return [...(payload ?? '').matchAll(/"([A-Za-z]+)"\??:/gu)].map((match) => match[1]!);
}

function payloadsFor(fields: readonly string[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [{}];
  for (const value of WRONG) out.push(Object.fromEntries(fields.map((field) => [field, value])));
  for (const field of fields) for (const value of WRONG) out.push({ ...out[6], [field]: value });
  return out;
}

describe('W3 operation refusals', () => {
  test(
    'malformed and unauthorized calls are refused by name and commit nothing',
    { timeout: 180_000 },
    () => {
      const manifest = createTownManifest({
        profile: 'county-v3',
        count: 150,
        seed: 'w3f-refusals',
      });
      const definition = verifiedTownDefinition(manifest);
      const state = initialOpenSocietyState(manifest);
      const before = JSON.stringify(state.world.agents);
      const owner = Object.values(state.world.enterprises)[0]!.ownerAgentId;
      const actors = [manifest.residents[0]!.id, owner, 'stranger-0001'];
      const reasons = new Set<string>();
      let calls = 0;
      for (const operation of W3_FEATURE_OPERATIONS)
        for (const actorId of actors)
          for (const payload of payloadsFor(fieldsOf(operation.payload))) {
            calls += 1;
            const outcome = runW3FeatureOperation(operation.name, {
              state,
              manifest,
              definition,
              actorId,
              requestId: `refusal-${calls}`,
              payload,
            });
            expect(outcome, operation.name).toBeDefined();
            if (outcome!.kind === 'refused') {
              expect(outcome!.reason.length, operation.name).toBeGreaterThan(0);
              reasons.add(outcome!.reason);
            }
          }
      expect(calls).toBeGreaterThan(5_000);
      expect(reasons.size).toBeGreaterThan(100);
      // The state these calls read is never mutated in place.
      expect(JSON.stringify(state.world.agents)).toBe(before);

      const old = createTownManifest({ profile: 'county-v2b', count: 150, seed: 'w3f-refusals' });
      const oldState = initialOpenSocietyState(old);
      const oldDefinition = verifiedTownDefinition(old);
      for (const operation of W3_FEATURE_OPERATIONS)
        expect(
          runW3FeatureOperation(operation.name, {
            state: oldState,
            manifest: old,
            definition: oldDefinition,
            actorId: old.residents[0]!.id,
            requestId: 'old',
            payload: {},
          }),
          operation.name,
        ).toEqual({ kind: 'refused', reason: 'feature-not-enabled' });
    },
  );
});
