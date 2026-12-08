// Deterministic golden-sample town: the shared fixture every later track can rely on.
//
// W0.3. One small town on the `--life` bundle, founded from a fixed seed and driven by scripted
// resident commands (no model): two residents speak face to face, two send a direct message, one
// buys from the outside, an order is placed, paid, delivered, confirmed and reviewed, one resident
// falls ill deterministically and sees the doctor, and the town votes on, closes and executes one
// public tax proposal. Two runs of the same seed produce the same journal bytes and the same
// observation fixture; the script proves that by running the whole scenario twice.
//
// It writes:
//   <out>/town/journal.jsonl                  the reproducible journal
//   <out>/town/trajectory.json                a minimal scripted trajectory (who did what, when)
//   <out>/society-observation-v1.json         the front-end fixture (contract-validated)
//
// It never writes credentials into the fixture, and a town directory (which holds residents'
// credentials and private records) is never committed: run it into a temporary directory, or pass
// --out. The committed fixture lives at apps/web/test/fixtures/society-observation-v1.json.
//
// Evidence level: `script`. This proves the fixture is reproducible and contract-shaped; it is not
// a run, and no number here is a statement about how residents behave.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createEconomicCompositionPayload,
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  residentActivityStage,
  serializableWorldPolicy,
  townV2LifeFeatures,
  townDefinitionReference,
  TOWN_DEFINITION_V0,
} from '@aivilization/worker';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SEED = 'golden-sample-town-v1';
// v0 names no currency unit; amounts are unit-free, so the fixture says so instead of inventing one.
const CURRENCY = TOWN_DEFINITION_V0.currencyUnit ?? 'unit';

// The scripted scenario, in one place: the same inputs produce the same journal every time.
const scenario = {
  faceToFace: { speaker: 0, recipients: [1, 2], text: '我先去趟诊所，回来再聊。' },
  messages: [
    { from: 1, to: 0, text: '晚上一起吃饭？' },
    { from: 0, to: 1, text: '好，看完医生就过去。' },
  ],
  offer: { id: 'golden-offer', unitPrice: 5, maxQuantity: 1000 },
  order: { id: 'golden-order', quantity: 2 },
  review: { stars: 5, text: '信写得认真，交付也准时。', reply: '谢谢，下次还写。' },
  proposal: {
    id: 'golden-tax-proposal',
    text: '把贸易税提到两成，用来修镇口的排水沟。',
    tradeTaxRate: 0.2,
    closeAfterMs: 2 * HOUR,
  },
};

const sectorOf = (economySector) =>
  ({
    agent: 'household',
    enterprise: 'enterprise',
    treasury: 'treasury',
    bank: 'bank',
    market: 'outside',
    external: 'outside',
    'monetary-authority': 'outside',
    'public-service': 'residual',
    collective: 'residual',
    estate: 'residual',
  })[economySector] ?? 'residual';

/** Every accounting transaction nested in an event payload (the fixture's own small fold). */
function accountingTransactions(payload, found = [], depth = 0) {
  if (payload === null || typeof payload !== 'object' || depth > 12) return found;
  if (Array.isArray(payload)) {
    for (const item of payload) accountingTransactions(item, found, depth + 1);
    return found;
  }
  if (typeof payload.transactionId === 'string' && Array.isArray(payload.entries)) {
    const entries = payload.entries.filter(
      (entry) =>
        typeof entry?.account?.sector === 'string' &&
        typeof entry?.account?.accountId === 'string' &&
        typeof entry?.amount === 'number' &&
        Number.isFinite(entry.amount),
    );
    if (entries.length >= 2) found.push({ id: payload.transactionId, entries });
    return found;
  }
  for (const value of Object.values(payload)) accountingTransactions(value, found, depth + 1);
  return found;
}

/**
 * The fixture's five-sector money map, folded over the window that starts after founding.
 *
 * Two kinds of evidence are combined because the write side records money in both: accounting
 * transactions nested in payloads (commerce), and single events whose transfer is implicit
 * (external trades, the doctor's fee to outside medical services, wages by funding source). W0
 * only needs this to be honest for this scenario; the full boundary classification is Track A.
 */
function moneyFlow(runtime, openingMoneySupply, from, to) {
  const composition = createEconomicCompositionPayload({
    projection: runtime.state.world,
    recordedAt: to,
  }).composition;
  const balances = {
    household: composition.agents,
    enterprise: composition.enterprises,
    treasury: composition.treasury,
    bank: composition.bank,
    residual:
      (composition.collectives ?? 0) + (composition.estates ?? 0) + composition.publicServices,
  };
  /** One transfer between sectors; `monetary-authority` is its own source, never "outside". */
  const transfers = [];
  const transfer = (fromSector, toSector, amount) => {
    if (!(amount > 0)) return;
    transfers.push({ from: fromSector, to: toSector, amount });
  };
  for (const commit of runtime.journal.commits) {
    for (const event of commit.worldEvents ?? []) {
      for (const transaction of accountingTransactions(event.payload))
        for (const debit of transaction.entries.filter((entry) => entry.amount < 0))
          for (const credit of transaction.entries.filter((entry) => entry.amount > 0)) {
            const amount = Math.min(-debit.amount, credit.amount);
            transfer(sectorOf(debit.account.sector), sectorOf(credit.account.sector), amount);
          }
      const payload = event.payload;
      if (event.type === 'ExternalTradeExecuted') {
        if (payload.direction === 'import') transfer('household', 'outside', payload.totalCurrency);
        else transfer('outside', 'household', payload.totalCurrency);
      } else if (event.type === 'MedicalTreatmentCharged') {
        // The clinic is an outside service: the fee leaves circulation.
        transfer('household', 'outside', payload.amount);
      } else if (event.type === 'IncomeTaxCharged') {
        transfer('household', 'treasury', payload.amount);
      } else if (event.type === 'PublicBudgetSpent') {
        transfer('treasury', 'residual', payload.amount);
      } else if (event.type === 'WagePaid') {
        const from =
          payload.fundingSource === 'mint'
            ? 'monetary-authority'
            : payload.fundingSource === 'employer'
              ? 'enterprise'
              : 'treasury';
        transfer(from, 'household', payload.amount);
      } else if (['SubsidyPaid', 'SafetyNetGranted', 'PensionPaid'].includes(event.type)) {
        const from = payload.fundingSource === 'mint' ? 'monetary-authority' : 'treasury';
        transfer(from, 'household', payload.amount);
      }
    }
  }
  const toMatrix = (sector) => (sector === 'monetary-authority' ? 'outside' : sector);
  const inflow = { household: 0, enterprise: 0, treasury: 0, bank: 0, outside: 0, residual: 0 };
  const outflow = { ...inflow };
  const flows = new Map();
  let injections = 0;
  let withdrawals = 0;
  for (const line of transfers) {
    if (line.from === 'monetary-authority') injections += line.amount;
    if (line.to === 'monetary-authority') withdrawals += line.amount;
    inflow[toMatrix(line.to)] += line.amount;
    outflow[toMatrix(line.from)] += line.amount;
    const key = `${toMatrix(line.from)}>${toMatrix(line.to)}`;
    const row = flows.get(key) ?? {
      from: toMatrix(line.from),
      to: toMatrix(line.to),
      amount: 0,
      count: 0,
    };
    row.amount += line.amount;
    row.count += 1;
    flows.set(key, row);
  }
  const moneySupply = runtime.state.world.moneySupply;
  const moneySupplyChange = moneySupply - openingMoneySupply;
  const boundary = transfers.filter((line) => line.from === 'outside' || line.to === 'outside');
  const boundaryNet = boundary.reduce(
    (net, line) => net + (line.to === 'outside' ? -line.amount : line.amount),
    0,
  );
  const monetaryAuthorityNet = injections - withdrawals;
  const residual = moneySupplyChange - boundaryNet - monetaryAuthorityNet;
  return {
    currency: CURRENCY,
    window: { from, to },
    sectors: ['household', 'enterprise', 'treasury', 'bank', 'outside'].map((sector) => ({
      sector,
      balance: sector === 'outside' ? composition.ammPoolCurrency : balances[sector],
      inflow: inflow[sector],
      outflow: outflow[sector],
    })),
    flows: [...flows.values()].sort(
      (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
    ),
    monetaryAuthority: { injections, withdrawals, net: monetaryAuthorityNet },
    residual: {
      amount: balances.residual,
      accounts: [
        { sector: 'collective', accountId: 'collective:*', balance: composition.collectives ?? 0 },
        { sector: 'estate', accountId: 'estate:*', balance: composition.estates ?? 0 },
        {
          sector: 'public-service',
          accountId: 'public-service:*',
          balance: composition.publicServices,
        },
      ],
    },
    conservation: {
      moneySupply,
      circulatingAccounts:
        balances.household +
        balances.enterprise +
        balances.treasury +
        balances.bank +
        balances.residual,
      boundaryNet,
      monetaryAuthorityNet,
      reconciled: Math.abs(residual) < 1e-6,
    },
  };
}

function frame(runtime, at) {
  const stageOf = (id) => residentActivityStage(runtime.state, id);
  return {
    at,
    commit: runtime.state.revision,
    people: Object.keys(runtime.state.residents)
      .sort()
      .map((residentId) => {
        const agent = runtime.state.world.agents[residentId];
        const stage = stageOf(residentId);
        const mood = runtime.state.world.moodByAgent?.[residentId];
        return {
          residentId,
          category: 'resident',
          locationId: agent?.locationId ?? 'unknown',
          activity: {
            stage: stage.stage,
            since: stage.since,
            ...(stage.detail === undefined ? {} : { detail: stage.detail }),
          },
          ...(agent?.physiology === undefined
            ? {}
            : {
                physiology: {
                  energy: agent.physiology.energy,
                  satiety: agent.physiology.satiety,
                  health: agent.physiology.health,
                },
              }),
          ...(mood === undefined ? {} : { mood: { mood: mood.mood, stress: mood.stress } }),
        };
      }),
  };
}

function withFramePlaces(frames) {
  const previous = new Map();
  return frames.map((entry) => {
    const present = new Map();
    for (const person of entry.people)
      present.set(person.locationId, (present.get(person.locationId) ?? 0) + 1);
    const places = [...present.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([locationId, count]) => {
        const here = new Set(
          entry.people
            .filter((person) => person.locationId === locationId)
            .map((person) => person.residentId),
        );
        const before = previous.get(locationId) ?? new Set();
        previous.set(locationId, here);
        return {
          locationId,
          present: count,
          arrivals: [...here].filter((residentId) => !before.has(residentId)).length,
        };
      });
    return { ...entry, places };
  });
}

function buildPlaces(runtime, frames) {
  return Object.values(runtime.state.world.locations)
    .sort((a, b) => a.locationId.localeCompare(b.locationId))
    .map((location) => {
      let previous = new Set();
      const traffic = frames.map((entry) => {
        const here = new Set(
          entry.people
            .filter((person) => person.locationId === location.locationId)
            .map((person) => person.residentId),
        );
        const arrivals = [...here].filter((id) => !previous.has(id)).length;
        previous = here;
        return { at: entry.at, arrivals, present: here.size };
      });
      return {
        locationId: location.locationId,
        displayName: location.name,
        kind: location.kind,
        ...(location.mapPosition === undefined ? {} : { mapPosition: location.mapPosition }),
        present: traffic.at(-1)?.present ?? 0,
        traffic,
        residential: location.kind === 'residence',
      };
    });
}

function buildDocument(runtime, steps, frames, openingMoneySupply) {
  const definition = townDefinitionReference(TOWN_DEFINITION_V0);
  const manifestDigest = createHash('sha256')
    .update(JSON.stringify(runtime.manifest))
    .digest('hex');
  const finalTime = runtime.state.world.clock.now;
  const residentIds = Object.keys(runtime.state.residents).sort();
  const events = runtime.journal.commits.flatMap((commit) => commit.worldEvents ?? []);
  const outsideTrades = events.filter((event) => event.type === 'ExternalTradeExecuted').length;
  const insideTrades = events.filter((event) => event.type === 'TradeExecuted').length;
  const enterprises = Object.values(runtime.state.world.enterprises ?? {});
  const of = (residentId) =>
    steps.filter((step) => step.actorId === residentId && step.ok !== false);
  const framed = withFramePlaces(frames);
  return {
    version: {
      contract: 'society-observation-v1',
      facts: 'observation-facts-v1',
      schema: 1,
    },
    meta: {
      townId: runtime.manifest.simulationId,
      seed: runtime.manifest.seed ?? SEED,
      manifestDigest,
      definitionId: definition.split('@')[0],
      definitionDigest: definition.split('@')[1],
      policyVersions: {
        'resident-body-v1': 'resident-body-v1',
        'resident-nearby-v1': 'resident-nearby-v1',
        'resident-mood-v1': 'resident-mood-v1',
        'public-governance-v1': 'resident-public-governance-v1',
      },
      evidence: 'scripted-fixture',
      mode: 'replay',
      simulationTime: finalTime,
      revision: runtime.state.revision,
      frameIntervalMs: HOUR,
      generatedWith: { driver: 'scripted-golden-sample' },
    },
    overview: {
      population: { residents: residentIds.length, visitors: 0 },
      enterprises: {
        open: enterprises.filter((enterprise) => enterprise.status === 'active').length,
        founded: enterprises.length,
        closed: enterprises.filter((enterprise) => enterprise.status === 'closed').length,
        bankrupt: enterprises.filter((enterprise) => enterprise.status === 'bankrupt').length,
      },
      moneySupply: runtime.state.world.moneySupply,
      currency: CURRENCY,
      trades: { total: insideTrades + outsideTrades, insideTown: insideTrades },
      speech: { inPerson: 1, directMessages: scenario.messages.length },
    },
    frames: framed,
    places: buildPlaces(runtime, framed),
    moneyFlow: moneyFlow(runtime, openingMoneySupply, 0, finalTime),
    brains: {
      // A scripted town makes no model calls: the layer is present and measured at zero.
      window: { from: 0, to: finalTime },
      residentDays: finalTime / DAY,
      wakes: { total: 0, byReason: [], perResidentDay: 0 },
      requests: { total: 0, perResidentDay: 0, rejected: 0, rejectionReasons: [] },
      byCategory: [{ category: 'resident', residentDays: finalTime / DAY, wakes: 0, requests: 0 }],
      extrapolated: false,
    },
    residents: residentIds.map((residentId) => {
      const mine = of(residentId);
      const timeline = mine.map((step) => ({
        at: step.at,
        kind: 'fact',
        label: step.label,
        factId: step.factId,
        ...(step.locationId === undefined ? {} : { locationId: step.locationId }),
      }));
      const ledger = mine
        .filter((step) => Math.abs(step.balanceAfter - step.balanceBefore) > 1e-9)
        .map((step) => ({
          at: step.at,
          direction: step.balanceAfter > step.balanceBefore ? 'in' : 'out',
          amount: Math.abs(step.balanceAfter - step.balanceBefore),
          currency: CURRENCY,
          counterparty: step.counterparty ?? { sector: 'unknown' },
          description: step.label,
          factId: step.factId,
        }));
      const relationships = new Map();
      for (const step of mine) {
        if (step.otherId === undefined) continue;
        const key = `${step.otherId}|${step.relationship ?? 'other'}`;
        const row = relationships.get(key) ?? {
          otherId: step.otherId,
          kind: step.relationship ?? 'other',
          count: 0,
          factIds: [],
        };
        row.count += 1;
        row.factIds.push(step.factId);
        relationships.set(key, row);
      }
      const quotes = mine
        .filter((step) => step.quote !== undefined)
        .map((step) => ({
          at: step.at,
          authorId: residentId,
          channel: step.quote.channel,
          text: step.quote.text,
          factId: step.factId,
          attribution: 'resident-original-words',
        }));
      return {
        residentId,
        category: 'resident',
        day: {
          from: 0,
          to: finalTime,
          timeline,
          ledger,
          relationships: [...relationships.values()],
          quotes,
        },
      };
    }),
  };
}

/** Runs the scenario once into `out` and returns what the fixture and determinism checks need. */
function runScenario(out, force = false) {
  const town = join(out, 'town');
  // Never found on top of an existing town unless asked: that would make the run depend on what
  // was there. --force removes only <out>/town.
  if (existsSync(town) && readdirSync(town).length > 0) {
    if (!force)
      throw new Error(`output-town-exists:${town} (choose a fresh --out or pass --force)`);
    rmSync(town, { recursive: true, force: true });
  }
  mkdirSync(town, { recursive: true, mode: 0o700 });
  const base = createOpenSocietyManifest({
    count: 3,
    seed: SEED,
    simulationId: 'golden-sample-town',
    continuity: true,
    // The `--life` bundle, exactly as `init --life` builds it, plus the registries it reads.
    ...townV2LifeFeatures(1),
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    publicRegistries: true,
    marketStreet: true,
    vitality: true,
    publicGovernance: true,
  });
  const [speaker, friend, partner] = base.residents.map((resident) => resident.id);
  const now = base.initialWorld.clock.now;
  const world = {
    ...base.initialWorld,
    agents: Object.fromEntries(
      Object.entries(base.initialWorld.agents).map(([id, agent]) => [
        id,
        {
          ...agent,
          locationId: 'workshop',
          residenceLocationId: 'residential-block',
          job: null,
        },
      ]),
    ),
    moodByAgent: Object.fromEntries(
      base.residents.map((resident) => [
        resident.id,
        {
          mood: resident.id === speaker ? 20 : 80,
          stress: resident.id === speaker ? 100 : 10,
          moodSettledAt: now,
          recentLaborMs: resident.id === speaker ? 20 * HOUR : 0,
          laborBuckets: resident.id === speaker ? [{ at: now, laborMs: 20 * HOUR }] : [],
          lastMeal: { at: now, dietTier: 2 },
        },
      ]),
    ),
  };
  const runtime = new OpenSocietyRuntime(town, {
    ...base,
    initialWorld: world,
    worldPolicies: serializableWorldPolicy(base.seed, world, base.rhythm),
  });
  // The founding seed is already in the initial world when the runtime opens; the window starts here.
  const openingMoneySupply = runtime.state.world.moneySupply;
  const steps = [];
  const frames = [];
  let ordinal = 0;
  const request = () => `golden-${++ordinal}`;
  const call = (actor, name, args = {}, detail = {}) => {
    const active = runtime.state.residents[actor].activeTurnId;
    const running = active !== undefined && runtime.state.turns[active]?.status === 'running';
    if (!running) runtime.beginTurn(actor);
    const before = runtime.state.world.agents[actor]?.balance ?? 0;
    const result = runtime.invoke(actor, { name, arguments: args, requestId: request() });
    if (!running) runtime.finishTurn(actor, { summary: 'golden sample town' });
    const after = runtime.state.world.agents[actor]?.balance ?? 0;
    steps.push({
      at: runtime.state.world.clock.now,
      actorId: actor,
      capability: name,
      label: name,
      factId: `fact-${steps.length + 1}`,
      ok: result.ok,
      balanceBefore: before,
      balanceAfter: after,
      locationId: runtime.state.world.agents[actor]?.locationId,
      ...detail,
    });
    return result;
  };
  const ok = (actor, name, args, detail) => {
    const result = call(actor, name, args, detail);
    assert.equal(result.ok, true, `${name}: ${result.error}`);
    return result.data;
  };
  const advance = (ms) => {
    const result = runtime.advanceTime(ms, request());
    assert.equal(result.ok, true, result.error);
  };
  try {
    frames.push(frame(runtime, runtime.state.world.clock.now));

    // 1. Two residents are in the same place; one speaks face to face.
    ok(speaker, 'nearby.look', {});
    ok(
      speaker,
      'nearby.speak',
      {
        recipientIds: scenario.faceToFace.recipients.map((index) => base.residents[index].id),
        content: scenario.faceToFace.text,
      },
      { quote: { channel: 'in-person', text: scenario.faceToFace.text } },
    );
    advance(5 * 60_000);
    frames.push(frame(runtime, runtime.state.world.clock.now));

    // 2. Two direct messages, one each way.
    for (const message of scenario.messages) {
      const from = base.residents[message.from].id;
      const to = base.residents[message.to].id;
      ok(
        from,
        'messages.send',
        { recipientId: to, content: message.text },
        {
          otherId: to,
          relationship: 'message',
          quote: { channel: 'direct-message', text: message.text },
        },
      );
    }

    advance(10 * 60_000);

    // 3. Two residents go about their day: one to the market, one to the clinic. The walk is a
    // real movement (time passes, the stage reads "walking"), so the map has more than one place
    // with people and foot traffic.
    ok(friend, 'world.move', { targetLocationId: 'market' });
    advance(30 * 60_000);
    ok(speaker, 'world.move', { targetLocationId: 'clinic' });
    advance(30 * 60_000);
    frames.push(frame(runtime, runtime.state.world.clock.now));

    // 4. One purchase from outside the town, at the market (the first pool's commodity).
    const commodity = Object.values(runtime.state.world.marketPools)[0].commodity;
    ok(
      friend,
      'world.import',
      { commodityName: commodity, quantity: 1 },
      { counterparty: { sector: 'outside' } },
    );
    advance(15 * 60_000);
    frames.push(frame(runtime, runtime.state.world.clock.now));

    // 5. An order is published, placed, paid, delivered, confirmed, reviewed and replied to.
    ok(friend, 'offers.publish', {
      id: scenario.offer.id,
      kind: 'service',
      deliveryMode: 'remote',
      commodity: 'service',
      description: '远程写一封信',
      unitPrice: scenario.offer.unitPrice,
      maxQuantity: scenario.offer.maxQuantity,
    });
    ok(
      speaker,
      'orders.create',
      {
        id: scenario.order.id,
        offerId: scenario.offer.id,
        offerRevision: 1,
        quantity: scenario.order.quantity,
      },
      {
        otherId: friend,
        relationship: 'counterparty',
        counterparty: { sector: 'household', id: friend },
      },
    );
    ok(friend, 'orders.accept', { id: scenario.order.id, expectedRevision: 1 });
    ok(
      speaker,
      'orders.pay',
      { id: scenario.order.id, expectedRevision: 2 },
      {
        otherId: friend,
        relationship: 'counterparty',
        counterparty: { sector: 'household', id: friend },
      },
    );
    ok(friend, 'orders.deliver', {
      id: scenario.order.id,
      expectedRevision: 3,
      content: '信已寄出',
    });
    ok(speaker, 'orders.confirm', { id: scenario.order.id, expectedRevision: 4 });
    const review = ok(
      speaker,
      'reviews.attach',
      {
        kind: 'order',
        sourceId: scenario.order.id,
        content: scenario.review.text,
        stars: scenario.review.stars,
      },
      {
        otherId: friend,
        relationship: 'review',
        quote: { channel: 'review', text: scenario.review.text },
      },
    ).review;
    ok(
      friend,
      'reviews.reply',
      { reviewId: review.id, content: scenario.review.reply },
      {
        otherId: speaker,
        relationship: 'review',
        quote: { channel: 'review', text: scenario.review.reply },
      },
    );
    advance(20 * 60_000);
    frames.push(frame(runtime, runtime.state.world.clock.now));

    // 6. The overworked speaker falls ill deterministically and sees the doctor at the clinic.
    let illnessHour;
    for (let hour = 0; hour < 24 && illnessHour === undefined; hour += 1) {
      advance(HOUR);
      if (runtime.state.world.moodByAgent[speaker]?.illness !== undefined) illnessHour = hour;
    }
    assert.notEqual(illnessHour, undefined, 'overwork did not produce an illness');
    ok(speaker, 'world.doctor', { durationSeconds: 600 }, { locationId: 'clinic' });
    assert.equal(runtime.state.world.moodByAgent[speaker].illness, undefined);
    advance(30 * 60_000);
    frames.push(frame(runtime, runtime.state.world.clock.now));

    // 7. One public proposal: opened by the speaker, two independent votes, closed, executed.
    const procedure = runtime.state.world.publicGovernance.authority.procedureRevision;
    ok(speaker, 'governance.propose', {
      id: scenario.proposal.id,
      text: scenario.proposal.text,
      action: {
        kind: 'set-tax',
        expectedRevision: runtime.state.world.governance?.revision ?? 0,
        terms: {
          neutralRate: 0.1,
          tradeTaxRate: scenario.proposal.tradeTaxRate,
          incomeTaxBrackets: [{ upToAmount: null, rate: 0.2 }],
        },
      },
      closesAt: runtime.state.world.clock.now + scenario.proposal.closeAfterMs,
      expectedProcedureRevision: procedure,
    });
    const revision = () =>
      runtime.state.world.publicGovernance.authority.proposals[scenario.proposal.id].revision;
    ok(speaker, 'governance.vote', {
      id: scenario.proposal.id,
      expectedRevision: revision(),
      choice: 'yes',
    });
    ok(friend, 'governance.vote', {
      id: scenario.proposal.id,
      expectedRevision: revision(),
      choice: 'yes',
    });
    advance(scenario.proposal.closeAfterMs + 1000);
    ok(partner, 'governance.close', { id: scenario.proposal.id, expectedRevision: revision() });
    ok(friend, 'governance.execute', { id: scenario.proposal.id, expectedRevision: revision() });
    advance(HOUR);

    // 8. One resident starts a real walk so the fixture has a body stage other than "idle":
    // a keyframe catches them mid-walk, then the walk finishes inside the town.
    ok(
      partner,
      'body.plan',
      {
        note: '去镇广场看看公告',
        validUntil: runtime.state.world.clock.now + HOUR,
        legs: [{ kind: 'go', to: 'town-square', travel: { mode: 'walk' } }],
      },
      { locationId: runtime.state.world.agents[partner]?.locationId },
    );
    advance(60_000);
    frames.push(frame(runtime, runtime.state.world.clock.now));
    advance(30 * 60_000);
    frames.push(frame(runtime, runtime.state.world.clock.now));

    assert.equal(
      moneyFlow(runtime, openingMoneySupply, 0, runtime.state.world.clock.now).conservation
        .reconciled,
      true,
      'the fixture money map does not reconcile',
    );
    const document = buildDocument(runtime, steps, frames, openingMoneySupply);
    const journal = readFileSync(join(town, 'journal.jsonl'), 'utf8');
    const trajectory = steps.map((step) => ({
      at: step.at,
      actorId: step.actorId,
      capability: step.capability,
      ok: step.ok,
    }));

    // Reopening the town replays to the same state and leaves the journal bytes untouched.
    const state = structuredClone(runtime.state);
    runtime.close();
    const replay = new OpenSocietyRuntime(town);
    try {
      assert.deepEqual(replay.state, state, 'a fresh open did not replay to the same state');
      assert.equal(readFileSync(join(town, 'journal.jsonl'), 'utf8'), journal);
    } finally {
      replay.close();
    }
    return { journal, document, trajectory, state };
  } finally {
    try {
      runtime.close();
    } catch {
      // already closed
    }
  }
}

function parseOptions(argv) {
  const options = { out: undefined, fixture: undefined, force: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--out') options.out = argv[++index];
    else if (flag === '--fixture') options.fixture = argv[++index];
    else if (flag === '--force') options.force = true;
    else throw new Error(`unknown-argument:${flag}`);
  }
  return options;
}

const options = parseOptions(process.argv.slice(2));
const out = resolve(options.out ?? mkdtempSync(join(tmpdir(), 'golden-sample-town-')));
const fixturePath = resolve(options.fixture ?? join(out, 'society-observation-v1.json'));
const second = mkdtempSync(join(tmpdir(), 'golden-sample-town-repeat-'));
try {
  const first = runScenario(out, options.force === true);
  const again = runScenario(second);
  assert.equal(again.journal, first.journal, 'the same seed produced different journal bytes');
  assert.equal(
    JSON.stringify(again.document),
    JSON.stringify(first.document),
    'the same seed produced a different observation fixture',
  );
  writeFileSync(
    join(out, 'town', 'trajectory.json'),
    `${JSON.stringify(first.trajectory, null, 2)}\n`,
    { mode: 0o600 },
  );
  mkdirSync(resolve(fixturePath, '..'), { recursive: true });
  writeFileSync(fixturePath, `${JSON.stringify(first.document, null, 2)}\n`);
  process.stdout.write(
    `${JSON.stringify(
      {
        passed: true,
        out,
        fixture: fixturePath,
        seed: SEED,
        commits: first.state.revision,
        simulationTime: first.state.world.clock.now,
        moneySupply: first.state.world.moneySupply,
        journalDigest: createHash('sha256').update(first.journal).digest('hex'),
        checks: [
          'deterministic-journal',
          'deterministic-fixture',
          'exact-replay',
          'face-to-face',
          'direct-message',
          'external-trade',
          'clinic-visit',
          'public-vote',
        ],
      },
      null,
      2,
    )}\n`,
  );
} finally {
  rmSync(second, { recursive: true, force: true });
  if (options.out === undefined) rmSync(out, { recursive: true, force: true });
}
