import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createTownWebAssets } from '@aivilization/web';
import {
  startObserverServer,
  observerProviders,
  type ObserverAsset,
} from '@aivilization/residents';

export const SOCIETY_OBSERVE_CLI_HELP = `society-observe --root DIR [--port 4321] [--host 127.0.0.1] [--keyframe-interval N]
Serves the read-only society observer: GET /observer/v1/* and the /ui/society front-end entry.
It opens the town only for reading (manifest + complete journal records): no writer lock, no
snapshot, no recovery, no file written. It prints one one-time observer token at startup; the
admin and resident tokens in credentials.json are not accepted, and the observer token is not
accepted by /admin/*, /invoke or /partition/*.
The default listener is 127.0.0.1; an explicit non-loopback --host needs TLS, which this command
does not configure. This is a single-host read-only adapter, not a multi-host deployment.`;

export function resolveSocietyObserveCli(argv: readonly string[]) {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      root: { type: 'string' },
      port: { type: 'string', default: '4321' },
      host: { type: 'string' },
      'keyframe-interval': { type: 'string', default: '50' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return { help: true as const };
  if (!values.root?.trim()) throw Error('society-observe-root-required');
  const integer = (value: string, minimum: number, maximum: number, name: string) => {
    if (!/^\d+$/.test(value)) throw Error(`invalid-society-observe-${name}`);
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum)
      throw Error(`invalid-society-observe-${name}`);
    return parsed;
  };
  return {
    help: false as const,
    options: {
      root: resolve(values.root),
      port: integer(values.port, 0, 65535, 'port'),
      ...(values.host === undefined ? {} : { host: values.host }),
      keyframeEveryCommits: integer(values['keyframe-interval'], 1, 1_000_000, 'keyframe-interval'),
    },
  };
}

/**
 * The observer token is generated in memory and printed once. `society-observe` never writes it to
 * the town directory: an offline observer must leave every byte of `journal-snapshots/`,
 * `credentials.json` and the journal exactly as found.
 */
export function createObserverToken(): string {
  return randomBytes(32).toString('hex');
}

/** The built front-end, when one exists. A missing build is a missing page, not a failed read. */
export function observerAssets(): readonly ObserverAsset[] {
  try {
    return createTownWebAssets();
  } catch {
    return [];
  }
}

export async function runSocietyObserveCli(argv: readonly string[]) {
  const config = resolveSocietyObserveCli(argv);
  if (config.help) {
    console.log(SOCIETY_OBSERVE_CLI_HELP);
    return;
  }
  const token = createObserverToken();
  const providers = await observerProviders(config.options.root);
  const server = await startObserverServer({
    ...config.options,
    ...providers,
    token,
    assets: observerAssets(),
  });
  server.observer.refresh();
  const status = server.observer.status;
  console.log(
    JSON.stringify({
      event: 'society-observe-started',
      readOnly: true,
      root: config.options.root,
      url: server.url,
      observerApi: `${server.url}/observer/v1/`,
      ui: `${server.url}/ui/society`,
      token,
      commits: status.commits,
      simulationTime: status.simulationTime,
    }),
  );
  await new Promise<void>((resolve) => {
    const stop = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  await server.close();
}
