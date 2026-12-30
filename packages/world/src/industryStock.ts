/** What a holder's stock is made of: the materials and the tools a making can draw on. */
import type { Inventory } from '@aivilization/economy';
import type { BatchProfile, UseSpaceTerms } from '@aivilization/industry';
import { goodCoordinates, industryStateOf } from './industryProjection';
import type { HomeKitchen } from './industryTerms';
import type { FactoryToolFact } from './industryFactoryModel';
import type { WorldProjection } from './projection';

export type StockHolder = {
  readonly projection: WorldProjection;
  readonly ownerId: string;
  readonly inventory: Inventory;
  readonly space: UseSpaceTerms;
};

/** Every good held that the town knows the properties of, in one order. */
export function stockProfiles(holder: StockHolder): readonly BatchProfile[] {
  const { goods } = industryStateOf(holder.projection);
  return Object.entries(holder.inventory)
    .filter(([, quantity]) => quantity > 0)
    .sort(([left], [right]) => left.localeCompare(right, 'en'))
    .flatMap(([commodity, quantity]) => {
      const coordinates = goodCoordinates(holder.projection, holder.space, commodity);
      return coordinates === undefined
        ? []
        : [
            {
              batchId: `inv:${holder.ownerId}:${commodity}`,
              definitionId: commodity,
              ownerId: holder.ownerId,
              quantity,
              coordinates,
              provenanceDepth: goods[commodity]?.provenanceDepth ?? 1,
            },
          ];
    });
}

/** The goods of a stock that can do some work, and how much wear each still takes. */
export function stockTools(
  holder: StockHolder,
  only?: readonly string[],
): readonly FactoryToolFact[] {
  const { toolDurability } = industryStateOf(holder.projection);
  return stockProfiles(holder).flatMap(({ batchId, definitionId, coordinates }) => {
    const capabilities = Object.fromEntries(
      Object.entries(coordinates).filter(([id, value]) => id.startsWith('cap.') && value > 0),
    );
    return Object.keys(capabilities).length === 0 ||
      (only !== undefined && !only.includes(definitionId))
      ? []
      : [
          {
            batchId,
            definitionId,
            capabilities,
            durability: toolDurability[batchId] ?? coordinates['durability'] ?? 1,
          },
        ];
  });
}

/** Whether a batch or tool is a good somebody holds; what a home has built in is in no stock. */
export const isHeld = ({ batchId }: { readonly batchId: string }): boolean =>
  batchId.startsWith('inv:');

/** More than anybody draws in one sitting. */
const MAINS_UNITS = 1e6;

/** What a home adds to the stock and the tools of whoever makes something there. */
export function homeSupplies(
  holder: StockHolder,
  home: HomeKitchen,
  placeId: string,
): { readonly stock: readonly BatchProfile[]; readonly tools: readonly FactoryToolFact[] } {
  return {
    stock: home.mains.flatMap((good) => {
      const coordinates = goodCoordinates(holder.projection, holder.space, good);
      return coordinates === undefined
        ? []
        : [
            {
              batchId: `mains:${placeId}:${good}`,
              definitionId: good,
              ownerId: holder.ownerId,
              quantity: MAINS_UNITS,
              coordinates,
              provenanceDepth: 1,
            },
          ];
    }),
    tools: [
      {
        batchId: `home:${placeId}`,
        definitionId: `home:${placeId}`,
        capabilities: home.equipment,
        durability: 1,
      },
    ],
  };
}
