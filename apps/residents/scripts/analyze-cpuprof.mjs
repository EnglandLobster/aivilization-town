// Summarises a V8 .cpuprofile by self time per function and by hot-path bucket, and splits the
// sampled time by phase of a bench-scale run (engine, genesis/snapshot replay, the rest).
// Usage: node analyze-cpuprof.mjs <profile.cpuprofile>
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) throw new Error('usage: analyze-cpuprof.mjs <profile.cpuprofile>');
const profile = JSON.parse(readFileSync(file, 'utf8'));
const byId = new Map(profile.nodes.map((node) => [node.id, node]));
const self = new Map();
let total = 0;
for (let i = 0; i < profile.samples.length; i++) {
  const id = profile.samples[i];
  const delta = profile.timeDeltas[i] / 1000; // ms
  total += delta;
  const node = byId.get(id);
  const { functionName, url, lineNumber } = node.callFrame;
  const key = `${functionName || '(anonymous)'}\t${url.replace(/^file:\/\//, '').replace(/.*\/w2a-track-s2\//, '')}:${lineNumber + 1}`;
  const entry = self.get(key) ?? { ms: 0, hits: 0 };
  entry.ms += delta;
  entry.hits++;
  self.set(key, entry);
}
const buckets = new Map();
const bucketOf = (name, url) => {
  if (name === 'fsyncSync' || name === 'writeSync' || name === 'openSync' || name === 'closeSync')
    return 'fsync/write syscalls';
  if (
    name === 'stableJson' ||
    name === 'sealCommit' ||
    name === 'canonicalEntries' ||
    name === 'digest'
  )
    return 'canonical serialization + hash';
  if (name === 'parse' || name === 'JSON.parse') return 'JSON parse';
  if (name === 'cowRecord' || name === 'cowSet' || name.includes('copy')) return 'table copy';
  if (
    name === 'applyOpenSocietyCommit' ||
    name === 'applyOpenSocietyEffects' ||
    name === 'applyUnorderedSocietyEffects'
  )
    return 'apply (reducer entry)';
  if (url.includes('/packages/world/src/projection')) return 'world projection reducers';
  if (name === 'structuredClone') return 'structuredClone';
  if (
    name === '(garbage collector)' ||
    name === 'MinorGC' ||
    name === 'MajorGC' ||
    name === 'Scavenge'
  )
    return 'GC';
  if (name === '(idle)' || name === '(program)' || name === '(root)') return 'idle/program';
  return 'other';
};
for (const [key, entry] of self) {
  const [name, at] = key.split('\t');
  const bucket = bucketOf(name, at);
  buckets.set(bucket, (buckets.get(bucket) ?? 0) + entry.ms);
}
const pct = (ms) => `${((100 * ms) / total).toFixed(2)}%`;
console.log(`total sampled ${(total / 1000).toFixed(1)} s`);
// Phase of each sample, from its stack: `timed` wraps every engine step in bench-scale.mjs, and
// the journal constructor is where a reopen or a genesis replay applies the journal.
const parentOf = new Map();
for (const node of profile.nodes)
  for (const child of node.children ?? []) parentOf.set(child, node.id);
const phaseOf = (id) => {
  for (let at = id; at !== undefined; at = parentOf.get(at)) {
    const name = byId.get(at).callFrame.functionName;
    if (name === 'timed') return 'engine (bench `timed` steps)';
    if (name === 'OpenSocietyJournal') return 'journal open (snapshot / genesis replay)';
  }
  return 'other (founding, reports, idle, GC)';
};
const phases = new Map();
for (let i = 0; i < profile.samples.length; i++) {
  const phase = phaseOf(profile.samples[i]);
  phases.set(phase, (phases.get(phase) ?? 0) + profile.timeDeltas[i] / 1000);
}
console.log('\nPhases');
for (const [phase, ms] of [...phases].sort(([, a], [, b]) => b - a))
  console.log(`${pct(ms).padStart(8)}  ${(ms / 1000).toFixed(1).padStart(8)}s  ${phase}`);
console.log('\nBuckets');
for (const [bucket, ms] of [...buckets].sort(([, a], [, b]) => b - a))
  console.log(`${pct(ms).padStart(8)}  ${(ms / 1000).toFixed(1).padStart(8)}s  ${bucket}`);
console.log('\nTop self time');
for (const [key, entry] of [...self].sort(([, a], [, b]) => b.ms - a.ms).slice(0, 30)) {
  const [name, at] = key.split('\t');
  console.log(
    `${pct(entry.ms).padStart(8)}  ${(entry.ms / 1000).toFixed(1).padStart(8)}s  ${name}  ${at}`,
  );
}
