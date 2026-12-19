/**
 * `affordance-menu-v1` (gen2): `affordances.look` reads the menu here (or in one city app) and what
 * waits for the resident's answer; `affordances.do` carries out one handle. `do` is a facade: the
 * runtime rewrites it into the capability call the handle names before the request is fingerprinted
 * or journalled (as `city.act` was), so the call, its events and its state are exactly those of the
 * capability itself.
 */
import { proficiencyWords } from '../workProficiency';
import { unmetNeedsOf } from '../gen2/moodSocial';
import type { OpenToolDefinition, OpenToolRequest } from '@aivilization/agent-runtime';
import {
  clinicStaffOnDuty,
  firmRecipeUnitsInStock,
  industryUseSpaceConfigOf,
  isAgentOnOutwork,
  isOutworkV2Record,
  readOutworkByAgent,
  readW4BankingState,
  useSpaceDefinitionsMatching,
  wasteStockLedgerOf,
  type TownDefinition,
  type WorldCommandPolicies,
} from '@aivilization/world';
import {
  canReadSpace,
  DOCUMENT_INDEX_VERSION,
  indexInformationDocuments,
} from '@aivilization/information';
import { ToolRefusal } from '../arguments';
import { residentActivityStage } from '../body/activityStage';
import { choice, number, text, tool } from '../capabilitySchema';
import { pendingRequestsFor } from '../agreements/agreementViews';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { timeText } from '../units/humanUnits';
import { locationPresenceFact } from './travelFacts';
import {
  handleOf,
  menuLineText,
  menuLines,
  menuOf,
  nameOf,
  resolveHandle,
  type Affordance,
  type Menu,
  type SeenTerms,
} from './affordances';
import {
  answerAffordances,
  applicationLines,
  bankLines,
  busyUntil,
  firmLines,
  GEN2_AFFORDANCE_PROVIDERS,
  GEN2_APPS,
  publicApplications,
  workLines,
} from './providers';
import { environmentLines, govLines, insuranceLines, utilityLines } from './fiscalProviders';
import { outworkFamilyLines, outworkPathLines, outworkStatusLines } from './outworkProviders';
import { onlineTradeStatusLines } from './onlineTradeProviders';
import { marketDayLines } from './marketDayProviders';
import { townRuleLines } from './townRulesProviders';
import { formatTownStatsBriefLine } from '../gen2/townStats';
import { selfBuildPathLines } from '../housing/selfBuildPath';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { livingCostLine, marketFactLine } from '../marketFacts';
import { openDemandLines } from './demandCallProviders';
import { sourcingFactsText } from './sourcing';
import { registeredProductTrialLines } from './w3KnowledgeAndFranchiseProviders';

export const AFFORDANCE_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'affordances.look',
    'Look around: where you are, the complete action lines on offer here with their handles, prices and shortest argument examples, and what waits for your answer. app: one city app instead (市集, 银行, 职场, 政务, 外地, 组织, 广场, 网购). Filters narrow the menu by object, category or place; the result gives shown/total and a nextCursor for the next page. In 广场, object naming one public board plus category 最新帖子 reads its latest posts directly with the same visibility and order.',
    false,
    {
      app: choice([...GEN2_APPS]),
      more: { type: 'boolean' },
      object: text('What to filter by: a good, board/post, job, firm, person or other object', 96),
      category: text(
        'Kind of action or content, e.g. 买, 卖, 工作, 应聘, 看帖, 发帖, 服务, 租, 建房, 最新帖子',
        64,
      ),
      place: text('Place ID or name to narrow by, e.g. county-water or 镇供水站', 96),
      cursor: text(
        'The nextCursor from the previous look result, passed back for the next page',
        120,
      ),
      limit: number('Lines per page (default 7, max 30)'),
    },
    [],
  ),
  tool(
    'affordances.do',
    'Do one action from your menu by its handle (h…); the handle stays the same when price or shelf changes. A price worse than the one seen on the menu (higher for a buyer, lower for a seller) is refused with the new price and current menu line; a short stock says how many are available. quantity for goods or hours; amount in 元 where the line asks for one; maxPrice is a buyer price ceiling. A success answers with menuNow (the current menu of the place/app the action came from); a gone handle says why and shows the current menu and alternatives.',
    true,
    {
      handle: text('The handle inside [ ] at the start of a menu line', 16),
      quantity: text('How many (default 1)', 20),
      amount: text('An amount in 元, where the line asks for one', 20),
      maxPrice: text('The most you accept per unit, in 元, if the price changed', 20),
      to: text('The other person (resident ID), where the line asks for one', 96),
      when: text('A time or hours, where the line asks: 第 3 天 18:00, 3 天后, 08:00-16:00', 40),
      text: text('Words, where the line asks for them (a notice)', 500),
      app: choice([...GEN2_APPS]),
    },
    ['handle'],
  ),
];
export const AFFORDANCE_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  AFFORDANCE_TOOLS.map((t) => [t.name, t]),
);

const maxItemsOf = (definition: Pick<TownDefinition, 'gen2'> | undefined) =>
  definition?.gen2?.affordances?.maxItems ?? 7;

/** A menu view the runtime was given: the terms shown become the resident's baseline for `do`. */
export type MenuObserver = (
  items: readonly (Affordance & { readonly handle: string })[],
  lines?: readonly string[],
) => void;

/**
 * Inline `[handle]` mentions in a shown line are facts the resident has seen too: when a shortage
 * or status line names a counter or outside quote with its handle, remember that action's terms
 * so a direct `do` of that handle is not refused as unseen.
 */
function observeInlineHandles(
  context: {
    readonly state: OpenSocietyState;
    readonly manifest: OpenSocietyManifest;
    readonly policies: WorldCommandPolicies;
    readonly actorId: string;
  },
  lines: readonly string[],
  observe: MenuObserver | undefined,
): void {
  if (observe === undefined) return;
  const handles = new Set<string>();
  for (const line of lines) {
    for (const match of line.matchAll(/\[(h[0-9a-z]{6})\]/gu)) {
      if (match.index === 0) continue;
      handles.add(match[1]!);
    }
  }
  if (handles.size === 0) return;
  const found = new Map<string, Affordance & { readonly handle: string }>();
  for (const menu of [undefined, ...GEN2_APPS] as const) {
    for (const item of menuOf(GEN2_AFFORDANCE_PROVIDERS, context, menu))
      if (handles.has(item.handle) && !found.has(item.handle)) found.set(item.handle, item);
    if (found.size === handles.size) break;
  }
  if (found.size > 0) observe([...found.values()], lines);
}

/** The brief's `placeMenu` block (`{lines, total}`), or undefined when the menu here is empty. */
export function placeMenuFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  definition: Pick<TownDefinition, 'gen2'> | undefined,
  policies: WorldCommandPolicies,
  actorId: string,
  /** Every line, for the brief, which cuts to its own budget (round 7: 130 looks asked for more). */
  all = false,
  observe?: MenuObserver,
): Menu | undefined {
  const context = { state, manifest, policies, actorId };
  const items = menuOf(GEN2_AFFORDANCE_PROVIDERS, context);
  const notes = statusLines(context, undefined);
  if (items.length === 0 && notes.length === 0) return undefined;
  const limit = all ? items.length : maxItemsOf(definition);
  const menu = menuLines(items, limit);
  // Action lines lead; long explanations follow and cannot bury the handles in a brief or receipt.
  const lines = [...menu.lines, ...notes];
  observe?.(items.slice(0, limit), lines);
  observeInlineHandles(context, lines, observe);
  return { lines, total: menu.total };
}

/** One city app's menu and its status lines, as the wake and a successful `do` show it. */
export function appMenuFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  definition: Pick<TownDefinition, 'gen2'> | undefined,
  policies: WorldCommandPolicies,
  actorId: string,
  app: string,
  all = false,
  observe?: MenuObserver,
): Menu {
  const context = { state, manifest, policies, actorId };
  const items = menuOf(GEN2_AFFORDANCE_PROVIDERS, context, app);
  const notes = statusLines(context, app);
  const limit = all ? items.length : maxItemsOf(definition);
  const menu = menuLines(items, limit);
  // Action lines lead; long explanations follow and cannot bury the handles in a brief or receipt.
  const lines = [...menu.lines, ...notes];
  observe?.(items.slice(0, limit), lines);
  observeInlineHandles(context, lines, observe);
  return { lines, total: menu.total };
}

/**
 * How many lines each city app holds for this resident now, for the brief: an app with nothing is
 * not looked at blind (round 7: 150 looks returned an empty menu).
 */
export function appMenuCounts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
): readonly { readonly app: string; readonly count: number }[] {
  const context = { state, manifest, policies, actorId };
  return GEN2_APPS.map((app) => ({
    app,
    count: menuOf(GEN2_AFFORDANCE_PROVIDERS, context, app).length,
  }));
}

const LOOK_RESULT_CHARS = 2_850;
const LOOK_MORE_LINES = 20;

const argText = (args: Readonly<Record<string, unknown>>, keys: readonly string[]) => {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return undefined;
};
const normalize = (value: string) => value.toLocaleLowerCase();
const itemSearchText = (item: Affordance & { readonly handle: string }) =>
  normalize(`${item.label}\n${JSON.stringify(item.identity ?? [])}`);
const matchesQuery = (text: string, query: string) => {
  const q = normalize(query);
  if (text.includes(q)) return true;
  const words = q.split(/\s+/u).filter(Boolean);
  return words.length > 1 && words.every((word) => text.includes(word));
};

const CATEGORY_PATTERNS: {
  readonly keys: readonly string[];
  readonly re: RegExp;
}[] = [
  { keys: ['买', '购买', 'buy', '进货'], re: /买|进 |采购|认购/ },
  {
    keys: ['卖', '出售', '卖出', 'sell', '上架', '补货'],
    re: /卖|出售|摆上柜台|补上柜台|撤下|补货|调价/,
  },
  { keys: ['工作', '打工', '上班', 'work', '干活'], re: /上班|干活|做工|做 |收割/ },
  {
    keys: ['应聘', '求职', '招聘', '岗位', 'job', 'hire'],
    re: /应聘|招工|招一个|招聘|申请公岗|受雇/,
  },
  { keys: ['看帖', '读帖', '帖子', '看', 'read'], re: /看「|最新的帖子|帖子/ },
  { keys: ['发帖', 'post'], re: /发帖|贴一张告示|评价你和/ },
  { keys: ['服务', 'service'], re: /服务|订单|托运|承运|授课|上课|预约/ },
  {
    keys: ['建房', '盖房', '施工', 'construction'],
    re: /盖房|建房|开工|竣工|施工|开发许可|申请宅基地/,
  },
  { keys: ['租', 'rent'], re: /出租|租下|租房|使用权|续租/ },
  { keys: ['吃', 'eat'], re: /吃自己|吃 |做饭/ },
  { keys: ['睡', 'sleep'], re: /睡觉/ },
  { keys: ['学', 'study'], re: /学习/ },
  { keys: ['出行', 'go', '走', 'travel'], re: /去 |走过去|走到|搬到这里|坐车|回镇/ },
  { keys: ['钱', '银行', 'bank', 'finance'], re: /存钱|取钱|借钱|还钱|贷款|还款|银行|保险/ },
  { keys: ['协议', 'agreement', '合同'], re: /提议|协议|约定|答应|拒绝|还价/ },
];

function matchesCategory(text: string, category: string): boolean {
  const q = normalize(category);
  const matched = CATEGORY_PATTERNS.filter((group) =>
    group.keys.some((key) => key === q || q.includes(key) || key.includes(q)),
  );
  if (matched.length > 0) return matched.some((group) => group.re.test(text));
  return text.includes(q);
}

function parseLookCursor(value: unknown, fallback = 0): number {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string') {
    const match = /^(?:offset:)?(\d+)$/u.exec(value.trim());
    if (match !== null) return Number(match[1]);
  }
  throw new ToolRefusal('invalid-look-cursor', {
    example: '把上一页返回的 nextCursor 原样传回 cursor（不知道就从 0 开始，不传 cursor）',
  });
}

function directBoardLook(input: {
  readonly state: OpenSocietyState;
  readonly actorId: string;
  readonly app: string | undefined;
  readonly object: string | undefined;
  readonly category: string | undefined;
  readonly offset: number;
  readonly limit: number;
}): Record<string, unknown> | undefined {
  const { state, actorId, app, object, category, offset, limit } = input;
  if (app !== '广场' || object === undefined) return undefined;
  const info = state.information;
  if (info === undefined)
    return { app, object, notFound: true, spaces: [], note: '镇上没有可读的栏目。' };
  const spaces = Object.values(info.spaces)
    .filter((space) => canReadSpace(space, actorId))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const q = normalize(object);
  const match = (space: (typeof spaces)[number]) => {
    const id = normalize(space.id);
    const title = normalize(space.title);
    return (
      id === q ||
      title === q ||
      id.includes(q) ||
      title.includes(q) ||
      (title.length >= 2 && q.includes(title))
    );
  };
  let matches = spaces.filter(match);
  if (matches.length === 0) {
    const stripped = q.replace(/(?:的)?(?:最新)?(?:帖子|索引|列表)?$/u, '').trim();
    if (stripped !== '' && stripped !== q)
      matches = spaces.filter((space) => {
        const id = normalize(space.id);
        const title = normalize(space.title);
        return (
          id === stripped || title === stripped || id.includes(stripped) || title.includes(stripped)
        );
      });
  }
  const readLike =
    category === undefined || /看|读|最新|帖|索引|列表|read|index|latest/iu.test(category);
  if (matches.length === 0) {
    if (!readLike) return undefined;
    return {
      app,
      object,
      notFound: true,
      spaces: spaces.map((space) => ({ spaceId: space.id, title: space.title })),
      note: '没有找到同名栏目；只列当前能读的栏目事实，不替你选。',
    };
  }
  if (matches.length > 1)
    return {
      app,
      object,
      ambiguous: true,
      spaces: matches.map((space) => ({ spaceId: space.id, title: space.title })),
      note: '匹配到不止一个栏目，不替你选；把 object 写成完整 spaceId 或标题再查。',
    };
  if (!readLike) return undefined;
  const space = matches[0]!;
  const all = indexInformationDocuments(info, actorId, { spaceId: space.id }) as readonly Record<
    string,
    unknown
  >[];
  let chosen = all.slice(offset, offset + limit);
  const result = (items: readonly Record<string, unknown>[]) => {
    const nextOffset = offset + items.length;
    const nextCursor = nextOffset < all.length ? String(nextOffset) : null;
    return {
      app,
      space: { spaceId: space.id, title: space.title },
      indexVersion: DOCUMENT_INDEX_VERSION,
      items,
      shown: items.length,
      total: all.length,
      nextCursor,
      ...(nextCursor === null ? {} : { next: `同一 look 再加 cursor="${nextCursor}" 看下一页` }),
      note: '该栏目当前可见的帖子索引（沿用原可见性与顺序）；读全文用条目里的 read 或 town files read。',
    };
  };
  let output: Record<string, unknown> = result(chosen);
  while (JSON.stringify(output).length > LOOK_RESULT_CHARS && chosen.length > 1) {
    chosen = chosen.slice(0, -1);
    output = result(chosen);
  }
  return output;
}

export function lookAround(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: Pick<TownDefinition, 'gen2'>;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly observeMenu?: MenuObserver;
}) {
  const { state, manifest, definition, policies, actorId, args } = input;
  const app = typeof args.app === 'string' ? args.app : undefined;
  const object = argText(args, ['object', '对象']);
  const category = argText(args, ['category', '类别', '内容']);
  const placeFilter = argText(args, ['place', '地点']);
  const offset = parseLookCursor(args.cursor ?? args.游标 ?? args.offset);
  const limitArg = args.limit ?? args.每页;
  const limit =
    typeof limitArg === 'number' && Number.isFinite(limitArg)
      ? Math.max(1, Math.min(30, Math.floor(limitArg)))
      : args.more === true
        ? LOOK_MORE_LINES
        : maxItemsOf(definition);
  const direct = directBoardLook({ state, actorId, app, object, category, offset, limit });
  if (direct !== undefined) return direct;
  const context = { state, manifest, policies, actorId };
  let items = menuOf(GEN2_AFFORDANCE_PROVIDERS, context, app);
  const place = state.world.agents[actorId]?.locationId;
  if (placeFilter !== undefined) {
    const q = normalize(placeFilter);
    const locations = Object.entries(state.world.locations)
      .filter(([id, location]) => normalize(id).includes(q) || normalize(location.name).includes(q))
      .map(([id, location]) => ({ id, name: location.name }));
    const terms = new Set([
      q,
      ...locations.flatMap((location) => [normalize(location.id), normalize(location.name)]),
    ]);
    if (app === undefined) {
      const here = place === null || place === undefined ? undefined : state.world.locations[place];
      if (
        (place !== null && place !== undefined && terms.has(normalize(place))) ||
        (here !== undefined && terms.has(normalize(here.name)))
      ) {
        // Every place action is already here.
      } else {
        items = items.filter((item) => {
          const text = itemSearchText(item);
          return [...terms].some((term) => term !== '' && text.includes(term));
        });
      }
    } else {
      items = items.filter((item) => {
        const text = itemSearchText(item);
        return [...terms].some((term) => term !== '' && text.includes(term));
      });
    }
  }
  if (object !== undefined)
    items = items.filter((item) => matchesQuery(itemSearchText(item), object));
  if (category !== undefined)
    items = items.filter((item) => matchesCategory(itemSearchText(item), category));
  const filtered = object !== undefined || category !== undefined || placeFilter !== undefined;
  const total = items.length;
  const pageItems = items.slice(offset, offset + limit);
  const pending = pendingRequestsFor(state, manifest, policies, actorId);
  const notes = statusLines(context, app);
  const waitingFull = pending === undefined ? undefined : withAnswerHandles(context, pending.lines);
  const outwork = readOutworkByAgent(state.world)?.[actorId];
  const here =
    outwork !== undefined && outwork.phase !== 'on-leave'
      ? `外地·${outwork.destinationName}`
      : place === null || place === undefined
        ? null
        : (state.world.locations[place]?.name ?? place);
  let shownItems = pageItems;
  let nowLines = [...notes];
  let waitingLines = waitingFull === undefined ? undefined : [...waitingFull];
  // Who is standing here now, so a resident can check before speaking face to face: a private
  // message to one resident still becomes face-to-face speech when they are here, and people
  // not listed here are not beside you. Absent while the caller is travelling or when no place
  // is known.
  const presentPeople =
    app === undefined &&
    place !== null &&
    place !== undefined &&
    state.world.transitByAgent?.[actorId] === undefined
      ? Object.values(state.world.agents)
          .filter(
            (agent) =>
              agent.agentId !== actorId &&
              agent.locationId === place &&
              state.residents[agent.agentId]?.deceased === undefined &&
              state.world.transitByAgent?.[agent.agentId] === undefined,
          )
          .map((agent) => ({
            id: agent.agentId,
            name: nameOf(context, agent.agentId),
            stage: residentActivityStage(state, agent.agentId).stage,
            arrivedAt: state.residents[agent.agentId]?.presence?.arrivedAt ?? 0,
          }))
          .sort((a, b) => a.arrivedAt - b.arrivedAt || a.id.localeCompare(b.id, 'en'))
      : undefined;
  let shownPeople = presentPeople;
  const peopleLine = (person: NonNullable<typeof presentPeople>[number]) =>
    `${person.name}（${person.id}）${person.stage === 'idle' ? '' : `[${person.stage}]`}`;
  const buildData = () => {
    const shown = shownItems.length;
    const nextOffset = offset + shown;
    const nextCursor = nextOffset < total ? String(nextOffset) : null;
    return {
      ...(app === undefined ? { here } : { app }),
      menu: shownItems.map((item) => menuLineText(item)),
      shown,
      total,
      nextCursor,
      ...(nextCursor === null
        ? {}
        : { next: `同一 look 参数再加 cursor="${nextCursor}" 看下一页` }),
      ...(nowLines.length === 0 ? {} : { now: nowLines }),
      ...(waitingLines === undefined || waitingLines.length === 0
        ? {}
        : { waitingForYou: waitingLines }),
      ...(shownPeople === undefined
        ? {}
        : {
            presentPeople: shownPeople.map(peopleLine),
            presentTotal: presentPeople!.length,
            presentNote:
              presentPeople!.length === 0
                ? '此刻没有别人在这里（你独自在此）。不在名单上的人此刻不在你身边。'
                : shownPeople.length < presentPeople!.length
                  ? `只列出了前 ${shownPeople.length}/${presentPeople!.length} 人；不在名单上的此刻不在你身边。`
                  : '以上是此刻在这里的人；不在名单上的此刻不在你身边。',
          }),
      ...(shown === 0
        ? {
            empty: filtered
              ? total === 0
                ? '没有符合筛选的菜单项；去掉筛选或换关键词再看。'
                : '这一页没有更多了；从头看请不传 cursor。'
              : emptyMenuText(app, context),
          }
        : {}),
      apps: [...GEN2_APPS],
      otherwise: '跟人商量用 propose，答复用 respond，说话用 say，给钱给物用 give，起诉用 appeal',
    };
  };
  let data = buildData();
  while (JSON.stringify(data).length > LOOK_RESULT_CHARS && shownItems.length > 1) {
    shownItems = shownItems.slice(0, -1);
    data = buildData();
  }
  while (JSON.stringify(data).length > LOOK_RESULT_CHARS && nowLines.length > 0) {
    nowLines = nowLines.slice(0, -1);
    data = buildData();
  }
  while (
    JSON.stringify(data).length > LOOK_RESULT_CHARS &&
    waitingLines !== undefined &&
    waitingLines.length > 0
  ) {
    waitingLines = waitingLines.slice(0, -1);
    data = buildData();
  }
  while (
    JSON.stringify(data).length > LOOK_RESULT_CHARS &&
    shownPeople !== undefined &&
    shownPeople.length > 1
  ) {
    shownPeople = shownPeople.slice(0, -1);
    data = buildData();
  }
  const shownLines = shownItems.map((item) => menuLineText(item));
  input.observeMenu?.(shownItems, shownLines);
  observeInlineHandles(
    context,
    [...shownLines, ...nowLines, ...(waitingLines ?? [])],
    input.observeMenu,
  );
  return data;
}

/** Why a menu is empty, so an empty look is not read as "nothing exists". */
const EMPTY_MENU: Readonly<Record<string, string>> = {
  此地: '这里眼下没有你能做的事。',
  市集: '镇上眼下没有柜台在卖东西，也没有等你处理的订单。外地的货见 外地；自己的店可在 组织 里把库存摆上柜台。',
  银行: '镇上没有银行。',
  职场: '眼下没有招人的企业，你也没有能申请的公岗。',
  政务: '眼下没有在投票的提案或选举。',
  外地: '外地市场眼下没有报价。',
  组织: '你没有自己经营的企业。',
  网购: '网购里眼下没有能买或能卖的东西。',
};

/** Why the bank app is empty for this resident: away, minor, no business, or no bank at all. */
export function emptyMenuText(
  app: string | undefined,
  context: { readonly state: OpenSocietyState; readonly actorId: string },
): string {
  if (app !== '银行') return EMPTY_MENU[app ?? '此地']!;
  if (isAgentOnOutwork(context.state.world, context.actorId))
    return '你眼下在外地务工，不能办理镇上的银行业务。';
  if (legalCapacityOf(context.state, context.actorId) !== 'full')
    return '你未成年，眼下不能办理银行业务。';
  const commercial = Object.values(readW4BankingState(context.state.world)?.banks ?? {}).some(
    (bank) => bank.status === 'active',
  );
  if (context.state.world.bank !== undefined || commercial) return '银行眼下没有你能办理的业务。';
  return EMPTY_MENU['银行']!;
}

/** What the resident's own situation means for these menus now: busy until, applications used. */
export function statusLines(
  context: Parameters<typeof busyUntil>[0],
  app: string | undefined,
): string[] {
  const lines: string[] = [];
  const outworkNotes = outworkStatusLines(context);
  if (isAgentOnOutwork(context.state.world, context.actorId)) {
    // Away at the outside job: own work status, and for outwork-v2 the basic household facts and
    // town calendar (including festival facts) stay visible; in-town actions stay closed.
    lines.push(...outworkNotes);
    const record = readOutworkByAgent(context.state.world)?.[context.actorId];
    if (record !== undefined && isOutworkV2Record(record)) {
      lines.push(...outworkFamilyLines(context));
      lines.push(...marketDayLines(context));
    }
    return lines;
  }
  lines.push(...outworkNotes);
  if (app === undefined || app === '职场') lines.push(...outworkPathLines(context));
  lines.push(...onlineTradeStatusLines(context, app));
  lines.push(...marketDayLines(context));
  lines.push(...outworkFamilyLines(context));
  if (app === '政务') lines.push(...townRuleLines(context));
  const day = context.policies.calendar?.dayLengthMs ?? 86_400_000;
  const townTimeText = (ms: number) => timeText(ms, day);
  const selfBuild =
    app === undefined || app === '政务' || app === '组织' ? selfBuildPathLines(context) : [];
  const busy = busyUntil(context);
  if (busy !== undefined) {
    const ownsActiveFirm =
      context.state.world.productiveEmployment &&
      Object.values(context.state.world.enterprises).some(
        (e) => e.status === 'active' && e.ownerAgentId === context.actorId,
      );
    const travel = context.state.world.transitByAgent?.[context.actorId];
    const destination = travel?.toLocationId;
    const placeName =
      destination === undefined
        ? undefined
        : (context.state.world.locations[destination]?.name ?? destination);
    lines.push(
      placeName === undefined
        ? `你正在${busy.activity}，到 ${townTimeText(busy.until)} 才空；在那之前身体做不了别的事（说话、记笔记、等待${ownsActiveFirm ? '，以及给自家店进货、卖货、招人、定产线' : ''}可以）。`
        : `你正在去 ${placeName} 的路上，到 ${townTimeText(busy.until)} 才到；在那之前身体做不了别的事（说话、记笔记、等待${ownsActiveFirm ? '，以及给自家店进货、卖货、招人、定产线' : ''}可以）。`,
    );
  }
  lines.push(...selfBuild);
  if (app === '职场') {
    lines.push(...workLines(context));
    // work-proficiency-v1: how practised the resident is at the trade they work in.
    const proficiency = context.manifest.townDefinition?.gen2?.proficiency;
    const world = context.state.world;
    const employer = Object.values(world.enterprises).find(
      (e) =>
        (e.employeeAgentIds as readonly string[]).includes(context.actorId) ||
        e.ownerAgentId === context.actorId,
    );
    if (proficiency !== undefined && employer?.industryTag !== undefined)
      lines.push(
        `你在${employer.name}这一行：${proficiencyWords(world, proficiency, context.actorId, employer.industryTag)}。`,
      );
    const applications = publicApplications(context);
    if (applications !== undefined)
      lines.push(
        `公岗申请：本轮已用 ${applications.used}/${applications.allowed}${applications.used >= applications.allowed && applications.nextCycleAt !== undefined ? `，${townTimeText(applications.nextCycleAt)} 起的下一轮才能再申请` : ''}。`,
      );
  }
  // living-needs-v2: what of everyday life the resident has nothing in use for, here.
  const needs = context.manifest.townDefinition?.gen2?.needs;
  const useSpace = industryUseSpaceConfigOf(context.manifest.townDefinition?.industry);
  if (app === undefined && needs !== undefined) {
    const unmet = unmetNeedsOf(context.state, needs, context.actorId, useSpace);
    if (unmet.length > 0) {
      const needWords = (categoryId: string) => {
        const category = needs.categories.find((candidate) => candidate.id === categoryId);
        const names =
          category === undefined || useSpace === undefined
            ? []
            : useSpaceDefinitionsMatching(useSpace.terms, category.requirement);
        return names.length > 0
          ? `${category!.label}（${names.join('、')}都没有在用的）`
          : (category?.label ?? categoryId);
      };
      lines.push(
        `日子里缺着：${unmet.map((category) => needWords(category.id)).join('；')}。买来以后在「此地」用上。`,
      );
    }
  }
  // perishable-loss-v1: what the resident holds that spoils a little every night.
  const loss = context.manifest.townDefinition?.gen2?.perishables?.dailyLoss;
  if (app === undefined && loss !== undefined) {
    const held = Object.entries(context.state.world.agents[context.actorId]?.inventory ?? {})
      .filter(([good, n]) => n > 0 && loss[good] !== undefined)
      .map(([good]) => `${good} ${Math.round(loss[good]! * 100)}%`);
    if (held.length > 0) lines.push(`你手上的这些每天夜里坏掉一部分：${held.join('、')}。`);
  }
  // The resident's own applications and last cycle's outcome, here and in 职场.
  if (app === undefined || app === '职场') lines.push(...applicationLines(context, townTimeText));
  // Public clinic staffing is a public fact before deciding to walk there; only gen2 menu towns
  // carry this desk, so older towns keep their menu bytes.
  if (
    app === undefined &&
    context.policies.seeDoctor?.clinic !== undefined &&
    context.manifest.townDefinition?.gen2?.affordances !== undefined
  ) {
    const w = context.state.world;
    for (const clinicPlace of Object.values(w.locations)
      .filter((location) => location.kind === 'healthcare')
      .sort((a, b) => String(a.locationId).localeCompare(String(b.locationId), 'en'))) {
      const staff = clinicStaffOnDuty(
        w,
        String(clinicPlace.locationId),
        context.policies.seeDoctor.clinic,
      );
      const capacityFact =
        clinicPlace.capacity === null
          ? ''
          : `；${locationPresenceFact(
              context,
              String(clinicPlace.locationId),
              w.agents[context.actorId]?.locationId === clinicPlace.locationId
                ? '当前'
                : '此刻那里',
            )}`;
      lines.push(
        staff.length === 0
          ? `${clinicPlace.name}（${clinicPlace.locationId}）眼下没有医生护士在班${capacityFact}。`
          : `${clinicPlace.name}（${clinicPlace.locationId}）眼下在班：${staff.map((id) => nameOf(context, id)).join('、')}${capacityFact}。`,
      );
    }
  }
  // The market app lists counters at shops, not stalls at the market square; say so wherever it
  // is read, and at a market place with no counters on the floor.
  if (
    context.manifest.townDefinition?.gen2?.affordances !== undefined &&
    (app === '市集' || app === undefined)
  ) {
    const w = context.state.world;
    const hasCounter = (placeId: string) =>
      Object.values(w.residentCommerce?.offers ?? {}).some(
        (offer) =>
          offer.active &&
          offer.counter === true &&
          (offer.shelf ?? 0) > 0 &&
          offer.placeId === placeId,
      );
    if (app === '市集') {
      const shopPlaces = new Set(
        Object.values(w.enterprises)
          .filter(
            (enterprise) => enterprise.status !== 'closed' && enterprise.placeId !== undefined,
          )
          .map((enterprise) => String(enterprise.placeId)),
      );
      const bare = Object.values(w.locations)
        .filter(
          (location) =>
            location.kind === 'market' &&
            !shopPlaces.has(String(location.locationId)) &&
            !hasCounter(String(location.locationId)),
        )
        .sort((a, b) => String(a.locationId).localeCompare(String(b.locationId), 'en'));
      if (bare.length > 0)
        lines.push(
          `${bare.map((location) => `${location.name}（${location.locationId}）`).join('、')}眼下没有摆出的柜台；柜台在各店里（本页列着），这个 App 在哪里都能看，不用先走到菜市场。`,
        );
    } else {
      const place = context.state.world.agents[context.actorId]?.locationId;
      const here = place === null || place === undefined ? undefined : w.locations[place];
      if (here?.kind === 'market' && !hasCounter(String(here.locationId)))
        lines.push(
          '这里眼下没有摆出的柜台；各店在售的货看「市集」App（哪里都能看，不必先来这里）。',
        );
    }
  }
  if (app === undefined) {
    lines.push(...environmentLines(context));
    lines.push(...utilityLines(context, 'here'));
    lines.push(...ownerStockoutLines(context, true));
  }
  if (app === '组织') {
    lines.push(...registeredProductTrialLines(context));
    lines.push(...firmLines(context));
    lines.push(...ownerStockoutLines(context, false));
    lines.push(...utilityLines(context, 'firm'));
  }
  if (app === '市集') {
    lines.push(...openDemandLines(context));
  }
  if (app === '银行') {
    lines.push(...bankLines(context));
    lines.push(...insuranceLines(context));
  }
  if (app === '政务') lines.push(...govLines(context));
  if (app === '广场') {
    const latestStats = context.state.townStats?.bulletins.at(-1);
    if (latestStats !== undefined) {
      lines.push(`广场告示·${formatTownStatsBriefLine(latestStats)}（全文见「社区论坛」最新帖子）`);
    }
  }
  // Market facts over committed public listings/deals (own district + adjacent), one compact line
  // per relevant role; the planting is bounded to the actors and places that act on it.
  const market = {
    state: context.state,
    manifest: context.manifest,
    actorId: context.actorId,
    dayLengthMs: day,
  };
  const place = context.state.world.agents[context.actorId]?.locationId;
  const atResidence =
    place !== undefined &&
    place !== null &&
    context.state.world.locations[place]?.kind === 'residence';
  if (app === undefined && atResidence) {
    const line = marketFactLine({
      ...market,
      categories: ['housing-rent', 'house-sale'],
      label: '住房行情',
    });
    if (line !== undefined) lines.push(line);
  }
  if ((app === undefined && selfBuild.length > 0) || app === '政务') {
    const line = marketFactLine({
      ...market,
      categories:
        app === undefined && atResidence
          ? ['homestead', 'commercial-land']
          : ['homestead', 'commercial-land', 'house-sale'],
      label: '地块行情',
    });
    if (line !== undefined) lines.push(line);
  }
  if (app === '组织') {
    const shop = marketFactLine({ ...market, categories: ['shop-rent'], label: '铺面行情' });
    if (shop !== undefined) lines.push(shop);
    if (selfBuild.length > 0) {
      const land = marketFactLine({
        ...market,
        categories: ['homestead', 'commercial-land'],
        label: '地块行情',
      });
      if (land !== undefined) lines.push(land);
    }
  }
  if (
    app === '职场' ||
    (app === undefined &&
      context.state.world.agents[context.actorId]?.job === null &&
      legalCapacityOf(context.state, context.actorId) === 'full')
  ) {
    const living = livingCostLine(context.state, context.manifest);
    if (living !== undefined) lines.push(living);
  }
  return lines;
}

/**
 * What waits for the resident's answer, each offer with the handles that answer it ("答应 [h…]，
 * 拒绝 [h…]"): one `do` answers it, as a menu line does.
 */
export function withAnswerHandles(
  context: Parameters<typeof busyUntil>[0],
  lines: readonly string[],
): string[] {
  const answers = answerAffordances(context);
  return lines.map((line) => {
    const ref = /^\[([^\]]+)\]/u.exec(line)?.[1];
    const mine = answers.filter(
      (a) => Array.isArray(a.identity) && a.identity[1] === ref && ref !== undefined,
    );
    if (mine.length === 0) return line;
    const accept = mine.find((a) => (a.identity as unknown[])[2] === 'accept');
    const decline = mine.find((a) => (a.identity as unknown[])[2] === 'decline');
    const gift = mine.find((a) => (a.identity as unknown[])[0] === 'renqing-gift');
    const parts: string[] = [];
    if (accept !== undefined) parts.push(`答应 do [${handleOf(accept)}]`);
    if (decline !== undefined) parts.push(`拒绝 do [${handleOf(decline)}]`);
    if (gift !== undefined) parts.push(`随礼 do [${handleOf(gift)}] amount=…`);
    return parts.length === 0 ? line : `${line} ${parts.join('，')}`;
  });
}

/**
 * Raw-material stockout notice for an enterprise owner (live-run-10: recipes vanished from the
 * menu once stock hit 0, so owners with cash never saw what was missing). Pure committed facts.
 */
function ownerStockoutLines(context: Parameters<typeof busyUntil>[0], hereOnly: boolean): string[] {
  const recipes = context.policies.firmRecipes ?? [];
  const place = context.state.world.agents[context.actorId]?.locationId;
  const offers = Object.values(context.state.world.residentCommerce?.offers ?? {});
  const lines: string[] = [];
  for (const firm of Object.values(context.state.world.enterprises).sort((a, b) =>
    a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
  )) {
    if (firm.status !== 'active' || firm.ownerAgentId !== context.actorId) continue;
    if (hereOnly && firm.placeId !== place) continue;
    const recipe =
      recipes.find((r) => r.id === firm.productionRecipeId && r.industryTag === firm.industryTag) ??
      recipes.find((r) => r.industryTag === firm.industryTag);
    if (recipe !== undefined) {
      const units = firmRecipeUnitsInStock(recipe, firm.inventory, context.policies.useSpace);
      if (units === 0) {
        const missing = Object.entries(recipe.inputs)
          .filter(([good, need]) => need > 0 && (firm.inventory[good] ?? 0) < need)
          .map(([good]) => good);
        if (missing.length > 0) {
          const outputs = Object.keys(recipe.outputs).join('、');
          lines.push(
            `你的 ${firm.name} 眼下缺料停产（做 ${outputs} 缺少：${missing
              .map(
                (good) =>
                  `${good}（${sourcingFactsText(context, good, { asEnterpriseId: firm.enterpriseId })}）`,
              )
              .join('；')}；进不进由你定）。`,
          );
        }
      }
    }
    if (hereOnly) {
      const restockable = [
        ...new Set(
          offers
            .filter(
              (o) =>
                o.active &&
                o.counter === true &&
                o.sellerAccount?.kind === 'enterprise' &&
                o.sellerAccount.id === firm.enterpriseId &&
                (o.shelf ?? 0) <= 0 &&
                (firm.inventory[o.commodity] ?? 0) >= 1,
            )
            .map(
              (o) => `${o.commodity}（库房 ${Math.floor(firm.inventory[o.commodity] ?? 0)} 份）`,
            ),
        ),
      ].sort((a, b) => a.localeCompare(b, 'zh'));
      if (restockable.length > 0)
        lines.push(
          `你的 ${firm.name} 柜台已卖空 ${restockable.join('、')}，可在「组织」补上柜台（补不补由你定）。`,
        );
    }
  }
  return lines;
}

/**
 * Why a handle is no longer on the menu, in plain words from committed state where the town can
 * tell (busy or on the road; a counter sold out; a pile already cleared); undefined otherwise.
 */
function whyHandleGone(
  context: Parameters<typeof statusLines>[0],
  handle: string,
  app: string | undefined,
): string | undefined {
  const day = context.policies.calendar?.dayLengthMs ?? 86_400_000;
  const busy = busyUntil(context);
  if (busy !== undefined) {
    const travel = context.state.world.transitByAgent?.[context.actorId];
    const destination = travel?.toLocationId;
    if (busy.activity === '赶路' && destination !== undefined)
      return `你正在去 ${context.state.world.locations[destination]?.name ?? destination} 的路上，到 ${timeText(busy.until, day)} 才到；路上做不了别的动作。`;
    return `你正在${busy.activity}，到 ${timeText(busy.until, day)} 才空；在那之前做不了别的身体动作。`;
  }
  const part = handle.slice(1, 5);
  const sameIdentity = (identity: unknown) =>
    handleOf({ identity, snapshot: [] }).slice(1, 5) === part;
  const place = context.state.world.agents[context.actorId]?.locationId ?? undefined;
  // A counter at its last shelf: it left the menu when it sold out, with the good and seller named.
  const offers = Object.values(context.state.world.residentCommerce?.offers ?? {});
  for (const offer of offers.sort((a, b) => a.id.localeCompare(b.id, 'en'))) {
    if (sameIdentity(['counter', offer.id]) || sameIdentity(['counter-elsewhere', offer.id])) {
      const placeName =
        offer.placeId === undefined
          ? ''
          : `${context.state.world.locations[offer.placeId]?.name ?? offer.placeId}的`;
      if ((offer.shelf ?? 0) <= 0)
        return `${placeName}${nameOf(context, offer.sellerId)}的「${offer.commodity}」已经卖空了，等店里补货；现在可以买别家或做下面列出的事。`;
      if (offer.active === false)
        return `${placeName}「${offer.commodity}」的柜台已经撤下了；看下面此刻能做的事。`;
      if (offer.placeId !== undefined && offer.placeId !== place && app === undefined)
        return `「${offer.commodity}」在 ${context.state.world.locations[offer.placeId]?.name ?? offer.placeId} 的柜台，你此刻不站在那里；先去那里或看市集里别的店。`;
    }
  }
  // A waste pile that is already cleared (or gone) at this place.
  const piles =
    place === undefined ? undefined : wasteStockLedgerOf(context.state.world)?.stocks[place];
  if (piles !== undefined)
    for (const commodity of Object.keys(piles))
      if (sameIdentity(['waste-collect', place, commodity]))
        return `这里的${commodity}已经清运完了（或现在没有可清运的${commodity}）。`;
  if (place !== undefined && sameIdentity(['waste-collect', place, '垃圾']))
    return '这里现在没有可清运的垃圾。';
  // Work / sleep / study that left the menu because the body or workplace no longer offers it.
  for (const id of Object.keys(context.state.world.locations))
    if (sameIdentity(['go-to-work', id])) {
      const name = context.state.world.locations[id]?.name ?? id;
      return place === id
        ? `你已经在这里（${name}）了。`
        : `此刻不能去 ${name} 上班（可能已不在那里工作，或正忙）。`;
    }
  return undefined;
}

/** `affordances.do` rewritten into the call its handle names, decided on the current state. */
export function routeAffordanceDo(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition?: Pick<TownDefinition, 'gen2'>;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly request: OpenToolRequest;
  readonly seenTerms?: ReadonlyMap<string, SeenTerms>;
  readonly observeMenu?: MenuObserver;
}): {
  readonly request: OpenToolRequest;
  readonly label: string;
  readonly menuApp?: string;
  readonly priceChanged?: { readonly fromCents?: number; readonly toCents: number };
} {
  const args = input.request.arguments;
  if (typeof args.handle !== 'string') throw new ToolRefusal('handle-required');
  const app = typeof args.app === 'string' ? args.app : undefined;
  const context = {
    state: input.state,
    manifest: input.manifest,
    policies: input.policies,
    actorId: input.actorId,
  };
  // A handle names an action, not the menu it was read from: with no app, search here and every
  // app (live-run-1: 55 handles read in an app were refused because do left out app). With an
  // explicit app, stay inside that menu so a stale handle cannot run an unrelated action in another
  // app (lr31 r073 passed a 外地 work handle with app=市集 and accidentally signed a 90-day contract).
  const menuOrder = app === undefined ? [undefined, ...GEN2_APPS] : [app];
  const byHandle = new Map<
    string,
    { readonly menu: string | undefined; readonly item: ReturnType<typeof menuOf>[number] }
  >();
  const items = menuOrder.flatMap((menu) => {
    const menuItems = menuOf(GEN2_AFFORDANCE_PROVIDERS, context, menu);
    for (const item of menuItems)
      if (!byHandle.has(item.handle)) byHandle.set(item.handle, { menu, item });
    return menuItems;
  });
  let resolved: ReturnType<typeof resolveHandle>;
  try {
    resolved = resolveHandle({
      items,
      handle: args.handle,
      quantity: args.quantity,
      amount: args.amount,
      maxPrice: args.maxPrice,
      to: args.to,
      when: args.when,
      text: args.text,
      requestId: input.request.requestId,
      actorId: input.actorId,
      ...(input.seenTerms === undefined ? {} : { seenTerms: input.seenTerms }),
    });
  } catch (error) {
    if (error instanceof ToolRefusal) {
      const handle = args.handle.trim().replace(/^\[|\]$/gu, '');
      if (error.reason === 'handle-not-here') {
        const definition = input.definition;
        const here = placeMenuFor(
          input.state,
          input.manifest,
          definition,
          input.policies,
          input.actorId,
          false,
          input.observeMenu,
        );
        const shown =
          app === undefined
            ? here
            : appMenuFor(
                input.state,
                input.manifest,
                definition,
                input.policies,
                input.actorId,
                app,
                false,
                input.observeMenu,
              );
        const reason = whyHandleGone(context, handle, app);
        throw new ToolRefusal('handle-not-here', {
          ...(error.data ?? {}),
          ...(reason === undefined ? {} : { reason }),
          ...(shown === undefined ? {} : { menuNow: shown.lines }),
        });
      }
      if (
        [
          'terms-changed',
          'price-above-your-limit',
          'quantity-not-enough',
          'terms-not-seen',
        ].includes(error.reason)
      ) {
        // The refusal prints the current item (new price/available amount): that is the new menu
        // line the resident now sees, so record it as the baseline for their next choice.
        const current =
          typeof error.data?.handle === 'string'
            ? byHandle.get(error.data.handle)?.item
            : undefined;
        if (current !== undefined) input.observeMenu?.([current]);
        const definition = input.definition;
        const here = placeMenuFor(
          input.state,
          input.manifest,
          definition,
          input.policies,
          input.actorId,
          false,
          input.observeMenu,
        );
        const shown =
          app === undefined
            ? here
            : appMenuFor(
                input.state,
                input.manifest,
                definition,
                input.policies,
                input.actorId,
                app,
                false,
                input.observeMenu,
              );
        throw new ToolRefusal(error.reason, {
          ...(error.data ?? {}),
          ...(shown === undefined ? {} : { menuNow: shown.lines }),
        });
      }
    }
    throw error;
  }
  const sourceMenu = byHandle.get(resolved.handle)?.menu;
  return {
    request: {
      requestId: input.request.requestId,
      name: resolved.call.name,
      arguments: resolved.call.arguments,
    },
    label: resolved.label,
    ...(sourceMenu === undefined ? {} : { menuApp: sourceMenu }),
    ...(resolved.priceChanged === undefined ? {} : { priceChanged: resolved.priceChanged }),
  };
}
