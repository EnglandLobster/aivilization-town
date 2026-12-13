/**
 * `definition-audit-v2` economy rules (Track D, RFC §4 D14).
 *
 * The v1 audit costed a recipe at material inputs, recipe time at one reference wage and premises
 * maintenance. v2 closes the gaps the Wave 0 report named (§5.4): a skill tier may need a higher
 * reference wage, a session occupies premises capacity for its whole interval, a tool wears by a
 * quantity that has to be bought again, port freight is paid on both directions, and daily depth
 * bounds how many units can actually cross. It also checks that every output has an outlet, every
 * input has a source, sector tax is non-negative and the opening balance sheet closes.
 *
 * Arbitrage is checked per recipe (a single session must not be profitable against the port), per
 * recipe cycle, and as an arbitrary flow of recipes (`quantity-path-no-arbitrage`). The flow check
 * is a linear program over session counts, imports and exports (`linearProgram.ts`): a joint
 * session is one variable with all its inputs and outputs, so a shared input is never priced once
 * per output and outputs a downstream recipe needs together come from the same sessions. A
 * positive optimum is a money pump. Daily depth turns the pump's per-run profit into a bounded
 * daily profit and is reported in the witness; it never makes an unprofitable flow profitable.
 *
 * This file only reports. The gate belongs to the application layer (`init`).
 */
import { portFreightPerUnit, portUnitPrice, type OutsidePortV3Terms } from './outsidePortV3';
import type { GoodsCatalog, ProductionRecipe } from './goods';
import type { DefinitionAuditFinding, DefinitionAuditSeverity } from './definitionAudit';
import type { SectorTaxSchedule } from './sectorTax';
import { solveLinearProgram } from './linearProgram';

export const SKILL_TIER_WAGE_MULTIPLIERS = {
  general: 1,
  skilled: 1.5,
  professional: 2.5,
} as const;
export type AuditSkillTier = keyof typeof SKILL_TIER_WAGE_MULTIPLIERS;

/** The structural part of a v2 process recipe the audit reads (economy must not import materials). */
export type AuditProcessRecipe = {
  readonly id: string;
  readonly inputs: Readonly<Record<string, number>>;
  readonly outputs: Readonly<Record<string, number>>;
  readonly byproducts?: Readonly<Record<string, number>>;
  readonly skillRequirements: readonly { readonly tier: AuditSkillTier; readonly workMs: number }[];
  readonly siteCapacity: {
    readonly semantics: 'time-slot';
    readonly slots: number;
    readonly msPerSlot: number;
  };
  readonly tools: readonly { readonly commodity: string; readonly wearPerSession: number }[];
  readonly industryTag: string;
};

export type AuditOpeningBalanceAccount = {
  readonly sector: string;
  readonly cash: number;
  readonly deposits: number;
  readonly loansReceivable: number;
  readonly loansPayable: number;
  readonly inventoryValue: number;
  readonly fixedCapitalValue: number;
};

export type AuditOpeningBalanceSheet = {
  readonly currency: string;
  readonly accounts: readonly AuditOpeningBalanceAccount[];
};

export type DefinitionAuditV2Input = {
  readonly goods: GoodsCatalog;
  /** W1 process recipes; absent means the legacy catalog's recipes are read as v2. */
  readonly recipes?: readonly AuditProcessRecipe[];
  readonly port?: OutsidePortV3Terms;
  readonly sectorTax?: SectorTaxSchedule;
  readonly openingBalanceSheet?: AuditOpeningBalanceSheet;
  readonly land?: { readonly parcels: number; readonly leases: number };
  readonly facilities?: readonly {
    readonly kind: string;
    readonly capacity: { readonly semantics: string };
  }[];
  /** External reference prices when no port terms exist (the v1 founding-pool prices). */
  readonly referencePrices: Readonly<Record<string, number>>;
  readonly halfSpread: number;
  readonly referenceWagePerHour: number | null;
  /** Per-tier wages; absent uses the reference wage times the tier multipliers. */
  readonly tierWagesPerHour?: Partial<Record<AuditSkillTier, number>>;
  readonly premisesCostPerSecond: number;
  readonly workSecondsPerRecipeSecond?: number;
  /**
   * The equipment capital a recipe's session ties up per hour of work (depreciation plus a
   * return), charged with the premises' capacity. Absent: no capital charge.
   */
  readonly capitalCostPerHour?: (recipeId: string) => number;
};

const EPSILON = 1e-9;

type Priced = number | undefined;

function finiteNonNegative(value: number | undefined, fallback = 0): number {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function formatNumber(value: number): string {
  const fixed = value.toFixed(6);
  return fixed === '-0.000000' ? '0.000000' : fixed;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Runs every v2 economy rule. Findings are produced in a deterministic order and carry the
 * arithmetic that made them, so the `init` gate can print a complete witness.
 */
export function auditEconomyTermsV2(input: DefinitionAuditV2Input): DefinitionAuditFinding[] {
  const findings: DefinitionAuditFinding[] = [];
  const goodByName = new Map(input.goods.goods.map((good) => [good.name, good]));
  const recipes = input.recipes ?? legacyRecipesAsV2(input.goods.recipes);
  // Every recipe that produces a commodity, not only the first one: a later recipe may be the
  // only one that can actually run, and a joint recipe produces several outputs at once.
  const recipesByOutput = new Map<string, AuditProcessRecipe[]>();
  for (const recipe of [...recipes].sort((left, right) => compareText(left.id, right.id)))
    for (const output of Object.keys(recipe.outputs)) {
      const list = recipesByOutput.get(output) ?? [];
      list.push(recipe);
      recipesByOutput.set(output, list);
    }

  const portGood = (commodity: string) =>
    input.port?.goods.find((good) => good.commodity === commodity);
  const referencePrice = (commodity: string): Priced => {
    const good = goodByName.get(commodity);
    if (good === undefined || good.marketed === false) return undefined;
    const fromPort = portGood(commodity)?.path.referencePrice;
    if (fromPort !== undefined && Number.isFinite(fromPort) && fromPort > 0) return fromPort;
    const legacy = input.referencePrices[commodity];
    return legacy !== undefined && Number.isFinite(legacy) && legacy > 0 ? legacy : undefined;
  };
  const importPrice = (commodity: string): Priced => {
    const good = portGood(commodity);
    const reference = referencePrice(commodity);
    if (reference === undefined) return undefined;
    return good !== undefined && input.port !== undefined
      ? portUnitPrice(input.port, good, 'import', reference)
      : reference * (1 + input.halfSpread);
  };
  const exportPrice = (commodity: string): Priced => {
    const good = portGood(commodity);
    const reference = referencePrice(commodity);
    if (reference === undefined) return undefined;
    return good !== undefined && input.port !== undefined
      ? portUnitPrice(input.port, good, 'export', reference)
      : reference * (1 - input.halfSpread);
  };
  const tierWage = (tier: AuditSkillTier): number => {
    const explicit = input.tierWagesPerHour?.[tier];
    if (explicit !== undefined && Number.isFinite(explicit) && explicit >= 0) return explicit;
    return (
      finiteNonNegative(input.referenceWagePerHour ?? undefined, 0) *
      SKILL_TIER_WAGE_MULTIPLIERS[tier]
    );
  };
  const laborCost = (recipe: AuditProcessRecipe): number => {
    let best = Number.POSITIVE_INFINITY;
    for (const requirement of recipe.skillRequirements) {
      const cost = (requirement.workMs / 3_600_000) * tierWage(requirement.tier);
      if (cost < best) best = cost;
    }
    return Number.isFinite(best) ? best : 0;
  };
  const capitalCost = (recipe: AuditProcessRecipe): number => {
    const perHour = finiteNonNegative(input.capitalCostPerHour?.(recipe.id));
    if (perHour === 0) return 0;
    const workMs = Math.min(...recipe.skillRequirements.map((requirement) => requirement.workMs));
    return Number.isFinite(workMs) ? (workMs / 3_600_000) * perHour : 0;
  };
  const capacityCost = (recipe: AuditProcessRecipe): number =>
    ((recipe.siteCapacity.slots * recipe.siteCapacity.msPerSlot) / 1000) *
      finiteNonNegative(input.premisesCostPerSecond) +
    capitalCost(recipe);
  const toolCost = (recipe: AuditProcessRecipe): { cost: number; missing: string[] } => {
    let cost = 0;
    const missing: string[] = [];
    for (const tool of recipe.tools) {
      const price = importPrice(tool.commodity);
      if (price === undefined) missing.push(tool.commodity);
      else cost += tool.wearPerSession * price;
    }
    return { cost, missing };
  };
  const inputCost = (
    recipe: AuditProcessRecipe,
    priceOf: (commodity: string) => Priced,
  ): { cost: number; missing: string[] } => {
    let cost = 0;
    const missing: string[] = [];
    for (const [commodity, quantity] of Object.entries(recipe.inputs).sort((left, right) =>
      compareText(left[0], right[0]),
    )) {
      const price = priceOf(commodity);
      if (price === undefined) missing.push(commodity);
      else cost += quantity * price;
    }
    return { cost, missing };
  };
  const revenue = (
    recipe: AuditProcessRecipe,
    priceOf: (commodity: string) => Priced,
  ): { revenue: number; missing: string[] } => {
    let total = 0;
    const missing: string[] = [];
    for (const [commodity, quantity] of Object.entries(recipe.outputs).sort((left, right) =>
      compareText(left[0], right[0]),
    )) {
      const price = priceOf(commodity);
      if (price === undefined) missing.push(commodity);
      else total += quantity * price;
    }
    for (const [commodity, quantity] of Object.entries(recipe.byproducts ?? {}).sort(
      (left, right) => compareText(left[0], right[0]),
    )) {
      const price = priceOf(commodity);
      if (price === undefined) missing.push(commodity);
      else total += quantity * price;
    }
    return { revenue: total, missing };
  };

  const wageKnown = input.referenceWagePerHour !== null;
  const profitSeverity: DefinitionAuditSeverity = wageKnown ? 'error' : 'warn';

  // 1. Each recipe session must not clear a profit against the port. A recipe reported here is
  // the only witness the flow check below may treat as already reported.
  const profitableAlone = new Set<string>();
  for (const recipe of recipes) {
    const pricedInputs = inputCost(recipe, importPrice);
    const pricedTools = toolCost(recipe);
    const pricedRevenue = revenue(recipe, exportPrice);
    if (pricedRevenue.revenue === 0) {
      findings.push({
        rule: 'recipe-cost-covering',
        severity: 'info',
        path: `w1.production.recipes[${recipe.id}]`,
        witness: `no output of ${recipe.id} has an external price, so single-session profitability is not checked`,
      });
      continue;
    }
    if (pricedInputs.missing.length > 0 || pricedRevenue.missing.length > 0) {
      findings.push({
        rule: 'recipe-cost-covering',
        severity: 'info',
        path: `w1.production.recipes[${recipe.id}]`,
        witness:
          `cannot price ${[...pricedInputs.missing, ...pricedRevenue.missing].sort(compareText).join(', ') || 'an output'}; ` +
          `single-session profitability is not checked for ${recipe.id}`,
      });
      continue;
    }
    const labour = laborCost(recipe);
    const capacity = capacityCost(recipe);
    const cost = pricedInputs.cost + labour + capacity + pricedTools.cost;
    const profit = pricedRevenue.revenue - cost;
    if (profit > EPSILON) {
      profitableAlone.add(recipe.id);
      findings.push({
        rule: 'recipe-cost-covering',
        severity: profitSeverity,
        path: `w1.production.recipes[${recipe.id}]`,
        witness:
          `one ${recipe.id} session sells output for ${formatNumber(pricedRevenue.revenue)}, ` +
          `buys inputs for ${formatNumber(pricedInputs.cost)}, pays ${formatNumber(labour)} labour ` +
          `(${recipe.skillRequirements.map((requirement) => `${requirement.tier}:${requirement.workMs}ms`).join(', ')}; ${wageKnown ? 'reference wages' : 'no reference wage, labour costed at 0'}), ` +
          `${formatNumber(capacity)} capacity, ${formatNumber(pricedTools.cost)} tool wear = ` +
          `${formatNumber(cost)}; profit ${formatNumber(profit)} per session`,
      });
    }
    if (pricedTools.missing.length > 0) {
      findings.push({
        rule: 'tool-wear-accounted',
        severity: 'warn',
        path: `w1.production.recipes[${recipe.id}]`,
        witness: `tool(s) ${pricedTools.missing.sort(compareText).join(', ')} have no external price; their wear is costed at 0`,
      });
    } else if (recipe.tools.length > 0) {
      findings.push({
        rule: 'tool-wear-accounted',
        severity: 'info',
        path: `w1.production.recipes[${recipe.id}]`,
        witness: `tool wear ${formatNumber(pricedTools.cost)} per session: ${recipe.tools
          .map((tool) => `${tool.commodity} × ${formatNumber(tool.wearPerSession)}`)
          .join(', ')}`,
      });
    }
    findings.push({
      rule: 'capacity-cost-accounted',
      severity: 'info',
      path: `w1.production.recipes[${recipe.id}]`,
      witness:
        `session occupies ${recipe.siteCapacity.slots} slot(s) × ${recipe.siteCapacity.msPerSlot}ms ` +
        `= ${formatNumber(capacity - capitalCost(recipe))} at ${formatNumber(finiteNonNegative(input.premisesCostPerSecond))}/second` +
        (capitalCost(recipe) > 0
          ? `, plus ${formatNumber(capitalCost(recipe))} equipment capital (depreciation and return)`
          : ''),
    });
  }

  // 2. A recipe cycle must not be profitable.
  for (const cycle of simpleCycles(recipesByOutput, recipes)) {
    const evaluated = evaluateRecipeCycle(cycle, {
      importPrice,
      exportPrice,
      laborCost,
      capacityCost,
      toolCost,
    });
    if (evaluated === undefined || evaluated.profit <= EPSILON) continue;
    findings.push({
      rule: 'recipe-cycle-no-arbitrage',
      severity: profitSeverity,
      path: `w1.production.recipes[${evaluated.anchor}]`,
      witness:
        `cycle ${[...evaluated.cycle, evaluated.cycle[0]!].join(' -> ')} anchored at ${evaluated.anchor}: ` +
        `seed ${formatNumber(evaluated.seedCost)} + inputs ${formatNumber(evaluated.inputCost)} + ` +
        `labour ${formatNumber(evaluated.laborCost)} + capacity ${formatNumber(evaluated.capacityCost)} + ` +
        `tool wear ${formatNumber(evaluated.toolCost)} = ${formatNumber(evaluated.cost)}; ` +
        `export ${formatNumber(evaluated.revenue)}; profit ${formatNumber(evaluated.profit)}`,
    });
  }

  // 3. Arbitrary quantity paths: the most profitable joint flow of sessions, imports and exports.
  // A session is one variable with all of its inputs and outputs, so a joint recipe's single
  // input is never counted once per output, and two outputs a downstream recipe needs together
  // come from the same sessions.
  //
  // The program returns one optimum, so it is re-solved without a recipe each time: a lone
  // recipe already reported by rule 1 is dropped silently (and only then), and after any other
  // positive flow is reported its anchor is dropped, so a smaller pump cannot hide behind a
  // larger one. A lone recipe whose byproduct has no outside price is not reported by rule 1
  // (it values the byproduct at nothing here, so a positive flow is a real pump) and is reported
  // here. At most one solve per recipe.
  const withoutRecipes = new Set<string>();
  while (withoutRecipes.size < recipes.length) {
    const flow = mostProfitableFlow(
      recipes.filter((recipe) => !withoutRecipes.has(recipe.id)),
      importPrice,
      exportPrice,
      { laborCost, capacityCost, toolCost },
    );
    if (flow === undefined) break;
    if (flow.runs.length === 1 && profitableAlone.has(flow.runs[0]!.recipe.id)) {
      withoutRecipes.add(flow.runs[0]!.recipe.id);
      continue;
    }
    const smallest = Math.min(...flow.runs.map((run) => run.sessions));
    const scale = 1 / smallest;
    const list = (entries: Readonly<Record<string, number>>) =>
      Object.entries(entries)
        .sort((left, right) => compareText(left[0], right[0]))
        .map(([commodity, quantity]) => `${commodity} × ${formatNumber(quantity * scale)}`)
        .join(', ') || 'nothing';
    const bounded = maxDailyFlowRuns(flow, scale, input.port);
    const sold = Object.entries(flow.exports).sort(
      (left, right) =>
        right[1] * (exportPrice(right[0]) ?? 0) - left[1] * (exportPrice(left[0]) ?? 0) ||
        compareText(left[0], right[0]),
    )[0]?.[0];
    const anchor =
      flow.runs.find((run) => sold !== undefined && run.recipe.outputs[sold] !== undefined) ??
      flow.runs[flow.runs.length - 1]!;
    const profit = flow.profit * scale;
    findings.push({
      rule: 'quantity-path-no-arbitrage',
      severity: profitSeverity,
      path: `w1.production.recipes[${anchor.recipe.id}]`,
      witness:
        `the flow ${flow.runs
          .map((run) => `${run.recipe.id} × ${formatNumber(run.sessions * scale)}`)
          .join(' + ')} imports ${list(flow.imports)} and exports ${list(flow.exports)}: ` +
        `export ${formatNumber(flow.revenue * scale)}, imports and sessions ` +
        `${formatNumber(flow.cost * scale)}, profit ${formatNumber(profit)} per run of the flow; ` +
        (bounded === undefined
          ? 'no daily depth bounds the path'
          : `daily depth allows ${formatNumber(bounded)} run(s), profit up to ${formatNumber(profit * bounded)}/day`),
    });
    withoutRecipes.add(anchor.recipe.id);
  }

  // 4. Freight and daily depth are part of the port's terms, not optional extras.
  if (input.port === undefined) {
    findings.push({
      rule: 'freight-accounted',
      severity: 'info',
      path: 'w1.port',
      witness: 'the definition has no port terms; no freight is charged',
    });
    findings.push({
      rule: 'daily-depth-bounded',
      severity: 'info',
      path: 'w1.port',
      witness: 'the definition has no port terms; no outside depth exists',
    });
  } else {
    for (const good of input.port.goods) {
      const freight = portFreightPerUnit(input.port, good);
      if (input.port.portDistanceKm > 0 && input.port.freightPerKgKm === 0) {
        findings.push({
          rule: 'freight-accounted',
          severity: 'error',
          path: `w1.port.goods[${good.commodity}]`,
          witness:
            `port distance is ${formatNumber(input.port.portDistanceKm)}km but freight per kg-km is 0; ` +
            `every import/export would cross for free`,
        });
      } else {
        findings.push({
          rule: 'freight-accounted',
          severity: 'info',
          path: `w1.port.goods[${good.commodity}]`,
          witness: `freight ${formatNumber(freight)} per unit (${formatNumber(good.unitWeightKg)}kg × ${formatNumber(input.port.portDistanceKm)}km × ${formatNumber(input.port.freightPerKgKm)})`,
        });
      }
      if (!(good.dailyImportDepth > 0) || !(good.dailyExportDepth > 0)) {
        findings.push({
          rule: 'daily-depth-bounded',
          severity: 'error',
          path: `w1.port.goods[${good.commodity}]`,
          witness: `daily depth must be positive in both directions; import ${String(good.dailyImportDepth)}, export ${String(good.dailyExportDepth)}`,
        });
      }
    }
  }

  // 5. Every produced good has an outlet; every input has a source.
  const consumed = (commodity: string): boolean => {
    const good = goodByName.get(commodity);
    return good !== undefined && (good.satiety !== undefined || good.consumption !== undefined);
  };
  const usedAsInput = new Set<string>();
  for (const recipe of recipes) {
    for (const inputCommodity of Object.keys(recipe.inputs)) usedAsInput.add(inputCommodity);
    // A tool is an input too: it must be produced, imported or the recipe cannot run.
    for (const tool of recipe.tools) usedAsInput.add(tool.commodity);
  }
  const exported = new Set(
    (input.port?.goods ?? [])
      .filter((good) => good.dailyExportDepth > 0)
      .map((good) => good.commodity),
  );
  const produced = new Set<string>();
  for (const recipe of recipes)
    for (const output of Object.keys(recipe.outputs)) produced.add(output);
  for (const commodity of [...produced].sort(compareText)) {
    if (consumed(commodity) || usedAsInput.has(commodity) || exported.has(commodity)) continue;
    findings.push({
      rule: 'every-good-has-outlet',
      severity: 'error',
      path: `economy.goods[${commodity}]`,
      witness: `${commodity} is produced but has no consumption, no downstream recipe input and no export depth`,
    });
  }
  const imported = new Set(
    (input.port?.goods ?? [])
      .filter((good) => good.dailyImportDepth > 0)
      .map((good) => good.commodity),
  );
  for (const commodity of [...usedAsInput].sort(compareText)) {
    if (produced.has(commodity) || imported.has(commodity)) continue;
    findings.push({
      rule: 'every-input-has-source',
      severity: 'error',
      path: `economy.goods[${commodity}]`,
      witness: `${commodity} is an input of a recipe but no recipe produces it and the port does not import it`,
    });
  }

  // 6. Sector tax may not pay out.
  for (const item of input.sectorTax?.items ?? []) {
    if (item.rateBps < 0) {
      findings.push({
        rule: 'sector-tax-non-negative',
        severity: 'error',
        path: `w1.sectorTax.items[${item.industryTag}]`,
        witness: `rate ${item.rateBps} basis points is negative; W1 collects only`,
      });
    }
  }

  // 7. The opening balance sheet closes against the outside sector when one is named.
  if (input.openingBalanceSheet === undefined) {
    findings.push({
      rule: 'opening-balance-sheet-balanced',
      severity: 'info',
      path: 'w1.openingBalanceSheet',
      witness: 'the definition declares no opening balance sheet',
    });
  } else {
    const net = input.openingBalanceSheet.accounts.reduce(
      (sum, account) =>
        sum +
        account.cash +
        account.deposits +
        account.loansReceivable +
        account.inventoryValue +
        account.fixedCapitalValue -
        account.loansPayable,
      0,
    );
    const hasOutside = input.openingBalanceSheet.accounts.some(
      (account) => account.sector === 'outside',
    );
    if (hasOutside && Math.abs(net) > EPSILON) {
      findings.push({
        rule: 'opening-balance-sheet-balanced',
        severity: 'error',
        path: 'w1.openingBalanceSheet',
        witness: `sector net worth sums to ${formatNumber(net)}, not 0; the outside account does not mirror the town`,
      });
    } else if (!hasOutside) {
      findings.push({
        rule: 'opening-balance-sheet-balanced',
        severity: 'info',
        path: 'w1.openingBalanceSheet',
        witness: `no outside sector is named; net worth ${formatNumber(net)} balances against an implicit counterparty`,
      });
    }
  }

  // 8. Land is data; a lease without a parcel or use is caught by the definition validator. Report.
  if (input.land === undefined) {
    findings.push({
      rule: 'land-use-defined',
      severity: 'info',
      path: 'w1.land',
      witness: 'the definition declares no land parcels or leases',
    });
  } else {
    findings.push({
      rule: 'land-use-defined',
      severity: 'info',
      path: 'w1.land',
      witness: `${input.land.parcels} parcel(s), ${input.land.leases} lease(s)`,
    });
  }

  return findings;
}

/** The legacy catalog read as a v2 process: general labour, no tools, one capacity slot. */
function legacyRecipesAsV2(recipes: readonly ProductionRecipe[]): AuditProcessRecipe[] {
  return recipes.map((recipe) => ({
    id: recipe.output,
    inputs: recipe.inputs,
    outputs: { [recipe.output]: 1 },
    skillRequirements: [{ tier: 'general', workMs: recipe.timeCostSeconds * 1000 }],
    siteCapacity: {
      semantics: 'time-slot',
      slots: 1,
      msPerSlot: Math.max(1, Math.round(recipe.timeCostSeconds * 1000)),
    },
    tools: [],
    industryTag: 'general',
  }));
}

type RecipeMap = ReadonlyMap<string, readonly AuditProcessRecipe[]>;

type CycleCandidate = {
  /** The outputs in cycle order; `recipes[i]` produces `outputs[i]`. */
  readonly outputs: readonly string[];
  readonly recipes: readonly AuditProcessRecipe[];
};

/** Rotate a cycle to its lexicographically smallest output and key it, so re-discovery is stable. */
function canonicalCycleKey(outputs: readonly string[], recipeIds: readonly string[]): string {
  let best = 0;
  for (let index = 1; index < outputs.length; index += 1) {
    const candidate = outputs[index]!;
    const current = outputs[best]!;
    if (candidate < current || (candidate === current && recipeIds[index]! < recipeIds[best]!))
      best = index;
  }
  const rotatedOutputs = [...outputs.slice(best), ...outputs.slice(0, best)];
  const rotatedRecipes = [...recipeIds.slice(best), ...recipeIds.slice(0, best)];
  return `${rotatedOutputs.join('>')}|${rotatedRecipes.join(',')}`;
}

/**
 * Every simple cycle of the recipe graph, each once, deterministic order. An edge is
 * `(recipe, one of its outputs) -> one of the recipe's inputs`, so a joint recipe contributes an
 * edge for each output and every recipe that produces a commodity contributes its own edges.
 */
function simpleCycles(
  recipesByOutput: RecipeMap,
  recipes: readonly AuditProcessRecipe[],
): readonly CycleCandidate[] {
  const maxDepth = Math.max(1, recipes.length);
  const names = [...recipesByOutput.keys()].sort(compareText);
  const index = new Map(names.map((name, position) => [name, position]));
  const cycles: CycleCandidate[] = [];
  const seen = new Set<string>();
  for (const start of names) {
    const startIndex = index.get(start)!;
    const outputs: string[] = [start];
    const chosen: AuditProcessRecipe[] = [];
    const visit = (node: string): void => {
      for (const recipe of recipesByOutput.get(node) ?? []) {
        for (const input of Object.keys(recipe.inputs).sort(compareText)) {
          if (!recipesByOutput.has(input)) continue;
          if (input === start) {
            const candidate: CycleCandidate = {
              outputs: [...outputs],
              recipes: [...chosen, recipe],
            };
            const key = canonicalCycleKey(
              candidate.outputs,
              candidate.recipes.map((entry) => entry.id),
            );
            if (!seen.has(key)) {
              seen.add(key);
              cycles.push(candidate);
            }
            continue;
          }
          if (index.get(input)! < startIndex) continue;
          if (outputs.includes(input)) continue;
          if (outputs.length >= maxDepth) continue;
          outputs.push(input);
          chosen.push(recipe);
          visit(input);
          chosen.pop();
          outputs.pop();
        }
      }
    };
    visit(start);
  }
  return cycles;
}

type CycleCosts = {
  readonly anchor: string;
  readonly cycle: readonly string[];
  readonly cost: number;
  readonly revenue: number;
  readonly profit: number;
  readonly seedCost: number;
  readonly inputCost: number;
  readonly laborCost: number;
  readonly capacityCost: number;
  readonly toolCost: number;
};

function evaluateRecipeCycle(
  candidate: CycleCandidate,
  costs: {
    readonly importPrice: (commodity: string) => Priced;
    readonly exportPrice: (commodity: string) => Priced;
    readonly laborCost: (recipe: AuditProcessRecipe) => number;
    readonly capacityCost: (recipe: AuditProcessRecipe) => number;
    readonly toolCost: (recipe: AuditProcessRecipe) => { cost: number; missing: string[] };
  },
): CycleCosts | undefined {
  const count = candidate.outputs.length;
  if (count === 0 || candidate.recipes.length !== count) return undefined;
  const quantities: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = candidate.outputs[(index + 1) % count]!;
    const quantity = candidate.recipes[index]!.inputs[next];
    if (quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) return undefined;
    quantities.push(quantity);
  }
  let materialProduct = 1;
  for (const quantity of quantities) materialProduct *= quantity;
  if (!Number.isFinite(materialProduct) || materialProduct <= 0) return undefined;

  let best: CycleCosts | undefined;
  for (let anchorIndex = 0; anchorIndex < count; anchorIndex += 1) {
    const anchor = candidate.outputs[anchorIndex]!;
    const anchorRecipe = candidate.recipes[anchorIndex]!;
    const sale = costs.exportPrice(anchor);
    const seed = costs.importPrice(anchor);
    if (sale === undefined || seed === undefined) continue;
    const rotated = [
      ...candidate.outputs.slice(anchorIndex),
      ...candidate.outputs.slice(0, anchorIndex),
    ];
    const rotatedRecipes = [
      ...candidate.recipes.slice(anchorIndex),
      ...candidate.recipes.slice(0, anchorIndex),
    ];
    const rotatedQuantities = [
      ...quantities.slice(anchorIndex),
      ...quantities.slice(0, anchorIndex),
    ];
    const runs: number[] = [1];
    for (let index = 1; index < count; index += 1)
      runs.push(runs[index - 1]! * rotatedQuantities[index - 1]!);
    if (runs.some((value) => !Number.isFinite(value) || value > 1_000_000)) continue;

    let inputCost = 0;
    let laborCost = 0;
    let capacityCost = 0;
    let toolCost = 0;
    let priced = true;
    for (let index = 0; index < count; index += 1) {
      const recipe = rotatedRecipes[index]!;
      const cyclicInput = rotated[(index + 1) % count]!;
      for (const [commodity, quantity] of Object.entries(recipe.inputs)) {
        if (commodity === cyclicInput) continue;
        const unit = costs.importPrice(commodity);
        if (unit === undefined) {
          priced = false;
          break;
        }
        inputCost += runs[index]! * quantity * unit;
      }
      if (!priced) break;
      laborCost += runs[index]! * costs.laborCost(recipe);
      capacityCost += runs[index]! * costs.capacityCost(recipe);
      const tools = costs.toolCost(recipe);
      if (tools.missing.length > 0) {
        priced = false;
        break;
      }
      toolCost += runs[index]! * tools.cost;
    }
    if (!priced) continue;
    const seedCost = materialProduct * seed;
    const cost = seedCost + inputCost + laborCost + capacityCost + toolCost;
    const outputQuantity = anchorRecipe.outputs[anchor] ?? 1;
    const revenue = sale * outputQuantity;
    const value: CycleCosts = {
      anchor,
      cycle: rotated,
      seedCost,
      inputCost,
      laborCost,
      capacityCost,
      toolCost,
      cost,
      revenue,
      profit: revenue - cost,
    };
    if (best === undefined || value.profit > best.profit) best = value;
  }
  return best;
}

/** The most profitable joint flow, normalized to one session in total. */
type ProductionFlow = {
  readonly runs: readonly { readonly recipe: AuditProcessRecipe; readonly sessions: number }[];
  readonly imports: Readonly<Record<string, number>>;
  readonly exports: Readonly<Record<string, number>>;
  readonly revenue: number;
  readonly cost: number;
  readonly profit: number;
};

const FLOW_EPSILON = 1e-7;

/**
 * The linear program over every runnable recipe: choose session counts `x`, imports `i` and
 * exports `e` to maximize `exports − imports − session costs`, subject to
 * - per good, what is consumed and exported never exceeds what is produced and imported;
 * - a good is imported only to feed a recipe, never to be re-exported as is;
 * - the sessions total at most one (the flow is a per-session witness, so the program is bounded).
 * A positive optimum is a money pump that any number of steps, joint outputs included, can run.
 */
function mostProfitableFlow(
  recipes: readonly AuditProcessRecipe[],
  importPrice: (commodity: string) => Priced,
  exportPrice: (commodity: string) => Priced,
  costs: {
    readonly laborCost: (recipe: AuditProcessRecipe) => number;
    readonly capacityCost: (recipe: AuditProcessRecipe) => number;
    readonly toolCost: (recipe: AuditProcessRecipe) => { cost: number; missing: string[] };
  },
): ProductionFlow | undefined {
  const runnable = [...recipes]
    .sort((left, right) => compareText(left.id, right.id))
    .flatMap((recipe) => {
      const tools = costs.toolCost(recipe);
      if (tools.missing.length > 0) return [];
      const net: Record<string, number> = {};
      for (const [commodity, quantity] of Object.entries(recipe.outputs))
        net[commodity] = (net[commodity] ?? 0) + quantity;
      for (const [commodity, quantity] of Object.entries(recipe.byproducts ?? {}))
        net[commodity] = (net[commodity] ?? 0) + quantity;
      for (const [commodity, quantity] of Object.entries(recipe.inputs))
        net[commodity] = (net[commodity] ?? 0) - quantity;
      const sessionCost = costs.laborCost(recipe) + costs.capacityCost(recipe) + tools.cost;
      return [{ recipe, net, sessionCost }];
    });
  if (runnable.length === 0) return undefined;
  const goods = [...new Set(runnable.flatMap((entry) => Object.keys(entry.net)))].sort(compareText);
  const importable = goods.filter((good) => importPrice(good) !== undefined);
  const exportable = goods.filter((good) => exportPrice(good) !== undefined);
  const r = runnable.length;
  const width = r + importable.length + exportable.length;
  const importColumn = (good: string) => r + importable.indexOf(good);
  const exportColumn = (good: string) => r + importable.length + exportable.indexOf(good);
  const objective = new Array<number>(width).fill(0);
  runnable.forEach((entry, column) => {
    objective[column] = -entry.sessionCost;
  });
  for (const good of importable) objective[importColumn(good)] = -importPrice(good)!;
  for (const good of exportable) objective[exportColumn(good)] = exportPrice(good)!;
  const rows: number[][] = [];
  const bounds: number[] = [];
  for (const good of goods) {
    const row = new Array<number>(width).fill(0);
    runnable.forEach((entry, column) => {
      row[column] = -(entry.net[good] ?? 0);
    });
    if (importable.includes(good)) row[importColumn(good)] = -1;
    if (exportable.includes(good)) row[exportColumn(good)] = 1;
    rows.push(row);
    bounds.push(0);
  }
  for (const good of importable) {
    const row = new Array<number>(width).fill(0);
    runnable.forEach((entry, column) => {
      row[column] = -(entry.recipe.inputs[good] ?? 0);
    });
    row[importColumn(good)] = 1;
    rows.push(row);
    bounds.push(0);
  }
  const sessions = new Array<number>(width).fill(0);
  for (let column = 0; column < r; column += 1) sessions[column] = 1;
  rows.push(sessions);
  bounds.push(1);
  const result = solveLinearProgram({ objective, rows, bounds });
  if (result.status !== 'optimal' || result.value <= FLOW_EPSILON) return undefined;
  const runs = runnable.flatMap((entry, column) =>
    result.solution[column]! > FLOW_EPSILON
      ? [{ recipe: entry.recipe, sessions: result.solution[column]! }]
      : [],
  );
  const imports: Record<string, number> = {};
  for (const good of importable) {
    const quantity = result.solution[importColumn(good)]!;
    if (quantity > FLOW_EPSILON) imports[good] = quantity;
  }
  const exports: Record<string, number> = {};
  for (const good of exportable) {
    const quantity = result.solution[exportColumn(good)]!;
    if (quantity > FLOW_EPSILON) exports[good] = quantity;
  }
  const revenue = Object.entries(exports).reduce(
    (sum, [good, quantity]) => sum + quantity * exportPrice(good)!,
    0,
  );
  const cost =
    Object.entries(imports).reduce(
      (sum, [good, quantity]) => sum + quantity * importPrice(good)!,
      0,
    ) +
    runs.reduce(
      (sum, run) =>
        sum + run.sessions * runnable.find((entry) => entry.recipe === run.recipe)!.sessionCost,
      0,
    );
  return { runs, imports, exports, revenue, cost, profit: result.value };
}

/**
 * How many runs of a flow fit in one day under import depth (for what it buys) and export depth
 * (for what it sells). `undefined` means the port does not bound it.
 */
function maxDailyFlowRuns(
  flow: ProductionFlow,
  scale: number,
  port: OutsidePortV3Terms | undefined,
): number | undefined {
  if (port === undefined) return undefined;
  let bound = Number.POSITIVE_INFINITY;
  for (const [commodity, quantity] of Object.entries(flow.imports)) {
    const good = port.goods.find((candidate) => candidate.commodity === commodity);
    if (good !== undefined) bound = Math.min(bound, good.dailyImportDepth / (quantity * scale));
  }
  for (const [commodity, quantity] of Object.entries(flow.exports)) {
    const good = port.goods.find((candidate) => candidate.commodity === commodity);
    if (good !== undefined) bound = Math.min(bound, good.dailyExportDepth / (quantity * scale));
  }
  return Number.isFinite(bound) ? bound : undefined;
}
