/**
 * `use-space-policy-v1`: the single conversion policy that turns use coordinates into the old
 * consumer effects (satiety, utility points, service life). The coordinates are the facts; these
 * bounded factors are definition data so two towns can calibrate them without code changes.
 */
import { coordinatesMeetRequirement, type Requirement, type UseSpaceTerms } from './useSpace';

export const USE_SPACE_POLICY_VERSION = 'use-space-policy-v1' as const;

export type UseSpacePolicy = {
  readonly version: typeof USE_SPACE_POLICY_VERSION;
  /** Satiety points restored by one unit with `nutrition = 1`. */
  readonly nutritionToSatiety: number;
  /** Goods that feed in a dish and are no meal by themselves: cooking oil. */
  readonly notEatenAlone?: readonly string[];
  /** Utility points contributed by one unit with `utility = 1`. */
  readonly utilityPointsPerUnit: number;
  /** Service life seconds of a durable with `durability = 1`. */
  readonly maxServiceLifeSeconds: number;
};

export type UseSpaceConfig = {
  readonly terms: UseSpaceTerms;
  readonly policy: UseSpacePolicy;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Throws `invalid-use-space-policy:<detail>`. */
export function assertUseSpacePolicy(policy: UseSpacePolicy): void {
  if (!isRecord(policy)) throw new Error('invalid-use-space-policy:shape');
  if (policy.version !== USE_SPACE_POLICY_VERSION)
    throw new Error(`invalid-use-space-policy:version:${String(policy.version)}`);
  if (!positive(policy.nutritionToSatiety))
    throw new Error('invalid-use-space-policy:nutrition-to-satiety');
  if (!positive(policy.utilityPointsPerUnit))
    throw new Error('invalid-use-space-policy:utility-points-per-unit');
  if (!positive(policy.maxServiceLifeSeconds))
    throw new Error('invalid-use-space-policy:max-service-life-seconds');
}

/** Coordinates of a defined seed good, or undefined when the use space has no point for it. */
export function useSpaceCoordinatesOf(
  terms: UseSpaceTerms,
  definitionId: string,
): Readonly<Record<string, number>> | undefined {
  return terms.points.find((point) => point.definitionId === definitionId)?.coordinates;
}

/** Satiety points one unit restores from its profile, or undefined when it is not food. */
export function satietyRecoveryFromProfile(
  config: UseSpaceConfig,
  definitionId: string,
): number | undefined {
  return satietyOf(config.policy, useSpaceCoordinatesOf(config.terms, definitionId));
}

type Coordinates = Readonly<Record<string, number>> | undefined;

/** Satiety points one unit of these coordinates restores, or undefined when it is not food. */
export function satietyOf(policy: UseSpacePolicy, coordinates: Coordinates): number | undefined {
  const nutrition = coordinates?.['nutrition'] ?? 0;
  if (!(nutrition > 0)) return undefined;
  return Math.round(nutrition * policy.nutritionToSatiety * 1e6) / 1e6;
}

export type DerivedConsumptionRule =
  | { readonly kind: 'consumable'; readonly utilityPoints: number }
  | {
      readonly kind: 'durable';
      readonly utilityPoints: number;
      readonly lifetimeSeconds: number;
    };

/**
 * Final-consumption effect derived from a profile: `utility > 0` means it can be put into use;
 * `durability > 0` makes it a durable whose life is durability × the policy ceiling.
 */
export function consumptionRuleFromProfile(
  config: UseSpaceConfig,
  definitionId: string,
): DerivedConsumptionRule | undefined {
  return consumptionRuleOf(config.policy, useSpaceCoordinatesOf(config.terms, definitionId));
}

export function consumptionRuleOf(
  policy: UseSpacePolicy,
  coordinates: Coordinates,
): DerivedConsumptionRule | undefined {
  const utility = coordinates?.['utility'] ?? 0;
  if (!(utility > 0)) return undefined;
  const utilityPoints = Math.round(utility * policy.utilityPointsPerUnit * 1e6) / 1e6;
  if (!(utilityPoints > 0)) return undefined;
  const durability = coordinates?.['durability'] ?? 0;
  if (durability > 0) {
    const lifetimeSeconds = Math.max(1, Math.round(durability * policy.maxServiceLifeSeconds));
    return { kind: 'durable', utilityPoints, lifetimeSeconds };
  }
  return { kind: 'consumable', utilityPoints };
}

/** Every seed definition whose profile meets a requirement. */
export function definitionsMatchingRequirement(
  terms: UseSpaceTerms,
  requirement: Requirement,
): readonly string[] {
  return terms.points
    .filter((point) =>
      coordinatesMeetRequirement(requirement, point.definitionId, point.coordinates),
    )
    .map((point) => point.definitionId)
    .sort((left, right) => left.localeCompare(right, 'en'));
}
