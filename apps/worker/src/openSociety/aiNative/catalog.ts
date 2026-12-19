/**
 * The 13 remote AI-Native capabilities registered by the Worker (`ai.<toolName>`).
 *
 * Line 2 ↔ Line 3 exact cross-layer contract:
 * - Residents handle 3 tools locally: `recall`, `remember`, `wait`.
 * - Worker registers & executes exactly 13 remote tools:
 *   `ai.query`, `ai.go`, `ai.live`, `ai.habit`, `ai.say`, `ai.pay`, `ai.trade`,
 *   `ai.propose`, `ai.respond`, `ai.business`, `ai.property`, `ai.bank`, `ai.gov`.
 * - Inputs: flat JSON objects matching Blueprint §2.3 verbatim (amounts in Yuan).
 *   Note coordinator tweak: `live.act` keeps `migrate`, `naturalize`; `trade.act` keeps
 *   `intertown_buy`, `intertown_sell` (multi-town growth trunk, zero extra fields).
 * - Outputs: `AiToolOk<T> | AiToolErr` inside `OpenToolResult.data`.
 * - Activation: `AIVILIZATION_RESIDENT_TOOL_SET=ai-native` (or explicit runtime `toolSet`).
 */
import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';

export const AI_NATIVE_TOOL_SET_ENV = 'AIVILIZATION_RESIDENT_TOOL_SET' as const;

export const AI_NATIVE_TOPICS = [
  'market',
  'jobs',
  'business',
  'property',
  'gov',
  'bank',
  'agreements',
  'messages',
  'board',
  'people',
  'places',
  'utilities',
  'online',
  'calendar',
  'ledger',
] as const;
export type AiNativeTopic = (typeof AI_NATIVE_TOPICS)[number];

export const AI_NATIVE_CAPABILITY_NAMES = [
  'ai.query',
  'ai.go',
  'ai.live',
  'ai.habit',
  'ai.say',
  'ai.pay',
  'ai.trade',
  'ai.propose',
  'ai.respond',
  'ai.business',
  'ai.property',
  'ai.bank',
  'ai.gov',
] as const;
export type AiNativeCapabilityName = (typeof AI_NATIVE_CAPABILITY_NAMES)[number];

const aiTool = (
  name: AiNativeCapabilityName,
  description: string,
  mutates: boolean,
  properties: Readonly<Record<string, OpenToolProperty>>,
  required: readonly string[],
): OpenToolDefinition => ({
  name,
  category: 'ai',
  description,
  mutates,
  inputSchema: {
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  },
});

export const AI_NATIVE_TOOLS: readonly OpenToolDefinition[] = [
  aiTool(
    'ai.query',
    'Read a complete structured table for the town (no paging truncation). Topics: market, jobs, business, property, gov, bank, agreements, messages, board, people, places, utilities, online, calendar, ledger.',
    false,
    {
      topic: { type: 'string', enum: [...AI_NATIVE_TOPICS] },
      target: {
        type: 'string',
        maxLength: 120,
        description:
          'Optional commodity, firm ID/name, parcel ID, board ID, post ID, case ID, or resident ID/name',
      },
      place: {
        type: 'string',
        maxLength: 96,
        description: 'Optional place ID or name filter',
      },
      side: {
        type: 'string',
        enum: ['all', 'buy', 'sell'],
        description: 'market side filter',
      },
      scope: {
        type: 'string',
        enum: ['all', 'mine', 'open'],
        description: 'Default all; mine=my records, open=currently actionable/open items',
      },
    },
    ['topic'],
  ),
  aiTool(
    'ai.go',
    'Move to a place ID/name or to a resident current location. auto uses your ebike if available, else walks <=30 min, else takes the bus.',
    true,
    {
      to: { type: 'string', maxLength: 96 },
      how: { type: 'string', enum: ['auto', 'walk', 'ebike', 'transit'] },
      maxFareYuan: { type: 'number', minimum: 0 },
    },
    ['to'],
  ),
  aiTool(
    'ai.live',
    'Personal daily actions: eat, consume, sleep, wake, doctor, study, exam, work, stop, play, repair, outwork_depart/leave/return/stay, home_move, home_leave, utility_connect, migrate, naturalize.',
    true,
    {
      act: {
        type: 'string',
        enum: [
          'eat',
          'consume',
          'sleep',
          'wake',
          'doctor',
          'study',
          'exam',
          'work',
          'stop',
          'play',
          'repair',
          'outwork_depart',
          'outwork_leave',
          'outwork_return',
          'outwork_stay',
          'home_move',
          'home_leave',
          'utility_connect',
          'migrate',
          'naturalize',
        ],
      },
      target: {
        type: 'string',
        maxLength: 120,
        description:
          'Food/good, recipe, exam level, activity ID, tool batch ID, destination, or residence ID',
      },
      quantity: {
        type: 'number',
        minimum: 0,
        description: 'Servings, hours, days, or units',
      },
      place: { type: 'string', maxLength: 96 },
      note: {
        type: 'string',
        maxLength: 120,
        description:
          'Sub-action when needed (e.g. join/open/leave for play; metered/flat for utility_connect; settle/sojourn for migrate)',
      },
    },
    ['act'],
  ),
  aiTool(
    'ai.habit',
    'Set or change a declarative daily habit (eat, sleep, commute-work, buy). Setting an existing kind+target updates it in place; no revision needed.',
    true,
    {
      action: { type: 'string', enum: ['set', 'pause', 'resume', 'cancel', 'confirm'] },
      kind: { type: 'string', enum: ['sleep', 'eat', 'commute-work', 'buy'] },
      target: {
        type: 'string',
        maxLength: 96,
        description: 'Habit ID (pause/resume/cancel/confirm), or food/good/place (set)',
      },
      at: { type: 'string', maxLength: 20, description: 'Start time HH:MM' },
      until: { type: 'string', maxLength: 20, description: 'End time HH:MM' },
      below: {
        type: 'number',
        minimum: 0,
        description: 'eat satiety threshold (default 40); buy stock threshold (default 1)',
      },
      maxPriceYuan: {
        type: 'number',
        minimum: 0,
        description: 'buy unit price ceiling in 元',
      },
    },
    ['action'],
  ),
  aiTool(
    'ai.say',
    'Speak in person, send a private/group message, post/edit/delete on a plaza board, post/withdraw a notice, attach a review, or exchange contacts.',
    true,
    {
      text: { type: 'string', maxLength: 2000 },
      to: {
        type: 'string',
        maxLength: 200,
        description:
          "Resident ID(s)/name(s) comma-separated, 'here', 'group:<id>', or 'board:<spaceId>'",
      },
      title: { type: 'string', maxLength: 120 },
      replyTo: { type: 'string', maxLength: 120 },
      kind: {
        type: 'string',
        enum: [
          'talk',
          'post',
          'post_update',
          'post_delete',
          'notice',
          'notice_withdraw',
          'review',
          'group_create',
          'group_invite',
          'contact_exchange',
        ],
      },
    },
    ['text'],
  ),
  aiTool(
    'ai.pay',
    'Universal transfer of money (元) to a resident, enterprise (enterprise:<id>), or town public account (public); or hand goods in person.',
    true,
    {
      to: {
        type: 'string',
        maxLength: 96,
        description: 'Resident ID/name, enterprise:<id>, or public',
      },
      amountYuan: { type: 'number', minimum: 0.01 },
      commodity: { type: 'string', maxLength: 64 },
      quantity: { type: 'number', minimum: 0.01 },
      purpose: {
        type: 'string',
        maxLength: 160,
        description:
          'family|gift|debt|goods|wages|remittance|rent|medical|fee|other + optional ref/note',
      },
    },
    ['to'],
  ),
  aiTool(
    'ai.trade',
    'Core commerce: buy local counter/stall/secondhand, list/reprice/withdraw offers, market-day stall, import/export at outside port, intertown trade, online shopping/pickup/deliver/return, and order delivery/confirm/refund.',
    true,
    {
      act: {
        type: 'string',
        enum: [
          'buy',
          'sell',
          'reprice',
          'withdraw',
          'stall',
          'import',
          'export',
          'intertown_buy',
          'intertown_sell',
          'online_buy',
          'online_pickup',
          'online_deliver',
          'online_return',
          'order_deliver',
          'order_confirm',
          'order_refund',
        ],
      },
      item: {
        type: 'string',
        maxLength: 120,
        description: 'Commodity name, or offer/order ID',
      },
      quantity: { type: 'number', minimum: 0.01 },
      priceYuan: {
        type: 'number',
        minimum: 0.01,
        description: 'Unit price (sell/reprice) or buyer maxPrice ceiling (buy/import)',
      },
      place: {
        type: 'string',
        maxLength: 96,
        description: 'Shop/place ID or name, or pickup point',
      },
      asEnterpriseId: { type: 'string', maxLength: 96 },
      note: { type: 'string', maxLength: 200 },
    },
    ['act'],
  ),
  aiTool(
    'ai.propose',
    'Propose a two-party agreement or service order: loan, secured-loan, mortgage, sale, credit-sale, hire, shift, employ, apply-job, meet, promise, iou, marriage, service-order.',
    true,
    {
      to: { type: 'string', maxLength: 96 },
      template: { type: 'string', maxLength: 48 },
      text: { type: 'string', maxLength: 1000 },
      values: {
        type: 'object',
        description:
          'Template fields in 元 and town times (amount, repay, due, wage, commodity, quantity, place)',
      },
      expires: { type: 'string', maxLength: 40 },
      counter: {
        type: 'string',
        maxLength: 40,
        description: 'Existing agreement ID (A-id) this counters',
      },
    },
    ['to', 'text'],
  ),
  aiTool(
    'ai.respond',
    'Respond to a pending agreement (A12), obligation (A12.2), or service order.',
    true,
    {
      ref: { type: 'string', maxLength: 96 },
      answer: {
        type: 'string',
        enum: [
          'accept',
          'decline',
          'withdraw',
          'pay',
          'confirm',
          'forgive',
          'extend',
          'assign',
          'enforce',
          'start',
          'complete',
          'dispute',
        ],
      },
      due: { type: 'string', maxLength: 40 },
      to: { type: 'string', maxLength: 96 },
    },
    ['ref', 'answer'],
  ),
  aiTool(
    'ai.business',
    'Core enterprise management: found/close, set_policy (prices, target shelves/stock, max buy price, auto-restock), set_line, post_job, layoff, apply_job, join/leave, claim_wage, fund, dividend.',
    true,
    {
      act: {
        type: 'string',
        enum: [
          'found',
          'close',
          'set_policy',
          'set_line',
          'post_job',
          'layoff',
          'apply_job',
          'join',
          'leave',
          'claim_wage',
          'fund',
          'dividend',
        ],
      },
      firmId: {
        type: 'string',
        maxLength: 96,
        description: 'Enterprise ID or name (name when found)',
      },
      target: {
        type: 'string',
        maxLength: 120,
        description: 'Recipe/line ID, or employee ID',
      },
      amountYuan: {
        type: 'number',
        minimum: 0,
        description: 'Wage offer, fund amount, or dividend',
      },
      quantity: {
        type: 'number',
        minimum: 0,
        description: 'Open job slots',
      },
      policy: {
        type: 'object',
        description:
          'For set_policy: { autoRestock?: bool, preferLocal?: bool, cashReserveYuan?: number, skus?: { [good]: { retailPriceYuan?, targetShelf?, targetStock?, maxBuyPriceYuan? } } }',
      },
      note: {
        type: 'string',
        maxLength: 200,
        description: 'placeId, occupation, or industryTag',
      },
    },
    ['act'],
  ),
  aiTool(
    'ai.property',
    'Land grants, development permits, turnkey Victoria-3-style construction (engine buys local materials first, fills shortages from outside port within budget), completion, housing upgrade, sale/lien/release/lease.',
    true,
    {
      act: {
        type: 'string',
        enum: [
          'land_grant',
          'permit_apply',
          'permit_decide',
          'build',
          'build_complete',
          'sell',
          'lien',
          'release',
          'lease_sign',
          'upgrade_home',
        ],
      },
      parcelId: {
        type: 'string',
        maxLength: 96,
        description: 'Parcel, property, permit, or construction process ID',
      },
      use: {
        type: 'string',
        enum: ['residential', 'commercial', 'mixed-use', 'industrial', 'civic'],
      },
      areaSqm: {
        type: 'number',
        minimum: 1,
        description: 'Flexible area in sqm (e.g. 40, 60, 100)',
      },
      spec: {
        type: 'string',
        maxLength: 48,
        description: 'old-brick | new-frame | workshop-shed (or grant/refuse for permit_decide)',
      },
      maxBudgetYuan: {
        type: 'number',
        minimum: 0,
        description: 'Turnkey construction budget cap, auction offer, or sale price in 元',
      },
      to: {
        type: 'string',
        maxLength: 96,
        description: 'Counterparty ID (grantee/buyer/lender) or duration note',
      },
    },
    ['act'],
  ),
  aiTool(
    'ai.bank',
    'Town bank and commercial bank core actions: deposit, withdraw, borrow, repay, account_open, transfer, term_open, term_close, rates_post, loan_offer, loan_accept, deposit_lock/release/settle.',
    true,
    {
      act: {
        type: 'string',
        enum: [
          'deposit',
          'withdraw',
          'borrow',
          'repay',
          'account_open',
          'transfer',
          'term_open',
          'term_close',
          'rates_post',
          'loan_offer',
          'loan_accept',
          'deposit_lock',
          'deposit_release',
          'deposit_settle',
        ],
      },
      bankId: { type: 'string', maxLength: 96, description: 'Omit for town bank' },
      amountYuan: { type: 'number', minimum: 0.01 },
      target: {
        type: 'string',
        maxLength: 96,
        description: 'Loan ID, deposit ID, or counterparty ID',
      },
      rateBps: { type: 'number', minimum: 0 },
      note: { type: 'string', maxLength: 120, description: 'Term days or memo' },
    },
    ['act'],
  ),
  aiTool(
    'ai.gov',
    'Lean town governance and court cases: stand, withdraw_candidacy, elect, vote, propose, object, decree, petition_remove, petition_overturn, tax_pay, public_spend, case_file, case_answer, case_rule, case_withdraw.',
    true,
    {
      act: {
        type: 'string',
        enum: [
          'stand',
          'withdraw_candidacy',
          'elect',
          'vote',
          'propose',
          'object',
          'decree',
          'petition_remove',
          'petition_overturn',
          'tax_pay',
          'public_spend',
          'case_file',
          'case_answer',
          'case_rule',
          'case_withdraw',
        ],
      },
      target: {
        type: 'string',
        maxLength: 120,
        description: 'Office, proposal, case, agreement, obligation, or act ID',
      },
      amountYuan: {
        type: 'number',
        minimum: 0,
        description: 'Tax/subsidy/relief/spend/price-band amount',
      },
      value: {
        type: 'string',
        maxLength: 120,
        description: 'yes/no, rate %, or short key=val',
      },
      text: {
        type: 'string',
        maxLength: 1000,
        description: 'Proposal text, claim, answer, ruling reason, or decree memo',
      },
      remedies: {
        type: 'array',
        items: { type: 'object' },
        maxItems: 6,
        description: 'For case_rule only: dismiss | transfer | discharge | judgment-obligation',
      },
      until: { type: 'string', maxLength: 40 },
    },
    ['act'],
  ),
];

export const AI_NATIVE_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  AI_NATIVE_TOOLS.map((t) => [t.name, t]),
);

export function isAiNativeCapability(name: string): name is AiNativeCapabilityName {
  return AI_NATIVE_TOOLS_BY_NAME.has(name);
}

/** Check whether the AI-Native toolSet is active (explicit option > env var > manifest default). */
export function isAiNativeToolSetEnabled(
  explicit?: string,
  env: Readonly<Record<string, string | undefined>> = typeof process === 'undefined'
    ? {}
    : process.env,
  manifestToolSet?: string,
): boolean {
  if (explicit !== undefined) return explicit === 'ai-native';
  const fromEnv = env[AI_NATIVE_TOOL_SET_ENV];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv === 'ai-native';
  return manifestToolSet === 'ai-native';
}
