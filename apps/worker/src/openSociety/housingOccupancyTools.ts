import { leaveResidentHousing } from '@aivilization/world';
import type { OpenSocietyState, OpenSocietyManifest } from './types';
import type { ToolExecution } from './informationTools';
import { numberArg, stringArg, ToolRefusal } from './arguments';
import { digest } from './journal';
import { worldExperiences } from './worldTools';
export function executeHousingOccupancyTool(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
): ToolExecution {
  const state = s.world.housingOccupancy;
  if (!state) throw new ToolRefusal('housing-occupancy-not-enabled');
  if (name !== 'housing.leave') throw new ToolRefusal('unknown-housing-occupancy-command');
  const d = leaveResidentHousing({
    projection: s.world,
    actorId,
    expectedResidenceId: stringArg(args, 'expectedResidenceId'),
    expectedRevision: numberArg(args, 'expectedRevision'),
    simulationId: m.simulationId,
    requestId: `occupancy-${digest([actorId, requestId]).slice(0, 32)}`,
    nextSequence: s.worldSequence + 1,
  });
  if (!d.accepted) throw new ToolRefusal(d.reason);
  return {
    data: { changes: d.events.map((e) => e.payload) },
    effects: { worldEvents: d.events, experiences: worldExperiences(s, d.events, actorId) },
  };
}
