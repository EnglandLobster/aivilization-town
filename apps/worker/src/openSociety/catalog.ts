import { RESOURCE_PRINCIPAL_TOOLS } from './resourcePrincipalCatalog';
import { HOUSING_OCCUPANCY_TOOLS } from './housingOccupancyCatalog';
import { HOUSING_CHOICE_TOOLS } from './housingChoiceCatalog';
import { PREMISES_TOOLS } from './premisesCatalog';
import { MATERIAL_TOOLS } from './materialCatalog';
import { PUBLIC_GOVERNANCE_TOOLS } from './publicGovernanceCatalog';
import { RESOURCE_CONTROL_TOOLS } from './resourceControlCatalog';
import { COMMON_ACCOUNT_TOOLS } from './commonAccountCatalog';
import { COLLECTIVE_TOOLS } from './collectiveCatalog';
import { KERNEL_TOOLS } from './kernelCatalog';
import { LIFE_TOOLS } from './lifeCatalog';
import { COMMERCE_TOOLS } from './commerceCatalog';
import { LOGISTICS_TOOLS } from './logisticsCatalog';
import { COLLABORATION_TOOLS } from './collaborationCatalog';
import { TRANSIT_TOOLS } from './transitCatalog';
import { COURTS_TOOLS, HISTORY_TOOLS } from './courtsCatalog';
import { BODY_TOOLS } from './body/bodyCatalog';
import { ROUTINE_TOOLS } from './routines/routineCatalog';
import { NEARBY_CAPABILITY_TOOLS } from './nearby/nearbyCatalog';
import { FOLLOW_CAPABILITY_TOOLS } from './follow/followCatalog';
import { REVIEW_CAPABILITY_TOOLS } from './reviews/reviewCatalog';
import { CITY_APP_CAPABILITY_TOOLS } from './cityApps/cityAppCatalog';
import { HOUSEHOLD_CAPABILITY_TOOLS } from './household/householdCatalog';
import { STANDING_TOOLS } from './standing/standingCatalog';
import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';
import type { CoreCommandType } from '@aivilization/sim-core';
import { DOCUMENT_METADATA_POLICY } from '@aivilization/information';
export const OPEN_CAPABILITY_CATALOG_VERSION = 'open-capabilities-v105';
/** The catalog version a town records when it explicitly enables `balance-of-payments-v1`. */
export const OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS = 'open-capabilities-v106';
/** The catalog version a town records when its founding definition enables `resident-memory-v2`. */
export const OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_MEMORY_V2 = 'open-capabilities-v107';
/** The catalog version when `resident-intentions-v1` extends the memory tool surface. */
export const OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_INTENTIONS = 'open-capabilities-v108';
/** The catalog version when `resident-temperament-v1` extends the memory tool surface. */
export const OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_TEMPERAMENT = 'open-capabilities-v109';
/** The catalog version when both intentions and temperament extend the memory tool surface. */
export const OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_INTENTIONS_TEMPERAMENT =
  'open-capabilities-v110';
/** The catalog version when `resident-associative-recall` extends the recall surface. */
export const OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_ASSOCIATIVE_RECALL = 'open-capabilities-v111';
/**
 * The catalog version when `resident-experience-graph` extends the recall surface (same extended
 * recall tool fields as the legacy switch; spontaneous recall does not change the tool table).
 */
export const OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_EXPERIENCE_GRAPH = 'open-capabilities-v112';

/** The catalog version a town records, from the founding switches that change its tools. */
export function openCapabilityCatalogVersion(input: {
  readonly residentMemoryV2?: boolean;
  readonly residentIntentions?: boolean;
  readonly residentTemperament?: boolean;
  readonly residentAssociativeRecall?: boolean;
  readonly residentExperienceGraph?: boolean;
  readonly balanceOfPayments?: boolean;
}): string {
  if (input.residentAssociativeRecall === true)
    return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_ASSOCIATIVE_RECALL;
  if (input.residentExperienceGraph === true)
    return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_EXPERIENCE_GRAPH;
  if (input.residentIntentions === true && input.residentTemperament === true)
    return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_INTENTIONS_TEMPERAMENT;
  if (input.residentIntentions === true) return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_INTENTIONS;
  if (input.residentTemperament === true)
    return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_TEMPERAMENT;
  if (input.residentMemoryV2 === true) return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_MEMORY_V2;
  if (input.balanceOfPayments === true) return OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS;
  return OPEN_CAPABILITY_CATALOG_VERSION;
}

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
    'files.index',
    'Browse original document metadata only, without body summaries or ranking. Read chosen originals with files.read. In city apps use prefix posts/ to see resident posts.',
    false,
    {
      spaceId: document.spaceId,
      prefix: text('Path prefix, such as posts/', 240),
      authorId: text('Author ID', 96),
      tag: text('Exact author-supplied tag', 40),
      relatedTo: metadata.relatedTo,
      query: text('Search metadata only', 300),
      ...page,
    },
    [],
  ),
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
    'memory.search',
    'Search your experience archive, newest first. Narrow by text, person or simulation time; results link to original records. Where the context has a notebook (resident-memory-v1), one search reads a fixed window: continue older with cursor=nextCursor instead of offset.',
    false,
    {
      query: text('Words to search', 300),
      personId: text('Related person', 96),
      after: integer('Exclusive earliest observation time'),
      before: integer('Exclusive latest observation time'),
      sourceId: text('Exact document, message or event source ID', 240),
      locationId: text('Observed location ID', 96),
      cursor: integer('nextCursor of the previous search, to continue with older experiences'),
      ...page,
    },
    [],
  ),
  tool(
    'memory.read',
    'Read one of your experiences including event sources. Another resident memory is private.',
    false,
    { id: text('Experience ID', 200) },
  ),
  tool(
    'cognition.list',
    'Read your notebook: the pages you wrote about yourself (self), your goals, notes and beliefs, in full. key reads one page; query matches words in the text. These are your interpretations, not world facts.',
    false,
    {
      key: text('Exact page key, as in your notebook index', 96),
      query: text('Words that must all appear in the page', 300),
      kind: choice(['belief', 'goal', 'note', 'self']),
      active: { type: 'boolean' },
      personId: text('Related resident', 96),
      ...page,
    },
    [],
  ),
  tool(
    'cognition.update',
    'Write or revise a page of your own notebook: self (who you are), goal, note or belief. Its first line is its title in your index. Tag notes about someone with people: cognition.list personId finds them, and a notebook context shows their index lines when that person is involved. Only key, kind and statement are needed: without expectedRevision the page is created or written over as it now stands, without active it stays active (active=false archives and keeps the text), without confidence it keeps its confidence. Evidence may be empty for new ideas; cited memories must be yours.',
    true,
    {
      key: text('Stable entry key', 96),
      kind: choice(['belief', 'goal', 'note', 'self']),
      statement: text('Your interpretation or intention'),
      confidence: { ...number('Your confidence; optional'), maximum: 1 },
      evidenceIds: strings,
      expectedRevision: integer(
        'Optional guard: the revision you last read (0 = must not exist yet); a mismatch is refused',
      ),
      active: { type: 'boolean', description: 'Optional, default true; false archives the page' },
      pinned: {
        type: 'boolean',
        description: 'Keep in your own context; optional, preserved on update',
      },
      people: { ...strings, description: 'People this personal interpretation concerns' },
    },
    ['key', 'kind', 'statement', 'evidenceIds'],
  ),
  tool(
    'spaces.list',
    'Discover public spaces and private spaces you may access.',
    false,
    { query: text('Search title', 200), ...page },
    [],
  ),
  tool(
    'spaces.create',
    'Create an information space. You own it. Public means readable; posting controls who can create their own documents.',
    true,
    {
      id: text('Unique space ID', 96),
      title: text('Human readable title', 120),
      visibility: choice(['public', 'private']),
      posting: choice(['owner', 'members', 'everyone']),
      members: strings,
    },
    ['id', 'title', 'visibility', 'posting'],
  ),
  tool(
    'files.create',
    'Create your own document in a space allowing you to contribute. Writing a claim does not execute an economic or physical action.',
    true,
    { ...document, content: text('Document content'), ...metadata },
    ['spaceId', 'path', 'content'],
  ),
  tool('files.read', 'Read a visible document and its current revision.', false, document),
  tool(
    'files.list',
    'List visible documents in a space. Deleted entries are omitted.',
    false,
    { spaceId: document.spaceId, ...page },
    ['spaceId'],
  ),
  tool(
    'files.search',
    'Search the contents and paths of documents you may read. It does not search private spaces belonging to others.',
    false,
    { query: text('Search words', 300), spaceId: document.spaceId, ...page },
    ['query'],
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
    'files.history',
    'Read version history, including deletions, of a visible document.',
    false,
    { ...document, ...page },
    ['spaceId', 'path'],
  ),
  tool(
    'messages.send',
    'Send your own message to another resident. Delivery does not imply agreement or a response; the receiver decides independently.',
    true,
    { recipientId: text('Resident ID', 96), content: text('Your message') },
  ),
  tool(
    'messages.list',
    'List only messages you sent or received, with read state and previews. Use messages.read for the full message and read acknowledgement.',
    false,
    { direction: choice(['incoming', 'outgoing', 'both']), ...page },
    [],
  ),
  tool(
    'messages.read',
    'Read a message you sent or received, marking it read if you are the recipient.',
    true,
    { id: text('Message ID', 96) },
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
  tool(
    'schedule.configure',
    'Choose your own background free-activity interval. Explicit waits and reminders remain separate; no mandatory routine.',
    true,
    { freeActivityIntervalMs: { ...integer('Simulation milliseconds', 86400000), minimum: 60000 } },
  ),
  tool(
    'schedule.list',
    'List your reminders, including completed/cancelled reminders.',
    false,
    { ...page },
    [],
  ),
  tool('schedule.cancel', 'Cancel one of your outstanding reminders.', true, {
    id: text(
      'Your full reminder ID returned by remind/list, or the original local ID. Only your own reminder can be cancelled.',
      193,
    ),
  }),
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
    duration,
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
    'produce',
    'AgentProduce',
    'Legacy production, disabled when physicalProduction is enabled. In that mode use town production recipes / create / start or town sources list and town production gather / start; actual labor is required.',
    {
      ...commodity,
      availableLaborSeconds: { ...number('Labor seconds', 1), maximum: 28_800 },
      enterpriseId: enterprise.enterpriseId,
    },
    ['commodityName', 'quantity', 'availableLaborSeconds'],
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
      maxEmployees: { ...integer('Capacity', 1000), minimum: 1 },
      placeId: text('Its place of business: a free workplace you stand at', 96),
      industryTag: text('Its trade (a production table industry tag): what it may make', 64),
    },
    ['enterpriseId', 'name', 'occupationName', 'initialCapital', 'maxEmployees'],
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
    { ...enterprise, wageOffer: number('Wage'), openSlots: integer('Open positions', 1000) },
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
    'repay_loan',
    'AgentRepayDefaultedLoan',
    'credit-v2: repay defaulted debt on one of your loans in cash (interest first). While defaulted debt is outstanding the bank lends you nothing and holds your deposit against it.',
    {
      loanId: text('Your defaulted loan ID (town city observe --view self shows your loans)', 300),
      amount: number('Amount', 0.01),
    },
  ),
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
    'build_housing',
    'AgentBuildHousing',
    'Request construction at a location, subject to resources and world policy.',
    { locationId: text('Location ID', 96) },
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
  ...FOLLOW_CAPABILITY_TOOLS,
  ...REVIEW_CAPABILITY_TOOLS,
  ...CITY_APP_CAPABILITY_TOOLS,
  ...HOUSEHOLD_CAPABILITY_TOOLS,
  ...PUBLIC_GOVERNANCE_TOOLS,
  ...COURTS_TOOLS,
  ...HISTORY_TOOLS,
  ...HOUSING_CHOICE_TOOLS,
  ...HOUSING_OCCUPANCY_TOOLS,
  ...RESOURCE_PRINCIPAL_TOOLS,
  ...MATERIAL_TOOLS,
  ...PREMISES_TOOLS,
  ...KERNEL_TOOLS,
  ...RESOURCE_CONTROL_TOOLS,
  ...COLLECTIVE_TOOLS,
  ...COMMON_ACCOUNT_TOOLS,
  ...OPEN_INFORMATION_TOOLS,
  ...COMMUNICATION_TOOLS,
  ...COLLABORATION_TOOLS,
  ...COMMERCE_TOOLS,
  ...LOGISTICS_TOOLS,
  ...LIFE_TOOLS,
  ...TRANSIT_TOOLS,
  ...OPEN_WORLD_TOOLS,
]);
/** Each tool by name (the first with a name, as `find` would return); built once at load. */
export const OPEN_SOCIETY_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  [...OPEN_SOCIETY_TOOLS].reverse().map((tool) => [tool.name, tool]),
);
