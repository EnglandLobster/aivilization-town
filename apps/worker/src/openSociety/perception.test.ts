/**
 * `resident-perception-v1`: the natural, bounded perception projection and its information gap.
 * Every fact shown is the resident's own or public at this place; never another resident's
 * inventory, illness, private thoughts, messages, relationships, accounts or firm stock.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import { createOpenSocietyManifest } from './manifest';
import { OpenSocietyRuntime } from './runtime';
import { residentPerceptionContext } from './perception/residentPerception';
import { presenceIndexFromResidents } from './nearby/nearbyIndex';
import type { WorldCommandPolicies } from '@aivilization/world';
import type { OpenSocietyState } from './types';
import { buildOpenResidentContext } from './context';

const HOUR = 3_600_000;
const policies = {} as WorldCommandPolicies;

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'resident-perception-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    count: 3,
    continuity: true,
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    addressedWake: true,
    interrupts: true,
    nearby: true,
    household: true,
  });
  const manifest = {
    ...base,
    policy: { ...base.policy, perception: { version: 'resident-perception-v1' as const } },
  };
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const [a, b, c] = manifest.residents.map((resident) => resident.id) as [string, string, string];
  const name = (id: string) => manifest.residents.find((r) => r.id === id)?.displayName ?? id;
  return { root, manifest, runtime, a, b, c, name };
}

function withFacts(
  t: ReturnType<typeof setup>,
  options: { readonly samePlace?: boolean; readonly seeded?: boolean } = {},
) {
  const now = 10 * HOUR;
  const placeIds = Object.keys(t.runtime.state.world.locations);
  const hereId = placeIds[0]!;
  const awayId = placeIds.find((id) => id !== hereId) ?? hereId;
  const baseWorld = t.runtime.state.world;
  const world = {
    ...baseWorld,
    clock: { ...baseWorld.clock, now },
    weather: { current: 'rainy' as const, since: now - 5 * HOUR },
    agents: {
      ...baseWorld.agents,
      [t.a]: {
        ...baseWorld.agents[t.a]!,
        locationId: hereId,
        physiology: { satiety: 55, energy: 66, health: 88 },
      },
      [t.b]: {
        ...baseWorld.agents[t.b]!,
        locationId: options.samePlace === false ? awayId : hereId,
        physiology: { satiety: 1, energy: 2, health: 3 },
      },
      [t.c]: { ...baseWorld.agents[t.c]!, locationId: awayId },
    },
  };
  const residents = {
    ...t.runtime.state.residents,
    [t.a]: {
      ...t.runtime.state.residents[t.a]!,
      presence: { locationId: hereId, arrivedAt: now - 2 * HOUR },
      unreadMessageIds: options.seeded === false ? [] : ['m-own'],
    },
    [t.b]: {
      ...t.runtime.state.residents[t.b]!,
      presence: {
        locationId: options.samePlace === false ? awayId : hereId,
        arrivedAt: now - HOUR,
      },
      unreadMessageIds: ['m-secret'],
    },
    [t.c]: { ...t.runtime.state.residents[t.c]!, unreadMessageIds: [] },
  };
  const information = {
    ...t.runtime.state.information,
    spaces: {
      ...t.runtime.state.information.spaces,
      'space-public': {
        id: 'space-public',
        ownerId: 'public',
        title: '镇公告',
        visibility: 'public' as const,
        posting: 'owner' as const,
        members: [],
        revision: 1,
        createdAt: now - 10 * HOUR,
      },
      'space-private': {
        id: 'space-private',
        ownerId: t.b,
        title: '私密笔记',
        visibility: 'private' as const,
        posting: 'owner' as const,
        members: [],
        revision: 1,
        createdAt: now - 10 * HOUR,
      },
    },
    documents: {
      ...t.runtime.state.information.documents,
      'post-1': {
        id: 'post-1',
        spaceId: 'space-public',
        path: 'notice-1',
        authorId: t.b,
        content: '明天集市照常开。',
        revision: 1,
        createdAt: now - HOUR,
        updatedAt: now - HOUR,
        deleted: false,
        title: '集市告示',
        relatedTo: hereId,
      },
      'post-secret': {
        id: 'post-secret',
        spaceId: 'space-private',
        path: 'secret-1',
        authorId: t.b,
        content: '私人秘密内容',
        revision: 1,
        createdAt: now - HOUR,
        updatedAt: now - HOUR,
        deleted: false,
        title: '私人秘密标题',
        relatedTo: hereId,
      },
    },
    messages: {
      ...t.runtime.state.information.messages,
      'm-own': {
        id: 'm-own',
        senderId: t.b,
        recipientId: t.a,
        content: '今晚一起对账，带上账本。',
        sentAt: now - 10 * 60_000,
      },
      'm-secret': {
        id: 'm-secret',
        senderId: t.c,
        recipientId: t.b,
        content: '别人的私密信：我的库存有 999 件。',
        sentAt: now - 10 * 60_000,
      },
    },
  };
  const appointments =
    options.seeded === false
      ? { version: 'appointments-v1' as const, items: {} }
      : {
          version: 'appointments-v1' as const,
          items: {
            'ap-own': {
              id: 'ap-own',
              kind: 'meet',
              organizerId: t.b,
              inviteeIds: [t.a],
              placeId: hereId,
              startAt: now + HOUR,
              endAt: now + 2 * HOUR,
              note: '带上账本',
              proposedAt: now - 30 * 60_000,
              replies: { [t.a]: 'accepted' as const },
              status: 'open' as const,
              departures: {},
            },
            'ap-other': {
              id: 'ap-other',
              kind: 'secret-meet',
              organizerId: t.b,
              inviteeIds: [t.c],
              placeId: hereId,
              startAt: now + 2 * HOUR,
              endAt: now + 3 * HOUR,
              note: '别人的私人约定',
              proposedAt: now - 30 * 60_000,
              replies: { [t.c]: 'accepted' as const },
              status: 'open' as const,
              departures: {},
            },
          },
        };
  const households =
    options.seeded === false
      ? {
          version: 'household-registry-v1' as const,
          partnerships: {},
          proposals: {},
          kin: {},
          agreements: {},
        }
      : {
          version: 'household-registry-v1' as const,
          partnerships: {
            'p-own': {
              id: 'p-own',
              memberIds: [t.a, t.b] as [string, string],
              since: now - 30 * HOUR,
              revision: 1,
              status: 'active' as const,
            },
            'p-other': {
              id: 'p-other',
              memberIds: [t.b, t.c] as [string, string],
              since: now - 30 * HOUR,
              revision: 1,
              status: 'active' as const,
            },
          },
          proposals: {},
          kin: {
            'k-own': {
              id: 'k-own',
              memberIds: [t.a, t.c],
              registeredAt: now - 30 * HOUR,
              revision: 1,
              status: 'active' as const,
            },
          },
          agreements: {},
        };
  const agreements = {
    agreements: {},
    obligations: Object.fromEntries(
      Array.from({ length: 10 }, (_, index) => [
        `ob-${index}`,
        {
          id: `ob-${index}`,
          source: { kind: 'opening' as const, id: 'opening' },
          debtorId: t.a,
          creditorId: t.b,
          content: { kind: 'money' as const, amountCents: 100 + index },
          dueAt: now + (index + 1) * HOUR,
          graceUntil: now + 24 * HOUR,
          status: 'open' as const,
          createdAt: now - HOUR,
        },
      ]),
    ),
    cases: {},
    openAgreements: [],
    openObligations: Array.from({ length: 10 }, (_, index) => `ob-${index}`),
    openCases: [],
  };
  const state = {
    ...t.runtime.state,
    world,
    residents,
    information,
    appointments,
    households,
    agreements,
    presenceIndex: presenceIndexFromResidents(residents),
  } as unknown as OpenSocietyState;
  const manifest = { ...t.manifest, townDefinition: COUNTY_TOWN_2024_G2_DEFINITION };
  return { state, manifest, now, hereId };
}

describe('resident-perception-v1 projection', () => {
  test('shows own body, weather, place, people, public post, own message, appointment, household and stakes', () => {
    const t = setup();
    const { state, manifest, hereId } = withFacts(t);
    const perception = residentPerceptionContext(state, manifest, t.a)!;
    expect(perception.version).toBe('resident-perception-v1');
    expect(perception.body).toMatchObject({
      satiety: 55,
      energy: 66,
      health: 88,
      ill: false,
    });
    expect(perception.weather).toEqual({ kind: 'rainy', label: '下雨', since: 5 * HOUR });
    expect(perception.here.place).toEqual({
      id: hereId,
      name: state.world.locations[hereId]!.name,
    });
    expect(perception.here.people.map((person) => person.id)).toEqual([t.b]);
    expect(perception.here.publicPosts).toEqual(['集市告示']);
    expect(perception.unread.items).toHaveLength(1);
    expect(perception.unread.items[0]).toMatchObject({
      id: 'm-own',
      senderId: t.b,
      senderName: t.name(t.b),
      preview: '今晚一起对账，带上账本。',
    });
    expect(perception.appointments.items).toHaveLength(1);
    expect(perception.appointments.items[0]).toMatchObject({
      id: 'ap-own',
      kind: 'meet',
      placeId: hereId,
      placeName: state.world.locations[hereId]!.name,
      note: '带上账本',
      yourReply: 'accepted',
    });
    expect(perception.household?.partners.map((p) => p.id)).toEqual([t.b]);
    expect(perception.household?.kin.flatMap((g) => g.members.map((m) => m.id))).toEqual([t.c]);
    expect(perception.stakes.lines).toHaveLength(8);
    expect(perception.stakes.total).toBeGreaterThan(8);
    expect(perception.attention.items.length).toBeLessThanOrEqual(12);
    expect(perception.attention.total).toBeGreaterThanOrEqual(perception.attention.items.length);
    const text = JSON.stringify(perception);
    expect(text).not.toMatch(/建议|你应该|快去/u);
    // Own stakes come from the resident's own ledger; another's private post is not here.
    expect(text).not.toContain('私人秘密');

    // The context injects the same slice only when the policy is on.
    const context = buildOpenResidentContext(
      state,
      manifest,
      t.a,
      policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect(context.perception).toEqual(perception);
    const { perception: _perception, ...legacyPolicy } = manifest.policy;
    const legacy = buildOpenResidentContext(
      state,
      { ...manifest, policy: legacyPolicy },
      t.a,
      policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect('perception' in legacy).toBe(false);
  });

  test("isolates information gaps: another resident's messages, appointment, household and private facts never appear", () => {
    const t = setup();
    const { state, manifest } = withFacts(t, { samePlace: false, seeded: false });
    const perception = residentPerceptionContext(state, manifest, t.a)!;
    expect(perception.here.people).toEqual([]);
    expect(perception.unread.items).toEqual([]);
    expect(perception.appointments.items).toEqual([]);
    expect(perception.household).toEqual({
      partners: [],
      kin: [],
      pendingProposals: 0,
      activeAgreements: 0,
    });
    const text = JSON.stringify(perception);
    expect(text).not.toContain('别人的私密信');
    expect(text).not.toContain('999');
    expect(text).not.toContain('别人的私人约定');
    expect(text).not.toContain('p-other');
    expect(text).not.toContain('ap-other');
    expect(text).not.toContain('私人秘密');
    // The other resident's low physiology is never surfaced as this resident's own body.
    expect(perception.body.satiety).toBe(55);
    expect(text).not.toContain('"satiety":1');
    // The fallback public view still declares the place, without exposing private facts.
    expect(perception.here.totalPeople).toBe(0);
  });

  test('critical own danger rises to the front of the bounded attention list', () => {
    const t = setup();
    const { state: base, manifest } = withFacts(t);
    const world = {
      ...base.world,
      agents: {
        ...base.world.agents,
        [t.a]: {
          ...base.world.agents[t.a]!,
          physiology: { satiety: 5, energy: 66, health: 88 },
        },
      },
    };
    const state = { ...base, world } as OpenSocietyState;
    const perception = residentPerceptionContext(state, manifest, t.a)!;
    expect(perception.attention.items[0]?.kind).toBe('body');
    expect(perception.attention.items[0]?.critical).toBe(true);
  });
});
