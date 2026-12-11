/**
 * W4 block Ⅰ's barrel in `world` (W4 Wave 0, RFC W4 §6 S17).
 *
 * `index.ts` exports this file once; block Ⅰ adds its world exports (handlers, sidecar, the
 * applier's helpers) here and nowhere else, so the shared index never changes during W4.
 */
export { applyW4BankingEvent } from './w4BankingApplier';
