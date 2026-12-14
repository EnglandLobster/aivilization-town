import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest } from '../runProfile';

const HOUR = 3_600_000;

describe('county appointments (appointed-governance-v1)', () => {
  it('fills, reviews and renews the offices, and a reopened town reads the same seats', () => {
    const root = mkdtempSync(join(tmpdir(), 'appointments-'));
    try {
      const manifest = createTownManifest({
        profile: 'county-g2',
        count: 40,
        seed: 'loop-audit-s0',
      });
      const runtime = new OpenSocietyRuntime(root, manifest);
      let n = 0;
      // Past the first three-day term: the county has reviewed both offices once.
      while (runtime.state.world.clock.now < 3 * 24 * HOUR + HOUR) {
        const res = runtime.advanceTime(HOUR, `step-${++n}`);
        expect(res.ok, res.error).toBe(true);
      }
      const seats = () =>
        JSON.stringify(
          Object.values(runtime.state.world.publicGovernance!.authority.offices!.seats).map((s) => [
            s.officeId,
            s.holder,
          ]),
        );
      const seen = seats();
      const mayor = runtime.state.world.publicGovernance!.authority.offices!.seats['mayor']!;
      expect(mayor.holder).toBeDefined();
      // A holder with nothing neglected is renewed: a new term from the review instant.
      expect(mayor.holder!.since).toBeGreaterThanOrEqual(3 * 24 * HOUR);
      runtime.close();
      const reopened = new OpenSocietyRuntime(root, manifest);
      const same = JSON.stringify(
        Object.values(reopened.state.world.publicGovernance!.authority.offices!.seats).map((s) => [
          s.officeId,
          s.holder,
        ]),
      );
      reopened.close();
      expect(same).toBe(seen);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);
});
