import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';

/**
 * The runtime services a body executor needs. It is the same ordinary `invoke` a resident uses,
 * marked `{ body: true }` (an own call without a live opportunity); body commits use the same
 * system-commit path as action-plan progress. Track 1 implements `runDueBody`; Wave 0 is a no-op.
 */
export type BodyExecutionPorts = {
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

/** Carry out due body intents for every idle resident, in ID order. No policy: nothing to do. */
export function runDueBody(ports: BodyExecutionPorts): void {
  if (ports.state.body === undefined) return;
}

/**
 * resident-body-v1: with an active intent, the end of an activity wakes nobody by itself (the
 * chain continues or stops on its own). Without a body policy this is always false.
 */
export function suppressActivityCompletedWake(_state: OpenSocietyState, _actorId: string): boolean {
  void _state;
  void _actorId;
  return false;
}
