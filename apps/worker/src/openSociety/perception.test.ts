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
import { OpenSocietyRuntime } from './runtime';
import { residentPerceptionContext } from './perception/residentPerception';
import { presenceIndexFromResidents } from './nearby/nearbyIndex';
import type { OpenSocietyState } from './types';
import { smallCounty } from './testFixtures/smallTownDefinition';
import { createOpenSocietyManifest } from './testFixtures/manifests';

const HOUR = 3_600_000;

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'resident-perception-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    definition: smallCounty(3),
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
    households,
    agreements,
    presenceIndex: presenceIndexFromResidents(residents),
  } as unknown as OpenSocietyState;
  const manifest = { ...t.manifest, townDefinition: COUNTY_TOWN_2024_G2_DEFINITION };
  return { state, manifest, now, hereId };
}

describe('resident-perception-v1 projection', () => {
  test("isolates information gaps: another resident's messages, household and private facts never appear", () => {
    const t = setup();
    const { state, manifest } = withFacts(t, { samePlace: false, seeded: false });
    const perception = residentPerceptionContext(state, manifest, t.a)!;
    expect(perception.here.people).toEqual([]);
    expect(perception.unread.items).toEqual([]);
    expect(perception.household).toEqual({
      partners: [],
      kin: [],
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
});
