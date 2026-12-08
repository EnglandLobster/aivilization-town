import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { createTownWebAssets } from '@aivilization/web';
import {
  describeResidentDriver,
  MAX_RESIDENT_CONCURRENCY,
  observerProviders,
  resolveResidentDriver,
  startResidentSocietyDaemon,
} from '@aivilization/residents';

export const RESIDENT_SOCIETY_CLI_HELP = `resident-society --root DIR [--port 4320] [--driver agent|opencode] [--model MODEL] [--endpoint URL] [--timeout 180000] [--max-opportunities N]
  [--concurrency N (default 1: wakes running at once; on the wake grid the next due resident starts when one finishes)]
  [--outage-backoff-ms 60000] [--max-outage-minutes 180] [--stop-on-provider-error]
Runs autonomous residents through the original identity-bound town CLI and complete society journal.
--driver agent (default) is the native resident agent: it needs --model or AIVILIZATION_LLM_MODEL, --endpoint or
AIVILIZATION_LLM_ENDPOINT, and AIVILIZATION_LLM_API_KEY. --driver opencode runs OpenCode residents (default model opencode-go/deepseek-v4.1-flash).
DIR must already contain an explicitly initialized open society manifest; canonical data is never implicitly migrated.
No task/story is injected. A provider failure before the resident made any call hands the opportunity back; while every
running wake fails, the daemon waits (--outage-backoff-ms, doubling up to 15 minutes) and retries, and it stops after
--max-outage-minutes. --stop-on-provider-error stops at the first provider failure for inspection instead.
SIGINT/SIGTERM stops the provider before releasing the writer.
The same listener also serves the read-only observer API at /observer/v1/ (its own token is the
observer field of credentials.json; admin, resident and observer tokens are mutually refused).
The existing canonical planner remains the default without the resident-society subcommand.
This is single-writer daemon integration, not multi-host partition support.
`;
export function resolveResidentSocietyCli(argv: readonly string[]) {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      root: { type: 'string' },
      port: { type: 'string', default: '4320' },
      driver: { type: 'string', default: 'agent' },
      model: { type: 'string' },
      endpoint: { type: 'string' },
      timeout: { type: 'string', default: '180000' },
      'max-opportunities': { type: 'string' },
      concurrency: { type: 'string', default: '1' },
      'outage-backoff-ms': { type: 'string', default: '60000' },
      'max-outage-minutes': { type: 'string', default: '180' },
      'stop-on-provider-error': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (positionals.length) throw Error('unexpected-resident-society-argument');
  if (values.help) return { help: true as const };
  if (!values.root?.trim()) throw Error('resident-society-root-required');
  const integer = (s: string, min: number, max: number) => {
    if (!/^\d+$/.test(s)) throw Error('invalid-resident-society-integer');
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n < min || n > max)
      throw Error('invalid-resident-society-integer');
    return n;
  };
  return {
    help: false as const,
    options: {
      root: resolve(values.root),
      driver: values.driver,
      ...(values.model === undefined ? {} : { model: values.model }),
      ...(values.endpoint === undefined ? {} : { endpoint: values.endpoint }),
      port: integer(values.port, 0, 65535),
      timeoutMs: integer(values.timeout, 1000, 600000),
      concurrency: integer(values.concurrency, 1, MAX_RESIDENT_CONCURRENCY),
      providerOutage: {
        backoffBaseMs: integer(values['outage-backoff-ms'], 1, 900000),
        maxOutageMs: integer(values['max-outage-minutes'], 0, 10080) * 60000,
      },
      ...(values['stop-on-provider-error'] ? { stopOnProviderError: true } : {}),
      ...(values['max-opportunities'] === undefined
        ? {}
        : { maxOpportunities: integer(values['max-opportunities'], 1, 1000000) }),
    },
  };
}
export async function runResidentSocietyCli(argv: readonly string[]) {
  const config = resolveResidentSocietyCli(argv);
  if (config.help) {
    console.log(RESIDENT_SOCIETY_CLI_HELP);
    return;
  }
  const { driver: kind, model, endpoint, ...options } = config.options;
  // Resolved before the town opens: a missing endpoint or key stops here, not mid-opportunity.
  const driver = resolveResidentDriver({ driver: kind, model, endpoint });
  console.log(
    JSON.stringify({ event: 'resident-society-driver', ...describeResidentDriver(driver) }),
  );
  const application = await startResidentSocietyDaemon({
    ...options,
    observerProviders: await observerProviders(options.root),
    webAssets: createTownWebAssets(),
    driver,
    onProgress: (event) => console.log(JSON.stringify({ event: 'resident-opportunity', ...event })),
    onOutage: ({ kind, ...event }) => console.log(JSON.stringify({ event: kind, ...event })),
  });
  const stop = () => {
    void application.stop().catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    console.log(
      JSON.stringify({
        event: 'resident-society-started',
        version: application.version,
        url: application.url,
        observer: `${application.url}/observer/v1/`,
        observerTokenSource: `${config.options.root}/credentials.json#observer`,
        root: config.options.root,
      }),
    );
    const outcome = await application.done;
    console.log(JSON.stringify({ event: 'resident-society-finished', ...outcome }));
    if (
      outcome.status === 'provider-error' ||
      outcome.status === 'provider-outage' ||
      outcome.status === 'provider-rejected'
    )
      process.exitCode = 1;
  } finally {
    try {
      await application.stop();
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  }
}
