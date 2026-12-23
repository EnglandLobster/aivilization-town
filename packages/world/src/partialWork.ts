/** Work put down half way: how far it got, what that much of it made, and what it did not use. */
import {
  evaluateTransformation,
  type MethodEvaluationBatch,
  type MethodEvaluationEnvironment,
  type MethodEvaluationSuccess,
  type MethodEvaluationTool,
  type MethodSpec,
  type UseDimension,
} from '@aivilization/industry';

import { isHeld } from './industryStock';

type Goods = Readonly<Record<string, number>>;

const round = (value: number): number => Math.round(value * 1e9) / 1e9;

/** How many of `batches` even ones are done after `elapsedMs` of `durationMs`. */
export const batchesDone = (batches: number, elapsedMs: number, durationMs: number): number =>
  Math.min(batches, Math.floor((batches * elapsedMs) / durationMs + 1e-9));

/** The same work with only its first `done` batches made; undefined: none was. */
export function evaluationOfFirst(
  work: {
    readonly method: MethodSpec;
    readonly dimensions: readonly UseDimension[];
    readonly inputBatches: readonly MethodEvaluationBatch[];
    readonly parameters: Goods;
    readonly workerProficiency: number;
    readonly tools: readonly MethodEvaluationTool[];
    readonly environment?: MethodEvaluationEnvironment;
    readonly evaluation: MethodEvaluationSuccess;
    readonly batches: number;
  },
  done: number,
): MethodEvaluationSuccess | undefined {
  if (done <= 0) return undefined;
  if (done >= work.batches) return work.evaluation;
  const part = evaluateTransformation({
    spec: work.method,
    space: { version: 'attribute-space-v2', dimensions: work.dimensions, points: [] },
    batches: work.inputBatches.map((one) => ({
      ...one,
      quantity: (one.quantity * done) / work.batches,
    })),
    parameters: work.parameters,
    workerProficiency: work.workerProficiency,
    tools: work.tools,
    batchesToMake: done,
    ...(work.environment === undefined ? {} : { environment: work.environment }),
  });
  return part.ok
    ? { ...part, output: { ...part.output, definitionId: work.evaluation.output.definitionId! } }
    : undefined;
}

/** What it took out of a stock. */
export const goodsUsed = (evaluation: MethodEvaluationSuccess | undefined): Goods => {
  const used: Record<string, number> = {};
  for (const { definitionId, quantity } of (evaluation?.consumed ?? []).filter(isHeld))
    used[definitionId] = round((used[definitionId] ?? 0) + quantity);
  return used;
};

/** What was taken for the whole and not used by the part. */
export const goodsLeft = (taken: Goods, used: Goods): Goods =>
  Object.fromEntries(
    Object.entries(taken)
      .map(([good, quantity]) => [good, round(quantity - (used[good] ?? 0))] as const)
      .filter(([, quantity]) => quantity > 1e-9),
  );
