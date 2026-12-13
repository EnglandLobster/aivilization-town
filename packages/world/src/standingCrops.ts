/**
 * `standing-crops-v1` (P2-2): opening crops planted on leased farmland parcels.
 *
 * Each crop lives at its parcel's map location and belongs to the parcel's lessee enterprise (e.g.,
 * the agricultural cooperative at `farm-fields`). Before `readyAt` it is still growing; at
 * `readyAt` the midnight cadence marks it `'ready'` so the firm's owner and employees (manually or
 * via scheduled `commute-work` shifts) can harvest it directly into `enterprise.inventory` through
 * `firm-production-v1` (`world.work` / `world.set_production_line`). Any remainder left unharvested
 * at `spoilAt` rots in the field (`StandingCropSpoiled`) and yields zero inventory.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import type { FirmProductionMade, FirmRecipe } from './residentLaborModel';

export const STANDING_CROPS_VERSION = 'standing-crops-v1' as const;
export const STANDING_CROP_RECIPE_PREFIX = 'standing-crop:' as const;

type WorldProjectionWithStandingCrops = WorldProjection & {
  readonly standingCrops?: Readonly<Record<string, StandingCropState>>;
};

export function readStandingCrops(
  projection: WorldProjection,
): Readonly<Record<string, StandingCropState>> | undefined {
  return (projection as WorldProjectionWithStandingCrops).standingCrops;
}

export function writeStandingCrops(
  projection: WorldProjection,
  standingCrops: Readonly<Record<string, StandingCropState>>,
): WorldProjection {
  return { ...projection, standingCrops } as WorldProjectionWithStandingCrops;
}

export type StandingCropOpening = {
  readonly cropId: string;
  readonly parcelId: string;
  readonly locationId: string;
  readonly enterpriseId: string;
  readonly commodity: string;
  readonly areaSqm: number;
  readonly plantedAt: number;
  readonly readyAt: number;
  readonly spoilAt: number;
  readonly expectedQuantity: number;
  /** Milliseconds of farm labour required per harvested unit (kg). */
  readonly harvestWorkMsPerUnit: number;
};

export type StandingCropsTerms = {
  readonly version: typeof STANDING_CROPS_VERSION;
  readonly crops: readonly StandingCropOpening[];
};

export type StandingCropStatus = 'growing' | 'ready' | 'harvested' | 'spoiled';

export type StandingCropState = StandingCropOpening & {
  readonly remainingQuantity: number;
  readonly status: StandingCropStatus;
};

export type StandingCropMaturedPayload = {
  readonly cropId: string;
  readonly parcelId: string;
  readonly locationId: string;
  readonly enterpriseId: string;
  readonly commodity: string;
  readonly readyQuantity: number;
  readonly at: number;
};

export type StandingCropSpoiledPayload = {
  readonly cropId: string;
  readonly parcelId: string;
  readonly locationId: string;
  readonly enterpriseId: string;
  readonly commodity: string;
  readonly spoiledQuantity: number;
  readonly at: number;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 120;
const isPositiveNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isNonNegInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `standingCrops:<detail>`. */
export function assertStandingCropsTerms(terms: StandingCropsTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`standingCrops:${detail}`);
  };
  if (terms === null || typeof terms !== 'object' || Array.isArray(terms)) fail('shape');
  if (terms.version !== STANDING_CROPS_VERSION) fail('version');
  if (!Array.isArray(terms.crops)) fail('crops');
  const seen = new Set<string>();
  for (const crop of terms.crops) {
    if (!isName(crop.cropId) || seen.has(crop.cropId)) fail(`id:${String(crop.cropId)}`);
    seen.add(crop.cropId);
    if (!isName(crop.parcelId)) fail(`parcel:${crop.cropId}`);
    if (!isName(crop.locationId)) fail(`location:${crop.cropId}`);
    if (!isName(crop.enterpriseId)) fail(`enterprise:${crop.cropId}`);
    if (!isName(crop.commodity)) fail(`commodity:${crop.cropId}`);
    if (!isPositiveNumber(crop.areaSqm)) fail(`area:${crop.cropId}`);
    if (!isNonNegInt(crop.plantedAt)) fail(`plantedAt:${crop.cropId}`);
    if (!isNonNegInt(crop.readyAt) || crop.readyAt < crop.plantedAt) fail(`readyAt:${crop.cropId}`);
    if (!isNonNegInt(crop.spoilAt) || crop.spoilAt <= crop.readyAt) fail(`spoilAt:${crop.cropId}`);
    if (!isPositiveNumber(crop.expectedQuantity)) fail(`quantity:${crop.cropId}`);
    if (!Number.isSafeInteger(crop.harvestWorkMsPerUnit) || crop.harvestWorkMsPerUnit < 1)
      fail(`harvestWorkMs:${crop.cropId}`);
  }
}

/** Found initial standing crop states at simulation time `now` (usually 0). */
export function initialStandingCropsState(
  terms: StandingCropsTerms,
  now = 0,
): Readonly<Record<string, StandingCropState>> {
  assertStandingCropsTerms(terms);
  const out: Record<string, StandingCropState> = {};
  for (const crop of terms.crops) {
    const status: StandingCropStatus =
      now >= crop.spoilAt ? 'spoiled' : now >= crop.readyAt ? 'ready' : 'growing';
    out[crop.cropId] = {
      ...crop,
      remainingQuantity: status === 'spoiled' ? 0 : crop.expectedQuantity,
      status,
    };
  }
  return out;
}

export const standingCropRecipeId = (cropId: string): string =>
  `${STANDING_CROP_RECIPE_PREFIX}${cropId}`;

export function standingCropIdFromRecipe(recipeId: string | undefined): string | undefined {
  if (recipeId === undefined || !recipeId.startsWith(STANDING_CROP_RECIPE_PREFIX)) return undefined;
  const cropId = recipeId.slice(STANDING_CROP_RECIPE_PREFIX.length);
  return cropId.length > 0 ? cropId : undefined;
}

/** Synthesize the `FirmRecipe` shape for harvesting a standing crop into the lessee's stock. */
export function standingCropHarvestRecipe(
  crop: StandingCropState,
  industryTag: string,
): FirmRecipe {
  return {
    id: standingCropRecipeId(crop.cropId),
    industryTag,
    inputs: {},
    outputs: { [crop.commodity]: 1 },
    workMs: crop.harvestWorkMsPerUnit,
  };
}

/** Pure harvest yield for a labour settlement interval `[fromMs, toMs]` on a standing crop. */
export function standingCropHarvestMade(
  crop: StandingCropState | undefined,
  recipe: FirmRecipe,
  enterpriseId: string,
  locationId: string,
  fromMs: number,
  toMs: number,
): FirmProductionMade | undefined {
  if (
    crop === undefined ||
    crop.status !== 'ready' ||
    crop.enterpriseId !== enterpriseId ||
    crop.locationId !== locationId ||
    !(crop.remainingQuantity > 0)
  )
    return undefined;
  const byTime = Math.floor(toMs / recipe.workMs) - Math.floor(fromMs / recipe.workMs);
  const units = Math.min(byTime, Math.floor(crop.remainingQuantity));
  if (!(units > 0)) return undefined;
  return {
    recipeId: recipe.id,
    units,
    consumed: {},
    produced: { [crop.commodity]: units },
  };
}

/** Deduct harvested units from the standing crop ledger; marks `'harvested'` at zero. */
export function applyStandingCropHarvest(
  crops: Readonly<Record<string, StandingCropState>> | undefined,
  cropId: string,
  units: number,
): Readonly<Record<string, StandingCropState>> | undefined {
  if (crops === undefined || !(units > 0)) return crops;
  const crop = crops[cropId];
  if (crop === undefined || crop.status !== 'ready') return crops;
  const remainingQuantity = Math.max(0, Math.round((crop.remainingQuantity - units) * 1e6) / 1e6);
  const status: StandingCropStatus = remainingQuantity <= 0 ? 'harvested' : crop.status;
  return {
    ...crops,
    [cropId]: { ...crop, remainingQuantity, status },
  };
}

export type StandingCropCadenceFact =
  | {
      readonly type: 'StandingCropMatured';
      readonly payload: StandingCropMaturedPayload;
      readonly at: number;
      readonly key: string;
    }
  | {
      readonly type: 'StandingCropSpoiled';
      readonly payload: StandingCropSpoiledPayload;
      readonly at: number;
      readonly key: string;
    };

/** Cadence facts due at `boundary` (midnight): crops maturing at `readyAt` or spoiling at `spoilAt`. */
export function standingCropCadenceFacts(
  projection: WorldProjection,
  boundary: number,
): readonly StandingCropCadenceFact[] {
  const crops = readStandingCrops(projection);
  if (crops === undefined) return [];
  const facts: StandingCropCadenceFact[] = [];
  for (const crop of Object.values(crops).sort((a, b) => a.cropId.localeCompare(b.cropId, 'en'))) {
    if (crop.status === 'growing' && boundary >= crop.readyAt && boundary < crop.spoilAt) {
      facts.push({
        type: 'StandingCropMatured',
        payload: {
          cropId: crop.cropId,
          parcelId: crop.parcelId,
          locationId: crop.locationId,
          enterpriseId: crop.enterpriseId,
          commodity: crop.commodity,
          readyQuantity: crop.remainingQuantity,
          at: crop.readyAt,
        },
        at: crop.readyAt,
        key: `standing-crop-matured:${crop.cropId}`,
      });
    } else if (
      (crop.status === 'growing' || crop.status === 'ready') &&
      boundary >= crop.spoilAt &&
      crop.remainingQuantity > 0
    ) {
      facts.push({
        type: 'StandingCropSpoiled',
        payload: {
          cropId: crop.cropId,
          parcelId: crop.parcelId,
          locationId: crop.locationId,
          enterpriseId: crop.enterpriseId,
          commodity: crop.commodity,
          spoiledQuantity: crop.remainingQuantity,
          at: crop.spoilAt,
        },
        at: crop.spoilAt,
        key: `standing-crop-spoiled:${crop.cropId}`,
      });
    }
  }
  return facts;
}

export function applyStandingCropEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type !== 'StandingCropMatured' && event.type !== 'StandingCropSpoiled')
    return undefined;
  const crops = readStandingCrops(projection);
  if (crops === undefined) return projection;
  const crop = crops[event.payload.cropId];
  if (crop === undefined) return projection;
  if (event.type === 'StandingCropMatured') {
    if (crop.status !== 'growing') return projection;
    return writeStandingCrops(projection, {
      ...crops,
      [crop.cropId]: { ...crop, status: 'ready' },
    });
  }
  if (crop.status === 'harvested' || crop.status === 'spoiled') return projection;
  return writeStandingCrops(projection, {
    ...crops,
    [crop.cropId]: { ...crop, remainingQuantity: 0, status: 'spoiled' },
  });
}
