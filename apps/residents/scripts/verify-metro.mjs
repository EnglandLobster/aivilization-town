// W4 `verify:metro` (RFC W4 §11, block Ⅲ delivers the script; W4.F runs it on the full metro).
//
// Founds the published `metro-v4` at N (default 500; 1000 locally) on `--life` (all twelve W4
// keys: banks, taxes, services, branches, district offices, brain tiers, scale-engine-v2), runs the
// scale bench's scripted residents for D simulated days (default 1), and asserts:
//   - money conservation every day (BC1: circulating accounts, commercial bank vaults included,
//     equal the money supply);
//   - observation-facts-v6: no unclassified boundary flow, nothing unattributed, and no W4 event
//     type untranslated (W3/W4 types a block has not wired yet are reported, not hidden);
//   - genesis replay without snapshots reaches the live state digest (zero drift);
//   - the brain-ledger-v2 operator ledger recomputes from the journal with 0 disagreements (AC6).
// Script evidence: no model, no network. BC2–BC5 are pinned by the banking beats and the W4.F
// cross-block script (scripted residents here never call a bank).
//
//   node scripts/verify-metro.mjs [--count 500|1000] [--days 1] [--keep DIR]
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  auditBrainLedger,
  createEconomicCompositionPayload,
  createTownManifest,
  digest,
  forEachCommittedRecord,
  OpenSocietyRuntime,
  planResidentRound,
  postRoundAdvanceMs,
  townV2LifeFeatures,
  verifyOpenSocietyJournal,
} from '@aivilization/worker';
import { observationFactsV6OfCommits } from '@aivilization/worker/observation';

const { values } = parseArgs({
  options: {
    count: { type: 'string', default: '500' },
    days: { type: 'string', default: '1' },
    keep: { type: 'string' },
  },
});
const count = Number(values.count);
const days = Number(values.days);
const DAY = 86_400_000;
const HOUR = 3_600_000;

const created = createTownManifest({
  profile: 'metro-v4',
  count,
  initialization: 'settled',
  ...townV2LifeFeatures(1),
  publicRegistries: true,
  marketStreet: true,
  journalGroupCommit: true,
});
// W4.F: the published metro founds every W4 key itself (banks, metro, brain tiers on the life
// layer's interrupt hook, scale-engine-v2); nothing is applied on top of the founded manifest.
const manifest = created;
assert.equal(manifest.enabledW4Features?.length, 12, 'metro-v4 founds all twelve W4 keys');
assert.ok(manifest.policy.brainTiers !== undefined, 'metro-v4 on --life tiers its residents');
assert.ok(manifest.scaleEnginePolicy !== undefined, 'metro-v4 runs scale-engine-v2');

const root = values.keep ?? mkdtempSync(join(tmpdir(), 'verify-metro-'));
const circulating = (runtime) => {
  const c = createEconomicCompositionPayload({
    projection: runtime.state.world,
    recordedAt: runtime.state.world.clock.now,
  }).composition;
  return (
    c.agents +
    c.enterprises +
    c.treasury +
    c.bank +
    (c.collectives ?? 0) +
    (c.estates ?? 0) +
    (c.publicServices ?? 0)
  );
};
// BC1 is defined to the cent (RFC W4 D2): float sums over a 28-million supply carry sub-cent
// residue (~1e-6 yuan), so the held money and the supply are compared in integer cents.
const conservedToTheCent = (runtime) =>
  Math.round(circulating(runtime) * 100) === Math.round(runtime.state.world.moneySupply * 100);
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
try {
  const runtime = new OpenSocietyRuntime(root, manifest);
  const ids = Object.keys(runtime.state.residents).sort();
  const places = Object.keys(manifest.initialWorld.locations);
  const start = runtime.state.world.clock.now;
  const end = start + days * DAY;
  let day = 0;
  let turn = 0;
  while (runtime.state.world.clock.now < end) {
    const now = runtime.state.world.clock.now;
    if (Math.floor((now - start) / DAY) > day) {
      day = Math.floor((now - start) / DAY);
      assert.ok(conservedToTheCent(runtime), `money not conserved on day ${day}`);
    }
    const plan = planResidentRound(runtime.state, runtime.manifest.policy, ids.length);
    if (plan.kind === 'idle') break;
    if (plan.kind === 'advance') {
      const advanced = runtime.advanceTime(plan.deltaMs, id());
      assert.ok(advanced.ok, advanced.error);
      continue;
    }
    runtime.runInCommitGroup(() => {
      for (const actorId of plan.actorIds) runtime.beginTurn(actorId);
      for (const actorId of plan.actorIds) {
        turn++;
        const call = (name, args) =>
          runtime.invoke(actorId, { name, arguments: args, requestId: id() });
        call('world.observe', { view: 'self' });
        if (turn % 3 === 0)
          call('messages.send', {
            recipientId: ids[(ids.indexOf(actorId) + 1) % ids.length],
            content: 'How is work going today?',
          });
        const hour = Math.floor(((runtime.state.world.clock.now - start) / HOUR) % 24);
        if (hour >= 22 || hour < 6) call('world.sleep', { durationSeconds: 6 * 3600 });
        else call('world.move', { targetLocationId: places[turn % places.length] });
      }
      for (const actorId of plan.actorIds) runtime.finishTurn(actorId, { summary: 'scripted' });
    });
    const cadence = postRoundAdvanceMs(runtime.manifest.policy);
    if (cadence !== undefined) runtime.advanceTime(cadence, id());
  }
  assert.ok(conservedToTheCent(runtime), 'money not conserved at the end');
  const live = digest(runtime.state);
  const commitsCount = runtime.journal.commitCount;
  runtime.close();

  const commits = [];
  forEachCommittedRecord(root, (commit) => commits.push(commit));
  const v6 = observationFactsV6OfCommits(manifest, commits);
  const unclassified = v6.stream.facts.filter(
    (fact) => fact.kind === 'boundary-flow' && fact.category === 'unclassified',
  );
  assert.equal(unclassified.length, 0, 'v6 leaves an unclassified boundary flow');
  assert.deepEqual(v6.context.unattributed, [], 'v6 leaves unattributed money');
  const w4Untranslated = Object.keys(v6.stream.untranslated.byEventType).filter((type) =>
    /^(Bank|Liquidity|DepositInsurance|Interbank|Pledge|Tax|Fiscal|Service|School|Branch|District)/.test(
      type,
    ),
  );
  assert.deepEqual(w4Untranslated, [], 'a W4 event is untranslated');
  assert.equal(verifyOpenSocietyJournal(root).stateDigest, live, 'genesis replay drifted');
  const audit = auditBrainLedger({ rootDir: root, manifest });
  assert.equal(audit.significantMismatches, 0, 'brain ledger: significant events disagree');
  assert.equal(audit.tierMismatches, 0, 'brain ledger: tiers disagree');
  console.log(
    JSON.stringify(
      {
        verify: 'metro',
        evidence: 'script',
        count,
        days,
        commits: commitsCount,
        v6: {
          facts: v6.stream.facts.length,
          unclassified: 0,
          untranslatedByType: v6.stream.untranslated.byEventType,
        },
        genesisReplay: 'equal',
        w4Keys: manifest.enabledW4Features.length,
        brainLedger: audit,
      },
      null,
      2,
    ),
  );
} finally {
  if (values.keep === undefined) rmSync(root, { recursive: true, force: true });
}
