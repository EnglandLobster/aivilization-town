import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A digest of a town's journal records without their hash chain. The chain starts from the
 * manifest digest, and the manifest names the capability catalog and Skill versions, so the raw
 * bytes change with every version bump while the records do not.
 */
export function journalRecordsDigest(root: string): string {
  const lines = readFileSync(join(root, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean);
  return createHash('sha256')
    .update(
      lines
        .map((line) => {
          const { hash, previousHash, ...record } = JSON.parse(line) as Record<string, unknown>;
          void hash;
          void previousHash;
          return JSON.stringify(record);
        })
        .join('\n'),
    )
    .digest('hex');
}
