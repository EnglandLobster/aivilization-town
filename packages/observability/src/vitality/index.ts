/**
 * The vitality sub-domain: the fourteen `vitality-v1` signs as pure functions.
 *
 * It is part of the observer's read side and is exported only through the restricted
 * `@aivilization/observability/vitality` subpath, never the package barrel. It consumes
 * only the published fact stream, a structurally-typed brain ledger and read-only snapshots the
 * caller derived; it never reads a journal, a projection or a resident context.
 */
export * from './vitality';
