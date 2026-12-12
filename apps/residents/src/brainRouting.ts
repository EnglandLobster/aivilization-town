/**
 * heterogeneous-brain-v1 on the runner's side (RFC W4 §4 "唤醒与路由", AC2, AC7).
 *
 * A tier chooses only which model a wake runs on. The runner asks the runtime for the wake's
 * routing assignment (the cap applied), picks the model from the run's `--brain-tiers FILE` (or one
 * model for every tier with `--brain-routing uniform`), records one wake line in the operator
 * ledger and creates the driver exactly as before with that model. The town's context and tools
 * are the same for every tier (AC1/AC2); since 2026-12-12 (owner-approved) a tiers file may name
 * what each tier reads (`promptPolicies`: a small-model tier's bounded dossier, a large-model
 * tier's continuing conversation). The driver never learns the tier.
 *
 * A town without brain tiers, or a run without a tiers file, uses the run's one model and writes
 * nothing to the ledger.
 */
import { readFileSync } from 'node:fs';
import {
  brainRoutingId,
  modelForAssignment,
  parseBrainTierRouting,
  promptPolicyForAssignment,
  uniformBrainTierRouting,
  wakeReasonCategory,
  type BrainTierRouting,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import type { ResidentDriverConfig } from './residentDriver';
import {
  residentDriverFactory,
  type ResidentDriverFactory,
  type ResidentDriverInput,
} from './opportunityRunner';

const BRAIN_ROUTING_MODES = ['tiered', 'uniform'] as const;

/** The run's routing from its flags; undefined when the run routes nothing (one model). */
export function resolveBrainRouting(input: {
  readonly brainTiers?: string | undefined;
  readonly brainRouting?: string | undefined;
  readonly model: string;
}): BrainTierRouting | undefined {
  const mode = input.brainRouting;
  if (mode !== undefined && !(BRAIN_ROUTING_MODES as readonly string[]).includes(mode))
    throw new Error('--brain-routing must be tiered or uniform');
  if (input.brainTiers === undefined) {
    if (mode === 'tiered') throw new Error('--brain-routing tiered needs --brain-tiers FILE');
    return mode === 'uniform' ? uniformBrainTierRouting(input.model) : undefined;
  }
  const routing = parseBrainTierRouting(JSON.parse(readFileSync(input.brainTiers, 'utf8')));
  return mode === 'uniform' ? uniformBrainTierRouting(routing.models.B) : routing;
}

/** What a run prints and writes about its routing (AC7: runs apart are reported apart). */
export function describeBrainRouting(routing: BrainTierRouting) {
  return {
    brainRoutingId: brainRoutingId(routing),
    models: routing.models,
    ...(routing.uniform ? { uniform: true } : {}),
    ...(routing.promptPolicies === undefined ? {} : { promptPolicies: routing.promptPolicies }),
    ...(routing.memoryPolicy === undefined ? {} : { memoryPolicy: routing.memoryPolicy }),
  };
}

/**
 * The driver factory of a routed run: one driver per wake, on the model of the wake's tier.
 * Without a routing (or in a town without tiers) it is the plain factory.
 */
export function brainRoutedDriverFactory(
  config: ResidentDriverConfig,
  routing: BrainTierRouting | undefined,
  runtime: Pick<OpenSocietyRuntime, 'brainTierAssignment' | 'recordBrainWake'>,
): ResidentDriverFactory {
  const plain = residentDriverFactory(config);
  if (routing === undefined) return plain;
  const routingId = brainRoutingId(routing);
  return (input: ResidentDriverInput) => {
    const assignment = runtime.brainTierAssignment(input.actorId);
    if (assignment === undefined) return plain(input);
    const model = modelForAssignment(routing, assignment);
    // A tier may read a bounded dossier (small models) or keep its conversation (large ones).
    const promptPolicy = promptPolicyForAssignment(routing, assignment);
    // A memory policy in the tiers file holds for every tier: one memory per resident.
    const memory = routing.memoryPolicy;
    const driver = residentDriverFactory(
      config.kind === 'agent'
        ? {
            ...config,
            model,
            ...(promptPolicy === undefined ? {} : { promptPolicy }),
            ...(memory === undefined ? {} : { memory }),
          }
        : { ...config, model },
    )(input);
    // One ledger line per wake, written when it ends: its reason, calls and tokens (brain-cost).
    return {
      ...driver,
      run: async (wake) => {
        const result = await driver.run(wake);
        const context = wake.context as { wakeReason?: unknown; replyWake?: unknown };
        const usage = (result.usage ?? {}) as {
          townCommands?: number;
          promptTokens?: number;
          completionTokens?: number;
        };
        runtime.recordBrainWake({
          residentId: input.actorId,
          tier: assignment.tier,
          model,
          routingId,
          reason:
            context.replyWake !== undefined
              ? 'reply-wake'
              : wakeReasonCategory(
                  typeof context.wakeReason === 'string' ? context.wakeReason : 'unknown',
                ),
          calls: usage.townCommands ?? 0,
          promptTokens: usage.promptTokens ?? 0,
          completionTokens: usage.completionTokens ?? 0,
        });
        return result;
      },
    };
  };
}
