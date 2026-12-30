/**
 * Executor of `work_shift`: which work a resident means, how long they can do it, and the shift.
 */
import { endTimeText } from '../../units/humanUnits';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  firmStockOf,
  goodsMissing,
  sitesOfFirm,
  keptOf,
  makingOf,
  maxAvailableLaborSeconds,
  outworkAccruedProgress,
  outworkFareShort,
  outworkPhaseEtaAt,
  ownsFirmWithoutPayroll,
  readOutworkByAgent,
  resolveFactoryLine,
  unplacedStartupFallbackPlace,
  batchesToKept,
} from '@aivilization/world';
import { ageDaysOf, workedTodaySeconds } from '../../lifeCourse/legalCapacity';
import type { OpenSocietyState } from '../../types';
import { comingText } from '../onTheWay';
import { restockHint } from '../restockHint';
import {
  aiErr,
  aiOk,
  type AiToolErr,
  type AiToolResult,
  centsToYuan,
  enrichRefusal,
  formatTownTime,
  placeNameOf,
  refusedFor,
  residentNameOf,
  resolveEnterprise,
  resolvePlace,
  type TownResult,
} from '../selfHeal';
import { stopMaking } from './craft';
import {
  type AiNativeCallFn,
  availableRecipesForFirm,
  dayLengthOf,
  hoursToSeconds,
  isSoleEnterpriseOwner,
  ownEnterprisesOf,
  type ToolContext,
  type ToolInput,
  transitRefusalIfMoving,
  wrapResult,
} from './shared';

type Firm = OpenSocietyState['world']['enterprises'][string];
/** The work a resident means: their public post, or a firm they work at or own. */
type Work =
  | { readonly kind: 'post'; readonly occupation: string }
  | {
      readonly kind: 'firm';
      readonly firm: Firm;
      readonly occupation: string;
      readonly recipeId?: string;
    };
type Found<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly err: AiToolErr };

export function execWorkShift(input: ToolInput<'work_shift'>, call: AiNativeCallFn): AiToolResult {
  return input.args.action === 'start' ? startShift(input, call) : stopCurrentActivity(input, call);
}

function startShift(input: ToolInput<'work_shift'>, call: AiNativeCallFn): AiToolResult {
  const moving =
    awayRefusal(input) ??
    transitRefusalIfMoving(input.state, input.actorId, dayLengthOf(input), '上工');
  if (moving !== undefined) return moving;
  const found = workMeant(input);
  if (!found.ok) return found.err;
  const { work } = found;
  const elsewhere = work.kind === 'post' ? notAtPost(input, work.occupation) : undefined;
  if (elsewhere !== undefined) return elsewhere;
  const begin = (one: ToolInput<'work_shift'>) => {
    const length = shiftLength(one, work);
    if (!length.ok) return length;
    const result = call('world.work', {
      occupationName: work.occupation,
      laborSeconds: length.seconds,
      ...(work.kind === 'firm' ? { enterpriseId: work.firm.enterpriseId } : {}),
      ...(work.kind === 'post' || work.recipeId === undefined ? {} : { recipeId: work.recipeId }),
    });
    return { ...length, result };
  };
  let length = begin(input);
  // Whoever says no hours stays for as long as one piece of the work takes.
  const short = length.ok ? refusedFor(length.result, 'shift-too-short') : undefined;
  if (short !== undefined && input.args.hours === undefined)
    length = begin({ ...input, args: { ...input.args, hours: Math.ceil(short.needMinutes / 60) } });
  if (!length.ok) return length.err;
  const { result } = length;
  const tooShort = refusedFor(result, 'shift-too-short');
  if (tooShort !== undefined && length.seconds < hoursToSeconds(input.args.hours ?? 4))
    return enrichRefusal(result, {
      message: `你的精力只够再干 ${tooShort.shiftMinutes} 分钟，做一批要 ${tooShort.needMinutes} 分钟，没有开工；小时数写多了也一样。`,
      nextHint: '先歇一歇或睡一觉，精力回来了再上工：sleep_or_rest(action="sleep")。',
    });
  if (!result.ok) return work.kind === 'post' ? wrapResult(result) : whyNot(input, result, work);
  return wrapResult(
    result,
    `上工（${work.occupation} · ${inHours(length.seconds)} 小时）${length.note}${work.kind === 'firm' ? toMake(input, work) + waitsFor(input, work) : ''}`,
  );
}

/** What they lack and wait for: the work begins by itself when the lorry is there. */
function waitsFor(
  input: ToolContext,
  { firm, recipeId }: Extract<Work, { readonly kind: 'firm' }>,
): string {
  const { world } = input.state;
  const site = sitesOfFirm(world, firm.enterpriseId).find(
    ({ place }) => place.locationId === world.agents[input.actorId]?.locationId,
  );
  const line =
    site === undefined
      ? resolveFactoryLine({
          projection: world,
          enterprise: firm,
          ...(recipeId === undefined ? {} : { recipeId }),
        })
      : undefined;
  const lacking =
    site !== undefined
      ? goodsMissing(site, firm.inventory)
      : line?.kind === 'recipe'
        ? Object.entries(line.recipe.inputs).flatMap(([good, per]) =>
            (firm.inventory[good] ?? 0) < per ? [good] : [],
          )
        : [];
  const coming = comingText(world, firm.enterpriseId, lacking, dayLengthOf(input));
  return coming === undefined ? '' : `；${coming}，到了自动接着干，不用再上一次工`;
}

/** How much of it the owner keeps, and so how much this shift is asked for. */
function toMake(
  input: ToolContext,
  { firm, recipeId }: Extract<Work, { readonly kind: 'firm' }>,
): string {
  const { world } = input.state;
  const line = resolveFactoryLine({
    projection: world,
    enterprise: firm,
    ...(recipeId === undefined ? {} : { recipeId }),
  });
  if (line?.kind !== 'recipe') return '';
  return Object.keys(line.recipe.outputs)
    .map((good) => {
      const { spokenFor } = firmStockOf(world, firm, good);
      const short = batchesToKept(world, firm, { [good]: 1 });
      return `；${good}店里要常备 ${keptOf(firm, good)}${spokenFor === 0 ? '' : `，外镇订的另要 ${spokenFor}`}，${short === 0 ? '现在够了，先不做' : `还差 ${short}`}；够了就停手，卖掉再接着做，工钱照算`;
    })
    .join('');
}

const inHours = (seconds: number): number => Math.round((seconds / 3_600) * 10) / 10;

/** Whoever is away working is at work there already, or on the way. */
function awayRefusal(input: ToolContext): AiToolErr | undefined {
  const { world } = input.state;
  const away = readOutworkByAgent(world)?.[input.actorId];
  if (away === undefined || away.phase === 'on-leave') return undefined;
  const etaAt = outworkPhaseEtaAt(away);
  const eta = etaAt === undefined ? undefined : endTimeText(etaAt, dayLengthOf(input));
  const current = {
    phase: away.phase,
    destinationId: away.destinationId,
    destinationName: away.destinationName,
    ...(eta === undefined ? {} : { etaText: eta }),
  };
  if (away.phase !== 'working')
    return aiErr(
      'outwork-in-transit',
      `你正在外出务工往返途中（${away.destinationName}），不在镇上，暂不能上工。`,
      `${eta === undefined ? '' : `预计 ${eta} 抵达；`}请用 wait_until 等待抵达。`,
      { current },
    );
  const progress = outworkAccruedProgress(away, world.clock.now);
  const fareShort = outworkFareShort(world, input.actorId)!;
  return aiErr(
    'outwork-already-working',
    `你已经在外地「${away.destinationName}」打工，不用每天上工。已结 ${away.settledDays}/${away.stayDays} 天，累计到手 ${centsToYuan(progress.settledNetCents)} 元；这一期又干了 ${inHours(progress.unsettledElapsedMs / 1_000)} 小时，约合 ${centsToYuan(progress.unsettledNetCents)} 元${eta === undefined ? '' : `；${eta} 期满`}。`,
    `用 wait_until 等着就行，工钱按日自动到账${
      fareShort.toReturn === 0
        ? '；要提前回镇用 leave_town(action="return")，按已干的时间结算'
        : `；想提前回镇还差 ${centsToYuan(fareShort.toReturn)} 元路费`
    }${fareShort.toVisit === 0 ? '；临时回家看看、保留工位用 leave_town(action="home_leave")' : ''}。`,
    { current },
  );
}

/** The public post a resident holds, unless a firm employs them. */
function postOf(input: ToolContext, employers: readonly Firm[]): string | undefined {
  const { agents, publicLabor } = input.state.world;
  const job = agents[input.actorId]?.job;
  return job != null &&
    employers.length === 0 &&
    publicLabor !== undefined &&
    Object.hasOwn(publicLabor.configuration.occupationWages, job)
    ? job
    : undefined;
}

/** Which of their work a resident means; with one, or none named, nobody asks. */
function workMeant(input: ToolInput<'work_shift'>): Found<{ readonly work: Work }> {
  const { firm_id: named, recipe_id: recipe } = input.args;
  const { state, actorId } = input;
  const employers = Object.values(state.world.enterprises)
    .filter(
      (firm) => firm.status === 'active' && firm.employeeAgentIds.some((id) => id === actorId),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  const own = ownEnterprisesOf(state, actorId).map(
    (one) => state.world.enterprises[one.enterpriseId]!,
  );
  const theirs = [...employers, ...own];
  const post = postOf(input, employers);
  const firm = named === undefined ? undefined : firmNamed(input, named, theirs);
  if (firm === undefined && post !== undefined)
    return { ok: true, work: { kind: 'post', occupation: post } };
  const chosen = firm ?? (named === undefined ? theirs[0] : undefined);
  if (chosen === undefined) return { ok: false, err: noSuchWork(input) };
  const recipeId = recipe === undefined ? undefined : recipeNamed(input, recipe, chosen);
  return {
    ok: true,
    work: {
      kind: 'firm',
      firm: chosen,
      occupation: state.world.agents[actorId]?.job ?? chosen.occupationName,
      ...(recipeId === undefined ? {} : { recipeId }),
    },
  };
}

/** A firm by its ID or name, or by the place one of their own firms is at. */
function firmNamed(input: ToolContext, named: string, theirs: readonly Firm[]): Firm | undefined {
  const firm = resolveEnterprise(input.state, named);
  if (firm.ok) return input.state.world.enterprises[firm.id];
  const place = resolvePlace(input.state, named);
  return place.ok ? theirs.find((one) => one.placeId === place.id) : undefined;
}

/** A recipe of the trade by its ID or by the one good it makes; any other word is the town's to judge. */
function recipeNamed(input: ToolContext, named: string, firm: Firm): string {
  const recipes = availableRecipesForFirm(input.policies, firm.industryTag);
  const making = recipes.filter((one) => Object.hasOwn(one.outputs, named));
  return recipes.every((one) => one.id !== named) && making.length === 1 ? making[0]!.id : named;
}

/** They work nowhere, or not where they said: an agreed piece of work is not a shift either. */
function noSuchWork(input: ToolInput<'work_shift'>): AiToolErr {
  const { firm_id: named, recipe_id: recipe } = input.args;
  const agreed = Object.values(input.state.agreements?.obligations ?? {}).find(
    (one) =>
      one.status === 'open' &&
      one.content.kind === 'deed' &&
      [named, recipe].some((ref) => ref === one.id || ref === one.source.id) &&
      (one.debtorId === input.actorId || one.creditorId === input.actorId),
  );
  if (agreed !== undefined)
    return aiErr(
      'agreement-deed-not-formal-employment',
      `「${agreed.id}」是约定好的一件事，不是上班，不用 work_shift。`,
      agreed.debtorId === input.actorId
        ? `到现场做完，跟对方（${agreed.creditorId}）说一声，对方用 respond_agreement(ref_id="${agreed.id}", answer="confirm") 确认，约好的钱就付给你。`
        : `对方（${agreed.debtorId}）做完了，你就 respond_agreement(ref_id="${agreed.id}", answer="confirm") 确认。`,
    );
  if (named !== undefined) {
    const firm = resolveEnterprise(input.state, named);
    if (!firm.ok) return firm.err;
  }
  return aiErr(
    'missing-occupation',
    '你现在没有工作，没有班可上。',
    '在招的岗位见 query_table(topic="jobs")，应聘用 job_employment(action="apply", …)。',
  );
}

/** A public post is served at its building. */
function notAtPost(input: ToolContext, post: string): AiToolErr | undefined {
  const { agents, publicLabor } = input.state.world;
  const { occupationPlaces, locationIds } = publicLabor!.configuration;
  const places = occupationPlaces?.[post] ?? locationIds;
  const here = agents[input.actorId]?.locationId ?? undefined;
  if (places.length === 0 || (here !== undefined && places.includes(here))) return undefined;
  return aiErr(
    'not-at-public-workplace',
    `你的公岗「${post}」要在单位上：${places.map((id) => `${placeNameOf(input.state, id)}（${id}）`).join('、')}（你当前在 ${placeNameOf(input.state, here)}）。`,
    `请先调用 go_to(destination="${places[0]!}")，到了再 work_shift(action="start")。`,
  );
}

const SHORTEST_SHIFT_SECONDS = 1_800;

/** As long as asked, or as long as their strength and their age still allow today. */
function shiftLength(
  input: ToolInput<'work_shift'>,
  work: Work,
): Found<{ readonly seconds: number; readonly note: string }> {
  const { state, actorId, policies } = input;
  const childWork = state.childhood?.work;
  const minorsRest =
    childWork === undefined ||
    (ageDaysOf(state, actorId) ?? Infinity) >= childWork.lightWorkUntilAgeDays
      ? Infinity
      : childWork.lightWorkMaxHoursPerDay * 3_600 - workedTodaySeconds(state, actorId);
  const asked = hoursToSeconds(input.args.hours ?? 4);
  // A minor who names no hours works what the day still allows them.
  const wanted =
    input.args.hours === undefined && minorsRest >= SHORTEST_SHIFT_SECONDS
      ? Math.min(asked, Math.floor(minorsRest))
      : asked;
  if (work.kind === 'post' || state.world.residentLabor === undefined)
    return { ok: true, seconds: wanted, note: '' };
  const most = maxAvailableLaborSeconds({
    projection: state.world,
    actorId,
    maxSeconds: wanted,
    minSeconds: Math.min(wanted, SHORTEST_SHIFT_SECONDS),
    policies,
  });
  if (most <= 0) return { ok: false, err: wornOut(input) };
  return {
    ok: true,
    seconds: most,
    note: most < wanted ? `（原想干 ${inHours(wanted)} 小时，精力只够这么多）` : '',
  };
}

function wornOut(input: ToolContext): AiToolErr {
  const { energy = 0, health = 0 } = input.state.world.agents[input.actorId]?.physiology ?? {};
  return aiErr(
    'labor-effort-spent',
    `你太累了，干不了活（精力 ${Math.round(energy)}，健康 ${Math.round(health)}）。`,
    '先 sleep_or_rest(action="sleep") 歇一歇，健康低就吃饭、看医生，缓过来再上工。',
  );
}

/** Why a firm's shift did not begin, with what to do about it. */
function whyNot(
  input: ToolContext,
  result: TownResult,
  { firm }: Extract<Work, { readonly kind: 'firm' }>,
): AiToolResult {
  if (refusedFor(result, 'labor-effort-spent') !== undefined) return wornOut(input);
  if (
    refusedFor(result, 'owner-work-makes-a-recipe') !== undefined ||
    refusedFor(result, 'unknown-recipe') !== undefined
  )
    return whichRecipe(input, result, firm);
  const lacking = refusedFor(result, 'firm-lacks-inputs');
  if (lacking !== undefined) return lacksInputs(input, result, firm, lacking.commodities);
  if (refusedFor(result, 'workplace-required') !== undefined) return notAtFirm(input, result, firm);
  const taken = refusedFor(result, 'work-place-taken');
  if (taken !== undefined) return whoIsAtIt(input, result, taken);
  return wrapResult(result);
}

/** Who has the tool or the places, by name, and until when. */
function whoIsAtIt(
  input: ToolContext,
  result: TownResult,
  { tool, by, until }: { tool: string | null; by: readonly string[]; until: number },
): AiToolResult {
  const who = by
    .map((id) => `${residentNameOf(input.state, id, input.manifest)}（${id}）`)
    .join('、');
  const free = endTimeText(until, result.dayMs);
  return enrichRefusal(result, {
    message:
      tool === null
        ? `店里的工位都占着，在干活的是${who}，最早 ${free} 空出来；没有开工。`
        : `「${tool}」正被${who}用着，到 ${free} 才空出来；没有开工。`,
  });
}

function whichRecipe(input: ToolContext, result: TownResult, firm: Firm): AiToolResult {
  const recipes = availableRecipesForFirm(input.policies, firm.industryTag);
  if (recipes.length > 0)
    return enrichRefusal(result, {
      nextHint: '从下方选一个配方 ID 作为 recipe_id 再上工。',
      candidates: recipes.map((one) => ({
        id: one.id,
        name: Object.keys(one.outputs).join('/'),
        kind: 'recipe',
        detail: `耗料 ${Object.entries(one.inputs)
          .map(([good, units]) => `${good}×${units}`)
          .join('、')}`,
      })),
    });
  const at = firm.placeId ?? unplacedStartupFallbackPlace(input.state.world, firm.enterpriseId);
  const there =
    at === undefined || input.state.world.agents[input.actorId]?.locationId === at
      ? ''
      : `先 go_to(destination="${at}")，到了再 `;
  return enrichRefusal(
    result,
    ownsFirmWithoutPayroll(firm, input.actorId)
      ? {
          message: `「${firm.name}」不生产东西，老板不用上工。`,
          nextHint: '货架、定价和到店服务用 set_shop_policy 管。',
        }
      : { nextHint: `这里不用填 recipe_id：${there}work_shift(action="start")。` },
  );
}

function lacksInputs(
  input: ToolContext,
  result: TownResult,
  firm: Firm,
  lacking: readonly string[],
): AiToolResult {
  const pocket = input.state.world.agents[input.actorId]?.inventory ?? {};
  const own = isSoleEnterpriseOwner(firm, input.actorId)
    ? lacking.find((good) => (pocket[good] ?? 0) > 0)
    : undefined;
  const coming = comingText(input.state.world, firm.enterpriseId, lacking, result.dayMs);
  return enrichRefusal(result, {
    nextHint:
      own === undefined
        ? coming !== undefined
          ? `${coming}，到了再来，班要够长。`
          : howToGetInput(input, firm.enterpriseId, lacking[0])
        : `缺的${own}你身上就有：transfer_pay(to_account="enterprise:${firm.enterpriseId}", commodity="${own}", quantity=${pocket[own]!}) 放进店仓再开工。`,
  });
}

function notAtFirm(input: ToolContext, result: TownResult, firm: Firm): AiToolResult {
  const { world } = input.state;
  const placeId = firm.placeId ?? unplacedStartupFallbackPlace(world, firm.enterpriseId);
  if (placeId === undefined) return wrapResult(result);
  const here = placeNameOf(input.state, world.agents[input.actorId]?.locationId ?? undefined);
  const noShop = firm.placeId === undefined;
  return enrichRefusal(result, {
    message: `「${firm.name}」的活要到 ${placeNameOf(input.state, placeId)}（${placeId}）去做${noShop ? '（还没有铺面，在店主家里做）' : ''}；你在 ${here}。`,
    nextHint: `先 go_to(destination="${placeId}")，到了再 work_shift(action="start")。${
      noShop && firm.ownerAgentId === input.actorId
        ? `想要铺面：空铺和租金见 query_table(topic="property")，用 manage_enterprise(action="move", firm_id="${firm.enterpriseId}", place_id="<地点ID>") 搬过去。`
        : ''
    }`,
  });
}

/** How a firm gets the input it lacks, by whoever wants to work there. */
function howToGetInput(
  input: ToolContext,
  enterpriseId: string | undefined,
  commodity: string | undefined,
): string {
  const firm = enterpriseId === undefined ? undefined : input.state.world.enterprises[enterpriseId];
  if (firm === undefined || commodity === undefined) return '先补齐原料再开工。';
  if (!enterpriseMayOperate(firm, input.actorId, 'trade'))
    return `进货归老板 ${residentNameOf(input.state, firm.ownerAgentId, input.manifest)}（${firm.ownerAgentId}）管：跟老板说一声缺${commodity}，补上了再来上工。`;
  const need = availableRecipesForFirm(input.policies, firm.industryTag).reduce(
    // Some batches' worth of the hungriest recipe, not one that is gone at once nor a month's stock.
    (most, recipe) =>
      Math.max(
        most,
        (recipe.inputs[commodity] ?? 0) *
          Math.min(10, Math.max(1, Math.floor((8 * 3_600_000) / recipe.workMs))),
      ),
    1,
  );
  return `给店里进${commodity}：${restockHint(input, firm, commodity, Math.ceil(need))}。在班的人等料时会先取用，开工前看店仓还够不够。`;
}

function stopCurrentActivity(input: ToolInput<'work_shift'>, call: AiNativeCallFn): AiToolResult {
  // Bodily autonomy: `work_shift(action="stop")` must always be able to stop the resident's own
  // active labor, sleep/rest, or study session even when it was not started by the latest
  // `BodyIntent` (e.g. factory ran out of inputs or body-layer sleep kicked in).
  const privLaborId = input.state.world.residentLabor?.process.activeByActor[input.actorId];
  const privLabor =
    privLaborId === undefined
      ? undefined
      : input.state.world.residentLabor?.process.sessions[privLaborId];
  const pubLaborId = input.state.world.publicLabor?.process.activeByActor[input.actorId];
  const pubLabor =
    pubLaborId === undefined
      ? undefined
      : input.state.world.publicLabor?.process.sessions[pubLaborId];
  const activeLabor = privLabor ?? pubLabor;
  if (activeLabor !== undefined) {
    return wrapResult(
      call('world.stop_work', {
        id: activeLabor.id,
        expectedRevision: activeLabor.revision,
      }),
      '已提前收工并解除劳作锁定（已干时长按规则结算）',
    );
  }
  if (makingOf(input.state.world, input.actorId) !== undefined) return stopMaking(call);
  const restId = input.state.world.residentRest?.activeByActor[input.actorId];
  const activeRest =
    restId === undefined ? undefined : input.state.world.residentRest?.sessions[restId];
  if (activeRest !== undefined) {
    return wrapResult(
      call('world.stop_rest', {
        id: activeRest.id,
        expectedRevision: activeRest.revision,
      }),
      '已立即结束睡眠/休息并清醒（已睡时长按规则结算精力）',
    );
  }
  const studyId = input.state.world.residentStudy?.process.activeByActor[input.actorId];
  const activeStudy =
    studyId === undefined ? undefined : input.state.world.residentStudy?.process.sessions[studyId];
  if (activeStudy !== undefined) {
    return wrapResult(
      call('world.stop_study', {
        id: activeStudy.id,
        expectedRevision: activeStudy.revision,
      }),
      '已提前结束学习并解除锁定',
    );
  }
  if (input.state.body !== undefined) {
    const stopRes = call('body.stop', {});
    if (refusedFor(stopRes, 'no-active-intent') !== undefined) {
      return aiOk({ stopped: 'idle' }, ['当前没有进行中的劳作、睡眠或出行活动。']);
    }
    const stopped = (stopRes.data as { readonly stopped?: string } | undefined)?.stopped ?? '';
    return wrapResult(stopRes, STOPPED_WORDS[stopped] ?? '已经停下手头的事');
  }
  return aiOk({ stopped: 'idle' }, ['当前没有进行中的劳作或睡眠活动。']);
}

/** What `body.stop` found going on; a journey under way can only end where it was going. */
const STOPPED_WORDS: Readonly<Record<string, string>> = {
  idle: '手头没有正在进行的事，后面排好的也取消了',
  'other-activity': '手头这件事不是照原来的安排开始的，没有停下来',
  walking: '路上停不下来，到了那里就停，后面排好的取消了',
  riding: '车上停不下来，到站就停，后面排好的取消了',
  'waiting-transit': '后面排好的取消了；车票要是退不了，坐到站再停',
};
