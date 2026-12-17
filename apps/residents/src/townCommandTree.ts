import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';
import {
  capabilityFunctionName,
  parseCapabilityFlags,
  parseResidentCommand,
} from '@aivilization/worker';
import { RESIDENT_COMMANDS } from './cliCatalog';
import { CLI_GUIDE_AREAS } from './cliGuide';
import { argumentList, isOptional, READ_GUIDE_TOOL } from './commandForms';

/**
 * The capability catalog as one command tree for the native agent's `town` tool: area → group →
 * operation, three levels, each with help, read the way a model reads a command-line program
 * (`git --help`, `git remote --help`, `git remote add …`). Areas are the 11 stable action groups
 * from the guide (`CLI_GUIDE_AREAS`), groups are the concrete command groups, operations come
 * from the catalog, in catalog order; every capability is at exactly one path. Help is plain text
 * in the conventional layout of command help; nothing is ranked or hidden. A tree grows by one
 * lookup per level, so it keeps working at any catalog size.
 */

export type TreeOperation = {
  /** The operation's name in its group: the CLI route's second word (`review`, `apply-exam`). */
  readonly name: string;
  /** `orders review`. */
  readonly path: string;
  readonly definition: OpenToolDefinition;
};
export type TreeGroup = {
  readonly name: string;
  readonly plain: string;
  readonly area: string;
  readonly operations: readonly TreeOperation[];
};
export type TreeArea = {
  readonly key: string;
  readonly title: string;
  readonly groups: readonly TreeGroup[];
};

/** `apply_exam`, `Apply-Exam` and `apply-exam` are one name. */
const loose = (name: string) => name.toLowerCase().replace(/_/gu, '-');

type TreeCommand = { readonly route: string; readonly definition: OpenToolDefinition };

function buildTownTree(commands: readonly TreeCommand[]): readonly TreeArea[] {
  return CLI_GUIDE_AREAS.map((area) => ({
    key: area.key,
    title: area.title,
    groups: area.groups.map((group) => ({
      name: group.group,
      plain: group.plain,
      area: area.key,
      operations: commands
        .filter((command) => command.route.split(' ')[0] === group.group)
        .map((command) => ({
          name: command.route.split(' ')[1]!,
          path: command.route,
          definition: command.definition,
        })),
    })),
  }));
}

/** The legacy capability that gen-2 material-backed towns replace with permits and construction. */
const LEGACY_HOUSING_BUILD = 'world.build_housing';

type TownTreeIndex = {
  readonly tree: readonly TreeArea[];
  readonly groups: readonly TreeGroup[];
  readonly operations: readonly TreeOperation[];
  readonly areaNamed: (name: string) => TreeArea | undefined;
  readonly groupNamed: (name: string) => TreeGroup | undefined;
  readonly byCapability: ReadonlyMap<string, TreeOperation>;
  readonly byFunction: ReadonlyMap<string, TreeOperation>;
  readonly byUniqueName: ReadonlyMap<string, TreeOperation>;
};

function indexTree(tree: readonly TreeArea[]): TownTreeIndex {
  const groups = tree.flatMap((area) => area.groups);
  const operations = groups.flatMap((group) => group.operations);
  const areaNamed = (name: string) => tree.find((area) => area.key === loose(name));
  const groupNamed = (name: string) => groups.find((group) => group.name === loose(name));
  const byCapability = new Map(
    operations.map((operation) => [operation.definition.name, operation]),
  );
  const byFunction = new Map(
    operations.map((operation) => [
      loose(capabilityFunctionName(operation.definition.name)),
      operation,
    ]),
  );
  const counts = new Map<string, TreeOperation[]>();
  for (const operation of operations)
    counts.set(loose(operation.name), [...(counts.get(loose(operation.name)) ?? []), operation]);
  const taken = new Set([...tree.map((area) => area.key), ...groups.map((group) => group.name)]);
  const byUniqueName = new Map(
    [...counts]
      .filter(([name, matches]) => matches.length === 1 && !taken.has(name))
      .map(([name, matches]) => [name, matches[0]!]),
  );
  return {
    tree,
    groups,
    operations,
    areaNamed,
    groupNamed,
    byCapability,
    byFunction,
    byUniqueName,
  };
}

export const TOWN_TREE: readonly TreeArea[] = buildTownTree(RESIDENT_COMMANDS);
/** Gen-2 tree: no `housing build`, which is dead where permits replace stock housing. */
export const TOWN_TREE_G2: readonly TreeArea[] = buildTownTree(
  RESIDENT_COMMANDS.filter((command) => command.definition.name !== LEGACY_HOUSING_BUILD),
);

const DEFAULT_INDEX = indexTree(TOWN_TREE);
const GEN2_INDEX = indexTree(TOWN_TREE_G2);
const treeIndexOf = (gen2: boolean) => (gen2 ? GEN2_INDEX : DEFAULT_INDEX);

const operationIn = (group: TreeGroup, name: string) =>
  group.operations.find((operation) => loose(operation.name) === loose(name));

/**
 * Chinese command aliases, normalized to the existing English tree before anything resolves a
 * path. A Chinese alias means exactly the route its English key names: `看 city` and
 * `see city` reach the same node, help and refusal; English paths and the tool table stay
 * unchanged. The 11 area titles are the first table; the rest are everyday synonyms models
 * write for those areas and for the concrete groups and operations underneath them.
 */
const AREA_ALIASES: Readonly<Record<string, string>> = {
  看: 'see',
  查看: 'see',
  观察: 'see',
  看看: 'see',
  瞧: 'see',
  查: 'see',
  查询: 'see',
  查阅: 'see',
  问: 'ask',
  询问: 'ask',
  咨询: 'ask',
  请问: 'ask',
  打听: 'ask',
  说: 'say',
  讲: 'say',
  谈: 'say',
  聊: 'say',
  说话: 'say',
  聊天: 'say',
  交谈: 'say',
  去: 'go',
  走: 'go',
  前往: 'go',
  出发: 'go',
  做: 'do',
  办: 'do',
  干: 'do',
  办理: 'do',
  做事: 'do',
  行动: 'do',
  交易: 'trade',
  买卖: 'trade',
  贸易: 'trade',
  约定: 'agree',
  协议: 'agree',
  商定: 'agree',
  管理: 'manage',
  管: 'manage',
  回忆: 'recall',
  记忆: 'recall',
  回想: 'recall',
  安排: 'arrange',
  计划: 'arrange',
  休息: 'rest',
  生活: 'rest',
};

/** Chinese names of concrete groups, mapped to their existing English group key. */
const GROUP_ALIASES: Readonly<Record<string, string>> = {
  城市: 'city',
  城市状态: 'city',
  自己: 'city',
  状态: 'city',
  规则: 'rules',
  世界规则: 'rules',
  来源: 'sources',
  原料: 'sources',
  历史: 'history',
  大事: 'history',
  关注: 'follow',
  文件: 'files',
  文档: 'files',
  帖子: 'files',
  空间: 'spaces',
  评语: 'reviews',
  评价: 'reviews',
  消息: 'messages',
  私信: 'messages',
  群: 'groups',
  群聊: 'groups',
  社群: 'groups',
  附近: 'nearby',
  身边: 'nearby',
  出行: 'travel',
  旅行: 'travel',
  公交: 'transit',
  交通: 'transit',
  班车: 'transit',
  商业: 'business',
  生意: 'business',
  工作: 'business',
  公司: 'business',
  生产: 'production',
  制作: 'production',
  加工: 'production',
  采集: 'production',
  库存: 'stocks',
  仓储: 'stocks',
  存货: 'stocks',
  材料: 'materials',
  物料: 'materials',
  教育: 'education',
  学习: 'education',
  考试: 'education',
  住房: 'housing',
  住处: 'housing',
  居住: 'housing',
  空地: 'sites',
  地块: 'sites',
  建房空地: 'sites',
  建造: 'construction',
  施工: 'construction',
  建设: 'construction',
  盖房: 'construction',
  房产: 'premises',
  店面: 'premises',
  店铺: 'premises',
  市场: 'market',
  市集: 'market',
  报价: 'offers',
  要约: 'offers',
  挂单: 'offers',
  订单: 'orders',
  下单: 'orders',
  包裹: 'parcels',
  寄件: 'parcels',
  银行: 'bank',
  支付: 'payments',
  转账: 'payments',
  付款: 'payments',
  押金: 'deposits',
  保证金: 'deposits',
  提议: 'proposals',
  履约: 'commitments',
  承诺: 'commitments',
  家庭: 'household',
  亲属: 'household',
  集体: 'collectives',
  合作社: 'collectives',
  资金: 'funds',
  基金: 'funds',
  委托人: 'principals',
  资源: 'resources',
  治理: 'governance',
  政务: 'governance',
  公: 'governance',
  公共: 'governance',
  政府: 'governance',
  法院: 'courts',
  诉讼: 'courts',
  登记表: 'registers',
  记录: 'records',
  流程: 'programs',
  程序: 'programs',
  授权: 'mandates',
  通知: 'notifications',
  屏蔽: 'blocks',
  认知: 'cognition',
  本子: 'cognition',
  笔记: 'cognition',
  身体: 'body',
  习惯: 'routines',
  日常: 'routines',
  例行: 'routines',
  日程: 'schedule',
  生活: 'life',
  记忆: 'memory',
  职场: 'business',
  账目: 'bank',
  账本: 'bank',
  账务: 'bank',
  外地: 'market',
  利害: 'city',
  利害账: 'city',
  // Keyed by a mechanism group's short Chinese name; the full titles (`企业组织` etc.) are
  // already understood by `mechanismGroupOf`.
  企业: 'enterprise',
};

/** Whole or leading phrases that name an existing operation path (never a new command). */
const PHRASE_ALIASES: Readonly<Record<string, string>> = {
  投票: 'governance vote',
  政务投票: 'governance vote',
  治理投票: 'governance vote',
  选举: 'governance offices',
  竞选: 'governance stand',
  开工盖房: 'construction create',
  盖房: 'construction create',
  我的组织: 'city mine',
  查看未读消息: 'messages list',
  未读消息: 'messages list',
  银行账户: 'bank',
  '银行 账户': 'bank',
  '公共 法院': 'courts',
  '公共事务 法院': 'courts',
  '政务 法院': 'courts',
  '司法 法院': 'courts',
  '司法 案件': 'courts cases',
  '司法 案件查阅': 'courts cases',
  '组织 menu': 'manage',
  '组织 菜单': 'manage',
};

/** Everyday Chinese operation names that mean the same as an English operation when it exists. */
const GENERIC_OPERATION_ALIASES: Readonly<Record<string, string>> = {
  列表: 'list',
  清单: 'list',
  查看: 'read',
  查阅: 'read',
  阅读: 'read',
  读取: 'read',
  创建: 'create',
  新建: 'create',
  更新: 'update',
  修改: 'update',
  删除: 'delete',
  关闭: 'close',
  取消: 'cancel',
  发送: 'send',
  发出: 'send',
  接受: 'accept',
  同意: 'accept',
  拒绝: 'reject',
  加入: 'join',
  离开: 'leave',
};

/** Chinese operation names inside one concrete group. */
const OPERATION_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  governance: {
    投票: 'vote',
    提案: 'propose',
    选举: 'offices',
    竞选: 'stand',
    列表: 'list',
    查阅: 'read',
    阅读: 'read',
    状态: 'status',
    关闭: 'close',
    撤回: 'withdraw',
    执行: 'execute',
    异议: 'object',
    反对: 'objections',
    候选人: 'offices',
    竞选公职: 'stand',
    投票结果: 'votes',
  },
  courts: {
    案件: 'cases',
    案件查阅: 'cases',
    查询案件: 'cases',
    起诉: 'file',
    应诉: 'answer',
    答辩: 'answer',
    裁决: 'rule',
    查阅: 'read',
  },
  proposals: { 提案: 'create', 提议: 'create', 列表: 'list' },
  construction: { 开工盖房: 'create', 盖房: 'create' },
  business: { 工作: 'work', 招人: 'post-job', 开公司: 'found' },
  bank: {
    存款: 'deposit',
    存钱: 'deposit',
    取款: 'withdraw',
    取钱: 'withdraw',
    借款: 'borrow',
    还贷: 'repay-loan',
  },
};

const ROOT_ALIASES: Readonly<Record<string, string>> = {
  ...GROUP_ALIASES,
  ...AREA_ALIASES,
  组织: 'manage',
  organization: 'manage',
  organizations: 'manage',
};

const PHRASE_ENTRIES = Object.entries(PHRASE_ALIASES)
  .map(([key, value]) => [key.split(' '), value.split(' ')] as const)
  .sort((a, b) => b[0].length - a[0].length);

/** Applies a whole-path phrase at the front of the words (longest key first). */
function phraseAliased(words: readonly string[]): string[] {
  for (const [keyWords, valueWords] of PHRASE_ENTRIES) {
    if (
      keyWords.length <= words.length &&
      keyWords.every((word, index) => words[index]!.toLowerCase() === word)
    )
      return [...valueWords, ...words.slice(keyWords.length)];
  }
  return [...words];
}

const aliasAt = (table: Readonly<Record<string, string>>, word: string | undefined) =>
  word === undefined ? undefined : (table[word] ?? table[word.toLowerCase()]);

/**
 * Normalizes Chinese area, group and operation aliases in the path words of a command to their
 * canonical English tree path. Only the command path is read: flags and positional IDs stay
 * untouched, and already-English paths pass through unchanged.
 */
export function normalizeTownPathWords(words: readonly string[], gen2 = false): string[] {
  const index = treeIndexOf(gen2);
  let start = 0;
  while (words[start]?.toLowerCase() === 'town') start++;
  if (start >= words.length) return [...words];
  let path = phraseAliased(words.slice(start));
  // `org` is the generation-2 tool name, and models also write a command inside it with `组织`
  // in front (`组织 政务 vote`, `组织 企业`). Bare `组织` is still the manage area below.
  if (path.length > 1 && ['org', '组织'].includes(path[0]!.toLowerCase()))
    path = phraseAliased(path.slice(1));
  if (path.length === 0) return [...words];
  const first = aliasAt(ROOT_ALIASES, path[0]);
  if (first !== undefined) path = [...first.split(' '), ...path.slice(1)];
  path = phraseAliased(path);
  const area = index.areaNamed(path[0] ?? '');
  if (area !== undefined && path[1] !== undefined) {
    const groupAlias = aliasAt(GROUP_ALIASES, path[1]);
    if (groupAlias !== undefined) path[1] = groupAlias;
  }
  const groupAt =
    area !== undefined
      ? index.groupNamed(path[1] ?? '') !== undefined
        ? 1
        : -1
      : index.groupNamed(path[0] ?? '') !== undefined
        ? 0
        : -1;
  const group = groupAt < 0 ? undefined : index.groupNamed(path[groupAt] ?? '');
  const operationAt = groupAt + 1;
  const operationWord = group === undefined ? undefined : path[operationAt];
  const operationAlias =
    group === undefined || operationWord === undefined
      ? undefined
      : (OPERATION_ALIASES[group.name]?.[operationWord] ??
        GENERIC_OPERATION_ALIASES[operationWord]);
  if (
    group !== undefined &&
    operationAlias !== undefined &&
    operationIn(group, operationAlias) !== undefined
  )
    path[operationAt] = operationAlias;
  return [...words.slice(0, start), ...path];
}

/**
 * An operation by any one-word name a model writes for it: capability name (`world.observe`),
 * function name (`city_observe`, also with `_` for `-`), or `group.operation`.
 */
export function operationNamed(name: string, gen2 = false): TreeOperation | undefined {
  const index = treeIndexOf(gen2);
  const exact =
    index.byCapability.get(name) ??
    index.byFunction.get(loose(name)) ??
    index.byUniqueName.get(loose(name));
  if (exact !== undefined) return exact;
  const [group, operation, ...rest] = name.split('.');
  const found = group === undefined ? undefined : index.groupNamed(group);
  return found === undefined || operation === undefined || rest.length > 0
    ? undefined
    : operationIn(found, operation);
}
/** An operation by its path (`orders review`), with `town` or the area in front if written. */
export function operationAtPath(path: string, gen2 = false): TreeOperation | undefined {
  const resolved = resolve(path.trim().split(/\s+/u).filter(Boolean), treeIndexOf(gen2));
  return resolved.kind === 'operation' && resolved.rest.length === 0
    ? resolved.operation
    : undefined;
}

export type TreeNode =
  | { readonly kind: 'root' }
  | { readonly kind: 'area'; readonly area: TreeArea }
  | { readonly kind: 'group'; readonly group: TreeGroup }
  | {
      readonly kind: 'operation';
      readonly operation: TreeOperation;
      /** Words after the operation: flags, or a first positional ID. */
      readonly rest: readonly string[];
    };
type Resolved =
  | TreeNode
  | {
      readonly kind: 'not-found';
      readonly at: Exclude<TreeNode, { kind: 'operation' }>;
      readonly word: string;
    };

const HELP_WORDS = new Set(['help', '--help', '-h']);

/**
 * Walks the words of a command down the tree. A word where a group is expected may name a whole
 * operation (`orders_review`, `world.observe`); an area in front is optional; `town` in front is
 * dropped.
 */
function resolve(words: readonly string[], index: TownTreeIndex): Resolved {
  const gen2 = index === GEN2_INDEX;
  const queue = normalizeTownPathWords(words, gen2);
  while (queue[0]?.toLowerCase() === 'town') queue.shift();
  const first = queue.shift();
  if (first === undefined) return { kind: 'root' };
  const fromGroup = (word: string, at: Exclude<TreeNode, { kind: 'operation' }>): Resolved => {
    const group = index.groupNamed(word);
    if (group !== undefined) {
      const next = queue.shift();
      if (next === undefined) return { kind: 'group', group };
      const operation = operationIn(group, next);
      return operation === undefined
        ? { kind: 'not-found', at: { kind: 'group', group }, word: next }
        : { kind: 'operation', operation, rest: queue };
    }
    const operation = operationNamed(word, gen2);
    if (operation !== undefined) return { kind: 'operation', operation, rest: queue };
    return { kind: 'not-found', at, word };
  };
  const area = index.areaNamed(first);
  if (area === undefined) return fromGroup(first, { kind: 'root' });
  const next = queue.shift();
  return next === undefined ? { kind: 'area', area } : fromGroup(next, { kind: 'area', area });
}

/** What a model wrote as `command`: the node it names, whether help was asked for, and flags. */
type ParsedCommand =
  | (Resolved & { readonly help: boolean })
  | { readonly kind: 'unreadable'; readonly error: string };

/**
 * Reads a command as the CLI does (its argv quoting), then splits it into a path and flags: the
 * path is the words before the first one that starts with `-`. Help is any of `help`, `--help`
 * or `-h`, anywhere in the path or as a flag.
 */
export function parseTownCommand(command: string, gen2 = false): ParsedCommand {
  let argv: string[];
  try {
    argv = parseResidentCommand(`town ${command}`);
  } catch (error) {
    return { kind: 'unreadable', error: error instanceof Error ? error.message : String(error) };
  }
  let help = false;
  const flagAt = argv.findIndex((word) => word.startsWith('-') && !HELP_WORDS.has(word));
  const path = (flagAt < 0 ? argv : argv.slice(0, flagAt)).filter((word) => {
    if (!HELP_WORDS.has(word.toLowerCase())) return true;
    help = true;
    return false;
  });
  const flags = (flagAt < 0 ? [] : argv.slice(flagAt)).filter((word) => {
    if (word !== '--help' && word !== '-h') return true;
    help = true;
    return false;
  });
  const index = treeIndexOf(gen2);
  const resolved = resolve(normalizeTownPathWords(path, gen2), index);
  return resolved.kind === 'operation'
    ? { ...resolved, rest: [...resolved.rest, ...flags], help }
    : { ...resolved, help };
}

/**
 * Common ways a small model writes a path or argument that mean one thing:
 * `governance_propose`/`governance/propose` → `governance propose`, `key=value` words in the
 * command become args, a trailing JSON object becomes args, and a few near-names map to the
 * operation that does what was meant.
 */
const TOWN_COMMAND_ALIASES: Readonly<Record<string, string>> = {
  'governance proposals': 'governance list',
  'governance proposals list': 'governance list',
  'governance proposal list': 'governance list',
  'governance elections': 'governance offices',
  'governance election': 'governance offices',
  'governance vote list': 'governance list',
  'governance vote cast': 'governance vote',
  'governance run for office': 'governance stand',
  'work production create': 'production create',
  'messages unread': 'messages list',
  'agreements list': 'household agreements',
  organization: 'manage',
  organizations: 'manage',
};
export function prepareTownCommand(
  command: string,
  gen2 = false,
): {
  readonly command: string;
  readonly inlineArgs: Readonly<Record<string, unknown>>;
} {
  let text = command.trim();
  const inlineArgs: Record<string, unknown> = {};
  const brace = text.indexOf('{');
  if (brace > 0) {
    try {
      const parsed: unknown = JSON.parse(text.slice(brace));
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        Object.assign(inlineArgs, parsed as Record<string, unknown>);
        text = text.slice(0, brace).trim();
      }
    } catch {
      // Not JSON: leave the words for the normal path.
    }
  }
  const kept: string[] = [];
  for (const token of text.split(/\s+/u).filter(Boolean)) {
    // Flags keep their CLI spelling (--key value); only bare `key=value` words are args.
    const pair = /^([a-zA-Z][a-zA-Z0-9_-]*)=(.*)$/u.exec(token);
    if (pair !== null) {
      const key = pair[1]!.replace(/-([a-zA-Z0-9])/gu, (_, ch: string) => ch.toUpperCase());
      const raw = pair[2]!;
      inlineArgs[key] = /^-?\d+(?:\.\d+)?$/u.test(raw)
        ? Number(raw)
        : raw === 'true'
          ? true
          : raw === 'false'
            ? false
            : raw;
    } else kept.push(token);
  }
  let base = kept.join(' ').replace(/\s+/gu, ' ').trim();
  const aliasKey = base
    .toLowerCase()
    .replace(/^town\s+/u, '')
    .replace(/[_/]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (TOWN_COMMAND_ALIASES[aliasKey] !== undefined) base = TOWN_COMMAND_ALIASES[aliasKey]!;
  else
    base = kept
      .map((token) => (token.startsWith('-') ? token : token.replace(/[_/]+/gu, ' ')))
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
  const baseWords = base.split(/\s+/u).filter(Boolean);
  const flagAt = baseWords.findIndex((token) => token.startsWith('-'));
  const head = flagAt < 0 ? baseWords : baseWords.slice(0, flagAt);
  const tail = flagAt < 0 ? [] : baseWords.slice(flagAt);
  base = [...normalizeTownPathWords(head, gen2), ...tail].join(' ').trim();
  return { command: base, inlineArgs };
}

/** Arguments written as flags after the operation, by the CLI grammar; throws what it refuses. */
export function flagArguments(
  operation: TreeOperation,
  rest: readonly string[],
): Record<string, unknown> {
  if (rest.length === 0) return {};
  const parsed = parseCapabilityFlags(operation.definition, rest, { validate: false });
  // The grammar fills a required list left out with []; keep only what was written.
  return Object.fromEntries(
    Object.entries(parsed).filter(([, value]) => !Array.isArray(value) || value.length > 0),
  );
}

/** A tool's purpose in one line: its description's opening sentences, up to about 160 characters. */
export function toolPurpose(description: string): string {
  const [first = '', ...rest] = description.split(/(?<=[.!?。])\s+/u);
  let text = first;
  for (const sentence of rest) {
    if (text.length + 1 + sentence.length > 160) break;
    text += ` ${sentence}`;
  }
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

/** How help is written for an agent: its direct functions, and how a description reads. */
type TownHelpOptions = {
  readonly direct: ReadonlySet<string>;
  /** A capability's description as the agent reads it (function form, argument notes). */
  readonly describe: (definition: OpenToolDefinition) => string;
  readonly argumentText: (text: string) => string;
  /** Guide pages that link a group's command page, by group. */
  readonly guidePages: (group: string) => readonly string[];
  /** Gen-2 tree: omits the legacy `housing build` replaced by material-backed construction. */
  readonly gen2?: boolean;
};

/** An area whose operations are this few lists them in full, saving the group step. */
export const SMALL_AREA_OPERATIONS = 15;
/** Lines in one search result, within a tool result's cap at any catalog size. */
const SEARCH_LINES = 80;

const USAGE = 'usage: town {"command": "<area or group> [operation]", "args": {…}}';
const SIGNATURE_NOTE =
  '"?" marks an optional argument; a type is shown unless it is text. Named without "args", an operation shows its usage if it needs arguments and runs if it takes none.';
const indent = (lines: readonly string[]) => lines.map((line) => `  ${line}`);
const column = (names: readonly string[]) => Math.max(...names.map((name) => name.length)) + 2;

export function townHelp(options: TownHelpOptions) {
  const index = treeIndexOf(options.gen2 === true);
  const directName = (operation: TreeOperation) =>
    options.direct.has(operation.definition.name)
      ? capabilityFunctionName(operation.definition.name)
      : undefined;
  /** `review(orderId, content, stars?: int) — Review an order…`, or `read — direct function orders_read`. */
  const operationLine = (operation: TreeOperation, name = operation.name) => {
    const direct = directName(operation);
    return direct !== undefined
      ? `${name} — direct function ${direct}`
      : `${name}${argumentList(operation.definition)} — ${toolPurpose(options.describe(operation.definition))}`;
  };
  const guideLines = (...groups: readonly TreeGroup[]) =>
    [...new Set(groups.flatMap((group) => options.guidePages(group.name)))].map(
      (page) => `guide: ${READ_GUIDE_TOOL} {"page": "${page}"}`,
    );

  function root(): string {
    const width = column(index.tree.map((area) => area.key));
    return [
      USAGE,
      '       town {"search": "words"}',
      '',
      'areas:',
      ...indent(
        index.tree.map(
          (area) =>
            `${area.key.padEnd(width)}${area.title} — ${area.groups.map((group) => group.name).join(', ')}`,
        ),
      ),
      '',
      'An area lists its groups, a group its operations with their arguments, an operation its usage; with "args" an operation runs. search finds operations anywhere, or under a path.',
      'Chinese titles and everyday aliases reach the same nodes as their English keys: 看/查→see, 问→ask, 说/谈→say, 去/走→go, 做/办→do, 交易→trade, 约定→agree, 管理/管→manage, 回忆→recall, 安排→arrange, 休息→rest; 政务/治理/公共→governance, 组织→manage. For example town {"command": "看"} or town {"command": "政务 vote"} work like town {"command": "see"} or town {"command": "governance vote"}.',
      "Your town reference lists this town's own mechanism groups (banking, justice, civic…), if it has any: they are groups of this tree too. mine lists the roles you hold.",
    ].join('\n');
  }

  function groupSection(group: TreeGroup): string[] {
    return [
      `${group.name} — ${group.plain}`,
      ...indent(group.operations.map((operation) => operationLine(operation))),
    ];
  }

  function area(node: TreeArea): string {
    const operations = node.groups.reduce((sum, group) => sum + group.operations.length, 0);
    if (operations <= SMALL_AREA_OPERATIONS)
      return [
        `${node.key} — ${node.title}`,
        `usage: town {"command": "<group> <operation>", "args": {…}}`,
        '',
        ...node.groups.flatMap((group) => [...groupSection(group), '']),
        SIGNATURE_NOTE,
        ...guideLines(...node.groups),
      ].join('\n');
    const width = column(node.groups.map((group) => group.name));
    return [
      `${node.key} — ${node.title}`,
      `usage: town {"command": "<group> [operation]", "args": {…}}`,
      '',
      'groups:',
      ...indent(
        node.groups.flatMap((group) => [
          `${group.name.padEnd(width)}${group.plain}`,
          `${' '.repeat(width)}${group.operations.map((operation) => operation.name).join(', ')}`,
        ]),
      ),
      '',
      'A group lists its operations with their arguments and purpose.',
    ].join('\n');
  }

  function group(node: TreeGroup): string {
    return [
      `${node.name} — ${node.plain}`,
      `usage: town {"command": "${node.name} <operation>", "args": {…}}`,
      '',
      'operations:',
      ...indent(node.operations.map((operation) => operationLine(operation))),
      '',
      SIGNATURE_NOTE,
      ...guideLines(node),
    ].join('\n');
  }

  /** `integer 1..5, optional`: an argument's type, limits and whether it must be given. */
  function argumentDetail(
    definition: OpenToolDefinition,
    name: string,
    property: OpenToolProperty,
  ): string {
    const item = property.items?.type;
    const parts = [
      property.enum !== undefined
        ? property.enum.join('|')
        : property.type === 'array'
          ? `list of ${item ?? 'string'}`
          : property.type,
    ];
    const max = property.maximum === Number.MAX_SAFE_INTEGER ? undefined : property.maximum;
    if (property.minimum !== undefined || max !== undefined)
      parts.push(`${property.minimum ?? ''}..${max ?? ''}`);
    if (property.maxLength !== undefined) parts.push(`≤${property.maxLength} chars`);
    if (property.minItems !== undefined || property.maxItems !== undefined)
      parts.push(`${property.minItems ?? 0}..${property.maxItems ?? ''} items`);
    const required = definition.inputSchema.required.includes(name);
    const optional = isOptional(definition, name, property);
    return `${parts.join(' ')}, ${!optional ? 'required' : required ? 'optional, omitted means []' : 'optional'}`;
  }

  function usage(operation: TreeOperation): string {
    const { definition } = operation;
    const entries = Object.entries(definition.inputSchema.properties);
    const ordered = [
      ...entries.filter(([name, property]) => !isOptional(definition, name, property)),
      ...entries.filter(([name, property]) => isOptional(definition, name, property)),
    ];
    const width = ordered.length === 0 ? 0 : column(ordered.map(([name]) => name));
    const direct = directName(operation);
    return [
      `usage: town {"command": "${operation.path}"${ordered.length === 0 ? '' : ', "args": {…}'}}`,
      '',
      options.describe(definition),
      ...(ordered.length === 0
        ? ['', 'Takes no arguments.']
        : [
            '',
            'arguments:',
            ...indent(
              ordered.map(([name, property]) => {
                const detail = argumentDetail(definition, name, property);
                const text =
                  property.description === undefined
                    ? ''
                    : ` ${options.argumentText(property.description)}`;
                return `${name.padEnd(width)}${detail}.${text}`;
              }),
            ),
          ]),
      ...(direct === undefined ? [] : ['', `Also a direct function: ${direct}.`]),
    ].join('\n');
  }

  function listing(node: TreeNode): string {
    if (node.kind === 'root') return root();
    if (node.kind === 'area') return area(node.area);
    if (node.kind === 'group') return group(node.group);
    return usage(node.operation);
  }

  /** What was not found, the nearest names at that level, and the level that did match. */
  function notFound(
    at: Exclude<TreeNode, { kind: 'operation' }>,
    word: string,
    /** This town's mechanism groups and operation names, candidates at any level. */
    mechanisms: readonly string[] = [],
  ): string {
    const [names, where] =
      at.kind === 'root'
        ? [
            [
              ...index.tree.map((entry) => entry.key),
              ...index.groups.map((entry) => entry.name),
              ...index.operations.map((entry) => entry.name),
              ...mechanisms,
            ],
            'no area, group or operation',
          ]
        : at.kind === 'area'
          ? [
              [...index.groups.map((entry) => entry.name), ...mechanisms],
              `${at.area.key} has no group`,
            ]
          : [
              [...at.group.operations.map((operation) => operation.name), ...mechanisms],
              `${at.group.name} has no operation`,
            ];
    const near = nearestNames(word, names);
    return [
      `town: ${where} named '${word}'.${near.length === 0 ? '' : ` Nearest: ${near.join(', ')}.`}`,
      '',
      listing(at),
    ].join('\n');
  }

  /** Operations whose path, name, purpose or group purpose contain all the words, with their paths. */
  function search(words: string, under: Exclude<TreeNode, { kind: 'operation' }>): string {
    const terms = words.toLowerCase().split(/\s+/u).filter(Boolean);
    const groups =
      under.kind === 'root'
        ? index.groups
        : under.kind === 'area'
          ? under.area.groups
          : [under.group];
    const matching = groups.flatMap((entry) =>
      entry.operations.filter((operation) => {
        const text =
          `${operation.path} ${capabilityFunctionName(operation.definition.name)} ${options.describe(operation.definition)} ${entry.plain}`.toLowerCase();
        return terms.every((term) => text.includes(term));
      }),
    );
    const scope =
      under.kind === 'root'
        ? ''
        : ` under ${under.kind === 'area' ? under.area.key : under.group.name}`;
    if (matching.length === 0)
      return `search "${words}"${scope}: no operation contains all the words. Try fewer or English words, or list a group: town {"command": "<group>"}.`;
    const shown = matching.slice(0, SEARCH_LINES);
    return [
      `search "${words}"${scope}: ${matching.length} operation${matching.length === 1 ? '' : 's'}`,
      ...indent(shown.map((operation) => operationLine(operation, operation.path))),
      ...(matching.length > shown.length
        ? [`${matching.length - shown.length} more match; add words or search under an area.`]
        : []),
    ].join('\n');
  }

  return { root, area, group, usage, listing, notFound, search };
}

/** Edit distance, for the nearest names to a word that was not found. */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    previous = current;
  }
  return previous[b.length]!;
}
/**
 * Up to three names nearest the word, nearest first: containing it (or contained) first, then by
 * edit distance. Always three when there are three names, so a miss never ends without a lead.
 */
export function nearestNames(word: string, names: readonly string[]): string[] {
  const target = loose(word);
  return [...new Set(names)]
    .map((name) => ({
      name,
      score:
        name.includes(target) || (name.length > 2 && target.includes(name))
          ? 0.5
          : distance(target, name),
    }))
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name, 'en'))
    .slice(0, 3)
    .map((entry) => entry.name);
}
