/**
 * Industry S3 affordance provider: the 组织 app lets a firm's controller adopt held product
 * definitions onto production lines (and switch/remove them); the workplace work handles for
 * adopted definition lines live beside the existing recipe work handles in `providers.ts`.
 */
import {
  industryStateOf,
  mayUseProductDefinition,
  planFactoryStart,
  resolveFactoryLine,
  type WorldEnterpriseState,
} from '@aivilization/world';
import type { Affordance, AffordanceContext, AffordanceProvider } from './affordances';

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

/** The workplace handles for a firm's adopted product-definition lines. */
export function factoryDefinitionWorkAffordances(input: {
  readonly c: AffordanceContext;
  readonly firm: WorldEnterpriseState;
  readonly owner: boolean;
  readonly occupation: string;
  readonly hours: (quantity: number) => number;
}): readonly Affordance[] {
  const { c, firm, owner, occupation } = input;
  if (
    !hasIndustry(c, 'factory-lines-v1') ||
    c.policies.useSpace === undefined ||
    c.policies.industryFactory === undefined
  )
    return [];
  const out: Affordance[] = [];
  const lines = [...(firm.productionLines ?? [])]
    .filter((line) => line.source === 'definition' && line.definitionId !== undefined)
    .sort((a, b) => a.lineId.localeCompare(b.lineId, 'en'));
  for (const line of lines) {
    const resolved = resolveFactoryLine({
      projection: c.state.world,
      enterprise: firm,
      recipeId: line.lineId,
    });
    if (resolved === undefined || resolved.kind !== 'definition' || !resolved.active) continue;
    const preview = planFactoryStart({
      projection: c.state.world,
      enterpriseId: firm.enterpriseId,
      workerId: c.actorId,
      line: resolved,
      sessionId: `preview:${line.lineId}`,
      laborSessionId: 'preview',
      shiftMs: 4 * HOUR_MS,
      proficiencyOutput: 1,
      workerProficiency: 0.5,
      at: c.state.world.clock.now,
      space: c.policies.useSpace,
      factory: c.policies.industryFactory,
    });
    if (preview.status !== 'planned') continue;
    const batches =
      preview.session.evaluation.kind === 'definition' ? preview.session.evaluation.batches : 1;
    const perBatchMs =
      preview.session.evaluation.kind === 'definition'
        ? preview.session.evaluation.evaluation.workMs / batches
        : preview.session.workMs;
    const minutes = perBatchMs / 60_000;
    out.push({
      identity: ['make-line', firm.enterpriseId, line.lineId],
      snapshot: [line.lineId, Math.min(batches, 9999), Math.max(1, Math.round(perBatchMs))],
      label: `${owner ? `在自家${firm.name}干活（不领工钱）` : `上班做${occupation}`}，做「${resolved.displayName}」（产线 ${line.lineId}；${minutes < 1 ? '不到 1' : short(minutes)} 分钟一批；现有料够做 ${batches} 批，约 ${Math.round(HOUR_MS / 60_000)} 分钟起按班出货）：4 小时（数量写小时数）`,
      needs: 'quantity',
      call: ({ quantity }) => ({
        name: 'world.work',
        arguments: {
          occupationName: occupation,
          laborSeconds: input.hours(quantity),
          enterpriseId: firm.enterpriseId,
          recipeId: line.lineId,
        },
      }),
    });
  }
  return out;
}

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
      }
      return out;
    },
  },
};
