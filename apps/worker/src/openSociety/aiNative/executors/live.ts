/**
 * Executors for `ai.go`, `ai.live`, and `ai.habit`.
 */
import { legalCapacityOf } from '../../lifeCourse/legalCapacity';
import {
  commerceFreedomStateOf,
  commoditySatietyRecovery,
  laborEffortBudgetRefusal,
  maxAvailableLaborSeconds,
  outworkAccruedProgress,
  outworkPhaseEtaAt,
  ownsFirmWithoutPayroll,
  readOutworkByAgent,
  residentStudyPlace,
  unplacedStartupFallbackPlace,
} from '@aivilization/world';
import {
  aiErr,
  aiOk,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  formatTownTime,
  placeNameOf,
  resolveEnterprise,
  resolvePlace,
  resolveResident,
  yuanToCents,
  type AiToolResult,
} from '../selfHeal';
import {
  availableRecipesForFirm,
  buildBodyTravelRule,
  defaultSleepSeconds,
  featureCall,
  firstEdibleInInventory,
  foodOffersHere,
  GENERIC_FOOD_WORDS,
  hoursOrSecondsToSeconds,
  isSoleEnterpriseOwner,
  normalizeClockText,
  num,
  ownEnterprisesOf,
  str,
  transitRefusalIfMoving,
  wrapResult,
  type AiNativeCallFn,
  type ExecuteAiNativeInput,
} from './shared';

export function execGo(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const toRaw = str(input.args, 'to');
  if (toRaw === undefined) {
    return aiErr(
      'missing-destination',
      '缺少目的地参数 to。',
      '先调用 query_table(topic="places") 查看地点，再调用 go_to(destination="<地点ID或居民ID>")。',
    );
  }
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
        excludeDeceased: true,
        manifest: input.manifest,
      });
      if (personMatch.ok) {
        targetPlaceId = input.state.world.agents[personMatch.id]?.locationId ?? undefined;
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
    return aiOk('go', { alreadyHere: true, placeId: targetPlaceId, placeName: targetName }, [
      `你已经在 ${targetName} 了，无需再走。`,
    ]);
  }

  const how = str(input.args, 'how') ?? 'auto';
  const maxFareYuan = num(input.args, 'maxFareYuan');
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
      const journey =
        res.data !== null && typeof res.data === 'object'
          ? (res.data as { readonly transit?: { readonly arrivesAt?: number } }).transit
          : undefined;
      const arrivesAt = journey?.arrivesAt;
      if (typeof arrivesAt === 'number' && arrivesAt > input.state.world.clock.now) {
        const mins = Math.max(1, Math.ceil((arrivesAt - input.state.world.clock.now) / 60_000));
        const etaText = formatTownTime(arrivesAt, dayMs);
        return wrapResult(
          'go',
          res,
          `已出发前往 ${targetName}（${targetPlaceId}），路途约 ${mins} 分钟，预计 ${etaText} 到达；当前仍在路上，请先 wait 至到达时间（或到达时自动唤醒）后再执行店内动作。`,
        );
      }
      return wrapResult(
        'go',
        res,
        `已出发前往 ${targetName}（${targetPlaceId}，${how}）；当前仍在途中，请先 wait 等待到达唤醒后再执行店内动作。`,
      );
    }
    return wrapResult('go', res, `出发前往 ${targetName}（${how}）`);
  }
  const res = call('world.move', { targetLocationId: targetPlaceId });
  return wrapResult('go', res, `前往 ${targetName}`);
}

function tryCustomVenueOrCardLive(
  input: ExecuteAiNativeInput,
  mode: 'consume' | 'play' | 'study',
  target: string | undefined,
  place: string | undefined,
  quantity: number | undefined,
): AiToolResult | undefined {
  const freedom = commerceFreedomStateOf(input.state.world);
  if (freedom === undefined) return undefined;
  if (target !== undefined && input.hooks?.onRedeemPrepaidCard !== undefined) {
    const cardId = target.startsWith('card:') ? target.slice(5).trim() : target;
    if (freedom.bundles.cards[cardId] !== undefined) {
      return input.hooks.onRedeemPrepaidCard({
        state: input.state,
        actorId: input.actorId,
        cardId,
        uses: Math.max(1, Math.round(quantity ?? 1)),
        requestId: input.requestId,
      });
    }
  }
  if (input.hooks?.onBookCustomVenue === undefined) return undefined;
  const activeVenues = Object.values(freedom.venues.venues).filter((v) => v.active);
  if (activeVenues.length === 0) return undefined;
  const placeMatch = place === undefined ? undefined : resolvePlace(input.state, place);
  const placeId = placeMatch?.ok ? placeMatch.id : place;
  const strippedTarget = target?.startsWith('venue:') ? target.slice(6).trim() : target;
  const matched =
    strippedTarget === undefined
      ? undefined
      : (freedom.venues.venues[strippedTarget] ??
        activeVenues.find((v) => v.serviceLabel === strippedTarget) ??
        activeVenues.find((v) => v.serviceLabel.includes(strippedTarget)));
  if (matched === undefined) return undefined;
  const payee = freedom.venuePayees[matched.venueId];
  const ent = payee?.kind === 'enterprise' ? input.state.world.enterprises[payee.id] : undefined;
  const venuePlaceId = ent?.placeId ?? matched.premisesId;
  const myPlaceId = input.state.world.agents[input.actorId]?.locationId;
  if (
    input.state.world.locations[venuePlaceId] !== undefined &&
    myPlaceId !== undefined &&
    myPlaceId !== venuePlaceId &&
    (placeId === undefined || placeId === venuePlaceId)
  ) {
    return aiErr(
      'not-at-venue',
      `体验「${matched.serviceLabel}」需要到店：该场地在 ${placeNameOf(input.state, venuePlaceId)}（你当前在 ${placeNameOf(input.state, myPlaceId ?? undefined)}）。`,
      `请先调用 go_to(destination="${venuePlaceId}") 到店后再调用 work_shift(action="${mode}", recipe_id="${matched.venueId}")。`,
    );
  }
  const stayMinutes =
    quantity === undefined
      ? 60
      : quantity <= 4
        ? Math.max(15, Math.round(quantity * 60))
        : Math.max(15, Math.min(240, Math.round(quantity)));
  return input.hooks.onBookCustomVenue({
    state: input.state,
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
  state: ExecuteAiNativeInput['state'],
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

function pickHomeCookingIngredient(input: ExecuteAiNativeInput, dish: string): string | undefined {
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

function executeConsume(
  input: ExecuteAiNativeInput,
  call: AiNativeCallFn,
  target: string,
  place: string | undefined,
  quantity: number | undefined,
  agent: ExecuteAiNativeInput['state']['world']['agents'][string] | undefined,
): AiToolResult {
  const venueOrCard = tryCustomVenueOrCardLive(input, 'consume', target, place, quantity);
  if (venueOrCard !== undefined) return venueOrCard;
  const avail = agent?.inventory[target] ?? 0;
  const sat = commoditySatietyRecovery(
    input.state.world,
    input.policies.satietyRecoveryByCommodity,
    target,
    input.policies.useSpace,
  );
  const qty = resolveEatOrConsumeQuantity(avail, quantity, sat !== undefined && sat > 0);
  const res = call('world.consume', { commodityName: target, quantity: qty });
  if (!res.ok && String(res.error ?? '').includes('is not a final good')) {
    if (sat !== undefined && sat > 0) {
      const { atHome, homeId } = isAtOwnHome(input.state, input.actorId);
      if (atHome) {
        const eatRes = call('world.eat', { commodityName: target, quantity: qty });
        if (eatRes.ok) {
          return wrapResult('live', eatRes, `在家用 ${target} ×${qty} 简易做饭进食`);
        }
      } else {
        const goHint =
          homeId === undefined ? '先回住处' : `先调用 go_to(destination="${homeId}") 回家`;
        return aiErr(
          'raw-ingredient-cook-at-home',
          `「${target}」是可烹饪食材而非即食日用品，不在家中无法直接烹饪使用。`,
          `${goHint}，再用 eat_or_use(item="${target}", quantity=${qty}) 简易做饭吃；或在附近餐馆买现成熟食。`,
        );
      }
    }
  }
  if (isMedicineTarget(target)) {
    if (!res.ok && String(res.error ?? '').startsWith('insufficient ')) {
      return enrichRefusal('live', res.error ?? 'insufficient', res.data, {
        nextHint:
          '你随身库存没有「药品」；可先调用 query_table(topic="market", filter_target="药品") 购买后再服用（eat_or_use(item="药品") 或 eat_or_use(item="药品")），或前往镇卫生院（county-clinic）调用 health_or_study(action="doctor") 就医。',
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
      return wrapResult('live', res, effectText);
    }
  }
  return wrapResult('live', res, `使用 ${target} ×${qty}`);
}

export function execLive(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const act = str(input.args, 'act');
  const target = str(input.args, 'target');
  const quantity = num(input.args, 'quantity');
  const place = str(input.args, 'place');
  const note = str(input.args, 'note');
  if (act === undefined) {
    return aiErr('missing-act', '缺少 act 参数。', '例如 eat_or_use(item="大米", quantity=1)。');
  }
  const dayMs = input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);
  const agent = input.state.world.agents[input.actorId];

  switch (act) {
    case 'eat': {
      const myInv = input.state.world.agents[input.actorId]?.inventory ?? {};
      const { atHome, homeId } = isAtOwnHome(input.state, input.actorId);
      const hasLiteralTarget = target !== undefined && (myInv[target] ?? 0) > 0;
      const isGenericTarget = target !== undefined && GENERIC_FOOD_WORDS.has(target);
      const dishAlias =
        target !== undefined && !hasLiteralTarget && !isGenericTarget && isCookedDishAlias(target);
      const homeCookIngredient =
        dishAlias && atHome ? pickHomeCookingIngredient(input, target) : undefined;
      const commodityName =
        homeCookIngredient !== undefined
          ? homeCookIngredient
          : hasLiteralTarget
            ? target
            : target === undefined || isGenericTarget
              ? firstEdibleInInventory(input)
              : target;
      if (commodityName === undefined) {
        const hereFood = foodOffersHere(input);
        return aiErr(
          'no-food-available',
          '你随身库存没有可食用的食物。',
          hereFood.length > 0
            ? `你当前所在地点有现货食物可买，请先 market_buy(item_or_offer_id="${hereFood[0]!.id}", quantity=1) 买到手再吃。`
            : '先调用 query_table(topic="market") 查看附近食物并 market_buy(item_or_offer_id="大米", quantity=1) 购买后再吃。',
          hereFood.length > 0 ? { candidates: hereFood } : undefined,
        );
      }
      if (isMedicineTarget(commodityName)) {
        return executeConsume(input, call, commodityName, place, quantity, agent);
      }
      const eatQty = resolveEatOrConsumeQuantity(myInv[commodityName] ?? 0, quantity, true);
      if (commodityName === '面粉' && !atHome && (myInv['面粉'] ?? 0) > 0) {
        const goHint =
          homeId === undefined ? '先回住处' : `先调用 go_to(destination="${homeId}") 回家`;
        return aiErr(
          'raw-ingredient-cook-at-home',
          `「面粉」是生食材，需回家做饭后才能食用。`,
          `${goHint}，再调用 eat_or_use(item="面粉", quantity=${eatQty}) 简易做饭吃，或在附近餐馆买现成熟食。`,
        );
      }
      const res = call('world.eat', { commodityName, quantity: eatQty });
      if (
        !res.ok &&
        String(res.error ?? '').startsWith('missing satiety recovery') &&
        (myInv[commodityName] ?? 0) > 0
      ) {
        const consumed = executeConsume(input, call, commodityName, place, quantity, agent);
        if (consumed.ok) return consumed;
      }
      if (!res.ok && String(res.error ?? '').startsWith('insufficient ')) {
        const isPlace = Object.values(input.state.world.locations).some(
          (l) => l.name === commodityName || l.locationId === commodityName,
        );
        const ownOffersForItem = Object.values(input.state.world.residentCommerce?.offers ?? {})
          .filter(
            (o) =>
              o.active &&
              o.commodity === commodityName &&
              (o.sellerId === input.actorId ||
                (o.sellerAccount?.kind === 'enterprise' &&
                  (() => {
                    const firm = input.state.world.enterprises[o.sellerAccount.id];
                    return firm !== undefined && isSoleEnterpriseOwner(firm, input.actorId);
                  })())),
          )
          .sort((a, b) => a.id.localeCompare(b.id, 'en'));
        if (dishAlias && !atHome) {
          const carryIng = pickHomeCookingIngredient(input, target);
          const readyToEat =
            carryIng !== undefined && !RAW_COOKING_STAPLES.has(carryIng) ? carryIng : undefined;
          const goHint =
            homeId === undefined ? '先回住处' : `先调用 go_to(destination="${homeId}") 回家`;
          const hereFood = foodOffersHere(input);
          return enrichRefusal('live', res.error ?? 'insufficient', res.data, {
            nextHint:
              readyToEat !== undefined
                ? `「${target}」需在家烹饪；你随身有可直接食用的「${readyToEat}」，可调 eat_or_use(item="${readyToEat}")，或${goHint}做饭。`
                : carryIng !== undefined
                  ? `「${target}」是成品菜名，你随身有生食材「${carryIng}」；生食材需回家做饭吃（${goHint}，再调 eat_or_use(item="${carryIng}")），或在附近餐馆买现成熟食。`
                  : `你随身库存没有「${target}」；${hereFood.length > 0 ? `可先 market_buy(item_or_offer_id="${hereFood[0]!.id}", quantity=1) 买到手再吃。` : '请先调用 query_table(topic="market") 买食物后再吃。'}`,
            ...(hereFood.length > 0 ? { candidates: hereFood } : {}),
          });
        }
        const hereFood = foodOffersHere(input);
        return enrichRefusal('live', res.error ?? 'insufficient', res.data, {
          nextHint: isPlace
            ? `「${commodityName}」是地点/店铺名称，不是食物；若在店里吃饭请先 market_buy(item_or_offer_id="<商品名>", quantity=1) 买到手再调用 eat_or_use(item="<商品名>")。`
            : ownOffersForItem.length > 0
              ? `你随身库存没有「${commodityName}」，但你自家店里有在售挂单（${ownOffersForItem[0]!.id}）；不能购买自己挂单，如需自用请先 market_sell(action="withdraw", offer_id="${ownOffersForItem[0]!.id}") 撤下取用。`
              : hereFood.length > 0
                ? `你随身库存没有「${commodityName}」；若在店里请先 market_buy(item_or_offer_id="${hereFood[0]!.id}", quantity=1) 买到手再吃。`
                : `你随身库存没有「${commodityName}」；请先调用 query_table(topic="market") 买到手再调用 eat_or_use(...)。`,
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
      return wrapResult('live', res, effectLine);
    }
    case 'consume': {
      if (target === undefined) {
        return aiErr(
          'missing-commodity',
          '使用物品需要指定 target（商品名）。',
          '例如 eat_or_use(item="日用品", quantity=1)。',
        );
      }
      return executeConsume(input, call, target, place, quantity, agent);
    }
    case 'sleep': {
      const numericTarget =
        quantity === undefined && target !== undefined && /^\d+(?:\.\d+)?$/u.test(target)
          ? Number(target)
          : undefined;
      const durInput = quantity ?? numericTarget;
      const durationSeconds =
        durInput === undefined
          ? defaultSleepSeconds(input.state, dayMs)
          : hoursOrSecondsToSeconds(durInput, defaultSleepSeconds(input.state, dayMs));
      return wrapResult(
        'live',
        call('world.sleep', { durationSeconds }),
        `休息 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`,
      );
    }
    case 'wake': {
      const restState = input.state.world.residentRest;
      const activeId = restState?.activeByActor[input.actorId];
      const session = activeId === undefined ? undefined : restState?.sessions[activeId];
      if (session === undefined) {
        return aiOk('live', { alreadyAwake: true, status: 'awake' }, [
          '你当前已经处于清醒状态，无需再次唤醒。',
        ]);
      }
      return wrapResult(
        'live',
        call('world.stop_rest', { id: session.id, expectedRevision: session.revision }),
        '已结束当前休息并清醒',
      );
    }
    case 'doctor': {
      const transitRefusal = transitRefusalIfMoving(
        input.state,
        input.actorId,
        dayMs,
        'live',
        '就医',
      );
      if (transitRefusal !== undefined) return transitRefusal;
      const durationSeconds = hoursOrSecondsToSeconds(quantity, 3600);
      return wrapResult(
        'live',
        call('world.doctor', { durationSeconds }),
        `就医 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`,
      );
    }
    case 'study': {
      const venueOrCard = tryCustomVenueOrCardLive(input, 'study', target, place, quantity);
      if (venueOrCard !== undefined) return venueOrCard;
      const transitRefusal = transitRefusalIfMoving(
        input.state,
        input.actorId,
        dayMs,
        'live',
        '进修学习',
      );
      if (transitRefusal !== undefined) return transitRefusal;
      const studyPlaceIds = Object.keys(input.state.world.locations)
        .filter((id) => residentStudyPlace(input.state.world, id))
        .sort((a, b) => a.localeCompare(b, 'en'));
      const fallbackStudyIds =
        studyPlaceIds.length > 0
          ? studyPlaceIds
          : Object.values(input.state.world.locations)
              .filter((l) => l.kind === 'education')
              .map((l) => String(l.locationId))
              .sort((a, b) => a.localeCompare(b, 'en'));
      const studyCandidates = fallbackStudyIds.map((id) => ({
        id,
        name: placeNameOf(input.state, id),
        kind: 'place' as const,
        detail: '教学场所，到店后调用 health_or_study(action="study") 进修',
      }));
      const myLoc = agent?.locationId ?? undefined;
      const targetPlaceRef = target === undefined ? undefined : resolvePlace(input.state, target);
      if (
        targetPlaceRef?.ok &&
        fallbackStudyIds.includes(targetPlaceRef.id) &&
        myLoc !== targetPlaceRef.id
      ) {
        return aiErr(
          'not-at-study-location',
          `你当前在 ${placeNameOf(input.state, myLoc)}，需先前往 ${placeNameOf(input.state, targetPlaceRef.id)}（${targetPlaceRef.id}）才能上课进修。`,
          `请先调用 go_to(destination="${targetPlaceRef.id}") 到达后再调用 health_or_study(action="study")。`,
          { candidates: studyCandidates },
        );
      }
      const capacity = legalCapacityOf(input.state, input.actorId);
      const defaultStudySeconds =
        capacity === 'everyday' || capacity === 'everyday-and-work' ? 10_800 : 7_200;
      const durationSeconds = hoursOrSecondsToSeconds(quantity, defaultStudySeconds);
      const studyRes = call('world.study', { durationSeconds });
      if (
        !studyRes.ok &&
        (String(studyRes.error ?? '').includes('actual-scenario-course-location-required') ||
          String(studyRes.error ?? '').includes('study-requires-teaching-station'))
      ) {
        const firstId = fallbackStudyIds[0];
        const placesDesc =
          fallbackStudyIds.length > 0
            ? fallbackStudyIds.map((id) => `${placeNameOf(input.state, id)}（${id}）`).join('、')
            : '暂无可用教学场所';
        const missingTargetNote =
          target !== undefined && !targetPlaceRef?.ok
            ? `（本镇不存在名为「${target}」的学校地点）`
            : '';
        return enrichRefusal(
          'live',
          studyRes.error ?? 'actual-scenario-course-location-required',
          studyRes.data,
          {
            message: `当前所在地点（${placeNameOf(input.state, myLoc)}）不能直接进修${missingTargetNote}；请前往本镇教学场所：${placesDesc}。`,
            nextHint:
              firstId !== undefined
                ? `请先调用 go_to(destination="${firstId}") 到达教学场所后再直接调用 health_or_study(action="study")（无需传不存在的学校名）。`
                : '请先调用 query_table(topic="places") 查看地点列表。',
            ...(studyCandidates.length > 0 ? { candidates: studyCandidates } : {}),
          },
        );
      }
      return wrapResult(
        'live',
        studyRes,
        `学习 ${Math.round((durationSeconds / 3600) * 10) / 10} 小时`,
      );
    }
    case 'exam': {
      const parsedLevel =
        target !== undefined && /^\d+$/u.test(target) ? Number.parseInt(target, 10) : undefined;
      const targetLevel = parsedLevel ?? (agent?.educationLevel ?? 0) + 1;
      return wrapResult(
        'live',
        call('world.apply_exam', { targetLevel: Math.min(5, Math.max(1, targetLevel)) }),
        `报考 ${Math.min(5, Math.max(1, targetLevel))} 级考试`,
      );
    }
    case 'work': {
      const owRec = readOutworkByAgent(input.state.world)?.[input.actorId];
      if (owRec !== undefined && owRec.phase !== 'on-leave') {
        const now = input.state.world.clock.now;
        const etaAt = outworkPhaseEtaAt(owRec);
        const etaText = etaAt === undefined ? undefined : formatTownTime(etaAt, dayMs);
        if (owRec.phase === 'working') {
          const progress = outworkAccruedProgress(owRec, now);
          const elapsedHours = Math.round((progress.unsettledElapsedMs / 3_600_000) * 10) / 10;
          const remainingHours = Math.round((progress.remainingWorkMs / 3_600_000) * 10) / 10;
          return aiErr(
            'outwork-already-working',
            `你正在外地「${owRec.destinationName}」自动打工中，无需每天手动调用 work_shift(action="start")。已结 ${owRec.settledDays}/${owRec.stayDays} 天（累计到手 ${centsToYuan(progress.settledNetCents)} 元）；本周期已继续干了 ${elapsedHours} 小时（按比例约可结算 ${centsToYuan(progress.unsettledNetCents)} 元），距期满自动返乡还剩约 ${remainingHours} 小时${etaText === undefined ? '' : `（预计 ${etaText}）`}。`,
            '请用 wait 继续外地务工（工钱按日自动入账）；如需提前回镇（如投票、照料家人），调用 outwork_trip(action="return") 会按已干时间比例自动结算工钱并返程；如需保留工位临时回家可调 outwork_trip(action="leave")。',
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
          `你正在外出务工往返途中（${owRec.destinationName} · 阶段 ${owRec.phase}），不在镇上，暂不能上工。`,
          `${etaText === undefined ? '' : `预计 ${etaText} 抵达；`}请用 wait 等待抵达。`,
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
      const transitRefusal = transitRefusalIfMoving(
        input.state,
        input.actorId,
        dayMs,
        'live',
        '上工',
      );
      if (transitRefusal !== undefined) return transitRefusal;
      const requestedLaborSeconds = hoursOrSecondsToSeconds(quantity, 14_400);
      let laborSeconds = requestedLaborSeconds;
      let autoFitNote = '';
      const ownFirms = ownEnterprisesOf(input.state, input.actorId);
      const employedFirms = Object.values(input.state.world.enterprises)
        .filter(
          (e) => e.status === 'active' && e.employeeAgentIds.some((id) => id === input.actorId),
        )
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
              ? `请按约定在现场完成事项后，用 say 通知对方（${matchedDeed.creditorId}）调用 respond_agreement(ref_id="${matchedDeed.id}", answer="confirm") 确认完工；约定报酬会在到期后自动结算（或由对方提前 pay）。`
              : `若对方（${matchedDeed.debtorId}）已完成约定事项，请直接调用 respond_agreement(ref_id="${matchedDeed.id}", answer="confirm") 确认完工。`,
          );
        }
      }
      const defaultFirm =
        targetEnt ?? targetPlaceEnt ?? placeEnt ?? employedFirms[0] ?? ownFirms[0];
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
        const targetIsSelf =
          target === input.actorId || input.state.world.agents[target] !== undefined;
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
            Object.values(input.state.world.enterprises).some(
              (e) =>
                e.productionRecipeId === target ||
                (e.productionLines ?? []).some(
                  (line) => line.lineId === target || line.recipeId === target,
                ),
            ) ||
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
      if (
        occupationName === undefined &&
        note !== undefined &&
        !note.includes(' ') &&
        note.length <= 24
      ) {
        occupationName = note;
      }
      if (enterpriseId === undefined && defaultFirm !== undefined && myPublicJob === undefined) {
        enterpriseId = defaultFirm.enterpriseId;
      }
      if (occupationName === undefined) {
        return aiErr(
          'missing-occupation',
          '当前无法自动确定你要从事的岗位，请先入职或指定岗位名称。',
          '先调用 query_table(topic="jobs") 查看在招岗位并 job_employment(action="apply", ...) 申请入职，或传 target:"<岗位名>"。',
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
          if (
            (quantity === undefined || quantity === 8 || quantity === 28_800) &&
            maxFeasibleSeconds >= minSliceSeconds
          ) {
            laborSeconds = maxFeasibleSeconds;
            autoFitNote = `（原拟 ${requestedHours} 小时超出当前体力余量，已按今日剩余可劳作额度排班 ${remainingHours} 小时）`;
          } else if (maxFeasibleSeconds >= minSliceSeconds) {
            const safeQty = Math.floor((maxFeasibleSeconds / 3600) * 2) / 2;
            return aiErr(
              'insufficient-labor-effort-budget',
              `当前剩余可劳作额度约 ${remainingHours} 小时（精力 ${curEnergy}，健康 ${curHealth}），不足以支撑请求的 ${requestedHours} 小时班次。`,
              `请改传 quantity:${safeQty} 按剩余额度上工，或先调用 sleep_or_rest(action="sleep") 休息恢复精力（睡醒后工时额度随精力自动回升）。`,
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
              'insufficient-labor-effort-budget',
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
        !workRes.ok &&
        (String(workRes.error ?? '').includes('owner-work-makes-a-recipe') ||
          String(workRes.error ?? '').startsWith('unknown-recipe:'))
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
        return enrichRefusal('live', workRes.error ?? 'owner-work-makes-a-recipe', workRes.data, {
          nextHint:
            candidates.length > 0
              ? `请从下方合法配方中选择 recipeId 传入 work_shift(action="start", recipe_id="<recipeId>")。`
              : isNonPayrollOwner
                ? '该企业属零售或服务类，店主本人无配方产线可开；请改用 set_shop_policy(...) 管理货架或通过服务约定接单（受雇店员仍可到店直接调用 work_shift(action="start") 值班计薪）。'
                : '零售或服务类门店员工值班无需传配方 ID，请到门店后直接调用 work_shift(action="start") 正常上工计薪。',
          ...(candidates.length > 0 ? { candidates } : {}),
        });
      }
      if (!workRes.ok && String(workRes.error ?? '').includes('factory-shift-too-short')) {
        const errText = String(workRes.error ?? '');
        const match = /need=(\d+)m,shift=(\d+)m,base=(\d+)m,prof=(\d+)%/u.exec(errText);
        if (match !== null) {
          const needMin = Number(match[1]);
          const shiftMin = Number(match[2]);
          const baseMin = Number(match[3]);
          const profPct = Number(match[4]);
          const needHours = Math.ceil((needMin / 60) * 2) / 2;
          return enrichRefusal('live', errText, workRes.data, {
            message: `本次排班时长（${Math.round((shiftMin / 60) * 10) / 10} 小时 / ${shiftMin} 分钟）短于该产线完成 1 批产品所需时间：基准 ${baseMin} 分钟，按你当前熟练度 ${profPct}% 折算需 ${needMin} 分钟（约 ${Math.round((needMin / 60) * 10) / 10} 小时），未能开工。`,
            nextHint: `请改传 quantity:${needHours}（或先调用 sleep_or_rest(action="sleep") 恢复更多精力后再排更长班次），或切换为耗时更短的配方。`,
          });
        }
        return enrichRefusal('live', errText, workRes.data, {
          message: `本次排班时长（${Math.round((laborSeconds / 3600) * 10) / 10} 小时）短于该产线完成 1 批产品所需时间，未能开工。`,
          nextHint:
            '请先调用 sleep_or_rest(action="sleep") 恢复更多精力后再排更长班次，或切换为耗时更短的配方。',
        });
      }
      if (!workRes.ok && String(workRes.error ?? '').includes('firm-lacks-inputs')) {
        const missingRaw = String(workRes.error ?? '').replace(/^.*firm-lacks-inputs:?/u, '');
        const missingItems = missingRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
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
            : `企业缺少生产原料（${missingRaw || '未知'}），已拒绝启动 8 小时空转锁；请先调用 port_or_intertown_trade(action="import", commodity="<原料>", quantity=<N>, as_enterprise_id="${enterpriseId ?? ''}") 或本地采购补货后再开工。`;
        return enrichRefusal('live', workRes.error ?? 'firm-lacks-inputs', workRes.data, {
          nextHint: hint,
        });
      }
      if (
        !workRes.ok &&
        String(workRes.error ?? '').includes('actual-initial-workplace-required')
      ) {
        const transitErr = transitRefusalIfMoving(
          input.state,
          input.actorId,
          dayMs,
          'live',
          '上工',
        );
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
          return enrichRefusal(
            'live',
            workRes.error ?? 'actual-initial-workplace-required',
            workRes.data,
            {
              message: `你在「${fullFirm?.name ?? enterpriseId ?? ''}」的岗位需到现场上工：${placeNameOf(input.state, fallbackPlaceId)}（${fallbackPlaceId}）${isFallback ? '（初创无独立铺面，默认店主住处出勤）' : ''}（你当前在 ${placeNameOf(input.state, agent?.locationId ?? undefined)}）。`,
              nextHint: `请先调用 go_to(destination="${fallbackPlaceId}") 到店后再直接调用 work_shift(action="start") 上工计薪。${isFallback && fullFirm?.ownerAgentId === input.actorId ? `也可在空闲商铺通过 set_shop_policy(firm_id="${enterpriseId}", place="<铺面ID>") 绑定正式营业地点。` : ''}`,
            },
          );
        }
      }
      if (!workRes.ok && String(workRes.error ?? '').includes('insufficient-labor-effort-budget')) {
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
        return enrichRefusal(
          'live',
          workRes.error ?? 'insufficient-labor-effort-budget',
          workRes.data,
          {
            message: `当前剩余可劳作额度约 ${remainingHours} 小时（精力 ${curEnergy}，健康 ${curHealth}），不足以完成本次请求班次。`,
            nextHint:
              maxFeasibleSeconds >= 1800
                ? `请改传 quantity:${Math.floor((maxFeasibleSeconds / 3600) * 2) / 2} 按剩余额度上工，或先调用 sleep_or_rest(action="sleep") 休息恢复精力。`
                : '请先调用 sleep_or_rest(action="sleep") 休息恢复精力（若健康偏低请饮食或就医），恢复后再上工。',
          },
        );
      }
      return wrapResult(
        'live',
        workRes,
        `上工（${occupationName} · ${Math.round((laborSeconds / 3600) * 10) / 10} 小时）${autoFitNote}`,
      );
    }
    case 'stop': {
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
          'live',
          call('world.stop_work', {
            id: activeLabor.id,
            expectedRevision: activeLabor.revision,
          }),
          '已提前收工并解除劳作锁定（已干时长按规则结算）',
        );
      }
      const restId = input.state.world.residentRest?.activeByActor[input.actorId];
      const activeRest =
        restId === undefined ? undefined : input.state.world.residentRest?.sessions[restId];
      if (activeRest !== undefined) {
        return wrapResult(
          'live',
          call('world.stop_rest', {
            id: activeRest.id,
            expectedRevision: activeRest.revision,
          }),
          '已立即结束睡眠/休息并清醒（已睡时长按规则结算精力）',
        );
      }
      const studyId = input.state.world.residentStudy?.process.activeByActor[input.actorId];
      const activeStudy =
        studyId === undefined
          ? undefined
          : input.state.world.residentStudy?.process.sessions[studyId];
      if (activeStudy !== undefined) {
        return wrapResult(
          'live',
          call('world.stop_study', {
            id: activeStudy.id,
            expectedRevision: activeStudy.revision,
          }),
          '已提前结束学习并解除锁定',
        );
      }
      if (input.state.body !== undefined) {
        const stopRes = call('body.stop', {});
        if (!stopRes.ok && String(stopRes.error ?? '').includes('no-active-intent')) {
          return aiOk('live', { stopped: 'idle' }, ['当前没有进行中的劳作、睡眠或出行活动。']);
        }
        return wrapResult('live', stopRes);
      }
      return aiOk('live', { stopped: 'idle' }, ['当前没有进行中的劳作或睡眠活动。']);
    }
    case 'play': {
      if (note !== 'leave' && note !== 'open') {
        const venueOrCard = tryCustomVenueOrCardLive(input, 'play', target, place, quantity);
        if (venueOrCard !== undefined) return venueOrCard;
      }
      return wrapResult(
        'live',
        featureCall(
          call,
          note === 'leave' ? 'activity.leave' : note === 'open' ? 'activity.open' : 'activity.join',
          note === 'open'
            ? {
                title: target ?? '聚会',
                ...(place === undefined ? {} : { placeId: place }),
              }
            : { ...(target === undefined ? {} : { gatheringId: target }) },
        ),
      );
    }
    case 'repair':
      return wrapResult(
        'live',
        call('materials.repair', {
          ...(target === undefined ? {} : { batchId: target }),
          ...(quantity === undefined ? {} : { quantity }),
        }),
      );
    case 'outwork_depart': {
      const days = Math.min(365, Math.max(1, Math.round(quantity ?? 30)));
      return wrapResult(
        'live',
        call('world.outwork', {
          action: 'depart',
          ...(target === undefined ? {} : { destinationId: target }),
          days,
        }),
        `外出务工 ${days} 天`,
      );
    }
    case 'outwork_leave': {
      const rec = readOutworkByAgent(input.state.world)?.[input.actorId];
      if (rec === undefined) {
        return aiErr(
          'not-on-outwork',
          '你当前不在外出务工中，无需申请探亲。',
          '如需外出打工，先调用 query_table(topic="jobs") 查看 outworkJobs 再调用 outwork_trip(action="depart", destination_id="<目的地ID>")。',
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
            ? '可调用 outwork_trip(action="return") 回去继续打工，或 wait_until(summary="继续在外打工") 留在镇上结束打工。'
            : `${etaText === undefined ? '' : `预计 ${etaText} 抵达；`}请用 wait 等待抵达。`,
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
      return wrapResult('live', call('world.outwork', { action: 'leave' }));
    }
    case 'outwork_return': {
      const rec = readOutworkByAgent(input.state.world)?.[input.actorId];
      if (rec === undefined) {
        return aiErr(
          'not-on-outwork',
          '你当前不在外出务工中，已在镇上。',
          '无需调用 outwork_return；可直接调用 query_table(topic="places") 或 go/live 在镇内活动。',
        );
      }
      if (rec.phase === 'on-leave') {
        return wrapResult('live', call('world.outwork', { action: 'return-to-work' }));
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
                ? `你已经在从外地「${rec.destinationName}」坐车回镇探亲的路上了，无需重复调用 outwork_return。`
                : `你已经在从外地「${rec.destinationName}」坐车回镇的路上了，无需重复调用 outwork_return。`,
          rec.phase === 'departing' || rec.phase === 'returning-to-work'
            ? `${etaText === undefined ? '' : `预计 ${etaText} 到达；`}请用 wait 等到到达后再决定是否调用 outwork_trip(action="return")。`
            : `${etaText === undefined ? '' : `预计 ${etaText} 回到镇口；`}请用 wait 等待抵达。`,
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
      return wrapResult('live', res, effectText);
    }
    case 'outwork_stay': {
      const rec = readOutworkByAgent(input.state.world)?.[input.actorId];
      if (rec === undefined) {
        return aiErr(
          'not-on-outwork',
          '你当前不在外出务工中，已在镇上。',
          '无需调用 outwork_stay；可直接在镇内活动。',
        );
      }
      if (rec.phase !== 'on-leave') {
        const etaAt = outworkPhaseEtaAt(rec);
        const etaText = etaAt === undefined ? undefined : formatTownTime(etaAt, dayMs);
        return aiErr(
          rec.phase === 'working' ? 'outwork-not-on-leave' : 'outwork-in-transit',
          rec.phase === 'working'
            ? `你当前在外地「${rec.destinationName}」打工，不在镇上探亲期，无法直接 stay。`
            : `你正处于外地务工「${rec.phase}」行程途中（${rec.destinationName}），暂不能执行 stay。`,
          rec.phase === 'working'
            ? '如需永久回镇请调 outwork_trip(action="return")；如需临时回家保留工位请调 outwork_trip(action="leave")。'
            : `${etaText === undefined ? '' : `预计 ${etaText} 抵达；`}请用 wait 等待抵达。`,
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
      return wrapResult('live', call('world.outwork', { action: 'stay' }));
    }
    case 'home_move': {
      const rawLoc = place ?? target;
      const locMatch = rawLoc === undefined ? undefined : resolvePlace(input.state, rawLoc);
      const locationId = locMatch?.ok ? locMatch.id : rawLoc;
      if (locationId === undefined) {
        return aiErr(
          'missing-residence',
          '迁入住所需要指定 target 或 place（住所地点 ID）。',
          '先调用 query_table(topic="places") 查看住宅地点 ID。',
        );
      }
      return wrapResult(
        'live',
        call('world.choose_residence', { locationId }),
        `登记迁入 ${placeNameOf(input.state, locationId)}`,
      );
    }
    case 'home_leave':
      return wrapResult(
        'live',
        call('housing.leave', {
          ...(target === undefined ? {} : { expectedResidenceId: target }),
        }),
      );
    case 'utility_connect':
      return wrapResult(
        'live',
        featureCall(call, 'utility.connect', {
          ...(target === undefined ? {} : { connectionId: target }),
        }),
      );
    case 'migrate':
      if (note === 'return') {
        return wrapResult(
          'live',
          featureCall(call, 'migrate.return', {
            cashCents: yuanToCents(quantity ?? 0, { allowZero: true }) ?? 0,
          }),
        );
      }
      return wrapResult(
        'live',
        featureCall(call, 'migrate.depart', {
          ...(target === undefined ? {} : { toTown: target }),
          mode: note === 'settle' ? 'settle' : 'sojourn',
          cashCents: yuanToCents(quantity ?? 0, { allowZero: true }) ?? 0,
        }),
      );
    case 'naturalize':
      return wrapResult('live', featureCall(call, 'naturalization.claim', {}));
    default:
      return aiErr(
        'invalid-live-act',
        `不支持的日常动作「${act}」。`,
        '请使用 eat/consume/sleep/wake/doctor/study/exam/work/stop/play/repair/outwork_*/home_*/utility_connect/migrate/naturalize。',
      );
  }
}

export function execHabit(input: ExecuteAiNativeInput, call: AiNativeCallFn): AiToolResult {
  const action = str(input.args, 'action');
  const kind = str(input.args, 'kind');
  const target = str(input.args, 'target');
  const atRaw = str(input.args, 'at') ?? str(input.args, 'triggerAt') ?? str(input.args, 'trigger');
  const untilRaw = str(input.args, 'until');
  const below = num(input.args, 'below');
  const maxPriceYuan = num(input.args, 'maxPriceYuan');
  if (action === undefined) {
    return aiErr(
      'missing-action',
      '缺少 action 参数。',
      '例如 manage_habit(action="set", kind="eat", target="大米", below_threshold=40)。',
    );
  }

  const routines = input.state.residents[input.actorId]?.routines ?? [];
  if (action === 'set') {
    if (kind === undefined) {
      return aiErr(
        'missing-habit-kind',
        '设置习惯必须提供 kind（sleep/eat/commute-work/buy）。',
        '例如 manage_habit(action="set", kind="sleep", at_time="22=30", until_time="06=30")。',
      );
    }
    const existing = routines.find(
      (r) =>
        r.status !== 'cancelled' &&
        r.spec.kind === kind &&
        (target === undefined ||
          (r.spec.kind === 'buy' && (r.spec.commodity === target || r.spec.offerId === target)) ||
          (r.spec.kind === 'eat' && r.spec.foods.some((f) => f.commodity === target)) ||
          r.id === target),
    );
    const revFields =
      existing === undefined ? {} : { id: existing.id, expectedRevision: existing.revision };
    let payload: Record<string, unknown>;

    switch (kind) {
      case 'sleep': {
        let rangeStart: string | undefined;
        let rangeEnd: string | undefined;
        if (target !== undefined) {
          const rangeMatch =
            /^([01]?\d|2[0-3]:[0-5]\d)\s*[-~到至]\s*([01]?\d|2[0-3]:[0-5]\d)$/u.exec(target);
          if (rangeMatch !== null) {
            rangeStart = normalizeClockText(rangeMatch[1]);
            rangeEnd = normalizeClockText(rangeMatch[2]);
          } else {
            rangeStart = normalizeClockText(target);
          }
        }
        const triggerAt = normalizeClockText(atRaw) ?? rangeStart ?? '23:00';
        const until = normalizeClockText(untilRaw) ?? rangeEnd ?? '07:00';
        payload = {
          kind: 'sleep',
          ...revFields,
          triggerAt,
          until,
          travelMode: 'walk',
        };
        break;
      }
      case 'eat': {
        const food =
          target ??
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
          target === undefined
            ? undefined
            : (() => {
                const e = resolveEnterprise(input.state, target);
                return e.ok ? input.state.world.enterprises[e.id] : undefined;
              })();
        const targetPlace =
          target === undefined
            ? undefined
            : (() => {
                const p = resolvePlace(input.state, target);
                return p.ok ? p.id : undefined;
              })();
        const firm = targetEnt ?? ownFirms[0];
        const placeId = targetPlace ?? firm?.placeId ?? agent?.locationId ?? undefined;
        const occupationName = agent?.job ?? firm?.occupationName;
        if (placeId === undefined || occupationName === undefined) {
          return aiErr(
            'habit-missing-workplace',
            '设置通勤上班习惯需要先有在职岗位或指定工作地点。',
            '先调用 query_table(topic="jobs") 入职后，再调用 manage_habit(action="set", kind="commute-work", at_time="08=00", until_time="16=00")。',
          );
        }
        payload = {
          kind: 'commute-work',
          ...revFields,
          leaveAt: normalizeClockText(atRaw) ?? '08:00',
          workUntil: normalizeClockText(untilRaw) ?? '16:00',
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
        const directOffer = target === undefined ? undefined : offers[target];
        const matchedCounter =
          directOffer !== undefined && directOffer.counter === true
            ? directOffer
            : Object.values(offers)
                .filter(
                  (o) =>
                    o.active &&
                    o.counter === true &&
                    o.sellerId !== input.actorId &&
                    (target === undefined ||
                      o.commodity === target ||
                      o.commodity.includes(target)),
                )
                .sort((a, b) => a.unitPrice - b.unitPrice || a.id.localeCompare(b.id, 'en'))[0];
        const whenBelow = below ?? 1;
        const upTo = Math.max(whenBelow + 2, 5);
        if (matchedCounter === undefined) {
          return aiErr(
            'habit-buy-needs-a-counter',
            `没有找到「${target ?? '商品'}」的在售柜台，无法建立自动补货习惯。`,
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
      default:
        return aiErr(
          'invalid-habit-kind',
          `不支持的习惯类型「${kind}」。`,
          '请使用 sleep / eat / commute-work / buy。',
        );
    }

    // `routines.set` / `habits.set` rejects existing `draft` routines with `routine-not-confirmed`.
    // Route directly through `routines.confirm` with the supplied terms so `manage_habit(action="set")`
    // both updates and activates a founding draft routine in one call.
    if (existing?.status === 'draft') {
      const confirmed = call('routines.confirm', payload);
      return wrapResult('habit', confirmed, `确认并激活习惯 ${kind}`);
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
            'habit',
            confirmed,
            `${existing === undefined ? '新增' : '更新'}并激活习惯 ${kind}`,
          );
        }
      }
    }
    return wrapResult('habit', res, `${existing === undefined ? '新增' : '更新'}习惯 ${kind}`);
  }

  if (target === undefined) {
    return aiErr(
      'missing-habit-id',
      `${action} 需要提供习惯 ID。`,
      '先查看当前习惯列表，再传入 target:"<habitId>"。',
    );
  }
  const existing = routines.find((r) => r.id === target);
  if (action === 'confirm' && existing === undefined) {
    return aiErr(
      'habit-not-found',
      `找不到待确认的习惯「${target}」。`,
      '请先查看当前习惯列表，确认习惯 ID 后重试。',
    );
  }
  if (action === 'confirm' && existing?.status === 'active') {
    return aiOk('habit', { alreadyActive: true, routine: existing }, [
      `习惯 ${target} 已处于激活（active）状态，无需重复确认。`,
    ]);
  }
  const revArgs = existing === undefined ? {} : { expectedRevision: existing.revision };
  const cap = `routines.${action}`;
  const res = call(cap, { id: target, ...revArgs });
  return wrapResult('habit', res, `习惯 ${target} 已执行 ${action}`);
}
