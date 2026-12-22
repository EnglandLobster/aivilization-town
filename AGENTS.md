# AIvilization Town 工程约束

本文件只写自动检查抓不到、却决定对错的判断。能机检的规则已经写成 lint 或测试（见 §8），
不在这里复述；代码、类型和 schema 已经说清楚的事也不再写一遍。代码与文档冲突时，先确认是哪一边
过期，在同一个变更里改掉，不留两套真相。

## 0. 核心工程思维

- **拉远找短（Zoom Out & 约束理论 TOC）**：警惕 AI 陷入局部最优与隧道视野（Local Overfitting /
  Tunnel Vision）。每次设计和动刀前先退后一步，对标真实人类社会大规模运行的机制与项目北极星，识别
  当前限制全局上限的最短板；不在非瓶颈细枝末节过度雕花或局部拟合。
- **第一性原理根治，严禁糊补丁（First-Principles Root-Cause Fix）**：修复任何 bug 或卡点必须下沉
  到底层领域模型找真根因。凡是需要在适配器/转换层叠 `if-else` 绕过校验、或只靠塞报错提示词糊弄过
  去的地方，一律停手回到底层领域契约根治，并删掉旧绕路代码。
- **Delete First + Shift Left（严禁叠 v1/v2 兼容层）**：改了就是原地推翻替换。旧代码、旧多态工具表、
  旧双层 JSON 回执、旧提示词/旧哈希钉子测试和旧门禁一律先删净，绝不为迁就旧测试或历史形状保留
  v1/v2 双套并存兼容补丁；契约问题左移到 schema 与领域源头一次性根治。

## 1. 证据边界

已实现的机制、可执行的管线、经验复现和规模结论是四个不同的证据等级，任何代码、注释、文档都不得
把低一级说成高一级。确定性冒烟、合成夹具、提示式 `--mode verification` 运行和模型写出的文字都不是
成熟运行的证据；只有已提交的事件能证明一件事发生过。报告结果时写清真实限制，不把切片完成说成整体完成。

## 2. 归属

- 动手前先回答：这个概念属于哪个限界上下文、哪个聚合守它的不变量、它是领域规则、应用编排、
  基础设施还是只读投影。答不出来，就不要往 `world`、`worker` 或大 switch 里加代码。
- 领域包给出纯决策（`state + command + policy -> events | rejection`）和事件 applier；居民会碰到的拒绝
  在产生处就是有类型的事实（`refusal(代码, 字段)`，登记在本包 `refusals.ts`），不拼成句子；拒绝原因稳定、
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
- 改契约与重构遵循 **Delete First**：直接原地推翻替换旧实现、删净旧分支与旧测试/旧哈希钉子，
  严禁叠 v1/v2 兼容壳与死代码；只为已确立的领域边界和实际运行中的镇保留必要迁移。
- 工具层对齐 Coding Agent 原生分布（1 工具 = 1 清晰意图、全 `snake_case` 工具名与参数名、零裸
  `object`、精确 `required`、纯文本/紧凑表格回执）；定义变大（商品、行业）不加工具 schema。契约只有
  `aiNative/toolContract.ts` 一份，参数写什么执行器就读什么：不加翻译层，不静默丢参数。

## 7. 开放居民

- 文字不创造事实：帖子、消息、wiki、私人认知不能改变钱、产权、库存、身体或位置。身份只来自 token，
  模型不能提供 actor ID。居民自己定目标；机制只改变选择的代价，不替人做选择
  （`specs/SOCIETY_ARCHITECTURE.md`）。
- 默认上下文有界，更多信息靠授权查询；常态预览、主动查询、行动回执和会话历史的区分见
  `specs/RESIDENT_CONTEXT_DELIVERY.md`。canonical planner 的上下文与居民提示词互不渗漏。
- 城市 App 的 wiki 只索引原文和作者填写的元数据：不做自动摘要、合并观点、共识、评分或排名。
- 提示式验收和无剧情自由运行分开报告；实验 journal 里的成功不等于 canonical 或跨分区支持。

## 8. 远端 CI 门禁

远端 CI（`.github/workflows/ci.yml`）强制拦住以下七条底线：

| 底线                                                                    | 检查                                                                                                                               |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 代码格式与静态检查（含层级边界、纯层约束、零警告）                      | `./node_modules/.bin/prettier --check .`、`./node_modules/.bin/eslint --max-warnings=0 .`                                          |
| 严格类型（含 `exactOptionalPropertyTypes`、`noUncheckedIndexedAccess`） | `pnpm typecheck`（`tsconfig.base.json`）                                                                                           |
| 钱物守恒、国际收支对平、复式交易平衡                                    | `packages/economy/src/accounting.ts`、`apps/worker/src/openSociety/g2MoneyConservation.test.ts`、`moneyMagnitudeGuard.test.ts`     |
| 重放一致（按提交逐字节重放与快照恢复）                                  | `packages/sim-core/src/replay.test.ts`、`apps/worker/src/openSociety/liveStateIsReplayState.test.ts`、`commitDraftLineage.test.ts` |
| 二代镇生活与经营闭环（26 工具 `snake_case` Coding-Agent-Native 闭环）   | `pnpm verify:loops`（`apps/residents/src/verifyLoops.ts`，CI 分片 `1/3..3/3`）                                                     |
| 告诉居民的话与镇上事实一致、照做行得通（不发模型请求，固定种子）        | `verify:rehearsal`（`apps/residents/src/rehearsal/`）；真跑前手动跑更长、更多种子                                                  |
| 能力边界与核心不变量                                                    | `apps/worker/src/openSociety/capabilityBoundaries.test.ts`、`kernel.test.ts`、`aiNative/aiNativeWorldConsistency.test.ts`          |

提交前也可通过 `.githooks/pre-commit` 或 `pnpm fix` 自动修复格式与可修复 lint 项。一代镇冻结在 git 标签上，主干不再逐字节钉死历史文件哈希。

## 9. 完成

跑 `pnpm typecheck` 和改到的测试，改到居民读到的话、工具或醒来时再跑 `verify:rehearsal`，涉及居民 CLI 时再跑相关的 `pnpm --filter @aivilization/residents verify:*`。合进一个包就
更新 `specs/SOCIETY_STATUS.md` 对应的行。汇报行为变化、兼容性、验证结果和仍然存在的真实限制。
