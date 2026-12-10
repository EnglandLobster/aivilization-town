/**
 * The W3 `feature.invoke` operation index (W3.2 seam).
 *
 * One index over the three block tables. Each block owns exactly one table file; this index only
 * lists them. In Wave 0 every table is empty, so the union is empty and no operation or tool is
 * added. A block fills its own table; this file does not change again.
 */
export * from './w3InstitutionOperations';
export * from './w3PropertyOperations';
export * from './w3CityOperations';

import { W3_CITY_OPERATION_NAMES } from './w3CityOperations';
import { W3_INSTITUTION_OPERATION_NAMES } from './w3InstitutionOperations';
import { W3_PROPERTY_OPERATION_NAMES } from './w3PropertyOperations';

/** Every W3 operation name, in block order (empty in Wave 0). */
export const W3_OPERATION_NAMES: readonly string[] = [
  ...W3_INSTITUTION_OPERATION_NAMES,
  ...W3_PROPERTY_OPERATION_NAMES,
  ...W3_CITY_OPERATION_NAMES,
];
