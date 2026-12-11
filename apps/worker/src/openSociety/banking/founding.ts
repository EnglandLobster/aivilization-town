/**
 * W4 block Ⅰ's founding slice (RFC W4 §6 S8).
 *
 * `foundW4WorldSlices` calls this once at founding. A town whose definition enables no banking key
 * gets the same world object back, so no earlier town's opening state moves. With
 * `local-commercial-bank-v1` on, each opening bank of the definition is chartered at the opening:
 * its enterprise is registered (owned by its first officer), its paid-in capital is the opening
 * endowment of its vault `bank:<bankId>` (inside the money supply from the first instant), and its
 * officers hold the kernel grants `bank.lend`, `bank.rates`, `bank.liquidity`. With
 * `insolvency-procedure-v2` on, the slice records the v2 switch the W3 handlers read. Officers must
 * be residents of the opening population: an unknown officer is a definition error, never skipped.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  bankOfficerGrantId,
  BANK_OFFICER_GRANT_SCOPES,
  w4BankingStateOf,
  writeW4BankingState,
  type TownDefinition,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import type { W4FeatureKey } from '../featureRegistry';

function envelope(type: string, payload: unknown, sequence: number): WorldEvent {
  return createEventEnvelope({
    id: `w4-banking-founding:${sequence}`,
    simulationId: 'manifest-seed',
    commandId: 'w4-banking-founding',
    type,
    occurredAt: 0,
    sequence,
    payload,
  }) as unknown as WorldEvent;
}

export function foundW4BankingWorldSlice(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly W4FeatureKey[],
): WorldProjection {
  const banking = definition.w4?.banking;
  if (banking === undefined) return world;
  let next = world;
  if (enabled.includes('insolvency-procedure-v2') && banking.insolvencyV2 !== undefined)
    next = writeW4BankingState(next, { ...w4BankingStateOf(next), insolvencyV2: true });
  if (!enabled.includes('local-commercial-bank-v1')) return next;
  let sequence = 1;
  for (const opening of banking.bank?.openingBanks ?? []) {
    const ownerId = opening.officerIds[0];
    if (ownerId === undefined) throw new Error(`bank-founding:no-officer:${opening.bankId}`);
    for (const officerId of opening.officerIds)
      if (next.agents[officerId] === undefined)
        throw new Error(`bank-founding:unknown-officer:${opening.bankId}:${officerId}`);
    if (next.enterprises[opening.bankId] === undefined)
      next = {
        ...next,
        enterprises: {
          ...next.enterprises,
          [opening.bankId]: {
            enterpriseId: opening.bankId,
            name: opening.name,
            ownerAgentId: ownerId as never,
            occupationName: 'banking',
            balance: 0,
            inventory: {},
            maxEmployees: Math.max(1, opening.officerIds.length),
            employeeAgentIds: [],
            status: 'active',
            foundedAt: 0,
            cumulativeSales: 0,
            cumulativePurchases: 0,
            cumulativeWages: 0,
            ownershipShares: { [ownerId]: 1 },
          },
        },
      };
    next = applyWorldEvent(
      next,
      envelope(
        'BankChartered',
        {
          bankId: opening.bankId,
          name: opening.name,
          enterpriseId: opening.bankId,
          headOfficePlaceId: opening.headOfficePlaceId,
          paidInCapitalCents: opening.paidInCapitalCents,
          officerIds: [...opening.officerIds],
          at: 0,
        },
        sequence++,
      ),
    );
    for (const officerId of opening.officerIds) {
      const grantId = bankOfficerGrantId(opening.bankId, officerId);
      next = applyWorldEvent(
        next,
        envelope(
          'CharterGrantIssued',
          {
            grantId,
            revision: 1,
            at: 0,
            grant: {
              grantId,
              roleId: 'bank-officer',
              actorId: officerId,
              subjectId: opening.bankId,
              operationIds: [...BANK_OFFICER_GRANT_SCOPES],
              source: 'charter-grant',
              status: 'active',
              grantedAt: 0,
              revision: 1,
            },
          },
          sequence++,
        ),
      );
    }
  }
  return next;
}
