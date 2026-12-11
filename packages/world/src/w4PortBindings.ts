/**
 * The W4 port bindings (W4 Wave 0; RFC W4 §6 S5 and §12 W4.F step 2).
 *
 * One object answers every W4 cross-block question over one committed projection and one town
 * definition. Both ports are block Ⅱ's, so Wave 0 composes `createW4MetroPortBindings` (which
 * answers from W3's existing sources and the single stock pool) and W4.F re-checks the composition
 * after the blocks merge. Nothing here decides.
 */
import type { WorldProjection } from './projection';
import type { TownDefinition } from './townDefinition';
import { createW4MetroPortBindings } from './w4MetroPortBindings';
import type { W4Ports } from './w4Ports';

export function createW4PortBindings(
  projection: WorldProjection,
  definition: Pick<TownDefinition, 'w4'>,
): W4Ports {
  const metro = createW4MetroPortBindings(projection, definition);
  return { taxClaims: metro.taxClaims, locatedStock: metro.locatedStock };
}
