/**
 * Executors of what a resident leaves to run by itself: `manage_habit` and `wait_until`.
 */
import { endTimeText } from '../../units/humanUnits';
import { outworkPhaseEtaAt, readOutworkByAgent } from '@aivilization/world';
import type { Way } from '@aivilization/world';
import { bodyPlanningLocation, wayBy } from '../../body/bodyRoute';
import type { TravelRule } from '../../body/bodyTypes';
import { labelOfGood } from '../../industry/goodNames';
import { habitsOf, habitText, KIND_WORDS } from '../../routines/habitWords';
import type { ResidentRoutine } from '../../routines/routineTypes';
import { legalCapacityOf, lightWorkHours } from '../../lifeCourse/legalCapacity';
import { residentMoneyArguments } from '../../units/residentMoney';
import {
  aiErr,
  aiOk,
  type AiToolResult,
  centsToYuan,
  formatTownTime,
  resolveEnterprise,
  placeNameOf,
  resolvePlace,
} from '../selfHeal';
import { travelMinutesFrom } from '../travelFacts';
import {
  type AiNativeCallFn,
  travelRule,
  dayLengthOf,
  firstEdibleInInventory,
  normalizeClockText,
  notUsedHere,
  ownEnterprisesOf,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';

/** When a shift that begins then is over, where they do not say: eight hours, less for a minor. */
function endOfShift({ state, actorId }: ToolContext, from: string): string {
  const most = legalCapacityOf(state, actorId) === 'full' ? 8 : lightWorkHours(state);
  const [hour = 8, minute = 0] = from.split(':').map(Number);
  const end = Math.min(24 * 60 - 1, (hour + most) * 60 + minute);
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
}

/**
 * The habits of a kind somebody may mean: of what they keep buying, the one of that good; of where
 * they go to work, the one of that workplace.
 */
function habitsMeant(input: ToolInput<'manage_habit'>, placeId: string | undefined) {
  const { state, actorId, args } = input;
  const { kind, item } = args;
  return habitsOf(state, actorId).filter(({ spec }) => {
    if (spec.kind !== kind) return false;
    if (spec.kind === 'commute-work') return placeId === undefined || spec.placeId === placeId;
    return (
      spec.kind !== 'buy' ||
      item === undefined ||
      [spec.commodity, spec.offerId, labelOfGood(state.world, spec.commodity)].includes(item)
    );
  });
}

/** The workplace they name: a place, or a firm by where it is. */
function workplaceNamed(input: ToolInput<'manage_habit'>) {
  const { place_id: named } = input.args;
  if (named === undefined) return { ok: true } as const;
  const found = resolveEnterprise(input.state, named);
  const place = resolvePlace(input.state, named);
  const firm = found.ok ? input.state.world.enterprises[found.id] : undefined;
  const placeId = place.ok ? place.id : firm?.placeId;
  if (placeId === undefined && !place.ok) return place;
  return { ok: true, firm, placeId } as const;
}

/** What was done, and every habit they have after it. */
const habitDone = (
  input: ToolInput<'manage_habit'>,
  result: ReturnType<AiNativeCallFn>,
  did: string,
): AiToolResult =>
  result.ok
    ? aiOk(null, [`${did}。${habitsText(input, habitsOf(input.current(), input.actorId))}`])
    : wrapResult(result);
const habitsText = ({ state }: ToolContext, habits: readonly ResidentRoutine[]): string =>
  habits.length === 0
    ? '你现在没有习惯'
    : `你现在的习惯：${habits.map((one) => habitText(state, one, (id) => placeNameOf(state, id))).join('；')}`;

/** What a habit of each kind goes by; to stop one or take it up again, which one it is. */
const USES = {
  sleep: { set: ['at_time', 'until_time'], which: [] },
  eat: { set: ['item', 'below_threshold', 'max_price_yuan'], which: [] },
  'commute-work': { set: ['place_id', 'at_time', 'until_time'], which: ['place_id'] },
  buy: { set: ['item', 'below_threshold', 'max_price_yuan'], which: ['item'] },
} as const;
const TERMS = [
  'item',
  'place_id',
  'at_time',
  'until_time',
  'below_threshold',
  'max_price_yuan',
] as const;

export function execManageHabit(
  input: ToolInput<'manage_habit'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, kind, item } = input.args;
  const { below_threshold: below, max_price_yuan: maxPriceYuan } = input.args;
  const uses: readonly string[] = USES[kind][action === 'set' ? 'set' : 'which'];
  const unused = notUsedHere(
    input.args,
    TERMS.filter((key) => !uses.includes(key)),
    `「${KIND_WORDS[kind]}」的习惯${action === 'set' ? '' : `只有一个，${action} 它`}`,
  );
  if (unused !== undefined) return unused;
  for (const key of ['at_time', 'until_time'] as const) {
    const given = input.args[key];
    if (given !== undefined && normalizeClockText(given) === undefined)
      return aiErr(
        'invalid-argument',
        `参数 ${key}「${given}」不是 HH:MM 时间。`,
        `例如 ${key}="${key === 'at_time' ? '22:30' : '06:30'}"。`,
      );
  }
  const at = normalizeClockText(input.args.at_time);
  const until = normalizeClockText(input.args.until_time);
  const workplace = workplaceNamed(input);
  if (!workplace.ok) return workplace.err;
  const meant = habitsMeant(input, workplace.placeId);
  if (action === 'set') {
    // Without the good, the only thing they keep buying; a good they keep none of is a new habit.
    let existing = item === undefined && meant.length > 1 ? undefined : meant[0];
    const revision = (of = existing) =>
      of === undefined ? {} : { id: of.id, expectedRevision: of.revision };
    let payload: Record<string, unknown>;

    switch (kind) {
      case 'sleep': {
        const triggerAt =
          at ??
          (existing?.spec.kind === 'sleep' && 'at' in existing.spec.trigger
            ? existing.spec.trigger.at
            : '23:00');
        const wakeAt = until ?? (existing?.spec.kind === 'sleep' ? existing.spec.until : '07:00');
        payload = {
          kind: 'sleep',
          ...revision(),
          triggerAt,
          until: wakeAt,
          travelMode: 'auto',
        };
        break;
      }
      case 'eat': {
        const food =
          item ??
          (existing?.spec.kind === 'eat' ? existing.spec.foods[0]?.commodity : undefined) ??
          firstEdibleInInventory(input) ??
          '大米';
        payload = {
          kind: 'eat',
          ...revision(),
          whenSatietyBelow:
            below ?? (existing?.spec.kind === 'eat' ? existing.spec.whenSatietyBelow : 40),
          foods: [food],
          quantityPerMeal: 1,
          ...(maxPriceYuan === undefined ? {} : { maxUnitPrice: maxPriceYuan }),
        };
        break;
      }
      case 'commute-work': {
        const agent = input.state.world.agents[input.actorId];
        const firm = workplace.firm ?? ownEnterprisesOf(input.state, input.actorId)[0];
        const kept = habitsOf(input.state, input.actorId).flatMap((one) =>
          one.spec.kind === 'commute-work' ? [{ ...one, spec: one.spec }] : [],
        );
        const placeId =
          workplace.placeId ??
          (kept.length === 1 ? kept[0]!.spec.placeId : (firm?.placeId ?? agent?.locationId)) ??
          undefined;
        const occupationName = agent?.job ?? firm?.occupationName;
        if (placeId === undefined || occupationName === undefined) {
          return aiErr(
            'habit-missing-workplace',
            '你现在没有工作，定不了按时上班的习惯。',
            '有了工作再设；在招的岗位见 query_table(topic="jobs")。',
          );
        }
        const leaveAt = at ?? '08:00';
        const workUntil = until ?? endOfShift(input, leaveAt);
        // One for each workplace; the hours of another they would give up to go there are that one moved.
        existing =
          kept.find(({ spec }) => spec.placeId === placeId) ??
          kept.find(
            ({ status, spec }) =>
              status !== 'draft' && spec.leaveAt < workUntil && leaveAt < spec.workUntil,
          );
        payload = {
          kind: 'commute-work',
          ...revision(),
          leaveAt,
          workUntil,
          occupationName,
          placeId,
          ...(firm === undefined || (firm.placeId ?? placeId) !== placeId
            ? {}
            : { enterpriseId: firm.enterpriseId }),
          travelMode: 'auto',
          returnHome: true,
        };
        break;
      }
      case 'buy': {
        const offers = input.state.world.residentCommerce?.offers ?? {};
        const good = item ?? (existing?.spec.kind === 'buy' ? existing.spec.commodity : undefined);
        const directOffer = good === undefined ? undefined : offers[good];
        const matchedCounter =
          directOffer !== undefined && directOffer.counter === true
            ? directOffer
            : Object.values(offers)
                .filter(
                  (o) =>
                    o.active &&
                    o.counter === true &&
                    o.sellerId !== input.actorId &&
                    (good === undefined || o.commodity === good),
                )
                .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))[0];
        const whenBelow = below ?? (existing?.spec.kind === 'buy' ? existing.spec.whenBelow : 1);
        const upTo = Math.max(whenBelow + 2, 5);
        if (matchedCounter === undefined) {
          return aiErr(
            'habit-buy-needs-a-counter',
            `没有找到「${good ?? '商品'}」的在售柜台，无法建立自动补货习惯。`,
            '先调用 query_table(topic="market") 查看有柜台的商品后再试。',
          );
        }
        payload = {
          kind: 'buy',
          ...revision(),
          offerId: matchedCounter.id,
          commodity: matchedCounter.commodity,
          placeId: matchedCounter.placeId,
          whenBelow,
          upTo,
          maxUnitPrice: maxPriceYuan ?? centsToYuan(matchedCounter.unitPrice),
          orSamePlace: true,
          travelMode: 'auto',
        };
        break;
      }
    }

    // Written terms start a habit of the opening that had not begun.
    const result = call(existing?.status === 'draft' ? 'routines.confirm' : 'habits.set', payload);
    return habitDone(
      input,
      result,
      `${existing === undefined ? '新设了' : '改了'}习惯「${KIND_WORDS[kind]}」`,
    );
  }

  const mine = habitsOf(input.state, input.actorId);
  const [habit, ...others] = meant;
  if (habit === undefined || others.length > 0)
    return aiErr(
      habit === undefined ? 'habit-not-found' : 'which-habit',
      habit === undefined
        ? `你没有这样的习惯。${habitsText(input, mine)}。`
        : `「${KIND_WORDS[kind]}」的习惯不止一个，不知道你说的是哪一个。${habitsText(input, mine)}。`,
      '照上面括号里的写法填。',
    );
  const starts = action === 'resume' && habit.status === 'draft';
  return habitDone(
    input,
    call(starts ? 'routines.confirm' : `routines.${action}`, {
      id: habit.id,
      expectedRevision: habit.revision,
    }),
    `${{ pause: '停了', resume: '接着做', cancel: '取消了' }[action]}习惯「${KIND_WORDS[kind]}」`,
  );
}

/** The way they go by when they say how: how long, for what fare, and what it is on empty streets. */
export function journeyOf(
  input: ToolContext,
  placeId: string,
  how: string,
  maxFareYuan?: number,
):
  | {
      readonly by: Way['by'];
      readonly minutes: number;
      readonly cents: number;
      readonly usual?: number;
    }
  | undefined {
  const { state, actorId } = input;
  const { travel } = residentMoneyArguments('body.plan', {
    travel: travelRule(how, maxFareYuan),
  });
  const from = bodyPlanningLocation(state, actorId);
  if (from === placeId) return undefined;
  const way = wayBy(state, actorId, placeId, travel as TravelRule, from);
  if ('ok' in way) return undefined;
  const minutes = Math.max(1, Math.round(way.seconds / 60));
  const { usualWalkMinutes } =
    way.by === 'walk' ? travelMinutesFrom(input, placeId) : { usualWalkMinutes: undefined };
  return {
    by: way.by,
    minutes,
    cents: way.cents,
    ...(usualWalkMinutes === undefined ? {} : { usual: usualWalkMinutes }),
  };
}
const HOW = { walk: '走路', ebike: '骑电动车', car: '开车', bus: '坐班车' } as const;
/** The same in words. */
export const journeyText = ({
  by,
  minutes,
  cents,
  usual,
}: NonNullable<ReturnType<typeof journeyOf>>): string =>
  `${HOW[by]}约 ${minutes} 分钟${
    usual === undefined ? '' : `（平时 ${usual} 分钟，这会儿街上人多）`
  }${cents === 0 ? '' : `，车费 ${centsToYuan(cents)} 元，动身时付`}`;

/** Ends the wake. The handoff in `summary` is what the resident reads first next time. */
export function execWaitUntil(input: ToolInput<'wait_until'>, call: AiNativeCallFn): AiToolResult {
  const { summary, until_time: untilTime } = input.args;
  const result = call('schedule.wait', { summary, untilTime: untilTime ?? '1 天后' });
  const dayMs = dayLengthOf(input);
  if (!result.ok) return wrapResult(result);
  const { until } = result.data as { readonly until: number };
  return aiOk(null, [`这次到此为止，${wakesWhen(input, until, dayMs)}。交接：${summary}`]);
}

/** When a wait ends: on arrival for someone under way, else at the end of what they are doing. */
function wakesWhen(input: ToolContext, until: number, dayMs: number): string {
  const { world, residents } = input.state;
  const { now } = world.clock;
  const intent = residents[input.actorId]?.body?.intent;
  const leaving = intent?.status === 'active' && intent.legs[intent.leg]?.kind === 'go';
  if (world.transitByAgent?.[input.actorId] !== undefined || leaving) return '到了就叫醒你';
  // Working away goes on by itself (`roundSchedule.ts`): a time they set does not wake them.
  const away = readOutworkByAgent(world)?.[input.actorId];
  if (away?.phase === 'working') {
    const endsAt = outworkPhaseEtaAt(away);
    return `你在外地干活，${endsAt === undefined ? '' : `到 ${endTimeText(endsAt, dayMs)} `}期满才叫醒你，有要紧事会提前叫`;
  }
  if (away?.phase === 'departing' || away?.phase === 'returning-to-work') {
    const arrivesAt = outworkPhaseEtaAt(away);
    if (arrivesAt !== undefined && arrivesAt <= until)
      return `你 ${endTimeText(arrivesAt, dayMs)} 到外地就开始干活，期满才叫醒你，有要紧事会提前叫`;
  }
  const busyUntil = world.activityTimeByAgent[input.actorId]?.availableAt ?? 0;
  if (busyUntil > now) return `手头的事 ${endTimeText(busyUntil, dayMs)} 结束就叫醒你`;
  return `最晚 ${formatTownTime(until, dayMs)} 醒来`;
}
