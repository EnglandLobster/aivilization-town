/**
 * Construction at the world boundary (RFC W3 §4 D10, invariants 3 and 11).
 *
 * - a start needs the parcel, a covering permit and a firm that builds; it opens the site as a
 *   place people come to work at, and moves no goods and no money;
 * - the firm's shifts on the site turn its materials into building (`../construction.ts`);
 * - when the work is all done the town finishes the building: the completion books the whole
 *   ledger (every unit of material to built stock or waste), commits the `built-stock-v1`
 *   completion fact and registers the building to whoever holds the parcel, in one commit.
 */
import { secondsOnFoot, trafficOf } from '../traffic';
import { bookConstructionLedger } from '@aivilization/materials';
import type { UseSpaceConfig } from '@aivilization/industry';
import {
  decideFoundEnterprise,
  earnedPayrollArrears,
  ENTERPRISE_OPERATING_POLICY_VERSION,
  isEnterpriseOperational,
  unpaidEarnedCents,
  type BuyFrom,
  type EnterpriseOperatingPolicy,
  type EnterprisePolicy,
} from '@aivilization/enterprise';
import {
  completeBuiltStockProcess,
  constructionWorkMs,
  emptyBuiltStockLedger,
  floorActivities,
  homesOn,
  houseFits,
  houseFloors,
  houseOnLand,
  houseSpec,
  newPropertyRecord,
  parcelRightHolder,
  permitCovers,
  workLeftMs,
  workRoomOn,
  type BuiltFloor,
  type BuiltStockLaw,
  type DevelopmentPermitTerms,
  type HouseType,
  type LotSize,
} from '@aivilization/premises';
import {
  asCommandId,
  asCommandIdempotencyKey,
  asSimulationId,
  createEventEnvelope,
  refusal,
  type CoreCommandType,
  type RefusalReason,
  type LocationId,
} from '@aivilization/sim-core';
import { isSiteCrew, siteOnParcel, siteOwner } from '../construction';
import type { WorldEvent } from '../events';
import { applyWorldEvent, type WorldProjection } from '../projection';
import { residentLaborCommit, stopUnavailableResidentLabor } from '../residentLabor';
import { residentRestBroken } from '../residentRest';
import { builtLocationId } from '../townFacilities';
import { nominalConstructionMaterials } from '../useSpace';
import { TOWN_PARTY } from '../goodsAccounts';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import type {
  BuildingPlace,
  W3PropertyFact,
  ConstructionSite,
  ConstructionStartedPayload,
} from '../w3PropertyEvents';
import { builtStockLedgerOf } from './builtStock';
import { readW3CityProjection } from './districts';
import { handleAgentCloseEnterpriseCommand, handleAgentFundEnterpriseCommand } from './enterprise';
import {
  propertyRegistryOf,
  w3Accepted,
  w3Refused,
  type W3PropertyHandlerResult,
} from './property';

const totalArea = (floors: readonly BuiltFloor[]) =>
  floors.reduce((sum, floor) => sum + floor.areaM2, 0);

/** The nearest place in the open to somewhere, where whoever is shown out finds themselves. */
function nextDoor(w: WorldProjection, placeId: string): LocationId | undefined {
  const seconds = secondsOnFoot(w, placeId);
  return Object.values(w.locations)
    .filter(
      ({ locationId, kind, capacity }) =>
        locationId !== placeId &&
        (kind === 'market' || kind === 'social') &&
        capacity !== 1 &&
        seconds(locationId) !== undefined,
    )
    .sort(
      (a, b) =>
        seconds(a.locationId)! - seconds(b.locationId)! || (a.locationId < b.locationId ? -1 : 1),
    )[0]?.locationId;
}

/** The refusal of a building that is wider or deeper than its lot. */
export const doesNotFit = (house: HouseType, { widthM, depthM }: LotSize) =>
  refusal('house-type:lot-too-small', {
    name: house.name,
    needs: { widthM: house.widthM, depthM: house.depthM },
    lot: { widthM, depthM },
  });

/** Opens a building site: what goes up, on whose parcel, and the firm that builds it. */
export function handleConstructionStart(input: {
  readonly projection: WorldProjection;
  readonly law: BuiltStockLaw;
  /** Present when `development-permit-v1` is on: a start then needs a covering permit. */
  readonly permitTerms?: DevelopmentPermitTerms;
  readonly permitId?: string;
  readonly processId: string;
  readonly buildingId: string;
  readonly parcel: {
    readonly parcelId: string;
    readonly districtId?: string;
    /** The most floor the parcel may carry. */
    readonly floorAreaCeilingSqm: number;
    readonly widthM: number;
    readonly depthM: number;
  };
  readonly principalId: string;
  readonly enterpriseId: string;
  readonly dueAt?: number;
  readonly houseType: HouseType;
  readonly useSpace?: UseSpaceConfig;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection, parcel, principalId, houseType, at } = input;
  const floors = houseFloors(houseType);
  const { parcelId } = parcel;
  const state = w3PropertyStateOf(projection);
  const registry = propertyRegistryOf(projection);
  // A parcel carries one building.
  if (
    parcelRightHolder(registry, parcelId, 'building-title') !== undefined ||
    siteOnParcel(projection, parcelId) !== undefined ||
    builtStockLedgerOf(projection)?.buildings[input.buildingId] !== undefined
  )
    return w3Refused(refusal('construction:building-exists'));
  const holder = parcelRightHolder(registry, parcelId, 'use-right');
  // Land nobody was given is the town's: having a house of its own built there takes it.
  const isTowns = principalId === TOWN_PARTY && holder === undefined;
  if (holder === undefined && !isTowns) return w3Refused(refusal('construction:parcel-not-held'));
  if (!isTowns && holder !== principalId)
    return w3Refused(refusal('construction:builder-not-holder'));
  const spec = houseSpec(houseType, input.law.specs);
  if (spec === undefined) return w3Refused('construction:no-structure');
  const areaSqm = totalArea(floors);
  if (!houseFits(houseType, parcel)) return w3Refused(doesNotFit(houseType, parcel));
  const { floorAreaCeilingSqm: ceilingSqm } = parcel;
  if (areaSqm > ceilingSqm + 1e-9)
    return w3Refused(refusal('construction:above-parcel-ceiling', { ceilingSqm }));
  if (input.permitTerms !== undefined) {
    const permit = input.permitId === undefined ? undefined : state.permits?.[input.permitId];
    const { permitValidityMs: validityMs } = input.permitTerms;
    if (
      !permitCovers(permit, {
        parcelId,
        applicantId: principalId,
        houseTypeId: houseType.houseTypeId,
        at,
        ...(validityMs === undefined ? {} : { validityMs }),
      })
    )
      return w3Refused(refusal('construction:permit-required'));
    if (state.construction?.usedPermits?.[input.permitId!] !== undefined)
      return w3Refused(refusal('construction:permit-already-used'));
  }
  const door = trafficOf(projection)?.streets.lots[parcelId];
  if (door === undefined || projection.premises === undefined)
    return w3Refused('construction:no-street');
  const site: ConstructionStartedPayload = {
    processId: input.processId,
    parcelId,
    buildingId: input.buildingId,
    specId: spec.specId,
    houseTypeId: houseType.houseTypeId,
    houseName: houseType.name,
    floors: floors.map((floor) => ({ ...floor })),
    materials: nominalConstructionMaterials({
      spec,
      floorAreaSqm: areaSqm,
      ...(input.useSpace === undefined ? {} : { useSpace: input.useSpace }),
    }),
    workMs: constructionWorkMs(areaSqm, spec.workMsPerSqm),
    ...(input.permitId === undefined ? {} : { permitId: input.permitId }),
    principalId,
    enterpriseId: input.enterpriseId,
    ...(input.dueAt === undefined ? {} : { dueAt: input.dueAt }),
    place: {
      locationId: builtLocationId(input.buildingId),
      name: `工地（${parcelId}，${houseType.name}）`,
      kind: 'production',
      activityAffinities: ['work'],
      capacity: Math.max(1, Math.floor(areaSqm / projection.premises.areaPerOccupant)),
      door,
    },
    at,
  };
  return w3Accepted([
    { type: 'ConstructionStarted', payload: site },
    ...(isTowns
      ? [
          {
            type: 'PropertyRegistered' as const,
            payload: {
              record: newPropertyRecord({
                parcelId,
                rightKind: 'use-right',
                holderId: TOWN_PARTY,
                at,
              }),
            },
          },
        ]
      : []),
  ]);
}

/** Has another firm go on with a building that was left standing: the holder of the parcel's say. */
export function handleConstructionTakeOver(input: {
  readonly projection: WorldProjection;
  readonly site: ConstructionSite;
  readonly actorId: string;
  readonly enterpriseId: string;
  readonly dueAt?: number;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection, site, at } = input;
  if (siteOwner(projection, site) !== input.actorId)
    return w3Refused(refusal('construction:builder-not-holder'));
  const builder = projection.enterprises[site.enterpriseId];
  if (builder !== undefined && isEnterpriseOperational(builder)) {
    const { name: firmName, enterpriseId } = builder;
    if (isSiteCrew(builder, site))
      return w3Refused(refusal('construction:crew-at-work', { firmName, enterpriseId }));
    if (site.dueAt !== undefined && at < site.dueAt)
      return w3Refused(refusal('construction:under-contract', { firmName, dueAt: site.dueAt }));
  }
  return w3Accepted([
    {
      type: 'ConstructionTakenOver',
      payload: {
        processId: site.processId,
        enterpriseId: input.enterpriseId,
        ...(input.dueAt === undefined ? {} : { dueAt: input.dueAt }),
        at,
      },
    },
  ]);
}

/**
 * The holder's own crew for a site: a firm of theirs that exists for this building. It is founded
 * with the money they put in and hires, buys and pays by the ordinary rules; what they decided
 * (whom to buy from, how many hands at what wage) is its operating policy and its job posting.
 */
export function planSiteCrew(input: {
  readonly projection: WorldProjection;
  readonly policy: EnterprisePolicy;
  readonly site: Pick<ConstructionSite, 'parcelId' | 'place'>;
  readonly enterpriseId: string;
  readonly ownerId: string;
  readonly budget: number;
  readonly dailyWage: number;
  readonly hands: number;
  readonly buyFrom: BuyFrom;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { enterpriseId, budget, dailyWage, hands, at } = input;
  const { capacity: holds, locationId: placeId } = input.site.place;
  const owner = input.projection.agents[input.ownerId];
  if (owner === undefined) return w3Refused('construction:unknown-owner');
  if (hands > holds) return w3Refused(refusal('workplace-too-small', { holds }));
  if (owner.balance < budget)
    return w3Refused(
      refusal('balance-short', { requiredCents: budget, availableCents: owner.balance }),
    );
  const founded = decideFoundEnterprise({
    existing: input.projection.enterprises[enterpriseId],
    enterpriseId,
    name: `工地班子（${input.site.parcelId}）`,
    ownerAgentId: owner.agentId,
    occupationName: '建筑工',
    initialCapital: budget,
    occurredAt: at,
    policy: input.policy,
    placeId,
    industryTag: 'construction',
  });
  if (founded.status === 'rejected') return w3Refused(founded.reason);
  const policy: EnterpriseOperatingPolicy = {
    version: ENTERPRISE_OPERATING_POLICY_VERSION,
    updatedAt: at,
    updatedBy: owner.agentId,
    cashReserveCents: 0,
    autoRestock: true,
    buyFrom: input.buyFrom,
    skus: {},
  };
  return w3Accepted([
    {
      type: 'EnterpriseFounded',
      payload: {
        enterpriseId,
        name: `工地班子（${input.site.parcelId}）`,
        ownerAgentId: owner.agentId,
        occupationName: '建筑工',
        initialCapital: budget,
        ownerPreviousBalance: owner.balance,
        ownerNextBalance: owner.balance - budget,
        policyVersion: input.policy.policyVersion,
        placeId,
        industryTag: 'construction',
      },
    },
    {
      type: 'EnterpriseOperatingPolicyUpdated',
      payload: { enterpriseId, policy, actorId: owner.agentId, at },
    },
    {
      type: 'EnterpriseJobPostingUpdated',
      payload: {
        enterpriseId,
        ownerAgentId: owner.agentId,
        wageOffer: dailyWage,
        openSlots: hands,
      },
    },
  ]);
}

const PLACE_KINDS: Readonly<
  Record<BuiltFloor['use'], 'residence' | 'production' | 'market' | 'social'>
> = {
  residential: 'residence',
  commercial: 'market',
  industrial: 'production',
  storage: 'production',
  public: 'social',
};

/** What the site becomes: a place for what its floors are for. */
function finishedPlace(site: ConstructionSite, areaPerOccupant: number): BuildingPlace {
  // Where people live over a shop it is their home first.
  const kind =
    PLACE_KINDS[
      site.floors.some((floor) => floor.use === 'residential') ? 'residential' : site.floors[0]!.use
    ];
  return {
    ...site.place,
    name: `${site.houseName}（${site.parcelId}）`,
    kind,
    activityAffinities: floorActivities(site.floors),
    capacity: Math.max(
      1,
      kind === 'residence' ? homesOn(site.floors) : workRoomOn(site.floors, areaPerOccupant),
    ),
  };
}

/**
 * Finishes a building whose work is done: the ledger, the built-stock completion fact and the
 * building title, in that order (the ledger opens the built-stock slice the completion needs).
 */
export function handleConstructionComplete(input: {
  readonly projection: WorldProjection;
  readonly law: BuiltStockLaw;
  readonly wasteBps: number;
  readonly floorAreaCeilingSqm: number;
  readonly processId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection, at, floorAreaCeilingSqm } = input;
  const site = w3PropertyStateOf(projection).construction?.open[input.processId];
  if (site === undefined) return w3Refused('construction:not-open');
  if (workLeftMs(site) > 0) return w3Refused('construction:work-incomplete');
  if (projection.premises === undefined) return w3Refused('construction:premises-not-founded');
  const { processId, parcelId, buildingId } = site;
  const existing = builtStockLedgerOf(projection);
  let ledger = existing ?? emptyBuiltStockLedger(input.law, {});
  if (ledger.parcelAreaM2[parcelId] === undefined)
    ledger = {
      ...ledger,
      parcelAreaM2: { ...ledger.parcelAreaM2, [parcelId]: floorAreaCeilingSqm },
    };
  const completion = completeBuiltStockProcess(
    ledger,
    {
      processId,
      buildingId,
      parcelId,
      openedAt: site.at,
      requiredWorkMs: site.workMs,
      workedMs: site.workedMs,
      status: 'open',
      plan: {
        kind: 'new-build',
        specId: site.specId,
        houseTypeId: site.houseTypeId,
        floors: site.floors,
      },
    },
    { law: ledger.law, parcelAreaM2: ledger.parcelAreaM2 },
    at,
  );
  if (!completion.accepted) return w3Refused(`construction:${completion.reason}`);
  const booked = bookConstructionLedger({
    processId,
    parcelId,
    buildingId,
    materialIn: site.used,
    wasteBps: input.wasteBps,
    laborMs: site.workMs,
    durationMs: at - site.at,
  });
  const ownerId = siteOwner(projection, site);
  const registry = propertyRegistryOf(projection);
  const land = Object.values(registry.records).find(
    (one) => one.parcelId === parcelId && one.rightKind === 'use-right',
  );
  const title =
    land === undefined
      ? newPropertyRecord({ parcelId, rightKind: 'building-title', holderId: ownerId, at })
      : houseOnLand(land, at);
  if (registry.records[title.propertyId] !== undefined)
    return w3Refused(refusal('construction:building-exists'));
  const builderOwnerId = projection.enterprises[site.enterpriseId]?.ownerAgentId;
  const { type: _type, ...builtPayload } = completion.event;
  void _type;
  return w3Accepted([
    {
      type: 'ConstructionCompleted',
      payload: {
        ledger: booked,
        ownerId,
        ...(builderOwnerId === undefined ? {} : { builderOwnerId }),
        floorAreaCeilingSqm,
        ...(existing === undefined ? { openLedger: { law: input.law } } : {}),
        place: finishedPlace(site, projection.premises.areaPerOccupant),
        at,
      },
    },
    { type: 'BuiltStockCompleted', payload: builtPayload },
    {
      type: 'PropertyRegistered',
      payload: { record: title, ...(land === undefined ? {} : { landId: land.propertyId }) },
    },
  ]);
}

/** Every wage a firm still owes, paid to who earned it as far as its cash goes. */
export function wagesOwedEvents(input: {
  readonly projection: WorldProjection;
  readonly enterpriseId: string;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): { readonly projection: WorldProjection; readonly events: readonly WorldEvent[] } {
  const { enterpriseId, simulationId, requestId } = input;
  let { projection } = input;
  const events: WorldEvent[] = [];
  const claims = projection.enterprises[enterpriseId]?.earnedPayroll?.claims ?? {};
  for (const claim of Object.values(claims).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (unpaidEarnedCents(claim) <= 0 || projection.agents[claim.actorId] === undefined) continue;
    if (!(projection.enterprises[enterpriseId]!.balance > 0)) break;
    const paid = residentLaborCommit({
      projection,
      actorId: claim.actorId,
      simulationId,
      requestId: `${requestId}:wage:${claim.id}`,
      nextSequence: input.nextSequence + events.length,
      sessionId: claim.id,
      pay: true,
    });
    projection = applyWorldEvent(projection, paid);
    events.push(paid);
  }
  return { projection, events };
}

type RestBroken = {
  readonly type: 'ResidentRestSessionChanged';
  readonly payload: NonNullable<ReturnType<typeof residentRestBroken>>;
};

/**
 * All of a building's end, in order: the building, everyone's shift on it stopped, and the crew
 * that was there for it over: every wage paid, out of its owner's pocket when its cash is short,
 * and its money and what material is left back with them. (Where even that does not reach, the crew
 * stays with its debt.)
 */
export function constructionFinishEvents(
  input: Parameters<typeof handleConstructionComplete>[0] & {
    readonly simulationId: string;
    readonly requestId: string;
    readonly nextSequence: number;
  },
):
  | { readonly accepted: true; readonly events: readonly WorldEvent[] }
  | { readonly accepted: false; readonly reason: RefusalReason } {
  const { simulationId, requestId, at } = input;
  const site = w3PropertyStateOf(input.projection).construction?.open[input.processId];
  const done = handleConstructionComplete(input);
  if (!done.accepted || site === undefined)
    return { accepted: false, reason: done.accepted ? 'construction:not-open' : done.reason };
  let projection = input.projection;
  const events: WorldEvent[] = [];
  const next = () => ({ simulationId, nextSequence: input.nextSequence + events.length });
  const add = (more: readonly WorldEvent[]) => {
    for (const event of more) {
      projection = applyWorldEvent(projection, event);
      events.push(event);
    }
  };
  const addFact = ({ type, payload }: W3PropertyFact | RestBroken) =>
    add([
      // eslint-disable-next-line no-restricted-syntax -- validated construction event envelope boundary.
      createEventEnvelope({
        id: `${requestId}:${type}:${events.length}`,
        simulationId,
        commandId: requestId,
        type,
        occurredAt: at,
        sequence: next().nextSequence,
        payload,
      }) as unknown as WorldEvent,
    ]);
  done.facts.forEach(addFact);
  add(stopUnavailableResidentLabor({ projection, requestId, ...next() }));
  // It is a home or a shop now, and holds no more people than one: who built it goes out.
  const { locationId } = site.place;
  const outside = nextDoor(input.projection, locationId);
  const ownerId = siteOwner(input.projection, site);
  for (const { agentId, locationId: here } of Object.values(projection.agents))
    if (here === locationId && agentId !== ownerId && outside !== undefined) {
      // Whoever slept there is woken by it.
      const woken = residentRestBroken({ projection, actorId: agentId });
      if (woken !== undefined) addFact({ type: 'ResidentRestSessionChanged', payload: woken });
      addFact({
        type: 'AgentLocationChanged',
        payload: {
          agentId,
          previousLocationId: here,
          nextLocationId: outside,
          reason: 'building-finished',
        },
      });
    }
  const crew = projection.enterprises[site.enterpriseId];
  if (crew === undefined || !isSiteCrew(crew, site)) return { accepted: true, events };
  const { ownerAgentId, enterpriseId, earnedPayroll } = crew;
  const command = <T extends CoreCommandType>(type: T, payload: unknown) => ({
    id: asCommandId(`${requestId}:${type}`),
    simulationId: asSimulationId(simulationId),
    type,
    issuedAt: at,
    actorId: ownerAgentId,
    idempotencyKey: asCommandIdempotencyKey(`${requestId}:${type}`),
    source: 'system' as const,
    payload,
  });
  const accepted = (more: readonly WorldEvent[]) =>
    more.some((event) => event.type === 'ActionRejected') ? [] : more;
  const owed = earnedPayroll === undefined ? 0 : Math.ceil(earnedPayrollArrears(earnedPayroll));
  if (owed > crew.balance)
    add(
      accepted(
        handleAgentFundEnterpriseCommand({
          command: command('AgentFundEnterprise', { enterpriseId, amount: owed - crew.balance }),
          projection,
          nextSequence: next().nextSequence,
        }),
      ),
    );
  add(wagesOwedEvents({ projection, enterpriseId, requestId, ...next() }).events);
  add(
    accepted(
      handleAgentCloseEnterpriseCommand({
        command: command('AgentCloseEnterprise', { enterpriseId }),
        projection,
        nextSequence: next().nextSequence,
      }),
    ),
  );
  return { accepted: true, events };
}
