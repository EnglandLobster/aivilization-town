import { join } from 'node:path';
import type {
  CountyAtlas,
  CountyTown,
  CountyVisit,
  TownStatsBulletin,
} from '@aivilization/observability';
import type { WorldEvent } from '@aivilization/world';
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
          name: j.person?.displayName ?? j.actorId,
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
export function readCountyAtlas(root: string): CountyAtlas {
  const roads = new Map<string, CountyAtlas['roads'][number]>();
  const people: Names = new Map();
  const firms = new Map<string, Names>();
  const arrivals = new Map<string, CountyArrivals>();
  const towns = countyMembers.map((id): CountyTown => {
    const path = join(root, 'towns', id);
    const manifest = readObserverManifest(path);
    const federation = manifest.townDefinition?.civ?.trade?.federation;
    if (federation?.townId !== id || federation.civilizationId !== 'civilization-2024-g2')
      throw new Error('county-member-mismatch');
    for (const r of federation.routes) {
      const [from, to] = r.towns;
      roads.set(r.routeId, { from, to, km: r.distanceKm });
    }
    for (const r of manifest.residents) people.set(r.id, r.displayName);
    const names: Names = new Map(
      Object.entries(manifest.initialWorld.enterprises).map(([key, e]) => [key, e.name]),
    );
    firms.set(id, names);
    const incoming = new CountyArrivals();
    const present = new Set(manifest.residents.map((r) => r.id));
    arrivals.set(id, incoming);
    const gazettes: CountyTown['gazettes'][number][] = [];
    const issues: TownStatsBulletin[] = [];
    let commit = 0;
    forEachCommittedRecord(path, (record) => {
      commit = record.sequence;
      if (record.townStatsBulletin) issues.push(record.townStatsBulletin);
      for (const event of record.worldEvents ?? []) {
        switch (event.type) {
          case 'ResidentBorn':
            present.add(event.payload.residentId);
            break;
          case 'ResidentArrived':
            present.add(event.payload.agentId);
            break;
          case 'ResidentArrivedFromTown':
            present.add(event.payload.journey.actorId);
            break;
          case 'ResidentDepartedForTown':
            present.delete(event.payload.journey.actorId);
            break;
          case 'AgentDied':
          case 'AgentEmigrated':
            present.delete(event.payload.agentId);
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
    });
    return { id, commit, present: present.size, gazettes, issues };
  });
  const party = (town: string, firm: string | undefined, id: string) =>
    firm ? (firms.get(town)?.get(firm) ?? firm) : (people.get(id) ?? id);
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
    roads: [...roads.values()],
    arrivals: events.sort((a, b) => a.at - b.at),
  };
}
