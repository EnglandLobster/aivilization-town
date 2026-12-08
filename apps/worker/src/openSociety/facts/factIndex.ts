import { factKey, type ReviewedFactKind } from '@aivilization/information';
import type { WorldEvent } from '@aivilization/world';
import type { OpenSocietyCommit, OpenSocietyEffects, OpenSocietyState } from '../types';
import type { FactRefParty } from './factRef';

/**
 * The reviewable-fact index. It is a derived read model of authoritative facts already committed:
 * an order that has reached a settled state, an employment join/leave/layoff, a medical charge, a
 * public office act, a court ruling and a public registration. It copies only what a whitelist
 * projection may ever show and what eligibility needs: the parties, when it happened, who a review
 * would be about, and the safe public fields. Money, wages, illness, text and every other private
 * field of the source record are deliberately never stored here.
 *
 * It exists only while `attested-reviews-v1` is enabled; a town without that policy keeps no slice
 * and every snapshot and journal byte stays as it was.
 */

export type ReviewFactRecord = {
  readonly kind: ReviewedFactKind;
  readonly sourceId: string;
  readonly parties: readonly FactRefParty[];
  readonly occurredAt: number;
  /** `public` lets any living resident attach; otherwise only one of these party roles may. */
  readonly attachRoles: readonly string[] | 'public';
  /** The party a review is about when it is not simply the other party (a holder, a judge...). */
  readonly subjectRole?: string;
  /** Safe fields only: never an amount, price, wage, illness, private text or record value. */
  readonly publicFields: Readonly<Record<string, string | number>>;
  /** `true` when those safe fields are public to every viewer, not only the parties. */
  readonly publicKind: boolean;
};

export type ReviewFactIndex = {
  readonly records: Readonly<Record<string, ReviewFactRecord>>;
};

export const emptyReviewFactIndex = (): ReviewFactIndex => ({ records: {} });

/**
 * What a command receipt may say about a reviewable fact the caller has just created: a pointer
 * only. It names no rating, carries no advice and is returned to nobody but the party itself.
 */
export type ReviewFactHint = {
  readonly kind: ReviewedFactKind;
  readonly sourceId: string;
  readonly attachWith: 'reviews.attach';
};

/**
 * The medical fact one patient's own visit recorded in a commit, read from the same event
 * precedence the index uses, so the returned `sourceId` is exactly the one `reviews.attach`
 * accepts. A facility care charge already describes the visit; the older charge events are only a
 * fallback when it is absent.
 */
export function medicalReviewFact(
  events: readonly WorldEvent[],
  patientId: string,
): ReviewFactHint | undefined {
  const careCharges = events.filter(
    (event): event is Extract<WorldEvent, { type: 'PremisesFacilityUsePaid' }> =>
      event.type === 'PremisesFacilityUsePaid' && event.payload.station === 'careStations',
  );
  const ownCare = careCharges.find((event) => event.payload.userId === patientId);
  if (ownCare !== undefined)
    return { kind: 'medical', sourceId: ownCare.id, attachWith: 'reviews.attach' };
  if (careCharges.length > 0) return undefined;
  const treated = events.find(
    (event): event is Extract<WorldEvent, { type: 'MedicalTreatmentCharged' }> =>
      event.type === 'MedicalTreatmentCharged' &&
      event.payload.agentId === patientId &&
      event.payload.reason !== 'household-care-payment',
  );
  if (treated !== undefined)
    return { kind: 'medical', sourceId: treated.id, attachWith: 'reviews.attach' };
  // The index records a public care charge only when no treatment charge exists in the commit.
  if (events.some((event) => event.type === 'MedicalTreatmentCharged')) return undefined;
  const publicCare = events.find(
    (event): event is Extract<WorldEvent, { type: 'PublicCareCharged' }> =>
      event.type === 'PublicCareCharged' && event.payload.agentId === patientId,
  );
  return publicCare === undefined
    ? undefined
    : { kind: 'medical', sourceId: publicCare.id, attachWith: 'reviews.attach' };
}

function add(records: Map<string, ReviewFactRecord>, record: ReviewFactRecord): void {
  records.set(factKey(record), record);
}

function ownerOf(
  before: OpenSocietyState,
  after: OpenSocietyState,
  enterpriseId: string,
): string | undefined {
  return (
    before.world.enterprises[enterpriseId]?.ownerAgentId ??
    after.world.enterprises[enterpriseId]?.ownerAgentId
  );
}

function orderFact(
  order: {
    readonly id: string;
    readonly buyerId: string;
    readonly sellerId: string;
    readonly status: string;
    readonly paid: number;
  },
  at: number,
): ReviewFactRecord | undefined {
  const settled =
    order.status === 'completed' ||
    order.status === 'cancelled' ||
    order.status === 'refunded' ||
    order.status === 'settled';
  if (!settled) return undefined;
  // A cancelled order that never held money is not a commercial fact anyone can review.
  if (order.status !== 'completed' && order.paid <= 0) return undefined;
  return {
    kind: 'order',
    sourceId: order.id,
    parties: [
      { role: 'buyer', residentId: order.buyerId },
      { role: 'seller', residentId: order.sellerId },
    ],
    occurredAt: at,
    attachRoles: ['buyer', 'seller'],
    publicFields: { status: order.status },
    publicKind: false,
  };
}

function employmentFact(
  before: OpenSocietyState,
  after: OpenSocietyState,
  kind: 'hired' | 'left' | 'laid-off',
  eventId: string,
  enterpriseId: string,
  workerId: string,
  at: number,
): ReviewFactRecord | undefined {
  const employerId = ownerOf(before, after, enterpriseId);
  if (employerId === undefined) return undefined;
  return {
    kind: 'employment',
    sourceId: eventId,
    parties: [
      { role: 'worker', residentId: workerId },
      { role: 'employer', residentId: employerId },
    ],
    occurredAt: at,
    attachRoles: ['worker', 'employer'],
    publicFields: { enterprise: enterpriseId, status: kind },
    publicKind: false,
  };
}

function medicalFact(
  sourceId: string,
  patientId: string,
  providerId: string,
  providerKind: string,
  at: number,
): ReviewFactRecord {
  return {
    kind: 'medical',
    sourceId,
    parties: [
      { role: 'patient', residentId: patientId },
      { role: 'provider', residentId: providerId },
    ],
    occurredAt: at,
    attachRoles: ['patient'],
    subjectRole: 'provider',
    publicFields: { provider: providerKind },
    publicKind: false,
  };
}

/** The public facts of one commit that a review may attach to. */
function factsOfCommit(
  before: OpenSocietyState,
  after: OpenSocietyState,
  commit: Pick<OpenSocietyCommit, 'sequence' | 'at'> & OpenSocietyEffects,
): Map<string, ReviewFactRecord> {
  const records = new Map<string, ReviewFactRecord>();
  const careCharges: WorldEvent[] = [];
  for (const event of commit.worldEvents ?? [])
    if (event.type === 'PremisesFacilityUsePaid' && event.payload.station === 'careStations')
      careCharges.push(event);

  for (const event of commit.worldEvents ?? []) {
    switch (event.type) {
      case 'ResidentCommerceCommitted':
      case 'ResidentOrdersAutoConfirmed': {
        const commerce =
          event.type === 'ResidentCommerceCommitted'
            ? event.payload.events
            : event.payload.commerce.events;
        for (const commerceEvent of commerce)
          if (commerceEvent.type === 'OrderChanged') {
            const fact = orderFact(commerceEvent.order, event.occurredAt);
            if (fact) add(records, fact);
          }
        break;
      }
      case 'EnterpriseMemberJoined': {
        const fact = employmentFact(
          before,
          after,
          'hired',
          event.id,
          event.payload.enterpriseId,
          event.payload.agentId,
          event.occurredAt,
        );
        if (fact) add(records, fact);
        break;
      }
      case 'EnterpriseEmployeeLeft':
      case 'EnterpriseEmployeeLaidOff': {
        const fact = employmentFact(
          before,
          after,
          event.type === 'EnterpriseEmployeeLeft' ? 'left' : 'laid-off',
          event.id,
          event.payload.enterpriseId,
          event.payload.agentId,
          event.occurredAt,
        );
        if (fact) add(records, fact);
        break;
      }
      case 'PremisesFacilityUsePaid':
        if (event.payload.station === 'careStations') {
          const payee = event.payload.payee;
          const providerId = payee.kind === 'resident' ? payee.id : `${payee.kind}:${payee.id}`;
          add(
            records,
            medicalFact(event.id, event.payload.userId, providerId, payee.kind, event.occurredAt),
          );
        }
        break;
      case 'MedicalTreatmentCharged':
        // A household care advance is a third-party payment, not a consultation by the payer; it
        // never becomes the payer's reviewable medical fact. A facility care charge already
        // describes the same visit; only fall back when there is none.
        if (event.payload.reason === 'household-care-payment') break;
        if (careCharges.length === 0)
          add(
            records,
            medicalFact(
              event.id,
              event.payload.agentId,
              'public-service:healthcare',
              'public',
              event.occurredAt,
            ),
          );
        break;
      case 'PublicCareCharged':
        if (
          careCharges.length === 0 &&
          !(commit.worldEvents ?? []).some((e) => e.type === 'MedicalTreatmentCharged')
        )
          add(
            records,
            medicalFact(
              event.id,
              event.payload.agentId,
              'public-service:healthcare',
              'public',
              event.occurredAt,
            ),
          );
        break;
      case 'ResidentPublicGovernanceCommitted': {
        for (const governanceEvent of event.payload.events) {
          if (governanceEvent.type === 'PublicOfficeActed') {
            const act = governanceEvent.act;
            // A ruling is its own fact kind, recorded from the court's exact event below.
            if (act.action.kind === 'rule-case') continue;
            add(records, {
              kind: 'office-act',
              sourceId: act.id,
              parties: [{ role: 'holder', residentId: act.holderId }],
              occurredAt: act.at,
              attachRoles: 'public',
              subjectRole: 'holder',
              publicFields: { office: act.officeId, action: act.action.kind },
              publicKind: true,
            });
          }
        }
        const ruled = event.payload.courtRuling?.event;
        if (ruled && ruled.type === 'CourtCaseRuled') {
          const courtCase =
            before.world.publicCourts?.cases[ruled.caseId] ??
            after.world.publicCourts?.cases[ruled.caseId];
          if (courtCase) {
            const ruling = ruled.ruling;
            add(records, {
              kind: 'ruling',
              sourceId: ruled.caseId,
              parties: [
                { role: 'judge', residentId: ruling.judgeId },
                { role: 'filer', residentId: courtCase.filerId },
                { role: 'respondent', residentId: courtCase.respondentId },
              ],
              occurredAt: ruling.at,
              attachRoles: 'public',
              subjectRole: 'judge',
              publicFields: { remedy: ruling.remedy.kind },
              publicKind: true,
            });
          }
        }
        break;
      }
      default:
        break;
    }
  }
  for (const event of commit.sharedRecordsEvents ?? []) {
    if (event.type !== 'SharedRecordWritten' || event.record.deleted) continue;
    const register = after.sharedRecords?.registers[event.record.registerId];
    if (!register || register.visibility !== 'public') continue;
    add(records, {
      kind: 'registry',
      sourceId: `${event.record.registerId}/${event.record.key}`,
      parties: [{ role: 'registrar', residentId: event.record.createdBy }],
      occurredAt: event.record.at,
      attachRoles: 'public',
      subjectRole: 'registrar',
      publicFields: { register: register.id, key: event.record.key },
      publicKind: true,
    });
  }
  return records;
}

/**
 * Applies the index of one commit. Like `recordPublicFacts`, it is derived state: replaying the same
 * events rebuilds the same index. With `attested-reviews-v1` off the state is returned unchanged.
 */
export function recordReviewFacts(
  before: OpenSocietyState,
  after: OpenSocietyState,
  commit: Pick<OpenSocietyCommit, 'sequence' | 'at'> & OpenSocietyEffects,
): OpenSocietyState {
  if (after.attestedReviews === undefined) return after;
  const facts = factsOfCommit(before, after, commit);
  if (!facts.size) return after;
  const records = { ...(after.reviewFacts?.records ?? {}) };
  for (const [key, record] of facts) records[key] = record;
  return { ...after, reviewFacts: { records } };
}
