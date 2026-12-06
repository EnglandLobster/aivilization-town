import { ToolRefusal } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

/**
 * Stage 1 routine command adapter. Track 3 implements the `routines.*` commands here; Wave 0 only
 * wires the dispatch point, so a routine command can never be silently accepted before its
 * boundary is declared.
 */
export function executeRoutineTool(
  state: OpenSocietyState,
  _manifest: OpenSocietyManifest,
  _actorId: string,
  name: string,
  _args: Readonly<Record<string, unknown>>,
  _requestId: string,
): ToolExecution {
  void _args;
  void _requestId;
  if (state.routines === undefined) throw new ToolRefusal('routines-not-enabled');
  throw new ToolRefusal(`unknown-routine-command:${name}`);
}
