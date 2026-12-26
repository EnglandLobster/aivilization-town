import { observedResidentName } from '@aivilization/observability';
import { flatsLet, isResidentPresent, settlementOf } from '@aivilization/world';
import { dayText } from '../../settlement';
import type {
  AtlasSettlement,
  AtlasStreet,
  TownAtlas,
  SocietyLedgerLine,
  SocietyOverview,
  SocietyPersonFrame,
  SocietyRelationship,
  SocietyResidentCard,
  SocietyTimelineEntry,
  AtlasOnlineTrade,
} from '@aivilization/observability';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';
import { residentActivityStage } from '../../body/activityStage';
import { officeHolders } from './atlasFacts';
import { atlasTraffic, journeyOf } from './atlas';
import type { ObservationHistory } from './history';
import { isBeingWritten, observerDayLengthMs } from './source';
import { townStatsLayerOf } from '../../gen2/townStats';
import { observationMarketDay } from './marketDay';

function residentIdsOf(state: OpenSocietyState): string[] {
  return Object.keys(state.residents).sort((left, right) => left.localeCompare(right));
}

function displayNames(manifest: OpenSocietyManifest, state: OpenSocietyState): Map<string, string> {
  const names = new Map<string, string>();
  const add = (id: string, recorded: string | undefined) => {
    const name = observedResidentName(recorded, id);
    if (name === undefined) names.delete(id);
    else names.set(id, name);
  };
  for (const resident of manifest.residents) add(resident.id, resident.displayName);
  for (const [id, resident] of Object.entries(state.arrivedResidents ?? {}))
    add(id, resident.displayName);
  return names;
}

function personFrame(
  state: OpenSocietyState,
  residentId: string,
  names: Map<string, string>,
): SocietyPersonFrame {
  const agent = state.world.agents[residentId];
  const view = residentActivityStage(state, residentId);
  const name = names.get(residentId);
  const mood = state.world.moodByAgent?.[residentId];
  return {
    residentId,
    ...(name === undefined ? {} : { displayName: name }),
    category: 'resident',
    locationId: agent?.locationId ?? 'unknown',
    activity: {
      stage: view.stage,
      since: view.since,
      ...(view.detail === undefined ? {} : { detail: view.detail }),
    },
    ...(agent?.physiology === undefined
      ? {}
      : {
          physiology: {
            energy: agent.physiology.energy,
            satiety: agent.physiology.satiety,
            health: agent.physiology.health,
          },
        }),
    ...(mood === undefined ? {} : { mood: { mood: mood.mood, stress: mood.stress } }),
  };
}

function onlineTradeAtlasOf(state: OpenSocietyState): AtlasOnlineTrade | undefined {
  const online = state.world.onlineTrade;
  if (online === undefined) return undefined;
  const now = state.world.clock.now;
  const orders = Object.values(online.orders);
  let ready = 0;
  for (const order of orders)
    if (order.status === 'in-transit' && now >= order.arrivesAt) ready += 1;
  const inTransit = orders.filter(
    (order) => order.status === 'in-transit' && now < order.arrivesAt,
  ).length;
  const activeListings = Object.values(online.listings).filter(
    (listing) => listing.status === 'active' && listing.remaining > 0,
  );
  return {
    dispatches: orders.flatMap((o) => {
      const d = o.delivery;
      return d?.status === 'in-transit' &&
        d.startedAt !== undefined &&
        d.arrivesAt !== undefined &&
        d.courierId
        ? [
            {
              courier: d.courierId,
              from: o.pickupLocationId,
              to: d.destinationLocationId,
              startedAt: d.startedAt,
              arrivesAt: d.arrivesAt,
            },
          ]
        : [];
    }),
    stations: Object.values(online.stations)
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
      .map((station) => {
        const enterprise = state.world.enterprises[station.enterpriseId];
        return {
          enterpriseId: station.enterpriseId,
          name: enterprise?.name ?? station.enterpriseId,
          ...(enterprise?.placeId === undefined ? {} : { placeId: enterprise.placeId }),
          pickupFeeCents: station.pickupFeeCents,
          deliveryFeeCents: station.deliveryFeeCents,
          courierPieceWageCents: station.courierPieceWageCents,
          courierIds: [...(online.couriers[station.enterpriseId] ?? [])],
        };
      }),
    orders: {
      total: orders.length,
      inTransit,
      ready,
      pickedUp: orders.filter((order) => order.status === 'picked-up').length,
      delivered: orders.filter((order) => order.status === 'delivered').length,
      returned: orders.filter((order) => order.status === 'returned').length,
    },
    listings: {
      active: activeListings.length,
      unitsListed: activeListings.reduce((sum, listing) => sum + listing.remaining, 0),
      salesQuantity: online.totals.salesQuantity,
      salesTotal: online.totals.salesTotal,
      platformFees: online.totals.platformFees,
      shippingFees: online.totals.shippingFees,
      packagingFees: online.totals.packagingFees,
    },
  };
}

function overviewOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  history: ObservationHistory,
  commit: number,
): SocietyOverview {
  const counters = history.countersAt(commit);
  const enterprises = Object.values(state.world.enterprises ?? {});
  const residents = Object.keys(state.residents).length;
  const visitors = Object.keys(state.world.agents).filter(
    (agentId) => !Object.hasOwn(state.residents, agentId),
  ).length;
  return {
    population: { residents, visitors },
    enterprises: {
      open: enterprises.filter((enterprise) => enterprise.status === 'active').length,
      founded: enterprises.length,
      closed: enterprises.filter((enterprise) => enterprise.status === 'closed').length,
      bankrupt: 0,
    },
    moneySupply: state.world.moneySupply,
    currency: history.currency,
    trades: counters.trades,
    speech: counters.speech,
  };
}

function timelineEntry(
  at: number,
  until: number | undefined,
  kind: SocietyTimelineEntry['kind'],
  label: string,
  options: { readonly factId?: string; readonly locationId?: string } = {},
): SocietyTimelineEntry {
  return {
    at,
    ...(until === undefined ? {} : { until }),
    kind,
    label,
    ...(options.factId === undefined ? {} : { factId: options.factId }),
    ...(options.locationId === undefined ? {} : { locationId: options.locationId }),
  };
}

function activityTimeline(
  history: ObservationHistory,
  residentId: string,
  from: number,
  to: number,
  commit: number,
): SocietyTimelineEntry[] {
  const transitions = history.transitionsFor(residentId, from, to, commit);
  const entries: SocietyTimelineEntry[] = [];
  for (const [index, transition] of transitions.entries()) {
    if (transition.absent) continue;
    const at = Math.max(transition.at, from);
    const next = transitions[index + 1];
    const until = Math.min(next?.at ?? to, to);
    if (until < at) continue;
    entries.push(
      timelineEntry(at, until > at ? until : undefined, 'activity', transition.stage, {
        locationId: transition.locationId,
      }),
    );
  }
  return entries;
}

function relationshipsOf(
  history: ObservationHistory,
  state: OpenSocietyState,
  residentId: string,
  from: number,
  to: number,
  commit: number,
): readonly SocietyRelationship[] {
  const rows = new Map<
    string,
    { otherId: string; kind: SocietyRelationship['kind']; count: number; factIds: string[] }
  >();
  const add = (otherId: string, kind: SocietyRelationship['kind'], factId: string) => {
    const key = `${otherId}|${kind}`;
    const row = rows.get(key) ?? { otherId, kind, count: 0, factIds: [] };
    row.count += 1;
    row.factIds.push(factId);
    rows.set(key, row);
  };
  for (const edge of history.structuralRelationships(state, residentId))
    add(edge.otherId, edge.kind, edge.factId);
  for (const interaction of history.interactionsFor(residentId, from, to, commit))
    add(
      interaction.residentId === residentId ? interaction.otherId : interaction.residentId,
      interaction.kind,
      interaction.factId,
    );
  return [...rows.values()].sort(
    (left, right) =>
      left.otherId.localeCompare(right.otherId) || left.kind.localeCompare(right.kind),
  );
}

function ledgerLine(line: SocietyLedgerLine): SocietyLedgerLine {
  return {
    at: line.at,
    direction: line.direction,
    amount: line.amount,
    currency: line.currency,
    counterparty: line.counterparty,
    ...(line.description === undefined ? {} : { description: line.description }),
    ...(line.factId === undefined ? {} : { factId: line.factId }),
  };
}

function cardOf(
  history: ObservationHistory,
  state: OpenSocietyState,
  residentId: string,
  at: number,
  dayLengthMs: number,
  names: Map<string, string>,
  commit: number,
): SocietyResidentCard {
  const from = Math.max(0, at - dayLengthMs);
  const to = at;
  const quotes = history.quotesFor(residentId, from, to, commit);
  const timeline = [
    ...activityTimeline(history, residentId, from, to, commit),
    ...quotes.map((entry) =>
      timelineEntry(entry.at, undefined, 'fact', `居民原话 · ${entry.channel}`, {
        factId: entry.factId,
      }),
    ),
  ].sort(
    (left, right) =>
      left.at - right.at || (left.kind === right.kind ? 0 : left.kind === 'activity' ? -1 : 1),
  );
  const name = names.get(residentId);
  return {
    residentId,
    ...(name === undefined ? {} : { displayName: name }),
    category: 'resident',
    day: {
      from,
      to,
      timeline,
      ledger: history.ledgerFor(residentId, from, to, commit).map(ledgerLine),
      relationships: relationshipsOf(history, state, residentId, from, to, commit),
      quotes: quotes.map(({ seq, ...entry }) => {
        void seq;
        return entry;
      }),
    },
  };
}

/** Street view carries public reviews only. Speech is represented by the day index. */
function publicCard(card: SocietyResidentCard): SocietyResidentCard {
  const quotes = card.day.quotes.filter((q) => q.channel === 'review');
  const visible = new Set(quotes.map((q) => q.factId));
  return {
    ...card,
    day: {
      ...card.day,
      quotes,
      timeline: card.day.timeline.filter((row) => !row.factId || visible.has(row.factId)),
      relationships: card.day.relationships.filter((r) => r.kind !== 'message'),
    },
  };
}

/** Ordinary people as the page draws them: by the house. */
function settlementAtlas(
  world: OpenSocietyState['world'],
): { readonly settlement: AtlasSettlement } | Record<string, never> {
  const settled = settlementOf(world);
  if (settled === undefined) return {};
  const houses = Object.values(settled.town.houses);
  const flats = flatsLet(world);
  return {
    settlement: {
      houses: houses.map(({ houseId, modelId, ground, ...house }) => ({
        id: houseId,
        model: modelId,
        ...ground,
        use: house.use,
        floors: house.floors,
        homes: house.homes,
        households: house.households,
        jobs: house.jobs,
        state: house.state,
        ...(house.care <= -5 || house.state === 'empty' ? { worn: true as const } : {}),
        street: house.street,
        ...(house.trade === undefined ? {} : { trade: house.trade }),
        ...(flats[houseId] === undefined ? {} : { flats: flats[houseId] }),
        ...(house.movedIn === undefined ? {} : { movedIn: house.movedIn }),
        ...(house.movedOut === undefined ? {} : { movedOut: house.movedOut }),
        since: house.since,
        ...(house.openedOn === undefined ? {} : { openedOn: house.openedOn }),
      })),
      households: houses.reduce((sum, house) => sum + house.households, 0),
      paid: settled.trade,
      days: settled.town.days.map((one) => ({
        day: one.day,
        text: dayText(one),
        started: one.started,
        finished: one.finished,
      })),
    },
  };
}

export function observationAtlas(
  history: ObservationHistory,
  commit: number,
  residentId?: string,
  layer?: AtlasStreet['layer'],
): TownAtlas {
  const state = commit === history.revision ? history.currentState : history.stateAt(commit);
  const names = displayNames(history.manifest, state);
  const at = state.world.clock.now;
  const keyframes = history.atlasThrough(commit);
  const opening =
    commit === history.revision && !isBeingWritten(history.root) ? history.lively() : undefined;
  const offices = officeHolders(state);
  const people = residentIdsOf(state)
    .filter((id) => Object.hasOwn(state.world.agents, id) && isResidentPresent(state.world, id))
    .map((id) => {
      const journey = journeyOf(state, id);
      const office = offices.get(id),
        lifeStage = state.world.agents[id]?.lifeStage;
      return {
        ...personFrame(state, id, names),
        cash: state.world.agents[id]!.balance,
        ...(office ? { office } : {}),
        ...(lifeStage ? { lifeStage } : {}),
        ...(journey ? { journey } : {}),
      };
    });
  return {
    schema: 'town-atlas-v1',
    incidents: history.incidents.recent(commit, 32),
    ...(history.map ? { map: history.mapIn(state.world) } : {}),
    ...settlementAtlas(state.world),
    commit,
    at,
    overview: {
      ...overviewOf(state, history.manifest, history, commit),
      population: {
        residents: people.length,
        visitors:
          Object.keys(state.world.agents).filter((id) => isResidentPresent(state.world, id))
            .length - people.length,
      },
    },
    lately: history.lately(commit, state),
    ...(opening === undefined ? {} : { opening }),
    keyframes,
    ...(() => {
      const traffic = atlasTraffic(state);
      return traffic === undefined ? {} : { traffic };
    })(),
    foundingLocations: Object.keys(history.manifest.initialWorld.locations).sort(),
    sites: history.addresses.sites(state, keyframes, history.map),
    people,
    ...(residentId
      ? { activityDay: history.day({ resident: residentId }, undefined, commit) }
      : {}),
    ...(layer ? { street: history.street.read(layer, state, commit) } : {}),
    ...(residentId && people.some((p) => p.residentId === residentId)
      ? {
          resident: publicCard(
            cardOf(
              history,
              state,
              residentId,
              at,
              observerDayLengthMs(history.manifest),
              names,
              commit,
            ),
          ),
        }
      : {}),
    ...(() => {
      const townStats = townStatsLayerOf(state);
      return townStats === undefined ? {} : { townStats };
    })(),
    ...(() => {
      const onlineTrade = onlineTradeAtlasOf(state);
      const marketDay = observationMarketDay(
        history.manifest.townDefinition,
        state.world,
        at,
        observerDayLengthMs(history.manifest),
      );
      return {
        ...(onlineTrade === undefined ? {} : { onlineTrade }),
        ...(marketDay === undefined ? {} : { marketDay }),
      };
    })(),
  };
}
