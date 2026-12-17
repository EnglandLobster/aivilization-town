import type { AtlasMap, AtlasSite } from '@aivilization/observability';
import type { Plot, Point } from './layout';

// Existing miniature lots span eight scene units. One common scale keeps the
// relative distances, footprints and parcel boundaries of every map intact.
export const metres = 8;
export const point = (p: { x: number; y: number }): Point => ({ x: p.x / metres, z: p.y / metres });
export function rectangle(p: { x: number; y: number; widthM: number; heightM: number }) {
  return {
    ...point({ x: p.x + p.widthM / 2, y: p.y + p.heightM / 2 }),
    width: p.widthM / metres,
    depth: p.heightM / metres,
  };
}

export function mappedPlots(map: AtlasMap, sites: readonly AtlasSite[]): Plot[] {
  const places = new Map(map.places.map((p) => [p.locationId, p]));
  const parcels = new Map(map.parcels.map((p) => [p.parcelId, p]));
  const plots: Plot[] = [];
  const tenants = new Map<string, AtlasSite['firms']>();
  for (const s of sites) {
    if (s.locationId && s.id.startsWith('firm:'))
      tenants.set(s.locationId, [
        ...(tenants.get(s.locationId) ?? []),
        ...s.firms.filter((f) => f.status === 'active'),
      ]);
  }
  for (const address of sites) {
    const extra = address.locationId && tenants.get(address.locationId);
    const site = extra ? { ...address, firms: [...address.firms, ...extra] } : address;
    // A new tenant belongs to its recorded address. Don't stack another building on the host.
    if (site.id.startsWith('firm:')) continue;
    const parcelId = site.building?.parcel;
    if (parcelId) {
      const parcel = parcels.get(parcelId);
      if (parcel) plots.push({ ...rectangle(parcel), site });
      continue;
    }
    const p = site.locationId && places.get(site.locationId);
    if (p && p.x !== undefined && p.y !== undefined && p.widthM && p.heightM)
      plots.push({
        ...point({ x: p.x, y: p.y }),
        site,
        width: p.widthM / metres,
        depth: p.heightM / metres,
      });
  }
  return plots;
}

type Edge = { to: string; length: number };
export function roadNetwork(map: AtlasMap, plots: readonly Plot[]) {
  const nodes = new Map(map.roadNodes.map((n) => [n.nodeId, point(n)]));
  const addresses = new Map(
    plots.filter((p) => p.site.locationId).map((p) => [p.site.locationId, p]),
  );
  const access = new Map(map.placeAccess.map((p) => [p.locationId, p.roadNodeId]));
  const fronts = new Set(map.placeAccess.filter((p) => p.accessM === 0).map((p) => p.roadNodeId));
  const graph = new Map<string, Edge[]>();
  const connect = (from: string, to: string, length: number) => {
    const edges = graph.get(from) ?? [];
    edges.push({ to, length });
    graph.set(from, edges);
  };
  const segments = map.roadSegments.map((s) => {
    const { fromNodeId: a, toNodeId: b, lengthM } = s;
    connect(a, b, lengthM);
    connect(b, a, lengthM);
    return { a: nodes.get(a)!, b: nodes.get(b)!, kind: s.kind };
  });

  // The engine folds junctions into a walking link, stopping at the next
  // frontage. Expand each recorded leg separately, never shortcut the itinerary.
  // Buses record only endpoints, so intervening frontages aren't terminals.
  const cache = new Map<string, Point[]>();
  function between(from: string, to: string, ride: boolean): Point[] | undefined {
    // Canonicalise undirected legs before breaking equal-distance ties. A bus
    // travelling back must follow the same line as the outbound coach.
    if (from > to) return between(to, from, ride)?.slice().reverse();
    const key = JSON.stringify([from, to, ride]);
    if (cache.has(key)) return cache.get(key);
    const frontier = new Map([[from, 0]]);
    const done = new Set<string>();
    const previous = new Map<string, string>();
    while (frontier.size) {
      let best = Infinity,
        id = '';
      for (const [candidate, d] of frontier)
        if (d < best || (d === best && candidate < id)) {
          best = d;
          id = candidate;
        }
      if (id === to) {
        const path = [nodes.get(id)!];
        while (id !== from) {
          id = previous.get(id)!;
          path.unshift(nodes.get(id)!);
        }
        cache.set(key, path);
        return path;
      }
      frontier.delete(id);
      done.add(id);
      if (!ride && id !== from && fronts.has(id)) continue;
      for (const e of graph.get(id) ?? []) {
        const d = best + e.length;
        if (done.has(e.to) || d >= (frontier.get(e.to) ?? Infinity)) continue;
        frontier.set(e.to, d);
        previous.set(e.to, id);
      }
    }
    return undefined;
  }
  function route(ids: readonly string[], ride: boolean) {
    const points: Point[] = [];
    let length = 0;
    function append(p: Point) {
      const last = points.at(-1);
      if (last) {
        const d = Math.hypot(p.x - last.x, p.z - last.z);
        if (!d) return;
        length += d;
      }
      points.push({ x: p.x, z: p.z });
    }
    for (let i = 1; i < ids.length; i++) {
      const a = ids[i - 1]!,
        b = ids[i]!,
        from = access.get(a),
        to = access.get(b);
      if (from && to) {
        const path = between(from, to, ride);
        if (!path) return;
        if (i === 1 && addresses.has(a)) append(addresses.get(a)!);
        path.forEach(append);
        if (i === ids.length - 1 && addresses.has(b)) append(addresses.get(b)!);
      } else {
        // Newly commissioned addresses have a recorded link to a parent,
        // but no street geometry. Interpolate just this last link to the lot.
        const start = addresses.get(a),
          end = addresses.get(b);
        if (ride || !start || !end || !(start.site.building?.parcel || end.site.building?.parcel))
          return;
        append(start);
        append(end);
      }
    }
    return length > 0 ? { points, length, mapped: true } : undefined;
  }
  const lines = map.transitLines.map((line) => ({ ...line, path: route(line.stops, true) }));
  return { segments, route, lines };
}
export type Roads = ReturnType<typeof roadNetwork>;
