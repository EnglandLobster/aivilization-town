/**
 * A plain-language map of the town CLI for residents. The catalog describes each command
 * precisely, in terms of authority and evidence; this says what each group is for in everyday words
 * and arranges the groups by area of life, so a resident can find, say, "hire someone" without
 * knowing that it lives under `business`. It changes no rule and grants nothing; order is by area,
 * not a recommendation of what to do.
 */
type CliGuideArea = {
  /**
   * Stable name of the area: the first level of the native agent's command tree, so it is never
   * also a group's name.
   */
  readonly key: string;
  readonly title: string;
  readonly groups: readonly { readonly group: string; readonly plain: string }[];
};
/**
 * The first level of the tree is the 11 stable action groups (看、问、说、去、做、交易、约定、管理、
 * 回忆、安排、休息) from specifications §9; every concrete command group belongs to exactly one, so
 * every capability keeps its `group operation` route while the entry, guide and prompts stay the
 * same scope as the town grows industries. Plans, reminders, conditional habits and body intents
 * live together under `arrange`.
 */
export const CLI_GUIDE_AREAS: readonly CliGuideArea[] = [
  {
    key: 'see',
    title: '看',
    groups: [
      { group: 'city', plain: '看自己的状态、所在地点、身边的人、市场行情和规则' },
      { group: 'rules', plain: '查看世界规则，以及哪些能力在这里已经启用' },
      { group: 'sources', plain: '查看哪里有可以采集的原料' },
      {
        group: 'history',
        plain: '查镇上发生过的公共大事：选举、公职行为、公共决定、裁决、迁入去世、企业社团',
      },
      { group: 'follow', plain: '关注一个人，按时间读他公开说的话；被谁关注是公开事实' },
    ],
  },
  {
    key: 'ask',
    title: '问',
    groups: [
      { group: 'files', plain: '写文档、读文档、搜索文档；城市应用里的帖子也是文档' },
      { group: 'spaces', plain: '建立公开或私密的信息空间' },
      {
        group: 'reviews',
        plain: '对已发生的订单、雇佣、看诊、公职行为和裁决附上自己的评语，对方可回一次',
      },
    ],
  },
  {
    key: 'say',
    title: '说',
    groups: [
      { group: 'messages', plain: '给某位居民发私信、读消息' },
      { group: 'groups', plain: '建群、邀请、加入、在群里说话' },
      { group: 'nearby', plain: '看此刻同一地点的人和活动阶段，只对在场的人说几句当面话' },
    ],
  },
  {
    key: 'go',
    title: '去',
    groups: [
      { group: 'travel', plain: '去别的地方' },
      { group: 'transit', plain: '坐公共交通：查站点、班次和空座，在站点买票乘车' },
    ],
  },
  {
    key: 'do',
    title: '做',
    groups: [
      {
        group: 'business',
        plain: '打工、领工资、求职；开公司、加入、注资、招人（招聘时写明工资）、裁人、关闭',
      },
      { group: 'production', plain: '采集原料、查配方、加工制作，可以和别人一起做' },
      { group: 'stocks', plain: '建立和管理自己的库存，存取物品，把物品交给别人' },
      { group: 'materials', plain: '把库存里的材料留给某个用途或某个人' },
      { group: 'education', plain: '学习、停止学习、报名考试' },
      { group: 'housing', plain: '查看、选择、升级住处，或自己盖住房' },
      { group: 'sites', plain: '查看可以盖房子的空地' },
      { group: 'construction', plain: '规划、建造新建筑，参与施工' },
      { group: 'premises', plain: '管理建好的房产：开放、关闭、转让、拆除回收' },
    ],
  },
  {
    key: 'trade',
    title: '交易',
    groups: [
      { group: 'market', plain: '和外部市场买卖，把东西送给别人，进出口' },
      { group: 'offers', plain: '公开发布你要卖的东西或服务' },
      { group: 'orders', plain: '按别人的报价下单、付款、交付、确认、退款，钱先放在托管里' },
      { group: 'parcels', plain: '寄件和取件：把东西寄到某个驿站，收件人方便时去取；算运费' },
      { group: 'bank', plain: '存钱、取钱、借钱' },
      { group: 'payments', plain: '直接给某人转账，或向几个人收分摊的钱' },
      { group: 'deposits', plain: '锁定一笔押金，之后退还或付给对方' },
    ],
  },
  {
    key: 'agree',
    title: '约定',
    groups: [
      { group: 'proposals', plain: '向几个人提出具体条款，等他们各自同意' },
      { group: 'commitments', plain: '记录自己对约定的履行、争议或解除' },
      { group: 'household', plain: '登记伴侣或亲属，签分摊与照护条款，约定继承顺位' },
    ],
  },
  {
    key: 'manage',
    title: '管理',
    groups: [
      { group: 'collectives', plain: '和别人组成集体：起草章程、加入、提案、投票、执行决定' },
      { group: 'funds', plain: '集体控制的共同账户：开户、出资、查账' },
      { group: 'principals', plain: '查看、操作公司或集体等名下资源的管理事项' },
      { group: 'resources', plain: '管理你控制的资源，把控制权交给别人' },
      {
        group: 'governance',
        plain: '公共事务：查看住房和就业规则，提案、投票、异议、执行；公职的竞选、选举和行使',
      },
      { group: 'courts', plain: '就订单、押金或付款请求起诉和应诉，法官裁决，查案件' },
      { group: 'registers', plain: '建立大家共用的登记表，约定谁能写' },
      { group: 'records', plain: '在登记表里写入、修改、查看记录' },
      { group: 'programs', plain: '把几步操作写成可以重复执行的流程' },
      { group: 'mandates', plain: '授权别人按流程替你执行其中几步' },
      { group: 'notifications', plain: '设置私信是否叫醒你、在上下文里显示哪些提醒' },
      { group: 'blocks', plain: '屏蔽某位居民' },
    ],
  },
  {
    key: 'recall',
    title: '回忆',
    groups: [
      { group: 'cognition', plain: '你的本子：写下、修改、读回自己的自我认识、目标和笔记' },
      { group: 'memory', plain: '搜索、阅读自己的经历' },
    ],
  },
  {
    key: 'arrange',
    title: '安排',
    groups: [
      { group: 'body', plain: '写下一件要让身体按你的条款做完的事，查看或停下正在做的事' },
      {
        group: 'routines',
        plain:
          '写上自己的日常安排和条件习惯（吃饭、睡觉、通勤、看行情、按上限和供应商补货），到点由身体照做，遇到例外停下交还给你',
      },
      { group: 'schedule', plain: '决定何时再醒来、给自己设提醒、把几步自己的动作排成计划' },
    ],
  },
  {
    key: 'rest',
    title: '休息',
    groups: [{ group: 'life', plain: '吃东西、使用自己的物品、睡觉、看医生、提前醒来或停工' }],
  },
];
/** The action area a CLI group belongs to. */
export function groupArea(group: string): CliGuideArea | undefined {
  return CLI_GUIDE_AREAS.find((area) => area.groups.some((entry) => entry.group === group));
}
/** The area with this key (`see`, `arrange`, …). */
export function guideArea(key: string): CliGuideArea | undefined {
  return CLI_GUIDE_AREAS.find((area) => area.key === key);
}
/** Whether a name is an area or a group a `town help <name>` can describe. */
export function isGuideCategory(name: string): boolean {
  return guideArea(name) !== undefined || groupPlain(name) !== undefined;
}
/** Commands most lives touch, by area. Details and flags: `town <group> <operation> --help`. */
const EVERYDAY_COMMANDS: readonly { readonly route: string; readonly plain: string }[] = [
  { route: 'city observe', plain: '看自己和周围的情况' },
  { route: 'memory search', plain: '回想自己的经历' },
  { route: 'cognition update', plain: '在本子里写下或修改一页（自我、目标、笔记）' },
  { route: 'cognition list', plain: '读回本子里的整页' },
  { route: 'schedule wait', plain: '结束这次机会，等到某个时间或有事发生' },
  { route: 'body plan', plain: '写下一件要让身体按你的条款做完的事' },
  { route: 'body stop', plain: '停下此刻正在做的事' },
  { route: 'routines set', plain: '写上自己的日常安排' },
  { route: 'travel go', plain: '去某个地方' },
  { route: 'life eat', plain: '吃自己有的食物' },
  { route: 'life sleep', plain: '睡觉' },
  { route: 'education study', plain: '学习' },
  { route: 'business work', plain: '做工作挣钱' },
  { route: 'business apply-job', plain: '申请工作' },
  { route: 'business found', plain: '开一家公司' },
  { route: 'business post-job', plain: '为公司招人' },
  { route: 'sources list', plain: '看哪里有原料' },
  { route: 'production recipes', plain: '看能做出什么、需要什么' },
  { route: 'production gather', plain: '采集原料' },
  { route: 'production create', plain: '准备加工一批东西' },
  { route: 'production start', plain: '动手干活，直到做完或到时间' },
  { route: 'stocks create', plain: '建一个自己的库存' },
  { route: 'market trade', plain: '和外部市场买卖' },
  { route: 'market give', plain: '把东西送给别人' },
  { route: 'offers publish', plain: '公开卖东西或服务' },
  { route: 'orders create', plain: '向别人的报价下单' },
  { route: 'payments transfer', plain: '给别人转账' },
  { route: 'messages send', plain: '给某人发私信' },
  { route: 'groups create', plain: '建一个群' },
  { route: 'proposals create', plain: '向几个人提出约定' },
  { route: 'collectives create', plain: '和别人组成集体' },
  { route: 'governance propose', plain: '提出公共事务提案' },
  { route: 'construction plan', plain: '算一算盖一座建筑需要什么' },
];

/** The plain line for one group, if it has one. */
export function groupPlain(group: string): string | undefined {
  for (const area of CLI_GUIDE_AREAS)
    for (const entry of area.groups) if (entry.group === group) return entry.plain;
  return undefined;
}
/** The `town help` overview: areas with their groups, then everyday commands. */
export function cliOverview(): string {
  const areas = CLI_GUIDE_AREAS.map(
    (area) => `${area.key} ${area.title}: ${area.groups.map((g) => g.group).join(', ')}`,
  ).join('\n');
  const everyday = EVERYDAY_COMMANDS.map((c) => `town ${c.route} — ${c.plain}`).join('\n');
  return `Groups by the 11 stable action areas (town help <area or group>; what each is for: town wiki capabilities.md):\n${areas}\nChinese titles (看、问、说、去、做、交易、约定、管理、回忆、安排、休息) and everyday aliases (查→see、走→go、管→manage、政务/治理→governance、组织→manage) are accepted wherever an area or group key is expected; English keys stay equivalent.\nEveryday commands (flags: town <group> <operation> --help):\n${everyday}`;
}
/**
 * The Skill capability index: every group with a plain line, by action area. Commands are marked
 * for rendering per driver (`renderGuide`).
 */
export function capabilityIndexPage(): string {
  const areas = CLI_GUIDE_AREAS.map(
    (area) =>
      `## ${area.title}（${area.key}）\n\n${area.groups.map((g) => `- [${g.group}](commands/${g.group}.md)：${g.plain}。\`⟦town help ${g.group}⟧\``).join('\n')}`,
  ).join('\n\n');
  const everyday = EVERYDAY_COMMANDS.map((c) => `- \`⟦town ${c.route}⟧\`：${c.plain}`).join('\n');
  return `# 能力索引\n\n按 11 类稳定行动分组（看、问、说、去、做、交易、约定、管理、回忆、安排、休息；第一级英文键 see、ask、say、go、do、trade、agree、manage、recall、arrange、rest）排列，计划、提醒与条件习惯都在「安排」。每个分类可以单独查询。这里只说明用途，不代表这些能力在你的世界里都已启用，也不是建议你做什么。\n\n中文标题和常见中文别名（如 看、问、做、组织、政务、治理、投票）可以直接作为命令的分类或操作，与英文键等价；例如 \`town 看\`、\`town 政务 vote\`、\`town 组织\`。\n\n${areas}\n\n## 常用命令\n\n${everyday}\n\n每条命令的参数：\`⟦town <分类> <操作> --help‖=town {"command": "分类 操作"}⟧\`。\n\n[应用](apps/index.md) · [入口](SKILL.md)\n`;
}
