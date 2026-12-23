# Contributing to AIvilization Town

Thanks for helping build a living AI town. This document is the contribution
contract; it exists so that a growing contributor base strengthens the
simulation's invariants instead of eroding them.

## Ground rules

1. **Replace, do not stack.** A change replaces what it changes: no old version, switch or
   compatibility branch stays behind. Only a mechanism under a running comparison has a switch, and
   evidence runs declare which switches were on.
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
pnpm check   # lint, types and tests of what you changed — must pass before every PR
pnpm build
```

Node.js 22 or newer (CI runs on 24) and pnpm 10 (via corepack) are required.
No LLM API key is needed for development: the tests, the loop check and the rehearsal
run without a model, and the canonical town can be
started with `--llm-mode deterministic`.

## How to change things safely

- Checks exist to stop changes that break the town; what to test and what not to is in `AGENTS.md` §8.
  If your change turns one red, either the check was wrong (say so and change it) or your change is.
- The full suite runs in CI. Locally run `pnpm check`, which covers what your change touches;
  `CLAUDE.md` says what else to run before a push.
- Architecture, layering, determinism and accounting rules are enforced by lint where they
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
- CI must be green: lint, typecheck, tests, the loop check and the rehearsal.

## Releases

Releases are cut from `main` as semver tags with `CHANGELOG.md` entries.
See "Release process" in `CHANGELOG.md`.
