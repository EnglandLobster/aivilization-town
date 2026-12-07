import { asLocationId } from '@aivilization/sim-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { createOpenSocietyManifest, serializableWorldPolicy } from './manifest';
import { OPEN_SOCIETY_TOOLS } from './catalog';
import { CURRENT_REVISIONS } from './mechanicalArguments';

/**
 * Revisions (specs/RESIDENT_AGENT_HARNESS_ROUND.md): left out where the caller acts on their own
 * resource, kept where a revision is consent to someone else's exact terms.
 */
const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'current-revisions-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createOpenSocietyManifest({
    count: 3,
    continuity: true,
    resourceControl: true,
    groupControl: true,
    physicalProduction: true,
    initialization: 'newcomers',
  });
  const initialWorld = {
    ...m.initialWorld,
    agents: Object.fromEntries(
      Object.entries(m.initialWorld.agents).map(([id, a]) => [
        id,
        {
          ...a,
          locationId: asLocationId('workshop'),
          residentialTier: 1,
          inventory: { Wheat: 3 },
          physiology: { energy: 100, satiety: 100, health: 100 },
        },
      ]),
    ),
  };
  const r = new OpenSocietyRuntime(root, {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  });
  clean.push(() => r.close());
  const [a, b] = m.residents.map((x) => x.id) as [string, string];
  let n = 0;
  const call = (actor: string, name: string, args: Record<string, unknown>) => {
    r.beginTurn(actor);
    const v = r.invoke(actor, { name, arguments: args, requestId: `c${++n}` });
    r.finishTurn(actor, { summary: 'test' });
    return v;
  };
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    const v = call(actor, name, args);
    expect(v.ok, `${name}: ${v.error}`).toBe(true);
    return v;
  };
  return { r, a, b, call, ok };
}
type Town = ReturnType<typeof fixture>;
type Case = {
  readonly name: string;
  readonly prepare: (t: Town) => void;
  /** The call in full; `left` names the revisions the short form leaves out. */
  readonly args: (t: Town) => Record<string, unknown>;
  readonly left?: readonly string[];
};
const space = (t: Town) => {
  t.ok(t.a, 'spaces.create', { id: 'sp', title: '我的', visibility: 'public', posting: 'owner' });
  t.ok(t.a, 'files.create', { spaceId: 'sp', path: 'note.md', content: '原文' });
};
const register = (t: Town) =>
  t.ok(t.a, 'registers.create', {
    id: 'reg',
    title: '账',
    visibility: 'public',
    readers: [],
    editors: [],
    fields: { n: 'number' },
  });
const later = (t: Town) => t.r.state.world.clock.now + 3_600_000;
const cases: readonly Case[] = [
  {
    name: 'stocks.configure',
    prepare: (t) => t.ok(t.a, 'stocks.create', { id: 's' }),
    args: (t) => ({ id: 's', expectedRevision: 1, contributors: [t.b], readers: [] }),
  },
  {
    name: 'stocks.offer',
    prepare: (t) => t.ok(t.a, 'stocks.create', { id: 's' }),
    args: (t) => ({
      id: 's',
      expectedRevision: 1,
      expectedControlVersion: 1,
      targetKind: 'resident',
      targetId: t.b,
      expiresAt: later(t),
      terms: '交给你',
    }),
    left: ['expectedRevision', 'expectedControlVersion'],
  },
  {
    name: 'stocks.close',
    prepare: (t) => t.ok(t.a, 'stocks.create', { id: 's' }),
    args: () => ({ id: 's', expectedRevision: 1 }),
  },
  {
    name: 'production.cancel',
    prepare: (t) =>
      t.ok(t.a, 'production.gather', { id: 'g', sourceId: 'source-wheat', quantity: 1 }),
    args: () => ({ id: 'g', expectedRevision: 1 }),
  },
  {
    name: 'production.leave',
    prepare: (t) =>
      t.ok(t.a, 'production.gather', {
        id: 'g',
        sourceId: 'source-wheat',
        quantity: 2,
        forSeconds: 600,
      }),
    args: () => ({ id: 'g', expectedRevision: 2 }),
  },
  {
    name: 'offers.withdraw',
    prepare: (t) =>
      t.ok(t.a, 'offers.publish', {
        id: 'o',
        commodity: 'Wheat',
        description: '小麦',
        unitPrice: 2,
        maxQuantity: 3,
      }),
    args: () => ({ id: 'o', expectedRevision: 1 }),
  },
  {
    name: 'payments.cancel',
    prepare: (t) =>
      t.ok(t.a, 'payments.request', {
        id: 'p',
        payers: [t.b],
        amountEach: 1,
        description: '分摊',
      }),
    args: () => ({ id: 'p', expectedRevision: 1 }),
  },
  {
    name: 'proposals.revise',
    prepare: (t) =>
      t.ok(t.a, 'proposals.create', {
        id: 'pp',
        participants: [t.b],
        terms: '一起做',
        expiresAt: later(t),
      }),
    args: (t) => ({ id: 'pp', expectedRevision: 1, terms: '改一下', expiresAt: later(t) }),
  },
  {
    name: 'proposals.withdraw',
    prepare: (t) =>
      t.ok(t.a, 'proposals.create', {
        id: 'pp',
        participants: [t.b],
        terms: '一起做',
        expiresAt: later(t),
      }),
    args: () => ({ id: 'pp', expectedRevision: 1 }),
  },
  {
    name: 'files.update',
    prepare: space,
    args: () => ({ spaceId: 'sp', path: 'note.md', content: '改过', expectedRevision: 1 }),
  },
  {
    name: 'files.delete',
    prepare: space,
    args: () => ({ spaceId: 'sp', path: 'note.md', expectedRevision: 1 }),
  },
  {
    name: 'registers.configure',
    prepare: register,
    args: (t) => ({
      id: 'reg',
      expectedRevision: 1,
      visibility: 'private',
      readers: [t.b],
      editors: [],
    }),
  },
  {
    name: 'registers.nominate',
    prepare: register,
    args: (t) => ({ id: 'reg', expectedRevision: 1, successorId: t.b }),
  },
  {
    name: 'resources.offer',
    prepare: space,
    args: (t) => ({
      kind: 'space',
      id: 'sp',
      expectedRevision: 1,
      expectedControlVersion: 1,
      target: { kind: 'resident', id: t.b },
      expiresAt: later(t),
      terms: '交给你',
    }),
    left: ['expectedRevision', 'expectedControlVersion'],
  },
  {
    name: 'groups.close',
    prepare: (t) => t.ok(t.a, 'groups.create', { id: 'grp', title: '群' }),
    args: () => ({ groupId: 'grp', expectedRevision: 1 }),
  },
  {
    name: 'groups.withdraw-invitation',
    prepare: (t) => {
      t.ok(t.a, 'groups.create', { id: 'grp', title: '群' });
      t.ok(t.a, 'groups.invite', { groupId: 'grp', residentId: t.b });
    },
    args: (t) => ({
      id: Object.keys(t.r.state.communication!.invitations)[0],
      expectedRevision: t.r.state.communication!.groups.grp!.revision,
    }),
  },
];

test.each(cases)('$name: the short form commits what the full form commits', (c) => {
  const full = fixture(),
    short = fixture();
  c.prepare(full);
  c.prepare(short);
  const args = c.args(full);
  const left = c.left ?? ['expectedRevision'];
  full.ok(full.a, c.name, args);
  const result = short.ok(
    short.a,
    c.name,
    Object.fromEntries(Object.entries(args).filter(([k]) => !left.includes(k))),
  );
  expect((result.data as { filled: unknown }).filled).toEqual(
    Object.fromEntries(left.map((k) => [k, args[k]])),
  );
  // The turn bookkeeping commits after the call; compare the call's own commit.
  expect(commitOf(short, c.name)).toEqual(commitOf(full, c.name));
});

/** A call's events and result, without what names the request or the filled arguments. */
function commitOf(t: Town, capability: string) {
  const commits = t.r.journal.commits;
  for (let i = commits.length - 1; i >= 0; i--)
    if (commits[i]!.capability === capability) {
      const c = commits[i]!;
      // A result that is not an object carries what was filled beside it, as {result, filled}.
      let data: unknown = c.result.data;
      if (data !== null && typeof data === 'object' && !Array.isArray(data) && 'filled' in data) {
        const { filled: _filled, ...rest } = data as Record<string, unknown>;
        void _filled;
        data = Object.keys(rest).length === 1 && 'result' in rest ? rest.result : rest;
      }
      return {
        ok: c.result.ok,
        data,
        worldEvents: c.worldEvents,
        informationEvents: c.informationEvents,
        communicationEvents: c.communicationEvents,
        collaborationEvents: c.collaborationEvents,
        sharedRecordsEvents: c.sharedRecordsEvents,
        coordinationEvents: c.coordinationEvents,
        collectiveEvents: c.collectiveEvents,
      };
    }
  throw new Error(`no commit for ${capability}`);
}

test('a revision of something you do not control is yours to give', () => {
  const t = fixture();
  t.ok(t.a, 'offers.publish', {
    id: 'o',
    commodity: 'Wheat',
    description: '小麦',
    unitPrice: 2,
    maxQuantity: 3,
  });
  expect(t.call(t.b, 'offers.withdraw', { id: 'o' }).error).toBe(
    'expectedRevision-required: it may be left out only for your own offer; read it and give its revision',
  );
  // Consent to someone else's terms keeps its revision in the schema.
  expect(t.call(t.b, 'orders.create', { offerId: 'o', quantity: 1 }).error).toBe(
    'missing-argument:offerRevision',
  );
  // A missing resource is reported by the capability, not as a missing revision.
  expect(t.call(t.a, 'offers.withdraw', { id: 'nothing' }).error).not.toMatch(/required/);
});

/** Every revision a schema still requires, and why. Changing this list changes the contract. */
const KEPT: Readonly<Record<string, string>> = {
  'governance.propose expectedProcedureRevision': 'the public procedure the proposal is made under',
  'governance.vote expectedRevision': 'a ballot on the exact proposal read',
  'governance.close expectedRevision': 'closes a public proposal others vote on',
  'governance.execute expectedRevision': 'executes the exact approved action',
  'courts.rule expectedRevision': 'rules on the case as read, evidence included',
  'stocks.accept expectedRevision': 'accepts a handover on its exact terms',
  'stocks.accept expectedControlVersion': 'accepts a handover on its exact terms',
  'household.accept expectedRevision': 'consents to the exact household proposal read',
  'household.withdraw expectedRevision': 'withdraws the exact proposal read',
  'household.sign expectedRevision': 'signs the exact written terms read',
  'household.revoke expectedRevision': 'revokes the exact written terms read',
  'construction.create expectedSiteRevision': 'public land under its rule',
  'premises.accept expectedRevision': 'accepts a handover on its exact terms',
  'premises.accept expectedControlVersion': 'accepts a handover on its exact terms',
  'premises.collect-salvage expectedRevision': 'remains another controller authorized',
  'registers.accept expectedRevision': 'accepts a nominated ownership',
  'records.put expectedRevision': 'a shared entry others may have written',
  'records.delete expectedRevision': 'a shared entry others may have written',
  'programs.check expectedRevision': 'the exact version principals authorized',
  'programs.run expectedRevision': 'the exact version principals authorized',
  'mandates.grant programRevision': 'authorizes an exact program version',
  'programs.schedule programRevision': 'runs an exact program version',
  'resources.accept expectedRevision': 'accepts a handover on its exact terms',
  'resources.accept expectedControlVersion': 'accepts a handover on its exact terms',
  'collectives.respond expectedRevision': 'consent to the exact charter',
  'collectives.propose expectedVersion': 'the charter authority the decision is made under',
  'collectives.vote expectedRevision': 'a vote on the exact decision',
  'collectives.decide expectedRevision': 'decides on the exact ballots',
  'collectives.join expectedRevision': 'consent to the exact amendment',
  'collectives.execute expectedRevision': 'executes the exact passed decision',
  'funds.contribute expectedRevision': 'pays into an account others control',
  'routines.confirm expectedRevision': 'confirms a founding draft on its exact version',
  'groups.accept expectedRevision': 'consent to the exact invitation or application',
  'groups.reject expectedRevision': 'answers the exact invitation or application',
  'proposals.respond expectedRevision': 'consent to the exact terms',
  'orders.create offerRevision': 'buys on the exact offer terms',
  'orders.buy-now offerRevision': 'buys from the exact counter shelf terms',
  'orders.accept expectedRevision': 'accepts the exact order',
  'orders.pay expectedRevision': 'pays into escrow on the exact order',
  'orders.confirm expectedRevision': 'releases escrow on the exact order',
  'orders.cancel expectedRevision': 'cancels the order in the state read',
  'orders.deliver expectedRevision': 'delivers against the exact order',
  'orders.dispute expectedRevision': 'disputes the exact order',
  'orders.refund expectedRevision': 'refunds against the exact order',
  'orders.propose-settlement expectedRevision': 'proposes against the exact order',
  'orders.respond-settlement expectedRevision': 'consent to the exact settlement',
  'payments.pay expectedRevision': 'pays the exact request',
  'deposits.release expectedRevision': 'moves held money to its payer',
  'deposits.settle expectedRevision': 'moves held money to its beneficiary',
};

test('every revision is either filled for your own resource or kept, with a reason', () => {
  const required: string[] = [];
  const optional: string[] = [];
  for (const tool of OPEN_SOCIETY_TOOLS)
    for (const argument of Object.keys(tool.inputSchema.properties))
      if (
        /revision|version/i.test(argument) &&
        (tool.mutates || tool.inputSchema.required.includes(argument))
      )
        (tool.inputSchema.required.includes(argument) ? required : optional).push(
          `${tool.name} ${argument}`,
        );
  expect(required.sort()).toEqual(Object.keys(KEPT).sort());
  // An optional revision is filled by the shared accessor, or was optional before this round.
  const before = [
    'cognition.update expectedRevision',
    'stocks.withdraw expectedRevision',
    'construction.create expectedBuildingRevision',
    // Required by the tool when the parcel ships an order (the order's exact revision).
    'parcels.send expectedRevision',
    // Optional for a new routine; the routine handler requires it when changing an existing one.
    'routines.set expectedRevision',
    'routines.pause expectedRevision',
    'routines.resume expectedRevision',
    'routines.cancel expectedRevision',
  ];
  for (const entry of optional) {
    const [name, argument] = entry.split(' ') as [string, string];
    if (before.includes(entry)) continue;
    expect(CURRENT_REVISIONS[name]?.[argument], entry).toBeDefined();
  }
});
