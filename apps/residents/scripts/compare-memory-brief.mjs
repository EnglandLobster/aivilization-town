#!/usr/bin/env node
// Independent audit of `memory-brief-compare` output (memory architecture phase 2, lane A).
//
// Usage:
//   node apps/residents/scripts/compare-memory-brief.mjs --archive SNAPSHOT --wakes WAKES.jsonl
//     [--name lr38-14d] [--out SUMMARY.json] [--samples-out SAMPLES.json] [--samples 10]
//
// Replays the archive's raw committed records with the independent enumerator (no production
// query code), and audits, for every wake in WAKES.jsonl, both the archived request's brief and
// the new four-column brief: full / explicit overflow / silent omission of every necessary item,
// private-message leaks (a private message's words in a third resident's brief), repeated lines,
// life nodes present in the graph but missing from the brief, and the message limits. It also
// picks a stratified sample of wakes for the side-by-side report. Never writes the archive.

import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  buildInitialStateFromManifest,
  listJournalFiles,
  scanJournal,
} from '../test-fixtures/memory-arch/archiveAudit.mjs';
import {
  applyCommittedRecord,
  createReplayState,
  enumerateWake,
} from '../test-fixtures/memory-arch/enumerator.mjs';
import { auditSerializedRequest } from '../test-fixtures/memory-arch/requestAuditor.mjs';

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const archive = argValue('--archive');
const wakesPath = argValue('--wakes');
const name = argValue('--name') ?? archive?.split('/').filter(Boolean).at(-1);
const outPath = argValue('--out');
const samplesOut = argValue('--samples-out');
const samplesPerArchive = Number(argValue('--samples') ?? 10);
if (!archive || !wakesPath) {
  process.stderr.write('usage: compare-memory-brief.mjs --archive SNAPSHOT --wakes WAKES.jsonl\n');
  process.exit(2);
}

const FINGERPRINT = 12;
const key = (actorId, turnId) => `${actorId}\u0000${turnId}`;

async function loadWakes(path) {
  const wakes = new Map();
  const reader = createInterface({ input: createReadStream(path, { encoding: 'utf8' }) });
  for await (const line of reader) {
    if (!line.trim()) continue;
    const record = JSON.parse(line);
    wakes.set(key(record.actorId, record.turnId), record);
  }
  return wakes;
}

const emptyTally = () => ({ total: 0, full: 0, explicitOverflow: 0, silentOmission: 0 });
const addTally = (tally, summary) => {
  tally.total += summary.total;
  tally.full += summary.full;
  tally.explicitOverflow += summary.explicitOverflow;
  tally.silentOmission += summary.silentOmission;
};

/** A private message's opening words seen in a brief of someone neither sender nor recipient. */
function leaksIn(brief, actorId, fingerprints) {
  const hits = [];
  for (let index = 0; index + FINGERPRINT <= brief.length; index++) {
    const owners = fingerprints.get(brief.slice(index, index + FINGERPRINT));
    if (owners === undefined) continue;
    if (owners.some((pair) => pair.includes(actorId))) continue;
    hits.push(brief.slice(index, index + FINGERPRINT));
    index += FINGERPRINT;
  }
  return hits;
}

function repeatedLines(brief) {
  const seen = new Map();
  for (const line of brief.split('\n')) {
    const text = line.trim();
    if (text.length < 8 || /^【[^】]+】$/u.test(text)) continue;
    seen.set(text, (seen.get(text) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, count]) => count > 1).map(([text]) => text);
}

const hashOf = (text) => createHash('sha256').update(text).digest('hex');

async function main() {
  const wakes = await loadWakes(wakesPath);
  const manifest = JSON.parse(readFileSync(join(archive, 'manifest.json'), 'utf8'));
  const { names, initialState } = buildInitialStateFromManifest(manifest);
  const state = createReplayState({ names, initialState });
  state.enterpriseNames = new Map(Object.entries(initialState.enterpriseNames ?? {}));
  const fingerprints = new Map();
  const lastWakeAt = new Map();
  const totals = { old: emptyTally(), new: emptyTally() };
  const silent = { old: {}, new: {} };
  const silentExamples = { old: [], new: [] };
  const leaks = { old: 0, new: 0, examples: [] };
  const limits = { overLimit: 0, optionalOver450: 0, maxTokens: 0, tokens: [] };
  const lifeNodes = { wakesWithNodes: 0, newMissing: 0, newBudgetCut: 0, oldMissing: 0 };
  let repeatedNew = 0;
  let repeatedOld = 0;
  const audited = [];
  const files = listJournalFiles(archive);
  await scanJournal(files, (record) => {
    if (record.capability === 'turn.started' && Array.isArray(record.residents)) {
      const resident = record.residents[0];
      if (resident === undefined) return;
      const actorId = resident.actorId ?? record.actorId;
      const turnId = record.requestId ?? resident.activeTurnId;
      const at = typeof record.at === 'number' ? record.at : state.lastAt;
      const wake = wakes.get(key(actorId, turnId));
      if (wake === undefined) {
        lastWakeAt.set(actorId, at);
        return;
      }
      const wakeInput = {
        turnId,
        requestId: turnId,
        actorId,
        at,
        sequence: record.sequence,
        wakeReason: resident.wakeReason ?? '',
        unreadMessageIds: resident.unreadMessageIds ?? [],
      };
      const enumerated = enumerateWake(state, wakeInput, {
        previousWakeAt: lastWakeAt.get(actorId),
      });
      const result = {};
      for (const side of ['old', 'new']) {
        const brief = side === 'old' ? wake.oldBrief : wake.newBrief;
        const report = auditSerializedRequest({ items: enumerated.items, brief, wake: wakeInput });
        addTally(totals[side], report.summary);
        for (const item of report.items)
          if (item.status === 'silent-omission') {
            silent[side][item.kind] = (silent[side][item.kind] ?? 0) + 1;
            if (silentExamples[side].length < 12)
              silentExamples[side].push({
                turnId,
                actorId,
                kind: item.kind,
                reason: item.reason,
                text: String(item.text).slice(0, 160),
              });
          }
        const leaked = leaksIn(brief, actorId, fingerprints);
        leaks[side] += leaked.length;
        if (leaked.length > 0 && leaks.examples.length < 12)
          leaks.examples.push({ side, turnId, actorId, leaked: leaked.slice(0, 3) });
        if (repeatedLines(brief).length > 0) side === 'old' ? repeatedOld++ : repeatedNew++;
        result[side] = report;
      }
      const layout = wake.layout;
      if (layout.tokens > layout.limitTokens) limits.overLimit++;
      if (layout.optionalTokens > 450) limits.optionalOver450++;
      limits.maxTokens = Math.max(limits.maxTokens, layout.tokens);
      limits.tokens.push(layout.tokens);
      if ((wake.graph?.lifeNodes ?? 0) > 0) {
        lifeNodes.wakesWithNodes++;
        // Missing without a recorded budget cut = filtered away (what the old heading list did).
        if (
          !wake.newBrief.includes('人生节点：') &&
          !(layout.cut ?? []).some((entry) => String(entry.text).startsWith('人生节点'))
        )
          lifeNodes.newMissing++;
        if (!wake.newBrief.includes('人生节点：')) lifeNodes.newBudgetCut++;
        if (!wake.oldBrief.includes('【人生脉络】')) lifeNodes.oldMissing++;
      }
      audited.push({
        turnId,
        actorId,
        mode: wake.mode,
        identity: wake.identity,
        day: wake.day,
        necessary: wake.necessary.length,
        overflow: layout.necessaryOverflow,
        old: result.old.summary,
        new: result.new.summary,
        oldChars: wake.oldBrief.length,
        newTokens: layout.tokens,
        hash: hashOf(`${name}|${turnId}`),
      });
      lastWakeAt.set(actorId, at);
      return;
    }
    for (const event of record.events ?? [])
      if (
        event?.type === 'MessageSent' &&
        event.message?.recipientId &&
        typeof event.message.content === 'string'
      ) {
        const content = event.message.content.replace(/\s+/gu, ' ');
        if (content.length < FINGERPRINT) continue;
        const print = content.slice(0, FINGERPRINT);
        const owners = fingerprints.get(print) ?? [];
        owners.push([event.message.senderId, event.message.recipientId]);
        fingerprints.set(print, owners);
      }
    applyCommittedRecord(state, record);
  });

  const sorted = [...limits.tokens].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  const summary = {
    archive: name,
    audited: audited.length,
    byMode: audited.reduce(
      (acc, entry) => ({ ...acc, [entry.mode]: (acc[entry.mode] ?? 0) + 1 }),
      {},
    ),
    necessary: totals,
    silentByKind: silent,
    silentExamples,
    leaks,
    repeatedLineWakes: { old: repeatedOld, new: repeatedNew },
    lifeNodes,
    newTokens: { p50: pct(0.5), p90: pct(0.9), p99: pct(0.99), max: limits.maxTokens },
    overLimit: limits.overLimit,
    optionalOver450: limits.optionalOver450,
  };

  if (samplesOut) {
    // Stratified: mode × identity, then the wakes with the most necessary items or an overflow.
    const strata = new Map();
    for (const entry of audited) {
      const stratum = `${entry.mode}|${entry.identity}`;
      const list = strata.get(stratum) ?? [];
      list.push(entry);
      strata.set(stratum, list);
    }
    for (const list of strata.values()) list.sort((a, b) => a.hash.localeCompare(b.hash));
    const picked = new Map();
    const take = (entry) => {
      if (entry !== undefined && picked.size < samplesPerArchive) picked.set(entry.turnId, entry);
    };
    take([...audited].sort((a, b) => b.necessary - a.necessary)[0]);
    take(audited.find((entry) => entry.overflow > 0));
    const order = [...strata.keys()].sort();
    for (let round = 0; picked.size < samplesPerArchive && round < 50; round++)
      for (const stratum of order) {
        const entry = strata.get(stratum)[round];
        if (entry !== undefined && !picked.has(entry.turnId)) take(entry);
      }
    const samples = [...picked.values()].map((entry) => {
      const wake = wakes.get(key(entry.actorId, entry.turnId));
      return {
        archive: name,
        ...entry,
        wakeReason: wake.wakeReason,
        oldBrief: wake.oldBrief,
        newBrief: wake.newBrief,
        layout: wake.layout,
        graph: wake.graph,
        necessaryItems: wake.necessary,
      };
    });
    writeFileSync(samplesOut, `${JSON.stringify(samples, null, 2)}\n`, { mode: 0o600 });
  }
  const text = `${JSON.stringify(summary, null, 2)}\n`;
  if (outPath) writeFileSync(outPath, text, { mode: 0o600 });
  process.stdout.write(text);
}

await main();
