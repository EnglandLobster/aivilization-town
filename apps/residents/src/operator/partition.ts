import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { record } from '../server';
import type { OperatorValues } from './options';

/** The partition worker's own long-lived token, separate from a resident's and an admin's. */
export function partitionConnection(values: OperatorValues) {
  if (!values.source || !values['source-credentials']) throw Error('partition-source-required');
  const credentials = record(
    JSON.parse(readFileSync(resolve(values['source-credentials']), 'utf8')),
  );
  if (typeof credentials.partitionToken !== 'string' || !credentials.partitionToken)
    throw Error('invalid-partition-credentials');
  return { endpoint: values.source, token: credentials.partitionToken };
}

/** SIGINT/SIGTERM stop a partition worker cleanly; the same handlers for run and daemon. */
export function partitionStopHandlers() {
  const controller = new AbortController();
  const stop = () => controller.abort('partition-worker-stopped');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return {
    signal: controller.signal,
    release: () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    },
  };
}

/** A provider failure ends the worker's exit code as a failure, for an operator script. */
export function partitionExitCode(status: string): void {
  if (status === 'provider-error' || status === 'provider-outage' || status === 'provider-rejected')
    process.exitCode = 1;
}
