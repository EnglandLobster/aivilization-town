/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'insufficient-stock-materials': null;
    'material-reservation-revision-conflict': null;
    'material-source-location-or-revision-conflict': null;
    'material-stock-revision-conflict': null;
    'production-revision-conflict': null;
    'material-stock-unavailable': null;
  }
}
