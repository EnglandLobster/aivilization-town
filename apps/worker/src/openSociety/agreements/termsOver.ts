/**
 * An agreement whose time has run out is over, and what it let somebody do ends with it: a hand is
 * no longer on the firm's staff, a tenant and the family who lived there through them no longer
 * live there. Signed again, before the day or after it, it goes on. Both sides read of the day
 * beforehand (`agreementViews.ts`) and of what came of it (`toldResults.ts`).
 */
import type { Agreement, AgreementEvent } from '@aivilization/agreements';
import {
  homeTitlesOf,
  isResidentPresent,
  leaveResidentHousing,
  resolveAgentResidenceLocationId,
  serviceStateOf,
  type WorldCommandPolicies,
  type WorldEvent,
} from '@aivilization/world';
import { familyGroups } from '../housing/homeBeds';
import { residencePermitPort } from '../housing/residencePermit';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import { dispatchOpenWorldCommand } from '../worldTools';
import { mergeStepEffects } from './settlement';

type Input = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly requestId: string;
};

/** Until when an agreement runs, if it is one for a time: a job, or the use of a place. */
export function termOf(
  { world }: OpenSocietyState,
  agreement: Agreement,
):
  | {
      readonly kind: 'job';
      readonly until: number;
      readonly enterpriseId: string;
      readonly workerId: string;
      readonly ownerId: string;
    }
  | {
      readonly kind: 'lease';
      readonly from: number;
      readonly until: number;
      readonly tenantId: string;
      readonly placeId: string | undefined;
      readonly beds: number | undefined;
    }
  | undefined {
  const job = agreement.legs.find((leg) => leg.kind === 'employ');
  if (job?.kind === 'employ')
    return {
      kind: 'job',
      until: job.until,
      enterpriseId: job.enterpriseId,
      workerId: job.to,
      ownerId: job.from,
    };
  const right = Object.values(serviceStateOf(world).useRights).find(
    ({ agreementId }) => agreementId === agreement.id,
  );
  return right === undefined
    ? undefined
    : {
        kind: 'lease',
        from: right.from,
        until: right.to,
        tenantId: right.customerId,
        placeId: right.locationId,
        beds: right.capacityUnits,
      };
}

/** Everything that has run out by now; undefined: nothing has. */
export function termsOverNow(input: Input): OpenSocietyEffects | undefined {
  const { state, manifest, policies, requestId } = input;
  const { agreements } = state;
  if (agreements === undefined) return undefined;
  const now = state.world.clock.now;
  let running = state;
  let effects: OpenSocietyEffects = {};
  const add = (step: OpenSocietyEffects) => {
    effects = mergeStepEffects(effects, step);
    running = applyOpenSocietyEffects(running, step);
  };
  for (const agreement of Object.values(agreements.agreements)) {
    if (agreement.status !== 'accepted') continue;
    const term = termOf(state, agreement);
    if (term === undefined || term.until > now) continue;
    if (term.kind === 'job') {
      const firm = running.world.enterprises[term.enterpriseId];
      if (firm?.employeeAgentIds.some((id) => String(id) === term.workerId) === true) {
        const left = dispatchOpenWorldCommand({
          state: running,
          manifest,
          policies,
          actorId: term.workerId,
          requestId: `${requestId}:${agreement.id}:left`,
          commandType: 'AgentLeaveEnterprise',
          payload: { enterpriseId: term.enterpriseId },
        });
        // In the middle of a shift: it is over with the shift.
        if (left.some((event) => event.type === 'ActionRejected')) continue;
        add({ worldEvents: left });
      }
    } else if (term.placeId !== undefined)
      add({ worldEvents: movedOut({ ...input, state: running }, term.tenantId, term.placeId) });
    const over: AgreementEvent = {
      type: 'AgreementChanged',
      change: 'ended',
      agreement: { ...agreement, status: 'ended' },
      by: 'term',
    };
    add({ agreementEvents: [over] });
  }
  return Object.keys(effects).length === 0 ? undefined : effects;
}

/** Whoever lived somewhere by a lease that is over, the tenant and their family, and by nothing else. */
function movedOut(input: Input, tenantId: string, placeId: string): readonly WorldEvent[] {
  const { state, manifest, policies, requestId } = input;
  const { world } = state;
  const terms = policies.residentialAssignment?.permit;
  const permit = residencePermitPort(state, policies);
  if (terms === undefined || permit === undefined) return [];
  const livesThere = (id: string) => {
    const agent = world.agents[id];
    return agent !== undefined && resolveAgentResidenceLocationId(world, agent) === placeId;
  };
  const families = familyGroups(state);
  const household = new Set([tenantId]);
  for (const { memberIds } of families)
    if (memberIds.includes(tenantId)) for (const id of memberIds) household.add(id);
  /** By a title or a lease of their own. */
  const ownRight = (id: string) =>
    homeTitlesOf(world, terms, id).some(({ locationId }) => locationId === placeId) ||
    permit(id, placeId)?.basis === 'tenancy';
  // Whoever lives with somebody of their family who may stay, stays.
  const stays = new Set(Object.keys(world.agents).filter((id) => livesThere(id) && ownRight(id)));
  for (let before = -1; before !== stays.size; ) {
    before = stays.size;
    for (const { memberIds } of families)
      if (memberIds.some((id) => stays.has(id)))
        for (const id of memberIds) if (livesThere(id)) stays.add(id);
  }
  return [...household]
    .filter((id) => livesThere(id) && !stays.has(id) && isResidentPresent(world, id))
    .sort()
    .flatMap((actorId, index) => {
      const left = leaveResidentHousing({
        projection: world,
        simulationId: manifest.simulationId,
        requestId: `${requestId}:out:${actorId}`,
        nextSequence: state.worldSequence + 1 + index,
        actorId,
        expectedResidenceId: placeId,
        expectedRevision: world.housingOccupancy?.revisions[actorId] ?? 0,
      });
      return left.accepted ? left.events : [];
    });
}
