/**
 * Phase 1 lane A read-side acceptance: complete authorised facts before presentation truncation,
 * necessary-facts extraction, learned-time and revocation boundaries, privacy, same-name identity,
 * old-town byte stability and the read-only commit-prefix entry.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { townDefinitionReference, type TownDefinition } from '@aivilization/world';
import { createOpenSocietyManifest } from '../manifest';
import { buildOpenResidentContext } from '../context';
import { createTownManifest } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { applyOpenSocietyEffects } from '../state';
import type { OpenSocietyEffects, OpenSocietyManifest, OpenSocietyState } from '../types';
import {
  applyAuthorizedFactsPresentation,
  buildAuthorizedFactProjection,
  lookupAuthorizedFactDetail,
} from './authorizedFacts';
import { queryNecessaryFacts } from './necessaryFacts';
import {
  loadReadOnlyOpenSocietyState,
  queryAuthorizedFactsReadOnly,
} from './readOnlyAuthorizedFacts';
import { buildPeerFactsContext } from './peerFactsContext';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function baseTown(count = 12) {
  const root = mkdtempSync(join(tmpdir(), 'memarch-lane-a-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createOpenSocietyManifest({ count, continuity: true });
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
  test('an eighth peer and more than four facts per peer survive full generation and necessary facts', () => {
    const { manifest, state: base, ids } = baseTown(12);
    const viewer = ids[0]!;
    const peers = ids.slice(1, 11);
    const now = 10 * DAY;
    const messages: Record<string, unknown> = {};
    const obligations: Record<string, unknown> = {};
    peers.forEach((peer, index) => {
      for (let n = 0; n < 5; n++) {
        const id = `m-${index}-${n}`;
        messages[id] = {
          id,
          senderId: peer,
          recipientId: viewer,
          content: `第${index + 1}人第${n + 1}条往来`,
          sentAt: 500 + index * 100 + n,
        };
      }
      const obligationId = `ob-${index}`;
      obligations[obligationId] = {
        id: obligationId,
        source: { kind: 'opening', id: `loan-${index}` },
        debtorId: peer,
        creditorId: viewer,
        content: { kind: 'money', amountCents: 10_000 + index },
        dueAt: now + 2 * DAY,
        graceUntil: now + 3 * DAY,
        status: 'open',
        createdAt: 200 + index,
      };
    });
    const state = atTime(
      asState({
        ...base,
        information: { ...base.information, messages },
        agreements: {
          agreements: {},
          obligations,
          cases: {},
          openAgreements: [],
          openObligations: Object.keys(obligations),
          openCases: [],
        },
      }),
      now,
    );
    const projection = buildAuthorizedFactProjection(state, manifest, viewer);
    const factPeers = new Set(
      projection.facts.map((fact) => fact.peerId).filter((id): id is string => id !== undefined),
    );
    for (const peer of peers) expect(factPeers.has(peer)).toBe(true);
    for (const peer of peers) {
      const inbox = projection.facts.filter(
        (fact) => fact.peerId === peer && fact.source.channel === 'message-inbox',
      );
      expect(inbox).toHaveLength(5);
      // Every full fact keeps its original reference, role, source, both times and the full text.
      for (const fact of inbox) {
        expect(fact.originalRef).toBe(`message-inbox:${fact.source.recordId}`);
        expect(fact.role).toBe('recipient');
        expect(fact.source.recordKind).toBe('message');
        expect(typeof fact.occurredAt).toBe('number');
        expect(typeof fact.learnedAt).toBe('number');
        expect(fact.originalText).toContain('往来');
      }
    }
    const factsForPeer = (peer: string) => projection.facts.filter((fact) => fact.peerId === peer);

    const legacy = buildPeerFactsContext(state, manifest, viewer, { unreadSenders: peers });
    expect(legacy?.peers).toHaveLength(7);
    for (const peer of legacy?.peers ?? []) expect(peer.facts.length).toBeLessThanOrEqual(4);
    const omittedPeer = peers.find(
      (peer) => !(legacy?.peers ?? []).some((entry) => entry.peerId === peer),
    );
    if (omittedPeer === undefined) throw new Error('expected an eighth peer beyond the legacy cap');
    const fullForOmitted = factsForPeer(omittedPeer);
    expect(fullForOmitted.length).toBeGreaterThan(4);

    // Presentation truncation is applied only afterwards; it never changes the full projection.
    const presented = applyAuthorizedFactsPresentation(projection, {
      maxPeers: 7,
      factsPerPeer: 4,
    });
    expect(presented.totalFacts).toBe(projection.facts.length);
    expect(presented.omittedPeers).toBeGreaterThanOrEqual(3);
    expect(presented.omittedFacts).toBeGreaterThan(0);
    expect(presented.presentation.facts.every((fact) => fact.summary.length > 0)).toBe(true);

    // The necessary-facts entry still reaches the omitted eighth peer's open debt.
    const necessary = queryNecessaryFacts({
      state,
      manifest,
      viewerId: viewer,
      decisionType: '借入借出',
      counterpartyId: omittedPeer,
      commitPrefix: state.revision,
    });
    const omittedDebt = necessary.items.find(
      (item) => item.category === 'unsettled-money' && item.peerId === omittedPeer,
    );
    expect(omittedDebt).toBeDefined();
    expect(omittedDebt?.details).toEqual({
      lookup: 'authorized-fact-detail',
      ref: omittedDebt?.originalRef,
      recordKind: 'obligation',
    });
    expect(omittedDebt?.details.ref).toMatch(/^credit:ob-/);
  });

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
            maxEmployees: 5,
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
            counterpartyId: viewer,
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
    const mandate = {
      id: 'mand1',
      principalId: viewer,
      runnerId: peer,
      programId: 'prog1',
      programRevision: 1,
      maxRuns: 5,
      usedRuns: 1,
      expiresAt: 10 * DAY,
      revoked: true,
      revision: 2,
      at: 3 * DAY,
    };
    const messages = {
      'msg-pre': {
        id: 'msg-pre',
        senderId: peer,
        recipientId: viewer,
        content: '撤权前已经知道的事',
        sentAt: 2 * DAY,
        mandateId: 'mand1',
      },
      'msg-post': {
        id: 'msg-post',
        senderId: peer,
        recipientId: viewer,
        content: '撤权后才发生的秘密',
        sentAt: 4 * DAY,
        mandateId: 'mand1',
      },
      'msg-today': {
        id: 'msg-today',
        senderId: peer,
        recipientId: viewer,
        content: '今天的新秘密',
        sentAt: 5 * DAY,
        mandateId: 'mand1',
      },
    };
    const state = atTime(
      asState({
        ...base,
        coordination: {
          policy: {},
          programs: {},
          history: {},
          mandates: { mand1: mandate },
          schedules: {},
          runs: {},
        },
        information: { ...base.information, messages },
      }),
      now,
    );
    const projection = buildAuthorizedFactProjection(state, manifest, viewer);
    const pre = projection.facts.find(
      (fact) => fact.source.channel === 'message-inbox' && fact.source.recordId === 'msg-pre',
    );
    expect(pre?.originalText).toBe('撤权前已经知道的事');
    expect(JSON.stringify(projection)).not.toContain('撤权后才发生的秘密');
    expect(JSON.stringify(projection)).not.toContain('今天的新秘密');
    expect(projection.facts.some((fact) => fact.source.recordId === 'msg-post')).toBe(false);
    expect(projection.facts.some((fact) => fact.source.recordId === 'msg-today')).toBe(false);
    const detailPre = lookupAuthorizedFactDetail({
      state,
      manifest,
      viewerId: viewer,
      originalRef: 'message-inbox:msg-pre',
    });
    expect(detailPre?.access).toBe('learned-only');
    expect(detailPre?.reason).toBe('permission-revoked');
    expect(detailPre?.fact.originalText).toBe('撤权前已经知道的事');
    const detailPost = lookupAuthorizedFactDetail({
      state,
      manifest,
      viewerId: viewer,
      originalRef: 'message-inbox:msg-post',
    });
    expect(detailPost).toBeUndefined();

    // The same boundary works when the revocation instant is supplied explicitly.
    const liveMandateState = atTime(
      asState({
        ...base,
        coordination: {
          ...(base.coordination ?? {}),
          policy: {},
          programs: {},
          history: {},
          mandates: { mand1: { ...mandate, revoked: false } },
          schedules: {},
          runs: {},
        },
        information: { ...base.information, messages },
      }),
      now,
    );
    const explicit = buildAuthorizedFactProjection(liveMandateState, manifest, viewer, {
      revokedAtByScope: { 'mandate:mand1': 3 * DAY },
    });
    expect(explicit.facts.some((fact) => fact.source.recordId === 'msg-pre')).toBe(true);
    expect(explicit.facts.some((fact) => fact.source.recordId === 'msg-post')).toBe(false);
    expect(explicit.facts.some((fact) => fact.source.recordId === 'msg-today')).toBe(false);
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
              maxEmployees: 5,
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
              counterpartyId: peer,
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
              counterpartyId: viewer,
              text: '请你明天帮工',
              legs: [],
              status: 'open',
              proposedAt: now - 1000,
              expiresAt: now + Math.floor(DAY / 2),
            },
            'ag-cancel': {
              id: 'ag-cancel',
              proposerId: viewer,
              counterpartyId: peer,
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
              counterpartyId: peer,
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

  test('Lane D handoff: wage clauses carry concrete numeric terms from manifest, enterprises and employment agreements', () => {
    const { manifest: baseManifest, state: base, ids } = baseTown(6);
    const viewer = ids[0]!;
    const owner = ids[1]!;
    const publicWorker = ids[2]!;
    const now = 5 * DAY;
    const manifest = {
      ...baseManifest,
      initialWorld: {
        ...baseManifest.initialWorld,
        enterprises: {
          'manifest-shop': {
            enterpriseId: 'manifest-shop',
            name: 'manifest 小店',
            ownerAgentId: owner,
            occupationName: '店员',
            employeeAgentIds: [viewer],
            employeeWageOffers: { [viewer]: 18_000 },
            jobPosting: { openSlots: 0, wageOffer: 18_000 },
            status: 'active',
            foundedAt: 0,
          },
        },
      },
    } as unknown as OpenSocietyManifest;
    const agent = base.world.agents[publicWorker]!;
    const state = atTime(
      asState({
        ...base,
        world: {
          ...base.world,
          agents: {
            ...base.world.agents,
            [publicWorker]: { ...agent, job: '护士' },
          },
          publicLabor: {
            configuration: {
              occupationWages: { 护士: 16_800 },
              pay: { referenceSeconds: 3_600 },
            },
          },
          enterprises: {
            ...base.world.enterprises,
            shop: {
              enterpriseId: 'shop',
              name: '小铺',
              ownerAgentId: owner,
              occupationName: '店员',
              employeeAgentIds: [viewer],
              employeeWageOffers: { [viewer]: 16_800 },
              jobPosting: { openSlots: 1, wageOffer: 16_800 },
              status: 'active',
              foundedAt: 100,
              maxEmployees: 5,
              balance: 0,
              inventory: {},
            },
          },
        },
        agreements: {
          agreements: {
            'ag-employ': {
              id: 'ag-employ',
              proposerId: owner,
              counterpartyId: viewer,
              text: '来店里当店员',
              legs: [
                {
                  kind: 'employ',
                  from: owner,
                  to: viewer,
                  enterpriseId: 'agshop',
                  occupation: '店员',
                  dailyCents: 12_000,
                  everyMs: DAY,
                  until: now + 30 * DAY,
                },
              ],
              status: 'accepted',
              proposedAt: 110,
              expiresAt: now + 30 * DAY,
              decidedAt: 120,
            },
          },
          obligations: {},
          cases: {},
          openAgreements: [],
          openObligations: [],
          openCases: [],
        },
      }),
      now,
    );
    const employeeView = buildAuthorizedFactProjection(state, manifest, viewer);
    const wageFacts = employeeView.facts.filter(
      (fact) => fact.source.channel === 'wage-term' && fact.viewerId === viewer,
    );
    expect(wageFacts.some((fact) => fact.summary.includes('168 元'))).toBe(true);
    expect(wageFacts.some((fact) => fact.summary.includes('120 元'))).toBe(true);
    expect(wageFacts.some((fact) => fact.summary.includes('180 元'))).toBe(true);
    const necessary = queryNecessaryFacts({
      state,
      manifest,
      viewerId: viewer,
      decisionType: '雇人应聘',
      counterpartyId: owner,
    });
    const wageLines = necessary.items
      .filter((item) => item.category === 'wage-term')
      .map((item) => item.line);
    expect(wageLines.some((line) => line.includes('168 元'))).toBe(true);
    expect(wageLines.some((line) => line.includes('120 元'))).toBe(true);
    expect(wageLines.some((line) => line.includes('180 元'))).toBe(true);
    for (const item of necessary.items.filter((entry) => entry.category === 'wage-term')) {
      expect(item.details.lookup).toBe('authorized-fact-detail');
      expect(
        lookupAuthorizedFactDetail({
          state,
          manifest,
          viewerId: viewer,
          originalRef: item.details.ref,
        }),
      ).toBeDefined();
    }

    const publicView = buildAuthorizedFactProjection(state, manifest, publicWorker);
    expect(
      publicView.facts.some(
        (fact) =>
          fact.source.channel === 'wage-term' &&
          fact.summary.includes('护士') &&
          fact.summary.includes('168 元'),
      ),
    ).toBe(true);
  });

  test('Lane D handoff: raw AgreementChanged/ObligationChanged/CaseChanged events yield change facts and real lookup routes', () => {
    const { manifest, state: base, ids } = baseTown(4);
    const viewer = ids[0]!;
    const peer = ids[1]!;
    const now = 5 * DAY;
    const empty = {
      agreements: {},
      obligations: {},
      cases: {},
      openAgreements: [],
      openObligations: [],
      openCases: [],
    };
    const agreement = (
      id: string,
      status: string,
      proposedAt: number,
      decidedAt: number | undefined,
      text: string,
    ) => ({
      id,
      proposerId: viewer,
      counterpartyId: peer,
      text,
      legs: [],
      status,
      proposedAt,
      expiresAt: now + 2 * DAY,
      ...(decidedAt === undefined ? {} : { decidedAt }),
    });
    const declined = agreement('ag-declined', 'declined', 100, 200, '周末一起进货');
    const withdrawn = agreement('ag-withdrawn', 'withdrawn', 110, 210, '原定帮工取消');
    const live = agreement('ag-live', 'accepted', 120, 220, '一起修缮屋顶');
    const open = agreement('ag-open', 'open', now - 1000, undefined, '请你明天帮工');
    const obligation = (
      id: string,
      change: string,
      status: string,
      createdAt: number,
      closedAt: number | undefined,
      source: { kind: string; id: string },
      content: Record<string, unknown>,
      dueAt = now + DAY,
    ) => ({
      obligation: {
        id,
        source,
        debtorId: peer,
        creditorId: viewer,
        content,
        dueAt,
        graceUntil: dueAt + DAY,
        status,
        createdAt,
        ...(closedAt === undefined ? {} : { closedAt }),
      },
      change,
    });
    const obFulCreated = obligation(
      'ob-ful',
      'created',
      'open',
      450,
      undefined,
      { kind: 'agreement', id: 'ag-live' },
      { kind: 'money', amountCents: 12_000 },
      500,
    );
    const obFulDone = obligation(
      'ob-ful',
      'fulfilled',
      'fulfilled',
      450,
      700,
      { kind: 'agreement', id: 'ag-live' },
      { kind: 'money', amountCents: 12_000 },
      500,
    );
    const obExtCreated = obligation(
      'ob-ext',
      'created',
      'open',
      460,
      undefined,
      { kind: 'opening', id: 'opening-ext' },
      { kind: 'money', amountCents: 8_000 },
      now + 2 * DAY,
    );
    const obExtExtended = {
      ...obExtCreated,
      change: 'extended',
      obligation: {
        ...obExtCreated.obligation,
        dueAt: now + 4 * DAY,
        graceUntil: now + 5 * DAY,
      },
    };
    const obSupportCreated = obligation(
      'ob-support',
      'created',
      'open',
      470,
      undefined,
      { kind: 'support', id: 'support-1' },
      { kind: 'money', amountCents: 3_000 },
      480,
    );
    const obSupportDone = obligation(
      'ob-support',
      'fulfilled',
      'fulfilled',
      470,
      800,
      { kind: 'support', id: 'support-1' },
      { kind: 'money', amountCents: 3_000 },
      480,
    );
    const beforeCase = {
      id: 'case-1',
      filerId: viewer,
      respondentId: peer,
      subject: { kind: 'obligation', id: 'ob-ful' },
      claim: '要求归还欠款',
      judgeKind: 'court',
      status: 'open',
      filedAt: 900,
    };
    const ruledCase = {
      ...beforeCase,
      status: 'ruled',
      ruling: {
        text: '判令归还欠款',
        remedies: [{ kind: 'transfer', from: peer, to: viewer, amountCents: 12_000 }],
        at: 1200,
      },
    };
    const events = [
      {
        type: 'AgreementChanged',
        change: 'proposed',
        agreement: agreement('ag-declined', 'open', 100, undefined, declined.text),
      },
      { type: 'AgreementChanged', change: 'declined', agreement: declined },
      {
        type: 'AgreementChanged',
        change: 'proposed',
        agreement: agreement('ag-withdrawn', 'open', 110, undefined, withdrawn.text),
      },
      { type: 'AgreementChanged', change: 'withdrawn', agreement: withdrawn },
      {
        type: 'AgreementChanged',
        change: 'proposed',
        agreement: agreement('ag-live', 'open', 120, undefined, live.text),
      },
      { type: 'AgreementChanged', change: 'accepted', agreement: live },
      { type: 'AgreementChanged', change: 'proposed', agreement: open },
      { type: 'ObligationChanged', change: 'created', obligation: obFulCreated.obligation },
      { type: 'ObligationChanged', change: 'fulfilled', obligation: obFulDone.obligation },
      { type: 'ObligationChanged', change: 'created', obligation: obExtCreated.obligation },
      { type: 'ObligationChanged', change: 'extended', obligation: obExtExtended.obligation },
      { type: 'ObligationChanged', change: 'created', obligation: obSupportCreated.obligation },
      { type: 'ObligationChanged', change: 'fulfilled', obligation: obSupportDone.obligation },
      { type: 'CaseChanged', change: 'filed', case: beforeCase },
      { type: 'CaseChanged', change: 'ruled', case: ruledCase },
    ] as unknown as NonNullable<OpenSocietyEffects['agreementEvents']>;
    expect(base.agreementEventHistory).toBeUndefined();
    const baseAtNow = atTime(asState({ ...base, agreements: empty }), now);
    const state = applyOpenSocietyEffects(baseAtNow, { agreementEvents: events });
    expect(state.agreementEventHistory?.entries.length).toBe(events.length);
    expect(state.agreementEventHistory?.entries[1]).toMatchObject({
      type: 'AgreementChanged',
      id: 'ag-declined',
      change: 'declined',
      at: 200,
      status: 'declined',
    });
    // Replaying the same committed events on the same state yields the same serializable history.
    const replay = applyOpenSocietyEffects(baseAtNow, { agreementEvents: events });
    expect(replay.agreementEventHistory).toEqual(state.agreementEventHistory);
    // A state that never received an agreement event keeps the optional field absent.
    expect(applyOpenSocietyEffects(baseAtNow, {}).agreementEventHistory).toBeUndefined();
    const projection = buildAuthorizedFactProjection(state, manifest, viewer);
    const declinedFact = projection.facts.find(
      (fact) =>
        fact.source.recordKind === 'agreement-change' && fact.summary.includes('ag-declined'),
    );
    expect(declinedFact?.summary).toContain('拒绝');
    expect(declinedFact?.summary).toContain('周末一起进货');
    const withdrawnFact = projection.facts.find(
      (fact) =>
        fact.source.recordKind === 'agreement-change' && fact.summary.includes('ag-withdrawn'),
    );
    expect(withdrawnFact?.summary).toContain('撤回');
    const fulfilledFact = projection.facts.find(
      (fact) => fact.source.recordKind === 'obligation-change' && fact.summary.includes('ob-ful'),
    );
    expect(fulfilledFact?.summary).toContain('已履行/已结清');
    const extendedFact = projection.facts.find(
      (fact) => fact.source.recordKind === 'obligation-change' && fact.summary.includes('ob-ext'),
    );
    expect(extendedFact?.summary).toContain('展期');
    const caseFact = projection.facts.find(
      (fact) =>
        fact.source.recordKind === 'case-change' &&
        fact.summary.includes('case-1') &&
        fact.summary.includes('已裁决'),
    );
    expect(caseFact?.summary).toContain('已裁决');
    expect(caseFact?.summary).toContain('结果：判令归还欠款');
    expect(caseFact?.summary).toContain('120 元');
    const necessary = queryNecessaryFacts({
      state,
      manifest,
      viewerId: viewer,
      decisionType: '普通醒来',
    });
    const changes = necessary.items.filter((item) => item.category === 'change-or-cancel');
    const changeLines = changes.map((item) => item.line);
    expect(changeLines.some((line) => line.includes('ag-declined') && line.includes('拒绝'))).toBe(
      true,
    );
    expect(changeLines.some((line) => line.includes('ag-withdrawn') && line.includes('撤回'))).toBe(
      true,
    );
    expect(
      changeLines.some((line) => line.includes('ob-ful') && line.includes('已履行/已结清')),
    ).toBe(true);
    expect(changeLines.some((line) => line.includes('ob-ext') && line.includes('展期'))).toBe(true);
    const caseItem = changes.find(
      (item) => item.line.includes('case-1') && item.line.includes('已裁决'),
    );
    expect(caseItem).toBeDefined();
    expect(caseItem?.line).toContain('结果：判令归还欠款');
    expect(caseItem?.details.ref).toMatch(/^case-change:case-1:ruled:/);
    expect(caseItem?.line).not.toContain('另有');
    expect(changeLines.some((line) => line.includes('ob-support'))).toBe(false);
    for (const item of changes) {
      expect(item.details.lookup).toBe('authorized-fact-detail');
      const detail = lookupAuthorizedFactDetail({
        state,
        manifest,
        viewerId: viewer,
        originalRef: item.details.ref,
      });
      expect(detail).toBeDefined();
      expect(detail?.fact.originalRef).toBe(item.originalRef);
    }

    const signing = queryNecessaryFacts({
      state,
      manifest,
      viewerId: viewer,
      decisionType: '签约或约定',
      counterpartyId: peer,
      commitPrefix: state.revision,
    });
    expect(
      signing.items.some(
        (item) => item.category === 'change-or-cancel' && item.line.includes('ag-declined'),
      ),
    ).toBe(true);
    const liveContract = signing.items.find(
      (item) => item.category === 'contract' && item.line.includes('ag-live'),
    );
    expect(liveContract?.details.ref).toBe('agreement:ag-live');
    expect(liveContract?.line).toContain('一起修缮屋顶');
    expect(
      signing.items.some(
        (item) => item.category === 'pending-response' && item.line.includes('ag-open'),
      ),
    ).toBe(true);
    expect(
      lookupAuthorizedFactDetail({
        state,
        manifest,
        viewerId: viewer,
        originalRef: liveContract!.details.ref,
      }),
    ).toBeDefined();
    const pending = necessary.items.find(
      (item) => item.category === 'pending-response' && item.line.includes('ag-open'),
    );
    expect(pending?.details.ref).toBe('agreement:ag-open');
    expect(pending?.line).toContain('等待对方答复');
    expect(pending?.originalRef).toBe('agreement:ag-open');
    expect(
      lookupAuthorizedFactDetail({
        state,
        manifest,
        viewerId: viewer,
        originalRef: pending!.details.ref,
      }),
    ).toBeDefined();
  });

  test('old towns without resident-memory-v2 keep the exact same context bytes and no peerFacts key', () => {
    const current = createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'memory-v25-old-town',
    });
    const definition = current.townDefinition;
    if (definition?.gen2 === undefined) throw new Error('expected county-g2 gen2 definition');
    const gen2 = { ...definition.gen2 };
    delete gen2.memory;
    delete gen2.experienceGraph;
    delete gen2.intentions;
    const oldDefinition: TownDefinition = { ...definition, gen2 };
    const features = current.enabledG2Features?.filter(
      (key) =>
        key !== 'resident-memory-v2' &&
        key !== 'resident-experience-graph' &&
        key !== 'resident-intentions-v1',
    );
    const oldManifest = {
      ...current,
      townDefinition: oldDefinition,
      ...(features === undefined ? {} : { enabledG2Features: features }),
      provenance: {
        ...current.provenance,
        townDefinition: townDefinitionReference(oldDefinition),
      },
    } as OpenSocietyManifest;
    const root = mkdtempSync(join(tmpdir(), 'memarch-lane-a-oldtown-'));
    clean.push(() => rmSync(root, { recursive: true, force: true }));
    const runtime = new OpenSocietyRuntime(root, oldManifest);
    clean.push(() => runtime.close());
    const actor = Object.keys(runtime.state.world.agents).sort()[0]!;
    const context = buildOpenResidentContext(
      runtime.state,
      runtime.manifest,
      actor,
      {} as never,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect('peerFacts' in context).toBe(false);
    expect('lifeSpine' in context).toBe(false);
    // Compute the new projection without mutating the state; the old-town context bytes stay fixed.
    const before = JSON.stringify(context);
    buildAuthorizedFactProjection(runtime.state, runtime.manifest, actor);
    const after = JSON.stringify(
      buildOpenResidentContext(runtime.state, runtime.manifest, actor, {} as never, undefined, 40),
    );
    expect(after).toBe(before);
    const digest = createHash('sha256').update(before).digest('hex');
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(createHash('sha256').update(after).digest('hex')).toBe(digest);
  });

  test('read-only commit-prefix query replays to the exact prefix without writing', () => {
    const { root, runtime, manifest, ids } = baseTown(4);
    const viewer = ids[0]!;
    const first = runtime.advanceTime(HOUR, 'lane-a-advance-1');
    expect(first.ok, first.error).toBe(true);
    const stateAtOne = runtime.state;
    expect(stateAtOne.revision).toBeGreaterThan(0);
    const expected = buildAuthorizedFactProjection(stateAtOne, manifest, viewer);
    const second = runtime.advanceTime(HOUR, 'lane-a-advance-2');
    expect(second.ok, second.error).toBe(true);
    expect(runtime.state.revision).toBeGreaterThan(stateAtOne.revision);
    const snapshotsDir = join(root, 'journal-snapshots');
    const beforeFiles = (() => {
      try {
        return readdirSync(snapshotsDir).sort();
      } catch {
        return [];
      }
    })();

    const readOnly = queryAuthorizedFactsReadOnly({
      townRoot: root,
      viewerId: viewer,
      commitPrefix: stateAtOne.revision,
    });
    expect(readOnly.commitSequence).toBe(stateAtOne.revision);
    expect(readOnly.simTime).toBe(stateAtOne.world.clock.now);
    expect(readOnly.facts).toEqual(expected.facts);
    const loaded = loadReadOnlyOpenSocietyState({
      townRoot: root,
      commitPrefix: stateAtOne.revision,
    });
    expect(loaded.state.world.clock.now).toBe(stateAtOne.world.clock.now);
    const afterFiles = (() => {
      try {
        return readdirSync(snapshotsDir).sort();
      } catch {
        return [];
      }
    })();
    expect(afterFiles).toEqual(beforeFiles);
    expect(() =>
      loadReadOnlyOpenSocietyState({
        townRoot: root,
        commitPrefix: runtime.state.revision + 1000,
      }),
    ).toThrow('read-only-commit-not-found');
  });
});
