/**
 * gen2 (a town with place menus): what a resident means by "say to X" and "give X money" decided
 * on the town's own state, before the request is fingerprinted or journalled (as `affordances.do`
 * is). The generation-2 adapter used to read the place (`nearby.look`) and the agreements
 * (`agreements.list`) itself before each say and give; those reads were charged to the resident's
 * call budget, so a reply wake of three calls ended after one say (live run 2: all 22
 * budget-exhausted wakes). Here the decision costs the resident nothing.
 *
 * - `messages.send` to someone standing here is said to their face (`nearby.speak`): a private
 *   message needs a contact; words to a person beside you do not.
 * - `payments.transfer` to someone the payer owes exactly that amount, on one open money
 *   obligation, pays that obligation (`obligations.settle`): giving a creditor the sum you owe is
 *   paying the debt. Any other amount is a gift, as before. A payment matching an obligation the
 *   clock auto-settled at this very instant is recognized as already paid below (no second debit).
 */
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import type { OpenSocietyState } from '../types';
import { readCents } from '../units/humanUnits';

const hereTogether = (state: OpenSocietyState, actorId: string, otherId: string): boolean => {
  const me = state.world.agents[actorId]?.locationId;
  const them = state.world.agents[otherId]?.locationId;
  return (
    me !== undefined &&
    me !== null &&
    me === them &&
    state.residents[otherId]?.deceased === undefined &&
    state.world.transitByAgent?.[otherId] === undefined
  );
};

export function routeGen2Request(
  state: OpenSocietyState,
  actorId: string,
  request: OpenToolRequest,
): OpenToolRequest {
  if (state.affordanceMenu === undefined) return request;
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
  if (
    request.name === 'payments.transfer' &&
    state.agreements !== undefined &&
    typeof args.targetId === 'string'
  ) {
    const cents = readCents(args.amount);
    if (cents === undefined) return request;
    const owed = state.agreements.openObligations
      .map((id) => state.agreements!.obligations[id]!)
      .filter(
        (o) =>
          o.debtorId === actorId &&
          o.creditorId === args.targetId &&
          o.content.kind === 'money' &&
          o.content.amountCents === cents,
      );
    if (owed.length === 1)
      return { ...request, name: 'obligations.settle', arguments: { ref: owed[0]!.id } };
  }
  return request;
}
