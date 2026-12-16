/**
 * `--wake-lookahead-minutes N`: founding a town with a same seed and flag replaces only the
 * manifest's lookahead policy and records the override in provenance; absent keeps old manifests.
 */
import { expect, test } from 'vitest';
import { civMemberManifest } from './civilization/civInit';
import { foundingManifest } from './operator/founding';
import type { OperatorValues } from './operator/options';

const values = (overrides: Record<string, unknown> = {}): OperatorValues =>
  ({ root: ['.'], ...overrides }) as OperatorValues;

const MINUTE = 60_000;

test('same seed with --wake-lookahead-minutes 120 differs only in the recorded lookahead', () => {
  const baseValues = values({ profile: 'county-g2', count: '40', seed: 'lookahead-diff' });
  const base = foundingManifest(baseValues);
  const override = foundingManifest(values({ ...baseValues, 'wake-lookahead-minutes': '120' }));
  expect(base.policy.wakeWindow?.lookaheadMs).toBe(30 * MINUTE);
  expect(override.policy.wakeWindow?.lookaheadMs).toBe(120 * MINUTE);
  expect(base.provenance.wakeLookaheadMs).toBeUndefined();
  expect(override.provenance.wakeLookaheadMs).toBe(String(120 * MINUTE));

  const { policy: basePolicy, provenance: baseProvenance, ...baseRest } = base;
  const { policy: overridePolicy, provenance: overrideProvenance, ...overrideRest } = override;
  expect(overrideRest).toEqual(baseRest);
  expect(overrideProvenance).toEqual({
    ...baseProvenance,
    wakeLookaheadMs: String(120 * MINUTE),
  });
  const { wakeWindow: baseWindow, ...basePolicyRest } = basePolicy;
  const { wakeWindow: overrideWindow, ...overridePolicyRest } = overridePolicy;
  expect(overridePolicyRest).toEqual(basePolicyRest);
  expect(overrideWindow).toEqual({ ...baseWindow, lookaheadMs: 120 * MINUTE });
});

test('civ member towns pass the override through founding; invalid or unsupported flags are refused', () => {
  const definition = foundingManifest(
    values({ profile: 'county-g2', count: '40' }),
  ).townDefinition!;
  const member = civMemberManifest('civilization-2024-g2-v2', 'lingkou', definition, {
    root: ['.'],
    seed: 's1',
    'wake-lookahead-minutes': '120',
  } as OperatorValues);
  expect(member.policy.wakeWindow?.lookaheadMs).toBe(120 * MINUTE);
  expect(member.provenance.wakeLookaheadMs).toBe(String(120 * MINUTE));

  // The policy needs the 5-minute wake grid (1 minute is not a whole grid step).
  expect(() =>
    foundingManifest(values({ profile: 'county-g2', count: '40', 'wake-lookahead-minutes': '1' })),
  ).toThrow(/invalid-wake-lookahead/u);
  // A town without `gen2.scheduling` has no wake window to override: refused, never ignored.
  expect(() =>
    foundingManifest(values({ profile: 'town-v1', 'wake-lookahead-minutes': '120' })),
  ).toThrow(/wake-lookahead-requires-wake-window/u);
});
