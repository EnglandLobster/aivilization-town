/**
 * equipment-depreciation-v1 (`gen2.equipment`): each firm's equipment is one total value that wears
 * straight-line (owner decision 2026-12-13, by ROI: no item-by-item equipment). The opening firms
 * are valued as the town opens; at every town midnight a day's wear is booked against each firm's
 * retained earnings, so its books show what it really earned and what it may pay out. No cash moves.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  type EquipmentTerms,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyEffects, OpenSocietyState } from './types';

const DAY_MS = 86_400_000;

/** The opening firms' equipment values, as the town opens. */
export function foundOpeningEquipment(
  world: WorldProjection,
  definition: TownDefinition,
): WorldProjection {
  const terms = definition.gen2?.equipment;
  if (terms === undefined) return world;
  const items = Object.keys(terms.firms)
    .sort()
    .filter((id) => world.enterprises[id] !== undefined && terms.firms[id]!.value > 0)
    .map((enterpriseId) => ({
      enterpriseId,
      value: terms.firms[enterpriseId]!.value,
      depreciated: 0,
    }));
  if (items.length === 0) return world;
  return applyWorldEvent(
    world,
    createEventEnvelope({
      id: 'seed-opening-equipment',
      simulationId: 'manifest-seed',
      type: 'EnterpriseEquipmentValued',
      sequence: 1,
      occurredAt: world.clock.now,
      payload: { at: world.clock.now, items },
    }),
  );
}

/** One day's straight-line wear of a firm's opening value, in cents. */
export function dailyDepreciation(terms: EquipmentTerms, enterpriseId: string): number {
  const opening = terms.firms[enterpriseId]?.value ?? 0;
  return Math.round((opening * terms.annualDepreciation) / 365);
}

function wearing(state: OpenSocietyState, terms: EquipmentTerms, midnight: number) {
  return Object.keys(state.world.enterprises)
    .sort()
    .flatMap((enterpriseId) => {
      const firm = state.world.enterprises[enterpriseId]!;
      const value = firm.equipmentValue ?? 0;
      if (firm.status === 'closed' || value <= 0 || (firm.equipmentValuedAt ?? -1) >= midnight)
        return [];
      const depreciated = Math.min(value, dailyDepreciation(terms, enterpriseId));
      return depreciated <= 0 ? [] : [{ enterpriseId, value: value - depreciated, depreciated }];
    });
}

/** The next town midnight while any firm's equipment is still wearing; undefined otherwise. */
export function nextDepreciationBoundary(
  state: OpenSocietyState,
  terms: EquipmentTerms | undefined,
): number | undefined {
  if (terms === undefined) return undefined;
  const midnight = (Math.floor(state.world.clock.now / DAY_MS) + 1) * DAY_MS;
  return wearing(state, terms, midnight).length === 0 ? undefined : midnight;
}

/** The day's wear at the midnight just reached, as one `EnterpriseEquipmentValued` fact. */
export function depreciationEffects(input: {
  readonly state: OpenSocietyState;
  readonly terms: EquipmentTerms | undefined;
  readonly simulationId: string;
  readonly requestId: string;
}): OpenSocietyEffects {
  if (input.terms === undefined) return {};
  const world = input.state.world;
  const midnight = Math.floor(world.clock.now / DAY_MS) * DAY_MS;
  if (midnight === 0) return {};
  const items = wearing(input.state, input.terms, midnight);
  if (items.length === 0) return {};
  return {
    worldEvents: [
      createEventEnvelope({
        id: `${input.requestId}:equipment`,
        simulationId: input.simulationId,
        type: 'EnterpriseEquipmentValued',
        sequence: input.state.worldSequence + 1,
        occurredAt: world.clock.now,
        payload: { at: midnight, items },
      }),
    ],
  };
}
