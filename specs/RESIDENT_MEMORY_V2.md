# 居民记忆系统 v2 / v2.5（`resident-memory-v2`，2026-12-16 / 2026-12-17）

> 2026-12-28 起只剩记忆图这一条读法（第 12、13 节）。本文提到的旧读法都已删除：`renderDossierV2` 场景档案、
> 直接翻记忆日志的 `recall`、旧开关 `resident-associative-recall`、运行时覆盖和 `associative-trace.jsonl` 轨迹。
> 没有这些开关的旧镇用当时的代码重放。下文相应各节是历史记录。

现状：第 0–4 步已实现；2026-12-16 又按 `resident-harness-14.md` 第 5、6、8、13 节补齐来源分级、人际
记忆与情境唤回，并把第 6 步大模型档接进统一接续对话与三级原地软压缩（`unified-compaction-spec.md`）。
2026-12-17 按 P0-A 缺口做 v2.5 增量补强（§9）：确定性人生骨架与第一人称转折点、双时态与追加式认知修正、
条件/范围防坍缩、可选「猜测」维度、确定性多信号 `recall`；同日把 P0-B 按人往来事实账本 `PeerFactLedger`
接入上下文、人卡与按人唤回，闭合「人际关系两本账」（§10）。全部挂在既有 `resident-memory-v2` 开关与
可选的 `remember`/`recall` 字段下，未重写四块、来源分级、人卡与软压缩。第 5 步一万人规模尚未做。本机做过
确定性验证（类型检查、单测、脚本闭环）；真模型验收（回放台真模型和连续真跑）待监工在快卡上跑，本地只用
桩模型和脚本验了 (a) 层（该出现的记忆在不在上下文里）。设计原文见 `/tmp/opencode/memory-design.md`，
考卷与旧档基线见 `specs/RESIDENT_MEMORY_EXAM.md`。

## 1. 开关与兼容

- 建镇时选择的新特性 `resident-memory-v2`（`apps/worker/src/openSociety/featureRegistry.ts`，`gen2.memory`）。
  二代新镇 `county-g2` 默认打开；旧镇没有这个开关（或在定义里关闭）时，提示词、工具表、简报、检查点和
  记忆日志行为逐字节不变，继续走 `resident-cognition-v2` 笔记本和 `memory-continuity-v1` 六栏检查点。
- 打开后能力目录记为 `open-capabilities-v107`
  （`OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_MEMORY_V2`），提示词版本为
  `resident-dossier-prompt-g2-v19`（儿童 `...-v15`；带意图/气质的组合分别为 `g20`–`g22`、
  儿童 `v16`–`v18`），简报版本 `resident-dossier-v4`。v2.5 只给既有 `remember`/`recall` 加 optional
  参数，工具名和工具表零增长；不启用 `resident-memory-v2` 的旧镇上下文无 `lifeSpine`、工具表与提示词
  仍是旧字节，旧 `memory.jsonl` 缺新字段时投影与渲染输出不变。
- 运行设置 `memory` 也可显式选 `resident-memory-v2`（`apps/residents/src/residentDriver.ts`）；实验时
  可用 `off` 或旧策略做对照。开关不开就不改旧档的任何字节。
- 统一接续主路径（`createResidentAgentDriver`）的提示词版本升为 `resident-agent-prompt-v26`；v2 的
  系统提示词如实写“你在这座镇上生活”，不再用假扮框架，并显式按六层组织上下文。`dossier-v1` 只保留
  为旧档回放/分叉的历史兼容模式（冷读默认 8k、上界 16k 不再适用于新镇），CLI 帮助里也已标明。

## 2. 记忆的四种东西

1. **镇上的事实**：账、债、库存、约定、房价等，由镇上的记录持有，居民查时事给，**不进记忆、不抄进记忆**。
2. **经历**（`episode`，E1、E2…）：每次醒来结束由系统自动记一条，零模型调用。内容是交接原文（居民自己写的
   一句或几句）、镇上接受的行动（函数、主要参数、返回记录 id，最多 10 条）、牵涉的人、来源 id、当时的
   名字对照和确定性分量 `weight`。代码只摘录，不概括、不改写。
3. **心里的记忆**（四块 + `remember` 句子）：
   - `jot`（J1、J2…）：醒着用 `remember` 追加的一句话（≤120 字），带可选的 `about`（人/地方/约定）和
     `when`（时间或线索）。只追加，不能改、不能删，原句永远留在日志里。
   - `consolidation`：睡着时（或距上次整理满 24 模拟小时且有了新材料）居民自己的模型整理出的四块：
     **我**（我是谁、看重什么，≤300 字）、**人**（每人一张卡，≤150 字）、**门道**（≤10 条）、
     **心事**（计划、说出口的承诺、等的事，≤8 条，每条带线索）。每条新增/改写带出处。
4. **本次醒来的草稿**：醒来中的工具步骤，醒来结束即丢弃。

记忆日志还是每人一份 `agent/<id>/memory.jsonl`，只追加不改写；`projectWorkingMemory` 是日志的纯函数
投影，重放逐字节一致。日志是居民自己的记录，不产生任何世界事件，钱物守恒不受影响。

## 3. 醒着：只追加 + 冻结快照

- 工具表由 `note` 换成 `remember` + `recall`（`RESIDENT_AGENT_TOOLS_G2_V2`）：
  - `remember`：追加一句（`text` 必填，`about`/`when` 可选）。当场只回“记下了”，**不会回显到本次醒来**
    （记忆是醒来开始时冻结的快照），下次睡觉才由整理并入四块。`when` 是钟点时间时顺带设定提醒。
    v2.5 增加 optional：`turningPoint`、`stance: 'guess'`、`occurredAt`/`learnedAt`/`validUntil`、
    `supersedes`（`J#`/`E#` 或文本；自然修正句也会匹配同主体旧记录）。
  - `recall`：只读搜索自己的经历原文、四块记忆、今天的 `remember` 句子与人生骨架里程碑，最多返回 5 条；
    可按 `query`/`person`/`place`/`about` 查，也可选 `fromDay`/`toDay`（或 `fromMs`/`toMs`）、
    `provenance`、`includeLifeSpine`（默认纳入）。结果附 `[E#]`/`[J#]`/`[L#]` 锚点、发生/获知时刻和
    来源标签。`query` 按空白与标点（逗号、顿号、斜杠等）拆词，命中任一词项即可召回，按命中词项覆盖
    /BM25-like 词法、精确实体/人名/地点与里程碑/锚点排序；`最近` 等泛时间词作近期高权重/未了概览兜底。
    空参调用 `recall {}` 不报错，确定性返回最近/高权重记忆、未了心事或关键里程碑的前 5 条
    （带可再按人/地点/关键词细查的提示）；搜不到的不编。
- 简报里没有可整页改写的“笔记本”，也删掉了催写文案（“自述页：还没写”“你没写过他的页”）和【近来经历】
  原始事件行；自述页改写这一项在新镇结构上为 0。
- 循环护栏保留：同一次醒来内重复的只读调用合并成一行、`CONVERSATION_FULL`/`NOTEBOOK_ONLY_STEP` 等旧镇
  文案不变、40 步限制前通知、随时可以 `wait` 收尾。
- 醒来结束后驱动重载记忆日志，看到本次 `remember` 写的句子；旧镇仍用原内存投影。

## 4. 醒来读什么：按场景带

`renderDossierV2`（`apps/residents/src/brainInput/dossier.ts`）保留三段镇上事实（我是谁/此刻在哪、我的
利害账、牵涉到的镇上事实），后面按场景带居民自己的记忆，预算仍为常驻 ≤150 token、场景 ≤300 token、
记忆合计 ≤450 token：

- **【我】**：优先取四块里的“我”，旧档没有时退回自述页前 120 字；不催写、不把整页塞进来。
- **【上次停在】**：上次交接一句话；和记忆去重。
- **【今天记下的】**：当天尚未整理的 `remember` 原句（最多 3 条）。
- **场景人卡**：眼前或这次牵涉的人，把四块里写他的那张卡、镇上事实和经历原文合并成一行；补上此人相关的
  `共同`（共同经历）、`最近`（最近互动）、`未了`（未了人情/承诺）和 `听说`（带来源标记的转述）短句，
  每条保留 `[E#]`/`[J#]` 可追溯；30 个模拟日没有任何往来时只显示该人卡的第一句（避免旧印象覆盖眼前事实）。
  双方看法各自独立，渲染不合成一个“关系分”，也不输出好感度数值。v2.5 可选显示 `猜：…〔来源：自己猜测〕`
  维度（没写不占字数），已失效/被修正的记录带 `（已过时/于 Day X 更正）` 简注，不再冒充当前状态。
  `resident-memory-v2` 镇另有本次醒来的 `peerFacts` 切片时，人卡还会自动纳入全渠道熟人并单列
  `往来事实：…`（客观台账，与居民自己的看/猜/未了/听说并列，不折算欠款、不评分；§10）。
- **【人生脉络】**：v2.5 从已提交事实确定性投影的高显著人生里程碑（入职/离职、企业、迁居、婚变生育、
  重病康复、合同违约/裁决、公职任免、亲友离世），只带最近几条，每条 `[L#]` 锚点；超出或更早的走
  `recall`。日常走路、买卖、记账不入骨架，也不会挤掉里程碑。
- **门道/心事**：只带与所在地、眼前的人和到期线索相关的条目（四块中的“门道”“心事”），“心事”不再每次
  醒来全列成待办清单；24 小时内到期的约定在【有约要履行】里以“临近约定：”提前出现，并附“当初说：”
  原话和 `[E#]`/`[J#]` 出处。
- **【想起旧事】**：决策前按当前任务、所在/要去地点、人物名字和地名做词面与时间匹配，带出相似经历、
  相关经验（门道）和听到名字联想到的传闻；全部是确定性检索，不额外调用模型，每条保留来源标记与编号。

旧镇仍走原有笔记本/检查点渲染，字节不变。

## 5. 睡眠整理：居民自己的模型，低优先级

- **何时整理**（`consolidationDue`）：本次醒来去了睡觉且上次整理后还有新经历或新 `remember`；或离上次尝试
  满 24 模拟小时且存在未整理材料。失败（拒绝或模型错误）后同样按这个节奏重试，不会每个醒来重试。
- **请求**：与醒来共用逐字节相同的系统前缀和工具表（吃服务端前缀缓存），`toolChoice: 'none'`，在用户消息
  里给出旧四块（只列今天牵涉到的至多 12 张旧人卡，其余原样保留）、未整理的最近经历（至多 40 条）与
  `remember`（至多 60 条）、名册，以及“镇上今天的事实变动”仅作对照（不得抄数字）。
- **队列**：`admission: { priority: 'background' }`，在 `packages/llm/src/modelGateway.ts` 的槽位池里排在
  continuation/reply/scheduled 之后；只在前方队列和槽位空出时运行，不抢占醒来的槽位，也不计入本次醒来的
  usage。同一居民同一时间只排一个整理；醒来的返回不等整理（测试可调用 `waitForPendingConsolidations`）。
- **差分格式**：四块标题 `## 我`、`## 人`、`## 门道`、`## 心事` 必须都有；每行以 `保留：`、`改写：旧 => 新`、
  `新增：`、`淡忘：旧 — 原因` 开头；人块用 `### 名字（ID）` 分段。未提到的旧条目原样保留；`新增` 追加，
  `改写` 替换，`保留` 原样保留。
- **校验**（`applyConsolidationReply`，纯函数，不调模型）：
  - 缺块 / 格式不对（如人块条目没有 `###` 名字头）→ 不收，旧块不动，记一条 `accepted: false` 和原因。
  - 我块：不能被“淡忘”清空；`改写` 替换，`新增` 追加，未提旧我保留。
  - 心事：`淡忘` 必须带出处（`[E编号]`、镇上记录 id 或 `remember` 原句引用），否则保留旧条并计数
    `retainedProtected`；人卡里含承诺关键词（答应/承诺/约定/说好/保证/欠/托我/托付）的卡，无出处不能删。
  - 丢失上限：一次删掉旧四块（人卡+门道+心事）超过 50% 整份不收（`loss-limit`），防止整理把真实承诺
    一次清空。
  - 超限：我 >300 字、人卡 >150 字、门道 >10 条、心事 >8 条 → 不截断，返回 `over-limit` 和超限项；
    驱动给模型追加一次“合并得更短”的提示重试一次（`retries: 1`），再不行记 `accepted: false`，旧块保留。
  - 引用与名字：引用不存在的 `[E编号]`/`[J编号]`/记录 id 仍接受但计入 `unknownRefs`；`名字（ID）`与名册
    矛盾的计入 `wrongNames`（同时保留原回复 `raw` 供观察者核对）。
  - 来源保护：重要记忆的来源分四级（`witnessed` 亲眼见、`told` 亲口说、`hearsay` 第三人转述、`guess`
    自己猜测）；经历与 `remember` 由确定性规则带来源、性质、地点和关联经历，旧档缺失字段不补写。整理时
    把“听说/据说/转述/我猜/可能/大概”改写成没有不确定标记的确定事实会以 `source-upgrade` 拒收；人卡
    保留旧卡已有的 `provenance`/`places`/`nature`/`relatedSeqs`。改写后的转述仍带“听说”或来源标记可收。
    v2.5 起：只有带明确新证据（亲眼见/亲口说等来源标记）的明确更正才允许推翻旧猜测，否则仍按
    `source-upgrade`；人卡保留旧猜测文本并清掉 `guess`、记 `revisedAt`，改写采用“原以为…，Day N 得知：…”
    保留时间差。把人卡/门道/心事里的条件、时限、领域或前提限定剥离改写成无条件永久断言，以
    `scope-widening` 拒收并复用 `retries: 1`，再次失败保留旧块。带 `〔转折〕`/`转折：` 且有
    `[E#]`/`[J#]`/`[L#]` 出处的第一人称转折句，睡眠整理不能改写抹掉，也不能被无出处淡忘。
  - 人情与义务分开：含好感度/好感值/亲密度数字，或把帮忙、送礼、随礼、请客自动折成欠款/债权/人情债的
    条目以 `forbidden` 拒收；贷款、房租仍只按镇上合同账本，口头答应写成可履约或失约的心事，人情是否回报
    由居民自己写。`source-upgrade`/`forbidden` 和 `over-limit` 一样最多追问修正一次（`retries: 1`），
    再不行记 `accepted: false` 保留旧块。
- **落盘**：接受时写 `consolidation` 事件（带 `through`/`throughJot` 水位、`raw`、`requestSha256`、模型、
  提示词版本、`unknownRefs`、`wrongNames`、`retries` 和最终四块）；拒绝也写事件（`accepted: false`、
  `reason`），因此重试节奏和可观察性都有据可查。后台失败不破坏本次醒来和旧块。
- 代码不代写、不总结居民的看法：整理只由居民自己的模型输出，解析器只做校验和差分合并。

## 6. 确定性分量与淡忘

- **分量**（`episodeWeight`/`jotWeight`，纯函数，不调模型）：3 重、2 中、1 轻。
  - 重（3）：经历文本或行动命中生死/婚嫁/生育/上法庭/起诉/违约/绝交/打架/被开除等，或涉及约定/合同类行动，
    或单笔金额 ≥ 当日收入（上下文 `dailyIncome`/`standing.dailyIncome`，拿不到就不按金额判）；`remember`
    带 `when` 的句子为 3。
  - 中（2）：认识/第一回/送礼/帮忙/请客/借还/搬迁/探访等经历，或 `give`/`help`/`travel`/`remember` 类行动；
    普通 `remember` 为 2。
  - 轻（1）：其余日常经历。
  - 日志里已有 `weight` 时保留原值，旧经历重放不重新判。
- **淡忘**（`episodeVisible`）：自动上下文只带最近 2 天内的轻经历、14 天内的中经历、永远带重经历；被四块或
  旧检查点引用（`[E编号]`）的经历永不过期。过期只是不再自动带进上下文，原始日志仍在，`recall` 仍能搜到。
- 人卡 30 天无往来只在简报里显示第一句；四块里写下的看法本身仍留在日志和观察端。

## 7. 观察端与边界

- 四块、每晚的差分（`raw`/`unknownRefs`/`wrongNames`/拒绝原因）和分量都落在 `memory.jsonl` 的只追加事件里，
  重放和后续导出只读这份日志；它们不进入居民上下文、工具、路牌或任何规则。鱼缸观察端的只读导出页面本轮
  尚未接入，列为未做。
- 文字不创造事实：四块、jot、经历、交接都不改变钱、产权、库存、身体或位置；身份只来自 token。整理请求
  里给出的镇上事实只作对照，代码不会把数字抄进记忆。
- 已知限制：小模型或大模型都可能不用 `remember` 或整理写得很空，兜底是经历原文与场景检索；分量阈值是按
  经验定的硬规则，只影响“自动带多久”不影响“记不记、能不能搜”；与“往来记录”（人情线）的完整对接仍在
  已接入第 4 步的 `peerFacts` 切片（§10）；一万人规模与月度归档在第 5 步。
- 证据边界：本规格的实现证据是确定性单测与脚本闭环（含日志重放逐字节一致、旧镇字节不变），不是真模型
  效果证据。口头承诺存活率、人卡内容、整理耗时与夜里空槽占用要由监工在快卡上用回放台和真跑验收。

## 8. 统一接续对话与三级原地软压缩（2026-12-16）

- **唯一主路径**：所有模型档默认走 `createResidentAgentDriver` 的接续对话与原地软压缩；不再按大小模型分
  两套架构，只靠窗口与阈值参数适配。`dossier-v1` 仅作旧档（lr32 等）只读回放/分叉的历史兼容模式，
  CLI 与环境变量说明已标注；混用新软压缩参数会报错。
- **六层上下文**：静态系统提示与工具定义（逐字节共享前缀）→ 镇参考 → 身份/背景 → 长期记忆与近期摘要
  （v2 走 `ResidentMemoryHook`，按相关性/临近日期筛四块、未整理 jot 和经历，带来源标签与编号）→ 持续
  对话与行动记录 → 当前场景相关人物与联想/最新事件与工具结果。大窗口下也不全量倾倒记忆，仍按本次醒来
  的话题、人物、地点与到期时间筛选。
- **一级（工具结果）**：单个工具结果超过 `maxToolOutputChars` 时立即原样与服务阈值内的结果保留；在统一
  路径下超大结果先 `softCompactToolResult(..., { preserveReferences: true })` 保留 `ok/error/next`、
  地点、约定/记录 id 和嵌套引用锚点，压缩后仍超上限才截断。请求估算达到 `softCompactTokens`（默认
  `compactTokens` 的 75%）时，把较早轮次的冗长工具结果原地缩短，系统前缀、开场和最近一步不动；结果记录
  `softCompactedToolResults`。`softCompactTokens = 0`（`--soft-compact-tokens 0` 或环境变量 0）关闭 1 级，
  到 2 级前严格只追加；`softCompactTokens ≥ compactTokens` 时 1 级也不在 2 级前触发，只有逼近 `hardLimitTokens`
  才作为紧急保底压缩。启动日志与 trace 记录生效的 `softCompactTokens` / `softCompactLowTokens` 及
  `softCompactL1`（`on` / `off` / `hard-limit-only`）。历史 `dossier-v1` 路径用不带新引用选项的旧调用保持旧字节。
- **二级（达到 `compactTokens`）**：先走 notebook-only 一步（若无 v2 记忆钩子）并让居民写交接/整理记忆
  （v1 调 `compactionPrompt` 的整理请求，v2 无额外 fold，只写标准交接并记录本醒经历）；随后从磁盘重载
  记忆，用 `<user>` 新开场替换旧开场（含刷新后的完整上下文、记忆、`EARLIER CONVERSATION COMPACTED IN
PLACE` 说明；无记忆钩子且有交接时附 `YOUR HANDOFF BEFORE THIS COMPACTION`），再用
  `selectVerbatimTail` 保留 `tailTokens`（默认 12,000）内最新完整“助手调用 + 工具答复”单元，绝不留下
  孤立工具结果；单个最新单元超大时按其内容裁到尾巴预算内。同一 `conversationId` 继续，`memoryThrough`、
  `heldCalls`（按尾巴下标重映射）、人物卡投递状态与上次上下文保留，trace 记录
  `conversation.compaction = { reason, beforeMessages, beforeTokens, afterMessages, afterTokens, tailTokens,
tailMessages, keptHeldCalls }`。
- **本人写下的话跟着走**：折叠后和新开的对话，开头都带上本人用 `remember_note` 记下、尾巴里没有的话和没了结的打算
  （`memory/ownNotes.ts`，约 1,500 token，新的优先）。签了的、欠着的由镇上的账补回来，口头谈定的只有这里有。三镇存档
  85 段超过 10 万 token 的对话离线折叠：约定与欠账 489 条全在，记下的话 743 条，原来只留 54 条，现在 735 条。
- **三级（硬上限与 overflow）**：达到 `hardLimitTokens` 当步安全收尾（v2 无 notebook 一步，v1 仍按需
  notebook）后原地压缩；压缩收尾请求失败、provider 报 context-overflow 或请求被拒时清掉 `compaction`
  并置 `compactNext: true`，下一醒按旧兜底重开新对话（保留已完成步与交接），单次超窗不崩、不丢已提交
  步数。上下文窗口参数 `contextWindowTokens` 默认 1,000,000，并校验
  `compactTokens < hardLimitTokens ≤ contextWindowTokens`（`softCompactTokens` 可为 `0` 或 `≥ compactTokens`，
  此时 1 级在 2 级前关闭，仅硬上限紧急保底可压缩历史）。
- **参数（`AIVILIZATION_RESIDENT_*` 环境变量 / driver 选项）**：`CONTEXT_WINDOW_TOKENS=1_000_000`、
  `COMPACT_TOKENS=100_000`、`HARD_LIMIT_TOKENS=130_000`、`TAIL_TOKENS=12_000`、
  `SOFT_COMPACT_TOKENS` 缺省为 `floor(compactTokens × 0.75)`、`TOOL_SOFT_COMPACT_CHARS=260`；部署可
  按 128k/1M 窗自由配，不改代码。
- **记忆适配器**：`memory/compactionHook.ts` 定义 `ResidentMemoryHook` 并由 `memoryHookFor(policy)` 注册
  `memory-continuity-v1` 与 `resident-memory-v2`；统一循环、尾巴选择、held call 重映射和 trace 不感知
  具体策略。v2 压缩前后都从内存日志磁盘状态刷新，经历和 jot 的来源/地点/性质/关联字段随事件原样投影；
  `consolidationScheduler.ts` 集中管理后台整理队列、每类拒收一次重试和重试上限，`waitForPendingConsolidations`
  仅测试/关闭使用，醒来从不等后台整理。

## 9. v2.5 P0-A 增量补强（2026-12-17）

1. **人生骨架（Life Spine）与转折点**：`apps/worker/src/openSociety/lifeSpine.ts` 从已提交世界/家庭/
   约定/诉讼等事件确定性投影里程碑（零 LLM、零第二本账），`runtime.ts` 按提交增量缓存并仅在
   `resident-memory-v2` 打开时注入上下文；`projectLifeSpine` 按 `learnedAt`/`now` 过滤、由后续可见事实
   写 `invalidatedAt`，日常琐事不入骨架。`remember` 的 `turningPoint` 与 `〔转折〕`/`转折：` +
   `[E#]`/`[J#]`/`[L#]` 行在 `consolidation.ts` 受保护，`renderDossierV2` 常驻紧凑显示
   【人生脉络】（溢出由 `recall` 查）。根因解决（只读纯投影 + 领域校验），不写世界账本。
2. **双时态与追加式认知修正**：`Episode`/`Jot`/`ConsolidationPersonCard` 可选增加
   `occurredAt`/`learnedAt`/`validUntil`/`supersededBy`/`revisedAt`；旧日志缺字段不补写。
   `remember` 支持 `occurredAt`/`learnedAt`/`validUntil`/`supersedes` 与自然修正句；`applySupersessions`
   纯投影把旧记录标 `supersededBy`/`revisedAt`；`recordVisibleAt` 让未到 `learnedAt` 的记录不出现在
   该居民视图；睡眠整理用“原以为…，Day N 得知：…”保留旧文与时间差；人卡/旧事渲染统一带
   `（已过时/于 Day X 更正）`，不再当成现行事实。根因解决（追加式事件 + 纯投影）。
3. **条件/范围限定词保护**：`provenance.ts` 识别 `day-limit`/`temporary`/`precondition`/`domain`/`past`/
   `deadline` 六类限定词，`wouldWidenScope` 判断改写是否丢掉任一限定类别；`applyConsolidationReply`
   以 `scope-widening` 拒收并触发既有单次重试，失败保留旧块。根因解决（确定性规则守卫）；限制在于
   以限定类别存在性判断，不理解同类别内语义是否等价，复杂改写仍可能漏判或误拦。
4. **可选「猜测」维度**：人卡可选 `guess` 字段与 `remember` 的 `stance: 'guess'`（或猜测措辞）强制
   `provenance: 'guess'`，渲染强制 `〔来源：自己猜测〕`；`条`只来自居民自己写下的文字，不读取他人
   私密状态。整理不得把猜测改成确定事实（`source-upgrade`），保留旧猜测并在证据更正（`witnessed`/
   `told` 标记）时由本人推翻。根因解决（可选分层 + 来源守卫）。
5. **混合 `recall`**：`memorySession.recall` 保持原只读缓存与最多 5 条，增加时间窗
   `fromDay`/`toDay`（1-based，`toDay` 为边界上界）或 `fromMs`/`toMs`、`provenance` 过滤、
   `includeLifeSpine`；纯确定性混合打分融合精确实体/人名/地点、词法/BM25-like 覆盖、锚点精确命中
   （`[E#]`/`[J#]`/`[L#]`）与时间窗，返回附发生/获知时刻与来源标签；不引入向量库或模型调用。
   空参 `recall {}` 作为概览请求（真模型高频调用）：按里程碑、未了心事/活跃意图、转折、权重与最近时间
   确定性排序取前 5 条并附细查提示，同醒只读缓存。真模型常传空格分隔多词 `query`（如 `合作社 工人 生产`）
   或泛时间词 `最近`：按空白/逗号/顿号/斜杠等标点拆成词项，命中任一词项即召回，按词项覆盖率 + BM25-like
   词法 + 实体/地点/锚点/里程碑匹配排序；纯泛时间词退化为同一近期高权重/未了概览。根因解决（确定性
   检索）；未做语义向量召回，同义词/近义表达仍靠词面与实体覆盖。

验证：聚焦确定性单测覆盖五项与旧镇/旧档兼容（`lifeSpine.test.ts`、`memoryV25Stability.test.ts`、
`provenance.test.ts`、`memorySession.test.ts`、`consolidation.test.ts`、`compactionHook.test.ts`、
`memory.test.ts`、`scenarioRecall.test.ts`、`dossier.test.ts`）；未调真模型。

## 10. 第 4 步：全渠道 `PeerFactLedger` 接入上下文、人卡与按人唤回（2026-12-17）

按 `/tmp/opencode/memory-v2-peer-ledger-wire-spec.md` 把 P0-B 的只读按人事实账本接入 `resident-memory-v2`
读端，闭合「人际关系两本账」（客观全渠道往来 + 居民自己的看法/猜测/听说），不新增工具、不改世界事件与
守恒、不写回第二本账。报告见 `/tmp/opencode/memory-v2-step4-peer-ledger-report.md`。

- **上下文按需切片**：`apps/worker/src/openSociety/ledger/peerFactsContext.ts` 的
  `buildPeerFactsContext(state, manifest, actorId, input?)` 只在 `buildOpenResidentContext` 中
  `g2Enabled(manifest, 'resident-memory-v2')` 时调用。候选人为本次醒来的唤醒人、在场可见、当面说话双方/
  旁听对象、未读与近期私信往来、待办对手方、约定/义务/案件、约见、家庭成员与提案、活动邀请与公开活动
  主办方、近期随礼转账、通讯录、关注/被关注、偶遇回想、雇佣双方（含已关企业/已离职约定）；转换成
  `buildPeerFactLedger(..., { peerIds, limitPerPeer: 4 })` 后按候选优先级与最近互动取最多 7 人，输出
  `peerFacts: { version: 'peer-fact-ledger-v1', viewerId, peers }`。候选无任何客观事实时省略该键，未开
  `resident-memory-v2` 的旧镇/旧档上下文键与字节不变。隐私仍由 `PeerFactLedger` 的单居民边界与双时态
  （`occurredAt`/`learnedAt`/`invalidatedAt`）保证，耳语旁观者只见“低声说话”。
- **人卡“两本账”**：`apps/residents/src/memory/peerFacts.ts` 只读解析冻结上下文中的 `peerFacts`（旧上下文
  或缺字段返回 `undefined`）。`renderDossierV2` 的 `scenePeopleLines` 把人卡候选扩展到 `peerFacts` 中的
  熟人（无需 `--people` 标签），在原有「看/猜/最近/未了/听说」之外新增「往来事实：…」段，取最近 4 条
  客观事实（每条截断紧凑，已失效带 `（已过时/于 Day X 更正）`）；按原有 3 张人卡上限与三段 token 预算
  `min` 收缩，不突破常驻 ≤150 / 场景 ≤300 / 合计 ≤450 token。随礼/帮忙只是客观事实，不折算欠款、不出现
  好感分或排序分；上下文没有 `peerFacts` 时渲染字节与旧结果一致。
- **按人唤回**：`memoryLog.ts` 的 `knownPeople` 纳入 `peerFacts` 的姓名/ID；`memorySession.recall({ person })`
  从同醒冻结快照中按 ID 或姓名匹配该人，命中时在 JSON 结果追加只读 `peerFacts`（含 `relationTags`、
  `lastInteractionAt`、`interactionCount` 与带双时态/失效时刻的紧凑 `facts`），不发起新世界查询、不写回、
  沿用同醒缓存；无 `peerFacts` 或未命中时输出形状与旧结果一致。
- **验证**：新增 `peerFactsContext.test.ts` 覆盖全渠道（含当面/私信/随礼/酒席/家庭/关注/通讯录/偶遇/
  雇佣离职失效/约定/借贷）、旧镇无键、隐私隔离与人数/条数上界；`scenarioRecall.test.ts` 覆盖无 `--people`
  自动浮现人卡、同一人“打工+借钱+拖欠+婚宴”客观事实与主观看/猜/未了/听说并存、无好感分/自动清算与旧上下文
  无 `往来事实`；`memorySession.test.ts` 覆盖 `recall({ person })` 命中/缓存/无键兼容；`memoryV25Stability.test.ts`
  钉住旧镇上下文无 `peerFacts` 且重放逐字节一致。`pnpm typecheck`、改动文件 eslint 0 error、聚焦单测、
  快构建 `pnpm --filter @aivilization/residents... build` 与 `verify:loops` 118/118 通过；未调真模型。

## 11. 经历串联（记忆 P1）：`resident-associative-recall-v1`（2026-12-18）

按 `/tmp/opencode/associative-memory-p1-spec.md`、`/tmp/opencode/associative-memory-p1-addendum.md` 与主人提案
实现可重建的只读经历索引、1–2 跳有界联想、低频自愿闪回与扩展 `recall`；报告见
`/tmp/opencode/associative-memory-p1-report.md`。新开关 `resident-associative-recall`（定义条款
`gen2.associativeRecall`，`version: 'resident-associative-recall-v1'`，可选 `variant: 'facts' | 'thought'`，
依赖 `resident-memory-v2`）**在二代新镇默认关闭**；`county-g2` 定义不写该条款，旧镇/旧档上下文、提示词与
工具字节不变。未调真模型，以下只证明机制与确定性/离线档案行为。

- **只读索引与证据**：`packages/world/src/associativeRecall.ts` 是纯领域决策模块，只保留经历指针与线索标签，
  不复制正文，不写回新经历，不出提示句或建议；可按已提交记忆日志与人生骨架重建。六项确定性因子：
  线索稀有度（distinctiveness，家族内计数取倒数）、独立共现（同 category/subcategory 只算一个商品家族，
  不重复计分）、习惯化（同一线索签名重复出现衰减）、跨醒近期抑制（近 8 次醒来已展示的条目不再重播）、
  注意力竞争（复用 `residentPerception.ts` 的注意力排序与 `residentActivityStage`，忙时阈值提高）、
  当前关切（居民自己的目标/意向措辞）。居民自己标为转折点或情绪的经历只作为可选线索标签，代码不计算痛苦、
  重要性或情感强度；没有消费倾向权重，不规定怀旧、难过或联系谁。
- **上下文切片**：`apps/worker/src/openSociety/context.ts` 的 `buildAssociativeRecallContext` 只在开关打开时
  输出有界 `associativeRecall` 片段：`version`、`variant`、`seed`、当前场景（地点、在场人、天气来自
  `state.world.weather`/感知、活动阶段、注意力项、节令/节气/日期来自既有 `marketCalendarScheduleOf` /
  `marketDayFactsAt`、当前柜台商品、刚听到的事件文本、待办数）与定义商品目录分类。开关打开时
  `self.encounterRecall` 不再单独输出，偶遇片段折入该索引作为 `person` 线索家族，共用习惯化与跨醒抑制；
  关闭时保持旧 `self.encounterRecall` 字节。
- **深度与输出**：L0 不显示；L1 仅在熟悉地点/人物给一行熟悉提示；L2 每次醒来最多一条非必要片段，放在
  `【脑子里闪过】` 独立栏、位于当前情境/感知之前、非最后一行，不修改固定前缀。固定前缀只用居民自己的
  口吻解释一次：偶尔的脑海闪回是自然念头，不是请求或提醒，通常很快过去，是否在意由居民自己决定
  （不写“请忽略”或“你应该行动”）。两种写法变体 `facts` / `thought` 均带出处，供将来真模型对照；
  L3 是居民主动调用的 `recall` 扩展（地点、商品、类别、具体经历、时间、活动等字段），只在开关打开时出现，
  基础工具与未开启路径零增长。
- **只读轨迹**：每次规划可写一条独立只读轨迹 `associative-trace.jsonl`（档案目录、非 canonical journal），
  记录线索、各因子与抑制原因、展示内容/深度/写法；离线重算在内存传 `priorTraces` 且 `writeTrace: false`，
  不改源档案。
- **离线重算与对照命令**：`associative-recompute --root ARCHIVE` 只读重算旧档案，报告空回/重复率、线索来源
  分布、忙闲差异、必要信息遗漏、跨居民泄漏、额外醒来、输入字符增量、固定前缀字节与稳定性及耗时，并在
  前后校验源档案指纹（变化即抛 `associative-recompute-source-archive-changed`）。
  `associative-compare --root ARCHIVE` 用同一档案样本与种子跑开/关两档，输出多样性报告的“回声/趋同”指标与
  偏离手头事务比例、回复变化数及明细；真实模型对照只有调用方提供真实 `ReplayBenchModel` 时才运行，本次
  未运行任何真实模型，开启建议须待真实模型同种子对照后再定。
- **出现率收紧（按 lr39 首轮诊断根因）**：L1 旧门控只要求地点历史经历 ≥2 且不在近 8 次窗口内，常去地点
  （家/市场/学校/饭馆，最高到访 40 次）反复出现；现加 `familiarityMaxVisits=4`（>4 次的日常地点不再出
  L1）并改为同居民同地点 L1 全历史最多一次，已说或常去处回 L0 `habituated`。L2 旧门控只看总分，日常
  `person+place` 共现占 139/228；现要求具体情景线索（具体商品/某店出品/某次体验/转折点/情绪/节庆，或刚
  听到事件提到的实体按 1.5× 加权）、或 ≥3 个独立线索家族且含 `time`/`self`/`organization` 佐证、或只
  出现过一次的唯一地点指针，否则在阈值前记 `insufficient-evidence`。同时 `buildAssociativeRecallContext`
  的 `eventText` 不再把感知层常驻 `家里：`/`收入：` 基线行当作刚听到的事件（与 `attentionCompetitionOf`
  同一基线区分），lr39 `time:event` 由 2712 次降到 1465 次真实事件。门控未增加任何情感/重要性/消费倾向
  打分，也未把居民文字当事实；仍只按本人证据与固定六因子。
- **离线档案实测（`facts` 写法，仅确定性重算）**：lr39 收紧前 vs 收紧后（同一命令，源档案 3018 文件指纹
  `0c837517…a9106166f` 前后不变）：醒来 2712，L0 1785→2448（空白率 0.658→0.903）、L1 699→194、L2
  228→70（2.58%），出现任一条 0.342→0.097；跨醒窗口内重播 0，历史重复出现同一片段率 0.262→0.004；
  忙/急 567 次出现率 0.076→0.028、宽松 805 次 0.471→0.091、中间 1340 次 0.377→0.131；必要信息遗漏 0、
  跨居民泄露 0、额外唤醒 0；出现片段时共增 11978 字（每次出现平均 +45.4 字，按全部醒来平均 +4.42 字）；
  固定前缀关闭 `resident-agent-prompt-v26` / 开启 `resident-agent-prompt-v27` 净增 987 字节且跨醒稳定、
  片段入前缀/落末行违规均为 0；耗时 729010ms。按天出现率 0.134/0.057/0.039，L2 率 0.031/0.022/0；
  L1 历史到访只剩 2/3/4 次，L2 保留具体商品/唯一地点/事件点名实体。lr38-14d（固定副本，7.77 天、9977 文件
  指纹前后不变）9644 次醒来：L0 9043（0.938）、L1 399（4.14%）、L2 202（2.09%）、出现任一条 601（6.23%），
  忙/宽松/中间出现率 0.011/0.061/0.080，跨醒窗口重播 0、历史重复率 0.048，必要信息遗漏/跨居民泄露/额外唤醒
  均 0，平均每次醒来 +3.76 字，前缀净增 987 字节稳定；按天第 1 天 13.8%/L2 3.9%，第 2 天起 2.9%–7.9%、
  L2 1.0%–2.8%，第 7–8 天 3.2%/2.9%，L1 仅到访 2/3/4 次，无 >4 次常去地点复发。
- **验证**：`pnpm typecheck` 通过；聚焦 Vitest 15 文件 183 测试通过（新增常去地点、同地点再次醒来、日常
  人物+地点/睡觉、节庆具体线索、事件文本基线过滤等断言）；改动文件 ESLint/Prettier 0 error；快构建
  `pnpm --filter @aivilization/residents... build` 通过；`verify:loops --concurrency 4 --timeout-ms 600000`
  119/119 通过；`associative-compare --samples 2 --model-backend stub` 只读冒烟通过且源指纹不变。
  未联网、未改模型、未改档案、未调真模型。
- **已知限制**：离线确定性重算不等于真模型会想起或采取行动；场景变化门控目前只在首次醒来或场景签名变化时
  进入自由窗口（`idle`/`sleeping`），忙碌时多数醒来主动静默；L1 常去地点抑制/全历史一次与 L2 证据门控
  阈值（含 `familiarityMaxVisits=4`、事件实体 1.5×）来自两份旧档离线诊断，不是真模型结论；条目上的情绪/
  转折标签依赖居民自己写入，且商品匹配依赖文本中的商品名或柜台摘要；`associative-compare` 的偏离手头事务
  比例目前是确定性词面代理，语义判断须待真模型同种子开/关对照；`thought` 写法已由单测覆盖但未单独跑完整
  旧档重算。以上均为确定性单测/离线档案证据，不能替代真实运行。

## 12. 记忆架构第一阶段：拆开关、诊断无关状态与回放对照（2026-12-18）

按 `/tmp/opencode/memory-arch-final.md` §2–7 的第一阶段与协调人确认（两个新开关默认关，`county-g2`
默认字节不变，旧开关语义不变）实现；共享契约见 `packages/memory/src/memoryArch.ts`，报告见
`/tmp/opencode/associative-memory-p1-report.md`。第一阶段仍为影子开关：旧镇与旧档不隐式升级，新路径
不改写旧档案，不把新简报上线。未调真模型、未联网。

- **拆开关（根治）**：新增定义条款 `gen2.experienceGraph`（`resident-experience-graph-v1`）和依赖它的
  `gen2.spontaneousRecall`（`resident-spontaneous-recall-v1`，可选 `facts`/`thought`）；两者都需
  `resident-memory-v2`，缺图的 `spontaneousRecall` 在定义校验拒绝（`spontaneousRecall:needs-experience-graph`）。
  特性键为 `resident-experience-graph` 与 `resident-spontaneous-recall`，新镇默认关闭；旧
  `resident-associative-recall` 仍表示“图 + 扩展主动 recall + 允许自发浮现”全开，切片不带新标记，旧档
  上下文/字节不变。图开关开启时上下文切片带 `experienceGraph: true`（旧开关不带，旧档字节不变），仅图无自发时再带
  `spontaneousRecall: false`（缺省表示允许自发，旧开关与图+自发都省略该标记，旧开关靠不带
  `experienceGraph` 标记保持旧字节）。图开关复用既有
  `resident-agent-prompt-v27` 扩展与工具表，切自发开关不改共享前缀或工具表 schema；能力目录新版本
  `open-capabilities-v112`（旧开关仍 `open-capabilities-v111`）。
- **诊断无关的紧凑激活状态（根治）**：拆分后的新策略（切片带 `experienceGraph: true`）不再从
  `associative-trace.jsonl` 恢复冷却或场景签名，只在现有醒来记录里保存：
  `version: 'resident-associative-recall-state-v1'`、上一场景签名、上一深度、近 8 次有限展示记录与曾熟悉
  地点键（`AssociativeRecallState`）。普通居民驱动存在 `conversation.json` 的 `associativeRecallState`
  字段（含进行中/保持/截断/步骤保存/压缩各保存点），小型 `dossier-v1` 驱动没有会话文件，存于
  `associative-recall-state.json`；不新增逐字段送达账本。旧开关继续读旧轨迹，图开启但自发关闭时不写状态
  也不写轨迹并清除残留拆分状态。删除或伪造诊断文件不改变下一次规划与请求；诊断文件仍可写作用于观察。
- **运行时覆盖与对照命令（根治）**：`effectiveManifestWithOverrides` 和 `OpenSocietyRuntime` 选项同时支持
  旧 `associativeRecall` 与新 `experienceGraph` / `spontaneousRecall`，只在内存中生成有效 manifest，
  不重写已存档案；自发开但图关的覆盖报错 `spontaneous-recall-needs-experience-graph`。新增只读
  `memory-arch-compare`（`memory-arch-compare-v1`）：在同一只读档案副本、同一种子与样本上重放四组
  （全关、仅图、图+自发 `facts`、图+自发 `thought`），用实际写入 trace 目录的
  `system-prompt-*.txt` / `tools-*.json` 文件字节比较前缀与工具，报告空白/出现率、用户消息与回复变化，
  并在前后校验源档案指纹，默认 `--model-backend stub` 不调真模型。
- **验证与限制**：（见下）

### 12.1 分开关回放对照（`memory-arch-compare`，lr38-14d 只读夹具）

在共享只读夹具 `/tmp/opencode/memarch-p1-snapshots/lr38-14d` 上以同一抽样/同一种子
（`replay-bench-v1`）分别重放四组，`--samples 2 --model-backend stub --memory resident-memory-v2`，
输出 `/tmp/opencode/memarch-compare-lr38.{md,json}`（耗时 927,554 ms）。桩模型只回放旧档回答，未调真模型。

| 分组                         | 比较醒来 | 空白率(L0) | 出现醒来 | 实际前缀版本                     | 系统字节 | 工具字节 |   合计 | 用户消息均值 |
| ---------------------------- | -------: | ---------: | -------: | -------------------------------- | -------: | -------: | -----: | -----------: |
| 全关（无图无自发）           |        2 |          — |        0 | `resident-dossier-prompt-g2-v22` |    7,565 |   17,474 | 25,039 |      2,451.5 |
| 仅开图（主动查可用，无自发） |        2 |          — |        0 | `resident-dossier-prompt-g2-v26` |    7,847 |   18,150 | 25,997 |      2,451.5 |
| 图+自发（facts）             |        2 |      1.000 |        0 | `resident-dossier-prompt-g2-v26` |    7,847 |   18,150 | 25,997 |      2,451.5 |
| 图+自发（thought）           |        2 |      1.000 |        0 | `resident-dossier-prompt-g2-v26` |    7,847 |   18,150 | 25,997 |      2,451.5 |

| 基线 → 处理              | 系统字节差 | 工具字节差 | 合计差 | 用户消息变化醒来 | 回复变化醒来 | 用户消息平均字符差 |
| ------------------------ | ---------: | ---------: | -----: | ---------------: | -----------: | -----------------: |
| 全关 → 仅开图            |       +282 |       +676 |   +958 |                0 |            0 |               0.00 |
| 仅开图 → 图+自发 facts   |          0 |          0 |      0 |                0 |            0 |               0.00 |
| 仅开图 → 图+自发 thought |          0 |          0 |      0 |                0 |            0 |               0.00 |

- 字节来自每次醒来实际写入 trace 目录的 `system-prompt-*.txt` 与 `tools-*.json` 文件大小（同组按
  sha256/版本聚合）。图开/关的前缀+工具差 958 字节是该 g2 档实际请求字节；旧 `county-g2` 默认全关时
  仍是原 `resident-dossier-prompt-g2-v22`/`v26` 字节，未改旧档。
- 自发开关在图上叠加 facts 或 thought 时，前缀、工具表、用户消息与回复变化均为 0，证明它在同一策略内
  只影响自发浮现内容；本样本两组自发均 L0 空白（出现 0/2），因此**不能**据此说明自发出现时的效果或
  模型反应。
- 源档案指纹前后均为
  `9f206f833c71d92e6b1d54b8660ad7186e9031ca55a1b23d56def841ed38c253`（10,155 文件，未变）。
  限制：仅 2 个醒来样本 + 桩模型，属于确定性字节/接线冒烟，不是统计结论或真模型证据；未替换上述
  生产简报，第一阶段保持影子。

### 12.2 第一阶段集成验收（生产图 + 主动回想 + 授权事实）

新增生产链路集成测试 `apps/residents/src/memory/phase1Acceptance.test.ts` 与影子读端测试
`shadowRecall.test.ts`（均不调用真模型），覆盖定稿 §6–7 的第一阶段验收：

- **同一输入重建一致**：生产 `buildExperienceGraph` 两次构图的结果逐项相等；
  `updateExperienceGraph` 用增量事件/新快照更新后与全量重建相等，重复增量幂等，查询结果一致。
- **翻页找齐第五笔**：生产授权事实投影（5 笔已违约借贷 + 案件裁决）入图后，主动 `recall` 以
  `limit:1` 逐页翻完，五项违约与法院救济各恰一条，无重复来源键，按时间稳定排序；必要事实的
  `breach-remedy` 五项在第五项同一行给出“后来补救/裁决/金额”，明细路由指向真实原始引用。
- **传闻不升格**：仅有经历与传闻来源时图边仍为 `hearsay`，无授权事实节点；主动召回返回
  `nature:'hearsay'`、`provenance:'hearsay'` 与私有片段回查依据，不出现 `world-fact`。
- **秘密隔离**：给发送者与收件人增加私信/耳语前后，旁观者的授权投影、上下文简报、构图、主动召回
  与必要事实逐字节相同且不含秘密文本；收件人能看到私信原文，耳语旁观者只知发生过对话、无原文。
- **诊断与观众视图无关**：拆分策略下删除/伪造 `associative-trace.jsonl` 及观众/观察文件不改变下一次
  规划、`shown`、状态或唤醒文本；图/主动/联想模块源码不导入观察、观察者或体征只读上下文。
- **§6 三条读路注入验收**：对场景（结构化简报）、主动 `recall`、自发浮现三路分别注入空图、含唯一
  图内片段的图与只存在于原始日记/随手记的诱饵。空图不冒出任何可选记忆且必要事实（`stakes`）保留；
  唯一片段在三条路各自按触发可取；诱饵永不出现。新结构化排版器只接收 `StructuredDossierMemory`，
  对伪装的原始 `WorkingMemory`/`todayJots` Proxy 也抛出读取即失败，源码扫描确认场景构建与结构化排版器
  不接触原始经历/随手记/整理集合；旧兼容原始路径仍可用。主动召回未授权时只返回摘要，授权事实原文只
  经 `recallDetailLookup` 对真实引用展开，空结果/查无权限失败关闭；私人原始片段只按图候选携带的精确
  引用（`lookupBasis`）解引用，不扫全文匹配。
- **影子读端与开关**：`server.ts` 新增仅识别 actor 令牌的 `GET /memory/shadow` 与
  `POST /memory/shadow-detail`；拒绝请求中伪造观众 id/未知字段/非法引用，观察者 403、未认证 401、
  管理员令牌走非管理员路径为 404。`prepareResidentMemoryGraph` 校验投影版本、观众、镇、模拟时刻、
  修订号与 `commitSequence` 一致；远端失败/畸形响应不致命并退回私有图，关闭/旧开关不发出任何影子请求；
  拆分策略下仅图与图+自发请求同一系统前缀/工具表，切自发不改共享前缀或工具表 schema。
- **生产图查询补齐**：共享 `MemoryGraphQuery` 支持 `terms`（或匹配，和 `text` 仍为 AND）、
  `provenance` 四级出处过滤、`correction` 纠错/旧版本查询、`sourceTypes` 与 `includeLifeSpine`；
  候选携带 `provenance`、`recordKind`、`revision`、`intentStatus`、`turningPoint`、`entities`、
  `intention`、`lifeNode`、`temperamentChange`、`personCard` 等结构化字段，主动召回把多词合并、
  过滤与人生节点开关直接编译为一次图查询，不再整图拉取合并。消息/听说授权事实分别保留
  `message`/`heard` 来源与 `told` 出处，不因渠道进入图就升格为亲眼所见世界事实。
- **丁线夹具与只读档案复核**：`node apps/residents/scripts/verify-memory-arch-fixture.mjs --json`
  通过（10,155/10,155 文件，digest `9f206f833c71d92e6b1d54b8660ad7186e9031ca55a1b23d56def841ed38c253`，
  可写 0）；`audit-memory-arch.mjs --fixtures` 12/12 通过（聚合 18 项：full 11、明示溢出 5、
  静默漏项 2、夹具禁止泄漏 0，重试一致）。只读档案旧版基线：lr38-14d 9,821 请求 / 65,344 项
  （完整 17,641、明示溢出 44,342、静默漏项 3,361），lr39-full 2,893 请求 / 6,860 项（完整 3,848、
  明示溢出 2,152、静默漏项 860）；档案模式未配置禁止泄漏规则，`leaks=0` 不构成旧档无泄漏证明。
- **lr38-14d 只读影子耗时**（冻结快照 commit 82193、模拟时刻 681,300,000；单进程共享机，只作参考）：
  载入只读状态 207.7 ms；141 个 `memory.jsonl` 共 13,121 事件、35,471 条授权事实、79,606 节点、
  189,142 边；完整授权投影均值 6.67 ms / P95 11.66 / 最大 18.81；构图均值 44.55 ms / P95 100.66 /
  最大 139.90；三路查询共 423 次均值 1.21 ms / P95 2.96 / 最大 17.48（voluntary 均值 1.95、
  scene 0.89、spontaneous 0.78）；普通醒来必要事实均值 10.14 ms / P95 16.42 / 最大 26.50；单醒
  影子总耗时（投影+构图+三路查询+必要事实）均值 64.98 ms / P95 126.67 / 最大 167.00。另跑乙线
  构图基准（仅私有事件，不含授权事实）：141 居民/13,121 事件，构图均值 17.79 ms / P95 39.16 /
  最大 63.60，查询 564 次均值 0.34 ms / P95 0.91 / 最大 4.99；基准前后快照指纹不变。
- **限制**：以上均为确定性单测、脚本闭环与只读快照单进程计时，不是真模型运行或在线端到端延迟；
  第一阶段仍为影子开关，不替换现行简报/提示词/工具表，不自隐式升级旧镇旧档；旧开关保留旧轨迹
  冷却语义，新拆分策略才使用紧凑状态；`memory-arch-compare` 仅抽样 2 醒/组且为桩模型，不能证明
  真模型反应或自发出现时的质量。

## 13. 记忆架构第二阶段甲线：四栏新简报（2026-12-18）

按 `/tmp/opencode/memory-arch-final.md` §5、§6 与第 7 节第二阶段“甲”实现，挂在
`resident-experience-graph` 拆分策略下（定义条款仍为 `resident-experience-graph-v1`；第一阶段该开关
只做影子、没有运行镇开启过，所以不另起条款版本）。开关关着时旧镇、旧档的提示词、简报和工具表逐字节
不变；旧 `resident-associative-recall`（v27）不变。报告：`/tmp/opencode/memarch-p2-laneA-report.md`。

- **唯一排版入口（根治）**：`apps/residents/src/brainInput/residentBrief.ts` 的
  `layoutResidentBrief` 只收结构化输入（上下文切片、世界端普通醒来必要事实
  `necessary-facts-v1`、图的 `StructuredDossierMemory`），返回结构化结果（四栏、每栏 token、
  可选记忆 token、裁掉了什么及原因、必要项总数与移到 recall 后的条数、给乙线的渲染标记）。首次
  （`opening`）、接续（`wake`）、二级压缩后（`compacted`）、溢出/坏档/中断后重开（`recovery`）都走
  它；只有 `opening`/`recovery` 带“上次停在”。旧的先拼文本再按标题白名单回捞（漏掉人生脉络）、
  当日随手记直取、补最近四条经历、逐醒“【记忆】本次醒来是 E…”说明，新策略一概不再调用。
- **四栏**：【此刻有关的事实】（时间地点身体钱、工作家里职权、利害账、身份变化、必要事实一项一行）、
  【我】（身份 ≤150；自述、此刻想起的打算、缺尾时的上次停在合计 ≤150）、【脑子里闪过】（0/1 条，
  只在眼前之前）、【眼前的人和事】（为什么醒、待回应、听到的话、私信、身边、图选出的人/人生节点/
  旧事短句、菜单句柄与说明、路牌、任务）。空栏不出；引用里的【】转成〖〗，不能伪造栏目。
- **预算**：整条动态消息首轮上限 2,400（可配），可选记忆合计 ≤450（我 ≤150，闪过+场景 ≤300），按
  来源片段键去重。超限时依次让出：闪过 → 场景可选 → 个人可选 → 现场说明 → 事实说明 → 身份尾行 →
  必要事项整项移到“（还有 N 条必要事项没列全，用 recall 查〔about=记录〕…）” → 带入口的菜单/待回应/
  私信。`recall about=<记录>` 在图里按原始引用精确命中，测试按提示真的翻到每一条。
- **结构化场景（根治）**：`buildStructuredDossierMemory` 去掉按上下文双字词的全文 OR 扫描，改为场景
  路一次查询 + 每位在场/待决/来信者一次按人查询（私人片段）与一次往来计数（只给笔数和 recall 入口）。
- **共享前缀（根治）**：`RESIDENT_AGENT_SYSTEM_PROMPT_G2_GRAPH`（`resident-agent-prompt-v28-graph`），
  第一人称，只在这里解释一次四栏、记忆工具与结束醒来；工具表沿用 `RESIDENT_AGENT_TOOLS_G2_V2_ASSOCIATIVE`，
  开关自发不改前缀与工具表。`dossier-v1` 驱动的拆分策略只换用户消息为同一排版结果，前缀不变（限制）。
- **必要事实读端**：`GET /memory/shadow` 同一状态顺带返回普通醒来必要事实；新增
  `POST /memory/necessary`（只收 `decisionType` 与可选 `counterpartyId`，按调用者本人），客户端
  `fetchNecessaryFacts`，供乙线提交前检查复用；决定类型到类别的表移到共享契约
  `NECESSARY_DECISION_CATEGORIES`，世界端同用一份。
- **给乙线的标记**：排版结果里的 `rendered.deliveryMarks` 使用共享契约 `necessary-delivery-marks-v1`
  （`@aivilization/memory`），经 `attachBriefDeliveryMarks`（调用 `attachNecessaryDeliveryMarks`）
  直接挂到本次发给模型的用户消息对象上；被裁掉半截或移到“还有 N 条，用 recall 查”的项不标，消息复制、
  改短或下次醒来从磁盘读回时自动失效。全线只留这一个接缝（不再另设 `renderedBrief` 参数）。
- **量测**：醒来 trace 的 `brief` 字段与压缩 trace 的 `compaction.brief` 记录模式、总 token/上限、
  各栏 token/行数/可选 token、必要项总数与溢出数、按“栏:类:原因”计的裁剪数与前 40 条裁剪行。
- **离线对照命令**：`memory-brief-compare --root 档案 --out 醒来.jsonl`（只读、前后指纹校验）逐次醒来
  重建上下文、授权投影、必要事实与私有图并排版；`scripts/compare-memory-brief.mjs` 用丁线独立枚举器审计
  新旧两份简报（完整/明示溢出/静默漏项、私信泄露、重复行、人生节点）并分层抽样。
