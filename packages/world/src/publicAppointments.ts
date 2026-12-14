/**
 * appointed-governance-v1 (gen2): the county, the town's superior, fills a vacant public office.
 * The appointee is chosen by the definition's rule on the world as it is (`chooseAppointee`); the
 * event only records who took the seat, and the applier re-checks that the seat is vacant and the
 * resident alive and not already serving. The town's residents do not vote on it.
 */
import { appointPublicOffice } from '@aivilization/governance';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

export type PublicOfficeAppointedPayload = {
  readonly officeId: string;
  readonly residentId: string;
  readonly at: number;
  /** A transfer: the county moves the sitting holder out. */
  readonly replace?: true;
  /** What the county did: filled a vacancy, renewed the holder, or replaced them. */
  readonly change?: 'filled' | 'renewed' | 'replaced';
  readonly previousId?: string;
  /** The notice the town reads (告示), e.g. 「王春霞连任镇长」. */
  readonly note?: string;
};

export type AppointmentRule = {
  readonly officeId: string;
  /** Occupations the superior draws from first, in this order of preference. */
  readonly occupations: readonly string[];
};

/**
 * The vacant seats and who fills each: the first living adult (lowest ID) of the preferred
 * occupations not already serving a seat, then any living adult. Pure on the projection.
 */
export function chooseAppointees(
  w: WorldProjection,
  rules: readonly AppointmentRule[],
): readonly { readonly officeId: string; readonly residentId: string }[] {
  const offices = w.publicGovernance?.authority.offices;
  if (!offices) return [];
  const serving = new Set(
    Object.values(offices.seats)
      .map((s) => s.holder?.residentId ?? s.elect?.residentId)
      .filter((id): id is string => id !== undefined),
  );
  const living = Object.keys(w.agents)
    .filter((id) => {
      const stage = w.agents[id]?.lifeStage;
      return stage !== 'child' && stage !== 'teen';
    })
    .sort((a, b) => a.localeCompare(b, 'en'));
  const out: { officeId: string; residentId: string }[] = [];
  for (const rule of rules) {
    const seat = offices.seats[rule.officeId];
    if (!seat || seat.holder !== undefined || seat.elect !== undefined) continue;
    const pool = [
      ...rule.occupations.flatMap((occupation) =>
        living.filter((id) => w.agents[id]?.job === occupation),
      ),
      ...living,
    ];
    const pick = pool.find((id) => !serving.has(id));
    if (pick === undefined) continue;
    serving.add(pick);
    out.push({ officeId: rule.officeId, residentId: pick });
  }
  return out;
}

export function publicOfficeAppointedEvent(input: {
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly officeId: string;
  readonly residentId: string;
  readonly replace?: boolean;
  readonly change?: 'filled' | 'renewed' | 'replaced';
  readonly previousId?: string;
  readonly note?: string;
}): WorldEvent {
  return createEventEnvelope({
    id: input.requestId,
    simulationId: input.simulationId,
    sequence: input.nextSequence,
    occurredAt: input.projection.clock.now,
    type: 'PublicOfficeAppointed' as const,
    payload: {
      officeId: input.officeId,
      residentId: input.residentId,
      at: input.projection.clock.now,
      ...(input.replace === true ? { replace: true as const } : {}),
      ...(input.change === undefined ? {} : { change: input.change }),
      ...(input.previousId === undefined ? {} : { previousId: input.previousId }),
      ...(input.note === undefined ? {} : { note: input.note }),
    } satisfies PublicOfficeAppointedPayload,
  });
}

export function applyPublicOfficeAppointedProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'PublicOfficeAppointed') return undefined;
  const gov = w.publicGovernance;
  const offices = gov?.authority.offices;
  const p = e.payload;
  if (!gov || !offices || p.at !== w.clock.now || !Object.hasOwn(w.agents, p.residentId))
    throw Error('invalid-public-appointment');
  return {
    ...w,
    publicGovernance: {
      ...gov,
      authority: {
        ...gov.authority,
        offices: appointPublicOffice(offices, {
          officeId: p.officeId,
          residentId: p.residentId,
          at: p.at,
          ...(p.replace === true ? { replace: true } : {}),
        }),
      },
    },
  };
}
