# CLAUDE.md

Quick orientation for agents. The judgment rules automated checks cannot catch are in `AGENTS.md`
(read it before adding a domain concept); everything else is enforced by `pnpm check`.

## Engineering mindset

Core operating principles (see `AGENTS.md` §0):

- **Zoom Out & Theory of Constraints (TOC):** Guard against local overfitting and tunnel vision.
  Before designing or editing, step back to benchmark against how large-scale human societies work
  and the project's north star. Identify the tightest bottleneck capping global progress; do not
  over-polish or locally fit non-bottleneck details.
- **First-Principles Root-Cause Fix (no patches):** Sink every bug or blocker down to the
  underlying domain model to fix the true root cause. Whenever a fix would stack `if-else` bypasses
  in adapters/converters or stuff workarounds into error prompts, stop, fix the domain contract
  itself, and delete the old detour code.
- **Delete First + Shift Left (no v1/v2 compatibility layers):** When replacing a mechanism, tool
  layer, or contract, delete the old implementation, old dual-stack branches, old tests, and old
  hash pins first and replace in place. Never keep v1/v2 side-by-side compatibility shells just to
  appease obsolete tests.

## What this project is

AIvilization Town is an open, living AI world: a town of autonomous LLM-driven agents who plan,
work, trade and form a society, growing toward a Cities: Skylines-class simulation. It is a
simulation **backend**. The _AIvilization v0_ paper was the 0→1 scaffold; the live roadmap is
`docs/CITY_MECHANISM_GAP_ANALYSIS.md`. `../a16z-ai-town` and `../generative_agents` are references
only, not dependencies.

The **claim boundary** is the cultural rule (`AGENTS.md` §1, `docs/PAPER_ALIGNMENT_MATRIX.md`,
`docs/SCIENTIFIC_LIMITATIONS.md`): mechanism, executable pipeline, empirical reproduction and scale
claim are distinct evidence classes; only committed events establish that something happened.

`specs/SOCIETY_ARCHITECTURE.md` (Chinese) is the agreed architecture of the society: read it before
proposing or changing any open-resident mechanism. It is the current agreement, not a fixed
standard: when work shows it is wrong, revise it, say so in the commit and to the owner, and record
agreements as plain consensus. `specs/SOCIETY_STATUS.md` is the per-facet status (flag, evidence
class); update its rows whenever a package merges. `specs/README.md` lists the other live specs.

## Commands

Node.js 22+, Corepack, pnpm 10.12.4 (`corepack enable`).

```sh
pnpm install
pnpm check        # typecheck + test (CI also runs prettier --check, eslint --max-warnings=0, and sharded verify:loops)
pnpm build        # every package/app, topologically sorted
pnpm fix          # prettier --write . && eslint --fix .
pnpm format       # prettier --write .
pnpm format:check # prettier --check .
pnpm verify:loops # run the sharded/full gen2 loop check (apps/residents/src/verifyLoops.ts)
pnpm --filter @aivilization/residents verify:rehearsal --seeds a,b --hours 72  # before a real-model run; needs a build
pnpm verify:residents  # build the residents CLI and run the gen2 loop check

pnpm --filter @aivilization/worker exec vitest run src/tickRunner.test.ts   # one file
pnpm --filter @aivilization/worker exec vitest run -t "roll-forward"         # one test name
```

Locally run `pnpm typecheck`, lint and the test files you touch. Tests are colocated
`*.test.ts`; cross-package imports resolve to source (`vitest.workspace-aliases.ts`), so tests need
no build.

## Running the town

`apps/server` is the composition root and owns the canonical CLIs. Provider mode needs an
OpenAI-compatible endpoint; deterministic mode is for local mechanism work and is explicit:

```sh
pnpm --filter @aivilization/server dev                     # deterministic, 127.0.0.1:3000
pnpm --filter @aivilization/server start -- --help         # profiles, modes, ports, roots, seeds
```

State lives under `.aivilization/runtime/` unless `--root-dir`. The paper-evidence and operational
CLIs fail closed unless their source run is stopped and manifest-bound; read
`apps/server/README.md` before invoking them.

Open-resident society (`apps/residents`, `pnpm residents …`): `AIVILIZATION_LLM_ENDPOINT`,
`AIVILIZATION_LLM_API_KEY`, `AIVILIZATION_LLM_MODEL` (or `--endpoint`/`--model`).

```sh
pnpm --filter @aivilization/residents... build
pnpm residents init --root .local/open-residents/my-town --count 40   # the whole county; --definition FILE.json
pnpm residents definition show v0 > my-town.json                     # start a definition from v0
pnpm residents run --root .local/open-residents/my-town --mode free --turns 6
pnpm residents serve --root .local/open-residents/my-town --port 4320  # admin token in credentials.json
pnpm --filter @aivilization/residents verify:<feature>               # compiled-CLI acceptance scripts
```

One writer per town directory: stop `serve`/daemon before another CLI writer. Town directories hold
credentials and private records (git-ignored). Features are chosen when a town is founded; existing
towns are never upgraded implicitly.

## Architecture map

Dependencies point downward; `WORKSPACE_LAYERS` in `eslint.config.js` is the exact graph.

- `packages/sim-core`: event sourcing primitives (append-only JSONL stores, snapshots, checkpoints,
  partitions, deterministic RNG, replay, content-addressed IDs, source fingerprinting).
- `packages/authority`: principals and resource-control handover primitives.
- Domain packages (pure decisions + appliers): `economy`, `enterprise`, `credit`, `society`,
  `commerce`, `collaboration`, `information`, `governance`, `materials`, `premises`, `knowledge`.
- `packages/content`: data, not logic: the frozen v0 `TownDefinition` and its tables.
- `packages/world`: commands → events → projection; cross-aggregate orchestration
  (`handlers/` by domain area; `agentActions.ts` is only the dispatch seam).
- `packages/agent-runtime`, `memory`, `llm`: the canonical planning cycle, memory, model clients
  with deterministic fallbacks.
- `packages/observability`: traces, validation, paper metrics, the read-side published language.
- `apps/worker`: the runtime engine (ticks, agent cycles, partitions, simulation-wide authority) and
  `src/openSociety/` for open residents. `apps/api`: HTTP/SSE handlers and access control.
  `apps/residents`: resident HTTP/CLI/driver adapter. `apps/web`: React + PixiJS observatory
  (contract: `docs/FRONTEND_SYSTEM.md`). `apps/server`: composition root.

Facts that are easy to get wrong:

- **The town definition is data.** Goods, recipes, occupations, terms, map, founding population and
  every feature's calibration form one versioned, content-addressed `TownDefinition`
  (`packages/world/src/townDefinition.ts`). Domain functions get catalogs as arguments; appliers never
  consult them. Any change to today's content is a new definition id
  (`specs/TOWN_DEFINITION_REFACTOR.md`).
- **One society across partitions.** `simulation-wide-authority-v1` (`simulationWideAuthority.ts`)
  is on by default: a lease-fenced, hash-chained global ledger settling trades, cross-owner
  conversations and ownership transfer. Only the single-process file-backed path is verified; read
  `docs/PAPER_ALIGNMENT_MATRIX.md` before touching authority, materializer or recovery code.
- **Open residents** (`resident-agent-v2`, `residentAgent.ts`): no candidate-action menu. Exactly
  **26 `snake_case` single-responsibility Coding-Agent-Native tools** (24 town tools in
  `apps/worker/src/openSociety/aiNative/toolContract.ts`, two memory tools in
  `apps/residents/src/residentAgentTools.ts`:
  `query_table`, `recall_memory`, `remember_note`, `go_to`, `eat_or_use`, `sleep_or_rest`,
  `health_or_study`, `work_shift`, `outwork_trip`, `manage_habit`, `wait_until`, `speak_or_post`,
  `transfer_pay`, `market_buy`, `market_sell`, `port_or_intertown_trade`, `fulfill_order`,
  `job_employment`, `manage_enterprise`, `set_shop_policy`, `propose_agreement`,
  `respond_agreement`, `manage_property`, `bank_account`, `civic_governance`, `court_case`; plus
  debug-only `submit_feedback` when `AIVILIZATION_RESIDENT_FEEDBACK` is enabled); a static tools
  array for the provider cache; one continuing conversation per resident with a brief appended on
  wake and in-place soft compaction past a token threshold.
- **One tool contract, owned by the Worker.** The model's schema, the validator
  (`toolArguments.ts`) and the executors' argument types all come from `TOWN_TOOLS`; residents
  forward name and arguments unchanged. There is no translation layer: never add one. `TOOL_ACTIONS`
  says which arguments each action needs and can use; anything else is refused by name, never
  dropped. `wireFormat.ts` is the only place where results become `snake_case`, 元 and 第 N 天 HH:MM;
  `aiNative/refusals.ts` the only place where a refusal becomes words. A refusal is typed where it is
  made: `refusal('code', facts)` with the code listed in that package's `refusals.ts`
  (`RefusalCatalog`); an unlisted code or a code without words does not compile. Decisions carry it
  as `RefusalReason`; never build one into a string or parse one out of it (`refusedFor` reads it). Adding or changing a tool =
  schema + `TOOL_ACTIONS` + executor + `verifyLoops.ts` coverage. `rehearsal/` (`verify:rehearsal`)
  lives days in the real town without a model: residents who do what they are told, every brief,
  receipt and table held against the committed state. A false alarm means its rule is wrong: fix the
  rule, never list an exception; a true one is fixed where the words or the facts are made. `toolHints.test.ts` checks every
  tool call written in any hint or prompt, and that a Chinese sentence names nothing outside the
  contract; `brains.test.ts` calls every action at random. The open society
  persists to its own single-writer journal, not the canonical partition authority.
- **Experimental features** register once in `apps/worker/src/experimentalFeatures.ts` (one spec
  row drives CLI, manifest and policies) plus their terms in the definition's `features` part and a
  line in `deploy/systemd/runtime.env.example`. Default-off until evidence promotes them.
- Prefer **Delete First** in-place replacement over stacked v1/v2 compatibility layers: delete
  obsolete code, tests, and hash pins cleanly whenever a tool surface or contract is replaced.
