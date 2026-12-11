/**
 * W4.F: every one of the 37 W4 `feature.invoke` operations, called by a resident who could
 * plausibly use it, with one-field mutations of a plausible payload on the published
 * `metro-town-2024-v4`, refuses by name (nothing commits) or commits a fact the appliers accept.
 * No payload makes an operation throw, and BC1 (money held, vaults included, equals the supply to
 * the cent) and BC2 (each bank balances) hold after every commit.
 *
 * Evidence: mechanism (the resident entry's robustness to malformed calls). Every operation is
 * reached through the same dispatch the runtime uses.
 */
import { describe, expect, test } from 'vitest';
import { metroTownV4DefinitionFor } from '@aivilization/content/metro2024V4';
import { bankDepositAccountIdOf } from '@aivilization/credit';
import { applyWorldEvent, readW4MetroState, W4_EVENT_TYPES } from '@aivilization/world';
import { createTownManifest } from './runProfile';
import { bankingScriptRunner } from './banking/goldenHarness';
import { W4_OPERATION_NAMES } from './w4OperationCatalog';

const ODD: readonly unknown[] = [undefined, null, -1, 1.5, 'x', '', [], {}];

describe('W4 operations under one-field payload mutations', () => {
  test('refuse by name or commit; never throw; BC1 and BC2 hold', () => {
    const definition = metroTownV4DefinitionFor(500);
    const manifest = createTownManifest({ profile: 'metro-v4', simulationId: 'w4f-op-mutations' });
    const town = bankingScriptRunner(manifest);
    const bank = definition.w4!.banking!.bank!.openingBanks![0]!;
    const officer = bank.officerIds[0]!;
    const world = town.state.world;
    const metro = readW4MetroState(world)!;
    const [chainId, network] = Object.entries(metro.branches!).sort(([a], [b]) =>
      a.localeCompare(b),
    )[0]!;
    const branches = Object.values(network.branches).sort((a, b) => a.openedAt - b.openedAt);
    const chainOwner = String(world.enterprises[chainId]!.ownerAgentId);
    const [officeId, office] = Object.entries(metro.offices!)[0]!;
    const clerk = office.holderIds[0]!;
    const resident = Object.keys(world.agents)
      .sort()
      .find((id) => id !== officer && id !== chainOwner && id !== clerk)!;
    // Real instruments to aim at, so the mutations reach past the first refusal of each handler.
    const ok = (actor: string, operation: string, payload: Record<string, unknown>) => {
      const result = town.invoke(actor, operation, payload);
      expect(result.ok, `${operation}: ${result.reason}`).toBe(true);
      return result.data ?? {};
    };
    ok(resident, 'bank.deposit', { bankId: bank.bankId, amountCents: 50_000 });
    ok(officer, 'bank.rates.post', {
      bankId: bank.bankId,
      rates: [{ product: 'demand-deposit', rateBps: 50 }],
    });
    const loanOffer = ok(officer, 'bank.loan.offer', {
      bankId: bank.bankId,
      borrowerId: resident,
      principalCents: 300_000,
      rateBps: 400,
      termDays: 3_650,
      kind: 'mortgage',
    });
    const mortgage = ok(resident, 'bank.loan.accept', {
      bankId: bank.bankId,
      offerId: loanOffer['offerId'],
    });
    const pendingOffer = ok(officer, 'bank.loan.offer', {
      bankId: bank.bankId,
      borrowerId: resident,
      principalCents: 1_000,
      rateBps: 400,
      termDays: 30,
    });
    const term = ok(resident, 'bank.term.open', {
      bankId: bank.bankId,
      amountCents: 10_000,
      termDays: 30,
    });
    const facility = ok(officer, 'bank.window.draw', {
      bankId: bank.bankId,
      amountCents: 10_000,
      collateral: [{ kind: 'performing-mortgage', instrumentId: mortgage['loanId'] }],
      termDays: 7,
    });
    const assessment = Object.keys(metro.fiscal?.assessments ?? {})[0] ?? 'assessment-x';
    const place = branches[1]!.placeId;
    const base: Record<string, unknown> = {
      bankId: bank.bankId,
      toBankId: definition.w4!.banking!.bank!.openingBanks![1]!.bankId,
      holderId: resident,
      accountId: bankDepositAccountIdOf(bank.bankId, resident),
      toAccountId: bankDepositAccountIdOf(bank.bankId, resident),
      amountCents: 100,
      principalCents: 1_000,
      rateBps: 300,
      termDays: 30,
      borrowerId: resident,
      kind: 'loan',
      rates: [{ product: 'loan', rateBps: 400 }],
      offerId: pendingOffer['offerId'],
      loanId: mortgage['loanId'],
      termId: term['termId'],
      facilityId: facility['facilityId'],
      resolutionId: 'resolution-x',
      bidCents: 1,
      collateral: [{ kind: 'performing-mortgage', instrumentId: mortgage['loanId'] }],
      pledgeId: 'pledge-x',
      method: 'automatic-transfer',
      enterpriseId: chainId,
      name: 'x',
      premisesId: place,
      capitalCents: 1_000,
      fromDeposit: true,
      assessmentId: assessment,
      amount: 1,
      period: '2024-01',
      residentId: resident,
      tierId: 'clinic',
      toTierId: 'hospital',
      referralId: 'referral-x',
      episodeId: 'episode-x',
      placeId: place,
      branchId: branches[1]!.branchId,
      managerId: resident,
      fromBranchId: branches[0]!.branchId,
      toBranchId: branches[1]!.branchId,
      transferId: 'transfer-x',
      lines: [{ commodity: 'x', quantity: 1 }],
      line: 'x',
      officeId,
      districtId: office.districtId,
      act: 'bus-stop',
      subjectId: place,
      detail: 'x',
      payeeId: resident,
    };
    const actorOf = (operation: string) =>
      operation.startsWith('bank.') || operation === 'pledge.enforce'
        ? officer
        : operation.startsWith('branch.')
          ? chainOwner
          : operation.startsWith('district.')
            ? clerk
            : resident;
    const crashes: string[] = [];
    let refused = 0;
    let committed = 0;
    expect(W4_OPERATION_NAMES).toHaveLength(37);
    for (const operation of W4_OPERATION_NAMES) {
      const variants: Record<string, unknown>[] = [{}, base];
      for (const key of Object.keys(base))
        for (const odd of ODD) variants.push({ ...base, [key]: odd });
      for (const payload of variants) {
        const before = town.commits.length;
        try {
          const result = town.invoke(actorOf(operation), operation, payload);
          if (!result.ok) refused += 1;
          else if (town.commits.length > before) committed += 1;
        } catch (error) {
          crashes.push(`${operation} ${JSON.stringify(payload).slice(0, 80)}: ${String(error)}`);
        }
      }
    }
    // The same plausible calls by someone without the standing: refused, never thrown.
    for (const operation of W4_OPERATION_NAMES)
      for (const actor of [resident, officer, chainOwner, clerk]) {
        try {
          town.invoke(actor, operation, base);
        } catch (error) {
          crashes.push(`${operation} by ${actor}: ${String(error)}`);
        }
      }
    expect(crashes.slice(0, 5)).toEqual([]);
    expect(refused).toBeGreaterThan(5_000);
    expect(committed).toBeGreaterThan(0);
    // Out-of-order facts: every committed W4 fact applied onto the genesis world (where its
    // accounts, loans and networks do not exist yet) is refused by a named applier error or is
    // self-contained; none is silently half-applied with a crash.
    const w4Types = new Set<string>(W4_EVENT_TYPES);
    const facts = town.commits
      .flatMap((commit) => commit.worldEvents ?? [])
      .filter((event) => w4Types.has(event.type));
    expect(facts.length).toBeGreaterThan(10);
    const outOfOrder: string[] = [];
    for (const event of facts)
      try {
        applyWorldEvent(town.genesis.world, event);
      } catch (error) {
        if (!(error instanceof Error) || error instanceof TypeError) outOfOrder.push(String(error));
      }
    expect(outOfOrder).toEqual([]);
    for (const check of town.checks) {
      expect(check.moneyGapCents, `BC1 @${check.revision}`).toBe(0);
      expect(check.bankGapCents, `BC2 @${check.revision}`).toBe(0);
    }
  }, 120_000);
});
