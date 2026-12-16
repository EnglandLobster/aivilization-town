#!/usr/bin/env node
// Deterministic three-town generation-2 acceptance (no model, no network).
//
//   pnpm --filter @aivilization/residents verify:multi-town [--keep DIR]
//
// Founds `civilization-2024-g2-v2` (岭口 / 河湾 / 城关, 100 people each), drives seven simulated
// days through the generation-2 menus (look/do/go/habit only; never town/org), and checks:
// money/goods conservation CV1–CV5, per-town replay from genesis, `civ verify`, the read-only
// observatory, one enterprise neighbour trade, one migration + return, one neighbour gazette,
// and in every town a homestead grant → permit → construction → move-in and one filed/ruled case.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { runMultiTownAcceptance } from '../dist/index.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const cli = join(here, '..', 'dist', 'cli.js');
const argv = process.argv.slice(2);
const keepIndex = argv.indexOf('--keep');
const keepDir = keepIndex >= 0 ? argv[keepIndex + 1] : undefined;

const step = (name) => process.stdout.write(`verify:multi-town: ${name}\n`);
const run = (...args) => {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};
const json = (...args) => {
  const result = run(...args);
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`);
  return JSON.parse(result.stdout);
};

const root = keepDir ?? mkdtempSync(join(tmpdir(), 'verify-multitown-g2-'));
if (keepDir !== undefined) rmSync(root, { recursive: true, force: true });

try {
  step('civ init --preset civilization-2024-g2-v2 (3 × 100 people)');
  const founded = json(
    'civ',
    'init',
    '--root',
    root,
    '--preset',
    'civilization-2024-g2-v2',
    '--seed',
    'civ-g2-default',
  );
  assert.deepEqual(Object.keys(founded.towns), ['chengguan', 'hewan', 'lingkou']);
  assert.equal(founded.civilization.definitionId, 'civilization-2024-g2-v2');
  for (const town of Object.values(founded.towns)) assert.equal(town.residents, 100);
  assert.deepEqual(founded.civilization.enabledKeys, [
    'body-input-v2',
    'civilization-federation-v1',
    'inter-town-migration-v1',
    'inter-town-trade-v2',
    'scale-engine-v3',
    'town-gazette-v1',
  ]);

  step('seven simulated days: scripted residents through generation-2 menus');
  const result = await runMultiTownAcceptance({ root });
  const failedSteps = result.steps.filter((record) => !record.ok);
  assert.equal(
    failedSteps.length,
    0,
    `failed menu steps: ${failedSteps.map((entry) => `${entry.townId}/${entry.actorId}/${entry.step}: ${entry.detail}`).join(' | ')}`,
  );
  assert.equal(result.epochs, 7 * 24);
  for (const town of result.towns) {
    assert.ok(town.population > 0, `${town.townId}: population`);
    assert.ok(town.population <= 100, `${town.townId}: population above the opening`);
    assert.equal(town.m0FinalCents > 0, true, `${town.townId}: money supply`);
  }
  assert.equal(result.tradeSummary.completed, true, 'neighbour trade completed on both sides');
  assert.ok(result.tradeSummary.quantity > 0, 'trade quantity');
  assert.ok(result.tradeSummary.goodsCents > 0, 'trade goods value');
  assert.ok(result.tradeSummary.freightCents > 0, 'trade freight');
  assert.ok(result.tradeSummary.buyerEnterpriseId.length > 0, 'enterprise buyer');
  assert.ok(result.tradeSummary.sellerEnterpriseId.length > 0, 'enterprise seller');
  assert.ok(result.migration.actorId.length > 0, 'migration actor chosen');
  assert.equal(result.migration.departed, true, 'migrant departed');
  assert.equal(result.migration.arrived, true, 'migrant sojourned and came back through the menu');
  assert.equal(result.migration.returned, true, 'migrant is home again');
  assert.ok(typeof result.gazette.day === 'number', 'neighbour gazette day');
  assert.notEqual(result.gazette.values, null, 'neighbour gazette values');
  assert.equal(result.observatoryReadOnly, true, 'observatory left every file unchanged');
  for (const town of result.governance) {
    assert.equal(town.officeSeatsResidentHeld, true, `${town.townId}: resident-held offices`);
    assert.equal(town.landGranted, true, `${town.townId}: homestead granted`);
    assert.equal(town.permitGranted, true, `${town.townId}: development permit granted`);
    assert.equal(town.constructionCompleted, true, `${town.townId}: construction completed`);
    assert.ok(town.builtLocationId.length > 0, `${town.townId}: built home location`);
    assert.equal(town.movedIn, true, `${town.townId}: moved into the new home`);
    assert.equal(town.caseFiled, true, `${town.townId}: court case filed`);
    assert.equal(town.caseRuled, true, `${town.townId}: court case ruled`);
    assert.equal(town.caseStatus, 'ruled', `${town.townId}: court case status`);
  }

  step('civ verify: CV1–CV5 and the civilization ledger');
  const verified = json('civ', 'verify', '--root', root);
  assert.equal(verified.ok, true, JSON.stringify(verified.failures));
  assert.deepEqual(verified.failures, []);
  assert.deepEqual(verified.townsChecked, ['chengguan', 'hewan', 'lingkou']);

  step('each member town replays from genesis alone');
  for (const townId of ['chengguan', 'hewan', 'lingkou']) {
    const report = json('verify-journal', '--root', join(root, 'towns', townId));
    assert.ok(report.commits > 0, `${townId}: commits`);
    for (const snapshot of report.snapshots) assert.equal(snapshot.status, 'equal', townId);
  }

  step('civ observe is read-only and reports no untranslated/unattributed facts');
  const metadataDigest = (dir) => {
    const entries = [];
    const walk = (current) => {
      for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : 1,
      )) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) {
          const stat = statSync(full);
          entries.push(`${full.slice(dir.length)}:${stat.size}:${stat.mtimeMs}`);
        }
      }
    };
    walk(dir);
    return createHash('sha256').update(entries.join('\n')).digest('hex');
  };
  const beforeObserve = metadataDigest(root);
  const observed = json('civ', 'observe', '--root', root);
  const afterObserve = metadataDigest(root);
  assert.equal(beforeObserve, afterObserve, 'civ observe wrote to the directory');
  for (const town of observed.towns) {
    assert.equal(town.untranslated, 0, `${town.townId}: untranslated facts`);
    assert.equal(town.unattributed, 0, `${town.townId}: unattributed facts`);
  }
  assert.equal(observed.lamps.CV4, 'ok');
  assert.equal(observed.lamps.CV5, 'ok');

  const summary = {
    root,
    epochs: result.epochs,
    towns: result.towns.map((town) => ({
      townId: town.townId,
      population: town.population,
      deaths: town.deaths,
      deathCauses: town.deathCauses,
      output: town.output,
      m0InitialCents: town.m0InitialCents,
      m0FinalCents: town.m0FinalCents,
      tradeContracts: town.trade.completedContracts,
    })),
    trade: result.tradeSummary,
    migration: result.migration,
    gazette: { townId: result.gazette.townId, day: result.gazette.day },
    governance: result.governance,
    verify: { ok: verified.ok, records: verified.records },
    observatory: {
      lamps: observed.lamps,
      towns: observed.towns.map((t) => ({
        townId: t.townId,
        untranslated: t.untranslated,
        unattributed: t.unattributed,
      })),
    },
  };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (keepDir === undefined) rmSync(root, { recursive: true, force: true });
} catch (error) {
  if (keepDir === undefined) rmSync(root, { recursive: true, force: true });
  throw error;
}
