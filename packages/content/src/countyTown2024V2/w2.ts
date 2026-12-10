/**
 * The `w2` part of `county-town-2024-v2`: every W2a clause the track's data must carry, assembled
 * from the opening so the charter, directive scope, partnership, guarantee and interrupt filter
 * name real residents and real firms rather than placeholders.
 */
import type { W2Terms } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import {
  COUNTY_V2_ATTRIBUTE_SPACE,
  COUNTY_V2_COMBINATION_LAWS,
  COUNTY_V2_HEDONIC_PRICING,
} from './attributes';
import {
  COUNTY_V2_BUILT_STOCK,
  COUNTY_V2_ENVIRONMENT_FIELD,
  COUNTY_V2_PRESENCE_SERVICES,
  COUNTY_V2_UTILITY,
  COUNTY_V2_WASTE,
} from './premises';
import {
  COUNTY_V2_DAILY_WAGE_ANCHORS,
  COUNTY_V2_INDUSTRY_TAGS,
  COUNTY_V2_OCCUPATIONS,
  COUNTY_V2_SECTOR_TAX,
} from './society';
import type { CountyV2Opening } from './types';

function firstAdult(opening: CountyV2Opening, predicate?: (id: string) => boolean): string {
  const resident = opening.residents.find(
    (entry) =>
      entry.ageDays >= 18 * 365 &&
      entry.ageDays < 60 * 365 &&
      (predicate === undefined || predicate(entry.id)),
  );
  if (resident === undefined) throw new Error('county-v2-opening-has-no-adult');
  return resident.id;
}

export function countyV2W2Terms(opening: CountyV2Opening): W2Terms {
  const manager = opening.enterprises.find((enterprise) => enterprise.id === 'noodle-shop');
  if (manager === undefined) throw new Error('county-v2-opening-lacks-noodle-shop');
  const managerId = manager.ownerId;
  const partnerId = manager.partnerIds[1] ?? manager.employeeIds[0] ?? managerId;
  const employeeId = manager.employeeIds[0] ?? managerId;
  const ownerIds = opening.enterprises.map((enterprise) => enterprise.ownerId);
  const clerkId = firstAdult(opening, (id) => !ownerIds.includes(id));
  const guarantorId = ownerIds.find((id) => id !== managerId) ?? clerkId;
  const filteredResidentId = firstAdult(opening);
  const familyIds = opening.relationships
    .filter(
      (relation) =>
        relation.kind === 'family' &&
        (relation.fromId === filteredResidentId || relation.toId === filteredResidentId),
    )
    .map((relation) => (relation.fromId === filteredResidentId ? relation.toId : relation.fromId));

  // The noodle shop's own charter. Operation ids are the ones the owning contexts publish: the
  // charter context (`issue-grant` …), the employment directive (`issue-directive`) and the
  // partnership (`form-partnership`, `distribute-partnership-profit`). The kernel never grows a
  // role by a grant, so a role that does not bundle an operation can never be granted it.
  const subjectId = manager.id;
  const ownerOperations = [
    'issue-grant',
    'suspend-grant',
    'appoint-role',
    'register-holding',
    'amend-charter',
    'issue-directive',
    'form-partnership',
    'distribute-partnership-profit',
  ];
  const charter = {
    version: 'charter-kernel-v1' as const,
    subjectId,
    revision: 1,
    roles: [
      { roleId: 'owner', subjectId, operationIds: ownerOperations, delegable: true },
      { roleId: 'manager', subjectId, operationIds: ['issue-directive'], delegable: true },
      {
        roleId: 'clerk',
        subjectId,
        operationIds: ['record-sale', 'pay-wage'],
        delegable: false,
      },
    ],
    grants: [
      {
        grantId: 'grant-owner',
        roleId: 'owner',
        actorId: managerId,
        subjectId,
        operationIds: ownerOperations,
        source: 'charter-grant' as const,
        status: 'active' as const,
        grantedAt: 0,
        revision: 1,
      },
      {
        grantId: 'grant-manager',
        roleId: 'manager',
        actorId: managerId,
        subjectId,
        operationIds: ['issue-directive'],
        source: 'charter-grant' as const,
        status: 'active' as const,
        grantedAt: 0,
        revision: 1,
      },
    ],
    appointments: [
      { appointmentId: 'appointment-owner', roleId: 'owner', holderId: managerId, from: 0 },
      { appointmentId: 'appointment-manager', roleId: 'manager', holderId: managerId, from: 0 },
      { appointmentId: 'appointment-clerk', roleId: 'clerk', holderId: clerkId, from: 0 },
    ],
    holdings: [],
    amendment: {
      revision: 1,
      proposerRoles: ['owner'],
      consentBps: 5_000,
      maxDelegationDepth: 1,
    },
  };

  const directiveScope = {
    version: 'directive-scope-v1' as const,
    occupations: ['面馆厨师', '磨坊工', '纺织工', '成衣工', '五金工', '家电维修工'],
    shifts: [
      {
        weekdays: [1, 2, 3, 4, 5],
        startMinute: 8 * 60,
        endMinute: 12 * 60,
        locationIds: ['county-noodle-shop', 'county-mill'],
      },
      {
        weekdays: [1, 2, 3, 4, 5],
        startMinute: 13 * 60 + 30,
        endMinute: 17 * 60 + 30,
        locationIds: ['county-noodle-shop', 'county-mill'],
      },
      {
        weekdays: [6],
        startMinute: 9 * 60,
        endMinute: 13 * 60,
        locationIds: ['county-noodle-shop'],
      },
    ],
    maxOvertimeMs: 40 * 3_600_000,
    industryTags: [...COUNTY_V2_INDUSTRY_TAGS],
  };

  const lifeCourse = {
    version: 'life-course-v2' as const,
    stages: [
      { stage: 'infant' as const, minAgeDays: 0, maxAgeDays: 3 * 365 },
      { stage: 'child' as const, minAgeDays: 3 * 365, maxAgeDays: 12 * 365 },
      { stage: 'adolescent' as const, minAgeDays: 12 * 365, maxAgeDays: 18 * 365 },
      { stage: 'adult' as const, minAgeDays: 18 * 365, maxAgeDays: 60 * 365 },
      { stage: 'elder' as const, minAgeDays: 60 * 365 },
    ],
    birth: {
      version: 'birth-procedure-v1' as const,
      gestationDays: 280,
      requiresBothPartners: true as const,
      registersNewResident: true as const,
    },
    brainThreshold: { ageDays: 6 * 365, profile: 'light' as const },
    retirement: { retirementAgeDays: 60 * 365, pensionScheduleId: 'pension-county-v2' },
  };

  const skillTiers = {
    version: 'skill-tiers-v2' as const,
    tiers: [
      { tier: 'apprentice' as const, practiceHours: 400, requiresExam: false },
      { tier: 'general' as const, practiceHours: 1_200, requiresExam: false },
      { tier: 'skilled' as const, practiceHours: 3_200, requiresExam: true },
      { tier: 'professional' as const, practiceHours: 6_000, requiresExam: true },
      { tier: 'master' as const, practiceHours: 12_000, requiresExam: true },
    ],
    apprenticeships: [
      {
        version: 'apprenticeship-v1' as const,
        masterId: managerId,
        apprenticeId: employeeId,
        industryTag: 'catering',
        trainingHours: 800,
        masterPresentFactor: 0.6,
      },
      {
        version: 'apprenticeship-v1' as const,
        masterId: ownerIds[0] ?? clerkId,
        apprenticeId: partnerId,
        industryTag: 'agriculture',
        trainingHours: 1_200,
        masterPresentFactor: 0.5,
      },
    ],
  };

  const partnership = {
    version: 'partnership-v1' as const,
    form: 'general' as const,
    members: [
      { memberId: managerId, contribution: 30_000, profitShareBps: 6_000 },
      { memberId: partnerId, contribution: 20_000, profitShareBps: 4_000 },
    ],
    jointLiability: true,
  };

  const guarantee = {
    version: 'credit-guarantee-v1' as const,
    guaranteeId: 'ctv2-guarantee-noodle-supplier',
    contractId: 'ctv2-loan-noodle-supplier',
    guarantorId,
    debtorId: managerId,
    creditorId: 'county-bank',
    maxAmount: 20_000,
    agreedAt: 0,
  };

  const visitors = opening.visitors.map((visitor) => ({
    version: 'visitors-v1' as const,
    visitorId: visitor.visitorId,
    reason: visitor.reason,
    arrivesAt: visitor.arrivesAt,
    leavesAt: visitor.leavesAt,
    walletId: visitor.walletId,
    brainProfile: 'light' as const,
  }));

  const connections = [...COUNTY_V2_UTILITY.connections, ...opening.utilityConnections];
  const meters = [
    ...COUNTY_V2_UTILITY.meters,
    ...opening.utilityConnections
      .filter((connection) => connection.mode === 'metered' && connection.meterId !== undefined)
      .map((connection) => ({
        meterId: connection.meterId!,
        connectionId: connection.connectionId,
        lastReading: 0,
        lastReadAt: 0,
      })),
  ];
  const utilityNetwork = {
    ...COUNTY_V2_UTILITY,
    connections,
    meters,
  };

  return deepFreeze({
    attributeSpace: COUNTY_V2_ATTRIBUTE_SPACE,
    hedonicPricing: COUNTY_V2_HEDONIC_PRICING,
    combinationLaws: COUNTY_V2_COMBINATION_LAWS,
    charter,
    directiveScope,
    builtStock: COUNTY_V2_BUILT_STOCK,
    lifeCourse,
    skillTiers,
    partnership,
    guarantee,
    presenceService: COUNTY_V2_PRESENCE_SERVICES,
    visitors,
    utilityNetwork,
    environmentField: COUNTY_V2_ENVIRONMENT_FIELD,
    wasteStock: COUNTY_V2_WASTE,
    sectorTax: COUNTY_V2_SECTOR_TAX,
    interruptFilter: {
      version: 'interrupt-filter-v1' as const,
      residentId: filteredResidentId,
      exceptionIds: [...new Set(familyIds)],
      emergencyCategories: ['medical-emergency', 'court-summons', 'ward-in-danger'] as const,
      revision: 1,
    },
    lowCashReminder: {
      version: 'enterprise-lifecycle-reminder-v1' as const,
      mode: 'remind-only' as const,
      threshold: 5_000,
      visibleTo: 'owner-only' as const,
      consequences: 'none' as const,
    },
  });
}

export { COUNTY_V2_DAILY_WAGE_ANCHORS, COUNTY_V2_OCCUPATIONS };
