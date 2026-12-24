/**
 * The one restricted read-side entry point: `@aivilization/worker/observation`.
 *
 * Write-side and resident-runtime modules may not import this subpath (`eslint.config.js`). It
 * publishes the neutral fact ACL and the live observer adapter; the main package barrel deliberately does not re-export them.
 */
export * from './facts';
export * from './live';
export type { ResidentLens, TownPerspectives, WitnessLine } from '@aivilization/observability';
