import { stableJson } from './journal';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';

/**
 * Phase B end to end through the resident commands on the default one-district `town-v2` town:
 * a nurse on duty and a treated patient, an enterprise sale, a one-step counter sale, the price
 * comparison order, a directional outside trade, a published tax taking effect, a roll-call wake,
 * a two-district town and a reopen replay. Scripted evidence only (`脚本`).
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
const STORAGE = { segmentBytes: 16 * 1024, snapshotBytes: 1 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'town-v2-phase-b-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

type Ids = [string, string, string, string, string, string, string, string];

function town(count = 8, districts?: number) {
  const root = directory();
  const manifest = createTownManifest({
    profile: 'town-v2',
    count,
    ...(districts === undefined ? {} : { districts }),
  });
  const runtime = new OpenSocietyRuntime(root, manifest, STORAGE);
  clean.push(() => runtime.close());
  const ids = manifest.residents.map((x) => x.id) as Ids;
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const v = runtime.invoke(actor, { name, arguments: args, requestId: `pb-${++n}` });
    runtime.finishTurn(actor, { summary: 'Phase B integration test only' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v.data as Record<string, unknown>;
  };
  const refused = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name} should be refused`).toBe(false);
    return v.error ?? '';
  };
  const advance = (ms: number, why: string) => {
    const v = runtime.advanceTime(ms, `${why}-${runtime.state.revision}`);
    expect(v.ok, v.error).toBe(true);
  };
  const advanceTo = (at: number, why = 'advance') => {
    let guard = 0;
    while (runtime.state.world.clock.now < at) {
      if (++guard > 50) throw Error('advance-to-too-many-steps');
      advance(Math.min(DAY, at - runtime.state.world.clock.now), `${why}-${guard}`);
    }
  };
  return { root, manifest, r: runtime, ids, call, ok, refused, advance, advanceTo };
}

/** Move both residents to a common place and wait out the journey. */
function gather(t: ReturnType<typeof town>, ids: readonly string[], at = 'market') {
  for (const id of ids)
    if (t.r.state.world.agents[id]!.locationId !== at)
      t.ok(id, 'world.move', { targetLocationId: at });
  t.advanceTo(t.r.state.world.clock.now + 2 * HOUR, 'gather');
  for (const id of ids) expect(t.r.state.world.agents[id]!.locationId).toBe(at);
}

test('phase B runs in the default one-district town-v2 through resident commands', () => {
  const t = town();
  const [nurse, patient, owner, buyer, seller, secondBuyer, mayor, voter] = t.ids;

  // The town's first election closes at the end of day one; stand and vote before it.
  // The treasurer's office holds `set-tax` in the v0 roster.
  t.ok(mayor, 'governance.stand', { office: 'treasurer', statement: 'I stand to set the tax.' });
  for (const id of [mayor, voter, nurse, patient, buyer])
    t.ok(id, 'governance.elect', { office: 'treasurer', candidate: mayor });

  // F. A closing vote wakes the residents who have not acted, through the roll call. This runs
  // before day one's election calls so each resident's daily allowance is still free.
  const openingStatus = t.ok(mayor, 'governance.status', {}) as {
    currentPolicyRevision: number;
    enacted: { tax: Record<string, unknown> };
  };
  const openingTax = openingStatus.enacted.tax as {
    neutralRate: number;
    incomeTaxBrackets: { upToAmount: number | null; rate: number }[];
    tradeTaxRate: number;
    dividendTaxRate?: number;
  };
  t.ok(mayor, 'governance.propose', {
    id: 'phase-b-vote',
    action: {
      kind: 'set-tax',
      expectedRevision: openingStatus.currentPolicyRevision,
      terms: {
        neutralRate: openingTax.neutralRate,
        incomeTaxBrackets: openingTax.incomeTaxBrackets,
        tradeTaxRate: openingTax.tradeTaxRate,
        ...(openingTax.dividendTaxRate === undefined
          ? {}
          : { dividendTaxRate: openingTax.dividendTaxRate }),
      },
    },
    text: 'Keep the tax as it is.',
    closesAt: t.r.state.world.clock.now + 6 * HOUR,
    expectedProcedureRevision: t.r.state.world.publicGovernance!.authority.procedureRevision,
  });
  t.advance(1000, 'roll-call');
  const rollCall = t.r.state.governanceRollCall!.state;
  expect(rollCall.called['vote:phase-b-vote']).toBe(true);
  expect(Object.keys(rollCall.recent).length).toBeGreaterThan(0);

  // A. The nurse takes a public post at the clinic and works; the patient is treated there.
  // The v0 Nurse rung asks for one Pure Silicon; buy it before applying.
  t.ok(nurse, 'world.trade', { side: 'buy', commodityName: 'Pure Silicon', quantity: 1 });
  t.advance(300_000, 'prerequisite-bought');
  t.ok(nurse, 'world.apply_job', { occupationName: 'Nurse' });
  // The hiring cycle fills the opening at its boundary.
  t.advanceTo(DAY, 'hiring-cycle');
  expect(t.r.state.world.agents[nurse]!.job).toBe('Nurse');
  t.ok(nurse, 'world.move', { targetLocationId: 'clinic' });
  t.advanceTo(t.r.state.world.clock.now + 2 * HOUR, 'nurse-arrives');
  t.ok(nurse, 'world.work', { occupationName: 'Nurse', laborSeconds: 8 * 3600 });
  t.ok(patient, 'world.move', { targetLocationId: 'clinic' });
  t.advanceTo(t.r.state.world.clock.now + 2 * HOUR, 'patient-arrives');
  const beforeTreasury = t.r.state.world.treasury!;
  const beforeHealthcare = t.r.state.world.publicBudget?.serviceBalances.healthcare ?? 0;
  t.ok(patient, 'world.doctor', { durationSeconds: 3600 });
  expect(t.r.state.world.treasury).toBeCloseTo(beforeTreasury, 6);
  expect(t.r.state.world.publicBudget?.serviceBalances.healthcare ?? 0).toBeGreaterThan(
    beforeHealthcare,
  );
  expect(t.r.state.world.publicServices?.provision?.served.healthcare.staffed).toBeGreaterThan(0);

  // B. An enterprise's current manager sells to an outsider, who confirms.
  gather(t, [owner, buyer]);
  t.ok(owner, 'world.found_enterprise', {
    enterpriseId: 'ent-phase-b',
    name: 'Phase B Trading',
    occupationName: 'Cleaner',
    initialCapital: 100,
    maxEmployees: 4,
  });
  // Fund the firm with goods bought from the outside market, then publish under its name.
  t.ok(owner, 'world.trade', {
    side: 'buy',
    commodityName: 'Apple',
    quantity: 4,
    enterpriseId: 'ent-phase-b',
  });
  t.advance(300_000, 'firm-stocked');
  const firmBeforeSale = t.r.state.world.enterprises['ent-phase-b']!.balance;
  t.ok(owner, 'offers.publish', {
    id: 'ent-offer',
    kind: 'goods',
    commodity: 'Apple',
    description: 'Firm apples',
    unitPrice: 5,
    maxQuantity: 4,
    asEnterpriseId: 'ent-phase-b',
    deliveryMode: 'in-person',
  });
  t.ok(buyer, 'orders.create', {
    id: 'ent-order',
    offerId: 'ent-offer',
    offerRevision: 1,
    quantity: 2,
  });
  t.ok(owner, 'orders.accept', { id: 'ent-order', expectedRevision: 1 });
  t.ok(buyer, 'orders.pay', { id: 'ent-order', expectedRevision: 2 });
  t.ok(owner, 'orders.deliver', { id: 'ent-order', expectedRevision: 3, content: 'Handed over.' });
  t.ok(buyer, 'orders.confirm', { id: 'ent-order', expectedRevision: 4 });
  expect(t.r.state.world.residentCommerce!.orders['ent-order']!.status).toBe('completed');
  expect(t.r.state.world.enterprises['ent-phase-b']!.balance).toBeGreaterThan(firmBeforeSale);

  // C. A resident counter shelf sells in one step, and the comparison view is newest-first.
  t.ok(seller, 'world.trade', { side: 'buy', commodityName: 'Apple', quantity: 3 });
  t.advance(300_000, 'seller-stocked');
  gather(t, [seller, secondBuyer]);
  t.ok(seller, 'offers.publish', {
    id: 'counter-offer',
    kind: 'goods',
    commodity: 'Apple',
    description: 'Counter apples, first.',
    unitPrice: 6,
    maxQuantity: 3,
    placeId: 'market',
    counter: true,
    shelf: 3,
  });
  t.advance(1000, 'between-offers');
  t.ok(seller, 'offers.publish', {
    id: 'counter-offer-2',
    kind: 'goods',
    commodity: 'Apple',
    description: 'Counter apples, newer.',
    unitPrice: 6,
    maxQuantity: 3,
    placeId: 'market',
    counter: true,
    shelf: 1,
  });
  t.ok(seller, 'offers.restock', { id: 'counter-offer-2', quantity: 1 });
  t.ok(secondBuyer, 'orders.buy-now', {
    id: 'counter-sale',
    offerId: 'counter-offer-2',
    offerRevision: 1,
    quantity: 2,
  });
  const comparison = t.ok(secondBuyer, 'market.compare', {
    commodity: 'Apple',
    quantity: 2,
  }) as { rows: { source: string; offerId?: string; at?: number }[] };
  const offers = comparison.rows.filter((row) => row.source === 'offer');
  expect(offers.map((row) => row.offerId)).toEqual([
    'counter-offer-2',
    'counter-offer',
    'ent-offer',
  ]);
  expect(offers[0]!.at).toBeGreaterThanOrEqual(offers[1]!.at!);

  // D. An outside trade carries the directional fee.
  const trade = t.call(buyer, 'world.trade', {
    side: 'buy',
    commodityName: 'Apple',
    quantity: 1,
  });
  expect(trade.ok, trade.error).toBe(true);
  const outsideEvents = t.r.state.world.outsideTrader;
  expect(outsideEvents?.fee?.version).toBe('outside-directional-fee-v1');
  expect(outsideEvents?.policy.version).toBe('outside-market-trader-v2');

  // E. The mayor is seated at the close of day one, publishes a tax, and it takes effect after
  // its notice.
  expect(
    t.r.state.world.publicGovernance!.authority.offices!.seats.treasurer!.holder?.residentId,
  ).toBe(mayor);
  const status = t.ok(mayor, 'governance.status', {}) as {
    currentPolicyRevision: number;
    enacted: { tax: Record<string, unknown> };
  };
  const taxTerms = status.enacted.tax as {
    neutralRate: number;
    incomeTaxBrackets: { upToAmount: number | null; rate: number }[];
    tradeTaxRate: number;
    dividendTaxRate?: number;
  };
  const cleanTax = {
    neutralRate: taxTerms.neutralRate + 0.01,
    incomeTaxBrackets: taxTerms.incomeTaxBrackets,
    tradeTaxRate: taxTerms.tradeTaxRate,
    ...(taxTerms.dividendTaxRate === undefined
      ? {}
      : { dividendTaxRate: taxTerms.dividendTaxRate }),
  };
  t.ok(mayor, 'governance.act', {
    office: 'treasurer',
    text: 'A small tax change.',
    action: {
      kind: 'set-tax',
      expectedRevision: status.currentPolicyRevision,
      terms: cleanTax,
    },
  });
  expect(
    Object.values(t.r.state.world.publicGovernance!.authority.offices!.acts).some(
      (act) => act.status === 'pending-notice',
    ),
  ).toBe(true);
  t.advance(2 * HOUR, 'notice-due');
  expect(
    Object.values(t.r.state.world.publicGovernance!.authority.offices!.acts).some(
      (act) => act.status === 'in-force',
    ),
  ).toBe(true);

  // G. Reopening the town directory replays to the same state.
  const before = stableJson(t.r.state);
  t.r.close();
  const reopened = new OpenSocietyRuntime(t.root, undefined, STORAGE);
  clean.push(() => reopened.close());
  expect(stableJson(reopened.state)).toBe(before);
});

test('phase B also runs in a two-district town-v2, and the directory replays', () => {
  const t = town(8, 2);
  expect(t.manifest.initialWorld.publicTransit).toBeDefined();
  expect(Object.keys(t.manifest.initialWorld.locations).some((id) => /-d02/.test(id))).toBe(true);
  const [a, b] = t.ids;
  gather(t, [a, b], 'town-square-d02');
  t.ok(a, 'world.trade', { side: 'buy', commodityName: 'Apple', quantity: 1 });
  const before = stableJson(t.r.state);
  t.r.close();
  const reopened = new OpenSocietyRuntime(t.root, undefined, STORAGE);
  clean.push(() => reopened.close());
  expect(stableJson(reopened.state)).toBe(before);
});

test('P1-6: an enterprise return is collected by the current manager, then the order can cancel', () => {
  const t = town();
  const [owner, buyer, successor] = t.ids;
  t.ok(owner, 'world.found_enterprise', {
    enterpriseId: 'ent',
    name: 'Ent',
    occupationName: 'Cleaner',
    initialCapital: 100,
    maxEmployees: 2,
  });
  t.ok(owner, 'world.trade', {
    side: 'buy',
    commodityName: 'Apple',
    quantity: 2,
    enterpriseId: 'ent',
  });
  t.advance(300_000, 'stock');
  for (const id of [owner, buyer])
    if (t.r.state.world.agents[id]!.locationId !== 'market')
      t.ok(id, 'world.move', { targetLocationId: 'market' });
  t.advanceTo(t.r.state.world.clock.now + 2 * HOUR, 'gather');
  t.ok(owner, 'offers.publish', {
    id: 'ship',
    kind: 'goods',
    commodity: 'Apple',
    description: 'shipped apples',
    unitPrice: 5,
    maxQuantity: 2,
    asEnterpriseId: 'ent',
    deliveryMode: 'shipped',
  });
  t.ok(buyer, 'orders.create', {
    id: 'o',
    offerId: 'ship',
    offerRevision: 1,
    quantity: 1,
    pickupPointId: 'market',
  });
  t.ok(owner, 'orders.accept', { id: 'o', expectedRevision: 1 });
  t.ok(buyer, 'orders.pay', { id: 'o', expectedRevision: 2 });
  t.ok(owner, 'parcels.send', { orderId: 'o', expectedRevision: 3, tier: 'standard' });
  const parcel = Object.values(t.r.state.world.residentLogistics!.parcels)[0]!;
  t.ok(owner, 'resources.offer', {
    kind: 'enterprise',
    id: 'ent',
    expectedRevision: 1,
    expectedControlVersion: 1,
    target: { kind: 'resident', id: successor },
    expiresAt: t.r.state.world.clock.now + HOUR,
    terms: 'Management only.',
  });
  t.ok(successor, 'resources.accept', {
    kind: 'enterprise',
    id: 'ent',
    expectedRevision: 2,
    expectedControlVersion: 2,
  });
  t.advanceTo(parcel.returnsAt + 1, 'return');
  if (t.r.state.world.agents[successor]!.locationId !== 'market')
    t.ok(successor, 'world.move', { targetLocationId: 'market' });
  t.advanceTo(t.r.state.world.clock.now + 2 * HOUR, 'successor-arrives');
  const former = t.call(owner, 'parcels.collect', { id: parcel.id });
  expect(former.ok, former.error).toBe(false);
  t.ok(successor, 'parcels.collect', { id: parcel.id });
  expect(t.r.state.world.enterprises.ent!.inventory.Apple).toBe(2);
  t.ok(buyer, 'orders.cancel', { id: 'o', expectedRevision: 4 });
  expect(t.r.state.world.residentCommerce!.orders.o!.status).toBe('cancelled');
});
