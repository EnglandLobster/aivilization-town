/**
 * Whoever runs a firm and hands one of its people what it owes them for work has paid that debt:
 * the money goes by the firm's books, into it and out as the wage, and is not owed a second time.
 */
import { unpaidEarnedCents } from '@aivilization/enterprise';
import type { CoreCommandType } from '@aivilization/sim-core';
import type { WorldCommandPolicies } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { mergeStepEffects } from '../agreements/settlement';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand } from '../worldTools';
import { wagesOwedCents } from './firmDues';

/** The commit that does it (`paidByTheTown.ts` tells the worker of it). */
export const WAGES_PAID = 'business.wages-paid';

/** The firm this person runs that owes the other the most for work; undefined: none does. */
export function firmOwingWages(
  state: OpenSocietyState,
  ownerId: string,
  workerId: string,
):
  | { readonly enterpriseId: string; readonly name: string; readonly owedCents: number }
  | undefined {
  return Object.values(state.world.enterprises)
    .filter(({ status, ownerAgentId }) => status === 'active' && String(ownerAgentId) === ownerId)
    .map(({ enterpriseId, name }) => ({
      enterpriseId,
      name,
      owedCents: wagesOwedCents(state, enterpriseId, workerId),
    }))
    .filter(({ owedCents }) => owedCents > 0)
    .sort((a, b) => b.owedCents - a.owedCents)[0];
}

/** `cents` of the owner's own money, no more than is owed, to the worker as their wages. */
export function wagesPaidByOwner(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
  readonly ownerId: string;
  readonly workerId: string;
  readonly enterpriseId: string;
  readonly cents: number;
}): OpenSocietyEffects {
  const { manifest, policies, requestId, enterpriseId, workerId } = input;
  let { state } = input;
  let effects: OpenSocietyEffects = {};
  const run = (actorId: string, commandType: CoreCommandType, payload: unknown, step: string) => {
    const worldEvents = dispatchOpenWorldCommand({
      state,
      manifest,
      policies,
      actorId,
      requestId: `${requestId}:${step}`,
      commandType,
      payload,
    });
    const refused = worldEvents.find((event) => event.type === 'ActionRejected');
    if (refused !== undefined)
      throw new ToolRefusal(refused.payload.refusal ?? refused.payload.reason);
    effects = mergeStepEffects(effects, { worldEvents });
    state = applyOpenSocietyEffects(state, { worldEvents });
  };
  run(input.ownerId, 'AgentFundEnterprise', { enterpriseId, amount: input.cents }, 'fund');
  const claims = Object.values(state.world.enterprises[enterpriseId]?.earnedPayroll?.claims ?? {})
    .filter((claim) => claim.actorId === workerId && unpaidEarnedCents(claim) > 0)
    .sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1));
  for (const { id, revision } of claims) {
    if (!((state.world.enterprises[enterpriseId]?.balance ?? 0) > 0)) break;
    run(workerId, 'AgentClaimWage', { id, expectedRevision: revision }, `wage:${id}`);
  }
  return effects;
}
