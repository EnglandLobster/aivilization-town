/**
 * A town where some have a building left standing nearly done: the land and the permit are
 * theirs, the walls are up, and nobody has worked on it since. A house takes ten people more than
 * a week, so whoever checks how one is finished begins there. Made of the town's own facts.
 */
import {
  applyConstructionWork,
  buildingFloors,
  CONSTRUCTION_STEP_MS,
  materialsForWork,
  type LandUseClass,
} from '@aivilization/premises';
import { createEventEnvelope, refusalLine } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  handleConstructionStart,
  handleLandGrant,
  w3PropertyStateOf,
  writeW3PropertyProjection,
  type W3PropertyHandlerResult,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyManifest } from '../types';

export type StandingBuilding = {
  readonly ownerId: string;
  readonly parcelId: string;
  readonly use: LandUseClass;
  readonly areaSqm: number;
  /** Hours of one person's work still to do. */
  readonly hoursLeft: number;
};
const FLOOR = {
  residential: 'residential',
  commercial: 'commercial',
  industrial: 'industrial',
} as const;
/** What the land costs, and more: it is put into the owner's pocket for it. */
const FOR_THE_LAND_CENTS = 10_000_000;

export function withStandingBuildings(
  manifest: OpenSocietyManifest,
  standing: readonly StandingBuilding[],
): OpenSocietyManifest {
  const { townDefinition: town, initialWorld } = manifest;
  const law = town?.w2?.builtStock;
  const land = town?.w3?.landGrant;
  if (law === undefined || land === undefined || initialWorld === undefined) return manifest;
  const spec = law.specs[0]!;
  let world: WorldProjection = initialWorld;
  const accept = (id: string, result: W3PropertyHandlerResult) => {
    if (!result.accepted) throw new Error(`standing-building:${id}:${refusalLine(result.reason)}`);
    result.facts.forEach(({ type, payload }, index) => {
      world = applyWorldEvent(
        world,
        createEventEnvelope({
          id: `standing:${id}:${index}`,
          simulationId: manifest.simulationId,
          type,
          occurredAt: world.clock.now,
          sequence: 1,
          payload,
        }) as unknown as WorldEvent,
      );
    });
  };
  for (const { ownerId, parcelId, use, areaSqm, hoursLeft } of standing) {
    const owner = world.agents[ownerId]!;
    world = {
      ...world,
      agents: {
        ...world.agents,
        [ownerId]: { ...owner, balance: owner.balance + FOR_THE_LAND_CENTS },
      },
      moneySupply: world.moneySupply + FOR_THE_LAND_CENTS,
    };
    const parcel = land.parcels!.find((one) => one.parcelId === parcelId)!;
    accept(
      `land:${parcelId}`,
      handleLandGrant({
        projection: world,
        terms: land,
        grantId: `standing:${parcelId}`,
        parcelId,
        granteeId: ownerId,
        offer: parcel.startingPrice ?? parcel.floorPrice,
        negotiatedConsent: true,
        at: 0,
      }),
    );
    const processId = `build:${parcelId}`;
    accept(
      `site:${parcelId}`,
      handleConstructionStart({
        projection: world,
        law,
        processId,
        buildingId: `bldg:${parcelId}`,
        parcel: { ...parcel, floorAreaCeilingSqm: parcel.areaSqm },
        principalId: ownerId,
        enterpriseId: 'nobody-any-more',
        specId: spec.specId,
        floors: buildingFloors(areaSqm, FLOOR[use as keyof typeof FLOOR], spec)!,
        at: 0,
      }),
    );
    const state = w3PropertyStateOf(world);
    const site = state.construction!.open[processId]!;
    const done = site.workMs - hoursLeft * 3_600_000;
    world = writeW3PropertyProjection(world, {
      ...state,
      construction: {
        ...state.construction!,
        open: {
          ...state.construction!.open,
          [processId]: applyConstructionWork(site, {
            steps: done / CONSTRUCTION_STEP_MS,
            consumed: materialsForWork(site, done),
          }),
        },
      },
    });
  }
  return { ...manifest, initialWorld: world };
}
