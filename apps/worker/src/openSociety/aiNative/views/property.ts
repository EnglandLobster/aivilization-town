/**
 * The `property` and `utilities` tables.
 */
import {
  landAuctionAsk,
  parcelRightHolder,
  propertyShareOf,
  workLeftMs,
} from '@aivilization/premises';
import { useRightIsLive } from '@aivilization/services';
import {
  builtPlaces,
  firmAt,
  hasActiveFormalEmployment,
  landAuctionSettings,
  listedParcels,
  parseEnterprisePartyId,
  propertyRegistryOf,
  readStateOwnedState,
  resolveAgentResidenceLocationId,
  serviceStateOf,
  siteHands,
  siteOwner,
  utilityNetworkLedgerOf,
  vacantShopfronts,
  w3PropertyStateOf,
  wasteStockLedgerOf,
  workRoomAt,
  type ConstructionSite,
  type WorldProjection,
  landCents,
  landPricesOf,
  landUseOf,
  shopRentCents,
  spotOfParcel,
} from '@aivilization/world';
import { townRepresentativeOf } from '../../agreements/agreementPolicy';
import { wholeLeasesOf } from '../../housing/holding';
import { homesOfYard, propertyName } from '../../housing/homeNames';
import { legalCapacityOf } from '../../lifeCourse/legalCapacity';
import { courtSales } from '../../mortgage/courtSale';
import { buyCall, courtSaleText } from '../../mortgage/courtSaleWords';
import { buildMortgagePlans, enrichResidentialTierView } from '../../mortgage/view';
import { homeRef, ordinaryHomeCall, ordinaryHomes } from '../../housing/ordinaryHomes';
import { goingRents, homesWithRoom, type HomeWithRoom } from '../../newcomers/townOpenings';
import { goingAt, goingAtPlace } from '../../property/landWords';
import { goingDailyWageCents, materialOffers } from '../../property/buildCost';
import { houseTypeRows } from '../../property/houseOffers';
import { houseTypesOf } from '../../property/houseTypes';
import { officeDeciding } from '../../property/context';
import { standsText } from '../../property/buildingLines';
import { publishedParcel } from '../../property/parcels';
import { buildInfrastructureProjectsView } from '../../publicInfra';
import { yuanText } from '../../units/humanUnits';
import type { QueryContext } from '../queryContext';
import { centsToYuan, formatTownTime, placeNameOf, residentNameOf } from '../selfHeal';
import { type AiQueryArgs, type AiQueryInput, dayMsOf, matchesText, walkMinOf } from './shared';

/** Somebody rents it, whole or a bed of it: it cannot be let as a shop now. */
const hasTenant = (w: WorldProjection, placeId: string): boolean =>
  Object.values(serviceStateOf(w).useRights).some(
    (right) => right.locationId === placeId && useRightIsLive(right, w.clock.now),
  );

/** Shops nobody is in: the town's, at their rent, and residents' buildings, by agreement. */
function shopsToLet(c: QueryContext) {
  const w = c.state.world;
  const mayorId = townRepresentativeOf(w);
  const row = (placeId: string) => ({
    placeId,
    placeName: placeNameOf(c.state, placeId),
    holds: workRoomAt(w, placeId) ?? null,
    // An inn has beds to let.
    beds: w.locations[placeId]?.kind === 'residence' ? w.locations[placeId]!.capacity : null,
    walkMin: walkMinOf(c, placeId) ?? null,
  });
  /** What shops go for a square metre there; whoever holds one asks what they like. */
  const nearbyShops = (placeId: string) => {
    const going = goingAtPlace(w, placeId, 'shop');
    return going === undefined
      ? {}
      : {
          goingRentYuanPerSqm: centsToYuan(going.shopRentCentsPerSqm),
          why: going.why,
        };
  };
  const built = builtPlaces(w).flatMap(({ parcelId, locationId }) => {
    const holderId = parcelRightHolder(propertyRegistryOf(w), parcelId, 'building-title');
    return holderId === undefined ||
      !w.locations[locationId]?.activityAffinities.includes('work') ||
      firmAt(w, locationId) !== undefined ||
      hasTenant(w, locationId)
      ? []
      : [
          {
            ...row(locationId),
            landlordId: holderId,
            landlordName: residentNameOf(c.state, holderId, c.manifest),
            monthlyRentYuan: null,
            ...nearbyShops(locationId),
          },
        ];
  });
  return [
    ...built,
    ...vacantShopfronts(w, c.policies.shopfronts ?? []).map((shop) => ({
      ...row(shop.placeId),
      landlordId: 'public',
      landlordName:
        mayorId === undefined
          ? '镇上'
          : `镇上，镇长 ${residentNameOf(c.state, mayorId, c.manifest)}（${mayorId}）代签`,
      areaSqm: shop.areaSqm,
      monthlyRentYuan: centsToYuan(shopRentCents(w, shop)),
      why: goingAt(w, spotOfParcel(w, shop.parcelId), shop.use)?.why ?? null,
    })),
  ];
}

/** The town's shops asked for by name that are not to let: who rents each until when, and who is in it. */
function shopsTaken(c: QueryContext, filter: string) {
  const w = c.state.world;
  const called = (partyId: string): string =>
    w.enterprises[parseEnterprisePartyId(partyId) ?? '']?.name ??
    `${residentNameOf(c.state, partyId, c.manifest)}（${partyId}）`;
  return (c.policies.shopfronts ?? []).flatMap(({ placeId }) => {
    const name = placeNameOf(c.state, placeId);
    if (!matchesText(placeId, filter) && !matchesText(name, filter)) return [];
    const [lease] = wholeLeasesOf(w, placeId, w.clock.now);
    const firm = firmAt(w, placeId);
    return lease === undefined && firm === undefined
      ? []
      : [
          {
            placeId,
            placeName: name,
            landlordId: 'public',
            rentedBy: lease === undefined ? null : called(lease.customerId),
            rentedUntil: lease === undefined ? null : formatTownTime(lease.to, dayMsOf(c.policies)),
            shopInside: firm?.name ?? null,
          },
        ];
  });
}

/** Asked for as `filter`, the whole catalogue is what is shown. */
const HOUSE_TYPES = '房型';

export function queryProperty(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const dayMs = dayMsOf(input.policies);
  const houseTypes = houseTypesOf(input.manifest.townDefinition);
  if (args.filter === HOUSE_TYPES)
    return {
      topic: 'property',
      asOf: formatTownTime(w.clock.now, dayMs),
      houseTypes: houseTypeRows(input, houseTypes),
    };
  /** The type of the building on a parcel, where it was built from the catalogue. */
  const typeOn = (parcelId: string) =>
    Object.values(w.premises?.builtStock?.buildings ?? {}).find((one) => one.parcelId === parcelId)
      ?.houseTypeId ?? null;
  const p = w3PropertyStateOf(w);
  const called = (id: string): string => propertyName(w, input.manifest.townDefinition, id);

  const grants = Object.values(p.landGrants ?? {})
    .filter((entry) => {
      if (args.scope === 'mine' && entry.granteeId !== actorId) return false;
      if (
        args.filter !== undefined &&
        !matchesText(entry.parcelId, args.filter) &&
        !matchesText(entry.grantId, args.filter)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.parcelId.localeCompare(b.parcelId, 'en'))
    .map((entry) => ({
      grantId: entry.grantId,
      parcelId: entry.parcelId,
      granteeId: entry.granteeId,
      priceYuan: centsToYuan(entry.price),
      method: entry.method,
      grantedAt: formatTownTime(entry.grantedAt, dayMs),
    }));

  const permits = Object.values(p.permits ?? {})
    .filter((entry) => {
      if (args.scope === 'mine' && entry.applicantId !== actorId) return false;
      if (args.scope === 'open' && entry.status !== 'applied' && entry.status !== 'granted')
        return false;
      if (
        args.filter !== undefined &&
        !matchesText(entry.permitId, args.filter) &&
        !matchesText(entry.parcelId, args.filter)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.permitId.localeCompare(b.permitId, 'en'))
    .map((entry) => ({
      permitId: entry.permitId,
      parcelId: entry.parcelId,
      applicantId: entry.applicantId,
      houseType: entry.houseTypeId ?? null,
      floorAreaSqm: entry.floorAreaSqm,
      status: entry.status,
      used: p.construction?.usedPermits?.[entry.permitId] !== undefined,
    }));

  /** What a parcel goes for between people now, and why there. */
  const goingFor = (parcelId: string, use: string, areaSqm: number) => {
    const [prices, spot] = [landPricesOf(w), spotOfParcel(w, parcelId)];
    return prices === undefined || spot === undefined
      ? {}
      : {
          goingLandPriceYuan: centsToYuan(landCents(prices, spot, landUseOf(use), areaSqm)),
          why: goingAt(w, spot, landUseOf(use))?.why ?? null,
        };
  };
  /** What the ground under a house goes for, for whoever thinks of buying or selling it. */
  const goingOf = (parcelId: string) => {
    const parcel = input.manifest.townDefinition?.w1?.land.parcels.find(
      (one) => one.parcelId === parcelId,
    );
    const granted = input.manifest.townDefinition?.w3?.landGrant?.parcels?.find(
      (one) => one.parcelId === parcelId,
    );
    const areaSqm = granted?.areaSqm ?? parcel?.areaSqm;
    return areaSqm === undefined
      ? {}
      : goingFor(parcelId, granted?.use ?? parcel?.use ?? 'residential', areaSqm);
  };
  const properties = Object.values(p.property?.records ?? {})
    .filter((entry) => {
      if (args.scope === 'mine' && entry.holderId !== actorId) return false;
      if (
        args.filter !== undefined &&
        !matchesText(entry.propertyId, args.filter) &&
        !matchesText(called(entry.propertyId), args.filter) &&
        !matchesText(entry.parcelId, args.filter)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.propertyId.localeCompare(b.propertyId, 'en'))
    .map((entry) => ({
      propertyId: entry.propertyId,
      propertyName: called(entry.propertyId),
      parcelId: entry.parcelId,
      houseType: entry.rightKind === 'building-title' ? typeOn(entry.parcelId) : null,
      holderId: entry.holderId,
      holderName:
        w.enterprises[entry.holderId]?.name ??
        residentNameOf(state, entry.holderId, input.manifest),
      rightKind: entry.rightKind,
      ...goingOf(entry.parcelId),
      liens: entry.liens.map((l) => ({
        lienId: l.lienId,
        holderId: l.holderId,
        securedAmountYuan: centsToYuan(l.amount),
      })),
    }));

  /** What the town found keeps a site standing, as long as nobody has worked on it since. */
  const standsStill = ({ stall, lastWorkedAt = 0 }: ConstructionSite) =>
    stall === undefined || lastWorkedAt > stall.at ? {} : { standsStill: standsText(stall) };
  const openConstructions = Object.entries(p.construction?.open ?? {})
    .filter(([id, proj]) => {
      const builderId = w.enterprises[proj.enterpriseId]?.ownerAgentId;
      if (args.scope === 'mine' && siteOwner(w, proj) !== actorId && builderId !== actorId)
        return false;
      if (
        args.filter !== undefined &&
        !matchesText(id, args.filter) &&
        !matchesText(proj.parcelId, args.filter)
      )
        return false;
      return true;
    })
    .map(([id, proj]) => ({
      processId: id,
      parcelId: proj.parcelId,
      ownerId: siteOwner(w, proj),
      houseType: proj.houseTypeId,
      houseName: proj.houseName,
      floorAreaSqm: proj.floors.reduce((sum, f) => sum + f.areaM2, 0),
      status: 'under-construction',
      uses: [...new Set(proj.floors.map((f) => f.use))],
      startedAt: formatTownTime(proj.at, dayMs),
      placeId: proj.place.locationId,
      builderFirmId: proj.enterpriseId,
      builtPercent: Math.floor((proj.workedMs / proj.workMs) * 100),
      workHoursLeft: Math.round(workLeftMs(proj) / 3_600_000),
      handsNow: siteHands(w, proj).length,
      ...standsStill(proj),
      ...(proj.dueAt === undefined ? {} : { dueAt: formatTownTime(proj.dueAt, dayMs) }),
    }));

  const recentSales = Object.entries(p.property?.lastPrice ?? {})
    .slice(-30)
    .map(([propertyId, fact]) => ({
      propertyId,
      propertyName: called(propertyId),
      priceYuan: centsToYuan(fact.price),
      at: formatTownTime(fact.at, dayMs),
    }));

  const permitTerms = input.manifest.townDefinition?.w3?.permits;
  /** How wide a lot is along its street and how deep: what a house type has to fit into. */
  const lotOf = (parcelId: string) => {
    const { townDefinition } = input.manifest;
    const lot =
      townDefinition === undefined ? undefined : publishedParcel(townDefinition, parcelId);
    return lot === undefined
      ? {}
      : { lotWidthM: Math.floor(lot.widthM), lotDepthM: Math.floor(lot.depthM) };
  };
  const landTerms = input.manifest.townDefinition?.w3?.landGrant;
  const grantedMap = p.landGrants ?? {};
  const myBalance = w.agents[actorId]?.balance ?? 0;
  const c = input;
  const approverId =
    landTerms === undefined ? undefined : officeDeciding(w, landTerms.grantOfficeIds, actorId);
  const auctionCfg = landTerms === undefined ? undefined : landAuctionSettings(landTerms);
  const availableParcels =
    landTerms === undefined || auctionCfg === undefined
      ? []
      : listedParcels(w, landTerms)
          .filter((parcel) => grantedMap[parcel.parcelId] === undefined)
          .filter((parcel) => landTerms.methods.includes(parcel.method))
          .filter(
            (parcel) =>
              args.filter === undefined ||
              matchesText(parcel.parcelId, args.filter) ||
              matchesText(parcel.districtId, args.filter) ||
              matchesText(parcel.use, args.filter),
          )
          .map((parcel) => {
            const currentAskCents =
              parcel.method === 'judicial-auction'
                ? landAuctionAsk(parcel, auctionCfg, w.clock.now)
                : parcel.floorPrice;
            const requiresOfficeConsent =
              parcel.method === 'negotiated-lease' || parcel.method === 'homestead-allocation';
            return {
              parcelId: parcel.parcelId,
              areaSqm: parcel.areaSqm,
              ...lotOf(parcel.parcelId),
              use: parcel.use,
              ...(parcel.districtId === undefined ? {} : { districtId: parcel.districtId }),
              method: parcel.method,
              ...goingFor(parcel.parcelId, parcel.use, parcel.areaSqm),
              currentAskYuan: centsToYuan(currentAskCents),
              affordable: myBalance + 1e-9 >= currentAskCents,
              requiresOfficeConsent,
              ...(requiresOfficeConsent && approverId !== undefined
                ? {
                    approverOfficeHolderId: approverId,
                    approverOfficeHolderName: residentNameOf(state, approverId, input.manifest),
                  }
                : {}),
            };
          });

  const registry = propertyRegistryOf(w);
  const heldParcelIds = new Set<string>();
  const allPublishedParcels = [
    ...(landTerms?.parcels ?? []).map((entry) => ({
      parcelId: entry.parcelId,
      areaSqm: entry.areaSqm,
      use: entry.use,
      districtId: entry.districtId,
    })),
    ...(input.manifest.townDefinition?.w1?.land.parcels ?? []).map((entry) => ({
      parcelId: entry.parcelId,
      areaSqm: entry.areaSqm,
      use: permitTerms?.defaultUse ?? 'residential',
      districtId: undefined,
    })),
  ];
  const heldUnbuiltParcels = allPublishedParcels
    .filter((entry) => {
      if (heldParcelIds.has(entry.parcelId)) return false;
      const holder = parcelRightHolder(registry, entry.parcelId, 'use-right');
      if (holder !== actorId) return false;
      heldParcelIds.add(entry.parcelId);
      return true;
    })
    .map((entry) => {
      const activePermit = Object.values(p.permits ?? {}).find(
        (perm) =>
          perm.parcelId === entry.parcelId &&
          perm.applicantId === actorId &&
          (perm.status === 'applied' || perm.status === 'granted') &&
          p.construction?.usedPermits?.[perm.permitId] === undefined,
      );
      return {
        parcelId: entry.parcelId,
        areaSqm: entry.areaSqm,
        ...lotOf(entry.parcelId),
        use: entry.use,
        ...goingFor(entry.parcelId, entry.use, entry.areaSqm),
        ...(entry.districtId === undefined ? {} : { districtId: entry.districtId }),
        permitStatus: activePermit?.status ?? 'none',
        ...(activePermit === undefined ? {} : { permitId: activePermit.permitId }),
      };
    });

  const specs = input.manifest.townDefinition?.w2?.builtStock?.specs ?? [];
  const cents = (value: number | undefined) => (value === undefined ? null : centsToYuan(value));
  const buildMaterials = [...new Set(specs.flatMap((spec) => Object.keys(spec.materialCosts)))]
    .sort((a, b) => a.localeCompare(b, 'zh'))
    .map((good) => {
      const { commodity, townCents, townStock, portCents, portLeftToday } = materialOffers(c, good);
      return {
        commodity,
        townPriceYuan: cents(townCents),
        townStock,
        portPriceYuan: cents(portCents),
        portLeftToday: portLeftToday ?? null,
      };
    });
  /** Who could build it: people without a job here, and what those with one are paid. */
  const buildHands = {
    peopleWithoutJob: Object.keys(w.agents).filter(
      (id) =>
        state.residents[id]?.gone === undefined &&
        legalCapacityOf(state, id) === 'full' &&
        !hasActiveFormalEmployment(w, id),
    ).length,
    goingDailyWageYuan: cents(goingDailyWageCents(w)),
    // A person-day is a practised hand's; who never built does this much of it.
    beginnerShareOfPersonDay:
      input.manifest.townDefinition?.gen2?.proficiency?.steps[0]?.output ?? null,
  };
  const rents = goingRents(w);
  const monthlyRents = {
    perBedYuan: cents(rents.bedCents),
    bedLeases: rents.bedRents,
    perHomeYuan: cents(rents.homeCents),
    homeLeases: rents.homeRents,
  };

  const me = w.agents[actorId];
  const upgradePolicy = input.policies.residentialTierUpgrade;
  const currentTier = me?.residentialTier ?? 1;
  const maxTier =
    upgradePolicy?.maxResidentialTier ??
    (upgradePolicy !== undefined && upgradePolicy.costs.length > 0
      ? Math.max(...upgradePolicy.costs.map((entry) => entry.targetResidentialTier))
      : undefined);
  const nextTier = maxTier !== undefined && currentTier >= maxTier ? null : currentTier + 1;
  const nextCost =
    nextTier === null
      ? undefined
      : upgradePolicy?.costs.find((entry) => entry.targetResidentialTier === nextTier);
  const myResidentialTier = enrichResidentialTierView(
    { state, manifest: input.manifest, policies: input.policies, actorId },
    {
      currentTier,
      maxTier: maxTier ?? null,
      nextTier,
      ...(nextCost === undefined
        ? {}
        : {
            requirements: {
              currencyCostYuan: centsToYuan(nextCost.currencyCost ?? 0),
              minEducationScore: nextCost.minEducationScore ?? 0,
              inventoryCosts: nextCost.inventoryCosts ?? {},
            },
            canUpgrade:
              me !== undefined &&
              me.balance >= (nextCost.currencyCost ?? 0) &&
              me.educationScore >= (nextCost.minEducationScore ?? 0) &&
              Object.entries(nextCost.inventoryCosts ?? {}).every(
                ([good, need]) => (me.inventory[good] ?? 0) >= need,
              ),
          }),
    },
  );
  const ordinary = ordinaryHomes(w, input.manifest.townDefinition, actorId);
  const withRoom = homesWithRoom(state, input.manifest.townDefinition);
  /** Nobody picks a home by a formula: what whoever looks for one compares it with, and how many look. */
  const besideMyEmptyBeds = (home: HomeWithRoom): string => {
    const looking = Object.values(w.agents).filter(
      (one) =>
        state.residents[one.agentId]?.gone === undefined &&
        resolveAgentResidenceLocationId(w, one) === null,
    ).length;
    const others = withRoom.filter(({ placeId }) => placeId !== home.placeId);
    const beds = others.reduce((sum, one) => sum + one.beds, 0);
    const last =
      home.lastMonthlyRentCents === undefined
        ? ''
        : `；这里上次月租 ${yuanText(home.lastMonthlyRentCents)}（${home.lastRentFor}）`;
    const usual =
      rents.bedCents === undefined ? '' : `，镇上一张床一般 ${yuanText(rents.bedCents)}`;
    return `空着 ${home.beds} 张床：镇上没住处的居民 ${looking} 人，别处还空着 ${beds} 张床${ordinary === undefined ? '' : `和 ${ordinary.free} 套普通房`}${last}${usual}`;
  };
  const mortgagePlans = buildMortgagePlans({
    state,
    manifest: input.manifest,
    policies: input.policies,
    actorId,
  });

  const soldByCourt = courtSales(state, input.manifest).map((sale) => ({
    propertyId: sale.record.propertyId,
    terms: courtSaleText(state, input.manifest, sale),
    toBuy: buyCall(sale),
  }));
  return {
    topic: 'property',
    asOf: formatTownTime(w.clock.now, dayMs),
    homesWithRoom: withRoom.map((home) => ({
      placeId: home.placeId,
      placeName: placeNameOf(state, home.placeId),
      holders: home.holderIds.map((id) => ({
        id,
        name: residentNameOf(state, id, input.manifest),
        home: homesOfYard(w, input.manifest.townDefinition, home.placeId)
          .filter(({ record }) => propertyShareOf(record, id) > 0)
          .map(({ name }) => name)
          .join('、'),
      })),
      freeBeds: home.beds,
      lastMonthlyRentYuan:
        home.lastMonthlyRentCents === undefined ? null : centsToYuan(home.lastMonthlyRentCents),
      lastRentFor: home.lastRentFor ?? null,
      why: goingAtPlace(w, home.placeId, 'home')?.why ?? null,
      ...(home.holderIds.includes(actorId) ? { stillEmpty: besideMyEmptyBeds(home) } : {}),
    })),
    ...(ordinary === undefined || ordinary.free === 0
      ? {}
      : {
          ordinaryHomesToRent: {
            use: '住宅，只能住人，不能登记开店',
            free: ordinary.free,
            sleeps: ordinary.beds,
            someOfThem: ordinary.homes.map(({ houseId, name, monthlyCents, walkMin, why }) => ({
              placeId: homeRef({ houseId }),
              placeName: name,
              monthlyRentYuan: centsToYuan(monthlyCents),
              walkMin,
              why,
            })),
            howTo: ordinaryHomeCall(ordinary.homes[0]),
          },
        }),
    myResidentialTier,
    mortgagePlans,
    availableParcels,
    heldUnbuiltParcels,
    ...(houseTypes.length === 0
      ? {}
      : {
          houseTypesToBuild: `${houseTypes.length} 种。按人数和钱找：build_on_land(action="house_types", people=<住几个人>, budget_yuan=<花多少钱>, parcel_id="<地块ID>")；全部：query_table(topic="property", filter="${HOUSE_TYPES}")`,
        }),
    buildMaterials,
    buildHands,
    monthlyRents,
    grants,
    permits,
    properties,
    openConstructions,
    ...(args.scope === 'mine'
      ? {}
      : {
          shopsToLet: shopsToLet(input).filter(
            ({ placeId, placeName }) =>
              args.filter === undefined ||
              matchesText(placeId, args.filter) ||
              matchesText(placeName, args.filter),
          ),
          toRentAShop:
            'propose_agreement(template="rent", place_id="<place_id>", amount_yuan=<表里的月租>, every_days=30, times=<租几个月>, text="<要说的话>")',
          ...(args.filter === undefined ? {} : { shopsTaken: shopsTaken(input, args.filter) }),
        }),
    recentSales,
    ...(soldByCourt.length === 0 ? {} : { soldByCourt }),
  };
}

export function queryUtilities(input: AiQueryInput, args: AiQueryArgs) {
  const { state, actorId } = input;
  const w = state.world;
  const so = readStateOwnedState(w);
  const network = utilityNetworkLedgerOf(w);
  const waste = wasteStockLedgerOf(w);
  const suppliers = Object.values(so?.enterprises ?? {}).map((entry) => ({
    enterpriseId: entry.enterpriseId,
    name: w.enterprises[entry.enterpriseId]?.name ?? entry.enterpriseId,
    commodity: entry.commodity,
    minPriceYuan: centsToYuan(entry.minPrice),
    maxPriceYuan: centsToYuan(entry.maxPrice),
    minShelfTarget: entry.minShelfTarget,
    dailySubsidyCapYuan: centsToYuan(entry.dailySubsidyCap),
  }));
  const connections = Object.values(network?.connections ?? {}).filter(
    (conn) => args.scope !== 'mine' || conn.accountId === actorId,
  );
  return {
    topic: 'utilities',
    asOf: formatTownTime(w.clock.now, dayMsOf(input.policies)),
    suppliers,
    connections,
    wasteStocks: waste?.stocks ?? {},
    infrastructureProjects: buildInfrastructureProjectsView(state, input.manifest, actorId),
  };
}
