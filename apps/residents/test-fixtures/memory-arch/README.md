# Memory architecture acceptance fixtures and independent audit

This directory contains lane-D acceptance fixtures for memory architecture phase 1. Nothing here
imports production query code: `enumerator.mjs` replays raw committed journal records (plus
hand-annotated private-log fragments in fixtures), and `requestAuditor.mjs` compares the
enumerated necessary facts against the actual serialized model request.

## Reusable command

From the repository root:

```bash
# Hand-annotated scenarios (12 fixtures covering all required edge cases)
node apps/residents/scripts/audit-memory-arch.mjs --fixtures

# Read-only archive snapshot baseline (the snapshot root is the town directory itself)
node apps/residents/scripts/audit-memory-arch.mjs \
  --archive /path/to/read-only-snapshot [--archive /path/to/another] \
  [--examples 5] [--json] [--out report.json]
```

The command only reads files; it never writes to an archive snapshot. Classification is reported
for each necessary item as `full`, `explicit-overflow` (a real route notice such as `recall`,
`messages list/read`, or `look more=true`), or `silent-omission` (missing, or only a route-less
`另有 N 条`/`另有 N 条感知未列出` notice). Explicit overflow is never counted as full delivery.

## Files

- `enumerator.mjs`: raw-event replay and independent necessary-item enumeration.
- `requestAuditor.mjs`: serialized-request extraction, brief section/notice parsing, three-class
  classification, forbidden-leak checks, aggregate statistics.
- `archiveAudit.mjs`: streaming archive snapshot scanner (trace briefs + journal events).
- `fixtures.mjs`: fixture loader/runner and expected-label validation.
- `scenarios/*.json`: fixtures with raw records, serialized request sample, hand annotations,
  expected classifications, and real historical brief excerpts where applicable.
