import {
  PUBLIC_GOVERNANCE_POLICY,
  createPublicGovernanceState,
  enablePublicOfficesAuthority,
  enablePublicPaymentsAuthority,
  enablePublicReliefAuthority,
  enablePublicTransitAuthority,
  enablePublicServicesAuthority,
  enablePublicLogisticsAuthority,
  enablePublicCourtsAuthority,
  foundingPublicOffices,
  officeLeversOf,
  TOWN_COURTS_CHECKED_VERSION,
  type LiveElectorateRule,
  type OfficeChecks,
  type OfficeNotice,
  type PublicOffice,
} from '@aivilization/governance';
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import type { TownDefinition, WorldProjection } from '@aivilization/world';
import { createAivilizationTownGovernancePolicy } from '../experimentalFeatures';
import { requireInstitutionTerms } from '../townDefinitionTerms';

/**
 * The offices a town with these switches founds from `roster` (its definition's; v0's by default,
 * which the v0 table pins read): the roster's offices with the levers the town has, without an
 * office left with none. Offices always come with public payments.
 */
export function presetPublicOffices(
  options: {
    immigration: boolean;
    /** resident-driven-provision-v1: the mayor also sets public relief. */
    relief?: boolean;
    /** town-transit-v1: the mayor also sets the transit network's terms. */
    transit?: boolean;
    /** public-services-v1: the mayor also sets public wages and the hospital's terms. */
    services?: boolean;
    /** town-logistics-v1: the mayor also sets the parcel network's terms. */
    logistics?: boolean;
    /** town-courts-v1: an elected judge rules on cases; the mayor sets the court's terms. */
    courts?: boolean;
    /** Generic town-rule entries: the mayor sets named rule values. */
    townRules?: boolean;
  },
  roster: readonly PublicOffice[] = requireInstitutionTerms(
    COUNTY_TOWN_2024_G2_DEFINITION,
    'offices',
  ),
): PublicOffice[] {
  return foundingPublicOffices(roster, {
    payments: true,
    immigration: options.immigration,
    relief: options.relief === true,
    transit: options.transit === true,
    services: options.services === true,
    logistics: options.logistics === true,
    courts: options.courts === true,
    townRules: options.townRules === true,
  });
}

/** Explicit initial institution. Residents may change this procedure through its own approved amendment. */
export function seedPublicGovernance(
  world: WorldProjection,
  options: {
    payments?: boolean;
    offices?: boolean;
    immigration?: boolean;
    relief?: boolean;
    transit?: boolean;
    services?: boolean;
    logistics?: boolean;
    courts?: boolean;
    /** public-offices-v3: the checks the offices are held to; absent: v1/v2. */
    officeChecks?: OfficeChecks;
    /** public-offices-v4: notices before a setting act or large payment takes effect. */
    officeNotice?: OfficeNotice;
    /** public-electorate-live-v1: proposals count the residents still in town, by share. */
    liveElectorate?: LiveElectorateRule;
    /** town-courts-v3: rulings bounded by the record; absent: v1/v2. */
    courtChecks?: boolean;
    /** agreements-v1 (gen2): the judge's seat rules the town's cases. */
    cases?: boolean;
    /** sector-tax-v1/v2 (gen2): the electorate and mayor may amend the sector-tax schedule. */
    sectorTax?: boolean;
    /** state-owned-v1 (gen2): the electorate and mayor govern state-owned utility enterprises. */
    stateOwned?: boolean;
    /** town-rules-v1: generic town rule entries can be set by mayor act or referendum. */
    townRules?: boolean;
  } = {},
  /** The town's definition: its office roster and its town-governance terms. */
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
) {
  const residents = Object.keys(world.agents).sort();
  const authority = createPublicGovernanceState(
    {
      id: 'town',
      source: {
        kind: 'explicit-scenario-grant',
        version: 'open-town-public-grant-v1',
        description:
          'Scenario grants the initial resident electorate control over existing town fiscal policies and this procedure. This is an external initial institution, not unanimous resident consent.',
      },
      residents,
      actions: [
        'set-tax',
        'set-budget',
        'set-subsidy',
        'set-procedure',
        'invalidate-decision',
        ...(options.sectorTax === true ? (['set-sector-tax'] as const) : []),
        ...(options.townRules === true ? (['set-town-rule'] as const) : []),
        ...(options.stateOwned === true ? (['set-state-owned'] as const) : []),
      ],
    },
    {
      electorate: residents,
      minimumTurnout: Math.floor(residents.length / 2) + 1,
      minimumYes: Math.floor(residents.length / 2) + 1,
      allowVoteChanges: true,
      minimumVotingMs: 60000,
      maximumVotingMs: PUBLIC_GOVERNANCE_POLICY.maxVotingMs,
      executionWindowMs: 7 * 86400000,
      executors: 'electorate',
      ...(options.liveElectorate ? { electorateRule: options.liveElectorate } : {}),
    },
  );
  const paid = options.payments ? enablePublicPaymentsAuthority(authority) : authority;
  const relieving = options.relief ? enablePublicReliefAuthority(paid) : paid;
  // Scaled institutions (the definition's scale part) run their v2 grants and bounds.
  const scale = definition.scale ?? {};
  const riding = options.transit
    ? enablePublicTransitAuthority(relieving, scale.transit)
    : relieving;
  const serving = options.services
    ? enablePublicServicesAuthority(riding, scale.publicServices)
    : riding;
  const shipping = options.logistics ? enablePublicLogisticsAuthority(serving) : serving;
  const paying = options.courts
    ? enablePublicCourtsAuthority(
        shipping,
        scale.courts,
        options.courtChecks ? TOWN_COURTS_CHECKED_VERSION : undefined,
      )
    : shipping;
  const immigration = options.immigration === true;
  return {
    authority: options.offices
      ? enablePublicOfficesAuthority(paying, {
          offices: foundingPublicOffices(
            requireInstitutionTerms(definition, 'offices'),
            { ...officeLeversOf(paying, immigration), cases: options.cases === true },
            scale.offices,
          ),
          at: world.clock.now,
          immigration,
          ...(options.cases === true ? { cases: true } : {}),
          ...(scale.offices ? { scale: scale.offices } : {}),
          ...(options.officeChecks ? { checks: options.officeChecks } : {}),
          ...(options.officeNotice ? { notice: options.officeNotice } : {}),
        })
      : paying,
    institutionPolicy: createAivilizationTownGovernancePolicy(definition),
  };
}
