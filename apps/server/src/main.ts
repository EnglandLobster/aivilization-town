import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { startObserverServer } from '@aivilization/residents';
import { createTownWebAssets } from '@aivilization/web';

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    models: { type: 'string' },
    'token-file': { type: 'string' },
    port: { type: 'string', default: '4321' },
    'keyframe-interval': { type: 'string', default: '50' },
  },
});
if (values.root === undefined)
  throw new Error('--root DIR is needed: the directory of the towns (civilization.json, towns/)');
const whole = (text: string, most: number): number => {
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0 || value > most)
    throw new Error(`not a whole number up to ${most}: ${text}`);
  return value;
};
/** A viewer that keeps its address across restarts has its token in a file; the file is only read. */
const kept = (file: string): string => {
  const text = readFileSync(resolve(file), 'utf8').trim();
  if (!/^[\w-]{32,}$/u.test(text))
    throw new Error('--token-file must hold one token of at least 32 letters, digits, - or _');
  return text;
};
const file = values['token-file'];
// Otherwise it is kept in memory and said once: whoever only watches leaves the towns' directory as it was.
const token = file === undefined ? randomBytes(32).toString('hex') : kept(file);
const { url } = await startObserverServer({
  root: resolve(values.root),
  port: whole(values.port, 65_535),
  keyframeEveryCommits: Math.max(1, whole(values['keyframe-interval'], 1_000_000)),
  token,
  assets: createTownWebAssets(),
  ...(values.models === undefined ? {} : { models: resolve(values.models) }),
});
console.log(
  JSON.stringify({ readOnly: true, ui: `${url}/ui/`, ...(file === undefined ? { token } : {}) }),
);
