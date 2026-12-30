/**
 * gen2 (a town with place menus): what a resident means by "say to X" decided on the town's own
 * state, before the request is fingerprinted or journalled (as routed requests is). The generation-2 adapter used to read the place (`nearby.look`) and the agreements
 * (`agreements.list`) itself before each say and give; those reads were charged to the resident's
 * call budget, so a reply wake of three calls ended after one say (live run 2: all 22
 * budget-exhausted wakes). Here the decision costs the resident nothing.
 *
 * - `messages.send` to someone standing here is said to their face (`nearby.speak`): a private
 *   message needs a contact; words to a person beside you do not.
 */
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type { OpenSocietyState } from '../types';

const hereTogether = (state: OpenSocietyState, actorId: string, otherId: string): boolean => {
  const me = state.world.agents[actorId]?.locationId;
  const them = state.world.agents[otherId]?.locationId;
  return (
    me !== undefined &&
    me !== null &&
    me === them &&
    state.residents[otherId]?.gone === undefined &&
    state.world.transitByAgent?.[actorId] === undefined &&
    state.world.transitByAgent?.[otherId] === undefined
  );
};

export function routeGen2Request(
  state: OpenSocietyState,
  actorId: string,
  request: OpenToolRequest,
): OpenToolRequest {
  const args = request.arguments;
  if (
    request.name === 'messages.send' &&
    state.nearby !== undefined &&
    typeof args.recipientId === 'string' &&
    typeof args.content === 'string' &&
    hereTogether(state, actorId, args.recipientId)
  )
    return {
      ...request,
      name: 'nearby.speak',
      arguments: { content: args.content, recipientIds: [args.recipientId] },
    };
  return request;
}
