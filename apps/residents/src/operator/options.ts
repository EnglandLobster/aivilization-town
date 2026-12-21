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
  // `vitality` compares several towns; every other command refuses a repeated `--root`.
  root: {
    type: 'string',
    multiple: true,
    default: ['.local/open-residents'] as string[],
  },
  out: { type: 'string' },
  // Defaults applied by init: with --definition, absent means "what the definition says".
  count: { type: 'string' },
  definition: { type: 'string' },
  seed: { type: 'string' },
  // replay-bench: sample count and model interface; fork-at/ablation-bench: the simulated instant.
  samples: { type: 'string', default: '300' },
  'model-backend': { type: 'string', default: 'stub' },
  // decision-trace: simulated time range; ablation-bench: one-variable condition and repeat pairing.
  'from-ms': { type: 'string' },
  'to-ms': { type: 'string' },
  condition: { type: 'string' },
  commodity: { type: 'string' },
  'shock-ratio': { type: 'string' },
  experience: { type: 'string' },
  'related-actor': { type: 'string' },
  relation: { type: 'string' },
  repeats: { type: 'string' },
  'ablation-seed': { type: 'string' },
  // replay-bench: the resident memory policy the current code runs with.
  memory: { type: 'string' },
  'prompt-policy': { type: 'string' },
  'tool-set': { type: 'string' },
  'run-config': { type: 'string' },
  // associative-compare/associative-recompute: wording variant (facts | thought).
  variant: { type: 'string' },
  'at-ms': { type: 'string' },
  // memory-exam-v2: scenario selection; diversity-report: observation window in days.
  scenario: { type: 'string' },
  days: { type: 'string' },
  // milestone-brief: baseline town, explicit resident ids, and separate output paths.
  'compare-root': { type: 'string' },
  residents: { type: 'string' },
  'out-md': { type: 'string' },
  'out-json': { type: 'string' },
  'keep-work': { type: 'boolean' },
  digest: { type: 'boolean' },
  json: { type: 'boolean' },
  districts: { type: 'string' },
  'residence-capacity': { type: 'string' },
  'open-residence': { type: 'boolean' },
  'immigration-max-per-day': { type: 'string' },
  'immigration-max-population': { type: 'string' },
  'resident-memory': { type: 'boolean' },
  'addressed-wake': { type: 'boolean' },
  life: { type: 'boolean' },
  nearby: { type: 'boolean' },
  mood: { type: 'boolean' },
  'city-ledgers': { type: 'boolean' },
  'attested-reviews': { type: 'boolean' },
  follow: { type: 'boolean' },
  household: { type: 'boolean' },
  'resident-products': { type: 'boolean' },
  vitality: { type: 'boolean' },
  'reply-wake': { type: 'boolean' },
  appointments: { type: 'boolean' },
  'social-need': { type: 'boolean' },
  'tiered-history': { type: 'boolean' },
  // W5 founding-time policies (init only), each default-off and never a profile default.
  'bank-distribution-guard': { type: 'boolean' },
  'body-input-v2': { type: 'boolean' },
  engine: { type: 'string' },
  // schedule-order-v1 (experiment substrate): the same-instant ordering of due residents.
  'schedule-order': { type: 'string' },
  // county-g2 --count 40: an experiment variant of the fishbowl (E2, E3, E6 arms).
  'g2-variant': { type: 'string' },
  // Wake step guardrail (default 40) recorded in the manifest policy at init.
  'wake-steps': { type: 'string' },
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
  // brain-providers-v1 (run): a non-model brain behind the agent driver.
  brain: { type: 'string' },
  'brain-seed': { type: 'string' },
  'brain-steps': { type: 'string' },
  // `lab run`: parallel arm × seed runs (each a child CLI), and the internal shard index.
  jobs: { type: 'string' },
  shard: { type: 'string' },
  // W5 `civ`: the civilization preset (`civ init`) and the pre-registered scorecard (`civ observe`).
  preset: { type: 'string' },
  'town-count': { type: 'string' },
  'residents-per-town': { type: 'string' },
  'outside-valve-scale': { type: 'string' },
  scorecard: { type: 'boolean' },
  'town-facilities': { type: 'boolean' },
  'public-payments': { type: 'boolean' },
  'public-offices': { type: 'boolean' },
  'open-labor': { type: 'boolean' },
  'outside-trader': { type: 'boolean' },
  'public-registries': { type: 'boolean' },
  'skilled-work': { type: 'boolean' },
  'market-street': { type: 'boolean' },
  'resident-provision': { type: 'boolean' },
  'resident-spending': { type: 'boolean' },
  transit: { type: 'boolean' },
  'public-services': { type: 'boolean' },
  logistics: { type: 'boolean' },
  courts: { type: 'boolean' },
  'town-archive': { type: 'boolean' },
  'balance-of-payments': { type: 'boolean' },
  'contact-book': { type: 'boolean' },
  'no-contact-book': { type: 'boolean' },
  infrastructure: { type: 'boolean' },
  'amm-twap': { type: 'boolean' },
  'external-trade-v2': { type: 'boolean' },
  'amm-execution': { type: 'boolean' },
  'price-index-winsor': { type: 'boolean' },
  'enterprise-closure-tax': { type: 'boolean' },
  'liquid-assets': { type: 'boolean' },
  'outside-trader-v2': { type: 'boolean' },
  'credit-v2': { type: 'boolean' },
  'office-checks': { type: 'boolean' },
  'court-checks': { type: 'boolean' },
  'order-settlement': { type: 'boolean' },
  'transit-demand': { type: 'boolean' },
  'public-service-provision': { type: 'boolean' },
  'outside-directional-fee': { type: 'boolean' },
  'enterprise-sellers': { type: 'boolean' },
  'counter-sales': { type: 'boolean' },
  'live-electorate': { type: 'boolean' },
  'office-notice': { type: 'boolean' },
  initialization: { type: 'string' },
  profile: { type: 'string' },
  body: { type: 'boolean' },
  source: { type: 'string' },
  'material-endowment': { type: 'string' },
  'source-credentials': { type: 'string' },
  pages: { type: 'string', default: '16' },
  'claim-id': { type: 'string' },
  'max-opportunities': { type: 'string' },
  'poll-ms': { type: 'string', default: '1000' },
  port: { type: 'string', default: '4320' },
  host: { type: 'string' },
  'advertise-host': { type: 'string' },
  'tls-key': { type: 'string' },
  'tls-cert': { type: 'string' },
  // Default: AIVILIZATION_LLM_MODEL for the agent driver, the pinned OpenCode model otherwise.
  model: { type: 'string' },
  driver: { type: 'string', default: 'agent' },
  // heterogeneous-brain-v1 (run only): a model per tier, or one model for all (AC7).
  'brain-tiers': { type: 'string' },
  'brain-routing': { type: 'string' },
  endpoint: { type: 'string' },
  'town-reference': { type: 'string' },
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
  // Default: the OpenCode release pinned by this package (see openCodeExecutable.ts).
  opencode: { type: 'string' },
  file: { type: 'string' },
  // counterfactual-lab-v1 `intervene`: the intervention's name, its draw seed, share and amount.
  id: { type: 'string' },
  'draw-seed': { type: 'string' },
  share: { type: 'string' },
  amount: { type: 'string' },
  help: { type: 'boolean' },
} as const;

/** The parsed values type `parseArgs` infers from `OPERATOR_OPTIONS`; commands share it. */
export type OperatorValues = ReturnType<
  typeof parseArgs<{ options: typeof OPERATOR_OPTIONS; allowPositionals: true }>
>['values'];
