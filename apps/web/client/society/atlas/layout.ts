import type { AtlasSite, TownAtlas } from '@aivilization/observability';

export type Point = { x: number; z: number };
export type Plot = Point & { site: AtlasSite };
export type Selection = { kind: 'person' | 'site'; id: string };

export function seed(id: string): number {
  let hash = 5381;
  for (const letter of id) hash = Math.imul(hash, 33) ^ letter.charCodeAt(0);
  return hash >>> 0;
}

export const riverX = 24;
// Each ring adds two blocks east/west and one north/south. The river owns its own strip.
function* lots() {
  for (let r = 0; ; r++) {
    const ring = [];
    for (let z = -r; z <= r; z++)
      for (let x = -2 * r; x <= 2 * r; x++) {
        if (Math.abs(z) === r || Math.abs(x) > 2 * (r - 1)) ring.push({ x, z });
      }
    ring.sort((a, b) => Math.hypot(a.x, a.z * 1.7) - Math.hypot(b.x, b.z * 1.7));
    for (const cell of ring) yield { x: cell.x * 10 + (cell.x > 2 ? 8 : 0), z: cell.z * 10 };
  }
}

// Keep the founding square together. All extra addresses follow their permanent slot, never
// their current array index (an earlier demolition must not relocate the neighbourhood).
const landmarks = [
  'county-gate',
  'county-clinic',
  'county-market',
  'county-office',
  'county-noodle-shop',
  'county-school',
  'county-tavern',
  'county-restaurant',
];
export function layout(sites: readonly AtlasSite[], foundingLocations: readonly string[]): Plot[] {
  const cells = lots();
  const reserved = new Map<number, Point>();
  for (const id of landmarks) {
    const slot = foundingLocations.indexOf(id);
    if (slot !== -1) reserved.set(slot, cells.next().value!);
  }
  const max = Math.max(-1, ...sites.map((s) => s.slot));
  for (let slot = 0; slot <= max; slot++)
    if (!reserved.has(slot)) reserved.set(slot, cells.next().value!);
  return sites.map((site) => ({ site, ...reserved.get(site.slot)! }));
}

export function residentsAround(plots: readonly Plot[], people: TownAtlas['people']) {
  const addresses = new Map(
    plots.filter((p) => p.site.id.startsWith('place:')).map((p) => [p.site.locationId, p]),
  );
  const counts = new Map<string, number>();
  const markers = new Map<string, Point>();
  for (const person of people) {
    const plot = addresses.get(person.locationId);
    if (!plot) continue;
    const n = counts.get(person.locationId) ?? 0;
    counts.set(person.locationId, n + 1);
    const side = Math.floor(n / 9) % 4;
    const across = (((n * 5 + 4) % 9) - 4) * 0.78;
    const out = 3.15 + (Math.floor(n / 36) % 3) * 0.68;
    const x = [across, out, -across, -out][side]!;
    const z = [out, -across, -out, across][side]!;
    markers.set(person.residentId, { x: plot.x + x, z: plot.z + z });
  }
  return markers;
}
