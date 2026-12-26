/**
 * Executors of what a resident leaves to run by itself: `manage_habit` and `wait_until`.
 */
import { endTimeText } from '../../units/humanUnits';
import { outworkPhaseEtaAt, readOutworkByAgent } from '@aivilization/world';
import type { Way } from '@aivilization/world';
import { bodyPlanningLocation, wayBy } from '../../body/bodyRoute';
import type { TravelRule } from '../../body/bodyTypes';
import { residentMoneyArguments } from '../../units/residentMoney';
import {
  aiErr,
  aiOk,
  type AiToolResult,
  centsToYuan,
  formatTownTime,
  resolveEnterprise,
  resolvePlace,
} from '../selfHeal';
import { travelMinutesFrom } from '../travelFacts';
import {
  type AiNativeCallFn,
  travelRule,
  dayLengthOf,
  firstEdibleInInventory,
  normalizeClockText,
  ownEnterprisesOf,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';

export function execManageHabit(
  input: ToolInput<'manage_habit'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, kind, habit_id: habitId, item, place_id: workplace } = input.args;
  const { below_threshold: below, max_price_yuan: maxPriceYuan } = input.args;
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

  const routines = input.state.residents[input.actorId]?.routines ?? [];
  if (action === 'set') {
    const existing = routines.find(
      (r) =>
        r.status !== 'cancelled' &&
        r.spec.kind === kind &&
        (habitId === undefined || r.id === habitId) &&
        (item === undefined ||
          (r.spec.kind === 'buy' && (r.spec.commodity === item || r.spec.offerId === item)) ||
          (r.spec.kind === 'eat' && r.spec.foods.some((f) => f.commodity === item))),
    );
    const revFields =
      existing === undefined ? {} : { id: existing.id, expectedRevision: existing.revision };
    let payload: Record<string, unknown>;

    switch (kind!) {
      case 'sleep': {
        const triggerAt =
          at ??
          (existing?.spec.kind === 'sleep' && 'at' in existing.spec.trigger
            ? existing.spec.trigger.at
            : '23:00');
        const wakeAt = until ?? (existing?.spec.kind === 'sleep' ? existing.spec.until : '07:00');
        payload = {
          kind: 'sleep',
          ...revFields,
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
          ...revFields,
          whenSatietyBelow: below ?? 40,
          foods: [food],
          quantityPerMeal: 1,
        };
        break;
      }
      case 'commute-work': {
        const ownFirms = ownEnterprisesOf(input.state, input.actorId);
        const agent = input.state.world.agents[input.actorId];
        const targetEnt =
          workplace === undefined
            ? undefined
            : (() => {
                const e = resolveEnterprise(input.state, workplace);
                return e.ok ? input.state.world.enterprises[e.id] : undefined;
              })();
        const targetPlace =
          workplace === undefined
            ? undefined
            : (() => {
                const p = resolvePlace(input.state, workplace);
                return p.ok ? p.id : undefined;
              })();
        const firm = targetEnt ?? ownFirms[0];
        const placeId = targetPlace ?? firm?.placeId ?? agent?.locationId ?? undefined;
        const occupationName = agent?.job ?? firm?.occupationName;
        if (placeId === undefined || occupationName === undefined) {
          return aiErr(
            'habit-missing-workplace',
            '设置通勤上班习惯需要先有在职岗位或指定工作地点。',
            '有了工作再设；在招的岗位见 query_table(topic="jobs")。没有岗位也想按时去哪里，用 place_id 写明。',
          );
        }
        payload = {
          kind: 'commute-work',
          ...revFields,
          leaveAt: at ?? '08:00',
          workUntil: until ?? '16:00',
          occupationName,
          placeId,
          ...(firm === undefined ? {} : { enterpriseId: firm.enterpriseId }),
          travelMode: 'auto',
          returnHome: true,
        };
        break;
      }
      case 'buy': {
        const offers = input.state.world.residentCommerce?.offers ?? {};
        const directOffer = item === undefined ? undefined : offers[item];
        const matchedCounter =
          directOffer !== undefined && directOffer.counter === true
            ? directOffer
            : Object.values(offers)
                .filter(
                  (o) =>
                    o.active &&
                    o.counter === true &&
                    o.sellerId !== input.actorId &&
                    (item === undefined || o.commodity === item),
                )
                .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))[0];
        const whenBelow = below ?? 1;
        const upTo = Math.max(whenBelow + 2, 5);
        if (matchedCounter === undefined) {
          return aiErr(
            'habit-buy-needs-a-counter',
            `没有找到「${item ?? '商品'}」的在售柜台，无法建立自动补货习惯。`,
            '先调用 query_table(topic="market") 查看有柜台的商品后再试。',
          );
        }
        payload = {
          kind: 'buy',
          ...revFields,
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

    // `routines.set` / `habits.set` rejects existing `draft` routines with `routine-not-confirmed`.
    // Route directly through `routines.confirm` with the supplied terms so `manage_habit(action="set")`
    // both updates and activates a founding draft routine in one call.
    if (existing?.status === 'draft') {
      const confirmed = call('routines.confirm', payload);
      return wrapResult(confirmed, `确认并激活习惯 ${kind}`);
    }
    const res = call('habits.set', payload);
    if (res.ok) {
      const saved = (
        res.data as { routine?: { id?: string; revision?: number; status?: string } } | undefined
      )?.routine;
      if (
        saved?.status === 'draft' &&
        typeof saved.id === 'string' &&
        typeof saved.revision === 'number'
      ) {
        const confirmed = call('routines.confirm', {
          id: saved.id,
          expectedRevision: saved.revision,
        });
        if (confirmed.ok) {
          return wrapResult(
            confirmed,
            `${existing === undefined ? '新增' : '更新'}并激活习惯 ${kind}`,
          );
        }
      }
    }
    return wrapResult(res, `${existing === undefined ? '新增' : '更新'}习惯 ${kind}`);
  }

  const existing = routines.find((r) => r.id === habitId);
  if (action === 'confirm' && existing === undefined) {
    return aiErr(
      'habit-not-found',
      `找不到待确认的习惯「${habitId}」。`,
      '请先查看当前习惯列表，确认习惯 ID 后重试。',
    );
  }
  if (action === 'confirm' && existing?.status === 'active') {
    return aiOk({ alreadyActive: true, routine: existing }, [
      `习惯 ${habitId} 已处于激活（active）状态，无需重复确认。`,
    ]);
  }
  const revArgs = existing === undefined ? {} : { expectedRevision: existing.revision };
  const cap = `routines.${action}`;
  const res = call(cap, { id: habitId, ...revArgs });
  return wrapResult(res, `习惯 ${habitId} 已执行 ${action}`);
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
  const { until, passedAt } = result.data as { readonly until: number; readonly passedAt?: number };
  return aiOk(null, [
    `这次到此为止，${wakesWhen(input, until, passedAt, dayMs)}。交接：${summary}`,
  ]);
}

/** When a wait ends: on arrival for someone under way, else at the end of what they are doing. */
function wakesWhen(
  input: ToolContext,
  until: number,
  passedAt: number | undefined,
  dayMs: number,
): string {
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
  return passedAt === undefined
    ? `最晚 ${formatTownTime(until, dayMs)} 醒来`
    : `${formatTownTime(passedAt, dayMs)} 已经过了（现在 ${formatTownTime(now, dayMs)}），马上叫醒你`;
}
