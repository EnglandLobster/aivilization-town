/**
 * Definition-time static audit owned by the materials context (RFC W0 §4 D4, §6 Track B).
 *
 * Physical production turns each goods recipe with inputs into a processing recipe and each raw
 * recipe (no inputs) into one finite source per settlement. The audit checks that this view keeps
 * every material reachable and every reference whole:
 *
 * - every processing input is itself produced by a raw recipe, produced by another processing
 *   recipe, or traded by the outside market;
 * - a processing recipe whose inputs are all obtainable is itself obtainable (no deadlock);
 * - at least one raw recipe exists, otherwise the physical town has no source at all.
 *
 * Findings report broken chains with the goods in order. The file is pure and depends only on the
 * economy primitives through the packages' public barrels; it never reads the town definition or
 * an event log.
 */
import type { DefinitionAuditFinding, GoodsCatalog } from '@aivilization/economy';
import type { MaterialsTerms } from './townTerms';

export type MaterialsAuditInput = {
  readonly goods: GoodsCatalog;
  readonly materials: Pick<MaterialsTerms, 'processing' | 'recipeTiming' | 'sources'>;
};

export function auditMaterialsTerms(input: MaterialsAuditInput): DefinitionAuditFinding[] {
  const findings: DefinitionAuditFinding[] = [];
  const reachability = analyzeReachability(input.goods);
  const rawRecipes = input.goods.recipes.filter(
    (recipe) => Object.keys(recipe.inputs).length === 0,
  );
  if (rawRecipes.length === 0) {
    findings.push({
      rule: 'materials.no-raw-sources',
      severity: 'warn',
      path: 'materials.sources',
      witness:
        'no goods recipe is raw (every recipe consumes an input); per-raw-recipe-per-settlement founds no material source, so physical production has nothing to extract',
    });
  }

  for (const recipe of input.goods.recipes) {
    if (Object.keys(recipe.inputs).length === 0) continue;
    for (const name of Object.keys(recipe.inputs).sort(compareText)) {
      if (reachability.sourced.has(name)) continue;
      findings.push({
        rule: 'materials.recipe-input-unsourced',
        severity: 'error',
        path: `materials.processing[${recipe.output}].inputs[${name}]`,
        witness: `processing ${recipe.output} needs ${name}, which has neither a raw recipe, an obtainable processing recipe, nor an outside market; blocked chain ${describeChain(
          reachability.blockedChain(name),
        )}`,
      });
    }
    if (!reachability.sourced.has(recipe.output)) {
      findings.push({
        rule: 'materials.processing-output-unreachable',
        severity: 'error',
        path: `materials.processing[${recipe.output}]`,
        witness: `processing output ${recipe.output} is not reachable from any raw source or the outside market; blocked chain ${describeChain(
          reachability.blockedChain(recipe.output),
        )}`,
      });
    }
  }

  return findings;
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
