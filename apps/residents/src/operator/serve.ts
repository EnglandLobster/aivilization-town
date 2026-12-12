import { join } from 'node:path';
import { resolveResidentListener } from '../residentListener';
import { startResidentServer } from '../server';
import { integer, print, type OperatorCommand } from './command';
import { listenerOptions } from './listener';
import { openOperatorRuntime } from './runtime';

/** `serve` — the observer page and authenticated API for one town, until SIGINT/SIGTERM. */
export const serveCommand: OperatorCommand = {
  name: 'serve',
  help: [
    '  serve   --root DIR --port 4320 [--host HOST --advertise-host NAME --tls-key FILE --tls-cert FILE] (observer and authenticated API)',
  ],
  async run({ root, values }) {
    const options = listenerOptions(values);
    // Resolved before the town is opened: a bad listener configuration stops here.
    resolveResidentListener(options);
    const { runtime, credentials } = openOperatorRuntime(root);
    try {
      credentials.ensureObserver();
      const server = await startResidentServer(
        runtime,
        credentials,
        integer(values.port, 0, 65535),
        options,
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
