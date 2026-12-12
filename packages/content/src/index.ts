export * from './activities';
export * from './commodities';
export * from './jobs';
export * from './locations';
export * from './scenarios';
export * from './cityChannels';
export * from './residentInitialization';
export * from './townDistricts';
export * from './definitions/aivilizationV0';
// The W1 county slice (Track F). Only the canonical definition and its process catalog are
// exposed here; the generator, calibration model and fixture tables stay behind the entry the
// content tests import directly, so the v0 table surface grows by exactly two values.
export { COUNTY_TOWN_2024_DEFINITION, COUNTY_PROCESS_RECIPES } from './countyTown2024';
// W4 Wave 0: the metro size lookups (functions and types only, so the v0 value pins do not move and
// the root entry loads no county catalogue). The definition generator, its tables, clauses and the
// two block barrels live behind `@aivilization/content/metro2024V4`.
export {
  isMetroV4Size,
  metroV4ScaleRow,
  type MetroV4ScaleRow,
  type MetroV4Size,
} from './metro2024V4/scale';
// W5 Wave 0: the civ-v5 id and town namespaces (data only). The skeleton, lines and member towns
// live behind `@aivilization/content/civilization2024V5`.
export { CIV_V5_TOWNS, type CivV5TownId } from './civilization2024V5/namespace';
