/**
 * Periodic cadence runner for Outside World Node 0 (`outside-world-node-v1`).
 *
 * Advances boundary-by-boundary strictly inside `(from, now]`. When `outsideScale <= 0`, returns
 * `undefined` immediately (complete zero-event retirement). Reuses the existing `PassersByServed`
 * event and `external:passers-by` boundary account so money conservation and replay stay exact.
 */
import type { WorldEvent } from '@aivilization/world';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { computeOutsideBalanceOfPayments } from './bopFold';
import {
  DEFAULT_TOURIST_CADENCE_INTERVAL_MS,
  DEFAULT_TOURIST_CADENCE_OFFSET_MS,
  resolveOutsideWorldNodeConfig,
  type OutsideWorldNodeConfig,
} from './config';
import { computeOutsideDemandWaves } from './demandWaves';
import { computePopulationValve, planOutsideNodeTouristEvent } from './populationValve';

export const OUTSIDE_NODE_CADENCE_INTERVAL_MS = DEFAULT_TOURIST_CADENCE_INTERVAL_MS;

/** Enumerate every cadence boundary `k * intervalMs + offsetMs` strictly inside `(from, now]`. */
export function enumerateOutsideNodeBoundaries(
  from: number,
  now: number,
  intervalMs: number = OUTSIDE_NODE_CADENCE_INTERVAL_MS,
  offsetMs: number = DEFAULT_TOURIST_CADENCE_OFFSET_MS,
): readonly number[] {
  if (!(now > from) || !(intervalMs > 0)) return [];
  const normalizedOffset = ((offsetMs % intervalMs) + intervalMs) % intervalMs;
  const firstK = Math.floor((from - normalizedOffset) / intervalMs) + 1;
  const out: number[] = [];
  for (let k = firstK; ; k += 1) {
    const at = k * intervalMs + normalizedOffset;
    if (at > now) break;
    if (at > from) out.push(at);
  }
  return out;
}

export function advanceOutsideWorldNodeCadence(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly requestId: string;
  readonly from: number;
  readonly now: number;
  readonly configOverride?: Partial<OutsideWorldNodeConfig>;
}): OpenSocietyEffects | undefined {
  const config = resolveOutsideWorldNodeConfig(input.manifest, input.configOverride);
  if (config.outsideScale <= 0) return undefined;
  if (input.state.world.residentCommerce === undefined) return undefined;

  const boundaries = enumerateOutsideNodeBoundaries(
    input.from,
    input.now,
    config.touristCadenceIntervalMs,
    config.touristCadenceOffsetMs,
  );
  if (boundaries.length === 0) return undefined;

  let working = input.state;
  const events: WorldEvent[] = [];

  for (const at of boundaries) {
    const servedAt = working.world.residentCommerce?.passersByServedAt;
    if (servedAt !== undefined && at <= servedAt) continue;
    const bop = computeOutsideBalanceOfPayments(working);
    const waves = computeOutsideDemandWaves({
      state: working,
      manifest: input.manifest,
      config,
      bop,
    });
    // Unless explicitly opted in, only dispatch Node 0 tourists when the town is actually under
    // a sustained external net deficit (`rebalanceActive === true`).
    if (!config.autoEmitTourists && !waves.rebalanceActive) continue;
    const valve = computePopulationValve({
      state: working,
      manifest: input.manifest,
      config,
      waves,
    });
    const event = planOutsideNodeTouristEvent({
      state: working,
      manifest: input.manifest,
      requestId: input.requestId,
      at,
      nextSequence: working.worldSequence + 1,
      valve,
    });
    if (event === undefined) continue;
    events.push(event);
    working = applyOpenSocietyEffects(working, { worldEvents: [event] });
  }

  return events.length === 0 ? undefined : { worldEvents: events };
}
