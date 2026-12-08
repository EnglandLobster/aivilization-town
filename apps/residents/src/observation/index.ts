/**
 * Operations metadata for the observer: wake and request records, driver and model, traces.
 *
 * This is the second, independent source of the observation context (the first is world facts in
 * `apps/worker/src/openSociety/observation/`). It answers "what did thinking cost", never "what
 * happened in the world"; the two are never merged into one table.
 *
 * The seam is deliberately empty in W0: the directory boundary is frozen so later tracks add
 * their readers here without touching resident context, tools, prompts or the CLI surface. Nothing
 * in this directory may be imported by a resident-facing module (`eslint.config.js` enforces it).
 */
export {};
