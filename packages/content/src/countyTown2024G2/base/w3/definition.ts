/**
 * `county-town-2024-v3`: the W3 county definition (published at W3.F as one immutable snapshot).
 *
 * It is `county-town-2024-v2b` for the same size and seed plus one optional `w3` part, the published
 * flat utility tariff and a work affinity at every place an opening firm occupies. The snapshot's
 * digest is pinned (`definition.test.ts`): any change to this content is a new definition id. The v2
 * and v2b definitions are untouched, so their digests, manifests and tool tables do not move.
 */
import type { TownDefinition } from '@aivilization/world';
import { deepFreeze } from '../../../deepFreeze';
import { type CountyOpening } from '..';
import { COUNTY_W3 } from './w3';

/**
 * The v2 opening wrote each household's flat-rate connection at its own price; the district law the
 * v3 part adds publishes one tariff that every account pays (W2a D16). The v3 network terms carry
 * the published flat price on every flat-rate connection; meters, assets and the rationing order are
 * the v2 terms unchanged.
 */
function publishedTariffNetwork(base: TownDefinition): Pick<TownDefinition, 'w2'> {
  const w2 = base.w2;
  const tariffs = COUNTY_W3.districts.utilityLaw.tariffs;
  if (w2 === undefined) return {};
  return {
    w2: {
      ...w2,
      utilityNetwork: {
        ...w2.utilityNetwork,
        connections: w2.utilityNetwork.connections.map((connection) => {
          const tariff = tariffs.find((entry) => entry.carrier === connection.carrier);
          return connection.mode === 'flat-rate' && tariff !== undefined
            ? { ...connection, monthlyPrice: tariff.flatMonthlyPrice }
            : connection;
        }),
      },
    },
  };
}

/** The v3 definition on any v2b definition and the opening it was built on. */
export function countyTownV3DefinitionOf(base: TownDefinition, id: string): TownDefinition {
  return deepFreeze({
    ...base,
    id,
    ...publishedTariffNetwork(base),
    w3: COUNTY_W3,
  });
}
