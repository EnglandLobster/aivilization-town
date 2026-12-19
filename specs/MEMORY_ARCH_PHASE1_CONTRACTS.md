# Memory architecture phase-1 shared contracts

`packages/memory/src/memoryArch.ts` is the single shared contract for memory architecture phase 1
(design: `/tmp/opencode/memory-arch-final.md` §2–7). It is pure types plus no-op
implementations, exported from `@aivilization/memory`; `world`, `worker` and `residents` all
depend on that package already, so no new edge is added.

## What is frozen

| Contract                                   | Fields                                                                                                                                                                                                                                                                                                                                   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wake snapshot (`MemoryWakeSnapshot`)       | `version`, `townId`, `residentId`, `simTime`, `worldCommitSequence`, `privateSequence`, `policyVersion`, optional `wakeId`                                                                                                                                                                                                               | One snapshot per wake. `privateSequence` is the personal log length at wake start: notes written during the wake enter the graph only on the next wake.                                                                                                                                                                                                                                                                                                                                             |
| Source key (`MemorySourceKey`)             | `townId`, `residentId`, `sourceType`, `sourceId`, `fragmentPosition`                                                                                                                                                                                                                                                                     | Stable key for one fragment; `fragmentPosition` is 0 for a whole record, otherwise the segment index.                                                                                                                                                                                                                                                                                                                                                                                               |
| Unified query result (`MemoryQueryResult`) | `sourceKey`, `role`, `occurredAt`, optional `learnedAt` / `validFrom` / `validUntil`, `nature`, optional `provenance` (legacy `witnessed`/`told`/`hearsay`/`guess`), `summary`, `lookupBasis`                                                                                                                                            | `nature` (`world-fact`, `firsthand`, `hearsay`, `own-note`, `consolidation`, `perception`, `inference`) never upgrades a rumour into a fact. `lookupBasis` states how to get the original record back (`authorized-fact-detail`, `source-fragment`, `world-record`, or `none` with a reason).                                                                                                                                                                                                       |
| Graph port (`MemoryGraph`)                 | `query(MemoryGraphQuery) => MemoryGraphQueryResult`; query extensions `terms`, `provenance` (four legacy grades), `correction`, `sourceTypes`, `includeLifeSpine`; candidate extensions `provenance`, `recordKind`, `revision`, `intentStatus`, `turningPoint`, `entities[]`, `intention`, `lifeNode`, `temperamentChange`, `personCard` | `lane` is `scene`, `voluntary` (active `recall`) or `spontaneous`. `terms` is OR (still AND with `text`); `correction: true` with no text/terms returns corrections only; `includeLifeSpine: false` hides life-spine nodes; `sourceTypes` filters natively. Results return `items`, `remaining` and optional `nextOffset` for stable paging; an empty graph returns zero candidates and never rescans raw logs. Structured candidate fields carry typed evidence only, never raw diary collections. |
| Authorized fact projection                 | `AuthorizedFact*`, `FactPermissionScope`, `AUTHORIZED_FACT_PROJECTION_VERSION = 'authorized-fact-projection-v1'`                                                                                                                                                                                                                         | Structurally identical to lane A's `authorizedFactTypes.ts`: full facts before presentation truncation, each with original ref, role, source, occurrence and learned time.                                                                                                                                                                                                                                                                                                                          |
| Necessary facts                            | `NecessaryDecisionType`, `NecessaryFactCategory`, `NecessaryFactItem`, `NecessaryFactsResult`, `NECESSARY_FACTS_VERSION = 'necessary-facts-v1'`, `NecessaryFactsEntry` / `NecessaryFactsRequest`                                                                                                                                         | Structurally identical to lane A's `queryNecessaryFacts` output. The resident driver adapts the survival state/manifest inputs into `NecessaryFactsEntry.query({ snapshot, decisionType, counterpartyId?, now? })`.                                                                                                                                                                                                                                                                                 |

## No-op phase-1 implementations

- `NOOP_MEMORY_GRAPH` / `NoopMemoryGraph`: every lane returns an empty result carrying the wake
  snapshot and lane.
- `NOOP_NECESSARY_FACTS` / `NoopNecessaryFactsEntry`: returns an empty `necessary-facts-v1`
  result carrying the viewer, decision type, commit sequence and simulated time.

Phase 1 uses these contracts only for shadow computation and replay comparison; no new prompt
text, brief format or tool schema is introduced. Baseline towns (both new switches off),
`county-g2` defaults and old archives keep every byte unchanged; old towns keep the legacy
`resident-associative-recall` meaning (experience graph + extended recall + spontaneous surfacing
together). When the split graph switch is explicitly enabled it reuses the existing associative
prompt/tool extension (v27), and toggling spontaneous recall never changes that prefix or tool
table.

## Frozen old-archive fixture (`lr38-14d`)

All lanes share one read-only snapshot:
`/tmp/opencode/memarch-p1-snapshots/lr38-14d` (2.6 GiB, copied from live run 38 at 7.77
simulated days; the live archive was never touched). The machine-readable fixture record is
`specs/data/memory-arch/lr38-14d.fixture.json`:

- 10,155 files, fingerprint `9f206f833c71d92e6b1d54b8660ad7186e9031ca55a1b23d56def841ed38c253`
  (sha256 over sorted `[relativePath, sha256(fileBytes)]`, root `writer.lock` excluded; same
  algorithm as `townFileDigests` + `listingDigest`).
- 150 residents, 34 journal segments, 9,835 `turn.started`, max journal sequence 82,193.
- Manifest has no `resident-associative-recall`, `resident-experience-graph` or
  `resident-spontaneous-recall` key.
- Two real cutpoints are frozen with lane D's fixtures: Day 3 08:00 (`turn-25628-ctv2-r149`,
  seq 25,628, sim 201,600,000: resignation at seq 48,476 not yet known) and Day 5 14:30
  (`turn-49290-ctv2-r149`, seq 49,290, sim 397,800,000: leave and speech committed).

Verify without writing:

```bash
node apps/residents/scripts/verify-memory-arch-fixture.mjs --json
node apps/residents/scripts/audit-memory-arch.mjs --archive /tmp/opencode/memarch-p1-snapshots/lr38-14d
```

Never point tools at `/home/dev/town-run-archives`; write scratch/fork output only under
`/tmp/opencode` and re-verify the fixture digest before and after.

## Switch split (phase 1, default off)

- `resident-experience-graph` (definition clause `gen2.experienceGraph`, version
  `resident-experience-graph-v1`): rebuildable experience graph plus the extended active `recall`
  lookup fields (place, goods, category, subcategory, specific experience, time, activity) — L3
  only, used when the resident calls `recall`. It also owns the shared associative prompt/tool
  extension when on; catalog version `open-capabilities-v112`.
- `resident-spontaneous-recall` (definition clause `gen2.spontaneousRecall`, version
  `resident-spontaneous-recall-v1`, optional `variant: 'facts' | 'thought'`, depends on
  `resident-experience-graph`): low-frequency spontaneous surfacing (L1 familiarity / L2 snippet,
  `【脑子里闪过】`). Enabling it without the graph is rejected by definition validation
  (`spontaneousRecall:needs-experience-graph`). Toggling it never changes the shared prompt prefix
  or tool table.
- `resident-associative-recall` (`gen2.associativeRecall`) keeps its original meaning: both on and
  the original context slice shape (`spontaneousRecall` marker omitted). Old archives and
  `county-g2` defaults stay byte-identical; both new switches default off.
- A split graph-only town sends `spontaneousRecall: false` in the `associativeRecall` context
  slice only. Absence means spontaneous surfacing is allowed, keeping legacy slice bytes unchanged.
  Split graph slices carry `experienceGraph: true` (omitted by the legacy switch, keeping its old
  context bytes); `associativeRecallModeOf(context)` returns `{ graph, spontaneous, strategy }`.
  No diagnostics trace is written when spontaneous surfacing is off.
- For the split strategy (slice marker `experienceGraph: true` + spontaneous on), the planner
  keeps a compact activation state (`lastSceneSignature`, `lastDepth`, bounded recent wake keys,
  familiar-place keys) in the resident's existing `conversation.json` wake record and never reads
  `associative-trace.jsonl` as state: deleting or forging the diagnostics trace does not change the
  next decision. The bounded `dossier-v1` driver has no conversation file and stores the same
  compact state in `associative-recall-state.json`. The legacy `resident-associative-recall` keeps
  its original trace-backed cooldown behavior and old bytes. Graph-only writes no state and no
  trace, and drops any stale split state from the wake record/state file so a later spontaneous
  switch starts clean.
- Runtime overrides (`effectiveManifestWithOverrides`, `OpenSocietyRuntime` options) accept both
  the legacy `associativeRecall` field and `experienceGraph` / `spontaneousRecall` without
  rewriting the stored archive manifest. Spontaneous-without-graph overrides fail with
  `spontaneous-recall-needs-experience-graph`; missing gen2/memory definitions fail closed.
- `memory-arch-compare` (operator command, `memory-arch-compare-v1`) replays the same sampled
  archive wakes four times (off, graph-only, graph+spontaneous `facts`, graph+spontaneous
  `thought`) on read-only copies, verifies the source archive digest before/after, and reports
  actual system-prompt/tool file byte deltas plus wake/reply changes.

## Runtime shadow read path (phase 1, graph split strategy only)

- The resident server exposes two actor-token-only routes for its own resident server:
  `GET /memory/shadow` returns
  `{ version: 'memory-shadow-v1', townId, simTime, revision, projection }` with the caller's full
  viewer-scoped `AuthorizedFactProjection` (`projection.commitSequence === revision`), and
  `POST /memory/shadow-detail` accepts exactly `{ originalRef }` and returns
  `{ detail: AuthorizedFactDetail | null }` using the current state's permission check. Request
  bodies cannot name another viewer: observer/unauthenticated/admin routes never reach these
  branches (403 `observer-scope` / 401 / 404 on the non-admin actor path), unknown fields and
  invalid refs are rejected with 400.
- `prepareResidentMemoryGraph` fetches the projection once per split-strategy wake and builds the
  private experience graph from private memory events + the accepted projection + visible context
  life-spine/roster. It accepts the shadow snapshot only when version, viewer, town, simTime,
  revision, commit sequence and fact array all belong to this wake; a malformed/foreign response
  or failed request is non-fatal and falls back to the private-only graph (never a raw-diary scan).
  Detail lookup returns summary-only unless the current-permission route authorizes the exact
  candidate ref, and fails closed (`undefined`/summary-only) on scoped null or errors.
- The split structured dossier renderer consumes only `StructuredDossierMemory` built from graph
  candidates + context town facts; it never receives the raw `WorkingMemory` or `todayJots`.
  Raw collections are only read by write projection, sleep consolidation and old compatibility
  paths; full-text expansion requires a candidate's exact authorized lookup basis (private
  source fragment id or `authorized-fact-detail` ref), never a text search over raw collections.
