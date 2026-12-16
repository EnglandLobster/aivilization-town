import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { createTownObserver } from './observation/live';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

describe('market-calendar-v1 read-only fishbowl export', () => {
  test(
    'atlas and observation document carry lunar date and market-day crowd fields',
    { timeout: 120_000 },
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'g2-market-observer-'));
      try {
        const life = townV2LifeFeatures(1);
        const manifest = createTownManifest({
          profile: 'county-g2',
          count: 40,
          seed: 'market-observer',
          body: life.body,
          routines: life.routines,
          interrupts: life.interrupts,
          readableTime: life.readableTime,
        });
        const runtime = new OpenSocietyRuntime(dir, manifest);
        try {
          // Town Day 3 is lunar 腊月初四, a market day; the town clock stops at the market time 10:00.
          const target = 2 * DAY_MS + 10 * HOUR_MS + 30 * 60_000;
          let seq = 0;
          while (runtime.state.world.clock.now < target) {
            const remaining = target - runtime.state.world.clock.now;
            const res = runtime.advanceTime(
              Math.min(6 * HOUR_MS, remaining),
              `market-obs-${++seq}`,
            );
            expect(res.ok, res.error).toBe(true);
          }
          const facts = runtime.state.world.marketDay;
          expect(facts?.crowd.some((record) => record.channel === 'market-day')).toBe(true);
        } finally {
          runtime.close();
        }
        const observer = createTownObserver({ root: dir });
        observer.refresh();
        const atlas = observer.atlas();
        const document = observer.document();
        expect(() => parseSocietyObservationDocument(document)).not.toThrow();
        expect(atlas.marketDay).toMatchObject({
          dayNumber: 3,
          solarDate: '2025-01-03',
          lunarText: '腊月初四',
          isMarketDay: true,
          marketPlaces: ['county-market'],
          usualDayCrowd: 20,
          marketDayCrowd: 60,
        });
        expect(atlas.marketDay?.crowd.today.marketDayExpected).toBe(60);
        expect(document.marketDay).toEqual(atlas.marketDay);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
