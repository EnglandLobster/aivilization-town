/**
 * Per-commit copy-on-write for the world projection's entity tables (RFC W1 D15, W2a D15(f)).
 *
 * The primitives live in `@aivilization/sim-core` (`tableDraft.ts`) so the domain packages below
 * the world (study and rest session tables, their per-resident indexes) write into the same commit
 * draft as the world reducers; this module keeps the world's established import path.
 */
export {
  beginProjectionDraft,
  cowRecord,
  tableWrittenInPlace,
  cowSet,
  createProjectionDraft,
  endProjectionDraft,
  hasProjectionDraft,
  overlayDraftsOn,
  overlayTable,
  overlayWrittenKeys,
  registerTableIndex,
  withoutProjectionDraft,
  withProjectionDraft,
  withOverlayDrafts,
  withWritableTables,
  type ProjectionDraft,
} from '@aivilization/sim-core';
