/**
 * W4 block Ⅱ's barrel in `world` (W4 Wave 0, RFC W4 §6 S17).
 *
 * `index.ts` exports this file once; block Ⅱ adds its world exports (handlers, sidecar, port
 * bindings) here and nowhere else, so the shared index never changes during W4.
 */
export { applyW4MetroEvent } from './w4MetroApplier';
export { createW4MetroPortBindings } from './w4MetroPortBindings';
