/**
 * The assembled W3 clause skeleton for `county-town-2024-v3` (W3 Wave 0).
 *
 * One object the v3 definition mounts. Each block fills only its own clause file; this aggregator
 * does not change again unless the definition gains a new part.
 */
import { deepFreeze } from '../../../deepFreeze';
import type { W3Terms } from '@aivilization/world';
import {
  COUNTY_CARRIAGE,
  COUNTY_OUTSIDE_CANDIDATES,
  COUNTY_SUBSCRIPTIONS,
  COUNTY_TRANSIT,
  COUNTY_VOTING_QUALIFICATION,
} from './clauses/mobility';
import { COUNTY_DIFFUSION, COUNTY_DISTRICTS } from './clauses/districts';
import {
  COUNTY_CONSTRUCTION_LEDGER,
  COUNTY_LAND_GRANT,
  COUNTY_PERMITS,
  COUNTY_PROPERTY,
} from './clauses/land';
import { COUNTY_COMPOSITE, COUNTY_FRANCHISE, COUNTY_PATENTS } from './clauses/invention';
import {
  COUNTY_CLAIMS,
  COUNTY_CONSTITUTION,
  COUNTY_CUSTODY,
  COUNTY_ENTERPRISE_LEDGER,
  COUNTY_HIGHER_LAW,
  COUNTY_INSOLVENCY,
  COUNTY_PUBLIC_DEBT,
} from './clauses/institutions';

export const COUNTY_W3 = deepFreeze({
  custody: COUNTY_CUSTODY,
  insolvency: COUNTY_INSOLVENCY,
  claims: COUNTY_CLAIMS,
  constitution: COUNTY_CONSTITUTION,
  publicDebt: COUNTY_PUBLIC_DEBT,
  higherLaw: COUNTY_HIGHER_LAW,
  enterpriseLedger: COUNTY_ENTERPRISE_LEDGER,
  composite: COUNTY_COMPOSITE,
  patents: COUNTY_PATENTS,
  franchise: COUNTY_FRANCHISE,
  permits: COUNTY_PERMITS,
  landGrant: COUNTY_LAND_GRANT,
  property: COUNTY_PROPERTY,
  constructionLedger: COUNTY_CONSTRUCTION_LEDGER,
  districts: COUNTY_DISTRICTS,
  transit: COUNTY_TRANSIT,
  diffusion: COUNTY_DIFFUSION,
  carriage: COUNTY_CARRIAGE,
  outsideCandidates: COUNTY_OUTSIDE_CANDIDATES,
  votingQualification: COUNTY_VOTING_QUALIFICATION,
  subscriptions: COUNTY_SUBSCRIPTIONS,
} satisfies W3Terms);
