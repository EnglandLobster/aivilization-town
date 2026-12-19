/**
 * `resident-associative-recall-v1` context slice (memory P1): only the gated county-g2 manifest
 * receives the bounded scene slice; old towns keep exact context keys and encounter-recall's
 * self fragments; when the switch is on those fragments are folded into `associativeRecall`
 * instead of duplicated in `self.encounterRecall`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { townDefinitionReference, type WorldCommandPolicies } from '@aivilization/world';
import { buildOpenResidentContext } from './context';
import { openWorldPolicies } from './manifest';
import { OpenSocietyRuntime, effectiveManifestWithOverrides } from './runtime';
import { createTownManifest } from './runProfile';
import type { OpenSocietyManifest, OpenSocietyState } from './types';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function fixture(variant: 'facts' | 'thought' = 'facts') {
  const root = mkdtempSync(join(tmpdir(), 'associative-context-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const current = createTownManifest({ profile: 'county-g2', count: 40, seed: 'assoc-ctx' });
  const gen2Off = { ...current.townDefinition!.gen2! };
  delete gen2Off.experienceGraph;
  const offDef = { ...current.townDefinition!, gen2: gen2Off };
  const offManifest: OpenSocietyManifest = {
    ...current,
    townDefinition: offDef,
    enabledG2Features: (current.enabledG2Features ?? []).filter(
      (key) => key !== 'resident-experience-graph',
    ),
    provenance: {
      ...current.provenance,
      townDefinition: townDefinitionReference(offDef),
    },
  };
  const onManifest = effectiveManifestWithOverrides(offManifest, {
    associativeRecall: { variant },
  });
  // Open the stored (off) manifest; the associative feature is woven only in memory.
  const runtime = new OpenSocietyRuntime(root, offManifest);
  clean.push(() => runtime.close());
  const actorId = offManifest.residents[0]!.id;
  const peerId = offManifest.residents[1]!.id;
  const base = runtime.state;
  const placeId = base.world.agents[actorId]!.locationId;
  const now = 105 * 86_400_000;
  const world = {
    ...base.world,
    clock: { ...base.world.clock, now },
    weather: { current: 'snowy' as const, since: now - 3_600_000 },
    agents: {
      ...base.world.agents,
      [actorId]: { ...base.world.agents[actorId]!, locationId: placeId },
      [peerId]: { ...base.world.agents[peerId]!, locationId: placeId },
    },
  };
  const state = {
    ...base,
    world,
    w2b: {
      ...(base.w2b ?? {}),
      families: {
        ...(base.w2b?.families ?? {}),
        encounters: {
          sightings: {
            [actorId]: {
              [peerId]: { metCount: 3, lastSeenAt: now - 60_000, lastPlaceId: placeId },
            },
          },
        },
      },
    },
  } as unknown as OpenSocietyState;
  const basePolicies = openWorldPolicies(
    onManifest.seed,
    world,
    onManifest.rhythm,
    onManifest.canonicalPolicyContinuation,
    onManifest.townDefinition,
  );
  const policies: WorldCommandPolicies =
    onManifest.policy.mood === undefined
      ? basePolicies
      : { ...basePolicies, mood: onManifest.policy.mood };
  return { state, policies, offManifest, onManifest, actorId, peerId, placeId, now };
}

describe('associativeRecall context slice', () => {
  test('county-g2 stays default-off; passing the switch on produces the bounded slice', () => {
    const t = fixture('thought');
    expect(t.offManifest.enabledG2Features ?? []).not.toContain('resident-associative-recall');
    const off = buildOpenResidentContext(
      t.state,
      t.offManifest,
      t.actorId,
      t.policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    const on = buildOpenResidentContext(
      t.state,
      t.onManifest,
      t.actorId,
      t.policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect('associativeRecall' in off).toBe(false);
    const selfOff = off.self as Record<string, unknown>;
    expect(Array.isArray(selfOff.encounterRecall)).toBe(true);
    const slice = on.associativeRecall as {
      version: string;
      variant: string;
      seed: string;
      scene: Record<string, unknown>;
      goodsCatalog: unknown[];
      encounters: { feature?: string; values: Record<string, unknown> }[];
    };
    expect(slice.version).toBe('resident-associative-recall-v1');
    expect(slice.variant).toBe('thought');
    expect(slice.seed).toBe(t.onManifest.seed);
    expect(slice.scene.at).toBe(t.now);
    expect(slice.scene.weather).toBe('snowy');
    expect(typeof slice.scene.season).toBe('string');
    expect(['春', '夏', '秋', '冬']).toContain(slice.scene.season);
    expect(slice.scene.date).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(slice.scene.place).toMatchObject({ id: t.placeId });
    expect(slice.scene.people).toContain(t.peerId);
    expect(typeof slice.scene.activity).toBe('string');
    const attention = slice.scene.attention as
      | { activityStage?: unknown; items?: unknown }
      | undefined;
    expect(attention).toMatchObject({ activityStage: slice.scene.activity });
    expect(Array.isArray(attention?.items)).toBe(true);
    expect(Array.isArray(slice.goodsCatalog)).toBe(true);
    // Baseline household/income rows are not "just heard" events in the scene event text.
    const event = slice.scene.event;
    if (typeof event === 'string') {
      expect(event).not.toMatch(/(^|；)(家里：|收入：)/u);
    }
    const onSelf = on.self as Record<string, unknown>;
    expect('encounterRecall' in onSelf).toBe(false);
    expect(slice.encounters).toHaveLength(1);
    expect(slice.encounters[0]).toMatchObject({
      feature: 'encounter-recall-v1',
      values: { otherId: t.peerId, metCount: 3 },
    });
    // Selecting the associative feature does not change any other necessary context key.
    const offRest = { ...off };
    const onRest = { ...on };
    delete offRest.associativeRecall;
    delete offRest.self;
    delete onRest.associativeRecall;
    delete onRest.self;
    expect(Object.keys(onRest).sort()).toEqual(Object.keys(offRest).sort());
    expect(onRest.standing).toEqual(offRest.standing);
    expect(onRest.pendingRequests).toEqual(offRest.pendingRequests);
  });

  test('split switches stay default-off; graph-only marks spontaneous off while legacy keeps old shape', () => {
    const t = fixture('facts');
    expect(t.offManifest.enabledG2Features ?? []).not.toContain('resident-associative-recall');
    expect(t.offManifest.enabledG2Features ?? []).not.toContain('resident-experience-graph');
    expect(t.offManifest.enabledG2Features ?? []).not.toContain('resident-spontaneous-recall');
    expect(t.offManifest.townDefinition?.gen2?.associativeRecall).toBeUndefined();
    expect(t.offManifest.townDefinition?.gen2?.experienceGraph).toBeUndefined();
    expect(t.offManifest.townDefinition?.gen2?.spontaneousRecall).toBeUndefined();

    const sliceOf = (manifest: OpenSocietyManifest) =>
      buildOpenResidentContext(t.state, manifest, t.actorId, t.policies, undefined, 40) as Record<
        string,
        unknown
      >;

    // Legacy switch keeps its original meaning (graph + spontaneous) and old slice byte shape.
    const legacy = effectiveManifestWithOverrides(t.offManifest, {
      associativeRecall: { variant: 'facts' },
    });
    expect(legacy.enabledG2Features).toContain('resident-associative-recall');
    expect(legacy.enabledG2Features ?? []).not.toContain('resident-experience-graph');
    expect(legacy.enabledG2Features ?? []).not.toContain('resident-spontaneous-recall');
    expect(legacy.townDefinition?.gen2?.associativeRecall).toEqual({
      version: 'resident-associative-recall-v1',
      variant: 'facts',
    });
    const legacyContext = sliceOf(legacy);
    const legacySlice = legacyContext.associativeRecall as Record<string, unknown>;
    expect('spontaneousRecall' in legacySlice).toBe(false);
    expect('experienceGraph' in legacySlice).toBe(false);
    expect('encounterRecall' in (legacyContext.self as Record<string, unknown>)).toBe(false);

    // Graph-only: graph + extended recall on, spontaneous off via an explicit marker.
    const graphOnly = effectiveManifestWithOverrides(t.offManifest, {
      associativeRecall: false,
      experienceGraph: true,
      spontaneousRecall: false,
    });
    expect(graphOnly.enabledG2Features).toContain('resident-experience-graph');
    expect(graphOnly.enabledG2Features ?? []).not.toContain('resident-associative-recall');
    expect(graphOnly.enabledG2Features ?? []).not.toContain('resident-spontaneous-recall');
    expect(graphOnly.townDefinition?.gen2?.experienceGraph).toEqual({
      version: 'resident-experience-graph-v1',
    });
    expect(graphOnly.townDefinition?.gen2?.associativeRecall).toBeUndefined();
    expect(graphOnly.townDefinition?.gen2?.spontaneousRecall).toBeUndefined();
    const graphOnlyContext = sliceOf(graphOnly);
    const graphOnlySlice = graphOnlyContext.associativeRecall as Record<string, unknown>;
    expect(graphOnlySlice.experienceGraph).toBe(true);
    expect(graphOnlySlice.spontaneousRecall).toBe(false);
    expect('encounterRecall' in (graphOnlyContext.self as Record<string, unknown>)).toBe(false);
    expect((graphOnlySlice.encounters as unknown[]).length).toBe(1);

    // Graph + spontaneous: spontaneous marker omitted (absence means on); the split graph marker
    // stays so the planner never reads/restores state from the diagnostics trace.
    const graphSpontaneous = effectiveManifestWithOverrides(t.offManifest, {
      associativeRecall: false,
      experienceGraph: true,
      spontaneousRecall: { variant: 'facts' },
    });
    expect(graphSpontaneous.enabledG2Features).toContain('resident-experience-graph');
    expect(graphSpontaneous.enabledG2Features).toContain('resident-spontaneous-recall');
    expect(graphSpontaneous.enabledG2Features ?? []).not.toContain('resident-associative-recall');
    expect(graphSpontaneous.townDefinition?.gen2?.spontaneousRecall).toEqual({
      version: 'resident-spontaneous-recall-v1',
      variant: 'facts',
    });
    const graphSpontaneousSlice = sliceOf(graphSpontaneous).associativeRecall as Record<
      string,
      unknown
    >;
    expect('spontaneousRecall' in graphSpontaneousSlice).toBe(false);
    expect(graphSpontaneousSlice.experienceGraph).toBe(true);
    const { spontaneousRecall: _marker, ...graphOnlyBase } = graphOnlySlice;
    void _marker;
    expect(graphSpontaneousSlice).toEqual(graphOnlyBase);

    const thought = effectiveManifestWithOverrides(t.offManifest, {
      associativeRecall: false,
      experienceGraph: true,
      spontaneousRecall: { variant: 'thought' },
    });
    expect((sliceOf(thought).associativeRecall as Record<string, unknown>).variant).toBe('thought');

    // Spontaneous recall without the graph fails closed.
    expect(() =>
      effectiveManifestWithOverrides(t.offManifest, {
        associativeRecall: false,
        experienceGraph: false,
        spontaneousRecall: true,
      }),
    ).toThrow('spontaneous-recall-needs-experience-graph');
    expect(() =>
      effectiveManifestWithOverrides(t.offManifest, { spontaneousRecall: true }),
    ).toThrow('spontaneous-recall-needs-experience-graph');
  });

  test('split runtime overrides leave the stored manifest untouched', () => {
    const t = fixture('facts');
    const root = mkdtempSync(join(tmpdir(), 'split-context-runtime-'));
    clean.push(() => rmSync(root, { recursive: true, force: true }));
    const storedBefore = t.offManifest;
    const first = new OpenSocietyRuntime(root, storedBefore, undefined, {
      experienceGraph: true,
      spontaneousRecall: false,
    });
    try {
      expect(first.manifest.enabledG2Features).toContain('resident-experience-graph');
      expect(first.manifest.enabledG2Features ?? []).not.toContain('resident-spontaneous-recall');
      expect(first.journal.manifest.enabledG2Features ?? []).not.toContain(
        'resident-experience-graph',
      );
      expect(first.journal.manifest.townDefinition?.gen2?.experienceGraph).toBeUndefined();
      const context = first.context(t.actorId) as Record<string, unknown>;
      const slice = context.associativeRecall as Record<string, unknown>;
      expect(slice.spontaneousRecall).toBe(false);
    } finally {
      first.close();
    }
    const second = new OpenSocietyRuntime(root, undefined, undefined, {
      experienceGraph: true,
      spontaneousRecall: { variant: 'thought' },
    });
    try {
      expect(second.manifest.enabledG2Features).toContain('resident-spontaneous-recall');
      expect(second.journal.manifest.enabledG2Features ?? []).not.toContain(
        'resident-experience-graph',
      );
      expect(second.journal.manifest.townDefinition?.gen2?.spontaneousRecall).toBeUndefined();
      const slice = (second.context(t.actorId) as Record<string, unknown>)
        .associativeRecall as Record<string, unknown>;
      expect('spontaneousRecall' in slice).toBe(false);
      expect(slice.variant).toBe('thought');
    } finally {
      second.close();
    }
  });

  test('runtime feature override keeps the stored manifest untouched and gates context', () => {
    const t = fixture('facts');
    const root = mkdtempSync(join(tmpdir(), 'associative-context-runtime-'));
    clean.push(() => rmSync(root, { recursive: true, force: true }));
    const offRuntime = new OpenSocietyRuntime(root, t.offManifest);
    expect(offRuntime.manifest.enabledG2Features ?? []).not.toContain(
      'resident-associative-recall',
    );
    const storedFeatures = offRuntime.journal.manifest.enabledG2Features ?? [];
    offRuntime.close();
    const onRuntime = new OpenSocietyRuntime(root, undefined, undefined, {
      associativeRecall: { variant: 'thought' },
    });
    try {
      expect(onRuntime.manifest.enabledG2Features).toContain('resident-associative-recall');
      expect(onRuntime.manifest.townDefinition?.gen2?.associativeRecall).toEqual({
        version: 'resident-associative-recall-v1',
        variant: 'thought',
      });
      // The journal's stored manifest keeps its original bytes and feature list.
      expect(onRuntime.journal.manifest.enabledG2Features ?? []).not.toContain(
        'resident-associative-recall',
      );
      expect(onRuntime.journal.manifest.enabledG2Features ?? []).toEqual(storedFeatures);
      const context = onRuntime.context(t.actorId) as Record<string, unknown>;
      expect(context.associativeRecall).toBeDefined();
    } finally {
      onRuntime.close();
    }
  });
});
