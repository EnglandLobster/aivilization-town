## Summary

<!-- What changed and why. One concern per PR. -->

## Evidence class

<!-- mechanism verification / pipeline verification / empirical reproduction /
     scale validation — see docs/PAPER_ALIGNMENT_MATRIX.md. Do not claim a
     higher class than the PR establishes. -->

## Invariants

- [ ] `pnpm check` passes locally (lint + typecheck), and the tests this touches
- [ ] World state transitions are deterministic, replayable, and idempotent
- [ ] LLM outputs (if any) are recorded proposals; authoritative adjudication stays deterministic
- [ ] No new third-party dependencies (or discussed in a linked issue)
