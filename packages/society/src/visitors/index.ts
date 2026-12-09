/**
 * `visitors-v1` mechanism (Track V). The contract lives beside it in `../visitors.ts`; these
 * modules add the seasonal schedule, the boundary wallet, the population filter and the
 * lightweight session. Nothing here reads a clock, draws runtime randomness or performs I/O.
 */
export * from './schedule';
export * from './wallet';
export * from './population';
export * from './session';
