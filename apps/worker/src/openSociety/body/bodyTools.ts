import { ToolRefusal } from '../arguments';
import type { ToolExecution } from '../informationTools';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';

/**
 * Stage 1 body command adapter. Track 1 implements the `body.*` commands here; Wave 0 only wires
 * the dispatch point, so a body command can never be silently accepted before its boundary is
 * declared.
 */
export function executeBodyTool(
  state: OpenSocietyState,
  _manifest: OpenSocietyManifest,
  _actorId: string,
  name: string,
  _args: Readonly<Record<string, unknown>>,
  _requestId: string,
): ToolExecution {
  void _args;
  void _requestId;
  if (state.body === undefined) throw new ToolRefusal('body-not-enabled');
  throw new ToolRefusal(`unknown-body-command:${name}`);
}
