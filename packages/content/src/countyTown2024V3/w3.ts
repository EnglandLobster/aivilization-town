/**
 * The assembled W3 clause skeleton for `county-town-2024-v3` (W3 Wave 0).
 *
 * One object the v3 definition mounts. Each block fills only its own clause file; this aggregator
 * does not change again unless the definition gains a new part.
 */
import { deepFreeze } from '../deepFreeze';
import type { W3Terms } from '@aivilization/world';
import {
  COUNTY_V3_CARRIAGE,
  COUNTY_V3_MIGRANT_LABOR,
  COUNTY_V3_NATURALIZATION,
  COUNTY_V3_SUBSCRIPTIONS,
  COUNTY_V3_TRANSIT,
} from './clauses/mobility';
import { COUNTY_V3_DIFFUSION, COUNTY_V3_DISTRICTS } from './clauses/districts';
import {
  COUNTY_V3_CONSTRUCTION_LEDGER,
  COUNTY_V3_LAND_GRANT,
  COUNTY_V3_PERMITS,
  COUNTY_V3_PROPERTY,
} from './clauses/land';
import { COUNTY_V3_MORTGAGE } from './clauses/mortgage';
import { COUNTY_V3_COMPOSITE, COUNTY_V3_FRANCHISE, COUNTY_V3_PATENTS } from './clauses/invention';
import {
  COUNTY_V3_CLAIMS,
  COUNTY_V3_CONSTITUTION,
  COUNTY_V3_COVENANTS,
  COUNTY_V3_CUSTODY,
  COUNTY_V3_ENTERPRISE_LEDGER,
  COUNTY_V3_HIGHER_LAW,
  COUNTY_V3_INSOLVENCY,
  COUNTY_V3_PUBLIC_DEBT,
} from './clauses/institutions';

export const COUNTY_V3_W3 = deepFreeze({
  custody: COUNTY_V3_CUSTODY,
  insolvency: COUNTY_V3_INSOLVENCY,
  claims: COUNTY_V3_CLAIMS,
  covenants: COUNTY_V3_COVENANTS,
  constitution: COUNTY_V3_CONSTITUTION,
  publicDebt: COUNTY_V3_PUBLIC_DEBT,
  higherLaw: COUNTY_V3_HIGHER_LAW,
  enterpriseLedger: COUNTY_V3_ENTERPRISE_LEDGER,
  composite: COUNTY_V3_COMPOSITE,
  patents: COUNTY_V3_PATENTS,
  franchise: COUNTY_V3_FRANCHISE,
  permits: COUNTY_V3_PERMITS,
  landGrant: COUNTY_V3_LAND_GRANT,
  property: COUNTY_V3_PROPERTY,
  mortgage: COUNTY_V3_MORTGAGE,
  constructionLedger: COUNTY_V3_CONSTRUCTION_LEDGER,
  districts: COUNTY_V3_DISTRICTS,
  transit: COUNTY_V3_TRANSIT,
  diffusion: COUNTY_V3_DIFFUSION,
  carriage: COUNTY_V3_CARRIAGE,
  migrantLabor: COUNTY_V3_MIGRANT_LABOR,
  naturalization: COUNTY_V3_NATURALIZATION,
  subscriptions: COUNTY_V3_SUBSCRIPTIONS,
} satisfies W3Terms);
