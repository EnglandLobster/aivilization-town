import { writeCivPresence } from '@aivilization/world';
import { ObservationHistory } from './history';
import { observationAtlas } from './document';
import { createOpenSocietyManifest } from '../../manifest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { countyMembers, readCountyAtlas } from './county';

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
  contractId: 'a',
  buyerTown: 'hewan',
  buyerEnterpriseId: 'shop',
  sellerTown: 'lingkou',
  sellerEnterpriseId: 'shop',
  commodity: '米',
  quantity: 3,
  escrowCents: 450,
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
                event('InterTownContractAccepted', { side: 'seller', contract: order }),
                event('ResidentDepartedForTown', { journey: trip }),
                event('ResidentArrivedFromTown', { journey: back, at: 30 }),
                event('TownGazettePublished', { gazette: { values: { population: 1 }, asOf: 31 } }),
                event('AgentDied', { agentId: 'lk:1' }),
              ]
            : id === 'hewan'
              ? [
                  event('InterTownContractAccepted', { side: 'buyer', contract: order }),
                  event('InterTownShipmentArrived', { contractId: 'a', at: 10 }),
                  event('WagePaid', { agentId: 'lk:1', laborSeconds: 100 }),
                  event('ResidentArrivedFromTown', { journey: trip, at: 20 }),
                  event('WagePaid', { agentId: 'lk:1', laborSeconds }),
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
      const doc = readCountyAtlas(root);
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
  const manifest = createOpenSocietyManifest({ count: 3, seed: 'away' });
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
