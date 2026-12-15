/**
 * The generation-2 `外地` app's inter-town section: neighbouring towns as outside markets with
 * real resident/enterprise sellers, plus migration plans and neighbour gazettes. All facts are
 * shown as they are; nothing is ranked or recommended. Actions call the real `feature.invoke`
 * operations (`trade.v2.*`, `migrate.*`, `civ.gazette`), so the same rules and accounts decide.
 */
import { migrationFareCents, migrationJourneyTimes } from '@aivilization/society';
import {
  civNeighbours,
  civRouteTo,
  interTownUnitWeightKg,
  interTownV2BoardView,
  readCivMigration,
  readInterTownTradeState,
  receivedGazette,
  type TownDefinition,
} from '@aivilization/world';
import type { W5FeatureKey } from '../featureRegistry';
import { yuanText, timeText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const TOWN_NAMES: Readonly<Record<string, string>> = {
  qingshui: '清水',
  dongdu: '东渡',
  beiling: '北岭',
  lingkou: '岭口',
  hewan: '河湾',
  chengguan: '城关',
};
const townName = (townId: string) => TOWN_NAMES[townId] ?? townId;

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

function unitOf(definition: TownDefinition | undefined, commodity: string): string {
  return definition?.economy.goods.goods.find((good) => good.name === commodity)?.unit ?? '份';
}

function w5On(c: AffordanceContext, key: W5FeatureKey): boolean {
  return (c.manifest.enabledW5Features ?? []).includes(key);
}

function stationLines(c: AffordanceContext): readonly Affordance[] {
  const definition = c.manifest.townDefinition;
  const federation = definition?.civ?.trade?.federation;
  const world = c.state.world;
  const agent = world.agents[c.actorId];
  if (definition === undefined || federation === undefined || agent === undefined) return [];
  if (agent.locationId !== federation.passengerStationId) return [];
  if (!w5On(c, 'inter-town-migration-v1')) return [];
  const ms = readCivMigration(world);
  if (ms === undefined) return [];
  const out: Affordance[] = [];
  const now = world.clock.now;
  const sojourn = ms.sojourners[c.actorId];
  if (sojourn !== undefined) {
    const route = civRouteTo(federation, sojourn.homeTown);
    const fare =
      route === undefined ? 0 : migrationFareCents(route.distanceKm, route.passenger.farePerKm);
    out.push({
      identity: ['intertown-return', sojourn.homeTown],
      snapshot: [fare],
      label: `结束暂住，从客运站返回${townName(sojourn.homeTown)}（路费 ${yuanText(fare)}，身上现金 ${yuanText(agent.balance)}；amount=带回多少元；房产、存款、债务仍留在原镇）`,
      needs: 'amount',
      call: ({ amountCents }) => feature('migrate.return', { cashCents: amountCents }),
    });
    return out;
  }
  for (const toTown of civNeighbours(federation)) {
    const route = civRouteTo(federation, toTown);
    if (route === undefined) continue;
    const times = migrationJourneyTimes({
      now,
      startsAt: federation.startsAt,
      dayLengthMs: federation.dayLengthMs,
      departures: route.passenger.departures,
      distanceKm: route.distanceKm,
      speedKmPerHour: route.passenger.speedKmPerHour,
    });
    const fare = migrationFareCents(route.distanceKm, route.passenger.farePerKm);
    for (const mode of ['sojourn', 'settle'] as const) {
      out.push({
        identity: ['intertown-depart', toTown, mode],
        snapshot: [fare, times.departsAt],
        label:
          mode === 'sojourn'
            ? `从客运站暂住去${townName(toTown)}（${route.distanceKm} 公里，路费另付 ${yuanText(fare)}，最近 ${timeText(times.departsAt, federation.dayLengthMs)} 出发，约 ${timeText(times.arrivesAt, federation.dayLengthMs)} 到；amount=随身带多少元；户籍留在本镇）`
            : `从客运站落户迁往${townName(toTown)}（${route.distanceKm} 公里，路费另付 ${yuanText(fare)}，最近 ${timeText(times.departsAt, federation.dayLengthMs)} 出发，约 ${timeText(times.arrivesAt, federation.dayLengthMs)} 到；amount=随身带多少元；到镇按对方落户名额和空房决定）`,
        needs: 'amount',
        call: ({ amountCents }) =>
          feature('migrate.depart', { toTown, mode, cashCents: amountCents }),
      });
    }
  }
  return out;
}

function appLines(c: AffordanceContext): readonly Affordance[] {
  const definition = c.manifest.townDefinition;
  const federation = definition?.civ?.trade?.federation;
  const world = c.state.world;
  const agent = world.agents[c.actorId];
  if (definition === undefined || federation === undefined || agent === undefined) return [];
  const out: Affordance[] = [];

  // Neighbour gazettes, as they arrived here (never another town's live state).
  if (w5On(c, 'town-gazette-v1')) {
    for (const toTown of civNeighbours(federation)) {
      const gazette = receivedGazette(world, toTown);
      if (gazette === undefined) continue;
      const v = gazette.values;
      const facts = [
        v.population === undefined ? undefined : `人口 ${v.population}`,
        v.medianWageCents === undefined
          ? undefined
          : `工资中位数 ${yuanText(Math.round(v.medianWageCents))}`,
        v.personalTaxScale === undefined ? undefined : `个税顶档 ${v.personalTaxScale} bp`,
        v.businessTaxScale === undefined ? undefined : `工商税 ${v.businessTaxScale} bp`,
        v.postedDepositRateBps === undefined ? undefined : `存款利率 ${v.postedDepositRateBps} bp`,
      ].filter((line): line is string => line !== undefined);
      out.push({
        identity: ['intertown-gazette', toTown, gazette.day],
        snapshot: [gazette.day],
        label: `读${townName(toTown)}镇公报（第 ${gazette.day} 天：${facts.length === 0 ? '公报无数据' : facts.join('，')}）`,
        call: () => feature('civ.gazette', { townId: toTown }),
      });
    }
  }

  // Migration plans: destination, fare, timetable and conditions (do returns the live plan).
  if (w5On(c, 'inter-town-migration-v1')) {
    const now = world.clock.now;
    for (const toTown of civNeighbours(federation)) {
      const route = civRouteTo(federation, toTown);
      if (route === undefined) continue;
      const times = migrationJourneyTimes({
        now,
        startsAt: federation.startsAt,
        dayLengthMs: federation.dayLengthMs,
        departures: route.passenger.departures,
        distanceKm: route.distanceKm,
        speedKmPerHour: route.passenger.speedKmPerHour,
      });
      const fare = migrationFareCents(route.distanceKm, route.passenger.farePerKm);
      const gazette = receivedGazette(world, toTown);
      const gazetteText =
        gazette === undefined
          ? '还没收到对方公报'
          : `对方公报：第 ${gazette.day} 天人口 ${gazette.values.population ?? '无数据'}、空房 ${gazette.values.immigrationVacancies ?? '无数据'}`;
      out.push({
        identity: ['intertown-plan', toTown],
        snapshot: [fare, times.departsAt],
        label: `看迁往${townName(toTown)}的条件（${route.distanceKm} 公里，路费 ${yuanText(fare)}，最近班次 ${timeText(times.departsAt, federation.dayLengthMs)} 出发、约 ${timeText(times.arrivesAt, federation.dayLengthMs)} 到；${gazetteText}；房产存款债务留在本镇）`,
        call: () => feature('migrate.plan', { toTown, mode: 'settle' }),
      });
    }
  }

  // Neighbour offers: personal and enterprise buyers both take the whole offer at landed price.
  if (w5On(c, 'inter-town-trade-v2')) {
    const state = readInterTownTradeState(world);
    if (state !== undefined) {
      const board = interTownV2BoardView({
        projection: world,
        definition,
        townId: federation.townId,
        limit: 60,
      });
      const owned = Object.values(world.enterprises)
        .filter(
          (enterprise) => enterprise.status === 'active' && enterprise.ownerAgentId === c.actorId,
        )
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
      for (const entry of board) {
        const { offer, quote } = entry;
        if (quote === undefined) continue;
        const seller =
          offer.sellerEnterpriseId === undefined
            ? nameOf(c, offer.sellerId)
            : `${world.enterprises[offer.sellerEnterpriseId]?.name ?? offer.sellerEnterpriseId}（${nameOf(c, offer.sellerId)}）`;
        const unit = unitOf(definition, offer.commodity);
        const base =
          `买邻镇${townName(offer.sellerTown)} ${seller} 的 ${offer.commodity} 整单 ${quote.quantity}${unit}：` +
          `货价 ${yuanText(offer.unitPriceCents)}/${unit}，运费 ${yuanText(quote.freightCents)}，落地价合计 ${yuanText(quote.totalCents)}（约 ${yuanText(quote.landedUnitPriceCents)}/${unit}；线路每日运量上限 ${quote.dailyCapacityKg} 公斤，成交按卖方镇当日已用扣减）`;
        if (agent.balance >= quote.totalCents) {
          out.push({
            identity: ['intertown-buy', offer.offerId, 'agent', c.actorId],
            snapshot: [quote.totalCents],
            unitPriceCents: quote.landedUnitPriceCents,
            priceSide: 'pay',
            label: base,
            call: () => feature('trade.v2.buy', { offerId: offer.offerId }),
          });
        }
        for (const enterprise of owned) {
          if (enterprise.balance < quote.totalCents) continue;
          out.push({
            identity: ['intertown-buy', offer.offerId, 'enterprise', enterprise.enterpriseId],
            snapshot: [quote.totalCents],
            unitPriceCents: quote.landedUnitPriceCents,
            priceSide: 'pay',
            label: `以${enterprise.name}的名义${base}（店里现金 ${yuanText(enterprise.balance)}）`,
            call: () =>
              feature('trade.v2.buy', {
                offerId: offer.offerId,
                asEnterpriseId: enterprise.enterpriseId,
              }),
          });
        }
      }

      // Selling to neighbours: personal stock, then each owned firm's stock; price and quantity
      // are the seller's own choice (amount in 元 per unit, quantity in the good's unit).
      const offerFor = (
        accountKind: 'agent' | 'enterprise',
        accountId: string,
        accountLabel: string,
        inventory: Readonly<Record<string, number>>,
        asEnterpriseId?: string,
      ) => {
        for (const [commodity, held] of Object.entries(inventory).sort(([a], [b]) =>
          a.localeCompare(b, 'zh'),
        )) {
          if (!(held >= 1)) continue;
          if (interTownUnitWeightKg(definition, commodity) === undefined) continue;
          const unit = unitOf(definition, commodity);
          out.push({
            identity: ['intertown-offer', accountKind, accountId, commodity],
            snapshot: [],
            label: `挂到邻镇卖 ${commodity}（${accountLabel}，现有 ${Math.floor(held)}${unit}）：quantity=卖多少，amount=每份卖价元`,
            needs: 'amount',
            call: ({ quantity, amountCents }) =>
              feature('trade.v2.offer', {
                commodity,
                quantity,
                unitPrice: amountCents / 100,
                ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
              }),
          });
        }
      };
      offerFor('agent', c.actorId, '自己的货', agent.inventory);
      for (const enterprise of owned)
        offerFor(
          'enterprise',
          enterprise.enterpriseId,
          `${enterprise.name}的货`,
          enterprise.inventory,
          enterprise.enterpriseId,
        );

      // Own open offers can be withdrawn; list each as a fact-backed action.
      for (const record of Object.values(state.offers).sort((left, right) =>
        left.offer.offerId.localeCompare(right.offer.offerId, 'en'),
      )) {
        if (record.offer.sellerId !== c.actorId || record.status !== 'open') continue;
        out.push({
          identity: ['intertown-withdraw', record.offer.offerId],
          snapshot: [],
          label: `撤下我在邻镇的报价：${record.offer.commodity} ${record.offer.quantity}${unitOf(definition, record.offer.commodity)}，每份 ${yuanText(record.offer.unitPriceCents)}`,
          call: () => feature('trade.v2.withdraw', { offerId: record.offer.offerId }),
        });
      }
    }
  }
  return out;
}

export const interTownProvider: AffordanceProvider = {
  id: 'inter-town',
  here: stationLines,
  apps: { 外地: appLines },
};
