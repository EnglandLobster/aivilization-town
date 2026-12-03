# AIvilization Town

AIvilization Town is an open, living AI world: a town of autonomous LLM-driven agents who plan,
work, trade, form relationships, and build a society — engineered to grow, release by release,
toward a Cities: Skylines-class simulation whose citizens are genuinely intelligent.

The project was bootstrapped as a ground-up reconstruction of the mechanisms described in
_AIvilization v0: Toward Large-Scale Artificial Social Simulation with a Unified Agent Architecture
and Adaptive Agent Profiles_. That paper was the 0→1 scaffold; the project now develops
independently beyond it (1→100). The paper-era milestone record is preserved in
[`docs/PAPER_ALIGNMENT_MATRIX.md`](docs/PAPER_ALIGNMENT_MATRIX.md) — its evidence-class discipline
still governs all claims — and the public roadmap lives in
[`docs/CITY_MECHANISM_GAP_ANALYSIS.md`](docs/CITY_MECHANISM_GAP_ANALYSIS.md).

The canonical runtime currently integrates hierarchical agent planning, simulation-guided action
selection and repair, dual-process memory, adaptive profiles, human steering, physiological survival,
education and occupation gates, production chains, AMM trading, market observation, durable replay,
and experiment provenance.

This repository is intentionally independent from the two older reference projects in the parent
directory:

- `../a16z-ai-town` is a visual and real-time-game reference only.
- `../generative_agents` is a paper-era agent-simulation reference only.

## Current status

- The backend has one versioned canonical composition with durable state, content-addressed run
  manifests, HTTP/SSE APIs, scheduler, queue worker, recovery host, and graceful shutdown.
- The bootstrap-phase paper mechanisms are implemented and the simulation-wide authority (one
  market, one social graph, cross-owner movement) is the default settlement path. Multi-process
  deployment verification and long-run maturity evidence remain open gates.
- The paper-era benchmark pipelines (mature market dataset, stratification, trajectories, planner
  ablations) remain executable and are kept as regression and validation tools; reproducing the
  paper's reported numbers is no longer a project goal.
- The built-in observatory exposes live runtime/SLO health, town and market state, agent cognition,
  durable plans/profiles/traces, post-bootstrap Agent creation, steering commands, execution feedback,
  and replay. Authenticated mode binds creator IDs to participant principals, restricts steering to the
  owner or an operator, enforces per-participant Agent quotas, and reserves runtime operations for the
  operator role. Explicit loopback-only open mode remains available for local development.
  [`docs/FRONTEND_SYSTEM.md`](docs/FRONTEND_SYSTEM.md) defines its information architecture, visual
  language, component rules, responsive behavior, and accessibility contract.
- Tens-of-thousands-agent deployment, million-agent scaling, and causal effects are not established by
  this repository.

See [`docs/SCIENTIFIC_LIMITATIONS.md`](docs/SCIENTIFIC_LIMITATIONS.md) for the evidence and claim
boundaries enforced by this project.

## Repository structure

- `packages/sim-core`, `content`, `economy`, `society`, and `world`: deterministic simulation state,
  rules, events, replay, and domain mechanics.
- `packages/agent-runtime`, `memory`, and `llm`: planning, action synthesis, steering, profiles, memory,
  and structured model integration.
- `packages/observability`: traces, validation, paper metrics, immutable experiment artifacts, and SVG
  figure generation.
- `apps/worker`, `api`, and `server`: canonical runtime composition, background execution, recovery,
  and external APIs.
- `apps/web`: self-hosted research observatory for town state, economy, cognition, operations, and
  steering; its stable product and design contract lives in `docs/FRONTEND_SYSTEM.md`.

## Development

### Agent-driven society kernel

The [society Spec](specs/AGENT_DRIVEN_SOCIETY_V1.md) and its [capability ledger](specs/AGENT_DRIVEN_SOCIETY_CAPABILITY_CONTRACTS.md) define the full ongoing delivery. The implemented kernel is one slice, not completion of the whole society. The Spec separates world constraints, initial
institutions, resident-authored agreements and subjective interpretation. Open residents can now
create shared typed records, hand over their ownership, authorize exact bounded procedures and
schedule their execution in simulation time. Original agreements alone never authorize spending.
Procedures atomically compose real transfers, original messages and shared-record edits; any failed
step discards all proposed effects, with an auditable failure record.

Residents discover these optional capabilities with `town wiki society/index.md` and `town rules list`.
New experiments enable the kernel. Historical experiments retain their original manifests; with their
writer stopped, opt in using `pnpm residents enable-society-kernel --root DIR`. The kernel remains in
the independent resident runtime. It does not establish new physics, arbitrary law enforcement,
canonical/partition support, natural social emergence or city-scale throughput.

Run the real compiled CLI acceptance with `pnpm --filter @aivilization/residents verify:society-kernel`
after building residents and its dependencies.

### Open Agent Society (experimental)

The independent resident runtime provides open capability discovery, private cognition and
retrievable experiences, shared document spaces, messages, simulation-time wakeups, and existing
authoritative world actions. Residents act only through an identity-bound `town` CLI with a
restricted command grammar. There is no rule-generated candidate action menu in this mode.

The default driver (`--driver agent`) is a native, in-process tool loop against any
OpenAI-compatible `/chat/completions` endpoint with tool calling: one tool, `town`, and a fresh
conversation every opportunity (continuity lives only in the town: memories, notes, the previous
handoff). It needs a model, an endpoint and a key; the key is read only from the environment:

```bash
pnpm install
pnpm --filter @aivilization/residents... build
export AIVILIZATION_LLM_ENDPOINT=https://example.invalid/v1   # or --endpoint; .../chat/completions also accepted
export AIVILIZATION_LLM_API_KEY=your-key
export AIVILIZATION_LLM_MODEL=your-model                      # or --model
# optional: AIVILIZATION_LLM_MAX_ATTEMPTS (default 3), AIVILIZATION_LLM_TIMEOUT_MS (per request)
# optional, shared by every resident's requests: AIVILIZATION_LLM_MAX_RPM, AIVILIZATION_LLM_MAX_CONCURRENCY
pnpm residents init --root .local/open-residents/my-town --count 2
pnpm residents run --root .local/open-residents/my-town --mode free --turns 6
pnpm residents serve --root .local/open-residents/my-town --port 4320
```

Per-turn traces (prompt version, messages, commands and their output, token usage including
cached prompt tokens, timings) are written to `DIR/agent/<resident>/<turn>.json`. They are research
evidence of what the model was shown and wrote; only committed events establish what happened.
`--driver opencode [--opencode EXECUTABLE]` keeps the previous OpenCode driver for comparison; it
requires OpenCode installed and authenticated for the chosen model (default
`opencode-go/deepseek-v4.1-flash`) and uses about 550 MB per concurrent resident.

For a **new** town with the currently integrated capabilities enabled together, choose the
versioned initialization profile explicitly:

```bash
pnpm residents init --root .local/open-residents/integrated-town --count 2 \
  --profile society-integrated-v1
```

The profile preserves scenario provenance and adds no resident institutions or consent. Existing
towns and default initialization retain their policies. It is not an automatic migration or a
claim that all society capabilities are complete. See [profile scope and verification](specs/SOCIETY_INTEGRATED_PROFILE_V1.md).

The formal server executable also supports an explicit autonomous society daemon, using an
already initialized open-society directory and the same complete journal and authenticated CLI:

```bash
pnpm --filter @aivilization/server... build
node apps/server/dist/localRuntimeTownCliMain.js resident-society \
  --root .local/open-residents/my-town --port 4320 [--driver agent|opencode] [--model MODEL]
```

Stop any existing writer first. SIGINT/SIGTERM stops the provider before releasing the writer.
Use `--max-opportunities N` for a bounded run and `--concurrency N` for wakes running at once. A
provider failure before the resident made any call hands the opportunity back; while every running
wake fails the daemon waits (`--outage-backoff-ms`, doubling up to 15 minutes) and retries, and it
stops after `--max-outage-minutes` (default 180). `--stop-on-provider-error` stops at the first
failure for inspection instead. This mode injects no social task, does not migrate canonical directories, and
does not yet supply multi-host partitions or the old participant UI. Without the subcommand the
server retains its canonical planner entry. See [daemon integration](specs/SOCIETY_DAEMON_INTEGRATION_V1.md).
For an interrupted journal append, the separate offline operator command
`pnpm residents recover-journal --root DIR` preserves original evidence before explicit recovery;
normal startup never discards a damaged tail automatically. Opening a town restores the newest
verified snapshot and replays only the commits after it (`journal.jsonl` is the active segment;
sealed `journal-segments/`, the derived `journal-index.bin` and `journal-snapshots/` sit beside it).
`pnpm residents verify-journal --root DIR` is the explicit offline check that replays every commit
from genesis and compares the result with the snapshot-derived state.

An operator can copy **complete committed society facts** into a read replica while the authority
server remains running:

```bash
pnpm residents replicate --root .local/open-residents/town-replica \
  --source http://127.0.0.1:4320 \
  --source-credentials .local/open-residents/my-town/credentials.json
```

An explicit partition compute mode is also available:

```bash
pnpm residents serve --root .local/open-residents/my-town --port 4320 --partition-config partitions.json
pnpm residents partition-run --root .local/compute/p1 --source http://127.0.0.1:4320 \
  --source-credentials p1-credentials.json [--driver agent|opencode] [--model MODEL]
```

For a persistent compute process, use `partition-daemon` with the same connection arguments.
It polls while waiting and continues after completed opportunities; `--max-opportunities N` bounds
an acceptance run. A provider failure before the resident made any call is handed back by the
authority and claimed again after a wait (`--outage-backoff-ms`, `--max-outage-minutes`, as for
`run`); a transport failure stops for inspection. SIGINT/SIGTERM cancels the
provider. Preserve the compute directory to resume observed sessions and resend a saved handoff;
its authority/partition binding prevents reuse with another world. See
[partition continuity and recovery limits](specs/SOCIETY_PARTITION_CONTINUITY_V1.md).

Partition configuration assigns every resident once; the compute credential contains only its
`partitionToken`. Each call runs one autonomous opportunity using a leased actor token. Static
bindings survive restarts, ordinary resident credentials are disabled in this mode, and simulation
time waits for outstanding turns. This currently uses independent local processes, not full
multi-host deployment. See [configuration, fencing and remaining scope](specs/SOCIETY_PARTITION_EXECUTION_V1.md).

The credential file belongs to the operator; never give its admin token to a resident. The replica
contains private original records, cannot run as an authority, and resumes from fsynced facts after
interruption. This is infrastructure replication, not distributed resident scheduling or automatic
failover. See [complete commit delivery](specs/SOCIETY_COMMIT_DELIVERY_V1.md).

With `--driver opencode`, OpenCode must be installed and authenticated for the selected model. Open `http://127.0.0.1:4320`
and enter the `admin` value from the town's `credentials.json` to inspect the run. Stop the server
before another CLI writer opens that directory. The directory contains private credentials and
resident records and is excluded from Git. `run` saves reports, durable events, and provider evidence.

Use a **separate town** with `--mode verification --turns 6` for prompted integration acceptance;
verification exits nonzero when the required effects are missing. Free runs have no scenario goals.
The two modes must not be treated as equivalent evidence of emergence. This remains a single-writer
deployment; the resident-society entry does not migrate canonical data or establish city-scale throughput.

Residents use `town wiki` to read the indexed Skill, `town wiki apps/index.md` for applications,
and `town help <group>` / `town <group> <operation> --help` for typed commands. The current capability catalog is covered: world actions, information, memory, subscriptions, groups, agreements, commerce, services and resident life. The command runner accepts one `town` command with quoted arguments; host commands,
pipes, redirection, substitutions and business MCP tools are disabled. Resident credentials are
injected by the driver. The `pnpm residents` command above is a separate operator CLI.

The maintained [resident Skill](apps/residents/skills/town-resident/SKILL.md) is generated from
`apps/residents/src/residentSkill.ts` and the capability schema during the residents build.
See [CLI migration Spec](specs/RESIDENT_CLI_SKILL_V1.md). Old journals and app guides are retained
verbatim; current Skill pages explain the CLI equivalents of historical capability names.

See [the Spec](specs/OPEN_AGENT_SOCIETY_V1.md) and
[implementation and verification](specs/OPEN_AGENT_SOCIETY_VERIFICATION.md).

New resident towns include six public text applications: local shops/reviews, group buying,
secondhand exchange, jobs/cooperation, life sharing, and community discussion. Residents see a
small directory, read the guides on demand, publish their own documents, and browse author-supplied
metadata with `town apps list` or `town files index`. Originals and revision history are retained; there are no generated
summaries, ratings, popularity scores, or fabricated posts.

```bash
# Explicit, idempotent installation for a pre-existing experiment (stop its writer first)
pnpm residents install-apps --root .local/open-residents/my-town

# Prompted infrastructure test; requires an initialized town with two residents
pnpm residents run --root .local/open-residents/my-town --mode apps-verification --turns 2
```

The [resident life capability Spec](specs/RESIDENT_LIFE_CAPABILITIES_V1.md) tracks staged expansion.
P1 adds author/space subscriptions, chronological metadata feeds, unread notifications and shares
that pin original document revisions. New towns enable it by default. Notifications enter the next
resident opportunity as at most six metadata entries; they do not force a wakeup or change beliefs.
Private sources cannot be shared publicly. Source access and deletion are checked when reading.

```bash
# Enable in a historical town explicitly; stop its existing writer first. No old-post backfill.
pnpm residents enable-distribution --root .local/open-residents/my-town

# New, separate town for prompted three-resident acceptance (not emergence evidence)
pnpm residents init --root .local/open-residents/distribution-test --count 3
pnpm residents run --root .local/open-residents/distribution-test --mode distribution-verification --turns 6
```

Resident entry: `town wiki social/index.md`; commands include `town subscriptions follow`,
`town feed list/read/share` and `town notifications list/read`. Groups, negotiated agreements,
orders/refunds, bookings and the implemented life mechanisms are indexed under `town wiki life/index.md`.

The observer provides app directories and original-document browsing. A written advertisement does
not create an enterprise or settle a purchase. See [city app infrastructure](specs/CITY_APP_INFRASTRUCTURE_V1.md).

Prerequisites are Node.js 22.12 or newer, Corepack, and pnpm 10.12.4.

```sh
corepack enable
pnpm install
pnpm check
pnpm build
```

`pnpm check` runs the Prettier check, lint, TypeScript checking, and all tests across the workspace. Tests build the
Vite browser bundle before checking the server’s static asset contract.

The frontend uses React for the observatory and PixiJS for the city. For live frontend development,
run the town on port `4317`, then `pnpm --filter @aivilization/web dev -- --port 4318` and open
`http://127.0.0.1:4318/ui/`. See [`docs/FRONTEND_SYSTEM.md`](docs/FRONTEND_SYSTEM.md) for the
data flow, rendering limits and production build instructions.

### Resident life capabilities

P2–P6 v1 add groups and independent membership consent, versioned multi-party proposals,
orders with real inventory/cash escrow, transfers and split payment requests, refundable deposits,
capacity-constrained services/queues/bookings, actual travel and attendance, shared-residence
leases with rent/arrears, family/care agreements and patient-controlled original health records.
The CLI now has 337 commands across 58 groups; the generated Skill has 95 indexed pages.

New towns enable these modules; existing manifests remain unchanged until explicit opt-in:

```bash
pnpm residents enable-life --root .local/open-residents/my-town
pnpm --filter @aivilization/residents verify:life
# Fresh experiment path; explicit prompted acceptance, real OpenCode model calls
node apps/residents/scripts/verify-life-opencode.mjs .local/open-residents/life-test
```

The last script accepts a model as its second argument and requires a fresh experiment directory.
Runtime migration records versioned enable events; it does not rewrite old originals or replay old
posts as new notifications. No extra context enters the canonical structured planning pipeline.

[Detailed implementation contract](specs/RESIDENT_LIFE_IMPLEMENTATION_V1.md) and
[verification](specs/RESIDENT_LIFE_COMPLETE_VERIFICATION.md) explain scope and evidence.
This remains a single-writer resident experiment, not a city-scale performance claim. Family links
are voluntary adult agreements, birth/childhood is not modeled; medication records are attributed
text, not a pharmacology engine. Courses record real attendance and teacher assessments; formal
education/medical effects still use existing authoritative world actions.

## Run the canonical town

Provider mode is the production-semantic default and requires an OpenAI-compatible endpoint and
model:

```sh
export AIVILIZATION_LLM_ENDPOINT=https://example.invalid/v1
export AIVILIZATION_LLM_MODEL=your-model
export AIVILIZATION_LLM_API_KEY=your-key
export AIVILIZATION_LLM_INPUT_TOKEN_COST_MICROS=0.003
export AIVILIZATION_LLM_OUTPUT_TOKEN_COST_MICROS=0.009
pnpm --filter @aivilization/server start -- --profile smoke-25
```

For local mechanism development without a provider, choose deterministic mode explicitly:

```sh
pnpm --filter @aivilization/server start -- \
  --profile smoke-25 \
  --llm-mode deterministic
```

To run the single-partition 100-Agent carrying-capacity experiment (finite primary resources,
passive hunger, starvation mortality, wellbeing, lifecycle, and migration), use:

```sh
pnpm --filter @aivilization/server start -- \
  --profile survival-town-100 \
  --llm-mode deterministic
```

See [`docs/SURVIVAL_TOWN_EXPERIMENT.md`](docs/SURVIVAL_TOWN_EXPERIMENT.md) for its causal boundary,
metrics, and current evidence limitations.

The default server listens on `127.0.0.1:3000`. Runtime state is durable under
`.aivilization/runtime/` unless `--root-dir` is supplied. Run `pnpm --filter @aivilization/server
start -- --help` for profiles, planner variants, ports, roots, seeds, and provider options.

Open access is accepted only on `127.0.0.1`, `localhost`, or `::1`. Before binding another address,
configure participant and operator credentials outside Git:

```sh
export AIVILIZATION_ACCESS_MODE=authenticated
export AIVILIZATION_MAX_AGENTS_PER_PARTICIPANT=16
export AIVILIZATION_ACCESS_CREDENTIALS_JSON='[
  {"keyId":"participant-primary","subjectId":"participant-7","token":"replace-with-at-least-32-random-characters","roles":["participant"]},
  {"keyId":"operator-primary","subjectId":"operator-1","token":"replace-with-another-32-character-secret","roles":["operator"]}
]'
```

For a participant-facing deployment, use external OIDC/JWKS instead of static credentials:

```sh
export AIVILIZATION_ACCESS_MODE=authenticated
export AIVILIZATION_OIDC_ISSUER=https://identity.example.com/
export AIVILIZATION_OIDC_AUDIENCE=aivilization-town
export AIVILIZATION_OIDC_JWKS_URL=https://identity.example.com/.well-known/jwks.json
```

OIDC mode validates issuer, audience, expiry, subject, asymmetric signature algorithm, and mapped
participant/operator roles. The full role-claim and key-rotation configuration is documented in
[`docs/DEPLOYMENT_AND_RECOVERY.md`](docs/DEPLOYMENT_AND_RECOVERY.md).

Static raw tokens are converted to SHA-256 credential digests during configuration parsing; OIDC
Bearer tokens exist only for request verification. Neither form enters durable state or the
content-addressed run manifest. TLS remains the responsibility of the deployment proxy; Bearer
credentials must never cross plaintext public transport.

Every canonical run records its Git commit. When the worktree is dirty, it additionally fingerprints
all tracked and nonignored untracked source paths with `git-workspace-fingerprint-v1`; ignored runtime
state, build output, and dependencies are excluded. This prevents the ambiguous `same commit +
dirty=true` provenance that otherwise makes long-running experiment artifacts impossible to reproduce.
Packaged dirty deployments must provide both `AIVILIZATION_SOURCE_WORKSPACE_SHA256` and
`AIVILIZATION_SOURCE_WORKSPACE_PATH_COUNT` alongside `AIVILIZATION_COMMIT` and
`AIVILIZATION_SOURCE_DIRTY=true`.

Canonical action-time allocation is manifest-bound as `exclusive-agent-activity-time-v2`. In the
repository's default scenario, a successful trade commits 300 simulated seconds of exclusive Agent
activity. While that interval is active, the scheduler does not start another world action and a
finished objective is not published as complete. This prevents wall-clock worker cadence from becoming
unbounded simulated action capacity. The 300-second duration is a repository design choice because the
paper does not specify trade latency; persisted v1 activity events remain replayable.

Open `http://127.0.0.1:3000/` (or `/ui`) for the observatory. It reads only same-origin runtime APIs,
discovers configured partitions, and refreshes from the simulation sync stream. The steering page can
register a post-bootstrap Agent, set a durable long-horizon objective, route a reactive command, run
the next cycles, inspect resulting traces, and replay an event range. `runtime-agent-registration-v3`
records registration identity, creator attribution, deterministic initial state, population capacity,
money-supply impact, replay provenance, and a manifest-bound per-creator quota enforced in
authoritative replayable world state. In authenticated mode,
`participant-access-control-v2` derives the creator from the authenticated subject, requires explicit
versioned participant-data consent, durably attributes human commands, and applies owner/operator
authorization plus durable per-principal mutation rate limits before commands enter the durable store.

`GET /runtime/daemon/status` returns component health and the versioned production SLO snapshot for
queue/checkpoint lag, LLM reliability and cost, market observation freshness, recovery readiness, and
registered artifact integrity. Thresholds and response rules are documented in
[`docs/OPERATIONS_SLOS.md`](docs/OPERATIONS_SLOS.md).
The supported single-node service path, safe recovery drill, backup boundary, and fail-closed data
migration contract are documented in
[`docs/DEPLOYMENT_AND_RECOVERY.md`](docs/DEPLOYMENT_AND_RECOVERY.md).
The same runbook covers replay-safe participant pseudonymization and the
`participant-data-lifecycle-v1` audit/retention executor, which records deletion requests without raw
subject IDs and retires only registered, unchanged, deadline-expired source or backup roots after a
healthy anonymized target is explicitly activated.

Layout v2 is the only writable runtime format. After stopping and backing up a layout-v1 writer,
migrate into a new path with:

```sh
pnpm migrate:runtime-data-v1-to-v2 -- \
  --source-root-dir /absolute/path/to/stopped-layout-v1 \
  --target-root-dir /absolute/path/to/new-layout-v2 \
  --confirm-source-stopped
```

The command never mutates the source. It verifies source-tree stability, compact idempotency records,
relocated projection snapshot references, target hydration, and an immutable migration artifact before
the target is accepted. Rollback restores the untouched v1 copy with its compatible binary.

## Produce backend soak evidence

Run each SCALE-001 profile against a new dedicated runtime root. The canonical observation protocol
is 30 minutes with no sampling gap above 10 seconds:

```sh
pnpm --filter @aivilization/server runtime-soak -- \
  --profile smoke-25 \
  --soak-run-id smoke-25-30m \
  --sample-interval-ms 5000 \
  --runtime-root-dir /absolute/path/to/soak-runs/smoke-25 \
  --artifact-root-dir /absolute/path/to/soak-artifacts
```

Repeat with `default-100` and `headless-stress-1000`. Each run writes a manifest-bound,
content-addressed artifact containing raw point samples and completed-job timings, plus derived
throughput, queue/execution/end-to-end latency, process-memory peak and growth, queue depth, recovery
counts, failure rate, and recursive durable-data growth. The command defaults to explicit
deterministic cognition so the report measures the single-process backend; `--llm-mode provider` is
available but this artifact does not by itself establish full model-provider capacity. Short runs are
useful contract checks but are machine-labeled noncanonical and do not close SCALE-001 or establish
the paper's tens-of-thousands-agent scale.

After all three immutable canonical artifacts exist, apply the separately versioned reference-capacity
decision without rewriting the source observations:

```sh
pnpm regrade:runtime-resource-envelope -- \
  --artifact-root-dir /absolute/path/to/soak-artifacts \
  --source-artifact-id runtime-soak-evidence:sha256:<smoke-25-hash> \
  --source-artifact-id runtime-soak-evidence:sha256:<default-100-hash> \
  --source-artifact-id runtime-soak-evidence:sha256:<headless-stress-1000-hash>
```

`runtime-resource-envelope-v2` is a repository design decision, not a paper constant. It evaluates
observed process usage against a 4-vCPU/4-GiB/25-GiB reference class with 25% memory/storage reserve,
an observed-peak hard cap plus one-hour positive final-third memory-trend projection, and a 24-hour
conservative storage projection. The final-third window excludes allocator/JIT warm-up while a
sustained late leak still produces a positive slope. The derived
content-addressed assessment proves only whether the single-process backend observations fit that
reference envelope; it does not prove resource-limit enforcement, model-provider capacity, or the
paper's deployed scale.

## Freeze a mature market dataset

Long-running collection defaults to one persistent simulation whose canonical partitions are owned
by separate runtime processes:

```sh
pnpm --filter @aivilization/server paper-market-collect -- \
  --collection-root-dir /absolute/path/to/collection \
  --profile default-100 \
  --collection-seed market-2026-01 \
  --shard-count 2 \
  --epoch-cycle-count 100 \
  --target-epoch-count 1000 \
  --max-parallel-shards 2
```

Every process owns exactly one disjoint profile partition, uses the shared collection seed and writes
only its dedicated runtime root. A single coordinator leases epochs and enforces a global barrier:
no partition may start epoch N+1 until every partition has completed epoch N. Child processes disable
daemon scheduling and execute the exact cycle count with stable operation IDs. Restart with
`--collection-id <id>` to resume. Completion freezes a v2 source manifest with one content-addressed
global run identity, exact ownership, per-ledger hashes and the rule
`merge-owned-partitions-after-global-epoch-barrier`.

Recovery is exact across process termination boundaries: the file event store writes a pending
append before changing the event stream and rolls it forward on restart, interrupted lifecycle
batches replay every already-durable tick through the observed stream tail, and a completed cycle's
operation ID prevents the lifecycle from advancing twice if the process dies before run-session
bookkeeping. Lease timeout uses `SIGKILL` intentionally so an interrupted durable session remains
recoverable instead of being terminalized as a graceful partition failure.

To run independent canonical replicates instead, pass `--topology replicates`; those manifests use
`per-shard-only-never-merge-as-one-persistent-society`, and extraction must name one `--shard-id`.
Replicate trades can never be pooled merely to satisfy the paper's volume gate. The partitioned mode
establishes one simulation/time/provenance boundary, but it does not itself add cross-partition travel
or a shared order book; that mechanism difference must remain explicit in paper comparisons.

Extract a completed collection with:

```sh
pnpm --filter @aivilization/server paper-market-collection-dataset -- \
  --collection-root-dir /absolute/path/to/collection \
  --collection-id paper-market-collection:sha256:<hash> \
  --confirm-quiescent-source
```

Single-society extraction always reads every owned partition, verifies it against the frozen ledger
hash and uses the global barrier boundary. Replicate extraction additionally requires
`--shard-id <id>`.

After stopping a durable source run, extract the paper-constrained market block with:

```sh
pnpm --filter @aivilization/server paper-market-dataset -- \
  --root-dir /absolute/path/to/runtime \
  --simulation-id aivilization-default-100 \
  --run-manifest-id resolved-run-manifest:sha256:<hash> \
  --collection-ended-at <exclusive-simulated-time-ms> \
  --confirm-quiescent-source
```

The command fails unless the source has more than 600,000 participant-attributed trades, finds a
versioned stable complete-day window, and has 400,000 subsequent trades. It writes an immutable,
content-addressed JSON manifest and JSONL transaction block under the runtime artifact directory.
Extraction is a bounded-memory two-pass stream: pass one K-way merges the manifest partitions to
compute source hashes, exact disk-bucketed identity uniqueness, and daily maturity metrics; pass two
reopens the unchanged ledgers and writes only the selected block. Source SHA-256 values are checked
before, between, and after the passes, so an appending or replaced ledger fails closed.
The paper defines the volume, participant, and block constraints but not the stability formula; the
seven-day 10% coefficient-of-variation rule is explicitly a repository decision. Producing a small or
synthetic contract artifact does not satisfy the mature-run evidence requirement.

Use the emitted dataset ID to derive the paper's market evidence from that exact frozen block:

```sh
pnpm --filter @aivilization/server paper-market-analysis -- \
  --root-dir /absolute/path/to/runtime \
  --dataset-id paper-mature-market-dataset:sha256:<hash> \
  --analysis-run-id market-analysis-2025-09 \
  --real-world-window-started-at 2025-09-09T00:00:00Z \
  --real-world-window-ended-at 2025-09-15T00:00:00Z
```

The analysis command verifies the transaction hash before deriving five-minute OHLC bars. One
content-addressed artifact then carries the source dataset ID and bar hash into the ten-commodity
Table 1 CSV, Fish stability diagnostics, and standalone Figures 4-8. It also preserves the paper's
rendered reference values and discloses the source inconsistency where Table 1 reports every p-value
as `<1e-6` while the surrounding prose describes Copper Ingot as `<0.001`.

Generate the paper's end-run stratification and longitudinal artifacts from the same stopped,
manifest-bound runtime root:

```sh
pnpm --filter @aivilization/server paper-stratification -- \
  --root-dir /absolute/path/to/runtime \
  --simulation-id aivilization-default-100 \
  --run-manifest-id resolved-run-manifest:sha256:<hash> \
  --analysis-run-id stratification-main \
  --confirm-quiescent-source

pnpm --filter @aivilization/server paper-trajectory -- \
  --root-dir /absolute/path/to/runtime \
  --simulation-id aivilization-default-100 \
  --run-manifest-id resolved-run-manifest:sha256:<hash> \
  --analysis-run-id trajectory-main \
  --confirm-quiescent-source
```

Both commands verify the canonical profile and exact partition directory set, restore every final
projection from checkpoint plus event tail, and fail closed when paper-required cohorts are absent.
Trajectory extraction converts wall-clock event/trace timestamps to partition-sequenced simulated
time before comparing them with experiment boundaries. The commands do not manufacture employed or
early-guidance cohorts when a source run lacks them.

## Run the planner ablation pipeline

Each run must select the controlled `ablation-80` cohort, one paper task, one planner variant, an
explicit cycle count, and a fresh root. For example:

```sh
pnpm --filter @aivilization/server paper-ablation -- \
  --profile ablation-80 \
  --paper-ablation-task task-1 \
  --planner-variant default \
  --cycles 100 \
  --llm-mode deterministic
```

This command demonstrates the executable interface; deterministic mode and an arbitrary 100-cycle
window do not constitute a paper reproduction. A complete comparison requires all four tasks crossed
with `default`, `without-branch`, and `without-objective-decomposition`. After producing those 12 run
artifacts, use:

```sh
paper_run_artifacts=(
  /absolute/path/to/run-01/artifact.json
  /absolute/path/to/run-02/artifact.json
  /absolute/path/to/run-03/artifact.json
  /absolute/path/to/run-04/artifact.json
  /absolute/path/to/run-05/artifact.json
  /absolute/path/to/run-06/artifact.json
  /absolute/path/to/run-07/artifact.json
  /absolute/path/to/run-08/artifact.json
  /absolute/path/to/run-09/artifact.json
  /absolute/path/to/run-10/artifact.json
  /absolute/path/to/run-11/artifact.json
  /absolute/path/to/run-12/artifact.json
)
paper_comparison_args=()
for paper_run_artifact in "${paper_run_artifacts[@]}"; do
  paper_comparison_args+=(--run-artifact "$paper_run_artifact")
done
pnpm --filter @aivilization/server paper-ablation-compare -- \
  --comparison-id my-comparison \
  --output-root /absolute/path/to/comparison \
  "${paper_comparison_args[@]}"
```

The comparison command rejects missing, duplicate, and within-task-confounded matrices, then writes
immutable JSON tables and SVG figures.

## Project documents

- [`docs/PAPER_ALIGNMENT_MATRIX.md`](docs/PAPER_ALIGNMENT_MATRIX.md): the 0→1 bootstrap milestone
  record against the AIvilization v0 paper; its four evidence classes still govern all claims.
- [`docs/CITY_MECHANISM_GAP_ANALYSIS.md`](docs/CITY_MECHANISM_GAP_ANALYSIS.md): public roadmap —
  eight layers of city-simulation gaps versus Cities: Skylines, ordered by ROI, with the
  evidence-boundary rules that govern extensions.
- [`docs/SCIENTIFIC_LIMITATIONS.md`](docs/SCIENTIFIC_LIMITATIONS.md): scientific evidence, causality,
  compute, and scaling boundaries.
- [`docs/OPERATIONS_SLOS.md`](docs/OPERATIONS_SLOS.md): production SLI/SLO semantics, alert thresholds,
  and first-response runbook.
- [`docs/DEPLOYMENT_AND_RECOVERY.md`](docs/DEPLOYMENT_AND_RECOVERY.md): single-node deployment,
  checkpoint/dead-letter drills, backup/rollback, and data-layout compatibility.
- [`docs/Aivilization-paper/AIVILIZATION.md`](docs/Aivilization-paper/AIVILIZATION.md): local paper text
  used for alignment.
- `docs/superpowers/specs/2026-06-23-aivilization-town-design.md`: original product design.
- `docs/superpowers/plans/2026-06-23-architecture-skeleton.md`: historical initial implementation plan,
  not the current project-state report.

## Contributing

Contributions are welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md) for the ground rules
(paper-aligned defaults, evidence honesty, determinism/replay/idempotency gates), the development
setup, and where to start. Notable changes are tracked in [`CHANGELOG.md`](CHANGELOG.md); releases
are semver tags cut from `main`.

## License

[Apache-2.0](LICENSE) © the AIvilization Town contributors.

### Resident continuity v2

New `pnpm residents init` towns use natural-day rates and a settled population with seeded resources, optional jobs and explicitly initialized acquaintances. Use `--initialization newcomers` for a stranger-start comparison, or `--legacy --initialization newcomers` for the original calibration. The library manifest builder retains legacy defaults; pass `{ continuity: true }` explicitly. Old manifests and canonical policy remain unchanged.

- Actual original reads create deduplicated private experiences; group read receipts cover only returned messages. Context reserves space for pending decisions, accepted appointments and unread group messages.
- Residents can pin their own cognition, archive inactive entries and configure their own free-activity interval; these do not prescribe goals or routines.
- v2 hosted services require real provider time. Late/partial attendance and early departure record measured duration; `ended` is not a quality or fulfillment verdict.
- Services may be offered for remote delivery. Parties can propose and accept a versioned escrow settlement; declining never moves money.
- Natural-day wages scale with actual labor duration. Initialization and market/treasury supply remain explicitly identified experimental assumptions.

Run `pnpm --filter @aivilization/residents verify:continuity` for compiled CLI regression.
See [continuity Spec](specs/RESIDENT_CONTINUITY_V2.md) and [verification](specs/RESIDENT_CONTINUITY_V2_VERIFICATION.md). These repairs do not establish long-term emergence or city-scale throughput.

### CS2 mechanism migration

See [the staged Spec](specs/CS2_MECHANISM_MIGRATION_V1.md). P1a adds actual provider-time capacity, voluntary enterprise-member participation and early-departure interruption under `resident-services-v3`. Supply details are queried through `town services read`; existing experiments keep their original policy. Materials/payroll integration and the five remaining mechanism stages are not yet implemented.

### Resident ride-hailing (experimental)

New continuity life experiments include an explicitly seeded, owned vehicle. Residents use `town vehicles`, `town drivers`, and `town rides` for driving permissions, online status, voluntary quotations, escrowed bookings, real pickup, shared travel and arrival settlement. No automatic dispatch or generated reviews. See [Spec](specs/archive/RESIDENT_MOBILITY_V1.md) and `town wiki life/mobility.md`. Legacy manifests remain disabled. Single driver/passenger only; vehicle production, paid leases, fuel and public transit construction are not implemented.

The material-backed construction foundation is available in independent open-resident runs:
`town sites`, `town construction`, `town premises`, and `town materials` expose finite land,
separately consented inputs, actual labor, construction/modification/maintenance, use grants,
and demolition salvage. See [premises boundaries](specs/SOCIETY_PREMISES_V1.md) and
[verified evidence and remaining integrations](specs/SOCIETY_PREMISES_VERIFICATION.md).
This foundation does not claim completed service effects or canonical/partition support.

远端权威连接可通过显式TLS监听接入，CLI/分区计算/完整副本统一拒绝远端明文与重定向；私有CA按Node原生方式配置。操作入口与验收边界见 [远端权威传输](specs/SOCIETY_REMOTE_TRANSPORT_V1.md)。领域、居民命令与旧本机默认值不变。
