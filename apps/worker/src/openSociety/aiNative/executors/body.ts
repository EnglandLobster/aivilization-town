/**
 * Executors of what a body needs: `eat_or_use`, `sleep_or_rest` and `health_or_study`.
 */
import {
  commerceFreedomStateOf,
  commoditySatietyRecovery,
  residentStudyPlace,
} from '@aivilization/world';
import { foodOfTheHome, mealFromFamily } from '../../household/homeTable';
import { legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { schoolingText } from '../../schooling';
import type { OpenSocietyState } from '../../types';
import {
  aiErr,
  aiOk,
  type AiToolResult,
  centsToYuan,
  enrichRefusal,
  formatTownTime,
  placeNameOf,
  refusedFor,
  residentNameOf,
  resolvePlace,
} from '../selfHeal';
import { outsideAskCents } from '../sourcing';
import { travelMinutesFrom } from '../travelFacts';
import {
  type AiNativeCallFn,
  dayLengthOf,
  defaultSleepSeconds,
  featureCall,
  firstEdibleInInventory,
  foodOffersHere,
  foodOffersInTown,
  GENERIC_FOOD_WORDS,
  hoursToSeconds,
  ownShopsWith,
  type ToolContext,
  type ToolInput,
  transitRefusalIfMoving,
  wrapResult,
} from './shared';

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
    ) || /(煮|炒|炖|蒸|做|热).*(面|饭|粥|菜|粉|蛋|肉|豆腐)/u.test(target)
  );
}

function pickHomeCookingIngredient(input: ToolContext, dish: string): string | undefined {
  const inv = input.state.world.agents[input.actorId]?.inventory ?? {};
  const preferenceOrder = dish.includes('面')
    ? ['挂面', '面粉', '大米']
    : dish.includes('饭') || dish.includes('粥')
      ? ['大米', '面粉', '挂面']
      : ['面粉', '大米', '挂面', '蔬菜', '鸡蛋', '豆腐', '猪肉'];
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
  const target = input.args.item;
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
          ? (firstEdibleInInventory(input) ?? foodOfTheHome(input, input.actorId)[0]?.commodity)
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
  const atTheTable = foodOfTheHome(input, input.actorId).find(
    (one) => one.commodity === commodityName,
  );
  const eatQty = resolveEatOrConsumeQuantity(
    (myInv[commodityName] ?? 0) > 0 ? myInv[commodityName]! : (atTheTable?.quantity ?? 0),
    quantity,
    true,
  );
  const family = mealFromFamily(input, input.actorId, commodityName, eatQty);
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
  return wrapResult(
    res,
    family === undefined
      ? effectLine
      : `${effectLine}（家里${residentNameOf(input.state, family.holderId, input.manifest)}的）`,
  );
}

export function execSleepOrRest(
  input: ToolInput<'sleep_or_rest'>,
  call: AiNativeCallFn,
): AiToolResult {
  const { action, hours, venue_id: venue } = input.args;
  switch (action) {
    case 'sleep': {
      const dayMs = dayLengthOf(input);
      const durationSeconds =
        hours === undefined ? defaultSleepSeconds(input.state, dayMs) : Math.round(hours * 3_600);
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
    case 'play':
      return (
        tryCustomVenueOrCardLive(input, 'play', venue, hours) ??
        aiErr(
          'venue-not-found',
          `没有叫「${venue}」的收费场馆，你手上也没有这张次卡。`,
          '开着的场馆和你的次卡见 query_table(topic="market")。',
        )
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
      const year = input.policies.educationSystem?.examCycleDurationMs;
      const { now } = input.state.world.clock;
      const told =
        year === undefined
          ? ''
          : `，${formatTownTime((Math.floor(now / year) + 1) * year, dayLengthOf(input))} 放榜，照样上课就是`;
      const result = call('world.apply_exam', { targetLevel: level });
      const stands = schoolingText(input.state.world, input.actorId, input.policies, true);
      if (refusedFor(result, 'exam-score-short') !== undefined && stands !== undefined)
        return enrichRefusal(result, {
          nextHint: `${stands}；学校见 query_table(topic="places")。`,
        });
      return wrapResult(result, `报考 ${level} 级考试${told}`);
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
  const stands = schoolingText(state.world, actorId, input.policies, true);
  return wrapResult(
    result,
    `学习 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时${stands === undefined ? '' : `。开课时${stands}`}`,
  );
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
