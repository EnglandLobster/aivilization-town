/**
 * Pure implementation of the "try one of these now" provider.
 *
 * It reads only the committed facts handed to it in a `TrialSuggestionQuery`, checks which seed or
 * registered methods the actor can actually start with their own or enterprise stock, tools and
 * usable sites, matches nearby open demand calls and acquaintance offers, and returns a short
 * deterministic list. Starting needs only the suggestion id and a label; parameters are optional
 * tweaks.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import { evaluateTransformation } from './evaluator';
import { matchesRequirement, type BatchProfile, type Requirement } from './useSpace';
import {
  methodParameterDefaults,
  type MethodEvaluationBatch,
  type MethodEvaluationTool,
  type MethodSpec,
} from './transformation';
import type {
  PredictedAttributeRange,
  TrialSuggestion,
  TrialSuggestionProvider,
  TrialSuggestionQuery,
  TrialSuggestedInput,
  TrialSuggestedTool,
} from './trialSuggestions';

const FAMILY_LABEL: Readonly<Record<MethodSpec['family'], string>> = {
  mix: '混合',
  heat: '加热',
  cut: '切割',
  assemble: '组装',
  refine: '提炼',
  grow: '种养',
  extract: '采集',
};

type AvailableBatch = {
  readonly profile: BatchProfile;
  readonly source: 'own-inventory' | 'enterprise-inventory';
  readonly enterpriseId?: string;
};

function availableBatches(query: TrialSuggestionQuery): readonly AvailableBatch[] {
  const result: AvailableBatch[] = [];
  for (const inventory of query.inventories)
    for (const profile of inventory.batches) {
      if (!(profile.quantity > 0)) continue;
      result.push({
        profile,
        source: inventory.source,
        ...(inventory.enterpriseId === undefined ? {} : { enterpriseId: inventory.enterpriseId }),
      });
    }
  return result.sort((left, right) =>
    left.source === right.source
      ? left.profile.batchId.localeCompare(right.profile.batchId, 'en')
      : left.source === 'own-inventory'
        ? -1
        : 1,
  );
}

function allocateInputs(
  method: MethodSpec,
  batches: readonly AvailableBatch[],
):
  | {
      readonly inputs: readonly TrialSuggestedInput[];
      readonly selected: readonly AvailableBatch[];
    }
  | undefined {
  const remaining = new Map<string, number>();
  for (const entry of batches)
    remaining.set(
      entry.profile.batchId,
      (remaining.get(entry.profile.batchId) ?? 0) + entry.profile.quantity,
    );
  const inputs: TrialSuggestedInput[] = [];
  const selected: AvailableBatch[] = [];
  for (const slot of method.inputs) {
    const requirement: Requirement = slot.requirement;
    const need = requirement.quantity;
    let left = need;
    const chosen: TrialSuggestedInput['batches'][number][] = [];
    for (const entry of batches) {
      if (left <= 1e-9) break;
      if (!matchesRequirement(requirement, entry.profile)) continue;
      const available = remaining.get(entry.profile.batchId) ?? 0;
      if (available <= 1e-9) continue;
      const quantity = Math.min(available, left);
      remaining.set(entry.profile.batchId, available - quantity);
      chosen.push({
        batchId: entry.profile.batchId,
        definitionId: entry.profile.definitionId,
        quantity: Math.round(quantity * 1e9) / 1e9,
        source: entry.source,
      });
      selected.push(entry);
      left -= quantity;
    }
    if (left > 1e-9) return undefined;
    inputs.push({ slotId: slot.slotId, requirement, batches: chosen });
  }
  return { inputs, selected };
}

function toolsFor(
  method: MethodSpec,
  query: TrialSuggestionQuery,
):
  | {
      readonly suggested: readonly TrialSuggestedTool[];
      readonly tools: readonly MethodEvaluationTool[];
    }
  | undefined {
  const suggested: TrialSuggestedTool[] = [];
  const tools: MethodEvaluationTool[] = [];
  const seen = new Set<string>();
  for (const rule of method.toolRules) {
    const candidates = query.tools
      .filter(
        (tool) =>
          (tool.capabilities[rule.dimensionId] ?? 0) >= rule.minCapability &&
          tool.durability >= rule.wearPerBatch,
      )
      .map((tool) => ({
        batchId: tool.batchId,
        capability: tool.capabilities[rule.dimensionId] ?? 0,
        remainingDurability: tool.durability,
        capabilities: tool.capabilities,
        durability: tool.durability,
      }))
      .sort((left, right) =>
        right.capability !== left.capability
          ? right.capability - left.capability
          : right.remainingDurability !== left.remainingDurability
            ? right.remainingDurability - left.remainingDurability
            : left.batchId.localeCompare(right.batchId, 'en'),
      );
    if (candidates.length === 0) return undefined;
    suggested.push({
      dimensionId: rule.dimensionId,
      minCapability: rule.minCapability,
      candidates: candidates.map((candidate) => ({
        batchId: candidate.batchId,
        capability: candidate.capability,
        remainingDurability: candidate.remainingDurability,
      })),
    });
    for (const candidate of candidates) {
      if (seen.has(candidate.batchId)) continue;
      seen.add(candidate.batchId);
      tools.push({
        batchId: candidate.batchId,
        capabilities: candidate.capabilities,
        durability: candidate.durability,
      });
    }
  }
  return { suggested, tools };
}

function siteFor(
  method: MethodSpec,
  query: TrialSuggestionQuery,
): TrialSuggestionQuery['sites'][number] | undefined {
  const capacity = method.capacityRequirement;
  const usable = query.sites.filter((site) => site.usable);
  if (capacity.semantics === 'area-season' || method.family === 'grow') {
    return usable.find(
      (site) =>
        site.facilityKind === capacity.facilityKind &&
        site.areaSqm !== undefined &&
        site.areaSqm >= (capacity.areaSqm ?? 1) &&
        (capacity.seasons === undefined ||
          capacity.seasons.length === 0 ||
          site.seasons === undefined ||
          site.seasons.some((season) => capacity.seasons!.includes(season))),
    );
  }
  if (method.family === 'extract')
    return usable.find(
      (site) => site.naturalStockAvailable !== undefined && site.naturalStockAvailable > 0,
    );
  return usable.find((site) => site.facilityKind === capacity.facilityKind);
}

function environmentFor(
  method: MethodSpec,
  site: TrialSuggestionQuery['sites'][number] | undefined,
): {
  readonly areaUnits?: number;
  readonly seasons?: readonly string[];
  readonly naturalStockAvailable?: number;
} {
  if (site === undefined) return {};
  return {
    ...(site.areaSqm === undefined ? {} : { areaUnits: site.areaSqm }),
    ...(site.seasons === undefined ? {} : { seasons: [...site.seasons] }),
    ...(site.naturalStockAvailable === undefined
      ? {}
      : { naturalStockAvailable: site.naturalStockAvailable }),
  };
}

function priceFor(query: TrialSuggestionQuery, definitionId: string): number {
  const direct = query.materialPricesCents?.[definitionId];
  if (direct !== undefined && Number.isFinite(direct) && direct >= 0) return direct;
  const offer = query.acquaintanceOffers
    .filter((candidate) => candidate.definitionId === definitionId)
    .sort((left, right) =>
      left.unitPriceCents !== right.unitPriceCents
        ? left.unitPriceCents - right.unitPriceCents
        : left.offerId.localeCompare(right.offerId, 'en'),
    )[0];
  return offer?.unitPriceCents ?? 0;
}

function demandMatches(
  demand: TrialSuggestionQuery['openDemandCalls'][number],
  ranges: ReadonlyMap<string, PredictedAttributeRange>,
): boolean {
  return demand.requirement.constraints.every((constraint) => {
    const range = ranges.get(constraint.dimensionId);
    return range !== undefined && range.max + 1e-9 >= constraint.min;
  });
}

export function suggestTrials(query: TrialSuggestionQuery): readonly TrialSuggestion[] {
  const batches = availableBatches(query);
  const suggestions: (TrialSuggestion & { readonly demandMatch: boolean })[] = [];
  const max = query.maxSuggestions ?? 5;
  const workerProficiency = query.workerProficiency ?? 0.5;
  for (const method of query.methods) {
    const allocated = allocateInputs(method, batches);
    if (allocated === undefined) continue;
    const toolChoice = toolsFor(method, query);
    if (toolChoice === undefined) continue;
    const site = siteFor(method, query);
    if (
      (method.capacityRequirement.semantics === 'area-season' || method.family === 'grow') &&
      site === undefined
    )
      continue;
    if (method.family === 'extract' && site === undefined) continue;
    const environment = environmentFor(method, site);
    const parameters = methodParameterDefaults(method);
    const evaluationBatches: MethodEvaluationBatch[] = [];
    for (const input of allocated.inputs) {
      for (const chosen of input.batches) {
        const profile = batches.find((entry) => entry.profile.batchId === chosen.batchId)?.profile;
        if (profile === undefined) continue;
        evaluationBatches.push({ slotId: input.slotId, batch: profile, quantity: chosen.quantity });
      }
    }
    const evaluate = (hiddenParameter: number) =>
      evaluateTransformation({
        spec: method,
        space: query.space,
        batches: evaluationBatches,
        parameters,
        workerProficiency,
        tools: toolChoice.tools,
        batchesToMake: 1,
        environment: { ...environment, hiddenParameter },
      });
    const nominal = evaluate(0);
    if (!nominal.ok) continue;
    const low = evaluate(-0.59);
    const high = evaluate(1);
    if (!low.ok || !high.ok) continue;
    const ranges = new Map<string, PredictedAttributeRange>();
    for (const result of [low, nominal, high]) {
      if (result.outcome === 'failed' || !(result.output.quantity > 0)) continue;
      for (const dimension of query.space.dimensions) {
        const value = result.output.coordinates[dimension.id];
        if (value === undefined) continue;
        const existing = ranges.get(dimension.id);
        if (existing === undefined)
          ranges.set(dimension.id, { dimensionId: dimension.id, min: value, max: value });
        else
          ranges.set(dimension.id, {
            dimensionId: dimension.id,
            min: Math.min(existing.min, value),
            max: Math.max(existing.max, value),
          });
      }
    }
    if (ranges.size === 0) continue;
    const predictedProfile = [...ranges.values()];
    const estimatedMaterialCostCents = Math.round(
      nominal.consumed.reduce(
        (sum, consumption) =>
          sum + consumption.quantity * priceFor(query, consumption.definitionId),
        0,
      ),
    );
    const evidence: TrialSuggestion['evidence'][number][] = [];
    for (const input of allocated.inputs) {
      const primary = [...input.batches][0];
      if (primary === undefined) continue;
      evidence.push({
        kind: primary.source,
        refId: primary.batchId,
        note: `${primary.definitionId}×${primary.quantity}`,
      });
    }
    for (const chosen of toolChoice.suggested) {
      const candidate = chosen.candidates[0];
      if (candidate !== undefined)
        evidence.push({
          kind: 'tool',
          refId: candidate.batchId,
          note: `${chosen.dimensionId}≥${chosen.minCapability}`,
        });
    }
    if (site !== undefined)
      evidence.push({
        kind: 'site',
        refId: site.siteId,
        ...(site.locationId === undefined ? {} : { note: site.locationId }),
      });
    const selectedDefinitions = new Set(
      allocated.inputs.flatMap((input) => input.batches.map((batch) => batch.definitionId)),
    );
    const offer = query.acquaintanceOffers
      .filter((candidate) => selectedDefinitions.has(candidate.definitionId))
      .sort((left, right) =>
        left.unitPriceCents !== right.unitPriceCents
          ? left.unitPriceCents - right.unitPriceCents
          : left.offerId.localeCompare(right.offerId, 'en'),
      )[0];
    if (offer !== undefined)
      evidence.push({ kind: 'acquaintance-offer', refId: offer.offerId, note: offer.definitionId });
    const matchedDemand = query.openDemandCalls
      .filter((demand) => demand.deadline > query.now && demandMatches(demand, ranges))
      .sort((left, right) =>
        left.deadline !== right.deadline
          ? left.deadline - right.deadline
          : left.demandCallId.localeCompare(right.demandCallId, 'en'),
      )[0];
    if (matchedDemand !== undefined)
      evidence.push({ kind: 'open-demand-call', refId: matchedDemand.demandCallId });
    if (evidence.length === 0) continue;
    const suggestionId = `sug:${canonicalJsonDigest({
      methodId: method.methodId,
      inputs: allocated.inputs.map((input) => ({
        slotId: input.slotId,
        batches: input.batches.map((batch) => [batch.batchId, batch.quantity]),
      })),
      tools: toolChoice.suggested.map((tool) => [tool.dimensionId, tool.candidates[0]?.batchId]),
      siteId: site?.siteId,
      parameters,
    }).slice(0, 16)}`;
    const inputSummary = allocated.inputs
      .flatMap((input) => input.batches.map((batch) => `${batch.definitionId}×${batch.quantity}`))
      .join('+');
    const suggestion: TrialSuggestion & { readonly demandMatch: boolean } = {
      version: 'trial-suggestion-v1',
      suggestionId,
      title: `用 ${inputSummary} ${FAMILY_LABEL[method.family]}试做`,
      methodId: method.methodId,
      methodVersion: method.version,
      family: method.family,
      inputs: allocated.inputs,
      tools: toolChoice.suggested,
      ...(site === undefined ? {} : { siteId: site.siteId }),
      predictedProfile,
      estimatedWorkMs: nominal.workMs,
      estimatedMaterialCostCents,
      evidence,
      ...(matchedDemand === undefined
        ? {}
        : {
            demandCallId: matchedDemand.demandCallId,
            demandCallBrief:
              matchedDemand.briefLine ??
              `${matchedDemand.publisherName ?? matchedDemand.publisherId}需求 ${matchedDemand.quantity} 件 ${matchedDemand.requirement.constraints.map((constraint) => `${constraint.dimensionId}≥${constraint.min}`).join('，')}`,
          }),
      ...(offer === undefined ? {} : { sourceOfferId: offer.offerId }),
      defaultParameters: parameters,
      adjustableParameters: method.parameters,
      demandMatch: matchedDemand !== undefined,
    };
    suggestions.push(suggestion);
  }
  return suggestions
    .sort((left, right) =>
      left.demandMatch !== right.demandMatch
        ? left.demandMatch
          ? -1
          : 1
        : left.methodId !== right.methodId
          ? left.methodId.localeCompare(right.methodId, 'en')
          : left.suggestionId.localeCompare(right.suggestionId, 'en'),
    )
    .slice(0, max)
    .map((suggestion) => {
      const { demandMatch, ...rest } = suggestion;
      void demandMatch;
      return rest;
    });
}

export const trialSuggestionProvider: TrialSuggestionProvider = {
  suggest: (query) => suggestTrials(query),
};
