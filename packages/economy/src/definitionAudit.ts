/**
 * Definition-time static audit owned by the economy context (see RFC W0 §4 D4, §6 Track B).
 *
 * The audit only reports; it never throws on a business finding and never changes what a town
 * loads. It reads a town's goods catalog and the external reference prices its founding market
 * pools imply, and answers three questions a town definition can get wrong before any resident
 * acts:
 *
 * - **Process graph.** Recipes must form a DAG: a recipe output that (transitively) needs itself
 *   cannot be produced (`planProductionChain` already refuses `cyclic-recipe` at decision time).
 * - **Units.** Every good that appears in one recipe must either declare a display unit or none
 *   of them may: a recipe that mixes dimensioned and dimensionless goods has no consistent unit.
 * - **No arbitrage.** Producing a recipe must not be profitable against the outside's *defined*
 *   reference prices. Importing an input pays the outside's ask (`spot × (1 + halfSpread)`),
 *   exporting an output receives its bid (`spot × (1 − halfSpread)`), and production also costs
 *   the recipe's time at a reference wage and the premises' maintenance. A profitable single
 *   recipe and a profitable recipe cycle are both findings; each carries a reproducible witness
 *   (the sequence of goods and the arithmetic). When the effective terms declare no reference
 *   wage, recipe time is costed at 0 and any resulting profit is a `warn`, because the missing
 *   dimension (labour) is exactly what could remove it.
 *
 * Everything is pure and deterministic: findings are produced in catalog order and the caller
 * (`@aivilization/world` `definitionAudit.ts`) sorts and digests them. Domain code never reads
 * the town definition; this file receives the catalog and prices as arguments.
 */
import type { GoodsCatalog, ProductionRecipe } from './goods';

export const DEFINITION_AUDIT_SEVERITIES = ['error', 'warn', 'info'] as const;
export type DefinitionAuditSeverity = (typeof DEFINITION_AUDIT_SEVERITIES)[number];

/**
 * One static finding. It is a report, not a state: no severity stops a town from loading and no
 * finding is fed back into a decision. `path` locates the definition data; `witness` is the
 * reproducible arithmetic or cycle that made the finding.
 */
export type DefinitionAuditFinding = {
  readonly rule: string;
  readonly severity: DefinitionAuditSeverity;
  readonly path: string;
  readonly witness: string;
};

/** Inputs the application layer resolves from the definition and the town's effective terms. */
export type EconomyAuditInput = {
  readonly goods: GoodsCatalog;
  /** External reference (spot) price per good from the founding market pools; absent = untraded. */
  readonly referencePrices: Readonly<Record<string, number>>;
  /** The outside trader's half spread: buys at spot × (1 − s), sells at spot × (1 + s). */
  readonly halfSpread: number;
  /** Reference wage per hour from the effective terms; `null` means recipe time is not costed. */
  readonly referenceWagePerHour: number | null;
  /** Premises maintenance per second of work time, from the definition's premises calibration. */
  readonly premisesCostPerSecond: number;
  /**
   * Simulated work seconds per recipe second (`materials.recipeTiming.workMsPerRecipeSecond / 1000`).
   * Absent means one recipe second is one work second; the application layer passes the town's own
   * conversion so "recipe time" is costed in the same time unit as the reference wage.
   */
  readonly workSecondsPerRecipeSecond?: number;
};

const EPSILON = 1e-9;
const MAX_CYCLE_LENGTH = 12;
const MAX_CYCLE_RUNS = 1_000_000;

/**
 * Audits the economy terms. Returns findings in catalog order; the aggregator sorts them for the
 * report. Never throws on a semantic finding.
 */
export function auditEconomyTerms(input: EconomyAuditInput): DefinitionAuditFinding[] {
  const findings: DefinitionAuditFinding[] = [];
  const goodByName = new Map(input.goods.goods.map((good) => [good.name, good]));
  const recipeByOutput = new Map(input.goods.recipes.map((recipe) => [recipe.output, recipe]));
  const marketed = new Set(
    input.goods.goods.filter((good) => good.marketed !== false).map((good) => good.name),
  );

  const halfSpread = Number.isFinite(input.halfSpread)
    ? Math.min(Math.max(input.halfSpread, 0), 1)
    : 0;
  const referenceWagePerSecond =
    input.referenceWagePerHour !== null && Number.isFinite(input.referenceWagePerHour)
      ? Math.max(0, input.referenceWagePerHour) / 3600
      : 0;
  const premisesPerSecond =
    Number.isFinite(input.premisesCostPerSecond) && input.premisesCostPerSecond > 0
      ? input.premisesCostPerSecond
      : 0;
  const workSecondsPerRecipeSecond =
    input.workSecondsPerRecipeSecond !== undefined &&
    Number.isFinite(input.workSecondsPerRecipeSecond) &&
    input.workSecondsPerRecipeSecond > 0
      ? input.workSecondsPerRecipeSecond
      : 1;
  const workSeconds = (recipe: ProductionRecipe): number =>
    recipe.timeCostSeconds * workSecondsPerRecipeSecond;

  const referencePrice = (good: string): number | undefined => {
    if (!marketed.has(good)) return undefined;
    const price = input.referencePrices[good];
    return price !== undefined && Number.isFinite(price) && price > 0 ? price : undefined;
  };
  const importPrice = (good: string): number | undefined => {
    const spot = referencePrice(good);
    return spot === undefined ? undefined : spot * (1 + halfSpread);
  };
  const exportPrice = (good: string): number | undefined => {
    const spot = referencePrice(good);
    return spot === undefined ? undefined : spot * (1 - halfSpread);
  };
  const laborCost = (recipe: ProductionRecipe): number =>
    workSeconds(recipe) * referenceWagePerSecond;
  const premisesCost = (recipe: ProductionRecipe): number =>
    workSeconds(recipe) * premisesPerSecond;

  auditUnits(input.goods, goodByName, findings);
  auditCycles(recipeByOutput, findings);
  auditRecipeArbitrage({
    input,
    importPrice,
    exportPrice,
    laborCost,
    premisesCost,
    workSeconds,
    findings,
  });
  auditCycleArbitrage({
    recipeByOutput,
    importPrice,
    exportPrice,
    laborCost,
    premisesCost,
    hasReferenceWage: input.referenceWagePerHour !== null,
    findings,
  });

  return findings;
}

function auditUnits(
  goods: GoodsCatalog,
  goodByName: ReadonlyMap<string, GoodsCatalog['goods'][number]>,
  findings: DefinitionAuditFinding[],
): void {
  for (const recipe of goods.recipes) {
    const names = [recipe.output, ...Object.keys(recipe.inputs)];
    const withUnit: string[] = [];
    const withoutUnit: string[] = [];
    for (const name of names) {
      const unit = goodByName.get(name)?.unit;
      if (unit === undefined) withoutUnit.push(name);
      else withUnit.push(`${name}(${unit})`);
    }
    if (withUnit.length > 0 && withoutUnit.length > 0) {
      findings.push({
        rule: 'economy.unit-mismatch',
        severity: 'error',
        path: `economy.goods.recipes[${recipe.output}]`,
        witness: `recipe ${recipe.output} mixes goods with a unit [${withUnit.join(', ')}] and without one [${withoutUnit.join(', ')}]; a recipe is one quantity equation and its goods must share the dimension convention`,
      });
    }
  }
}

type RecipeMap = ReadonlyMap<string, ProductionRecipe>;

function auditCycles(recipeByOutput: RecipeMap, findings: DefinitionAuditFinding[]): void {
  for (const cycle of simpleCycles(recipeByOutput)) {
    findings.push({
      rule: 'economy.recipe-cycle',
      severity: 'error',
      path: `economy.goods.recipes[${cycle[0]}]`,
      witness: `cyclic recipe dependency: ${[...cycle, cycle[0]].join(' -> ')}; no production plan can finish`,
    });
  }
}

function auditRecipeArbitrage(input: {
  readonly input: EconomyAuditInput;
  readonly importPrice: (good: string) => number | undefined;
  readonly exportPrice: (good: string) => number | undefined;
  readonly laborCost: (recipe: ProductionRecipe) => number;
  readonly premisesCost: (recipe: ProductionRecipe) => number;
  readonly workSeconds: (recipe: ProductionRecipe) => number;
  readonly findings: DefinitionAuditFinding[];
}): void {
  const severity = input.input.referenceWagePerHour === null ? 'warn' : 'error';
  const laborNote =
    input.input.referenceWagePerHour === null
      ? 'labour not costed (no reference wage)'
      : `labour @ ${formatNumber(input.input.referenceWagePerHour)}/hour`;
  for (const recipe of input.input.goods.recipes) {
    const revenue = input.exportPrice(recipe.output);
    if (revenue === undefined) continue;
    const priced = priceInputsAtImport(recipe, input.importPrice);
    if (priced.missing.length > 0) {
      input.findings.push({
        rule: 'economy.recipe-arbitrage-unpriced',
        severity: 'info',
        path: `economy.goods.recipes[${recipe.output}]`,
        witness: `cannot buy input(s) ${priced.missing.join(', ')} from the outside market (no reference price); single-recipe arbitrage not checked for ${recipe.output}`,
      });
      continue;
    }
    const cost = priced.inputCost + input.laborCost(recipe) + input.premisesCost(recipe);
    const profit = revenue - cost;
    if (profit > EPSILON) {
      input.findings.push({
        rule: 'economy.single-recipe-arbitrage',
        severity,
        path: `economy.goods.recipes[${recipe.output}]`,
        witness: `produce ${recipe.output}: buy inputs at the outside ask for ${formatNumber(priced.inputCost)} (${priced.inputs}) + ${formatNumber(input.laborCost(recipe))} labour (${input.workSeconds(recipe)} work-seconds, ${laborNote}) + ${formatNumber(input.premisesCost(recipe))} premises = ${formatNumber(cost)}; export at the outside bid for ${formatNumber(revenue)}; profit ${formatNumber(profit)} per unit`,
      });
    }
  }
}

function auditCycleArbitrage(input: {
  readonly recipeByOutput: RecipeMap;
  readonly importPrice: (good: string) => number | undefined;
  readonly exportPrice: (good: string) => number | undefined;
  readonly laborCost: (recipe: ProductionRecipe) => number;
  readonly premisesCost: (recipe: ProductionRecipe) => number;
  readonly hasReferenceWage: boolean;
  readonly findings: DefinitionAuditFinding[];
}): void {
  const severity = input.hasReferenceWage ? 'error' : 'warn';
  const laborNote = input.hasReferenceWage
    ? 'labour costed'
    : 'labour not costed (no reference wage)';
  for (const cycle of simpleCycles(input.recipeByOutput)) {
    const evaluated = evaluateCycle(cycle, input);
    if (evaluated === undefined) continue;
    if (evaluated.profit > EPSILON) {
      input.findings.push({
        rule: 'economy.recipe-arbitrage-cycle',
        severity,
        path: `economy.goods.recipes[${evaluated.anchor}]`,
        witness:
          `cycle ${[...evaluated.cycle, evaluated.cycle[0]].join(' -> ')} anchored at ${evaluated.anchor}: ` +
          `material product ${formatNumber(evaluated.materialProduct)} (${evaluated.runs.join(' × ')}) ` +
          `seed at the outside ask ${formatNumber(evaluated.seedCost)} + other inputs ${formatNumber(evaluated.inputCost)} ` +
          `+ labour ${formatNumber(evaluated.laborCost)} (${laborNote}) + premises ${formatNumber(evaluated.premisesCost)} ` +
          `= ${formatNumber(evaluated.cost)}; export ${formatNumber(evaluated.revenue)}; profit ${formatNumber(evaluated.profit)}`,
      });
    }
  }
}

function priceInputsAtImport(
  recipe: ProductionRecipe,
  importPrice: (good: string) => number | undefined,
): { inputCost: number; missing: string[]; inputs: string } {
  let inputCost = 0;
  const missing: string[] = [];
  const priced: string[] = [];
  for (const [name, quantity] of Object.entries(recipe.inputs).sort((left, right) =>
    compareText(left[0], right[0]),
  )) {
    const unit = importPrice(name);
    if (unit === undefined) {
      missing.push(name);
      continue;
    }
    inputCost += quantity * unit;
    priced.push(`${name} × ${formatNumber(quantity)} @ ${formatNumber(unit)}`);
  }
  return { inputCost, missing, inputs: priced.join(', ') };
}

type CycleEvaluation = {
  readonly anchor: string;
  readonly cycle: readonly string[];
  readonly runs: readonly number[];
  readonly materialProduct: number;
  readonly seedCost: number;
  readonly inputCost: number;
  readonly laborCost: number;
  readonly premisesCost: number;
  readonly cost: number;
  readonly revenue: number;
  readonly profit: number;
};

function evaluateCycle(
  cycle: readonly string[],
  input: {
    readonly recipeByOutput: RecipeMap;
    readonly importPrice: (good: string) => number | undefined;
    readonly exportPrice: (good: string) => number | undefined;
    readonly laborCost: (recipe: ProductionRecipe) => number;
    readonly premisesCost: (recipe: ProductionRecipe) => number;
  },
): CycleEvaluation | undefined {
  const count = cycle.length;
  const cyclicQuantities: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const output = cycle[index]!;
    const next = cycle[(index + 1) % count]!;
    const recipe = input.recipeByOutput.get(output);
    if (recipe === undefined) return undefined;
    const quantity = recipe.inputs[next];
    if (quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) return undefined;
    cyclicQuantities.push(quantity);
  }
  let materialProduct = 1;
  for (const quantity of cyclicQuantities) materialProduct *= quantity;
  if (!Number.isFinite(materialProduct) || materialProduct <= 0) return undefined;

  let best: CycleEvaluation | undefined;
  for (let anchorIndex = 0; anchorIndex < count; anchorIndex += 1) {
    const anchor = cycle[anchorIndex]!;
    const revenue = input.exportPrice(anchor);
    const seedPrice = input.importPrice(anchor);
    if (revenue === undefined || seedPrice === undefined) continue;
    const rotated = [...cycle.slice(anchorIndex), ...cycle.slice(0, anchorIndex)];
    const rotatedQuantities = [
      ...cyclicQuantities.slice(anchorIndex),
      ...cyclicQuantities.slice(0, anchorIndex),
    ];
    const runs: number[] = [1];
    for (let index = 1; index < count; index += 1)
      runs.push(runs[index - 1]! * rotatedQuantities[index - 1]!);
    if (runs.some((value) => !Number.isFinite(value) || value > MAX_CYCLE_RUNS)) continue;

    let otherInputCost = 0;
    let laborCost = 0;
    let premisesCost = 0;
    let priced = true;
    for (let index = 0; index < count; index += 1) {
      const recipe = input.recipeByOutput.get(rotated[index]!);
      if (recipe === undefined) {
        priced = false;
        break;
      }
      const cyclicInput = rotated[(index + 1) % count]!;
      for (const [name, quantity] of Object.entries(recipe.inputs)) {
        if (name === cyclicInput) continue;
        const unit = input.importPrice(name);
        if (unit === undefined) {
          priced = false;
          break;
        }
        otherInputCost += runs[index]! * quantity * unit;
      }
      if (!priced) break;
      laborCost += runs[index]! * input.laborCost(recipe);
      premisesCost += runs[index]! * input.premisesCost(recipe);
    }
    if (!priced) continue;

    const seedCost = materialProduct * seedPrice;
    const cost = seedCost + otherInputCost + laborCost + premisesCost;
    const profit = revenue - cost;
    const candidate = {
      anchor,
      cycle: rotated,
      runs,
      materialProduct,
      seedCost,
      inputCost: otherInputCost,
      laborCost,
      premisesCost,
      cost,
      revenue,
      profit,
    };
    if (best === undefined || candidate.profit > best.profit) best = candidate;
  }
  return best;
}

/** Every simple cycle of the recipe graph, each once, deterministic order. */
function simpleCycles(recipeByOutput: RecipeMap): readonly (readonly string[])[] {
  const names = [...recipeByOutput.keys()].sort(compareText);
  const index = new Map(names.map((name, position) => [name, position]));
  const cycles: string[][] = [];
  for (const start of names) {
    const startIndex = index.get(start)!;
    const path: string[] = [start];
    const visit = (node: string): void => {
      const recipe = recipeByOutput.get(node);
      if (recipe === undefined) return;
      for (const input of Object.keys(recipe.inputs).sort(compareText)) {
        if (!recipeByOutput.has(input)) continue;
        if (input === start) {
          cycles.push([...path]);
          continue;
        }
        if (index.get(input)! < startIndex) continue;
        if (path.includes(input)) continue;
        if (path.length >= MAX_CYCLE_LENGTH) continue;
        path.push(input);
        visit(input);
        path.pop();
      }
    };
    visit(start);
  }
  return cycles;
}

function formatNumber(value: number): string {
  const fixed = value.toFixed(6);
  return fixed === '-0.000000' ? '0.000000' : fixed;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
