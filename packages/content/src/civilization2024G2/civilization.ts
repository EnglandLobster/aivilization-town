/**
 * Several generation-2 towns opened together: each the ordinary town of its size, seed and
 * endowment (`g2TownDefinition`), with its own ids, its place on the map, its two stations and the
 * terms it trades, writes and moves people by. Nothing about the town itself is made here.
 */
import {
  CIVILIZATION_DEFINITION_VERSION,
  CIVILIZATION_FEDERATION_VERSION,
  COUNTY_OPENING_VERSION,
  townDefinitionDigest,
  type CivilizationDefinition,
  type CivFederationTerms,
  type CountyOpeningTerms,
  type TownDefinition,
} from '@aivilization/world';
import type { KnownPerson } from '@aivilization/society';
import { deepFreeze } from '../deepFreeze';
import { g2TownDefinition } from '../countyTown2024G2/definition';
import type { TownPerson } from '../countyTown2024G2/households';
import { withStations, type TownId } from '../countyTown2024G2/townMap';
import { endowedTownOpening, endowedTownPeople } from '../countyTown2024G2/townOpening';
import { threeTownsMap, ringMap, type CivilizationMap, type TownNode } from './map';

/** 岭口, 河湾 and 城关: building materials, timber and furniture, trade and food. */
export const CIVILIZATION_2024_G2_ID = 'civilization-2024-g2';
/** Any number of towns round a county seat; the id ends in the number. */
export const CIVILIZATION_NTOWN_G2_ID = 'civilization-ntown-g2';
export const CIVILIZATION_PRESETS = [CIVILIZATION_2024_G2_ID, CIVILIZATION_NTOWN_G2_ID] as const;
export type CivilizationPresetId = (typeof CIVILIZATION_PRESETS)[number];
export const CIVILIZATION_DEFAULT_RESIDENTS = 100;
const DEFAULT_SEED = 'civ-g2-default';

export const CIV_G2_EPOCH_MS = 3_600_000;
export const CIV_G2_DAY_MS = 86_400_000;
const YEAR_DAYS = 365;
export const CIV_G2_STARTS_AT = 0;

/** The town with its stations by its gate, where its map keeps their ground (`townMap/`). */
function withTownStations(
  definition: TownDefinition,
  federation: CivFederationTerms,
  town: TownId,
): TownDefinition {
  const { spatial } = definition;
  if (!('parcels' in spatial)) throw new Error('civ-g2-county-layout');
  return deepFreeze({
    ...definition,
    spatial: withStations(spatial, town, [
      { site: 'passenger-station', locationId: federation.passengerStationId, name: '客运站' },
      { site: 'freight-station', locationId: federation.freightStationId, name: '货运站' },
    ]),
  });
}

type Size = { readonly size: number; readonly seed: string };

/**
 * Families of the county are not all of one town: a wife comes from a town down the road, where her
 * parents live, and a man has left his mother in another. Who that is follows from the people the
 * towns drew. No parents have more than one child who left.
 */
const TIES = [
  { child: /\.(wife|mother|single)$/u, parents: /\.(husband|wife)$/u },
  {
    child: /\.(man|father|husband|elder)$/u,
    parents: /\.(widow|widower|husband|wife)$/u,
  },
] as const;
/** Years between a parent and the child who left. */
const APART: readonly [number, number] = [20, 46];

type OpeningOfMember = Omit<CountyOpeningTerms, 'version'>;

/** What each town opens with, and who of its people has whom in which other town. */
function familiesOf(map: CivilizationMap, { size, seed }: Size) {
  const openings = new Map<string, OpeningOfMember>(
    map.nodes.map(({ townId, endowment, namespacePrefix: idPrefix }, share) => [
      townId,
      {
        size,
        seed,
        endowment,
        idPrefix,
        namesShare: { share, of: map.nodes.length },
      },
    ]),
  );
  const taken = new Set<string>();
  const drawnPeople = new Map(
    map.nodes.map(({ townId }) => [townId, endowedTownPeople(openings.get(townId)!)]),
  );
  /** The old people of a town who have a household to themselves. */
  const eldersIn = (townId: string, role: RegExp) => {
    const all = drawnPeople.get(townId)!;
    const homes = [...new Set(all.map(({ householdId }) => householdId))].map((home) =>
      all.filter(({ householdId }) => householdId === home),
    );
    return homes.filter(
      (home) =>
        home.every((one) => one.ageDays >= 60 * YEAR_DAYS && role.test(one.role)) &&
        !home.some(({ id }) => taken.has(id)),
    );
  };
  const ties = map.nodes.flatMap(({ townId: from }, at) => {
    // The towns with a road from here, in the order they come after this one.
    const roads = [...map.nodes.slice(at + 1), ...map.nodes.slice(0, at)]
      .map(({ townId }) => townId)
      .filter((to) => map.routes.some(({ towns }) => towns.includes(from) && towns.includes(to)));
    return TIES.flatMap(({ child, parents }, index) => {
      for (const to of index === 0 ? roads : [...roads].reverse())
        for (const elders of eldersIn(to, parents)) {
          const one = drawnPeople.get(from)!.find(
            (each) =>
              child.test(each.role) &&
              each.parentIds.length === 0 &&
              !taken.has(each.id) &&
              elders.every((elder) => {
                const years = (elder.ageDays - each.ageDays) / YEAR_DAYS;
                return years >= APART[0] && years <= APART[1];
              }),
          );
          if (one === undefined) continue;
          for (const { id } of [one, ...elders]) taken.add(id);
          const father = elders.find(({ gender }) => gender === 'male')?.role;
          return [{ child: one.role, parents: elders.map(({ role }) => role), father, from, to }];
        }
      return [];
    });
  });
  const personOf = (townId: string, role: string) =>
    endowedTownPeople(openings.get(townId)!).find((one) => one.role === role)!;
  // A father's surname does not hang on anybody else's: the towns can be named in any order.
  for (const { child, father, from, to } of ties)
    if (father !== undefined)
      openings.set(from, {
        ...openings.get(from)!,
        surnames: {
          ...openings.get(from)!.surnames,
          [child]: personOf(to, father).displayName.slice(0, 1),
        },
      });
  // No two shops of the county have one name: a later town leaves the names there are.
  const shops = new Set<string>();
  for (const { townId } of map.nodes) {
    let opening = openings.get(townId)!;
    let names: readonly string[] = [];
    for (;;) {
      names = endowedTownOpening(opening).enterprises.map(({ name }) => name);
      const clash = names.filter((name) => shops.has(name));
      if (clash.length === 0) break;
      opening = {
        ...opening,
        shopNamesTaken: [...(opening.shopNamesTaken ?? []), ...clash],
      };
    }
    openings.set(townId, opening);
    names.forEach((name) => shops.add(name));
  }
  const people = new Map(
    [...openings].map(([townId, opening]) => [townId, endowedTownPeople(opening)]),
  );
  const relatives = new Map(
    map.nodes.map(({ townId }) => [
      townId,
      { people: new Map<string, KnownPerson>(), parentsOf: {} as Record<string, string[]> },
    ]),
  );
  const parentsOf = new Map<string, readonly string[]>();
  for (const { child, parents, from, to } of ties) {
    const [there, here] = [people.get(to)!, people.get(from)!];
    const one = here.find(({ role }) => role === child)!;
    const theirs = parents.map((role) => there.find((other) => other.role === role)!);
    const ids = theirs.map(({ id }) => id);
    parentsOf.set(one.id, ids);
    const known = (
      { id, displayName, gender, parentIds, ageDays }: TownPerson,
      townId: string,
    ) => ({
      id,
      displayName,
      townId,
      gender,
      parentIds: parentsOf.get(id) ?? parentIds,
      bornAt: -ageDays * CIV_G2_DAY_MS,
    });
    relatives.get(from)!.parentsOf[one.id] = ids;
    for (const other of there)
      if (ids.includes(other.id) || other.parentIds.some((id) => ids.includes(id)))
        relatives.get(from)!.people.set(other.id, known(other, to));
    relatives.get(to)!.people.set(one.id, known(one, from));
  }
  return { openings, relatives };
}

function memberTown(
  civilizationId: string,
  node: TownNode,
  map: CivilizationMap,
  { size, seed }: Size,
  { openings, relatives }: ReturnType<typeof familiesOf>,
): TownDefinition {
  const id = `${civilizationId}/${node.townId}:n${size}:${seed}`;
  const federation: CivFederationTerms = {
    version: CIVILIZATION_FEDERATION_VERSION,
    civilizationId,
    townId: node.townId,
    townNames: Object.fromEntries(map.nodes.map(({ townId, name }) => [townId, name])),
    namespacePrefix: node.namespacePrefix,
    epochMs: CIV_G2_EPOCH_MS,
    dayLengthMs: CIV_G2_DAY_MS,
    startsAt: CIV_G2_STARTS_AT,
    passengerStationId: `${node.namespacePrefix}passenger-station`,
    freightStationId: `${node.namespacePrefix}freight-station`,
    routes: map.routes.filter(({ towns }) => towns.includes(node.townId)),
    townCount: map.nodes.length,
    coordinatesKm: node.coordinatesKm,
    borderDistanceKm: node.borderDistanceKm,
  };
  const terms = openings.get(node.townId)!;
  const town = withTownStations(
    g2TownDefinition(id, { version: COUNTY_OPENING_VERSION, ...terms }),
    federation,
    terms,
  );
  if (town.w1 === undefined) throw new Error('civ-g2-town-without-port');
  const elsewhere = relatives.get(node.townId)!;
  return deepFreeze({
    ...town,
    w1: { ...town.w1, port: { ...town.w1.port, portDistanceKm: node.borderDistanceKm } },
    civ: {
      trade: { federation, trade: { version: 'inter-town-trade-v2' } },
      migration: {
        migration: { version: 'inter-town-migration-v1' },
        gazette: { version: 'town-gazette-v1', publishMinute: 0 },
        relatives: { people: [...elsewhere.people.values()], parentsOf: elsewhere.parentsOf },
      },
    },
  });
}

export type Civilization = {
  readonly definition: CivilizationDefinition;
  readonly towns: Readonly<Record<string, TownDefinition>>;
};

/** A preset's towns, each of `residentsPerTown` people. */
export function civilizationOf(
  preset: CivilizationPresetId,
  options: {
    readonly seed?: string;
    readonly residentsPerTown?: number;
    /** For `civilization-ntown-g2` alone: how many towns. */
    readonly townCount?: number;
  } = {},
): Civilization {
  const { seed = DEFAULT_SEED, residentsPerTown: size = CIVILIZATION_DEFAULT_RESIDENTS } = options;
  const ring = preset === CIVILIZATION_NTOWN_G2_ID;
  if (!ring && options.townCount !== undefined)
    throw new Error(`civ-preset-has-its-towns:${preset}`);
  const map = ring ? ringMap(options.townCount ?? 3, seed) : threeTownsMap();
  const id = ring ? `${preset}-n${map.nodes.length}` : preset;
  const families = familiesOf(map, { size, seed });
  const towns = Object.fromEntries(
    map.nodes.map((node) => [node.townId, memberTown(id, node, map, { size, seed }, families)]),
  );
  return {
    towns,
    definition: deepFreeze({
      version: CIVILIZATION_DEFINITION_VERSION,
      id,
      epochMs: CIV_G2_EPOCH_MS,
      dayLengthMs: CIV_G2_DAY_MS,
      startsAt: CIV_G2_STARTS_AT,
      townCount: map.nodes.length,
      towns: map.nodes.map(({ townId, namespacePrefix }) => ({
        townId,
        namespacePrefix,
        definitionId: towns[townId]!.id,
        definitionDigest: townDefinitionDigest(towns[townId]!),
      })),
      routes: map.routes,
    }),
  };
}
