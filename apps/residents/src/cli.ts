import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isTownProfile } from '@aivilization/worker';
import { OPERATOR_HELP } from './operator/help';
import { OPERATOR_OPTIONS, type OperatorValues } from './operator/options';
import { operatorCommand } from './operator/registry';
import { PHASE_B_FLAGS, SAFEGUARD_FLAGS } from './operator/founding';
import { parseWakeLocalityHotCohortSize } from './wakeLocality';

/**
 * The operator CLI's outer shell: parse every flag once, apply the rules that belong to more than
 * one command (which options a command owns, which combinations are contradictory), and dispatch
 * to the subcommand registry. Each subcommand lives in `operator/<name>.ts` with its own help and
 * its own option checks, so adding one touches one file and one registry line.
 *
 * W0.2 seam: this file used to hold every subcommand; the routing table is now
 * `operator/registry.ts` and the public behaviour (commands, flags, refusals, help text and exit
 * codes) is unchanged.
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: OPERATOR_OPTIONS,
});

const roots = values.root;
if (roots.length === 0) throw new Error('root-required');
const root = resolve(roots[0]!);

/** Town-founding options: meaningful only for `init`, refused (never ignored) elsewhere. */
const INIT_ONLY_OPTIONS = [
  'count',
  'initialization',
  'definition',
  'seed',
  'districts',
  'residence-capacity',
  'open-residence',
  'immigration-max-per-day',
  'immigration-max-population',
  'resident-memory',
  'addressed-wake',
  'life',
  'reply-wake',
  'appointments',
  'social-need',
  'tiered-history',
  'schedule-order',
  'g2-variant',
  'wake-lookahead-minutes',
  'nearby',
  'mood',
  'city-ledgers',
  'attested-reviews',
  'follow',
  'household',
  'resident-products',
  'vitality',
  'town-facilities',
  'public-payments',
  'public-offices',
  'open-labor',
  'outside-trader',
  'public-registries',
  'skilled-work',
  'market-street',
  'resident-provision',
  'resident-spending',
  'transit',
  'public-services',
  'logistics',
  'courts',
  'town-archive',
  'balance-of-payments',
  'contact-book',
  'no-contact-book',
  'infrastructure',
  'bank-distribution-guard',
  'body-input-v2',
  'engine',
  ...SAFEGUARD_FLAGS.map(([flag]) => flag),
  ...PHASE_B_FLAGS.map(([flag]) => flag),
] as const;

/** Commands that write their result to `--out` (or, for `fork`/`fork-at`, create it). */
const OUT_COMMANDS: readonly string[] = [
  'vitality',
  'diagnostics',
  'scorecard',
  'fork',
  'fork-at',
  'replay-bench',
  'decision-trace',
  'ablation-bench',
  'memory-exam-v2',
  'diversity-report',
  'feedback-report',
  'associative-recompute',
  'associative-compare',
  'memory-arch-compare',
  'memory-brief-compare',
  'lab',
];

function commandValue(key: keyof OperatorValues): boolean {
  return values[key] !== undefined;
}

async function main() {
  const command = positionals[0];
  if (values.help || command === undefined) {
    process.stdout.write(OPERATOR_HELP);
    return;
  }
  const entry = operatorCommand(command);
  if (entry === undefined) throw new Error('unknown-command');
  const civSubcommand = command === 'civ' ? positionals[1] : undefined;
  // `civ run --mode clock` advances the towns with no resident wakes (deterministic, no model).
  if (
    !['free', 'verification', 'apps-verification'].includes(values.mode) &&
    !(values.mode === 'clock' && civSubcommand === 'run')
  )
    throw new Error('invalid-mode');
  if (values['wake-locality'] !== undefined && !['off', 'mru'].includes(values['wake-locality']))
    throw new Error('invalid-wake-locality');
  if (
    values['wake-locality'] !== undefined &&
    !(command === 'run' || (command === 'civ' && civSubcommand === 'run'))
  )
    throw new Error('wake-locality-option-requires-run');
  if (
    values['wake-locality-hot-cohort-size'] !== undefined &&
    !(command === 'run' || (command === 'civ' && civSubcommand === 'run'))
  )
    throw new Error('wake-locality-option-requires-run');
  parseWakeLocalityHotCohortSize(values['wake-locality-hot-cohort-size']);
  if (
    (values['soft-compact-tokens'] !== undefined ||
      values['soft-compact-low-tokens'] !== undefined) &&
    !(
      command === 'run' ||
      (command === 'civ' && civSubcommand === 'run') ||
      command === 'memory-exam-v2' ||
      command === 'replay-bench' ||
      command === 'ablation-bench'
    )
  )
    throw new Error('soft-compact-option-requires-run');
  if (values.preset !== undefined && civSubcommand !== 'init')
    throw new Error('preset-option-requires-civ-init');
  if (values.scorecard && civSubcommand !== 'observe')
    throw new Error('scorecard-option-requires-civ-observe');
  if (
    values.initialization !== undefined &&
    !['settled', 'newcomers'].includes(values.initialization)
  )
    throw new Error('invalid-initialization');
  if (values.digest && command !== 'definition')
    throw new Error('digest-option-requires-definition');
  if (values.json && command !== 'definition')
    throw new Error('json-option-requires-definition-audit');
  if (values.profile !== undefined && (command !== 'init' || !isTownProfile(values.profile)))
    throw new Error('invalid-or-conflicting-initialization-profile');
  // `civ init` takes the members' size, county seed and the gen2 wake lookahead override; every
  // other member shape is the preset's.
  const allowed = (key: string) =>
    civSubcommand === 'init' &&
    (key === 'count' || key === 'seed' || key === 'wake-lookahead-minutes');
  // Offline sampling commands reuse the `--seed` flag for their deterministic sample/backtest seed;
  // it is not a town-shape option there (the archived manifest keeps its own founding seed).
  const samplingSeedCommand =
    command === 'replay-bench' ||
    command === 'associative-compare' ||
    command === 'memory-arch-compare';
  if (
    command !== 'init' &&
    INIT_ONLY_OPTIONS.some(
      (key) => commandValue(key) && !allowed(key) && !(key === 'seed' && samplingSeedCommand),
    )
  )
    throw new Error('town-shape-options-require-init');
  if (
    (values.host || values['advertise-host'] || values['tls-key'] || values['tls-cert']) &&
    command !== 'serve'
  )
    throw Error('listener-options-require-serve');
  if (!!values['tls-key'] !== !!values['tls-cert']) throw Error('tls-key-and-cert-required');
  if (roots.length > 1 && command !== 'vitality') throw new Error('root-repeated');
  if (values.out !== undefined && !OUT_COMMANDS.includes(command))
    throw new Error(
      'out-option-requires-vitality-diagnostics-scorecard-fork-fork-at-replay-bench-decision-trace-ablation-bench-memory-exam-v2-diversity-report-feedback-report-associative-recompute-associative-compare-memory-arch-compare-memory-brief-compare-or-lab',
    );
  if (
    (values.id || values['draw-seed'] || values.share || values.amount) &&
    command !== 'intervene'
  )
    throw new Error('intervention-options-require-intervene');
  if (
    (values['compare-root'] !== undefined ||
      values.residents !== undefined ||
      values['out-md'] !== undefined ||
      values['out-json'] !== undefined) &&
    command !== 'milestone-brief'
  )
    throw new Error('milestone-brief-options-require-milestone-brief');
  await entry.run({ values, positionals: positionals.slice(1), root, roots });
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'resident-command-failed'}\n`);
  process.exitCode = 1;
});
