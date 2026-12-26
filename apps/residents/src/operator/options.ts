import type { parseArgs } from 'node:util';

/** Every flag of the CLI. */
export const OPERATOR_OPTIONS = {
  root: { type: 'string', default: '.local/open-residents' },
  // init, civ init
  count: { type: 'string' },
  seed: { type: 'string' },
  preset: { type: 'string' },
  'town-count': { type: 'string' },
  // run, civ run
  turns: { type: 'string', default: '4' },
  'until-ms': { type: 'string' },
  hours: { type: 'string' },
  concurrency: { type: 'string', default: '1' },
  timeout: { type: 'string', default: '180000' },
  model: { type: 'string' },
  endpoint: { type: 'string' },
  brain: { type: 'string' },
  'population-limit': { type: 'string' },
  // tap
  to: { type: 'string' },
  // road
  points: { type: 'string' },
  zone: { type: 'string' },
  width: { type: 'string' },
  name: { type: 'string' },
  // story
  out: { type: 'string' },
  help: { type: 'boolean' },
} as const;

/** The parsed values type `parseArgs` infers from `OPERATOR_OPTIONS`; commands share it. */
export type OperatorValues = ReturnType<
  typeof parseArgs<{ options: typeof OPERATOR_OPTIONS; allowPositionals: true }>
>['values'];
