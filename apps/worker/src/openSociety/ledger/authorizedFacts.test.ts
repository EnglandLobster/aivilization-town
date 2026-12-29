/**
 * Phase 1 lane A read-side acceptance: complete authorised facts before presentation truncation,
 * necessary-facts extraction, learned-time and revocation boundaries, privacy, same-name identity,
 * old-town byte stability and the read-only commit-prefix entry.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { buildAuthorizedFactProjection, lookupAuthorizedFactDetail } from './authorizedFacts';
import { queryNecessaryFacts } from './necessaryFacts';
import { smallCounty } from '../testFixtures/smallTownDefinition';
import { createOpenSocietyManifest } from '../testFixtures/manifests';

const DAY = 86_400_000;
const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function baseTown(count = 12) {
  const root = mkdtempSync(join(tmpdir(), 'memarch-lane-a-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createOpenSocietyManifest({
    definition: smallCounty(count),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  return {
    root,
    runtime,
    manifest,
    state: runtime.state,
    ids: manifest.residents.map((resident) => resident.id),
  };
}

const asState = (value: Record<string, unknown>): OpenSocietyState =>
  value as unknown as OpenSocietyState;

function atTime(base: OpenSocietyState, now: number): OpenSocietyState {
  return {
    ...base,
    world: { ...base.world, clock: { ...base.world.clock, now } },
  };
}

describe('authorized facts: complete history before presentation truncation', () => {
  test('the fifth default of one person and its later court remedy stay together in one necessary line', () => {
    const { manifest, state: base, ids } = baseTown(4);
    const viewer = ids[0]!;
    const peer = ids[1]!;
    const now = 5 * DAY;
    const obligations: Record<string, unknown> = {};
    for (let index = 1; index <= 5; index++) {
      obligations[`loan-${index}-ob`] = {
        id: `loan-${index}-ob`,
        source: { kind: 'opening', id: `loan-${index}` },
        debtorId: peer,
        creditorId: viewer,
        content: { kind: 'money', amountCents: 100_000 + index * 1000 },
        dueAt: 1000 + index * 100,
        graceUntil: 1100 + index * 100,
        status: 'defaulted',
        createdAt: 500 + index * 10,
        closedAt: 1200 + index * 100,
        defaultedAt: 1100 + index * 100,
      };
    }
    const cases = {
      'case-5': {
        id: 'case-5',
        filerId: viewer,
        respondentId: peer,
        subject: { kind: 'obligation', id: 'loan-5-ob' },
        claim: '第五次违约不还钱',
        judgeKind: 'court',
        status: 'ruled',
        filedAt: 2000,
        ruling: {
          text: '判令限期归还本金和利息',
          remedies: [{ kind: 'transfer', from: peer, to: viewer, amountCents: 105_000 }],
          at: 2500,
        },
      },
    };
    const state = atTime(
      asState({
        ...base,
        agreements: {
          agreements: {},
          obligations,
          cases,
          openAgreements: [],
          openObligations: Object.keys(obligations),
          openCases: [],
        },
      }),
      now,
    );
    const projection = buildAuthorizedFactProjection(state, manifest, viewer);
    const breaches = projection.facts.filter(
      (fact) =>
        (fact.source.channel === 'credit' || fact.source.channel === 'agreement') &&
        fact.source.recordKind === 'obligation',
    );
    expect(breaches).toHaveLength(5);
    const remedyFact = projection.facts.find((fact) => fact.originalRef === 'court-ruling:case-5');
    expect(remedyFact?.summary).toContain('判令限期归还');
    expect(remedyFact?.summary).toContain('1050');
    expect(remedyFact?.originalText).toBe('判令限期归还本金和利息');

    const necessary = queryNecessaryFacts({
      state,
      manifest,
      viewerId: viewer,
      decisionType: '借入借出',
      counterpartyId: peer,
    });
    const fifth = necessary.items.find(
      (item) => item.category === 'breach-remedy' && item.originalRef === 'credit:loan-5-ob',
    );
    expect(fifth).toBeDefined();
    expect(fifth?.line).toContain('历史违约');
    expect(fifth?.line).toContain('后来补救');
    expect(fifth?.line).toContain('第五次违约不还钱');
    expect(fifth?.line).toContain('判令限期归还本金和利息');
    expect(fifth?.line).toContain('1050');
    expect(fifth?.originalRefs).toContain('credit:loan-5-ob');
    expect(fifth?.originalRefs).toContain('court-ruling:case-5');
    expect(fifth?.details.ref).toBe('credit:loan-5-ob');
    const breachRemedies = necessary.items.filter((item) => item.category === 'breach-remedy');
    expect(breachRemedies).toHaveLength(5);
    // Details lookup returns the authorised full record for the fifth breach reference.
    const detail = lookupAuthorizedFactDetail({
      state,
      manifest,
      viewerId: viewer,
      originalRef: 'credit:loan-5-ob',
    });
    expect(detail?.access).toBe('full');
    expect(detail?.fact.originalText).toBeUndefined();
  });

  test('private messages and whisper text never reach a bystander, while speech does', () => {
    const { manifest, state: base, ids } = baseTown(4);
    const speaker = ids[1]!;
    const recipient = ids[2]!;
    const bystander = ids[3]!;
    const state = atTime(
      asState({
        ...base,
        information: {
          ...base.information,
          messages: {
            'msg-secret': {
              id: 'msg-secret',
              senderId: speaker,
              recipientId: recipient,
              content: '私信里的秘密金额三百元',
              sentAt: 100,
            },
          },
        },
        inPerson: {
          version: 'resident-in-person-v1',
          statements: {
            'whisper-1': {
              id: 'whisper-1',
              speakerId: speaker,
              recipientIds: [recipient],
              locationId: 'home',
              at: 120,
              chars: 14,
              content: '耳语里的秘密存了五百元',
              whisper: true,
              overheardBy: [bystander],
            },
            'speech-1': {
              id: 'speech-1',
              speakerId: speaker,
              recipientIds: [recipient],
              locationId: 'home',
              at: 140,
              chars: 8,
              content: '当众说出的公开消息',
              overheardBy: [bystander],
            },
          },
        },
      }),
      1000,
    );
    const projection = buildAuthorizedFactProjection(state, manifest, bystander);
    const serialized = JSON.stringify(projection);
    expect(serialized).not.toContain('私信里的秘密');
    expect(serialized).not.toContain('耳语里的秘密');
    expect(projection.facts.some((fact) => fact.source.recordId === 'msg-secret')).toBe(false);
    const whisper = projection.facts.find(
      (fact) => fact.source.channel === 'inPerson' && fact.source.recordId === 'whisper-1',
    );
    expect(whisper?.role).toBe('bystander');
    expect(whisper?.summary).toContain('低声说话');
    expect(whisper?.originalText).toBeUndefined();
    const speech = projection.facts.find(
      (fact) => fact.source.channel === 'inPerson' && fact.source.recordId === 'speech-1',
    );
    expect(speech?.originalText).toBe('当众说出的公开消息');

    const recipientView = buildAuthorizedFactProjection(state, manifest, recipient);
    expect(recipientView.facts.some((fact) => fact.source.recordId === 'msg-secret')).toBe(true);
    expect(JSON.stringify(recipientView)).toContain('私信里的秘密');
  });

  test('a day-1 departure learned only on day 5 is absent from the day-3 view', () => {
    const { manifest, state: base, ids } = baseTown(4);
    const viewer = ids[0]!;
    const owner = ids[1]!;
    const agreementId = 'ag-depart';
    const stateBase = asState({
      ...base,
      world: {
        ...base.world,
        enterprises: {
          ...base.world.enterprises,
          shop: {
            enterpriseId: 'shop',
            name: '小铺',
            ownerAgentId: owner,
            occupationName: '店员',
            employeeAgentIds: [viewer],
            status: 'active',
            foundedAt: DAY,
            balance: 0,
            inventory: {},
          },
        },
      },
      agreements: {
        agreements: {
          [agreementId]: {
            id: agreementId,
            proposerId: owner,
            counterpartyIds: [viewer],
            text: '来小铺当店员',
            legs: [
              {
                kind: 'employ',
                from: owner,
                to: viewer,
                enterpriseId: 'shop',
                occupation: '店员',
                dailyCents: 10_000,
                everyMs: DAY,
                until: DAY,
              },
            ],
            status: 'accepted',
            proposedAt: DAY,
            expiresAt: 10 * DAY,
            decidedAt: DAY,
          },
        },
        obligations: {},
        cases: {},
        openAgreements: [],
        openObligations: [],
        openCases: [],
      },
    });
    const learnedDay5 = {
      learnedAtBySource: {
        [`agreement:${agreementId}:leg:0`]: 5 * DAY,
        [`${agreementId}:leg:0`]: 5 * DAY,
      },
    };
    const day3 = buildAuthorizedFactProjection(atTime(stateBase, 3 * DAY), manifest, viewer, {
      now: 3 * DAY,
      ...learnedDay5,
    });
    expect(
      day3.facts.some(
        (fact) =>
          fact.source.channel === 'employment' ||
          fact.source.channel === 'wage-term' ||
          fact.summary.includes('已离职'),
      ),
    ).toBe(false);
    const necessaryDay3 = queryNecessaryFacts({
      state: atTime(stateBase, 3 * DAY),
      manifest,
      viewerId: viewer,
      decisionType: '雇人应聘',
      now: 3 * DAY,
      ...learnedDay5,
    });
    expect(
      necessaryDay3.items.some(
        (item) => item.category === 'wage-term' || item.line.includes('已离职'),
      ),
    ).toBe(false);

    const day5 = buildAuthorizedFactProjection(atTime(stateBase, 5 * DAY), manifest, viewer, {
      now: 5 * DAY,
      ...learnedDay5,
    });
    const departed = day5.facts.find((fact) => fact.source.channel === 'employment');
    expect(departed).toBeDefined();
    expect(departed?.learnedAt).toBe(5 * DAY);
    expect(departed?.invalidatedAt).toBe(DAY);
    expect(departed?.summary).toContain('已离职');
    const wageTerm = day5.facts.find((fact) => fact.source.channel === 'wage-term');
    expect(wageTerm?.learnedAt).toBe(5 * DAY);
    const necessaryDay5 = queryNecessaryFacts({
      state: atTime(stateBase, 5 * DAY),
      manifest,
      viewerId: viewer,
      decisionType: '雇人应聘',
      now: 5 * DAY,
      ...learnedDay5,
    });
    expect(necessaryDay5.items.some((item) => item.category === 'wage-term')).toBe(true);
  });

  test('revocation keeps pre-revocation knowledge, blocks later today-details, and marks details learned-only', () => {
    const { manifest, state: base, ids } = baseTown(4);
    const viewer = ids[0]!;
    const peer = ids[1]!;
    const now = 5 * DAY;
    // Two hands were hired into the viewer's shop, one before it closed and one, on paper, after.
    const firm = {
      enterpriseId: 'shop',
      name: '小铺',
      occupationName: '店员',
      employeeAgentIds: [peer],
      status: 'active',
      foundedAt: DAY,
      balance: 0,
      inventory: {},
    };
    const hired = (id: string, at: number) => ({
      id,
      proposerId: viewer,
      counterpartyIds: [peer],
      text: '长期雇工',
      legs: [
        {
          kind: 'employ',
          from: viewer,
          to: peer,
          enterpriseId: firm.enterpriseId,
          occupation: '店员',
          dailyCents: 10_000,
          everyMs: DAY,
          until: 30 * DAY,
        },
      ],
      status: 'accepted',
      proposedAt: at,
      decidedAt: at,
      expiresAt: at + DAY,
    });
    const at = (closedAt: number | undefined) =>
      atTime(
        asState({
          ...base,
          world: {
            ...base.world,
            enterprises: {
              ...base.world.enterprises,
              [firm.enterpriseId]: {
                ...firm,
                ownerAgentId: closedAt === undefined ? viewer : peer,
                ...(closedAt === undefined ? {} : { status: 'closed', closedAt }),
              },
            },
          },
          agreements: {
            agreements: { before: hired('before', 2 * DAY), after: hired('after', 4 * DAY) },
            obligations: {},
            cases: {},
            openAgreements: [],
            openObligations: [],
            openCases: [],
          },
        }),
        now,
      );
    const contracts = (state: OpenSocietyState, options = {}) =>
      buildAuthorizedFactProjection(state, manifest, viewer, options)
        .facts.filter((fact) => fact.source.recordKind === 'employment-contract')
        .map((fact) => fact.source.originalRef);
    const open = contracts(at(undefined));
    expect(open).toHaveLength(2);
    const [before, after] = open as [string, string];
    const state = at(3 * DAY);
    expect(contracts(state)).toEqual([before]);
    const detail = (originalRef: string) =>
      lookupAuthorizedFactDetail({ state, manifest, viewerId: viewer, originalRef });
    expect(detail(before)).toMatchObject({ access: 'learned-only', reason: 'permission-revoked' });
    expect(detail(after)).toBeUndefined();
    // The same boundary works when the instant is supplied explicitly.
    const explicit = { revokedAtByScope: { [`enterprise:${firm.enterpriseId}`]: DAY } };
    expect(contracts(state, explicit)).toEqual([]);
  });

  test('two people with the same display name are never merged', () => {
    const { manifest: baseManifest, state: base, ids } = baseTown(5);
    const viewer = ids[0]!;
    const first = ids[1]!;
    const second = ids[2]!;
    const manifest = {
      ...baseManifest,
      residents: baseManifest.residents.map((resident) =>
        resident.id === first || resident.id === second
          ? { ...resident, displayName: '同名' }
          : resident,
      ),
    } as OpenSocietyManifest;
    const messages = {
      'm-a': {
        id: 'm-a',
        senderId: first,
        recipientId: viewer,
        content: '甲的独有往来',
        sentAt: 100,
      },
      'm-b': {
        id: 'm-b',
        senderId: second,
        recipientId: viewer,
        content: '乙的独有往来',
        sentAt: 110,
      },
    };
    const state = atTime(
      asState({
        ...base,
        information: { ...base.information, messages },
        agreements: {
          agreements: {},
          obligations: {
            'ob-a': {
              id: 'ob-a',
              source: { kind: 'opening', id: 'loan-a' },
              debtorId: first,
              creditorId: viewer,
              content: { kind: 'money', amountCents: 10_000 },
              dueAt: 2 * DAY,
              graceUntil: 3 * DAY,
              status: 'open',
              createdAt: 100,
            },
            'ob-b': {
              id: 'ob-b',
              source: { kind: 'opening', id: 'loan-b' },
              debtorId: second,
              creditorId: viewer,
              content: { kind: 'money', amountCents: 20_000 },
              dueAt: 2 * DAY,
              graceUntil: 3 * DAY,
              status: 'open',
              createdAt: 110,
            },
          },
          cases: {},
          openAgreements: [],
          openObligations: ['ob-a', 'ob-b'],
          openCases: [],
        },
      }),
      10 * DAY,
    );
    const projection = buildAuthorizedFactProjection(state, manifest, viewer);
    const forFirst = projection.facts.filter((fact) => fact.peerId === first);
    const forSecond = projection.facts.filter((fact) => fact.peerId === second);
    expect(forFirst.length).toBeGreaterThan(0);
    expect(forSecond.length).toBeGreaterThan(0);
    expect(forFirst.every((fact) => fact.peerName === '同名')).toBe(true);
    expect(forSecond.every((fact) => fact.peerName === '同名')).toBe(true);
    expect(forFirst.some((fact) => fact.summary.includes('乙的独有往来'))).toBe(false);
    expect(forSecond.some((fact) => fact.summary.includes('甲的独有往来'))).toBe(false);
    const necessary = queryNecessaryFacts({
      state,
      manifest,
      viewerId: viewer,
      decisionType: '借入借出',
      counterpartyId: first,
    });
    expect(necessary.items.some((item) => item.peerId === first)).toBe(true);
    expect(necessary.items.some((item) => item.peerId === second)).toBe(false);
    expect(necessary.items.some((item) => item.line.includes('乙的独有往来'))).toBe(false);
  });

  test('necessary facts cover reminders, due/overdue dates, changes, pending replies, authority and wage terms', () => {
    const { manifest, state: base, ids } = baseTown(5);
    const viewer = ids[0]!;
    const peer = ids[1]!;
    const now = 5 * DAY;
    const state = atTime(
      asState({
        ...base,
        reminders: {
          'rem-due': {
            id: 'rem-due',
            ownerId: viewer,
            at: now - 1000,
            text: '今天\n还钱',
            done: false,
          },
          'rem-later': {
            id: 'rem-later',
            ownerId: viewer,
            at: now + 1000,
            text: '还没到点',
            done: false,
          },
        },
        world: {
          ...base.world,
          enterprises: {
            ...base.world.enterprises,
            shop: {
              enterpriseId: 'shop',
              name: '小铺',
              ownerAgentId: viewer,
              occupationName: '店员',
              employeeAgentIds: [peer],
              status: 'active',
              foundedAt: 100,
              balance: 0,
              inventory: {},
            },
          },
        },
        information: {
          ...base.information,
          messages: {
            'msg-wish': {
              id: 'msg-wish',
              senderId: peer,
              recipientId: viewer,
              content: '我想帮他',
              sentAt: now - 500,
            },
          },
        },
        agreements: {
          agreements: {
            'ag-live': {
              id: 'ag-live',
              proposerId: viewer,
              counterpartyIds: [peer],
              text: '一起修缮屋顶',
              legs: [],
              status: 'accepted',
              proposedAt: 100,
              expiresAt: 9 * DAY,
              decidedAt: 110,
            },
            'ag-open': {
              id: 'ag-open',
              proposerId: peer,
              counterpartyIds: [viewer],
              text: '请你明天帮工',
              legs: [],
              status: 'open',
              proposedAt: now - 1000,
              expiresAt: now + Math.floor(DAY / 2),
            },
            'ag-cancel': {
              id: 'ag-cancel',
              proposerId: viewer,
              counterpartyIds: [peer],
              text: '原定帮工取消',
              legs: [],
              status: 'withdrawn',
              proposedAt: now - 5000,
              expiresAt: now + DAY,
              decidedAt: now - 4000,
            },
            'ag-employ': {
              id: 'ag-employ',
              proposerId: viewer,
              counterpartyIds: [peer],
              text: '来小铺当店员',
              legs: [
                {
                  kind: 'employ',
                  from: viewer,
                  to: peer,
                  enterpriseId: 'shop',
                  occupation: '店员',
                  dailyCents: 12_000,
                  everyMs: DAY,
                  until: now + 30 * DAY,
                },
              ],
              status: 'accepted',
              proposedAt: 200,
              expiresAt: 9 * DAY,
              decidedAt: 210,
            },
          },
          obligations: {
            'ob-soon': {
              id: 'ob-soon',
              source: { kind: 'agreement', id: 'ag-live' },
              debtorId: peer,
              creditorId: viewer,
              content: { kind: 'money', amountCents: 12_000 },
              dueAt: now + Math.floor(DAY / 2),
              graceUntil: now + DAY,
              status: 'open',
              createdAt: 300,
            },
            'ob-over': {
              id: 'ob-over',
              source: { kind: 'agreement', id: 'ag-live' },
              debtorId: peer,
              creditorId: viewer,
              content: { kind: 'money', amountCents: 8_000 },
              dueAt: now - 1000,
              graceUntil: now + DAY,
              status: 'open',
              createdAt: 310,
            },
          },
          cases: {},
          openAgreements: ['ag-open'],
          openObligations: ['ob-soon', 'ob-over'],
          openCases: [],
        },
      }),
      now,
    );
    const all = queryNecessaryFacts({
      state,
      manifest,
      viewerId: viewer,
      decisionType: '普通醒来',
    });
    const categories = new Set(all.items.map((item) => item.category));
    for (const category of [
      'contract',
      'unsettled-money',
      'due-soon',
      'overdue',
      'change-or-cancel',
      'reminder',
      'pending-response',
      'authority-permission',
      'wage-term',
    ] as const)
      expect(categories.has(category), category).toBe(true);
    for (const item of all.items) {
      expect(item.line).not.toContain('\n');
      expect(item.line).not.toContain('我想帮他');
      expect(item.originalRef.length).toBeGreaterThan(0);
      expect(item.details.lookup).toBe('authorized-fact-detail');
    }
    const reminder = all.items.find((item) => item.category === 'reminder');
    expect(reminder?.line).toContain('今天 还钱');
    expect(all.items.some((item) => item.originalRef === 'reminder:rem-later')).toBe(false);
    const wage = all.items.find((item) => item.category === 'wage-term');
    expect(wage?.line).toContain('日薪');
    expect(wage?.line).toContain('120 元');
    // A concrete decision type keeps only what that decision needs.
    const borrow = queryNecessaryFacts({
      state,
      manifest,
      viewerId: viewer,
      decisionType: '借入借出',
    });
    expect(borrow.items.some((item) => item.category === 'wage-term')).toBe(false);
    expect(borrow.items.some((item) => item.category === 'unsettled-money')).toBe(true);
  });
});
