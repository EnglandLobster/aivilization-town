/**
 * The one restricted read-side entry point: `@aivilization/worker/observation`. Write-side and
 * resident-runtime modules may not import this subpath (`eslint.config.js`).
 */
export * from './live';
export type { ResidentLens, TownPerspectives, WitnessLine } from '@aivilization/observability';
