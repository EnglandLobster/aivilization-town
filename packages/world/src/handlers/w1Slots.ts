/**
 * The W1 world-handler slots (W1.2). Each later track adds its handler in a new file and binds it
 * here; no track edits another track's file. The table is data, not dispatch: a slot names the
 * command family, the handler module and the event types it commits, and a test pins the table so
 * two tracks cannot silently claim the same slot.
 */

export type W1HandlerSlot = {
  readonly family: string;
  /** The `world/handlers/` module a track will add (a file name, checked by test). */
  readonly module: string;
  /** The write-side event types this handler may commit (W1_EVENT_TYPES). */
  readonly eventTypes: readonly string[];
  readonly track: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
};

export const W1_HANDLER_SLOTS = [
  {
    family: 'process-session',
    module: 'productionProcess',
    eventTypes: ['ProcessSessionStarted', 'ProcessSessionInterrupted', 'ProcessSessionCompleted'],
    track: 'A',
  },
  {
    family: 'standing-order',
    module: 'standingOrders',
    eventTypes: ['StandingOrderExecuted', 'StandingOrderStopped'],
    track: 'B',
  },
  {
    family: 'lease',
    module: 'landTenure',
    eventTypes: ['LeaseSigned', 'LeaseTransferred', 'LeaseRentDue', 'LeaseBreached'],
    track: 'E',
  },
  {
    family: 'sector-tax',
    module: 'sectorTax',
    eventTypes: ['SectorTaxCharged'],
    track: 'E',
  },
  {
    family: 'pledge',
    module: 'securedCredit',
    eventTypes: ['PledgeRegistered', 'PledgeReleased', 'PledgeDefaultTransferred'],
    track: 'C',
  },
  {
    family: 'skill-tier',
    module: 'skillTiers',
    eventTypes: [
      'SkillTierPracticeRecorded',
      'SkillTierQualificationGranted',
      'SkillTierQualificationRevoked',
    ],
    track: 'C',
  },
  {
    family: 'bilateral-loan',
    module: 'securedCredit',
    eventTypes: [
      'BilateralLoanIssued',
      'BilateralLoanPaid',
      'BilateralLoanBreached',
      'BilateralLoanDefaulted',
    ],
    track: 'C',
  },
  {
    family: 'port-v3',
    module: 'outsidePort',
    eventTypes: ['PortTradeSettledV3'],
    track: 'D',
  },
  {
    family: 'definition-transfer',
    module: 'definitionTransfers',
    eventTypes: ['DefinitionTransferPosted'],
    track: 'D',
  },
  {
    family: 'report-period',
    module: 'reports',
    eventTypes: ['ReportPeriodClosed'],
    track: 'B',
  },
] as const satisfies readonly W1HandlerSlot[];
