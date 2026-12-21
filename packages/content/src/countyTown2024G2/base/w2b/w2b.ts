/**
 * The `w2b` part of `county-town-2024-v2b` for the mechanisms this block owns (Track R1/I1/S1).
 *
 * Every clause is optional in the frozen definition part; this builder carries the four clauses
 * that are filled in this block (statistics, hazard, loss, insurance) and leaves every other
 * track's clause absent, so the snapshot can be composed incrementally without touching v0/v1/v2
 * bytes. The report has no clause: it is a read-side publication over facts.
 */
import type { W2bTerms } from '@aivilization/world';
import { deepFreeze } from '../../../deepFreeze';
import { COUNTY_V2B_HAZARD } from './clauses/hazard';
import { COUNTY_V2B_INSURANCE } from './clauses/insurance';
import { COUNTY_V2B_LOSS } from './clauses/loss';
import { COUNTY_V2B_STATISTICS } from './clauses/statistics';

export function countyV2bW2bTerms(): W2bTerms {
  return deepFreeze({
    statistics: COUNTY_V2B_STATISTICS,
    hazard: COUNTY_V2B_HAZARD,
    loss: COUNTY_V2B_LOSS,
    insurance: COUNTY_V2B_INSURANCE,
  });
}

export const COUNTY_V2B_W2B: W2bTerms = countyV2bW2bTerms();
