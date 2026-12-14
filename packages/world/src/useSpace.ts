/**
 * Use-space application helpers (S1):
 * - requirement matching against seed profiles and inventory;
 * - satiety and final-consumption rules derived from the use-space policy (no good-name tables);
 * - recipe input and construction material allocation by requirements.
 *
 * The helpers are pure: time, inventory and definition data arrive as arguments; no I/O or clock.
 */
import {
  consumptionRuleFromProfile,
  coordinatesMeetRequirement,
  definitionsMatchingRequirement,
  satietyRecoveryFromProfile,
  type Requirement,
  type UseSpaceConfig,
  type UseSpaceTerms,
} from '@aivilization/industry';
import type { GoodConsumption, Inventory } from '@aivilization/economy';
import { constructionMaterialNeed } from '@aivilization/materials';
import type { StructuralSpec } from '@aivilization/premises';

const stable = (value: number): number => Math.round(value * 1e9) / 1e9;

/** Satiety recovery per unit from the seed profile; undefined when it is not edible. */
export function useSpaceSatietyRecovery(
  useSpace: UseSpaceConfig,
  definitionId: string,
): number | undefined {
  return satietyRecoveryFromProfile(useSpace, definitionId);
}

/** Final-consumption rule derived from the profile; undefined when it has no final use. */
export function useSpaceConsumptionRule(
  useSpace: UseSpaceConfig,
  definitionId: string,
): GoodConsumption | undefined {
  return consumptionRuleFromProfile(useSpace, definitionId);
}

/** True when a seed definition's profile satisfies a requirement. */
export function useSpaceRequirementMatches(
  useSpace: UseSpaceConfig,
  requirement: Requirement,
  definitionId: string,
): boolean {
  const point = useSpace.terms.points.find((entry) => entry.definitionId === definitionId);
  if (point === undefined) return false;
  return coordinatesMeetRequirement(requirement, definitionId, point.coordinates);
}

/** Seed definitions whose profiles satisfy a requirement, sorted by definition id. */
export function useSpaceDefinitionsMatching(
  terms: UseSpaceTerms,
  requirement: Requirement,
): readonly string[] {
  return definitionsMatchingRequirement(terms, requirement);
}

export type RequirementDemand = {
  readonly demandId: string;
  readonly requirement: Requirement;
  /** Multiplies the requirement quantity (e.g. floor area for per-square-metre construction). */
  readonly multiplier?: number;
};

export type RequirementAllocation =
  | { readonly ok: true; readonly goods: Readonly<Record<string, number>> }
  | { readonly ok: false; readonly missing: readonly string[] };

/**
 * Allocate goods from an inventory to a set of requirements. Each demand may be met by any seed
 * definition whose profile satisfies its constraints (and its preferred definition, when pinned).
 * Deterministic: demands with fewer eligible kinds allocate first, eligible goods sorted by id;
 * the same inventory and demands always consume the same goods.
 */
export function allocateRequirementsFromInventory(input: {
  readonly demands: readonly RequirementDemand[];
  readonly inventory: Inventory;
  readonly terms: UseSpaceTerms;
}): RequirementAllocation {
  const remaining = new Map<string, number>();
  for (const [definitionId, quantity] of Object.entries(input.inventory))
    if (Number.isFinite(quantity) && quantity > 0) remaining.set(definitionId, quantity);
  const prepared = input.demands.map((demand) => {
    const multiplier = demand.multiplier ?? 1;
    if (!Number.isFinite(multiplier) || multiplier <= 0)
      throw new Error(`invalid-requirement-demand:${demand.demandId}`);
    const need = stable(demand.requirement.quantity * multiplier);
    if (!(need > 0)) throw new Error(`invalid-requirement-demand:${demand.demandId}`);
    const eligible = input.terms.points
      .filter(
        (point) =>
          remaining.has(point.definitionId) &&
          coordinatesMeetRequirement(demand.requirement, point.definitionId, point.coordinates),
      )
      .map((point) => point.definitionId)
      .sort((left, right) => left.localeCompare(right, 'en'));
    return { demand, need, eligible };
  });
  const ordered = [...prepared].sort(
    (left, right) =>
      left.eligible.length - right.eligible.length ||
      left.demand.demandId.localeCompare(right.demand.demandId, 'en'),
  );
  const goods: Record<string, number> = {};
  const missing: string[] = [];
  for (const entry of ordered) {
    let left = entry.need;
    for (const definitionId of entry.eligible) {
      if (!(left > 1e-9)) break;
      const available = remaining.get(definitionId) ?? 0;
      if (!(available > 0)) continue;
      const take = stable(Math.min(available, left));
      if (!(take > 0)) continue;
      remaining.set(definitionId, stable(available - take));
      goods[definitionId] = stable((goods[definitionId] ?? 0) + take);
      left = stable(left - take);
    }
    if (left > 1e-9)
      missing.push(entry.demand.requirement.preferredDefinitionId ?? entry.demand.demandId);
  }
  if (missing.length > 0) return { ok: false, missing: missing.sort() };
  return { ok: true, goods };
}

/**
 * Resolve the material need of a structural spec against an inventory by requirements when the
 * spec carries them and the use-space config is present; otherwise falls back to the calibrated
 * `materialCosts` table (legacy definitions and their unchanged tests).
 */
export function resolveConstructionMaterials(input: {
  readonly spec: Pick<StructuralSpec, 'materialCosts' | 'materialRequirements'>;
  readonly floorAreaSqm: number;
  readonly inventory: Inventory;
  readonly useSpace?: UseSpaceConfig;
}):
  | { readonly ok: true; readonly materials: Readonly<Record<string, number>> }
  | { readonly ok: false; readonly missing: readonly string[] } {
  if (input.spec.materialRequirements !== undefined && input.useSpace !== undefined) {
    const demands = input.spec.materialRequirements.map((requirement, index) => ({
      demandId: requirement.preferredDefinitionId ?? `material-${index}`,
      requirement,
      multiplier: input.floorAreaSqm,
    }));
    const allocated = allocateRequirementsFromInventory({
      demands,
      inventory: input.inventory,
      terms: input.useSpace.terms,
    });
    if (!allocated.ok) return allocated;
    return {
      ok: true,
      materials: Object.fromEntries(
        Object.entries(allocated.goods).map(([good, quantity]) => [good, stable(quantity)]),
      ),
    };
  }
  const need = constructionMaterialNeed(input.spec.materialCosts, input.floorAreaSqm);
  const missing = Object.entries(need)
    .filter(([good, quantity]) => (input.inventory[good] ?? 0) + 1e-9 < quantity)
    .map(([good]) => good);
  if (missing.length > 0) return { ok: false, missing: missing.sort() };
  return { ok: true, materials: need };
}

/**
 * Nominal per-good materials used for menu text/shortfall display (before allocation). With
 * requirement lines this reads the pinned seed good or the requirement's first eligible kind;
 * otherwise it is the calibrated `materialCosts` table.
 */
export function nominalConstructionMaterials(input: {
  readonly spec: Pick<StructuralSpec, 'materialCosts' | 'materialRequirements'>;
  readonly floorAreaSqm: number;
  readonly useSpace?: UseSpaceConfig;
}): Readonly<Record<string, number>> {
  if (
    input.spec.materialRequirements !== undefined &&
    input.useSpace !== undefined &&
    input.spec.materialRequirements.every(
      (requirement) => requirement.preferredDefinitionId !== undefined,
    )
  ) {
    const need: Record<string, number> = {};
    for (const requirement of input.spec.materialRequirements) {
      const good = requirement.preferredDefinitionId!;
      need[good] = stable((need[good] ?? 0) + requirement.quantity * input.floorAreaSqm);
    }
    return need;
  }
  return constructionMaterialNeed(input.spec.materialCosts, input.floorAreaSqm);
}
