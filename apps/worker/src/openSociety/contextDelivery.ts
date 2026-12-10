import type { OpenSocietyState } from './types';
import { resolveAgentResidenceLocationId, type WorldCommandPolicies } from '@aivilization/world';

/** Read-model assembly limits, not rules for a resident's intentions or durable state. */
export const RESIDENT_CONTEXT_DELIVERY = {
  version: 'resident-context-delivery-v1',
  inventoryItems: 12,
  textPreviewChars: 700,
  messagePreviewChars: 400,
  handoffChars: 4000,
} as const;

/**
 * W2b.2 hook: one self-only fragment a feature may show its own resident (`encounter-recall-v1`
 * is the first). Wave 0 returns none, so a legacy context is byte-identical; L2 fills only this
 * hook and its own module. It is never a town-wide view and never enters the canonical planner.
 */
export type ResidentSelfContextFragment = {
  readonly feature: string;
  readonly values: Readonly<Record<string, string | number>>;
};

/** The pieces of a resident's own encounter memory a context may show, bounded. */
export const RESIDENT_SELF_ENCOUNTER_FRAGMENTS = 5;

/** The fragments a resident may see about themselves; empty until a W2b track registers one. */
export function residentSelfContextFragments(
  state: OpenSocietyState,
  actorId: string,
): readonly ResidentSelfContextFragment[] {
  const sightings = state.w2b?.families['encounters']?.['sightings'] as
    | Readonly<
        Record<
          string,
          Readonly<
            Record<
              string,
              {
                readonly metCount: number;
                readonly lastSeenAt: number;
                readonly lastPlaceId?: string;
              }
            >
          >
        >
      >
    | undefined;
  const own = sightings?.[actorId];
  if (own === undefined) return [];
  return Object.keys(own)
    .sort((a, b) => {
      const left = own[a]!;
      const right = own[b]!;
      if (left.lastSeenAt !== right.lastSeenAt) return right.lastSeenAt - left.lastSeenAt;
      return a.localeCompare(b, 'en');
    })
    .slice(0, RESIDENT_SELF_ENCOUNTER_FRAGMENTS)
    .map((otherId) => {
      const sighting = own[otherId]!;
      return {
        feature: 'encounter-recall-v1',
        values: {
          otherId,
          metCount: sighting.metCount,
          lastSeenAt: sighting.lastSeenAt,
          ...(sighting.lastPlaceId === undefined ? {} : { lastPlaceId: sighting.lastPlaceId }),
        },
      };
    });
}

/** Explicit allowlist: additions to the canonical planner must not silently enter every prompt. */
export function residentPresentSelf(
  state: OpenSocietyState,
  actorId: string,
  policies: WorldCommandPolicies,
) {
  const agent = state.world.agents[actorId]!;
  const inventory = Object.entries(agent.inventory)
    .filter(([, quantity]) => quantity > 0)
    .sort(([a], [b]) => a.localeCompare(b, 'en'));
  return {
    agentId: agent.agentId,
    locationId: agent.locationId,
    ...(policies.residentialAssignment === undefined
      ? {}
      : {
          residenceLocationId: resolveAgentResidenceLocationId(state.world, agent),
          housed: resolveAgentResidenceLocationId(state.world, agent) !== null,
        }),
    physiology: { ...agent.physiology },
    balance: agent.balance,
    job: agent.job,
    educationScore: agent.educationScore,
    residentialTier: agent.residentialTier,
    ...(state.world.materials?.resourcePrincipals
      ? { resourcePrincipalsWith: 'town principals list' }
      : {}),
    ...(state.world.housingOccupancy ? { housingOccupancyWith: 'town housing occupancy' } : {}),
    ...(state.world.housingChoice ? { housingStandardWith: 'town housing standard' } : {}),
    upkeepArrears: agent.upkeepArrears ?? 0,
    inventory: Object.fromEntries(inventory.slice(0, RESIDENT_CONTEXT_DELIVERY.inventoryItems)),
    inventoryTotal: inventory.length,
    inventoryTruncated: inventory.length > RESIDENT_CONTEXT_DELIVERY.inventoryItems,
    expandedBy: 'town city observe --view self',
    provenance: 'world-fact',
  };
}
