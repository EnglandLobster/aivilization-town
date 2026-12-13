/**
 * The W3 block Ⅲ world slice a county-v3 town opens with (founding composition, like
 * `w2aWorldFounding.ts`).
 *
 * It reads the definition's district, transit, diffusion and carriage clauses and the v3 opening,
 * and hands plain data to `world`'s founding slice: the adopted district plan with the opening rent
 * facts, the district networks (and the W2a utility ledger with its now-complete law, the base debt
 * `utility-network-law-not-defined`), the published lines, the diffusion clock and the logistics
 * firms' opening fleet. A definition without these clauses opens nothing, so every earlier town
 * stays byte-identical.
 */
import { countyV3FamilyOpeningOfDefinition } from '../countyV2Founding';
import { diffusionStepMs, type NetworkCustomerKind } from '@aivilization/premises';
import {
  foundW3CityWorld,
  type CarriageVehicleState,
  type TownDefinition,
  type W3CityFoundingInput,
  type WorldProjection,
} from '@aivilization/world';
import type { W3FeatureKey } from '../featureRegistry';

export const CITY_DAY_MS = 86_400_000;

/** The customer kind of each written connection: a household account or a firm's. */
function customerKinds(definition: TownDefinition): Record<string, NetworkCustomerKind> {
  const opening = countyV3FamilyOpeningOfDefinition(definition);
  const households = new Set(opening?.households.map((household) => household.householdId) ?? []);
  const kinds: Record<string, NetworkCustomerKind> = {};
  for (const connection of definition.w2?.utilityNetwork.connections ?? [])
    kinds[connection.connectionId] =
      households.has(connection.accountId) || connection.accountId.startsWith('hh-')
        ? 'household'
        : 'enterprise';
  return kinds;
}

/** The opening fleet: each firm of the fleet's industry holds its vehicles, owned by its owner. */
function openingFleet(definition: TownDefinition): readonly CarriageVehicleState[] {
  const fleet = definition.w3?.carriage?.fleet;
  if (fleet === undefined) return [];
  const opening = countyV3FamilyOpeningOfDefinition(definition);
  return (opening?.enterprises ?? [])
    .filter((enterprise) => enterprise.industryTag === fleet.industryTag)
    .flatMap((enterprise) =>
      Array.from({ length: fleet.vehiclesPerEnterprise }, (_, index) => ({
        vehicleId: `${enterprise.id}-vehicle-${index + 1}`,
        ownerId: enterprise.ownerId,
        capacityKg: fleet.capacityKg,
        speedKmh: fleet.speedKmh,
        fuelCommodity: fleet.fuelCommodity,
        fuelPerKm: fleet.fuelPerKm,
        odometerKm: 0,
      })),
    );
}

/** The founding input for one definition and the W3 keys its manifest enabled. */
export function w3CityFoundingInput(
  definition: TownDefinition,
  enabled: readonly W3FeatureKey[],
): W3CityFoundingInput | undefined {
  const w3 = definition.w3;
  if (w3 === undefined) return undefined;
  const on = new Set(enabled);
  const input: {
    -readonly [K in keyof W3CityFoundingInput]: W3CityFoundingInput[K];
  } = {};
  if (on.has('functional-districts-v1') && w3.districts !== undefined) {
    input.districts = w3.districts;
    if (w3.districts.utilityLaw !== undefined && definition.w2?.utilityNetwork !== undefined) {
      const kinds = customerKinds(definition);
      const opening =
        definition.gen2 === undefined ? undefined : countyV3FamilyOpeningOfDefinition(definition);
      const openIds =
        definition.gen2 === undefined
          ? undefined
          : definition.w2.utilityNetwork.connections
              .filter((connection) => {
                if (kinds[connection.connectionId] === 'household') return true;
                if (connection.carrier === '电') return true;
                const firm = opening?.enterprises.find(
                  (entry) => entry.id === connection.accountId,
                );
                return (
                  firm !== undefined &&
                  (firm.industryTag === 'catering' || firm.industryTag === 'food-processing')
                );
              })
              .map((connection) => connection.connectionId);
      input.utility = {
        terms: definition.w2.utilityNetwork,
        customerKinds: kinds,
        ...(openIds === undefined ? {} : { openConnectionIdsAtFounding: openIds }),
      };
    }
  }
  if (on.has('cross-district-transit-v1') && w3.transit !== undefined)
    input.transitLines = w3.transit.lines;
  if (on.has('field-diffusion-v1') && w3.diffusion !== undefined)
    input.diffusion = { stepMs: diffusionStepMs(w3.diffusion, CITY_DAY_MS) };
  if (on.has('private-carriage-v1') && w3.carriage !== undefined)
    input.vehicles = openingFleet(definition);
  return Object.keys(input).length === 0 ? undefined : input;
}

/** The founding slice, or the world unchanged when the definition carries no city clause. */
export function foundW3CityWorldSlices(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W3FeatureKey[],
): WorldProjection {
  const input = w3CityFoundingInput(definition, enabled);
  return input === undefined ? world : foundW3CityWorld(world, input);
}
