/**
 * W5 block Ⅰ's barrel in `world` (W5 Wave 0, RFC W5 §6 S17).
 *
 * `index.ts` exports this file once; block Ⅰ adds its world exports (handlers, custody fold) here
 * and nowhere else, so the shared index never changes during W5.
 */
export { applyInterTownTradeEvent } from './interTownTradeApplier';
export * from './handlers/federation';
export * from './handlers/interTownTrade';
