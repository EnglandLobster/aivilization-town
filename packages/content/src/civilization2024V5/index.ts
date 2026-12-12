/**
 * `@aivilization/content/civilization2024V5` (W5 Wave 0, RFC W5 §6 S15): the civ-v5 skeleton. The
 * member towns (`towns/**`) and their calibration are block Ⅱ's.
 */
export * from './civilization';
export * from './namespace';
export * from './routes';
// Block Ⅱ (approved W0 seam gap): the three member towns and their calibration.
export * from './towns/index';
export * from './calibration/index';
