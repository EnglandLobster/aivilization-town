# Specs

Live specs only. Everything here describes the current code or an open plan; history is in git.

| Spec                                                                              | What it is                                                                                |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [SOCIETY_ARCHITECTURE](SOCIETY_ARCHITECTURE.md)                                   | The agreed architecture of the society (read first; revisable agreement)                  |
| [SOCIETY_STATUS](SOCIETY_STATUS.md)                                               | Per-facet status: flag, evidence class; updated when a package merges                     |
| [SOCIETY_GEN2](SOCIETY_GEN2.md)                                                   | Generation boundary (tag `society-gen1`), the `gen2` definition part, county-g2           |
| [EXPERIMENT_SUBSTRATE_V1](EXPERIMENT_SUBSTRATE_V1.md)                             | ZI brains, pre-registration, scorecard v2, the 40-resident fishbowl                       |
| [OPEN_SOCIETY_DESIGN_PRINCIPLES](OPEN_SOCIETY_DESIGN_PRINCIPLES.md)               | Rules versus freedom: the layering the architecture builds on                             |
| [TOWN_DEFINITION_REFACTOR](TOWN_DEFINITION_REFACTOR.md)                           | "What this town is" as data: plan, decisions, remaining items                             |
| [TOWN_SNAPSHOT_2024](TOWN_SNAPSHOT_2024.md), [data/](data/)                       | Design draft and calibration data for a 2024 county-town definition                       |
| [DEFINITION_AUDIT_W0_REPORT](DEFINITION_AUDIT_W0_REPORT.md)                       | W0 static definition audit (`definition-audit-v1`)                                        |
| [SCALE_BENCHMARK_W0_BASELINE](SCALE_BENCHMARK_W0_BASELINE.md)                     | W0 ten-thousand-resident benchmark baseline (`scale-bench-v2`)                            |
| [OPEN_SOCIETY_SCALE_V1](OPEN_SOCIETY_SCALE_V1.md)                                 | Scale foundation plan for hundreds to thousands of residents                              |
| [OPEN_SOCIETY_SCALE_V1_LIMIT_AUDIT](OPEN_SOCIETY_SCALE_V1_LIMIT_AUDIT.md)         | Limits and hot paths audit behind the scale plan                                          |
| [RESIDENT_CONTEXT_DELIVERY](RESIDENT_CONTEXT_DELIVERY.md)                         | How information reaches residents: preview, query, receipt, conversation history          |
| [RESIDENT_AGENT_HARNESS_ROUND](RESIDENT_AGENT_HARNESS_ROUND.md)                   | The native resident agent harness and tool design                                         |
| [RESIDENT_HARNESS_V2](RESIDENT_HARNESS_V2.md)                                     | Self in every wake, one tool entry, person pages, reply wakes (2026-12-11)                |
| [SOCIAL_LAB_V1](SOCIAL_LAB_V1.md)                                                 | Lab (diagnostics, scorecard, fork, windfall), appointments, company, small models         |
| [RESIDENT_DOSSIER_V1](RESIDENT_DOSSIER_V1.md)                                     | Small-model bounded dossier, overhearing and whispers, the stakes feed (gen2, 2026-12-12) |
| [RESIDENT_MEMORY_CONTINUITY_V1](RESIDENT_MEMORY_CONTINUITY_V1.md)                 | Rolling soft compaction of a resident's memory for both tiers (default off, 2026-12-12)   |
| [RESIDENT_BODY_V1](RESIDENT_BODY_V1.md)                                           | The resident body layer (`resident-body-v1`)                                              |
| [STAGE2_LIFE_V1](STAGE2_LIFE_V1.md)                                               | Stage 2: everyday life, reviews and city apps (`--life`)                                  |
| [SOCIETY_BALANCE_OF_PAYMENTS_V1](SOCIETY_BALANCE_OF_PAYMENTS_V1.md)               | Boundary flows and the balance of payments (`balance-of-payments-v1`)                     |
| [SOCIETY_INTERDEPENDENCE_EXPERIMENT_V1](SOCIETY_INTERDEPENDENCE_EXPERIMENT_V1.md) | The `town-interdependent-v1` profile and its experiment                                   |
| [OPEN_SOCIETY_CLEANUP_V1](OPEN_SOCIETY_CLEANUP_V1.md)                             | The 2026-11-06 open-society cleanup and its pre-cleanup snapshot                          |
| [LOCAL_BANKING_V1](LOCAL_BANKING_V1.md)                                           | W4 block Ⅰ: commercial banks, liquidity window, deposit insurance, resolution             |
| [METRO_2024_CALIBRATION](METRO_2024_CALIBRATION.md)                               | W4 block Ⅱ: `metro-town-2024-v4` calibration, fiscal and service tiers                    |
| [SCALE_BENCHMARK_W4](SCALE_BENCHMARK_W4.md)                                       | W4 block Ⅲ: brain tiers and the scale-engine benchmark                                    |
| [CIVILIZATION_V1](CIVILIZATION_V1.md)                                             | W5 block Ⅰ + W5.F: federation, envelopes, trade, the coordinator, `civ` commands          |
| [CIVILIZATION_2024_V5](CIVILIZATION_2024_V5.md)                                   | W5 block Ⅱ + W5.F: the civ-v5 towns, migration, gazette, observatory                      |
| [SCALE_BENCHMARK_W5](SCALE_BENCHMARK_W5.md)                                       | W5 block Ⅲ + W5.F: scale-engine-v3, the body input layer, the W5.F gate numbers           |

`evidence/` holds machine-written acceptance outputs from September–October 2026. The per-feature
specs, verification records and free-run reports that cited them (and `specs/archive/`) were
removed on 2026-12-08; read any of them with `git show 9bc4e3af:specs/<file>`.
