import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { syncSocietyReplica } from '../replica';
import { record } from '../server';
import { integer, print, type OperatorCommand } from './command';

/** `replicate` — creates or resumes a read replica (trusted operator only). */
export const replicateCommand: OperatorCommand = {
  name: 'replicate',
  help: [
    '  replicate --root REPLICA_DIR --source URL --source-credentials FILE [--pages 16] (trusted operator only)',
  ],
  async run({ root, values }) {
    if (!values.source || !values['source-credentials']) throw Error('replication-source-required');
    const credentials = record(
      JSON.parse(readFileSync(resolve(values['source-credentials']), 'utf8')),
    );
    if (typeof credentials.admin !== 'string' || !credentials.admin)
      throw Error('invalid-source-credentials');
    print(
      await syncSocietyReplica({
        root,
        endpoint: values.source,
        token: credentials.admin,
        maxPages: integer(values.pages, 1, 1024),
      }),
    );
  },
};
