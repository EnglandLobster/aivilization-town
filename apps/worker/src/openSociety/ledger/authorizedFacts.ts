/**
 * Phase 1 lane A read side: complete authorised facts, generated before any presentation
 * truncation, plus the learned-time and revocation boundary and the presentation helper.
 *
 * Extraction is pure and deterministic over committed `OpenSocietyState`; it reads no clock,
 * random, environment or I/O. Presentation truncation is a separate pure function applied after
 * generation and never feeds active/necessary queries.
 */
import type { Agreement, Obligation, ObligationContent } from '@aivilization/agreements';
import { canReadProgram } from '@aivilization/collaboration';
import { enterpriseController, enterpriseRoleLabel } from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import { canReadScopedItem, canReadSpace, type ScopedVisibility } from '@aivilization/information';
import { publicLaborQuotedWage } from '@aivilization/world';
import { residentIdentity } from '../residentIdentity';
import { holdsOffice } from '../property/context';
import { controllerVisibleTo } from '../resourceControlAccess';
import { timeText, yuanText } from '../units/humanUnits';
import type {
  AgreementEventHistoryEntry,
  CaseChangedHistoryEntry,
  ObligationChangedHistoryEntry,
} from '../agreementEventHistory';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import {
  type AuthorizedFact,
  type AuthorizedFactDetail,
  type AuthorizedFactProjection,
  type AuthorizedFactProjectionOptions,
  type AuthorizedFactRole,
  type AuthorizedFactSource,
  type AuthorizedFactsPresentation,
  type AuthorizedFactsPresentationLimits,
  type FactPermissionScope,
} from './authorizedFactTypes';
import { AUTHORIZED_FACT_PROJECTION_VERSION, permissionScopeKey } from './authorizedFactTypes';
import { collectPeerFacts, isCreditObligation } from './peerFactLedger';

const DAY_MS = 86_400_000;
const TOWN_BANK_PEER_ID = 'town-bank';

type RawAuthorizedFact = {
  readonly peerId?: string;
  readonly peerName?: string;
  readonly participantIds?: readonly string[];
  readonly role: AuthorizedFactRole;
  readonly source: AuthorizedFactSource;
  readonly occurredAt: number;
  readonly defaultLearnedAt: number;
  readonly invalidatedAt?: number;
  readonly summary: string;
  readonly originalText?: string;
  readonly permissionScope?: FactPermissionScope;
};

export function dayLengthOfManifest(manifest: OpenSocietyManifest): number {
  const rhythm = manifest.rhythm?.dayLengthMs;
  if (typeof rhythm === 'number' && Number.isFinite(rhythm) && rhythm > 0) return rhythm;
  const policies = manifest.worldPolicies as {
    readonly calendar?: { readonly dayLengthMs?: number };
  };
  const calendar = policies?.calendar?.dayLengthMs;
  return typeof calendar === 'number' && Number.isFinite(calendar) && calendar > 0
    ? calendar
    : DAY_MS;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function displayNameOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  id: string,
): string {
  if (id === TOWN_BANK_PEER_ID) return '镇银行';
  return (
    residentIdentity(state, manifest, id)?.displayName ??
    state.world.agents[id]?.registration?.displayName ??
    id
  );
}

function ownerOfEnterprise(state: OpenSocietyState, partyId: string): string | undefined {
  const key = partyId.startsWith('enterprise:') ? partyId.slice('enterprise:'.length) : partyId;
  const firm = state.world.enterprises[key];
  return firm === undefined ? undefined : String(firm.ownerAgentId);
}

export function partyIsViewer(state: OpenSocietyState, viewerId: string, partyId: string): boolean {
  if (partyId === viewerId) return true;
  if (partyId.startsWith('enterprise:') || state.world.enterprises[partyId] !== undefined)
    return ownerOfEnterprise(state, partyId) === viewerId;
  return false;
}

function residentPeerOf(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  partyId: string,
): string | undefined {
  if (partyId === viewerId) return undefined;
  if (partyId === 'public' || partyId.startsWith('public:')) return undefined;
  if (state.world.enterprises[partyId] !== undefined || partyId.startsWith('enterprise:')) {
    const owner = ownerOfEnterprise(state, partyId);
    return owner === undefined || owner === viewerId ? undefined : owner;
  }
  if (
    state.residents[partyId] !== undefined ||
    state.world.agents[partyId] !== undefined ||
    manifest.residents.some((resident) => resident.id === partyId) ||
    state.arrivedResidents?.[partyId] !== undefined
  )
    return partyId;
  return undefined;
}

function uniqueIds(ids: readonly (string | undefined)[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (id === undefined || id === '' || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function resolveLearnedAt(
  raw: Pick<RawAuthorizedFact, 'defaultLearnedAt' | 'source'>,
  options: AuthorizedFactProjectionOptions,
): number {
  const ref = raw.source.originalRef;
  const recordId = raw.source.recordId;
  const byEvent = options.learnedAtByEvent;
  if (byEvent !== undefined) {
    const byRef = byEvent[ref];
    if (byRef !== undefined) return byRef;
    const byId = byEvent[recordId];
    if (byId !== undefined) return byId;
  }
  const bySource = options.learnedAtBySource?.[recordId];
  if (bySource !== undefined) return bySource;
  return raw.defaultLearnedAt;
}

function scopedVisibilityOf(state: OpenSocietyState, itemId: string): ScopedVisibility | undefined {
  const family = state.w2b?.families['scopedVisibility'];
  if (family === undefined || !isRecord(family)) return undefined;
  const scopes = family['scopes'];
  if (!isRecord(scopes)) return undefined;
  const visibility = scopes[itemId];
  return isRecord(visibility) ? (visibility as unknown as ScopedVisibility) : undefined;
}

function isMemberVisitor(
  state: OpenSocietyState,
  subjectId: string,
  viewerId: string,
  at: number,
): boolean {
  const charter = state.collectives?.charters[subjectId];
  if (
    charter !== undefined &&
    charter.status === 'active' &&
    at >= charter.at &&
    charter.members.includes(viewerId)
  )
    return true;
  const firm = state.world.enterprises[subjectId];
  return (
    firm !== undefined &&
    (String(firm.ownerAgentId) === viewerId ||
      firm.employeeAgentIds.some((id) => String(id) === viewerId))
  );
}

/** Reuse the world's own live permission checks for a fact's authority scope. */
export function isPermissionScopeAllowed(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  scope: FactPermissionScope,
  now: number,
): boolean {
  switch (scope.kind) {
    case 'office':
      return holdsOffice(state.world, viewerId, [scope.id]);
    case 'enterprise': {
      const firm = state.world.enterprises[scope.id];
      return firm !== undefined && controllerVisibleTo(state, enterpriseController(firm), viewerId);
    }
    case 'collective':
      return controllerVisibleTo(state, { kind: 'collective', id: scope.id }, viewerId);
    case 'program': {
      const program = state.coordination?.programs[scope.id];
      return program !== undefined && canReadProgram(program, viewerId);
    }
    case 'mandate': {
      const mandate = state.coordination?.mandates[scope.id];
      return (
        mandate !== undefined &&
        !mandate.revoked &&
        mandate.expiresAt > now &&
        mandate.usedRuns < mandate.maxRuns &&
        (mandate.principalId === viewerId || mandate.runnerId === viewerId)
      );
    }
    case 'information-space': {
      const space = state.information?.spaces[scope.id];
      return space !== undefined && canReadSpace(space, viewerId);
    }
    case 'scoped-item': {
      const visibility = scopedVisibilityOf(state, scope.id);
      if (visibility === undefined) return false;
      const subjectId = visibility.memberSubjectId ?? scope.subjectId ?? scope.id;
      return canReadScopedItem(visibility, {
        viewerId,
        subjectId,
        at: now,
        isMember: (subject, viewer, at) => isMemberVisitor(state, subject, viewer, at),
      });
    }
    default:
      return false;
  }
}

function derivedRevocationAt(
  state: OpenSocietyState,
  scope: FactPermissionScope,
  now: number,
): number | undefined {
  switch (scope.kind) {
    case 'mandate': {
      const mandate = state.coordination?.mandates[scope.id];
      if (mandate === undefined) return undefined;
      if (mandate.revoked) return mandate.at;
      if (now >= mandate.expiresAt) return mandate.expiresAt;
      return undefined;
    }
    case 'enterprise': {
      const firm = state.world.enterprises[scope.id];
      if (firm === undefined) return undefined;
      return firm.closedAt;
    }
    case 'collective': {
      const charter = state.collectives?.charters[scope.id];
      return charter !== undefined && charter.status !== 'active' ? charter.at : undefined;
    }
    case 'program': {
      const program = state.coordination?.programs[scope.id];
      return program !== undefined && !program.active ? program.at : undefined;
    }
    default:
      return undefined;
  }
}

function learnedBeforeRevocation(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  raw: Pick<RawAuthorizedFact, 'source'>,
  learnedAt: number,
  scope: FactPermissionScope,
  options: AuthorizedFactProjectionOptions,
  now: number,
): boolean {
  const known = options.knownBeforeRevocationRefs;
  if (
    known !== undefined &&
    (known.includes(raw.source.originalRef) || known.includes(raw.source.recordId))
  )
    return true;
  const explicit = options.revokedAtByScope?.[permissionScopeKey(scope)];
  const revokedAt = explicit ?? derivedRevocationAt(state, scope, now);
  if (revokedAt !== undefined) return learnedAt < revokedAt;
  // No exact revocation instant recorded: keep only what was learned before today's sim day.
  const dayLength = dayLengthOfManifest(manifest);
  const dayStart = Math.floor(now / dayLength) * dayLength;
  return learnedAt < dayStart;
}

function materialize(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  raw: RawAuthorizedFact,
  options: AuthorizedFactProjectionOptions,
  now: number,
): AuthorizedFact | undefined {
  const learnedAt = resolveLearnedAt(raw, options);
  if (learnedAt > now) return undefined;
  if (raw.occurredAt > now) return undefined;
  const fact: AuthorizedFact = {
    factId: `${viewerId}:${raw.peerId ?? '-'}:${raw.source.originalRef}`,
    viewerId,
    ...(raw.peerId === undefined ? {} : { peerId: raw.peerId }),
    ...(raw.peerName === undefined ? {} : { peerName: raw.peerName }),
    ...(raw.participantIds === undefined ? {} : { participantIds: [...raw.participantIds] }),
    role: raw.role,
    source: { ...raw.source },
    originalRef: raw.source.originalRef,
    occurredAt: raw.occurredAt,
    learnedAt,
    ...(raw.invalidatedAt === undefined || raw.invalidatedAt > now
      ? {}
      : { invalidatedAt: raw.invalidatedAt }),
    summary: raw.summary,
    ...(raw.originalText === undefined ? {} : { originalText: raw.originalText }),
    ...(raw.permissionScope === undefined ? {} : { permissionScope: raw.permissionScope }),
  };
  if (raw.permissionScope !== undefined) {
    const explicitRevokedAt = options.revokedAtByScope?.[permissionScopeKey(raw.permissionScope)];
    // Caller-supplied revocation is a hard boundary even if the live record still looks readable.
    if (explicitRevokedAt !== undefined && learnedAt >= explicitRevokedAt) return undefined;
    const allowed = isPermissionScopeAllowed(state, manifest, viewerId, raw.permissionScope, now);
    if (
      !allowed &&
      !learnedBeforeRevocation(state, manifest, raw, learnedAt, raw.permissionScope, options, now)
    )
      return undefined;
  }
  return fact;
}

const AGREEMENT_LABELS: Readonly<Record<Agreement['status'], string>> = {
  open: '待答复',
  accepted: '已达成',
  declined: '已拒绝',
  countered: '已反提议',
  withdrawn: '已撤回',
  expired: '已过期',
};

const OBLIGATION_LABELS: Readonly<Record<Obligation['status'], string>> = {
  open: '未结',
  fulfilled: '已履行',
  defaulted: '已违约',
  forgiven: '已免除',
  discharged: '已解除',
};

export function obligationContentWhatFull(
  state: OpenSocietyState,
  content: ObligationContent,
): string {
  if (content.kind === 'money') return yuanText(content.amountCents);
  if (content.kind === 'goods') return `${content.commodity} ${content.quantity}`;
  if (content.kind === 'wages')
    return `${state.world.enterprises[content.enterpriseId]?.name ?? content.enterpriseId} 的工钱`;
  return `「${content.text}」`;
}

export function obligationWhatFull(state: OpenSocietyState, obligation: Obligation): string {
  return obligationContentWhatFull(state, obligation.content);
}

function isNumeric(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function recordWageOffer(recordValue: unknown, agentId: string): number | undefined {
  if (!isRecord(recordValue)) return undefined;
  const offers = recordValue['employeeWageOffers'];
  if (!isRecord(offers)) return undefined;
  const offer = offers[agentId];
  return isNumeric(offer) ? offer : undefined;
}

function recordJobPostingWage(recordValue: unknown): number | undefined {
  if (!isRecord(recordValue)) return undefined;
  const posting = recordValue['jobPosting'];
  if (!isRecord(posting)) return undefined;
  const wage = posting['wageOffer'];
  return isNumeric(wage) ? wage : undefined;
}

function recordJobPostingOpenSlots(recordValue: unknown): number | undefined {
  if (!isRecord(recordValue)) return undefined;
  const posting = recordValue['jobPosting'];
  if (!isRecord(posting)) return undefined;
  const slots = posting['openSlots'];
  return isNumeric(slots) ? slots : undefined;
}

function recordString(recordValue: unknown, key: string): string | undefined {
  if (!isRecord(recordValue)) return undefined;
  const value = recordValue[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function recordStringArray(recordValue: unknown, key: string): readonly string[] {
  if (!isRecord(recordValue)) return [];
  const value = recordValue[key];
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function initialEnterprisesOf(manifest: OpenSocietyManifest): Readonly<Record<string, unknown>> {
  const initialWorld: unknown = manifest.initialWorld;
  if (!isRecord(initialWorld)) return {};
  const enterprises = initialWorld['enterprises'];
  return isRecord(enterprises) ? enterprises : {};
}

function initialNowOf(manifest: OpenSocietyManifest): number | undefined {
  const initialWorld: unknown = manifest.initialWorld;
  if (!isRecord(initialWorld)) return undefined;
  const clock = initialWorld['clock'];
  if (!isRecord(clock)) return undefined;
  const now = clock['now'];
  return isNumeric(now) ? now : undefined;
}

function occupationBaseWage(manifest: OpenSocietyManifest, occupation: string): number | undefined {
  const definition: unknown = manifest.townDefinition;
  if (!isRecord(definition)) return undefined;
  const society = definition['society'];
  if (!isRecord(society)) return undefined;
  const occupations = society['occupations'];
  if (!isRecord(occupations)) return undefined;
  const list = occupations['occupations'];
  if (!Array.isArray(list)) return undefined;
  for (const entry of list) {
    if (!isRecord(entry) || entry['name'] !== occupation) continue;
    const baseWage = entry['baseWage'];
    if (isNumeric(baseWage)) return baseWage;
  }
  return undefined;
}

function privateEmploymentFirmsOfViewer(
  state: OpenSocietyState,
  viewerId: string,
): ReadonlySet<string> {
  const covered = new Set<string>();
  for (const agreement of Object.values(state.agreements?.agreements ?? {})) {
    // Only an accepted agreement replaces the current employment row; an open offer must never
    // hide the resident's existing wage term while they are deciding whether to accept.
    if (agreement.status !== 'accepted') continue;
    for (const leg of agreement.legs) {
      if (leg.kind !== 'employ') continue;
      if (!partyIsViewer(state, viewerId, leg.from) && !partyIsViewer(state, viewerId, leg.to))
        continue;
      covered.add(leg.enterpriseId);
    }
  }
  return covered;
}

function publicWorkplaceName(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  occupation: string,
): string | undefined {
  const definition: unknown = manifest.townDefinition;
  if (!isRecord(definition)) return undefined;
  const institutions = definition['institutions'];
  if (!isRecord(institutions)) return undefined;
  const publicEmployment = institutions['publicEmployment'];
  if (!isRecord(publicEmployment)) return undefined;
  const posts = publicEmployment['posts'];
  if (!Array.isArray(posts)) return undefined;
  const placeIds: string[] = [];
  for (const post of posts) {
    if (!isRecord(post) || post['occupation'] !== occupation) continue;
    const ids = post['placeIds'];
    if (!Array.isArray(ids)) continue;
    for (const id of ids) if (typeof id === 'string' && !placeIds.includes(id)) placeIds.push(id);
  }
  if (placeIds.length === 0) return undefined;
  const names = placeIds.map((id) => state.world.locations[id]?.name ?? id);
  return names.join('、');
}

function caseRemedySummaryFull(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  remedies: NonNullable<CaseChangedHistoryEntry['ruling']>['remedies'],
): string {
  return remedies
    .map((remedy) => {
      if (remedy.kind === 'transfer')
        return `${displayNameOf(state, manifest, remedy.from)} 向 ${displayNameOf(state, manifest, remedy.to)} 支付 ${yuanText(remedy.amountCents)}`;
      if (remedy.kind === 'fine')
        return `${displayNameOf(state, manifest, remedy.from)} 被罚 ${yuanText(remedy.amountCents)}`;
      if (remedy.kind === 'judgment-obligation')
        return `${displayNameOf(state, manifest, remedy.debtorId)} 应向 ${displayNameOf(state, manifest, remedy.creditorId)} 支付 ${yuanText(remedy.amountCents)}`;
      if (remedy.kind === 'share-transfer')
        return `${displayNameOf(state, manifest, remedy.to)} 以 ${yuanText(remedy.amountCents)} 取得 ${displayNameOf(state, manifest, remedy.from)} 的房产份额`;
      if (remedy.kind === 'discharge') return `解除义务 ${remedy.obligationId}`;
      return '驳回请求';
    })
    .join('；');
}

const AGREEMENT_CHANGE_LABELS: Readonly<Record<string, string>> = {
  accepted: '已达成',
  declined: '已拒绝',
  countered: '已反提议',
  withdrawn: '已撤回',
  expired: '已过期',
};

const OBLIGATION_CHANGE_LABELS: Readonly<Record<string, string>> = {
  defaulted: '已违约',
  fulfilled: '已履行/已结清',
  forgiven: '已免除',
  discharged: '已解除',
  extended: '已展期',
  assigned: '已转让',
};

function addHistoryFacts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  add: (raw: RawAuthorizedFact) => void,
): void {
  const entries = state.agreementEventHistory?.entries;
  if (entries === undefined) return;
  const dayLength = dayLengthOfManifest(manifest);

  const addAgreementChange = (
    entry: Extract<AgreementEventHistoryEntry, { readonly type: 'AgreementChanged' }>,
    index: number,
  ): void => {
    if (entry.change === 'proposed') return;
    const viewerProposed = partyIsViewer(state, viewerId, entry.proposerId);
    const viewerCounterparty = partyIsViewer(state, viewerId, entry.counterpartyId);
    if (!viewerProposed && !viewerCounterparty) return;
    const otherPartyId = viewerProposed ? entry.counterpartyId : entry.proposerId;
    const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
    const otherName = peerId === undefined ? otherPartyId : displayNameOf(state, manifest, peerId);
    const label = AGREEMENT_CHANGE_LABELS[entry.change] ?? entry.change;
    add({
      role: viewerProposed ? 'proposer' : 'counterparty',
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds: uniqueIds([entry.proposerId, entry.counterpartyId]),
      source: {
        channel: 'agreement',
        recordKind: 'agreement-change',
        recordId: `${entry.id}:${entry.change}:${index}`,
        originalRef: `agreement-change:${entry.id}:${entry.change}:${index}`,
      },
      occurredAt: entry.at,
      defaultLearnedAt: entry.at,
      summary:
        entry.change === 'declined'
          ? `约定 [${entry.id}] 被${viewerCounterparty ? '你' : otherName}拒绝：${entry.text}`
          : entry.change === 'withdrawn'
            ? `约定 [${entry.id}] 已撤回（${viewerProposed ? '你提出撤回' : `${otherName}提出撤回`}）：${entry.text}`
            : entry.change === 'expired'
              ? `约定 [${entry.id}] 已过期：${entry.text}`
              : entry.change === 'countered'
                ? `约定 [${entry.id}] ${viewerCounterparty ? '你' : otherName}已反提议：${entry.text}`
                : `约定 [${entry.id}] ${label}：${entry.text}`,
      originalText: entry.text,
    });
  };

  const addObligationChange = (entry: ObligationChangedHistoryEntry, index: number): void => {
    if (entry.change === 'created') return;
    const viewerCreditor = partyIsViewer(state, viewerId, entry.creditorId);
    const viewerDebtor = partyIsViewer(state, viewerId, entry.debtorId);
    if (!viewerCreditor && !viewerDebtor) return;
    const otherPartyId = viewerCreditor ? entry.debtorId : entry.creditorId;
    const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
    const otherName = peerId === undefined ? otherPartyId : displayNameOf(state, manifest, peerId);
    const credit =
      state.agreements !== undefined &&
      isCreditObligation(
        {
          id: entry.id,
          source: entry.source,
          debtorId: entry.debtorId,
          creditorId: entry.creditorId,
          content: entry.content,
          dueAt: entry.dueAt,
          graceUntil: entry.dueAt,
          status: entry.status,
          createdAt: entry.createdAt,
          ...(entry.closedAt === undefined ? {} : { closedAt: entry.closedAt }),
          ...(entry.defaultedAt === undefined ? {} : { defaultedAt: entry.defaultedAt }),
        },
        state.agreements.agreements,
        manifest,
      );
    const what = obligationContentWhatFull(state, entry.content);
    const label = OBLIGATION_CHANGE_LABELS[entry.change] ?? entry.change;
    const dueSuffix =
      entry.change === 'extended' ? `（展期至 ${timeText(entry.dueAt, dayLength)}）` : '';
    const line = credit
      ? viewerCreditor
        ? `你借给${otherName} ${what}`
        : `你向${otherName}借入 ${what}`
      : viewerDebtor
        ? `你应向${otherName}履行 ${what}`
        : `${otherName}应向你履行 ${what}`;
    add({
      role: viewerCreditor ? 'creditor' : 'debtor',
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds: uniqueIds([entry.debtorId, entry.creditorId]),
      source: {
        channel: 'agreement',
        recordKind: 'obligation-change',
        recordId: `${entry.id}:${entry.change}:${index}`,
        originalRef: `obligation-change:${entry.id}:${entry.change}:${index}`,
      },
      occurredAt: entry.at,
      defaultLearnedAt: entry.at,
      summary: `义务变更 [${entry.id}]（${label}${dueSuffix}）：${line}`,
      ...(entry.content.kind === 'deed' ? { originalText: entry.content.text } : {}),
    });
  };

  const addCaseChange = (entry: CaseChangedHistoryEntry, index: number): void => {
    const viewerIsFiler = partyIsViewer(state, viewerId, entry.filerId);
    const viewerIsRespondent = partyIsViewer(state, viewerId, entry.respondentId);
    const viewerIsJudge =
      entry.judgeId !== undefined &&
      partyIsViewer(state, viewerId, entry.judgeId) &&
      !viewerIsFiler &&
      !viewerIsRespondent;
    if (!viewerIsFiler && !viewerIsRespondent && !viewerIsJudge) return;
    const otherPartyId = viewerIsFiler ? entry.respondentId : entry.filerId;
    const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
    const otherName = peerId === undefined ? otherPartyId : displayNameOf(state, manifest, peerId);
    const remedies =
      entry.ruling === undefined
        ? ''
        : caseRemedySummaryFull(state, manifest, entry.ruling.remedies);
    const statusLine =
      entry.change === 'filed'
        ? `案件 [${entry.id}] 已立案：${entry.claim}`
        : entry.change === 'answered'
          ? `案件 [${entry.id}] 已答辩：${entry.claim}`
          : entry.change === 'ruled'
            ? `案件 [${entry.id}] 已裁决：${entry.claim}；结果：${entry.ruling?.text ?? ''}${remedies === '' ? '' : `；救济：${remedies}`}`
            : `案件 [${entry.id}] 已撤回：${entry.claim}`;
    add({
      role: viewerIsFiler ? 'filer' : viewerIsRespondent ? 'respondent' : 'judge',
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds: uniqueIds([entry.filerId, entry.respondentId, entry.judgeId]),
      source: {
        channel: 'court-ruling',
        recordKind: 'case-change',
        recordId: `${entry.id}:${entry.change}:${index}`,
        originalRef: `case-change:${entry.id}:${entry.change}:${index}`,
      },
      occurredAt: entry.at,
      defaultLearnedAt: entry.at,
      summary: viewerIsJudge
        ? `${statusLine}（你审理${entry.filerId}与${entry.respondentId}的案件）`
        : viewerIsFiler
          ? `${statusLine}（你起诉${otherName}）`
          : `${statusLine}（${otherName}起诉你）`,
      ...(entry.ruling === undefined ? {} : { originalText: entry.ruling.text }),
    });
  };

  entries.forEach((entry, index) => {
    if (entry.type === 'AgreementChanged') addAgreementChange(entry, index);
    else if (entry.type === 'ObligationChanged') addObligationChange(entry, index);
    else addCaseChange(entry, index);
  });
}

function addEmploymentWageFacts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  add: (raw: RawAuthorizedFact) => void,
): void {
  const initialEnterprises = initialEnterprisesOf(manifest);
  const initialNow = initialNowOf(manifest) ?? state.world.clock.now;
  const coveredManifestFirms = new Set<string>();
  const coveredEmployeeFirms = privateEmploymentFirmsOfViewer(state, viewerId);
  let inPrivateRoster = coveredEmployeeFirms.size > 0;

  for (const firm of Object.values(state.world.enterprises)) {
    const firmRecord = firm as unknown;
    const enterpriseId = String(firm.enterpriseId);
    const firmName = firm.name;
    const ownerId = String(firm.ownerAgentId);
    const employeeIds = (firm.employeeAgentIds ?? []).map(String);
    const initialFirm = initialEnterprises[enterpriseId];
    const offer = recordWageOffer(firmRecord, viewerId) ?? recordWageOffer(initialFirm, viewerId);
    const isEmployee = employeeIds.includes(viewerId) || offer !== undefined;
    const occupation = firm.occupationName || recordString(initialFirm, 'occupationName') || '雇员';
    if (isEmployee) {
      inPrivateRoster = true;
      coveredManifestFirms.add(enterpriseId);
      if (!coveredEmployeeFirms.has(enterpriseId)) {
        const postingWage = recordJobPostingWage(firmRecord) ?? recordJobPostingWage(initialFirm);
        const wageCents = offer ?? postingWage ?? occupationBaseWage(manifest, occupation);
        if (wageCents !== undefined) {
          const roleLabel = enterpriseRoleLabel(firm, viewerId, occupation);
          const peerId = residentPeerOf(state, manifest, viewerId, ownerId);
          const occurredAt = firm.foundedAt;
          add({
            role: 'employee',
            ...(peerId === undefined
              ? {}
              : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
            participantIds: uniqueIds([viewerId, ownerId, enterpriseId]),
            source: {
              channel: 'wage-term',
              recordKind: 'employment-wage',
              recordId: `${enterpriseId}:${viewerId}`,
              originalRef: `wage-term:employment:${enterpriseId}:${viewerId}`,
            },
            occurredAt,
            defaultLearnedAt: occurredAt,
            summary: `工作与工资条款：${roleLabel}，${firmName}（${enterpriseId}），日薪 ${yuanText(wageCents)}`,
          });
        }
      }
    }
    if (ownerId === viewerId) {
      inPrivateRoster = true;
      const postingWage =
        recordJobPostingWage(firmRecord) ??
        recordJobPostingWage(initialFirm) ??
        occupationBaseWage(manifest, occupation);
      const openSlots =
        recordJobPostingOpenSlots(firmRecord) ?? recordJobPostingOpenSlots(initialFirm);
      if (postingWage !== undefined && openSlots !== undefined && openSlots > 0) {
        const hiringRole = firm.occupationName === '店主' ? '店员' : firm.occupationName;
        add({
          role: 'owner',
          participantIds: uniqueIds([viewerId, enterpriseId]),
          source: {
            channel: 'wage-term',
            recordKind: 'hiring-wage',
            recordId: `${enterpriseId}:posting`,
            originalRef: `wage-term:hiring:${enterpriseId}`,
          },
          occurredAt: firm.foundedAt,
          defaultLearnedAt: firm.foundedAt,
          summary: `招聘工资条款：「${firmName}」（${enterpriseId}）招聘${hiringRole}，日薪 ${yuanText(postingWage)}（开放 ${openSlots} 个岗位）`,
        });
      }
    }
  }

  // Initial manifest employment that is no longer in the current roster still explains the
  // founding wage terms; the current roster above wins when both describe the same firm.
  for (const [enterpriseId, rawInitial] of Object.entries(initialEnterprises)) {
    if (coveredManifestFirms.has(enterpriseId)) continue;
    const employeeIds = recordStringArray(rawInitial, 'employeeAgentIds');
    const offer = recordWageOffer(rawInitial, viewerId);
    if (!employeeIds.includes(viewerId) && offer === undefined) continue;
    if (coveredEmployeeFirms.has(enterpriseId)) continue;
    const occupation = recordString(rawInitial, 'occupationName') ?? '雇员';
    const postingWage = recordJobPostingWage(rawInitial);
    const wageCents = offer ?? postingWage ?? occupationBaseWage(manifest, occupation);
    if (wageCents === undefined) continue;
    inPrivateRoster = true;
    const firmName = recordString(rawInitial, 'name') ?? enterpriseId;
    const ownerId = recordString(rawInitial, 'ownerAgentId');
    const liveFirm = state.world.enterprises[enterpriseId];
    const roleLabel =
      liveFirm !== undefined
        ? enterpriseRoleLabel(liveFirm, viewerId, occupation)
        : enterpriseRoleLabel(
            {
              ownerAgentId: asAgentId(ownerId ?? ''),
              employeeAgentIds: employeeIds.map(asAgentId),
            },
            viewerId,
            occupation,
          );
    const peerId =
      ownerId === undefined ? undefined : residentPeerOf(state, manifest, viewerId, ownerId);
    add({
      role: 'employee',
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds: uniqueIds([viewerId, ownerId ?? '', enterpriseId]),
      source: {
        channel: 'wage-term',
        recordKind: 'employment-wage',
        recordId: `${enterpriseId}:${viewerId}`,
        originalRef: `wage-term:manifest:${enterpriseId}:${viewerId}`,
      },
      occurredAt: initialNow,
      defaultLearnedAt: initialNow,
      summary: `工作与工资条款：${roleLabel}，${firmName}（${enterpriseId}），日薪 ${yuanText(wageCents)}`,
    });
  }

  if (!inPrivateRoster) {
    const agent = state.world.agents[viewerId];
    const publicJob = agent?.job;
    if (typeof publicJob === 'string' && publicJob !== '') {
      const quoted = publicLaborQuotedWage(state.world, publicJob);
      if (quoted !== undefined) {
        const workplace = publicWorkplaceName(state, manifest, publicJob) ?? '镇上公岗';
        add({
          role: 'employee',
          participantIds: [viewerId],
          source: {
            channel: 'wage-term',
            recordKind: 'public-employment-wage',
            recordId: `${viewerId}:${publicJob}`,
            originalRef: `wage-term:public:${viewerId}:${publicJob}`,
          },
          occurredAt: initialNow,
          defaultLearnedAt: initialNow,
          summary: `工作与工资条款：${publicJob}，${workplace}，日薪 ${yuanText(quoted)}（公岗）`,
        });
      }
    }
  }
}

function orderViewerSide(
  state: OpenSocietyState,
  viewerId: string,
  order: {
    readonly buyerId: string;
    readonly sellerId: string;
    readonly buyerAccount?: { readonly kind: string; readonly id: string };
    readonly sellerAccount?: { readonly kind: string; readonly id: string };
  },
): { readonly isBuyer: boolean; readonly isSeller: boolean } {
  const ownsAccount = (account?: { readonly kind: string; readonly id: string }): boolean =>
    account?.kind === 'enterprise' && ownerOfEnterprise(state, account.id) === viewerId;
  const isBuyer = order.buyerId === viewerId || ownsAccount(order.buyerAccount);
  const isSeller = order.sellerId === viewerId || ownsAccount(order.sellerAccount);
  return { isBuyer, isSeller };
}

function addSupplementalFacts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  rawFacts: RawAuthorizedFact[],
): void {
  const seenRefs = new Set(rawFacts.map((fact) => fact.source.originalRef));
  const add = (raw: RawAuthorizedFact): void => {
    if (seenRefs.has(raw.source.originalRef)) return;
    seenRefs.add(raw.source.originalRef);
    rawFacts.push(raw);
  };
  const dayLength = dayLengthOfManifest(manifest);

  // Pending explicit reminders of this resident.
  for (const reminder of Object.values(state.reminders)) {
    if (reminder.ownerId !== viewerId || reminder.done) continue;
    add({
      role: 'owner',
      participantIds: [viewerId],
      source: {
        channel: 'reminder',
        recordKind: 'resident-reminder',
        recordId: reminder.id,
        originalRef: `reminder:${reminder.id}`,
      },
      occurredAt: reminder.at,
      defaultLearnedAt: reminder.at,
      summary: `你的提醒：${reminder.text}`,
      originalText: reminder.text,
    });
  }

  // Authority permissions the viewer holds now (or held until a revocation instant).
  const offices = state.world.publicGovernance?.authority.offices;
  for (const office of offices?.offices ?? []) {
    const holder = offices?.seats[office.id]?.holder;
    if (holder?.residentId !== viewerId) continue;
    add({
      role: 'owner',
      participantIds: [viewerId],
      source: {
        channel: 'authority',
        recordKind: 'public-office',
        recordId: office.id,
        originalRef: `authority:office:${office.id}`,
      },
      occurredAt: holder.since,
      defaultLearnedAt: holder.since,
      summary: `你在任「${office.title}」（${office.id}）`,
      permissionScope: { kind: 'office', id: office.id },
    });
  }
  for (const firm of Object.values(state.world.enterprises)) {
    if (!controllerVisibleTo(state, enterpriseController(firm), viewerId)) continue;
    const participantIds = uniqueIds([
      viewerId,
      String(firm.ownerAgentId),
      ...firm.employeeAgentIds.map(String),
    ]);
    add({
      role: 'owner',
      participantIds,
      source: {
        channel: 'authority',
        recordKind: 'enterprise-controller',
        recordId: firm.enterpriseId,
        originalRef: `authority:enterprise:${firm.enterpriseId}`,
      },
      occurredAt: firm.control?.at ?? firm.foundedAt,
      defaultLearnedAt: firm.control?.at ?? firm.foundedAt,
      summary: `你管理企业「${firm.name}」（${firm.enterpriseId}）`,
      permissionScope: { kind: 'enterprise', id: firm.enterpriseId },
    });
  }
  for (const charter of Object.values(state.collectives?.charters ?? {})) {
    if (charter.status !== 'active' || !charter.members.includes(viewerId)) continue;
    add({
      role: 'member',
      participantIds: uniqueIds([viewerId, ...charter.members]),
      source: {
        channel: 'authority',
        recordKind: 'collective-charter',
        recordId: charter.id,
        originalRef: `authority:collective:${charter.id}`,
      },
      occurredAt: charter.at,
      defaultLearnedAt: charter.at,
      summary: `你是团体「${charter.title}」（${charter.id}）的成员`,
      permissionScope: { kind: 'collective', id: charter.id },
    });
  }
  for (const program of Object.values(state.coordination?.programs ?? {})) {
    if (!canReadProgram(program, viewerId)) continue;
    const role: AuthorizedFactRole =
      program.ownerId === viewerId
        ? 'owner'
        : program.runners.includes(viewerId)
          ? 'runner'
          : 'member';
    add({
      role,
      participantIds: uniqueIds([program.ownerId, ...program.runners]),
      source: {
        channel: 'authority',
        recordKind: 'resident-program',
        recordId: program.id,
        originalRef: `authority:program:${program.id}`,
      },
      occurredAt: program.at,
      defaultLearnedAt: program.at,
      summary: `你可查看计划「${program.title}」（${program.id}）`,
      permissionScope: { kind: 'program', id: program.id },
    });
  }
  for (const mandate of Object.values(state.coordination?.mandates ?? {})) {
    if (mandate.principalId !== viewerId && mandate.runnerId !== viewerId) continue;
    const otherId = mandate.principalId === viewerId ? mandate.runnerId : mandate.principalId;
    const otherPeer = residentPeerOf(state, manifest, viewerId, otherId);
    const stateText = mandate.revoked
      ? '已撤销'
      : `有效，剩余 ${Math.max(0, mandate.maxRuns - mandate.usedRuns)} 次，${timeText(mandate.expiresAt, dayLength)} 到期`;
    add({
      role: mandate.principalId === viewerId ? 'principal' : 'runner',
      ...(otherPeer === undefined
        ? {}
        : { peerId: otherPeer, peerName: displayNameOf(state, manifest, otherPeer) }),
      participantIds: uniqueIds([mandate.principalId, mandate.runnerId]),
      source: {
        channel: 'authority',
        recordKind: 'resident-mandate',
        recordId: mandate.id,
        originalRef: `authority:mandate:${mandate.id}`,
      },
      occurredAt: mandate.at,
      defaultLearnedAt: mandate.at,
      summary: `委托 [${mandate.id}]：${mandate.principalId} 委托 ${mandate.runnerId} 运行计划 ${mandate.programId}（${stateText}）`,
      permissionScope: { kind: 'mandate', id: mandate.id },
    });
  }
  for (const space of Object.values(state.information?.spaces ?? {})) {
    if (space.visibility === 'public' && space.ownerId !== viewerId) continue;
    if (!canReadSpace(space, viewerId)) continue;
    add({
      role: space.ownerId === viewerId ? 'owner' : 'member',
      participantIds: uniqueIds([space.ownerId, ...space.members]),
      source: {
        channel: 'authority',
        recordKind: 'information-space',
        recordId: space.id,
        originalRef: `authority:space:${space.id}`,
      },
      occurredAt: space.createdAt,
      defaultLearnedAt: space.createdAt,
      summary: `你可读信息空间「${space.title}」（${space.id}）`,
      permissionScope: { kind: 'information-space', id: space.id },
    });
  }
  const scopesFamily = state.w2b?.families['scopedVisibility'];
  if (isRecord(scopesFamily) && isRecord(scopesFamily['scopes'])) {
    for (const [itemId, rawVisibility] of Object.entries(scopesFamily['scopes'])) {
      if (!isRecord(rawVisibility)) continue;
      const visibility = rawVisibility as unknown as ScopedVisibility;
      if (visibility.scope === 'public') continue;
      if (visibility.scope === 'member-scope') {
        const subject = visibility.memberSubjectId;
        if (
          subject === undefined ||
          !isMemberVisitor(state, subject, viewerId, state.world.clock.now)
        )
          continue;
      } else if (visibility.scope === 'subject-only') {
        // No subject id is stored on the scope family; subject-only items need their own record.
        continue;
      }
      add({
        role: 'member',
        participantIds: [viewerId],
        source: {
          channel: 'authority',
          recordKind: 'scoped-item',
          recordId: itemId,
          originalRef: `authority:scoped-item:${itemId}`,
        },
        occurredAt: 0,
        defaultLearnedAt: 0,
        summary: `你可读受限条目 ${itemId}`,
        permissionScope: {
          kind: 'scoped-item',
          id: itemId,
          ...(visibility.memberSubjectId === undefined
            ? {}
            : { subjectId: visibility.memberSubjectId }),
        },
      });
    }
  }

  // Employment wage terms from accepted or open employ legs involving the viewer.
  for (const agreement of Object.values(state.agreements?.agreements ?? {})) {
    if (agreement.status !== 'accepted' && agreement.status !== 'open') continue;
    agreement.legs.forEach((leg, index) => {
      if (leg.kind !== 'employ') return;
      const viewerIsEmployer = partyIsViewer(state, viewerId, leg.from);
      const viewerIsEmployee = partyIsViewer(state, viewerId, leg.to);
      if (!viewerIsEmployer && !viewerIsEmployee) return;
      const otherPartyId = viewerIsEmployer ? leg.to : leg.from;
      const otherPeer = residentPeerOf(state, manifest, viewerId, otherPartyId);
      const firm = state.world.enterprises[leg.enterpriseId];
      const firmName = firm?.name ?? leg.enterpriseId;
      const occurredAt = agreement.decidedAt ?? agreement.proposedAt;
      add({
        role: viewerIsEmployer ? 'employer' : 'employee',
        ...(otherPeer === undefined
          ? {}
          : { peerId: otherPeer, peerName: displayNameOf(state, manifest, otherPeer) }),
        participantIds: uniqueIds([viewerId, otherPartyId, leg.enterpriseId]),
        source: {
          channel: 'wage-term',
          recordKind: 'wage-term',
          recordId: `${agreement.id}:leg:${index}`,
          originalRef: `wage-term:${agreement.id}:leg:${index}`,
        },
        occurredAt,
        defaultLearnedAt: occurredAt,
        summary: `工资条款 [${agreement.id}#${index}]：${viewerIsEmployer ? `你雇佣 ${displayNameOf(state, manifest, leg.to)}（${leg.to}）` : `${displayNameOf(state, manifest, leg.from)}（${leg.from}）雇佣你`}在「${firmName}」（${leg.enterpriseId}）任${leg.occupation}，日薪 ${yuanText(leg.dailyCents)}，每 ${Math.round(leg.everyMs / dayLength)} 天结算，干到 ${timeText(leg.until, dayLength)}（约定${AGREEMENT_LABELS[agreement.status]}）`,
      });
    });
  }

  // Agreements/obligations/cases involving the viewer that peer-fact collection skipped because
  // the other side is not a resident (public/enterprise/non-resident). Same originalRef convention.
  for (const agreement of Object.values(state.agreements?.agreements ?? {})) {
    const viewerProposed = partyIsViewer(state, viewerId, agreement.proposerId);
    const viewerCounterparty = partyIsViewer(state, viewerId, agreement.counterpartyId);
    const legIndex = agreement.legs.findIndex(
      (leg) =>
        ('from' in leg &&
          typeof leg.from === 'string' &&
          partyIsViewer(state, viewerId, leg.from)) ||
        ('to' in leg && typeof leg.to === 'string' && partyIsViewer(state, viewerId, leg.to)),
    );
    if (!viewerProposed && !viewerCounterparty && legIndex < 0) continue;
    let otherPartyId = viewerProposed ? agreement.counterpartyId : agreement.proposerId;
    let viewerLegFrom = false;
    let role: AuthorizedFactRole = viewerProposed ? 'proposer' : 'counterparty';
    if (!viewerProposed && !viewerCounterparty && legIndex >= 0) {
      const leg = agreement.legs[legIndex]!;
      const from = 'from' in leg && typeof leg.from === 'string' ? leg.from : agreement.proposerId;
      const to = 'to' in leg && typeof leg.to === 'string' ? leg.to : agreement.counterpartyId;
      viewerLegFrom = partyIsViewer(state, viewerId, from);
      otherPartyId = viewerLegFrom ? to : from;
      if (leg.kind === 'employ') role = viewerLegFrom ? 'employer' : 'employee';
    }
    const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
    const otherName = peerId === undefined ? otherPartyId : displayNameOf(state, manifest, peerId);
    const invalidatedAt =
      agreement.status === 'declined' ||
      agreement.status === 'withdrawn' ||
      agreement.status === 'expired' ||
      agreement.status === 'countered'
        ? agreement.decidedAt
        : undefined;
    const participantIds = uniqueIds([
      agreement.proposerId,
      agreement.counterpartyId,
      ...agreement.legs.flatMap((leg) => [
        'from' in leg && typeof leg.from === 'string' ? leg.from : undefined,
        'to' in leg && typeof leg.to === 'string' ? leg.to : undefined,
      ]),
    ]);
    add({
      role,
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds,
      source: {
        channel: 'agreement',
        recordKind: 'agreement',
        recordId: agreement.id,
        originalRef: `agreement:${agreement.id}`,
      },
      occurredAt: agreement.proposedAt,
      defaultLearnedAt: agreement.proposedAt,
      ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
      summary: viewerProposed
        ? `你向${otherName}提出约定：${agreement.text}（状态：${AGREEMENT_LABELS[agreement.status]}）`
        : viewerCounterparty
          ? `${otherName}向你提出约定：${agreement.text}（状态：${AGREEMENT_LABELS[agreement.status]}）`
          : `你与${otherName}的约定 [${agreement.id}]：${agreement.text}（状态：${AGREEMENT_LABELS[agreement.status]}）`,
      originalText: agreement.text,
    });
  }
  for (const obligation of Object.values(state.agreements?.obligations ?? {})) {
    const viewerCreditor = partyIsViewer(state, viewerId, obligation.creditorId);
    const viewerDebtor = partyIsViewer(state, viewerId, obligation.debtorId);
    if (!viewerCreditor && !viewerDebtor) continue;
    const otherPartyId = viewerCreditor ? obligation.debtorId : obligation.creditorId;
    const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
    const otherName = peerId === undefined ? otherPartyId : displayNameOf(state, manifest, peerId);
    const credit =
      state.agreements !== undefined &&
      isCreditObligation(obligation, state.agreements.agreements, manifest);
    const what = obligationWhatFull(state, obligation);
    const status = OBLIGATION_LABELS[obligation.status];
    const line = credit
      ? viewerCreditor
        ? `你借给${otherName} ${what}（状态：${status}）`
        : `你向${otherName}借入 ${what}（状态：${status}）`
      : viewerDebtor
        ? `你应向${otherName}履行 ${what}（状态：${status}）`
        : `${otherName}应向你履行 ${what}（状态：${status}）`;
    const invalidatedAt =
      obligation.status === 'open'
        ? undefined
        : (obligation.closedAt ?? obligation.defaultedAt ?? undefined);
    add({
      role: viewerCreditor ? 'creditor' : 'debtor',
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds: uniqueIds([obligation.debtorId, obligation.creditorId]),
      source: {
        channel: credit ? 'credit' : 'agreement',
        recordKind: 'obligation',
        recordId: obligation.id,
        originalRef: `${credit ? 'credit' : 'agreement'}:${obligation.id}`,
      },
      occurredAt: obligation.createdAt,
      defaultLearnedAt: obligation.createdAt,
      ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
      summary: line,
      ...(obligation.content.kind === 'deed' ? { originalText: obligation.content.text } : {}),
    });
  }
  for (const c of Object.values(state.agreements?.cases ?? {})) {
    const viewerIsFiler = partyIsViewer(state, viewerId, c.filerId);
    const viewerIsRespondent = partyIsViewer(state, viewerId, c.respondentId);
    const viewerIsJudge =
      c.judgeId !== undefined &&
      partyIsViewer(state, viewerId, c.judgeId) &&
      !viewerIsFiler &&
      !viewerIsRespondent;
    if (!viewerIsFiler && !viewerIsRespondent && !viewerIsJudge) continue;
    const otherPartyId = viewerIsFiler ? c.respondentId : c.filerId;
    const peerId = residentPeerOf(state, manifest, viewerId, otherPartyId);
    const otherName = peerId === undefined ? otherPartyId : displayNameOf(state, manifest, peerId);
    const when = c.ruling?.at ?? c.filedAt;
    const status = c.status === 'ruled' ? '已裁决' : c.status === 'withdrawn' ? '已撤回' : '审理中';
    const remedies = c.ruling?.remedies ?? [];
    const remedyText = remedies
      .map((remedy) => {
        if (remedy.kind === 'transfer')
          return `${remedy.from} 向 ${remedy.to} 支付 ${yuanText(remedy.amountCents)}`;
        if (remedy.kind === 'fine') return `${remedy.from} 被罚 ${yuanText(remedy.amountCents)}`;
        if (remedy.kind === 'judgment-obligation')
          return `${remedy.debtorId} 应向 ${remedy.creditorId} 支付 ${yuanText(remedy.amountCents)}`;
        if (remedy.kind === 'share-transfer')
          return `${remedy.to} 以 ${yuanText(remedy.amountCents)} 取得 ${remedy.from} 的房产份额`;
        if (remedy.kind === 'discharge') return `解除义务 ${remedy.obligationId}`;
        return '驳回请求';
      })
      .join('；');
    const desc = viewerIsJudge
      ? `你审理${c.filerId}与${c.respondentId}的案件「${c.claim}」`
      : viewerIsFiler
        ? `你就「${c.claim}」起诉${otherName}`
        : `${otherName}就「${c.claim}」起诉你`;
    add({
      role: viewerIsFiler ? 'filer' : viewerIsRespondent ? 'respondent' : 'judge',
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds: uniqueIds([c.filerId, c.respondentId, c.judgeId]),
      source: {
        channel: 'court-ruling',
        recordKind: 'case-ruling',
        recordId: c.id,
        originalRef: `court-ruling:${c.id}`,
      },
      occurredAt: when,
      defaultLearnedAt: when,
      summary: `${desc}（${status}）${c.ruling === undefined ? '' : `；裁决：${c.ruling.text}${remedyText === '' ? '' : `；救济：${remedyText}`}`}`,
      ...(c.ruling === undefined ? {} : { originalText: c.ruling.text }),
    });
  }
  for (const order of Object.values(state.world.residentCommerce?.orders ?? {})) {
    const side = orderViewerSide(state, viewerId, order);
    if (side.isBuyer === side.isSeller) continue;
    const otherId = side.isBuyer ? order.sellerId : order.buyerId;
    const peerId = residentPeerOf(state, manifest, viewerId, otherId);
    const otherName = peerId === undefined ? otherId : displayNameOf(state, manifest, peerId);
    const statusLabel =
      order.status === 'pending'
        ? '待确认'
        : order.status === 'cancelled'
          ? '已取消'
          : order.status === 'refunded'
            ? '已退款'
            : order.status === 'completed'
              ? '已完成'
              : order.status === 'settled'
                ? '已结清'
                : order.status;
    add({
      role: side.isBuyer ? 'buyer' : 'seller',
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds: uniqueIds([order.buyerId, order.sellerId]),
      source: {
        channel: 'order',
        recordKind: 'order',
        recordId: order.id,
        originalRef: `order:${order.id}`,
      },
      occurredAt: order.at,
      defaultLearnedAt: order.at,
      summary: `${side.isBuyer ? `你向${otherName}下单购买` : `${otherName}向你下单购买`}${order.commodity} ${order.quantity}（${yuanText(order.total)}，状态：${statusLabel}）`,
      ...(order.terms.trim() === '' ? {} : { originalText: order.terms }),
    });
  }

  // Household proposals, proposed household agreements and appointments (not in legacy ledger).
  for (const proposal of Object.values(state.households?.proposals ?? {})) {
    const viewerProposed = proposal.proposerId === viewerId;
    const viewerCounter = proposal.counterpartId === viewerId;
    if (!viewerProposed && !viewerCounter) continue;
    const otherId = viewerProposed ? proposal.counterpartId : proposal.proposerId;
    const kindLabel = proposal.kind === 'partnership' ? '伴侣' : '亲属';
    const statusLabel =
      proposal.status === 'pending'
        ? '待答复'
        : proposal.status === 'accepted'
          ? '已接受'
          : proposal.status === 'withdrawn'
            ? '已撤回'
            : '已过期';
    add({
      role: viewerProposed ? 'proposer' : 'counterparty',
      peerId: otherId,
      peerName: displayNameOf(state, manifest, otherId),
      participantIds: [proposal.proposerId, proposal.counterpartId],
      source: {
        channel: 'household-proposal',
        recordKind: 'household-proposal',
        recordId: proposal.id,
        originalRef: `household-proposal:${proposal.id}`,
      },
      occurredAt: proposal.at,
      defaultLearnedAt: proposal.at,
      summary: `${viewerProposed ? `你向${displayNameOf(state, manifest, otherId)}（${otherId}）提出结为${kindLabel}` : `${displayNameOf(state, manifest, otherId)}（${otherId}）向你提出结为${kindLabel}`}（状态：${statusLabel}）`,
    });
  }
  for (const agreement of Object.values(state.households?.agreements ?? {})) {
    if (agreement.status !== 'proposed' || !agreement.memberIds.includes(viewerId)) continue;
    const otherId = agreement.memberIds.find((id) => id !== viewerId);
    const label =
      agreement.kind === 'cost-share'
        ? '分摊开销'
        : agreement.kind === 'care'
          ? '照护'
          : '支付限额';
    add({
      role: 'member',
      ...(otherId === undefined
        ? {}
        : { peerId: otherId, peerName: displayNameOf(state, manifest, otherId) }),
      participantIds: [...agreement.memberIds],
      source: {
        channel: 'agreement',
        recordKind: 'household-agreement',
        recordId: agreement.id,
        originalRef: `agreement:${agreement.id}`,
      },
      occurredAt: agreement.signedAt,
      defaultLearnedAt: agreement.signedAt,
      summary: `家庭${label}约定 [${agreement.id}] 待签署（成员：${agreement.memberIds.join('、')}）`,
    });
  }
  for (const appointment of Object.values(state.appointments?.items ?? {})) {
    if (!appointment.organizerId || !appointment.inviteeIds) continue;
    const viewerIsOrganizer = appointment.organizerId === viewerId;
    const viewerIsInvitee = appointment.inviteeIds.includes(viewerId);
    if (!viewerIsOrganizer && !viewerIsInvitee) continue;
    const otherId = viewerIsOrganizer
      ? appointment.inviteeIds.find((id) => id !== viewerId)
      : appointment.organizerId;
    const peerId =
      otherId === undefined ? undefined : residentPeerOf(state, manifest, viewerId, otherId);
    const place = state.world.locations[appointment.placeId]?.name ?? appointment.placeId;
    const statusLabel =
      appointment.status === 'open'
        ? '待举行'
        : appointment.status === 'held'
          ? '已举行'
          : appointment.status === 'lapsed'
            ? '已爽约失效'
            : '已取消';
    add({
      role: viewerIsOrganizer ? 'host' : 'guest',
      ...(peerId === undefined ? {} : { peerId, peerName: displayNameOf(state, manifest, peerId) }),
      participantIds: uniqueIds([appointment.organizerId, ...appointment.inviteeIds]),
      source: {
        channel: 'appointment',
        recordKind: 'appointment',
        recordId: appointment.id,
        originalRef: `appointment:${appointment.id}`,
      },
      occurredAt: appointment.proposedAt,
      defaultLearnedAt: appointment.proposedAt,
      ...(appointment.closedAt === undefined ? {} : { invalidatedAt: appointment.closedAt }),
      summary: `${viewerIsOrganizer ? '你发起的约见' : `${displayNameOf(state, manifest, appointment.organizerId)}（${appointment.organizerId}）邀你的约见`} [${appointment.id}]：${appointment.kind}，${timeText(appointment.startAt, dayLength)} 在${place}（状态：${statusLabel}${appointment.rescheduledFrom === undefined ? '' : `，改期自 ${appointment.rescheduledFrom}`}）`,
      ...(appointment.note === undefined || appointment.note.trim() === ''
        ? {}
        : { originalText: appointment.note }),
    });
  }
  // Raw AgreementChanged/ObligationChanged/CaseChanged events -> change facts.
  addHistoryFacts(state, manifest, viewerId, add);
  // Concrete numeric wage terms from manifest/current enterprises/public employment.
  addEmploymentWageFacts(state, manifest, viewerId, add);
}

function collectRawAuthorizedFacts(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
): RawAuthorizedFact[] {
  const rawFacts: RawAuthorizedFact[] = [];
  for (const entry of collectPeerFacts(state, manifest, viewerId)) {
    const { peerId, fact, role, recordKind, fullSummary, originalText, permissionScope } = entry;
    rawFacts.push({
      peerId,
      peerName: displayNameOf(state, manifest, peerId),
      participantIds: [peerId],
      role,
      source: {
        channel: fact.channel,
        recordKind,
        recordId: fact.sourceId,
        originalRef: `${fact.channel}:${fact.sourceId}`,
      },
      occurredAt: fact.occurredAt,
      defaultLearnedAt: fact.learnedAt,
      ...(fact.invalidatedAt === undefined ? {} : { invalidatedAt: fact.invalidatedAt }),
      summary: fullSummary,
      ...(originalText === undefined ? {} : { originalText }),
      ...(permissionScope === undefined ? {} : { permissionScope }),
    });
  }
  addSupplementalFacts(state, manifest, viewerId, rawFacts);
  return rawFacts;
}

/**
 * Build the complete authorised fact projection for one viewer at one committed state.
 * No presentation limit is applied here. Every fact is filtered by learned time (<= now) and by
 * the revocation boundary: a lost permission keeps only facts learned before revocation (or
 * before today's sim day when no revocation instant is recorded); unseen/today's facts are absent.
 */
export function buildAuthorizedFactProjection(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  viewerId: string,
  options: AuthorizedFactProjectionOptions = {},
): AuthorizedFactProjection {
  if (options.commitPrefix !== undefined && options.commitPrefix !== state.revision)
    throw new Error('authorized-facts-commit-mismatch');
  const now = options.now ?? state.world.clock.now;
  const rawFacts = collectRawAuthorizedFacts(state, manifest, viewerId);
  const facts: AuthorizedFact[] = [];
  for (const raw of rawFacts) {
    const fact = materialize(state, manifest, viewerId, raw, options, now);
    if (fact !== undefined) facts.push(fact);
  }
  facts.sort(
    (a, b) =>
      a.occurredAt - b.occurredAt ||
      a.originalRef.localeCompare(b.originalRef, 'en') ||
      (a.peerId ?? '').localeCompare(b.peerId ?? '', 'en') ||
      a.factId.localeCompare(b.factId, 'en'),
  );
  return {
    version: AUTHORIZED_FACT_PROJECTION_VERSION,
    viewerId,
    commitSequence: state.revision,
    simTime: now,
    facts,
  };
}

/**
 * Presentation truncation only: applies `maxPeers`/`factsPerPeer` to an already-complete
 * projection. Input facts keep their full summary and original reference; the result reports the
 * omitted counts so callers can surface an explicit overflow instead of silent loss.
 */
export function applyAuthorizedFactsPresentation(
  projection: AuthorizedFactProjection,
  limits: AuthorizedFactsPresentationLimits,
): AuthorizedFactsPresentation {
  if (!Number.isSafeInteger(limits.maxPeers) || limits.maxPeers < 0)
    throw new Error('invalid-presentation-max-peers');
  if (!Number.isSafeInteger(limits.factsPerPeer) || limits.factsPerPeer < 0)
    throw new Error('invalid-presentation-facts-per-peer');
  const groups = new Map<string, AuthorizedFact[]>();
  for (const fact of projection.facts) {
    const key = fact.peerId ?? '~self';
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [fact]);
    else list.push(fact);
  }
  for (const list of groups.values())
    list.sort(
      (a, b) =>
        a.occurredAt - b.occurredAt ||
        a.originalRef.localeCompare(b.originalRef, 'en') ||
        a.factId.localeCompare(b.factId, 'en'),
    );
  const orderedGroups = [...groups.entries()].sort((a, b) => {
    const latestA = a[1].at(-1)?.occurredAt ?? 0;
    const latestB = b[1].at(-1)?.occurredAt ?? 0;
    return latestB - latestA || a[0].localeCompare(b[0], 'en');
  });
  const keptGroups = orderedGroups.slice(0, limits.maxPeers);
  const keptFacts: AuthorizedFact[] = [];
  for (const [, list] of keptGroups) {
    const kept =
      limits.factsPerPeer === 0 ? [] : list.slice(Math.max(0, list.length - limits.factsPerPeer));
    keptFacts.push(...kept);
  }
  keptFacts.sort(
    (a, b) =>
      a.occurredAt - b.occurredAt ||
      a.originalRef.localeCompare(b.originalRef, 'en') ||
      (a.peerId ?? '').localeCompare(b.peerId ?? '', 'en') ||
      a.factId.localeCompare(b.factId, 'en'),
  );
  return {
    presentation: {
      ...projection,
      facts: keptFacts,
    },
    totalFacts: projection.facts.length,
    omittedPeers: orderedGroups.length - keptGroups.length,
    omittedFacts: projection.facts.length - keptFacts.length,
  };
}

/**
 * Details entry: returns the authorised fact and whether its live record can still be expanded.
 * After revocation the already-learned fact remains (`learned-only`), never unseen or today data.
 */
export function lookupAuthorizedFactDetail(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly viewerId: string;
  readonly originalRef: string;
  readonly options?: AuthorizedFactProjectionOptions;
}): AuthorizedFactDetail | undefined {
  const projection = buildAuthorizedFactProjection(
    input.state,
    input.manifest,
    input.viewerId,
    input.options ?? {},
  );
  const fact =
    projection.facts.find((entry) => entry.originalRef === input.originalRef) ??
    projection.facts.find((entry) => entry.source.recordId === input.originalRef);
  if (fact === undefined) return undefined;
  if (fact.permissionScope !== undefined) {
    const explicitRevokedAt =
      input.options?.revokedAtByScope?.[permissionScopeKey(fact.permissionScope)];
    const revoked =
      explicitRevokedAt !== undefined ||
      !isPermissionScopeAllowed(
        input.state,
        input.manifest,
        input.viewerId,
        fact.permissionScope,
        projection.simTime,
      );
    if (revoked) return { fact, access: 'learned-only', reason: 'permission-revoked' };
  }
  return { fact, access: 'full' };
}
