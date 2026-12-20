/**
 * AI-Native resident tool table (16 static core tools across 5 layers; blueprint §2.3 with the
 * coordinator's adjustments: `live.act` includes `migrate`/`naturalize`, `trade.act` includes
 * `intertown_buy`/`intertown_sell`).
 *
 * Byte-identity contract:
 * - Every lifecycle stage (first wake, continuation, L1/L2 compaction, closing, sleep consolidation,
 *   migrant light session) sends this exact same 16-tool JSON array.
 * - Zero handles (`[hxxxxxx]`), zero `expectedRevision`/`offerRevision`, zero `look`/`do`/`town`/
 *   `org`/`read_guide`, zero OFF-branch parameters. Only `recall` keeps `offset`/`limit`.
 * - Every tool has 2 to 7 flat properties and `additionalProperties: false`.
 *
 * Cross-layer dispatch contract (Line 2 <-> Line 3):
 * - Locally handled in Residents (3 tools): `recall`, `remember`, `wait`.
 * - Forwarded verbatim to Worker `ai.<toolName>` capabilities (13 tools):
 *   `ai.query`, `ai.go`, `ai.live`, `ai.habit`, `ai.say`, `ai.pay`, `ai.trade`,
 *   `ai.propose`, `ai.respond`, `ai.business`, `ai.property`, `ai.bank`, `ai.gov`.
 */
import { randomUUID } from 'node:crypto';
import type { ChatTool } from '@aivilization/llm';
import {
  AI_NATIVE_FEEDBACK_TOOL,
  FEEDBACK_KINDS,
  FEEDBACK_SUGGESTION_MAX_LEN,
  FEEDBACK_TARGET_MAX_LEN,
  FEEDBACK_WHAT_MAX_LEN,
  isFeedbackKind,
  RESIDENT_FEEDBACK_TOOL_NAME,
  type ResidentFeedbackSession,
} from './residentFeedback';
import type { ResidentMemorySession } from './memory/memorySession';
import type { TownConnection } from './townConnection';
import type { ResidentAgentInvoke, ResidentAgentToolOutcome } from './residentAgentTools';

export const AI_NATIVE_TOOL_SET = 'ai-native' as const;
export const RESIDENT_TOOL_SET_ENV = 'AIVILIZATION_RESIDENT_TOOL_SET';

export type ResidentToolSet = 'gen2' | 'ai-native' | undefined;

/**
 * Resolve the active resident tool set from explicit driver configuration or env var.
 * Existing saves without the flag keep their legacy tool set for replay compatibility.
 */
export function resolveResidentToolSet(
  explicit?: string,
  env: Readonly<Record<string, string | undefined>> = typeof process === 'undefined'
    ? {}
    : process.env,
): ResidentToolSet {
  const candidate = explicit ?? env[RESIDENT_TOOL_SET_ENV];
  if (candidate === AI_NATIVE_TOOL_SET) return AI_NATIVE_TOOL_SET;
  if (candidate === 'gen2') return 'gen2';
  return undefined;
}

const obj = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

/** Static 5-layer, 16-tool AI-Native resident interface. */
export const AI_NATIVE_RESIDENT_TOOLS: readonly ChatTool[] = [
  // L1: Perception & Memory
  {
    name: 'query',
    description:
      'Read a complete structured table (no paging truncation). Topics: market, jobs, business, property, gov, bank, agreements, messages, board, people, places, utilities, online, calendar, ledger.',
    parameters: obj(
      {
        topic: {
          type: 'string',
          enum: [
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
          ],
        },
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
  },
  {
    name: 'recall',
    description:
      'Search your personal memory archive (episodes, diary notes, milestones, peer facts). The only tool with offset/limit.',
    parameters: obj({
      query: { type: 'string', maxLength: 200 },
      person: { type: 'string', maxLength: 96 },
      place: { type: 'string', maxLength: 96 },
      about: { type: 'string', maxLength: 96 },
      provenance: { type: 'string', enum: ['witnessed', 'told', 'hearsay', 'guess'] },
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 30 },
    }),
  },
  {
    name: 'remember',
    description:
      'Append one personal memory line, guess, turning point, intention, or temperament phrase (<=120 chars). Sorted into memory during sleep; never modifies committed facts.',
    parameters: obj({
      text: { type: 'string', maxLength: 120 },
      about: { type: 'string', maxLength: 96 },
      when: { type: 'string', maxLength: 60, description: 'Reminder time (e.g. 明天 8:00) or cue' },
      kind: {
        type: 'string',
        enum: ['note', 'guess', 'turning_point', 'intention', 'temperament'],
      },
      ref: {
        type: 'string',
        maxLength: 120,
        description: 'supersedes J#/E#, intentionId, or temperament dimension',
      },
      horizon: { type: 'string', enum: ['now', 'short', 'medium', 'long'] },
      status: { type: 'string', enum: ['active', 'shelved', 'achieved', 'failed', 'abandoned'] },
    }),
  },

  // L2: Body & Daily Routine
  {
    name: 'go',
    description:
      "Move to a place ID/name or to a resident's current location. auto uses your ebike if available, else walks <=30 min, else takes the bus.",
    parameters: obj(
      {
        to: { type: 'string', maxLength: 96 },
        how: { type: 'string', enum: ['auto', 'walk', 'ebike', 'transit'] },
        maxFareYuan: { type: 'number', minimum: 0 },
      },
      ['to'],
    ),
  },
  {
    name: 'live',
    description:
      'Personal daily actions: eat, consume, sleep, wake, doctor, study, exam, work, stop, play, repair, outwork_depart/leave/return/stay, home_move, home_leave, utility_connect, migrate, naturalize.',
    parameters: obj(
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
            'Sub-action when needed (e.g. join/open/leave for play; metered/flat for utility_connect)',
        },
      },
      ['act'],
    ),
  },
  {
    name: 'habit',
    description:
      'Set or change a declarative daily habit (eat, sleep, commute-work, buy). Setting an existing kind+target updates it in place; no revision needed.',
    parameters: obj(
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
  },
  {
    name: 'wait',
    description:
      'End this wake and choose when to wake next (omit until to wake on the next event). summary is one sentence saying where you stopped (<=80 chars).',
    parameters: obj(
      {
        until: {
          type: 'string',
          maxLength: 40,
          description: 'e.g. 明天 07:00 or 第 6 天 08:30',
        },
        summary: { type: 'string', maxLength: 80 },
      },
      ['summary'],
    ),
  },

  // L3: Social & Commerce
  {
    name: 'say',
    description:
      'Speak in person, send a private/group message, post/edit/delete on a plaza board, post/withdraw a notice, attach a review, or exchange contacts.',
    parameters: obj(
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
  },
  {
    name: 'pay',
    description:
      'Universal transfer of money (元) to a resident, enterprise (enterprise:<id>), or public account (public); or hand goods in person.',
    parameters: obj(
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
  },
  {
    name: 'trade',
    description:
      'Core commerce: buy local counter/stall/secondhand, list/reprice/withdraw offers, market-day stall, import/export at outside port, intertown trading, online shopping/pickup/deliver/return, and order delivery/confirm/refund. Zero revisions.',
    parameters: obj(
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
  },
  {
    name: 'propose',
    description:
      'Propose a two-party agreement or service order: loan, secured-loan, mortgage, sale, credit-sale, hire, shift, employ, apply-job, meet, promise, iou, marriage, service-order.',
    parameters: obj(
      {
        to: { type: 'string', maxLength: 96 },
        template: { type: 'string', maxLength: 48 },
        text: { type: 'string', maxLength: 1000 },
        values: {
          type: 'object',
          description:
            'Template fields in 元 and local times (amount, repay, due, wage, commodity, quantity, place)',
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
  },
  {
    name: 'respond',
    description: 'Respond to a pending agreement (A12), obligation (A12.2), or service order.',
    parameters: obj(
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
  },

  // L4: Business & Property
  {
    name: 'business',
    description:
      'Core enterprise management: found/close, set_policy (prices, target shelves/stock, max buy price, auto-restock), set_line, post_job, layoff, apply_job, join/leave, claim_wage, fund, dividend.',
    parameters: obj(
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
        quantity: { type: 'number', minimum: 0, description: 'Open job slots' },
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
  },
  {
    name: 'property',
    description:
      'Land grants, development permits, turnkey construction (buys local materials first, fills shortages from outside port within budget), completion, housing upgrade, sale/lien/release/lease.',
    parameters: obj(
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
  },

  // L5: Finance & Public Law
  {
    name: 'bank',
    description:
      'Public bank and commercial bank core actions: deposit, withdraw, borrow, repay, account_open, transfer, term_open, term_close, rates_post, loan_offer, loan_accept, deposit_lock/release/settle.',
    parameters: obj(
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
        bankId: { type: 'string', maxLength: 96, description: 'Omit for public bank' },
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
  },
  {
    name: 'gov',
    description:
      'Lean local governance and court cases: stand, withdraw_candidacy, elect, vote, propose, object, decree, petition_remove, petition_overturn, tax_pay, public_spend, case_file, case_answer, case_rule, case_withdraw.',
    parameters: obj(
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
  },
];

/** The 3 tools handled locally in Residents (never sent as `ai.*`). */
export const AI_NATIVE_LOCAL_TOOLS: ReadonlySet<string> = new Set(['recall', 'remember', 'wait']);

/** The 13 tools forwarded verbatim to Worker `ai.<toolName>` capabilities. */
export const AI_NATIVE_WORKER_TOOLS: ReadonlySet<string> = new Set([
  'query',
  'go',
  'live',
  'habit',
  'say',
  'pay',
  'trade',
  'propose',
  'respond',
  'business',
  'property',
  'bank',
  'gov',
]);

export const AI_NATIVE_TOOL_NAMES: ReadonlySet<string> = new Set(
  AI_NATIVE_RESIDENT_TOOLS.map((tool) => tool.name),
);

/** Debug-phase 17-tool AI-Native surface (pure 16 core tools + local `feedback` box). */
export const AI_NATIVE_RESIDENT_TOOLS_DEBUG: readonly ChatTool[] = [
  ...AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_FEEDBACK_TOOL,
];

/** The 4 tools handled locally in Residents when debug feedback is enabled. */
export const AI_NATIVE_DEBUG_LOCAL_TOOLS: ReadonlySet<string> = new Set([
  ...AI_NATIVE_LOCAL_TOOLS,
  RESIDENT_FEEDBACK_TOOL_NAME,
]);

export const AI_NATIVE_DEBUG_TOOL_NAMES: ReadonlySet<string> = new Set(
  AI_NATIVE_RESIDENT_TOOLS_DEBUG.map((tool) => tool.name),
);

/** Mutating AI-Native tools (used by memory logs to record committed acts). */
export const AI_NATIVE_MUTATING_TOOLS: ReadonlySet<string> = new Set([
  'go',
  'live',
  'habit',
  'say',
  'pay',
  'trade',
  'propose',
  'respond',
  'business',
  'property',
  'bank',
  'gov',
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const aiErr = (
  error: string,
  message: string,
  next: string,
  extra: Record<string, unknown> = {},
): ResidentAgentToolOutcome => ({
  ok: false,
  content: JSON.stringify({ ok: false, error, message, next, ...extra }),
});

/**
 * Deterministically normalize natural `horizon` aliases onto the closed enum
 * `now | short | medium | long` without modifying the static tool schema.
 */
function normalizeIntentionHorizon(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const key = raw.trim().toLowerCase().replace(/\s+/gu, '_');
  if (
    ['now', 'right_now', 'right-now', 'immediate', '当下', '现在', '立刻', '马上'].includes(key)
  ) {
    return 'now';
  }
  if (
    [
      'short',
      'short_term',
      'short-term',
      'today',
      'daily',
      'tomorrow',
      '短期',
      '近期',
      '今天',
      '明天',
    ].includes(key)
  ) {
    return 'short';
  }
  if (
    [
      'medium',
      'mid',
      'mid_term',
      'mid-term',
      'medium_term',
      'medium-term',
      'weekly',
      '中期',
      '本周',
    ].includes(key)
  ) {
    return 'medium';
  }
  if (['long', 'long_term', 'long-term', 'life', '长期', '长远'].includes(key)) {
    return 'long';
  }
  return raw;
}

/**
 * Adapt AI-Native `remember` flat parameters onto the local `ResidentMemorySession.remember` shape
 * without changing `memorySession.ts`.
 */
function adaptRememberArgs(args: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const kind = str(args.kind);
  const text = str(args.text);
  const about = str(args.about);
  const when = str(args.when);
  const ref = str(args.ref);
  const horizonRaw = str(args.horizon);
  const status = str(args.status);

  if (kind === 'intention') {
    // Normalize common aliases; when creating a new intention with omitted horizon, default to 'short'.
    const horizon =
      normalizeIntentionHorizon(horizonRaw) ?? (ref === undefined ? 'short' : undefined);
    return {
      ...(text === undefined ? {} : { intention: text, text }),
      ...(ref === undefined ? {} : { intentionId: ref }),
      ...(horizon === undefined ? {} : { horizon }),
      ...(status === undefined ? {} : { status }),
      ...(when === undefined ? {} : { cueTime: when }),
      ...(about === undefined ? {} : { cueOpportunity: about }),
    };
  }
  if (kind === 'temperament') {
    return {
      ...(ref !== undefined && text !== undefined
        ? { temperament: { dimension: ref, wording: text } }
        : {
            ...(ref === undefined ? {} : { temperamentDimension: ref }),
            ...(text === undefined ? {} : { temperamentWording: text }),
          }),
    };
  }
  return {
    ...(text === undefined ? {} : { text }),
    ...(about === undefined ? {} : { about }),
    ...(when === undefined ? {} : { when }),
    ...(kind === 'guess' ? { stance: 'guess' } : {}),
    ...(kind === 'turning_point' ? { turningPoint: true } : {}),
    ...(ref === undefined ? {} : { supersedes: ref }),
  };
}

/**
 * Execute one AI-Native tool call under the exact Line 2 <-> Line 3 contract:
 * - `recall` / `remember` run locally on `memory`.
 * - `wait` maps to `schedule.wait`.
 * - The remaining 13 tools forward verbatim to Worker capability `ai.<toolName>` and pass back
 *   the Worker's `AiToolOk<T> | AiToolErr` JSON verbatim.
 */
export async function executeAiNativeTool(
  name: string,
  args: Readonly<Record<string, unknown>>,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
  memory?: ResidentMemorySession,
  options?: {
    readonly debugFeedback?: boolean;
    readonly feedback?: ResidentFeedbackSession;
  },
): Promise<ResidentAgentToolOutcome> {
  const feedbackEnabled = options?.feedback !== undefined || options?.debugFeedback === true;
  if (name === RESIDENT_FEEDBACK_TOOL_NAME && feedbackEnabled) {
    const kind = args.kind;
    if (!isFeedbackKind(kind)) {
      return aiErr(
        'invalid-feedback-kind',
        `feedback.kind 必须是 ${FEEDBACK_KINDS.join(' / ')} 之一。`,
        '请指定正确的 kind 后再记录。',
      );
    }
    const rawWhat = str(args.what);
    if (rawWhat === undefined) {
      return aiErr(
        'invalid-feedback-what',
        'feedback.what 不能为空。',
        '请用简短的话写明想做什么以及哪里不合理、缺入口、别扭或卡住。',
      );
    }
    if (args.target !== undefined && typeof args.target !== 'string') {
      return aiErr(
        'invalid-feedback-target',
        'feedback.target 必须是字符串。',
        '请省略或填入短标签。',
      );
    }
    if (args.suggestion !== undefined && typeof args.suggestion !== 'string') {
      return aiErr(
        'invalid-feedback-suggestion',
        'feedback.suggestion 必须是字符串。',
        '请省略或填入简短建议。',
      );
    }
    const target = (str(args.target) ?? 'general').slice(0, FEEDBACK_TARGET_MAX_LEN);
    const what = rawWhat.slice(0, FEEDBACK_WHAT_MAX_LEN);
    const rawSuggestion = str(args.suggestion);
    const suggestion =
      rawSuggestion === undefined ? undefined : rawSuggestion.slice(0, FEEDBACK_SUGGESTION_MAX_LEN);
    if (options?.feedback === undefined) {
      return {
        ok: true,
        content: JSON.stringify({
          ok: true,
          recorded: false,
          note: '调试反馈未挂载落盘通道，本次仅作确认。',
        }),
      };
    }
    const saved = options.feedback.record({
      kind,
      target,
      what,
      ...(suggestion === undefined ? {} : { suggestion }),
    });
    if (!saved.recorded) {
      return {
        ok: true,
        content: JSON.stringify({
          ok: true,
          recorded: false,
          note: '本轮反馈已收悉，请继续其他行动或 wait 结束本轮',
        }),
      };
    }
    return {
      ok: true,
      content: JSON.stringify({
        ok: true,
        recorded: true,
        message: '已记录，感谢反馈；可继续当前计划或调用 wait。',
      }),
    };
  }

  if (!AI_NATIVE_TOOL_NAMES.has(name)) {
    return aiErr(
      `unknown-tool:${name}`,
      `没有名为 ${name} 的工具。`,
      feedbackEnabled
        ? '请改用 16 个核心工具或 feedback：query / recall / remember / go / live / habit / wait / say / pay / trade / propose / respond / business / property / bank / gov / feedback。'
        : '请改用 16 个核心工具之一：query / recall / remember / go / live / habit / wait / say / pay / trade / propose / respond / business / property / bank / gov。',
    );
  }

  if (name === 'recall') {
    if (memory === undefined) {
      return aiErr(
        'memory-session-unavailable',
        '当前会话没有挂载个人记忆库，无法执行 recall。',
        '如需查当前事实，改用 query({topic:"..."})。',
      );
    }
    return memory.recall(args);
  }

  if (name === 'remember') {
    if (memory === undefined) {
      return aiErr(
        'memory-session-unavailable',
        '当前会话没有挂载个人记忆库，无法执行 remember。',
        '如需记录待办，可在 wait({summary:"..."}) 里写明下一步。',
      );
    }
    return memory.remember(adaptRememberArgs(args), connection, invoke);
  }

  if (name === 'wait') {
    const summary = str(args.summary) ?? '';
    const until = str(args.until);
    const waitArgs = { summary, untilTime: until ?? '1 天后' };
    const reached = { capability: 'schedule.wait', arguments: waitArgs };
    try {
      const result = await invoke(
        { name: 'schedule.wait', arguments: waitArgs, requestId: randomUUID() },
        connection,
      );
      if (!isObject(result)) {
        return {
          ...reached,
          ...aiErr(
            'invalid-response',
            'wait 未收到有效回执。',
            '请稍后重试 wait({summary:"..."})。',
          ),
        };
      }
      return {
        ...reached,
        ok: result.ok === true,
        content: JSON.stringify(result),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'transport-error';
      return {
        ...reached,
        ...aiErr(message, `wait 发送失败：${message}`, '请检查状态后再决定是否重新调用 wait。', {
          outcome: 'unknown-check-before-retrying',
        }),
      };
    }
  }

  // Forward the 13 core tools verbatim to Worker `ai.<toolName>`.
  const capability = `ai.${name}`;
  const reached = { capability, arguments: args };
  try {
    const result = await invoke(
      { name: capability, arguments: args, requestId: randomUUID() },
      connection,
    );
    if (!isObject(result)) {
      return {
        ...reached,
        ...aiErr(
          'invalid-response',
          `${name} 未收到有效 JSON 回执。`,
          `可先用 query 核对当前状态，再决定是否重调 ${name}。`,
        ),
      };
    }
    return {
      ...reached,
      ok: result.ok === true,
      content: JSON.stringify(result),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'transport-error';
    return {
      ...reached,
      ...aiErr(
        message,
        `${name} 请求失败：${message}`,
        '请先用 query 核对结果是否已生效，再决定是否重试。',
        { outcome: 'unknown-check-before-retrying' },
      ),
    };
  }
}
