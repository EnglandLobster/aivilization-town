import { runResidentPartitionWorker } from '../partitionWorker';
import { resolveResidentDriver } from '../residentDriver';
import { integer, print, type OperatorCommand } from './command';
import { partitionConnection, partitionExitCode, partitionStopHandlers } from './partition';

/** `partition-daemon` — keeps claiming this partition's opportunities until stopped. */
export const partitionDaemonCommand: OperatorCommand = {
  name: 'partition-daemon',
  help: [
    '  partition-daemon --root COMPUTE_DIR --source URL --source-credentials FILE [--max-opportunities N] [--poll-ms 1000] [--driver ...]',
    '          a provider failure before any call is handed back and claimed again after a wait (--outage-backoff-ms 60000,',
    '          doubling up to 15 minutes); gives up after --max-outage-minutes 180',
  ],
  async run({ root, values }) {
    const driver = resolveResidentDriver({
      driver: values.driver,
      model: values.model,
      endpoint: values.endpoint,
      opencode: values.opencode,
      townReference: values['town-reference'],
    });
    const connection = partitionConnection(values);
    const stop = partitionStopHandlers();
    try {
      const result = await runResidentPartitionWorker({
        connection,
        directory: root,
        driver,
        signal: stop.signal,
        timeoutMs: integer(values.timeout, 1000, 600000),
        pollMs: integer(values['poll-ms'], 100, 60000),
        providerOutage: {
          backoffBaseMs: integer(values['outage-backoff-ms'], 1, 900_000),
          maxOutageMs: integer(values['max-outage-minutes'], 0, 10_080) * 60_000,
        },
        ...(values['max-opportunities']
          ? { maxOpportunities: integer(values['max-opportunities'], 1, 1000000) }
          : {}),
        onProgress: print,
      });
      print(result);
      partitionExitCode(result.status);
    } finally {
      stop.release();
    }
  },
};
