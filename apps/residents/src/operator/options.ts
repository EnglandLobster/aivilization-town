import type { parseArgs } from 'node:util';

/**
 * Every flag the operator CLI parses, in one place.
 *
 * The option table is the CLI's outer contract: it is parsed once, before any command runs, so
 * usage errors ("this option belongs to another command") are the same for every subcommand. A new
 * subcommand adds its own file and one registry line; it adds a flag here only when the flag is
 * genuinely new, and records which command owns it in `town-shape-options-require-init` or its
 * command module.
 */
export const OPERATOR_OPTIONS = {
  root: { type: 'string', default: '.local/open-residents' },
  out: { type: 'string' },
  // Defaults applied by init: with --definition, absent means "what the definition says".
  count: { type: 'string' },
  definition: { type: 'string' },
  seed: { type: 'string' },
  // fork-at: the simulated instant.
  'at-ms': { type: 'string' },
  digest: { type: 'boolean' },
  json: { type: 'boolean' },
  districts: { type: 'string' },
  'residence-capacity': { type: 'string' },
  'addressed-wake': { type: 'boolean' },
  'tiered-history': { type: 'boolean' },
  // W5 founding-time policies (init only), each default-off and never a profile default.
  'bank-distribution-guard': { type: 'boolean' },
  engine: { type: 'string' },
  // schedule-order-v1 (experiment substrate): the same-instant ordering of due residents.
  'schedule-order': { type: 'string' },
  // county-g2 --count 40: an experiment variant of the fishbowl (E2, E3, E6 arms).
  'g2-variant': { type: 'string' },
  // Wake step guardrail (default 40) recorded in the manifest policy at init.
  'wake-steps': { type: 'string' },
  'population-limit': { type: 'string' },
  // Gen2 wake window lookahead override in minutes, recorded at founding (default: definition's).
  'wake-lookahead-minutes': { type: 'string' },
  // Free-mode ready-queue locality ordering (run / civ run): off|mru (default mru in free mode).
  'wake-locality': { type: 'string' },
  // Free-mode hot cohort bound (run / civ run); default ceil(concurrency * 1.5).
  'wake-locality-hot-cohort-size': { type: 'string' },
  // Free-mode calm-period habit zero-LLM autopilot (run / civ run): on|off (default on in free mode).
  'calm-autopilot': { type: 'string' },
  // Daily LLM reflection floor for calm-period habit autopilot, in simulated hours (default 24).
  'calm-autopilot-review-hours': { type: 'string' },
  // brain-providers-v2 (run): a non-model brain behind the agent driver.
  brain: { type: 'string' },
  'brain-seed': { type: 'string' },
  'brain-steps': { type: 'string' },
  // W5 `civ`: the civilization preset (`civ init`) and the pre-registered scorecard (`civ observe`).
  preset: { type: 'string' },
  'town-count': { type: 'string' },
  'residents-per-town': { type: 'string' },
  scorecard: { type: 'boolean' },
  'balance-of-payments': { type: 'boolean' },
  'price-index-winsor': { type: 'boolean' },
  initialization: { type: 'string' },
  profile: { type: 'string' },
  source: { type: 'string' },
  'source-credentials': { type: 'string' },
  pages: { type: 'string', default: '16' },
  port: { type: 'string', default: '4320' },
  host: { type: 'string' },
  'advertise-host': { type: 'string' },
  'tls-key': { type: 'string' },
  'tls-cert': { type: 'string' },
  // Default: AIVILIZATION_LLM_MODEL for the agent driver, the pinned OpenCode model otherwise.
  model: { type: 'string' },
  driver: { type: 'string', default: 'agent' },
  endpoint: { type: 'string' },
  // Level-1 resident tool-result soft compaction watermark (0 disables level 1) and low watermark.
  'soft-compact-tokens': { type: 'string' },
  'soft-compact-low-tokens': { type: 'string' },
  turns: { type: 'string', default: '4' },
  'target-opportunities': { type: 'string' },
  // Continuous free run: every wake due before the instant runs; --turns is not applied.
  'until-ms': { type: 'string' },
  hours: { type: 'string' },
  'max-outage-minutes': { type: 'string', default: '180' },
  'outage-backoff-ms': { type: 'string', default: '60000' },
  concurrency: { type: 'string', default: '1' },
  mode: { type: 'string', default: 'free' },
  actor: { type: 'string' },
  args: { type: 'string', default: '{}' },
  delta: { type: 'string', default: '300000' },
  timeout: { type: 'string', default: '180000' },
  help: { type: 'boolean' },
} as const;

/** The parsed values type `parseArgs` infers from `OPERATOR_OPTIONS`; commands share it. */
export type OperatorValues = ReturnType<
  typeof parseArgs<{ options: typeof OPERATOR_OPTIONS; allowPositionals: true }>
>['values'];
