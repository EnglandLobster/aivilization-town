/**
 * Model routing by tier (RFC W4 §4 "唤醒与路由", AC7): a run setting, never town data.
 *
 * `--brain-tiers FILE` names a model per tier; it is written into the run's own record, and every
 * wake line in the operator ledger carries the routing id, so runs with different tier or model
 * configurations are reported apart. `--brain-routing uniform` runs one model for every tier and
 * changes nothing else: the wake rules, and so the journal, are those of the town's policy.
 */
import { digest } from '../jsonCommitments';
import {
  BRAIN_MEMORY_POLICIES,
  BRAIN_PROMPT_POLICIES,
  BRAIN_TIER_LEDGER_VERSION,
  type BrainPromptPolicy,
  type BrainTier,
  type BrainTierAssignment,
  type BrainTierRouting,
} from './contracts';

const TIERS: readonly BrainTier[] = ['A', 'B', 'C'];
const isModel = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 200;

/** Parses a `--brain-tiers` file's JSON; throws `invalid-brain-tiers:<detail>`. */
export function parseBrainTierRouting(value: unknown): BrainTierRouting {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('invalid-brain-tiers:shape');
  const record = value as Readonly<Record<string, unknown>>;
  if (record['version'] !== BRAIN_TIER_LEDGER_VERSION)
    throw new Error('invalid-brain-tiers:version');
  const models = record['models'];
  if (models === null || typeof models !== 'object' || Array.isArray(models))
    throw new Error('invalid-brain-tiers:models');
  const byTier = models as Readonly<Record<string, unknown>>;
  for (const key of Object.keys(byTier))
    if (!(TIERS as readonly string[]).includes(key))
      throw new Error(`invalid-brain-tiers:tier:${key}`);
  for (const tier of TIERS)
    if (!isModel(byTier[tier])) throw new Error(`invalid-brain-tiers:model:${tier}`);
  if (record['uniform'] !== undefined && record['uniform'] !== true)
    throw new Error('invalid-brain-tiers:uniform');
  const policies = record['promptPolicies'];
  if (
    policies !== undefined &&
    (policies === null ||
      typeof policies !== 'object' ||
      Array.isArray(policies) ||
      Object.entries(policies).some(
        ([tier, policy]) =>
          !(TIERS as readonly string[]).includes(tier) ||
          !(BRAIN_PROMPT_POLICIES as readonly unknown[]).includes(policy),
      ))
  )
    throw new Error('invalid-brain-tiers:prompt-policies');
  const memoryPolicy = record['memoryPolicy'];
  if (
    memoryPolicy !== undefined &&
    !(BRAIN_MEMORY_POLICIES as readonly unknown[]).includes(memoryPolicy)
  )
    throw new Error('invalid-brain-tiers:memory-policy');
  return {
    version: BRAIN_TIER_LEDGER_VERSION,
    models: { A: byTier['A'] as string, B: byTier['B'] as string, C: byTier['C'] as string },
    ...(record['uniform'] === true ? { uniform: true as const } : {}),
    ...(policies === undefined
      ? {}
      : {
          promptPolicies: policies,
        }),
    ...(memoryPolicy === undefined
      ? {}
      : { memoryPolicy: memoryPolicy as (typeof BRAIN_MEMORY_POLICIES)[number] }),
  };
}

/** One model for every tier (`--brain-routing uniform`, and runs without a tiers file). */
export function uniformBrainTierRouting(model: string): BrainTierRouting {
  if (!isModel(model)) throw new Error('invalid-brain-tiers:model');
  return {
    version: BRAIN_TIER_LEDGER_VERSION,
    models: { A: model, B: model, C: model },
    uniform: true,
  };
}

/** The id a run's wake lines carry: equal ids, comparable runs (AC7). */
export function brainRoutingId(routing: BrainTierRouting): string {
  return `brain-routing-${digest(routing).slice(0, 16)}`;
}

/** What one wake reads under the routing: its tier's prompt policy, when the routing names one. */
export function promptPolicyForAssignment(
  routing: BrainTierRouting,
  assignment: Pick<BrainTierAssignment, 'tier' | 'overflow'>,
): BrainPromptPolicy | undefined {
  const tier = routing.uniform
    ? 'B'
    : assignment.tier === 'A' && assignment.overflow
      ? 'B'
      : assignment.tier;
  return routing.promptPolicies?.[tier];
}

/** The model one wake runs on: the tier's, B's for an A overflow, the one model when uniform. */
export function modelForAssignment(
  routing: BrainTierRouting,
  assignment: Pick<BrainTierAssignment, 'tier' | 'overflow'>,
): string {
  if (routing.uniform) return routing.models.B;
  return routing.models[assignment.tier === 'A' && assignment.overflow ? 'B' : assignment.tier];
}
