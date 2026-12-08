/**
 * Definition-time static audit owned by the premises context (RFC W0 §4 D4, §6 Track B).
 *
 * A building consumes material goods from the economy catalog: the per-area foundation materials
 * and the fixtures of each station kind. The audit checks that every named good exists in the
 * catalog and is obtainable (a raw recipe, an obtainable processing recipe, or the outside
 * market), so a town cannot found land or blueprints that can never be built.
 *
 * It also derives the maintenance cost of one workstation, the premises part of the economy
 * audit's no-arbitrage arithmetic: a workstation's fixture materials at the outside's ask plus its
 * build labour at the reference wage, times `maintenanceFraction`, amortized over the wear
 * interval. The derivation is pure; the economy audit receives it as a per-second number.
 */
import type { DefinitionAuditFinding, GoodsCatalog } from '@aivilization/economy';
import type { PremisesTerms } from './townTerms';

export type PremisesAuditInput = {
  readonly goods: GoodsCatalog;
  readonly premises: PremisesTerms;
};

export function auditPremisesTerms(input: PremisesAuditInput): DefinitionAuditFinding[] {
  const findings: DefinitionAuditFinding[] = [];
  const reachability = analyzeReachability(input.goods);
  const materials = new Map<string, string[]>();
  const add = (good: string, path: string) => {
    const paths = materials.get(good) ?? [];
    paths.push(path);
    materials.set(good, paths);
  };
  for (const good of Object.keys(input.premises.policy.baseMaterialsPerArea).sort(compareText))
    add(good, `premises.policy.baseMaterialsPerArea[${good}]`);
  for (const kind of Object.keys(input.premises.policy.fixtureMaterials).sort(compareText)) {
    const inventory =
      input.premises.policy.fixtureMaterials[
        kind as keyof typeof input.premises.policy.fixtureMaterials
      ];
    for (const good of Object.keys(inventory).sort(compareText))
      add(good, `premises.policy.fixtureMaterials.${kind}[${good}]`);
  }

  for (const [good, paths] of [...materials.entries()].sort((left, right) =>
    compareText(left[0], right[0]),
  )) {
    for (const path of paths.sort(compareText)) {
      if (!input.goods.goods.some((candidate) => candidate.name === good)) {
        findings.push({
          rule: 'premises.material-unknown',
          severity: 'error',
          path,
          witness: `construction names ${good}, which is not in the town's goods catalog`,
        });
      } else if (!reachability.sourced.has(good)) {
        findings.push({
          rule: 'premises.material-unsourced',
          severity: 'error',
          path,
          witness: `construction needs ${good}, which has neither a raw recipe, an obtainable processing recipe, nor an outside market; blocked chain ${describeChain(
            reachability.blockedChain(good),
          )}`,
        });
      }
    }
  }

  for (const kind of Object.keys(input.premises.policy.fixtureMaterials).sort(compareText)) {
    const inventory =
      input.premises.policy.fixtureMaterials[
        kind as keyof typeof input.premises.policy.fixtureMaterials
      ];
    if (Object.keys(inventory).length === 0) {
      findings.push({
        rule: 'premises.fixture-materials-empty',
        severity: 'info',
        path: `premises.policy.fixtureMaterials.${kind}`,
        witness: `fixture kind ${kind} needs no material; its maintenance cost is build labour only`,
      });
    }
  }

  return findings;
}

/**
 * Maintenance cost per second of one workstation under the premises calibration: the fixture
 * materials valued at the outside's ask (through `importPrice`) plus build labour at the
 * reference wage, times `maintenanceFraction`, divided by the wear interval.
 */
export function premisesMaintenanceCostPerSecond(input: {
  readonly premises: PremisesTerms;
  readonly importPrice: (good: string) => number | undefined;
  readonly referenceWagePerHour: number | null;
}): number {
  const policy = input.premises.policy;
  let value = 0;
  for (const [good, quantity] of Object.entries(policy.fixtureMaterials.workstations))
    value += quantity * (input.importPrice(good) ?? 0);
  if (input.referenceWagePerHour !== null && Number.isFinite(input.referenceWagePerHour))
    value +=
      (policy.fixtureWorkMs.workstations / 1000) * (Math.max(0, input.referenceWagePerHour) / 3600);
  const wearSeconds = policy.wearIntervalMs / 1000;
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(wearSeconds) || wearSeconds <= 0)
    return 0;
  return (policy.maintenanceFraction * value) / wearSeconds;
}

type Reachability = {
  readonly sourced: ReadonlySet<string>;
  readonly blockedChain: (good: string) => readonly string[];
};

function analyzeReachability(goods: GoodsCatalog): Reachability {
  const recipeByOutput = new Map(goods.recipes.map((recipe) => [recipe.output, recipe]));
  const marketable = new Set(
    goods.goods.filter((good) => good.marketed !== false).map((good) => good.name),
  );
  const local = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const [output, recipe] of recipeByOutput) {
      if (local.has(output)) continue;
      if (Object.keys(recipe.inputs).every((name) => local.has(name))) {
        local.add(output);
        changed = true;
      }
    }
  }
  const sourced = new Set([...local, ...marketable]);
  const blockedChain = (good: string): readonly string[] => {
    const path: string[] = [];
    const seen = new Set<string>();
    const walk = (name: string): readonly string[] | undefined => {
      if (sourced.has(name)) return undefined;
      if (seen.has(name)) return [...path, name];
      seen.add(name);
      path.push(name);
      const recipe = recipeByOutput.get(name);
      if (recipe === undefined) return [...path];
      for (const input of Object.keys(recipe.inputs).sort(compareText)) {
        const blocked = walk(input);
        if (blocked !== undefined) return blocked;
      }
      path.pop();
      return undefined;
    };
    return walk(good) ?? [good];
  };
  return { sourced, blockedChain };
}

function describeChain(chain: readonly string[]): string {
  return chain.length === 0 ? 'no source' : chain.join(' -> ');
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
