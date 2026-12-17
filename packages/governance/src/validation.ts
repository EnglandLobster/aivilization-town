import {
  assertPrincipalControlRequest,
  assertPrincipalOperationRequest,
} from '@aivilization/authority';
import { assertPublicBankTerms } from '@aivilization/credit';
import {
  assertCourtRemedy,
  assertCourtScale,
  assertCourtTerms,
  publicCourtsGrant,
  townCourtsPolicy,
  TOWN_COURTS_CHECKED_VERSION,
  type CourtScale,
} from './courts';
import {
  assertOfficeScale,
  publicOfficesGrant,
  type OfficeChecks,
  type OfficeScale,
} from './offices';
import { assertLiveElectorateRule } from './electorate';
import type { OfficeNotice } from './officeNotice';
import { assertTownRuleSetTerms } from './townRules';
import { publicServicesGrant, publicTransitGrant } from './housing';
import {
  assertPublicCommonsRuleTerms,
  assertPublicLandTenureTerms,
  assertPublicTownRuleTerms,
  assertPublicSectorTaxTerms,
  assertPublicStateOwnedTerms,
  PUBLIC_TOWN_RULE_PARAMETER_VERSION,
} from './publicParameters';
import {
  assertValidTaxPolicy,
  assertValidPublicBudgetPolicy,
  assertPublicEmploymentTerms,
  assertPublicEmploymentTermsForTown,
  assertPublicHousingTerms,
  assertPublicHousingTermsForTown,
  assertPublicReliefTerms,
  assertPublicTransitTerms,
  assertPublicServicesTerms,
  assertPublicServicesTermsForTown,
  assertLogisticsTerms,
  assertPublicServicesScale,
  assertPublicTransitScale,
  publicServicesPolicy,
  publicTransitPolicy,
  type PublicTermsCatalogs,
} from '@aivilization/society';
import {
  PUBLIC_GOVERNANCE_POLICY,
  PUBLIC_EMPLOYMENT_GRANT,
  PUBLIC_HOUSING_GRANT,
  PUBLIC_RESOURCE_CUSTODY_GRANT,
  PUBLIC_CONSTRUCTION_PRINCIPALS_GRANT,
  PUBLIC_PAYMENTS_GRANT,
  PUBLIC_OFFICES_GRANT,
  PUBLIC_RELIEF_GRANT,
  PUBLIC_TRANSIT_GRANT,
  PUBLIC_SERVICES_GRANT,
  PUBLIC_LOGISTICS_GRANT,
  PUBLIC_COURTS_GRANT,
  grantScale,
  type PublicAction,
  type PublicMoneyAccount,
  type PublicPaymentRecipient,
  type PublicJurisdictionGrant,
  type PublicProcedure,
} from './model';
export const publicId = (s: string) =>
  typeof s === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,159}$/.test(s) &&
  !['constructor', '__proto__', 'prototype'].includes(s);
export const publicTime = (n: number) => Number.isSafeInteger(n) && n >= 0;
export const publicText = (s: string, max = 4000) =>
  typeof s === 'string' && s.trim().length > 0 && s.length <= max;
const isArray = (value: unknown): boolean => Array.isArray(value);
function require(condition: boolean): asserts condition {
  if (!condition) throw Error('invalid-public-governance');
}
function ids(values: readonly string[]) {
  require(
    isArray(values) &&
      values.length > 0 &&
      values.every(publicId) &&
      new Set(values).size === values.length,
  );
}
function keys(o: object, required: readonly string[], optional: readonly string[] = []) {
  require(!!o && typeof o === 'object' && !isArray(o));
  require(
    required.every((k) => Object.hasOwn(o, k)) &&
      Object.keys(o).every((k) => [...required, ...optional].includes(k)),
  );
}
/** A v1 grant exactly, or the scaled grant its own (valid) scale gives, exactly. */
function scaledGrantValid<S>(
  grant: object,
  v1: object,
  scaled: (scale: S) => object,
  assertScale: (scale: S) => unknown,
): boolean {
  if (publicEqual(grant, v1)) return true;
  if (!('scale' in grant)) return false;
  const scale = grant.scale as S;
  try {
    assertScale(scale);
  } catch {
    return false;
  }
  return publicEqual(grant, scaled(scale));
}
/** The public-offices-v3/v4 grant its own (valid) scale, checks and notice give, exactly. */
function checkedOfficesGrantValid(grant: object): boolean {
  if (!('scale' in grant) || !('checks' in grant)) return false;
  try {
    return publicEqual(
      grant,
      'notice' in grant
        ? publicOfficesGrant(
            grant.scale as OfficeScale,
            grant.checks as OfficeChecks,
            grant.notice as OfficeNotice,
          )
        : publicOfficesGrant(grant.scale as OfficeScale, grant.checks as OfficeChecks),
    );
  } catch {
    return false;
  }
}
/** The court policy a grant's terms are bounded by. */
export function grantCourtsPolicy(grant: PublicJurisdictionGrant) {
  return townCourtsPolicy(
    grant.courts ? grantScale(grant.courts) : undefined,
    grant.courts?.version === TOWN_COURTS_CHECKED_VERSION ? TOWN_COURTS_CHECKED_VERSION : undefined,
  );
}
/** The transit policy a grant's terms are bounded by. */
export function grantTransitPolicy(grant: PublicJurisdictionGrant) {
  return publicTransitPolicy(grant.transit ? grantScale(grant.transit) : undefined);
}
/** The public services policy a grant's terms are bounded by. */
export function grantServicesPolicy(grant: PublicJurisdictionGrant) {
  return publicServicesPolicy(grant.services ? grantScale(grant.services) : undefined);
}
export function assertPublicGrant(grant: PublicJurisdictionGrant) {
  keys(
    grant,
    ['id', 'source', 'residents', 'actions'],
    [
      'employment',
      'housing',
      'resourceCustody',
      'construction',
      'payments',
      'offices',
      'relief',
      'transit',
      'services',
      'logistics',
      'courts',
    ],
  );
  if (grant.transit)
    require(
      scaledGrantValid(
        grant.transit,
        PUBLIC_TRANSIT_GRANT,
        publicTransitGrant,
        assertPublicTransitScale,
      ),
    );
  require(grant.actions.includes('set-transit') === !!grant.transit);
  if (grant.logistics) require(publicEqual(grant.logistics, PUBLIC_LOGISTICS_GRANT));
  require(grant.actions.includes('set-logistics') === !!grant.logistics);
  if (grant.courts)
    require(
      grant.courts.version === TOWN_COURTS_CHECKED_VERSION
        ? scaledGrantValid(
            grant.courts,
            PUBLIC_COURTS_GRANT,
            (scale: CourtScale) => publicCourtsGrant(scale, TOWN_COURTS_CHECKED_VERSION),
            assertCourtScale,
          )
        : scaledGrantValid(grant.courts, PUBLIC_COURTS_GRANT, publicCourtsGrant, assertCourtScale),
    );
  require(grant.actions.includes('set-courts') === !!grant.courts);
  require(grant.actions.includes('rule-case') === !!grant.courts);
  if (grant.relief) require(publicEqual(grant.relief, PUBLIC_RELIEF_GRANT));
  require(grant.actions.includes('set-relief') === !!grant.relief);
  if (grant.services)
    require(
      scaledGrantValid(
        grant.services,
        PUBLIC_SERVICES_GRANT,
        publicServicesGrant,
        assertPublicServicesScale,
      ),
    );
  require(grant.actions.includes('set-services') === !!grant.services);
  if (grant.offices)
    require(
      'checks' in grant.offices
        ? checkedOfficesGrantValid(grant.offices)
        : scaledGrantValid(
            grant.offices,
            PUBLIC_OFFICES_GRANT,
            publicOfficesGrant,
            assertOfficeScale,
          ),
    );
  require(grant.actions.includes('remove-officer') === !!grant.offices);
  require(grant.actions.includes('set-bank') === !!grant.offices);
  if (grant.actions.includes('set-immigration')) require(!!grant.offices);
  if (grant.payments) require(publicEqual(grant.payments, PUBLIC_PAYMENTS_GRANT));
  require(grant.actions.includes('pay') === !!grant.payments);
  if (grant.construction)
    require(
      !!grant.resourceCustody &&
        publicEqual(grant.construction, PUBLIC_CONSTRUCTION_PRINCIPALS_GRANT),
    );
  if (grant.resourceCustody)
    require(publicEqual(grant.resourceCustody, PUBLIC_RESOURCE_CUSTODY_GRANT));
  require(grant.actions.includes('control-resource') === !!grant.resourceCustody);
  require(grant.actions.includes('manage-resource') === !!grant.resourceCustody);
  if (grant.housing) require(publicEqual(grant.housing, PUBLIC_HOUSING_GRANT));
  require(grant.actions.includes('set-housing') === !!grant.housing);
  if (grant.employment) require(publicEqual(grant.employment, PUBLIC_EMPLOYMENT_GRANT));
  require(grant.actions.includes('set-employment') === !!grant.employment);
  require(publicId(grant.id));
  ids(grant.residents);
  keys(grant.source, ['kind', 'version', 'description']);
  require(
    grant.source.kind === 'explicit-scenario-grant' &&
      publicId(grant.source.version) &&
      publicText(grant.source.description),
  );
  require(
    isArray(grant.actions) &&
      grant.actions.length > 0 &&
      new Set(grant.actions).size === grant.actions.length &&
      grant.actions.every((a) =>
        [
          'set-employment',
          'set-housing',
          'control-resource',
          'manage-resource',
          'set-tax',
          'set-budget',
          'set-subsidy',
          'set-procedure',
          'invalidate-decision',
          'pay',
          'set-bank',
          'set-immigration',
          'set-relief',
          'set-transit',
          'set-services',
          'set-logistics',
          'remove-officer',
          'fund-service',
          'fund-goods',
          'set-courts',
          'rule-case',
          'set-sector-tax',
          'set-land-tenure',
          'set-commons-rules',
          'set-town-rule',
          'set-state-owned',
        ].includes(a),
      ),
  );
}
export function assertPublicProcedure(
  p: PublicProcedure,
  grant: PublicJurisdictionGrant,
  options: { readonly snapshot?: boolean } = {},
) {
  keys(
    p,
    [
      'electorate',
      'minimumTurnout',
      'minimumYes',
      'allowVoteChanges',
      'minimumVotingMs',
      'maximumVotingMs',
      'executionWindowMs',
      'executors',
    ],
    ['electorateRule'],
  );
  const rule = p.electorateRule;
  if (rule !== undefined) assertLiveElectorateRule(rule);
  if (options.snapshot && rule !== undefined) {
    // A live proposal's electorate is a snapshot of the residents present when it opened: it may
    // name residents outside the founding grant, but it is still a sorted, unique list of ids.
    require(
      isArray(p.electorate) &&
        p.electorate.length > 0 &&
        p.electorate.every(publicId) &&
        new Set(p.electorate).size === p.electorate.length &&
        p.electorate.every((id, i) => i === 0 || p.electorate[i - 1]! < id),
    );
  } else {
    ids(p.electorate);
    require(p.electorate.every((a) => grant.residents.includes(a)));
  }
  require(
    [p.minimumTurnout, p.minimumYes].every(
      (n) =>
        Number.isSafeInteger(n) &&
        n >= 1 &&
        (options.snapshot && rule !== undefined ? true : n <= p.electorate.length),
    ),
  );
  require(typeof p.allowVoteChanges === 'boolean');
  require(
    [p.minimumVotingMs, p.maximumVotingMs, p.executionWindowMs].every(
      (n) => publicTime(n) && n >= 1,
    ),
  );
  require(
    p.minimumVotingMs <= p.maximumVotingMs &&
      p.maximumVotingMs <= PUBLIC_GOVERNANCE_POLICY.maxVotingMs &&
      p.executionWindowMs <= PUBLIC_GOVERNANCE_POLICY.maxExecutionMs,
  );
  if (p.executors !== 'electorate') {
    ids(p.executors);
    require(p.executors.every((a) => p.electorate.includes(a)));
  }
}
function assertPublicMoneyAccount(a: PublicMoneyAccount) {
  require(!!a && typeof a === 'object');
  if (a.kind === 'budget') {
    keys(a, ['kind', 'service']);
    require(publicId(a.service));
    return;
  }
  keys(a, ['kind']);
  require(a.kind === 'treasury');
}
function assertPublicPaymentRecipient(r: PublicPaymentRecipient) {
  require(!!r && typeof r === 'object');
  if (r.kind === 'resident' || r.kind === 'enterprise' || r.kind === 'common-account') {
    keys(r, ['kind', 'id']);
    require(publicId(r.id));
    return;
  }
  assertPublicMoneyAccount(r);
}
/** Grant and shape of an action; catalog membership is `assertPublicActionForTown`'s, at decision time. */
export function assertPublicAction(a: PublicAction, grant: PublicJurisdictionGrant) {
  require(grant.actions.includes(a.kind));
  if (a.kind === 'pay') {
    keys(a, ['kind', 'source', 'recipient', 'amount', 'purpose']);
    require(!!grant.payments);
    assertPublicMoneyAccount(a.source);
    assertPublicPaymentRecipient(a.recipient);
    require(!publicEqual(a.source, a.recipient));
    require(typeof a.amount === 'number' && Number.isFinite(a.amount) && a.amount > 0);
    require(publicText(a.purpose, 500));
    return;
  }
  if (a.kind === 'remove-officer') {
    keys(a, ['kind', 'officeId', 'holderId', 'reason']);
    require(
      !!grant.offices && publicId(a.officeId) && publicId(a.holderId) && publicText(a.reason),
    );
    return;
  }
  require(publicTime(a.expectedRevision));
  if (a.kind === 'set-courts') {
    keys(a, ['kind', 'expectedRevision', 'terms']);
    require(!!grant.courts && a.expectedRevision >= 1);
    try {
      assertCourtTerms(a.terms, grantCourtsPolicy(grant));
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'rule-case') {
    keys(a, ['kind', 'caseId', 'expectedRevision', 'remedy']);
    require(!!grant.courts && publicId(a.caseId) && a.expectedRevision >= 1);
    try {
      assertCourtRemedy(a.remedy);
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-bank' || a.kind === 'set-immigration') {
    keys(a, ['kind', 'expectedRevision', 'terms']);
    require(!!grant.offices && a.expectedRevision >= 1);
    if (a.kind === 'set-bank') {
      try {
        assertPublicBankTerms(a.terms);
      } catch {
        require(false);
      }
      return;
    }
    // The founding cap is a world fact, checked when the action takes effect.
    keys(a.terms, ['maxArrivalsPerInterval', 'maxPopulation']);
    require(
      Number.isSafeInteger(a.terms.maxArrivalsPerInterval) &&
        a.terms.maxArrivalsPerInterval >= 0 &&
        Number.isSafeInteger(a.terms.maxPopulation) &&
        a.terms.maxPopulation >= 1,
    );
    return;
  }
  if (a.kind === 'control-resource' || a.kind === 'manage-resource') {
    keys(a, ['kind', 'expectedRevision', 'request']);
    require(!!grant.resourceCustody && a.expectedRevision >= 1);
    if (a.kind === 'control-resource') assertPrincipalControlRequest(a.request);
    else assertPrincipalOperationRequest(a.request);
    require(
      a.expectedRevision === a.request.resourceRevision &&
        (!!grant.resourceCustody?.resourceKinds.some((k) => k === a.request.resourceKind) ||
          (a.kind === 'manage-resource' &&
            !!grant.construction?.resourceKinds.some((k) => k === a.request.resourceKind))),
    );
    return;
  }
  if (a.kind === 'invalidate-decision') {
    keys(a, ['kind', 'expectedRevision', 'proposalId', 'reason']);
    require(publicId(a.proposalId) && publicText(a.reason));
    return;
  }
  keys(a, ['kind', 'expectedRevision', 'terms']);
  if (a.kind === 'set-housing') {
    require(!!grant.housing && a.expectedRevision >= 1);
    assertPublicHousingTerms(a.terms);
    return;
  }
  if (a.kind === 'set-relief') {
    require(!!grant.relief && a.expectedRevision >= 1);
    keys(a.terms, ['axis', 'below', 'amount']);
    try {
      assertPublicReliefTerms(a.terms);
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-transit') {
    require(!!grant.transit && a.expectedRevision >= 1);
    keys(a.terms, ['fare', 'headwayMinutes', 'seats', 'speedFactor', 'costPerDeparture']);
    try {
      assertPublicTransitTerms(a.terms, grantTransitPolicy(grant));
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-services') {
    require(!!grant.services && a.expectedRevision >= 1);
    try {
      assertPublicServicesTerms(a.terms, grantServicesPolicy(grant));
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-logistics') {
    require(!!grant.logistics && a.expectedRevision >= 1);
    try {
      assertLogisticsTerms(a.terms);
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-employment') {
    require(!!grant.employment && a.expectedRevision >= 1);
    assertPublicEmploymentTerms(a.terms);
    return;
  }
  if (a.kind === 'set-procedure') {
    assertPublicProcedure(a.terms, grant);
    return;
  }
  if (a.kind === 'set-tax') {
    keys(a.terms, ['neutralRate', 'incomeTaxBrackets', 'tradeTaxRate'], ['dividendTaxRate']);
    require(
      isArray(a.terms.incomeTaxBrackets) &&
        a.terms.incomeTaxBrackets.length > 0 &&
        a.terms.incomeTaxBrackets.length <= 32,
    );
    for (const b of a.terms.incomeTaxBrackets) keys(b, ['upToAmount', 'rate']);
    assertValidTaxPolicy({
      ...a.terms,
      policyVersion: 'public-tax-v1',
      source: 'public-procedure',
    });
    return;
  }
  if (a.kind === 'set-budget') {
    require(a.terms.cadenceMs >= PUBLIC_GOVERNANCE_POLICY.minimumBudgetCadenceMs);
    keys(a.terms, ['cadenceMs', 'minimumTreasuryReserve', 'allocations']);
    require(
      isArray(a.terms.allocations) &&
        a.terms.allocations.length <= 32 &&
        publicTime(a.terms.cadenceMs),
    );
    for (const b of a.terms.allocations) {
      keys(b, ['service', 'amountPerCadence']);
      require(publicId(b.service));
    }
    assertValidPublicBudgetPolicy({ ...a.terms, policyVersion: 'public-budget-v1' });
    return;
  }
  if (a.kind === 'set-sector-tax') {
    keys(a, ['kind', 'expectedRevision', 'terms']);
    require(a.expectedRevision >= 1);
    try {
      assertPublicSectorTaxTerms(a.terms);
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-land-tenure') {
    keys(a, ['kind', 'expectedRevision', 'terms']);
    require(a.expectedRevision >= 1);
    try {
      assertPublicLandTenureTerms(a.terms);
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-commons-rules') {
    keys(a, ['kind', 'expectedRevision', 'terms']);
    require(a.expectedRevision >= 1);
    try {
      assertPublicCommonsRuleTerms(a.terms);
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-state-owned') {
    keys(a, ['kind', 'expectedRevision', 'terms']);
    require(a.expectedRevision >= 1);
    try {
      assertPublicStateOwnedTerms(a.terms);
    } catch {
      require(false);
    }
    return;
  }
  if (a.kind === 'set-town-rule') {
    keys(a, ['kind', 'expectedRevision', 'terms']);
    require(a.expectedRevision >= 1);
    try {
      const version = (a.terms as { readonly version?: unknown } | undefined)?.version;
      // Explicit replay compatibility: towns archived before the unified registry carry the
      // single-rule `public-town-rule-v1` action terms; new actions always carry the full set.
      if (version === PUBLIC_TOWN_RULE_PARAMETER_VERSION)
        assertPublicTownRuleTerms(a.terms as never);
      else assertTownRuleSetTerms(a.terms);
    } catch {
      require(false);
    }
    return;
  }
  require(a.kind === 'set-subsidy');
  keys(a.terms, ['minimumBalance', 'maxSubsidy']);
  require([a.terms.minimumBalance, a.terms.maxSubsidy].every((n) => Number.isFinite(n) && n >= 0));
}
/** Whether an action's terms refer to the town's occupations or goods, so need its catalogs. */
export function publicActionNeedsCatalogs(a: PublicAction): boolean {
  return a.kind === 'set-housing' || a.kind === 'set-employment' || a.kind === 'set-services';
}
/**
 * Decision time, after `assertPublicAction`: terms that name occupations or goods name this
 * town's. Recorded actions are not checked against catalogs again (appliers use
 * `assertPublicAction` alone), so a past decision replays whatever the catalogs say today.
 */
export function assertPublicActionForTown(
  a: PublicAction,
  catalogs: PublicTermsCatalogs,
  grant: PublicJurisdictionGrant,
): void {
  if (a.kind === 'set-housing') assertPublicHousingTermsForTown(a.terms, catalogs.goods);
  else if (a.kind === 'set-employment') assertPublicEmploymentTermsForTown(a.terms, catalogs);
  else if (a.kind === 'set-services')
    assertPublicServicesTermsForTown(a.terms, catalogs.occupations, grantServicesPolicy(grant));
}
export function publicEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => publicEqual(v, b[i]))
    );
  const x = Object.entries(a).sort(([a], [b]) => a.localeCompare(b, 'en'));
  const y = Object.entries(b).sort(([a], [b]) => a.localeCompare(b, 'en'));
  return (
    x.length === y.length && x.every(([k, v], i) => k === y[i]![0] && publicEqual(v, y[i]![1]))
  );
}
