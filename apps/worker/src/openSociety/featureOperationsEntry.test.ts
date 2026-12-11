/**
 * The thirteen batch-4 `feature.invoke` operations end to end on a founded county-v2 town
 * (integration wiring, W2a batch 4). Script evidence over a real journal: no model, no live run.
 *
 * Each operation runs through the resident entry and the owning track's handler; the town is then
 * closed, reopened and verified from genesis, so every act is a replayable committed fact. The
 * operations whose substrate the definition does not carry yet refuse by name.
 */
import { W3_OPERATION_NAMES } from './w3FeatureOperations';
import { W4_OPERATION_NAMES } from './w4OperationCatalog';
import { INTER_TOWN_OPERATION_NAMES } from './featureOperations/catalog';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { countyV2OpeningOfDefinition } from '@aivilization/content/countyTown2024V2';
import { presenceProjectionOf, wasteStockLedgerOf } from '@aivilization/world';
import { FEATURE_OPERATIONS } from './featureCommandTool';
import { BATCH4_FEATURE_OPERATIONS } from './featureOperations';
import { interruptPreferencesOf } from './interrupts/interruptFilter';
import { digest } from './journal';
import { W2B_FEATURE_OPERATION_KEYS } from './w2bFeatureOperations';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const HOUR = 3_600_000;

function open() {
  const dir = mkdtempSync(join(tmpdir(), 'feature-batch4-'));
  roots.push(dir);
  const manifest = createTownManifest({ profile: 'county-v2', count: 150, seed: 'batch4' });
  return { dir, manifest, runtime: new OpenSocietyRuntime(dir, manifest) };
}

/**
 * The people the script needs, read from the founded town: the noodle shop's owner (who stands
 * in the shop) and employee, a registered couple not already expecting, the resident whose sleep
 * filter the definition seeds, and a bystander who is none of them.
 */
function cast(runtime: OpenSocietyRuntime) {
  const shop = runtime.state.world.enterprises['noodle-shop']!;
  const owner = shop.ownerAgentId as string;
  const employee = shop.employeeAgentIds[0] as string;
  const opening = countyV2OpeningOfDefinition(runtime.townDefinition)!;
  const expecting = new Set(
    opening.pregnancies.flatMap((entry) => [entry.motherId, entry.partnerId]),
  );
  const couple = opening.households.find(
    (household) =>
      household.partnerIds !== undefined &&
      !household.partnerIds.some((id) => expecting.has(id) || id === owner),
  )!.partnerIds!;
  const filter = runtime.townDefinition.w2!.interruptFilter;
  const named = new Set([owner, employee, ...couple, filter.residentId]);
  const other = Object.keys(runtime.state.residents)
    .sort()
    .find((id) => !named.has(id))!;
  return { owner, employee, couple, filter, other };
}

describe('batch-4 feature operations', () => {
  test('every operation is registered, enabled in county-v2 and dispatched', () => {
    const names = FEATURE_OPERATIONS.map((operation) => operation.name);
    for (const name of BATCH4_FEATURE_OPERATIONS) expect(names).toContain(name);
    const { runtime } = open();
    const { owner: OWNER, other: OTHER } = cast(runtime);
    try {
      const listed = (
        runtime.context(OWNER) as { features?: { operations?: { name: string }[] } }
      ).features?.operations?.map((operation) => operation.name);
      // county-v2 enables every W1/W2a mechanism, so the town lists that whole part of the
      // registry; the W2b operations appear only in a county-v2b town, the W3 ones only in county-v3.
      const later = new Set([
        ...Object.keys(W2B_FEATURE_OPERATION_KEYS),
        ...W3_OPERATION_NAMES,
        ...W4_OPERATION_NAMES,
        ...INTER_TOWN_OPERATION_NAMES,
        // appointments-v1 is a founding-time policy (`--appointments`), never a county-v2 feature.
        ...FEATURE_OPERATIONS.filter((entry) => entry.feature === 'appointments-v1').map(
          (entry) => entry.name,
        ),
      ]);
      expect(listed).toEqual(names.filter((name) => !later.has(name)));
      for (const operation of BATCH4_FEATURE_OPERATIONS) {
        const result = runtime.invoke(OTHER, {
          name: 'feature.invoke',
          arguments: { operation, payload: '{}' },
          requestId: `dispatch-${operation}`,
        });
        expect(result.error ?? '').not.toContain('feature-operation-not-wired');
        expect(result.error ?? '').not.toBe('feature-not-enabled');
      }
    } finally {
      runtime.close();
    }
  });

  test('directive, birth, presence, filter, credit, lease and waste acts commit and replay', () => {
    const { dir, runtime } = open();
    const { owner: OWNER, employee: EMPLOYEE, couple, filter, other: OTHER } = cast(runtime);
    const [PARTNER_A, PARTNER_B] = couple;
    let n = 0;
    const call = (actor: string, operation: string, payload: Record<string, unknown>) =>
      runtime.invoke(actor, {
        name: 'feature.invoke',
        arguments: { operation, payload: JSON.stringify(payload) },
        requestId: `b4-${++n}`,
      });
    const ok = (actor: string, operation: string, payload: Record<string, unknown>) => {
      const result = call(actor, operation, payload);
      expect(result.ok, `${operation}: ${result.error}`).toBe(true);
      return result.data as Record<string, unknown>;
    };
    const refused = (actor: string, operation: string, payload: Record<string, unknown>) => {
      const result = call(actor, operation, payload);
      expect(result.ok, operation).toBe(false);
      return result.error!;
    };
    try {
      const now = runtime.state.world.clock.now;

      // Manager directive: inside the written scope it is compiled inertia; outside it returns
      // to the worker; the worker cannot direct anyone.
      const shift = {
        managerRoleId: 'manager',
        enterpriseId: 'noodle-shop',
        workerId: EMPLOYEE,
        industryTag: 'catering',
        weekday: 1,
        startMinute: 9 * 60,
        endMinute: 11 * 60,
        locationId: 'county-noodle-shop',
        from: now + HOUR,
        until: now + 3 * HOUR,
      };
      expect(ok(OWNER, 'directive.issue', { ...shift, directiveId: 'd-in' })).toMatchObject({
        outcome: 'issued',
      });
      expect(
        ok(OWNER, 'directive.issue', {
          ...shift,
          directiveId: 'd-out',
          locationId: 'county-market',
        }),
      ).toMatchObject({ outcome: 'returned-to-worker', reason: 'location-outside-scope' });
      expect(refused(EMPLOYEE, 'directive.issue', { ...shift, directiveId: 'd-x' })).toMatch(
        /^charter-/,
      );
      expect(
        refused(OWNER, 'directive.issue', { ...shift, workerId: OTHER, directiveId: 'y' }),
      ).toBe('directive-worker-not-employed');

      // Birth: one partner's consent waits; the other's starts the pregnancy; a stranger cannot.
      expect(
        refused(OTHER, 'birth.agree', { partnerId: PARTNER_A, carryingPartnerId: OTHER }),
      ).toBe('birth-partners-not-registered');
      expect(
        ok(PARTNER_A, 'birth.agree', { partnerId: PARTNER_B, carryingPartnerId: PARTNER_B }),
      ).toMatchObject({ status: 'awaiting-counterparty' });
      const pregnancy = ok(PARTNER_B, 'birth.agree', {
        partnerId: PARTNER_A,
        carryingPartnerId: PARTNER_B,
      });
      expect(
        runtime.state.lifeCourse?.pregnancies[pregnancy['pregnancyId'] as string],
      ).toMatchObject({
        status: 'expecting',
        carryingPartnerId: PARTNER_B,
      });
      expect(runtime.state.featureConsents).toEqual({});

      // Presence: a seat is held exclusively for one hour and released by its customer.
      const seat = ok(OTHER, 'presence.reserve', { serviceId: 'tea-seat', slotIndex: 0 });
      expect(seat).toMatchObject({ slotIndex: 0, to: now + HOUR });
      expect(refused(OTHER, 'presence.reserve', { serviceId: 'tea-seat' })).toBe(
        'presence-customer-busy',
      );
      expect(
        ok(PARTNER_A, 'presence.reserve', {
          serviceId: 'tea-seat',
          slotIndex: 0,
          from: now + HOUR,
        }),
      ).toMatchObject({ slotIndex: 0 });
      expect(ok(EMPLOYEE, 'presence.reserve', { serviceId: 'tea-seat' })).toMatchObject({
        slotIndex: 1,
      });
      expect(refused(EMPLOYEE, 'presence.release', { reservationId: seat['reservationId'] })).toBe(
        'presence:release-not-authorized',
      );
      ok(OTHER, 'presence.release', { reservationId: seat['reservationId'] });
      expect(
        presenceProjectionOf(runtime.state.world)?.reservations[seat['reservationId'] as string]
          ?.status,
      ).toBe('released');

      // Interrupt filter: the person reads and edits their own list; delivery reads the edit.
      const FILTERED = filter.residentId;
      const seeded = ok(FILTERED, 'interrupt.preferences', {}) as {
        preferences: { exceptionIds: string[] };
      };
      expect(seeded.preferences.exceptionIds).toEqual(filter.exceptionIds);
      ok(FILTERED, 'interrupt.preferences', {
        addExceptionIds: [OTHER],
        removeEmergencyCategories: ['court-summons'],
      });
      const edited = interruptPreferencesOf(
        undefined,
        FILTERED,
        runtime.state.interruptPreferences,
      );
      expect(edited).toMatchObject({
        exceptionIds: [...filter.exceptionIds, OTHER].sort(),
        revision: 2,
      });
      expect(edited?.emergencyCategories).not.toContain('court-summons');
      expect(
        refused(FILTERED, 'interrupt.preferences', { addEmergencyCategories: ['gossip'] }),
      ).toBe('interrupt-preferences:unknown-emergency-category');

      // Sublease: the noodle shop's owner and the employee both consent to the same terms.
      const sublease = {
        leaseId: 'lease-noodle-back-room',
        parcelId: 'parcel-e-noodle-shop',
        parentLeaseId: 'lease-e-noodle-shop',
        lessorId: 'noodle-shop',
        lesseeId: EMPLOYEE,
        use: 'production',
        from: now,
        to: now + 400 * 24 * HOUR,
        rentPerPeriod: 300,
      };
      expect(ok(OWNER, 'lease.sign', sublease)).toMatchObject({
        status: 'awaiting-counterparty',
      });
      expect(refused(OTHER, 'lease.sign', sublease)).toBe('lease:caller-not-a-party');
      ok(EMPLOYEE, 'lease.sign', sublease);
      expect(runtime.state.w1?.leases.leases['lease-noodle-back-room']?.lesseeId).toBe(EMPLOYEE);
      expect(
        refused(EMPLOYEE, 'lease.sign', { ...sublease, lessorId: 'public', parentLeaseId: 0 }),
      ).toBe('lease:grant-policy-required');

      // Secured loan: the employee pledges the sublease to the owner; both consent; the
      // principal moves; a full repayment releases the lien.
      ok(EMPLOYEE, 'pledge.register', {
        pledgeId: 'pledge-back-room',
        assetId: 'lease-noodle-back-room',
        assetKind: 'lease',
        lenderId: OWNER,
        value: 2_000,
      });
      const loan = {
        contract: {
          contractId: 'loan-back-room',
          lenderId: OWNER,
          borrowerId: EMPLOYEE,
          principal: 500,
          currency: 'CNY',
          interestRateBps: 0,
          dueAt: now + 30 * 24 * HOUR,
          pledgeIds: ['pledge-back-room'],
          defaultAfterMissed: 2,
        },
        due: {
          version: 'due-schedule-v1',
          cadence: 'monthly',
          firstDueAt: now + 30 * 24 * HOUR,
          graceMs: 0,
        },
      };
      const lenderBefore = runtime.state.world.agents[OWNER]!.balance;
      const borrowerBefore = runtime.state.world.agents[EMPLOYEE]!.balance;
      const supply = runtime.state.world.moneySupply;
      ok(EMPLOYEE, 'loan.issue', loan);
      expect(runtime.state.world.agents[OWNER]!.balance).toBe(lenderBefore);
      ok(OWNER, 'loan.issue', loan);
      expect(runtime.state.world.agents[OWNER]!.balance).toBe(lenderBefore - 500);
      expect(runtime.state.world.agents[EMPLOYEE]!.balance).toBe(borrowerBefore + 500);
      expect(runtime.state.world.moneySupply).toBe(supply);
      expect(refused(OWNER, 'pledge.release', { pledgeId: 'pledge-back-room' })).toMatch(
        /bound-to-other-contract/,
      );
      expect(refused(OWNER, 'loan.repay', { contractId: 'loan-back-room', amount: 500 })).toBe(
        'bilateral-loan:caller-not-borrower',
      );
      expect(
        ok(EMPLOYEE, 'loan.repay', { contractId: 'loan-back-room', amount: 500 }),
      ).toMatchObject({ status: 'repaid' });
      expect(runtime.state.world.agents[OWNER]!.balance).toBe(lenderBefore);
      expect(runtime.state.w1?.pledges.pledges['pledge-back-room']?.status).toBe('released');
      ok(EMPLOYEE, 'pledge.register', {
        pledgeId: 'pledge-unbound',
        assetId: 'lease-noodle-back-room',
        assetKind: 'lease',
        lenderId: OWNER,
        value: 1_000,
      });
      expect(ok(EMPLOYEE, 'pledge.release', { pledgeId: 'pledge-unbound' })).toMatchObject({
        reason: 'cancelled',
      });

      // Waste: the collector stands at the pile; elsewhere they cannot collect it.
      expect(refused(OTHER, 'waste.collect', { locationId: 'county-noodle-shop' })).toBe(
        'waste:collector-not-present',
      );
      expect(ok(OWNER, 'waste.collect', { quantity: 4 })).toMatchObject({
        quantity: 4,
        remaining: 2,
      });
      expect(
        wasteStockLedgerOf(runtime.state.world)?.totals['county-noodle-shop']?.['垃圾'],
      ).toMatchObject({ generated: 6, collected: 4 });

      // Utilities: the owner reads the noodle shop's written connections; the network law is not
      // part of this definition, so opening one is refused by name.
      const owned = ok(OWNER, 'utility.connect', {}) as { connections: unknown[] };
      expect(Array.isArray(owned.connections)).toBe(true);
      expect(refused(OWNER, 'utility.connect', { connectionId: 'conn-missing' })).toBe(
        'utility:connection-not-yours',
      );
      expect(refused(OWNER, 'built-stock.complete', { processId: 'p-1' })).toBe(
        'built-stock-not-enabled',
      );
      expect(refused(OWNER, 'report.period', { enterpriseIds: ['noodle-shop'] })).toBe(
        'report-entry-ledger-not-committed',
      );
      expect(refused(EMPLOYEE, 'report.period', { enterpriseIds: ['noodle-shop'] })).toBe(
        'report-not-authorized:enterprise:noodle-shop',
      );

      // An identical retry returns the committed result; another payload is a conflict.
      const once = () =>
        runtime.invoke(OWNER, {
          name: 'feature.invoke',
          arguments: { operation: 'waste.collect', payload: '{"quantity":1}' },
          requestId: 'b4-idempotent',
        });
      expect(once().data).toMatchObject({ quantity: 1, remaining: 1 });
      expect(once().data).toMatchObject({ quantity: 1, remaining: 1 });
      expect(
        wasteStockLedgerOf(runtime.state.world)?.stocks['county-noodle-shop']?.['垃圾'],
      ).toMatchObject({ quantity: 1 });
      expect(
        runtime.invoke(OWNER, {
          name: 'feature.invoke',
          arguments: { operation: 'waste.collect', payload: '{"quantity":2}' },
          requestId: 'b4-idempotent',
        }).error,
      ).toBe('request-id-conflict');

      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
      const live = digest(runtime.state);
      runtime.close();
      const reopened = new OpenSocietyRuntime(dir);
      try {
        expect(digest(reopened.state)).toBe(live);
      } finally {
        reopened.close();
      }
    } finally {
      runtime.close();
    }
  });
  test('an identical retry of any committed operation is idempotent; other arguments conflict', () => {
    const { runtime } = open();
    const { owner: OWNER, employee: EMPLOYEE } = cast(runtime);
    const invoke = (actor: string, requestId: string, operation: string, payload: object) =>
      runtime.invoke(actor, {
        name: 'feature.invoke',
        arguments: { operation, payload: JSON.stringify(payload) },
        requestId,
      });
    try {
      // One operation per commit path: the W1 command entry, a W2a handler's events, batch 4.
      const cases = [
        ['port.trade', { commodity: '面粉', direction: 'import', quantity: 1 }, { quantity: 2 }],
        [
          'charter.grant',
          {
            requesterRoleId: 'owner',
            grantId: 'grant-retry',
            roleId: 'manager',
            actorId: EMPLOYEE,
            operationIds: ['issue-directive'],
            source: 'charter-grant',
            grantedAt: 0,
          },
          { grantId: 'grant-other' },
        ],
        ['waste.collect', { quantity: 1 }, { quantity: 2 }],
      ] as const;
      for (const [operation, payload, changed] of cases) {
        const first = invoke(OWNER, `retry-${operation.replace('.', '-')}`, operation, payload);
        expect(first.ok, `${operation}: ${first.error}`).toBe(true);
        const revision = runtime.state.revision;
        expect(invoke(OWNER, `retry-${operation.replace('.', '-')}`, operation, payload)).toEqual(
          first,
        );
        expect(runtime.state.revision).toBe(revision);
        expect(
          invoke(OWNER, `retry-${operation.replace('.', '-')}`, operation, {
            ...payload,
            ...changed,
          }).error,
        ).toBe('request-id-conflict');
      }
    } finally {
      runtime.close();
    }
  });
  test('county-v2 founds with the commerce bundle; the v1 town profile does not', () => {
    const { runtime } = open();
    const plain = new OpenSocietyRuntime(
      mkdtempSync(join(tmpdir(), 'feature-batch4-v0-')),
      createTownManifest({ count: 3 }),
    );
    try {
      const enabled = (town: OpenSocietyRuntime, name: string) =>
        town.discover(name).tools.find((tool) => tool.name === name)?.availability.adapterEnabled;
      for (const name of ['offers.storefront', 'orders.review', 'orders.registry']) {
        expect(enabled(runtime, name), name).toBe(true);
        expect(enabled(plain, name), name).toBe(false);
      }
      expect(runtime.manifest.provenance.runProfile).toBe('county-v2');
    } finally {
      plain.close();
      runtime.close();
    }
  });
});
