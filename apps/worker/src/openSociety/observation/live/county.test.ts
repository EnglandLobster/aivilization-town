import { writeCivPresence } from '@aivilization/world';
import { ObservationHistory } from './history';
import { observationAtlas } from './document';
import {
  appendFileSync,
  renameSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { forEachCommittedRecord } from '../../journal';
import { countyMembers, countyOf, CountyTownRecord } from './county';
import { readObserverManifest } from './source';
import { smallCounty } from '../../testFixtures/smallTownDefinition';
import { createOpenSocietyManifest } from '../../testFixtures/manifests';

/** What the threads of the towns do together: every record once, and their parts as one. */
const countyIn = (root: string) =>
  countyOf(
    countyMembers.map((id) => {
      const town = join(root, 'towns', id);
      const record = new CountyTownRecord(id, readObserverManifest(town));
      forEachCommittedRecord(town, (commit) => record.record(commit));
      return record.part();
    }),
  );

const trip = {
  actorId: 'lk:1',
  fromTown: 'lingkou',
  toTown: 'hewan',
  mode: 'sojourn',
  journeyId: 'there',
  memorySummary: 'private notebook',
};
const back = { ...trip, fromTown: 'hewan', toTown: 'lingkou', returning: true, journeyId: 'back' };
const order = {
  orderId: 'a',
  buyerTown: 'hewan',
  buyerEnterpriseId: 'shop',
  sellerTown: 'lingkou',
  sellerEnterpriseId: 'shop',
  commodity: '米',
  quantity: 3,
  goodsCents: 450,
  freightCents: 30,
};
const event = (type: string, payload: object) => ({ type, payload });

test.each([0, 30])(
  'arrival is counted once and employment needs work during the stay (%i seconds)',
  (laborSeconds) => {
    const root = mkdtempSync(join(tmpdir(), 'county-atlas-'));
    try {
      for (const id of countyMembers) {
        const dir = join(root, 'towns', id);
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, 'manifest.json'),
          JSON.stringify({
            residents: id === 'lingkou' ? [{ id: 'lk:1', displayName: '林林' }] : [],
            initialWorld: { enterprises: { shop: { name: id + '商店' } } },
            townDefinition: {
              civ: {
                trade: {
                  federation: {
                    townId: id,
                    civilizationId: 'civilization-2024-g2',
                    routes: [{ routeId: 'road', towns: ['lingkou', 'hewan'], distanceKm: 45 }],
                  },
                },
              },
            },
          }),
        );
        const events =
          id === 'lingkou'
            ? [
                event('InterTownOrderSent', { order }),
                event('ResidentDepartedForTown', { journey: trip }),
                event('ResidentArrivedFromTown', { journey: back, at: 30 }),
                event('TownGazettePublished', { gazette: { values: { population: 1 }, asOf: 31 } }),
                event('AgentDied', { agentId: 'lk:1' }),
              ]
            : id === 'hewan'
              ? [
                  event('InterTownOrderPlaced', { order }),
                  event('InterTownOrderArrived', {
                    orderId: 'a',
                    at: 10,
                    quantity: order.quantity,
                  }),
                  event('ResidentLaborCommitted', {
                    actorId: 'lk:1',
                    labor: { session: { elapsedMs: 100_000 } },
                  }),
                  event('ResidentArrivedFromTown', { journey: trip, at: 20 }),
                  event('ResidentLaborCommitted', {
                    actorId: 'lk:1',
                    labor: { session: { elapsedMs: laborSeconds * 1000 } },
                  }),
                  event('ResidentDepartedForTown', { journey: back }),
                ]
              : [];
        writeFileSync(
          join(dir, 'journal.jsonl'),
          events
            .map((e, i) => JSON.stringify({ sequence: i + 1, worldEvents: [e] }) + '\n')
            .join('') + '{"sequence":',
        );
      }
      const doc = countyIn(root);
      expect(doc.roads).toHaveLength(1);
      expect(doc.arrivals).toMatchObject([
        {
          kind: 'goods',
          seller: 'lingkou商店',
          buyer: 'hewan商店',
          cents: 450,
          freight: 30,
          commit: 2,
        },
        { kind: 'sojourn', resident: 'lk:1', name: '林林', commit: 4 },
        { kind: 'return', resident: 'lk:1', worked: laborSeconds > 0, commit: 3 },
      ]);
      expect(doc.towns[0]).toMatchObject({ present: 0, gazettes: [{ population: 1 }] });
      expect(doc.towns[1]?.present).toBe(0);
      expect(JSON.stringify(doc)).not.toContain('private notebook');
      expect(
        readFileSync(join(root, 'towns/lingkou/journal.jsonl'), 'utf8').endsWith('{"sequence":'),
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test('an account retained at home grants no local presence during a stay in another town', () => {
  const manifest = createOpenSocietyManifest({
    definition: smallCounty(3),
    seed: 'away',
  });
  const id = manifest.residents[0]!.id;
  const initialWorld = writeCivPresence(manifest.initialWorld, {
    residents: { [id]: { status: 'away', since: 0, townId: 'hewan' } },
  });
  const history = new ObservationHistory('unused', { ...manifest, initialWorld });
  const atlas = observationAtlas(history, 0, id);
  expect(atlas.people.some((p) => p.residentId === id)).toBe(false);
  expect(atlas.overview.population).toEqual({ residents: 2, visitors: 0 });
  expect(atlas.resident).toBeUndefined();
});

test('move in, settle, and move back across segmented logs without double-counting', () => {
  const root = mkdtempSync(join(tmpdir(), 'county-migration-'));
  try {
    const town = (id: string) => join(root, 'towns', id);
    const log = (id: string) => join(town(id), 'journal.jsonl');
    const [a, b, c] = countyMembers;
    for (const id of countyMembers) {
      mkdirSync(town(id), { recursive: true });
      writeFileSync(
        join(town(id), 'manifest.json'),
        JSON.stringify({
          residents: [],
          initialWorld: { enterprises: {}, clock: { now: 0 } },
          townDefinition: {
            civ: {
              trade: {
                federation: { townId: id, civilizationId: 'civilization-2024-g2', routes: [] },
              },
            },
          },
        }),
      );
      writeFileSync(log(id), '');
    }
    const snapshot = () => countyIn(root);
    const count = new Map<string, number>();
    function add(id: string, ...worldEvents: object[]) {
      const sequence = (count.get(id) ?? 0) + 1;
      count.set(id, sequence);
      appendFileSync(log(id), JSON.stringify({ sequence, worldEvents }) + '\n');
    }
    const check = (people: number[], transit: number) => {
      const doc = snapshot();
      expect(doc.towns.map((t) => t.present)).toEqual(people);
      expect(doc.inTransit).toBe(transit);
    };
    const natural = event('ResidentMovedIn', { residentId: trip.actorId });
    add(a, natural);
    check([1, 0, 0], 0);
    mkdirSync(join(town(a), 'journal-segments'));
    renameSync(log(a), join(town(a), 'journal-segments', '000000000001-000000000001.jsonl'));
    const move = { ...trip, mode: 'settle' };
    const home = { ...back, mode: 'settle', returning: false };
    const hour = event('SimulationTimeAdvanced', { next: { now: 3600000 } });
    add(a, hour, event('ResidentDepartedForTown', { journey: move }));
    add(b, hour);
    check([1, 0, 0], 0);
    add(c, hour);
    check([0, 0, 0], 1);
    add(b, event('ResidentArrivedFromTown', { journey: move, at: 3600000 }));
    check([0, 1, 0], 0);
    expect(snapshot().towns[1]).toMatchObject({ settled: 1, guests: 0, away: 0 });
    add(b, event('ResidentDepartedForTown', { journey: home }));
    check([0, 0, 0], 1);
    add(a, event('ResidentArrivedFromTown', { journey: home, at: 3600000 }));
    check([1, 0, 0], 0);
    add(a, event('AgentEmigrated', { agentId: trip.actorId }));
    check([0, 0, 0], 0);
    // A stay keeps the home town: a guest where they are, away at home, never settled.
    const stay = { ...trip, actorId: 'lk:2', toTown: c, journeyId: 'stay' };
    add(a, event('ResidentMovedIn', { residentId: 'lk:2' }));
    add(a, event('ResidentDepartedForTown', { journey: stay }));
    add(c, event('ResidentArrivedFromTown', { journey: stay, at: 3600000 }));
    check([0, 0, 1], 0);
    expect(snapshot().towns.map((t) => [t.guests, t.settled, t.away])).toEqual([
      [0, 0, 1],
      [0, 0, 0],
      [1, 0, 0],
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
