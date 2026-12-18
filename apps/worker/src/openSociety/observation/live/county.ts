import { join } from 'node:path';
import {
  observedResidentName,
  type CountyAtlas,
  type CountyTown,
  type CountyVisit,
  type TownStatsBulletin,
} from '@aivilization/observability';
import { isResidentPresent, type WorldEvent } from '@aivilization/world';
import {
  CIVILIZATION_2024_G2_ID,
  CIVILIZATION_2024_G2_V2_ID,
} from '@aivilization/content/civilization2024G2';
import { forEachCommittedRecord } from '../../journal';
import { readObserverManifest } from './source';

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
    case 'ResidentMaterialsCommitted':
      if (event.payload.elapsedBody && event.payload.elapsedBody.workedMs > 0)
        return event.payload.elapsedBody.actorId;
      break;
    case 'WagePaid':
      if ((event.payload.laborSeconds ?? 0) > 0) return event.payload.agentId;
  }
  return undefined;
}

type Contract = Extract<WorldEvent, { type: 'InterTownContractAccepted' }>['payload']['contract'];
type Names = Map<string, string>;

/** Scope employment evidence to one visit at the host. A refused arrival is never a visit. */
class CountyArrivals {
  private readonly purchases = new Map<string, Contract>();
  private readonly guests = new Map<string, { home: string; worked: boolean }>();
  readonly turnedBack = new Set<string>();
  readonly workedReturns = new Set<string>();
  readonly visits: (CountyVisit & { journey: string })[] = [];
  readonly deliveries: { commit: number; at: number; order: Contract }[] = [];

  record(event: WorldEvent, commit: number) {
    switch (event.type) {
      case 'InterTownContractAccepted':
        if (event.payload.side === 'buyer')
          this.purchases.set(event.payload.contract.contractId, event.payload.contract);
        break;
      case 'InterTownShipmentArrived': {
        const { contractId, at } = event.payload;
        const order = this.purchases.get(contractId);
        if (!order) throw new Error('county-shipment-without-contract');
        this.deliveries.push({ order, at, commit });
        this.purchases.delete(contractId);
        break;
      }
      case 'ResidentArrivalRefused': {
        const { journey } = event.payload.envelope.payload as { journey: { journeyId: string } };
        this.turnedBack.add(journey.journeyId);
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

// Stream the three member journals once. Keeping three complete replay histories here
// would pin several GiB even when the reader only wants the county overview.
export function createCountyReader(root: string) {
  const roads = new Map<string, CountyAtlas['roads'][number]>();
  const people: Names = new Map();
  const firms = new Map<string, Names>();
  const arrivals = new Map<string, CountyArrivals>();
  const readers = countyMembers.map((id) => {
    const path = join(root, 'towns', id);
    const manifest = readObserverManifest(path);
    const federation = manifest.townDefinition?.civ?.trade?.federation;
    if (
      federation?.townId !== id ||
      (federation.civilizationId !== CIVILIZATION_2024_G2_ID &&
        federation.civilizationId !== CIVILIZATION_2024_G2_V2_ID)
    )
      throw new Error('county-member-mismatch');
    for (const r of federation.routes) {
      const [from, to] = r.towns;
      roads.set(r.routeId, { from, to, km: r.distanceKm });
    }
    for (const r of manifest.residents) {
      const name = observedResidentName(r.displayName, r.id);
      if (name !== undefined) people.set(r.id, name);
    }
    const names: Names = new Map(
      Object.entries(manifest.initialWorld.enterprises).map(([key, e]) => [key, e.name]),
    );
    firms.set(id, names);
    const incoming = new CountyArrivals();
    const initial = manifest.residents
      .filter((r) => isResidentPresent(manifest.initialWorld, r.id))
      .map((r) => r.id);
    const changes: {
      at: number;
      id: string;
      present: boolean;
      depart?: string;
      arrive?: string;
      /** A cross-town move: a stay keeps the home town, a settlement changes it. */
      stay?: 'sojourn' | 'settle' | 'return';
    }[] = [];
    let at = manifest.initialWorld.clock?.now ?? 0;
    const cursor = { sequence: 0 };
    arrivals.set(id, incoming);
    const gazettes: CountyTown['gazettes'][number][] = [];
    const issues: TownStatsBulletin[] = [];
    const refresh = () => {
      forEachCommittedRecord(
        path,
        (record) => {
          const commit = record.sequence;
          if (record.townStatsBulletin) issues.push(record.townStatsBulletin);
          const events = record.worldEvents ?? [];
          for (const e of events) if (e.type === 'SimulationTimeAdvanced') at = e.payload.next.now;
          for (const event of events) {
            switch (event.type) {
              case 'NaturalizationRegistered':
              case 'ResidentBorn':
                changes.push({ at, id: event.payload.residentId, present: true });
                break;
              case 'ResidentArrived':
                changes.push({ at, id: event.payload.agentId, present: true });
                break;
              case 'ResidentArrivedFromTown':
              case 'ResidentDepartedForTown': {
                const j = event.payload.journey;
                const present = event.type === 'ResidentArrivedFromTown';
                changes.push({
                  at,
                  id: j.actorId,
                  present,
                  stay: j.returning ? 'return' : j.mode === 'settle' ? 'settle' : 'sojourn',
                  ...(present ? { arrive: j.journeyId } : { depart: j.journeyId }),
                });
                break;
              }
              case 'ResidentArrivalRefused': {
                const { journey } = event.payload.envelope.payload as {
                  journey: { journeyId: string };
                };
                changes.push({
                  at,
                  id: event.payload.actorId,
                  present: false,
                  arrive: event.payload.journeyId,
                  depart: journey.journeyId,
                });
                break;
              }
              case 'AgentDied':
              case 'AgentEmigrated':
                changes.push({ at, id: event.payload.agentId, present: false });
                break;
            }
            if (event.type === 'TownGazettePublished') {
              const { values, asOf } = event.payload.gazette;
              if (values.population !== undefined)
                gazettes.push({ at: asOf, population: values.population });
            } else if (event.type === 'EnterpriseFounded')
              names.set(event.payload.enterpriseId, event.payload.name);
            else incoming.record(event, commit);
          }
        },
        cursor,
      );
      return at;
    };
    const snapshot = (through: number, departed: Set<string>, arrived: Set<string>): CountyTown => {
      const present = new Set(initial);
      const guests = new Set<string>(),
        settled = new Set<string>(),
        away = new Set<string>();
      for (const c of changes) {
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
        id,
        commit: cursor.sequence,
        at,
        present: present.size,
        guests: [...guests].filter((id) => present.has(id)).length,
        settled: [...settled].filter((id) => present.has(id)).length,
        away: away.size,
        gazettes: [...gazettes],
        issues: [...issues],
      };
    };
    return { refresh, snapshot };
  });
  return (): CountyAtlas => {
    const hour = 3_600_000;
    const through = Math.floor(Math.min(...readers.map((r) => r.refresh())) / hour) * hour;
    const departed = new Set<string>(),
      arrived = new Set<string>();
    const towns = readers.map((r) => r.snapshot(through, departed, arrived));
    const inTransit = [...departed].filter((id) => !arrived.has(id)).length;
    const party = (town: string, firm: string | undefined, id: string) =>
      firm ? (firms.get(town)?.get(firm) ?? '一家企业') : (people.get(id) ?? '一位居民');
    const events: CountyAtlas['arrivals'][number][] = [];
    for (const town of arrivals.values()) {
      for (const { journey, ...v } of town.visits) {
        if (arrivals.get(v.from)?.turnedBack.has(journey)) continue;
        events.push({
          ...v,
          name: people.get(v.resident) ?? v.name,
          worked: v.kind === 'return' && !!arrivals.get(v.from)?.workedReturns.has(journey),
        });
      }
      for (const { commit, at, order: o } of town.deliveries)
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
          cents: o.escrowCents,
          freight: o.freightCents ?? 0,
        });
    }
    return {
      schema: 'county-atlas-v1',
      towns,
      through,
      inTransit,
      roads: [...roads.values()],
      arrivals: events.sort((a, b) => a.at - b.at),
    };
  };
}

export function readCountyAtlas(root: string): CountyAtlas {
  return createCountyReader(root)();
}
