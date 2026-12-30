/**
 * What a property is called, the same for its holder, a tenant, a buyer and the mayor. Several
 * families may each hold a home in one yard: each home there has its number, in the order of the
 * town's own register, and a yard with one home is called by its own name.
 */
import { propertyShareOf, type PropertyRecord } from '@aivilization/premises';
import {
  builtPlaces,
  parseEnterprisePartyId,
  propertyRegistryOf,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';

type Homes = Pick<TownDefinition, 'society'> | undefined;
type Unit = { readonly parcelId: string; readonly locationId: string };

function unitsOf(world: WorldProjection, definition: Homes): readonly Unit[] {
  const homes = definition?.society.housing.assignment.permit?.homes ?? [];
  const known = new Set(homes.map(({ parcelId }) => parcelId));
  return [...homes, ...builtPlaces(world).filter(({ parcelId }) => !known.has(parcelId))];
}

type PlaceName = (locationId: string) => string;
const placeNamesOf =
  (world: WorldProjection): PlaceName =>
  (id) =>
    world.locations[id]?.name ?? id;

function unitName(placeName: PlaceName, units: readonly Unit[], parcelId: string) {
  const unit = units.find((one) => one.parcelId === parcelId);
  if (unit === undefined) return undefined;
  const yard = units.filter(({ locationId }) => locationId === unit.locationId);
  const name = placeName(unit.locationId);
  return yard.length === 1 ? name : `${name}第${yard.indexOf(unit) + 1}套`;
}

/** 东街二号院第2套; bare land, or a property nobody registered, by its own ID. */
export function propertyName(
  world: WorldProjection,
  definition: Homes,
  propertyOrParcelId: string,
): string {
  const record = propertyRegistryOf(world).records[propertyOrParcelId];
  const parcelId = record?.parcelId ?? propertyOrParcelId;
  if (record !== undefined && record.rightKind !== 'building-title') return `地块 ${parcelId}`;
  return unitName(placeNamesOf(world), unitsOf(world, definition), parcelId) ?? propertyOrParcelId;
}

/** A home as the town founds with it, before there is a world to look it up in. */
export function openingHomeName(
  definition: Pick<TownDefinition, 'society' | 'spatial'>,
  parcelId: string,
): string {
  const { spatial } = definition;
  const names = new Map(
    spatial.layout === 'explicit-areas'
      ? spatial.places.map((one) => [one.locationId, one.name] as const)
      : [],
  );
  const homes = definition.society.housing.assignment.permit?.homes ?? [];
  return unitName((id) => names.get(id) ?? id, homes, parcelId) ?? parcelId;
}

/** The registered property somebody names by its ID, its parcel or what it is called. */
export function propertyNamed(
  world: WorldProjection,
  definition: Homes,
  ref: string,
): PropertyRecord | undefined {
  const { records } = propertyRegistryOf(world);
  if (records[ref] !== undefined) return records[ref];
  const plain = (text: string) => text.replace(/[\s（）()]/gu, '');
  const units = unitsOf(world, definition);
  const titles = Object.values(records).filter(({ rightKind }) => rightKind === 'building-title');
  const home = titles.find(({ parcelId }) => {
    if (parcelId === ref) return true;
    // A yard with several homes is no home by its bare name.
    const name = unitName(placeNamesOf(world), units, parcelId);
    return name !== undefined && plain(name) === plain(ref);
  });
  // Bare land goes by its parcel.
  return (
    home ??
    Object.values(records).find(({ parcelId }) => plain(ref).replace(/^地块/u, '') === parcelId)
  );
}

/** The yard or house a home is in. */
export const placeOfHome = (
  world: WorldProjection,
  definition: Homes,
  parcelId: string,
): string | undefined =>
  unitsOf(world, definition).find((one) => one.parcelId === parcelId)?.locationId;

/** The homes of one yard with whoever holds each, in their order. */
export function homesOfYard(
  world: WorldProjection,
  definition: Homes,
  locationId: string,
): readonly { readonly record: PropertyRecord; readonly name: string }[] {
  const units = unitsOf(world, definition);
  const titles = Object.values(propertyRegistryOf(world).records).filter(
    ({ rightKind }) => rightKind === 'building-title',
  );
  return units
    .filter((unit) => unit.locationId === locationId)
    .flatMap(({ parcelId }) => {
      const record = titles.find((one) => one.parcelId === parcelId);
      return record === undefined
        ? []
        : [{ record, name: unitName(placeNamesOf(world), units, parcelId)! }];
    });
}

/** Whether somebody holds a title, or a share of it, themselves or through a firm of theirs. */
export const holdsTitle = (
  world: WorldProjection,
  record: PropertyRecord,
  personId: string,
): boolean =>
  propertyShareOf(record, personId) > 0 ||
  world.enterprises[parseEnterprisePartyId(record.holderId) ?? record.holderId]?.ownerAgentId ===
    personId;

/** What to call the home asked of somebody in a yard: which of theirs, where they have several there. */
export function homeToAskFor(
  world: WorldProjection,
  definition: Homes,
  locationId: string,
  landlordId: string,
): string {
  const theirs = homesOfYard(world, definition, locationId).filter(({ record }) =>
    holdsTitle(world, record, landlordId),
  );
  return theirs.length > 1 ? theirs[0]!.name : locationId;
}

/** The homes the town was founded with: parcel id to what it is called. */
export const openingHomesOf = (
  definition: TownDefinition | undefined,
): ReadonlyMap<string, string> =>
  new Map(
    (definition?.society.housing.assignment.permit?.homes ?? []).map(
      ({ parcelId }) => [parcelId, openingHomeName(definition!, parcelId)] as const,
    ),
  );
