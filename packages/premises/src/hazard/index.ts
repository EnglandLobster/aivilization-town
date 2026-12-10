/**
 * `hazard-physics-v1` implementation (Track R1).
 *
 * `../hazard` (the Wave 0 contract) keeps the frozen shapes; this module adds the bounded law and
 * the order-independent settlement. The package barrel exports it beside the contract, so `world`
 * sees one entry point.
 */
export * from './law';
export * from './settlement';
