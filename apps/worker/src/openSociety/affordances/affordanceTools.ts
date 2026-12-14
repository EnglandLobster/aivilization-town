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
  firmRecipeUnitsInStock,
  industryUseSpaceConfigOf,
  readOutworkByAgent,
  useSpaceDefinitionsMatching,
  type TownDefinition,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { choice, text, tool } from '../capabilitySchema';
import { pendingRequestsFor } from '../agreements/agreementViews';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { timeText } from '../units/humanUnits';
import { handleOf, menuLines, menuOf, resolveHandle, type Menu } from './affordances';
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
import { outworkStatusLines } from './outworkProviders';
import { formatTownStatsBriefLine } from '../gen2/townStats';
import { selfBuildPathLines } from '../housing/selfBuildPath';
import { openDemandLines } from './demandCallProviders';

export const AFFORDANCE_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'affordances.look',
    'Look around: where you are, the actions on offer here with their prices and handles, and what waits for your answer. With app: one city app instead of this place (市集, 银行, 职场, 政务, 外地, 组织). more lists every action.',
    false,
    { app: choice([...GEN2_APPS]), more: { type: 'boolean' } },
    [],
  ),
  tool(
    'affordances.do',
    'Do one action from your menu by its handle (h…). quantity for goods or hours; amount in 元 where the line asks for one; maxPrice accepts a changed price up to it (otherwise a changed price is refused and the new line shown).',
    true,
    {
      handle: text('The handle, e.g. hk3x97q', 16),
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

const maxItemsOf = (definition: Pick<TownDefinition, 'gen2'>) =>
  definition.gen2?.affordances?.maxItems ?? 7;

/** The brief's `placeMenu` block (`{lines, total}`), or undefined when the menu here is empty. */
export function placeMenuFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  definition: Pick<TownDefinition, 'gen2'>,
  policies: WorldCommandPolicies,
  actorId: string,
  /** Every line, for the brief, which cuts to its own budget (round 7: 130 looks asked for more). */
  all = false,
): Menu | undefined {
  const items = menuOf(GEN2_AFFORDANCE_PROVIDERS, { state, manifest, policies, actorId });
  const notes = statusLines({ state, manifest, policies, actorId }, undefined);
  if (items.length === 0 && notes.length === 0) return undefined;
  const menu = menuLines(items, all ? items.length : maxItemsOf(definition));
  return { lines: [...notes, ...menu.lines], total: menu.total };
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

export function lookAround(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: Pick<TownDefinition, 'gen2'>;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly args: Readonly<Record<string, unknown>>;
}) {
  const { state, manifest, definition, policies, actorId, args } = input;
  const app = typeof args.app === 'string' ? args.app : undefined;
  const items = menuOf(GEN2_AFFORDANCE_PROVIDERS, { state, manifest, policies, actorId }, app);
  const place = state.world.agents[actorId]?.locationId;
  const menu = menuLines(items, args.more === true ? items.length : maxItemsOf(definition));
  const pending = pendingRequestsFor(state, manifest, policies, actorId);
  const context = { state, manifest, policies, actorId };
  const notes = statusLines(context, app);
  const outwork = readOutworkByAgent(state.world)?.[actorId];
  return {
    ...(app === undefined
      ? {
          here:
            outwork !== undefined
              ? `外地·${outwork.destinationName}`
              : place === null || place === undefined
                ? null
                : (state.world.locations[place]?.name ?? place),
        }
      : { app }),
    ...(notes.length === 0 ? {} : { now: notes }),
    menu: menu.lines,
    ...(menu.total > menu.lines.length ? { total: menu.total } : {}),
    ...(menu.lines.length === 0 ? { empty: EMPTY_MENU[app ?? '此地'] } : {}),
    ...(pending === undefined ? {} : { waitingForYou: withAnswerHandles(context, pending.lines) }),
    apps: [...GEN2_APPS],
    otherwise: '跟人商量用 propose，答复用 respond，说话用 say，给钱给物用 give，起诉用 appeal',
  };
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
};

/** What the resident's own situation means for these menus now: busy until, applications used. */
export function statusLines(
  context: Parameters<typeof busyUntil>[0],
  app: string | undefined,
): string[] {
  const lines: string[] = [];
  const outworkNotes = outworkStatusLines(context);
  if (outworkNotes.length > 0) {
    lines.push(...outworkNotes);
    return lines;
  }
  const day = context.policies.calendar?.dayLengthMs ?? 86_400_000;
  const townTimeText = (ms: number) => timeText(ms, day);
  const busy = busyUntil(context);
  if (busy !== undefined) {
    const ownsActiveFirm =
      context.state.world.productiveEmployment &&
      Object.values(context.state.world.enterprises).some(
        (e) => e.status === 'active' && e.ownerAgentId === context.actorId,
      );
    lines.push(
      `你正在${busy.activity}，到 ${townTimeText(busy.until)} 才空；在那之前身体做不了别的事（说话、记笔记、等待${ownsActiveFirm ? '，以及给自家店进货、卖货、招人、定产线' : ''}可以）。`,
    );
  }
  if (app === undefined || app === '政务' || app === '组织')
    lines.push(...selfBuildPathLines(context));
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
  if (app === undefined) {
    lines.push(...environmentLines(context));
    lines.push(...utilityLines(context, 'here'));
    lines.push(...ownerStockoutLines(context, true));
  }
  if (app === '组织') {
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
    const parts: string[] = [];
    if (accept !== undefined) parts.push(`答应 do [${handleOf(accept)}]`);
    if (decline !== undefined) parts.push(`拒绝 do [${handleOf(decline)}]`);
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
            `你的 ${firm.name} 眼下缺料停产（做 ${outputs} 缺少：${missing.join('、')}；可在市集或外地以店名义进货，进不进由你定）。`,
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

/** `affordances.do` rewritten into the call its handle names, decided on the current state. */
export function routeAffordanceDo(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly request: OpenToolRequest;
}): { readonly request: OpenToolRequest; readonly label: string } {
  const args = input.request.arguments;
  if (typeof args.handle !== 'string') throw new ToolRefusal('handle-required');
  const app = typeof args.app === 'string' ? args.app : undefined;
  const context = {
    state: input.state,
    manifest: input.manifest,
    policies: input.policies,
    actorId: input.actorId,
  };
  // A handle names an action, not the menu it was read from: the named menu first, then the place
  // and every app (live-run-1: 55 handles read in an app were refused because do left out app).
  const items = [app, ...[undefined, ...GEN2_APPS].filter((other) => other !== app)].flatMap(
    (menu) => menuOf(GEN2_AFFORDANCE_PROVIDERS, context, menu),
  );
  const resolved = resolveHandle({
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
  });
  return {
    request: {
      requestId: input.request.requestId,
      name: resolved.call.name,
      arguments: resolved.call.arguments,
    },
    label: resolved.label,
  };
}
