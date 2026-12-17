/**
 * Generation-2 menus for `service-orders-v1` (S5). Every handle calls the unified service-order
 * operations: publish offers, order through agreements-v1, start/complete with real owning-context
 * facts, use an active time-limited right, or confirm. The provider lists only what the objective
 * facts allow right now; it never selects a price or a counterparty for anyone.
 */
import {
  serviceStateOf,
  industryStateOf,
  householdDurablesProjectionOf,
  propertyRegistryOf,
  w3PropertyStateOf,
  permitsOf,
  readW3CityProjection,
  industryUseSpaceConfigOf,
  charterSuspendsActor,
  enterprisePartyId,
  parseEnterprisePartyId,
} from '@aivilization/world';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  parcelRightHolder,
  permitCovers,
  type BuiltFloorUse,
  type LandUseClass,
} from '@aivilization/premises';
import { townRepresentativeOf } from '../agreements/agreementPolicy';
import { readTime, timeText, yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const hasServiceOrders = (c: AffordanceContext): boolean =>
  ((c.manifest.enabledIndustryFeatures ?? []) as readonly string[]).includes('service-orders-v1');

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const enterpriseIdOf = (
  world: AffordanceContext['state']['world'],
  partyId: string,
): string | undefined => {
  const prefixed = parseEnterprisePartyId(partyId);
  if (prefixed !== undefined)
    return world.enterprises[prefixed] !== undefined ? prefixed : undefined;
  return world.agents[partyId] === undefined && world.enterprises[partyId] !== undefined
    ? partyId
    : undefined;
};

const actsFor = (c: AffordanceContext, partyId: string): boolean => {
  if (partyId === c.actorId) return true;
  if (partyId === 'public') return townRepresentativeOf(c.state.world) === c.actorId;
  const enterpriseId = enterpriseIdOf(c.state.world, partyId);
  if (enterpriseId === undefined) return false;
  const enterprise = c.state.world.enterprises[enterpriseId];
  return (
    enterprise !== undefined &&
    enterprise.status === 'active' &&
    enterpriseMayOperate(enterprise, c.actorId, 'trade')
  );
};

const controlsHolding = (c: AffordanceContext, holderId: string): boolean => {
  const world = c.state.world;
  if (holderId === c.actorId) return true;
  if (holderId === 'public') return townRepresentativeOf(world) === c.actorId;
  const holderEnterprise = enterpriseIdOf(world, holderId);
  if (holderEnterprise !== undefined) {
    const enterprise = world.enterprises[holderEnterprise];
    if (enterprise === undefined) return false;
    if (enterprise.ownerAgentId === c.actorId) return true;
    return enterpriseMayOperate(enterprise, c.actorId, 'trade');
  }
  return world.enterprises[c.actorId]?.ownerAgentId === holderId;
};

const dayLengthOf = (c: AffordanceContext): number => c.policies.calendar?.dayLengthMs ?? DAY_MS;

const whenOr = (c: AffordanceContext, when: string | undefined, fallbackMs: number): number => {
  const now = c.state.world.clock.now;
  const parsed = when === undefined ? undefined : readTime(when, now, dayLengthOf(c));
  return parsed !== undefined && parsed > now ? parsed : now + fallbackMs;
};

const locationOfParcel = (c: AffordanceContext, parcelId: string): string | undefined =>
  c.manifest.townDefinition?.society.housing.assignment.permit?.homes.find(
    (home) => home.parcelId === parcelId,
  )?.locationId;

function ownedHomeLocations(c: AffordanceContext): readonly string[] {
  const world = c.state.world;
  const homes = c.manifest.townDefinition?.society.housing.assignment.permit?.homes ?? [];
  const registry = propertyRegistryOf(world);
  const locations = new Set<string>();
  for (const home of homes) {
    const held = Object.values(registry.records).some(
      (record) =>
        record.parcelId === home.parcelId &&
        record.rightKind === 'building-title' &&
        controlsHolding(c, record.holderId),
    );
    if (held) locations.add(home.locationId);
  }
  return [...locations].sort((left, right) => left.localeCompare(right, 'en'));
}

const floorUseOf = (use: LandUseClass): BuiltFloorUse =>
  use === 'mixed-use' ? 'mixed' : use === 'civic' ? 'public' : use;

function wornRepairTargets(c: AffordanceContext): readonly {
  readonly targetId: string;
  readonly assetKind: 'equipment' | 'durable-batch';
  readonly label: string;
}[] {
  const world = c.state.world;
  const industry = industryStateOf(world);
  const useSpace = industryUseSpaceConfigOf(c.manifest.townDefinition?.industry);
  const out: { targetId: string; assetKind: 'equipment' | 'durable-batch'; label: string }[] = [];
  for (const [batchId, current] of Object.entries(industry.toolDurability).sort(([a], [b]) =>
    a.localeCompare(b, 'en'),
  )) {
    let ownerId: string | undefined;
    let max = 1;
    let commodity = batchId;
    const batch = industry.batches[batchId];
    if (batch !== undefined) {
      ownerId = batch.ownerId;
      commodity = batch.displayName ?? batch.definitionId;
      max = Math.max(1e-6, batch.coordinates['durability'] ?? 1);
    } else if (batchId.startsWith('inv:')) {
      const rest = batchId.slice('inv:'.length);
      const split = rest.lastIndexOf(':');
      if (split > 0) {
        ownerId = rest.slice(0, split);
        commodity = rest.slice(split + 1);
        const point = useSpace?.terms.points.find((entry) => entry.definitionId === commodity);
        max = Math.max(1e-6, point?.coordinates['durability'] ?? 1);
      }
    }
    if (ownerId === undefined || !controlsHolding(c, ownerId)) continue;
    if (max - current <= 1e-9) continue;
    out.push({
      targetId: batchId,
      assetKind: 'equipment',
      label: `${commodity}（还差 ${(max - current).toFixed(3)} 耐久）`,
    });
  }
  const process = world.materials?.processV2?.durableBatches;
  for (const batch of Object.values(process ?? {})) {
    if (!controlsHolding(c, batch.ownerId)) continue;
    if (batch.durabilityMax - batch.durability <= 1e-9) continue;
    out.push({
      targetId: batch.batchId,
      assetKind: 'durable-batch',
      label: `${batch.commodity}（${batch.batchId}，还差 ${(batch.durabilityMax - batch.durability).toFixed(3)} 耐久）`,
    });
  }
  const household = householdDurablesProjectionOf(world);
  for (const entry of Object.values(household?.entries ?? {})) {
    if (!controlsHolding(c, entry.ownerId)) continue;
    const damage = entry.wornTotal - entry.repairedTotal;
    if (damage <= 1e-9) continue;
    out.push({
      targetId: entry.durableId,
      assetKind: 'durable-batch',
      label: `${entry.commodity}（${entry.durableId}，还差 ${damage.toFixed(3)} 耐久）`,
    });
  }
  return out.slice(0, 4);
}

function orderEffectLabel(effect: {
  readonly kind: string;
  readonly change?: { readonly kind?: string };
}): string {
  if (effect.kind === 'transform-state')
    return effect.change?.kind === 'build' ? '承包盖房' : '修理';
  if (effect.kind === 'relocate') return '货运';
  if (effect.kind === 'use-right') return '租用使用权';
  if (effect.kind === 'knowledge-access') return '知识服务';
  if (effect.kind === 'catering') return '办酒席';
  return effect.kind;
}

function useRightAssetLabel(
  asset: { readonly kind: string; readonly id: string },
  c: AffordanceContext,
): string {
  if (asset.kind === 'room' || asset.kind === 'property' || asset.kind === 'building')
    return `房子/房间（${c.state.world.locations[asset.id]?.name ?? asset.id}）`;
  if (asset.kind === 'space')
    return `场地（${c.state.world.locations[asset.id]?.name ?? asset.id}）`;
  if (asset.kind === 'equipment')
    return `设备（${c.state.world.enterprises[asset.id]?.name ?? asset.id}）`;
  return `设备批次（${asset.id}）`;
}

function standingVenueLocation(
  c: AffordanceContext,
  asset: { readonly kind: string; readonly id: string },
): string | undefined {
  if (asset.kind !== 'space') return undefined;
  const world = c.state.world;
  if (world.locations[asset.id] !== undefined) return asset.id;
  const firm = world.enterprises[asset.id];
  if (firm !== undefined && firm.status === 'active') return firm.placeId;
  const building = world.premises?.buildings[asset.id];
  if (building !== undefined && building.status === 'operational') return building.locationId;
  return undefined;
}

function findLocationId(c: AffordanceContext, text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const world = c.state.world;
  const trimmed = text.trim();
  if (world.locations[trimmed] !== undefined) return trimmed;
  const byName = Object.values(world.locations).find((entry) => entry.name === trimmed);
  return byName?.locationId;
}

export const servicesProvider: AffordanceProvider = {
  id: 'services-orders',
  here: (c) => {
    if (!hasServiceOrders(c)) return [];
    const world = c.state.world;
    const place = world.agents[c.actorId]?.locationId;
    if (place === undefined || place === null || world.locations[place]?.kind !== 'residence')
      return [];
    const out: Affordance[] = [];
    const myHomes = ownedHomeLocations(c);
    if (myHomes.includes(place)) {
      out.push({
        identity: ['service-room-offer', place],
        snapshot: [world.clock.now],
        label: `出租你在这里的房子/房间（${world.locations[place]?.name ?? place}）的一段时间使用权：amount=租金（元），when=租到什么时候（如 3 天后）`,
        needs: 'amount',
        asks: ['when'],
        call: ({ amountCents, when }) => {
          const now = world.clock.now;
          const to = whenOr(c, when, 3 * DAY_MS);
          return feature('service.offer', {
            effect: {
              kind: 'use-right',
              asset: { kind: 'room', id: place },
              from: now,
              to,
              capacityUnits: 1,
            },
            price: amountCents / 100,
            notes: `出租房子/房间 ${place}`,
          });
        },
      });
    }
    for (const offer of Object.values(serviceStateOf(world).offers)
      .filter(
        (entry) =>
          entry.active &&
          entry.providerId !== c.actorId &&
          entry.effect.kind === 'use-right' &&
          entry.effect.asset.kind === 'room' &&
          entry.effect.asset.id === place,
      )
      .sort((left, right) => left.offerId.localeCompare(right.offerId, 'en'))) {
      const effect = offer.effect;
      if (effect.kind !== 'use-right') continue;
      out.push({
        identity: ['service-room-order', offer.offerId],
        snapshot: [offer.createdAt, offer.priceCents],
        unitPriceCents: offer.priceCents,
        label: `租下这里的房子/房间（${nameOf(c, offer.providerId)} 出租，${yuanText(offer.priceCents)}，${timeText(effect.from, dayLengthOf(c))} 到 ${timeText(effect.to, dayLengthOf(c))}）`,
        call: () => feature('service.order', { offerId: offer.offerId }),
      });
    }
    return out;
  },
  apps: {
    组织: (c) => {
      if (!hasServiceOrders(c)) return [];
      const world = c.state.world;
      const now = world.clock.now;
      const def = c.manifest.townDefinition;
      const out: Affordance[] = [];
      const services = serviceStateOf(world);

      // 1. Provider start / complete handles.
      for (const order of Object.values(services.orders)
        .filter((entry) => actsFor(c, entry.providerId))
        .sort((left, right) => left.orderId.localeCompare(right.orderId, 'en'))) {
        const label = orderEffectLabel(order.effect);
        if (!['accepted', 'in-progress'].includes(order.status)) continue;
        const needsStart =
          order.status === 'accepted' &&
          ((order.effect.kind === 'transform-state' && order.effect.change.kind === 'build') ||
            order.effect.kind === 'relocate' ||
            (order.effect.kind === 'knowledge-access' && order.effect.mode === 'class'));
        const canComplete =
          order.status === 'in-progress' ||
          (order.status === 'accepted' &&
            ((order.effect.kind === 'transform-state' &&
              order.effect.change.kind === 'restore-durability') ||
              (order.effect.kind === 'catering' && now >= order.effect.from)));
        if (needsStart)
          out.push({
            identity: ['service-start', order.orderId],
            snapshot: [order.status, order.revision],
            label: `开始服务订单 ${order.orderId}（${label}）：${order.effect.kind === 'transform-state' ? '开工施工' : order.effect.kind === 'relocate' ? '发运锁定货物并消耗燃油' : '占用老师与场地时间开课'}`,
            call: () => feature('service.start', { orderId: order.orderId }),
          });
        if (canComplete)
          out.push({
            identity: ['service-complete', order.orderId],
            snapshot: [order.status, order.revision],
            label: `完成服务订单 ${order.orderId}（${label}）：${order.effect.kind === 'transform-state' ? (order.effect.change.kind === 'build' ? '竣工验收并把产权登记给客户' : '把耐久恢复到磨损以内') : order.effect.kind === 'relocate' ? '交付已到点的货物' : order.effect.kind === 'catering' ? '到点开席' : '完成授课并交付学习成果'}`,
            call: () => feature('service.complete', { orderId: order.orderId }),
          });
      }

      // 2. Publish use-right offers over the actor's own equipment / spaces / houses.
      const ownedFirms = Object.values(world.enterprises)
        .filter(
          (firm) =>
            firm.status === 'active' &&
            firm.ownerAgentId === c.actorId &&
            !charterSuspendsActor({
              projection: world,
              subjectId: firm.enterpriseId,
              actorId: c.actorId,
            }),
        )
        .sort((left, right) => left.enterpriseId.localeCompare(right.enterpriseId, 'en'));
      for (const firm of ownedFirms) {
        if ((firm.equipmentValue ?? 0) > 0)
          out.push({
            identity: ['service-offer-equipment', firm.enterpriseId],
            snapshot: [firm.equipmentValue ?? 0],
            label: `出租设备（${firm.name}）的一段时间使用权：amount=租金（元），when=租到什么时候（如 3 天后）`,
            needs: 'amount',
            asks: ['when'],
            call: ({ amountCents, when }) =>
              feature('service.offer', {
                effect: {
                  kind: 'use-right',
                  asset: { kind: 'equipment', id: firm.enterpriseId },
                  from: now,
                  to: whenOr(c, when, 3 * DAY_MS),
                  capacityUnits: 1,
                },
                price: amountCents / 100,
                notes: `出租 ${firm.name} 的设备`,
              }),
          });
        if (firm.placeId !== undefined)
          out.push({
            identity: ['service-offer-space', firm.placeId],
            snapshot: [firm.enterpriseId],
            label: `出租场地（${world.locations[firm.placeId]?.name ?? firm.placeId}）的一段时间使用权：amount=租金（元），when=租到什么时候（如 3 天后）`,
            needs: 'amount',
            asks: ['when'],
            call: ({ amountCents, when }) =>
              feature('service.offer', {
                effect: {
                  kind: 'use-right',
                  asset: { kind: 'space', id: firm.placeId },
                  from: now,
                  to: whenOr(c, when, 3 * DAY_MS),
                  capacityUnits: 1,
                },
                price: amountCents / 100,
                notes: `出租场地 ${firm.placeId}`,
              }),
          });
        const venueTables = def?.w2b?.commerce?.venueTables;
        if (firm.placeId !== undefined && venueTables !== undefined) {
          const alreadyStanding = Object.values(services.offers).some(
            (offer) =>
              offer.active &&
              offer.standingConsent?.pricing === 'per-hour' &&
              offer.effect.kind === 'use-right' &&
              offer.effect.asset.kind === 'space' &&
              offer.effect.asset.id === firm.placeId &&
              (offer.providerId === firm.enterpriseId ||
                offer.providerAccount?.id === firm.enterpriseId),
          );
          if (!alreadyStanding) {
            const parcels = def?.w3?.landGrant?.parcels ?? def?.w1?.land.parcels ?? [];
            const parcel = parcels.find(
              (entry) => entry.parcelId === `parcel-e-${firm.enterpriseId}`,
            );
            const areaSqm = parcel?.areaSqm ?? 2_400;
            const tables = Math.max(
              1,
              Math.min(venueTables.maxTables, Math.floor(areaSqm / venueTables.areaPerTable)),
            );
            const placeName = world.locations[firm.placeId]?.name ?? firm.placeId;
            const standingPlaceId = firm.placeId;
            out.push({
              identity: ['service-offer-hourly-venue', firm.placeId],
              snapshot: [firm.enterpriseId, tables, venueTables.maxHours],
              label: `在「${firm.name}」开设按小时收费的场地（${placeName}，按台计费，最多 ${tables} 台，每次最多 ${venueTables.maxHours} 小时）：amount=每台每小时价格（元），text=场地名（如牌桌、茶座）`,
              needs: 'amount',
              asks: ['text'],
              call: ({ amountCents, text }) =>
                feature('service.offer', {
                  providerId: enterprisePartyId(firm.enterpriseId),
                  effect: {
                    kind: 'use-right',
                    asset: { kind: 'space', id: standingPlaceId },
                    from: now,
                    to: now + 30 * DAY_MS,
                    capacityUnits: tables,
                  },
                  price: amountCents / 100,
                  notes:
                    text !== undefined && text.trim() !== '' ? text.trim() : `${firm.name}牌桌`,
                  standingConsent: {
                    version: 'standing-consent-v1',
                    pricing: 'per-hour',
                    unitPriceCents: amountCents,
                    capacity: tables,
                    maxHours: venueTables.maxHours,
                  },
                }),
            });
          }
        }
      }
      for (const locationId of ownedHomeLocations(c))
        out.push({
          identity: ['service-offer-room', locationId],
          snapshot: [locationId],
          label: `出租房子/房间（${world.locations[locationId]?.name ?? locationId}）的一段时间使用权：amount=租金（元），when=租到什么时候（如 3 天后）`,
          needs: 'amount',
          asks: ['when'],
          call: ({ amountCents, when }) =>
            feature('service.offer', {
              effect: {
                kind: 'use-right',
                asset: { kind: 'room', id: locationId },
                from: now,
                to: whenOr(c, when, 3 * DAY_MS),
                capacityUnits: 1,
              },
              price: amountCents / 100,
              notes: `出租房子/房间 ${locationId}`,
            }),
        });

      // 3. Customer requests: repair a worn thing (to=repairer), contract a build (to=contractor).
      for (const target of wornRepairTargets(c))
        out.push({
          identity: ['service-repair-request', target.targetId],
          snapshot: [target.targetId],
          label: `请人修理 ${target.label}：to=修理者 ID，amount=工钱（元）`,
          needs: 'amount',
          asks: ['to'],
          call: ({ amountCents, to }) =>
            feature('service.order', {
              counterpartyId: to ?? '',
              effect: {
                kind: 'transform-state',
                target: { kind: target.assetKind, id: target.targetId },
                change: { kind: 'restore-durability', amount: 1 },
                inputs: [],
              },
              price: amountCents / 100,
              note: `请人修理 ${target.label}`,
            }),
        });

      const parcelDefs = def?.w3?.landGrant?.parcels ?? def?.w1?.land.parcels ?? [];
      const registry = propertyRegistryOf(world);
      const state = w3PropertyStateOf(world);
      const used = state.construction?.usedPermits ?? {};
      const law = def?.w2?.builtStock;
      if (law !== undefined && c.manifest.townDefinition?.w3?.constructionLedger !== undefined)
        for (const permit of Object.values(permitsOf(world))
          .filter(
            (entry) =>
              entry.status === 'granted' &&
              used[entry.permitId] === undefined &&
              entry.applicantId === c.actorId &&
              parcelRightHolder(registry, entry.parcelId, 'use-right') === c.actorId,
          )
          .sort((left, right) => left.permitId.localeCompare(right.permitId, 'en'))) {
          const parcelDef = parcelDefs.find((entry) => entry.parcelId === permit.parcelId);
          for (const spec of law.specs) {
            const area = Math.min(permit.floorAreaSqm, spec.maxFloorAreaM2 * spec.maxFloors);
            if (area <= 0) continue;
            if (
              !permitCovers(permit, {
                parcelId: permit.parcelId,
                applicantId: c.actorId,
                floorAreaSqm: area,
                at: now,
                ...(def?.w3?.permits?.permitValidityMs === undefined
                  ? {}
                  : { validityMs: def.w3.permits.permitValidityMs }),
              })
            )
              continue;
            out.push({
              identity: ['service-build-request', permit.permitId, spec.specId],
              snapshot: [area, permit.use],
              label: `请人承包盖房（地块 ${permit.parcelId}${parcelDef === undefined ? '' : `，${parcelDef.areaSqm}㎡`}，${permit.use} ${area}㎡，规格 ${spec.specId}）：to=承包方 ID，amount=工钱（元）`,
              needs: 'amount',
              asks: ['to'],
              call: ({ amountCents, to }) =>
                feature('service.order', {
                  counterpartyId: to ?? '',
                  effect: {
                    kind: 'transform-state',
                    target: { kind: 'parcel', id: permit.parcelId },
                    siteId: permit.parcelId,
                    change: {
                      kind: 'build',
                      specId: spec.specId,
                      floorAreaSqm: area,
                      use: floorUseOf(permit.use),
                    },
                    inputs: [],
                  },
                  price: amountCents / 100,
                  deadline: whenOr(c, undefined, 30 * DAY_MS),
                  note: `承包盖房 ${permit.parcelId} ${spec.specId} ${area}㎡`,
                }),
            });
            break;
          }
        }

      // 4. Knowledge: teach a held product definition as a class (teacher time + venue time).
      if (def?.w2b?.knowledgeTransfer !== undefined)
        for (const record of Object.values(industryStateOf(world).products.definitions)
          .filter(
            (entry) =>
              entry.registrantId === c.actorId ||
              industryStateOf(world).products.holdings[`${c.actorId}/${entry.definitionId}`] !==
                undefined,
          )
          .sort((left, right) => left.definitionId.localeCompare(right.definitionId, 'en'))
          .slice(0, 3)) {
          out.push({
            identity: ['service-class-propose', record.definitionId],
            snapshot: [record.displayName],
            label: `讲授产品工艺「${record.displayName}」：to=学员 ID，amount=学费（元），quantity=课时数（默认 1 节，每节 1 小时；占老师和场地时间）`,
            needs: 'amount',
            asks: ['to'],
            call: ({ amountCents, to, quantity }) =>
              feature('service.order', {
                as: 'provider',
                counterpartyId: to ?? '',
                effect: {
                  kind: 'knowledge-access',
                  artifact: { kind: 'product-definition', id: record.definitionId },
                  mode: 'class',
                  sessions: quantity > 1 ? Math.floor(quantity) : 1,
                  sessionDurationMs: HOUR_MS,
                },
                price: amountCents / 100,
                note: `讲授产品工艺「${record.displayName}」`,
              }),
          });
        }
      return out;
    },

    市集: (c) => {
      if (!hasServiceOrders(c)) return [];
      const world = c.state.world;
      const now = world.clock.now;
      const out: Affordance[] = [];
      const services = serviceStateOf(world);

      // 1a. Standing per-hour venue offers: pay by the hour for a free table/seat now, from the
      // place itself (the order requires the customer to be there).
      const actorAtPlace = (placeId: string): boolean =>
        world.agents[c.actorId]?.locationId === placeId &&
        world.transitByAgent?.[c.actorId] === undefined;
      for (const offer of Object.values(services.offers)
        .filter((entry) => {
          if (
            !entry.active ||
            entry.standingConsent?.pricing !== 'per-hour' ||
            entry.effect.kind !== 'use-right' ||
            actsFor(c, entry.providerId)
          )
            return false;
          const placeId = standingVenueLocation(c, entry.effect.asset);
          return placeId === undefined || actorAtPlace(placeId);
        })
        .sort((left, right) => left.offerId.localeCompare(right.offerId, 'en'))
        .slice(0, 4)) {
        const effect = offer.effect;
        const consent = offer.standingConsent;
        if (effect.kind !== 'use-right' || consent === undefined) continue;
        const providerFirmId = offer.providerAccount?.id;
        const providerName =
          (providerFirmId === undefined ? undefined : world.enterprises[providerFirmId]?.name) ??
          world.enterprises[offer.providerId]?.name ??
          nameOf(c, offer.providerId);
        const venueLabel =
          offer.notes !== undefined && offer.notes.trim() !== ''
            ? offer.notes.trim()
            : useRightAssetLabel(effect.asset, c);
        out.push({
          identity: ['service-order-hourly-offer', offer.offerId],
          snapshot: [
            offer.createdAt,
            consent.unitPriceCents,
            consent.capacity ?? 1,
            consent.maxHours ?? 0,
          ],
          unitPriceCents: consent.unitPriceCents,
          ...(consent.maxHours === undefined ? {} : { availableQuantity: consent.maxHours }),
          needs: 'quantity',
          label: `租用「${venueLabel}」按小时（${providerName}，${yuanText(consent.unitPriceCents)}/小时，${consent.capacity ?? 1} 台位${consent.maxHours === undefined ? '' : `，每次最多 ${consent.maxHours} 小时`}）：quantity=小时数，直接下单`,
          call: ({ quantity }) =>
            feature('service.order', { offerId: offer.offerId, hours: quantity }),
        });
      }

      // 1b. Public use-right offers from other providers (ordinary fixed-window rentals).
      for (const offer of Object.values(services.offers)
        .filter(
          (entry) =>
            entry.active &&
            entry.providerId !== c.actorId &&
            entry.effect.kind === 'use-right' &&
            entry.standingConsent?.pricing !== 'per-hour',
        )
        .sort((left, right) => left.offerId.localeCompare(right.offerId, 'en'))
        .slice(0, 6)) {
        const effect = offer.effect;
        if (effect.kind !== 'use-right') continue;
        out.push({
          identity: ['service-order-offer', offer.offerId],
          snapshot: [offer.createdAt, offer.priceCents],
          unitPriceCents: offer.priceCents,
          label: `租用${useRightAssetLabel(effect.asset, c)}（${nameOf(c, offer.providerId)} 出租，${yuanText(offer.priceCents)}，${timeText(effect.from, dayLengthOf(c))} 到 ${timeText(effect.to, dayLengthOf(c))}）：直接下单，对方答应即生成订单与使用权`,
          call: () => feature('service.order', { offerId: offer.offerId }),
        });
      }

      // 2. Use an owned (or expired) use right from one's own orders.
      for (const grant of Object.values(services.useRights)
        .filter((entry) => entry.customerId === c.actorId)
        .sort((left, right) => left.grantId.localeCompare(right.grantId, 'en'))
        .slice(0, 4)) {
        const live = grant.status === 'active' && now >= grant.from && now < grant.to;
        out.push({
          identity: ['service-use', grant.grantId],
          snapshot: [grant.status, grant.to],
          label: live
            ? `使用${useRightAssetLabel(grant.asset, c)}（租期到 ${timeText(grant.to, dayLengthOf(c))}）`
            : `使用${useRightAssetLabel(grant.asset, c)}（租期已失效；有效期 ${timeText(grant.from, dayLengthOf(c))} 到 ${timeText(grant.to, dayLengthOf(c))}）`,
          call: () => feature('service.use', { grantId: grant.grantId }),
        });
      }

      // 3. Confirm fulfilled orders as the customer.
      for (const order of Object.values(services.orders)
        .filter((entry) => actsFor(c, entry.customerId) && entry.status === 'fulfilled')
        .sort((left, right) => left.orderId.localeCompare(right.orderId, 'en'))
        .slice(0, 4))
        out.push({
          identity: ['service-confirm', order.orderId],
          snapshot: [order.revision],
          label: `确认服务订单 ${order.orderId} 已完成（${orderEffectLabel(order.effect)}）`,
          call: () => feature('service.confirm', { orderId: order.orderId }),
        });

      // 4. Relocate: consign goods through a carrier with a vehicle.
      const agent = world.agents[c.actorId];
      if (agent !== undefined) {
        const commodity = Object.entries(agent.inventory)
          .filter(([, quantity]) => quantity >= 1)
          .sort(([left], [right]) => left.localeCompare(right, 'en'))[0]?.[0];
        const vehicles = Object.values(readW3CityProjection(world)?.carriage?.vehicles ?? {})
          .filter((vehicle) => vehicle.ownerId !== c.actorId)
          .sort(
            (left, right) =>
              left.ownerId.localeCompare(right.ownerId, 'en') ||
              left.vehicleId.localeCompare(right.vehicleId, 'en'),
          );
        const vehicle = vehicles[0];
        if (commodity !== undefined && vehicle !== undefined) {
          const carrierId = vehicle.ownerId;
          const fromLocationId = agent.locationId ?? 'county-market';
          out.push({
            identity: ['service-relocate', commodity, carrierId, fromLocationId],
            snapshot: [Math.floor(agent.inventory[commodity] ?? 0), carrierId],
            label: `托运 ${commodity}（承运人 ${nameOf(c, carrierId)}(${carrierId})）：to=收货人 ID（不写给自己），text=目的地地点 ID 或名称（不写就到收货人所在地），amount=运费（元），quantity=件数`,
            needs: 'amount',
            asks: ['to', 'text'],
            call: ({ amountCents, to, text, quantity }) => {
              const recipientId = to ?? c.actorId;
              const destination =
                findLocationId(c, text) ?? world.agents[recipientId]?.locationId ?? fromLocationId;
              return feature('service.order', {
                counterpartyId: carrierId,
                effect: {
                  kind: 'relocate',
                  item: {
                    definitionId: commodity,
                    quantity: Math.max(1, Math.floor(quantity > 0 ? quantity : 1)),
                  },
                  fromLocationId,
                  toLocationId: destination,
                  recipientId,
                  carrierId,
                },
                price: amountCents / 100,
                note: `托运 ${commodity} 给 ${recipientId}`,
              });
            },
          });
        }
      }
      return out;
    },
  },
};

export { locationOfParcel };
