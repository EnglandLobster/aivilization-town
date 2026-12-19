import { describe, expect, test } from 'vitest';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { applyOpenSocietyEffects, initialOpenSocietyState } from '../state';
import { executeHouseholdTool } from './householdTools';
import { ledgerMoneyEntriesByPurpose, ledgerMoneyViewsFor } from '../ledger/ledger';

function manifest() {
  const base = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'household-care-test',
    ...townV2LifeFeatures(1),
  });
  const baseDef = base.townDefinition!;
  return {
    ...base,
    townDefinition: {
      ...baseDef,
      gen2: {
        ...baseDef.gen2!,
        renqing: {
          version: 'renqing-customs-v1' as const,
          maxInvitees: 40,
          defaultCeremonyLeadMs: 3 * 86_400_000,
        },
      },
    },
    enabledG2Features: [...(base.enabledG2Features ?? []), 'renqing-customs-v1' as const],
  };
}

function capablePair(state: ReturnType<typeof initialOpenSocietyState>) {
  return Object.values(state.households!.partnerships).find(
    (p) =>
      p.status === 'active' &&
      p.memberIds.length === 2 &&
      p.memberIds.every((id) => {
        const stage = state.world.agents[id]?.lifeStage;
        return (
          state.world.agents[id] !== undefined &&
          state.residents[id] !== undefined &&
          stage !== 'child' &&
          stage !== 'teen' &&
          state.lifeCourse?.residents[id]?.brain !== 'none'
        );
      }),
  );
}

describe('household.care uses the generic payment transfer', () => {
  test('a voluntary family advance is an ordinary payments.transfer with a family receipt', () => {
    const m = manifest();
    const initial = initialOpenSocietyState(m);
    const pair = capablePair(initial);
    expect(pair).toBeDefined();
    const actor = pair!.memberIds[0];
    const patient = pair!.memberIds[1];
    const actorAgent = initial.world.agents[actor]!;
    const patientAgent = initial.world.agents[patient]!;
    const beforeActor = actorAgent.balance;
    const beforePatient = patientAgent.balance;
    const state = {
      ...initial,
      world: {
        ...initial.world,
        agents: {
          ...initial.world.agents,
          [actor]: { ...actorAgent, balance: Math.max(actorAgent.balance, 10_000) },
        },
      },
    };
    const paid = executeHouseholdTool(
      state,
      m,
      actor,
      'household.care',
      { patientId: patient, amount: 2_000 },
      'care-test',
    );
    const worldEvents = paid.effects.worldEvents ?? [];
    const householdEvents = paid.effects.householdEvents ?? [];
    expect(worldEvents.some((event) => event.type === 'HouseholdCareTransferred')).toBe(false);
    const commerce = worldEvents.find((event) => event.type === 'ResidentCommerceCommitted');
    expect(commerce).toBeDefined();
    if (commerce?.type !== 'ResidentCommerceCommitted') return;
    expect(commerce.payload.events).toEqual([
      expect.objectContaining({
        type: 'PaymentReceiptRecorded',
        receipt: expect.objectContaining({
          id: 'care-test:care:receipt',
          fromId: actor,
          toId: patient,
          amount: 2_000,
          purpose: 'family',
          note: `家用/看病：${patient}`,
        }),
      }),
    ]);
    expect(commerce.payload.transactions).toEqual([
      expect.objectContaining({
        transactionId: 'care-test:care',
        reason: 'payments.transfer',
        entries: [
          {
            account: { sector: 'agent', accountId: `agent:${actor}` },
            amount: -2_000,
          },
          {
            account: { sector: 'agent', accountId: `agent:${patient}` },
            amount: 2_000,
          },
        ],
      }),
    ]);
    expect(householdEvents).toEqual([
      expect.objectContaining({
        type: 'HouseholdCarePaymentRecorded',
        payment: expect.objectContaining({
          id: 'care-test:care',
          payerId: actor,
          patientId: patient,
          amount: 2_000,
          reason: 'voluntary',
        }),
      }),
    ]);

    const after = applyOpenSocietyEffects(state, {
      worldEvents,
      householdEvents,
    });
    const balance = Math.max(beforeActor, 10_000);
    expect(after.world.agents[actor]?.balance).toBe(balance - 2_000);
    expect(after.world.agents[patient]?.balance).toBe(beforePatient + 2_000);
    expect(after.world.moneySupply).toBe(state.world.moneySupply);
    expect(
      ledgerMoneyEntriesByPurpose(after.ledger, 'family').find(
        (entry) => entry.id === 'care-test:care',
      ),
    ).toMatchObject({
      reason: 'payments.transfer',
      purpose: 'family',
      note: `家用/看病：${patient}`,
      entries: [
        { accountId: `agent:${actor}`, sector: 'agent', amount: -2_000 },
        { accountId: `agent:${patient}`, sector: 'agent', amount: 2_000 },
      ],
    });
    expect(ledgerMoneyViewsFor(after, actor, { withPartyId: patient, purpose: 'family' })).toEqual([
      expect.objectContaining({
        id: `care-test:care:agent:${actor}`,
        direction: 'out',
        amountCents: 2_000,
        purposeLabel: '家用',
      }),
    ]);
    expect(after.households?.carePayments?.['care-test:care']).toMatchObject({
      payerId: actor,
      patientId: patient,
      amount: 2_000,
    });
  });

  test('household.care refuses without commerce instead of moving balances outside the journal', () => {
    const m = manifest();
    const initial = initialOpenSocietyState(m);
    const pair = capablePair(initial);
    expect(pair).toBeDefined();
    const actor = pair!.memberIds[0];
    const patient = pair!.memberIds[1];
    const { residentCommerce: _commerce, ...worldWithoutCommerce } = initial.world;
    void _commerce;
    const state = {
      ...initial,
      world: {
        ...worldWithoutCommerce,
        agents: {
          ...initial.world.agents,
          [actor]: { ...initial.world.agents[actor]!, balance: 10_000 },
        },
      },
    };
    expect(() =>
      executeHouseholdTool(
        state,
        m,
        actor,
        'household.care',
        { patientId: patient, amount: 2_000 },
        'care-no-commerce',
      ),
    ).toThrow('commerce-not-enabled');
  });

  test('an old town without renqing-customs-v1 keeps the historical household care event', () => {
    const current = manifest();
    const { renqing: _renqing, ...gen2 } = current.townDefinition!.gen2!;
    void _renqing;
    const m = {
      ...current,
      townDefinition: { ...current.townDefinition!, gen2 },
      enabledG2Features: (current.enabledG2Features ?? []).filter(
        (key) => key !== 'renqing-customs-v1',
      ),
    };
    const initial = initialOpenSocietyState(m);
    const pair = capablePair(initial);
    expect(pair).toBeDefined();
    const actor = pair!.memberIds[0];
    const patient = pair!.memberIds[1];
    const state = {
      ...initial,
      world: {
        ...initial.world,
        agents: {
          ...initial.world.agents,
          [actor]: { ...initial.world.agents[actor]!, balance: 10_000 },
        },
      },
    };
    const paid = executeHouseholdTool(
      state,
      m,
      actor,
      'household.care',
      { patientId: patient, amount: 2_000 },
      'care-old-town',
    );
    expect(paid.effects.worldEvents?.map((event) => event.type)).toEqual([
      'HouseholdCareTransferred',
    ]);
    expect(paid.effects.worldEvents?.[0]?.payload).toMatchObject({
      payerId: actor,
      beneficiaryId: patient,
      amount: 2_000,
      reason: 'household-care-payment',
    });
  });
});
