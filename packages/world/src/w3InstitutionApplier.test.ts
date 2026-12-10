import { describe, expect, test } from 'vitest';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from './events';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import { applyW3InstitutionEvent } from './w3InstitutionApplier';
import { custodyBalancesOf, readW3InstitutionState } from './w3InstitutionSidecar';
import { createW3InstitutionPorts } from './w3InstitutionPortBindings';
import { custodyOpenFacts, custodyReleaseFact, eventBuilder, transfer } from './handlers/custody';

const command = (id: string, nextSequence: number, at = 0) => ({
  id,
  simulationId: 'w3b1',
  issuedAt: at,
  actorId: 'a',
  nextSequence,
});

function world(): WorldProjection {
  return createWorldProjection({
    moneySupply: 300,
    agents: ['a', 'b'].map((id) => ({
      agentId: asAgentId(id),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 150,
      residentialTier: 1,
      job: null,
      inventory: {},
    })),
  });
}

const held = (projection: WorldProjection) =>
  Object.values(projection.agents).reduce((sum, agent) => sum + agent.balance, 0) +
  Object.values(custodyBalancesOf(projection)).reduce((sum, balance) => sum + balance, 0) +
  (projection.treasury ?? 0);

describe('W3 institution applier', () => {
  test('custody is a domestic account: money held equals the supply at every fact', () => {
    let projection = world();
    const builder = eventBuilder(command('c1', 1));
    const opened = custodyOpenFacts(projection, builder, {
      command: command('c1', 1),
      subjectKind: 'case',
      subjectId: 'k',
      releaserIds: ['b'],
      deposits: [{ payerId: 'a', amount: 100 }],
    });
    expect(opened.accepted).toBe(true);
    for (const event of builder.events) {
      projection = applyWorldEvent(projection, event);
      expect(held(projection)).toBe(projection.moneySupply);
    }
    expect(custodyBalancesOf(projection)).toEqual({ 'custody:case:k': 100 });
    expect(createW3InstitutionPorts(projection, {}).custody.inMoneySupply('custody:case:k')).toBe(
      true,
    );
    const release = eventBuilder(command('c2', 3));
    expect(
      custodyReleaseFact(projection, release, {
        command: command('c2', 3),
        custodyId: 'custody:case:k',
        by: 'a',
        allocation: [{ partyId: 'b', amount: 60 }],
      }),
    ).toEqual({ accepted: false, reason: 'custody:not-a-releaser' });
    custodyReleaseFact(projection, release, {
      command: command('c2', 3),
      custodyId: 'custody:case:k',
      by: 'b',
      allocation: [{ partyId: 'b', amount: 60 }],
    });
    projection = applyWorldEvent(projection, release.events[0]!);
    expect(projection.agents['b']?.balance).toBe(210);
    expect(held(projection)).toBe(projection.moneySupply);
  });

  test('only an external side changes the supply; unrelated events are not this family', () => {
    const projection = world();
    const outside = transfer(projection, 't', 'outside-subscription', 'outside:port', [
      { partyId: 'treasury', amount: 40 },
    ])!;
    const event = createEventEnvelope({
      id: 'e',
      simulationId: 'w3b1',
      type: 'PublicSpendingRecorded',
      occurredAt: 0,
      sequence: 1,
      payload: {
        spendingId: 's',
        service: 'x',
        payeeId: 'treasury',
        actorId: 'a',
        amount: 40,
        transaction: outside,
        at: 0,
      },
    }) as unknown as WorldEvent;
    const next = applyW3InstitutionEvent(projection, event)!;
    expect(next.moneySupply).toBe(340);
    expect(next.treasury).toBe(40);
    expect(
      applyW3InstitutionEvent(projection, { type: 'AgentRegistered' } as unknown as WorldEvent),
    ).toBeUndefined();
    expect(readW3InstitutionState(projection)).toBeUndefined();
  });

  test('a reorganization close without a voted plan is refused on replay', () => {
    const projection = applyW3InstitutionEvent(world(), {
      type: 'InsolvencyFiled',
      payload: {
        caseId: 'k',
        debtorId: 'firm',
        debtorKind: 'enterprise',
        applicantId: 'a',
        factRefs: ['x'],
        at: 0,
        caseState: {
          record: {
            caseId: 'k',
            debtorId: 'firm',
            debtorKind: 'enterprise',
            status: 'filed',
            filedAt: 0,
          },
          applicantId: 'a',
          factRefs: ['x'],
          suspendedGrantIds: [],
          claims: {},
          ballots: {},
          auctionIds: [],
        },
      },
    } as unknown as WorldEvent)!;
    expect(() =>
      applyW3InstitutionEvent(projection, {
        type: 'InsolvencyClosed',
        payload: { caseId: 'k', outcome: 'reorganized', at: 1, restoredGrantIds: [] },
      } as unknown as WorldEvent),
    ).toThrow('restoration-requires-plan-fact');
  });
});
