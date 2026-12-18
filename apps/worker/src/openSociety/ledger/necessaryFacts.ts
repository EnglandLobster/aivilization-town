/**
 * Phase 1 lane A necessary-facts query.
 *
 * Reads the complete authorised fact projection first (never the presentation-truncated slice and
 * never person cards), then extracts the short complete lines a decision needs: live contracts and
 * commitments, unsettled money, items due within one simulated day or overdue, changes and
 * cancellations, explicit reminders that have come due, pending replies, relevant authority and
 * wage terms, and a counterparty's historical breach kept together with its later remedy.
 *
 * Extraction is pure and deterministic over committed state plus explicit learned/revoked
 * boundaries. Dialogue text never creates an agreement: "我想帮他" stays a message, not a contract.
 */
import type { CaseRemedy } from '@aivilization/agreements';
import type { AgreementEventHistoryEntry } from '../agreementEventHistory';
import type { OpenSocietyState } from '../types';
import { timeText, yuanText } from '../units/humanUnits';
import {
  buildAuthorizedFactProjection,
  dayLengthOfManifest,
  displayNameOf,
  obligationWhatFull,
  partyIsViewer,
} from './authorizedFacts';
import {
  NECESSARY_FACTS_VERSION,
  type AuthorizedFact,
  type AuthorizedFactRole,
  type AuthorizedFactSource,
  type NecessaryDecisionType,
  type NecessaryFactCategory,
  type NecessaryFactItem,
  type NecessaryFactsInput,
  type NecessaryFactsResult,
} from './authorizedFactTypes';

const ALL_CATEGORIES: readonly NecessaryFactCategory[] = [
  'contract',
  'unsettled-money',
  'due-soon',
  'overdue',
  'change-or-cancel',
  'reminder',
  'pending-response',
  'authority-permission',
  'wage-term',
  'breach-remedy',
];

const DECISION_CATEGORIES: Readonly<
  Record<NecessaryDecisionType, readonly NecessaryFactCategory[]>
> = {
  签约或约定: [
    'contract',
    'pending-response',
    'due-soon',
    'overdue',
    'change-or-cancel',
    'breach-remedy',
    'reminder',
    'authority-permission',
  ],
  借入借出: [
    'unsettled-money',
    'due-soon',
    'overdue',
    'contract',
    'pending-response',
    'change-or-cancel',
    'breach-remedy',
    'reminder',
    'authority-permission',
  ],
  大额付款转账: [
    'unsettled-money',
    'due-soon',
    'overdue',
    'contract',
    'pending-response',
    'change-or-cancel',
    'breach-remedy',
    'reminder',
    'authority-permission',
    'wage-term',
  ],
  雇人应聘: [
    'wage-term',
    'contract',
    'pending-response',
    'change-or-cancel',
    'breach-remedy',
    'reminder',
    'authority-permission',
    'due-soon',
    'overdue',
    'unsettled-money',
  ],
  普通醒来: ALL_CATEGORIES,
};

const AGREEMENT_STATUS_LABELS: Readonly<Record<string, string>> = {
  open: '待答复',
  accepted: '已达成',
  declined: '已拒绝',
  countered: '已反提议',
  withdrawn: '已撤回',
  expired: '已过期',
};

function ownerOfEnterprise(state: OpenSocietyState, partyId: string): string | undefined {
  const key = partyId.startsWith('enterprise:') ? partyId.slice('enterprise:'.length) : partyId;
  const firm = state.world.enterprises[key];
  return firm === undefined ? undefined : String(firm.ownerAgentId);
}

function expandParticipant(
  state: OpenSocietyState,
  ids: readonly (string | undefined)[],
): readonly string[] {
  const result: string[] = [];
  const add = (id: string | undefined): void => {
    if (id === undefined || id === '' || result.includes(id)) return;
    result.push(id);
    if (id.startsWith('enterprise:') || state.world.enterprises[id] !== undefined) {
      const owner = ownerOfEnterprise(state, id);
      if (owner !== undefined && !result.includes(owner)) result.push(owner);
    }
  };
  for (const id of ids) add(id);
  return result;
}

function remedyLine(
  state: OpenSocietyState,
  manifest: OpenSocietyManifestLike,
  remedy: CaseRemedy,
): string {
  switch (remedy.kind) {
    case 'transfer':
      return `${displayNameOf(state, manifest, remedy.from)} 向 ${displayNameOf(state, manifest, remedy.to)} 支付 ${yuanText(remedy.amountCents)}`;
    case 'fine':
      return `${displayNameOf(state, manifest, remedy.from)} 被罚 ${yuanText(remedy.amountCents)}`;
    case 'judgment-obligation':
      return `${displayNameOf(state, manifest, remedy.debtorId)} 应向 ${displayNameOf(state, manifest, remedy.creditorId)} 支付 ${yuanText(remedy.amountCents)}`;
    case 'share-transfer':
      return `${displayNameOf(state, manifest, remedy.to)} 以 ${yuanText(remedy.amountCents)} 取得 ${displayNameOf(state, manifest, remedy.from)} 的房产份额`;
    case 'discharge':
      return `解除义务 ${remedy.obligationId}`;
    case 'dismiss':
      return '驳回请求';
  }
}

function agreementInvolvesViewer(
  state: OpenSocietyState,
  viewerId: string,
  agreement: {
    readonly proposerId: string;
    readonly counterpartyId: string;
    readonly legs: readonly {
      readonly from?: string;
      readonly to?: string;
      readonly kind: string;
    }[];
  },
): boolean {
  if (
    partyIsViewer(state, viewerId, agreement.proposerId) ||
    partyIsViewer(state, viewerId, agreement.counterpartyId)
  )
    return true;
  return agreement.legs.some(
    (leg) =>
      (typeof leg.from === 'string' && partyIsViewer(state, viewerId, leg.from)) ||
      (typeof leg.to === 'string' && partyIsViewer(state, viewerId, leg.to)),
  );
}

type OpenSocietyManifestLike = NecessaryFactsInput['manifest'];

type ItemSeed = {
  readonly category: NecessaryFactCategory;
  readonly line: string;
  readonly fact: AuthorizedFact;
  readonly originalRef?: string;
  readonly originalRefs?: readonly string[];
  readonly participantIds?: readonly string[];
  readonly peerId?: string;
  readonly role?: AuthorizedFactRole;
  readonly dueAt?: number;
  readonly overdue?: boolean;
};

type ResolvedItemSeed = Omit<ItemSeed, 'fact' | 'category'> & {
  readonly category: NecessaryFactCategory;
  readonly fact: AuthorizedFact;
};

function makeItem(state: OpenSocietyState, seed: ResolvedItemSeed): NecessaryFactItem {
  const source: AuthorizedFactSource = seed.fact.source;
  const refs = seed.originalRefs ?? [seed.originalRef ?? seed.fact.originalRef];
  const participantIds = expandParticipant(state, [
    seed.fact.viewerId,
    seed.fact.peerId,
    ...(seed.fact.participantIds ?? []),
    ...(seed.participantIds ?? []),
  ]);
  const peerId = seed.peerId ?? seed.fact.peerId;
  return {
    itemId: `${seed.category}:${seed.originalRef ?? seed.fact.originalRef}`,
    category: seed.category,
    line: seed.line.replace(/\s+/gu, ' ').trim(),
    originalRef: seed.originalRef ?? seed.fact.originalRef,
    originalRefs: refs,
    details: {
      lookup: 'authorized-fact-detail',
      ref: seed.fact.originalRef,
      recordKind: source.recordKind,
    },
    ...(peerId === undefined ? {} : { peerId }),
    participantIds,
    role: seed.role ?? seed.fact.role,
    source,
    occurredAt: seed.fact.occurredAt,
    learnedAt: seed.fact.learnedAt,
    ...(seed.dueAt === undefined ? {} : { dueAt: seed.dueAt }),
    ...(seed.overdue === undefined ? {} : { overdue: seed.overdue }),
    counterpartyRelated: false,
  };
}

/**
 * Extract the necessary items for one decision from the complete authorised projection.
 */
export function queryNecessaryFacts(input: NecessaryFactsInput): NecessaryFactsResult {
  if (input.commitPrefix !== undefined && input.commitPrefix !== input.state.revision)
    throw new Error('necessary-facts-commit-mismatch');
  const { state, manifest, viewerId, decisionType } = input;
  const now = input.now ?? state.world.clock.now;
  const dayLength = dayLengthOfManifest(manifest);
  const projection = buildAuthorizedFactProjection(state, manifest, viewerId, {
    now,
    ...(input.commitPrefix === undefined ? {} : { commitPrefix: input.commitPrefix }),
    ...(input.learnedAtByEvent === undefined ? {} : { learnedAtByEvent: input.learnedAtByEvent }),
    ...(input.learnedAtBySource === undefined
      ? {}
      : { learnedAtBySource: input.learnedAtBySource }),
    ...(input.revokedAtByScope === undefined ? {} : { revokedAtByScope: input.revokedAtByScope }),
    ...(input.knownBeforeRevocationRefs === undefined
      ? {}
      : { knownBeforeRevocationRefs: input.knownBeforeRevocationRefs }),
  });
  const categories = new Set(DECISION_CATEGORIES[decisionType]);
  const facts = projection.facts;
  const factByRef = new Map(facts.map((fact) => [fact.originalRef, fact]));
  const factByRecord = (channel: string, recordId: string): AuthorizedFact | undefined =>
    facts.find((fact) => fact.source.channel === channel && fact.source.recordId === recordId);
  const factOf = (channel: string, recordId: string, ref = `${channel}:${recordId}`) =>
    factByRef.get(ref) ?? factByRecord(channel, recordId);

  const seeds: ItemSeed[] = [];
  const add = (seed: ItemSeed): void => {
    if (!categories.has(seed.category)) return;
    seeds.push(seed);
  };

  // Explicit reminders that have come due.
  for (const reminder of Object.values(state.reminders)) {
    if (reminder.ownerId !== viewerId || reminder.done) continue;
    const fact = factOf('reminder', reminder.id, `reminder:${reminder.id}`);
    if (fact === undefined) continue;
    if (reminder.at > now) continue;
    const overdue = reminder.at < now;
    add({
      category: 'reminder',
      line: `已到点提醒 [${reminder.id}]：${fact.summary}`,
      fact,
      originalRef: fact.originalRef,
      participantIds: [viewerId],
      dueAt: reminder.at,
      overdue,
    });
  }

  // Authority permissions and employment wage terms come straight from the authorised facts.
  for (const fact of facts) {
    if (fact.source.channel === 'authority') {
      add({
        category: 'authority-permission',
        line: fact.summary,
        fact,
        originalRef: fact.originalRef,
      });
    } else if (fact.source.channel === 'wage-term') {
      add({
        category: 'wage-term',
        line: fact.summary,
        fact,
        originalRef: fact.originalRef,
      });
    }
  }

  // Raw AgreementChanged/ObligationChanged/CaseChanged history entries become change items.
  // Only the already-visible facts in the complete projection are used, so learned-time and
  // revocation boundaries still hold.
  const historyEntryByRef = new Map<string, AgreementEventHistoryEntry>();
  (state.agreementEventHistory?.entries ?? []).forEach((entry, index) => {
    if (entry.type === 'AgreementChanged') {
      if (entry.change === 'proposed') return;
      historyEntryByRef.set(`agreement-change:${entry.id}:${entry.change}:${index}`, entry);
    } else if (entry.type === 'ObligationChanged') {
      if (entry.change === 'created') return;
      historyEntryByRef.set(`obligation-change:${entry.id}:${entry.change}:${index}`, entry);
    } else {
      historyEntryByRef.set(`case-change:${entry.id}:${entry.change}:${index}`, entry);
    }
  });
  const visibleHistoryCaseChanges = new Set<string>();
  for (const fact of facts) {
    const historyKind = fact.source.recordKind;
    if (
      historyKind !== 'agreement-change' &&
      historyKind !== 'obligation-change' &&
      historyKind !== 'case-change'
    )
      continue;
    const entry = historyEntryByRef.get(fact.originalRef);
    if (entry === undefined) continue;
    if (historyKind === 'agreement-change' && entry.type === 'AgreementChanged') {
      // Accepted/proposed agreements are already carried by the latest agreement fact.
      if (entry.change === 'accepted') continue;
      add({
        category: 'change-or-cancel',
        line: fact.summary,
        fact,
        originalRef: fact.originalRef,
      });
    } else if (historyKind === 'obligation-change' && entry.type === 'ObligationChanged') {
      // A default is carried by the latest obligation's breach-remedy item; history only adds
      // non-default settlement/change events so the same fact is not duplicated.
      if (entry.change === 'defaulted') continue;
      // Routine system support settlements are not negotiated commitments.
      if (entry.source.kind === 'support') continue;
      // Recurring wage accruals mirror an accepted employment agreement; do not double count a
      // routine fulfilled payroll row alongside the agreement/wage clause.
      if (
        entry.content.kind === 'wages' &&
        entry.change === 'fulfilled' &&
        entry.source.kind === 'agreement' &&
        state.agreements?.agreements[entry.source.id]?.status === 'accepted'
      )
        continue;
      add({
        category: 'change-or-cancel',
        line: fact.summary,
        fact,
        originalRef: fact.originalRef,
      });
    } else if (historyKind === 'case-change' && entry.type === 'CaseChanged') {
      if (entry.change === 'ruled' || entry.change === 'withdrawn') {
        visibleHistoryCaseChanges.add(entry.id);
        add({
          category: 'change-or-cancel',
          line: fact.summary,
          fact,
          originalRef: fact.originalRef,
        });
      }
    }
  }

  const agreements = state.agreements;
  if (agreements !== undefined) {
    // Agreements: live contracts, awaiting replies, changes/cancellations.
    for (const agreement of Object.values(agreements.agreements)) {
      const viewerProposed = partyIsViewer(state, viewerId, agreement.proposerId);
      const viewerCounterparty = partyIsViewer(state, viewerId, agreement.counterpartyId);
      if (!agreementInvolvesViewer(state, viewerId, agreement)) continue;
      const fact = factOf('agreement', agreement.id, `agreement:${agreement.id}`);
      if (fact === undefined) continue;
      const otherPartyId = viewerProposed ? agreement.counterpartyId : agreement.proposerId;
      const peerId = fact.peerId ?? (otherPartyId !== viewerId ? otherPartyId : undefined);
      const participantIds = [
        agreement.proposerId,
        agreement.counterpartyId,
        ...agreement.legs.flatMap((leg) => [
          'from' in leg && typeof leg.from === 'string' ? leg.from : undefined,
          'to' in leg && typeof leg.to === 'string' ? leg.to : undefined,
        ]),
      ].filter((id): id is string => typeof id === 'string' && id !== '');
      if (agreement.status === 'accepted') {
        add({
          category: 'contract',
          line: `有效约定 [${agreement.id}]（${AGREEMENT_STATUS_LABELS[agreement.status]}）：${agreement.text}`,
          fact,
          originalRef: fact.originalRef,
          participantIds,
          ...(peerId === undefined ? {} : { peerId }),
        });
      } else if (agreement.status === 'open') {
        const awaiting =
          viewerCounterparty && !viewerProposed
            ? '待你答复'
            : viewerProposed
              ? '等待对方答复'
              : '待答复';
        const expires =
          agreement.expiresAt <= now + dayLength
            ? `，${agreement.expiresAt < now ? '已逾期' : '即将到期'}（${timeText(agreement.expiresAt, dayLength)}）`
            : '';
        add({
          category: 'pending-response',
          line: `待回应约定 [${agreement.id}]（${awaiting}${expires}）：${agreement.text}`,
          fact,
          originalRef: fact.originalRef,
          participantIds,
          ...(peerId === undefined ? {} : { peerId }),
          ...(agreement.expiresAt <= now + dayLength
            ? {
                dueAt: agreement.expiresAt,
                overdue: agreement.expiresAt < now,
              }
            : {}),
        });
        if (agreement.expiresAt <= now + dayLength) {
          const overdue = agreement.expiresAt < now;
          add({
            category: overdue ? 'overdue' : 'due-soon',
            line: `${overdue ? '已逾期' : '一日内到期'}约定 [${agreement.id}]（${AGREEMENT_STATUS_LABELS[agreement.status]}）：${agreement.text}（到期 ${timeText(agreement.expiresAt, dayLength)}）`,
            fact,
            originalRef: fact.originalRef,
            participantIds,
            ...(peerId === undefined ? {} : { peerId }),
            dueAt: agreement.expiresAt,
            overdue,
          });
        }
      } else {
        const change =
          agreement.counterOf !== undefined
            ? `（针对 ${agreement.counterOf} 的变更）`
            : agreement.counteredBy !== undefined
              ? `（被 ${agreement.counteredBy} 反提议）`
              : '';
        add({
          category: 'change-or-cancel',
          line: `约定变更/取消 [${agreement.id}]（${AGREEMENT_STATUS_LABELS[agreement.status]}）${change}：${agreement.text}`,
          fact,
          originalRef: fact.originalRef,
          participantIds,
          ...(peerId === undefined ? {} : { peerId }),
        });
      }
    }

    const visibleDefaultObligations = Object.values(agreements.obligations).filter((obligation) => {
      if (obligation.defaultedAt === undefined && obligation.status !== 'defaulted') return false;
      return (
        factByRef.has(`credit:${obligation.id}`) ||
        factByRef.has(`agreement:${obligation.id}`) ||
        factByRecord('credit', obligation.id) !== undefined ||
        factByRecord('agreement', obligation.id) !== undefined
      );
    });
    const caseBindsDefault = (subject: { readonly kind: string; readonly id?: string }): boolean =>
      subject.kind === 'obligation'
        ? visibleDefaultObligations.some((obligation) => obligation.id === subject.id)
        : subject.kind === 'agreement'
          ? visibleDefaultObligations.some(
              (obligation) =>
                obligation.source.kind === 'agreement' && obligation.source.id === subject.id,
            )
          : false;

    // Ruled cases: collect remedy text by case, then bind to breaches below.
    const ruledCaseRemedies = new Map<
      string,
      {
        readonly caseId: string;
        readonly subjectKind: string;
        readonly subjectId?: string;
        readonly fact: AuthorizedFact;
        readonly text: string;
        readonly refs: readonly string[];
      }
    >();
    for (const c of Object.values(agreements.cases)) {
      const viewerIsFiler = partyIsViewer(state, viewerId, c.filerId);
      const viewerIsRespondent = partyIsViewer(state, viewerId, c.respondentId);
      const viewerIsJudge =
        c.judgeId !== undefined &&
        partyIsViewer(state, viewerId, c.judgeId) &&
        !viewerIsFiler &&
        !viewerIsRespondent;
      if (!viewerIsFiler && !viewerIsRespondent && !viewerIsJudge) continue;
      const fact = factOf('court-ruling', c.id, `court-ruling:${c.id}`);
      if (fact === undefined) continue;
      const participantIds = expandParticipant(state, [c.filerId, c.respondentId, c.judgeId]);
      const peerId = fact.peerId;
      if (c.ruling !== undefined && c.ruling.remedies.length > 0) {
        const remedyText = c.ruling.remedies
          .map((remedy) => remedyLine(state, manifest, remedy))
          .join('；');
        ruledCaseRemedies.set(c.id, {
          caseId: c.id,
          subjectKind: c.subject.kind,
          ...(c.subject.kind === 'wrong' ? {} : { subjectId: c.subject.id }),
          fact,
          text: `裁决 [${c.id}]（「${c.claim}」）：${c.ruling.text}；补救：${remedyText}`,
          refs: [
            fact.originalRef,
            ...(c.subject.kind === 'agreement'
              ? [`agreement:${c.subject.id}`]
              : c.subject.kind === 'obligation'
                ? [
                    factByRef.has(`credit:${c.subject.id}`)
                      ? `credit:${c.subject.id}`
                      : `agreement:${c.subject.id}`,
                  ]
                : []),
          ],
        });
      }
      if (c.status === 'open' && viewerIsRespondent && !viewerIsFiler) {
        add({
          category: 'pending-response',
          line: `待你回应的案件 [${c.id}]：「${c.claim}」（${c.answer === undefined ? '尚未答辩' : '已答辩，待裁决'}）`,
          fact,
          originalRef: fact.originalRef,
          participantIds,
          ...(peerId === undefined ? {} : { peerId }),
        });
      } else if (c.status === 'open' && viewerIsFiler) {
        add({
          category: 'pending-response',
          line: `待审案件 [${c.id}]：「${c.claim}」（${c.answer === undefined ? '等待对方答辩' : '已答辩，待裁决'}）`,
          fact,
          originalRef: fact.originalRef,
          participantIds,
          ...(peerId === undefined ? {} : { peerId }),
        });
      } else if (c.status === 'withdrawn') {
        if (!visibleHistoryCaseChanges.has(c.id)) {
          add({
            category: 'change-or-cancel',
            line: `案件撤回 [${c.id}]：「${c.claim}」`,
            fact,
            originalRef: fact.originalRef,
            participantIds,
            ...(peerId === undefined ? {} : { peerId }),
          });
        }
      }
      if (c.ruling !== undefined && c.ruling.remedies.length > 0) {
        // When the ruling answers a visible defaulted obligation, that breach item below carries
        // the remedy in the same line. Otherwise the case stands as one breach+remedy item,
        // unless the raw CaseChanged history already supplies the ruled result item.
        if (!caseBindsDefault(c.subject) && !visibleHistoryCaseChanges.has(c.id)) {
          add({
            category: 'breach-remedy',
            line: `违约及补救 [${c.id}]：「${c.claim}」；${c.ruling.text}；补救：${c.ruling.remedies.map((remedy) => remedyLine(state, manifest, remedy)).join('；')}`,
            fact,
            originalRef: fact.originalRef,
            originalRefs: [
              fact.originalRef,
              ...(c.subject.kind === 'agreement'
                ? [`agreement:${c.subject.id}`]
                : c.subject.kind === 'obligation'
                  ? [
                      factByRef.has(`credit:${c.subject.id}`)
                        ? `credit:${c.subject.id}`
                        : `agreement:${c.subject.id}`,
                    ]
                  : []),
            ],
            participantIds,
            ...(peerId === undefined ? {} : { peerId }),
          });
        }
      } else if (c.status === 'ruled' && c.ruling !== undefined) {
        // Dismissed without a remedy is still a change to the case relationship.
        if (!visibleHistoryCaseChanges.has(c.id)) {
          add({
            category: 'change-or-cancel',
            line: `案件裁决 [${c.id}]：「${c.claim}」；${c.ruling.text}`,
            fact,
            originalRef: fact.originalRef,
            participantIds,
            ...(peerId === undefined ? {} : { peerId }),
          });
        }
      }
    }

    // Obligations and defaults.
    for (const obligation of Object.values(agreements.obligations)) {
      const viewerCreditor = partyIsViewer(state, viewerId, obligation.creditorId);
      const viewerDebtor = partyIsViewer(state, viewerId, obligation.debtorId);
      if (!viewerCreditor && !viewerDebtor) continue;
      const creditRef = `credit:${obligation.id}`;
      const agreementRef = `agreement:${obligation.id}`;
      const fact =
        factByRef.get(creditRef) ??
        factByRef.get(agreementRef) ??
        factByRecord('credit', obligation.id) ??
        factByRecord('agreement', obligation.id);
      if (fact === undefined) continue;
      const otherPartyId = viewerCreditor ? obligation.debtorId : obligation.creditorId;
      const peerId = fact.peerId ?? (otherPartyId !== viewerId ? otherPartyId : undefined);
      const participantIds = [obligation.debtorId, obligation.creditorId];
      const what = obligationWhatFull(state, obligation);
      const dueText = `到期 ${timeText(obligation.dueAt, dayLength)}`;
      const overdue = obligation.dueAt < now;

      if (obligation.status === 'open') {
        const isMoney = obligation.content.kind === 'money' || obligation.content.kind === 'wages';
        if (isMoney) {
          add({
            category: 'unsettled-money',
            line: `未结款项 [${obligation.id}]：${fact.summary}（${what}，${dueText}${overdue ? '，已逾期' : ''}）`,
            fact,
            originalRef: fact.originalRef,
            participantIds,
            ...(peerId === undefined ? {} : { peerId }),
            dueAt: obligation.dueAt,
            overdue,
          });
        }
        if (obligation.dueAt <= now + dayLength) {
          add({
            category: overdue ? 'overdue' : 'due-soon',
            line: `${overdue ? '已逾期' : '一日内到期'}约定 [${obligation.id}]：${fact.summary}（${what}，${dueText}）`,
            fact,
            originalRef: fact.originalRef,
            participantIds,
            ...(peerId === undefined ? {} : { peerId }),
            dueAt: obligation.dueAt,
            overdue,
          });
        }
      }
      if (obligation.defaultedAt !== undefined || obligation.status === 'defaulted') {
        // Bind the later remedy to the breach when a ruled case names this obligation or the
        // agreement it came from; the two stay in one line and share originalRefs.
        const matchingCase = [...ruledCaseRemedies.values()].find(
          (entry) =>
            (entry.subjectKind === 'obligation' && entry.subjectId === obligation.id) ||
            (entry.subjectKind === 'agreement' &&
              obligation.source.kind === 'agreement' &&
              entry.subjectId === obligation.source.id),
        );
        const later =
          obligation.status === 'fulfilled'
            ? '；后来已履行'
            : obligation.status === 'forgiven'
              ? '；后来已免除'
              : obligation.status === 'discharged'
                ? '；后来已解除'
                : '';
        add({
          category: 'breach-remedy',
          line: `历史违约 [${obligation.id}]：${fact.summary}（违约${obligation.defaultedAt === undefined ? '' : `于 ${timeText(obligation.defaultedAt, dayLength)}`}${later}）${matchingCase === undefined ? '' : `；后来补救：${matchingCase.text}`}`,
          fact,
          originalRef: fact.originalRef,
          originalRefs:
            matchingCase === undefined
              ? [fact.originalRef]
              : [...new Set([fact.originalRef, ...matchingCase.refs])],
          participantIds,
          ...(peerId === undefined ? {} : { peerId }),
        });
      } else if (obligation.status === 'forgiven' || obligation.status === 'discharged') {
        add({
          category: 'change-or-cancel',
          line: `约定变更/取消 [${obligation.id}]：${fact.summary}`,
          fact,
          originalRef: fact.originalRef,
          participantIds,
          ...(peerId === undefined ? {} : { peerId }),
        });
      }
    }

    // Active bank loans are unsettled money too; defaulted loans are historical breaches.
    for (const loan of Object.values(state.world.bank?.loans ?? {})) {
      if (String(loan.borrowerAgentId) !== viewerId) continue;
      const fact = factOf('credit', loan.loanId, `credit:${loan.loanId}`);
      if (fact === undefined) continue;
      if (loan.status === 'active') {
        add({
          category: 'unsettled-money',
          line: `未结款项 [${loan.loanId}]：${fact.summary}`,
          fact,
          originalRef: fact.originalRef,
          participantIds: [viewerId, 'town-bank'],
        });
      } else if (loan.status === 'defaulted' || loan.missedPayments > 0) {
        add({
          category: 'breach-remedy',
          line: `历史违约 [${loan.loanId}]：${fact.summary}`,
          fact,
          originalRef: fact.originalRef,
          participantIds: [viewerId, 'town-bank'],
        });
      }
    }
  }

  // Household proposals and agreements.
  for (const proposal of Object.values(state.households?.proposals ?? {})) {
    const viewerProposed = proposal.proposerId === viewerId;
    const viewerCounter = proposal.counterpartId === viewerId;
    if (!viewerProposed && !viewerCounter) continue;
    const fact = factOf('household-proposal', proposal.id, `household-proposal:${proposal.id}`);
    if (fact === undefined) continue;
    const peerId = viewerProposed ? proposal.counterpartId : proposal.proposerId;
    const participantIds = [proposal.proposerId, proposal.counterpartId];
    if (proposal.status === 'pending') {
      add({
        category: 'pending-response',
        line: `待回应家庭提议 [${proposal.id}]${viewerProposed ? '（等待对方答复）' : '（待你答复）'}：${proposal.kind === 'partnership' ? '结为伴侣' : '结为亲属'}`,
        fact,
        originalRef: fact.originalRef,
        participantIds,
        peerId,
      });
    } else if (proposal.status === 'withdrawn' || proposal.status === 'expired') {
      add({
        category: 'change-or-cancel',
        line: `家庭提议变更/取消 [${proposal.id}]：${proposal.status === 'withdrawn' ? '已撤回' : '已过期'}`,
        fact,
        originalRef: fact.originalRef,
        participantIds,
        peerId,
      });
    }
  }
  for (const agreement of Object.values(state.households?.agreements ?? {})) {
    if (!agreement.memberIds.includes(viewerId)) continue;
    if (agreement.status === 'ended') continue;
    const fact = factOf('agreement', agreement.id, `agreement:${agreement.id}`);
    if (fact === undefined) continue;
    const participants = [...agreement.memberIds];
    const others = agreement.memberIds.filter((id) => id !== viewerId);
    const peerId = others.length === 1 ? others[0] : undefined;
    if (agreement.status === 'proposed') {
      const signed = agreement.signedBy.includes(viewerId);
      add({
        category: 'pending-response',
        line: `待签署家庭约定 [${agreement.id}]（${signed ? '你已签，待其他成员签署' : '待你签署'}）：${agreement.kind}`,
        fact,
        originalRef: fact.originalRef,
        participantIds: participants,
        ...(peerId === undefined ? {} : { peerId }),
      });
    } else if (agreement.status === 'active') {
      const terms: string[] = [];
      if (agreement.terms.amount !== undefined)
        terms.push(`金额 ${yuanText(agreement.terms.amount)}`);
      if (agreement.terms.dueAt !== undefined)
        terms.push(`到期 ${timeText(agreement.terms.dueAt, dayLength)}`);
      add({
        category: 'contract',
        line: `有效家庭约定 [${agreement.id}]（${agreement.kind}）${terms.length ? `：${terms.join('，')}` : ''}`,
        fact,
        originalRef: fact.originalRef,
        participantIds: participants,
        ...(peerId === undefined ? {} : { peerId }),
        ...(agreement.terms.dueAt === undefined
          ? {}
          : { dueAt: agreement.terms.dueAt, overdue: agreement.terms.dueAt < now }),
      });
      if (agreement.terms.dueAt !== undefined && agreement.terms.dueAt <= now + dayLength) {
        const overdue = agreement.terms.dueAt < now;
        add({
          category: overdue ? 'overdue' : 'due-soon',
          line: `${overdue ? '已逾期' : '一日内到期'}家庭约定 [${agreement.id}]（${agreement.kind}）：到期 ${timeText(agreement.terms.dueAt, dayLength)}`,
          fact,
          originalRef: fact.originalRef,
          participantIds: participants,
          ...(peerId === undefined ? {} : { peerId }),
          dueAt: agreement.terms.dueAt,
          overdue,
        });
      }
    }
  }

  // Appointments.
  for (const appointment of Object.values(state.appointments?.items ?? {})) {
    const viewerIsOrganizer = appointment.organizerId === viewerId;
    const viewerIsInvitee = appointment.inviteeIds.includes(viewerId);
    if (!viewerIsOrganizer && !viewerIsInvitee) continue;
    const fact = factOf('appointment', appointment.id, `appointment:${appointment.id}`);
    if (fact === undefined) continue;
    const participants = [appointment.organizerId, ...appointment.inviteeIds];
    const otherId = viewerIsOrganizer
      ? appointment.inviteeIds.find((id) => id !== viewerId)
      : appointment.organizerId;
    const peerId = fact.peerId ?? otherId;
    if (appointment.status === 'open') {
      const myReply = appointment.replies[viewerId] ?? 'pending';
      if (viewerIsInvitee && myReply === 'pending') {
        add({
          category: 'pending-response',
          line: `待你回应的约见 [${appointment.id}]：${timeText(appointment.startAt, dayLength)} ${appointment.kind}`,
          fact,
          originalRef: fact.originalRef,
          participantIds: participants,
          ...(peerId === undefined ? {} : { peerId }),
        });
      }
      if (
        viewerIsOrganizer &&
        appointment.inviteeIds.some((id) => (appointment.replies[id] ?? 'pending') === 'pending')
      ) {
        add({
          category: 'pending-response',
          line: `等待回应的约见 [${appointment.id}]：${timeText(appointment.startAt, dayLength)} ${appointment.kind}`,
          fact,
          originalRef: fact.originalRef,
          participantIds: participants,
          ...(peerId === undefined ? {} : { peerId }),
        });
      }
      if (appointment.startAt <= now + dayLength) {
        const overdue = appointment.startAt < now;
        add({
          category: overdue ? 'overdue' : 'due-soon',
          line: `${overdue ? '已逾期' : '一日内'}约见 [${appointment.id}]：${timeText(appointment.startAt, dayLength)} ${appointment.kind}`,
          fact,
          originalRef: fact.originalRef,
          participantIds: participants,
          ...(peerId === undefined ? {} : { peerId }),
          dueAt: appointment.startAt,
          overdue,
        });
      }
    } else if (appointment.status === 'cancelled' || appointment.rescheduledFrom !== undefined) {
      add({
        category: 'change-or-cancel',
        line: `约见变更/取消 [${appointment.id}]（${appointment.status === 'cancelled' ? '已取消' : '已改期'}）`,
        fact,
        originalRef: fact.originalRef,
        participantIds: participants,
        ...(peerId === undefined ? {} : { peerId }),
      });
    }
  }

  // Orders with the viewer that are still open or disputed.
  for (const order of Object.values(state.world.residentCommerce?.orders ?? {})) {
    const fact = factOf('order', order.id, `order:${order.id}`);
    if (fact === undefined) continue;
    const participants = [
      order.buyerId,
      order.sellerId,
      order.buyerAccount?.id,
      order.sellerAccount?.id,
    ].filter((id): id is string => typeof id === 'string' && id !== '');
    if (order.status === 'pending' || order.status === 'disputed') {
      add({
        category: 'pending-response',
        line: `待处理订单 [${order.id}]：${fact.summary}`,
        fact,
        originalRef: fact.originalRef,
        participantIds: participants,
      });
    } else if (order.status === 'cancelled' || order.status === 'refunded') {
      add({
        category: 'change-or-cancel',
        line: `订单变更/取消 [${order.id}]：${fact.summary}`,
        fact,
        originalRef: fact.originalRef,
        participantIds: participants,
      });
    } else if (
      order.status === 'accepted' ||
      order.status === 'paid' ||
      order.status === 'shipped' ||
      order.status === 'delivered'
    ) {
      add({
        category: 'unsettled-money',
        line: `未结订单 [${order.id}]：${fact.summary}`,
        fact,
        originalRef: fact.originalRef,
        participantIds: participants,
      });
    }
  }

  // Activity invitations awaiting the viewer's answer.
  for (const invitation of Object.values(state.activity?.invitations ?? {})) {
    if (invitation.guestId !== viewerId || invitation.status !== 'pending') continue;
    const fact =
      factByRecord('activity-v1', invitation.id) ??
      facts.find(
        (entry) =>
          entry.source.channel === 'activity-v1' &&
          (entry.originalRef ===
            `activity-v1:${invitation.activityId}:invitation:${invitation.id}` ||
            entry.originalRef.endsWith(`:${invitation.id}`)),
      );
    if (fact === undefined) continue;
    add({
      category: 'pending-response',
      line: `待回应的邀请 [${invitation.id}]：${fact.summary}`,
      fact,
      originalRef: fact.originalRef,
      participantIds: [invitation.hostId, invitation.guestId],
      peerId: invitation.hostId,
    });
  }

  // Build items, then apply optional counterparty filter by IDs (never by display name).
  const items: NecessaryFactItem[] = seeds.map((seed) => {
    const base = makeItem(state, seed);
    const expanded = base.participantIds;
    const related =
      input.counterpartyId !== undefined &&
      (base.peerId === input.counterpartyId || expanded.includes(input.counterpartyId));
    return { ...base, counterpartyRelated: related };
  });
  const filtered = items.filter((item) => {
    if (input.counterpartyId === undefined) return true;
    if (item.counterpartyRelated) return true;
    // Own reminders/permissions are relevant to the decision even when a counterparty is named.
    if (item.category === 'reminder' || item.category === 'authority-permission') return true;
    return false;
  });
  // Deterministic order and deduplication by stable itemId.
  const byId = new Map<string, NecessaryFactItem>();
  for (const item of filtered) if (!byId.has(item.itemId)) byId.set(item.itemId, item);
  const ordered = [...byId.values()].sort(
    (a, b) =>
      a.occurredAt - b.occurredAt ||
      a.itemId.localeCompare(b.itemId, 'en') ||
      a.line.localeCompare(b.line, 'zh-Hans-CN'),
  );
  return {
    version: NECESSARY_FACTS_VERSION,
    viewerId,
    decisionType,
    ...(input.counterpartyId === undefined ? {} : { counterpartyId: input.counterpartyId }),
    commitSequence: state.revision,
    simTime: now,
    items: ordered,
  };
}
