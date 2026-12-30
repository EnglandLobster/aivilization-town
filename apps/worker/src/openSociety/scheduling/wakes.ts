import { createSeededRandom } from '@aivilization/sim-core';
import { GOING_ON, isAttentionWake } from '../attention';
import type { ResidentTurn } from '../types';

/**
 * A resident's first wake: a grid instant in `[opening, opening + openingSpreadMs)`, drawn from the
 * town's seed and the resident's ID, so the town does not start with everyone awake at one
 * instant. The same manifest gives the same times.
 */
export function openingWakeAt(input: {
  readonly opening: number;
  readonly seed: string;
  readonly actorId: string;
  readonly openingSpreadMs: number;
  readonly quantumMs: number;
}): number {
  const slots = input.openingSpreadMs / input.quantumMs;
  if (slots < 1) return input.opening;
  const draw = createSeededRandom(`${input.seed}:opening-wake:${input.actorId}`).nextFloat();
  return input.opening + Math.floor(draw * slots) * input.quantumMs;
}

/**
 * How the model gateway ranks a wake's first request (`model-gateway-v1`): somebody in the middle
 * of something first, then a wake someone else caused (a message, an addressed request, an
 * interrupt or a reply wake), then one the resident scheduled for themselves.
 */
export function wakeClassOf(
  turn: Pick<ResidentTurn, 'reason' | 'replyWake'>,
): 'continuation' | 'reply' | 'scheduled' {
  if (turn.reason === GOING_ON) return 'continuation';
  return turn.replyWake !== undefined || isAttentionWake(turn.reason) ? 'reply' : 'scheduled';
}
