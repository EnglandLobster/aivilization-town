/**
 * Definition-time static audit owned by the society context (RFC W0 §4 D4, §6 Track B): every
 * final demand and every good the society's institutions name has an obtainable source.
 *
 * The town's final demand is the set of goods a body can consume (`satiety` or a `consumption`
 * effect). The society also names goods residents must be able to get: the physiological safety
 * net's essential basket, the education system's hourly investment inventory, and each job
 * ladder rung's prerequisite commodity. For every one of them there must be at least one way in:
 * a local recipe whose own inputs are all obtainable, or an outside market that trades the good.
 *
 * "No deadlock" is the same question with a witness: a demand whose only recipe transitively
 * needs itself (or needs a good with no recipe and no market) is reported with the blocked chain.
 * The audit only reports; it never changes loading or a decision.
 *
 * The reachability algorithm here is intentionally domain-local and pure. It receives the economy
 * catalog as an argument and never reads a module-global content table.
 */
import type { DefinitionAuditFinding, GoodsCatalog } from '@aivilization/economy';
import type { SocietyTerms } from './townTerms';

export type SocietyDemandAuditInput = {
  readonly goods: GoodsCatalog;
  readonly society: Pick<SocietyTerms, 'survival' | 'education' | 'occupations'>;
};

export function auditSocietyDemand(input: SocietyDemandAuditInput): DefinitionAuditFinding[] {
  const findings: DefinitionAuditFinding[] = [];
  const reachability = analyzeReachability(input.goods);
  const terminal = input.goods.goods.filter(
    (good) => good.satiety !== undefined || good.consumption !== undefined,
  );

  if (terminal.length === 0) {
    findings.push({
      rule: 'society.terminal-demand-empty',
      severity: 'info',
      path: 'economy.goods.goods',
      witness:
        'no good declares satiety or a consumption effect; the town has no final demand to check',
    });
  }

  for (const good of terminal) {
    if (reachability.sourced.has(good.name)) continue;
    findings.push(
      demandFinding(reachability, {
        rule: 'society.terminal-demand-unreachable',
        path: `society.demand.terminal[${good.name}]`,
        good: good.name,
      }),
    );
  }

  const references = [
    ...Object.keys(input.society.survival.physiologicalSafetyNet.essentialInventoryTargets).map(
      (good) => ({
        good,
        path: `society.survival.physiologicalSafetyNet.essentialInventoryTargets[${good}]`,
      }),
    ),
    ...Object.keys(input.society.education.investment.inventoryCostsPerHour).map((good) => ({
      good,
      path: `society.education.investment.inventoryCostsPerHour[${good}]`,
    })),
    ...(input.society.occupations.jobLadder ?? []).flatMap((rung) =>
      rung.prerequisiteCommodity === null
        ? []
        : [
            {
              good: rung.prerequisiteCommodity,
              path: `society.occupations.jobLadder[tier=${rung.tier}].prerequisiteCommodity`,
            },
          ],
    ),
  ];
  const seen = new Set<string>();
  for (const reference of references) {
    const key = `${reference.path}\u0000${reference.good}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (reachability.sourced.has(reference.good)) continue;
    findings.push(
      demandFinding(reachability, {
        rule: 'society.demand-reference-unreachable',
        path: reference.path,
        good: reference.good,
      }),
    );
  }

  return findings;
}

function demandFinding(
  reachability: Reachability,
  input: { rule: string; path: string; good: string },
): DefinitionAuditFinding {
  const chain = reachability.blockedChain(input.good);
  const deadlocked = chain.some((name, index) => chain.indexOf(name) !== index);
  return {
    rule: deadlocked ? 'society.demand-deadlock' : input.rule,
    severity: 'error',
    path: input.path,
    witness: `no way to obtain ${input.good}: ${describeChain(chain)}; a final demand or named institution input must be produced locally from obtainable inputs or traded by the outside market`,
  };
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
  // The outside market is an obtainable source before recipe closure: a local recipe may consume
  // an imported/marketable input. Extraction (empty-input) recipes close in the loop below.
  const local = new Set(marketable);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [output, recipe] of recipeByOutput) {
      if (local.has(output)) continue;
      const inputs = Object.keys(recipe.inputs);
      if (inputs.every((name) => local.has(name))) {
        local.add(output);
        changed = true;
      }
    }
  }
  const sourced = local;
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
