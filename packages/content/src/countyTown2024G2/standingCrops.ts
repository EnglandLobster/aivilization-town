/**
 * Generation-2 standing crops (`standing-crops-v1`, P2-2): maps each opening crop on a leased
 * farmland parcel (`opening.standingCrops`) to its lessee enterprise (`farm-coop`) and map
 * location (`farm-fields`), with maturity day, field spoilage window, and harvest labour time.
 *
 * Data only; historical v2/v2b/v3 definitions are untouched.
 */
import type { StandingCropOpening, StandingCropsTerms, TownDefinition } from '@aivilization/world';
import type { CountyV2Opening } from '../countyTown2024V2';

const DAY_MS = 86_400_000;

/** Days after maturity before an unharvested crop rots in the field. */
function spoilWindowDaysOf(commodity: string): number {
  return commodity === '蔬菜' ? 7 : 14;
}

/** Labour milliseconds per harvested unit (kg) once the crop is ripe in the field. */
function harvestWorkMsPerUnitOf(commodity: string): number {
  return commodity === '蔬菜' ? 30_000 : 15_000;
}

/** Build `gen2.standingCrops` from an opening's `standingCrops`, leases and enterprises. */
export function openingStandingCrops(opening: CountyV2Opening): StandingCropsTerms | undefined {
  if (opening.standingCrops.length === 0) return undefined;
  const leaseByParcel = new Map(opening.leases.map((lease) => [lease.parcelId, lease]));
  const enterpriseById = new Map(opening.enterprises.map((firm) => [firm.id, firm]));
  const crops: StandingCropOpening[] = [];
  for (let index = 0; index < opening.standingCrops.length; index += 1) {
    const raw = opening.standingCrops[index]!;
    const lease = leaseByParcel.get(raw.parcelId);
    const firm = lease === undefined ? undefined : enterpriseById.get(lease.lesseeId);
    if (firm === undefined) continue;
    const plantedAt = raw.plantedOnDay * DAY_MS;
    const readyAt = raw.expectedHarvestDay * DAY_MS;
    const spoilAt = readyAt + spoilWindowDaysOf(raw.crop) * DAY_MS;
    crops.push({
      cropId: `crop-${raw.parcelId}-${index + 1}`,
      parcelId: raw.parcelId,
      locationId: firm.placeId,
      enterpriseId: firm.id,
      commodity: raw.crop,
      areaSqm: raw.areaSqm,
      plantedAt,
      readyAt,
      spoilAt,
      expectedQuantity: raw.expectedQuantity,
      harvestWorkMsPerUnit: harvestWorkMsPerUnitOf(raw.crop),
    });
  }
  return crops.length === 0 ? undefined : { version: 'standing-crops-v1', crops };
}

/** Attach `gen2.standingCrops` to a generation-2 definition from its opening. */
export function withG2StandingCrops(
  definition: TownDefinition,
  opening: CountyV2Opening,
): TownDefinition {
  const standingCrops = openingStandingCrops(opening);
  if (standingCrops === undefined || definition.gen2 === undefined) return definition;
  return {
    ...definition,
    gen2: {
      ...definition.gen2,
      standingCrops,
    },
  };
}
