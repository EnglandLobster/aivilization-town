import societyObservation from './fixtures/society-observation-v1.json';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { describe, expect, test } from 'vitest';
import {
  MAP_VIEW,
  badgeWidth,
  buildPlaceNodes,
  driftInside,
  humanizeResidentId,
  initialOf,
  personDots,
  personTone,
  placeKindGroup,
  unmappedPeople,
} from '../client/society/logic/layout';
import {
  busiestPlace,
  footTraffic,
  heatLevel,
  sampleAt,
  windowArrivals,
} from '../client/society/logic/traffic';

const document = parseSocietyObservationDocument(societyObservation);
const frameIds = document.frames.flatMap((frame) =>
  frame.people.map((person) => person.locationId),
);

describe('society map layout', () => {
  test('maps every recorded place into the view box with distinct centres', () => {
    const nodes = buildPlaceNodes(document.places, frameIds);
    expect(nodes).toHaveLength(document.places.length);
    const centres = new Set<string>();
    for (const node of nodes) {
      expect(node.rect.x).toBeGreaterThanOrEqual(0);
      expect(node.rect.y).toBeGreaterThanOrEqual(0);
      expect(node.rect.x + node.rect.width).toBeLessThanOrEqual(MAP_VIEW.width);
      expect(node.rect.y + node.rect.height).toBeLessThanOrEqual(MAP_VIEW.height);
      expect(node.semantic).toBe(false);
      centres.add(`${Math.round(node.center.x)}:${Math.round(node.center.y)}`);
    }
    expect(centres.size).toBe(nodes.length);
  });

  test('classifies place kinds and marks residences', () => {
    const nodes = buildPlaceNodes(document.places);
    const byId = new Map(nodes.map((node) => [node.locationId, node]));
    expect(byId.get('clinic')?.group).toBe('health');
    expect(byId.get('market')?.group).toBe('commerce');
    expect(byId.get('restaurant')?.group).toBe('commerce');
    expect(byId.get('school')?.group).toBe('education');
    expect(byId.get('town-square')?.group).toBe('civic');
    expect(byId.get('workshop')?.group).toBe('production');
    expect(byId.get('residential-block')?.group).toBe('residence');
    expect(byId.get('residential-block')?.residential).toBe(true);
    expect(placeKindGroup('an-unknown-kind')).toBe('other');
  });

  test('falls back to a deterministic grid when a rect is missing, and keeps extra frame places', () => {
    const synthetic = [
      { locationId: 'a', kind: 'market', present: 1, traffic: [], residential: false },
      { locationId: 'b', kind: 'mystery', present: 0, traffic: [], residential: false },
    ];
    const nodes = buildPlaceNodes(synthetic, ['b', 'ghost']);
    expect(nodes).toHaveLength(3);
    const ids = nodes.map((node) => node.locationId);
    expect(ids).toEqual(['a', 'b', 'ghost']);
    expect(nodes.find((node) => node.locationId === 'a')?.semantic).toBe(true);
    expect(nodes.find((node) => node.locationId === 'b')?.group).toBe('other');
    expect(new Set(nodes.map((node) => `${node.center.x}:${node.center.y}`)).size).toBe(3);
    const again = buildPlaceNodes(synthetic, ['b', 'ghost']);
    expect(again.map((node) => node.center)).toEqual(nodes.map((node) => node.center));
  });

  test('drift stays inside the rect and is deterministic', () => {
    const rect = { x: 0.5, y: 0.5, width: 0.3, height: 0.3 };
    const first = driftInside('resident-0001', rect, 1_000_000);
    const second = driftInside('resident-0001', rect, 1_000_000);
    const later = driftInside('resident-0001', rect, 1_200_000);
    expect(first).toEqual(second);
    expect(first).not.toEqual(later);
    for (const point of [first, later]) {
      expect(point.x).toBeGreaterThanOrEqual(rect.x - rect.width / 2);
      expect(point.x).toBeLessThanOrEqual(rect.x + rect.width / 2);
      expect(point.y).toBeGreaterThanOrEqual(rect.y - rect.height / 2);
      expect(point.y).toBeLessThanOrEqual(rect.y + rect.height / 2);
    }
  });

  test('places each person at their committed place and never invents one', () => {
    const nodes = buildPlaceNodes(document.places, frameIds);
    const frame = document.frames[0]!;
    const dots = personDots(frame, nodes, frame.at);
    expect(dots).toHaveLength(3);
    const workshop = nodes.find((node) => node.locationId === 'workshop')!;
    for (const dot of dots) {
      expect(dot.locationId).toBe('workshop');
      expect(dot.x).toBeGreaterThanOrEqual(workshop.rect.x);
      expect(dot.x).toBeLessThanOrEqual(workshop.rect.x + workshop.rect.width);
      expect(dot.y).toBeGreaterThanOrEqual(workshop.rect.y);
      expect(dot.y).toBeLessThanOrEqual(workshop.rect.y + workshop.rect.height);
    }
    expect(unmappedPeople(frame, nodes)).toEqual([]);
  });

  test('keeps stable initials, tones and badge widths', () => {
    expect(humanizeResidentId('resident-0002')).toBe('居民 0002');
    expect(humanizeResidentId('visitor-x')).toBe('visitor-x');
    expect(initialOf('居民 0001', 'resident-0001')).toBe('01');
    expect(initialOf('Alice', 'visitor-a')).toBe('A');
    expect(personTone('resident-0001')).toBe(personTone('resident-0001'));
    expect(personTone('resident-0001')).toBeGreaterThanOrEqual(0);
    expect(personTone('resident-0001')).toBeLessThan(6);
    expect(badgeWidth('步行中')).toBeGreaterThanOrEqual(44);
    expect(badgeWidth('一个非常非常长的活动阶段标签')).toBeLessThanOrEqual(126);
  });
});

describe('society foot traffic', () => {
  const clinic = document.places.find((place) => place.locationId === 'clinic')!;
  const residential = document.places.find((place) => place.locationId === 'residential-block')!;

  test('reads the last committed sample, clamped at both ends', () => {
    expect(sampleAt(clinic.traffic, -1).present).toBe(clinic.traffic[0]?.present);
    expect(sampleAt(clinic.traffic, 4_500_000).present).toBe(1);
    expect(sampleAt(clinic.traffic, 24_661_000).present).toBe(1);
    expect(sampleAt([], 10)).toEqual({ at: 10, arrivals: 0, present: 0 });
  });

  test('sums arrivals only inside the rolling window', () => {
    expect(windowArrivals(clinic.traffic, 4_500_000, 3_600_000)).toBe(1);
    expect(windowArrivals(clinic.traffic, 5_400_000, 3_600_000)).toBe(1);
    expect(windowArrivals(clinic.traffic, 6_600_000, 3_600_000)).toBe(1);
    expect(windowArrivals(clinic.traffic, 22_861_000, 3_600_000)).toBe(0);
    expect(windowArrivals(clinic.traffic, 0, 3_600_000)).toBe(0);
  });

  test('normalizes heat against the busiest public place', () => {
    const traffic = footTraffic(document.places, 4_500_000);
    expect(traffic.get('clinic')?.arrivals).toBe(1);
    expect(traffic.get('market')?.arrivals).toBe(1);
    expect(traffic.get('clinic')?.heat).toBe(1);
    expect(traffic.get('workshop')?.heat).toBe(0);
    expect(traffic.get('workshop')?.level).toBe(0);
    expect(traffic.get('residential-block')?.heat).toBe(0);
    expect(traffic.get('residential-block')?.residential).toBe(true);
    expect(busiestPlace(traffic)?.arrivals).toBe(1);
  });

  test('a residence never sets the scale, and an all-zero window stays zero', () => {
    const quiet = document.places.map((place) =>
      place.locationId === 'residential-block'
        ? {
            ...place,
            traffic: [{ at: 0, arrivals: 10_000, present: 10_000 }],
          }
        : { ...place, traffic: [{ at: 0, arrivals: 0, present: 0 }] },
    );
    const zero = footTraffic(quiet, 0);
    expect(zero.get('clinic')?.heat).toBe(0);
    expect(zero.get('clinic')?.level).toBe(0);
    expect(zero.get('residential-block')?.arrivals).toBe(10_000);
    expect(zero.get('residential-block')?.heat).toBe(0);
    expect(busiestPlace(zero)).toBeNull();
  });

  test('bucket levels are bounded', () => {
    expect(heatLevel(0)).toBe(0);
    expect(heatLevel(-1)).toBe(0);
    expect(heatLevel(0.01)).toBe(1);
    expect(heatLevel(0.5)).toBe(2);
    expect(heatLevel(1)).toBe(4);
    expect(heatLevel(3)).toBe(4);
    expect(residential.present).toBe(0);
  });
});
