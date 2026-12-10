/**
 * `utility-network-v1` implementation (Track U).
 *
 * `../utilityNetwork.ts` keeps the Wave 0 shapes; this module adds the law, the lazy condition
 * read, the published-rule allocation and the period identity. The package barrel exports it beside
 * the contract, so `world` sees one entry point.
 */
export * from './law';
export * from './rationing';
export * from './state';
export * from './settlement';
export * from './districtLaw';
