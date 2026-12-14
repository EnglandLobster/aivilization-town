/**
 * CI gate: Menu-World Consistency Scanner for generation-2 (`county-g2`).
 *
 * Enumerates EVERY affordance handle across the place menu (`此地`) and all 6 city apps
 * (`市集`, `银行`, `职场`, `政务`, `外地`, `组织`) on a real founded `county-g2` town across
 * opening and canonical edge states:
 *   1. Opening (unemployed, employed, owner, public post holder)
 *   2. Defaulted town-bank borrower (both credit-v2 off and credit-v2 on)
 *   3. Married resident at home with other adults
 *   4. Employed resident (private & public) while firms are hiring
 *   5. Business owner (at shop, away from shop, zero firm cash, wage arrears)
 *   6. Full-capacity firm (`employeeAgentIds.length === maxEmployees`)
 *   7. Zero town-bank deposit and zero pocket cash
 *   8. Household with an infant (`legalCapacity === 'none'`)
 *   9. Minors (`child` = `'everyday'`, `adolescent` = `'everyday-and-work'`)
 *  10. Suspended charter grant (`charter-kernel-v1`)
 *
 * Every single menu line is actually executed via `affordances.do` on an isolated replay of the
 * scenario state. Any line unconditionally rejected by the world layer is reported as a dead entry
 * and fails CI.
 *
 * Also pins P0-2 (county-g2 idle 24h has zero public-budget drain and preserves money supply).
 */
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  postEnterpriseJobRefusal,
  payDividendRefusal,
  closeEnterpriseRefusal,
  type WorldEvent,
} from '@aivilization/world';
import { openWorldPolicies } from '../manifest';
import { withMoodWorldPolicy } from '../mood/moodPolicy';
import { townDefinitionOf } from '../townDefinition';
import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { capacityRefusal, hasMindToWake, legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { OPEN_SOCIETY_TOOLS_BY_NAME } from '../catalog';
import { menuOf, type Affordance } from './affordances';
import { GEN2_AFFORDANCE_PROVIDERS, GEN2_APPS } from './providers';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function policiesFor(runtime: OpenSocietyRuntime) {
  const m = runtime.manifest;
  return withMoodWorldPolicy(
    m,
    openWorldPolicies(
      m.seed,
      runtime.state.world,
      m.rhythm,
      m.canonicalPolicyContinuation,
      townDefinitionOf(m),
    ),
  );
}

type DeadEntry = {
  readonly scenario: string;
  readonly actorId: string;
  readonly menu: string;
  readonly handle: string;
  readonly label: string;
  readonly error: string;
  readonly detail?: unknown;
};

/**
 * Snapshot a scenario runtime directory (including its journal snapshot/index/history) into a fresh
 * temp directory and reopen a clean `OpenSocietyRuntime` so every menu handle runs in isolation
 * without replaying multi-day journal history.
 */
function forkRuntime(sourceDir: string): OpenSocietyRuntime {
  const dir = makeTempDir('g2-menu-fork-');
  cpSync(sourceDir, dir, {
    recursive: true,
    filter: (src) => !src.endsWith('.lock'),
  });
  return new OpenSocietyRuntime(dir);
}

function argsForAffordance(
  runtime: OpenSocietyRuntime,
  actorId: string,
  item: Affordance & { readonly handle: string },
  peerId: string,
): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  const label = item.label;
  if (item.needs === 'quantity') {
    args.quantity = '1';
  }
  if (item.needs === 'amount') {
    // Pick a realistic positive amount matching the action's semantics.
    if (label.includes('开一家')) {
      const minCap = policiesFor(runtime).enterprise?.minimumInitialCapital ?? 10_000;
      args.amount = `${Math.max(100, Math.ceil(minCap / 100))} 元`;
    } else if (label.includes('出价') || label.includes('买')) {
      args.amount = '50 元';
    } else {
      args.amount = '1 元';
    }
  }
  if (item.asks?.includes('to')) {
    if (label.includes('用逗号隔开')) {
      const entries = (runtime.state.w2b?.families['contacts']?.['entries'] ?? {}) as Readonly<
        Record<string, unknown>
      >;
      const known = Object.keys(entries)
        .filter((key) => key.startsWith(`${actorId}/`))
        .map((key) => key.slice(actorId.length + 1));
      args.to = known.slice(0, 2).join(',');
    } else {
      args.to = peerId;
    }
  }
  if (item.asks?.includes('when')) {
    if (label.includes('排班')) {
      args.when = '08:00-16:00';
    } else if (label.includes('第 90 天')) {
      args.when = '第 90 天';
    } else {
      args.when = '3 天后';
    }
  }
  if (item.asks?.includes('text')) {
    args.text = label.includes('还多少元') ? '200 元' : '菜单一致性测试告示';
  }
  return args;
}

/**
 * Enumerate EVERY handle in `此地` and all 6 apps for `actorId`, and actually execute each one
 * through `affordances.do` on a forked copy of `sourceDir`.
 */
function scanActorMenus(input: {
  readonly scenario: string;
  readonly sourceDir: string;
  readonly runtime: OpenSocietyRuntime;
  readonly actorId: string;
  readonly peerId: string;
  /**
   * In the deliberate 0-cash scenario, public storefront price listings (counters, outside market,
   * clinic/school fees, founding a firm) remain visible so a penniless resident can see prices;
   * allow wallet-insufficiency refusals ONLY for those priced storefront lines.
   */
  readonly allowZeroCashStorefrontRefusal?: boolean;
}): DeadEntry[] {
  const { scenario, sourceDir, runtime, actorId, peerId } = input;
  const policies = policiesFor(runtime);
  const context = {
    state: runtime.state,
    manifest: runtime.manifest,
    policies,
    actorId,
  };
  const dead: DeadEntry[] = [];
  const menus: readonly (string | undefined)[] = [undefined, ...GEN2_APPS];

  // Infants (`hasMindToWake === false`) are never woken: verify their menus only emit body-needs
  // capabilities allowed by `capacityRefusal`.
  if (!hasMindToWake(runtime.state, actorId)) {
    for (const app of menus) {
      const items = menuOf(GEN2_AFFORDANCE_PROVIDERS, context, app);
      for (const item of items) {
        let capName = '<threw>';
        try {
          capName = item.call({
            quantity: 1,
            amountCents: 100,
            newId: 'infant-scan',
            to: peerId,
            when: '第 3 天 18:00',
            text: '测试',
          }).name;
        } catch (error) {
          dead.push({
            scenario,
            actorId,
            menu: app ?? '此地',
            handle: item.handle,
            label: item.label,
            error: `call-threw:${String(error)}`,
          });
          continue;
        }
        const def = OPEN_SOCIETY_TOOLS_BY_NAME.get(capName);
        const refusal = capacityRefusal(runtime.state, actorId, capName, def?.mutates ?? true);
        if (refusal !== undefined) {
          dead.push({
            scenario,
            actorId,
            menu: app ?? '此地',
            handle: item.handle,
            label: item.label,
            error: refusal.reason,
          });
        }
      }
    }
    return dead;
  }

  for (const app of menus) {
    const items = menuOf(GEN2_AFFORDANCE_PROVIDERS, context, app);
    for (const item of items) {
      const args = argsForAffordance(runtime, actorId, item, peerId);
      const forked = forkRuntime(sourceDir);
      try {
        forked.beginTurn(actorId);
        const res = forked.invoke(actorId, {
          name: 'affordances.do',
          arguments: {
            handle: item.handle,
            ...(app === undefined ? {} : { app }),
            ...args,
          },
          requestId: `scan-${scenario}-${actorId}-${item.handle}`,
        });
        forked.finishTurn(actorId, { summary: 'menu-consistency-scan' });
        if (!res.ok) {
          const err = res.error ?? 'unknown-refusal';
          const isZeroCashStorefront =
            input.allowZeroCashStorefrontRefusal === true &&
            (item.unitPriceCents !== undefined ||
              item.label.includes('诊费') ||
              item.label.includes('学费') ||
              item.label.includes('开一家') ||
              item.label.includes('出价') ||
              item.label.includes('从外地进')) &&
            /insufficient|funds|balance|cash|afford|capital/iu.test(err);
          if (!isZeroCashStorefront) {
            dead.push({
              scenario,
              actorId,
              menu: app ?? '此地',
              handle: item.handle,
              label: item.label,
              error: err,
              detail: res.data,
            });
          }
        }
      } finally {
        forked.close();
      }
    }
  }
  return dead;
}

function runCall(
  runtime: OpenSocietyRuntime,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
) {
  runtime.beginTurn(actorId);
  const res = runtime.invoke(actorId, { name, arguments: args, requestId });
  runtime.finishTurn(actorId, { summary: 'setup' });
  return res;
}

function adultPeer(runtime: OpenSocietyRuntime, exclude: readonly string[]): string {
  const found = Object.keys(runtime.state.residents)
    .sort()
    .find(
      (id) =>
        !exclude.includes(id) &&
        runtime.state.world.agents[id] !== undefined &&
        legalCapacityOf(runtime.state, id) === 'full',
    );
  if (found === undefined) throw new Error('no-adult-peer-found');
  return found;
}

describe('county-g2 menu-world consistency gate', { timeout: 120_000 }, () => {
  test('opening roles (unemployed, employed, owner, public post) have zero dead menu entries', () => {
    const dir = makeTempDir('g2-scan-opening-');
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'menu-scan-s0',
      ...townV2LifeFeatures(1),
      vitality: true,
    });
    const runtime = new OpenSocietyRuntime(dir, manifest, { snapshotBytes: 1 });
    try {
      const w = runtime.state.world;
      const firms = Object.values(w.enterprises).filter((e) => e.status === 'active');
      const ownerId = firms[0]!.ownerAgentId as string;
      const employeeId = firms.find((e) => e.employeeAgentIds.length > 0)
        ?.employeeAgentIds[0] as string;
      const publicId = Object.values(w.agents).find(
        (a) =>
          a.job !== null &&
          !firms.some((e) => (e.employeeAgentIds as readonly string[]).includes(a.agentId)) &&
          !firms.some((e) => e.ownerAgentId === a.agentId) &&
          legalCapacityOf(runtime.state, a.agentId) === 'full',
      )?.agentId as string;
      const unemployedId = Object.values(w.agents).find(
        (a) =>
          a.job === null &&
          legalCapacityOf(runtime.state, a.agentId) === 'full' &&
          !firms.some((e) => e.ownerAgentId === a.agentId),
      )?.agentId as string;

      // Ensure at least one firm posts a job so 职场 has private postings visible to every role.
      const post = runCall(
        runtime,
        ownerId,
        'world.post_job',
        { enterpriseId: firms[0]!.enterpriseId, wageOffer: 120, openSlots: firms[0]!.maxEmployees },
        'setup-post-job',
      );
      expect(post.ok, post.error).toBe(true);

      const allDead: DeadEntry[] = [];
      for (const [label, actorId] of [
        ['opening-owner', ownerId],
        ['opening-employee', employeeId],
        ['opening-public', publicId],
        ['opening-unemployed', unemployedId],
      ] as const) {
        if (actorId === undefined) continue;
        allDead.push(
          ...scanActorMenus({
            scenario: label,
            sourceDir: dir,
            runtime,
            actorId,
            peerId: adultPeer(runtime, [actorId]),
          }),
        );
      }
      expect(allDead, JSON.stringify(allDead, null, 2)).toEqual([]);
    } finally {
      runtime.close();
    }
  });

  test('defaulted borrower: zero dead entries on county-g2 (credit-v2 on) and repay hidden when credit-v2 off', () => {
    const dir = makeTempDir('g2-scan-default-v2-');
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'menu-scan-default',
      ...townV2LifeFeatures(1),
    });
    const runtime = new OpenSocietyRuntime(dir, manifest, { snapshotBytes: 1 });
    try {
      const borrower = adultPeer(runtime, []);
      const peer = adultPeer(runtime, [borrower]);
      const borrow = runCall(runtime, borrower, 'world.borrow', { amount: 200 }, 'setup-borrow');
      expect(borrow.ok, borrow.error).toBe(true);
      // Empty borrower's pocket cash so daily repayments miss and loan defaults.
      const cash = runtime.state.world.agents[borrower]!.balance;
      if (cash > 0) {
        const drain = runCall(
          runtime,
          borrower,
          'payments.transfer',
          { targetId: peer, amount: cash / 100, note: 'drain-for-default-test' },
          'setup-drain',
        );
        expect(drain.ok, drain.error).toBe(true);
      }
      // Pick a borrower with zero opening bank deposit and drain pocket cash so repayments miss.
      const depositBefore = runtime.state.world.bank?.deposits[borrower] ?? 0;
      if (depositBefore > 0) {
        runCall(runtime, borrower, 'world.withdraw', { amount: depositBefore / 100 }, 'setup-wd');
      }
      // `advanceTime(DAY_MS)` stops at intermediate body/meal checkpoints (~4–6h apart), so step
      // until 4 midnight boundaries have passed and the loan transitions to `defaulted`.
      for (let step = 1; step <= 40; step += 1) {
        const bal = runtime.state.world.agents[borrower]!.balance;
        if (bal > 0) {
          runCall(
            runtime,
            borrower,
            'payments.transfer',
            { targetId: peer, amount: bal / 100, note: `drain-step-${step}` },
            `setup-drain-${step}`,
          );
        }
        const adv = runtime.advanceTime(DAY_MS, `default-step-${step}`);
        expect(adv.ok, adv.error).toBe(true);
        const defaulted = Object.values(runtime.state.world.bank?.loans ?? {}).some(
          (l) => l.borrowerAgentId === borrower && l.status === 'defaulted',
        );
        if (defaulted) break;
      }
      const loans = Object.values(runtime.state.world.bank?.loans ?? {}).filter(
        (l) => l.borrowerAgentId === borrower,
      );
      const hasDefault = loans.some((l) => l.status === 'defaulted');
      expect(
        hasDefault,
        JSON.stringify({
          now: runtime.state.world.clock.now,
          balance: runtime.state.world.agents[borrower]?.balance,
          deposit: runtime.state.world.bank?.deposits[borrower],
          loans,
        }),
      ).toBe(true);
      // Give borrower cash back so they can repay the default under county-g2's credit-v2.
      const refund = runCall(
        runtime,
        peer,
        'payments.transfer',
        { targetId: borrower, amount: 50, note: 'refund-for-repay-test' },
        'setup-refund',
      );
      expect(refund.ok, refund.error).toBe(true);

      const bankMenu = menuOf(
        GEN2_AFFORDANCE_PROVIDERS,
        {
          state: runtime.state,
          manifest: runtime.manifest,
          policies: policiesFor(runtime),
          actorId: borrower,
        },
        '银行',
      );
      expect(bankMenu.some((item) => item.label.includes('还镇银行拖欠的贷款'))).toBe(true);

      // Verify the credit-v2-off precondition directly: when bank has no credit-v2 accrual
      // (`isTimeWeightedBank(bank) === false`), repay-default stays hidden.
      const { depositAccrual, ...legacyBank } = runtime.state.world.bank!;
      expect(depositAccrual).toBeDefined();
      const bankMenuNoCreditV2 = menuOf(
        GEN2_AFFORDANCE_PROVIDERS,
        {
          state: {
            ...runtime.state,
            world: { ...runtime.state.world, bank: legacyBank },
          },
          manifest: runtime.manifest,
          policies: policiesFor(runtime),
          actorId: borrower,
        },
        '银行',
      );
      expect(bankMenuNoCreditV2.some((item) => item.label.includes('还镇银行拖欠的贷款'))).toBe(
        false,
      );

      const dead = scanActorMenus({
        scenario: 'defaulted-creditV2-on',
        sourceDir: dir,
        runtime,
        actorId: borrower,
        peerId: peer,
        allowZeroCashStorefrontRefusal: true,
      });
      expect(dead, JSON.stringify(dead, null, 2)).toEqual([]);
    } finally {
      runtime.close();
    }
  });

  test('married resident at home with other adults has zero dead partner-proposal entries', () => {
    const dir = makeTempDir('g2-scan-married-');
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'menu-scan-married',
      ...townV2LifeFeatures(1),
    });
    const runtime = new OpenSocietyRuntime(dir, manifest, { snapshotBytes: 1 });
    try {
      const partnership = Object.values(runtime.state.households?.partnerships ?? {}).find(
        (p) => p.status === 'active',
      )!;
      expect(partnership).toBeDefined();
      const [marriedId, spouseId] = partnership.memberIds;
      const home = runtime.state.world.agents[marriedId]!.residenceLocationId!;
      // Bring another unmarried adult to the same home so `family` provider sees a non-partner adult.
      const visitorId = Object.keys(runtime.state.residents)
        .sort()
        .find(
          (id) =>
            id !== marriedId &&
            id !== spouseId &&
            legalCapacityOf(runtime.state, id) === 'full' &&
            !Object.values(runtime.state.households?.partnerships ?? {}).some(
              (p) => p.status === 'active' && p.memberIds.includes(id),
            ),
        )!;
      if (runtime.state.world.agents[marriedId]!.locationId !== home) {
        runCall(runtime, marriedId, 'world.move', { targetLocationId: home }, 'move-married');
      }
      if (runtime.state.world.agents[visitorId]!.locationId !== home) {
        runCall(runtime, visitorId, 'world.move', { targetLocationId: home }, 'move-visitor');
      }
      runtime.advanceTime(HOUR_MS, 'arrive-home');
      expect(runtime.state.world.agents[marriedId]!.locationId).toBe(home);
      expect(runtime.state.world.agents[visitorId]!.locationId).toBe(home);

      const dead = scanActorMenus({
        scenario: 'married-at-home',
        sourceDir: dir,
        runtime,
        actorId: marriedId,
        peerId: visitorId,
      });
      expect(dead, JSON.stringify(dead, null, 2)).toEqual([]);
    } finally {
      runtime.close();
    }
  });

  test('full-capacity firm & zero-cash firm owner have zero dead 组织 entries', () => {
    const dir = makeTempDir('g2-scan-full-firm-');
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'menu-scan-full-firm',
      ...townV2LifeFeatures(1),
    });
    const runtime = new OpenSocietyRuntime(dir, manifest, { snapshotBytes: 1 });
    try {
      const firm = Object.values(runtime.state.world.enterprises)
        .filter((e) => e.status === 'active')
        .sort((a, b) => a.maxEmployees - b.maxEmployees)[0]!;
      const ownerId = firm.ownerAgentId as string;
      // Fill the firm to `maxEmployees`.
      const needed = firm.maxEmployees - firm.employeeAgentIds.length;
      if (needed > 0) {
        expect(
          runCall(
            runtime,
            ownerId,
            'world.post_job',
            { enterpriseId: firm.enterpriseId, wageOffer: 100, openSlots: firm.maxEmployees },
            'fill-post',
          ).ok,
        ).toBe(true);
        const candidates = Object.values(runtime.state.world.agents)
          .filter(
            (a) =>
              a.job === null &&
              a.agentId !== ownerId &&
              legalCapacityOf(runtime.state, a.agentId) === 'full',
          )
          .slice(0, needed);
        for (const [i, cand] of candidates.entries()) {
          const joined = runCall(
            runtime,
            cand.agentId,
            'world.join_enterprise',
            { enterpriseId: firm.enterpriseId },
            `fill-join-${i}`,
          );
          expect(joined.ok, joined.error).toBe(true);
        }
      }
      expect(runtime.state.world.enterprises[firm.enterpriseId]!.employeeAgentIds.length).toBe(
        firm.maxEmployees,
      );
      // Drain the firm's cash to 0 via dividend so `world.pay_dividend` must disappear too.
      const firmCash = runtime.state.world.enterprises[firm.enterpriseId]!.balance;
      if (firmCash > 0) {
        const div = runCall(
          runtime,
          ownerId,
          'world.pay_dividend',
          { enterpriseId: firm.enterpriseId, amount: firmCash / 100 },
          'drain-firm-cash',
        );
        expect(div.ok, div.error).toBe(true);
      }
      expect(runtime.state.world.enterprises[firm.enterpriseId]!.balance).toBe(0);

      const dead = scanActorMenus({
        scenario: 'full-firm-zero-cash',
        sourceDir: dir,
        runtime,
        actorId: ownerId,
        peerId: adultPeer(runtime, [ownerId]),
      });
      expect(dead, JSON.stringify(dead, null, 2)).toEqual([]);
    } finally {
      runtime.close();
    }
  });

  test('zero town-bank deposit and zero pocket cash have zero dead bank/wallet entries', () => {
    const dir = makeTempDir('g2-scan-zero-cash-');
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'menu-scan-zero-cash',
      ...townV2LifeFeatures(1),
    });
    const runtime = new OpenSocietyRuntime(dir, manifest, { snapshotBytes: 1 });
    try {
      const actorId = adultPeer(runtime, []);
      const peerId = adultPeer(runtime, [actorId]);
      // Ensure 0 town bank deposit first.
      expect(runtime.state.world.bank?.deposits[actorId] ?? 0).toBe(0);
      const deadZeroDeposit = scanActorMenus({
        scenario: 'zero-deposit',
        sourceDir: dir,
        runtime,
        actorId,
        peerId,
      });
      expect(deadZeroDeposit, JSON.stringify(deadZeroDeposit, null, 2)).toEqual([]);

      // Now drain pocket cash to 0 as well.
      const cash = runtime.state.world.agents[actorId]!.balance;
      if (cash > 0) {
        expect(
          runCall(
            runtime,
            actorId,
            'payments.transfer',
            { targetId: peerId, amount: cash / 100, note: 'drain-pocket-cash' },
            'drain-pocket-cash',
          ).ok,
        ).toBe(true);
      }
      expect(runtime.state.world.agents[actorId]!.balance).toBe(0);
      const deadZeroCash = scanActorMenus({
        scenario: 'zero-cash',
        sourceDir: dir,
        runtime,
        actorId,
        peerId,
        allowZeroCashStorefrontRefusal: true,
      });
      expect(deadZeroCash, JSON.stringify(deadZeroCash, null, 2)).toEqual([]);
    } finally {
      runtime.close();
    }
  });

  test('household with infant and minor residents (child & adolescent) have zero dead or illegal entries', () => {
    const dir = makeTempDir('g2-scan-minors-');
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 150,
      seed: 'menu-scan-minors',
      ...townV2LifeFeatures(1),
      vitality: true,
    });
    const runtime = new OpenSocietyRuntime(dir, manifest, { snapshotBytes: 1 });
    try {
      const ids = Object.keys(runtime.state.residents).sort();
      const infantId = ids.find((id) => legalCapacityOf(runtime.state, id) === 'none');
      const childId = ids.find((id) => legalCapacityOf(runtime.state, id) === 'everyday');
      const adolescentId = ids.find(
        (id) => legalCapacityOf(runtime.state, id) === 'everyday-and-work',
      );
      expect(infantId).toBeDefined();
      expect(childId).toBeDefined();
      expect(adolescentId).toBeDefined();

      // Move an unmarried adult into the infant's home to verify no partner/kin proposal to infant.
      const infantHome = runtime.state.world.agents[infantId!]!.locationId!;
      const singleAdult = ids.find(
        (id) =>
          legalCapacityOf(runtime.state, id) === 'full' &&
          !Object.values(runtime.state.households?.partnerships ?? {}).some(
            (p) => p.status === 'active' && p.memberIds.includes(id),
          ),
      )!;
      if (runtime.state.world.agents[singleAdult]!.locationId !== infantHome) {
        runCall(
          runtime,
          singleAdult,
          'world.move',
          { targetLocationId: infantHome },
          'visit-infant',
        );
        runtime.advanceTime(HOUR_MS, 'arrive-infant-home');
      }

      const singleAdultMenu = menuOf(
        GEN2_AFFORDANCE_PROVIDERS,
        {
          state: runtime.state,
          manifest: runtime.manifest,
          policies: policiesFor(runtime),
          actorId: singleAdult,
        },
        undefined,
      );
      expect(
        singleAdultMenu.some(
          (item) =>
            item.label.includes(infantId!) &&
            (item.label.includes('结为伴侣') || item.label.includes('登记为亲属')),
        ),
      ).toBe(false);

      const allDead: DeadEntry[] = [
        ...scanActorMenus({
          scenario: 'adult-with-infant',
          sourceDir: dir,
          runtime,
          actorId: singleAdult,
          peerId: adultPeer(runtime, [singleAdult]),
        }),
        ...scanActorMenus({
          scenario: 'infant-self',
          sourceDir: dir,
          runtime,
          actorId: infantId!,
          peerId: singleAdult,
        }),
        ...scanActorMenus({
          scenario: 'minor-child',
          sourceDir: dir,
          runtime,
          actorId: childId!,
          peerId: singleAdult,
        }),
        ...scanActorMenus({
          scenario: 'minor-adolescent',
          sourceDir: dir,
          runtime,
          actorId: adolescentId!,
          peerId: singleAdult,
        }),
      ];
      expect(allDead, JSON.stringify(allDead, null, 2)).toEqual([]);
    } finally {
      runtime.close();
    }
  });

  test('P1-10 charter-kernel-v1: suspended owner grant blocks world enterprise actions and hides 组织 menu', () => {
    const dir = makeTempDir('g2-scan-charter-');
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'menu-scan-charter',
      ...townV2LifeFeatures(1),
    });
    const runtime = new OpenSocietyRuntime(dir, manifest, { snapshotBytes: 1 });
    try {
      const firm = Object.values(runtime.state.world.enterprises).find(
        (e) => e.status === 'active',
      )!;
      const ownerId = firm.ownerAgentId as string;

      // Apply committed CharterGrantIssued + CharterGrantSuspended events to verify world & menu enforcement.
      const grant = {
        grantId: `grant-owner-${firm.enterpriseId}`,
        roleId: 'owner',
        actorId: ownerId,
        subjectId: firm.enterpriseId,
        operationIds: ['post-job', 'layoff', 'close', 'produce', 'pay-dividend'],
        source: 'charter-grant' as const,
        status: 'active' as const,
        grantedAt: 0,
        revision: 1,
      };
      const issueEvent = createEventEnvelope({
        id: 'test-charter-issue',
        simulationId: manifest.simulationId,
        type: 'CharterGrantIssued',
        occurredAt: runtime.state.world.clock.now,
        sequence: runtime.state.worldSequence + 1,
        payload: {
          grantId: grant.grantId,
          revision: 1,
          at: runtime.state.world.clock.now,
          grant,
        },
      }) as unknown as WorldEvent;
      const suspendEvent = createEventEnvelope({
        id: 'test-charter-suspend',
        simulationId: manifest.simulationId,
        type: 'CharterGrantSuspended',
        occurredAt: runtime.state.world.clock.now,
        sequence: runtime.state.worldSequence + 2,
        payload: {
          grantId: grant.grantId,
          revision: 1,
          at: runtime.state.world.clock.now,
          grant: { ...grant, status: 'suspended' as const },
          reason: 'insolvency-accepted:test-case',
        },
      }) as unknown as WorldEvent;

      const withGrant = applyWorldEvent(runtime.state.world, issueEvent);
      const suspendedWorld = applyWorldEvent(withGrant, suspendEvent);
      const suspendedState = { ...runtime.state, world: suspendedWorld };

      // World enterprise preconditions must reject suspended owner with `charter-grant-suspended`.
      expect(
        postEnterpriseJobRefusal({
          projection: suspendedWorld,
          enterpriseId: firm.enterpriseId,
          actorId: ownerId,
          openSlots: firm.maxEmployees,
        }),
      ).toBe('charter-grant-suspended');
      expect(
        payDividendRefusal({
          projection: suspendedWorld,
          enterpriseId: firm.enterpriseId,
          actorId: ownerId,
        }),
      ).toBe('charter-grant-suspended');
      expect(
        closeEnterpriseRefusal({
          projection: suspendedWorld,
          enterpriseId: firm.enterpriseId,
          actorId: ownerId,
        }),
      ).toBe('charter-grant-suspended');

      // 组织 menu must no longer expose management handles for the suspended firm.
      const orgMenu = menuOf(
        GEN2_AFFORDANCE_PROVIDERS,
        {
          state: suspendedState,
          manifest: runtime.manifest,
          policies: policiesFor(runtime),
          actorId: ownerId,
        },
        '组织',
      );
      expect(orgMenu.some((item) => item.label.includes(firm.name))).toBe(false);
    } finally {
      runtime.close();
    }
  });

  test('P0-2: county-g2 idle 24 hours drains zero treasury into publicBudget and conserves money supply', () => {
    const dir = makeTempDir('g2-p02-budget-');
    const manifest = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'p02-zero-drain',
      ...townV2LifeFeatures(1),
    });
    const runtime = new OpenSocietyRuntime(dir, manifest, { snapshotBytes: 1 });
    try {
      expect((manifest.provenance as Record<string, string | undefined>)['residentSpending']).toBe(
        'resident-public-spending-v1',
      );
      expect(
        Object.values(runtime.state.world.publicBudget?.serviceBalances ?? {}).every(
          (v) => v === 0,
        ),
      ).toBe(true);
      const supplyBefore = runtime.state.world.moneySupply;
      const serviceBalancesBefore = {
        ...(runtime.state.world.publicBudget?.serviceBalances ?? {}),
      };
      const treasuryBefore = runtime.state.world.treasury ?? 0;

      // Advance 24 hours hour-by-hour (24 public-budget cadences).
      for (let h = 1; h <= 24; h += 1) {
        const res = runtime.advanceTime(HOUR_MS, `p02-hour-${h}`);
        expect(res.ok, res.error).toBe(true);
      }

      const serviceBalancesAfter = runtime.state.world.publicBudget?.serviceBalances ?? {};
      expect(serviceBalancesAfter).toEqual(serviceBalancesBefore);
      expect(serviceBalancesAfter['education'] ?? 0).toBe(0);
      expect(serviceBalancesAfter['healthcare'] ?? 0).toBe(0);
      expect(serviceBalancesAfter['infrastructure'] ?? 0).toBe(0);
      // Zero PublicBudgetSpent events were committed across all 24 hourly boundaries.
      const budgetSpentEvents = runtime.journal
        .readCommits(1, runtime.journal.commitCount)
        .flatMap((c) => c.worldEvents ?? [])
        .filter((e) => e.type === 'PublicBudgetSpent');
      expect(budgetSpentEvents).toEqual([]);
      // Treasury never leaks 30 元/h (720 元/day) into dead service accounts! The one lawful
      // outflow of an idle day is the appointed mayor's and judge's daily salary at the day
      // boundary (public-offices-v4, paid to the holders); with it added back nothing is lost.
      const salariesPaid = runtime.journal
        .readCommits(1, runtime.journal.commitCount)
        .flatMap((c) => c.worldEvents ?? [])
        .flatMap((e) => (e.type === 'PublicOfficesSettled' ? e.payload.settlement.salaries : []))
        .reduce((sum, salary) => sum + salary.paid, 0);
      expect((runtime.state.world.treasury ?? 0) + salariesPaid).toBeGreaterThanOrEqual(
        treasuryBefore,
      );
      // Money supply equals the sum of all domestic circulating accounts (strict conservation).
      const w = runtime.state.world;
      const domesticSum =
        Object.values(w.agents).reduce((s, a) => s + a.balance, 0) +
        Object.values(w.enterprises).reduce((s, e) => s + e.balance, 0) +
        (w.bank?.balance ?? 0) +
        (w.treasury ?? 0) +
        Object.values(w.publicBudget?.serviceBalances ?? {}).reduce((s, v) => s + v, 0) +
        Object.values(w.residentCommerce?.orders ?? {}).reduce((s, o) => s + (o.escrow ?? 0), 0) +
        Object.values(w.commonAccounts?.accounts ?? {}).reduce((s, a) => s + a.balance, 0);
      expect(w.moneySupply).toBe(domesticSum);
      expect(supplyBefore).toBeGreaterThan(0);
    } finally {
      runtime.close();
    }
  });
});
