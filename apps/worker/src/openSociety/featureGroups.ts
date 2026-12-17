/**
 * The versioned mechanisms' operations as groups of the one `town` tree (resident-harness-v2).
 *
 * A town's enabled operations used to be a third way of calling (`town feature <name>`) plus a
 * 22k-character English list in every resident's opening context. They are now ordinary groups of
 * the tree, named by what they are for: `town banking` lists the commercial-bank operations this
 * town enabled, `town banking bank.loan.offer` (or the bare `bank.loan.offer`) runs one. Which
 * groups exist in a town is a fact of the town: its reference lists them, one line each, and the
 * tree asks the town (`feature.invoke` `list`). Group keys never collide with an area or a static
 * group (a test checks); every operation belongs to exactly one group.
 *
 * An operation that only a role holder may run is not hidden. Its gate is read off its own
 * description ("As the sitting judge, …"), so the catalog stays the one source, and labelled for
 * the resident ("需要：在任法官"), so an ordinary resident sees the way up. The gate's role kind is
 * the closed set `town mine` and the wake's standing header use to find a holder's entries.
 */

export type FeatureGroup = {
  readonly key: string;
  /** One line of purpose, as the reference and the tree show it. */
  readonly plain: string;
  /** Exact operation names, or `prefix.*` for every operation under a prefix. */
  readonly members: readonly string[];
};

export const FEATURE_GROUPS: readonly FeatureGroup[] = [
  {
    key: 'banking',
    plain:
      '商业银行：开户、存取、转账、定期、贷款；行长发布利率、放贷、核销、分红、同业与再贷款窗口',
    members: ['bank.*'],
  },
  {
    key: 'credit',
    plain: '担保与借贷：质押与执行、双边借贷、担保、抵押贷款、可转让债权',
    members: ['pledge.*', 'loan.*', 'guarantee.*', 'claim.*'],
  },
  {
    key: 'justice',
    plain: '司法：托管账户、司法拍卖、破产程序、限制性契约、私人仲裁',
    members: ['custody.*', 'auction.*', 'insolvency.*'],
  },
  {
    key: 'enterprise',
    plain: '企业组织：账簿与报表、合伙、分支机构、特许经营、章程授权、经理指令',
    members: [
      'ledger.*',
      'report.*',
      'partnership.*',
      'branch.*',
      'format.*',
      'franchise.*',
      'charter.*',
    ],
  },
  {
    key: 'civic',
    plain: '公共事务：宪制修正、公债与公共开支、税收与补贴、区公所预算与公务',
    members: [
      'constitution.*',
      'debt.*',
      'public.*',
      'tax.*',
      'subsidy.*',
      'district.budget',
      'district.act',
    ],
  },
  {
    key: 'infrastructure',
    plain: '市政：功能区地图、水电网络与配给扩容、跨区公交线路、垃圾、环境扩散',
    members: ['district.map', 'utility.*', 'transit-line.*', 'waste.*', 'diffusion.*'],
  },
  {
    key: 'realty',
    plain: '土地与房产：开发许可与建设、土地出让、产权转让与留置、租约、建成存量',
    members: ['permit.*', 'build.*', 'land.*', 'property.*', 'lease.*', 'built-stock.*'],
  },
  {
    key: 'commons',
    plain: '公地：计量许可、按再生规律采集、勘测存量',
    members: ['commons.*'],
  },
  {
    key: 'craft',
    plain: '手艺研发：技能等级、学徒与培训、工艺试做与产品定义、专利、知识传授、品质揭示',
    members: [
      'skill.*',
      'research.*',
      'invention.*',
      'composite.*',
      'patent.*',
      'knowledge.*',
      'attributes.*',
      'industry.*',
    ],
  },
  {
    key: 'commerce',
    plain: '商贸：需求单、常设订单、套餐与储值卡、自定场馆、订阅、港口贸易、私营货运、镇外保险',
    members: [
      'standing-order.*',
      'bundle.*',
      'card.*',
      'venue.*',
      'subscription.*',
      'port.*',
      'carriage.*',
      'insurance.*',
      'demand.*',
      'market.*',
    ],
  },
  {
    key: 'leisure',
    plain: '日常休闲：按小时收费的场地、晚饭后广场活动与带小输赢的牌局',
    members: ['activity.*'],
  },
  {
    key: 'network',
    plain: '人际：当面交换名片、引荐、署名声明与回应、场所告示',
    members: ['appointment.*', 'contacts.*', 'introduction.*', 'attestation.*', 'notice.*'],
  },
  {
    key: 'family',
    plain:
      '家庭生活：结婚办事、人情往来、活动与往来流水、生育、监护、耐用品维修、临时场所预订、睡眠中的叫醒例外',
    members: [
      'birth.*',
      'guardianship.*',
      'durable.*',
      'presence.*',
      'interrupt.*',
      'activity.*',
      'ledger.*',
    ],
  },
  {
    key: 'welfare',
    plain: '公共服务：服务目录、转诊、入院出院、入学',
    members: ['services.*', 'service.*', 'school.*'],
  },
  {
    key: 'migration',
    plain: '外来务工：来镇简报与决定、雇用、发薪、租房、汇款、入籍',
    members: ['migrant.*', 'naturalization.*'],
  },
  {
    // W5 Wave 0: listed only in a town whose manifest enabled a W5 key (none does by default).
    key: 'intertown',
    plain:
      '邻镇往来：干线与城际买卖（要约、接受、发运、合同）、迁往邻镇（落户、暂住、返回）与邻镇公报',
    members: ['trade.*', 'civ.*', 'migrate.*'],
  },
];

const memberMatches = (member: string, name: string) =>
  member.endsWith('.*') ? name.startsWith(member.slice(0, -1)) : member === name;

const byName = new Map<string, FeatureGroup>();
/** The group of an operation; exact members win over prefixes. Undefined for an unknown name. */
export function featureGroupOf(name: string): FeatureGroup | undefined {
  const cached = byName.get(name);
  if (cached !== undefined) return cached;
  const group =
    FEATURE_GROUPS.find((entry) => entry.members.includes(name)) ??
    FEATURE_GROUPS.find((entry) => entry.members.some((member) => memberMatches(member, name)));
  if (group !== undefined) byName.set(name, group);
  return group;
}

/**
 * Who may run an operation that not everyone may run. `kind` is set where the holder is a role the
 * world records (a seat, a grant, an office, an enterprise); a party to one record (the seller, an
 * admitted creditor) is labelled without a kind.
 */
export type RoleKind =
  | 'bank-officer'
  | 'judge'
  | 'office'
  | 'district-office'
  | 'administrator'
  | 'enterprise-owner'
  | 'employer'
  | 'qualified-staff'
  | 'carrier';
export type FeatureGate = { readonly kind?: RoleKind; readonly label: string };

/** The "As …," phrases of the catalog, by the role they name. Unknown phrases keep their words. */
const GATES: Readonly<Record<string, FeatureGate>> = {
  'a bank officer': { kind: 'bank-officer', label: '商业银行行长或高管' },
  'the sitting judge': { kind: 'judge', label: '在任法官' },
  'a named releaser (or the sitting judge of a public deposit)': {
    label: '托管指定的释放人（公共押金为在任法官）',
  },
  'the agreed adjudicator (or a judge not a party)': { label: '约定的仲裁人（或非当事法官）' },
  'the administrator': { kind: 'administrator', label: '破产管理人' },
  'the owner or the administrator': { kind: 'enterprise-owner', label: '企业所有人或破产管理人' },
  'the office': { kind: 'office', label: '主管公职' },
  'the governing office': { kind: 'office', label: '主管公职' },
  'the competent office': { kind: 'office', label: '主管公职' },
  'a district office holder': { kind: 'district-office', label: '区公所公职' },
  'the employer': { kind: 'employer', label: '雇主' },
  'qualified staff': { kind: 'qualified-staff', label: '有资质的在班人员' },
  'qualified staff on shift': { kind: 'qualified-staff', label: '有资质的在班人员' },
  'qualified staff on shift at a care facility': {
    kind: 'qualified-staff',
    label: '照护机构有资质的在班人员',
  },
  'the carrier': { kind: 'carrier', label: '承运人' },
  'a carrier': { kind: 'carrier', label: '承运人' },
  'the adjudicator': { label: '仲裁人' },
  'the seller': { label: '卖方' },
  'the holder': { label: '持有人' },
  'the lien holder': { label: '留置权人' },
  'the franchisee': { label: '特许经营受许人' },
  'a party': { label: '当事人' },
  'an admitted creditor': { label: '已确认的债权人' },
  'a creditor with a committed default fact': { label: '持有已提交违约事实的债权人' },
  'the secured party of a defaulted pledge': { label: '违约质押的担保权人' },
  'a migrant': { label: '外来务工者' },
  'a migrant meeting every published objective condition': { label: '满足公布条件的外来务工者' },
  'a candidate on your light session': { label: '来镇候选人' },
  'a publisher': { label: '发布者' },
};

/** The gate an operation's description states, or undefined when anyone may call it. */
export function featureGateOf(description: string): FeatureGate | undefined {
  const match = /^As ([^,]+),/u.exec(description);
  if (match === null) return undefined;
  const phrase = match[1]!;
  return GATES[phrase] ?? { label: phrase };
}
