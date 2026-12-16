/**
 * Resident-facing market facts (2026-12-16): what public listings and committed deals say about
 * housing rent, shop/premises rent, land and house prices, and what people actually spent on daily
 * living. A read model over committed facts only (functional-districts rent facts, active service
 * offers, fulfilled service orders, public land listings/grants, the property registry's last
 * public price, settled resident purchases, utility bills and transit rides).
 *
 * It never reads the observation side, never uncovers private agreement texts or parties, never
 * ranks, scores or suggests a price. Every line says the category, district, date, area, price and
 * sample count, and states plainly when a district has no recent deal. A town without the
 * functional-districts clause gets no lines and keeps its bytes.
 */
import { landAuctionAsk } from '@aivilization/premises';
import {
  builtStockLedgerOf,
  landAuctionSettings,
  readW3CityProjection,
  serviceStateOf,
  utilityNetworkLedgerOf,
  w3PropertyStateOf,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyManifest, OpenSocietyState } from './types';
import { yuanText } from './units/humanUnits';

const DAY_MS = 86_400_000;
const MARKET_WINDOW_DAYS = 7;
const LIVING_WINDOW_DAYS = 30;

export type MarketFactCategory =
  | 'housing-rent'
  | 'shop-rent'
  | 'homestead'
  | 'commercial-land'
  | 'industrial-land'
  | 'other-land'
  | 'house-sale';

export type MarketFactKind = 'listing' | 'transaction';

type MarketFact = {
  readonly category: MarketFactCategory;
  readonly kind: MarketFactKind;
  readonly at: number;
  readonly districtId: string;
  readonly areaM2?: number;
  /** Rent facts: the contract/listing amount for `rentPeriodDays`; land and house facts: total. */
  readonly priceCents: number;
  /** Present on rent facts only; a calendar month is 30 days. */
  readonly rentPeriodDays?: number;
  readonly note?: string;
  readonly sourceId: string;
};

type CityProjection = NonNullable<ReturnType<typeof readW3CityProjection>>;
type DistrictPlan = NonNullable<CityProjection['districts']>;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const landCategoryOf = (
  use: string | undefined,
  method: string | undefined,
): MarketFactCategory => {
  if (method === 'homestead-allocation' || use === 'residential') return 'homestead';
  if (use === 'commercial' || use === 'mixed-use') return 'commercial-land';
  if (use === 'industrial') return 'industrial-land';
  return 'other-land';
};

const methodLabel = (method: string): string | undefined => {
  if (method === 'judicial-auction') return '司法拍卖';
  if (method === 'listed-floor-price') return '挂牌';
  if (method === 'negotiated-lease') return '协议';
  if (method === 'homestead-allocation') return '宅基地分配';
  return undefined;
};

function resolveAssetLocation(world: WorldProjection, assetId: string): string | undefined {
  if (world.locations[assetId] !== undefined) return assetId;
  const firm = world.enterprises[assetId];
  if (firm?.placeId !== undefined && world.locations[firm.placeId] !== undefined)
    return firm.placeId;
  const building = world.premises?.buildings[assetId];
  if (building !== undefined && world.locations[building.locationId] !== undefined)
    return building.locationId;
  return undefined;
}

function homeLocationOfParcel(definition: TownDefinition, parcelId: string): string | undefined {
  return definition.society.housing.assignment.permit?.homes.find(
    (home) => home.parcelId === parcelId,
  )?.locationId;
}

function latestRentArea(city: ReturnType<typeof readW3CityProjection>, placeId: string) {
  return Object.values(city?.rents ?? {})
    .filter((fact) => fact.placeId === placeId && fact.floorAreaM2 > 0)
    .sort((a, b) => b.at - a.at || a.factId.localeCompare(b.factId, 'en'))[0]?.floorAreaM2;
}

function areaOfPlace(
  world: WorldProjection,
  definition: TownDefinition,
  placeId: string,
): number | undefined {
  const city = readW3CityProjection(world);
  const fromRent = latestRentArea(city, placeId);
  if (fromRent !== undefined) return fromRent;
  const building = Object.values(world.premises?.buildings ?? {})
    .filter((entry) => entry.locationId === placeId && entry.status !== 'demolished')
    .sort((a, b) => b.revision - a.revision || a.id.localeCompare(b.id, 'en'))[0];
  if (building !== undefined && building.blueprint.floorArea > 0)
    return building.blueprint.floorArea;
  const parcelId = definition.society.housing.assignment.permit?.homes.find(
    (home) => home.locationId === placeId,
  )?.parcelId;
  if (parcelId === undefined) return undefined;
  return floorAreaOfParcel(world, definition, parcelId);
}

function floorAreaOfParcel(
  world: WorldProjection,
  definition: TownDefinition,
  parcelId: string,
): number | undefined {
  const ledger = builtStockLedgerOf(world);
  const built = Object.values(ledger?.buildings ?? {})
    .filter((building) => building.parcelId === parcelId)
    .sort((a, b) => a.buildingId.localeCompare(b.buildingId, 'en'));
  const builtArea = built.reduce(
    (sum, building) =>
      sum + building.floors.reduce((floorSum, floor) => floorSum + floor.areaM2, 0),
    0,
  );
  if (builtArea > 0) return builtArea;
  const locationId = homeLocationOfParcel(definition, parcelId);
  if (locationId === undefined) return undefined;
  const city = readW3CityProjection(world);
  return latestRentArea(city, locationId);
}

function districtOfParcel(
  definition: TownDefinition,
  plan: DistrictPlan,
  parcelId: string,
): string | undefined {
  const grant = definition.w3?.landGrant?.parcels?.find((parcel) => parcel.parcelId === parcelId);
  if (grant?.districtId !== undefined) return grant.districtId;
  const locationId = homeLocationOfParcel(definition, parcelId);
  if (locationId === undefined) return undefined;
  return plan?.placeDistricts[locationId] ?? plan?.areaDistricts[locationId];
}

function collectMarketFacts(
  state: OpenSocietyState,
  definition: TownDefinition,
): readonly MarketFact[] {
  const world = state.world;
  const city = readW3CityProjection(world);
  const plan = city?.districts;
  if (city === undefined || plan === undefined || definition.w3?.districts === undefined) return [];
  const districtOfPlace = (placeId: string): string | undefined =>
    plan.placeDistricts[placeId] ?? plan.areaDistricts[placeId];
  const out: MarketFact[] = [];

  // 1. Committed rent facts: the opening slice's leases and every committed MigrantHoused fact.
  for (const fact of Object.values(city.rents ?? {})) {
    if (!isPositive(fact.monthlyRent) || !isPositive(fact.floorAreaM2)) continue;
    const kind = world.locations[fact.placeId]?.kind;
    if (kind === undefined) continue;
    out.push({
      category: kind === 'residence' ? 'housing-rent' : 'shop-rent',
      kind: 'transaction',
      at: fact.at,
      districtId: fact.districtId,
      areaM2: fact.floorAreaM2,
      priceCents: fact.monthlyRent,
      rentPeriodDays: 30,
      sourceId: `rent:${fact.factId}`,
    });
  }

  const services = serviceStateOf(world);
  const addServiceUseRight = (input: {
    readonly kind: MarketFactKind;
    readonly at: number;
    readonly sourceId: string;
    readonly asset: { readonly kind: string; readonly id: string };
    readonly from: number;
    readonly to: number;
    readonly priceCents: number;
  }): void => {
    if (!isPositive(input.priceCents) || input.to <= input.from) return;
    if (input.asset.kind !== 'room' && input.asset.kind !== 'space') return;
    const locationId = resolveAssetLocation(world, input.asset.id);
    const districtId = locationId === undefined ? undefined : districtOfPlace(locationId);
    if (districtId === undefined) return;
    const areaM2 =
      locationId === undefined ? undefined : areaOfPlace(world, definition, locationId);
    out.push({
      category: input.asset.kind === 'room' ? 'housing-rent' : 'shop-rent',
      kind: input.kind,
      at: input.at,
      districtId,
      ...(areaM2 === undefined ? {} : { areaM2 }),
      priceCents: input.priceCents,
      rentPeriodDays: (input.to - input.from) / DAY_MS,
      sourceId: input.sourceId,
    });
  };

  // 2. Public service listings (active room/space use-right offers) and fulfilled orders.
  for (const offer of Object.values(services.offers)) {
    if (!offer.active || offer.effect.kind !== 'use-right') continue;
    addServiceUseRight({
      kind: 'listing',
      at: offer.createdAt,
      sourceId: `offer:${offer.offerId}`,
      asset: offer.effect.asset,
      from: offer.effect.from,
      to: offer.effect.to,
      priceCents: offer.priceCents,
    });
  }
  for (const order of Object.values(services.orders)) {
    if (order.effect.kind !== 'use-right') continue;
    if (order.status !== 'fulfilled' && order.status !== 'confirmed') continue;
    const at = order.acceptedAt ?? order.fulfilledAt ?? order.createdAt;
    addServiceUseRight({
      kind: 'transaction',
      at,
      sourceId: `order:${order.orderId}`,
      asset: order.effect.asset,
      from: order.effect.from,
      to: order.effect.to,
      priceCents: order.priceTerms.priceCents,
    });
  }

  // 3. Public land listings and committed grants (public facts, no private party detail).
  const landTerms = definition.w3?.landGrant;
  const parcelDefs = landTerms?.parcels ?? [];
  const w3 = w3PropertyStateOf(world);
  const granted = w3.landGrants ?? {};
  const settings = landTerms === undefined ? undefined : landAuctionSettings(landTerms);
  const now = world.clock.now;
  for (const parcel of parcelDefs) {
    if (landTerms !== undefined && !landTerms.methods.includes(parcel.method)) continue;
    const districtId = parcel.districtId ?? districtOfParcel(definition, plan, parcel.parcelId);
    if (districtId === undefined) continue;
    if (granted[parcel.parcelId] !== undefined) continue;
    const price =
      parcel.method === 'judicial-auction' && settings !== undefined
        ? landAuctionAsk(parcel, settings, now)
        : parcel.floorPrice;
    if (!isPositive(price)) continue;
    const note = methodLabel(parcel.method);
    out.push({
      category: landCategoryOf(parcel.use, parcel.method),
      kind: 'listing',
      at: parcel.listedAt ?? 0,
      districtId,
      areaM2: parcel.areaSqm,
      priceCents: price,
      ...(note === undefined ? {} : { note }),
      sourceId: `parcel:${parcel.parcelId}`,
    });
  }
  const grantIds = new Set<string>();
  for (const grant of Object.values(granted)) {
    grantIds.add(grant.grantId);
    const parcel = parcelDefs.find((entry) => entry.parcelId === grant.parcelId);
    const districtId = parcel?.districtId ?? districtOfParcel(definition, plan, grant.parcelId);
    if (districtId === undefined || !isPositive(grant.price)) continue;
    const note = methodLabel(grant.method);
    out.push({
      category: landCategoryOf(parcel?.use, grant.method),
      kind: 'transaction',
      at: grant.grantedAt,
      districtId,
      ...(parcel === undefined ? {} : { areaM2: parcel.areaSqm }),
      priceCents: grant.price,
      ...(note === undefined ? {} : { note }),
      sourceId: `grant:${grant.grantId}`,
    });
  }

  // 4. Public property prices: building-title sales and land use-right transfers. The grant's own
  // PropertyRegistered price repeats LandGranted, so it is counted only once.
  const registry = w3.property;
  for (const [propertyId, record] of Object.entries(registry?.records ?? {})) {
    const price = registry?.lastPrice?.[propertyId];
    if (price === undefined || !isPositive(price.price) || grantIds.has(price.factId)) continue;
    const districtId = districtOfParcel(definition, plan, record.parcelId);
    if (districtId === undefined) continue;
    if (record.rightKind === 'building-title') {
      const areaM2 = floorAreaOfParcel(world, definition, record.parcelId);
      out.push({
        category: 'house-sale',
        kind: 'transaction',
        at: price.at,
        districtId,
        ...(areaM2 === undefined ? {} : { areaM2 }),
        priceCents: price.price,
        sourceId: `property:${propertyId}:${price.factId}`,
      });
    } else if (record.rightKind === 'use-right') {
      const parcel = parcelDefs.find((entry) => entry.parcelId === record.parcelId);
      out.push({
        category: landCategoryOf(parcel?.use, parcel?.method),
        kind: 'transaction',
        at: price.at,
        districtId,
        ...(parcel === undefined ? {} : { areaM2: parcel.areaSqm }),
        priceCents: price.price,
        note: '转让',
        sourceId: `property:${propertyId}:${price.factId}`,
      });
    }
  }
  return out;
}

function districtOrder(
  definition: TownDefinition,
  plan: DistrictPlan,
): { readonly ids: readonly string[]; readonly names: Readonly<Record<string, string>> } {
  const declared = definition.w3?.districts?.districts ?? [];
  const ids =
    plan?.districtIds !== undefined && plan.districtIds.length > 0
      ? [...plan.districtIds]
      : declared.map((district) => district.districtId);
  const names: Record<string, string> = {};
  for (const district of declared) names[district.districtId] = district.name;
  return { ids, names };
}

function adjacentDistrictIds(
  definition: TownDefinition,
  plan: DistrictPlan,
  districtId: string,
  limit = 2,
): readonly string[] {
  const terms = definition.w3?.districts;
  const { ids } = districtOrder(definition, plan);
  const distances = (terms?.distances ?? [])
    .flatMap((entry) => {
      if (entry.fromDistrictId === districtId)
        return [{ id: entry.toDistrictId, m: entry.distanceM }];
      if (entry.toDistrictId === districtId)
        return [{ id: entry.fromDistrictId, m: entry.distanceM }];
      return [];
    })
    .filter((entry) => entry.id !== districtId && ids.includes(entry.id))
    .sort((a, b) => a.m - b.m || a.id.localeCompare(b.id, 'en'));
  const chosen: string[] = [];
  for (const entry of distances) if (!chosen.includes(entry.id)) chosen.push(entry.id);
  if (chosen.length < limit)
    for (const id of ids) {
      if (id === districtId || chosen.includes(id)) continue;
      chosen.push(id);
      if (chosen.length >= limit) break;
    }
  return chosen.slice(0, limit);
}

function actorDistrictId(
  state: OpenSocietyState,
  definition: TownDefinition,
  plan: DistrictPlan,
  actorId: string | undefined,
): string | undefined {
  const agent = actorId === undefined ? undefined : state.world.agents[actorId];
  const place = agent?.locationId ?? agent?.residenceLocationId ?? undefined;
  if (place !== undefined) {
    const district = plan.placeDistricts[place] ?? plan.areaDistricts[place];
    if (district !== undefined) return district;
  }
  const centre = definition.w3?.districts?.townCentreDistrictId;
  if (centre !== undefined && plan.districtIds.includes(centre)) return centre;
  return plan.districtIds[0];
}

function districtChainFor(
  state: OpenSocietyState,
  definition: TownDefinition,
  plan: DistrictPlan,
  input: {
    readonly actorId?: string;
    readonly districtId?: string;
    readonly districtIds?: readonly string[];
  },
): readonly string[] {
  if (input.districtIds !== undefined && input.districtIds.length > 0)
    return input.districtIds.filter((id) => plan.districtIds.includes(id));
  const own = input.districtId ?? actorDistrictId(state, definition, plan, input.actorId);
  if (own === undefined) return [];
  return [own, ...adjacentDistrictIds(definition, plan, own)].filter(
    (id, index, all) => all.indexOf(id) === index,
  );
}

const dayNumber = (at: number, dayLengthMs: number): number =>
  Math.max(1, Math.floor(at / dayLengthMs) + 1);

const areaText = (areaM2: number | undefined): string => {
  if (areaM2 === undefined || !isPositive(areaM2)) return '面积未记';
  const rounded = Math.round(areaM2 * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}㎡`;
};

const monthlyRentCents = (fact: MarketFact): number => {
  if (fact.rentPeriodDays === undefined || Math.abs(fact.rentPeriodDays - 30) < 1e-6)
    return fact.priceCents;
  return Math.round((fact.priceCents * 30) / fact.rentPeriodDays);
};

const periodDaysText = (days: number): string => {
  const rounded = Math.round(days * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} 天`;
};

const priceText = (fact: MarketFact): string => {
  if (fact.rentPeriodDays !== undefined) {
    if (Math.abs(fact.rentPeriodDays - 30) < 1e-6) return `${yuanText(fact.priceCents)}/月`;
    return `${yuanText(monthlyRentCents(fact))}/月（${periodDaysText(fact.rentPeriodDays)}共 ${yuanText(fact.priceCents)}）`;
  }
  return yuanText(fact.priceCents);
};

const sampleText = (fact: MarketFact, dayLengthMs: number): string => {
  const note = fact.note === undefined || fact.note === '挂牌' ? '' : `，${fact.note}`;
  return `第 ${dayNumber(fact.at, dayLengthMs)} 天 ${areaText(fact.areaM2)} ${priceText(fact)}${note}`;
};

const recent = (fact: MarketFact, now: number): boolean =>
  fact.at >= now - MARKET_WINDOW_DAYS * DAY_MS && fact.at <= now + 1;

const CATEGORY_LABEL: Readonly<Record<MarketFactCategory, string>> = {
  'housing-rent': '住房租金',
  'shop-rent': '铺面租金',
  homestead: '宅基地',
  'commercial-land': '商用地',
  'industrial-land': '工业用地',
  'other-land': '其他地块',
  'house-sale': '房屋买卖',
};

function categorySummary(
  category: MarketFactCategory,
  facts: readonly MarketFact[],
  districts: readonly { readonly id: string; readonly name: string }[],
  now: number,
  dayLengthMs: number,
): string {
  const label = CATEGORY_LABEL[category];
  const districtNames = districts.map((district) => district.name).join('、');
  const scoped = facts.filter((fact) => fact.category === category);
  const shown = scoped.filter((fact) => fact.kind === 'listing' || recent(fact, now));
  if (shown.length === 0) return `${label}（${districtNames}）：挂牌无，成交近期没有成交`;
  const parts: string[] = [];
  const own = districts[0];
  if (own !== undefined && !shown.some((fact) => fact.districtId === own.id))
    parts.push(`${own.name}：挂牌无，成交近期没有成交`);
  for (const district of districts) {
    const here = shown.filter((fact) => fact.districtId === district.id);
    if (here.length === 0) continue;
    const listings = here
      .filter((fact) => fact.kind === 'listing')
      .sort((a, b) => b.at - a.at || b.sourceId.localeCompare(a.sourceId, 'en'));
    const deals = here
      .filter((fact) => fact.kind === 'transaction')
      .sort((a, b) => b.at - a.at || b.sourceId.localeCompare(a.sourceId, 'en'));
    const pieces: string[] = [];
    if (listings.length > 0)
      pieces.push(`挂牌 ${listings.length} 笔（${sampleText(listings[0]!, dayLengthMs)}）`);
    if (deals.length === 0) pieces.push('成交近期没有成交');
    else if (deals.length === 1)
      pieces.push(`成交近 7 天只有 1 笔（${sampleText(deals[0]!, dayLengthMs)}）`);
    else pieces.push(`成交近 7 天 ${deals.length} 笔（最近${sampleText(deals[0]!, dayLengthMs)}）`);
    parts.push(`${district.name}：${pieces.join('，')}`);
  }
  const anyListing = shown.some((fact) => fact.kind === 'listing');
  return `${label}：${parts.join('；')}${anyListing ? '' : '；挂牌无'}`;
}

const THEME_LABEL: Readonly<Record<string, string>> = {
  housing: '住房行情',
  shop: '铺面行情',
  land: '地块行情',
};

/** One compact line for the requested market categories and district chain. */
export function marketFactLine(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId?: string;
  readonly districtId?: string;
  readonly districtIds?: readonly string[];
  readonly categories: readonly MarketFactCategory[];
  readonly label?: string;
  readonly dayLengthMs?: number;
}): string | undefined {
  const definition = input.manifest.townDefinition;
  const city = readW3CityProjection(input.state.world);
  const plan = city?.districts;
  if (definition === undefined || plan === undefined || definition.w3?.districts === undefined)
    return undefined;
  const chain = districtChainFor(input.state, definition, plan, input);
  if (chain.length === 0) return undefined;
  const names = districtOrder(definition, plan).names;
  const districts = chain.map((id) => ({ id, name: names[id] ?? id }));
  const facts = collectMarketFacts(input.state, definition);
  const dayLengthMs = input.dayLengthMs ?? DAY_MS;
  const now = input.state.world.clock.now;
  const sections = input.categories.map((category) =>
    categorySummary(category, facts, districts, now, dayLengthMs),
  );
  if (sections.length === 0) return undefined;
  const prefix =
    input.label ??
    (input.categories.length === 1 && input.categories[0] === 'housing-rent'
      ? THEME_LABEL['housing']
      : input.categories.length === 1 && input.categories[0] === 'shop-rent'
        ? THEME_LABEL['shop']
        : THEME_LABEL['land']);
  return `${prefix}｜${sections.join('；')}。`;
}

/** One compact line of real recent living costs: food, housing, utilities and transport. */
export function livingCostLine(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
): string | undefined {
  const definition = manifest.townDefinition;
  const city = readW3CityProjection(state.world);
  if (definition === undefined || city?.districts === undefined) return undefined;
  const world = state.world;
  const now = world.clock.now;
  const start = now - LIVING_WINDOW_DAYS * DAY_MS;

  const goods = definition.economy.goods.goods as readonly {
    readonly name: string;
    readonly priceCategory?: string;
    readonly satiety?: number;
  }[];
  const foodGoods = new Set(
    goods
      .filter((good) => good.priceCategory === 'food' || (good.satiety ?? 0) > 0)
      .map((good) => good.name),
  );
  let foodCount = 0;
  let foodCents = 0;
  const buyers = new Set<string>();
  for (const order of Object.values(world.residentCommerce?.orders ?? {})) {
    if (order.kind !== 'goods' || order.buyerAccount !== undefined) continue;
    if (order.status !== 'completed' && order.status !== 'settled') continue;
    const at = order.deliveredAt ?? order.at;
    if (at < start || at > now + 1) continue;
    if (!foodGoods.has(order.commodity)) continue;
    const amount = Math.max(0, order.total - (order.refunded ?? 0));
    if (amount <= 0) continue;
    foodCount += 1;
    foodCents += amount;
    buyers.add(order.buyerId);
  }
  const food =
    foodCount === 0 || buyers.size === 0
      ? '吃：近 30 天没有居民食品成交'
      : `吃：近 30 天居民食品成交 ${foodCount} 笔共 ${yuanText(foodCents)}（${buyers.size} 位居民买过，按买过的人均 ${yuanText(Math.round(foodCents / buyers.size))}）`;

  const facts = collectMarketFacts(state, definition);
  const housingDeals = facts.filter(
    (fact) =>
      fact.category === 'housing-rent' &&
      fact.kind === 'transaction' &&
      fact.at >= start &&
      fact.at <= now + 1,
  );
  let housing: string;
  if (housingDeals.length === 0) housing = '住：近 30 天没有住房租金成交';
  else {
    const rents = housingDeals.map(monthlyRentCents).sort((a, b) => a - b);
    const lo = rents[0]!;
    const hi = rents[rents.length - 1]!;
    housing = `住：近 30 天住房租金成交 ${housingDeals.length} 笔，月租 ${lo === hi ? yuanText(lo) : `${yuanText(lo)}–${yuanText(hi)}`}`;
  }

  // No utility ledger (or no bill yet): report no bills rather than invent a tariff-based estimate.
  const utility = utilityNetworkLedgerOf(world);
  const bills = (utility?.bills ?? []).filter(
    (bill) =>
      bill.at >= start &&
      bill.at <= now + 1 &&
      bill.amount > 0 &&
      utility?.connections[bill.connectionId]?.customerKind === 'household',
  );
  const utilities =
    utility === undefined || bills.length === 0
      ? '水电：近 30 天没有住宅水电账单'
      : (() => {
          const total = bills.reduce((sum, bill) => sum + bill.amount, 0);
          return `水电：近 30 天住宅水电账单 ${bills.length} 笔，平均每笔 ${yuanText(Math.round(total / bills.length))}`;
        })();

  const rides = Object.values(city.transit?.rides ?? {}).filter(
    (ride) =>
      ride.status === 'departed' &&
      ride.departureAt >= start &&
      ride.departureAt <= now + 1 &&
      ride.fare > 0,
  );
  const riders = new Set(rides.map((ride) => ride.riderId));
  const transport =
    rides.length === 0 || riders.size === 0
      ? '交通：近 30 天没有公交乘车记录'
      : (() => {
          const total = rides.reduce((sum, ride) => sum + ride.fare, 0);
          return `交通：近 30 天公交乘车 ${rides.length} 次，${riders.size} 人乘坐，人均 ${yuanText(Math.round(total / riders.size))}`;
        })();

  return `生活开支（按近 30 天已提交记录）｜${food}；${housing}；${utilities}；${transport}。`;
}

/** Outsider-facing brief: the town centre and its adjacent districts, plus living-cost facts. */
export function migrantMarketFacts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  districtId?: string,
): { readonly marketFacts: readonly string[]; readonly livingCost: readonly string[] } {
  const dayLengthMs = manifest.rhythm?.dayLengthMs ?? DAY_MS;
  const base = {
    state,
    manifest,
    ...(districtId === undefined ? {} : { districtId }),
    dayLengthMs,
  };
  const marketFacts: string[] = [];
  const housing = marketFactLine({
    ...base,
    categories: ['housing-rent', 'house-sale'],
    label: '住房行情',
  });
  if (housing !== undefined) marketFacts.push(housing);
  const shop = marketFactLine({ ...base, categories: ['shop-rent'], label: '铺面行情' });
  if (shop !== undefined) marketFacts.push(shop);
  const land = marketFactLine({
    ...base,
    categories: ['homestead', 'commercial-land'],
    label: '地块行情',
  });
  if (land !== undefined) marketFacts.push(land);
  const living = livingCostLine(state, manifest);
  return {
    marketFacts,
    livingCost: living === undefined ? [] : [living],
  };
}
