/**
 * W4 block Ⅱ's `observation-facts-v6` translator (RFC W4 §5).
 *
 * Every metro event becomes one neutral fact of a closed kind (`tax`, `fiscal-revenue`,
 * `public-service`, `schooling`, `branch`, `district-office`) copying recorded fields only: no
 * value is recomputed, no private detail (a district act's free text, a branch's stock lines) is
 * published, and amounts carry their integer cents. A payload that does not have the shape of its
 * type is reported untranslated, never thrown. It never observes a type outside
 * `W4_METRO_EVENT_TYPES`.
 */
import { W4_METRO_EVENT_TYPES } from '@aivilization/world';
import type { W4FactInput, W4TranslateInput, W4TranslateResult } from './w4Types';

export const W4_METRO_OBSERVED_EVENT_TYPES: ReadonlySet<string> = new Set<string>(
  W4_METRO_EVENT_TYPES,
);

export function isW4MetroObservedType(type: string): boolean {
  return W4_METRO_OBSERVED_EVENT_TYPES.has(type);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;
const money = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

type Fields = Omit<W4FactInput, 'kind' | 'origin'>;

/** Drop absent optional fields so a fact never carries `undefined`. */
function defined(fields: Readonly<Record<string, unknown>>): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

function withAmount(amount: unknown): { amount?: number; amountCents?: number } {
  const value = money(amount);
  return value === undefined ? {} : { amount: value, amountCents: Math.round(value * 100) };
}

function facts(
  input: W4TranslateInput,
  kind: W4FactInput['kind'],
  fields: Readonly<Record<string, unknown>>,
): W4TranslateResult {
  return {
    recognized: true,
    facts: [
      {
        kind,
        ...defined(fields),
        origin: { eventIndex: input.eventIndex, eventType: input.type },
      },
    ],
  };
}

const untranslated = (): W4TranslateResult => ({ recognized: true, facts: [], untranslated: true });

export function translateW4MetroFact(input: W4TranslateInput): W4TranslateResult | undefined {
  if (!isW4MetroObservedType(input.type)) return undefined;
  const p = input.payload;
  switch (input.type) {
    case 'TaxAssessed': {
      const assessment = p.assessment;
      if (!isRecord(assessment) || !text(assessment.taxpayerId)) return untranslated();
      return facts(input, 'tax', {
        change: 'assessed',
        subjectId: text(assessment.assessmentId),
        residentId: text(assessment.taxpayerId),
        status: text(assessment.base),
        base: text(assessment.base),
        period: text(assessment.period),
        ...withAmount(assessment.amount),
      });
    }
    case 'TaxPaid':
      if (!text(p.taxpayerId)) return untranslated();
      return facts(input, 'tax', {
        change: text(p.collection) === 'withheld' ? 'withheld' : 'paid',
        subjectId: text(p.assessmentId),
        residentId: text(p.taxpayerId),
        status: text(p.base),
        base: text(p.base),
        period: text(p.revenuePeriod) ?? text(p.period),
        ...withAmount(p.amount),
      });
    case 'TaxArrearsRecorded':
      if (!text(p.taxpayerId)) return untranslated();
      return facts(input, 'tax', {
        change: 'arrears',
        subjectId: text(p.assessmentId),
        residentId: text(p.taxpayerId),
        status: text(p.base),
        base: text(p.base),
        ...withAmount(p.outstanding),
      });
    case 'FiscalRevenueRolled':
      if (!text(p.period)) return untranslated();
      return facts(input, 'fiscal-revenue', {
        change: 'rolled',
        period: text(p.period),
        ...withAmount(p.trailingRevenue),
      });
    case 'ServiceReferralIssued':
      if (!text(p.residentId)) return untranslated();
      return facts(input, 'public-service', {
        change: 'referred',
        subjectId: text(p.referralId),
        residentId: text(p.residentId),
        tierId: text(p.toTierId),
        placeId: text(p.placeId),
      });
    case 'ServiceAdmitted': {
      const episode = p.episode;
      if (!isRecord(episode) || !text(episode.residentId)) return untranslated();
      const transaction = p.transaction;
      const fee =
        isRecord(transaction) && Array.isArray(transaction.entries)
          ? transaction.entries
              .filter((entry): entry is Record<string, unknown> => isRecord(entry))
              .map((entry) => entry.amount)
              .filter((amount): amount is number => typeof amount === 'number' && amount > 0)
              .reduce((sum, amount) => sum + amount, 0)
          : undefined;
      return facts(input, 'public-service', {
        change: episode.emergency === true ? 'admitted-emergency' : 'admitted',
        subjectId: text(episode.episodeId),
        residentId: text(episode.residentId),
        tierId: text(episode.tierId),
        placeId: text(p.placeId),
        ...withAmount(fee),
      });
    }
    case 'ServiceDischarged':
      if (!text(p.residentId)) return untranslated();
      return facts(input, 'public-service', {
        change: 'discharged',
        subjectId: text(p.episodeId),
        residentId: text(p.residentId),
        tierId: text(p.tierId),
      });
    case 'SchoolEnrolled': {
      const enrollment = p.enrollment;
      if (!isRecord(enrollment) || !text(enrollment.residentId)) return untranslated();
      return facts(input, 'schooling', {
        change: 'enrolled',
        subjectId: text(enrollment.enrollmentId),
        residentId: text(enrollment.residentId),
        tierId: text(enrollment.tierId),
        placeId: text(p.placeId),
      });
    }
    case 'SchoolLevelCompleted':
      if (!text(p.residentId)) return untranslated();
      return facts(input, 'schooling', {
        change: 'completed',
        subjectId: text(p.enrollmentId),
        residentId: text(p.residentId),
        tierId: text(p.tierId),
      });
    case 'BranchOpened': {
      const branch = p.branch;
      if (!isRecord(branch) || !text(branch.enterpriseId)) return untranslated();
      return facts(input, 'branch', {
        change: 'opened',
        enterpriseId: text(branch.enterpriseId),
        branchId: text(branch.branchId),
        placeId: text(branch.placeId),
      });
    }
    case 'BranchClosed':
    case 'BranchManagerAssigned':
      if (!text(p.enterpriseId)) return untranslated();
      return facts(input, 'branch', {
        change: input.type === 'BranchClosed' ? 'closed' : 'manager-assigned',
        enterpriseId: text(p.enterpriseId),
        branchId: text(p.branchId),
        residentId: input.type === 'BranchManagerAssigned' ? text(p.managerId) : undefined,
      });
    case 'BranchTransferDispatched':
      if (!text(p.enterpriseId)) return untranslated();
      return facts(input, 'branch', {
        change: 'transfer-dispatched',
        subjectId: text(p.transferId),
        enterpriseId: text(p.enterpriseId),
        branchId: text(p.fromBranchId),
        status: text(p.toBranchId),
      });
    case 'BranchTransferReceived':
      if (!text(p.enterpriseId)) return untranslated();
      return facts(input, 'branch', {
        change: 'transfer-received',
        subjectId: text(p.transferId),
        enterpriseId: text(p.enterpriseId),
        branchId: text(p.toBranchId),
      });
    case 'DistrictBudgetAppropriated':
      if (!text(p.officeId)) return untranslated();
      return facts(input, 'district-office', {
        change: 'appropriated',
        subjectId: text(p.officeId),
        districtId: text(p.districtId),
        period: text(p.period),
        ...withAmount(p.amount),
      });
    case 'DistrictActRecorded':
      if (!text(p.officeId)) return untranslated();
      return facts(input, 'district-office', {
        change: text(p.act),
        subjectId: text(p.officeId),
        districtId: text(p.districtId),
        residentId: text(p.actorId),
        placeId: text(p.subjectId),
        ...withAmount(p.cost),
      });
    default:
      return untranslated();
  }
}
