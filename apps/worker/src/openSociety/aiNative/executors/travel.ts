/**
 * Executors of going somewhere: `go_to` in town, `leave_town` out of it.
 */
import { endTimeText } from '../../units/humanUnits';
import {
  civTownText,
  outworkAccruedProgress,
  outworkPhaseEtaAt,
  readOutworkByAgent,
} from '@aivilization/world';
import { propertyName } from '../../housing/homeNames';
import { onTheWay } from '../../nearby/nearbyIndex';
import {
  aiErr,
  aiOk,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  formatTownTime,
  placeNameOf,
  refusedFor,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
} from '../selfHeal';
import { journeyMinutes } from './habits';
import {
  type AiNativeCallFn,
  buildBodyTravelRule,
  dayLengthOf,
  featureCall,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';

export function execGoTo(input: ToolInput<'go_to'>, call: AiNativeCallFn): AiToolResult {
  const toRaw = input.args.destination;
  let targetPlaceId: string | undefined;
  const placeMatch = resolvePlace(input.state, toRaw);
  if (placeMatch.ok) {
    targetPlaceId = placeMatch.id;
  } else if (placeMatch.err.error === 'ambiguous-place') {
    return placeMatch.err;
  } else {
    const entMatch = resolveEnterprise(input.state, toRaw);
    if (entMatch.ok) {
      targetPlaceId = input.state.world.enterprises[entMatch.id]?.placeId ?? undefined;
    } else if (entMatch.err.error === 'ambiguous-enterprise') {
      return entMatch.err;
    }
    if (targetPlaceId === undefined) {
      const personMatch = resolveResident(input.state, toRaw, {
        excludeGone: true,
        manifest: input.manifest,
      });
      if (personMatch.ok) {
        // Whoever is on the way is met where they are going, not at the place they left.
        targetPlaceId =
          onTheWay(input.state, personMatch.id)?.to ??
          input.state.world.agents[personMatch.id]?.locationId ??
          undefined;
        if (targetPlaceId === undefined) {
          return aiErr(
            'person-location-unknown',
            `居民「${personMatch.name}」当前位置未知。`,
            '调用 query_table(topic="people") 确认对方所在位置。',
          );
        }
      } else if (personMatch.err.error === 'ambiguous-resident') {
        return personMatch.err;
      } else {
        return aiErr(
          'destination-not-found',
          `找不到名为「${toRaw}」的地点、企业或居民。`,
          '调用 query_table(topic="places") 或 query_table(topic="people") 查看有效 ID。',
        );
      }
    }
  }

  const targetName = placeNameOf(input.state, targetPlaceId);
  const actorLoc = input.state.world.agents[input.actorId]?.locationId;
  const inTransit = input.state.world.transitByAgent?.[input.actorId] !== undefined;
  if (actorLoc === targetPlaceId && !inTransit) {
    return aiOk({ alreadyHere: true, placeId: targetPlaceId, placeName: targetName }, [
      `你已经在 ${targetName} 了，无需再走。`,
    ]);
  }

  const how = input.args.mode ?? 'auto';
  const maxFareYuan = input.args.max_fare_yuan;
  // Put a freshly purchased electric bike from inventory into durable use on first ride so its
  // lifetime and household charging meter track it cleanly (even before that, `hasOwnedEbike`
  // recognizes inventory ownership so riding never fails).
  const ebikeTerms = input.state.ebikes;
  if (ebikeTerms !== undefined && (how === 'ebike' || how === 'auto')) {
    const meAgent = input.state.world.agents[input.actorId];
    const hasActiveLot =
      meAgent?.durableGoods?.some(
        (lot) =>
          lot.commodityName === ebikeTerms.commodity &&
          lot.quantity > 0 &&
          lot.expiresAt > input.state.world.clock.now,
      ) === true;
    if (!hasActiveLot && (meAgent?.inventory[ebikeTerms.commodity] ?? 0) >= 1) {
      call('world.consume', { commodityName: ebikeTerms.commodity, quantity: 1 });
    }
  }
  if (input.state.body !== undefined) {
    // Read before the plan commits: the town's state moves on in place.
    const departsAt = input.state.world.clock.now;
    const busyUntil = input.state.world.activityTimeByAgent[input.actorId]?.availableAt;
    const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
    const maxLifeMs = input.manifest.policy.body?.maxIntentLifetimeMs ?? dayMs;
    const leg: Record<string, unknown> = {
      kind: 'go',
      to: targetPlaceId,
      travel: buildBodyTravelRule(input.state, input.actorId, how, maxFareYuan),
    };
    const res = call('body.plan', {
      note: `前往 ${targetName}`,
      validUntil: input.state.world.clock.now + Math.min(dayMs, maxLifeMs),
      legs: [leg],
      replace: true,
    });
    if (res.ok) {
      const place = `${targetName}（${targetPlaceId}）`;
      if (busyUntil !== undefined && busyUntil > departsAt)
        return wrapResult(
          res,
          `手头的事 ${endTimeText(busyUntil, dayMs)} 结束后就出发去 ${place}，到了会叫醒你。现在用 wait_until 收尾`,
        );
      const minutes = journeyMinutes(input, targetPlaceId, how);
      return wrapResult(
        res,
        // The body sets off when this wake ends; until then they are still standing here.
        `去 ${place}：你一收尾就动身${minutes === undefined ? '' : `，路上约 ${minutes} 分钟，现在走约 ${endTimeText(departsAt + minutes * 60_000, dayMs)} 到`}。到了才能在那里办事，到了会叫醒你；现在用 wait_until 收尾`,
      );
    }
    return wrapResult(res, `出发前往 ${targetName}（${how}）`);
  }
  if (how === 'ebike' || how === 'transit')
    return aiErr(
      'travel-mode-unavailable',
      '本镇出门只能走路。',
      `去掉 mode 再试：go_to(destination="${targetPlaceId}")。`,
    );
  const res = call('world.move', { targetLocationId: targetPlaceId });
  return wrapResult(res, `前往 ${targetName}`);
}

export function execLeaveTown(input: ToolInput<'leave_town'>, call: AiNativeCallFn): AiToolResult {
  switch (input.args.action) {
    case 'work_away':
      return outworkDepart(input, call);
    case 'home_leave':
      return outworkLeave(input, call);
    case 'return':
      return outworkReturn(input, call);
    case 'migrate':
      return migrate(input, call);
    case 'leave_for_good':
      return leaveForGood(input, call);
  }
}

function migrate(input: ToolInput<'leave_town'>, call: AiNativeCallFn): AiToolResult {
  const {
    amount_yuan: cash,
    move_kind: kind,
    to_town_id: toTown,
    with_children: withChildren,
  } = input.args;
  const cashCents = cash === undefined ? 0 : yuanToCents(cash)!;
  if (kind === 'return')
    return wrapResult(featureCall(call, 'migrate.return', { cashCents }), '启程回原来的镇');
  if (toTown === undefined)
    return aiErr(
      'missing-argument',
      '没有说要去哪个镇。',
      '补上 to_town_id；有车去的镇见 query_table(topic="places")。',
    );
  // Where nobody can move away, that is the answer, not how to ask for it.
  const canMove = input.manifest.townDefinition?.civ?.migration?.migration !== undefined;
  if (canMove && kind === 'settle' && cash !== undefined)
    return aiErr(
      'settling-takes-everything',
      '迁走是把手里的钱和东西全部带走，不用填 amount_yuan。',
      `leave_town(action="migrate", move_kind="settle", to_town_id="${toTown}")；只带一部分钱出去一阵，用 move_kind="sojourn"。`,
    );
  const left = featureCall(call, 'migrate.depart', {
    toTown,
    mode: kind,
    cashCents,
    ...(withChildren === undefined ? {} : { withChildren }),
  });
  const {
    cashCents: carried = 0,
    arrivesAt,
    children = [],
  } = (left.data ?? {}) as {
    readonly cashCents?: number;
    readonly arrivesAt?: number;
    readonly children?: readonly string[];
  };
  return wrapResult(
    left,
    `${kind === 'settle' ? '迁往' : '去暂住'}${civTownText(input.state.world, toTown)}，随身带 ${centsToYuan(carried)} 元${
      kind === 'settle'
        ? `和手里的东西${children.length === 0 ? '' : `，带着 ${children.join('、')}`}；本镇的工作结束了，没到期的欠账照旧，到期自动从你手里汇过来`
        : ''
    }${arrivesAt === undefined ? '' : `，${formatTownTime(arrivesAt, dayLengthOfState(input.state))} 到`}`,
  );
}

function leaveForGood(input: ToolContext, call: AiNativeCallFn): AiToolResult {
  const left = featureCall(call, 'town.leave', {});
  const owns = refusedFor(left, 'leave-town:owns-property');
  if (owns !== undefined) {
    const name = propertyName(input.state.world, input.manifest.townDefinition, owns.propertyId);
    return enrichRefusal(left, { message: `你名下还有 ${name}，卖掉以后才能离开本镇。` });
  }
  const { takenCents = 0 } = (left.data ?? {}) as { readonly takenCents?: number };
  return wrapResult(
    left,
    `离开了这个镇，不再是这里的居民，带走现金 ${centsToYuan(takenCents)} 元和随身的东西`,
  );
}

function outworkDepart(input: ToolInput<'leave_town'>, call: AiNativeCallFn): AiToolResult {
  const { destination_id: destinationId, days = 30 } = input.args;
  const terms = input.manifest.townDefinition?.gen2?.outwork;
  const place = terms?.destinations.find((one) => one.id === destinationId);
  return wrapResult(
    call('world.outwork', { action: 'depart', destinationId, days }),
    `动身去「${place?.name ?? destinationId}」务工 ${days} 天；工钱每天自动到账，用 wait_until 等就行`,
  );
}

function outworkLeave(input: ToolInput<'leave_town'>, call: AiNativeCallFn): AiToolResult {
  const dayMs = dayLengthOf(input);
  const rec = readOutworkByAgent(input.state.world)?.[input.actorId];
  if (rec === undefined) {
    return aiErr(
      'not-on-outwork',
      '你当前不在外出务工中，无需申请探亲。',
      '如需外出打工，先调用 query_table(topic="jobs") 查看外地岗位再调用 leave_town(action="work_away", destination_id="<目的地ID>")。',
    );
  }
  if (rec.phase !== 'working') {
    const etaAt = outworkPhaseEtaAt(rec);
    const etaText = etaAt === undefined ? undefined : endTimeText(etaAt, dayMs);
    return aiErr(
      rec.phase === 'departing' || rec.phase === 'returning-to-work'
        ? 'outwork-in-transit-outbound'
        : rec.phase === 'on-leave'
          ? 'outwork-already-on-leave'
          : 'outwork-already-returning',
      rec.phase === 'departing'
        ? `你正在去外地「${rec.destinationName}」的路上，尚未到达，暂不能申请探亲。`
        : rec.phase === 'on-leave'
          ? `你已经在镇上临时探亲了（外地「${rec.destinationName}」工位保留）。`
          : rec.phase === 'returning-to-work'
            ? `你正在回外地「${rec.destinationName}」继续打工的路上，尚未到岗。`
            : `你已经在回镇的路上了（外地「${rec.destinationName}」）。`,
      rec.phase === 'on-leave'
        ? '可调用 leave_town(action="return") 回去继续打工；到期不回去，这份外地工作就结束。'
        : `${etaText === undefined ? '' : `预计 ${etaText} 抵达；`}请用 wait_until 等待抵达。`,
      {
        current: {
          phase: rec.phase,
          destinationId: rec.destinationId,
          destinationName: rec.destinationName,
          ...(etaAt === undefined ? {} : { etaAt }),
          ...(etaText === undefined ? {} : { etaText }),
        },
      },
    );
  }
  return wrapResult(call('world.outwork', { action: 'leave' }));
}

function outworkReturn(input: ToolInput<'leave_town'>, call: AiNativeCallFn): AiToolResult {
  const dayMs = dayLengthOf(input);
  const rec = readOutworkByAgent(input.state.world)?.[input.actorId];
  if (rec === undefined) {
    return aiErr(
      'not-on-outwork',
      '你当前不在外出务工中，已在镇上。',
      '可以直接在镇内活动，地点见 query_table(topic="places")。',
    );
  }
  if (rec.phase === 'on-leave') {
    return wrapResult(call('world.outwork', { action: 'return-to-work' }));
  }
  if (rec.phase !== 'working') {
    const etaAt = outworkPhaseEtaAt(rec);
    const etaText = etaAt === undefined ? undefined : endTimeText(etaAt, dayMs);
    return aiErr(
      rec.phase === 'departing' || rec.phase === 'returning-to-work'
        ? 'outwork-in-transit-outbound'
        : 'outwork-already-returning',
      rec.phase === 'departing'
        ? `你正在去外地「${rec.destinationName}」的路上，尚未到达，暂不能提前回镇。`
        : rec.phase === 'returning-to-work'
          ? `你正在回外地「${rec.destinationName}」继续打工的路上，尚未到岗，暂不能提前回镇。`
          : rec.phase === 'homeward'
            ? `你已经在从外地「${rec.destinationName}」坐车回镇探亲的路上了，不用再申请返程。`
            : `你已经在从外地「${rec.destinationName}」坐车回镇的路上了，不用再申请返程。`,
      rec.phase === 'departing' || rec.phase === 'returning-to-work'
        ? `${etaText === undefined ? '' : `预计 ${etaText} 到，`}到了才能提前回镇。现在用 wait_until 收尾。`
        : `${etaText === undefined ? '' : `预计 ${etaText} 回到镇口；`}请用 wait_until 等待抵达。`,
      {
        current: {
          phase: rec.phase,
          destinationId: rec.destinationId,
          destinationName: rec.destinationName,
          ...(etaAt === undefined ? {} : { etaAt }),
          ...(etaText === undefined ? {} : { etaText }),
        },
      },
    );
  }
  const progress = outworkAccruedProgress(rec, input.state.world.clock.now);
  const res = call('world.outwork', { action: 'return' });
  const effectText =
    res.ok && progress.unsettledNetCents > 0
      ? `已办理从「${rec.destinationName}」提前返乡，按实干时间结算未满期净工钱 ${centsToYuan(progress.unsettledNetCents)} 元（扣除返程车费 ${centsToYuan(rec.oneWayFareCents)} 元后正在乘车回镇）`
      : undefined;
  return wrapResult(res, effectText);
}
