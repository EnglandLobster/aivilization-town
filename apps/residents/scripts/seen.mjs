// Where the offline checks leave what their towns did, for verify-orphans.mjs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SEEN_DIR = join(fileURLToPath(new URL('../../..', import.meta.url)), '.local/seen');
export function leaveSeen(name, json) {
  mkdirSync(SEEN_DIR, { recursive: true });
  writeFileSync(join(SEEN_DIR, `${name}.json`), json);
}
