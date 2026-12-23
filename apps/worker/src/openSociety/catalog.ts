import { HOUSING_OCCUPANCY_TOOLS } from './housingOccupancyCatalog';
import { PUBLIC_GOVERNANCE_TOOLS } from './publicGovernanceCatalog';
import { COMMERCE_TOOLS } from './commerceCatalog';
import { LOGISTICS_TOOLS } from './logisticsCatalog';
import { TRANSIT_TOOLS } from './transitCatalog';
import { BODY_TOOLS } from './body/bodyCatalog';
import { ROUTINE_TOOLS } from './routines/routineCatalog';
import { NEARBY_CAPABILITY_TOOLS } from './nearby/nearbyCatalog';
import { REVIEW_CAPABILITY_TOOLS } from './reviews/reviewCatalog';
import { HOUSEHOLD_CAPABILITY_TOOLS } from './household/householdCatalog';
import { STANDING_TOOLS } from './standing/standingCatalog';
import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';
import type { CoreCommandType } from '@aivilization/sim-core';
import { DOCUMENT_METADATA_POLICY } from '@aivilization/information';
export const OPEN_CAPABILITY_CATALOG_VERSION = 'open-capabilities-v112';

import { text, number, integer, choice, strings, tool, page } from './capabilitySchema';
export { text, tool } from './capabilitySchema';
import { COMMUNICATION_TOOLS } from './communicationCatalog';
import { withOptionalRevisions } from './mechanicalArguments';

const document = { spaceId: text('Space ID', 96), path: text('Relative document path', 240) };
const metadata = {
  title: text(
    'Your own title; never automatically summarized',
    DOCUMENT_METADATA_POLICY.maxTitleLength,
  ),
  tags: {
    ...strings,
    description: `Up to ${DOCUMENT_METADATA_POLICY.maxTags} author-supplied tags, each at most ${DOCUMENT_METADATA_POLICY.maxTagLength} characters`,
  },
  relatedTo: text(
    'Author-supplied related location, enterprise or document ID; not verification',
    DOCUMENT_METADATA_POLICY.maxRelatedToLength,
  ),
};
export const OPEN_INFORMATION_TOOLS: readonly OpenToolDefinition[] = withOptionalRevisions([
  tool(
    'world.observe',
    'Read your own state, location/people, public destinations, market, rules, running action, or fiscal tax/subsidy aggregates. Fiscal is a bounded historical subset, not a complete treasury ledger; use its cursor. Others private state is not visible.',
    false,
    {
      view: choice([
        'self',
        'location',
        'locations',
        'market',
        'rules',
        'action',
        'study',
        'qualifications',
        'labor',
        'enterprises',
        'fiscal',
      ]),
      section: text(
        'Rule group (index lists names), your exact own session ID when view=study/labor, or a good (or service) when view=market to read its recent town prices',
        200,
      ),
      cursor: text(
        'Only view=fiscal: use its returned nextCursor for older facts; do not use section/offset/limit for this view.',
        160,
      ),
      ...page,
    },
    ['view'],
  ),
  tool(
    'files.create',
    'Create your own document in a space allowing you to contribute. Writing a claim does not execute an economic or physical action.',
    true,
    { ...document, content: text('Document content'), ...metadata },
    ['spaceId', 'path', 'content'],
  ),
  tool(
    'files.update',
    'Revise your document using its current revision. Space ownership does not let you impersonate another author.',
    true,
    {
      ...document,
      content: text('Replacement content'),
      expectedRevision: integer('Current revision'),
      ...metadata,
    },
    ['spaceId', 'path', 'content', 'expectedRevision'],
  ),
  tool(
    'files.delete',
    'Tombstone your document, or moderate a document in your space. History remains visible to authorized readers.',
    true,
    { ...document, expectedRevision: integer('Current revision') },
  ),
  tool(
    'messages.send',
    'Send your own message to another resident. Delivery does not imply agreement or a response; the receiver decides independently.',
    true,
    { recipientId: text('Resident ID', 96), content: text('Your message') },
  ),
  tool(
    'schedule.wait',
    'End this opportunity and wait until a future simulation time or an incoming event. Record a short handoff; no world clock is changed. In a readable-time town, untilTime accepts "Day N · HH:MM" or "HH:MM" instead of until.',
    true,
    {
      until: integer('Future simulation timestamp'),
      untilTime: text(
        'Future town clock time: "Day N · HH:MM" or "HH:MM" (readable-time towns)',
        40,
      ),
      summary: text('What you want to remember next time', 2000),
    },
    ['summary'],
  ),
  tool(
    'schedule.remind',
    'Set yourself a reminder at a future simulation timestamp. In a readable-time town, atTime accepts "Day N · HH:MM" or "HH:MM" instead of at.',
    true,
    {
      id: text('Your reminder ID; left out: one is made', 96),
      at: integer('Future simulation timestamp'),
      atTime: text('Future town clock time: "Day N · HH:MM" or "HH:MM" (readable-time towns)', 40),
      text: text('Reminder', 2000),
    },
    ['text'],
  ),
]);

export type WorldToolDefinition = OpenToolDefinition & { readonly commandType: CoreCommandType };
function world(
  name: string,
  commandType: CoreCommandType,
  description: string,
  properties: Record<string, OpenToolProperty>,
  required?: readonly string[],
): WorldToolDefinition {
  return { ...tool(`world.${name}`, description, true, properties, required), commandType };
}
const duration = {
  durationSeconds: { ...number('Duration in simulated seconds', 1), maximum: 28_800 },
};
const commodity = {
  commodityName: text('Commodity name', 100),
  quantity: number('Positive quantity', 0.000001),
};
const enterprise = { enterpriseId: text('Enterprise ID', 96) };
/** Anybody may sleep in; nobody works or studies as long in one go. */
export const LONGEST_SLEEP_SECONDS = 12 * 3_600;
export const OPEN_WORLD_TOOLS: readonly WorldToolDefinition[] = withOptionalRevisions([
  world(
    'move',
    'AgentMoveTo',
    'Travel to a known location. World checks route/capacity and returns a journey, not immediate arrival. Observe action status and wait for arrival.',
    { targetLocationId: text('Destination ID', 96), reason: text('Your reason', 300) },
    ['targetLocationId'],
  ),
  world(
    'eat',
    'AgentEat',
    'Eat food you own. World determines nutrition and resource consumption.',
    commodity,
  ),
  world(
    'consume',
    'AgentConsume',
    'Use a consumable or durable good you own under existing rules.',
    commodity,
  ),
  world(
    'sleep',
    'AgentSleep',
    'Sleep for a duration; world enforces location, time and physiological recovery.',
    { durationSeconds: { ...duration.durationSeconds, maximum: LONGEST_SLEEP_SECONDS } },
  ),
  world(
    'doctor',
    'AgentSeeDoctor',
    'Seek medical treatment. World determines eligibility and price.',
    duration,
  ),
  world(
    'stop_rest',
    'AgentStopRest',
    'Personally stop your active elapsed sleep. Read its id and revision with town city observe --view action. Only already elapsed recovery is retained; requires elapsed-rest policy.',
    {
      id: text('Your active rest session ID', 200),
      expectedRevision: number('Observed session revision', 1),
    },
  ),
  world(
    'study',
    'AgentStudy',
    'Study at an appropriate facility. Education rate and eligibility are authoritative.',
    duration,
  ),
  world(
    'stop_study',
    'AgentStopStudy',
    'Personally stop an active elapsed study session. Already earned learning remains; unspent tuition returns to its original payer. Requires the explicit elapsed-study mode; query own id/revision with town city observe --view action.',
    {
      id: text('Your active study session ID', 200),
      expectedRevision: number('Observed session revision', 1),
    },
  ),
  world(
    'trade',
    'AgentTrade',
    'Buy or sell in your currently accessible market. Prices, slippage, inventory and balance are checked by the world. With amm-execution-v1 a trade may carry a price limit, and a buy may spend an exact budget.',
    {
      ...commodity,
      side: choice(['buy', 'sell']),
      enterpriseId: enterprise.enterpriseId,
      maxCurrencyIn: number(
        'amm-execution-v1, buy: refuse if the market would charge more than this (the outside spread, when it runs, is on top)',
        0.000001,
      ),
      minCurrencyOut: number(
        'amm-execution-v1, sell: refuse if the market would pay less than this',
        0.000001,
      ),
      currencyBudget: number(
        'amm-execution-v1, buy: spend exactly this; quantity is then the fewest units you accept',
        0.000001,
      ),
    },
    ['commodityName', 'quantity', 'side'],
  ),
  world(
    'work',
    'AgentWork',
    'Work in an occupation you hold. Explicit enterprise-labor mode earns wages and spends effort only over actual time, retains personal unpaid claims and permits early exit. Initial public work retains its recorded policy; inspect town city observe --view rules --section labor.',
    {
      occupationName: text('Occupation', 100),
      laborSeconds: { ...number('Labor seconds', 1), maximum: 28_800 },
      enterpriseId: enterprise.enterpriseId,
      recipeId: text(
        "firm-production-v1: a recipe of the firm's trade; the work turns its inputs from the firm's stock into its goods in the firm's stock",
        96,
      ),
    },
    ['occupationName', 'laborSeconds'],
  ),
  world(
    'stop_work',
    'AgentStopWork',
    'Personally end active actual enterprise labor at its current revision; earned wages remain yours. Query town city observe --view action for session revision.',
    {
      id: text('Own active labor session ID', 200),
      expectedRevision: integer('Current session revision'),
    },
  ),
  world(
    'claim_wage',
    'AgentClaimWage',
    'Collect only your own earned unpaid wage, including after leaving a firm. Use claim revision from town city observe --view labor --section ID. Payment is limited by real employer cash and records withholding.',
    {
      id: text('Own labor session and claim ID', 200),
      expectedRevision: integer('Current claim revision'),
    },
  ),
  world(
    'apply_job',
    'AgentApplyJob',
    'Apply for an occupation; eligibility and hiring are checked by the world.',
    { occupationName: text('Occupation', 100) },
  ),
  world(
    'give',
    'AgentGiveResource',
    'Give a commodity you own to another resident under world rules.',
    { ...commodity, targetAgentId: text('Recipient ID', 96), note: text('Your note', 300) },
    ['commodityName', 'quantity', 'targetAgentId'],
  ),
  world(
    'found_enterprise',
    'AgentFoundEnterprise',
    'Found an enterprise using your own funds. This is a request, not permission to create money or employees.',
    {
      ...enterprise,
      name: text('Enterprise name', 120),
      occupationName: text('Occupation', 100),
      initialCapital: number('Capital', 0.01),
      placeId: text('Its place of business: a free workplace you stand at', 96),
      industryTag: text('Its trade (a production table industry tag): what it may make', 64),
    },
    ['enterpriseId', 'name', 'occupationName', 'initialCapital'],
  ),
  world(
    'join_enterprise',
    'AgentJoinEnterprise',
    'Apply to join an enterprise under hiring rules.',
    enterprise,
  ),
  world(
    'leave_enterprise',
    'AgentLeaveEnterprise',
    'Leave an enterprise you currently work for.',
    enterprise,
  ),
  world(
    'leave_public_job',
    'AgentLeavePublicJob',
    'Give up your public job (a public post): the job ends; wages already earned remain yours.',
    {},
  ),
  world(
    'fund_enterprise',
    'AgentFundEnterprise',
    'Transfer your money into an enterprise under ownership rules.',
    { ...enterprise, amount: number('Amount', 0.01) },
  ),
  world(
    'pay_dividend',
    'AgentPayDividend',
    "Owner: take money out of your firm now as a dividend split by ownership shares (from its cash, not while it owes earned wages; dividend tax as the town's).",
    { ...enterprise, amount: number('Amount', 0.01) },
  ),
  world(
    'set_production_line',
    'AgentSetProductionLine',
    "Owner: what your firm's work makes from now on (one recipe of its trade). Your people's shifts make it, from the firm's stock, without naming a recipe.",
    { ...enterprise, recipeId: text('A recipe of the firm trade', 96) },
  ),
  world(
    'online_trade',
    'AgentOnlineTrade',
    'online-trade-v1: buy from the online shop (buy), pick up an arrived order (pickup), request/start/complete a station delivery, return an order within its window, list or withdraw own goods for outside buyers (list, withdraw_listing), or run a parcel station (set_pickup_fee, set_delivery_fee, post_courier_job, join_courier, dismiss_courier).',
    {
      action: choice([
        'buy',
        'pickup',
        'request_delivery',
        'start_delivery',
        'complete_delivery',
        'gig_deliver',
        'return',
        'list',
        'withdraw_listing',
        'set_pickup_fee',
        'set_delivery_fee',
        'post_courier_job',
        'join_courier',
        'dismiss_courier',
      ]),
      commodity: text('Good', 96),
      quantity: number('Quantity', 0.000001),
      orderId: text('Online order ID (online-order-N)', 96),
      listingId: text('Online listing ID (online-listing-N)', 96),
      enterpriseId: text('Parcel station enterprise ID', 96),
      asEnterpriseId: text('Sell as this enterprise you manage', 96),
      courierId: text('Courier resident ID to dismiss', 96),
      unitPrice: number('Listing asking price per unit, 元', 0.01),
      amount: number('Per-piece fee or courier wage, 元', 0.01),
    },
    ['action'],
  ),
  world(
    'outwork',
    'AgentOutwork',
    'outwork: leave town temporarily for outside migrant work (depart); outwork-v2 pays daily net wages straight into your own account and money is sent home by ordinary transfer, and adds temporary home leave (leave), return to the outside job (return-to-work), or stay in town (stay). Old outwork-v1 towns keep early return (return) and remit.',
    {
      action: choice(['depart', 'remit', 'return', 'leave', 'return-to-work', 'stay']),
      destinationId: text('Outwork destination ID (for depart)', 96),
      days: integer('Number of working days to stay outside (for depart)', 365),
      recipientId: text('Town resident ID to remit to (for remit)', 96),
      amount: number('Amount to remit in currency units (for remit)', 0.01),
    },
    ['action'],
  ),
  world(
    'layoff_employee',
    'AgentLayoffEnterpriseEmployee',
    'Current employer ends one employment. Actual work and personal earned wages remain; future associated labor stops.',
    { ...enterprise, employeeAgentId: text('Exact current employee ID', 96) },
  ),
  world(
    'close_enterprise',
    'AgentCloseEnterprise',
    'Request closure of an enterprise you control.',
    enterprise,
  ),
  world(
    'post_job',
    'AgentSetEnterpriseJobPosting',
    'Set a hiring offer for an enterprise you control.',
    {
      ...enterprise,
      wageOffer: number('Wage'),
      openSlots: integer('Open positions', 1000),
      occupationName: text('What the job is', 100),
    },
    ['enterpriseId', 'wageOffer', 'openSlots'],
  ),
  world('deposit', 'AgentDeposit', 'Deposit your money into the town bank.', {
    amount: number('Amount', 0.01),
  }),
  world('withdraw', 'AgentWithdraw', 'Withdraw from your bank deposit.', {
    amount: number('Amount', 0.01),
  }),
  world('borrow', 'AgentRequestLoan', 'Request a bank loan subject to credit and reserve rules.', {
    amount: number('Amount', 0.01),
  }),
  world(
    'export',
    'AgentExportCommodity',
    'Export goods through the external market under world rules.',
    { ...commodity, asEnterpriseId: enterprise.enterpriseId },
    ['commodityName', 'quantity'],
  ),
  world(
    'import',
    'AgentImportCommodity',
    'Import goods through the external market under world rules.',
    { ...commodity, asEnterpriseId: enterprise.enterpriseId },
    ['commodityName', 'quantity'],
  ),
  world(
    'upgrade_home',
    'AgentUpgradeResidentialTier',
    'Request a housing tier upgrade; world calculates costs and eligibility.',
    { targetResidentialTier: { ...integer('Target housing tier', 20), minimum: 1 } },
  ),
  world(
    'choose_residence',
    'AgentChooseResidence',
    'Choose a residence under available housing rules.',
    { locationId: text('Residence location ID', 96) },
  ),
  world(
    'apply_exam',
    'AgentApplyEducationExam',
    'Apply to an education examination; world controls qualifications and admission.',
    { targetLevel: { ...integer('Target level', 5), minimum: 1 } },
  ),
]);
export const OPEN_SOCIETY_TOOLS: readonly OpenToolDefinition[] = withOptionalRevisions([
  ...STANDING_TOOLS,
  ...BODY_TOOLS,
  ...ROUTINE_TOOLS,
  ...NEARBY_CAPABILITY_TOOLS,
  ...REVIEW_CAPABILITY_TOOLS,
  ...HOUSEHOLD_CAPABILITY_TOOLS,
  ...PUBLIC_GOVERNANCE_TOOLS,
  ...HOUSING_OCCUPANCY_TOOLS,
  ...OPEN_INFORMATION_TOOLS,
  ...COMMUNICATION_TOOLS,
  ...COMMERCE_TOOLS,
  ...LOGISTICS_TOOLS,
  ...TRANSIT_TOOLS,
  ...OPEN_WORLD_TOOLS,
]);
/** Each tool by name (the first with a name, as `find` would return); built once at load. */
export const OPEN_SOCIETY_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  [...OPEN_SOCIETY_TOOLS].reverse().map((tool) => [tool.name, tool]),
);
