import type { AtlasSite } from '@aivilization/observability';

export type Point = { x: number; z: number };
export type Plot = Point & { site: AtlasSite; width?: number; depth?: number };
/** A parcel stays selectable before its building exists and after it changes hands. */
export type Selection = { kind: 'person' | 'site' | 'parcel'; id: string };

export function seed(id: string): number {
  let hash = 5381;
  for (const letter of id) hash = Math.imul(hash, 33) ^ letter.charCodeAt(0);
  return hash >>> 0;
}

const riverWidth = 8;
export const riverX = 25 + riverWidth / 2;

function block(x: number, z: number) {
  return { x: x * 10 + (x > 2 ? riverWidth : 0), z: z * 10 };
}
// Each ring adds two blocks east/west and one north/south. The river owns its own strip.
function* lots() {
  for (let r = 0; ; r++) {
    const ring = [];
    for (let z = -r; z <= r; z++)
      for (let x = -2 * r; x <= 2 * r; x++) {
        if (Math.abs(z) === r || Math.abs(x) > 2 * (r - 1)) ring.push({ x, z });
      }
    ring.sort((a, b) => Math.hypot(a.x, a.z * 1.7) - Math.hypot(b.x, b.z * 1.7));
    for (const cell of ring) yield block(cell.x, cell.z);
  }
}

// The county diorama groups the school and residential streets west of the square,
// workshops to the east and tall stacks at the back. These are illustrative coordinates.
// Only the founding slots are placed by name. Missing lots stay available for growth.
const countyBlocks = [
  ['woodlot', 'middle', 'gym', 'inn', 'office', 'power', 'brickworks', 'cement', 'textile'],
  [
    'home-6',
    'home-4',
    'school',
    'clinic',
    'bank',
    'vocational',
    'carpentry',
    'hardware',
    'transport',
  ],
  ['home-3', 'home-1', 'home-2', 'tavern', 'gate', 'market', 'home-8', 'warehouse', 'garment'],
  [
    'home-5',
    'home-7',
    'clothing',
    'restaurant',
    'supermarket',
    'grocery',
    'fishpond',
    'oil-press',
    'slaughter',
  ],
  [
    'appliance',
    'repair',
    'barber',
    'furniture',
    'noodle-shop',
    'tofu',
    'teahouse',
    'mill',
    'farm-fields',
  ],
];

export function layout(sites: readonly AtlasSite[], foundingLocations: readonly string[]): Plot[] {
  const reserved = new Map<number, Point>();
  const occupied = new Set<string>();
  if (foundingLocations.includes('county-gate')) {
    const bank = sites.find((s) => s.id === 'institution:bank');
    countyBlocks.forEach((row, z) =>
      row.forEach((name, x) => {
        const slot =
          name === 'bank'
            ? bank?.slot
            : foundingLocations.indexOf(name === 'farm-fields' ? name : 'county-' + name);
        if (slot === undefined || slot < 0) return;
        const cell = block(x - 4, z - 2);
        reserved.set(slot, cell);
        occupied.add(cell.x + '/' + cell.z);
      }),
    );
  }
  // An earlier demolition must not relocate another address, including on rewind.
  const cells = lots();
  function nextFree() {
    let cell = cells.next().value!;
    while (occupied.has(cell.x + '/' + cell.z)) cell = cells.next().value!;
    return cell;
  }
  const max = Math.max(-1, ...sites.map((s) => s.slot));
  for (let slot = 0; slot <= max; slot++) if (!reserved.has(slot)) reserved.set(slot, nextFree());
  return sites.map((site) => ({ site, ...reserved.get(site.slot)! }));
}
