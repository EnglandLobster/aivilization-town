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
