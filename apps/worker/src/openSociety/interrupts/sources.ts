import type { InterruptSource } from './interruptTypes';

/**
 * The stage 1 interrupt sources, fixed per policy version. Wave 0 registers none: the hook is an
 * identity, so no commit changes shape and no resident is woken early. Track 2 adds `body-threshold`,
 * `wage-unpaid`, `wage-voided`, `addressed`, `daily-reflection` and the `nextBoundary` leg sources;
 * Track 3 adds `food-out` and `self-condition`. A later policy version appends a new array rather
 * than changing this one.
 */
export const INTERRUPT_SOURCES_V1: readonly InterruptSource[] = [];
