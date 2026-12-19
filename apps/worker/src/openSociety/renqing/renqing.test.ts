import { describe, expect, test } from 'vitest';
import { applyActivityEvent, type ActivityEvent } from '@aivilization/society';
import type { WorldEvent } from '@aivilization/world';
import { countyTownG2DefinitionFor } from '@aivilization/content/countyTown2024G2';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { applyOpenSocietyEffects, initialOpenSocietyState } from '../state';
import { foldActivityWorldEvents } from './renqingState';
import { banquetExportLine, renqingFavors } from './renqingViews';
import { atlasFacts } from '../observation/live/atlasFacts';
import { emptyLedgerState, foldLedgerWorldEvents } from '../ledger/ledger';

function manifest() {
  const base = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'renqing-test',
    ...townV2LifeFeatures(1),
  });
  const baseDef = countyTownG2DefinitionFor(40, 'renqing-test');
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

describe('renqing-customs-v1 worker wiring', () => {
  test('a move, birth, school change and death become life occasions for the right hosts', () => {
    const m = manifest();
    const state = initialOpenSocietyState(m);
    const households = state.households!;
    const household = Object.values(households.kin).find((entry) => {
      const adults = entry.memberIds.filter((id) => {
        const stage = state.world.agents[id]?.lifeStage;
        return stage !== 'child' && stage !== 'teen';
      });
      return adults.length > 0 && entry.memberIds.length >= 2;
    })!;
    const host = household.memberIds.find((id) => {
      const stage = state.world.agents[id]?.lifeStage;
      return stage !== 'child' && stage !== 'teen';
    })!;
    const child = household.memberIds.find((id) => id !== host)!;
    const events = [
      {
        id: 'e-move',
        occurredAt: 10,
        type: 'AgentResidenceChanged',
        payload: { agentId: host, reason: 'agent-choice' },
      },
      {
        id: 'e-birth',
        occurredAt: 20,
        type: 'ResidentBorn',
        payload: { at: 20, birthId: 'birth-1', partnerIds: [host], guardianId: host },
      },
      {
        id: 'e-school',
        occurredAt: 30,
        type: 'EducationLevelChanged',
        payload: { agentId: child },
      },
      {
        id: 'e-death',
        occurredAt: 40,
        type: 'AgentDied',
        payload: { agentId: child, diedAt: 40 },
      },
    ] as unknown as readonly WorldEvent[];
    const folded = foldActivityWorldEvents(state.activity!, events, state.world, households);
    expect(folded.occasions['occ:move:e-move']).toMatchObject({
      kind: 'move',
      hostIds: [host],
    });
    expect(folded.occasions['occ:full-month:birth-1']).toMatchObject({
      kind: 'full-month',
      hostIds: [host],
    });
    expect(folded.occasions['occ:school:e-school']).toMatchObject({ kind: 'school' });
    expect(folded.occasions['occ:school:e-school']!.hostIds).toContain(host);
    expect(folded.occasions['occ:funeral:e-death']).toMatchObject({ kind: 'funeral' });
    expect(folded.occasions['occ:funeral:e-death']!.hostIds).toContain(host);
  });

  test('state applies activity facts and exposes the banquet to the read-only export', () => {
    const m = manifest();
    const state = initialOpenSocietyState(m);
    const host = Object.keys(state.residents).sort()[0]!;
    const guest = Object.keys(state.residents)
      .sort()
      .find((id) => id !== host)!;
    const events: ActivityEvent[] = [
      {
        type: 'ActivityPlanned',
        activity: {
          id: 'A1',
          hostId: host,
          kind: 'wedding',
          startAt: 100,
          createdAt: 0,
          visibility: 'invited',
          status: 'planned',
        },
      },
      {
        type: 'ActivityInvited',
        invitation: {
          id: 'I1',
          activityId: 'A1',
          hostId: host,
          guestId: guest,
          status: 'pending',
          invitedAt: 1,
        },
      },
    ];
    const after = applyOpenSocietyEffects(state, { activityEvents: events });
    expect(after.activity?.activities.A1?.hostId).toBe(host);
    expect(after.activity?.invitations.I1?.guestId).toBe(guest);
    const activity = after.activity!.activities.A1!;
    expect(banquetExportLine(after, m, activity)).toMatchObject({
      ceremonyId: 'A1',
      hostId: host,
      kind: 'wedding',
      kindLabel: '结婚',
      status: 'planned',
      invited: 1,
      attending: 0,
    });
    const facts = atlasFacts(state, after, { activityEvents: events }, new Map(), m);
    expect(facts).toContainEqual({
      kind: 'banquet',
      id: 'A1',
      host,
      ceremonyKind: 'wedding',
      status: 'planned',
      at: 100,
    });
    const held = applyActivityEvent(after.activity!, {
      type: 'ActivityHeld',
      activityId: 'A1',
      hostId: host,
      at: 100,
    });
    expect(held.activities.A1?.status).toBe('held');
  });

  test('favour return matching keeps a partial remainder in the right direction', () => {
    const m = manifest();
    const initial = initialOpenSocietyState(m);
    const [alice, bob] = Object.keys(initial.residents).sort();
    const gift = (id: string, from: string, to: string, cents: number, at: number): WorldEvent =>
      ({
        id: `e-${id}`,
        occurredAt: at,
        type: 'ResidentCommerceCommitted',
        payload: {
          transactions: [
            {
              transactionId: id,
              reason: 'payments.transfer',
              entries: [
                { account: { accountId: `agent:${from}`, sector: 'agent' }, amount: -cents },
                { account: { accountId: `agent:${to}`, sector: 'agent' }, amount: cents },
              ],
            },
          ],
          events: [
            {
              type: 'PaymentReceiptRecorded',
              receipt: {
                id: `${id}:receipt`,
                fromId: from,
                toId: to,
                amount: cents,
                at,
                purpose: 'gift',
              },
            },
          ],
        },
      }) as unknown as WorldEvent;
    const events = [
      gift('g1', alice!, bob!, 1_000, 1),
      gift('g2', bob!, alice!, 400, 2),
      gift('g3', bob!, alice!, 800, 3),
      gift('g4', alice!, bob!, 150, 4),
    ];
    const ledger = foldLedgerWorldEvents(emptyLedgerState(), events);
    const favors = renqingFavors({ ...initial, ledger });
    expect(
      favors.map((favor) => ({
        id: favor.id,
        giverId: favor.giverId,
        debtorId: favor.debtorId,
        amountCents: favor.amountCents,
        returnedCents: favor.returnedCents,
      })),
    ).toEqual([
      {
        id: 'F:g1',
        giverId: alice,
        debtorId: bob,
        amountCents: 1_000,
        returnedCents: 1_000,
      },
      {
        id: 'F:g3',
        giverId: bob,
        debtorId: alice,
        amountCents: 200,
        returnedCents: 150,
      },
    ]);
  });
});
