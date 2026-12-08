import { randomUUID } from 'node:crypto';
import { runResidentPartitionOpportunity } from '../partitionRunner';
import { resolveResidentDriver } from '../residentDriver';
import { integer, print, type OperatorCommand } from './command';
import { partitionConnection, partitionExitCode, partitionStopHandlers } from './partition';

/** `partition-run` — claims and runs exactly one assigned opportunity on this compute host. */
export const partitionRunCommand: OperatorCommand = {
  name: 'partition-run',
  help: [
    '  partition-run --root COMPUTE_DIR --source URL --source-credentials FILE [--claim-id ID] [--driver ...] (one assigned opportunity)',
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
      const result = await runResidentPartitionOpportunity({
        connection,
        directory: root,
        driver,
        signal: stop.signal,
        timeoutMs: integer(values.timeout, 1000, 600000),
        claimId: values['claim-id'] ?? randomUUID(),
      });
      print(result);
      partitionExitCode(result.status);
    } finally {
      stop.release();
    }
  },
};
