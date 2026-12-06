import { assertPublicBankTerms } from '@aivilization/credit';
import {
  assertCourtTerms,
  assertPublicOffices,
  officeChecksOf,
  officeNoticeOf,
  publicCourtsGrant,
  publicOfficesGrant,
  publicOfficesPolicy,
  publicServicesGrant,
  publicTransitGrant,
  TOWN_COURTS_CHECKED_VERSION,
  townCourtsPolicy,
} from '@aivilization/governance';
import {
  PUBLIC_TRANSIT_DEMAND_VERSION,
  publicServicesPolicy,
  publicTransitPolicy,
} from '@aivilization/society';
import { materialsPolicyOf } from './materialPolicy';
import { assertResourcePrincipalPolicy } from '@aivilization/authority';
import {
  PUBLIC_GOVERNANCE_POLICY,
  assertPublicGrant,
  assertPublicProcedure,
  publicEqual,
} from '@aivilization/governance';
import { MATERIAL_EXTRACTION_POLICY } from '@aivilization/materials';
import { TOWN_LOGISTICS_POLICY } from '@aivilization/society';
import {
  assertHousingChoiceState,
  assertHousingOccupancyState,
  assertPhysicalHousingRestPolicy,
  assertOpenLaborPolicy,
  assertPublicEmploymentState,
  assertPublicEmploymentTermsForTown,
  assertPublicHousingState,
  assertPublicHousingTermsForTown,
  assertResidentImmigrationPolicy,
  assertResidentVitalityPolicy,
  assertResidentRestPolicy,
  assertValidTownGovernancePolicy,
  assertPublicReliefTerms,
  assertPublicTransitTerms,
  assertPublicServicesTermsForTown,
  assertLogisticsTerms,
} from '@aivilization/society';
import {
  assertEducationAuthorityState,
  assertResidentExtractionCompatibility,
  assertResidentLaborConfiguration,
  assertResidentRestTimeCompatibility,
  assertResidentStudyConfiguration,
  requireGoodsCatalog,
  requireOccupationCatalog,
  requirePublicTermsCatalogs,
  type WorldCommandPolicies,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyManifest } from './types';
import { assertOutsideTraderPolicy } from '@aivilization/economy';
import type { TownDefinition } from '@aivilization/world';
import {
  requireInstitutionTerms,
  requireOpenLaborTerms,
  requireOutsideTraderTerms,
} from '../townDefinitionTerms';
import { requireFeatureTerms } from '../experimentalFeatures';
import { openTownFeatures } from './openTownFeatures';
import { townOfficeChecks, townOutsideDirectionalFee } from './manifest';
import { assertTownSafeguardsState } from '@aivilization/world';
import { TOWN_SAFEGUARD_TERMS } from './townSafeguardTerms';
import { TOWN_PHASE_B_TERMS } from './townPhaseBTerms';
import { ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY } from '@aivilization/enterprise';

/**
 * Checks a town's world before any resident acts: every enabled mechanism carries a policy this
 * code supports, public authority grants match the mechanisms they govern, and the town's
 * definition holds the terms of everything the world runs. Fails closed.
 *
 * Two kinds of check, by THE RULE of the town definition. What a town calibrates (founding terms,
 * rates, rosters) comes from its definition, and is checked against it below: a world running an
 * institution, regime or feature its definition has no terms for could not have been founded from
 * that definition. What says how a mechanism works (a policy version with its structural bounds
 * and caps: material extraction, the parcel network, the public procedure) is code, and the world's
 * recorded copy must equal the version this code runs (`publicEqual` with the domain's constant).
 * Definition-scaled bounds (scale track S3: the court, offices, transit, public services and
 * material caps) are recorded as the policy and grant the definition's scale gives, the v1 ones
 * without it, and are checked equal to them here: a scaled bound is never a way past this check.
 */
export function assertTownConsistency(
  world: WorldProjection,
  manifest: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  definition: TownDefinition,
): void {
  if (world.publicGovernance?.authority.offices) requireInstitutionTerms(definition, 'offices');
  if (world.publicCourts) requireInstitutionTerms(definition, 'courts');
  if (world.publicTransit) requireInstitutionTerms(definition, 'transit');
  if (world.residentLogistics) requireInstitutionTerms(definition, 'logistics');
  if (world.publicServices) requireInstitutionTerms(definition, 'publicServices');
  if (world.publicEmployment) requireInstitutionTerms(definition, 'publicEmployment');
  if (world.openLabor) requireOpenLaborTerms(definition);
  if (world.outsideTrader) requireOutsideTraderTerms(definition);
  // Phase B: posts, the directional fee, counters, published acts and the live electorate each
  // appear only with the mechanism they belong to.
  if (world.publicServices?.provision) {
    if (world.publicLabor?.configuration.policy.version !== 'resident-public-labor-v4')
      throw Error('inconsistent-public-service-provision-state');
    const posts = world.publicLabor.configuration.posts;
    if (posts === undefined) throw Error('inconsistent-public-service-provision-state');
    const provisionPosts = world.publicServices.provision.policy.posts;
    if (posts.length !== provisionPosts.length)
      throw Error('inconsistent-public-service-provision-state');
    for (const post of provisionPosts) {
      const labor = posts.find((p) => p.service === post.service);
      if (
        labor === undefined ||
        labor.occupations.length !== post.occupations.length ||
        labor.occupations.some((o, i) => o !== post.occupations[i])
      )
        throw Error('inconsistent-public-service-provision-state');
    }
  } else if (world.publicLabor?.configuration.policy.version === 'resident-public-labor-v4') {
    throw Error('inconsistent-public-service-provision-state');
  }
  if (world.outsideTrader?.fee) {
    if (world.outsideTrader.policy.version !== 'outside-market-trader-v2')
      throw Error('outside-directional-fee-requires-outside-trader-v2');
    if (world.outsideTrader.fee.liquidity !== 'price-preserving')
      throw Error('unsupported-outside-directional-fee');
    const expected = townOutsideDirectionalFee(definition);
    const { maxLiquidityAdjustmentRatioPerCadence: _ratio, ...withoutRatio } = expected;
    void _ratio;
    // An old manifest recorded the fee before the ratio was added; reopen it in that shape.
    const recorded =
      world.outsideTrader.fee.maxLiquidityAdjustmentRatioPerCadence === undefined
        ? withoutRatio
        : expected;
    if (!publicEqual(world.outsideTrader.fee, recorded))
      throw Error('inconsistent-outside-directional-fee');
  }
  if (world.residentCommerce?.counter && !world.residentCommerce.market)
    throw Error('counter-requires-market-street');
  if (
    world.publicGovernance?.authority.offices &&
    officeNoticeOf(world.publicGovernance.authority.offices.policy) !== undefined &&
    officeChecksOf(world.publicGovernance.authority.offices.policy) === undefined
  )
    throw Error('office-notice-requires-checks');
  for (const key of openTownFeatures({
    publicGovernance: !!world.publicGovernance,
    residentCommerce: !!world.residentCommerce,
  }))
    requireFeatureTerms(definition, key);
  if (world.materials?.extraction) {
    assertResidentExtractionCompatibility(world, policies);
    if (!publicEqual(world.materials.extraction.policy, MATERIAL_EXTRACTION_POLICY))
      throw Error('unsupported-material-extraction-policy');
  }
  const grant = world.publicGovernance?.authority.grant;
  if (!!world.publicEmployment !== !!grant?.employment)
    throw Error('inconsistent-public-employment-state');
  // Recorded public terms name this town's occupations and goods (replay itself never asks).
  if (world.publicEmployment) {
    assertPublicEmploymentState(world.publicEmployment);
    const catalogs = requirePublicTermsCatalogs(policies);
    for (const r of world.publicEmployment.revisions)
      assertPublicEmploymentTermsForTown(r.terms, catalogs);
  }
  if (!!world.publicHousing !== !!grant?.housing) throw Error('inconsistent-public-housing-state');
  if (world.publicHousing) {
    if (!world.housingChoice) throw Error('public-housing-requires-housing-choice');
    assertPublicHousingState(world.publicHousing);
    const goods = requireGoodsCatalog(policies);
    for (const r of world.publicHousing.revisions) assertPublicHousingTermsForTown(r.terms, goods);
  }
  if (!!world.materials?.resourcePrincipals !== !!grant?.resourceCustody)
    throw Error('inconsistent-resource-principals-state');
  if (!!world.publicBank !== !!grant?.offices) throw Error('inconsistent-public-offices-state');
  if (!!world.publicCourts !== !!grant?.courts) throw Error('inconsistent-public-courts-state');
  // Scaled institutions (scale track S3): the recorded policy and grant are the ones the town's
  // definition gives (v1 without its scale entry), and the terms in force are within them.
  const scale = definition.scale ?? {};
  if (world.publicCourts) {
    // town-courts-v3 is the same court with its rulings bounded by the record; asked for by version.
    const version =
      world.publicCourts.policy.version === TOWN_COURTS_CHECKED_VERSION
        ? TOWN_COURTS_CHECKED_VERSION
        : undefined;
    const policy = townCourtsPolicy(scale.courts, version);
    if (!publicEqual(world.publicCourts.policy, policy))
      throw Error('unsupported-town-courts-policy');
    if (!publicEqual(grant?.courts, publicCourtsGrant(scale.courts, version)))
      throw Error('inconsistent-public-courts-grant');
    assertCourtTerms(world.publicCourts.terms.terms, policy);
  }
  if (!!world.publicRelief !== !!grant?.relief) throw Error('inconsistent-public-relief-state');
  if (world.publicRelief) assertPublicReliefTerms(world.publicRelief.current.terms);
  if (!!world.publicTransit !== !!grant?.transit) throw Error('inconsistent-public-transit-state');
  if (world.publicTransit) {
    const policy = publicTransitPolicy(
      scale.transit,
      world.publicTransit.policy.version === PUBLIC_TRANSIT_DEMAND_VERSION
        ? PUBLIC_TRANSIT_DEMAND_VERSION
        : undefined,
      world.publicTransit.policy.rideCancellation,
    );
    if (!publicEqual(world.publicTransit.policy, policy))
      throw Error('unsupported-public-transit-policy');
    if (!publicEqual(grant?.transit, publicTransitGrant(scale.transit)))
      throw Error('inconsistent-public-transit-grant');
    assertPublicTransitTerms(world.publicTransit.current.terms, policy);
    const held = Object.values(world.publicTransit.rides).reduce((a, r) => a + r.fare, 0);
    if (Math.abs(held - world.publicTransit.escrow) > 1e-9)
      throw Error('inconsistent-public-transit-escrow');
  }
  if (!!world.publicServices !== !!grant?.services)
    throw Error('inconsistent-public-services-state');
  if (world.publicServices) {
    const policy = publicServicesPolicy(scale.publicServices);
    if (!publicEqual(world.publicServices.policy, policy))
      throw Error('unsupported-public-services-policy');
    if (!publicEqual(grant?.services, publicServicesGrant(scale.publicServices)))
      throw Error('inconsistent-public-services-grant');
    assertPublicServicesTermsForTown(
      world.publicServices.current.terms,
      requireOccupationCatalog(policies),
      policy,
    );
    if (world.publicServices.provision) {
      const expected =
        definition.institutions.publicServiceProvision ?? TOWN_PHASE_B_TERMS.publicServiceProvision;
      if (
        !publicEqual(world.publicServices.provision.policy, {
          ...expected,
          version: 'public-service-provision-v1',
        })
      )
        throw Error('inconsistent-public-service-provision-policy');
    }
  }
  if (!!world.residentLogistics !== !!grant?.logistics)
    throw Error('inconsistent-town-logistics-state');
  if (world.residentLogistics) {
    if (!publicEqual(world.residentLogistics.policy, TOWN_LOGISTICS_POLICY))
      throw Error('unsupported-town-logistics-policy');
    assertLogisticsTerms(world.residentLogistics.current.terms);
  }
  if (world.publicBank) assertPublicBankTerms(world.publicBank.terms);
  const offices = world.publicGovernance?.authority.offices;
  if (offices) {
    // public-offices-v3 records the checks its offices are held to: the definition's, else baseline.
    const checks =
      officeChecksOf(offices.policy) === undefined ? undefined : townOfficeChecks(definition);
    const notice =
      officeNoticeOf(offices.policy) === undefined
        ? undefined
        : (definition.scale?.officeNotice ?? TOWN_PHASE_B_TERMS.officeNotice);
    const policy = publicOfficesPolicy(scale.offices, checks, notice);
    if (!publicEqual(offices.policy, policy)) throw Error('unsupported-public-offices-policy');
    if (!publicEqual(grant?.offices, publicOfficesGrant(scale.offices, checks, notice)))
      throw Error('inconsistent-public-offices-grant');
    assertPublicOffices(offices.offices, policy);
  }
  if (world.materials) {
    const caps = materialsPolicyOf(definition);
    if (
      world.materials.policy.maxStocks !== caps.maxStocks ||
      world.materials.policy.maxJobs !== caps.maxJobs
    )
      throw Error('inconsistent-materials-caps');
  }
  if (!!world.premises?.resourcePrincipals !== !!grant?.construction)
    throw Error('inconsistent-premises-principals-state');
  if (world.premises?.resourcePrincipals && !world.materials?.resourcePrincipals)
    throw Error('premises-principals-require-material-principals');
  if (world.materials?.resourcePrincipals)
    assertResourcePrincipalPolicy(world.materials.resourcePrincipals);
  if (world.physicalHousingRest) assertPhysicalHousingRestPolicy(world.physicalHousingRest);
  if (world.openLabor) assertOpenLaborPolicy(world.openLabor);
  if (world.housingOccupancy) assertHousingOccupancyState(world.housingOccupancy);
  if (world.housingChoice) assertHousingChoiceState(world.housingChoice);
  const publicGov = world.publicGovernance;
  if (publicGov) {
    if (!publicEqual(publicGov.authority.policy, PUBLIC_GOVERNANCE_POLICY))
      throw Error('unsupported-public-governance-policy');
    assertPublicGrant(publicGov.authority.grant);
    assertPublicProcedure(publicGov.authority.procedure, publicGov.authority.grant);
    assertValidTownGovernancePolicy(publicGov.institutionPolicy);
  }
  if (world.residentImmigration) assertResidentImmigrationPolicy(world.residentImmigration.policy);
  if (world.outsideTrader) assertOutsideTraderPolicy(world.outsideTrader.policy);
  if (world.townSafeguards) assertTownSafeguards(world, definition);
  if (world.residentVitality) {
    assertResidentVitalityPolicy(world.residentVitality.policy);
    if (!world.residentExits || !world.residentRest)
      throw Error('inconsistent-resident-vitality-state');
  }
  assertEducationAuthorityState(world);
  if (world.residentRest) {
    assertResidentRestPolicy(world.residentRest.policy);
    assertResidentRestTimeCompatibility(policies);
  }
  if (world.residentStudy)
    assertResidentStudyConfiguration(world, world.residentStudy.configuration);
  if (world.residentLabor)
    assertResidentLaborConfiguration(world, world.residentLabor.configuration);
}

/**
 * The safeguards a town enabled are the versions this code runs, calibrated by its definition (the
 * baseline where the definition gives no terms), and each one's prerequisite world is there.
 */
function assertTownSafeguards(world: WorldProjection, definition: TownDefinition): void {
  const s = world.townSafeguards;
  if (!s) return;
  assertTownSafeguardsState(world);
  const p = s.policy;
  const economy = definition.economy;
  if (p.twap && !publicEqual(p.twap, economy.twap ?? TOWN_SAFEGUARD_TERMS.twap))
    throw Error('unsupported-town-safeguards-twap');
  if (
    p.priceIndex &&
    !publicEqual(p.priceIndex, economy.priceIndexWinsor ?? TOWN_SAFEGUARD_TERMS.priceIndexWinsor)
  )
    throw Error('unsupported-town-safeguards-price-index');
  if (
    p.enterpriseClosureTax &&
    !publicEqual(p.enterpriseClosureTax, ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY)
  )
    throw Error('unsupported-town-safeguards-closure-tax');
  if (p.externalTrade) {
    if (p.externalTrade.referenceAnchor === 'outside-reference' && !world.outsideTrader)
      throw Error('town-safeguards-outside-anchor-requires-outside-trader');
  }
}
