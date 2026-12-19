/**
 * Periodic payments (`pay-every`, `recurring-payments-v1`): each period is an ordinary obligation
 * that settles automatically, defaults when unpaid, and can be sued on; the new g2 town turns the
 * old household cost-share register and migrant daily-wage cadence off, while a legacy manifest
 * without the clause keeps them.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, beforeAll, afterAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import { fileCase, type AgreementLeg } from '@aivilization/agreements';
import {
  readW3CityProjection,
  townDefinitionReference,
  type TownDefinition,
} from '@aivilization/world';
import { courtFactsFor } from './agreements/agreementViews';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';
import { createTownManifest, townV2LifeFeatures } from './runProfile';
import { digest } from './journal';
import { OpenSocietyRuntime } from './runtime';

const DAY_MS = 86_400_000;
const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];

afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function freshWithRoot(options: { readonly legacy?: boolean; readonly life?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'recurring-pay-'));
  roots.push(root);
  let manifest = createTownManifest({
    profile: 'county-g2',
    count: 40,
    seed: 'recurring-payments',
    ...(options.life === true ? townV2LifeFeatures(1) : {}),
  });
  if (options.legacy === true) {
    const definition = manifest.townDefinition;
    if (definition?.gen2 === undefined) throw Error('expected g2 definition');
    const { recurringPayments: _recurring, ...gen2 } = definition.gen2;
    void _recurring;
    const oldDefinition: TownDefinition = { ...definition, gen2 };
    manifest = {
      ...manifest,
      townDefinition: oldDefinition,
      provenance: {
        ...manifest.provenance,
        townDefinition: townDefinitionReference(oldDefinition),
      },
      enabledG2Features: (manifest.enabledG2Features ?? []).filter(
        (key) => key !== 'recurring-payments-v1',
      ),
    };
  }
  const runtime = new OpenSocietyRuntime(root, manifest);
  runtimes.push(runtime);
  return { runtime, root, manifest };
}

function fresh(options: { readonly legacy?: boolean; readonly life?: boolean } = {}) {
  return freshWithRoot(options).runtime;
}

function advanceTo(runtime: OpenSocietyRuntime, target: number): void {
  let step = 0;
  while (runtime.state.world.clock.now < target) {
    const before = runtime.state.world.clock.now;
    const delta = Math.min(DAY_MS, target - before);
    const advanced = runtime.advanceTime(delta, `recurring-advance-${target}-${step++}`);
    expect(advanced.ok, advanced.error).toBe(true);
    expect(runtime.state.world.clock.now).toBeGreaterThan(before);
  }
}

function invoke(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  requestId: string,
) {
  runtime.beginTurn(actorId);
  try {
    return runtime.invoke(actorId, { name, arguments: args, requestId });
  } finally {
    runtime.finishTurn(actorId, { summary: 'recurring-test' });
  }
}

function setBalance(runtime: OpenSocietyRuntime, id: string, balance: number): void {
  (runtime.state.world.agents as unknown as Record<string, { balance: number }>)[id]!.balance =
    balance;
}

function adults(runtime: OpenSocietyRuntime): string[] {
  return Object.keys(runtime.state.world.agents)
    .sort()
    .filter(
      (id) =>
        legalCapacityOf(runtime.state, id) === 'full' &&
        (runtime.state.world.agents[id]?.balance ?? 0) > 20_000,
    );
}

describe('recurring payments (pay-every)', () => {
  test(
    'each period becomes an ordinary obligation: paid on time, defaulted when unpaid, suable in court',
    { timeout: 120_000 },
    () => {
      const runtime = fresh();
      const [debtor, creditor, judge] = adults(runtime);
      expect(debtor).toBeDefined();
      expect(creditor).toBeDefined();
      expect(judge).toBeDefined();
      const proposed = invoke(
        runtime,
        debtor!,
        'agreements.propose',
        {
          to: creditor,
          text: '每 7 天付 100 元，共 2 次',
          legs: [
            {
              kind: 'pay-every',
              from: 'me',
              amount: '100 元',
              everyDays: 7,
              start: '7 天后',
              count: 2,
            },
          ],
        },
        'pay-every-propose',
      );
      expect(proposed.ok, proposed.error).toBe(true);
      const ref = (proposed.data as { proposed: string }).proposed;
      const accepted = invoke(
        runtime,
        creditor!,
        'agreements.respond',
        { ref, answer: 'accept' },
        'pay-every-accept',
      );
      expect(accepted.ok, accepted.error).toBe(true);
      const agreement = runtime.state.agreements!.agreements[ref]!;
      expect(agreement.legs).toMatchObject([
        { kind: 'pay-every', amountCents: 10_000, count: 2, everyMs: 7 * DAY_MS },
      ]);
      const firstId = `${ref}.1.1`;
      const first = runtime.state.agreements!.obligations[firstId]!;
      expect(first).toMatchObject({
        debtorId: debtor,
        creditorId: creditor,
        content: { kind: 'money', amountCents: 10_000 },
        status: 'open',
      });
      advanceTo(runtime, first.dueAt + 1_000);
      expect(runtime.state.agreements!.obligations[firstId]!.status).toBe('fulfilled');
      const settlementEvents = runtime.journal.commits.flatMap((c) => c.worldEvents ?? []);
      expect(
        settlementEvents.some(
          (e) =>
            e.type === 'ResidentAgreementSettled' &&
            e.payload.ref === firstId &&
            e.payload.transfers.some(
              (t) => t.from === debtor && t.to === creditor && t.amount === 10_000,
            ),
        ),
      ).toBe(true);

      // The second period is created at its due instant; with no money it defaults after grace.
      const secondDue = first.dueAt + 7 * DAY_MS;
      setBalance(runtime, debtor!, 0);
      advanceTo(runtime, secondDue + 1_000);
      const secondId = `${ref}.1.2`;
      expect(runtime.state.agreements!.obligations[secondId]).toMatchObject({
        content: { kind: 'money', amountCents: 10_000 },
        status: 'open',
        dueAt: secondDue,
      });
      advanceTo(runtime, secondDue + DAY_MS + 1_000);
      expect(runtime.state.agreements!.obligations[secondId]!.status).toBe('defaulted');
      const filed = invoke(
        runtime,
        creditor!,
        'cases.file',
        { ref: secondId, claim: '第二期没付，请判还钱' },
        'pay-every-sue',
      );
      expect(filed.ok, filed.error).toBe(true);
      const caseId = (filed.data as { case: string }).case;
      const appointed = runtime.appointByCounty('judge', judge!);
      expect(appointed.ok, appointed.error).toBe(true);
      setBalance(runtime, debtor!, 5_000);
      const balanceBefore = runtime.state.world.agents[creditor!]!.balance;
      const ruled = invoke(
        runtime,
        judge!,
        'cases.rule',
        {
          ref: caseId,
          text: '判付已到期的 50 元，余款另记判决债',
          remedies: [
            { kind: 'transfer', from: debtor, to: creditor, amount: '100 元' },
            { kind: 'discharge', obligation: secondId },
          ],
        },
        'pay-every-rule',
      );
      expect(ruled.ok, ruled.error).toBe(true);
      expect(runtime.state.world.agents[creditor!]!.balance - balanceBefore).toBe(5_000);
      expect(runtime.state.agreements!.obligations[secondId]!.status).toBe('discharged');
      expect(
        Object.values(runtime.state.agreements!.obligations).some(
          (o) =>
            o.source.kind === 'case' &&
            o.content.kind === 'money' &&
            o.content.amountCents === 5_000,
        ),
      ).toBe(true);
    },
  );

  test(
    'migrant daily wage is a pay-every obligation settled to the boundary wallet; unpaid days default instead of arrears fields',
    { timeout: 120_000 },
    () => {
      const runtime = fresh();
      const cohort = runtime.townDefinition.w3?.migrantLabor;
      expect(cohort).toBeDefined();
      const visitor = `${cohort!.cohortId}-0001`;
      const came = runtime.migrantInvoke(visitor, {
        requestId: 'recurring-migrant-come',
        operation: 'migrant.consider',
        payload: JSON.stringify({ decision: 'come' }),
      });
      expect(came.ok, came.error).toBe(true);
      const employer = adults(runtime)[0]!;
      const offered = invoke(
        runtime,
        employer,
        'feature.invoke',
        {
          operation: 'migrant.hire',
          payload: JSON.stringify({ visitorId: visitor, employerId: employer, wagePerDay: 80 }),
        },
        'recurring-migrant-offer',
      );
      expect(offered.ok, offered.error).toBe(true);
      const hired = runtime.migrantInvoke(visitor, {
        requestId: 'recurring-migrant-accept',
        operation: 'migrant.hire',
        payload: JSON.stringify({ visitorId: visitor, employerId: employer, wagePerDay: 80 }),
      });
      expect(hired.ok, hired.error).toBe(true);
      const agreement = Object.values(runtime.state.agreements!.agreements).find(
        (a) => a.status === 'accepted' && a.counterpartyId === visitor,
      )!;
      expect(agreement).toBeDefined();
      const wageLeg = agreement.legs.find(
        (leg): leg is Extract<AgreementLeg, { kind: 'pay-every' }> => leg.kind === 'pay-every',
      );
      expect(wageLeg).toMatchObject({
        from: employer,
        to: visitor,
        amountCents: 8_000,
        everyMs: DAY_MS,
      });
      const firstId = `${agreement.id}.${agreement.legs.indexOf(wageLeg!) + 1}.1`;
      const first = runtime.state.agreements!.obligations[firstId]!;
      const city = () => readW3CityProjection(runtime.state.world)?.migrants?.[visitor];
      const walletBefore = city()?.walletBalance ?? 0;
      advanceTo(runtime, first.dueAt + 1_000);
      expect(city()?.walletBalance).toBe(walletBefore + 8_000);
      expect(runtime.state.agreements!.obligations[firstId]!.status).toBe('fulfilled');
      expect(city()?.employments[0]?.settledDays).toBe(1);
      const allEvents = runtime.journal.commits.flatMap((c) => c.worldEvents ?? []);
      expect(
        allEvents.some(
          (e) =>
            e.type === 'MigrantWagePaid' &&
            e.payload.employerId === employer &&
            e.payload.visitorId === visitor &&
            e.payload.amount === 8_000,
        ),
      ).toBe(true);

      const secondDue = first.dueAt + DAY_MS;
      setBalance(runtime, employer, 0);
      advanceTo(runtime, secondDue + DAY_MS + 1_000);
      const secondId = `${agreement.id}.${agreement.legs.indexOf(wageLeg!) + 1}.2`;
      expect(runtime.state.agreements!.obligations[secondId]!.status).toBe('defaulted');
      expect(city()?.employments[0]?.unpaidDays).toBeUndefined();
      expect(city()?.employments[0]?.arrearsCents).toBeUndefined();
      const events = runtime.journal.commits.flatMap((c) => c.worldEvents ?? []);
      expect(events.some((e) => e.type === 'MigrantWageArrearsRecorded')).toBe(false);
      // The unpaid day is an ordinary defaulted obligation on the worker's court docket and can be
      // filed as a case; the lightweight migrant session has no resident tool shell yet (the wallet
      // merge is deferred), so the filing decision is checked at the domain boundary.
      const docket = courtFactsFor(runtime.state, runtime.manifest, visitor);
      expect(
        docket?.fileOptions.some(
          (option) =>
            option.ref === secondId &&
            option.status === 'defaulted' &&
            option.debtorId === employer,
        ),
      ).toBe(true);
      const filed = fileCase({
        state: runtime.state.agreements!,
        id: 'C999',
        at: runtime.state.world.clock.now,
        filerId: visitor,
        subject: { kind: 'obligation', id: secondId },
        claim: '欠我一天工钱，请判付清',
        court: true,
      });
      expect(filed.ok, filed.ok ? '' : filed.reason).toBe(true);
    },
  );

  test(
    'periodic payments may bind an enterprise or the town public account on either side, settle and show in the menu',
    { timeout: 120_000 },
    () => {
      const runtime = fresh();
      // Flush the opening retirement/pension boundary before setting up the agreements, so the
      // only money movements across the due instant are the periodic obligations under test.
      advanceTo(runtime, runtime.state.world.clock.now + 1_000);
      const now = runtime.state.world.clock.now;
      const world = runtime.state.world;
      const residents = Object.keys(runtime.state.residents)
        .filter((id) => legalCapacityOf(runtime.state, id) === 'full')
        .sort();
      const firms = Object.values(world.enterprises)
        .filter((e) => e.status === 'active' && residents.includes(e.ownerAgentId))
        .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
      expect(firms.length).toBeGreaterThan(0);
      const firm = firms[0]!;
      const manager = firm.ownerAgentId;
      const payer = residents.find(
        (id) => id !== manager && !firms.some((e) => e.ownerAgentId === id),
      )!;
      const payee = residents.find(
        (id) => id !== manager && id !== payer && !firms.some((e) => e.ownerAgentId === id),
      )!;
      const mayor = residents.find((id) => ![manager, payer, payee].includes(id))!;
      expect(payer).toBeDefined();
      expect(payee).toBeDefined();
      expect(mayor).toBeDefined();
      const enterpriseId = `enterprise:${firm.enterpriseId}`;
      (runtime.state.world.enterprises as unknown as Record<string, { balance: number }>)[
        firm.enterpriseId
      ]!.balance = 200_000;
      (runtime.state.world as unknown as { treasury?: number }).treasury = 200_000;
      expect(runtime.appointByCounty('mayor', mayor).ok).toBe(true);

      const proposeAndAccept = (
        proposer: string,
        counterparty: string,
        leg: Readonly<Record<string, unknown>>,
        tag: string,
      ) => {
        const proposed = invoke(
          runtime,
          proposer,
          'agreements.propose',
          {
            to: counterparty,
            text: `周期付款 ${tag}`,
            legs: [{ kind: 'pay-every', everyDays: 1, start: '1 分钟后', count: 1, ...leg }],
          },
          `party-${tag}-propose`,
        );
        expect(proposed.ok, proposed.error).toBe(true);
        const ref = (proposed.data as { proposed: string }).proposed;
        const accepted = invoke(
          runtime,
          counterparty,
          'agreements.respond',
          { ref, answer: 'accept' },
          `party-${tag}-accept`,
        );
        expect(accepted.ok, accepted.error).toBe(true);
        const agreement = runtime.state.agreements!.agreements[ref]!;
        const legIndex = agreement.legs.findIndex((entry) => entry.kind === 'pay-every');
        expect(legIndex).toBeGreaterThanOrEqual(0);
        return { ref, firstId: `${ref}.${legIndex + 1}.1`, dueAt: now + 60_000 };
      };

      // Enterprise payer -> resident payee.
      const enterprisePays = proposeAndAccept(
        manager,
        payee,
        { from: enterpriseId, to: 'them', amount: '120 元' },
        'ent-payer',
      );
      expect(runtime.state.agreements!.obligations[enterprisePays.firstId]).toMatchObject({
        debtorId: enterpriseId,
        creditorId: payee,
        content: { kind: 'money', amountCents: 12_000 },
      });
      const payeeBank = invoke(runtime, payee, 'agreements.list', {}, 'party-ent-list');
      expect(payeeBank.ok, payeeBank.error).toBe(true);
      const payeeRecurring = (
        payeeBank.data as { recurringPayments?: readonly Record<string, unknown>[] }
      ).recurringPayments;
      expect(
        payeeRecurring?.some(
          (row) =>
            row['agreement'] === enterprisePays.ref &&
            row['amount'] === '120 元' &&
            typeof row['nextDue'] === 'string' &&
            row['remaining'] === 1,
        ),
      ).toBe(true);
      const managerList = invoke(runtime, manager, 'agreements.list', {}, 'party-manager-list');
      expect(managerList.ok, managerList.error).toBe(true);
      expect(
        (
          managerList.data as { recurringPayments?: readonly Record<string, unknown>[] }
        ).recurringPayments?.some((row) => row['agreement'] === enterprisePays.ref),
      ).toBe(true);
      const managerLook = invoke(
        runtime,
        manager,
        'affordances.look',
        { app: '银行', more: true },
        'party-manager-look',
      );
      expect(managerLook.ok, managerLook.error).toBe(true);
      const managerMenu = (managerLook.data as { menu?: readonly string[] }).menu ?? [];
      expect(
        managerMenu.some(
          (line) =>
            line.includes(`约定 ${enterprisePays.ref}`) &&
            line.includes('120 元') &&
            line.includes('下次') &&
            line.includes('还剩 1 次'),
        ),
      ).toBe(true);

      // Resident payer -> enterprise payee.
      const residentToEnterprise = proposeAndAccept(
        payer,
        manager,
        { from: 'me', to: enterpriseId, amount: '90 元' },
        'ent-payee',
      );
      expect(runtime.state.agreements!.obligations[residentToEnterprise.firstId]).toMatchObject({
        debtorId: payer,
        creditorId: enterpriseId,
      });

      // Town public account payer -> resident payee.
      const publicPays = proposeAndAccept(
        mayor,
        payee,
        { from: 'public', to: 'them', amount: '70 元' },
        'public-payer',
      );
      expect(runtime.state.agreements!.obligations[publicPays.firstId]).toMatchObject({
        debtorId: 'public',
        creditorId: payee,
      });

      // Resident payer -> town public account payee.
      const residentToPublic = proposeAndAccept(
        payer,
        mayor,
        { from: 'me', to: 'public', amount: '60 元' },
        'public-payee',
      );
      expect(runtime.state.agreements!.obligations[residentToPublic.firstId]).toMatchObject({
        debtorId: payer,
        creditorId: 'public',
      });

      const enterpriseBefore = runtime.state.world.enterprises[firm.enterpriseId]!.balance;
      const payerBefore = runtime.state.world.agents[payer]!.balance;
      const payeeBefore = runtime.state.world.agents[payee]!.balance;
      const treasuryBefore = runtime.state.world.treasury!;
      const moneyBefore = runtime.state.world.moneySupply;
      advanceTo(runtime, now + 60_000 + 1_000);
      expect(runtime.state.agreements!.obligations[enterprisePays.firstId]!.status).toBe(
        'fulfilled',
      );
      expect(runtime.state.agreements!.obligations[residentToEnterprise.firstId]!.status).toBe(
        'fulfilled',
      );
      expect(runtime.state.agreements!.obligations[publicPays.firstId]!.status).toBe('fulfilled');
      expect(runtime.state.agreements!.obligations[residentToPublic.firstId]!.status).toBe(
        'fulfilled',
      );
      expect(runtime.state.world.enterprises[firm.enterpriseId]!.balance).toBe(
        enterpriseBefore - 12_000 + 9_000,
      );
      expect(runtime.state.world.agents[payer]!.balance).toBe(payerBefore - 9_000 - 6_000);
      expect(runtime.state.world.agents[payee]!.balance).toBe(payeeBefore + 12_000 + 7_000);
      expect(runtime.state.world.treasury).toBe(treasuryBefore - 7_000 + 6_000);
      expect(runtime.state.world.moneySupply).toBe(moneyBefore);
      const settled = runtime.journal.commits.flatMap((c) => c.worldEvents ?? []);
      const settledRefs = settled
        .filter((e) => e.type === 'ResidentAgreementSettled')
        .map((e) => e.payload.ref);
      for (const id of [
        enterprisePays.firstId,
        residentToEnterprise.firstId,
        publicPays.firstId,
        residentToPublic.firstId,
      ])
        expect(settledRefs).toContain(id);
      expect(
        settled.some(
          (e) =>
            e.type === 'ResidentAgreementSettled' &&
            e.payload.ref === enterprisePays.firstId &&
            e.payload.transfers.some(
              (t) => t.from === enterpriseId && t.to === payee && t.amount === 12_000,
            ),
        ),
      ).toBe(true);
      expect(
        settled.some(
          (e) =>
            e.type === 'ResidentAgreementSettled' &&
            e.payload.ref === publicPays.firstId &&
            e.payload.transfers.some(
              (t) => t.from === 'public' && t.to === payee && t.amount === 7_000,
            ),
        ),
      ).toBe(true);
    },
  );

  test(
    'a legacy manifest without the recurring clause keeps the old household cost-share register and migrant daily cadence',
    { timeout: 120_000 },
    () => {
      const { runtime, root } = freshWithRoot({ legacy: true });
      expect(runtime.state.agreements).toBeDefined();
      const cohort = runtime.townDefinition.w3?.migrantLabor;
      if (cohort === undefined) throw new Error('missing-migrant-cohort');
      const visitor = `${cohort.cohortId}-0001`;
      const came = runtime.migrantInvoke(visitor, {
        requestId: 'legacy-migrant-come',
        operation: 'migrant.consider',
        payload: JSON.stringify({ decision: 'come' }),
      });
      expect(came.ok, came.error).toBe(true);
      const employer = adults(runtime)[0]!;
      const offered = invoke(
        runtime,
        employer,
        'feature.invoke',
        {
          operation: 'migrant.hire',
          payload: JSON.stringify({ visitorId: visitor, employerId: employer, wagePerDay: 80 }),
        },
        'legacy-migrant-offer',
      );
      expect(offered.ok, offered.error).toBe(true);
      const hired = runtime.migrantInvoke(visitor, {
        requestId: 'legacy-migrant-accept',
        operation: 'migrant.hire',
        payload: JSON.stringify({ visitorId: visitor, employerId: employer, wagePerDay: 80 }),
      });
      expect(hired.ok, hired.error).toBe(true);
      const agreement = Object.values(runtime.state.agreements!.agreements).find(
        (a) => a.status === 'accepted' && a.counterpartyId === visitor,
      )!;
      expect(agreement.legs.some((leg) => leg.kind === 'pay-every')).toBe(false);
      const walletBefore =
        readW3CityProjection(runtime.state.world)?.migrants?.[visitor]?.walletBalance ?? 0;
      advanceTo(runtime, DAY_MS + 1_000);
      expect(
        (readW3CityProjection(runtime.state.world)?.migrants?.[visitor]?.walletBalance ?? 0) -
          walletBefore,
      ).toBe(8_000);
      expect(
        readW3CityProjection(runtime.state.world)?.migrants?.[visitor]?.employments[0],
      ).toMatchObject({ settledDays: 1 });

      // Old household cost-share is still accepted when the feature is off, and refused when on.
      const newRuntime = fresh({ life: true });
      const oldRuntime = fresh({ life: true, legacy: true });
      const newCouple = Object.values(newRuntime.state.households?.partnerships ?? {})[0]!;
      const oldCouple = Object.values(oldRuntime.state.households?.partnerships ?? {})[0]!;
      expect(newCouple).toBeDefined();
      expect(oldCouple).toBeDefined();
      const costShare = (runtime: OpenSocietyRuntime, householdId: string, amount: number) => ({
        householdId,
        kind: 'cost-share',
        amount,
        dueAt: runtime.state.world.clock.now + DAY_MS,
        intervalMs: 7 * DAY_MS,
        share: 0.5,
      });
      const refused = invoke(
        newRuntime,
        newCouple.memberIds[0],
        'household.agree',
        costShare(newRuntime, newCouple.id, 300),
        'new-cost-share-refused',
      );
      expect(refused.ok).toBe(false);
      expect(refused.error).toBe('household-cost-share-retired');
      const acceptedOld = invoke(
        oldRuntime,
        oldCouple.memberIds[0],
        'household.agree',
        costShare(oldRuntime, oldCouple.id, 300),
        'old-cost-share-accepted',
      );
      expect(acceptedOld.ok, acceptedOld.error).toBe(true);

      // An archive written by the old manifest replays to the same state under that manifest.
      const live = digest(runtime.state);
      expect(runtime.journal.verifyFromGenesis().commits).toBe(runtime.state.revision);
      runtime.close();
      const reopened = new OpenSocietyRuntime(root);
      runtimes.push(reopened);
      expect(digest(reopened.state)).toBe(live);
      expect(reopened.journal.verifyFromGenesis().commits).toBe(reopened.state.revision);
    },
  );
});
