/**
 * `built-stock-v1` implementation (Track B).
 *
 * `../builtStock` (the Wave 0 contract) keeps the frozen shapes; this module adds the law, the
 * lazy-depreciation integers, the aggregate/applier and the process decisions. The package barrel
 * exports it beside the contract, so `world` sees one entry point.
 */
export * from './law';
export * from './depreciation';
export * from './aggregate';
export * from './process';
