/**
 * Generation-2 leisure loops: hourly tea-house tables with tea sales, an evening public dance
 * with face-to-face talk/overhearing and contacts, and a small-stake card table whose losses
 * settle through agreements, default, court and the town's own stake rule.
 */
import { COUNTY_G2_ACTIVITIES_TERMS } from '@aivilization/content/countyTown2024G2';
import {
  leisureRulesOf,
  readLeisureState,
  serviceStateOf,
  type TownDefinition,
} from '@aivilization/world';
import type { Gen2Harness, Gen2LoopDefinition } from './gen2LoopAudit';
import { advanceUntil, electOffice, ensureFundsViaGive } from './gen2W3Loops';

function withGathering(def: TownDefinition): TownDefinition {
  const existingRules = def.gen2?.townRules?.rules ?? [];
  const hasStakesRule = existingRules.some((rule) => rule.key === 'leisure.stakes');
  return {
    ...def,
    gen2: {
      ...def.gen2!,
      activities: COUNTY_G2_ACTIVITIES_TERMS,
      ...(def.gen2?.townRules === undefined || hasStakesRule
        ? {}
        : {
            townRules: {
              ...def.gen2.townRules,
              rules: [
                ...existingRules,
                {
                  key: 'leisure.stakes',
                  label: '牌局输赢规则',
                  description:
                    '带输赢牌局的规矩：mode 为 allowed（不限额）、capped（每人每局最多输 maxStakeCents 分）或 banned（禁止带输赢牌局）。',
                  kind: 'record',
                  defaultValue: {
                    mode: COUNTY_G2_ACTIVITIES_TERMS.game.initialRules.mode,
                    maxStakeCents: COUNTY_G2_ACTIVITIES_TERMS.game.initialRules.maxStakeCents,
                  },
                  bounds: { keys: ['mode', 'maxStakeCents'] },
                  changeBy: 'mayor',
                },
              ],
            },
          }),
    },
  };
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function waitUntilFree(h: Gen2Harness, actorId: string) {
  const now = h.runtime.state.world.clock.now;
  const availableAt = h.runtime.state.world.activityTimeByAgent?.[actorId]?.availableAt ?? now;
  if (availableAt > now) advanceUntil(h, availableAt + 60_000);
}

export const GEN2_LEISURE_LOOPS: readonly Gen2LoopDefinition[] = [
  {
    id: 'leisure.teahouse-hourly-table-and-tea',
    domain: '日常休闲',
    title:
      '茶馆老板在企业里开设按小时收费的场地（按台定每小时价）→ 在本店柜台摆茶水卖 → 顾客到店按小时开台并买茶水 → 钱从个人到企业、货币守恒、重放一致',
    role: '河沿茶馆老板 + 顾客',
    count: 150,
    run: async (h) => {
      const teahouse = h.enterprise('teahouse');
      const owner = teahouse.ownerAgentId;
      const customer = h
        .adultIds()
        .find(
          (id) =>
            id !== owner &&
            !teahouse.employeeAgentIds.some((employeeId) => String(employeeId) === id) &&
            h.agent(id).balance >= 6_000 &&
            h.agent(id).locationId !== undefined,
        );
      if (customer === undefined) return { ok: false, step: '找顾客', reason: 'no-customer' };

      const ownerAtShop = await h.goAndArrive(owner, 'county-teahouse');
      if (!ownerAtShop.ok)
        return { ok: false, step: '茶馆老板到店', reason: ownerAtShop.reason ?? 'go-failed' };

      const openedVenue = await h.pickAndDo(owner, {
        step: '在组织 App 给河沿茶馆开设按小时收费的场地（每台每小时 12 元）',
        app: '组织',
        more: true,
        match: /^在「河沿茶馆」.*开设按小时收费的场地/u,
        amount: '12 元',
        text: '河沿牌桌',
      });
      if (!openedVenue.ok)
        return { ok: false, step: '开设按小时场地', reason: 'standing-offer-open-failed' };
      const servicesAfterOffer = serviceStateOf(h.runtime.state.world);
      const offer = Object.values(servicesAfterOffer.offers).find(
        (entry) =>
          entry.active &&
          entry.standingConsent?.pricing === 'per-hour' &&
          entry.effect.kind === 'use-right' &&
          entry.effect.asset.kind === 'space' &&
          entry.effect.asset.id === 'county-teahouse' &&
          entry.notes === '河沿牌桌' &&
          (entry.providerAccount?.id === 'teahouse' ||
            entry.providerId === 'teahouse' ||
            entry.providerId === 'enterprise:teahouse'),
      );
      const consent = offer?.standingConsent;
      const offerOk =
        offer !== undefined &&
        consent !== undefined &&
        consent.unitPriceCents === 1_200 &&
        consent.capacity !== undefined &&
        consent.capacity >= 1 &&
        consent.maxHours !== undefined &&
        consent.maxHours >= 2 &&
        offer.effect.kind === 'use-right' &&
        offer.effect.capacityUnits === consent.capacity &&
        offer.priceCents === 1_200;
      h.record(
        '企业在通用服务订单里挂牌按小时按台位计费（挂牌即同意，价格由老板定，台位按场地面积算）',
        offerOk,
        offer === undefined
          ? '未找到挂牌'
          : `每小时 ${offer.standingConsent?.unitPriceCents ?? 0} 分、${offer.standingConsent?.capacity ?? 0} 台位、地点 ${offer.effect.kind === 'use-right' ? offer.effect.asset.id : '无'}`,
      );
      if (!offerOk || offer === undefined || consent === undefined)
        return { ok: false, step: '核对挂牌', reason: 'offer-mismatch' };

      const customerGo = await h.goAndArrive(customer, 'county-teahouse');
      if (!customerGo.ok)
        return { ok: false, step: '顾客走到茶馆', reason: customerGo.reason ?? 'go-failed' };
      const ownerStillThere = h.agent(owner).locationId === 'county-teahouse';
      if (!ownerStillThere) {
        const back = await h.goAndArrive(owner, 'county-teahouse');
        if (!back.ok)
          return { ok: false, step: '老板回到茶馆', reason: back.reason ?? 'go-failed' };
      }
      const shelved = await h.pickAndDo(owner, {
        step: '在茶馆柜台摆 10 份茶水卖（每份 3 元）',
        app: '组织',
        more: true,
        match: /把河沿茶馆的 .*茶水.*摆上柜台卖/u,
        amount: '3 元',
        quantity: '10',
      });
      if (!shelved.ok) return { ok: false, step: '摆茶水柜台', reason: 'tea-shelf-failed' };

      const customerBefore = h.agent(customer).balance;
      const enterpriseBefore = h.enterprise('teahouse').balance;
      const supplyBefore = h.moneySupply();
      const orderNow = h.runtime.state.world.clock.now;
      const booked = await h.pickAndDo(customer, {
        step: '顾客在市集按小时直接下单开台 2 小时（每台每小时 12 元，共 24 元，不用老板再答应）',
        app: '市集',
        more: true,
        match: /^租用「河沿牌桌」按小时/u,
        quantity: '2',
      });
      if (!booked.ok) return { ok: false, step: '按小时下单开台', reason: 'standing-order-failed' };
      const servicesAfterOrder = serviceStateOf(h.runtime.state.world);
      const order = Object.values(servicesAfterOrder.orders).find(
        (entry) => entry.offerId === offer.offerId && entry.customerId === customer,
      );
      const grant =
        order === undefined
          ? undefined
          : Object.values(servicesAfterOrder.useRights).find(
              (entry) => entry.orderId === order.orderId,
            );
      const payCents = customerBefore - h.agent(customer).balance;
      const receivedCents = h.enterprise('teahouse').balance - enterpriseBefore;
      const bookingOk =
        order !== undefined &&
        order.status === 'fulfilled' &&
        order.providerId === 'teahouse' &&
        order.providerAccount?.id === 'teahouse' &&
        order.priceTerms.priceCents === 2_400 &&
        order.effect.kind === 'use-right' &&
        order.effect.from >= orderNow &&
        order.effect.to - order.effect.from === 2 * HOUR_MS &&
        grant !== undefined &&
        grant.status === 'active' &&
        grant.customerId === customer &&
        grant.providerId === 'teahouse' &&
        grant.from === order.effect.from &&
        grant.to === order.effect.to &&
        grant.capacityTotal === consent.capacity &&
        grant.capacitySlot !== undefined &&
        grant.capacitySlot >= 1 &&
        grant.capacitySlot <= (grant.capacityTotal ?? 0) &&
        payCents === 2_400 &&
        receivedCents === 2_400 &&
        h.moneySupply() === supplyBefore;
      h.record(
        '挂牌即同意直接成交：按台按小时收款 24 元进企业、占用 2 小时并分配台位容量、货币守恒',
        bookingOk,
        order === undefined
          ? '未找到服务订单'
          : `订单 ${order.orderId}，${(order.effect.kind === 'use-right' ? order.effect.to - order.effect.from : 0) / HOUR_MS} 小时，台位 ${grant?.capacitySlot ?? 0}/${grant?.capacityTotal ?? 0}，个人付 ${payCents / 100} 元，企业收 ${receivedCents / 100} 元`,
      );
      if (!bookingOk) return { ok: false, step: '核对按小时订单', reason: 'booking-mismatch' };

      const teaBefore = h.agent(customer).inventory['茶水'] ?? 0;
      const customerBeforeTea = h.agent(customer).balance;
      const enterpriseBeforeTea = h.enterprise('teahouse').balance;
      const supplyBeforeTea = h.moneySupply();
      const tea = await h.pickAndDo(customer, {
        step: '同一茶馆里在柜台买 1 份茶水（3 元）',
        more: true,
        match: /^【个人账户】买 茶水/u,
        quantity: '1',
      });
      if (!tea.ok) return { ok: false, step: '买茶水', reason: 'tea-buy-failed' };
      const teaOk =
        (h.agent(customer).inventory['茶水'] ?? 0) === teaBefore + 1 &&
        customerBeforeTea - h.agent(customer).balance === 300 &&
        h.enterprise('teahouse').balance - enterpriseBeforeTea === 300 &&
        h.moneySupply() === supplyBeforeTea;
      h.record(
        '场地旁照样卖茶水（走既有柜台），钱货两清、货币守恒',
        teaOk,
        `茶水库存 ${teaBefore} -> ${h.agent(customer).inventory['茶水'] ?? 0}`,
      );
      if (!teaOk) return { ok: false, step: '核对茶水销售', reason: 'tea-mismatch' };
      if (!h.replayIsExact()) return { ok: false, step: '重放核对', reason: 'replay-not-exact' };
      h.record('逐字节重放一致', true, 'journal replay equals live state');
      return { ok: true };
    },
  },
  {
    id: 'leisure.square-dance-evening-talk-and-contacts',
    count: 150,
    domain: '日常休闲',
    title:
      '晚饭后在集市广场办免费广场舞 → 两位居民依次来加入并占用时间 → 当面说话旁听、交换联系方式认识 → 提前退出释放时间',
    role: '广场舞发起人 + 参加者 + 旁听居民',
    customizeDefinition: withGathering,
    run: async (h) => {
      const adults = h.adultIds();
      const known = new Set(
        h
          .contactEntries()
          .flatMap((entry) => [
            `${entry.ownerId}/${entry.contactId}`,
            `${entry.contactId}/${entry.ownerId}`,
          ]),
      );
      const host = adults[0]!;
      const guest = adults.find(
        (id) => id !== host && !known.has(`${host}/${id}`) && !known.has(`${id}/${host}`),
      );
      const bystander = adults.find((id) => id !== host && id !== guest);
      if (host === undefined || guest === undefined || bystander === undefined)
        return { ok: false, step: '找人', reason: 'missing-cast' };

      const hostGo = await h.goAndArrive(host, 'county-market');
      if (!hostGo.ok)
        return { ok: false, step: '发起人去集市广场', reason: hostGo.reason ?? 'go-failed' };
      const now = h.runtime.state.world.clock.now;
      const when = '1 小时后';
      const scheduled = await h.pickAndDo(host, {
        step: `在集市广场发起晚饭后的免费广场舞（${when}）`,
        more: true,
        match: /^在这里办免费活动/u,
        text: '晚饭后广场舞',
        when,
      });
      if (!scheduled.ok) return { ok: false, step: '办广场舞活动', reason: 'activity-open-failed' };
      const gathering = Object.values(
        readLeisureState(h.runtime.state.world)?.gatherings ?? {},
      ).find(
        (entry) =>
          entry.hostId === host &&
          entry.title === '晚饭后广场舞' &&
          entry.placeId === 'county-market',
      );
      if (gathering === undefined)
        return { ok: false, step: '核对活动', reason: 'gathering-missing' };
      const startOk =
        gathering.visibility === 'public' &&
        gathering.status === 'scheduled' &&
        gathering.startsAt > now &&
        gathering.endsAt - gathering.startsAt === 2 * HOUR_MS &&
        gathering.game === undefined;
      h.record(
        '公共场地晚饭后免费活动排到 1 小时后（默认 2 小时，无输赢）',
        startOk,
        `活动 ${gathering.gatheringId}，${gathering.startsAt} 到 ${gathering.endsAt}`,
      );
      if (!startOk) return { ok: false, step: '核对活动时间', reason: 'gathering-window' };

      advanceUntil(h, gathering.startsAt + 60_000);
      const hostBack = await h.goAndArrive(host, 'county-market');
      const guestGo = await h.goAndArrive(guest, 'county-market');
      const bystanderGo = await h.goAndArrive(bystander, 'county-market');
      if (!hostBack.ok || !guestGo.ok || !bystanderGo.ok)
        return {
          ok: false,
          step: '发起人、参加者和旁听人到广场',
          reason: hostBack.reason ?? guestGo.reason ?? bystanderGo.reason ?? 'go-failed',
        };

      const joinHost = await h.pickAndDo(host, {
        step: '发起人加入自己的广场舞活动',
        more: true,
        match: /^参加活动「晚饭后广场舞」/u,
      });
      const joinGuest = await h.pickAndDo(guest, {
        step: '参加者加入广场舞活动',
        more: true,
        match: /^参加活动「晚饭后广场舞」/u,
      });
      if (!joinHost.ok || !joinGuest.ok)
        return {
          ok: false,
          step: '加入活动',
          reason: !joinHost.ok ? 'host-join-failed' : 'guest-join-failed',
        };
      const afterJoin = readLeisureState(h.runtime.state.world)?.gatherings[gathering.gatheringId];
      const hostActivity = h.runtime.state.world.activityTimeByAgent[host];
      const guestActivity = h.runtime.state.world.activityTimeByAgent[guest];
      const joinedOk =
        afterJoin !== undefined &&
        afterJoin.attendees.filter((a) => a.leftAt === undefined).length === 2 &&
        hostActivity?.availableAt === gathering.endsAt &&
        guestActivity?.availableAt === gathering.endsAt;
      h.record(
        '到场加入后两人都被占用到活动结束（占用时间）',
        joinedOk,
        `到 ${hostActivity === undefined ? '无' : String(hostActivity.availableAt)}`,
      );
      if (!joinedOk) return { ok: false, step: '核对占用时间', reason: 'join-time-mismatch' };

      const spoke = await h.g2(host, 'say', {
        text: '今晚广场舞的曲子换新的，大家跟着跳',
        to: guest,
      });
      const statement = Object.values(h.runtime.state.inPerson?.statements ?? {}).find(
        (entry) => entry.speakerId === host && entry.recipientIds.includes(guest),
      );
      const overheard = statement?.overheardBy?.includes(bystander) === true;
      h.record(
        '当面说话被在场旁听居民听见（复用旁听）',
        spoke.ok && statement !== undefined && overheard,
        statement === undefined
          ? '未记录当面话'
          : `旁听者 ${String(statement.overheardBy?.join(','))}`,
      );
      if (!spoke.ok || statement === undefined || !overheard)
        return { ok: false, step: '核对当面话与旁听', reason: 'overhear-failed' };

      const guestGive = await h.pickAndDo(guest, {
        step: '参加者把联系方式给发起人',
        more: true,
        match: new RegExp(`^把你的联系方式给 .*（${host}）`, 'u'),
      });
      const hostGive = await h.pickAndDo(host, {
        step: '发起人把联系方式给参加者',
        more: true,
        match: new RegExp(`^把你的联系方式给 .*（${guest}）`, 'u'),
      });
      const contacts = h.contactEntries();
      const knowEachOther =
        contacts.some((entry) => entry.ownerId === guest && entry.contactId === host) &&
        contacts.some((entry) => entry.ownerId === host && entry.contactId === guest);
      h.record(
        '在活动里互相给联系方式后成为联系人（复用认识人的机制）',
        guestGive.ok && hostGive.ok && knowEachOther,
        `联系人条目 ${contacts.length} 条`,
      );
      if (!guestGive.ok || !hostGive.ok || !knowEachOther)
        return { ok: false, step: '核对联系方式', reason: 'contact-failed' };

      const left = await h.pickAndDo(guest, {
        step: '参加者提前退出广场舞活动',
        more: true,
        match: /^退出活动「晚饭后广场舞」/u,
      });
      const guestAfterLeave = h.runtime.state.world.activityTimeByAgent[guest];
      const leaveOk =
        left.ok &&
        guestAfterLeave !== undefined &&
        guestAfterLeave.availableAt <= h.runtime.state.world.clock.now;
      h.record(
        '提前退出活动把占用的时间还给自己',
        leaveOk,
        guestAfterLeave === undefined ? '无活动时间' : `空闲从 ${guestAfterLeave.availableAt}`,
      );
      if (!leaveOk) return { ok: false, step: '提前退出活动', reason: 'leave-failed' };
      if (!h.replayIsExact()) return { ok: false, step: '重放核对', reason: 'replay-not-exact' };
      h.record('逐字节重放一致', true, 'journal replay equals live state');
      return { ok: true };
    },
  },
  {
    id: 'leisure.card-table-stakes-debt-court-and-rule',
    count: 150,
    domain: '日常休闲',
    title:
      '饭馆开按时场地并组一桌麻将（每人输赢 5 元）→ 四人到场加入并结算：赢家收钱、钱不够的记欠账 → 欠账违约告到法庭 → 镇长限额、再禁赌，菜单和引擎按镇上规矩执行，重放一致',
    role: '场地老板 + 三个牌友 + 镇长 + 法官',
    customizeDefinition: withGathering,
    run: async (h) => {
      const adults = h.adultIds();
      const restaurant = h.enterprise('restaurant');
      const owner = restaurant.ownerAgentId;
      const placeId = restaurant.placeId;
      if (placeId === undefined)
        return { ok: false, step: '饭馆地点', reason: 'no-restaurant-place' };
      const players: string[] = [String(owner)];
      for (const id of adults) {
        if (players.length >= 4) break;
        if (!players.includes(String(id))) players.push(String(id));
      }
      if (players.length < 4) return { ok: false, step: '找四个牌友', reason: 'missing-players' };
      const host = players[0]!;
      const p3 = players[2]!;
      const p4 = players[3]!;
      const lowPlayers = [p3, p4];
      const mayor = adults.find((id) => !players.includes(id));
      const judge = adults.find((id) => !players.includes(id) && id !== mayor);
      if (mayor === undefined || judge === undefined)
        return { ok: false, step: '找镇长和法官', reason: 'missing-officials' };

      // 1. The restaurant owner publishes an hourly table service offer under the firm's name.
      const opened = await h.pickAndDo(host, {
        step: '在组织 App 给饭馆挂牌按小时收费的场地（每台每小时 10 元）',
        app: '组织',
        more: true,
        match: /^在「镇食堂」.*开设按小时收费的场地/u,
        amount: '10 元',
        text: '牌桌',
      });
      if (!opened.ok) return { ok: false, step: '挂牌场地', reason: 'standing-offer-open-failed' };
      const tableOffer = Object.values(serviceStateOf(h.runtime.state.world).offers).find(
        (entry) =>
          entry.active &&
          entry.standingConsent?.pricing === 'per-hour' &&
          entry.standingConsent.unitPriceCents === 1_000 &&
          entry.effect.kind === 'use-right' &&
          entry.effect.asset.kind === 'space' &&
          entry.effect.asset.id === placeId &&
          entry.notes === '牌桌' &&
          (entry.providerAccount?.id === 'restaurant' ||
            entry.providerId === 'restaurant' ||
            entry.providerId === 'enterprise:restaurant'),
      );
      if (tableOffer === undefined || tableOffer.standingConsent?.capacity === undefined)
        return { ok: false, step: '核对场地挂牌', reason: 'offer-mismatch' };

      // 2. Two future losers are made thin; with four players one winner leaves at least one of
      // them owing and at least one normal player paying at once.
      const thin = async (id: string) => {
        const balance = h.agent(id).balance;
        if (balance <= 100) return true;
        const helper = players.find((candidate) => candidate !== id) ?? host;
        const giftCents = balance - 100;
        const gave = await h.g2(id, 'give', {
          to: helper,
          amount: `${(giftCents / 100).toFixed(2)} 元`,
          note: '打牌前把余钱放好',
        });
        return gave.ok && h.agent(id).balance <= 100;
      };
      for (const player of players) {
        waitUntilFree(h, player);
        const go = await h.goAndArrive(player, placeId);
        if (!go.ok)
          return { ok: false, step: `牌友走到 ${placeId}`, reason: go.reason ?? 'go-failed' };
      }

      // Walking advances time and can pay wages, so drain the two future losers after arrival.
      if (!(await thin(lowPlayers[0]!)) || !(await thin(lowPlayers[1]!)))
        return { ok: false, step: '把低余额牌友钱放好', reason: 'thin-failed' };

      // 3. Host opens a card table with a 5 元 stake (the initial town cap).
      const openGame = await h.pickAndDo(host, {
        step: '在饭馆此地组一桌麻将（每人每局输赢 5 元）',
        more: true,
        match: /^在这里组一桌牌局/u,
        amount: '5 元',
        text: '安庆麻将',
      });
      if (!openGame.ok) return { ok: false, step: '组牌局', reason: 'activity-open-failed' };
      const game = Object.values(readLeisureState(h.runtime.state.world)?.gatherings ?? {}).find(
        (entry) => entry.hostId === host && entry.game !== undefined,
      );
      if (game === undefined || game.game?.stakeCents !== 500)
        return { ok: false, step: '核对牌局', reason: 'game-missing' };
      const gatheringId = game.gatheringId;
      if (
        !game.attendees.some(
          (attendee) => attendee.residentId === host && attendee.leftAt === undefined,
        )
      )
        return { ok: false, step: '庄家自动入场', reason: 'host-not-auto-joined' };

      for (const player of players.filter((id) => id !== host)) {
        const joined = await h.pickAndDo(player, {
          step: `${player} 加入牌局`,
          more: true,
          match: /^参加活动「安庆麻将」/u,
        });
        if (!joined.ok) return { ok: false, step: '加入牌局', reason: 'join-failed' };
      }
      const beforePlay = {
        supply: h.moneySupply(),
        balances: Object.fromEntries(players.map((id) => [id, h.agent(id).balance])),
      };
      const obligationIdsBefore = new Set(
        Object.keys(h.runtime.state.agreements?.obligations ?? {}),
      );
      const played = await h.pickAndDo(host, {
        step: '结算牌局（随机加一点熟练度，四人不模拟出牌）',
        more: true,
        match: /^结算牌局「安庆麻将」/u,
      });
      if (!played.ok) return { ok: false, step: '结算牌局', reason: 'play-failed' };
      const settled = readLeisureState(h.runtime.state.world)?.gatherings[gatheringId];
      const result = settled?.result;
      const obligations = Object.values(h.runtime.state.agreements?.obligations ?? {}).filter(
        (obligation) => !obligationIdsBefore.has(obligation.id),
      );
      if (result === undefined || settled?.status !== 'settled')
        return { ok: false, step: '核对牌局结果', reason: 'no-result' };
      const deltaSum = result.players.reduce((sum, player) => sum + player.deltaCents, 0);
      const deltas = Object.fromEntries(
        result.players.map((player) => [player.residentId, player.deltaCents]),
      );
      const winner = result.winnerId;
      const losers = result.players.filter((player) => player.deltaCents < 0);
      const immediatePaid = players.filter(
        (id) => id !== winner && deltas[id] === -500 && beforePlay.balances[id]! >= 500,
      );
      const owing = obligations.filter((obligation) => {
        const obj = h.runtime.state.agreements?.obligations[obligation.id];
        return (
          obj?.source.kind === 'agreement' &&
          obj.content.kind === 'money' &&
          obj.content.amountCents === 500
        );
      });
      const ledgerOk =
        result.players.length === 4 &&
        deltaSum === 0 &&
        deltas[winner] === 1500 &&
        losers.length === 3 &&
        losers.every((loser) => loser.deltaCents === -500) &&
        immediatePaid.length >= 1 &&
        owing.length >= 1 &&
        h.moneySupply() === beforePlay.supply;
      h.record(
        '牌局输赢零和、赢家收钱、钱不够的记欠账、货币守恒',
        ledgerOk,
        `赢家 ${winner} +15 元，付现 ${immediatePaid.length} 人，欠账 ${owing.length} 笔`,
      );
      if (!ledgerOk) return { ok: false, step: '核对牌局流水', reason: 'game-ledger-mismatch' };

      // 4. A thin loser defaults after the grace; the winner sues and the judge rules.
      const debtorObligation = owing.find((obligation) => {
        const obj = h.runtime.state.agreements?.obligations[obligation.id];
        return obj?.creditorId === winner && lowPlayers.includes(obj.debtorId);
      });
      if (debtorObligation === undefined)
        return { ok: false, step: '找欠账的低余额牌友', reason: 'no-debtor-obligation' };
      const debtorId = debtorObligation.debtorId;
      const playedAt = result.playedAt;
      advanceUntil(h, playedAt + DAY_MS + 2 * HOUR_MS);
      const defaulted = h.runtime.state.agreements?.obligations[debtorObligation.id];
      h.record(
        '欠账到期钱不够，过了宽限期记为违约',
        defaulted?.status === 'defaulted',
        defaulted === undefined ? '无义务' : `状态 ${defaulted.status}`,
      );
      if (defaulted?.status !== 'defaulted')
        return { ok: false, step: '核对欠账违约', reason: 'obligation-not-defaulted' };

      const judgeAppointed = h.runtime.appointByCounty('judge', judge);
      if (!judgeAppointed.ok)
        return { ok: false, step: '县里任命法官', reason: judgeAppointed.error ?? 'judge-failed' };
      // The court charges a filing fee, so the winner first borrows enough from a neighbour.
      const feeReady = await ensureFundsViaGive(h, winner, 2_500);
      h.record(
        '赢家凑够立案诉讼费',
        feeReady,
        `余额 ${(h.agent(winner).balance / 100).toFixed(2)} 元`,
      );
      if (!feeReady) return { ok: false, step: '凑诉讼费', reason: 'winner-fee-funds' };
      const obligationPattern = debtorObligation.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const filed = await h.pickAndDo(winner, {
        step: '赢家拿着欠账去政务 App 起诉',
        app: '政务',
        more: true,
        match: new RegExp(`^起诉 .*义务 ${obligationPattern}`, 'u'),
        text: '牌局欠账到期不还，请判还',
      });
      const filedCase = Object.values(h.runtime.state.agreements?.cases ?? {}).find(
        (entry) =>
          entry.subject.kind === 'obligation' &&
          entry.subject.id === debtorObligation.id &&
          entry.status === 'open',
      );
      h.record(
        '赢家拿着欠账去法庭立案',
        filed.ok && filedCase !== undefined,
        filedCase === undefined ? (filed.outcome?.error ?? '无案件') : `案件 ${filedCase.id}`,
      );
      if (!filed.ok || filedCase === undefined)
        return { ok: false, step: '立案', reason: 'case-file-failed' };

      const creditorBeforeRule = h.agent(winner).balance;
      const debtorBeforeRule = h.agent(debtorId).balance;
      const ruled = await h.g2(judge, 'appeal', {
        action: 'rule',
        ref: filedCase.id,
        text: '判令被告归还牌局欠款 5 元，现钱不够的记判决欠账',
        remedies: [{ kind: 'transfer', from: debtorId, to: winner, amount: '5 元' }],
      });
      const ruledCase = h.runtime.state.agreements?.cases[filedCase.id];
      const courtOk = ruled.ok && ruledCase?.status === 'ruled';
      h.record(
        '法官裁决并从被告账上执行（不够的立判决欠账）',
        courtOk,
        `赢家 +${(h.agent(winner).balance - creditorBeforeRule) / 100} 元，被告原有 ${debtorBeforeRule / 100} 元`,
      );
      if (!courtOk) return { ok: false, step: '法官裁决', reason: 'case-rule-failed' };

      // 5. The mayor caps stakes at 2 元; opening a 5 元 table is refused by the engine.
      const mayorSeated = await electOffice(h, '镇长', mayor);
      if (!mayorSeated.ok)
        return { ok: false, step: '任命镇长', reason: mayorSeated.reason ?? 'mayor-failed' };
      const capSet = await h.pickAndDo(mayor, {
        step: '镇长在政务把牌局每人每局上限定为 2 元',
        app: '政务',
        more: true,
        match: /^镇长限制牌局每人每局最多输/u,
        amount: '2 元',
      });
      if (!capSet.ok) return { ok: false, step: '镇长限额', reason: 'cap-act-failed' };
      // Wait out the published notice of the office act if present.
      for (let i = 0; i < 8; i += 1) {
        const pending = Object.values(
          h.runtime.state.world.publicGovernance?.authority.offices?.acts ?? {},
        ).find((act) => act.action.kind === 'set-town-rule' && act.status === 'pending-notice');
        if (pending === undefined) break;
        const effectiveAt =
          (pending as { effectiveAt?: number; noticeEndsAt?: number }).effectiveAt ??
          (pending as { noticeEndsAt?: number }).noticeEndsAt ??
          h.runtime.state.world.clock.now + HOUR_MS;
        advanceUntil(h, effectiveAt + 60_000);
      }
      const capped = leisureRulesOf(h.runtime.state.world);
      if (capped?.mode !== 'capped' || capped.maxStakeCents !== 200)
        return {
          ok: false,
          step: '核对限额生效',
          reason: `rule=${String(capped?.mode)}:${String(capped?.maxStakeCents)}`,
        };
      h.record('镇长限额生效：每人每局最多输 2 元', true, '现行规则 capped 200 分');

      const hostAtTable = await h.goAndArrive(host, placeId);
      if (!hostAtTable.ok)
        return { ok: false, step: '牌友回到牌桌', reason: hostAtTable.reason ?? 'go-failed' };
      const menuAfterCap = await h.look(host, { more: true });
      const gameLine = menuAfterCap.items.find((item) => /^在这里组一桌牌局/u.test(item.label));
      if (gameLine === undefined)
        return { ok: false, step: '限额后菜单应有组牌局', reason: 'game-line-missing' };
      const overCap = await h.g2(host, 'do', {
        handle: gameLine.handle,
        amount: '5 元',
        text: '超额牌局',
      });
      const overCapRefused =
        !overCap.ok && (overCap.error ?? overCap.raw).includes('leisure:stake-above-cap');
      h.record(
        '超过镇上限额的牌局被引擎拒绝',
        overCapRefused,
        overCap.ok ? '竟然组成了' : (overCap.error ?? overCap.raw).slice(0, 120),
      );
      if (!overCapRefused)
        return { ok: false, step: '核对限额拒绝', reason: 'over-cap-not-refused' };

      // 6. The mayor bans stakes altogether; the game line leaves the menu.
      const banSet = await h.pickAndDo(mayor, {
        step: '镇长在政务宣布禁赌（禁止带输赢牌局）',
        app: '政务',
        more: true,
        match: /^镇长规定禁止带输赢的牌局/u,
      });
      if (!banSet.ok) return { ok: false, step: '镇长禁赌', reason: 'ban-act-failed' };
      for (let i = 0; i < 8; i += 1) {
        const pending = Object.values(
          h.runtime.state.world.publicGovernance?.authority.offices?.acts ?? {},
        ).find((act) => act.action.kind === 'set-town-rule' && act.status === 'pending-notice');
        if (pending === undefined) break;
        const effectiveAt =
          (pending as { effectiveAt?: number; noticeEndsAt?: number }).effectiveAt ??
          (pending as { noticeEndsAt?: number }).noticeEndsAt ??
          h.runtime.state.world.clock.now + HOUR_MS;
        advanceUntil(h, effectiveAt + 60_000);
      }
      const banned = leisureRulesOf(h.runtime.state.world);
      const hostAfterBanNotice = await h.goAndArrive(host, placeId);
      if (!hostAfterBanNotice.ok)
        return {
          ok: false,
          step: '牌友回到牌桌',
          reason: hostAfterBanNotice.reason ?? 'go-failed',
        };
      const menuAfterBan = await h.look(host, { more: true });
      const noGameLine = !menuAfterBan.items.some((item) => /^在这里组一桌牌局/u.test(item.label));
      h.record(
        '禁赌生效后带输赢牌局不再出现在菜单',
        banned?.mode === 'banned' && noGameLine,
        `规则 ${String(banned?.mode)}，菜单无组牌局=${String(noGameLine)}`,
      );
      if (banned?.mode !== 'banned' || !noGameLine)
        return { ok: false, step: '核对禁赌', reason: 'ban-not-enforced' };

      if (!h.replayIsExact()) return { ok: false, step: '重放核对', reason: 'replay-not-exact' };
      h.record('逐字节重放一致', true, 'journal replay equals live state');
      return { ok: true };
    },
  },
];
