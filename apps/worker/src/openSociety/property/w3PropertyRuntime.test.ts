/**
 * Block Ⅱ operations against the real state of a freshly founded `county-v3` town (W3 block Ⅱ).
 *
 * The runtime's `feature.invoke` dispatch for W3 operations is wired at the final merge (W3.F); here
 * the block's operation table runs on the runtime's own committed state, manifest and verified
 * definition, and a commit is applied with the state module's own effect application. Malformed
 * and unauthorised calls are refused by name; the two absorbed W2a entries (`built-stock.complete`
 * and a public `lease.sign`) now reach the block's construction ledger and land-grant policy.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { readW3PropertyProjection } from '@aivilization/world';
import { runBatch4FeatureOperation } from '../featureOperations';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { applyOpenSocietyEffects } from '../state';
import { runW3PropertyFeatureOperation } from '../w3PropertyOperations';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function open() {
  const root = mkdtempSync(join(tmpdir(), 'w3-block-2-'));
  roots.push(root);
  const manifest = createTownManifest({ profile: 'county-v3', count: 150, seed: 'w3-block-2' });
  return new OpenSocietyRuntime(root, manifest);
}

describe('block Ⅱ operations on a real county-v3 town', () => {
  test(
    'the manifest enables the six keys; refusals by name; one commit applies to the real state',
    { timeout: 120_000 },
    () => {
      const runtime = open();
      const keys = runtime.manifest.enabledW3Features ?? [];
      for (const key of [
        'composite-invention-v1',
        'patents-v1',
        'franchise-v1',
        'development-permit-v1',
        'property-transfer-v1',
        'mortgage-v1',
        'live-cadences-v1',
      ])
        expect(keys).toContain(key);
      const [a, b] = runtime.manifest.residents.map((resident) => resident.id) as [string, string];
      let n = 0;
      const run = (actorId: string, operation: string, payload: Record<string, unknown>) => {
        const context = {
          state: runtime.state,
          manifest: runtime.manifest,
          definition: runtime.townDefinition,
          actorId,
          requestId: `real-${++n}`,
          payload,
        };
        return runW3PropertyFeatureOperation(operation, context)!;
      };
      const refusals: readonly [string, Record<string, unknown>, string][] = [
        ['land.grant', { parcelId: 'parcel-grant-centre-1', offer: 1 }, 'land-grant:below-floor'],
        [
          'land.grant',
          { parcelId: 'parcel-grant-west-1', offer: 31_000 },
          'land-grant:no-competent-office',
        ],
        [
          'permit.apply',
          { parcelId: 'parcel-grant-centre-1', floorAreaSqm: 100, heightM: 6 },
          'permit:parcel-not-held',
        ],
        ['permit.decide', { permitId: 'p', decision: 'grant' }, 'permit:unknown-permit'],
        [
          'composite.register',
          { parents: [{ artifactId: 'x' }, { artifactId: 'y' }], outputCommodity: 'nope' },
          'composite:unknown-output',
        ],
        ['patent.rule', { suitId: 's', award: 0 }, 'patent:unknown-suit'],
        ['mortgage.buy', { mortgageId: 'm' }, 'mortgage:unknown-mortgage'],
        [
          'property.sell',
          { propertyId: 'p', counterpartyId: b, price: 1 },
          'property:unknown-property',
        ],
      ];
      const before = runtime.state.revision;
      for (const [operation, payload, reason] of refusals) {
        const outcome = run(a, operation, payload);
        expect(outcome.kind, operation).toBe('refused');
        if (outcome.kind === 'refused') expect(outcome.reason, operation).toContain(reason);
      }
      expect(runtime.state.revision).toBe(before);
      // The parcels on offer read straight from the definition, with the auction's current ask.
      const listing = run(a, 'land.read', {});
      expect(listing).toMatchObject({ kind: 'read', data: { landFund: 0 } });
      // The absorbed W2a entries now reach the block: a construction ledger and a land-grant policy.
      const context = (payload: Record<string, unknown>) => ({
        state: runtime.state,
        manifest: runtime.manifest,
        definition: runtime.townDefinition,
        actorId: a,
        requestId: `real-${++n}`,
        payload,
      });
      expect(
        runBatch4FeatureOperation('built-stock.complete', context({ processId: 'none' })),
      ).toEqual({
        kind: 'refused',
        reason: 'built-stock-process-not-committed:none',
      });
      expect(
        runBatch4FeatureOperation(
          'lease.sign',
          context({
            lessorId: 'public',
            lesseeId: a,
            parcelId: 'no-such-parcel',
            from: 0,
            premium: 10,
          }),
        ),
      ).toEqual({ kind: 'refused', reason: 'land-grant:unknown-parcel' });
      // One real commit: a business format, applied with the state module's own effect application.
      const outcome = run(a, 'format.register', {
        name: 'tea room',
        venueFormat: 'room',
        priceTable: [{ itemId: 'session', price: 20 }],
      });
      expect(outcome.kind).toBe('commit');
      if (outcome.kind !== 'commit') return;
      const next = applyOpenSocietyEffects(runtime.state, outcome.effects);
      expect(
        Object.keys(readW3PropertyProjection(next.world)?.formats?.templates ?? {}),
      ).toHaveLength(1);
      expect(readW3PropertyProjection(runtime.state.world)).toBeUndefined();
    },
  );
});
