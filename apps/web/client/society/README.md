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

## 冬日小镇（三维观察）

在仓库根目录构建服务和网页，使用独立只读监听器查看正在追加的镇或存档副本。

```sh
pnpm --filter @aivilization/server... --sort build
node apps/server/dist/localRuntimeTownCliMain.js society-observe --root .local/my-town --port 4321
```

打开 `http://127.0.0.1:4321/ui/society?view=town`，在页面粘贴本次启动打印的观察 token。
加 `&mode=replay` 会停在末帧。也可以从显微镜的“三维小镇”进入。用支持 WebGL 2 的浏览器，
滚轮缩放、拖动平移、点居民或建筑，也可从名录按姓名、地点、商号查找。跟随锁定居民所在地点，
手动拖动会退出。无 WebGL 2 时保留名录、详情和回放。

- 地图只读同源 `GET /observer/v1/atlas`（`town-atlas-v1`）。默认每五秒取最新提交。
  回放沿服务端关键帧及末帧取样，每帧以 `commit` 固定，选人再带 `resident` 请求同一提交的最近一天。
  缩短 `--keyframe-interval` 能增加取样密度，也会增加服务端内存。独立进程可避免把历史读取放在运行器线程上。
- 人物、余额、在场名单、经营信息都来自该提交。原话来自已记录的当面发言、私信与评价。
  灯光按模拟时刻过渡，05:30 至 08:00 天亮，16:00 至 18:30 入夜。光照、街道和建筑外观是示意。
  默认隐藏地名，点左侧标签按钮可打开。商户与地点可多对一，在场不代表雇佣、消费或正在店内。
- 街上只展示有出行、候车或出门记录的人。在场居民从地点详情进入。点「人在路上」跟随，
  或在居民详情点「回看上次出行」。步行、乘车按出发地、途经地、目的地与计划时长沿示意街道插值，
  帧间只推进时钟和位置，账目及活动沿用左侧提交。抵达时间已过仍需等记录确认才算到场。
- 回放在快照之间保留出发、抵达、开店、新增地点和居民到镇的提交。实时轮询也会补播中间的这些提交。
  点新增提示可定位。旧接口缺少行程时不推断街上位置。
- 观察器按首次出现顺序保留地块。开局有地址的企业展示在原地点，后开企业有独立模型，关联到实际经营地点。
  新建成地点取得新地块。拆除不挪动其他地块。单栋模型在 `atlas/models.ts` 的 `models` 按
  `place:<locationId>` 或 `firm:<enterpriseId>` 注册。用 `BuildingModel` 函数在本地坐标绘制，
  中心为原点、Y 向上、正 Z 为正面，主体宜在 7 × 6 米内，返回标签高度。重新构建后生效。

- 县城按开局地址分配住宅、商铺、公共建筑、农田和厂房。银行只有机构账目，单独标为机构示意，
  没有地点编号和在场名单。招牌、农作物、车辆、院内商品等装饰不表示库存或活动。
- 新店优先按生产配方匹配模型，旧数据或无配方时依次参考店名、职业、行业和地点用途。
  单店注册优先于自动匹配。在 `atlas/buildings/` 内按用途增补建筑，构件复用 `architecture.ts`。
