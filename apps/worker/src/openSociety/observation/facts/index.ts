/**
 * Track C — the anti-corruption layer between the write side and `observation-facts-v1`.
 *
 * This directory is the read side's only code that knows how world events are shaped. Its job is
 * one-way translation: a committed journal record in, a neutral fact
 * (`@aivilization/observability`'s `observation-facts-v1`) out. It may read committed records and
 * the published contract; it may not decide anything, write anything, open the town for writing,
 * or be imported by write-side and resident-facing modules (`eslint.config.js` enforces the last
 * one).
 *
 * The seam is deliberately empty in W0: the contract and the directory boundary are frozen so the
 * facts track can land without touching `cli.ts`, the manifest or any resident surface. The first
 * translator adds its own files here and one registration line beside them.
 */
export {};
