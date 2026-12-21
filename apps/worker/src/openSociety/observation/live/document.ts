import { currentScenes } from './incidents';
import { observedResidentName } from '@aivilization/observability';
import { isResidentPresent } from '@aivilization/world';
import type {
  AtlasStreet,
  TownAtlas,
  SocietyBanquet,
  SocietyBrainLayer,
  SocietyLedgerLine,
  SocietyMoneyFlowMatrix,
  SocietyObservationDocument,
  SocietyObservationEvidence,
  SocietyObservationFrame,
  SocietyObservationMode,
  SocietyOverview,
  SocietyPersonFrame,
  SocietyPlaceObservation,
  SocietyRelationship,
  SocietyResidentCard,
  SocietyTimelineEntry,
  EnterprisePnlView,
  AtlasOnlineTrade,
} from '@aivilization/observability';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';
import { residentActivityStage } from '../../body/activityStage';
import {
  buildW1Layer,
  buildW2aLayer,
  observationFactsOfCommits,
  type ObservationFactsResult,
} from '../facts';
import type { W1EnterpriseSnapshot } from '../facts';
import { officeHolders } from './atlasFacts';
import { journeyOf } from './atlas';
import type { ObservationHistory } from './history';
import {
  observerDayLengthMs,
  observerDefinition,
  observerManifestDigest,
  observerPolicyVersions,
} from './source';
import type {
  BrainCostProvider,
  BrainLayerProvider,
  MoneyFlowProvider,
  ObserverProviderContext,
} from './ports';
import { buildW4Layer } from './w4Layer';
import { createEconomicCompositionPayload } from '../../../marketMetrics';
import { townStatsLayerOf } from '../../gen2/townStats';
import { observationMarketDay } from './marketDay';

type KeyframeView = {
  readonly commit: number;
  readonly at: number;
  readonly state: OpenSocietyState;
};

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
/** Frames plus each place's foot traffic. A residence stays out of the concentration metric. */
function framesWithPlaces(
  keyframes: readonly KeyframeView[],
  manifest: OpenSocietyManifest,
): readonly SocietyObservationFrame[] {
  const previous = new Map<string, Set<string>>();
  return keyframes.map((keyframe) => {
    const names = displayNames(manifest, keyframe.state);
    const people = residentIdsOf(keyframe.state).map((residentId) =>
      personFrame(keyframe.state, residentId, names),
    );
    const present = new Map<string, Set<string>>();
    for (const person of people) {
      const here = present.get(person.locationId) ?? new Set<string>();
      here.add(person.residentId);
      present.set(person.locationId, here);
    }
    const places = [...present.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([locationId, residents]) => {
        const before = previous.get(locationId) ?? new Set<string>();
        return {
          locationId,
          present: residents.size,
          arrivals: [...residents].filter((residentId) => !before.has(residentId)).length,
        };
      });
    previous.clear();
    for (const [locationId, residents] of present) previous.set(locationId, residents);
    return {
      at: keyframe.at,
      commit: keyframe.commit,
      people,
      places,
    };
  });
}

function placesOf(
  state: OpenSocietyState,
  frames: readonly SocietyObservationFrame[],
): readonly SocietyPlaceObservation[] {
  const locations = Object.values(state.world.locations).sort((left, right) =>
    left.locationId.localeCompare(right.locationId),
  );
  return locations.map((location) => {
    let previous = new Set<string>();
    const traffic = frames.map((frame) => {
      const here = new Set(
        frame.people
          .filter((person) => person.locationId === location.locationId)
          .map((person) => person.residentId),
      );
      const arrivals = [...here].filter((residentId) => !previous.has(residentId)).length;
      previous = here;
      return { at: frame.at, arrivals, present: here.size };
    });
    return {
      locationId: location.locationId,
      displayName: location.name,
      kind: location.kind,
      ...(location.mapPosition === undefined ? {} : { mapPosition: location.mapPosition }),
      present: traffic.at(-1)?.present ?? 0,
      traffic,
      residential: location.kind === 'residence',
    };
  });
}

function enterpriseSnapshots(state: OpenSocietyState): W1EnterpriseSnapshot[] {
  return Object.values(state.world.enterprises)
    .map((enterprise) => ({
      enterpriseId: enterprise.enterpriseId,
      displayName: enterprise.name,
      status: enterprise.status,
      cash: enterprise.balance,
      inventory: enterprise.inventory,
      employees: enterprise.employeeAgentIds,
      memberIds: [enterprise.ownerAgentId, ...enterprise.employeeAgentIds],
    }))
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId));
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
  const banquets: readonly SocietyBanquet[] | undefined = undefined;
  return {
    population: { residents, visitors },
    enterprises: {
      open: enterprises.filter(
        (enterprise) => enterprise.status === 'active' || enterprise.status === 'insolvent',
      ).length,
      founded: enterprises.length,
      closed: enterprises.filter((enterprise) => enterprise.status === 'closed').length,
      bankrupt: enterprises.filter((enterprise) => enterprise.status === 'bankrupt').length,
    },
    moneySupply: state.world.moneySupply,
    currency: history.currency,
    trades: counters.trades,
    speech: counters.speech,
    ...(banquets === undefined ? {} : { banquets }),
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

type BuildDocumentOptions = {
  readonly history: ObservationHistory;
  readonly commit?: number;
  readonly at?: number;
  readonly mode: SocietyObservationMode;
  readonly evidence: SocietyObservationEvidence;
  readonly moneyFlowProvider?: MoneyFlowProvider;
  readonly brainLayerProvider?: BrainLayerProvider;
  readonly brainCostProvider?: BrainCostProvider;
  readonly frameIntervalMs?: number;
};

/** One history's single translated fact stream, cached per commit. */
const factsCache = new WeakMap<ObservationHistory, Map<string, ObservationFactsResult>>();

function factsThrough(
  history: ObservationHistory,
  commit: number,
  from: number,
): ObservationFactsResult {
  let cache = factsCache.get(history);
  if (cache === undefined) {
    cache = new Map();
    factsCache.set(history, cache);
  }
  const key = `${commit}:${from}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const translated = observationFactsOfCommits(history.manifest, history.commitsThrough(commit), {
    from,
  });
  cache.set(key, translated);
  return translated;
}

/** Reported when no operations-metadata brain-layer provider is injected (`available: false`). */
function unavailableBrainLayer(context: ObserverProviderContext): SocietyBrainLayer {
  const residents = Object.keys(context.state.residents).length;
  const residentDays =
    residents === 0
      ? 0
      : (residents * (context.window.to - context.window.from)) / context.dayLengthMs;
  return {
    available: false,
    window: context.window,
    residentDays,
    wakes: { total: 0, byReason: [], perResidentDay: null },
    requests: { total: 0, perResidentDay: null, rejected: 0, rejectionReasons: [] },
    byCategory: [{ category: 'resident', residentDays, wakes: 0, requests: 0 }],
    extrapolated: false,
  };
}

/** The complete `society-observation-v1` document for one commit. */
export function buildObservationDocument(
  options: BuildDocumentOptions,
): SocietyObservationDocument {
  const { history } = options;
  if (options.commit !== undefined && options.at !== undefined)
    throw new Error('observer-query-commit-and-at');
  const commit =
    options.at !== undefined
      ? history.commitAt(history.clampTime(options.at))
      : history.clampCommit(options.commit ?? history.revision);
  const state = history.stateAt(commit);
  const at = state.world.clock.now;
  const window = { from: history.foundingTime, to: at };
  const keyframes: KeyframeView[] = [...history.keyframesThrough(commit)];
  if (keyframes.at(-1)?.commit !== commit) keyframes.push({ commit, at, state });
  const frames = framesWithPlaces(keyframes, history.manifest);
  const places = placesOf(state, frames);
  const names = displayNames(history.manifest, state);
  const context = {
    manifest: history.manifest,
    state,
    commits: history.commitsThrough(commit),
    window,
    currency: history.currency,
    dayLengthMs: observerDayLengthMs(history.manifest),
    openingMoneySupply: history.openingMoneySupply,
  };
  const translated = factsThrough(history, commit, history.foundingTime);
  const allFacts = translated.stream.facts;
  const moneyFlow =
    options.moneyFlowProvider !== undefined
      ? options.moneyFlowProvider(context)
      : translated.context.moneyFlow;
  const brains = (options.brainLayerProvider ?? unavailableBrainLayer)(context);
  const definition = observerDefinition(history.manifest);
  const w1 = buildW1Layer({ facts: allFacts, window, enterprises: enterpriseSnapshots(state) });
  const pnlByEnterprise: Record<string, EnterprisePnlView> = {};
  for (const enterprise of w1?.enterprises ?? [])
    if (enterprise.pnl !== undefined) pnlByEnterprise[enterprise.enterpriseId] = enterprise.pnl;
  const w2a = buildW2aLayer({
    facts: allFacts,
    window,
    dayLengthMs: context.dayLengthMs,
    places,
    enterprises: enterpriseSnapshots(state).map((enterprise) => ({
      enterpriseId: enterprise.enterpriseId,
      employeeIds: enterprise.employees ?? [],
    })),
    brains,
    ...(Object.keys(pnlByEnterprise).length === 0 ? {} : { pnlByEnterprise }),
  });
  const w4 = buildW4Layer({
    manifest: history.manifest,
    state,
    currency: history.currency,
    reserves: createEconomicCompositionPayload({
      projection: state.world,
      recordedAt: state.world.clock.now,
    }).composition.bank,
    facts: () => allFacts,
    ...(() => {
      const brainCost = options.brainCostProvider?.(context);
      return brainCost === undefined ? {} : { brainCost };
    })(),
  });
  return {
    version: {
      contract: 'society-observation-v1',
      facts: translated.stream.contract,
      schema: 1,
    },
    meta: {
      townId: history.manifest.simulationId,
      seed: history.manifest.seed,
      manifestDigest: observerManifestDigest(history.manifest),
      ...definition,
      policyVersions: observerPolicyVersions(history.manifest),
      evidence: options.evidence,
      mode: options.mode,
      simulationTime: at,
      revision: commit,
      ...(options.frameIntervalMs === undefined
        ? {}
        : { frameIntervalMs: options.frameIntervalMs }),
      timeline: {
        commits: commit,
        from: history.foundingTime,
        to: at,
        keyframes: keyframes.map((keyframe) => ({
          commit: keyframe.commit,
          at: keyframe.at,
        })),
      },
    },
    overview: overviewOf(state, history.manifest, history, commit),
    frames,
    places,
    moneyFlow,
    brains,
    residents: residentIdsOf(state).map((residentId) =>
      cardOf(history, state, residentId, at, context.dayLengthMs, names, commit),
    ),
    ...(w1 === undefined ? {} : { w1 }),
    ...(w2a === undefined ? {} : { w2a }),
    ...(w4 === undefined ? {} : { w4 }),
    ...(() => {
      const townStats = townStatsLayerOf(state);
      return townStats === undefined ? {} : { townStats };
    })(),
    ...(() => {
      const marketDay = observationMarketDay(
        history.manifest.townDefinition,
        state.world,
        at,
        context.dayLengthMs,
      );
      return marketDay === undefined ? {} : { marketDay };
    })(),
  };
}

/** One frame at a commit, without building the whole document. */
export function observationFrame(
  history: ObservationHistory,
  commit: number,
): SocietyObservationFrame {
  const keyframes: KeyframeView[] = [...history.keyframesThrough(commit)];
  const state = history.stateAt(commit);
  if (keyframes.at(-1)?.commit !== commit)
    keyframes.push({ commit, at: state.world.clock.now, state });
  return framesWithPlaces(keyframes, history.manifest).at(-1)!;
}

export function observationPlaces(
  history: ObservationHistory,
  commit: number,
): readonly SocietyPlaceObservation[] {
  const keyframes: KeyframeView[] = [...history.keyframesThrough(commit)];
  const state = history.stateAt(commit);
  if (keyframes.at(-1)?.commit !== commit)
    keyframes.push({ commit, at: state.world.clock.now, state });
  return placesOf(state, framesWithPlaces(keyframes, history.manifest));
}

export function observationOverview(history: ObservationHistory, commit: number): SocietyOverview {
  return overviewOf(history.stateAt(commit), history.manifest, history, commit);
}

export function observationResidentCards(
  history: ObservationHistory,
  commit: number,
): readonly SocietyResidentCard[] {
  const state = history.stateAt(commit);
  const at = state.world.clock.now;
  const dayLengthMs = observerDayLengthMs(history.manifest);
  const names = displayNames(history.manifest, state);
  return residentIdsOf(state).map((residentId) =>
    cardOf(history, state, residentId, at, dayLengthMs, names, commit),
  );
}

export function observationResidentCard(
  history: ObservationHistory,
  commit: number,
  residentId: string,
): SocietyResidentCard | undefined {
  const state = history.stateAt(commit);
  if (!Object.hasOwn(state.residents, residentId)) return undefined;
  return cardOf(
    history,
    state,
    residentId,
    state.world.clock.now,
    observerDayLengthMs(history.manifest),
    displayNames(history.manifest, state),
    commit,
  );
}

export function observationMoneyFlow(
  history: ObservationHistory,
  commit: number,
  provider?: MoneyFlowProvider,
): SocietyMoneyFlowMatrix {
  if (provider === undefined)
    return factsThrough(history, commit, history.foundingTime).context.moneyFlow;
  const state = history.stateAt(commit);
  return provider({
    manifest: history.manifest,
    state,
    commits: history.commitsThrough(commit),
    window: { from: history.foundingTime, to: state.world.clock.now },
    currency: history.currency,
    dayLengthMs: observerDayLengthMs(history.manifest),
    openingMoneySupply: history.openingMoneySupply,
  });
}

export function observationBrains(
  history: ObservationHistory,
  commit: number,
  provider?: BrainLayerProvider,
): SocietyBrainLayer {
  const state = history.stateAt(commit);
  return (provider ?? unavailableBrainLayer)({
    manifest: history.manifest,
    state,
    commits: history.commitsThrough(commit),
    window: { from: history.foundingTime, to: state.world.clock.now },
    currency: history.currency,
    dayLengthMs: observerDayLengthMs(history.manifest),
    openingMoneySupply: history.openingMoneySupply,
  });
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
    scenes: currentScenes(state, observerDayLengthMs(history.manifest)),
    ...(history.map ? { map: history.map } : {}),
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
    keyframes,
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

/** Periodic Town Statistics Bulletin layer at a commit, or undefined when not enabled. */
export function observationTownStats(history: ObservationHistory, commit: number) {
  return townStatsLayerOf(history.stateAt(commit));
}
