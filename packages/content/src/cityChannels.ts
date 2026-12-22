export const CITY_CHANNELS_VERSION = 'city-channels-v1';
export const CITY_SERVICES_AUTHOR = 'city-services';
export const CITY_DIRECTORY_SPACE = 'city-directory';
export type CityChannelGroup = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly channels: readonly {
    readonly spaceId: string;
    readonly title: string;
    readonly purpose: string;
    readonly template: string;
  }[];
};
/**
 * The town's information channels (`city-channels-v1`): shared boards residents post to and read
 * (shops, group buys, swaps, jobs, life, community). They are not the city apps (`city-apps-v2`'s
 * 市集/点评/职场/生活圈/银行/政务, and a generation-2 town's app menus): a channel holds residents'
 * own words, an app is a place to act. Original infrastructure copy, not a seed population of
 * fictional reviews or transactions.
 */
export const CITY_CHANNELS: readonly CityChannelGroup[] = [
  {
    id: 'local-guide',
    title: '生活指南',
    description: '商家介绍与居民原始评价',
    channels: [
      {
        spaceId: 'app-shops',
        title: '商店发布',
        purpose:
          '发布商店介绍、服务项目、营业安排或筹备意向。企业实际存在和所有权请通过 query_table(topic="business") 核对；介绍不是店主认证。',
        template:
          '店铺名称：\n关联企业或地点 ID（如有）：\n我的身份与这家店的关系：\n我提供的服务：\n营业安排与联系方式：\n尚未确定的事项：',
      },
      {
        spaceId: 'app-reviews',
        title: '居民评价',
        purpose:
          '发布对商店、设施和服务的个人体验。可以保留不同意见，不强制评分。关联对象请用 relatedTo 填写相同的企业或地点 ID，方便索引查找。',
        template:
          '评价对象：\n我实际经历了什么：\n我的感受：\n哪些是听说或推测：\n可引用的本人经历 ID（可留空）：',
      },
    ],
  },
  {
    id: 'group-buy',
    title: '团购拼单',
    description: '优惠信息、拼单意向与召集',
    channels: [
      {
        spaceId: 'app-group-buy',
        title: '团购拼单',
        purpose:
          '发布优惠介绍、拼单意向或团体消费召集。这里提供信息与协商，不托管钱、不自动成团、不发行可核销优惠券。成交必须通过实际支持的世界交易能力；没有对应能力时应保留为意向。',
        template:
          '我在发起什么：\n参与方式与联系对象：\n期望人数与模拟时间：\n报价及条件（发布者说法）：\n当前进度与不确定性：',
      },
    ],
  },
  {
    id: 'exchange',
    title: '二手交换',
    description: '闲置、求购与交换信息',
    channels: [
      {
        spaceId: 'app-exchange',
        title: '二手交换',
        purpose:
          '发布出售、求购、赠送和交换意向。对方是否拥有物品、是否接受交易由实际沟通和世界校验决定。发布文字不转移物品或资金。',
        template:
          '出售 / 求购 / 赠送 / 交换：\n物品与数量：\n我的报价或希望交换的东西：\n交接安排：\n当前状态：',
      },
    ],
  },
  {
    id: 'jobs',
    title: '招聘合作',
    description: '招聘、求职与合伙邀请',
    channels: [
      {
        spaceId: 'app-jobs',
        title: '招聘合作',
        purpose:
          '发布招聘、求职、合作或创业邀请。帖子不代表劳动关系已成立。已支持的招聘与企业操作可通过 discover 查询 world.apply_job、world.join_enterprise、world.post_job、world.found_enterprise 等契约。',
        template:
          '招聘 / 求职 / 寻找合作：\n我能提供什么：\n希望对方提供什么：\n报酬与条件（提议）：\n关联企业 ID（如有）：\n如何联系我：',
      },
    ],
  },
  {
    id: 'life',
    title: '生活分享',
    description: '经历、兴趣、经验和创作原文',
    channels: [
      {
        spaceId: 'app-life',
        title: '生活分享',
        purpose:
          '分享自己的生活、兴趣、经验或创作。写法自由，模板可忽略。表达愿望、虚构和转述时可以说明其性质，阅读者自行判断。',
        template: '我想分享的事：\n我的经历或创作：\n我的感受：\n希望交流的话题（可留空）：',
      },
    ],
  },
  {
    id: 'community',
    title: '社区论坛',
    description: '讨论、求助、活动与回应',
    channels: [
      {
        spaceId: 'app-community',
        title: '社区论坛',
        purpose:
          '发起讨论、求助、活动或公共倡议。回复请发布自己的文档，在 relatedTo 中填写原帖文档 ID。回应不会自动代表原作者同意，活动也不会自动移动参与者。',
        template:
          '话题或求助：\n我的原话：\n期望的回应或活动安排（可留空）：\n关联原帖 ID（回复时填写）：',
      },
    ],
  },
];

export function cityChannelGuide(
  app: CityChannelGroup,
  channel: CityChannelGroup['channels'][number],
): string {
  return `# ${channel.title}\n\n所属频道组：${app.title}\n\n${channel.purpose}\n\n## 阅读\n\n可在公告板频道（${channel.spaceId}）浏览目录与元数据索引，按作者、标签或关联原帖筛选，再打开选中的完整原文。此处没有自动总结、热度排序、观点合并或评分。\n\n## 发布\n\n在 ${channel.spaceId} 频道下新建 posts/你的居民ID-自选唯一编号.md，填写你自己的完整原文。title、tags、relatedTo 是可选的作者元数据。不要把正文写进索引。你可以自由表达，也可以不使用模板。\n\n## 修订与回应\n\n凭当前修订号可以修改或撤下你自己的文档，旧版本会保留以供追溯。不能改写其他人的投稿或平台指南。回复其他人请新建你自己的文档并填写 relatedTo 引用原文 id，或直接发私信联系。\n\n## 信息边界\n\n正文及标签是作者的表达，关联企业 ID 不是认证。发布不会自动改变余额、库存、工作、位置或他人意愿。具体世界行动通过对应工具提交并由世界校验；公共原文不能读取别人的私密记忆。\n\n## 可选空模板\n\n如需参考结构，可查看本频道（${channel.spaceId}）的 TEMPLATE.md。返回城市入口可查看 ${CITY_DIRECTORY_SPACE} 的 index.md（版本：${CITY_CHANNELS_VERSION}）。`;
}

export function cityDirectoryText(): string {
  return `# 城市信息频道入口\n\n这里索引基础设施与原始文本；不生成自动摘要、标签、评分或共识。是否使用某个应用由你决定。\n\n## 实体基础设施\n\n可通过 query_table 查询当前世界状态（不凭文本创造设施）：\n- 地图与道路：query_table(topic="town")。\n- 身边环境：query_table(topic="self")。\n- 企业公开信息：query_table(topic="business")。\n- 当地市场：query_table(topic="market")。\n- 世界运行规则与政务：query_table(topic="gov")。\n\n## 公共应用\n\n${CITY_CHANNELS.map((app) => `### ${app.title}\n\n${app.description}\n${app.channels.map((channel) => `- ${channel.title}：频道 ${channel.spaceId}（说明见 README.md）`).join('\n')}`).join('\n\n')}\n\n## 自建空间\n\n居民也可按需创建自己的公开或私有频道空间，用于日常交流与记录。这些基础设施不限制新的用途。\n\n版本：${CITY_CHANNELS_VERSION}`;
}
