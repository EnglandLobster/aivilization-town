/**
 * Executors of the body and daily-routine tools: `go_to`, `eat_or_use`, `sleep_or_rest`,
 * `health_or_study`, `work_shift`, `outwork_trip`, `manage_habit` and `wait_until`.
 */

import { enterpriseManagementAuthority } from '@aivilization/enterprise';
import type { OpenSocietyState } from '../../types';
import { ageDaysOf, legalCapacityOf, workedTodaySeconds } from '../../lifeCourse/legalCapacity';
import {
  commerceFreedomStateOf,
  commoditySatietyRecovery,
  laborEffortBudgetRefusal,
  makingOf,
  maxAvailableLaborSeconds,
  outworkAccruedProgress,
  outworkFareShort,
  outworkPhaseEtaAt,
  ownsFirmWithoutPayroll,
  productRecordOf,
  readOutworkByAgent,
  residentStudyPlace,
  unplacedStartupFallbackPlace,
} from '@aivilization/world';
import { hasActiveEbike } from '../../body/bodyRoute';
import { onTheWay } from '../../nearby/nearbyIndex';
import { restockHint } from '../restockHint';
import { outsideAskCents } from '../sourcing';
import { travelMinutesFrom } from '../travelFacts';
import { goodMeant } from '../../industry/ownRecipes';
import { execMakeRecipe, execRegisterRecipe, execTryRecipe, stopMaking } from './recipes';
import {
  aiErr,
  aiOk,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  refusedFor,
  formatTownTime,
  placeNameOf,
  resolveEnterprise,
  resolvePlace,
  residentNameOf,
  resolveResident,
  type AiToolResult,
} from '../selfHeal';
import {
  availableRecipesForFirm,
  buildBodyTravelRule,
  defaultSleepSeconds,
  featureCall,
  firstEdibleInInventory,
  foodOffersHere,
  foodOffersInTown,
  GENERIC_FOOD_WORDS,
  hoursToSeconds,
  isSoleEnterpriseOwner,
  ownShopsWith,
  normalizeClockText,
  ownEnterprisesOf,
  transitRefusalIfMoving,
  wrapResult,
  type AiNativeCallFn,
  type ToolContext,
  type ToolInput,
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
  const inTransit =
    input.state.world.transitByAgent?.[input.actorId] !== undefined ||
    (input.state.world.publicTransit?.rides[input.actorId]?.departureAt ?? Infinity) <=
      input.state.world.clock.now;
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
          `手头的事 ${formatTownTime(busyUntil, dayMs)} 结束后就出发去 ${place}，到了会叫醒你。现在用 wait_until 收尾`,
        );
      const minutes = journeyMinutes(input, targetPlaceId, how);
      return wrapResult(
        res,
        // The body sets off when this wake ends; until then they are still standing here.
        `去 ${place}：你一收尾就动身${minutes === undefined ? '' : `，路上约 ${minutes} 分钟，现在走约 ${formatTownTime(departsAt + minutes * 60_000, dayMs)} 到`}。到了才能在那里办事，到了会叫醒你；现在用 wait_until 收尾`,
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

function tryCustomVenueOrCardLive(
  input: ToolContext,
  mode: 'consume' | 'play' | 'study',
  target: string | undefined,
  quantity: number | undefined,
): AiToolResult | undefined {
  const freedom = commerceFreedomStateOf(input.state.world);
  if (freedom === undefined) return undefined;
  if (target !== undefined) {
    const cardId = target.startsWith('card:') ? target.slice(5).trim() : target;
    if (freedom.bundles.cards[cardId] !== undefined) {
      return input.hooks.onRedeemPrepaidCard({
        actorId: input.actorId,
        cardId,
        uses: Math.max(1, Math.round(quantity ?? 1)),
        requestId: input.requestId,
      });
    }
  }
  const activeVenues = Object.values(freedom.venues.venues).filter((v) => v.active);
  if (activeVenues.length === 0) return undefined;
  const strippedTarget = target?.startsWith('venue:') ? target.slice(6).trim() : target;
  const matched =
    strippedTarget === undefined
      ? undefined
      : (freedom.venues.venues[strippedTarget] ??
        activeVenues.find((v) => v.serviceLabel === strippedTarget));
  if (matched === undefined) return undefined;
  const payee = freedom.venuePayees[matched.venueId];
  const ent = payee?.kind === 'enterprise' ? input.state.world.enterprises[payee.id] : undefined;
  const venuePlaceId = ent?.placeId ?? matched.premisesId;
  const myPlaceId = input.state.world.agents[input.actorId]?.locationId;
  if (
    input.state.world.locations[venuePlaceId] !== undefined &&
    myPlaceId !== undefined &&
    myPlaceId !== venuePlaceId
  ) {
    return aiErr(
      'not-at-venue',
      `体验「${matched.serviceLabel}」需要到店：该场地在 ${placeNameOf(input.state, venuePlaceId)}（你当前在 ${placeNameOf(input.state, myPlaceId ?? undefined)}）。`,
      `请先调用 go_to(destination="${venuePlaceId}") 到店后再试。`,
    );
  }
  const stayMinutes =
    quantity === undefined
      ? 60
      : quantity <= 4
        ? Math.max(15, Math.round(quantity * 60))
        : Math.max(15, Math.min(240, Math.round(quantity)));
  return input.hooks.onBookCustomVenue({
    actorId: input.actorId,
    venueId: matched.venueId,
    stayMinutes,
    mode,
    requestId: input.requestId,
  });
}

function isMedicineTarget(target: string): boolean {
  const trimmed = target.trim();
  return trimmed === '药品' || trimmed.toLowerCase() === 'medicine';
}

const RAW_COOKING_STAPLES = new Set([
  '面粉',
  '大米',
  '小麦',
  '稻谷',
  '蔬菜',
  '猪肉',
  '鸡蛋',
  '豆腐',
  '鱼',
]);

function isAtOwnHome(
  state: OpenSocietyState,
  actorId: string,
): { readonly atHome: boolean; readonly homeId: string | undefined } {
  const agent = state.world.agents[actorId];
  const homeId = agent?.residenceLocationId ?? undefined;
  const atHome = homeId !== undefined && homeId !== '' && agent?.locationId === homeId;
  return { atHome, homeId };
}

function isCookedDishAlias(target: string): boolean {
  return (
    /^(煮面条|面条|热面|米饭|白米饭|蛋炒饭|炒饭|炒菜|煮粥|稀饭|热汤|家常菜|做饭|煮饭|熟饭)$/u.test(
      target,
    ) || /(煮|炒|炖|蒸|做|热).*(面|饭|粥|菜|粉|蛋|肉|豆腐|鱼)/u.test(target)
  );
}

function pickHomeCookingIngredient(input: ToolContext, dish: string): string | undefined {
  const inv = input.state.world.agents[input.actorId]?.inventory ?? {};
  const preferenceOrder = dish.includes('面')
    ? ['挂面', '面粉', '大米']
    : dish.includes('饭') || dish.includes('粥')
      ? ['大米', '面粉', '挂面']
      : ['面粉', '大米', '挂面', '蔬菜', '鸡蛋', '豆腐', '猪肉', '鱼'];
  for (const name of preferenceOrder) {
    if ((inv[name] ?? 0) > 0) {
      const sat = commoditySatietyRecovery(
        input.state.world,
        input.policies.satietyRecoveryByCommodity,
        name,
        input.policies.useSpace,
      );
      if (sat !== undefined && sat > 0) return name;
    }
  }
  return firstEdibleInInventory(input);
}

/** Resolve floating-point display rounding and fractional food-tail defaults without inventing stock. */
function resolveEatOrConsumeQuantity(
  available: number,
  requested: number | undefined,
  allowTailDefault: boolean,
): number {
  if (requested !== undefined) {
    if (available > 0 && requested > available && requested - available <= 1e-4) {
      return available;
    }
    if (
      allowTailDefault &&
      available >= 0.01 &&
      available < 1 &&
      requested <= 1 &&
      requested > available
    ) {
      return available;
    }
    return requested;
  }
  if (allowTailDefault && available >= 0.01 && available < 1) {
    return available;
  }
  return 1;
}

const cookAtHomeHint = (homeId: string | undefined, food: string, quantity: number): string =>
  homeId === undefined
    ? '你没有住处，做不了饭：买现成熟食，或先租一张床（query_table(topic="property")）。'
    : `先调用 go_to(destination="${homeId}") 回家，再调用 eat_or_use(item="${food}", quantity=${quantity}) 简易做饭吃，或在附近餐馆买现成熟食。`;

function executeConsume(
  input: ToolContext,
  call: AiNativeCallFn,
  target: string,
  quantity: number | undefined,
  agent: OpenSocietyState['world']['agents'][string] | undefined,
): AiToolResult {
  const avail = agent?.inventory[target] ?? 0;
  const sat = commoditySatietyRecovery(
    input.state.world,
    input.policies.satietyRecoveryByCommodity,
    target,
    input.policies.useSpace,
  );
  const qty = resolveEatOrConsumeQuantity(avail, quantity, sat !== undefined && sat > 0);
  const res = call('world.consume', { commodityName: target, quantity: qty });
  if (refusedFor(res, 'not-a-final-good') !== undefined) {
    if (sat !== undefined && sat > 0) {
      const { atHome, homeId } = isAtOwnHome(input.state, input.actorId);
      if (atHome) {
        const eatRes = call('world.eat', { commodityName: target, quantity: qty });
        if (eatRes.ok) {
          return wrapResult(eatRes, `在家用 ${target} ×${qty} 简易做饭进食`);
        }
      } else {
        return aiErr(
          'raw-ingredient-cook-at-home',
          `「${target}」是可烹饪食材而非即食日用品，不在家中无法直接烹饪使用。`,
          cookAtHomeHint(homeId, target, qty),
        );
      }
    }
  }
  if (isMedicineTarget(target)) {
    if (refusedFor(res, 'goods-short') !== undefined) {
      return enrichRefusal(res, {
        nextHint:
          '你随身库存没有「药品」。哪里有卖见 query_table(topic="market", filter="药品")；也可以去镇卫生院（county-clinic）看医生。',
      });
    }
    if (res.ok) {
      const beforeHealth = agent?.physiology.health;
      const maxHealth = input.policies.seeDoctor?.maxHealth ?? 100;
      const evList =
        res.data !== null && typeof res.data === 'object'
          ? ((res.data as { readonly events?: readonly { readonly type?: string }[] }).events ?? [])
          : [];
      const changedHealth = evList.some((e) => e.type === 'PhysiologyChanged');
      const round1 = (v: number) => Math.round(v * 10) / 10;
      const afterHealth =
        beforeHealth === undefined
          ? undefined
          : changedHealth
            ? Math.min(maxHealth, beforeHealth + 10 * qty)
            : beforeHealth;
      const healthDetail =
        beforeHealth === undefined || afterHealth === undefined
          ? ''
          : afterHealth > beforeHealth
            ? `（健康 ${round1(beforeHealth)} → ${round1(afterHealth)}，+${round1(afterHealth - beforeHealth)}）`
            : `（健康已达上限 ${round1(afterHealth)}）`;
      const stillIll = input.state.world.moodByAgent?.[input.actorId]?.illness !== undefined;
      const effectText = stillIll
        ? `服用 药品 ×${qty}${healthDetail}。说明：自服非处方药品可补充健康并缓解不适，但不能替代医生诊疗根治当前「正在生病」状态；如需解除病症请前往镇卫生院（county-clinic）调用 health_or_study(action="doctor")。`
        : `服用 药品 ×${qty}${healthDetail}（当前未处于生病状态）。`;
      return wrapResult(res, effectText);
    }
  }
  return wrapResult(res, `使用 ${target} ×${qty}`);
}

/** Food is eaten; anything else in the inventory (medicine, daily goods, a prepaid card) is used. */
export function execEatOrUse(input: ToolInput<'eat_or_use'>, call: AiNativeCallFn): AiToolResult {
  const quantity = input.args.quantity;
  const agent = input.state.world.agents[input.actorId];
  const target = goodMeant(input.state.world, agent?.inventory ?? {}, input.args.item);
  const carried = (agent?.inventory[target] ?? 0) > 0;
  const venueOrCard = carried
    ? undefined
    : tryCustomVenueOrCardLive(input, 'consume', target, quantity);
  if (venueOrCard !== undefined) return venueOrCard;
  const myInv = input.state.world.agents[input.actorId]?.inventory ?? {};
  const { atHome, homeId } = isAtOwnHome(input.state, input.actorId);
  const hasLiteralTarget = (myInv[target] ?? 0) > 0;
  const isGenericTarget = GENERIC_FOOD_WORDS.has(target);
  const dishAlias = !hasLiteralTarget && !isGenericTarget && isCookedDishAlias(target);
  const homeCookIngredient =
    dishAlias && atHome ? pickHomeCookingIngredient(input, target) : undefined;
  const commodityName =
    homeCookIngredient !== undefined
      ? homeCookIngredient
      : hasLiteralTarget
        ? target
        : isGenericTarget
          ? firstEdibleInInventory(input)
          : target;
  if (commodityName === undefined) {
    const hereFood = foodOffersHere(input);
    return aiErr(
      'no-food-available',
      '你随身库存没有可食用的食物。',
      hereFood.length > 0 ? buyHere(input, hereFood) : whereToEat(input),
      hereFood.length > 0 ? { candidates: hereFood } : undefined,
    );
  }
  if (isMedicineTarget(commodityName)) {
    return executeConsume(input, call, commodityName, quantity, agent);
  }
  const eatQty = resolveEatOrConsumeQuantity(myInv[commodityName] ?? 0, quantity, true);
  if (commodityName === '面粉' && !atHome && (myInv['面粉'] ?? 0) > 0) {
    return aiErr(
      'raw-ingredient-cook-at-home',
      `「面粉」是生食材，需回家做饭后才能食用。`,
      cookAtHomeHint(homeId, '面粉', eatQty),
    );
  }
  const res = call('world.eat', { commodityName, quantity: eatQty });
  if (refusedFor(res, 'not-edible') !== undefined && (myInv[commodityName] ?? 0) > 0) {
    const consumed = executeConsume(input, call, commodityName, quantity, agent);
    if (consumed.ok) return consumed;
  }
  if (refusedFor(res, 'goods-short') !== undefined) {
    if (!dishAlias && !isGoodOfTown(input, commodityName))
      return aiErr(
        'unknown-commodity',
        `你没有「${commodityName}」，镇上也没有这种东西。`,
        whereToEat(input),
      );
    const isPlace = Object.values(input.state.world.locations).some(
      (l) => l.name === commodityName || l.locationId === commodityName,
    );
    const ownShop = ownShopsWith(input, commodityName)[0];
    const ownListing = Object.values(input.state.world.residentCommerce?.offers ?? {})
      .filter(
        (o) =>
          o.active &&
          o.commodity === commodityName &&
          o.sellerId === input.actorId &&
          o.sellerAccount === undefined,
      )
      .sort((a, b) => a.id.localeCompare(b.id, 'en'))[0];
    if (dishAlias && !atHome) {
      const carryIng = pickHomeCookingIngredient(input, target);
      const readyToEat =
        carryIng !== undefined && !RAW_COOKING_STAPLES.has(carryIng) ? carryIng : undefined;
      const goHint =
        homeId === undefined ? '先回住处' : `先调用 go_to(destination="${homeId}") 回家`;
      const hereFood = foodOffersHere(input);
      return enrichRefusal(res, {
        nextHint:
          readyToEat !== undefined
            ? `「${target}」需在家烹饪；你随身有可直接食用的「${readyToEat}」，可调 eat_or_use(item="${readyToEat}")，或${goHint}做饭。`
            : carryIng !== undefined
              ? `「${target}」是成品菜名，你随身有生食材「${carryIng}」；生食材需回家做饭吃（${goHint}，再调 eat_or_use(item="${carryIng}")），或在附近餐馆买现成熟食。`
              : `你随身库存没有「${target}」；${whereToEat(input)}`,
        ...(hereFood.length > 0 ? { candidates: hereFood } : {}),
      });
    }
    const hereFood = foodOffersHere(input);
    return enrichRefusal(res, {
      nextHint: isPlace
        ? `「${commodityName}」是地点/店铺名称，不是食物；若在店里吃饭请先 market_buy(item_or_offer_id="<商品名>", quantity=1) 买到手再调用 eat_or_use(item="<商品名>")。`
        : ownShop !== undefined && ownShop.unitPrice === undefined
          ? `你随身库存没有「${commodityName}」，你自家的「${ownShop.firmName}」有 ${ownShop.held} 份，但还没定价：用 set_shop_policy(firm_id="${ownShop.firmId}", skus=[{"commodity": "${commodityName}", "retail_price_yuan": <单价>}]) 定了价就能去拿。`
          : ownShop?.unitPrice !== undefined &&
              ownShop.unitPrice * Math.ceil(eatQty) > (agent?.balance ?? 0)
            ? `你随身库存没有「${commodityName}」，你自家的「${ownShop.firmName}」有 ${ownShop.held} 份，标价 ${centsToYuan(ownShop.unitPrice)} 元/份，你现在的钱不够。`
            : ownShop !== undefined
              ? `你随身库存没有「${commodityName}」，你自家的「${ownShop.firmName}」有 ${ownShop.held} 份：${agent?.locationId === ownShop.placeId ? '' : `先 go_to(destination="${ownShop.placeId}")，到店再`}调用 market_buy(item_or_offer_id="${commodityName}", quantity=${Math.ceil(eatQty)}, place_id="${ownShop.placeId}")，按标价付给店里就能拿。`
              : ownListing !== undefined
                ? `你随身库存没有「${commodityName}」，你挂出去卖的还有（${ownListing.id}）；要自己吃，先 market_sell(action="withdraw", offer_id="${ownListing.id}") 撤下来。`
                : `你随身库存没有「${commodityName}」。${whereToEat(input)}`,
      ...(hereFood.length > 0 ? { candidates: hereFood } : {}),
    });
  }
  const displayEatQty = Math.round(eatQty * 1000) / 1000;
  const effectLine =
    homeCookIngredient !== undefined
      ? `在家用 ${homeCookIngredient} ×${displayEatQty} 煮制「${target}」进食`
      : atHome && RAW_COOKING_STAPLES.has(commodityName)
        ? `在家用 ${commodityName} ×${displayEatQty} 简易做饭进食`
        : `进食 ${commodityName} ×${displayEatQty}`;
  return wrapResult(res, effectLine);
}

const dayLengthOf = (input: ToolContext): number =>
  input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);

export function execSleepOrRest(
  input: ToolInput<'sleep_or_rest'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, hours, gathering_id: gatheringId, title } = input.args;
  switch (action) {
    case 'sleep': {
      const dayMs = dayLengthOf(input);
      const durationSeconds =
        hours === undefined ? defaultSleepSeconds(input.state, dayMs) : hoursToSeconds(hours);
      const res = call('world.sleep', { durationSeconds });
      const { ateFirst, ...data } = (res.data ?? {}) as {
        readonly ateFirst?: { readonly commodity: string; readonly portions: number };
      };
      return wrapResult(
        { ...res, data },
        `${ateFirst === undefined ? '' : `睡前先吃了 ${ateFirst.commodity} ×${Math.round(ateFirst.portions * 100) / 100}；`}休息 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`,
      );
    }
    case 'wake': {
      const restState = input.state.world.residentRest;
      const activeId = restState?.activeByActor[input.actorId];
      const session = activeId === undefined ? undefined : restState?.sessions[activeId];
      if (session === undefined) {
        return aiOk({ alreadyAwake: true, status: 'awake' }, [
          '你当前已经处于清醒状态，无需再次唤醒。',
        ]);
      }
      return wrapResult(
        call('world.stop_rest', { id: session.id, expectedRevision: session.revision }),
        '已结束当前休息并清醒',
      );
    }
    case 'join_gathering': {
      const venueOrCard = tryCustomVenueOrCardLive(input, 'play', gatheringId, hours);
      if (venueOrCard !== undefined) return venueOrCard;
      return wrapResult(featureCall(call, 'activity.join', { gatheringId }));
    }
    case 'open_gathering': {
      const place =
        input.args.place_id === undefined
          ? undefined
          : resolvePlace(input.state, input.args.place_id);
      if (place !== undefined && !place.ok) return place.err;
      return wrapResult(
        featureCall(call, 'activity.open', {
          title,
          ...(place === undefined ? {} : { placeId: place.id }),
        }),
      );
    }
    case 'leave_gathering':
      return wrapResult(
        featureCall(call, 'activity.leave', gatheringId === undefined ? {} : { gatheringId }),
      );
  }
}

export function execHealthOrStudy(
  input: ToolInput<'health_or_study'>,
  call: AiNativeCallFn,
): AiToolResult {
  switch (input.args.action) {
    case 'doctor':
      return seeDoctor(input, call);
    case 'study':
      return study(input, call);
    case 'exam': {
      const level =
        input.args.exam_level ??
        Math.min(5, (input.state.world.agents[input.actorId]?.educationLevel ?? 0) + 1);
      return wrapResult(call('world.apply_exam', { targetLevel: level }), `报考 ${level} 级考试`);
    }
  }
}

function seeDoctor(input: ToolInput<'health_or_study'>, call: AiNativeCallFn): AiToolResult {
  const dayMs = dayLengthOf(input);
  const transitRefusal = transitRefusalIfMoving(input.state, input.actorId, dayMs, '就医');
  if (transitRefusal !== undefined) return transitRefusal;
  const durationSeconds = hoursToSeconds(input.args.hours ?? 1);
  return wrapResult(
    call('world.doctor', { durationSeconds }),
    `就医 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`,
  );
}

function study(input: ToolInput<'health_or_study'>, call: AiNativeCallFn): AiToolResult {
  const { venue_id: venue, hours } = input.args;
  const paid = tryCustomVenueOrCardLive(input, 'study', venue, hours);
  if (paid !== undefined) return paid;
  const { state, actorId } = input;
  const teaching = Object.keys(state.world.locations).filter((id) =>
    residentStudyPlace(state.world, id),
  );
  const schoolIds = (
    teaching.length > 0
      ? teaching
      : Object.values(state.world.locations)
          .filter((place) => place.kind === 'education')
          .map((place) => String(place.locationId))
  ).sort((a, b) => a.localeCompare(b, 'en'));
  const named = venue === undefined ? undefined : resolvePlace(state, venue);
  const goToSchool = (message: string, preferred = schoolIds[0]) => ({
    message,
    nextHint:
      preferred === undefined
        ? '先用 query_table(topic="places") 看看哪里能学习。'
        : `先调用 go_to(destination="${preferred}")，到了再学。`,
    candidates: schoolIds.map((id) => ({
      id,
      name: placeNameOf(state, id),
      kind: 'place' as const,
      detail: '学校',
    })),
  });
  if (named !== undefined && !(named.ok && schoolIds.includes(named.id))) {
    const { message, candidates } = goToSchool(`没有叫「${venue}」的学校或付费课程。`);
    return aiErr(
      'study-place-not-found',
      message,
      '上课要人在学校：去下面任何一所，到了不填 venue_id 也行。',
      { candidates },
    );
  }
  const moving = transitRefusalIfMoving(state, actorId, dayLengthOf(input), '学习');
  if (moving !== undefined) return moving;
  const here = state.world.agents[actorId]?.locationId;
  if (named?.ok === true && named.id !== here) {
    const { message, nextHint, candidates } = goToSchool(
      `你还没到${placeNameOf(state, named.id)}。`,
      named.id,
    );
    return aiErr('not-at-study-place', message, nextHint, { candidates });
  }
  const capacity = legalCapacityOf(state, actorId);
  const minor = capacity === 'everyday' || capacity === 'everyday-and-work';
  const durationSeconds = hoursToSeconds(hours ?? (minor ? 3 : 2));
  const result = call('world.study', { durationSeconds });
  if (
    refusedFor(result, 'study-place-required') !== undefined ||
    refusedFor(result, 'station-required') !== undefined
  )
    return enrichRefusal(
      result,
      goToSchool(`${placeNameOf(state, here ?? undefined)}不是上课的地方。`),
    );
  return wrapResult(result, `学习 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`);
}

/** What somebody without food can buy where they stand, for the money they have. */
function buyHere(input: ToolContext, offers: ReturnType<typeof foodOffersHere>): string {
  const cash = input.state.world.agents[input.actorId]?.balance ?? 0;
  const [affordable] = offers.filter(({ priceCents }) => priceCents <= cash);
  return affordable === undefined
    ? `这里卖的吃的（最便宜 ${centsToYuan(offers[0]!.priceCents)} 元/份）你现在买不起。`
    : `这里能买到${affordable.name}：market_buy(item_or_offer_id="${affordable.id}", quantity=1)，买到手就能吃。`;
}

/** Whether the town knows a good by this name: somebody holds it, sells it, or can eat it. */
function isGoodOfTown(input: ToolContext, name: string): boolean {
  const { world } = input.state;
  return (
    commoditySatietyRecovery(
      world,
      input.policies.satietyRecoveryByCommodity,
      name,
      input.policies.useSpace,
    ) !== undefined ||
    outsideAskCents(input, name) !== undefined ||
    [...Object.values(world.agents), ...Object.values(world.enterprises)].some(
      ({ inventory }) => (inventory[name] ?? 0) > 0,
    )
  );
}

/** Where the nearest thing to eat is on sale, for somebody with nothing to eat here. */
function whereToEat(input: ToolContext): string {
  const here = foodOffersHere(input);
  if (here.length > 0) return buyHere(input, here);
  const [nearest] = foodOffersInTown(input)
    .map((offer) => ({
      offer,
      minutes: travelMinutesFrom(input, offer.placeId!).walkMinutes ?? Infinity,
    }))
    .sort((a, b) => a.minutes - b.minutes || a.offer.id.localeCompare(b.offer.id, 'en'));
  return nearest === undefined
    ? '镇上现在没有现成吃的在卖；口岸和网购有什么见 query_table(topic="market")。'
    : `最近在卖吃的：${placeNameOf(input.state, nearest.offer.placeId)}有${nearest.offer.commodity}，${centsToYuan(nearest.offer.unitPrice)} 元/份，在 go_to(destination="${nearest.offer.placeId}")。`;
}

/** How a firm gets the input it lacks, by whoever wants to work there. */
function howToGetInput(
  input: ToolContext,
  enterpriseId: string | undefined,
  commodity: string | undefined,
): string {
  const firm = enterpriseId === undefined ? undefined : input.state.world.enterprises[enterpriseId];
  if (firm === undefined || commodity === undefined) return '先补齐原料再开工。';
  if (enterpriseManagementAuthority(firm, input.actorId, 'import') === undefined)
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
  return `给店里进${commodity}：${restockHint(input, firm, commodity, Math.ceil(need))}。补齐了再开工。`;
}

export function execWorkShift(input: ToolInput<'work_shift'>, call: AiNativeCallFn): AiToolResult {
  switch (input.args.action) {
    case 'start':
      return startShift(input, call);
    case 'stop':
      return stopCurrentActivity(input, call);
    case 'try_recipe':
      return execTryRecipe(input, call);
    case 'register_recipe':
      return execRegisterRecipe(input, call);
    case 'make_recipe':
      return execMakeRecipe(input, call);
  }
}

function startShift(input: ToolInput<'work_shift'>, call: AiNativeCallFn): AiToolResult {
  const { hours } = input.args;
  const dayMs = dayLengthOf(input);
  const agent = input.state.world.agents[input.actorId];
  // `firm_id` names a workplace (a firm, or the public building a public post works in);
  // `recipe_id` what an owner produces there.
  const place = input.args.firm_id;
  const target = input.args.recipe_id ?? input.args.firm_id;
  const owRec = readOutworkByAgent(input.state.world)?.[input.actorId];
  if (owRec !== undefined && owRec.phase !== 'on-leave') {
    const now = input.state.world.clock.now;
    const etaAt = outworkPhaseEtaAt(owRec);
    const etaText = etaAt === undefined ? undefined : formatTownTime(etaAt, dayMs);
    if (owRec.phase === 'working') {
      const progress = outworkAccruedProgress(owRec, now);
      const fareShort = outworkFareShort(input.state.world, input.actorId)!;
      const elapsedHours = Math.round((progress.unsettledElapsedMs / 3_600_000) * 10) / 10;
      const remainingHours = Math.round((progress.remainingWorkMs / 3_600_000) * 10) / 10;
      return aiErr(
        'outwork-already-working',
        `你正在外地「${owRec.destinationName}」自动打工中，无需每天手动调用 work_shift(action="start")。已结 ${owRec.settledDays}/${owRec.stayDays} 天（累计到手 ${centsToYuan(progress.settledNetCents)} 元）；本周期已继续干了 ${elapsedHours} 小时（按比例约可结算 ${centsToYuan(progress.unsettledNetCents)} 元），距期满自动返乡还剩约 ${remainingHours} 小时${etaText === undefined ? '' : `（预计 ${etaText}）`}。`,
        `请用 wait_until 继续外地务工（工钱按日自动入账）${
          fareShort.toReturn === 0
            ? '；如需提前回镇（如投票、照料家人），调用 outwork_trip(action="return") 会按已干时间比例自动结算工钱并返程'
            : `；想提前回镇还差 ${centsToYuan(fareShort.toReturn)} 元路费`
        }${fareShort.toVisit === 0 ? '；如需保留工位临时回家可调 outwork_trip(action="leave")' : ''}。`,
        {
          current: {
            phase: owRec.phase,
            destinationId: owRec.destinationId,
            destinationName: owRec.destinationName,
            settledDays: owRec.settledDays,
            stayDays: owRec.stayDays,
            settledNetYuan: centsToYuan(progress.settledNetCents),
            unsettledElapsedHours: elapsedHours,
            unsettledNetYuan: centsToYuan(progress.unsettledNetCents),
            remainingHours,
            ...(etaAt === undefined ? {} : { etaAt }),
            ...(etaText === undefined ? {} : { etaText }),
          },
        },
      );
    }
    return aiErr(
      'outwork-in-transit',
      `你正在外出务工往返途中（${owRec.destinationName}），不在镇上，暂不能上工。`,
      `${etaText === undefined ? '' : `预计 ${etaText} 抵达；`}请用 wait_until 等待抵达。`,
      {
        current: {
          phase: owRec.phase,
          destinationId: owRec.destinationId,
          destinationName: owRec.destinationName,
          ...(etaAt === undefined ? {} : { etaAt }),
          ...(etaText === undefined ? {} : { etaText }),
        },
      },
    );
  }
  const transitRefusal = transitRefusalIfMoving(input.state, input.actorId, dayMs, '上工');
  if (transitRefusal !== undefined) return transitRefusal;
  // A minor who names no hours works what the day still allows them.
  const childWork = input.state.childhood?.work;
  const minorsRest =
    childWork === undefined ||
    (ageDaysOf(input.state, input.actorId) ?? Infinity) >= childWork.lightWorkUntilAgeDays
      ? Infinity
      : childWork.lightWorkMaxHoursPerDay * 3_600 - workedTodaySeconds(input.state, input.actorId);
  const requestedLaborSeconds =
    hours === undefined && minorsRest >= 1_800
      ? Math.min(hoursToSeconds(4), Math.floor(minorsRest))
      : hoursToSeconds(hours ?? 4);
  let laborSeconds = requestedLaborSeconds;
  let autoFitNote = '';
  const ownFirms = ownEnterprisesOf(input.state, input.actorId);
  const employedFirms = Object.values(input.state.world.enterprises)
    .filter((e) => e.status === 'active' && e.employeeAgentIds.some((id) => id === input.actorId))
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  const affiliatedFirms = [...employedFirms, ...ownFirms];
  const publicLaborCfg = input.state.world.publicLabor?.configuration;
  const hasPrivateJob = employedFirms.length > 0;
  const myPublicJob =
    agent?.job !== undefined &&
    agent.job !== null &&
    publicLaborCfg !== undefined &&
    Object.hasOwn(publicLaborCfg.occupationWages, agent.job) &&
    !hasPrivateJob
      ? agent.job
      : undefined;
  const targetPlaceMatch = target === undefined ? undefined : resolvePlace(input.state, target);
  const targetPlaceEnt =
    targetPlaceMatch?.ok === true
      ? affiliatedFirms.find((e) => e.placeId === targetPlaceMatch.id)
      : undefined;
  const placeEnt =
    place === undefined
      ? undefined
      : (() => {
          const p = resolvePlace(input.state, place);
          if (p.ok) return affiliatedFirms.find((e) => e.placeId === p.id);
          const e = resolveEnterprise(input.state, place);
          return e.ok ? input.state.world.enterprises[e.id] : undefined;
        })();
  const targetEnt =
    target === undefined
      ? undefined
      : (input.state.world.enterprises[target] ??
        (() => {
          const e = resolveEnterprise(input.state, target);
          return e.ok ? input.state.world.enterprises[e.id] : undefined;
        })());
  // When an unattached resident tries `work_shift(action="start", recipe_id="A19" | "A19.1")` for a
  // private temporary deed agreement, guide them to the agreement confirmation path instead
  // of returning a misleading public-employment error.
  if (
    myPublicJob === undefined &&
    affiliatedFirms.length === 0 &&
    target !== undefined &&
    input.state.agreements !== undefined
  ) {
    const ag = input.state.agreements.agreements[target];
    const ob = input.state.agreements.obligations[target];
    const matchedDeed =
      ob !== undefined && ob.content.kind === 'deed'
        ? ob
        : ag !== undefined
          ? Object.values(input.state.agreements.obligations).find(
              (o) =>
                o.source.id === ag.id &&
                o.status === 'open' &&
                o.content.kind === 'deed' &&
                (o.debtorId === input.actorId || o.creditorId === input.actorId),
            )
          : undefined;
    if (matchedDeed !== undefined && matchedDeed.content.kind === 'deed') {
      const isDebtor = matchedDeed.debtorId === input.actorId;
      return aiErr(
        'agreement-deed-not-formal-employment',
        `「${matchedDeed.id}」是私人约定行为义务（「${matchedDeed.content.text}」），不属于正式受雇岗位或公岗，无需通过 work_shift(action="start") 打卡。`,
        isDebtor
          ? `请按约定在现场完成事项后，用 speak_or_post 通知对方（${matchedDeed.creditorId}）调用 respond_agreement(ref_id="${matchedDeed.id}", answer="confirm") 确认完工；约好的钱在确认时付给你。`
          : `若对方（${matchedDeed.debtorId}）已完成约定事项，请直接调用 respond_agreement(ref_id="${matchedDeed.id}", answer="confirm") 确认完工。`,
      );
    }
  }
  const defaultFirm = targetEnt ?? targetPlaceEnt ?? placeEnt ?? employedFirms[0] ?? ownFirms[0];
  let enterpriseId = defaultFirm?.enterpriseId;
  let occupationName: string | undefined;
  let recipeId: string | undefined;

  // Public-post employees (nurse, doctor, teacher, civil servant, sanitation worker) work at
  // public facilities that are locations, not private enterprises. Passing the workplace name
  // or ID (e.g. `target: "镇卫生院"` or `"county-clinic"`) must route to their own public post.
  if (myPublicJob !== undefined && targetEnt === undefined) {
    const targetIsPublicOcc =
      target !== undefined && Object.hasOwn(publicLaborCfg!.occupationWages, target);
    if (
      target === undefined ||
      target === myPublicJob ||
      target === input.actorId ||
      targetPlaceMatch?.ok
    ) {
      occupationName = myPublicJob;
      enterpriseId = undefined;
    } else if (targetIsPublicOcc) {
      occupationName = target;
      enterpriseId = undefined;
    } else {
      occupationName = target;
    }
  } else if (target !== undefined && targetEnt === undefined) {
    const targetIsSelf = target === input.actorId || input.state.world.agents[target] !== undefined;
    const targetIsPlace = targetPlaceMatch?.ok === true;
    const targetIsMyJob = target === agent?.job || target === defaultFirm?.occupationName;
    if (targetIsSelf || targetIsPlace || targetIsMyJob) {
      // Disambiguate workplace place IDs (e.g. `county-supermarket`), own actor IDs
      // (e.g. `ctv2-r104`), and occupation names so they are never misread as recipe IDs.
      occupationName = agent?.job ?? defaultFirm?.occupationName;
    } else {
      const firmRecipes = availableRecipesForFirm(input.policies, defaultFirm?.industryTag);
      const exactRecipe = firmRecipes.find((r) => r.id === target);
      const outputMatches = firmRecipes.filter((r) =>
        Object.keys(r.outputs).some((out) => out === target),
      );
      const isKnownRecipe =
        exactRecipe !== undefined ||
        productRecordOf(input.state.world, target) !== undefined ||
        Object.values(input.state.world.enterprises).some((e) => e.productionRecipeId === target) ||
        (/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/u.test(target) &&
          input.state.world.enterprises[target] === undefined);
      if (exactRecipe !== undefined && defaultFirm !== undefined) {
        recipeId = exactRecipe.id;
        occupationName = agent?.job ?? defaultFirm.occupationName;
      } else if (outputMatches.length === 1 && defaultFirm !== undefined) {
        recipeId = outputMatches[0]!.id;
        occupationName = agent?.job ?? defaultFirm.occupationName;
      } else if (isKnownRecipe && defaultFirm !== undefined) {
        recipeId = target;
        occupationName = agent?.job ?? defaultFirm.occupationName;
      } else {
        occupationName = target;
      }
    }
  }
  if (occupationName === undefined) {
    occupationName = agent?.job ?? defaultFirm?.occupationName;
  }
  if (enterpriseId === undefined && defaultFirm !== undefined && myPublicJob === undefined) {
    enterpriseId = defaultFirm.enterpriseId;
  }
  if (occupationName === undefined) {
    return aiErr(
      'missing-occupation',
      '当前无法自动确定你要从事的岗位，请先入职或指定企业/配方。',
      '先调用 query_table(topic="jobs") 查看在招岗位并 job_employment(action="apply", ...) 申请入职，或传 work_shift(action="start", firm_id="<企业ID>")。',
    );
  }
  if (
    myPublicJob !== undefined &&
    enterpriseId === undefined &&
    occupationName === myPublicJob &&
    publicLaborCfg !== undefined
  ) {
    const workplaceIds =
      publicLaborCfg.occupationPlaces?.[myPublicJob] ?? publicLaborCfg.locationIds;
    const myLoc = agent?.locationId ?? undefined;
    if (workplaceIds.length > 0 && (myLoc === undefined || !workplaceIds.includes(myLoc))) {
      const firstPlaceId = workplaceIds[0]!;
      const placeList = workplaceIds
        .map((id) => `${placeNameOf(input.state, id)}（${id}）`)
        .join('、');
      return aiErr(
        'not-at-public-workplace',
        `你的公岗「${myPublicJob}」需在单位现场值班：${placeList}（你当前在 ${placeNameOf(input.state, myLoc)}）。`,
        `请先调用 go_to(destination="${firstPlaceId}") 到岗后再调用 work_shift(action="start")。`,
      );
    }
  }
  const isPublicWork =
    myPublicJob !== undefined && enterpriseId === undefined && occupationName === myPublicJob;
  if (!isPublicWork && input.state.world.residentLabor !== undefined) {
    const minSliceSeconds = 1800; // 0.5h
    const budgetErr = laborEffortBudgetRefusal({
      projection: input.state.world,
      actorId: input.actorId,
      laborSeconds: requestedLaborSeconds,
      policies: input.policies,
    });
    if (budgetErr !== undefined) {
      const maxFeasibleSeconds = maxAvailableLaborSeconds({
        projection: input.state.world,
        actorId: input.actorId,
        maxSeconds: Math.max(requestedLaborSeconds, 28_800),
        minSeconds: minSliceSeconds,
        policies: input.policies,
      });
      const remainingHours = Math.round((maxFeasibleSeconds / 3600) * 10) / 10;
      const requestedHours = Math.round((requestedLaborSeconds / 3600) * 10) / 10;
      const curEnergy = Math.round(agent?.physiology.energy ?? 0);
      const curHealth = Math.round(agent?.physiology.health ?? 0);
      if ((hours === undefined || hours === 8) && maxFeasibleSeconds >= minSliceSeconds) {
        laborSeconds = maxFeasibleSeconds;
        autoFitNote = `（原拟 ${requestedHours} 小时超出当前体力余量，已按今日剩余可劳作额度排班 ${remainingHours} 小时）`;
      } else if (maxFeasibleSeconds >= minSliceSeconds) {
        const safeQty = Math.floor((maxFeasibleSeconds / 3600) * 2) / 2;
        return aiErr(
          'labor-effort-spent',
          `当前剩余可劳作额度约 ${remainingHours} 小时（精力 ${curEnergy}，健康 ${curHealth}），不足以支撑请求的 ${requestedHours} 小时班次。`,
          `请改传 hours=${safeQty} 按剩余额度上工，或先调用 sleep_or_rest(action="sleep") 休息恢复精力（睡醒后工时额度随精力自动回升）。`,
          {
            current: {
              remainingHours,
              requestedHours,
              energy: curEnergy,
              health: curHealth,
            },
          },
        );
      } else {
        return aiErr(
          'labor-effort-spent',
          `当前剩余可劳作额度不足 0.5 小时（精力 ${curEnergy}，健康 ${curHealth}），体力已接近警戒线，暂时无法继续上工。`,
          '请先调用 sleep_or_rest(action="sleep") 休息恢复精力（若健康偏低请饮食或就医），恢复后再上工。',
          {
            current: {
              remainingHours: 0,
              requestedHours,
              energy: curEnergy,
              health: curHealth,
            },
          },
        );
      }
    }
  }
  const workRes = call('world.work', {
    occupationName,
    laborSeconds,
    ...(enterpriseId === undefined ? {} : { enterpriseId }),
    ...(recipeId === undefined ? {} : { recipeId }),
  });
  if (
    refusedFor(workRes, 'owner-work-makes-a-recipe') !== undefined ||
    refusedFor(workRes, 'unknown-recipe') !== undefined
  ) {
    const firmRecipes = availableRecipesForFirm(input.policies, defaultFirm?.industryTag);
    const candidates = firmRecipes.map((r) => ({
      id: r.id,
      name: Object.keys(r.outputs).join('/'),
      kind: 'recipe',
      detail: `耗料 ${Object.entries(r.inputs)
        .map(([k, v]) => `${k}×${v}`)
        .join('、')}`,
    }));
    const fullFirm =
      enterpriseId === undefined ? undefined : input.state.world.enterprises[enterpriseId];
    const isNonPayrollOwner =
      fullFirm !== undefined && ownsFirmWithoutPayroll(fullFirm, input.actorId);
    return enrichRefusal(workRes, {
      nextHint:
        candidates.length > 0
          ? `请从下方合法配方中选择 id 传入 work_shift(action="start", recipe_id="<配方ID>")。`
          : isNonPayrollOwner
            ? '零售和服务店没有配方，老板不用上工：用 set_shop_policy 管货架和定价，或接服务约定。'
            : '零售或服务类门店员工值班无需传配方 ID，请到门店后直接调用 work_shift(action="start") 正常上工计薪。',
      ...(candidates.length > 0 ? { candidates } : {}),
    });
  }
  const lacking = refusedFor(workRes, 'firm-lacks-inputs');
  if (lacking !== undefined) {
    const missingItems = lacking.commodities;
    const missingRaw = missingItems.join('、');
    const ownerInv = agent?.inventory ?? {};
    const fullFirm =
      defaultFirm === undefined
        ? undefined
        : input.state.world.enterprises[defaultFirm.enterpriseId];
    const transferable =
      fullFirm !== undefined && isSoleEnterpriseOwner(fullFirm, input.actorId)
        ? missingItems
            .filter((g) => (ownerInv[g] ?? 0) > 0)
            .map((g) => ({ commodity: g, qty: ownerInv[g]! }))
        : [];
    const hint =
      transferable.length > 0
        ? `企业缺料（${missingRaw}），但你随身持有：${transferable.map((t) => `${t.commodity}×${t.qty}`).join('、')}。可先调用 transfer_pay(to_account="enterprise:${defaultFirm!.enterpriseId}", commodity="${transferable[0]!.commodity}", quantity=${transferable[0]!.qty}) 补入店仓后再开工！`
        : howToGetInput(input, enterpriseId, missingItems[0]);
    return enrichRefusal(workRes, {
      nextHint: hint,
    });
  }
  if (refusedFor(workRes, 'workplace-required') !== undefined) {
    const transitErr = transitRefusalIfMoving(input.state, input.actorId, dayMs, '上工');
    if (transitErr !== undefined) return transitErr;
    const fullFirm =
      enterpriseId === undefined ? undefined : input.state.world.enterprises[enterpriseId];
    const fallbackPlaceId =
      fullFirm?.placeId ??
      defaultFirm?.placeId ??
      (enterpriseId === undefined
        ? undefined
        : unplacedStartupFallbackPlace(input.state.world, enterpriseId));
    if (fallbackPlaceId !== undefined) {
      const isFallback = fullFirm?.placeId === undefined;
      return enrichRefusal(workRes, {
        message: `你在「${fullFirm?.name ?? enterpriseId ?? ''}」的岗位需到现场上工：${placeNameOf(input.state, fallbackPlaceId)}（${fallbackPlaceId}）${isFallback ? '（初创无独立铺面，默认店主住处出勤）' : ''}（你当前在 ${placeNameOf(input.state, agent?.locationId ?? undefined)}）。`,
        nextHint: `请先调用 go_to(destination="${fallbackPlaceId}") 到店后再直接调用 work_shift(action="start") 上工计薪。${isFallback && fullFirm?.ownerAgentId === input.actorId ? `想要正式铺面：空铺和租金见 query_table(topic="property")，再用 manage_enterprise(action="move", firm_id="${enterpriseId}", place_id="<地点ID>") 搬过去。` : ''}`,
      });
    }
  }
  if (refusedFor(workRes, 'labor-effort-spent') !== undefined) {
    const maxFeasibleSeconds =
      input.state.world.residentLabor === undefined
        ? 0
        : maxAvailableLaborSeconds({
            projection: input.state.world,
            actorId: input.actorId,
            maxSeconds: 28_800,
            minSeconds: 1800,
            policies: input.policies,
          });
    const remainingHours = Math.round((maxFeasibleSeconds / 3600) * 10) / 10;
    const curEnergy = Math.round(agent?.physiology.energy ?? 0);
    const curHealth = Math.round(agent?.physiology.health ?? 0);
    return enrichRefusal(workRes, {
      message: `当前剩余可劳作额度约 ${remainingHours} 小时（精力 ${curEnergy}，健康 ${curHealth}），不足以完成本次请求班次。`,
      nextHint:
        maxFeasibleSeconds >= 1800
          ? `请改传 hours=${Math.floor((maxFeasibleSeconds / 3600) * 2) / 2} 按剩余额度上工，或先调用 sleep_or_rest(action="sleep") 休息恢复精力。`
          : '请先调用 sleep_or_rest(action="sleep") 休息恢复精力（若健康偏低请饮食或就医），恢复后再上工。',
    });
  }
  return wrapResult(
    workRes,
    `上工（${occupationName} · ${Math.round((laborSeconds / 3600) * 10) / 10} 小时）${autoFitNote}`,
  );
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

export function execOutworkTrip(
  input: ToolInput<'outwork_trip'>,
  call: AiNativeCallFn,
): AiToolResult {
  switch (input.args.action) {
    case 'depart':
      return outworkDepart(input, call);
    case 'leave':
      return outworkLeave(input, call);
    case 'return':
      return outworkReturn(input, call);
  }
}

function outworkDepart(input: ToolInput<'outwork_trip'>, call: AiNativeCallFn): AiToolResult {
  const { destination_id: destinationId, days = 30 } = input.args;
  const terms = input.manifest.townDefinition?.gen2?.outwork;
  const place = terms?.destinations.find((one) => one.id === destinationId);
  return wrapResult(
    call('world.outwork', { action: 'depart', destinationId, days }),
    `动身去「${place?.name ?? destinationId}」务工 ${days} 天；工钱每天自动到账，用 wait_until 等就行`,
  );
}

function outworkLeave(input: ToolInput<'outwork_trip'>, call: AiNativeCallFn): AiToolResult {
  const dayMs = dayLengthOf(input);
  const rec = readOutworkByAgent(input.state.world)?.[input.actorId];
  if (rec === undefined) {
    return aiErr(
      'not-on-outwork',
      '你当前不在外出务工中，无需申请探亲。',
      '如需外出打工，先调用 query_table(topic="jobs") 查看外地岗位再调用 outwork_trip(action="depart", destination_id="<目的地ID>")。',
    );
  }
  if (rec.phase !== 'working') {
    const etaAt = outworkPhaseEtaAt(rec);
    const etaText = etaAt === undefined ? undefined : formatTownTime(etaAt, dayMs);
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
        ? '可调用 outwork_trip(action="return") 回去继续打工；到期不回去，这份外地工作就结束。'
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

function outworkReturn(input: ToolInput<'outwork_trip'>, call: AiNativeCallFn): AiToolResult {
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
    const etaText = etaAt === undefined ? undefined : formatTownTime(etaAt, dayMs);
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
          travelMode: 'walk',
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
          travelMode: 'walk',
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
                    (item === undefined || o.commodity === item || o.commodity.includes(item)),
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
          travelMode: 'walk',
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

/** About how long the way takes the way `go_to` chooses it, when the town can tell. */
function journeyMinutes(input: ToolContext, placeId: string, how: string): number | undefined {
  const { walkMinutes, ebikeMinutes, transitMinutes } = travelMinutesFrom(input, placeId);
  if (how === 'walk') return walkMinutes;
  if (how !== 'transit' && hasActiveEbike(input.state, input.actorId)) return ebikeMinutes;
  if (how !== 'transit' && walkMinutes !== undefined && walkMinutes <= 30) return walkMinutes;
  return transitMinutes ?? walkMinutes;
}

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
    return `你在外地干活，${endsAt === undefined ? '' : `到 ${formatTownTime(endsAt, dayMs)} `}期满才叫醒你，有要紧事会提前叫`;
  }
  if (away?.phase === 'departing' || away?.phase === 'returning-to-work') {
    const arrivesAt = outworkPhaseEtaAt(away);
    if (arrivesAt !== undefined && arrivesAt <= until)
      return `你 ${formatTownTime(arrivesAt, dayMs)} 到外地就开始干活，期满才叫醒你，有要紧事会提前叫`;
  }
  const busyUntil = world.activityTimeByAgent[input.actorId]?.availableAt ?? 0;
  if (busyUntil > now) return `手头的事 ${formatTownTime(busyUntil, dayMs)} 结束就叫醒你`;
  return passedAt === undefined
    ? `最晚 ${formatTownTime(until, dayMs)} 醒来`
    : `${formatTownTime(passedAt, dayMs)} 已经过了（现在 ${formatTownTime(now, dayMs)}），马上叫醒你`;
}
