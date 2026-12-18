# Memory architecture phase-1 shared contracts

`packages/memory/src/memoryArch.ts` is the single shared contract for memory architecture phase 1
(design: `/tmp/opencode/memory-arch-final.md` §2–7). It is pure types plus no-op
implementations, exported from `@aivilization/memory`; `world`, `worker` and `residents` all
depend on that package already, so no new edge is added.

## What is frozen

| Contract                                   | Fields                                                                                                                                                                                           | Notes                                                                                                                                                                                                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wake snapshot (`MemoryWakeSnapshot`)       | `version`, `townId`, `residentId`, `simTime`, `worldCommitSequence`, `privateSequence`, `policyVersion`, optional `wakeId`                                                                       | One snapshot per wake. `privateSequence` is the personal log length at wake start: notes written during the wake enter the graph only on the next wake.                                                                                                                                       |
| Source key (`MemorySourceKey`)             | `townId`, `residentId`, `sourceType`, `sourceId`, `fragmentPosition`                                                                                                                             | Stable key for one fragment; `fragmentPosition` is 0 for a whole record, otherwise the segment index.                                                                                                                                                                                         |
| Unified query result (`MemoryQueryResult`) | `sourceKey`, `role`, `occurredAt`, optional `learnedAt` / `validFrom` / `validUntil`, `nature`, `summary`, `lookupBasis`                                                                         | `nature` (`world-fact`, `firsthand`, `hearsay`, `own-note`, `consolidation`, `perception`, `inference`) never upgrades a rumour into a fact. `lookupBasis` states how to get the original record back (`authorized-fact-detail`, `source-fragment`, `world-record`, or `none` with a reason). |
| Graph port (`MemoryGraph`)                 | `query(MemoryGraphQuery) => MemoryGraphQueryResult`                                                                                                                                              | `lane` is `scene`, `voluntary` (active `recall`) or `spontaneous`. Results return `items`, `remaining` and optional `nextOffset` for stable paging; an empty graph returns zero candidates and never rescans raw logs.                                                                        |
| Authorized fact projection                 | `AuthorizedFact*`, `FactPermissionScope`, `AUTHORIZED_FACT_PROJECTION_VERSION = 'authorized-fact-projection-v1'`                                                                                 | Structurally identical to lane A's `authorizedFactTypes.ts`: full facts before presentation truncation, each with original ref, role, source, occurrence and learned time.                                                                                                                    |
| Necessary facts                            | `NecessaryDecisionType`, `NecessaryFactCategory`, `NecessaryFactItem`, `NecessaryFactsResult`, `NECESSARY_FACTS_VERSION = 'necessary-facts-v1'`, `NecessaryFactsEntry` / `NecessaryFactsRequest` | Structurally identical to lane A's `queryNecessaryFacts` output. The resident driver adapts the survival state/manifest inputs into `NecessaryFactsEntry.query({ snapshot, decisionType, counterpartyId?, now? })`.                                                                           |

## No-op phase-1 implementations

- `NOOP_MEMORY_GRAPH` / `NoopMemoryGraph`: every lane returns an empty result carrying the wake
  snapshot and lane.
- `NOOP_NECESSARY_FACTS` / `NoopNecessaryFactsEntry`: returns an empty `necessary-facts-v1`
  result carrying the viewer, decision type, commit sequence and simulated time.

Phase 1 uses these contracts only for shadow computation and comparison. No prompt, brief, tool
table or existing archive byte changes; old towns keep the legacy `resident-associative-recall`
meaning (experience graph + extended recall + spontaneous surfacing together).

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

- `resident-experience-graph` (definition clause `gen2.experienceGraph`): rebuildable experience
  graph plus the extended active `recall` lookup fields (place, goods, category, subcategory,
  specific experience, time, activity) — L3 only, used when the resident calls `recall`.
- `resident-spontaneous-recall` (definition clause `gen2.spontaneousRecall`, depends on
  `resident-experience-graph`): low-frequency spontaneous surfacing (L1 familiarity / L2 snippet,
  `【脑子里闪过】`). Enabling it without the graph is rejected by definition validation.
- `resident-associative-recall` (`gen2.associativeRecall`) keeps its original meaning: both on.
  Old archives and `county-g2` defaults stay byte-identical; enabling both new switches is
  equivalent to the legacy clause for new towns.
