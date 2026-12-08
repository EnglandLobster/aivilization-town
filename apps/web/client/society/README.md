# Society microscope (`/ui/society`)

A read-only viewer over one `society-observation-v1` document. It never reads or writes the town
store, never posts, and never invents a fact: places and body stages come from committed keyframes,
quotes are shown verbatim with their `factId`, and operations metadata (the brain layer) is kept in
its own branch.

## Running

- **Live** — `?mode=live` (default) polls `GET /observer/v1/observation?mode=live` every
  `pollMs` ms (1000–60000, default 5000). The token is sent as `Authorization: Bearer …` and is
  kept in `sessionStorage` (`aivilization.observer-token`). A `token` query parameter is accepted
  once and then removed from the address bar.
- **Replay** — `?mode=replay` asks the same route for the committed keyframes; the timeline then
  scrubs locally by keyframe/commit (no request per scrub).
- **Fixture** — `?mode=fixture&fixture=/same-origin/path.json`, or pick/drop a JSON file. The
  committed sample is `apps/web/test/fixtures/society-observation-v1.json`.

`observer` (same-origin base, default `/observer/v1`) and `token` are optional URL parameters.
A foreign-origin base is rejected: the viewer must not send an observer token to another host.

## `/observer/v1/` interface assumed by this viewer

- `GET /observer/v1/observation?mode=live` → one `society-observation-v1` document whose `frames`
  holds the current keyframe.
- `GET /observer/v1/observation?mode=replay` → the same document with all committed keyframes,
  ordered by `commit`.
- Response body: the document itself, or `{ "document": … }`. It is parsed with the published
  `parseSocietyObservationDocument`; a contract failure is shown as an error, never rendered.
- Auth: observer bearer token. All routes are GET; the viewer knows no write route.
- 401/403/404 are surfaced as `observer-token-required` / `observer-forbidden` /
  `observer-not-found`.

The gateway must serve the SPA entry for `/ui/society` (the same `index.html` as `/ui/`); once it
does, no backend change is needed for the fixture/replay paths.

## Layout and honesty rules

- **Map** — SVG, no inline styles (strict CSP), no external assets. A dot's small drift inside its
  recorded place is a legibility aid, labelled as semantic layout; a person is never interpolated
  between two places.
- **Foot traffic** — rolling window of recorded arrivals, normalized against the busiest public
  place; a residence never sets the scale and gets no heat halo.
- **Stages** — exactly `OBSERVATION_ACTIVITY_STAGES` (14 closed stages). "Consultation" and
  "conversation" are facts (`world.doctor`, `nearby.speak`), not invented stages.
- **Money** — the five sectors always render, the monetary authority is separate, and accounts
  outside the five are a _named_ residual. Only sums the document supports are checked.
- **Brains** — `null` rates show `—`, never 0; `extrapolated` is labelled; a scripted town with no
  model calls says "scripted zero".
- **Quotes** — every quote must carry `resident-original-words` and a fact id or the card refuses
  to render; original words and system facts are visually separate lanes.

## Tests

```sh
pnpm --filter @aivilization/web typecheck
pnpm --filter @aivilization/web build
cd apps/web && pnpm exec vitest run test/society*.test.ts
```

`test/society*` covers layout/traffic math, timeline indexing, flow formatting, resident-card
mapping and quote-attribution refusal, source transport and configuration, an SSR render smoke
test on the committed fixture, and a CSP/source scan (no inline styles or scripts, no `eval`, no
external resources; the built bundle is scanned when present).
