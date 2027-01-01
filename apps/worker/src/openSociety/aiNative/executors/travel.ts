/**
 * Executors of going somewhere: `go_to` in town, `leave_town` out of it.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { boardingFrom, migrationFareCents, timetabledTrip } from '@aivilization/society';
import { endTimeText } from '../../units/humanUnits';
import {
  civRouteTo,
  civTownText,
  isInTown,
  outworkAccruedProgress,
  outworkPhaseEtaAt,
  placeFull,
  readCivMigration,
  readOutworkByAgent,
} from '@aivilization/world';
import { propertyName } from '../../housing/homeNames';
import { bodyPlanningLocation } from '../../body/bodyRoute';
import { wardsLeftAlone, wardsOf } from '../../migration/operations';
import { onTheWay } from '../../nearby/nearbyIndex';
import {
  aiErr,
  aiOk,
  type AiToolErr,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  explained,
  formatTownTime,
  placeNameOf,
  refusedFor,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
} from '../selfHeal';
import { journeyOf, journeyText } from './habits';
import {
  type AiNativeCallFn,
  dayLengthOf,
  featureCall,
  notUsedHere,
  travelRule,
  type ToolContext,
  type ToolInput,
  wrapResult,
} from './shared';

/** Where what they named is: the place itself, or where the firm or the person of that name is. */
function destinationMeant(
  { state, manifest }: ToolInput<'go_to'>,
  named: string,
): { readonly placeId: string; readonly sought: string } | AiToolErr {
  const matches = [
    { kind: 'place', found: resolvePlace(state, named) },
    { kind: 'firm', found: resolveEnterprise(state, named) },
    { kind: 'person', found: resolveResident(state, named, { excludeGone: true, manifest }) },
  ] as const;
  // What is named in full is meant before whatever only has the word in its name.
  const meant =
    matches.find(({ found }) => found.ok && [found.id, found.name].includes(named.trim())) ??
    matches.find(
      ({ found }) =>
        found.ok ||
        found.err.error.startsWith('ambiguous-') ||
        found.err.error === 'person-lives-elsewhere',
    );
  if (meant === undefined)
    return aiErr(
      'destination-not-found',
      `找不到名为「${named}」的地点、企业或居民。`,
      '调用 query_table(topic="places") 或 query_table(topic="people") 查看有效 ID。',
    );
  const { kind, found } = meant;
  if (!found.ok) return found.err;
  if (kind === 'place') return { placeId: found.id, sought: '' };
  // Whoever is on the way is met where they are going, not at the place they left.
  const placeId =
    kind === 'firm'
      ? state.world.enterprises[found.id]?.placeId
      : (onTheWay(state, found.id)?.to ?? state.world.agents[found.id]?.locationId ?? undefined);
  if (placeId !== undefined)
    return {
      placeId,
      sought: `，${found.name}${kind === 'firm' ? '' : `（${found.id}）`}在那里`,
    };
  return kind === 'firm'
    ? aiErr(
        'firm-has-no-place',
        `「${found.name}」没有铺面，去不了。`,
        '要找管事的人，用 query_table(topic="business") 查是谁，再 go_to(destination="<那个人>")。',
      )
    : aiErr(
        'person-location-unknown',
        `居民「${found.name}」当前位置未知。`,
        '调用 query_table(topic="people") 确认对方所在位置。',
      );
}

export function execGoTo(input: ToolInput<'go_to'>, call: AiNativeCallFn): AiToolResult {
  const toRaw = input.args.destination;
  const town = townMeant(input, toRaw);
  if (town !== undefined) return goToTown(input, call, town);
  const unused = notUsedHere(input.args, ['cash_yuan'], '在镇上走动，钱都带在身上');
  if (unused !== undefined) return unused;
  const destination = destinationMeant(input, toRaw);
  if ('error' in destination) return destination;
  const { placeId: targetPlaceId, sought } = destination;
  const targetName = placeNameOf(input.state, targetPlaceId);
  const actorLoc = input.state.world.agents[input.actorId]?.locationId;
  const inTransit = input.state.world.transitByAgent?.[input.actorId] !== undefined;
  if (actorLoc === targetPlaceId && !inTransit) {
    return aiOk({ alreadyHere: true, placeId: targetPlaceId, placeName: targetName }, [
      `你已经在 ${targetName} 了${sought}，无需再走${busNote(input, targetPlaceId)}。`,
    ]);
  }

  // Whoever still has something to finish sets off later, and it may have emptied by then.
  const setsOffNow =
    (input.state.world.activityTimeByAgent[input.actorId]?.availableAt ?? 0) <=
    input.state.world.clock.now;
  const full = setsOffNow ? placeFull(input.state.world, targetPlaceId) : undefined;
  if (full !== undefined) return explained(full, dayLengthOf(input));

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
    const journey = journeyOf(input, targetPlaceId, how, maxFareYuan);
    const departsAt = input.state.world.clock.now;
    const busyUntil = input.state.world.activityTimeByAgent[input.actorId]?.availableAt;
    const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
    const maxLifeMs = input.manifest.policy.body?.maxIntentLifetimeMs ?? dayMs;
    const leg: Record<string, unknown> = {
      kind: 'go',
      to: targetPlaceId,
      travel: travelRule(how, maxFareYuan),
    };
    const res = call('body.plan', {
      note: `前往 ${targetName}`,
      validUntil: input.state.world.clock.now + Math.min(dayMs, maxLifeMs),
      legs: [leg],
      replace: true,
    });
    if (res.ok) {
      const place = `${targetName}（${targetPlaceId}）${sought}`;
      if (busyUntil !== undefined && busyUntil > departsAt)
        return wrapResult(
          res,
          `手头的事 ${endTimeText(busyUntil, dayMs)} 结束后就出发去 ${place}，到了会叫醒你。现在用 wait_until 收尾`,
        );
      return wrapResult(
        res,
        // The body sets off when this wake ends; until then they are still standing here.
        `去 ${place}：你一收尾就动身${journey === undefined ? '' : `，${journeyText(journey)}，约 ${endTimeText(departsAt + journey.minutes * 60_000, dayMs)} 到`}。到了才能在那里办事，到了会叫醒你；现在用 wait_until 收尾${busNote(input, targetPlaceId)}`,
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

/** At the passenger station nobody gets on by standing there. */
const busNote = (input: ToolContext, placeId: string): string =>
  readCivMigration(input.state.world)?.federation?.passengerStationId === placeId
    ? '。光到车站不会上车：要坐车去哪个镇，就 go_to(destination="<镇名>")，等车、上车都在里面'
    : '';

/** The other town a destination names: the town itself, or whoever is there now. */
function townMeant(input: ToolContext, written: string): string | undefined {
  const { world } = input.state;
  const federation = readCivMigration(world)?.federation;
  if (federation === undefined) return undefined;
  const name = written.trim();
  const town = Object.entries(federation.townNames).find(
    ([id, called]) => id !== federation.townId && [id, called, `${called}（${id}）`].includes(name),
  );
  if (town !== undefined) return town[0];
  const person = resolveResident(input.state, name, {
    excludeGone: true,
    elsewhereToo: true,
    manifest: input.manifest,
  });
  return person.ok ? isInTown(world, person.id) : undefined;
}

/**
 * The bus to another town, as one trip: to the passenger station, wait there, get on. What it costs,
 * when it leaves and when it is there is said before they set off.
 */
function goToTown(input: ToolInput<'go_to'>, call: AiNativeCallFn, toTown: string): AiToolResult {
  const { state, actorId } = input;
  const { world } = state;
  const { mode, max_fare_yuan: maxFareYuan, cash_yuan: cashYuan } = input.args;
  // Asked for the bus, they mean the one between the towns; to the station any way will do.
  const how = mode === undefined || mode === 'transit' ? 'auto' : mode;
  const { federation, sojourners } = readCivMigration(world)!;
  const dayMs = dayLengthOf(input);
  const refused = (reason: RefusalReason) => explained(reason, dayMs);
  const homeTown = sojourners[actorId]?.homeTown;
  const route = civRouteTo(federation!, toTown);
  if (homeTown !== undefined && homeTown !== toTown)
    return refused(refusal('migration:sojourning', { homeTown: civTownText(world, homeTown) }));
  if (route === undefined) return refused(refusal('migration:no-route'));
  const alone =
    homeTown === undefined
      ? wardsLeftAlone({ state, definition: input.manifest.townDefinition!, actorId })
      : [];
  if (alone.length > 0) return refused(refusal('migration:dependents', { wardIds: alone }));
  const fareCents = migrationFareCents(route.distanceKm, route.passenger.farePerKm);
  if (maxFareYuan !== undefined && fareCents > yuanToCents(maxFareYuan, { allowZero: true })!)
    return aiErr(
      'price-above-cap',
      `去${civTownText(world, toTown)}的车票是 ${centsToYuan(fareCents)} 元，高于你的上限 ${maxFareYuan} 元，没有动身。`,
      `接受票价就把 max_fare_yuan 改成 ${centsToYuan(fareCents)}，或去掉它。`,
    );
  const inHand = Math.floor(world.agents[actorId]?.balance ?? 0);
  const cashCents =
    cashYuan === undefined ? undefined : yuanToCents(cashYuan, { allowZero: true })!;
  if (inHand < fareCents + (cashCents ?? 0))
    return refused(refusal('migration:fare-short', { fareCents, cashCents: cashCents ?? 0 }));
  const station = federation!.passengerStationId;
  const now = world.clock.now;
  const setsOffAt = Math.max(now, world.activityTimeByAgent[actorId]?.availableAt ?? 0);
  const here = bodyPlanningLocation(state, actorId);
  const minutes = here === station ? 0 : (journeyOf(input, station, how)?.minutes ?? 0);
  const { startsAt, dayLengthMs } = federation!;
  const busFrom = (at: number) =>
    timetabledTrip({
      now: at,
      startsAt,
      dayLengthMs,
      departures: route.passenger.departures,
      distanceKm: route.distanceKm,
      speedKmPerHour: route.passenger.speedKmPerHour,
    });
  const { departsAt, arrivesAt } = busFrom(setsOffAt + minutes * 60_000);
  const when = (at: number) => formatTownTime(at, dayMs);
  const dayOf = (at: number) => Math.floor((at - startsAt) / dayLengthMs);
  const name = civTownText(world, toTown);
  if (dayOf(departsAt) !== dayOf(now))
    return aiErr(
      'last-bus-gone',
      `今天去${name}的末班车赶不上了：到客运站要 ${minutes} 分钟${setsOffAt > now ? `，你手头的事 ${when(setsOffAt)} 才完` : ''}。没有动身。`,
      `下一班 ${when(departsAt)} 开，${when(arrivesAt)} 到；到时候再调用 go_to(destination="${toTown}")。`,
    );
  const planned = call('body.plan', {
    note: `去${name}`,
    validUntil: departsAt + 60_000,
    legs: [
      ...(here === station
        ? []
        : [
            {
              kind: 'go',
              to: station,
              travel: travelRule(how, undefined),
            },
          ]),
      {
        kind: 'board',
        toTown,
        boardsAt: boardingFrom(departsAt),
        departsAt,
        ...(cashCents === undefined ? {} : { cashCents }),
      },
    ],
    replace: true,
  });
  const takes = cashCents ?? inHand - fareCents;
  return wrapResult(
    planned,
    `${homeTown === undefined ? '去' : '回'}${name}：${
      here === station ? '在客运站等车' : `到客运站约 ${minutes} 分钟`
    }，坐 ${when(departsAt)} 的班车，${when(arrivesAt)} 到。车票 ${centsToYuan(fareCents)} 元上车时付，身上带 ${centsToYuan(takes)} 元${
      homeTown === undefined
        ? `${cashCents === undefined ? '，是你手里全部的现金' : ''}；东西和存款留在家里，工作和住处都在，这边到期的账从留下的现金里扣。回来也是 go_to(destination="${federation!.townId}")，车票一样价`
        : '，在这里得的东西一起带回去'
    }。开车前改主意，再 go_to 别处就行；现在用 wait_until 收尾，到了会叫醒你`,
  );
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
  const { to_town_id: toTown, with_children: withChildren } = input.args;
  const { state, actorId } = input;
  const noWards =
    wardsOf({ state, definition: input.manifest.townDefinition!, actorId }).length > 0
      ? undefined
      : notUsedHere(input.args, ['with_children'], '没有要你照看的孩子');
  if (noWards !== undefined) return noWards;
  const left = featureCall(call, 'migrate.depart', {
    toTown,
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
    `迁往${civTownText(input.state.world, toTown!)}，随身带 ${centsToYuan(carried)} 元和手里的东西${
      children.length === 0 ? '' : `，带着 ${children.join('、')}`
    }；本镇的工作结束了，没到期的欠账照旧，到期自动从你手里汇过来${
      arrivesAt === undefined
        ? ''
        : `，${formatTownTime(arrivesAt, dayLengthOfState(input.state))} 到`
    }`,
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
