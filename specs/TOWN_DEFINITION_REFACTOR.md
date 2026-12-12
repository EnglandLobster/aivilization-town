# DDD audit: "what this town is" as data, not code

Branch `scale-foundation` at `3a757d88`. Read-only audit: nothing was built, run or edited. All
paths are relative to the repository root. `oS/` means `apps/worker/src/openSociety/`.

I checked the prior economy map (`economy-content-map.md`) and it holds up. Corrections and additions:

- Counting unquoted object keys (`{ Wood: 1 }`) as well as quoted strings gives about **1,630 good-name
  references in 171 test files**, not 1,480. Occupation names: **377 references in 79 test files**.
- Global catalogs reach **replay**, not only decisions (§1.1 F3). This is the most serious finding.
- `economy` imports `@aivilization/content`, but its `package.json` declares only `sim-core`. The
  dependency is undeclared and is not in the `WORKSPACE_LAYERS` graph.
- `society-integrated-v1` (which CLAUDE.md and AGENTS.md still mention) no longer exists. Only
  `town-v1` and `town-interdependent-v1` remain (`oS/runProfile.ts:8-14`).

## Status (2026-12-03)

Steps 0–9 and S1 are merged on `scale-foundation` (step 1 folded into 2 and 3; 7b folded into 6a;
the interface half of 8 done separately). No domain package, `world`, `agent-runtime`, `llm` or
`observability` imports `content`, and the lint rule has no exceptions. v0 manifests,
`worldPolicies`, journals and the historical fixture town replay byte-identically (step 0 pins).
A toy definition with its own goods, occupations, explicit areas, institutions and feature terms
founds, runs, reopens and replays (`apps/worker/src/openSociety/toyTownDefinition.test.ts`,
`pnpm --filter @aivilization/residents verify:town-definition`).

S3 is merged for the money-scale bounds and the material caps: a definition may carry an optional
`scale` part (`packages/world/src/townScale.ts`) giving the court's `maxOrderedPayment`, the office
`maxSalaryPerDay`, transit `maxFare`, the public `maxWagePerHour` and `maxCareFeePerHour`, and the
materials `maxStocks`/`maxJobs`. A town whose definition gives an entry runs the scaled version of
the same mechanism (`town-courts-v2`, `public-offices-v2`, `town-transit-v2`,
`public-services-v2`; materials keep `resident-materials-v2` with the scale's caps recorded at
founding), and town consistency checks the recorded policies, grants and caps against the
definition in both directions. Without a scale (v0 and every existing town) the v1 policies are
unchanged and the v0 pins replay byte for byte (`apps/worker/src/openSociety/scaledPolicies.test.ts`).
A definition may also name its currency (`currencyUnit`); with goods' units it reaches residents in
the town reference (a UNITS line, quantities written with their unit) and a units legend in the
resident context. Amounts stay plain numbers and no decision reads a unit; v0 names none, so its
reference and context are unchanged (`townUnits.test.ts`, removed in the 2026-12-11 test cleanup).

Still code, not definition (each blocks some non-v0 town; listed so they are not forgotten):

1. The remaining policy bounds and caps (rest of S3): logistics bounds, `maxOffices`, extraction
   `maxSources`, `OPEN_SOCIETY_MAX_RESIDENTS`. Each needs a new policy version reading its value
   from the definition; v0 keeps today's numbers. (Premises caps were already part of the
   premises calibration.)
2. The public procedure's founding terms (`oS/publicGovernancePolicy.ts`: majority turnout and yes
   votes, 60 s minimum voting, 7-day execution window).
3. Calibration inside the rhythm, vitality, rest, study and labour policies (e.g. work needs
   health 20).
4. `INTERDEPENDENT_ECONOMY.treasury` (3,000 per settlement, `oS/runProfile.ts`).
5. Text restating v0: `apps/residents/src/cli.ts` help ("one district per 40 residents",
   residence capacity "default 100"); the generated Skill naming 镇长 as the holder of office
   levers; canonical feature help lines (accurate for canonical runs, which always use v0).
6. Scale: S2 (index-addressable newcomer generator), S4 (founding as events / split manifest),
   jurisdictions (a public purse per area), labour-market scope.
7. A definition must spell out every part; there is no "v0 except …" composition, so the example
   file is about 20 KB. Deliberate for now: a full definition is self-contained and its digest
   says exactly what the town is.

Evidence class: an implemented-code audit. The scale statements are about code paths, not
measurements. `specs/OPEN_SOCIETY_SCALE_V1_LIMIT_AUDIT.md` (S5) already covers lifetime caps and
O(history) hot paths. They are referenced here, not repeated.

---

## 1. Findings

Severity: **H** means it blocks a second town definition, or replay depends on code tables. **M**
means it blocks without endangering replay. **L** means it is already per-town data in practice, but
its default lives in code.

### 1.1 Domain code reading module-global content (about 10 files directly, 5 more transitively)

| #   | Where                                                                                                                                                                                                                                                                                                     | What                                                                                                                         | Why it blocks extension                                                                                                                                                                                                                                                                                             | Sev |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| F1  | `packages/society/src/publicEmployment.ts:1,65-66`                                                                                                                                                                                                                                                        | Module-level `names = Set(occupations)` and `items = Set(commodities)`, built at import                                      | The validator requires terms to list **exactly** the global occupation set (`:77-78,90,121`) and global goods (`:98`). Any town with another job list fails validation.                                                                                                                                             | H   |
| F2  | `publicEmployment.ts:127-149` (`inheritedPublicEmploymentTerms`), `:272-273` (`evaluatePublicOccupation` re-reads global `occupations`)                                                                                                                                                                   | Founding terms and admission read the global catalog                                                                         | A town cannot found or run public hiring for its own occupations                                                                                                                                                                                                                                                    | H   |
| F3  | `publicEmployment.ts:253` (`applyPublicEmploymentEvent` → `assertPublicEmploymentState` → F1); `packages/society/src/housingInstitution.ts:229` (applier → `:60,89` global goods); `packages/world/src/projectionReducers/publicLabor.ts:36` → `world/src/publicLabor.ts:46` (`initialOccupationNames()`) | **Event appliers validate against the global catalog**                                                                       | Replaying an old town depends on today's content tables. Editing a table can make old histories throw during replay, not only refuse to open. Appliers should never need the catalog.                                                                                                                               | H   |
| F4  | `packages/society/src/openLabor.ts:1,48,53`                                                                                                                                                                                                                                                               | Open-labor terms built from global `occupations`/`jobTiers`                                                                  | Same as F2                                                                                                                                                                                                                                                                                                          | H   |
| F5  | `packages/society/src/occupation-catalog.ts:1-38`                                                                                                                                                                                                                                                         | `initialOccupationNames()` and `resolveOccupation`/`resolveJobTier` default to the globals (`?? occupations`, `?? jobTiers`) | Every caller that omits the catalog silently uses v0. Callers: `society/src/wage.ts:16,46`, `occupation.ts:68,88-89`, `publicServices.ts:88,103`, `world/src/publicLabor.ts:46,105`, `world/src/handlers/enterprise.ts:131`, `world/src/handlers/occupationQualification.ts:27`, `apps/worker/src/wagePolicy.ts:41` | H   |
| F6  | `world/src/handlers/enterprise.ts:127-132`                                                                                                                                                                                                                                                                | Whether joining a firm is gated depends on whether its free-text `occupationName` happens to match a global v0 occupation    | The semantics of a resident-founded firm depend on the code catalog                                                                                                                                                                                                                                                 | H   |
| F7  | `packages/society/src/publicServices.ts:86-103`                                                                                                                                                                                                                                                           | Public wage terms must have exactly the global occupation keys                                                               | Same as F1. This validator also runs in `governance/src/validation.ts:310`.                                                                                                                                                                                                                                         | H   |
| F8  | `packages/governance/src/validation.ts:284,310,327`                                                                                                                                                                                                                                                       | Governance amendment validation calls F1, F7 and the housing validator                                                       | Residents' amendments are judged against the global catalog                                                                                                                                                                                                                                                         | H   |
| F9  | `packages/economy/src/priceIndex.ts:1,28`, `production.ts:1-6,401-403`                                                                                                                                                                                                                                    | Default parameters `= commodities` and `?? productionRecipes`. The import is undeclared in `packages/economy/package.json`.  | Breaks the `WORKSPACE_LAYERS` graph (economy → sim-core only). A silent default to v0.                                                                                                                                                                                                                              | M   |
| F10 | `packages/economy/src/productionChain.ts:1`, `society/src/wage.ts:2`, `society/src/occupation.ts:1`                                                                                                                                                                                                       | Type-only imports of `CommodityConfig`, `ProductionRecipe`, `OccupationConfig`, `JobTierConfig` from content                 | The **concept** types are owned by `content`, not by the contexts that own goods (economy) and occupations (society). This is an ownership inversion.                                                                                                                                                               | M   |
| F11 | `packages/society/src/serviceQuality.ts:1`                                                                                                                                                                                                                                                                | Re-exports `TOWN_SERVICE_QUALITY_POLICY_VERSION` from content                                                                | Policy versions live in content: 22 `*_POLICY_VERSION` constants and 28 `aivilization*Defaults` tables in `content/src/scenarios.ts`, covering tax, credit, education, lifestyle, upkeep, land value and more                                                                                                       | M   |

`packages/world` has no direct content import. It reaches the globals through F5 (3 files plus 1
reducer). Credit, commerce, premises, materials, enterprise, information, collaboration and authority
are free of content imports.

### 1.2 Content names in non-test logic and validators

About **15 open-town-reachable sites** and about **16 canonical-only sites**, not counting
`content/src/commodities.ts`, `jobs.ts`, `locations.ts` (the data itself) or observability's paper
reference data (keep that).

| Where                                                                                                                                    | Names                                                                                                                                | Reach                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| `packages/premises/src/policy.ts:24-29`                                                                                                  | `Wood` (area, storage), `Iron Ingot`, `Copper Ingot`, `Book` (fixtures). Version pinned to `resident-premises-v2` (`:57`).           | open, snapshotted at founding                      |
| `apps/worker/src/aivilizationWorldPolicies.ts:166-172`                                                                                   | `Book` consumable 5, `Chip` durable 25                                                                                               | open, rebuilt each load                            |
| `aivilizationWorldPolicies.ts:1133-1144`                                                                                                 | Satiety derived from `tier === 'Primary'` + `role.includes('food')` → 25, `SecondaryProcessedFood` → 50. Logic keyed on free text.   | open, rebuilt each load                            |
| `content/src/residentInitialization.ts:59-60,69`                                                                                         | `'Waiter'`, `'Cleaner'`, `{ Apple: 4-8 }` (70% job draw)                                                                             | open founding, and `generatedNewcomers` at runtime |
| `content/src/scenarios.ts:876`                                                                                                           | Safety net `{ Apple: 2 }`                                                                                                            | open (unless vitality is on)                       |
| `content/src/scenarios.ts:1539`                                                                                                          | `!== 'Gold Apple'` market-pool filter                                                                                                | open founding                                      |
| `content/src/jobs.ts:41-77`                                                                                                              | Prerequisite goods per tier (Beef … Circuit Board). They also become housing-upgrade costs (`aivilizationWorldPolicies.ts:420-432`). | open                                               |
| `economy/src/production.ts:197`                                                                                                          | `'Gold Apple'` reward                                                                                                                | canonical                                          |
| `content/src/scenarios.ts:1181,1331-1380`                                                                                                | Housing construction `Wood`; 8 renewable goods                                                                                       | canonical                                          |
| `apps/worker/src/canonicalDomainRuntimes.ts:188,191-200`, `paperPlannerAblationExperiment.ts:145`                                        | `Cleaner`, `Apple` ×3, `Chip`                                                                                                        | canonical                                          |
| `agent-runtime/src/dailyPlanning.ts:136-163`, `strategicPlanning.ts:418`, `worker/dailyRoutineSchedule.ts:95-111`, `objectiveRenewal.ts` | Place tags `school`, `workshop`, `restaurant`, `town-square`                                                                         | canonical planner                                  |
| `oS/extractionPolicy.ts:24`, `oS/premisesPolicy.ts:13-16`                                                                                | Find "the" production/social place by `kind` in the 7-place template                                                                 | open founding                                      |

### 1.3 Structural constants that should be data

| Constant                                                                                              | Where                                                                                                                                                                                                                                                                                                                                                                                                                  | Why it blocks                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **6-tier job ladder; static wages at tier ≤ 3, dynamic above**                                        | `society/src/wage.ts:17,47`, duplicated in `apps/worker/src/wagePolicy.ts:42`                                                                                                                                                                                                                                                                                                                                          | The wage regime is a property of the tier number, not of the occupation. A county town has no ladder (TOWN_SNAPSHOT §12).                                                                                                                                                           |
| **Housing tiers 1-6**, upgrade cost `tier × 100` + the tier's job-ladder good + its education minimum | `aivilizationWorldPolicies.ts:144-147,420-432` (duplicated at `:819-828` for the canonical manifest); `housingInstitution.ts:77,109` (tier 1 never upgrades)                                                                                                                                                                                                                                                           | Couples housing to the job ladder. `residentialTier` has about 300 non-test references (society 142, world 109, economy 25, materials 8, oS 19), so it is a mechanism. It must become something a definition may leave degenerate (one tier, no upgrades), not something to delete. |
| **Fixed 7-place map template**                                                                        | `content/src/locations.ts:51-154`                                                                                                                                                                                                                                                                                                                                                                                      | Every district is a copy of it. A real town has dozens of place types.                                                                                                                                                                                                              |
| **`WorldLocationKind`: closed 7-value union**                                                         | `world/src/projection.ts:258-265`; branched on in about 20 non-test files                                                                                                                                                                                                                                                                                                                                              | New roles (government office, bank branch, farmland) need code. Acceptable as _mechanism roles_ if definitions map place types onto them (§3).                                                                                                                                      |
| **40 residents per district, grid width 5, 900 s links**                                              | `content/src/townDistricts.ts:16-22`                                                                                                                                                                                                                                                                                                                                                                                   | The town's shape is a function of head count                                                                                                                                                                                                                                        |
| **District = ID suffix** `-dNN`, with no area field on locations                                      | `townDistricts.ts:47-52`; `WorldLocationState` (`projection.ts:267-292`) has only an optional `regionId` (markets)                                                                                                                                                                                                                                                                                                     | There is no spatial hierarchy anywhere in world or domain code. "District" exists only in world generation and in `provenance.townDistricts` (`oS/manifest.ts:1034`).                                                                                                               |
| **Per-district endowment**                                                                            | `oS/manifest.ts:146-151,467-471` (treasury 50k, bank 200k, pools 100/1000 × D); `oS/runProfile.ts:19-23` (3k); `manifest.ts:1214-1236` (care 10/h × D, hiring × D); `society/src/townLogistics.ts:53-73` (capacity 200/50 × D); `extractionPolicy.ts:13-49` (8 sources × D); `content/townDistricts.ts:176-185` (transit stops)                                                                                        | Every district is identical. No place for "this district is a farm village, that one a market street."                                                                                                                                                                              |
| **Single treasury**                                                                                   | `world.treasury?: number` (`projection.ts:632`); `'treasury'` literal at 75 non-test sites in about 30 files                                                                                                                                                                                                                                                                                                           | One public purse. There are no jurisdiction levels (town / county / city district).                                                                                                                                                                                                 |
| **Single bank**                                                                                       | `world.bank?: WorldBankState` (`projection.ts:662`); `'town-bank'` at 26 sites; credit is defined as "the single town bank" (the credit package)                                                                                                                                                                                                                                                                       | One bank per world                                                                                                                                                                                                                                                                  |
| **Fixed public budget services**                                                                      | `education` / `healthcare` / `infrastructure` (`aivilizationWorldPolicies.ts:184-193`; the `PublicServicePayer` union, `society/src/publicServices.ts:30`)                                                                                                                                                                                                                                                             | Budget lines are code                                                                                                                                                                                                                                                               |
| **Fixed office roster and salaries**                                                                  | mayor 30, treasurer 20, bank governor 20, judge 20 (`oS/publicGovernancePolicy.ts:19-58`)                                                                                                                                                                                                                                                                                                                              | Institutions are code                                                                                                                                                                                                                                                               |
| **Founding terms in domain code, justified by v0 money scale**                                        | `FOUNDING_COURT_TERMS` (`governance/src/courts.ts:46`); `PUBLIC_TRANSIT_FOUNDING_TERMS` (`society/src/publicTransit.ts:62`); `foundingLogisticsTerms` (`townLogistics.ts:53`); `foundingPublicBudget` (`society/src/publicBudget.ts:26`); `initialPublicBank` (`credit/src/publicBank.ts:67`)                                                                                                                          | Founding terms are snapshotted into the world, so old towns are safe (**L**). A new town cannot choose others.                                                                                                                                                                      |
| **Town-wide absolute caps** pinned in versioned policies                                              | `maxSites 1000`, `maxProjects 5000` (`premises/src/policy.ts:14-15`); `maxStocks 2000`, `maxJobs 5000` (`materials/src/policy.ts:12-14`); `maxSources 4096`; reservations `maxTotal 10000`; `maxProducts 1000`; public employment `maxCapacity 10000`; care `10000/h`; logistics `100000 units/day`; `OPEN_SOCIETY_MAX_RESIDENTS 2000` (`oS/manifest.ts:129`). 139 `max*: <number>` fields in domain policies overall. | They cannot hold a city. Some are pinned by `publicEqual` in `oS/townConsistency.ts:51,72,104`.                                                                                                                                                                                     |
| **Currency-scale bounds**                                                                             | `maxWagePerHour 500`, `maxCareFeePerHour 200` (`publicServices.ts:20-22`); court `maxOrderedPayment 200`; `maxSalaryPerDay 1000` (`governance/src/offices.ts:31`); `maxFare 100`; enterprise capital ≤ 1e6 and ≤ 100 employees (`aivilizationWorldPolicies.ts:149-164`)                                                                                                                                                | They are tied to "money ≈ 10 a good, ≈ 30 an hour". RMB calibration changes the scale.                                                                                                                                                                                              |

### 1.4 Policy assembly that rebuilds the town from code

| Where                                                                                                     | What                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oS/manifest.ts:166-212` `openWorldPolicies(seed, world, rhythm, canonical)`                              | Starts from `createAivilizationWorldCommandPolicies(...)(world)` (`aivilizationWorldPolicies.ts:254-281`), which reads **17 content symbols**: 15 default tables plus `commodities`, `jobTiers` and `occupations` (`:1-19`). It also reads 8 worker-local constants (`:129-197`). |
| `oS/runtime.ts:114-124`                                                                                   | On open, recomputes `serializableWorldPolicy` from **current code** and compares its digest with `manifest.worldPolicies`. The check is useful against mechanism drift, but it makes "change a table" equal to "every old town refuses to open".                                  |
| `oS/runtime.ts:986,1597-1604`                                                                             | Rebuilds policies on every tool call and advance step (10 `this.policies()` sites; 19 `openWorldPolicies(` call sites in the worker)                                                                                                                                              |
| `aivilizationWorldPolicies.ts:316,1146-1152`; `wagePolicy.ts:27-58`; knowledge premium closure `:271-279` | Callback policies (`wageCalculator`, `knowledgePremium`) are dropped by `JSON.stringify`, so they are **not covered by the digest**. Changing occupations changes wages silently.                                                                                                 |
| `oS/manifest.ts:224-1089` `createOpenSocietyManifest`                                                     | About 865 lines, 62 optional inputs, about 26 enable/seed/founding builders. The town definition is "code + flags".                                                                                                                                                               |
| `oS/manifest.ts:1147-1185` `generatedNewcomers`                                                           | Immigration re-runs the code generator at runtime. Changing the generator changes future arrivals in existing towns, and the policy digest does not cover it.                                                                                                                     |
| `oS/runProfile.ts:24-58,128-141`                                                                          | A profile is a feature-flag bundle plus `INTERDEPENDENT_ECONOMY` in code. No notion of "which town".                                                                                                                                                                              |
| `oS/townConsistency.ts:49-53,72-74,104-105`                                                               | Pins world-stored policies to code constants (`MATERIAL_EXTRACTION_POLICY`, `TOWN_LOGISTICS_POLICY`, `PUBLIC_GOVERNANCE_POLICY`)                                                                                                                                                  |
| `oS/materialPolicy.ts:4-17`, `oS/extractionPolicy.ts:23-49`                                               | Recipe-to-minutes scaling and "one source per raw recipe per district, 100 units, capacity 2". Founding-only and snapshotted (**L**).                                                                                                                                             |

### 1.5 Layering: application or interface code holding domain rules, and the reverse

App/interface holding domain rules (about 8 sites):

- Food value of goods: `aivilizationWorldPolicies.ts:1133-1144`. This is a physiology/goods rule.
- Final-consumption rules: `aivilizationWorldPolicies.ts:166-172`.
- Wage-regime choice: `wagePolicy.ts:41-58`. It duplicates `society/src/wage.ts:17,47`. The knowledge-premium formula sits at `aivilizationWorldPolicies.ts:271-274`.
- Housing upgrade price formula: `aivilizationWorldPolicies.ts:420-432` and `:819-828`.
- Public hourly wage = reference wage × 3600 / 28800: `oS/manifest.ts:1192-1213`.
- Per-district multiplication of institutions: `manifest.ts:1216-1236`.
- Wage-per-tier estimate in the resident read model, reading the globals: `apps/worker/src/worldDecisionContext.ts:739-760,1902-1930,2029,2197`.
- CLI help hardcodes founding numbers (fare 5, 3 applications, 25%): `apps/residents/src/cli.ts:140-192`.

The reverse:

- `content` owns other contexts' policy versions and defaults (F11).
- `content` contains generator **logic**, not data: `residentInitialization.ts`, `scenarios.ts:1486-1653`, `townDistricts.ts`.
- Domain reducers depend on code tables (F3).
- `society` depends on `content`. `WORKSPACE_LAYERS` sanctioned this at the time, but it is exactly the dependency that has to be inverted.

### 1.6 Small-town assumptions that would not hold at city scale (beyond S5)

1. **Policy resolution is O(N) per command.** `createAivilizationWorldCommandPolicies` maps every
   agent's education score (`aivilizationWorldPolicies.ts:262`) and `wagePolicy.ts:111-113,141-147`
   does it again, on every `policies()` call (per tool call and advance step). Each dynamic wage or
   public application copies and sorts the whole population (`society/src/occupation.ts:41`), which
   is O(N log N). The quantile is also over the **whole town**: one labour market.
2. **Movement scans all agents.** It does so for occupancy (`world/src/handlers/movement.ts:44`) and
   for observers (`:180`). Conflict witnesses do the same (`handlers/conflict.ts:291,366`).
3. **Routing is O(V²).** Dijkstra uses a linear minimum scan over every location
   (`world/src/spatial.ts:95-125`) on a flat graph. Its tie-break is `localeCompare`, so any faster
   version must keep that ordering.
4. **Immigration regenerates everyone.** `generatedNewcomers` regenerates residents `0..first+count`
   for each arrival batch (`oS/manifest.ts:1147-1153`) because the seeded draws are sequential. That
   is O(population) per immigration day.
5. **The whole founding is one JSON document.** The manifest embeds `initialWorld` (a full
   projection) and `residents[]`, and `digest(manifest)` anchors the journal hash chain
   (`oS/journal.ts:257`, `commitDelivery.ts:18`). A founding with 10⁵–10⁶ agents, firms and
   buildings cannot be one string (V8 caps strings at about 512 MB). TOWN_SNAPSHOT §12 already wants
   founding facts as journal events.
6. **Global lists grow by copy.** `marketPriceIndices` is appended by spread (`projection.ts:1685`)
   and reduced in full for "latest" on each policy resolve (`wagePolicy.ts:157-160`).
   `jobApplications` is spread and mapped per event (`projection.ts:1708-1732`). There is one
   recruitment cycle town-wide and one public-employment table with per-occupation capacity
   multiplied by districts. Hiring is not per employer or per area.
7. **One purse, one bank, one governance.** One `treasury` number, one `bank`, one
   `governance`/`publicGovernance` (`projection.ts:556-560,632,662`). A city with district
   governments, or a town and its county, has no representation. (Under §4.2 the county is
   "outside", so this is fine for a town but not for a city.)
8. **Public jobs are bare names.** `agent.job` is an occupation-name string with no employer
   reference.
9. **Town-wide caps** (§1.3). S5 rows 1-22 add the lifetime-counted ones.

---

## 2. What is already sound (keep)

- **Event sourcing with policy-free reducers.** `applyWorldEvent(projection, event)` takes no
  policies (`world/src/projection.ts:1127`), so replay needs no definition. F3 is the only exception,
  and it is fixable.
- **`WorldCommandPolicies` is already the injection port** for every handler
  (`world/src/agentActions.ts:181`). Catalogs can travel on it with no new mechanism.
- **Founding terms are snapshotted into the world** by `enable*Event`. This covers materials recipes,
  sources, premises policy, public employment, housing, services, transit, logistics, courts,
  offices and outside-trader references. These are already per-town data.
- **Accounting.** `applyMoneyTransferToSupply`, `moneySupply` as a projection, balanced
  transactions and conservation asserts.
- **Versioned policies with a manifest digest that fails closed.** There are golden-byte tests
  (`oS/immigrationOff.test.ts:24-28`, `residentProductsOff.test.ts`, `timeAdvanceOutcome.test.ts`).
  These are the ready-made "no behaviour change" guard.
- **Name-free mechanisms.** AMM, outside trader, materials processing and extraction, premises,
  commerce, credit math, tax evaluation, labour sessions, transit, logistics and `moneyTrace`.
- **The tools/catalog layer and `townReference.ts`** render from state with no hardcoded names.
- **Existing seams.** `parseMaterialEndowment` (operator-declared sources) and
  `canonicalPolicyContinuation.ts` (a manifest naming a versioned recipe that the runtime resolves).

---

## 3. Target structure

The smallest change that solves it: **the town owns a content-addressed definition, mechanisms stay
in code, and catalogs reach domain functions as arguments.**

**The rule that separates them.** If a 120-person village and a city would want different values,
it is **definition** (names, units, prices, wages, recipes, places, founding terms, institution
rosters, per-area endowments, scale caps). If it says _how a mechanism works_, it is **code plus a
policy version** (rest, study and labour sessions, AMM, escrow, the court procedure).

### 3.1 Parts, each owned by its bounded context

| Part (type + `assert*` validator lives in) | Contents                                                                                                       | v0 source today                                                      |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `economy`: `GoodsCatalog`                  | goods `{name, unit, category, satiety?, consumption?, marketed}`; recipes                                      | `commodities.ts`, satiety/consumption derivations, Gold Apple filter |
| `society`: `OccupationCatalog`             | occupations `{name, wageRegime: 'static' \| 'dynamic', baseWage, qualification…}`; optional `jobLadder`        | `jobs.ts` (with `wageRegime` written out from today's tier ≤ 3 rule) |
| `society`: `SocietyTerms`                  | physiology, safety net, education system, tax, wage, lifestyle, upkeep, housing standards, budget lines        | the 15 `aivilization*Defaults` tables, `canonical*` worker constants |
| `credit`: `CreditTerms`                    | rates, limits, reserve ratio                                                                                   | `aivilizationCreditPolicyDefaults`                                   |
| `governance`: `InstitutionTerms`           | office roster and salaries, court founding terms                                                               | `publicGovernancePolicy.ts`, `FOUNDING_COURT_TERMS`                  |
| `materials` / `premises`                   | source seeds (explicit list, or a per-raw-recipe rule with its parameters); construction material requirements | `extractionPolicy.ts`, `PREMISES_POLICY` names                       |
| `world`: `SpatialTemplate`                 | areas (tree), place types → mechanism role (`WorldLocationKind`), links, per-area endowment                    | `townLocations`, `TOWN_DISTRICTS_POLICY`, `TOWN_DISTRICT_ENDOWMENT`  |
| `world`: `FoundingSeed`                    | treasury, bank reserves, per-good market seeds, population generator parameters (or explicit seeds)            | `manifest.ts:146-151`, `residentInitialization.ts` parameters        |

The composite type `TownDefinition { version: 'town-definition-v1', id, ...parts }` sits in
`packages/world/src/townDefinition.ts`. World is the integration boundary and already depends on
every domain. It provides `assertTownDefinition` and `townDefinitionDigest` (sha256 of stable JSON).

**The data** lives in `content` as instances: `TOWN_DEFINITION_V0`, later `county-town-2024-v1`.
`content` then depends on the domains through type-only imports, and **no domain or world module
imports content**. The dependency inverts from domain → content to content → domain, so content
becomes data at the top of the domain layer.

### 3.2 How it flows

- **Founding** (`createOpenSocietyManifest(definition, features…)`) builds the world from the
  definition. The manifest records `townDefinition` inline, plus `provenance.townDefinition = id@digest`,
  **only when it is not v0**. Absence means v0, so every existing and default manifest stays
  byte-identical.
- **Load**: `definition = manifest.townDefinition ?? TOWN_DEFINITION_V0`. Its digest is verified
  when present. Then `openWorldPolicies(definition, seed, world, …)` runs and the existing
  `world-policy-version-mismatch` check is kept, now computed from the town's definition. It still
  catches mechanism-code drift, but a content edit can no longer touch an old town, because old
  towns resolve to a frozen v0.
- **Decisions**: catalogs ride on `WorldCommandPolicies` (`policies.goods`,
  `policies.occupations`). Domain functions take them as **required** arguments, and the
  `?? occupations` defaults are deleted.
- **Appliers** never need the definition. Validators split into a decision-time check against the
  catalog, and an applier-time structural or state-internal check (for example "amendment n names
  the same occupations as revision 1").
- **Callbacks** (`wageCalculator`) read the occupation catalog from the definition, so the
  definition digest now covers them.

### 3.3 Spatial model that can grow

- Add an optional `areas: Record<AreaId, {areaId, name, kind: string, parentAreaId: AreaId | null}>`
  to `WorldProjection`, and an optional `areaId` to `WorldLocationState`. The tree reads city →
  district → neighbourhood → places. A town without `areas` is one implicit root, which is how every
  old town reads.
- Per-area quantities replace "× districts". Transit stops are each area's gateway. Logistics,
  care and hiring capacity, sources and endowments are seeded per area from the template, so two
  districts can differ.
- `WorldLocationKind` stays a closed set of **mechanism roles**. A definition maps its place types
  onto them (面馆 → `food`). A genuinely new role is a code change, which is correct, because it is a
  mechanism.
- Routing becomes a heap-based Dijkstra with the identical id tie-break now. Hierarchical routing
  through area gateways comes later, when place counts warrant it.
- **Jurisdictions** (a public purse per area) are **not** in this plan. The single treasury holds for
  a town, because §4.2 makes the county and the nation "outside". The city case is an open question
  (§5).

### 3.4 How old towns stay replayable

- `TOWN_DEFINITION_V0` is built from today's tables with no value changes and is **frozen**. A test
  pins its digest. Any fix becomes a new definition id.
- One exception, agreed with the owner: `money-cents-v1` (2026-12-12) rewrote every definition's
  amounts in whole cents and added the `money` contract, so every definition digest moved while its
  id stayed. Towns founded before it replay only at the `society-gen1` tag.
- Old manifests have no `townDefinition` field and resolve to v0. Their recorded `worldPolicies`
  digest still matches, because `openWorldPolicies(V0, …)` is proven byte-equal to today's output
  (golden tests, step 0).
- Fixing F3 changes only what appliers _check_, never what they _produce_. Valid histories replay
  identically.

---

## 4. Refactoring plan

Every step is one PR. Each keeps `pnpm check` green and leaves v0 manifests, journals and
`worldPolicies` bytes unchanged, which the step 0 pins prove.

Sizes: **S** < 300 changed LOC, **M** 300-900, **L** > 900. "∥" means the step can run in its own
worktree alongside the named steps without overlapping files, or with trivial rebases only.

| #   | Step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Touches                                                                                                                                                                                                                                                                                                                   | Size          | Depends / ∥                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------- |
| 0   | **Guard rails.** (a) A test pinning `stableJson` digests of every v0 table (`commodities`, `productionRecipes`, `occupations`, `jobTiers`, the 28 defaults, `townLocations`, `TOWN_DISTRICTS_POLICY`, `TOWN_DISTRICT_ENDOWMENT`, `PREMISES_POLICY`, office roster). (b) Golden digests of `createTownManifest()` for both profiles, with `--infrastructure` and with `--districts 3`, covering manifest, `worldPolicies` and `openWorldPolicies(...)` on the initial world, in the style of `immigrationOff.test.ts`. (c) A small committed historical fixture town (count 2, a few journal records) that must open and replay to a pinned state digest. (d) An ESLint `no-restricted-imports` ban on `@aivilization/content` in domain packages and world, with an allowlist of today's 10 files as a ratchet. | new tests in `apps/worker/src/openSociety/`, `packages/content/src/`; `eslint.config.*`                                                                                                                                                                                                                                   | S             | first                                                                                 |
| 1   | **Move concept types to their owners.** `CommodityConfig` and `ProductionRecipe` go to `economy` (`goods.ts`); `OccupationConfig` and `JobTierConfig` to `society`; each domain policy version string to its domain (tax, credit, education and so on), re-exported from content for compatibility. Content gains type-only deps on economy and society. Fix economy's undeclared dependency by removing it.                                                                                                                                                                                                                                                                                                                                                                                                    | `packages/content/src/{commodities,jobs,scenarios}.ts`, `economy/src/{index,goods}.ts`, `society/src/{index,occupation-catalog,wage,occupation,serviceQuality}.ts`, three `package.json`                                                                                                                                  | S             | after 0                                                                               |
| 2   | **Society and world take the occupation catalog.** `OccupationCatalog` type; required `catalog` on `resolveOccupation`, `resolveJobTier`, the wage functions, `isEligibleForOccupation`, `evaluatePublicOccupation`, `inherited`/`openPublicEmploymentTerms`, `initialOccupationNames`, and the public-services and public-labor validators. `wageRegime` moves onto the occupation (v0 data writes it out), which deletes `jobTier > 3` in `wage.ts` and `wagePolicy.ts`. **Fix F3**: appliers validate state-internally. World callers (`publicLabor.ts`, `handlers/enterprise.ts`, `handlers/occupationQualification.ts`, `projectionReducers/publicLabor.ts`) read `policies.occupations`. Governance validation receives the catalog from its world handler. The worker passes v0.                         | about 12 society/world/governance source files; worker `wagePolicy.ts`, `aivilizationWorldPolicies.ts` (`wageCalculator` only); about 10 test files (about 20 call sites gain `V0_OCCUPATIONS`)                                                                                                                           | M             | after 1; ∥ 3, 7a                                                                      |
| 3   | **Economy takes the goods catalog.** Required catalog in `priceIndex` and `production`. The `'Gold Apple'` reward becomes a reward-good parameter of the canonical efficiency policy (v0 = Gold Apple).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `economy/src/{priceIndex,production,productionChain}.ts`; worker `marketMetrics.ts`, `canonicalDomainRuntimes.ts`, `worldDecisionContext.ts` (catalog arguments only); 2 economy test files                                                                                                                               | S             | after 1; ∥ 2, 7a                                                                      |
| 4   | **Goods effects and founding names become data.** Write v0 `satiety` (25/50, as derived today), `consumption` (Book, Chip), `marketed: false` (Gold Apple), the premises material requirements and the safety-net basket into the v0 data. Delete the derivations at `aivilizationWorldPolicies.ts:166-172,1133-1144` and `scenarios.ts:1539`; the worker reads the catalog instead. Output stays byte-identical (step 0 pins).                                                                                                                                                                                                                                                                                                                                                                                 | `content/src/commodities.ts`, `aivilizationWorldPolicies.ts`, `oS/manifest.ts:1095-1108`, `scenarios.ts`                                                                                                                                                                                                                  | S             | after 1; rebase on 2 (same worker file, different functions)                          |
| 5   | **`TownDefinition` plus v0, and policy assembly reads it** (the core step). `world/src/townDefinition.ts` (type, assert, digest); `content/src/definitions/aivilizationV0.ts` (`TOWN_DEFINITION_V0`, built from the existing exports). `createAivilizationWorldCommandPoliciesSnapshot`, `openWorldPolicies` and `serializableWorldPolicy` take the definition as a **trailing optional parameter defaulting to v0**, so the 126 test calls across about 47 files stay unchanged. The 17 content reads are replaced by definition fields. The runtime resolves `manifest.townDefinition ?? V0` once, verifies its digest, and threads it to its 10 `policies()` sites and `:986`. The canonical path passes v0 explicitly.                                                                                      | `aivilizationWorldPolicies.ts`, `oS/manifest.ts:166-223`, `oS/runtime.ts`, `oS/types.ts` (optional `townDefinition` field), `canonicalPolicyContinuation.ts`, new world and content files                                                                                                                                 | L (about 900) | after 2, 3, 4                                                                         |
| 6   | **Founding reads the definition.** `createOpenSocietyManifest(definition = V0, …)`. The spatial template, per-area endowment, per-good market seeds (`createCommodityMarketPoolSeeds` takes per-good reserves; v0 is uniform), `PROCESSED_COMMODITIES`, the source and site rules, founding services, hiring, care and logistics multipliers, office roster, court and transit founding terms, and population-generator parameters (job draw, starter basket, balance ranges) all come from the definition. `generatedNewcomers` reads the town's definition. `town-interdependent-v1` becomes v0 plus a founding override. The manifest records the definition only when it is not v0.                                                                                                                         | `oS/{manifest,extractionPolicy,premisesPolicy,materialPolicy,publicGovernancePolicy,runProfile}.ts`, `content/src/{residentInitialization,scenarios,townDistricts}.ts`, `society/src/townLogistics.ts`, `governance/src/courts.ts` and `society/src/publicTransit.ts` (founding constants become defaults supplied by v0) | L             | after 5                                                                               |
| 7a  | **World spatial primitives.** Optional `areas` and `location.areaId` (types, normalization, clone, tree assert). A heap Dijkstra with the identical tie-break, plus an equivalence test against the old implementation on random graphs. A location→occupancy count computed once per command instead of the scan at `movement.ts:44`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `world/src/{projection,spatial}.ts`, `handlers/movement.ts`                                                                                                                                                                                                                                                               | M             | after 0; ∥ 1-6 (only world files; does not touch `projectionReducers/publicLabor.ts`) |
| 7b  | **Founding writes areas and per-area seeds** when the definition's spatial part declares areas. v0 declares none, so nothing changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `oS/manifest.ts`, `content/src/townDistricts.ts`, transit stops                                                                                                                                                                                                                                                           | M             | after 6, 7a                                                                           |
| 8   | **Proof with a second definition.** A toy `TownDefinition` (3 goods with units, 2 occupations, no ladder, one housing tier, 2 areas of 4 places) is created, run deterministically, reopened and replayed. Tampering with the recorded definition is refused. Add `pnpm residents init --definition FILE.json` (interface only: parse and `assertTownDefinition`) and a `verify:town-definition` compiled-CLI script.                                                                                                                                                                                                                                                                                                                                                                                           | `apps/residents/src/cli.ts`, `apps/residents/scripts/`, new worker test                                                                                                                                                                                                                                                   | M             | after 6 (7b optional)                                                                 |
| 9   | **Close the ratchet.** Delete the remaining `?? catalog` defaults; the lint ban has no allowlist; content uses `import type` only from domains. Update the `WORKSPACE_LAYERS` graph (content → domains; society no longer → content), the stale `society-integrated-v1` lines in CLAUDE.md and AGENTS.md, and `specs/SOCIETY_STATUS.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | docs, `eslint.config.*`, small deletions                                                                                                                                                                                                                                                                                  | S             | last                                                                                  |

**Separate scale track (S1-S4).** These are needed for a city, not for "data only", and each runs ∥
the steps above where it does not share files.

- **S1 (S).** Cache population education scores, sorted once per world revision, in policy
  resolution and the wage calculator. Read `marketPriceIndices`' latest entry as a field. The values
  are identical.
- **S2 (M).** An index-addressable newcomer generator (counter-based RNG keyed on seed and index)
  for **non-v0 definitions only**. v0 keeps the sequential generator, because its outputs must not
  change.
- **S3 (M per area).** Definition-scaled caps (maxSites, maxStocks, care capacity, logistics
  capacity and so on). Each needs a **new policy version** reading the cap from the definition; v0
  keeps today's numbers. Combine with S5 §6 rows 1-3.
- **S4 (L, design first).** Founding as journal events or a split manifest, so that `initialWorld`
  is not one JSON document. This is a prerequisite for TOWN_SNAPSHOT step 3 at more than a few
  thousand residents.

**How the test references are handled.** The roughly 1,630 good-name references (171 files) and 377
occupation-name references (79 files) **stay as they are**. They are plain strings in fixtures and
keep exercising v0.

- Only call sites of functions whose signature becomes required change: about 20 calls in about 10
  test files, each getting `V0_OCCUPATIONS` or `V0_GOODS` from content (the test files may import
  content; only domain sources are banned).
- Worker assembly functions take the definition as a trailing optional parameter, so their 126 test
  calls are untouched.
- The 91 test files that build a town through `createOpenSocietyManifest` or `createTownManifest`
  are untouched, because v0 is the default.
- The 12 verify scripts that inject goods, `resident-context-memory-off.json` and the prompt
  snapshots are untouched.
- New coverage comes from the step 0 pins and the step 8 toy definition.

**Parallel worktrees.** After 0 and 1 land, run three worktrees: **{2}**, **{3}** and **{7a}**. Then
4 (rebase on 2) → 5 → 6 → {7b, 8} in parallel → 9. S1 can run any time after 2. S2 after 6. S3 and
S4 after 5.

**Revision at execution (2026-12-01): step 1 is folded into steps 2 and 3.** Moving the concept types
into `society` and `economy` while those packages still import values from `content` would create a
package cycle (content → society → content). So each domain moves its own types _and_ cuts its
`content` imports in the same step: step 2 for society (occupation types, the service-quality
version), step 3 for economy (goods and recipe types). Steps 0, 2, 3 and 7a start together; step 0
merges first and the others are checked against its pins at merge time.

**Revision at execution (2026-12-01): steps 4 and 5.**

- _Safety-net basket._ It is not founding-only: the safety net grants it whenever it fires. It
  already was data (in the survival table), so step 4 leaves it there and step 5 makes it part of
  the definition's `society.survival` terms, where `assertTownDefinition` checks its goods exist.
- _Premises material requirements_ move with the other premises founding terms in step 6, not in
  step 4. `PREMISES_POLICY` is snapshotted into the world at founding, so it is a founding part.
- _Food classification._ Step 4 also makes the price index's food basket a good's
  `priceCategory`, deleting the tier and role-text rule, next to `satiety`, `consumption` and
  `marketed`.
- _Parts._ `TownDefinition` has one key per bounded context: `economy` (goods, production
  efficiency, outside trade and outside-market reserves), `enterprise` (firm terms), `credit` (the
  town bank) and `society` (occupations, physiology, survival, healthcare, education, wage, job
  applications, tax, lifestyle, housing, public budget). Governance, materials, premises and world
  parts arrive with the founding terms in step 6. The worker's calibration constants (labor and
  sleep physiology, incapacitation thresholds, treatment recovery, the upgrade price, enterprise
  terms, outside-market floors, the public budget) are v0 definition data now, not worker code.
- _Not yet definition data._ The experimental features' terms (the feature registry still reads
  their content defaults, including the three an open town with resident commerce enables) and the
  canonical planner's trade-activity duration.

**Revision at execution (2026-12-01): step 6 splits into 6a and 6b; 6a absorbs 7b and the core of 8.**

- _6a: physical founding reads the definition._ `TownDefinition` gains four parts, each typed and
  validated by its owner: `spatial` (world, `townSpatial.ts`: a `replicated-districts` template, which
  is v0's 7-place map with the town-districts-v1 rule, or an `explicit-areas` tree of typed places
  mapped onto `WorldLocationKind`, with capacities and links); `founding` (world, `townFounding.ts`
  and `townPopulation.ts`: the per-settlement endowment with per-good market reserves and per-area
  overrides, and the population); `materials` (recipe timing, the per-raw-recipe source rule, IDs for
  goods whose names do not reduce to one); `premises` (the construction calibration, and the site and
  facility founding rules by place role). The district count stays a founding input. A
  _settlement_ (a district, or an area holding places) is the founding unit every former
  "× districts" rule iterates; transit stops are the settlements' gateways. The run profiles stay
  founding inputs on top of a definition.
- _Population._ A definition gives either generator parameters (v0) or explicit residents and
  households. Explicit residents are implemented (they need an explicit layout); households are typed
  and validated, but founding them refuses (`town-population-households-not-yet-supported`) until a
  mechanism reads them. Immigration needs a newcomer generator (an explicit population may name one).
- _Out of content._ The district, allocation and population generators moved to world; the
  canonical scenario generators (`createCommodityMarketPoolSeeds`, which now takes the goods, the
  population presets and allocation) moved to the worker (`scenarioPopulation.ts`). Content keeps
  their data. Logic still in content: the ablation cohort generator behind the pinned
  `aivilizationAblationScenarioPreset` (canonical only), the city-app text helpers, `deepFreeze`.
- _v0 digest._ `TOWN_DEFINITION_V0` moved from `cd037ead…` to `96a6c54f…` by adding the four parts
  with today's values. No town records v0's digest (only another definition is recorded), so no town
  is affected. Every step 0 pin, founding golden and historical replay is unchanged.
- _Coupling the toy definition found._ The recorded world policies depended on the order founding
  wrote agents in, while the journal persists stable JSON with sorted keys: a town whose resident IDs
  were not founded in sorted order refused to reopen. Founding now computes them from the world as
  persisted (v0 is unchanged, its IDs are founded in order).
- _6b, next:_ an `institutions`-style part for the office roster, court, transit, logistics, public
  services, employment, housing and care founding terms and their per-district multipliers (which
  still scale with the settlement count), and the experimental features' terms. The `--definition`
  CLI and the `verify:town-definition` script stay with step 8.

**Revision at execution (2026-12-02): step 6b, institutions and feature terms.**

- _Parts._ Two world-composed parts, each entry typed and validated by its owner. `institutions`
  (`townInstitutions.ts`): `offices` (governance's `PublicOffice` roster), `courts` (governance),
  `transit`, `logistics` (capacity per settlement), `publicServices` (public share of care,
  admissions per settlement) and `publicEmployment` (recruitment per settlement or town-wide), all
  society's. `features` (`townFeatures.ts`): each experimental feature's calibration, keyed by its
  registry key (world, economy and society types). The two market regimes that are not public
  institutions get optional terms in their own context's part: `economy.outsideTrader` and
  `society.openLabor`. One `institutions` part rather than per-context parts because an institution
  is founded as a unit by one flag and the part reads as "what this town can found"; ownership
  stays per entry.
- _Optional terms, refused up front._ Every entry is optional. A definition without an entry cannot
  enable what it calibrates: `createOpenSocietyManifest` checks before founding anything and throws
  `town-definition-lacks-terms:<part>.<entry>`; feature terms naming a version the code does not run
  throw `town-definition-feature-version-unsupported:<key>:<version>`. An open town needs the three
  commerce features' terms when commerce is on and the town-governance terms with public governance
  (`oS/openTownFeatures.ts`). Town consistency checks, on open, that the definition holds the terms
  of everything the world runs.
- _Rosters._ An office lists every action it may hold; founding keeps the levers whose mechanism
  the town has (`foundingPublicOffices`) and leaves out an office left with none, so v0's judge
  exists only with a court. Every one of the 64 rosters v0's switches give is unchanged (the pin).
- _Calibration moved to its domain._ `logisticsTermsForSettlements`, `foundingPublicServicesTerms`
  (the hourly public wage formula, the care fee, per-settlement capacity, clamped at the policy
  bound), `foundingRecruitmentCycle`. The domain keeps types, validators and policy versions only.
- _Mechanism stays code._ The feature registry keeps each feature's version and mechanism and reads
  its terms from the definition. Town consistency still pins material extraction, the parcel network
  and the public procedure to their code policies: those are versions with structural bounds and
  caps, which THE RULE puts in code; definition-scaled caps remain scale track S3. The resident
  public-spending founding budget (allocates nothing) and public relief (founded off) are their
  policies' mechanism; the public bank's founding rates were already the definition's credit terms.
- _v0 digest._ `96a6c54f…` → `8803aedc…` by adding the parts with today's values; no town records
  v0's digest. Every step 0 pin, founding golden and historical replay is unchanged, and manifest
  and world-policy bytes match `60fde19a` for 48 flag combinations.
- _Not yet definition data._ The public procedure's founding terms (majority turnout, voting and
  execution windows in `oS/publicGovernancePolicy.ts`), resident-vitality's thresholds, the rhythm
  and the elapsed-activity policies, the interdependent profile's treasury, and the bounds and caps
  of every policy (S3). The generated Skill names v0's mayor where it explains office levers.

**Revision at execution (2026-12-02): step 8 interface.** `init --definition FILE.json`,
`definition show v0|--root DIR [--digest]` and `definition check FILE`. With a definition, founding
refuses inputs that contradict it rather than ignoring them: `--count` against an explicit
population, `--districts`/`--residence-capacity` against an explicit layout, `--initialization
newcomers` against an explicit population, immigration without a newcomer generator, transit with
fewer than two settlements. In a town that already has a journal, a tampered recorded definition
is refused first by the journal's genesis hash (`invalid-open-society-journal-hash`), before the
definition's own digest check. The example file is regenerated with
`WRITE_TOWN_DEFINITION_EXAMPLE=1 pnpm --filter @aivilization/residents exec vitest run src/exampleTownDefinition.test.ts`.

**Step 9.** The lint rule has no allowlist and also covers `agent-runtime`, `llm` and
`observability`. `WORKSPACE_LAYERS` shows content above the domains; CLAUDE.md describes the town
definition; the stale `society-integrated-v1` and single-`town`-tool descriptions are corrected.

---

## 5. Risks and open questions for the owner

1. **Freezing v0.** Every future change to today's content becomes a new definition, including the
   RMB rescale. Old towns stay on v0 forever. Is that the intended contract?
2. **Applier validation becomes structural** (the F3 fix). Catalog membership is checked at decision
   time only. Valid histories replay the same, and invalid ones were already refused at decision
   time. Is that acceptable?
3. **Mechanism versus calibration.** Caps and bounds pinned by `publicEqual` (extraction, logistics,
   governance, public services) are mechanism-policy constants today. Moving them into definitions
   means new policy versions (S3). Where exactly the owner draws the line affects how much of S3 is
   needed for the county town.
4. **Job ladder and housing tiers.** These concepts stay (about 300 and about 92 references) but may
   be left degenerate: one tier, no ladder, no prerequisite goods. TOWN_SNAPSHOT §12 says "不用"
   (don't use them). Does keeping the code paths dormant satisfy that, or does the owner want them
   removed? Removal is a larger, separate change.
5. **Jurisdictions.** Moving from one treasury, bank and governance to per-area public accounts
   would touch about 75 `'treasury'` and 26 `'town-bank'` sites plus accounting and governance. It is
   not needed for a town (§4.2 "outside"), but it is needed for a city. Decide before S4 whether
   areas carry jurisdictions.
6. **Labour-market scope.** The dynamic-wage and public-hiring quantile runs over the whole
   population. For a city it should probably be per area or per occupation market. That is a model
   decision, not a refactor.
7. **New dependencies.** content → economy, society, credit, governance, materials, premises and
   world (type-only), with society no longer → content. This changes the `WORKSPACE_LAYERS` graph and
   needs the owner's sign-off under the "new deps must be justified" rule.
8. **Manifest size.** An inline definition is fine for a town. For a city the manifest and
   `initialWorld` must be split (S4). That design also affects the journal genesis hash, because
   `digest(manifest)` is sequence 0.
9. **Canonical planner.** It stays on v0 through explicit arguments. Its hardcoded place and good
   names (§1.2, canonical rows) are left alone. Confirm it is out of scope.
10. **Doc drift found.** CLAUDE.md and AGENTS.md still describe `society-integrated-v1`. AGENTS.md
    §3 still describes the native driver as having a single `town` tool, while CLAUDE.md describes
    typed tools. Fix both in step 9.
