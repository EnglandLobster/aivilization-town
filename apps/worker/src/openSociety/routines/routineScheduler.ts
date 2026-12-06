import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

/**
 * The runtime services a routine scheduler needs. Firing a due routine compiles an ordinary body
 * intent through the body contract and commits it under `system`; the intent then runs on the one
 * body executor. Track 3 implements `fireDueRoutines`; Wave 0 is a no-op.
 */
export type RoutineSchedulingPorts = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly invoke: (
    actorId: string,
    request: OpenToolRequest,
    options?: { readonly body?: true },
  ) => OpenToolResult;
  readonly commit: (
    actorId: string,
    requestId: string,
    capability: string,
    effects: OpenSocietyEffects,
    data: unknown,
  ) => unknown;
};

/** Fire every due, active routine occurrence. No policy: nothing to do. */
export function fireDueRoutines(ports: RoutineSchedulingPorts): void {
  if (ports.state.routines === undefined) return;
}
