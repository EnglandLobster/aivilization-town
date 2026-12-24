# CIVILIZATION_2024_V5 — the three-town preset, migration and the observatory (W5 block Ⅱ)

Status: block Ⅱ delivered, not merged. Evidence class of everything here: **脚本 fixture**
(scripted golden federation and compiled-CLI acceptance; no model, no live civilization). The
calibration numbers are **实证·量级** (magnitudes, not a fitted reproduction). Nothing here is a
"真实运行" claim until a traceable case appears in the W5 R1/R2 runs.

## 1. The preset

`@aivilization/content/civilization2024V5` (`towns/`, `calibration/`):
`civilization2024V5(n?, seed?)` returns the civilization definition and its three members;
`civV5MemberDefinitions` the members alone. Each member is `county-town-2024-v3` (N ∈ {150, 300},
the county opening's supported sizes) with:

1. **Namespace.** Every founding resident id gets the town prefix (`qs:`, `dd:`, `bl:`), and every
   string in the definition that names one is renamed with it, so an actor id is unique across the
   civilization (D6, CF3).
2. **Parameters** (`calibration/parameters.ts`, one row per town; the only difference between the
   towns, so the comparison is one factor at a time):

| Town | id                              | Tax (personal / business) | Public budget | Public bank (deposit / loan, yearly) | Commercial banks (opening) | World port                                                                                       |
| ---- | ------------------------------- | ------------------------- | ------------- | ------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------ |
| 清水 | `civilization-2024-v5/qingshui` | 1.5× / 1.2×               | 1.5× treasury | 1.5% / 4.5%                          | 1 × 2,000,000 yuan         | 120 km, ±18%, depth 1×                                                                           |
| 东渡 | `civilization-2024-v5/dongdu`   | 0.5× / 0.5×               | 0.7×          | 1.8% / 4.2%                          | 2 × 2,000,000 yuan         | 120 km, ±18%, depth 1×                                                                           |
| 北岭 | `civilization-2024-v5/beiling`  | 1.0× / 1.0×               | 1.0×          | 1.5% / 4.5%                          | 1 × 2,000,000 yuan         | 40 km, +6% import / −18% export, depth 3× (W5.F: the RFC's 5 km, ±6% fail the county audit gate) |

Personal scale multiplies every income-tax bracket rate; business scale multiplies the trade
tax and every sector-tax rate. Commercial banks use the metro-v4 regulator, charter, window,
insurance and resolution terms; their officers are the last adults of the founding order. Their
posted rates are their officers' own acts and are never preset. 3. **Places.** A passenger station and a freight station (CF6) and one head office per opening bank,
all in the county seat. 4. **`civ` part.** Federation membership with the civ-v5 lines (W0 `routes.ts`), inter-town trade,
`inter-town-migration-v1`, and `town-gazette-v1` published at minute 0 of every day.

The definition id is `civilization-2024-v5/<town>`, with `:n<N>:<seed>` off the defaults. CF1–CF6
pass on the three members (checked in `verify:civ-society`).

**Departures from RFC §9, recorded:**

- Sizes. The county opening generator supports N = 150 and 300 only, so the preset exists at those
  sizes; the RFC's 8/50/100/1,000 per-town table does not apply to the real members. The golden
  federation (§4) is 3 × 8 on the real member definitions.
- Private sector (fixed at W5.F). `civV5OpeningOfDefinition` returns the county opening for the
  member's size and seed under the member's resident namespace, and `countyOpeningOfDefinition`
  reads it, so a member founds with the county's private firms, employees, households and leases
  (qingshui 25 enterprises at N = 150).
- Beiling's port (changed at W5.F). The RFC's 5 km and ±6% fail the county definition audit that
  `init` enforces: at 5 km raw clay and sand export at a profit (recipe-cost-covering) and a 6%
  export discount opens import–process–export money pumps (quantity-path-no-arbitrage). Beiling is
  40 km away, imports at +6% and exports at −18%: still the nearest port and the cheapest imports.
- Walkable stations (fixed at W5.F). The stations and bank head offices had no links, so no resident
  could walk to them (`route-unavailable`); each now links to the seat gateway (240 s, 180 s).
- No property tax exists in county-v3, so Dongdu's "no property tax" is vacuous.

## 2. Inter-town migration (`inter-town-migration-v1`)

Pure rules in `@aivilization/society` (`migration/rules.ts`); world orchestration in
`world/handlers/migration.ts`; the one applier `world/interTownMigrationApplier.ts`; operations,
receipt and founding slice in `worker/openSociety/migration/`.

- **Departure**: a visit is the bus (`go_to` a town, `bus.ride {toTown, cashCents?}`: walk to the
  station, wait, get on; the same back), a move is `migrate.depart {toTown, withChildren?}`. Refused by
  name in this order: `migration:in-journey` (not present here), `migration:sojourning` (a visitor
  only goes home), `migration:dependents` (a visit: a child nobody in town would look after),
  `migration:office-held` (a move: a public seat or an active charter grant),
  `migration:not-at-station`, `migration:no-route`,
  `migration:invalid-request`, `migration:fare-short` (cash + fare above the purse).
- **Journey.** The next passenger departure at or after now; arrival after distance / speed; fare
  `distanceKm × farePerKm`, paid to the outside carrier. One fact, `ResidentDepartedForTown`, carries
  the journey and its `migration.journey` envelope (D4). The traveller's cash and the town's M0 fall
  by cash + fare; presence becomes `departed` (settle, or a sojourner going home) or `away` (sojourn).
  The record stays: property, deposits, debts and shares stay theirs.
- **Bundle.** Objective qualifications only (`portable`: education level and source; licences and
  skill tiers are empty in v1) with its digest, the person's public identity and body, and a summary
  of their own recent memories. Nothing is read from the destination.
- **Arrival.** The destination decides with its voted immigration limit (`set-immigration`, else the
  founding limit, else none): `migration:quota-full` when the interval's arrivals or the population
  ceiling are reached, `migration:no-dwelling` for a newcomer with no vacant dwelling. A returning
  traveller is always admitted. Admitted: `ResidentArrivedFromTown` founds or restores the record at
  the passenger station, credits exactly the carried cash (M0 rises by the same), wakes them with a
  first-hand arrival memory; a sojourner is registered as such. Refused: `ResidentArrivalRefused`
  carries a return journey (same cash, same bundle, no second fare) home.
- **Channel sequence.** An envelope's `channelSeq` is the world sequence of the fact that carries it
  (agreed for both blocks: monotone town-wide, so monotone and unique per channel, no shared state).
- **Reads.** `civ.towns`, `migrate.plan` (fare, departures, the destination's last gazette as
  received here, the first refusal if any), `migrate.status`.

## 3. The town gazette (`town-gazette-v1`)

`governance/gazette/builder.ts` builds a gazette from published numbers only (closed field set,
absence is no-data); `worker/openSociety/migration/gazetteValues.ts` reads them from this town's
public sources: present population, the published pay table's median base wage, the latest
public-statistics price index, the top income-tax and trade-tax rates (in basis points, in the
`personalTaxScale` / `businessTaxScale` fields), the best posted commercial-bank rates or else the
public bank's terms, and vacant dwellings capped by the voted ceiling. `medianRentCents` and
`openJobs` have no v1 public source and stay no-data. The cadence publishes once per civilization day
at the publish minute and sends one `gazette.issue` per neighbour, delivered after the line's
gazette latency (one day). A receiving town stores it as it arrived; `civ.gazette` reads only that.

## 4. CV4 and the golden federation

`apps/worker/src/civilization/migration.test.ts` runs the three real members with the eight W0
fixture people each (`migration/goldenFederation.ts`; Li and Wang adults open at the passenger
station) as real towns under one civilization directory; a scripted epoch loop
(`goldenTown/migrationBeats.ts`) delivers envelopes at their `deliverAt`, appends outboxes to a
hash-chained ledger and checkpoints the travel custody. Pinned: at every one of 40 epochs, CV4 (each
actor present in at most one town, nobody both travelling and present, 24 people in all); per
commit, a departure moves the traveller's cash and M0 by −(cash + fare) and an arrival by +cash;
every departure credited once with the same bundle digest; settle, sojourn (home settlement stops
while away) and return, quota-full turned back with every cent, six named refusals; the gazette
readable one day late; a repeated envelope refused (CA3); and each town directory copied out alone
replays from genesis to its live state (CV5a).

The custody contribution (`civilization/conservation/migration.ts`) folds travel cash and people in
journey from the ledger: journeys sent and not yet delivered at an instant.

## 5. The observatory (`civilization-observatory-v1`) and `civ-scorecard-v1`

`civilization/observatory/` reads a civilization directory without opening any town: manifests,
committed records (lock-free reader), the v7 facts from them, and the ledger if present. Output
layers stay apart: `towns` (per town per day: the town's own gazette, arrivals and departures by
settle/sojourn/return, turned back, enterprises founded, inter-town facts by counterpart and
`kind:change`), `ledger` (records, checkpoints, custody), `operations` (what was read). Lamps: CV4
and CV5 from the towns' own records; CV1–CV3 are `civ verify`'s (block Ⅰ) and read no-data here.
The scorecard's thresholds are frozen and content-addressed; L1, L2 and L5 need inputs the v7
stream does not carry yet and L3 needs a published rent, so they answer no-data with the missing
input named; L4 computes once there are ten registrations. `observatory.test.ts` pins zero side
effects (SHA-256 of every file equal before and after), untranslated 0, unattributed 0.

Exits: `pnpm residents civ observe --root CIV_DIR [--scorecard]`; `GET /api/civ/observe`
(`civRoutes.ts`; the observer serves the civilization the observed town belongs to, or
`civRoot`); `/ui/society?civ=1` (`civ/CivApp.tsx`, mounted by the society app; `&scorecard=1`).

## 6. W5.F: the person moves whole

- The journey carries the traveller's notebook (active notes, beliefs, goals and person pages); the
  receiving town writes it as theirs (a page they no longer keep is archived there), so their own
  words survive the move and replay from the receiving town's journal alone (D5).
- `apps/residents/src/civilization/migrationHandoff.ts`: when a town commits an arrival, `civ run`
  moves the person's driver directory (`agent/<id>/`, the continuing conversation) from the town
  they left; the next wake continues it, told what changed by the ordinary context diff. A directory
  from an earlier stay is moved aside, never deleted.
- `civilizationEndToEnd.test.ts` pins the cross-block run on the real members (see SOCIETY_STATUS
  §24).
