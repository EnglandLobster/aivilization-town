/**
 * resident-memory-v2.5: a deterministic, read-only life spine projected from committed town
 * events. It calls no model, keeps no second ledger and can be rebuilt byte for byte from the
 * event log. Only high-signal life milestones enter it (work, firm, home, family, illness,
 * contract/court, public office, death of kin/friends); daily errands never displace them.
 *
 * Each milestone carries the committed event's id/seq, the objective `occurredAt`, an optional
 * `invalidatedAt` for a later fact that ended it (leaving a job, closing a firm, ending a
 * partnership) and an optional `learnedAt` (the resident only sees it from that moment on).
 * Rendering and recall always filter by `learnedAt`/`occurredAt <= now`.
 */

import { BUILDERS_PARTY, TOWN_PARTY } from '@aivilization/world';
import type { OpenSocietyCommit } from './types';

export const LIFE_SPINE_CATEGORIES = [
  'employment',
  'enterprise',
  'residence',
  'family',
  'health',
  'contract',
  'court',
  'office',
  'death',
] as const;
export type LifeSpineCategory = (typeof LIFE_SPINE_CATEGORIES)[number];

export type LifeSpineMilestone = {
  readonly eventId: string;
  readonly seq: number;
  readonly occurredAt: number;
  readonly invalidatedAt?: number;
  readonly learnedAt?: number;
  readonly category: LifeSpineCategory;
  /** Short objective fact text; no interpretation, advice, score or ghostwriting. */
  readonly text: string;
  /** People (resident ids) connected to this milestone, only the part this resident may see. */
  readonly peerIds: readonly string[];
};

/** A committed event in the neutral shape this projection reads. */
export type LifeSpineSourceEvent = {
  readonly eventId: string;
  readonly seq: number;
  readonly occurredAt: number;
  readonly type: string;
  readonly payload?: Readonly<Record<string, unknown>>;
  /** When this resident actually learned the fact (defaults to occurredAt). */
  readonly learnedAt?: number;
};

export type LifeSpineInput = {
  readonly actorId: string;
  readonly events: readonly LifeSpineSourceEvent[];
  /** If given, facts not yet learned by this simulated time are not returned. */
  readonly now?: number;
  /** Optional explicit learned time by eventId (a notice, meeting, or private message). */
  readonly learnedAtByEvent?: Readonly<Record<string, number>>;
  /** Extra peers this resident is close to (kin/friends) for death milestones. */
  readonly closePeerIds?: readonly string[];
  /** The homes the town was founded with: parcel id to what it is called. */
  readonly openingHomes?: ReadonlyMap<string, string>;
};

function staleNote(input: {
  readonly invalidatedAt?: number | undefined;
  readonly revisedAt?: number | undefined;
  readonly supersededBy?: string | undefined;
  readonly validUntil?: number | undefined;
  readonly now?: number | undefined;
  readonly dayLengthMs?: number | undefined;
}): string {
  const moment = input.invalidatedAt ?? input.revisedAt ?? input.validUntil;
  const stale =
    input.supersededBy !== undefined ||
    input.invalidatedAt !== undefined ||
    input.revisedAt !== undefined ||
    (input.validUntil !== undefined && input.now !== undefined && input.validUntil <= input.now);
  if (!stale) return '';
  if (
    moment !== undefined &&
    Number.isFinite(moment) &&
    input.dayLengthMs !== undefined &&
    input.dayLengthMs > 0
  ) {
    const day = Math.floor(moment / input.dayLengthMs) + 1;
    return `（已过时/于第 ${day} 天更正）`;
  }
  return '（已过时）';
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const strs = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item !== '')
    : [];
const dedupe = (ids: readonly string[], actorId: string): string[] => [
  ...new Set(ids.filter((id) => id !== '' && id !== actorId)),
];

type Built = {
  readonly milestone: Omit<LifeSpineMilestone, 'invalidatedAt'>;
  /** Internal lifecycle key: a later event with the same key invalidates this one. */
  readonly openKey?: string;
  /** Lifecycle keys this event ends/removes. */
  readonly closesKey?: string;
};

function learnedAtOf(
  event: LifeSpineSourceEvent,
  learnedAtByEvent: Readonly<Record<string, number>> | undefined,
): number {
  const explicit = event.learnedAt ?? learnedAtByEvent?.[event.eventId];
  return explicit !== undefined && Number.isFinite(explicit) ? explicit : event.occurredAt;
}

/** Relationships from accepted household links, partnerships, pregnancies and births. */
function closePeerSet(
  events: readonly LifeSpineSourceEvent[],
  actorId: string,
  extra: readonly string[],
): Set<string> {
  const peers = new Set<string>(extra.filter((id) => id !== actorId && id !== ''));
  for (const event of events) {
    const payload = event.payload;
    if (!isObject(payload)) continue;
    const addRelated = (members: readonly string[]) => {
      if (members.includes(actorId)) for (const id of members) if (id !== actorId) peers.add(id);
    };
    if (event.type === 'HouseholdPartnershipStarted' && isObject(payload.partnership))
      addRelated(strs(payload.partnership.memberIds));
    else if (event.type === 'PregnancyStarted')
      addRelated([...strs(payload.partnerIds), ...strs([payload.carryingPartnerId])]);
    else if (event.type === 'ResidentBorn' && payload.change === 'born') {
      const parents = strs(payload.partnerIds);
      const child =
        str(isObject(payload.newResident) ? payload.newResident.residentId : undefined) ??
        str(payload.residentId);
      if (parents.includes(actorId)) {
        if (child !== undefined && child !== actorId) peers.add(child);
        for (const id of parents) if (id !== actorId) peers.add(id);
      }
      if (child === actorId) for (const id of parents) if (id !== actorId) peers.add(id);
    }
  }
  return peers;
}

/** What each parcel with a home on it is called: the founding homes and the ones finished since. */
function homeNamesOf(
  events: readonly LifeSpineSourceEvent[],
  opening: ReadonlyMap<string, string> | undefined,
): Map<string, string> {
  const homes = new Map(opening);
  for (const { type, payload } of events) {
    if (type !== 'ConstructionCompleted' || !isObject(payload)) continue;
    const place = isObject(payload.place) ? payload.place : {};
    const parcelId = str(isObject(payload.ledger) ? payload.ledger.parcelId : undefined);
    if (place.kind === 'residence' && parcelId !== undefined)
      homes.set(parcelId, str(place.name) ?? parcelId);
  }
  return homes;
}

/** The town and its builders take titles too; they are nobody's counterparty in a life. */
const residentPeers = (...ids: readonly (string | undefined)[]): string[] =>
  ids.filter((id): id is string => id !== undefined && id !== TOWN_PARTY && id !== BUILDERS_PARTY);

function parseInnerGovernance(
  event: LifeSpineSourceEvent,
  actorId: string,
  input: MilestoneInput,
): Built[] {
  const payload = event.payload;
  if (!isObject(payload)) return [];
  const out: Built[] = [];
  const base = milestoneBase(event, input.learnedAt);
  const make = milestoneMaker(base, actorId);
  if (Array.isArray(payload.events)) {
    for (const inner of payload.events) {
      if (!isObject(inner) || typeof inner.type !== 'string') continue;
      out.push(
        ...milestoneOfEvent(
          { ...event, type: inner.type, payload: inner },
          actorId,
          input,
          base,
          make,
        ),
      );
    }
  }
  return out;
}

type MilestoneInput = {
  readonly closePeers: ReadonlySet<string>;
  readonly homes: ReadonlyMap<string, string>;
  readonly partnershipMembers: ReadonlyMap<string, readonly string[]>;
  readonly learnedAt: number;
};

const milestoneBase = (
  event: LifeSpineSourceEvent,
  learnedAt: number,
): Omit<LifeSpineMilestone, 'invalidatedAt' | 'category' | 'text' | 'peerIds'> => ({
  eventId: event.eventId,
  seq: event.seq,
  occurredAt: event.occurredAt,
  learnedAt,
});

type MilestoneMaker = (
  category: LifeSpineCategory,
  text: string,
  peerIds?: readonly string[],
  extra?: Partial<Pick<Built, 'openKey' | 'closesKey'>>,
) => Built;

function milestoneMaker(
  base: Omit<LifeSpineMilestone, 'invalidatedAt' | 'category' | 'text' | 'peerIds'>,
  actorId: string,
): MilestoneMaker {
  return (category, text, peerIds = [], extra = {}) => ({
    milestone: { ...base, category, text, peerIds: dedupe(peerIds, actorId) },
    ...extra,
  });
}

/** What a judge ruled, in a word. */
export function remediesText(remedies: unknown): string {
  const list = Array.isArray(remedies) ? remedies.filter(isObject) : [];
  const cents = list
    .filter(({ kind }) => kind === 'transfer' || kind === 'judgment-obligation')
    .reduce((sum, one) => sum + (num(one.amountCents) ?? 0), 0);
  if (cents > 0) return `判付 ${cents / 100} 元`;
  if (list.some(({ kind }) => kind === 'sign')) return '约定由法院代签，已经生效';
  const order = list.find(({ kind }) => kind === 'order');
  if (order !== undefined) return `判去做：${str(order.text) ?? ''}`;
  if (list.some(({ kind }) => kind === 'foreclose')) return '抵押的房子由法院卖掉还贷';
  return list.some(({ kind }) => kind === 'dismiss') ? '驳回' : '已裁决';
}

function milestoneOfEvent(
  event: LifeSpineSourceEvent,
  actorId: string,
  input: MilestoneInput,
  providedBase?: Omit<LifeSpineMilestone, 'invalidatedAt' | 'category' | 'text' | 'peerIds'>,
  providedMake?: MilestoneMaker,
): Built[] {
  if (event.type === 'ResidentPublicGovernanceCommitted')
    return parseInnerGovernance(event, actorId, input);
  const payload = event.payload;
  if (!isObject(payload)) return [];
  const base = providedBase ?? milestoneBase(event, input.learnedAt);
  const make = providedMake ?? milestoneMaker(base, actorId);
  switch (event.type) {
    case 'EnterpriseMemberJoined': {
      if (str(payload.agentId) !== actorId) return [];
      const enterprise = str(payload.enterpriseId) ?? '';
      const occupation = str(payload.occupationName) ?? '工作';
      return [
        make(
          'employment',
          `在${enterprise === '' ? '企业' : `企业 ${enterprise}`} 入职，做${occupation}`,
          [],
          { openKey: `employment:enterprise:${enterprise}:${occupation}` },
        ),
      ];
    }
    case 'JobAssigned': {
      if (str(payload.agentId) !== actorId) return [];
      const occupation = str(payload.occupationName) ?? '公职工作';
      return [
        make('employment', `被安排做${occupation}`, [], {
          openKey: `employment:public:${occupation}`,
        }),
      ];
    }
    case 'ResidentRetired': {
      if (payload.change !== undefined && payload.change !== 'retired') return [];
      if (str(payload.residentId) !== actorId && str(payload.agentId) !== actorId) return [];
      return [make('employment', '退休了', [], { closesKey: 'employment:' })];
    }
    case 'EnterpriseEmployeeLeft':
    case 'EnterpriseEmployeeLaidOff': {
      if (str(payload.agentId) !== actorId) return [];
      const enterprise = str(payload.enterpriseId) ?? '';
      const occupation = str(payload.occupationName) ?? '原来的工作';
      const left = event.type === 'EnterpriseEmployeeLaidOff' ? '被辞' : '';
      return [
        make(
          'employment',
          `${left}离开${enterprise === '' ? '企业' : `企业 ${enterprise}`} 的${occupation}岗位`,
          [],
          { closesKey: `employment:enterprise:${enterprise}:${occupation}` },
        ),
      ];
    }
    case 'PublicJobLeft': {
      if (str(payload.agentId) !== actorId) return [];
      const occupation = str(payload.occupationName) ?? '公职工作';
      return [
        make('employment', `辞去${occupation}工作`, [], {
          closesKey: `employment:public:${occupation}`,
        }),
      ];
    }
    case 'EnterpriseFounded': {
      if (str(payload.ownerAgentId) !== actorId) return [];
      const id = str(payload.enterpriseId) ?? '';
      const name = str(payload.name) ?? id;
      return [make('enterprise', `创办企业「${name}」`, [], { openKey: `enterprise:${id}` })];
    }
    case 'EnterpriseClosed': {
      const owner = str(payload.ownerAgentId) === actorId;
      const employee = strs(payload.employeeAgentIds).includes(actorId);
      if (!owner && !employee) return [];
      const id = str(payload.enterpriseId) ?? '';
      const reason =
        payload.reason === 'liquidated'
          ? '破产清算关门'
          : payload.reason === 'owner-departed'
            ? '因创办人离开而停业'
            : '停业';
      return [
        make('enterprise', `${owner ? '自己开的企业' : '所在企业'} ${id} ${reason}`, [], {
          closesKey: `enterprise:${id}`,
        }),
      ];
    }
    case 'AgentResidenceChanged': {
      if (str(payload.agentId) !== actorId) return [];
      const next = str(payload.nextResidenceLocationId) ?? '新住处';
      return [
        make('residence', `搬到${next}居住`, [], {
          openKey: 'residence:home',
          closesKey: 'residence:home',
        }),
      ];
    }
    case 'ResidentHousingVacated': {
      if (str(payload.actorId) !== actorId) return [];
      const previous = str(payload.previousResidenceId) ?? '原住处';
      return [make('residence', `搬离${previous}的住处`, [], { closesKey: 'residence:home' })];
    }
    case 'ConstructionCompleted': {
      const place = isObject(payload.place) ? payload.place : {};
      const parcelId = str(isObject(payload.ledger) ? payload.ledger.parcelId : undefined) ?? '';
      const owner = str(payload.ownerId);
      const name = str(place.name) ?? parcelId;
      const home = place.kind === 'residence';
      if (owner === actorId)
        return [
          make(
            home ? 'residence' : 'enterprise',
            `${home ? '盖了住房' : '盖成了'} ${name}`,
            residentPeers(str(payload.builderOwnerId)),
            { openKey: `title:${parcelId}` },
          ),
        ];
      if (str(payload.builderOwnerId) !== actorId) return [];
      return [make('enterprise', `自己的工程队盖成了 ${name}`, residentPeers(owner))];
    }
    case 'PropertyTransferred': {
      const transfer = isObject(payload.transfer) ? payload.transfer : {};
      const record = isObject(payload.record) ? payload.record : {};
      const parcelId = str(record.parcelId) ?? '';
      const home = input.homes.get(parcelId);
      // Bare land, a shop or a works changing hands is not somebody buying a home.
      if (record.rightKind !== 'building-title' || home === undefined) return [];
      const buyer = str(transfer.buyerId);
      const seller = str(transfer.sellerId);
      if (buyer !== actorId && seller !== actorId) return [];
      const bought = buyer === actorId;
      const enforcement = isObject(payload.enforcement) ? payload.enforcement : undefined;
      const price = `${(num(transfer.price) ?? 0) / 100} 元`;
      const text =
        enforcement === undefined
          ? bought
            ? `花 ${price}买下住房 ${home}`
            : `卖掉住房 ${home}，卖价 ${price}`
          : enforcement.foreclosure === true
            ? bought
              ? `收下抵债的住房 ${home}`
              : `住房 ${home} 被收走抵债`
            : bought
              ? `花 ${price}从法院买下住房 ${home}`
              : `住房 ${home} 被法院卖掉还贷`;
      return [
        make(
          'residence',
          text,
          residentPeers(bought ? seller : buyer),
          bought ? { openKey: `title:${parcelId}` } : { closesKey: `title:${parcelId}` },
        ),
      ];
    }
    case 'EnterpriseLiquidated': {
      const bankruptcy = isObject(payload.bankruptcy) ? payload.bankruptcy : {};
      const report = isObject(bankruptcy.liquidation) ? bankruptcy.liquidation : {};
      const mine = (Array.isArray(report.payouts) ? report.payouts : [])
        .filter(isObject)
        .filter((row) => row.creditorId === actorId);
      if (mine.length === 0) return [];
      const sum = (key: string) => mine.reduce((total, row) => total + (num(row[key]) ?? 0), 0);
      return [
        make(
          'contract',
          `企业 ${str(payload.enterpriseId) ?? ''} 破产清算：被欠 ${sum('owedCents') / 100} 元，拿回 ${sum('paidCents') / 100} 元`,
        ),
      ];
    }
    case 'HouseholdPartnershipStarted': {
      const partnership = isObject(payload.partnership) ? payload.partnership : undefined;
      if (partnership === undefined) return [];
      const members = strs(partnership.memberIds);
      if (!members.includes(actorId)) return [];
      const id = str(partnership.id) ?? '';
      const peers = dedupe(members, actorId);
      return [
        make('family', `与${peers.join('、') || '对方'}结为伴侣`, peers, {
          openKey: `partnership:${id}`,
        }),
      ];
    }
    case 'HouseholdPartnershipEnded': {
      const id = str(payload.partnershipId) ?? '';
      const members = input.partnershipMembers.get(id);
      if (members !== undefined && !members.includes(actorId)) return [];
      const peers = dedupe(members ?? [], actorId);
      return [make('family', '伴侣关系结束', peers, { closesKey: `partnership:${id}` })];
    }
    case 'ResidentBorn': {
      if (payload.change !== 'born') return [];
      const parents = strs(payload.partnerIds);
      const child =
        str(isObject(payload.newResident) ? payload.newResident.residentId : undefined) ??
        str(payload.residentId) ??
        '';
      if (child === actorId)
        return [
          make('family', '出生了', parents, {
            closesKey: `family:pregnancy:${str(payload.pregnancyId) ?? ''}`,
          }),
        ];
      if (!parents.includes(actorId)) return [];
      const peers = [child, ...parents.filter((id) => id !== actorId)];
      return [
        make('family', '孩子出生', peers, {
          closesKey: `family:pregnancy:${str(payload.pregnancyId) ?? ''}`,
        }),
      ];
    }
    case 'PregnancyStarted': {
      const partners = [...strs(payload.partnerIds), ...strs([payload.carryingPartnerId])];
      if (!partners.includes(actorId)) return [];
      const peers = dedupe(partners, actorId);
      return [
        make('family', '家中有了身孕', peers, {
          openKey: `family:pregnancy:${str(payload.pregnancyId) ?? ''}`,
        }),
      ];
    }
    case 'ResidentIllnessChanged': {
      if (str(payload.agentId) !== actorId) return [];
      if (payload.status === 'started') {
        return [make('health', '生病了', [], { openKey: `health:${actorId}` })];
      }
      if (payload.status === 'ended') {
        return [
          make('health', payload.reason === 'treated' ? '看好了病' : '病自己好了', [], {
            closesKey: `health:${actorId}`,
          }),
        ];
      }
      return [];
    }
    case 'LoanDefaulted': {
      if (str(payload.borrowerAgentId) !== actorId) return [];
      const loan = str(payload.loanId) ?? '';
      return [make('contract', `一笔借款${loan === '' ? '' : `（${loan}）`}违约未还`, [])];
    }
    case 'ObligationChanged': {
      if (payload.change !== 'defaulted') return [];
      const obligation = isObject(payload.obligation) ? payload.obligation : undefined;
      if (obligation === undefined) return [];
      const debtor = str(obligation.debtorId);
      const creditor = str(obligation.creditorId);
      if (debtor !== actorId && creditor !== actorId) return [];
      const id = str(obligation.id) ?? '';
      const owes = debtor === actorId;
      return [
        make(
          'contract',
          `约定${id === '' ? '' : `（${id}）`}${owes ? '违约未履行' : '对方违约未履行'}`,
          owes ? (creditor === undefined ? [] : [creditor]) : debtor === undefined ? [] : [debtor],
        ),
      ];
    }
    case 'CaseChanged': {
      const kase = isObject(payload.case) ? payload.case : undefined;
      if (payload.change !== 'ruled' || kase === undefined) return [];
      const [filer, respondent] = [str(kase.filerId), str(kase.respondentId)];
      const ruling = isObject(kase.ruling) ? kase.ruling : undefined;
      if (filer !== actorId && respondent !== actorId) return [];
      return [
        make(
          'court',
          `${filer === actorId ? '告别人的' : '被人告的'}案子 ${str(kase.id) ?? ''} 判了：${remediesText(ruling?.remedies)}`,
          [filer, respondent].filter((id): id is string => id !== undefined),
        ),
      ];
    }
    case 'PublicOfficeAppointed': {
      const appointed = str(payload.residentId);
      const office = str(payload.officeId) ?? '公职';
      const previous = str(payload.previousId);
      if (appointed === actorId) {
        const renew = payload.change === 'renewed';
        return [
          make('office', `${renew ? '连任' : '被任命为'}${office}`, [], {
            openKey: `office:${office}:${actorId}`,
          }),
        ];
      }
      if (previous === actorId)
        return [
          make('office', `不再担任${office}`, appointed === undefined ? [] : [appointed], {
            closesKey: `office:${office}:${actorId}`,
          }),
        ];
      return [];
    }
    case 'PublicOfficerRemoved': {
      if (str(payload.holderId) !== actorId) return [];
      const office = str(payload.officeId) ?? '公职';
      return [
        make('office', `不再担任${office}`, [], { closesKey: `office:${office}:${actorId}` }),
      ];
    }
    case 'AgentDied': {
      const deceased = str(payload.agentId) ?? str(payload.residentId);
      if (deceased === undefined) return [];
      if (deceased === actorId) return [make('death', '离世了')];
      const related =
        input.closePeers.has(deceased) ||
        strs(payload.peerIds).includes(actorId) ||
        strs(payload.relatives).includes(actorId);
      if (!related) return [];
      const cause =
        payload.cause === 'illness'
          ? '病逝'
          : payload.cause === 'old-age'
            ? '寿终'
            : payload.cause === 'starvation'
              ? '因饥饿离世'
              : payload.cause === 'exhaustion'
                ? '因劳累离世'
                : '离世';
      return [make('death', `亲友 ${deceased} ${cause}`, [deceased])];
    }
    default:
      return [];
  }
}

function householdMembersOf(events: readonly LifeSpineSourceEvent[]): {
  readonly partnershipMembers: Map<string, readonly string[]>;
} {
  const partnershipMembers = new Map<string, readonly string[]>();
  for (const event of events) {
    const payload = event.payload;
    if (!isObject(payload)) continue;
    if (event.type === 'HouseholdPartnershipStarted' && isObject(payload.partnership)) {
      const id = str(payload.partnership.id);
      const members = strs(payload.partnership.memberIds);
      if (id !== undefined && members.length > 0) partnershipMembers.set(id, members);
    }
  }
  return { partnershipMembers };
}

/** What a life is told from: every kind read above, and nothing else a town commits. */
export const LIFE_EVENTS: ReadonlySet<string> = new Set([
  'ResidentPublicGovernanceCommitted',
  'EnterpriseMemberJoined',
  'JobAssigned',
  'ResidentRetired',
  'EnterpriseEmployeeLeft',
  'EnterpriseEmployeeLaidOff',
  'PublicJobLeft',
  'EnterpriseFounded',
  'EnterpriseClosed',
  'EnterpriseLiquidated',
  'AgentResidenceChanged',
  'ResidentHousingVacated',
  'ConstructionCompleted',
  'PropertyTransferred',
  'HouseholdPartnershipStarted',
  'HouseholdPartnershipEnded',
  'ResidentBorn',
  'PregnancyStarted',
  'ResidentIllnessChanged',
  'LoanDefaulted',
  'ObligationChanged',
  'CaseChanged',
  'PublicOfficeAppointed',
  'PublicOfficerRemoved',
  'AgentDied',
]);

function keysMatch(openKey: string, closeKey: string): boolean {
  if (closeKey.endsWith(':')) return openKey.startsWith(closeKey);
  return openKey === closeKey;
}

/**
 * Project the life spine from committed events visible to this resident up to `now` (when given).
 * Pure and deterministic: sorting is chronological then by seq/eventId; later lifecycle facts set
 * `invalidatedAt` only once that later fact itself has been learned, so an unlearned event never
 * leaks early.
 */

/**
 * The neutral source events one committed record contributes to the life spine, numbered from
 * `firstSeq` among all its events, and the number the next record starts from. Shared by the runtime projection and read-only offline recomputation so both read
 * the same committed facts with the same ids/times.
 */
export function lifeSpineSourceEventsOfCommit(
  commit: OpenSocietyCommit,
  firstSeq: number,
): { readonly events: readonly LifeSpineSourceEvent[]; readonly nextSeq: number } {
  const events: LifeSpineSourceEvent[] = [];
  let seq = firstSeq;
  const add = (event: Omit<LifeSpineSourceEvent, 'seq'>) => {
    if (LIFE_EVENTS.has(event.type)) events.push({ ...event, seq });
    seq += 1;
  };
  const num = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  const record = (value: unknown): Record<string, unknown> | undefined =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  for (const event of commit.worldEvents ?? []) {
    add({
      eventId: String(event.id),
      occurredAt: event.occurredAt ?? commit.at,
      type: event.type,
      payload: record(event.payload) ?? {},
    });
  }
  for (const [index, event] of (commit.householdEvents ?? []).entries()) {
    const payload = record(event) ?? {};
    add({
      eventId: `household:${commit.sequence}:${index}`,
      occurredAt: num(payload.at) ?? commit.at,
      type: event.type,
      payload,
    });
  }
  for (const [index, event] of (commit.agreementEvents ?? []).entries()) {
    const payload = record(event) ?? {};
    const obligation = record(payload.obligation);
    const courtCase = record(payload.case);
    const agreement = record(payload.agreement);
    const occurredAt =
      num(payload.at) ??
      num(obligation?.defaultedAt) ??
      num(obligation?.closedAt) ??
      num(obligation?.createdAt) ??
      num(courtCase?.ruledAt) ??
      num(courtCase?.decidedAt) ??
      num(courtCase?.filedAt) ??
      num(courtCase?.openedAt) ??
      num(agreement?.decidedAt) ??
      num(agreement?.proposedAt) ??
      commit.at;
    add({
      eventId: `agreement:${commit.sequence}:${index}`,
      occurredAt,
      type: event.type,
      payload,
    });
  }
  for (const [index, event] of (commit.informationEvents ?? []).entries()) {
    const payload = record(event) ?? {};
    const message = record(payload.message);
    const doc = record(payload.document);
    add({
      eventId: `information:${commit.sequence}:${index}`,
      occurredAt: num(message?.createdAt) ?? num(doc?.createdAt) ?? commit.at,
      type: event.type,
      payload,
    });
  }
  return { events, nextSeq: seq };
}

export function projectLifeSpine(input: LifeSpineInput): LifeSpineMilestone[] {
  const sorted = [...input.events].sort(
    (a, b) =>
      a.occurredAt - b.occurredAt || a.seq - b.seq || a.eventId.localeCompare(b.eventId, 'en'),
  );
  const visibleEvents: { readonly event: LifeSpineSourceEvent; readonly learnedAt: number }[] = [];
  for (const event of sorted) {
    const learnedAt = learnedAtOf(event, input.learnedAtByEvent);
    if (input.now !== undefined && learnedAt > input.now) continue;
    visibleEvents.push({ event, learnedAt });
  }
  const visibleSources = visibleEvents.map((entry) => entry.event);
  const closePeers = closePeerSet(visibleSources, input.actorId, input.closePeerIds ?? []);
  const homes = homeNamesOf(visibleSources, input.openingHomes);
  const { partnershipMembers } = householdMembersOf(visibleSources);
  const built: Built[] = [];
  for (const { event, learnedAt } of visibleEvents) {
    for (const item of milestoneOfEvent(event, input.actorId, {
      closePeers,
      homes,
      partnershipMembers,
      learnedAt,
    }))
      built.push(item);
  }
  const invalidations = new Map<number, number>();
  for (let index = 0; index < built.length; index++) {
    const item = built[index]!;
    if (item.closesKey === undefined) continue;
    const closeAt = item.milestone.occurredAt;
    for (let prior = index - 1; prior >= 0; prior--) {
      if (invalidations.has(prior)) continue;
      const candidate = built[prior]!;
      if (candidate.openKey === undefined) continue;
      if (candidate.milestone.occurredAt > closeAt) continue;
      if (keysMatch(candidate.openKey, item.closesKey)) {
        invalidations.set(prior, closeAt);
        break;
      }
    }
  }
  return built.map((item, index) => {
    const invalidatedAt = invalidations.get(index);
    return {
      ...item.milestone,
      ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
    };
  });
}

/** The stable recall anchor of a milestone: `L<seq>` (seq is the committed event sequence). */
export function lifeSpineRef(milestone: Pick<LifeSpineMilestone, 'seq'>): string {
  return `L${milestone.seq}`;
}

/** A compact, objective line for the dossier / continuing memory. */
export function lifeSpineLine(
  milestone: LifeSpineMilestone,
  input: { readonly dayLengthMs?: number; readonly nameOf?: (id: string) => string } = {},
): string {
  const dayLength = input.dayLengthMs ?? 86_400_000;
  const day = dayLength > 0 ? Math.floor(milestone.occurredAt / dayLength) + 1 : undefined;
  const when = day === undefined ? '' : `第 ${day} 天 `;
  const peers =
    milestone.peerIds.length === 0
      ? ''
      : `（${milestone.peerIds.map((id) => input.nameOf?.(id) ?? id).join('、')}）`;
  const stale =
    milestone.invalidatedAt === undefined
      ? ''
      : staleNote({ invalidatedAt: milestone.invalidatedAt, dayLengthMs: dayLength });
  return `[${lifeSpineRef(milestone)}] ${when}${milestone.text}${peers}${stale}`;
}

/** The recent/key milestones shown compactly in the dossier, newest first. */
export function compactLifeSpine(
  milestones: readonly LifeSpineMilestone[],
  input: { readonly now: number; readonly limit?: number },
): readonly LifeSpineMilestone[] {
  const visible = milestones
    .filter((milestone) => (milestone.learnedAt ?? milestone.occurredAt) <= input.now)
    .map((milestone, index) => ({ milestone, index }))
    .sort(
      (a, b) =>
        b.milestone.occurredAt - a.milestone.occurredAt ||
        b.milestone.seq - a.milestone.seq ||
        a.index - b.index,
    );
  const limit = input.limit ?? 3;
  return visible.slice(0, limit).map((entry) => entry.milestone);
}

/** Read a plain lifeSpine array from a context object (absent on old towns). */
export function lifeSpineOfContext(
  context: Readonly<Record<string, unknown>>,
): readonly LifeSpineMilestone[] {
  const raw = context.lifeSpine;
  if (!Array.isArray(raw)) return [];
  const out: LifeSpineMilestone[] = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const eventId = str(item.eventId);
    const seq = num(item.seq);
    const occurredAt = num(item.occurredAt);
    const category = str(item.category);
    const text = str(item.text);
    if (
      eventId === undefined ||
      seq === undefined ||
      occurredAt === undefined ||
      text === undefined ||
      category === undefined ||
      !(LIFE_SPINE_CATEGORIES as readonly string[]).includes(category)
    )
      continue;
    const invalidatedAt = num(item.invalidatedAt);
    const learnedAt = num(item.learnedAt);
    out.push({
      eventId,
      seq,
      occurredAt,
      ...(invalidatedAt === undefined ? {} : { invalidatedAt }),
      ...(learnedAt === undefined ? {} : { learnedAt }),
      category: category as LifeSpineCategory,
      text,
      peerIds: strs(item.peerIds),
    });
  }
  return out;
}

/** Serialize milestones for the context (plain JSON-safe, no hidden fields). */
export function lifeSpineContextValue(
  milestones: readonly LifeSpineMilestone[],
): readonly LifeSpineMilestone[] {
  return milestones.map((milestone) => ({
    eventId: milestone.eventId,
    seq: milestone.seq,
    occurredAt: milestone.occurredAt,
    ...(milestone.invalidatedAt === undefined ? {} : { invalidatedAt: milestone.invalidatedAt }),
    ...(milestone.learnedAt === undefined ? {} : { learnedAt: milestone.learnedAt }),
    category: milestone.category,
    text: milestone.text,
    peerIds: [...milestone.peerIds],
  }));
}
