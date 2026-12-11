/**
 * `metro-town-2024-v4` content skeleton (W4 Wave 0, RFC W4 §6 S14).
 *
 * One clause file per block so a later block edits only its own clauses (block Ⅰ: `banking`,
 * `insolvency`; block Ⅱ: `fiscal`, `services`, `branches`, `districtAdmin`, `w3Adapt` and its
 * `calibration/`; block Ⅲ: `brainTiers`); the definition, opening, spatial and scale files are
 * Wave 0's. The two block barrels (`../w4Banking.ts`, `../w4Metro.ts`) are exported here once
 * (S17). The canonical slice's digest is published only at W4.F.
 */
export * from './scale';
export * from './spatial';
export * from './opening';
export * from './definition';
export * from './clauses/banking';
export * from './clauses/insolvency';
export * from './clauses/fiscal';
export * from './clauses/services';
export * from './clauses/branches';
export * from './clauses/districtAdmin';
export * from './clauses/w3Adapt';
export * from './clauses/brainTiers';
export * from '../w4Banking';
export * from '../w4Metro';
