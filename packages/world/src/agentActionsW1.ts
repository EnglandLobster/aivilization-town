/**
 * The W1 agent-action dispatch slots (W1.2). `agentActions.ts` grows only by one appended line per
 * track; these slots say which command families that line binds and which `town` command group the
 * tool surface belongs to. The tool surface itself is unchanged in Wave 0 (RFC §5.4).
 */

export type W1AgentActionSlot = {
  /** The command family the dispatch line handles. */
  readonly command: string;
  /** The handler export the line calls (added by the track in `handlers/<module>.ts`). */
  readonly handler: string;
  readonly module: string;
  /** The existing `town` command group the tool belongs to; no direct function is added. */
  readonly toolGroup: 'production' | 'commerce' | 'premises' | 'credit' | 'world';
  readonly track: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
};

export const W1_AGENT_ACTION_SLOTS = [
  {
    command: 'start-process',
    handler: 'handleAgentStartProcessCommand',
    module: 'productionProcess',
    toolGroup: 'production',
    track: 'A',
  },
  {
    command: 'set-standing-order',
    handler: 'handleAgentSetStandingOrderCommand',
    module: 'standingOrders',
    toolGroup: 'commerce',
    track: 'B',
  },
  {
    command: 'sign-lease',
    handler: 'handleAgentSignLeaseCommand',
    module: 'landTenure',
    toolGroup: 'premises',
    track: 'E',
  },
  {
    command: 'register-pledge',
    handler: 'handleAgentRegisterPledgeCommand',
    module: 'securedCredit',
    toolGroup: 'credit',
    track: 'C',
  },
  {
    command: 'earn-qualification',
    handler: 'handleAgentEarnQualificationCommand',
    module: 'skillTiers',
    toolGroup: 'world',
    track: 'C',
  },
  {
    command: 'borrow-bilateral',
    handler: 'handleAgentIssueBilateralLoanCommand',
    module: 'securedCredit',
    toolGroup: 'credit',
    track: 'C',
  },
  {
    command: 'trade-port',
    handler: 'handleAgentTradePortCommand',
    module: 'outsidePort',
    toolGroup: 'world',
    track: 'D',
  },
  {
    command: 'close-report-period',
    handler: 'handleAgentCloseReportPeriodCommand',
    module: 'reports',
    toolGroup: 'world',
    track: 'B',
  },
] as const satisfies readonly W1AgentActionSlot[];
