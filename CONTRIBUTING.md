# Contributing to AIvilization Town

Thanks for helping build a living AI town. This document is the contribution
contract; it exists so that a growing contributor base strengthens the
simulation's invariants instead of eroding them.

## Ground rules

1. **The constitution: the canonical default path stays stable and honest.**
   The default configuration is the town we ship and measure. Experimental or
   direction-changing mechanics ship behind explicit opt-in flags
   (precedent: `--regional-markets`) until they are promoted by evidence, and
   long-running evidence runs must declare which flags were active.
2. **Evidence honesty.** Mechanism verification, pipeline verification,
   empirical reproduction, and scale validation are distinct evidence
   classes (defined in `docs/PAPER_ALIGNMENT_MATRIX.md`, our 0→1 milestone
   record whose discipline still governs). PRs and docs must not promote a
   claim to a higher class than the evidence supports.
3. **Determinism, replay, idempotency.** Every world state transition must
   be deterministic, replayable from the event log, and idempotent under
   redelivery. LLM outputs are proposals recorded in command payloads;
   they never directly adjudicate authoritative state.
4. **No new third-party dependencies** without prior discussion in an issue.
   Workspace-internal dependencies are fine when they do not create cycles.

## Development setup

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm check   # format:check + lint + typecheck + test — must pass before every PR
pnpm build
```

Node.js 22 or newer (CI runs on 24) and pnpm 10 (via corepack) are required.
No LLM API key is needed for development: the full test suite runs on
deterministic fallbacks and mock providers, and the canonical town can be
started with `--llm-mode deterministic`.

## How to change things safely

- The test suite is a deliberately small set of invariants: money and goods conservation, genesis
  replay, permission and visibility boundaries, zero drift of old towns and the static tool surface,
  the brain audits, and regressions of bugs real runs found. If your change turns one red, either
  the old behavior was a bug (say so in the PR and update the test deliberately) or your change is
  wrong. Never weaken an assertion just to go green, and add a test only for a new invariant or a
  real regression, not to raise a number.
- The full suite runs only in CI (sharded across machines, no coverage instrumentation). Locally run
  `pnpm typecheck` and the test files your change touches.
- Architecture, layering, determinism and accounting rules are enforced by `pnpm check` where they
  can be; the judgment rules that checks cannot catch are in `AGENTS.md`. Read it before adding a
  domain concept.
- Commit messages follow the repo's conventional style
  (`feat(scope): ...`, `fix(scope): ...`, `docs(scope): ...`).

## Where to contribute

The public roadmap is `docs/CITY_MECHANISM_GAP_ANALYSIS.md` — eight layers
of city-simulation gaps ordered by ROI, plus the evidence-boundary rules
that govern them. Issues labeled `good-first-issue` are scoped to be
landable without deep knowledge of the authority/durability stack.

## Pull requests

- One concern per PR. Refactors separate from behavior changes.
- Describe the evidence class your PR establishes (see ground rule 2).
- CI runs lint, typecheck, tests, and build on Node 24; all must pass.

## Releases

Releases are cut from `main` as semver tags with `CHANGELOG.md` entries.
See "Release process" in `CHANGELOG.md`.
