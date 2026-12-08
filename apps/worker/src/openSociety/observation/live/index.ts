/**
 * Track D1 — the observer's live view: `society-observation-v1` frames from committed facts.
 *
 * This directory builds the observer DTO (people and activity stages, places and foot traffic,
 * the five-sector money map, the brain layer, one resident's day) from the fact stream and the
 * body's activity stages. It is read-only: no writes, no town lock, no decision, and no resident
 * surface may import it (`eslint.config.js` enforces that).
 *
 * Quoting rules it must keep: a person's place and stage come from committed facts and body
 * stages, never from a model's account of itself; original words are quoted with the fact they
 * belong to and never paraphrased into state.
 *
 * The seam is deliberately empty in W0; D1 lands its frames, routes and keyframes here without
 * editing resident context, tools or prompts.
 */
export {};
