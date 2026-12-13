# AIvilization Town 工程约束

本文件只写自动检查抓不到、却决定对错的判断。能机检的规则已经写成 lint 或测试（见 §8），
不在这里复述；代码、类型和 schema 已经说清楚的事也不再写一遍。代码与文档冲突时，先确认是哪一边
过期，在同一个变更里改掉，不留两套真相。

## 1. 证据边界

已实现的机制、可执行的管线、经验复现和规模结论是四个不同的证据等级，任何代码、注释、文档都不得
把低一级说成高一级。确定性冒烟、合成夹具、提示式 `--mode verification` 运行和模型写出的文字都不是
成熟运行的证据；只有已提交的事件能证明一件事发生过。报告结果时写清真实限制，不把切片完成说成整体完成。

## 2. 归属

- 动手前先回答：这个概念属于哪个限界上下文、哪个聚合守它的不变量、它是领域规则、应用编排、
  基础设施还是只读投影。答不出来，就不要往 `world`、`worker` 或大 switch 里加代码。
- 领域包给出纯决策（`state + command + policy -> events | rejection`）和事件 applier；拒绝原因稳定、
  可测试。跨聚合的事由应用层（`packages/world/src/handlers/`、authority、materializer）编排，
  应用层不重写领域公式、不偷偷修正领域状态。
- `world` 是集成边界，不是领域算法的收容所：能独立表达的规则先放进领域包，再在 `world` 接适配器。
- projection/reducer 只按事件重建状态，不判断"该不该发生"，这个决定必须已经写在事件里。
- 拆分按业务能力，不按技术类型；不建无归属的共享大包，不为"将来可能需要"加抽象。抽象至少要守住
  一条真实不变量、隔离一条明确的变化轴，或者挡住一条不允许的依赖。
- `credit` 拥有质押登记与双边借贷合同；被押资产所在上下文通过留置端口拒绝转移，`world` 只按合同
  转移被押资产。`materials` 拥有工序会话、耐用品批次、易腐批次与副产品台账；堂食是带顾客在场的工序。
- `knowledge` 拥有发明工件、谱系与持有，只依赖 `sim-core`、`authority`；定律与产出仍归 `materials`。
- `authority` 拥有章程内核、授权来源闭集（章程授予 / 法定 / 裁定）与指挥范围；`credit`、`society`
  各有一条向下依赖 `authority` 的边，复用共享条款内核，不再镜像其形状。
- 破产管理人只经 `adjudicated` 授权，受理即置原授权 `suspended`；宪制只组合闭集构件，上级法底线颁布与执行时都校验。

## 3. 读侧不回流

观察（`observation/`）与体征（`vitality/`）是独立的只读上下文，只来自已提交事实、身体活动阶段和
运维元数据，两条来源永不混成一张表。它们给人看，不进入居民上下文、工具、路牌、身边所见或任何
规则，不成为第二本账或第二份事实来源。写侧改事件形状只改防腐层；读不懂的事件计入"未翻译"并在
报告里列出，不静默丢弃。导入方向由 lint 强制。

## 4. 回放、时间与事件

- 纯层（领域包、`authority`、`world`、`content`）不读墙钟、不取随机、不读环境、不做 I/O，由 lint
  强制。时间来自模拟时钟，随机来自可审计的确定性种子，都作为参数传入。
- 命令是意图，事件是已发生的事实，用过去式命名，payload 携带回放所需的最终事实。
- 历史事件的解释永不改变：新规则影响回放时，升 policy 或事件 schema 版本，或写显式兼容分支，
  不猜。新字段一律 optional，并给旧快照明确的 normalization 默认值。
- 跨越多个 cadence 的推进必须逐个边界补算非线性、概率性或有状态的效果；只有严格可加的效果才能
  合并计算，并且要有合并与逐段相等的测试。cadence scheduler 只枚举边界、调用领域决策，不承载公式。
- 写入要幂等（稳定的操作键与期望流版本），支持前滚恢复：流变化前先持久写下 pending 标记，重启后
  补完。不要为通过测试削弱不变量或吞掉错误。

## 5. 钱与物

任何余额变化只能是以下之一：

1. 国内账户之间的转移；
2. 货币当局注入；
3. 向非流通账户销毁或移出（死亡、迁出等）；
4. 市场或镇外账户与国内流通账户之间的交换。

新的资金流使用 `@aivilization/economy` 的平衡 `AccountingTransaction`（不平衡会抛错）。税、工资、
分红、补贴和公共预算都是转移，不改变 `moneySupply`；`moneySupply` 是流通账户的投影，不是业务变量。
铸币、销毁和镇外流动标明对手部门。库存同样守恒：预留要真的移出可用库存，释放时原样归还。
不得改动已有结算与守恒逻辑来"修"测试；改结算语义就升 policy 版本。

## 6. 策略、特性与契约

- 可调规则是带校验函数的版本化 policy，不散落魔数；领域函数通过参数拿到本镇的目录与条款
  （定义数据见 `specs/TOWN_DEFINITION_REFACTOR.md`）。一个村子和一座城取值不同的是定义；
  说明机制怎么运作的是代码加策略版本。
- 新特性默认关闭，建镇时显式打开，manifest 记录版本；关闭时工具表、居民上下文、状态摘要和日志
  字节与基线相同，并用测试钉住。已有的镇不隐式升级。
- 一个特性 = 一个策略键 + 一个目录 + 一处注册：删掉目录和注册行，其余代码仍能编译、测试仍绿。
- 契约只增不改：破坏性变化用新版本号，旧读取器保留到所有已落盘镇迁走；同时接受新旧版本时显式分支。
- 工具表零增长：新增居民能力只能来自新的机制角色，并说明它支撑哪一个；定义变大（商品、行业）不加
  工具 schema。

## 7. 开放居民

- 文字不创造事实：帖子、消息、wiki、私人认知不能改变钱、产权、库存、身体或位置。身份只来自 token，
  模型不能提供 actor ID。居民自己定目标；机制只改变选择的代价，不替人做选择
  （`specs/SOCIETY_ARCHITECTURE.md`）。
- 默认上下文有界，更多信息靠授权查询；常态预览、主动查询、行动回执和会话历史的区分见
  `specs/RESIDENT_CONTEXT_DELIVERY.md`。canonical planner 的上下文与居民提示词互不渗漏。
- 城市 App 的 wiki 只索引原文和作者填写的元数据：不做自动摘要、合并观点、共识、评分或排名。
- 提示式验收和无剧情自由运行分开报告；实验 journal 里的成功不等于 canonical 或跨分区支持。

## 8. 已由检查强制的规则

这些规则违反时 `pnpm check` 会失败，改规则就改检查本身：

| 规则                                                                                      | 检查                                                                            |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 包依赖方向、禁止深路径与相对路径跨包导入、领域包不导入 `content`                          | `eslint.config.js` `WORKSPACE_LAYERS`                                           |
| 读侧（`observation/`、`vitality/`）不被写侧与居民侧导入                                   | `eslint.config.js` + `apps/worker/src/openSociety/observation/boundary.test.ts` |
| 纯层不读墙钟、随机、环境、定时器、网络、文件系统；不用 `as unknown as`                    | `eslint.config.js` `PURE_LAYER` + `apps/server/src/repositoryRules.test.ts`     |
| `import type`、无悬空 promise、无失效的 disable 注释                                      | `eslint.config.js`                                                              |
| 严格类型（含 `exactOptionalPropertyTypes`、`noUncheckedIndexedAccess`）                   | `tsconfig.base.json`                                                            |
| 每个包只暴露 `src/index.ts`（加声明过的只读入口）；无 utils/helpers/Manager 杂物模块      | `apps/server/src/repositoryRules.test.ts`                                       |
| 文档与注释里引用的仓库文档和 `AGENTS.md §N` 都存在；根指令的字节上限                      | `apps/server/src/repositoryRules.test.ts`                                       |
| 居民静态提示词与工具改动必须升 `RESIDENT_AGENT_PROMPT_VERSION`                            | `apps/residents/src/residentAgentPrompt.test.ts`                                |
| 能力目录的名称与参数改动必须升 `OPEN_CAPABILITY_CATALOG_VERSION`                          | `apps/worker/src/openSociety/catalogVersion.test.ts`                            |
| 每个能力有能力边界                                                                        | `apps/worker/src/openSociety/capabilityBoundaries.test.ts`、`kernel.test.ts`    |
| 提交的 Skill 与生成源一致（改 `residentSkill.ts`/`societySkill.ts`，不改生成的 Markdown） | `apps/residents/src/skillCommitted.test.ts`                                     |
| 实验特性注册表：键、CLI 旗标、环境变量唯一且成形，并写进 `runtime.env.example`            | `apps/worker/src/experimentalFeatures.test.ts`                                  |
| v0 定义字节永不改变                                                                       | `apps/worker/src/openSociety/v0*.test.ts`                                       |
| 复式交易平衡                                                                              | `packages/economy/src/accounting.ts`                                            |
| 格式（Prettier）与提交空白                                                                | `pnpm format:check`、CI `git diff --check`                                      |

## 9. 完成

本机跑 `pnpm typecheck`、`pnpm lint` 和改动涉及的测试文件（全量测试只由远端 CI 跑），涉及居民 CLI 时再跑相关的
`pnpm --filter @aivilization/residents verify:*`。合进一个包就
更新 `specs/SOCIETY_STATUS.md` 对应的行。汇报行为变化、兼容性、验证结果和仍然存在的真实限制。
