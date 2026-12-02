# v0 fixture town (historical test data)

A tiny open-society town written by the build of commit `e7fd90ed` (branch `scale-foundation`),
before the town-definition refactor (`specs/TOWN_DEFINITION_REFACTOR.md`, step 0).
`../../v0HistoricalTown.test.ts` opens a copy with the current runtime, replays it and checks pinned
digests of the files and of the replayed state. Its job is to prove that the refactor changes
nothing for towns that already exist.

- `manifest.json`: `createTownManifest({ count: 2, seed: 'v0-fixture', initialization: 'settled' })`,
  the `town-v1` profile, as `pnpm residents init --count 2` builds it with that seed.
- `journal.jsonl`: 22 records. The city-app install; resident-0001 looks at itself and walks to the
  workshop; resident-0002 sends it a message and walks to the market; 15 minutes pass;
  resident-0001 does an hour of public labor as a Cleaner (paid as a public wage) and eats an apple;
  the clock then passes the first day boundary, where the public recruitment and exam cycles complete.

It is a scripted fixture: no model was involved and every action was chosen by the script. It is
not resident behaviour and not run evidence.

Only the two files replay needs are kept. Indexes, snapshots, resident history and the writer lock
are derived and rebuilt on open. The runtime keeps no credentials; nothing private is in either file.

## How it was generated

```sh
pnpm --filter '@aivilization/worker...' build
node apps/worker/scripts/generate-v0-town-fixture.mjs apps/worker/src/openSociety/testFixtures/v0Town
```

Do not regenerate it in place: its bytes are history, and the test pins them. A fixture from a later
build goes in a new directory with its own test. The directory is in `.prettierignore` because
reformatting `manifest.json` would change the digest that the journal's hash chain starts from.
