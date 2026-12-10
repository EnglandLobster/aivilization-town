/**
 * The real W3 port bindings (W3.F; ports frozen at W3.2 in `w3Ports.ts`).
 *
 * Each block delivered the bindings for the ports it owns; this module only composes them over one
 * committed projection and one town definition, so a caller asks one object for every cross-block
 * answer: block Ⅰ answers custody, the judicial auction (the same ladder a mortgage enforcement and
 * an insolvency liquidation list on), insolvency, rights holders, the constitution and the higher
 * law; block Ⅱ answers the land fund, the property registry and composite executability; block Ⅲ
 * answers the district map. Every answer is read from committed state; nothing here decides.
 *
 * A clause the town's definition lacks answers as an empty town would (no account, no record, no
 * district), never with a stand-in value: the deterministic doubles stay in `createW3PortDoubles`
 * for unit tests only.
 */
import type { WorldProjection } from './projection';
import type { TownDefinition } from './townDefinition';
import type { CompositeContext } from './handlers/composite';
import { createDistrictMapPort } from './handlers/districts';
import { createW3InstitutionPorts } from './w3InstitutionPortBindings';
import {
  createW3CompositeExecutabilityPort,
  createW3LandFundPort,
  createW3PropertyPort,
} from './w3PropertyPortBindings';
import type { LandFundPort, W3Ports } from './w3Ports';

export type W3PortBindingOptions = {
  /**
   * The composite context (definition laws plus the committed reference prices) the caller builds;
   * without it, every composite is reported not executable under T2 (no registered parents).
   */
  readonly composite?: CompositeContext;
  /** The quantity of each parent artifact a composite check assumes (default 1). */
  readonly compositeQuantities?: Readonly<Record<string, number>>;
};

/** The land fund of a town without a land-grant clause: no account holds money. */
const NO_LAND_FUND: LandFundPort = {
  accountId: () => 'public-service:land-fund',
  balanceOf: () => 0,
  isDedicated: () => true,
};

/** Every W3 port, bound to the committed projection and the town's own definition. */
export function createW3PortBindings(
  projection: WorldProjection,
  definition: Pick<TownDefinition, 'w3'>,
  options: W3PortBindingOptions = {},
): W3Ports {
  const w3 = definition.w3;
  const institutions = createW3InstitutionPorts(projection, {
    ...(w3?.constitution === undefined ? {} : { constitution: w3.constitution }),
    ...(w3?.higherLaw === undefined ? {} : { higherLaw: w3.higherLaw }),
  });
  return {
    ...institutions,
    landFund:
      w3?.landGrant === undefined ? NO_LAND_FUND : createW3LandFundPort(projection, w3.landGrant),
    property: createW3PropertyPort(projection),
    districts: createDistrictMapPort(projection, w3?.districts),
    composite:
      options.composite === undefined
        ? { check: () => ({ executable: false, ruleId: 'T2' }) }
        : createW3CompositeExecutabilityPort(
            projection,
            options.composite,
            options.compositeQuantities,
          ),
  };
}
