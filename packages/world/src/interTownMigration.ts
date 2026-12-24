/**
 * W5 block Ⅱ's barrel in `world` (W5 Wave 0, RFC W5 §6 S17).
 *
 * `index.ts` exports this file once; block Ⅱ adds its world exports (handlers, presence writes)
 * here and nowhere else, so the shared index never changes during W5.
 */
export { applyInterTownMigrationEvent, withPeopleElsewhere } from './interTownMigrationApplier';
export * from './handlers/migration';
export * from './handlers/gazette';
