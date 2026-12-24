import type { WorldCommandPolicies, WorldProjection } from '@aivilization/world';

export type WorldCommandPolicyResolver = (projection: WorldProjection) => WorldCommandPolicies;
