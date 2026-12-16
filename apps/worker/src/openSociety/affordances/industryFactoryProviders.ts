/**
 * Industry S3 affordance provider: the 组织 app lets a firm's controller adopt held product
 * definitions onto production lines (and switch/remove them); the workplace work handles for
 * adopted definition lines live beside the existing recipe work handles in `providers.ts`.
 */
import {
  industryStateOf,
  mayUseProductDefinition,
  planFactoryStart,
  proficiencyOf,
  resolveFactoryLine,
  type WorldEnterpriseState,
} from '@aivilization/world';
import type { Affordance, AffordanceContext, AffordanceProvider } from './affordances';
import { materialCostFacts } from './sourcing';

const HOUR_MS = 3_600_000;

const hasIndustry = (c: AffordanceContext, key: string): boolean =>
  ((c.manifest.enabledIndustryFeatures ?? []) as readonly string[]).includes(key);

const feature = (operation: string, payload: Readonly<Record<string, unknown>>) => ({
  name: 'feature.invoke',
  arguments: { operation, payload: JSON.stringify(payload) },
});

const short = (value: number): string => {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(2).replace(/0+$/u, '').replace(/\.$/u, '');
};

const goodsText = (table: Readonly<Record<string, number>>): string =>
  Object.entries(table)
    .filter(([, n]) => n > 0)
    .map(([good, n]) => (n === 1 ? good : `${good} ${short(n)}`))
    .join('、');

type WorkLine = {
  readonly lineId: string;
  readonly workRecipeId: string;
};

/** Every active line a firm can run: explicit adopted lines plus its default seed line. */
function workLinesOf(c: AffordanceContext, firm: WorldEnterpriseState): readonly WorkLine[] {
  const out: WorkLine[] = [];
  const seen = new Set<string>();
  const add = (lineId: string, workRecipeId: string) => {
    if (seen.has(lineId)) return;
    seen.add(lineId);
    out.push({ lineId, workRecipeId });
  };
  for (const line of [...(firm.productionLines ?? [])].sort((a, b) =>
    a.lineId.localeCompare(b.lineId, 'en'),
  )) {
    if (!line.active) continue;
    const resolved = resolveFactoryLine({
      projection: c.state.world,
      enterprise: firm,
      recipeId: line.lineId,
    });
    if (resolved === undefined || !resolved.active) continue;
    add(line.lineId, line.lineId);
  }
  if (firm.productionRecipeId !== undefined) {
    const duplicate = (firm.productionLines ?? []).some(
      (line) =>
        line.active && line.source === 'recipe' && line.recipeId === firm.productionRecipeId,
    );
    if (!duplicate) {
      const resolved = resolveFactoryLine({
        projection: c.state.world,
        enterprise: firm,
        recipeId: firm.productionRecipeId,
      });
      if (resolved !== undefined && resolved.active) add(resolved.lineId, firm.productionRecipeId);
    }
  }
  return out;
}

/**
 * Whether the firm's default active line is an adopted definition that cannot start now (its
 * inputs are missing or the plan is refused). A plain `world.work` without a recipe resolves that
 * default line and would be refused, so a workplace menu must not offer a plain work handle for it.
 */
export function defaultDefinitionLineUnavailable(
  c: AffordanceContext,
  firm: WorldEnterpriseState,
): boolean {
  if (
    !hasIndustry(c, 'factory-lines-v1') ||
    c.policies.useSpace === undefined ||
    c.policies.industryFactory === undefined
  )
    return false;
  const line = resolveFactoryLine({ projection: c.state.world, enterprise: firm });
  if (line === undefined || !line.active || line.kind !== 'definition') return false;
  const step = proficiencyOf(c.state.world, c.policies, c.actorId, firm.industryTag);
  const plan = planFactoryStart({
    projection: c.state.world,
    enterpriseId: firm.enterpriseId,
    workerId: c.actorId,
    line,
    sessionId: `preview:${line.lineId}`,
    laborSessionId: 'preview',
    shiftMs: 4 * HOUR_MS,
    proficiencyOutput: step?.output ?? 1,
    workerProficiency: Math.min(1, Math.max(0, step?.output ?? 0.5)),
    at: c.state.world.clock.now,
    space: c.policies.useSpace,
    factory: c.policies.industryFactory,
  });
  return plan.status !== 'planned';
}

/** The workplace handles for a firm's production lines (seed recipes and adopted definitions). */
export function factoryLineWorkAffordances(input: {
  readonly c: AffordanceContext;
  readonly firm: WorldEnterpriseState;
  readonly owner: boolean;
  readonly occupation: string;
  readonly hours: (quantity: number) => number;
  readonly outage?: boolean;
}): readonly Affordance[] {
  const { c, firm, owner, occupation } = input;
  if (
    !hasIndustry(c, 'factory-lines-v1') ||
    c.policies.useSpace === undefined ||
    c.policies.industryFactory === undefined ||
    input.outage === true
  )
    return [];
  const step = proficiencyOf(c.state.world, c.policies, c.actorId, firm.industryTag);
  const proficiencyOutput = step?.output ?? 1;
  const workerProficiency = Math.min(1, Math.max(0, step?.output ?? 0.5));
  const out: Affordance[] = [];
  for (const handle of workLinesOf(c, firm)) {
    const resolved = resolveFactoryLine({
      projection: c.state.world,
      enterprise: firm,
      recipeId: handle.workRecipeId,
    });
    if (resolved === undefined || !resolved.active) continue;
    const preview = planFactoryStart({
      projection: c.state.world,
      enterpriseId: firm.enterpriseId,
      workerId: c.actorId,
      line: resolved,
      sessionId: `preview:${handle.lineId}`,
      laborSessionId: 'preview',
      shiftMs: 4 * HOUR_MS,
      proficiencyOutput,
      workerProficiency,
      at: c.state.world.clock.now,
      space: c.policies.useSpace,
      factory: c.policies.industryFactory,
    });
    if (preview.status !== 'planned') continue;
    const batches = preview.session.evaluation.batches;
    const perBatchMs =
      preview.session.evaluation.kind === 'definition'
        ? preview.session.evaluation.evaluation.workMs / batches
        : preview.session.workMs / batches;
    const minutes = perBatchMs / 60_000;
    if (resolved.kind === 'definition') {
      const materials: Record<string, number> = {};
      for (const slot of resolved.method.inputs) {
        const good = slot.requirement.preferredDefinitionId ?? slot.slotId;
        materials[good] = (materials[good] ?? 0) + slot.requirement.quantity;
      }
      out.push({
        identity: ['make-line', firm.enterpriseId, handle.lineId],
        snapshot: [handle.lineId, Math.min(batches, 9999), Math.max(1, Math.round(perBatchMs))],
        label: `${owner ? `在自家${firm.name}干活（不领工钱）` : `上班做${occupation}`}，做「${resolved.displayName}」（产线 ${handle.lineId}；每份料本：${materialCostFacts(c, materials, { asEnterpriseId: firm.enterpriseId })}；${minutes < 1 ? '不到 1' : short(minutes)} 分钟一批；现有料够做 ${batches} 批，约 ${Math.round(HOUR_MS / 60_000)} 分钟起按班出货）：4 小时（数量写小时数）`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.work',
          arguments: {
            occupationName: occupation,
            laborSeconds: input.hours(quantity),
            enterpriseId: firm.enterpriseId,
            recipeId: handle.workRecipeId,
          },
        }),
      });
    } else {
      const recipe = resolved.recipe;
      const outputs = { ...recipe.outputs, ...(recipe.byproducts ?? {}) };
      out.push({
        identity: ['make-line', firm.enterpriseId, handle.lineId],
        snapshot: [handle.lineId, Math.min(batches, 9999), Math.max(1, Math.round(perBatchMs))],
        label: `${owner ? `在自家${firm.name}干活（不领工钱）` : `上班做${occupation}`}，做 ${goodsText(outputs)}（产线 ${handle.lineId}；每份要 ${goodsText(recipe.inputs)}；每份料本：${materialCostFacts(c, recipe.inputs, { asEnterpriseId: firm.enterpriseId })}；约 ${minutes < 1 ? '不到 1' : short(minutes)} 分钟一份；店里的料够做 ${batches} 份）：4 小时（数量写小时数）：做出的货进${firm.name}的库存`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.work',
          arguments: {
            occupationName: occupation,
            laborSeconds: input.hours(quantity),
            enterpriseId: firm.enterpriseId,
            recipeId: handle.workRecipeId,
          },
        }),
      });
    }
  }
  return out;
}

/** Backwards-compatible name: today this lists every production-line handle, not only definitions. */
export const factoryDefinitionWorkAffordances = factoryLineWorkAffordances;

/** Lines currently originating at a firm, as short read-only lines for 职场/组织 views. */
export function factoryLineSummaries(
  c: AffordanceContext,
  firm: WorldEnterpriseState,
): readonly string[] {
  const lines = [...(firm.productionLines ?? [])].sort((a, b) =>
    a.lineId.localeCompare(b.lineId, 'en'),
  );
  if (lines.length === 0) return [];
  const definitions = industryStateOf(c.state.world).products.definitions;
  return lines.map((line) => {
    const record =
      line.source === 'definition' && line.definitionId !== undefined
        ? definitions[line.definitionId]
        : undefined;
    const title =
      line.source === 'definition'
        ? `「${record?.displayName ?? line.definitionId ?? line.lineId}」`
        : `配方 ${line.recipeId ?? line.lineId}`;
    return `产线 ${line.lineId}：${title}（${line.active ? '开着' : '停着'}；${line.sitePlaceId}，${line.facilityKind}）`;
  });
}

/** The 组织 app handles: adopt a held definition onto a line, or switch/remove an existing line. */
export const industryFactoryProvider: AffordanceProvider = {
  id: 'industry-factory',
  apps: {
    组织: (c) => {
      if (!hasIndustry(c, 'factory-lines-v1')) return [];
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      if (agent === undefined) return [];
      const def = c.manifest.townDefinition;
      if (def?.industry === undefined) return [];
      const out: Affordance[] = [];
      const owned = Object.values(w.enterprises)
        .filter((e) => e.status === 'active' && e.ownerAgentId === c.actorId)
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
      const definitions = Object.values(industryStateOf(w).products.definitions).sort((a, b) =>
        a.definitionId.localeCompare(b.definitionId, 'en'),
      );
      for (const e of owned) {
        const lines = e.productionLines ?? [];
        for (const line of [...lines].sort((a, b) => a.lineId.localeCompare(b.lineId, 'en'))) {
          out.push({
            identity: ['industry-line-switch', e.enterpriseId, line.lineId],
            snapshot: [line.active],
            label: `${line.active ? `停用` : `启用`}${e.name}的产线 ${line.lineId}（${line.methodId}）：直接做即可`,
            call: () =>
              feature('industry.line', {
                action: 'set-active',
                enterpriseId: e.enterpriseId,
                lineId: line.lineId,
                active: !line.active,
              }),
          });
          if (!line.active)
            out.push({
              identity: ['industry-line-remove', e.enterpriseId, line.lineId],
              snapshot: [line.lineId],
              label: `拆掉${e.name}停用的产线 ${line.lineId}（${line.methodId}）：直接做即可`,
              call: () =>
                feature('industry.line', {
                  action: 'remove',
                  enterpriseId: e.enterpriseId,
                  lineId: line.lineId,
                }),
            });
        }
        for (const record of definitions) {
          if (
            lines.some(
              (line) => line.source === 'definition' && line.definitionId === record.definitionId,
            )
          )
            continue;
          if (
            !mayUseProductDefinition({
              projection: w,
              enterpriseId: e.enterpriseId,
              actorId: c.actorId,
              definitionId: record.definitionId,
              at: w.clock.now,
            })
          )
            continue;
          out.push({
            identity: ['industry-line-add', e.enterpriseId, record.definitionId],
            snapshot: [record.definitionId, e.placeId ?? ''],
            label: `把「${record.displayName}」开成${e.name}的产线（采用产品定义 ${record.definitionId.slice(0, 12)}…，${record.definition.method.methodId}）：老板定做这个，雇工照班来上工就出批货`,
            call: () =>
              feature('industry.line', {
                action: 'add',
                enterpriseId: e.enterpriseId,
                definitionId: record.definitionId,
              }),
          });
        }
        for (const recipe of (c.policies.firmRecipes ?? [])
          .filter((entry) => entry.industryTag === e.industryTag)
          .sort((left, right) => left.id.localeCompare(right.id, 'en'))) {
          if (
            lines.some(
              (line) =>
                (line.source === 'recipe' && line.recipeId === recipe.id) ||
                line.lineId === `recipe:${recipe.id}`,
            ) ||
            e.productionRecipeId === recipe.id
          )
            continue;
          out.push({
            identity: ['industry-line-add-recipe', e.enterpriseId, recipe.id],
            snapshot: [recipe.id, e.placeId ?? ''],
            label: `把 ${goodsText(recipe.outputs)} 开成${e.name}的产线（种子配方 ${recipe.id}，每份要 ${goodsText(recipe.inputs)}）：老板定做这个，雇工照班来上工就出批货`,
            call: () =>
              feature('industry.line', {
                action: 'add',
                enterpriseId: e.enterpriseId,
                recipeId: recipe.id,
              }),
          });
        }
      }
      return out;
    },
  },
};
