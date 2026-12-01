import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createTownManifest, TOWN_INFRASTRUCTURE } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

/** `init --infrastructure`: every infrastructure policy at once. Scripted mechanism evidence only. */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});

test('the infrastructure umbrella founds a town with all five policies and the flags they imply', () => {
  const root = mkdtempSync(join(tmpdir(), 'infrastructure-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const r = new OpenSocietyRuntime(
    root,
    createTownManifest({ count: 3, districts: 2, ...TOWN_INFRASTRUCTURE }),
  );
  clean.push(() => r.close());
  expect(r.manifest.provenance).toMatchObject({
    transit: 'town-transit-v1',
    logistics: 'town-logistics-v1',
    publicServices: 'public-services-v1',
    courts: 'town-courts-v1',
    townArchive: 'town-archive-v1',
  });
  const w = r.state.world;
  expect(w.publicTransit).toBeDefined();
  expect(w.residentLogistics).toBeDefined();
  expect(w.publicServices).toBeDefined();
  expect(w.publicCourts).toBeDefined();
  expect(r.manifest.initialWorld).toMatchObject({
    publicTransit: {},
    residentLogistics: {},
    publicServices: {},
    publicCourts: {},
  });
  const authority = w.publicGovernance!.authority;
  expect(authority.grant.actions).toEqual(
    expect.arrayContaining(['set-transit', 'set-services', 'set-logistics', 'set-courts']),
  );
  expect(authority.offices!.offices.map((o) => o.id)).toContain('judge');
  // Transit still needs two districts; the umbrella does not invent one.
  expect(() => createTownManifest({ count: 3, districts: 1, ...TOWN_INFRASTRUCTURE })).toThrow(
    'transit-requires-two-districts',
  );
});
