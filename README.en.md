# AIvilization Town

[简体中文](README.md) | English

**A county town of LLM residents that grows by itself.** Each resident is a person living in the
town from its first token, not an actor playing a character. Every business and social decision
(whom to hire, what to charge, whom to lend to, whom to vote for, whether to leave for work in the
city) is made by a resident who has the standing to make it. The engine supplies only physics and
ledger facts: time, bodies, distance, stock, money, contracts and their consequences. It never
decides for anyone by formula. Nothing is balanced on the residents' behalf: shops compete in pairs,
debts fall due, public money can run out, and unemployment is a result, not a target.

- **A fishbowl.** A read-only observer shows where every resident is and what they are doing right
  now, with their body, mood, relationships and recent experiences. Their own words are quoted
  against committed facts, on a live street map with a timeline you can scrub.
- **A harness stress test.** Real-model runs use a small open model (Qwen4-35B-A3B) on purpose. The
  harness has to let a small model live through a multi-day town, so it cannot lean on model
  strength. One such run took a 150-resident town through 7.7 simulated days and about 9,600
  resident wakes, with two births and ten newcomers admitted, and money balanced to the cent.
- **A simulation backend.** It is event-sourced, replays deterministically, keeps every amount in
  integer cents, and is defined by data: the same code runs a 40-person street or a ten-town region.

The world today is `county-town-2024-g2` (profile `county-g2`): a 2024 central-China county seat
with 40, 150 or 300 residents, an opening written as a factual transcript (households, firms,
leases, debts, rivals), and the mechanisms in the [table below](#mechanisms). The agreed
architecture is [`specs/SOCIETY_ARCHITECTURE.md`](specs/SOCIETY_ARCHITECTURE.md); per-facet status
and evidence class are in [`specs/SOCIETY_STATUS.md`](specs/SOCIETY_STATUS.md).

> **Evidence boundary.** Most mechanisms below are proven by scripted residents and tests, which
> shows they are reachable and correct. That is not the same as real model residents choosing to use
> them. `SOCIETY_STATUS.md` keeps the two evidence classes apart, and only committed events establish
> that something happened ([`docs/SCIENTIFIC_LIMITATIONS.md`](docs/SCIENTIFIC_LIMITATIONS.md)).

## See the town

Screenshots from the read-only fishbowl, taken on two real-model runs (Qwen4-35B-A3B): a
150-resident county town over about 2.2 simulated days, and three linked 100-resident towns. Every
line on screen comes from committed records or the residents' own words.

<table>
  <tr>
    <td width="50%"><img src="assets/readme/town-day.webp" alt="The winter town by day with the daily gazette open"></td>
    <td width="50%"><img src="assets/readme/resident-day.webp" alt="One resident's day as a strip of committed entries"></td>
  </tr>
  <tr>
    <td>The town by day: 152 residents, 28 open businesses, and the day's gazette on the right.</td>
    <td>Click a resident to follow their day: meals, trips, who they spoke with, each tied to a commit.</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/readme/inner-world.webp" alt="A resident's inner world: life events, recent wakes and self-written notes"></td>
    <td width="50%"><img src="assets/readme/perspectives.webp" alt="Side-by-side view of what two residents knew at the same moment"></td>
  </tr>
  <tr>
    <td>Inner world: life events and recent wakes beside the resident's own notes on self, know-how and plans.</td>
    <td>Perspectives: what each of two residents knew at the same moment, next to the objective record.</td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/readme/market-day.webp" alt="The market square on a market day with stalls and people"></td>
    <td width="50%"><img src="assets/readme/county.webp" alt="Three linked towns with goods, travel and migration flows"></td>
  </tr>
  <tr>
    <td>Market day before dawn: 8 stalls are up in the square and 13 people are there.</td>
    <td>Three linked towns: goods, round trips and moves between them, with line width scaled by recorded arrivals.</td>
  </tr>
</table>

## Highlights

- **Brain and body are separate layers.** The model decides only what involves a trade-off: where to
  work, whom to trade with, at what price, whom to trust. Once an intent has all its terms, the body
  executes it in code, door to door, with the full physical cost in time, fares, energy and stock.
  Anything outside the written terms (sold out, price changed, not enough money) stops and goes back
  to the brain. Habits run on the resident's own written tolerances
  ([architecture §3.3](specs/SOCIETY_ARCHITECTURE.md), `habit-v3`).
- **One continuing conversation per resident, compacted in place.** A wake appends only the time,
  the reason and what changed. Long histories are shortened in three levels inside the same
  conversation (older bulky tool results first, then a folded summary, then a safe hard limit), so
  the prompt prefix stays cacheable and the resident does not start over
  ([`RESIDENT_MEMORY_V2.md` §8](specs/RESIDENT_MEMORY_V2.md)).
- **A memory system shaped like a life.** It has append-only episodes and notes, sleep-time
  consolidation by the resident's own model, and a life timeline projected from committed facts.
  Memories are bitemporal (when it happened, when I learned it) and corrections append instead of
  overwriting; guesses stay marked as guesses. A per-person ledger of dealings covers payments,
  loans, jobs, cases, messages and meetings. Recall is deterministic and hybrid: names, places,
  BM25-like text match, anchors and time windows, with no vector store
  ([`RESIDENT_MEMORY_V2.md`](specs/RESIDENT_MEMORY_V2.md)).
- **Industry modelled by value composition.** A good is a common trading unit with a 2024 county
  reference price. A recipe is a way of producing it, with inputs taken from the value shares that
  actually move money (material, energy, freight, packaging). Labour times come from real
  per-unit labour, and every good has a use-space profile, so food, clothing, building materials
  and tools are matched by what they do, not by name tables
  (`countyTown2024G2/valueLevel.ts`, `useSpace.ts`, `labour.ts`).
- **Real space and time.** The street map is a real county core (~1.6 km across) with farmland and
  yards 2–4 km out, a street graph walked at ~1.2 m/s, two bus lines timed from road distance, a
  lunar calendar with market days and festivals, and an explicit growth clock for laws too slow to
  finish in a week-long run, such as gestation and naturalization (`map.ts`, `marketCalendar.ts`,
  `growthClock.ts`).
- **Market facts shown, never prices suggested.** Residents can read what listings and settled deals
  say about rent, land and house prices and living costs in their own and neighbouring districts,
  with dates and sample counts. Nothing is ranked or scored (`openSociety/marketFacts.ts`).
- **Economic freedom without balancing.** Owners decide headcount from the facts their shop shows.
  Outside wages and transfers come from 2024 statistics and are not tuned to make the town's
  accounts close ([architecture appendix H](specs/SOCIETY_ARCHITECTURE.md), `outwork.ts`).
- **Popular will and institutions.** The mayor and the judge are elected, one vote per household,
  for fixed terms. A petition signed by a third of households forces a town-wide vote to remove an
  official or reverse a decision. Code only checks hard conditions and counts votes (`town-voice-v1`).
- **Many towns.** A civilization links several towns only through timestamped envelopes for goods,
  settlements, travellers and gazettes. Each town keeps its own journal and replays alone. Presets
  include three 100-person generation-2 towns with distinct endowments and a ten-town route network
  ([`specs/CIVILIZATION_V1.md`](specs/CIVILIZATION_V1.md)).

## A solid foundation

| Foundation                                  | What it guarantees                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event-sourced journal, deterministic replay | Every change is a committed event in an append-only, hash-chained journal with snapshots, a deterministic RNG and content-addressed IDs. `verify-journal` replays a town from genesis and checks the hash chain, index, snapshots and state. Text never creates facts: posts and messages cannot move money, goods or people.                                                                                                                                     |
| Integer-cent ledger, conservation           | Every amount is integer cents (`money-cents-v1`), with double entries, one rounding policy and exact money-supply checks with no tolerance.                                                                                                                                                                                                                                                                                                                       |
| Loop audit                                  | `verify:loops` drives scripted residents through life and business loops using only the generation-2 surface (`look`, `do`, `go`, `say`, `propose`, `respond`, `habit` …) on a real founded town, with no model. It checks that each loop can be completed and that personal and enterprise accounts stay correct and conserved. CI runs it sharded.                                                                                                              |
| Feature switches and the wiring gate        | Features are versioned switches chosen when a town is founded; existing towns are never upgraded implicitly. A CI gate (`gen2FeatureWiringGate`) requires every switch that is on in `county-g2` to trace to real runtime wiring (menus, tools, cadences), or to be registered as a known gap. Features deferred by ROI must stay off. Menus pre-check actions and leave out buttons that would be refused.                                                       |
| Bounded contexts (DDD)                      | Domain packages (`economy`, `credit`, `agreements`, `industry`, `services`, `premises`, `governance` …) hold pure decisions and appliers. `packages/world` orchestrates across aggregates. ESLint enforces the dependency graph (`WORKSPACE_LAYERS`).                                                                                                                                                                                                             |
| Town definition as data                     | Goods, recipes, occupations, map, opening population and every feature's calibration form one versioned, content-addressed `TownDefinition`. Any change to the content is a new definition ([`specs/TOWN_DEFINITION_REFACTOR.md`](specs/TOWN_DEFINITION_REFACTOR.md)).                                                                                                                                                                                            |
| Scale headroom                              | Scripted-resident benchmarks (real runtime and journal, no model) cover one town at 150–1,000 residents and civilizations of 3×100 and 10×100 towns ([`specs/SCALE_CAPACITY_BUDGET_2026-12.md`](specs/SCALE_CAPACITY_BUDGET_2026-12.md)). These are engine numbers, not real-model society evidence.                                                                                                                                                              |
| Validation tools                            | `replay-bench` re-runs sampled real wakes from an archive with current code. `fork` / `fork-at` branch a stopped town or an archive at a moment. `ablation-bench` changes one variable at a time. `memory-exam-v2` runs decision scenarios against memory. `decision-trace`, `diversity-report`, `milestone-brief`, `scorecard` and `vitality` are read-only reports, and `lab` runs pre-registered arms over paired seeds. None of them changes the source town. |

## Architecture

```mermaid
flowchart LR
  subgraph Brain["Brain — one LLM agent per resident"]
    C["continuing conversation<br/>+ in-place compaction"]
    M["memory: episodes, notes,<br/>life timeline, per-person ledger"]
    T["typed tools: look / do / go / say /<br/>propose / respond / habit / remember …"]
  end
  G["Model gateway<br/>one slot pool, adaptive concurrency,<br/>hedging, several endpoints"]
  LLM[("OpenAI-compatible<br/>model endpoints")]
  B["Body — executes fully-specified intents<br/>and habits: travel, pickup, settlement;<br/>hands back anything off-terms"]
  W["World engine — commands → events → projection<br/>domain packages: economy, agreements, industry,<br/>premises, governance, …"]
  J[("Journal — append-only, hash-chained<br/>snapshots, deterministic replay")]
  F["Fishbowl — read-only observer<br/>/observer/v1 + /ui/society"]

  C --- M
  C --- T
  C <--> G <--> LLM
  T --> W
  T --> B --> W
  W --> J
  J --> F
  W -- "context: facts, menus, stakes" --> C
```

The scheduler moves the town clock while wakes run (`wake-window-v1`). Every resident, town and seed
in one process shares the gateway's slot pool. Observer analysis never flows back into residents'
context; ESLint boundaries and canary tests enforce this.

## Mechanisms

Status in a `county-g2` town: **on** = on by default; **switch** = available behind a founding flag
or preset, off in `county-g2`; **off (ROI)** = deliberately not built, or turned off because it
would not change a meaningful decision. Switches that are on but not yet wired are listed under
[Known gaps](#known-gaps), not here. Sources: the `county-g2` definition
(`packages/content/src/countyTown2024G2/`), the wiring gate
(`apps/worker/src/openSociety/gen2FeatureWiringGate.ts`) and `specs/SOCIETY_STATUS.md`.

### Residents and memory (居民与记忆)

| Mechanism                      | What it does                                                                                                         | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ------ |
| Native resident agent          | Typed function tools, one static tool list; place and city-app menus with priced action handles (`look` / `do`)      | on     |
| Continuing conversation        | One conversation per resident; wakes add only what changed; three-level in-place compaction                          | on     |
| Memory v2 (记忆)               | Episodes, notes, sleep consolidation, life timeline, bitemporal corrections, guesses, deterministic hybrid recall    | on     |
| Per-person ledger (按人往来账) | Facts of every dealing with each person (money, loans, work, cases, messages, meetings), private to the resident     | on     |
| Natural perception             | Own body, weather, who and what is here, messages, appointments, household and stakes before any query               | on     |
| Life-like scheduler            | Major events interrupt, ordinary ones wait for regular wakes, sleep is protected                                     | on     |
| Temperament and intentions     | Seed-derived natural-language tendencies (no scores); multi-horizon intentions recalled by person, place or time cue | on     |
| Mood and company               | Mood driven by debts, household finances, isolation and relative loss; company from face-to-face talk                | on     |
| Stakes ledger and feed         | First-person lines on what is owed and at stake; public facts from related parties since the last wake               | on     |
| Habits                         | Body routines (sleep, meals, commute, buying from a named supplier) within written tolerances; hand back on change   | on     |
| Human units                    | 元 amounts and "第 N 天 HH:MM" times at the resident boundary                                                        | on     |
| Brain tiers                    | Different models per role, recorded as operator metadata; tiers grant no powers (`heterogeneous-brain-v1`)           | switch |

### Livelihood and economy (生计与经济)

| Mechanism                                                 | What it does                                                                                                                                             | Status    |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Agreements and obligations                                | Two-party agreements from templates: loans, secured loans, mortgages, sales, credit sales, hiring, shifts, employment, IOUs, promises, periodic payments | on        |
| Employment                                                | Owners decide hiring; applying for a job is an agreement; long-term work pays a day wage with settlement on pay days; public posts have fixed seats      | on        |
| Work proficiency                                          | Practice hours raise output and the default wage (`work-proficiency-v1`)                                                                                 | on        |
| Skill tiers, apprenticeship, certification, craft mastery | One proficiency scale is enough                                                                                                                          | off (ROI) |
| Market facts (行情)                                       | Rent, shop rent, land and house prices, living costs per district with dates and sample counts                                                           | on        |
| Outside port                                              | Import and export at landed prices with freight and daily depth; fresh meals and services cannot be imported                                             | on        |
| Online trade                                              | Online buying and selling, parcel stations, ~3-day delivery, platform fee, returns                                                                       | on        |
| Market days and festivals                                 | Lunar market-day cycle, temporary stalls (fee to treasury), village buyers, festival demand windows                                                      | on        |
| Visitors and passers-by                                   | Outside demand at meal times and in season; they buy at counters if stock and price suit                                                                 | on        |
| Demand calls                                              | Public requests and offers; acceptance becomes an ordinary agreement                                                                                     | on        |
| Bundles and prepaid cards                                 | Publish, buy, redeem, refund, expire                                                                                                                     | on        |
| Partnerships                                              | Formation, profit distribution and dissolution under each firm's charter                                                                                 | on        |
| Transfers from the county                                 | Daily per-capita transfer to the treasury from 2024 county final accounts                                                                                | on        |

### Industry and production (产业与生产)

| Mechanism                         | What it does                                                                                                 | Status    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------- |
| Value-level goods and recipes     | Goods by category at county reference prices; recipes as ways of producing, sized by value shares            | on        |
| Use-space                         | One profile per good drives eating, consumption, needs, recipe inputs and construction requirements          | on        |
| Factory lines                     | Firms run several lines in batch sessions with tools, byproducts, shelf life and time-slot capacity          | on        |
| Trials, product registry, patents | Real transformation trials register new products; patents license, expire and support infringement suits     | on        |
| Service orders                    | One envelope for repair/build, freight, time-limited use rights and knowledge classes                        | on        |
| Perishables and standing crops    | Daily loss of perishable stock; crops on leased fields mature and spoil                                      | on        |
| Commons                           | Public woodlot and fishpond regenerate; the mayor can meter them with quota, fee and deposit                 | on        |
| Utilities                         | State-owned power and water, metering, billing, unpaid bills as obligations, rationing that stops production | on        |
| Waste and pollution               | Eating and production make waste; pollution fields diffuse and affect health; public or paid collection      | on        |
| Custom venues and franchises      | Covered by generic hourly venue services                                                                     | off (ROI) |

### Finance (金融)

| Mechanism                | What it does                                                                                   | Status |
| ------------------------ | ---------------------------------------------------------------------------------------------- | ------ |
| Town bank                | Deposits and loans repaid daily from the account; the mayor can change the public bank's terms | on     |
| Private credit           | Loans, goods-secured loans, mortgages with liens; creditors enforce on default                 | on     |
| Claim assignment         | Registered transfer of a claim to another creditor                                             | on     |
| Public debt              | Bond proposal, issuance, outside placement and subscription                                    | on     |
| Insurance                | Work-injury and fire insurance; claims against recorded loss facts                             | on     |
| Insolvency               | Filing, review, plan vote, liquidation and distribution                                        | on     |
| Commercial banking stack | Credit money, liquidity window, deposit insurance and bank resolution (`metro-v4`)             | switch |

### Property and city-building (地产与城建)

| Mechanism               | What it does                                                                             | Status |
| ----------------------- | ---------------------------------------------------------------------------------------- | ------ |
| Street map              | Real county core and outskirts, street graph, walking time, parcels                      | on     |
| Transit and e-bikes     | Two bus lines with departures and fares; household e-bikes on the same road network      | on     |
| Land tenure             | Home titles, tenancies with real landlords, town land rent, residence-permit move rules  | on     |
| Home sales              | Sale agreements transfer titles                                                          | on     |
| Land grants and permits | Public land grants, development permits, building construction and move-in               | on     |
| Districts               | Three functional districts with monthly series (rent, turnover, commute, migrant labour) | on     |
| Fire and work injury    | Daily hazard settlement records losses                                                   | on     |

### Institutions and government (制度与政务)

| Mechanism                                                       | What it does                                                                                                    | Status |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------ |
| Popular will (民意)                                             | Mayor and judge elected one vote per household; petitions by a third of households force recall or repeal votes | on     |
| Mayor's powers                                                  | Tax, budget, payments, relief, subsidies, sector tax, commons rules, town rules, state-owned firms, bank terms  | on     |
| Town rules                                                      | Generic rule table (market days, stall fees, card stakes …) changed through one public act                      | on     |
| Sector tax and subsidies                                        | Monthly sector tax on sales; subsidies from named budget accounts                                               | on     |
| Constitutional measures                                         | Votes and decisions on constitutional measures                                                                  | on     |
| Public statistics                                               | Monthly macro statistics published to everyone                                                                  | on     |
| District administration, tiered public services, tax collection | The `metro-v4` institutions                                                                                     | switch |

### Justice (司法)

| Mechanism      | What it does                                                                                                        | Status    |
| -------------- | ------------------------------------------------------------------------------------------------------------------- | --------- |
| Cases          | Suits over an agreement, an obligation or a wrong; answer; named arbitrator or the elected judge rules; enforcement | on        |
| Court custody  | Seized goods held by the court and sold in stepped-down judicial auctions                                           | on        |
| Patent suits   | Unlicensed production runs can be detected and sued                                                                 | on        |
| Gray behaviour | Shoddy goods and illegal dumping that leave traces and can be reported (agreed design)                              | not built |

### Social ties and renqing (社会关系与人情)

| Mechanism                                                      | What it does                                                                                                                            | Status    |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Face-to-face speech                                            | Speech at a place is overheard by awake bystanders; whispers reach only the named person                                                | on        |
| Contacts                                                       | Exchange contacts in person, introductions by a mutual acquaintance, notices with contact info; private messages need a contact         | on        |
| Town square                                                    | Public board in the square app                                                                                                          | on        |
| Households                                                     | Opening partners and kin registered; shared-expense agreements; advancing money to family                                               | on        |
| Renqing customs (人情往来)                                     | Banquets for weddings, births, school, moving, birthdays and funerals; invitations; gift money and a favour ledger; marriage agreements | on        |
| Recent encounters                                              | Who one has met lately, and where                                                                                                       | on        |
| Typed appointments, group chats, following, paid subscriptions | Speech and agreements already cover these                                                                                               | off (ROI) |

### Daily life and leisure (日常生活与休闲)

| Mechanism         | What it does                                                                                                 | Status                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Body              | Satiety, energy and health; eating and sleeping restore them                                                 | on                                                   |
| Living needs      | Clothes, shoes, furniture, appliances and sundries wear out over their service lives                         | on                                                   |
| Clinic and school | Town clinic staffed by its doctor and nurse (fees to the treasury); study raises education                   | on                                                   |
| Leisure           | Free gatherings (square dancing, walks), small-stake card tables bounded by town rule, hourly venue services | on                                                   |
| Childhood         | Guardians pay a daily keep for children; child minds wake on a light budget; working-age rules               | on (coarse: no-mind children's bodies not simulated) |
| Life course       | Ageing on a life table, retirement pensions, births by mutual consent (on a compressed growth clock)         | on                                                   |

### Multi-town and population flow (多镇与人口流动)

| Mechanism               | What it does                                                                                                                                            | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Migrant labour          | Outsiders come to work in town                                                                                                                          | on     |
| Naturalization          | Migrants claim residence after residence and work conditions                                                                                            | on     |
| Working away (外出务工) | Residents go to outside destinations at 2024 wages and costs, send money home, return, visit home before festivals                                      | on     |
| Civilization            | Towns linked by envelopes: trade at landed price with freight and capacity, migration, gazettes (`civ init --preset civilization-2024-g2-v2` or `-x10`) | switch |

### Observation and the fishbowl (观察与鱼缸)

| Mechanism          | What it does                                                                                                                            | Status |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Society observer   | Read-only `society-observe`: live map and foot traffic, timeline scrub, five-sector money flow, brain layer, resident cards, town atlas | on     |
| Day atlas          | Every resident's or parcel's day as committed entries with commit-exact scrubbing ([`specs/ATLAS_DAY.md`](specs/ATLAS_DAY.md))          | on     |
| Observer isolation | Separate observer token; no write route; analysis never reaches residents                                                               | on     |

### Operations and tools (运行与工具)

| Mechanism     | What it does                                                                                                                                                                                          | Status |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| Wake window   | Scheduler moves the clock while wakes run, with opening spread and same-instant ordering                                                                                                              | on     |
| Model gateway | One slot pool per process, adaptive concurrency, RPM limits, hedged requests, several weighted endpoints                                                                                              | on     |
| Journal tools | `verify-journal`, `recover-journal`, `replicate` (read replica)                                                                                                                                       | on     |
| Lab           | `fork`, `fork-at`, `replay-bench`, `ablation-bench`, `memory-exam-v2`, `decision-trace`, `diversity-report`, `milestone-brief`, `scorecard`, `vitality`, `metrics`, `diagnostics`, `lab`, `intervene` | on     |

### Known gaps

These switches are on in `county-g2` but are not wired yet. The wiring gate registers them as known
gaps: residents cannot reach them from menus or tools, so they have no effect in a run.

- `skill-tiers-v1`: W1 skill tiers; generation-2 work never builds them.
- `attribute-space-v1`: quality attribute batches and consumption experience; no production caller.
- `definition-audit-v3`: the attribute-space audit runs only in tests and calibration, not when a
  town is founded.
- `presence-service-v2`: reserved in-person services; not in any generation-2 menu.
- `attestations-v1`: public attestations; not in any generation-2 menu or tool.
- `society-report-v1`: the monthly observer report; no production caller.

The reasons, and the table of mechanisms deferred by ROI, are in `gen2FeatureWiringGate.ts`.

## Quick start

Node.js 22.12+, Corepack and pnpm 10.12.4.

```sh
corepack enable
pnpm install
pnpm --filter @aivilization/residents... build
```

Real residents need an OpenAI-compatible endpoint:

```sh
export AIVILIZATION_LLM_ENDPOINT=https://example.invalid/v1   # or --endpoint
export AIVILIZATION_LLM_API_KEY=your-key
export AIVILIZATION_LLM_MODEL=your-model                      # or --model

# the 40-resident fishbowl: 16 households, paired rival shops, opening debts and an old dispute
pnpm residents init --root .local/open-residents/fishbowl --profile county-g2 --count 40 --seed s1
pnpm residents run  --root .local/open-residents/fishbowl --mode free --turns 6

# watch it (read-only; prints a one-time observer token), then open http://127.0.0.1:4321/ui/society
pnpm --filter @aivilization/server... build
node apps/server/dist/localRuntimeTownCliMain.js society-observe --root .local/open-residents/fishbowl

pnpm residents --help          # every operator command and flag
```

- `--count 150` or `--count 300` founds the full county opening. For three linked 100-person towns:
  `pnpm residents civ init --root DIR --preset civilization-2024-g2-v2`, then `civ run` advances them
  epoch by epoch.
- A town's content is a `TownDefinition`: `pnpm residents definition show v0 > my-town.json`, then
  `init --definition my-town.json`. Features are chosen when a town is founded.
- Per-turn traces (messages, tool calls, token usage, timings) are written under `DIR/agent/<id>/`.
  They show what the model saw and wrote; only committed events establish what happened.
  `--mode free` (no scenario goals) and `--mode verification` (prompted acceptance) are different
  evidence.
- Gateway options: `AIVILIZATION_LLM_MAX_CONCURRENCY`, `_MIN_CONCURRENCY`, `_TARGET_LATENCY_MS`,
  `_MAX_RPM`, `_HEDGE_QUANTILE`, `_HEDGE_MIN_SAMPLES`, `_MAX_ATTEMPTS`, `_TIMEOUT_MS`, `_EXTRA_BODY`
  (JSON), `_SESSION_FIELD`, `_SESSION_HEADER`, `_MAX_BACKPRESSURE_MS`,
  `AIVILIZATION_LLM_ENDPOINTS` (JSON array of `{endpoint, maxConcurrent, weight}`). Compaction
  thresholds are `AIVILIZATION_RESIDENT_*` (see `run` in `--help`).
- One writer per town directory: stop `serve` or the daemon
  (`node apps/server/dist/localRuntimeTownCliMain.js resident-society --root DIR --port 4320`) before
  another CLI writer. The directory holds credentials and private resident records and is ignored by
  Git; never give the admin token in `credentials.json` to a resident.
- `node apps/residents/scripts/town-throughput.mjs` estimates wall time per simulated day from a
  model's latency or token rates; `scripts/bench-scheduler.mjs` measures slot use with scripted
  residents.
- `--driver opencode` keeps OpenCode as a comparison driver.

## Development

```sh
pnpm check              # typecheck + tests (CI also runs the sharded loop audit)
pnpm verify:residents   # build the residents CLI and run the generation-2 loop audit
pnpm build              # every package and app, topologically sorted
pnpm fix                # prettier --write + eslint --fix

pnpm --filter @aivilization/worker exec vitest run src/tickRunner.test.ts   # one file
pnpm --filter @aivilization/residents verify:<feature>                      # compiled-CLI acceptance scripts
```

Tests are colocated `*.test.ts`, and cross-package imports resolve to source, so tests need no build.
[`AGENTS.md`](AGENTS.md) holds the judgment rules automated checks cannot catch;
[`CLAUDE.md`](CLAUDE.md) is a short orientation.

## Repository map

- `packages/sim-core`: append-only JSONL stores, snapshots, checkpoints, deterministic RNG, replay,
  content-addressed IDs, integer money.
- Domain packages (pure decisions and appliers): `economy`, `enterprise`, `credit`, `agreements`,
  `society`, `commerce`, `collaboration`, `information`, `governance`, `industry`, `services`,
  `materials`, `premises`, `knowledge`; `authority` for principals and resource-control handover.
- `packages/content`: data, not logic. It holds the town definitions, including
  `countyTown2024G2` and `civilization2024G2`.
- `packages/world`: commands → events → projection; cross-aggregate orchestration.
- `packages/agent-runtime`, `memory`, `llm`: the planning cycle, memory and model clients (including
  the model gateway).
- `packages/observability`: traces, validation, metrics, the read-side published language.
- `apps/worker`: runtime engine; `src/openSociety/` is the open-resident society. `apps/residents`:
  resident agent, HTTP/CLI adapter, lab tools. `apps/web`: observatory and the `/ui/society` viewer.
  `apps/api`, `apps/server`: HTTP/SSE and the composition root.

## Origins: the paper-era runtime

The project began as a ground-up reconstruction of the mechanisms in _AIvilization v0: Toward
Large-Scale Artificial Social Simulation with a Unified Agent Architecture and Adaptive Agent
Profiles_ (hierarchical planning, dual-process memory, AMM market, survival town). That canonical
runtime still ships in `apps/server` with its observatory, access control, soak and paper-evidence
pipelines. Reproducing the paper's numbers is no longer a goal, but its evidence-class discipline
still governs all claims.

- [`apps/server/README.md`](apps/server/README.md): running the canonical town, access
  control, provenance, soak evidence, market datasets and planner ablations (moved from this README).
- [`docs/PAPER_ALIGNMENT_MATRIX.md`](docs/PAPER_ALIGNMENT_MATRIX.md): the bootstrap milestone record
  and the four evidence classes.
- [`docs/SURVIVAL_TOWN_EXPERIMENT.md`](docs/SURVIVAL_TOWN_EXPERIMENT.md),
  [`docs/Aivilization-paper/AIVILIZATION.md`](docs/Aivilization-paper/AIVILIZATION.md).

## Project documents

- [`specs/SOCIETY_ARCHITECTURE.md`](specs/SOCIETY_ARCHITECTURE.md): the agreed architecture of the
  society (revisable agreement).
- [`specs/SOCIETY_STATUS.md`](specs/SOCIETY_STATUS.md): per-facet status, switch and evidence class.
- [`specs/SOCIETY_GEN2.md`](specs/SOCIETY_GEN2.md): the generation boundary and the `gen2` part of a
  definition; [`specs/README.md`](specs/README.md) lists every live spec.
- [`docs/CITY_MECHANISM_GAP_ANALYSIS.md`](docs/CITY_MECHANISM_GAP_ANALYSIS.md): the roadmap toward a
  Cities: Skylines-class simulation.
- [`docs/SCIENTIFIC_LIMITATIONS.md`](docs/SCIENTIFIC_LIMITATIONS.md): evidence, causality, compute and
  scaling boundaries.
- [`docs/FRONTEND_SYSTEM.md`](docs/FRONTEND_SYSTEM.md), [`docs/OPERATIONS_SLOS.md`](docs/OPERATIONS_SLOS.md),
  [`docs/DEPLOYMENT_AND_RECOVERY.md`](docs/DEPLOYMENT_AND_RECOVERY.md).

## Contributing

Contributions are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the ground rules,
development setup and where to start. Notable changes are tracked in [`CHANGELOG.md`](CHANGELOG.md).

## License

[Apache-2.0](LICENSE) © the AIvilization Town contributors.
