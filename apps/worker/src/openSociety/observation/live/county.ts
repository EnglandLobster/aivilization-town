import {
  observedResidentName,
  type CountyAtlas,
  type CountyTown,
  type CountyVisit,
  type TownStatsBulletin,
} from '@aivilization/observability';
import { isResidentPresent, type WorldEvent } from '@aivilization/world';
import { CIVILIZATION_2024_G2_ID } from '@aivilization/content/civilization2024G2';
import type { OpenSocietyCommit, OpenSocietyManifest } from '../../types';

/** The three G2 members are also the only filesystem keys accepted by the map adapter. */
export const countyMembers = ['lingkou', 'hewan', 'chengguan'] as const;

function worker(event: WorldEvent) {
  switch (event.type) {
    case 'ResidentLaborCommitted':
      if ((event.payload.labor?.session.elapsedMs ?? 0) > 0) return event.payload.actorId;
      break;
    case 'PublicLaborCommitted':
      if ((event.payload.body?.workedMs ?? 0) > 0) return event.payload.actorId;
      break;
  }
  return undefined;
}

type Order = Extract<WorldEvent, { type: 'InterTownOrderPlaced' }>['payload']['order'];
type Names = Map<string, string>;

/** Scope employment evidence to one visit at the host. A refused arrival is never a visit. */
class CountyArrivals {
  private readonly purchases = new Map<string, Order>();
  private readonly guests = new Map<string, { home: string; worked: boolean }>();
  readonly turnedBack = new Set<string>();
  readonly workedReturns = new Set<string>();
  readonly visits: (CountyVisit & { readonly journey: string })[] = [];
  readonly deliveries: { commit: number; at: number; order: Order }[] = [];

  record(event: WorldEvent, commit: number) {
    switch (event.type) {
      case 'InterTownOrderPlaced':
        this.purchases.set(event.payload.order.orderId, event.payload.order);
        break;
      case 'InterTownOrderArrived': {
        const { orderId, at, quantity } = event.payload;
        const order = this.purchases.get(orderId);
        if (!order) throw new Error('county-shipment-without-order');
        this.deliveries.push({ order: { ...order, quantity }, at, commit });
        this.purchases.delete(orderId);
        break;
      }
      case 'ResidentArrivedFromTown': {
        const { journey: j, at } = event.payload;
        const kind = j.returning ? 'return' : j.mode;
        this.visits.push({
          kind,
          journey: j.journeyId,
          resident: j.actorId,
          name: observedResidentName(j.person?.displayName, j.actorId) ?? '一位居民',
          from: j.fromTown,
          to: j.toTown,
          at,
          commit,
          worked: false,
        });
        if (kind === 'sojourn') this.guests.set(j.actorId, { home: j.fromTown, worked: false });
        break;
      }
      case 'ResidentDepartedForTown': {
        const j = event.payload.journey;
        const visit = this.guests.get(j.actorId);
        if (j.returning && visit?.worked && visit.home === j.toTown)
          this.workedReturns.add(j.journeyId);
        this.guests.delete(j.actorId);
        break;
      }
      default: {
        const id = worker(event);
        const visit = id && this.guests.get(id);
        if (visit) visit.worked = true;
      }
    }
  }
}

type Change = {
  readonly at: number;
  readonly id: string;
  readonly present: boolean;
  readonly depart?: string;
  readonly arrive?: string;
  /** A cross-town move: a stay keeps the home town, a settlement changes it. */
  readonly stay?: 'sojourn' | 'settle' | 'return';
};
/** What one town's records say of the county, as plain data. */
export type CountyPart = {
  readonly id: string;
  readonly commit: number;
  readonly at: number;
  readonly roads: readonly (readonly [string, CountyAtlas['roads'][number]])[];
  readonly people: readonly (readonly [string, string])[];
  readonly firms: readonly (readonly [string, string])[];
  /** Who was there when it opened, and everybody who came or went since. */
  readonly initial: readonly string[];
  readonly changes: readonly Change[];
  readonly visits: CountyArrivals['visits'];
  readonly deliveries: CountyArrivals['deliveries'];
  readonly turnedBack: readonly string[];
  readonly workedReturns: readonly string[];
  readonly gazettes: CountyTown['gazettes'];
  readonly issues: readonly TownStatsBulletin[];
};

/** Fed with every record of a member town by whoever reads them. */
export class CountyTownRecord {
  private readonly id: string;
  private readonly roads: CountyPart['roads'];
  private readonly people: CountyPart['people'];
  private readonly firms: Names;
  private readonly incoming = new CountyArrivals();
  private readonly initial: readonly string[];
  private readonly changes: Change[] = [];
  private readonly gazettes: CountyTown['gazettes'][number][] = [];
  private readonly issues: TownStatsBulletin[] = [];
  private commit = 0;
  private at: number;

  constructor(id: string, manifest: OpenSocietyManifest) {
    const federation = manifest.townDefinition?.civ?.trade?.federation;
    if (federation?.townId !== id || federation.civilizationId !== CIVILIZATION_2024_G2_ID)
      throw new Error('county-member-mismatch');
    this.id = id;
    this.roads = federation.routes.map(({ routeId, towns: [from, to], distanceKm: km }) => [
      routeId,
      { from, to, km },
    ]);
    this.people = manifest.residents.flatMap((r) => {
      const name = observedResidentName(r.displayName, r.id);
      return name === undefined ? [] : [[r.id, name] as const];
    });
    this.firms = new Map(
      Object.entries(manifest.initialWorld.enterprises).map(([key, e]) => [key, e.name]),
    );
    this.initial = manifest.residents
      .filter((r) => isResidentPresent(manifest.initialWorld, r.id))
      .map((r) => r.id);
    this.at = manifest.initialWorld.clock?.now ?? 0;
  }

  record(
    record: Pick<OpenSocietyCommit, 'sequence' | 'townStatsBulletin'> & {
      readonly worldEvents?: readonly WorldEvent[];
    },
  ): void {
    this.commit = record.sequence;
    if (record.townStatsBulletin) this.issues.push(record.townStatsBulletin);
    const events = record.worldEvents ?? [];
    for (const e of events) if (e.type === 'SimulationTimeAdvanced') this.at = e.payload.next.now;
    const { at } = this;
    for (const event of events) {
      switch (event.type) {
        case 'ResidentMovedIn':
        case 'ResidentBorn':
          this.changes.push({ at, id: event.payload.residentId, present: true });
          break;
        case 'ResidentArrivedFromTown':
        case 'ResidentDepartedForTown': {
          const j = event.payload.journey;
          const present = event.type === 'ResidentArrivedFromTown';
          this.changes.push({
            at,
            id: j.actorId,
            present,
            stay: j.returning ? 'return' : j.mode === 'settle' ? 'settle' : 'sojourn',
            ...(present ? { arrive: j.journeyId } : { depart: j.journeyId }),
          });
          break;
        }
        case 'AgentDied':
        case 'AgentEmigrated':
          this.changes.push({ at, id: event.payload.agentId, present: false });
          break;
      }
      if (event.type === 'TownGazettePublished') {
        const { values, asOf } = event.payload.gazette;
        if (values.population !== undefined)
          this.gazettes.push({ at: asOf, population: values.population });
      } else if (event.type === 'EnterpriseFounded')
        this.firms.set(event.payload.enterpriseId, event.payload.name);
      else this.incoming.record(event, record.sequence);
    }
  }

  part(): CountyPart {
    const { id, commit, at, roads, people, initial, changes, gazettes, issues, incoming } = this;
    return {
      id,
      commit,
      at,
      roads,
      people,
      firms: [...this.firms],
      initial,
      changes,
      visits: incoming.visits,
      deliveries: incoming.deliveries,
      turnedBack: [...incoming.turnedBack],
      workedReturns: [...incoming.workedReturns],
      gazettes,
      issues,
    };
  }
}

function townAt(
  part: CountyPart,
  through: number,
  departed: Set<string>,
  arrived: Set<string>,
): CountyTown {
  const present = new Set(part.initial);
  const guests = new Set<string>(),
    settled = new Set<string>(),
    away = new Set<string>();
  for (const c of part.changes) {
    if (c.at > through) break;
    if (c.present) present.add(c.id);
    else present.delete(c.id);
    if (c.present && c.stay === 'sojourn') guests.add(c.id);
    if (c.present && c.stay === 'settle') settled.add(c.id);
    if (c.present && c.stay === 'return') away.delete(c.id);
    if (!c.present) {
      guests.delete(c.id);
      settled.delete(c.id);
      if (c.stay === 'sojourn') away.add(c.id);
    }
    if (c.depart) departed.add(c.depart);
    if (c.arrive) arrived.add(c.arrive);
  }
  return {
    id: part.id,
    commit: part.commit,
    at: part.at,
    present: present.size,
    guests: [...guests].filter((id) => present.has(id)).length,
    settled: [...settled].filter((id) => present.has(id)).length,
    away: away.size,
    gazettes: part.gazettes,
    issues: part.issues,
  };
}

/** The towns together, as far as each of them was read. */
export function countyOf(parts: readonly CountyPart[]): CountyAtlas {
  const hour = 3_600_000;
  const through = Math.floor(Math.min(...parts.map(({ at }) => at)) / hour) * hour;
  const departed = new Set<string>(),
    arrived = new Set<string>();
  const towns = parts.map((part) => townAt(part, through, departed, arrived));
  const inTransit = [...departed].filter((id) => !arrived.has(id)).length;
  const people: Names = new Map(parts.flatMap((part) => part.people));
  const firms = new Map(parts.map((part) => [part.id, new Map(part.firms)]));
  const turnedBack = new Map(parts.map((part) => [part.id, new Set(part.turnedBack)]));
  const worked = new Map(parts.map((part) => [part.id, new Set(part.workedReturns)]));
  const party = (town: string, firm: string | undefined, id: string) =>
    firm ? (firms.get(town)?.get(firm) ?? '一家企业') : (people.get(id) ?? '一位居民');
  const events: CountyAtlas['arrivals'][number][] = [];
  for (const { visits, deliveries } of parts) {
    for (const { journey, ...v } of visits) {
      if (turnedBack.get(v.from)?.has(journey)) continue;
      events.push({
        ...v,
        name: people.get(v.resident) ?? v.name,
        worked: v.kind === 'return' && worked.get(v.from)?.has(journey) === true,
      });
    }
    for (const { commit, at, order: o } of deliveries)
      events.push({
        kind: 'goods',
        commit,
        at,
        from: o.sellerTown,
        to: o.buyerTown,
        seller: party(o.sellerTown, o.sellerEnterpriseId, o.sellerId),
        buyer: party(o.buyerTown, o.buyerEnterpriseId, o.buyerId),
        commodity: o.commodity,
        quantity: o.quantity,
        cents: o.goodsCents,
        freight: o.freightCents,
      });
  }
  return {
    schema: 'county-atlas-v1',
    towns,
    through,
    inTransit,
    roads: [...new Map(parts.flatMap((part) => part.roads)).values()],
    arrivals: events.sort((a, b) => a.at - b.at),
  };
}
