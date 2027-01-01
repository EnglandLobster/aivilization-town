# CLAUDE.md

Orientation: what this is, how to run and push it, where things are. How to judge a change is in
`AGENTS.md`; read it before changing code.

## What this project is

AIvilization Town is an open, living AI world: autonomous LLM-driven residents who plan, work, trade
and form a society, growing toward a Cities: Skylines-class simulation. This repository is the
simulation backend and its read-only viewer.

- `specs/SOCIETY_ARCHITECTURE.md` (Chinese): the agreed architecture. Read it before proposing or
  changing a resident mechanism. It is revisable: when work shows it is wrong, change it and tell the
  owner.
- `specs/SOCIETY_STATUS.md`: status and evidence class per facet. `specs/README.md` lists the rest.

## Commands

Node.js 22+, pnpm 10.12.4 (`corepack enable`, then `pnpm install`).

```sh
pnpm check        # what you changed: lint, type check, changed tests. Before every push
pnpm build        # every package and app
pnpm fix          # prettier --write and eslint --fix (the pre-commit hook does this for staged files)
pnpm --filter @aivilization/worker exec vitest run src/openSociety/ebike.test.ts   # one test file; no build needed
pnpm --filter @aivilization/worker exec vitest run -t "roll-forward"        # by test name

# The two below run the compiled code: pnpm build first.
pnpm verify:loops                                           # --loop ID, --side-by-side N, --show prints every call
pnpm --filter @aivilization/residents verify:rehearsal      # --seeds a,b --hours 48, --watch RESIDENT; --month crosses a month's end; --towns 3 plays towns that trade
pnpm --filter @aivilization/residents verify:rehearsal --books DIR   # what fell due by the day, month and term in a stopped town (or several), what of it happened, and where the money went
pnpm --filter @aivilization/residents verify:chaos          # by hand, not in CI: many short random lives held to a few laws; --seed b --lives 40; --play FILE lives one again
pnpm --filter @aivilization/residents verify:orphans        # after those two: what no offline town ever did (never-offline.mjs says why)
```

The development machine is shared and has 28 GB: run one heavy command at a time (build, check, tests,
loops, rehearsal), look at `free -h` first and wait while less than 10 GB is available. Sessions have
been killed for memory. CI runs everything, side by side; here you run what your change touches.

## Pushing

1. Commit in small steps.
2. `pnpm check` runs only the tests you changed. Most red runs were a test elsewhere, and these take
   under a minute: `pnpm exec vitest run --maxWorkers=2 packages/* apps/residents/src/toolHints.test.ts apps/residents/src/residentAgentTools.test.ts apps/worker/src/openSociety/aiNative`.
   Only if you changed money, time, tools, or anything a resident reads: `pnpm build`, the loops it
   touches (`pnpm verify:loops --loop ID,ID`) and one rehearsal (`verify:rehearsal --seeds a`). The
   rest is CI's.
3. `git fetch && git rebase origin/main`. Others push to main too: never force-push, never overwrite
   their changes.
4. `git push origin HEAD:main`, then `gh run watch` until CI is green. If it is
   red, fix it at once: a short red costs less than a full check here.

Before a real-model run, on new seeds: `verify:chaos --seed s` (a few minutes), then
`verify:rehearsal --seeds s,t --hours 72`, and `verify:rehearsal --seeds s --month --residents 100`: only
a town of 100 and more has its own power station and waterworks, which CI's towns do not.

## Running the town

The resident society (`apps/residents`). A model run needs `AIVILIZATION_LLM_ENDPOINT`,
`AIVILIZATION_LLM_API_KEY` and `AIVILIZATION_LLM_MODEL`; `--brain heuristic-v2` runs without a model.

```sh
pnpm --filter @aivilization/residents... build
pnpm residents init --root .local/open-residents/my-town --count 40    # 40 to 300
pnpm residents run --root .local/open-residents/my-town --turns 6
pnpm residents audit --root .local/open-residents/my-town    # the books, and the replay
pnpm residents --help
```

A real-model run of some days goes through `apps/residents/scripts/live-town.mjs` (`start` prepares
and runs, `status`, `stop`, `archive`; usage at its top): one town or several that trade (`--towns 3`),
program without `node_modules`, the run's environment in one file (`deploy/runtime.env.example`: one
address, key by file, concurrency, compaction, token limit), a day limit. At each day's end it checks the books, the replay and the
ledger between towns and writes the story. Everybody thinks through that one address: it chooses who
answers, queues and limits; a request it cannot answer now waits alone. A refused key or an unnamed model
ends the run. Walk it without a
model first: `scripts/offline-model.mjs`. Or let program
residents live the first weeks: `live-town.mjs prepare --towns 3`, `verify:rehearsal --living --towns 3 --at
DIR/town --hours H`, and `start` goes on from there. `pnpm residents story --root TOWN --out PAGES` writes the days for
people to read.

Ordinary households live in the town beside the residents and build by rules, without a model
(architecture 4.6). `pnpm residents tap --root TOWN --to 0.3` turns down what they buy of residents;
`pnpm residents road --root TOWN --points "x,y x,y"` lays a road, and they build along it.

One writer per town directory. It holds private
records and is git-ignored.

Watch three towns together in the browser, read-only, while they run or after: `apps/server/README.md`. What a run reads from its environment: `deploy/runtime.env.example`.

## Where things are

Dependencies point downward; `WORKSPACE_LAYERS` in `eslint.config.js` is the exact graph.

- `packages/sim-core`: ids, commands, events, deterministic random numbers, money, refusals.
- Domain packages (pure decisions and appliers): `authority`, `economy`, `enterprise`, `credit`,
  `agreements`, `society`, `commerce`, `information`, `governance`, `industry`,
  `services`, `materials`, `premises`, `settlement` (ordinary households, their houses, lots and roads),
  `traffic` (streets, way-finding, who is on them every hour and how fast one gets along).
- `packages/world`: commands → events → projection; orchestration in `handlers/`.
- `packages/content`: town definitions, data only. The current town is `countyTown2024G2`.
  Each town's map is generated in `countyTown2024G2/townMap` from its land, trades and name; how roads
  cut the land into lots and go on is `packages/settlement/src/land.ts`. What ground goes for in each
  spot and why: `packages/premises/src/landPrice.ts`, its numbers in `countyTown2024G2/landPrices.ts`.
  What people may have built is `houseTypes.ts` there: a new house type is one line in it and one model of the same id.
- How a firm did and why: what stopped its work and who went elsewhere is written down in `packages/world`
  (`firmBooks.ts`, `customBook.ts`, `custom.ts`) as it happens, `firmResults.ts` adds it up, and
  `apps/worker/src/openSociety/enterprise/firmWhy.ts` has the words, for the owner and the web page alike.
- `packages/agent-runtime`, `memory`, `llm`: tool contract, memory, model clients and gateway.
- `packages/observability`: the published read-side types.
- `apps/worker`: the runtime; `src/openSociety/` is the resident society.
- `apps/residents`: resident agent, CLI, the loop check (`src/verifyLoops.ts`, and `everyAct.ts` for what
  people seldom do), the rehearsal and the chaos run (`src/chaos`). People of the rehearsal take their time
  and get calls wrong as models do (`src/rehearsal/thinkingTime.ts`, `slips.ts`). In loops and rehearsal
  every call is tried in the town first, right and in every way it can go wrong, and held against what was
  asked (`src/rehearsal/tryOut.ts`, which knows no tool by name).
- `apps/web`: the page of three towns. `apps/server`: serves it with what it reads.

Easy to get wrong:

- **Tools.** Residents have 30 tools: 28 in `apps/worker/src/openSociety/aiNative/toolContract.ts`, two
  memory tools in `apps/residents/src/residentAgentTools.ts`. Schema, validation and executor types all
  come from `TOWN_TOOLS`; `TOOL_ACTIONS` says which arguments each action takes. A new or changed tool
  needs schema, `TOOL_ACTIONS` (and `ARGUMENT_TIES`, where one argument needs or excludes another),
  executor and a step in a loop: `verify:orphans` is red for an act or argument nobody has used.
- **Words.** Results become `snake_case`, 元 and 第 N 天 HH:MM only in `aiNative/wireFormat.ts`; refusals
  become words only in `aiNative/refusals.ts`. Which good a name means is settled
  only in `aiNative/goodsMeant.ts`, before a tool runs; `industry/goodNames.ts` takes the mark off a
  made good's name in all a resident reads. `toolHints.test.ts` checks every call written in a hint.
- **Prompt cache.** The system prompt and tool table are one fixed prefix, the same for every resident
  and wake. What changes goes into the brief.
- **No switches.** A town has every mechanism; what differs between towns is its definition. What no
  town reaches is deleted with its tests and documents, not kept for later.
