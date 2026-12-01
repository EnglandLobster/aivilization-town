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
  type PublicOffice,
} from '@aivilization/governance';
import type { WorldProjection } from '@aivilization/world';
import { createAivilizationTownGovernancePolicy } from '../experimentalFeatures';

const DAY = 86_400_000;
/**
 * Seed content of public-offices-v1: three seats, so a small town is not all officials. Terms of
 * three simulated days; salaries per simulated day, modest beside a 3,000 treasury (70 a day for
 * all three, about what one public job pays). Which offices exist is content: the code only
 * reads this list.
 */
export function presetPublicOffices(options: {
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
}): PublicOffice[] {
  return [
    {
      id: 'mayor',
      title: '镇长 (mayor)',
      actions: [
        'set-budget',
        'pay',
        'set-employment',
        'control-resource',
        ...(options.immigration ? (['set-immigration'] as const) : []),
        ...(options.relief ? (['set-relief'] as const) : []),
        ...(options.transit ? (['set-transit'] as const) : []),
        ...(options.services ? (['set-services'] as const) : []),
        ...(options.logistics ? (['set-logistics'] as const) : []),
        ...(options.courts ? (['set-courts'] as const) : []),
      ],
      termMs: 3 * DAY,
      salaryPerDay: 30,
    },
    {
      id: 'treasurer',
      title: '财政官 (treasurer)',
      actions: ['set-tax', 'set-subsidy', 'set-housing'],
      termMs: 3 * DAY,
      salaryPerDay: 20,
    },
    {
      id: 'bank-governor',
      title: '银行行长 (bank governor)',
      actions: ['set-bank'],
      termMs: 3 * DAY,
      salaryPerDay: 20,
    },
    // town-courts-v1: the same term and salary as the treasurer and the bank governor.
    ...(options.courts
      ? [
          {
            id: 'judge',
            title: '法官 (judge)',
            actions: ['rule-case' as const],
            termMs: 3 * DAY,
            salaryPerDay: 20,
          },
        ]
      : []),
  ];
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
  } = {},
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
      actions: ['set-tax', 'set-budget', 'set-subsidy', 'set-procedure', 'invalidate-decision'],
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
    },
  );
  const paid = options.payments ? enablePublicPaymentsAuthority(authority) : authority;
  const relieving = options.relief ? enablePublicReliefAuthority(paid) : paid;
  const riding = options.transit ? enablePublicTransitAuthority(relieving) : relieving;
  const serving = options.services ? enablePublicServicesAuthority(riding) : riding;
  const shipping = options.logistics ? enablePublicLogisticsAuthority(serving) : serving;
  const paying = options.courts ? enablePublicCourtsAuthority(shipping) : shipping;
  const immigration = options.immigration === true;
  return {
    authority: options.offices
      ? enablePublicOfficesAuthority(paying, {
          offices: presetPublicOffices({
            immigration,
            relief: options.relief === true,
            transit: options.transit === true,
            services: options.services === true,
            logistics: options.logistics === true,
            courts: options.courts === true,
          }),
          at: world.clock.now,
          immigration,
        })
      : paying,
    institutionPolicy: createAivilizationTownGovernancePolicy(),
  };
}
