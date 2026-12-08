import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { resolveResidentListener } from '../residentListener';
import type { ResidentPartitionConfiguration } from '../partitionExecution';
import { startResidentServer } from '../server';
import { observerProviders } from '../observer/providers';
import { integer, print, type OperatorCommand } from './command';
import { listenerOptions } from './listener';
import { openOperatorRuntime } from './runtime';

/** `serve` — the observer page and authenticated API for one town, until SIGINT/SIGTERM. */
export const serveCommand: OperatorCommand = {
  name: 'serve',
  help: [
    '  serve   --root DIR --port 4320 [--partition-config FILE] [--host HOST --advertise-host NAME --tls-key FILE --tls-cert FILE] (observer and authenticated API)',
  ],
  async run({ root, values }) {
    const options = listenerOptions(values);
    // Resolved before the town is opened: a bad listener configuration stops here.
    resolveResidentListener(options);
    const { runtime, credentials } = openOperatorRuntime(root);
    try {
      credentials.ensureObserver();
      const providers = await observerProviders(root);
      const server = await startResidentServer(
        runtime,
        credentials,
        integer(values.port, 0, 65535),
        {
          ...options,
          observerProviders: providers,
          ...(values['partition-config']
            ? {
                partitions: JSON.parse(
                  readFileSync(resolve(values['partition-config']), 'utf8'),
                ) as ResidentPartitionConfiguration,
              }
            : {}),
        },
      );
      print({
        observer: server.url,
        observerApi: `${server.url}/observer/v1/`,
        credentialsFile: join(root, 'credentials.json'),
      });
      await new Promise<void>((done) => {
        process.once('SIGINT', done);
        process.once('SIGTERM', done);
      });
      await server.close();
    } finally {
      runtime.close();
    }
  },
};
