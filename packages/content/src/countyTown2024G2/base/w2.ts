/**
 * The `w2` part of `county-town-2024-v2`: every W2a clause the track's data must carry, assembled
 * from the opening so the charter, partnership and interrupt filter
 * name real residents and real firms rather than placeholders.
 */
import type { W2Terms } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import {
  COUNTY_ATTRIBUTE_SPACE,
  COUNTY_COMBINATION_LAWS,
  COUNTY_HEDONIC_PRICING,
} from './attributes';
import {
  COUNTY_BUILT_STOCK,
  COUNTY_ENVIRONMENT_FIELD,
  COUNTY_UTILITY,
  COUNTY_WASTE,
} from './premises';
import { COUNTY_DAILY_WAGE_ANCHORS, COUNTY_OCCUPATIONS, COUNTY_SECTOR_TAX } from './society';
import type { CountyOpening } from './types';

function firstAdult(opening: CountyOpening, predicate?: (id: string) => boolean): string {
  const resident = opening.residents.find(
    (entry) =>
      entry.ageDays >= 18 * 365 &&
      entry.ageDays < 60 * 365 &&
      (predicate === undefined || predicate(entry.id)),
  );
  if (resident === undefined) throw new Error('county-v2-opening-has-no-adult');
  return resident.id;
}

export function countyV2W2Terms(opening: CountyOpening): W2Terms {
  const manager = opening.enterprises.find((enterprise) => enterprise.id === 'noodle-shop');
  if (manager === undefined) throw new Error('county-v2-opening-lacks-noodle-shop');
  const managerId = manager.ownerId;
  const partnerId = manager.partnerIds[1] ?? manager.employeeIds[0] ?? managerId;
  const ownerIds = opening.enterprises.map((enterprise) => enterprise.ownerId);
  const clerkId = firstAdult(opening, (id) => !ownerIds.includes(id));
  const filteredResidentId = firstAdult(opening);
  const familyIds = [
    ...new Set(
      opening.relationships
        .filter(
          (relation) =>
            (relation.kind === 'family' || relation.kind === 'parent') &&
            (relation.fromId === filteredResidentId || relation.toId === filteredResidentId),
        )
        .map((relation) =>
          relation.fromId === filteredResidentId ? relation.toId : relation.fromId,
        ),
    ),
  ];

  // The noodle shop's own charter. Operation ids are the ones the owning contexts publish: the
  // charter context (`issue-grant` …), a manager's shifts (`propose-shift`, proposed to an employee as an agreement) and the
  // partnership (`form-partnership`, `distribute-partnership-profit`). The kernel never grows a
  // role by a grant, so a role that does not bundle an operation can never be granted it.
  const subjectId = manager.id;
  const ownerOperations = [
    'issue-grant',
    'suspend-grant',
    'appoint-role',
    'register-holding',
    'amend-charter',
    'propose-shift',
    'form-partnership',
    'distribute-partnership-profit',
  ];
  const charter = {
    version: 'charter-kernel-v1' as const,
    subjectId,
    revision: 1,
    roles: [
      { roleId: 'owner', subjectId, operationIds: ownerOperations, delegable: true },
      { roleId: 'manager', subjectId, operationIds: ['propose-shift'], delegable: true },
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
        operationIds: ['propose-shift'],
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

  const partnership = {
    version: 'partnership-v1' as const,
    form: 'general' as const,
    members: [
      { memberId: managerId, contribution: 3_000_000, profitShareBps: 6_000 },
      { memberId: partnerId, contribution: 2_000_000, profitShareBps: 4_000 },
    ],
    jointLiability: true,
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

  const connections = [...COUNTY_UTILITY.connections, ...opening.utilityConnections];
  const meters = [
    ...COUNTY_UTILITY.meters,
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
    ...COUNTY_UTILITY,
    connections,
    meters,
  };

  return deepFreeze({
    attributeSpace: COUNTY_ATTRIBUTE_SPACE,
    hedonicPricing: COUNTY_HEDONIC_PRICING,
    combinationLaws: COUNTY_COMBINATION_LAWS,
    charter,
    builtStock: COUNTY_BUILT_STOCK,
    lifeCourse,
    partnership,
    visitors,
    utilityNetwork,
    environmentField: COUNTY_ENVIRONMENT_FIELD,
    wasteStock: COUNTY_WASTE,
    sectorTax: COUNTY_SECTOR_TAX,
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
      threshold: 500_000,
      visibleTo: 'owner-only' as const,
      consequences: 'none' as const,
    },
  });
}

export { COUNTY_DAILY_WAGE_ANCHORS, COUNTY_OCCUPATIONS };
