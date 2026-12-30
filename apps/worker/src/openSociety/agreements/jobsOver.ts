/**
 * A job that is over is over at once in everything it was made of: the contract with its paydays,
 * the hours agreed on, and the habit of going there. However it ends (its time, a layoff, notice, a
 * firm that closes, somebody who retires or is gone), the event that takes them off the staff
 * brings the rest with it here, in the same commit: every journal write passes by
 * (`OpenSocietyRuntime.commitToJournal`). The place on the posting goes in the enterprise's own rule.
 * Both sides are told in `toldResults.ts`.
 */
import {
  agreementEnded,
  jobEnded,
  type AgreementEnding,
  type AgreementEvent,
} from '@aivilization/agreements';
import type { WorldEvent } from '@aivilization/world';
import { wagesOwedCents } from '../enterprise/firmDues';
import { executeRoutineTool } from '../routines/routineTools';
import { applyOpenSocietyEffects } from '../state';
import { townDefinitionOf } from '../townDefinition';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentRuntimeState,
} from '../types';
import { agreementRulesOf } from './agreementPolicy';

export type JobOver = {
  readonly enterpriseId: string;
  readonly workerId: string;
  readonly why: AgreementEnding['why'];
  /** What whoever ended it said. */
  readonly words?: string;
};

/** Every employment these events end; `before`: the town they happened in. */
export function jobsOverIn(
  before: OpenSocietyState,
  events: readonly WorldEvent[],
): readonly JobOver[] {
  return events.flatMap((event): readonly JobOver[] => {
    switch (event.type) {
      case 'EnterpriseEmployeeLeft':
      case 'EnterpriseEmployeeLaidOff': {
        const { enterpriseId, agentId, words } = event.payload;
        const why =
          event.type === 'EnterpriseEmployeeLaidOff'
            ? 'laid-off'
            : (event.payload.why ?? 'resigned');
        return [
          { enterpriseId, workerId: agentId, why, ...(words === undefined ? {} : { words }) },
        ];
      }
      case 'EnterpriseClosed': {
        const { enterpriseId, employeeAgentIds } = event.payload;
        return employeeAgentIds.map((workerId) => ({ enterpriseId, workerId, why: 'firm-closed' }));
      }
      case 'ResidentEstateSettled':
        return event.payload.closedEnterprises.flatMap((enterpriseId) =>
          (before.world.enterprises[enterpriseId]?.employeeAgentIds ?? []).map((workerId) => ({
            enterpriseId,
            workerId,
            why: 'firm-closed' as const,
          })),
        );
      default:
        return [];
    }
  });
}

/** `effects` with all else that ends with the jobs they end. */
export function withJobsOver(
  before: OpenSocietyState,
  manifest: OpenSocietyManifest,
  requestId: string,
  effects: OpenSocietyEffects,
): OpenSocietyEffects {
  const over = jobsOverIn(before, effects.worldEvents ?? []);
  const leftPosts = (effects.worldEvents ?? []).flatMap((event) =>
    event.type === 'PublicJobLeft' ? [event.payload] : [],
  );
  // Whoever ran a firm that is closed goes to work there no more either.
  const closed = (effects.worldEvents ?? []).flatMap((event) =>
    event.type === 'EnterpriseClosed' ? [event.payload] : [],
  );
  if (over.length === 0 && leftPosts.length === 0 && closed.length === 0) return effects;
  let running = applyOpenSocietyEffects(before, effects);
  const at = running.world.clock.now;
  const agreementEvents: AgreementEvent[] = [];
  const residents = new Map<string, ResidentRuntimeState>();
  const dropHabits = (
    workerId: string,
    ends: (spec: { readonly enterpriseId?: string; readonly placeId: string }) => boolean,
    job?: string,
  ) => {
    for (const { id, revision, spec, status } of running.residents[workerId]?.routines ?? []) {
      if (spec.kind !== 'commute-work' || status === 'cancelled' || !ends(spec)) continue;
      if (job !== undefined && spec.occupationName !== job) continue;
      const cancelled = executeRoutineTool(
        running,
        manifest,
        workerId,
        'routines.cancel',
        { id, expectedRevision: revision },
        `${requestId}:job-over:${id}`,
      ).effects;
      running = applyOpenSocietyEffects(running, cancelled);
      residents.set(workerId, running.residents[workerId]!);
    }
  };
  const placeOf = (enterpriseId: string) =>
    running.world.enterprises[enterpriseId]?.placeId ??
    before.world.enterprises[enterpriseId]?.placeId;
  const worksAt =
    (enterpriseId: string) =>
    (spec: { readonly enterpriseId?: string; readonly placeId: string }): boolean =>
      spec.enterpriseId === undefined
        ? spec.placeId === placeOf(enterpriseId)
        : spec.enterpriseId === enterpriseId;
  for (const { enterpriseId, workerId, why } of over) {
    const firm = running.world.enterprises[enterpriseId];
    // Taken on again in the same breath: nothing ended.
    if (firm?.employeeAgentIds.some((id) => String(id) === workerId) === true) continue;
    const { agreements } = running;
    const placeId = placeOf(enterpriseId);
    if (agreements !== undefined) {
      const ended = { at, why };
      const { graceMs } = agreementRulesOf(townDefinitionOf(manifest), {});
      const owesWages = wagesOwedCents(running, enterpriseId, workerId) > 0;
      const events = Object.values(agreements.agreements).flatMap((one) => {
        if (one.status !== 'accepted') return [];
        if (
          one.legs.some(
            (leg) =>
              leg.kind === 'employ' && leg.enterpriseId === enterpriseId && leg.to === workerId,
          )
        )
          return jobEnded(agreements, { agreementId: one.id, ended, owesWages, graceMs });
        // Hours agreed on by themselves, for somebody who was on the staff already.
        const isShift = one.legs.every(
          (leg) =>
            leg.kind === 'habit' &&
            leg.from === workerId &&
            leg.spec.kind === 'commute-work' &&
            leg.spec.placeId === placeId,
        );
        return isShift && one.legs.length > 0 ? [agreementEnded(one, ended)] : [];
      });
      agreementEvents.push(...events);
      running = applyOpenSocietyEffects(running, { agreementEvents: events });
    }
    dropHabits(workerId, worksAt(enterpriseId));
  }
  for (const { enterpriseId, ownerAgentId } of closed)
    dropHabits(String(ownerAgentId), worksAt(enterpriseId));
  for (const { agentId, occupationName } of leftPosts)
    dropHabits(agentId, (spec) => spec.enterpriseId === undefined, occupationName);
  return {
    ...effects,
    ...(agreementEvents.length === 0
      ? {}
      : { agreementEvents: [...(effects.agreementEvents ?? []), ...agreementEvents] }),
    ...(residents.size === 0
      ? {}
      : { residents: [...(effects.residents ?? []), ...residents.values()] }),
  };
}
