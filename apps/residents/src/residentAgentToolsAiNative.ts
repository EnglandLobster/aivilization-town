/**
 * Coding-Agent-Native Resident Tool Harness v2 (`ai-native-v2`).
 *
 * Built from first principles on the six-harness teardown (OpenCode v2, Claude Code 2.1.333,
 * Codex CLI, Kimi Code v2, Qwen-Code + XML `chat_template.jinja`, DeepSeek Harness + DSML,
 * MiniMax Code M3):
 * 1. 26 cohesive `snake_case` core tools (27 with debug `submit_feedback`), 100% `snake_case`
 *    parameters, zero bare `type: "object"` black holes, strict `additionalProperties: false`
 *    at EVERY level, exact `required` arrays, dedicated semantic parameter names.
 * 2. Coercion-tolerant argument normalization (numeric/boolean strings, empty/null optional strip).
 * 3. Double-nested JSON unwrapped into crisp plain-text / compact TSV receipts + `<system>` footer.
 * 4. Single-source-of-truth tool & parameter `description` prose (Say Each Fact Once).
 * 5. Zero edits needed in `packages/world`, `packages/content`, or `apps/worker`: cleanly adapts
 *    every v2 call onto existing local memory/schedule or Worker `ai.*` capabilities.
 */
import { randomUUID } from 'node:crypto';
import type { ChatTool } from '@aivilization/llm';
import {
  FEEDBACK_KINDS,
  FEEDBACK_SUGGESTION_MAX_LEN,
  FEEDBACK_TARGET_MAX_LEN,
  FEEDBACK_WHAT_MAX_LEN,
  isFeedbackKind,
  type ResidentFeedbackSession,
} from './residentFeedback';
import type { ResidentMemorySession } from './memory/memorySession';
import type { TownConnection } from './townConnection';
import type { ResidentAgentInvoke, ResidentAgentToolOutcome } from './residentAgentTools';
import {
  formatLocalErrorV2,
  formatLocalReceiptV2,
  formatWorkerReceiptV2,
} from './residentAgentReceipt';

export const AI_NATIVE_TOOL_SET = 'ai-native' as const;
export const RESIDENT_TOOL_SET_ENV = 'AIVILIZATION_RESIDENT_TOOL_SET';
export const AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME = 'submit_feedback' as const;

export type ResidentToolSet = 'gen2' | 'ai-native' | undefined;

/**
 * Resolve the active resident tool set from explicit driver configuration or env var.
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

const strictObj = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const SKU_ITEM_SCHEMA = strictObj(
  {
    commodity: { type: 'string', minLength: 1, maxLength: 64, description: 'Commodity name' },
    retail_price_yuan: { type: 'number', minimum: 0.01, description: 'Shelf unit price in 元' },
    target_shelf: { type: 'number', minimum: 0, description: 'Target quantity kept on shelf' },
    target_stock: { type: 'number', minimum: 0, description: 'Target warehouse stock level' },
    max_buy_price_yuan: {
      type: 'number',
      minimum: 0.01,
      description: 'Max unit restock price in 元',
    },
  },
  ['commodity'],
);

const REMEDY_ITEM_SCHEMA = strictObj(
  {
    kind: {
      type: 'string',
      enum: ['dismiss', 'transfer', 'discharge', 'judgment-obligation'],
      description: 'Ruling remedy kind',
    },
    from_id: { type: 'string', maxLength: 96, description: 'Payer resident/enterprise ID' },
    to_id: { type: 'string', maxLength: 96, description: 'Payee resident/enterprise ID' },
    amount_yuan: { type: 'number', minimum: 0, description: 'Monetary amount in 元' },
    obligation_id: {
      type: 'string',
      maxLength: 96,
      description: 'Target obligation ID (e.g. A12.1)',
    },
    note: { type: 'string', maxLength: 200, description: 'Short remedy memo' },
  },
  ['kind'],
);

/** Static 26-tool Coding-Agent-native resident surface (`ai-native`). */
export const AI_NATIVE_RESIDENT_TOOLS: readonly ChatTool[] = [
  // L1: Perception & Memory
  {
    name: 'query_table',
    description:
      'Read a complete town table (compact TSV, zero paging truncation). Use before acting when prices, IDs, candidates, or orders are unknown.',
    parameters: strictObj(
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
          description: 'Table to read',
        },
        scope: {
          type: 'string',
          enum: ['all', 'mine', 'open'],
          description: 'Default all; mine=your records; open=currently actionable items',
        },
        side: {
          type: 'string',
          enum: ['all', 'buy', 'sell'],
          description: 'Market side filter (market topic only)',
        },
        place_id: {
          type: 'string',
          maxLength: 96,
          description: 'Optional place ID or name filter',
        },
        filter_target: {
          type: 'string',
          maxLength: 120,
          description:
            'Optional commodity, firm ID/name, parcel ID, board ID, case ID, or resident ID/name',
        },
      },
      ['topic'],
    ),
  },
  {
    name: 'recall_memory',
    description:
      'Search your personal memory archive (episodes, diary notes, peer facts). Use offset/limit only when browsing more pages. Does not return live town tables; use query_table for current prices/IDs.',
    parameters: strictObj({
      query: { type: 'string', maxLength: 200, description: 'Keyword or phrase to search' },
      person: { type: 'string', maxLength: 96, description: 'Filter by resident ID or name' },
      place_id: { type: 'string', maxLength: 96, description: 'Filter by place ID or name' },
      about: {
        type: 'string',
        maxLength: 96,
        description: 'Filter by topic or agreement/entity ID',
      },
      provenance: {
        type: 'string',
        enum: ['witnessed', 'told', 'hearsay', 'guess'],
        description: 'Filter by how you learned it',
      },
      offset: { type: 'integer', minimum: 0, description: 'Start row (default 0)' },
      limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Max rows (default 10)' },
    }),
  },
  {
    name: 'remember_note',
    description:
      'Save one personal memory line, guess, turning point, intention, or temperament phrase. Never modifies town money, goods, or agreements.',
    parameters: strictObj(
      {
        text: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description: 'Non-empty note text (<=120 chars)',
        },
        kind: {
          type: 'string',
          enum: ['note', 'guess', 'turning_point', 'intention', 'temperament'],
          description: 'Default note',
        },
        about: {
          type: 'string',
          maxLength: 96,
          description: 'Related person, firm, place, or topic',
        },
        when: {
          type: 'string',
          maxLength: 60,
          description: 'Reminder time (e.g. 明天 08:00) or opportunity cue',
        },
        ref_id: {
          type: 'string',
          maxLength: 120,
          description: 'Supersedes J#/E#, intention ID, or temperament dimension',
        },
        horizon: {
          type: 'string',
          enum: ['now', 'short', 'medium', 'long'],
          description: 'Intention time horizon (default short for new intentions)',
        },
        status: {
          type: 'string',
          enum: ['active', 'shelved', 'achieved', 'failed', 'abandoned'],
          description: 'Intention status update',
        },
      },
      ['text'],
    ),
  },

  // L2: Body & Daily Routine
  {
    name: 'go_to',
    description:
      "Move to a place ID/name or to a resident's current location. auto rides your ebike if owned, else walks <=30 min, else takes transit.",
    parameters: strictObj(
      {
        destination: {
          type: 'string',
          minLength: 1,
          maxLength: 96,
          description: 'Place ID/name, firm ID/name, or resident ID/name',
        },
        mode: {
          type: 'string',
          enum: ['auto', 'walk', 'ebike', 'transit'],
          description: 'Travel mode (default auto)',
        },
        max_fare_yuan: { type: 'number', minimum: 0, description: 'Max transit fare in 元' },
      },
      ['destination'],
    ),
  },
  {
    name: 'eat_or_use',
    description: 'Eat food/meal/drink or consume a durable/medicine item from your inventory.',
    parameters: strictObj(
      {
        item: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description: 'Food, meal, drink, or medicine name in inventory',
        },
        quantity: { type: 'number', minimum: 0.01, description: 'Servings or units (default 1)' },
        use_mode: {
          type: 'string',
          enum: ['eat', 'consume'],
          description: 'Default eat; use consume for non-food durable/utility items',
        },
      },
      ['item'],
    ),
  },
  {
    name: 'sleep_or_rest',
    description: 'Sleep, wake up, join/open/leave leisure activity, or repair a tool batch.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['sleep', 'wake', 'play', 'repair'],
          description: 'Rest or maintenance action',
        },
        hours: { type: 'number', minimum: 0, description: 'Duration in hours (sleep/play)' },
        target_item: {
          type: 'string',
          maxLength: 120,
          description: 'Activity ID (play) or tool batch ID (repair)',
        },
        play_action: {
          type: 'string',
          enum: ['join', 'open', 'leave'],
          description: 'Sub-action for play only',
        },
      },
      ['action'],
    ),
  },
  {
    name: 'health_or_study',
    description: 'See a doctor when ill, study a subject/recipe, or sit an exam.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['doctor', 'study', 'exam'],
          description: 'Health or education action',
        },
        subject_or_level: {
          type: 'string',
          maxLength: 120,
          description: 'Subject, recipe, or exam level',
        },
        hours: { type: 'number', minimum: 0, description: 'Study hours' },
        place_id: { type: 'string', maxLength: 96, description: 'Clinic or school place ID/name' },
      },
      ['action'],
    ),
  },
  {
    name: 'work_shift',
    description:
      'Start working a shift/recipe at your workplace or stop your current activity. Use outwork_trip for out-of-town jobs instead.',
    parameters: strictObj(
      {
        action: { type: 'string', enum: ['start', 'stop'], description: 'Start or stop working' },
        firm_id: { type: 'string', maxLength: 96, description: 'Workplace/firm ID or name' },
        recipe_id: {
          type: 'string',
          maxLength: 120,
          description: 'Optional recipe or production line ID',
        },
        hours: { type: 'number', minimum: 0, description: 'Shift duration in hours' },
      },
      ['action'],
    ),
  },
  {
    name: 'outwork_trip',
    description:
      'Depart for, return from, or leave an out-of-town work trip. To continue working while away, simply call wait_until (no stay action needed); return settles pro-rata earned days.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['depart', 'return', 'leave'],
          description: 'Out-of-town trip action',
        },
        destination_id: {
          type: 'string',
          maxLength: 96,
          description: 'Destination town/site ID (depart)',
        },
      },
      ['action'],
    ),
  },
  {
    name: 'manage_habit',
    description:
      'Create, update in place, pause, resume, cancel, or confirm a declarative daily habit (eat, sleep, commute-work, buy).',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['set', 'pause', 'resume', 'cancel', 'confirm'],
          description: 'Habit action',
        },
        kind: {
          type: 'string',
          enum: ['sleep', 'eat', 'commute-work', 'buy'],
          description: 'Habit kind (required when action=set)',
        },
        target: {
          type: 'string',
          maxLength: 96,
          description: 'Habit ID (pause/resume/cancel/confirm) or food/good/place (set)',
        },
        at_time: { type: 'string', maxLength: 20, description: 'Start time HH:MM' },
        until_time: { type: 'string', maxLength: 20, description: 'End time HH:MM' },
        below_threshold: {
          type: 'number',
          minimum: 0,
          description:
            'Satiety threshold for eat (default 40) or stock threshold for buy (default 1)',
        },
        max_price_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Max unit price in 元 for buy habit',
        },
      },
      ['action'],
    ),
  },
  {
    name: 'wait_until',
    description:
      'End this wake and choose when to wake next. Omit until_time to wake on the next event. summary is your brief Chinese handoff to your next wake.',
    parameters: strictObj(
      {
        summary: {
          type: 'string',
          minLength: 1,
          maxLength: 80,
          description: 'One short Chinese sentence saying where you stopped (<=80 chars)',
        },
        until_time: {
          type: 'string',
          maxLength: 40,
          description: 'Optional wake time, e.g. 明天 07:00 or 第 6 天 08:30',
        },
      },
      ['summary'],
    ),
  },

  // L3: Social & Commerce
  {
    name: 'speak_or_post',
    description:
      'Speak in person, send private/group messages, post/edit/delete on a plaza board, manage notices, attach reviews, or exchange contacts.',
    parameters: strictObj(
      {
        text: {
          type: 'string',
          minLength: 1,
          maxLength: 2000,
          description: 'Message, post, or review text',
        },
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
          description: 'Default talk',
        },
        to_person: {
          type: 'string',
          maxLength: 200,
          description:
            "Resident ID(s)/name(s) comma-separated, 'here', 'group:<id>', or 'board:<spaceId>'",
        },
        title: { type: 'string', maxLength: 120, description: 'Post/notice/group title' },
        reply_to_id: {
          type: 'string',
          maxLength: 120,
          description: 'Post ID or record ID being replied to/reviewed',
        },
        target_firm_id: {
          type: 'string',
          maxLength: 96,
          description: 'Optional firm ID when posting a review/notice',
        },
      },
      ['text'],
    ),
  },
  {
    name: 'transfer_pay',
    description:
      'Direct one-way transfer of money (元) to a resident, enterprise (enterprise:<id>), or public account (public); or hand goods in person. Use market_buy to purchase from offers.',
    parameters: strictObj(
      {
        to_account: {
          type: 'string',
          minLength: 1,
          maxLength: 96,
          description: 'Resident ID/name, enterprise:<id>, or public',
        },
        amount_yuan: { type: 'number', minimum: 0.01, description: 'Money amount in 元' },
        commodity: {
          type: 'string',
          maxLength: 64,
          description: 'Goods name when handing goods in person',
        },
        quantity: { type: 'number', minimum: 0.01, description: 'Goods quantity' },
        purpose: {
          type: 'string',
          maxLength: 160,
          description:
            'family|gift|debt|goods|wages|remittance|rent|medical|fee|other + optional note',
        },
      },
      ['to_account'],
    ),
  },
  {
    name: 'market_buy',
    description:
      'Buy from a local counter/stall/offer ID, or place an online order (online=true). To import from the outside port or trade with another town, use port_or_intertown_trade.',
    parameters: strictObj(
      {
        item_or_offer_id: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description: 'Commodity name or offer ID',
        },
        quantity: { type: 'number', minimum: 0.01, description: 'Units to buy (default 1)' },
        max_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Buyer max unit price ceiling in 元',
        },
        place_id: { type: 'string', maxLength: 96, description: 'Optional shop/place ID or name' },
        as_enterprise_id: {
          type: 'string',
          maxLength: 96,
          description: 'Buy on behalf of this enterprise ID',
        },
        online: {
          type: 'boolean',
          description: 'Set true to place an online order instead of buying locally',
        },
      },
      ['item_or_offer_id'],
    ),
  },
  {
    name: 'market_sell',
    description:
      'List an offer for sale, reprice or withdraw an existing offer, or run a market-day stall.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['list', 'reprice', 'withdraw', 'stall'],
          description: 'Sell-side market action',
        },
        commodity: { type: 'string', maxLength: 120, description: 'Commodity name (list/stall)' },
        offer_id: {
          type: 'string',
          maxLength: 120,
          description: 'Existing offer ID (reprice/withdraw)',
        },
        quantity: { type: 'number', minimum: 0.01, description: 'Units to list' },
        unit_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Unit price in 元 (list/reprice)',
        },
        place_id: { type: 'string', maxLength: 96, description: 'Shop/stall place ID or name' },
        as_enterprise_id: {
          type: 'string',
          maxLength: 96,
          description: 'Sell on behalf of this enterprise ID',
        },
      },
      ['action'],
    ),
  },
  {
    name: 'port_or_intertown_trade',
    description: 'Import/export goods at the outside port or trade with partner towns.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['import', 'export', 'intertown_buy', 'intertown_sell'],
          description: 'External or intertown trade action',
        },
        commodity: { type: 'string', minLength: 1, maxLength: 120, description: 'Commodity name' },
        quantity: { type: 'number', minimum: 0.01, description: 'Units to trade' },
        unit_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Price cap (import/buy) or ask price (export/sell) in 元',
        },
        partner_town_id: {
          type: 'string',
          maxLength: 96,
          description: 'Partner town ID (intertown trade)',
        },
        as_enterprise_id: {
          type: 'string',
          maxLength: 96,
          description: 'Trade on behalf of this enterprise ID',
        },
      },
      ['action', 'commodity', 'quantity'],
    ),
  },
  {
    name: 'fulfill_order',
    description:
      'Deliver, confirm receipt, pick up online parcel, accept/complete a delivery gig, refund, or return an online order by exact order_id (or parcel/card ID).',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: [
            'deliver',
            'confirm_receipt',
            'pickup_online',
            'deliver_gig',
            'refund',
            'return_online',
          ],
          description: 'Order fulfillment action',
        },
        order_id: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description: 'Exact order ID (e.g. order-123), parcel ID, or prepaid card ID',
        },
        as_enterprise_id: {
          type: 'string',
          maxLength: 96,
          description: 'Act on behalf of this enterprise ID',
        },
      },
      ['action', 'order_id'],
    ),
  },

  // L4: Enterprise, Agreements & Property
  {
    name: 'job_employment',
    description: 'Apply for a job, join, leave, or claim unpaid wages at an enterprise.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['apply', 'join', 'leave', 'claim_wage'],
          description: 'Employment action',
        },
        firm_id: {
          type: 'string',
          minLength: 1,
          maxLength: 96,
          description: 'Enterprise ID or name',
        },
      },
      ['action', 'firm_id'],
    ),
  },
  {
    name: 'manage_enterprise',
    description:
      'Found or close an enterprise, set production line recipe, post jobs, lay off staff, fund cash, or pay dividends. Use set_shop_policy for prices/auto-restock.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['found', 'close', 'set_line', 'post_job', 'layoff', 'fund', 'dividend'],
          description: 'Enterprise management action',
        },
        firm_id: { type: 'string', maxLength: 96, description: 'Existing enterprise ID or name' },
        firm_name: { type: 'string', maxLength: 96, description: 'New enterprise name (found)' },
        place_id: { type: 'string', maxLength: 96, description: 'Location place ID/name (found)' },
        industry_tag: { type: 'string', maxLength: 64, description: 'Industry tag (found)' },
        recipe_id: { type: 'string', maxLength: 120, description: 'Recipe/line ID (set_line)' },
        employee_id: { type: 'string', maxLength: 96, description: 'Employee ID/name (layoff)' },
        open_slots: { type: 'number', minimum: 0, description: 'Open job slots (post_job)' },
        daily_wage_yuan: { type: 'number', minimum: 0, description: 'Daily wage in 元 (post_job)' },
        amount_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Cash amount in 元 (fund/dividend)',
        },
      },
      ['action'],
    ),
  },
  {
    name: 'set_shop_policy',
    description:
      'Configure enterprise auto-restock policy and retail prices. Pass commodity + price/target fields for a single SKU, or skus[] for multiple SKUs in one call.',
    parameters: strictObj(
      {
        firm_id: {
          type: 'string',
          minLength: 1,
          maxLength: 96,
          description: 'Enterprise ID or name',
        },
        place_id: { type: 'string', maxLength: 96, description: 'Optional shop place ID or name' },
        auto_restock: { type: 'boolean', description: 'Enable/disable automatic restocking' },
        prefer_local: {
          type: 'boolean',
          description: 'Prefer local suppliers before outside port',
        },
        cash_reserve_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Minimum cash reserve kept in 元',
        },
        commodity: { type: 'string', maxLength: 64, description: 'Single-SKU commodity name' },
        retail_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Single-SKU shelf price in 元',
        },
        target_shelf: {
          type: 'number',
          minimum: 0,
          description: 'Single-SKU target shelf quantity',
        },
        target_stock: {
          type: 'number',
          minimum: 0,
          description: 'Single-SKU target stock quantity',
        },
        max_buy_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Single-SKU max restock price in 元',
        },
        skus: {
          type: 'array',
          maxItems: 20,
          items: SKU_ITEM_SCHEMA,
          description: 'Multiple SKU policies updated in one call',
        },
      },
      ['firm_id'],
    ),
  },
  {
    name: 'propose_agreement',
    description:
      'Propose a two-party agreement or service order using flat typed fields (no nested JSON needed).',
    parameters: strictObj(
      {
        to_person: {
          type: 'string',
          minLength: 1,
          maxLength: 96,
          description: 'Counterparty resident ID or name',
        },
        template: {
          type: 'string',
          enum: [
            'loan',
            'secured-loan',
            'mortgage',
            'sale',
            'credit-sale',
            'hire',
            'shift',
            'employ',
            'apply-job',
            'meet',
            'promise',
            'iou',
            'marriage',
            'service-order',
          ],
          description: 'Agreement template',
        },
        text: {
          type: 'string',
          minLength: 1,
          maxLength: 1000,
          description: 'Clear terms written in Chinese',
        },
        amount_yuan: { type: 'number', minimum: 0, description: 'Principal or total price in 元' },
        repay_yuan: { type: 'number', minimum: 0, description: 'Repayment total in 元 (loan/iou)' },
        due_time: {
          type: 'string',
          maxLength: 40,
          description: 'Due time, e.g. 第 7 天 18:00 or 3 天后',
        },
        daily_wage_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Wage in 元 (hire/employ/shift)',
        },
        commodity: {
          type: 'string',
          maxLength: 64,
          description: 'Commodity name (sale/credit-sale)',
        },
        quantity: { type: 'number', minimum: 0.01, description: 'Commodity quantity' },
        place_id: {
          type: 'string',
          maxLength: 96,
          description: 'Place ID/name (meet/employ/service-order)',
        },
        expires_time: {
          type: 'string',
          maxLength: 40,
          description: 'Optional proposal expiry time',
        },
        counter_ref_id: {
          type: 'string',
          maxLength: 40,
          description: 'Existing agreement ID (A-id) this counters',
        },
      },
      ['to_person', 'template', 'text'],
    ),
  },
  {
    name: 'respond_agreement',
    description:
      'Respond to a pending agreement (A12), obligation (A12.2), or service order. Also seamlessly confirms delivered orders (order-xxx).',
    parameters: strictObj(
      {
        ref_id: {
          type: 'string',
          minLength: 1,
          maxLength: 96,
          description: 'Agreement, obligation, or order ID',
        },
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
          description: 'Response action',
        },
        due_time: { type: 'string', maxLength: 40, description: 'New due time (extend only)' },
        to_person: { type: 'string', maxLength: 96, description: 'Assignee ID (assign only)' },
      },
      ['ref_id', 'answer'],
    ),
  },
  {
    name: 'manage_property',
    description:
      'Land grants, permits, turnkey construction (buys local materials first, port fills gaps within max_budget_yuan), completion, housing move/leave/upgrade, utilities, sale, lien, release, and lease.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: [
            'land_grant',
            'permit_apply',
            'permit_decide',
            'build',
            'build_complete',
            'upgrade_home',
            'home_move',
            'home_leave',
            'utility_connect',
            'lease_sign',
            'sell',
            'lien',
            'release',
          ],
          description: 'Property, construction, or housing action',
        },
        parcel_id: {
          type: 'string',
          maxLength: 96,
          description: 'Parcel, property, permit, process, residence, or utility connection ID',
        },
        building_use: {
          type: 'string',
          enum: ['residential', 'commercial', 'mixed-use', 'industrial', 'civic'],
          description: 'Land or building use',
        },
        area_sqm: {
          type: 'number',
          minimum: 1,
          description: 'Floor area in sqm (e.g. 40, 60, 100)',
        },
        spec_or_decision: {
          type: 'string',
          maxLength: 48,
          description:
            'old-brick | new-frame | workshop-shed (build) or grant | refuse (permit_decide)',
        },
        max_budget_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Budget cap, bid, or sale price in 元',
        },
        to_person: {
          type: 'string',
          maxLength: 96,
          description: 'Counterparty ID (grantee/buyer/lender)',
        },
      },
      ['action'],
    ),
  },

  // L5: Finance, Governance & Court
  {
    name: 'bank_account',
    description:
      'Public bank or commercial bank operations: deposit, withdraw, borrow, repay, open account, transfer, term deposits, rate posting, loan offers, and escrow deposits.',
    parameters: strictObj(
      {
        action: {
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
          description: 'Bank action',
        },
        amount_yuan: { type: 'number', minimum: 0.01, description: 'Amount in 元' },
        target_id: {
          type: 'string',
          maxLength: 96,
          description: 'Loan ID, deposit ID, term ID, offer ID, or counterparty ID',
        },
        rate_bps: {
          type: 'number',
          minimum: 0,
          description: 'Interest rate in basis points (e.g. 500 = 5%)',
        },
        term_days: {
          type: 'integer',
          minimum: 1,
          description: 'Term duration in days (term_open/loan_offer)',
        },
        bank_id: { type: 'string', maxLength: 96, description: 'Omit for public town bank' },
      },
      ['action'],
    ),
  },
  {
    name: 'civic_governance',
    description:
      'Public elections, bill votes, decrees, petitions, taxes, public spending, migration, and naturalization. Use vote_election (with office + candidate_id) for elections and vote_bill (with bill_or_target_id + choice) for proposals.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: [
            'stand',
            'withdraw_candidacy',
            'vote_election',
            'propose_bill',
            'vote_bill',
            'object_bill',
            'decree',
            'petition_remove',
            'petition_overturn',
            'tax_pay',
            'public_spend',
            'migrate',
            'naturalize',
          ],
          description: 'Governance action',
        },
        office: {
          type: 'string',
          enum: ['mayor', 'judge'],
          description: 'Public office (stand/withdraw_candidacy/vote_election)',
        },
        candidate_id: {
          type: 'string',
          maxLength: 96,
          description: 'Candidate resident ID/name (required for vote_election)',
        },
        bill_or_target_id: {
          type: 'string',
          maxLength: 120,
          description: 'Proposal ID, office holder ID, recipient ID, or target town ID',
        },
        choice: {
          type: 'string',
          enum: ['yes', 'no'],
          description: 'Ballot choice (vote_bill)',
        },
        amount_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Tax/spend/subsidy/migration cash in 元',
        },
        text: {
          type: 'string',
          maxLength: 1000,
          description: 'Reason, decree memo, or proposal text',
        },
        until_time: { type: 'string', maxLength: 40, description: 'Optional effective-until time' },
      },
      ['action'],
    ),
  },
  {
    name: 'court_case',
    description:
      'File a court dispute, submit an answer, issue a ruling with typed remedies[], or withdraw a case.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['file_case', 'answer_case', 'rule_case', 'withdraw_case'],
          description: 'Court case action',
        },
        target_id: {
          type: 'string',
          minLength: 1,
          maxLength: 120,
          description:
            'Agreement/obligation/respondent ID (file_case) or case ID (answer/rule/withdraw)',
        },
        text: { type: 'string', maxLength: 1000, description: 'Claim, answer, or ruling reason' },
        remedies: {
          type: 'array',
          maxItems: 6,
          items: REMEDY_ITEM_SCHEMA,
          description: 'Typed ruling remedies (rule_case only)',
        },
      },
      ['action', 'target_id'],
    ),
  },
];

/** Debug-phase local feedback tool (`submit_feedback`, snake_case). */
export const AI_NATIVE_FEEDBACK_TOOL: ChatTool = {
  name: AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME,
  description:
    'Debug feedback box: report unreasonable rules, missing capabilities, awkward tools, or stuck states. Zero time/money cost, invisible to other residents.',
  parameters: strictObj(
    {
      kind: {
        type: 'string',
        enum: [...FEEDBACK_KINDS],
        description: 'Feedback category',
      },
      target: {
        type: 'string',
        maxLength: FEEDBACK_TARGET_MAX_LEN,
        description: 'Short tag, e.g. tool name or rule name',
      },
      what: {
        type: 'string',
        minLength: 1,
        maxLength: FEEDBACK_WHAT_MAX_LEN,
        description: 'Non-empty explanation of what felt wrong or stuck',
      },
      suggestion: {
        type: 'string',
        maxLength: FEEDBACK_SUGGESTION_MAX_LEN,
        description: 'Optional concrete improvement suggestion',
      },
    },
    ['kind', 'what'],
  ),
};

export const AI_NATIVE_RESIDENT_TOOLS_DEBUG: readonly ChatTool[] = [
  ...AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_FEEDBACK_TOOL,
];

export const AI_NATIVE_LOCAL_TOOLS: ReadonlySet<string> = new Set([
  'recall_memory',
  'remember_note',
  'wait_until',
]);

export const AI_NATIVE_DEBUG_LOCAL_TOOLS: ReadonlySet<string> = new Set([
  ...AI_NATIVE_LOCAL_TOOLS,
  AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME,
]);

export const AI_NATIVE_TOOL_NAMES: ReadonlySet<string> = new Set(
  AI_NATIVE_RESIDENT_TOOLS.map((t) => t.name),
);

export const AI_NATIVE_DEBUG_TOOL_NAMES: ReadonlySet<string> = new Set(
  AI_NATIVE_RESIDENT_TOOLS_DEBUG.map((t) => t.name),
);

export const AI_NATIVE_WORKER_TOOLS: ReadonlySet<string> = new Set(
  AI_NATIVE_RESIDENT_TOOLS.map((t) => t.name).filter((name) => !AI_NATIVE_LOCAL_TOOLS.has(name)),
);

export const AI_NATIVE_MUTATING_TOOLS: ReadonlySet<string> = new Set(
  AI_NATIVE_RESIDENT_TOOLS.map((t) => t.name).filter(
    (name) => name !== 'query_table' && !AI_NATIVE_LOCAL_TOOLS.has(name),
  ),
);

const TOOL_BY_NAME: ReadonlyMap<string, ChatTool> = new Map(
  AI_NATIVE_RESIDENT_TOOLS_DEBUG.map((t) => [t.name, t]),
);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

const nonEmptyStr = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;

const finiteNum = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

type SchemaLike = {
  readonly type?: string;
  readonly properties?: Readonly<Record<string, SchemaLike>>;
  readonly required?: readonly string[];
  readonly items?: SchemaLike;
};

/**
 * Coercion tolerance (Claude Code `pI/s3` pattern): absorbs minor XML serialization quirks
 * (numeric strings, boolean strings, `"null"`/`"undefined"`/`""` on optional strings, JSON-string
 * arrays) without weakening required validation or types.
 */
function coerceAgainstSchema(
  value: unknown,
  schema: SchemaLike | undefined,
  isRequired: boolean,
): unknown {
  if (schema === undefined) return value;

  if (schema.type === 'string') {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!isRequired && (trimmed === '' || trimmed === 'null' || trimmed === 'undefined')) {
        return undefined;
      }
      return value;
    }
    if ((value === null || value === undefined) && !isRequired) return undefined;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return value;
  }

  if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value === 'number') {
      return schema.type === 'integer' && Number.isFinite(value) ? Math.round(value) : value;
    }
    if (typeof value === 'string') {
      const cleaned = value.trim().replace(/[¥￥,元块]/gu, '');
      if (cleaned === '' || cleaned === 'null' || cleaned === 'undefined') {
        return isRequired ? value : undefined;
      }
      if (/^-?\d+(?:\.\d+)?$/u.test(cleaned)) {
        const num = Number(cleaned);
        if (Number.isFinite(num)) {
          return schema.type === 'integer' ? Math.round(num) : num;
        }
      }
    }
    if ((value === null || value === undefined) && !isRequired) return undefined;
    return value;
  }

  if (schema.type === 'boolean') {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const lower = value.trim().toLowerCase();
      if (lower === 'true' || lower === '1') return true;
      if (lower === 'false' || lower === '0') return false;
      if (!isRequired && (lower === '' || lower === 'null' || lower === 'undefined')) {
        return undefined;
      }
    }
    if ((value === null || value === undefined) && !isRequired) return undefined;
    return value;
  }

  if (schema.type === 'array') {
    let arr: unknown = value;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed === '' && !isRequired) return undefined;
      try {
        arr = JSON.parse(trimmed);
      } catch {
        return value;
      }
    }
    if (!Array.isArray(arr)) return value;
    return arr.map((item) => coerceAgainstSchema(item, schema.items, true));
  }

  if (schema.type === 'object' && schema.properties !== undefined) {
    let obj: unknown = value;
    if (typeof value === 'string') {
      try {
        obj = JSON.parse(value.trim());
      } catch {
        return value;
      }
    }
    if (!isRecord(obj)) return value;
    const reqSet = new Set(schema.required ?? []);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const coerced = coerceAgainstSchema(v, schema.properties[k], reqSet.has(k));
      if (coerced !== undefined) out[k] = coerced;
    }
    return out;
  }

  return value;
}

export function normalizeAiNativeArgs(
  toolName: string,
  rawArgs: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const schema = TOOL_BY_NAME.get(toolName)?.parameters as SchemaLike | undefined;
  const coerced = coerceAgainstSchema(rawArgs, schema, true);
  return isRecord(coerced) ? coerced : { ...rawArgs };
}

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
  if (['long', 'long_term', 'long-term', 'life', '长期', '长远'].includes(key)) return 'long';
  return raw;
}

function adaptV2RememberArgs(args: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const kind = nonEmptyStr(args.kind);
  const text = nonEmptyStr(args.text);
  const about = nonEmptyStr(args.about);
  const when = nonEmptyStr(args.when);
  const ref = nonEmptyStr(args.ref_id);
  const horizonRaw = nonEmptyStr(args.horizon);
  const status = nonEmptyStr(args.status);

  if (kind === 'intention') {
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
 * Pure translation from one normalized v2 tool call onto the underlying Worker capability (`ai.*`)
 * and camelCase args, or a deterministic validation error if required fields are missing.
 */
export function translateV2ToWorkerCall(
  name: string,
  args: Readonly<Record<string, unknown>>,
):
  | { readonly ok: true; readonly capability: string; readonly workerArgs: Record<string, unknown> }
  | { readonly ok: false; readonly outcome: ResidentAgentToolOutcome } {
  const dropUndefined = (obj: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) out[k] = v;
    }
    return out;
  };

  switch (name) {
    case 'query_table': {
      const topic = nonEmptyStr(args.topic);
      if (topic === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-topic',
            'query_table 需要必填参数 topic。',
            '例如 query_table(topic="market")。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.query',
        workerArgs: dropUndefined({
          topic,
          scope: nonEmptyStr(args.scope),
          side: nonEmptyStr(args.side),
          place: nonEmptyStr(args.place_id),
          target: nonEmptyStr(args.filter_target),
        }),
      };
    }

    case 'go_to': {
      const destination = nonEmptyStr(args.destination);
      if (destination === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-destination',
            'go_to 需要必填参数 destination。',
            '例如 go_to(destination="county-market")。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.go',
        workerArgs: dropUndefined({
          to: destination,
          how: nonEmptyStr(args.mode),
          maxFareYuan: finiteNum(args.max_fare_yuan),
        }),
      };
    }

    case 'eat_or_use': {
      const item = nonEmptyStr(args.item);
      if (item === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-item',
            'eat_or_use 需要必填参数 item。',
            '例如 eat_or_use(item="大米饭", quantity=1)。',
          ),
        };
      }
      const act = nonEmptyStr(args.use_mode) === 'consume' ? 'consume' : 'eat';
      return {
        ok: true,
        capability: 'ai.live',
        workerArgs: dropUndefined({
          act,
          target: item,
          quantity: finiteNum(args.quantity),
        }),
      };
    }

    case 'sleep_or_rest': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-action',
            'sleep_or_rest 需要 action（sleep|wake|play|repair）。',
            '例如 sleep_or_rest(action="sleep", hours=8)。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.live',
        workerArgs: dropUndefined({
          act: action,
          quantity: finiteNum(args.hours),
          target: nonEmptyStr(args.target_item),
          note: nonEmptyStr(args.play_action),
        }),
      };
    }

    case 'health_or_study': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-action',
            'health_or_study 需要 action（doctor|study|exam）。',
            '例如 health_or_study(action="doctor")。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.live',
        workerArgs: dropUndefined({
          act: action,
          target: nonEmptyStr(args.subject_or_level),
          quantity: finiteNum(args.hours),
          place: nonEmptyStr(args.place_id),
        }),
      };
    }

    case 'work_shift': {
      const action = nonEmptyStr(args.action);
      if (action !== 'start' && action !== 'stop') {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'invalid-action',
            'work_shift.action 必须是 start 或 stop。',
            '例如 work_shift(action="start", firm_id="firm-1", hours=4)。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.live',
        workerArgs: dropUndefined({
          act: action === 'start' ? 'work' : 'stop',
          target: nonEmptyStr(args.recipe_id) ?? nonEmptyStr(args.firm_id),
          place: nonEmptyStr(args.firm_id),
          quantity: finiteNum(args.hours),
        }),
      };
    }

    case 'outwork_trip': {
      const action = nonEmptyStr(args.action);
      if (action !== 'depart' && action !== 'return' && action !== 'leave') {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'invalid-action',
            'outwork_trip.action 必须是 depart、return 或 leave（继续在外打工直接调 wait_until）。',
            '例如 outwork_trip(action="return")。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.live',
        workerArgs: dropUndefined({
          act: `outwork_${action}`,
          target: nonEmptyStr(args.destination_id),
        }),
      };
    }

    case 'manage_habit': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-action',
            'manage_habit 需要 action（set|pause|resume|cancel|confirm）。',
            '例如 manage_habit(action="set", kind="eat", target="大米饭", below_threshold=40)。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.habit',
        workerArgs: dropUndefined({
          action,
          kind: nonEmptyStr(args.kind),
          target: nonEmptyStr(args.target),
          at: nonEmptyStr(args.at_time),
          until: nonEmptyStr(args.until_time),
          below: finiteNum(args.below_threshold),
          maxPriceYuan: finiteNum(args.max_price_yuan),
        }),
      };
    }

    case 'speak_or_post': {
      const text = nonEmptyStr(args.text);
      if (text === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-text',
            'speak_or_post.text 不能为空。',
            '请提供非空 text 内容后重试。',
          ),
        };
      }
      const replyTo = nonEmptyStr(args.reply_to_id) ?? nonEmptyStr(args.target_firm_id);
      return {
        ok: true,
        capability: 'ai.say',
        workerArgs: dropUndefined({
          text,
          kind: nonEmptyStr(args.kind),
          to: nonEmptyStr(args.to_person),
          title: nonEmptyStr(args.title),
          replyTo,
        }),
      };
    }

    case 'transfer_pay': {
      const toAccount = nonEmptyStr(args.to_account);
      if (toAccount === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-recipient',
            'transfer_pay 需要必填参数 to_account。',
            '例如 transfer_pay(to_account="r2", amount_yuan=20, purpose="debt")。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.pay',
        workerArgs: dropUndefined({
          to: toAccount,
          amountYuan: finiteNum(args.amount_yuan),
          commodity: nonEmptyStr(args.commodity),
          quantity: finiteNum(args.quantity),
          purpose: nonEmptyStr(args.purpose),
        }),
      };
    }

    case 'market_buy': {
      const item = nonEmptyStr(args.item_or_offer_id);
      if (item === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-item',
            'market_buy 需要必填参数 item_or_offer_id。',
            '例如 market_buy(item_or_offer_id="大米", quantity=2)。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.trade',
        workerArgs: dropUndefined({
          act: args.online === true ? 'online_buy' : 'buy',
          item,
          quantity: finiteNum(args.quantity),
          priceYuan: finiteNum(args.max_price_yuan),
          place: nonEmptyStr(args.place_id),
          asEnterpriseId: nonEmptyStr(args.as_enterprise_id),
        }),
      };
    }

    case 'market_sell': {
      const action = nonEmptyStr(args.action);
      const actMap: Record<string, string> = {
        list: 'sell',
        reprice: 'reprice',
        withdraw: 'withdraw',
        stall: 'stall',
      };
      const workerAct = action === undefined ? undefined : actMap[action];
      if (workerAct === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'invalid-action',
            'market_sell.action 必须是 list、reprice、withdraw 或 stall。',
          ),
        };
      }
      const item =
        action === 'reprice' || action === 'withdraw'
          ? (nonEmptyStr(args.offer_id) ?? nonEmptyStr(args.commodity))
          : (nonEmptyStr(args.commodity) ?? nonEmptyStr(args.offer_id));
      return {
        ok: true,
        capability: 'ai.trade',
        workerArgs: dropUndefined({
          act: workerAct,
          item,
          quantity: finiteNum(args.quantity),
          priceYuan: finiteNum(args.unit_price_yuan),
          place: nonEmptyStr(args.place_id),
          asEnterpriseId: nonEmptyStr(args.as_enterprise_id),
        }),
      };
    }

    case 'port_or_intertown_trade': {
      const action = nonEmptyStr(args.action);
      const commodity = nonEmptyStr(args.commodity);
      const quantity = finiteNum(args.quantity);
      if (action === undefined || commodity === undefined || quantity === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-trade-args',
            'port_or_intertown_trade 需要 action、commodity 和 quantity。',
            '例如 port_or_intertown_trade(action="import", commodity="小麦", quantity=10)。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.trade',
        workerArgs: dropUndefined({
          act: action,
          item: commodity,
          quantity,
          priceYuan: finiteNum(args.unit_price_yuan),
          place: nonEmptyStr(args.partner_town_id),
          asEnterpriseId: nonEmptyStr(args.as_enterprise_id),
        }),
      };
    }

    case 'fulfill_order': {
      const action = nonEmptyStr(args.action);
      const orderId = nonEmptyStr(args.order_id);
      const actMap: Record<string, string> = {
        deliver: 'order_deliver',
        confirm_receipt: 'order_confirm',
        pickup_online: 'online_pickup',
        deliver_gig: 'online_deliver',
        refund: 'order_refund',
        return_online: 'online_return',
      };
      const workerAct = action === undefined ? undefined : actMap[action];
      if (workerAct === undefined || orderId === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-order-args',
            'fulfill_order 需要必填参数 action 与 order_id。',
            '例如 fulfill_order(action="deliver", order_id="order-123")。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.trade',
        workerArgs: dropUndefined({
          act: workerAct,
          item: orderId,
          asEnterpriseId: nonEmptyStr(args.as_enterprise_id),
        }),
      };
    }

    case 'job_employment': {
      const action = nonEmptyStr(args.action);
      const firmId = nonEmptyStr(args.firm_id);
      const actMap: Record<string, string> = {
        apply: 'apply_job',
        join: 'join',
        leave: 'leave',
        claim_wage: 'claim_wage',
      };
      const workerAct = action === undefined ? undefined : actMap[action];
      if (workerAct === undefined || firmId === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-job-args',
            'job_employment 需要必填参数 action 与 firm_id。',
            '例如 job_employment(action="apply", firm_id="firm-1")。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.business',
        workerArgs: { act: workerAct, firmId },
      };
    }

    case 'manage_enterprise': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2('missing-action', 'manage_enterprise 需要必填参数 action。'),
        };
      }
      const firmId =
        action === 'found'
          ? (nonEmptyStr(args.firm_name) ?? nonEmptyStr(args.firm_id))
          : (nonEmptyStr(args.firm_id) ?? nonEmptyStr(args.firm_name));
      const target =
        action === 'layoff'
          ? (nonEmptyStr(args.employee_id) ?? nonEmptyStr(args.recipe_id))
          : (nonEmptyStr(args.recipe_id) ?? nonEmptyStr(args.employee_id));
      const amountYuan =
        action === 'post_job'
          ? (finiteNum(args.daily_wage_yuan) ?? finiteNum(args.amount_yuan))
          : (finiteNum(args.amount_yuan) ?? finiteNum(args.daily_wage_yuan));
      const note =
        action === 'found'
          ? (nonEmptyStr(args.place_id) ?? nonEmptyStr(args.industry_tag))
          : (nonEmptyStr(args.industry_tag) ?? nonEmptyStr(args.place_id));
      return {
        ok: true,
        capability: 'ai.business',
        workerArgs: dropUndefined({
          act: action,
          firmId,
          target,
          amountYuan,
          quantity: finiteNum(args.open_slots),
          note,
        }),
      };
    }

    case 'set_shop_policy': {
      const firmId = nonEmptyStr(args.firm_id);
      if (firmId === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-firm',
            'set_shop_policy 需要必填参数 firm_id。',
            '先调用 query_table(topic="business", scope="mine") 查看企业 ID。',
          ),
        };
      }
      const policy: Record<string, unknown> = {};
      if (typeof args.auto_restock === 'boolean') policy.autoRestock = args.auto_restock;
      if (typeof args.prefer_local === 'boolean') policy.preferLocal = args.prefer_local;
      const cashReserve = finiteNum(args.cash_reserve_yuan);
      if (cashReserve !== undefined) policy.cashReserveYuan = cashReserve;
      const placeId = nonEmptyStr(args.place_id);
      if (placeId !== undefined) policy.placeId = placeId;

      const skus: Record<string, Record<string, unknown>> = {};
      const addSku = (entry: {
        commodity?: unknown;
        retail_price_yuan?: unknown;
        target_shelf?: unknown;
        target_stock?: unknown;
        max_buy_price_yuan?: unknown;
      }) => {
        const commodity = nonEmptyStr(entry.commodity);
        if (commodity === undefined) return;
        const spec: Record<string, unknown> = {};
        const rp = finiteNum(entry.retail_price_yuan);
        const ts = finiteNum(entry.target_shelf);
        const tk = finiteNum(entry.target_stock);
        const mb = finiteNum(entry.max_buy_price_yuan);
        if (rp !== undefined) spec.retailPriceYuan = rp;
        if (ts !== undefined) spec.targetShelf = ts;
        if (tk !== undefined) spec.targetStock = tk;
        if (mb !== undefined) spec.maxBuyPriceYuan = mb;
        skus[commodity] = spec;
      };

      // Support flat single-SKU parameters directly (optimal for XML models!)
      if (nonEmptyStr(args.commodity) !== undefined) {
        addSku({
          commodity: args.commodity,
          retail_price_yuan: args.retail_price_yuan,
          target_shelf: args.target_shelf,
          target_stock: args.target_stock,
          max_buy_price_yuan: args.max_buy_price_yuan,
        });
      }
      // Support strictly typed multi-SKU array
      if (Array.isArray(args.skus)) {
        for (const item of args.skus) {
          if (isRecord(item)) addSku(item);
        }
      }
      if (Object.keys(skus).length > 0) policy.skus = skus;

      return {
        ok: true,
        capability: 'ai.business',
        workerArgs: dropUndefined({
          act: 'set_policy',
          firmId,
          target: placeId,
          policy,
        }),
      };
    }

    case 'propose_agreement': {
      const toPerson = nonEmptyStr(args.to_person);
      const template = nonEmptyStr(args.template);
      const text = nonEmptyStr(args.text);
      if (toPerson === undefined || template === undefined || text === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-agreement-args',
            'propose_agreement 需要必填参数 to_person、template 与非空 text。',
            '例如 propose_agreement(to_person="r2", template="loan", text="借200元三天后还210元", amount_yuan=200, repay_yuan=210, due_time="3 天后")。',
          ),
        };
      }
      const values = dropUndefined({
        amount: finiteNum(args.amount_yuan),
        repay: finiteNum(args.repay_yuan),
        due: nonEmptyStr(args.due_time),
        wage: finiteNum(args.daily_wage_yuan),
        commodity: nonEmptyStr(args.commodity),
        quantity: finiteNum(args.quantity),
        place: nonEmptyStr(args.place_id),
      });
      return {
        ok: true,
        capability: 'ai.propose',
        workerArgs: dropUndefined({
          to: toPerson,
          template,
          text,
          values: Object.keys(values).length > 0 ? values : undefined,
          expires: nonEmptyStr(args.expires_time),
          counter: nonEmptyStr(args.counter_ref_id),
        }),
      };
    }

    case 'respond_agreement': {
      const refId = nonEmptyStr(args.ref_id);
      const answer = nonEmptyStr(args.answer);
      if (refId === undefined || answer === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-respond-args',
            'respond_agreement 需要必填参数 ref_id 与 answer。',
            '例如 respond_agreement(ref_id="A12", answer="accept")。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.respond',
        workerArgs: dropUndefined({
          ref: refId,
          answer,
          due: nonEmptyStr(args.due_time),
          to: nonEmptyStr(args.to_person),
        }),
      };
    }

    case 'manage_property': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2('missing-action', 'manage_property 需要必填参数 action。'),
        };
      }
      // Route housing/utility actions cohesively to ai.live
      if (action === 'home_move' || action === 'home_leave' || action === 'utility_connect') {
        return {
          ok: true,
          capability: 'ai.live',
          workerArgs: dropUndefined({
            act: action,
            ...(action === 'home_move'
              ? { place: nonEmptyStr(args.parcel_id) }
              : { target: nonEmptyStr(args.parcel_id) }),
          }),
        };
      }
      return {
        ok: true,
        capability: 'ai.property',
        workerArgs: dropUndefined({
          act: action,
          parcelId: nonEmptyStr(args.parcel_id),
          use: nonEmptyStr(args.building_use),
          areaSqm: finiteNum(args.area_sqm),
          spec: nonEmptyStr(args.spec_or_decision),
          maxBudgetYuan: finiteNum(args.max_budget_yuan),
          to: nonEmptyStr(args.to_person),
        }),
      };
    }

    case 'bank_account': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2('missing-action', 'bank_account 需要必填参数 action。'),
        };
      }
      const termDays = finiteNum(args.term_days);
      return {
        ok: true,
        capability: 'ai.bank',
        workerArgs: dropUndefined({
          act: action,
          bankId: nonEmptyStr(args.bank_id),
          amountYuan: finiteNum(args.amount_yuan),
          target: nonEmptyStr(args.target_id),
          rateBps: finiteNum(args.rate_bps),
          note: termDays === undefined ? undefined : String(Math.round(termDays)),
        }),
      };
    }

    case 'civic_governance': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2('missing-action', 'civic_governance 需要必填参数 action。'),
        };
      }
      if (action === 'migrate' || action === 'naturalize') {
        return {
          ok: true,
          capability: 'ai.live',
          workerArgs: dropUndefined({
            act: action,
            target: nonEmptyStr(args.bill_or_target_id),
            quantity: finiteNum(args.amount_yuan),
            note: nonEmptyStr(args.text),
          }),
        };
      }
      if (action === 'vote_election') {
        const office = nonEmptyStr(args.office);
        const candidateId = nonEmptyStr(args.candidate_id) ?? nonEmptyStr(args.bill_or_target_id);
        if (office === undefined || candidateId === undefined) {
          return {
            ok: false,
            outcome: formatLocalErrorV2(
              'candidate-required',
              'vote_election 必须同时提供 office（mayor|judge）和 candidate_id。',
              '先调用 query_table(topic="gov") 查看当前候选人 ID，再调用 civic_governance(action="vote_election", office="mayor", candidate_id="<ID>")。',
            ),
          };
        }
        return {
          ok: true,
          capability: 'ai.gov',
          workerArgs: { act: 'elect', target: office, value: candidateId },
        };
      }
      if (action === 'vote_bill') {
        const billId = nonEmptyStr(args.bill_or_target_id);
        const choice = nonEmptyStr(args.choice) ?? 'yes';
        if (billId === undefined) {
          return {
            ok: false,
            outcome: formatLocalErrorV2(
              'missing-bill-id',
              'vote_bill 需要必填参数 bill_or_target_id（提案 ID）。',
              '先调用 query_table(topic="gov") 查看投票中提案 ID。',
            ),
          };
        }
        return {
          ok: true,
          capability: 'ai.gov',
          workerArgs: { act: 'vote', target: billId, value: choice },
        };
      }
      const actMap: Record<string, string> = {
        propose_bill: 'propose',
        object_bill: 'object',
      };
      const workerAct = actMap[action] ?? action;
      const target =
        action === 'stand' || action === 'withdraw_candidacy'
          ? (nonEmptyStr(args.office) ?? nonEmptyStr(args.bill_or_target_id))
          : (nonEmptyStr(args.bill_or_target_id) ?? nonEmptyStr(args.office));
      return {
        ok: true,
        capability: 'ai.gov',
        workerArgs: dropUndefined({
          act: workerAct,
          target,
          amountYuan: finiteNum(args.amount_yuan),
          value: nonEmptyStr(args.choice),
          text: nonEmptyStr(args.text),
          until: nonEmptyStr(args.until_time),
        }),
      };
    }

    case 'court_case': {
      const action = nonEmptyStr(args.action);
      const targetId = nonEmptyStr(args.target_id);
      const actMap: Record<string, string> = {
        file_case: 'case_file',
        answer_case: 'case_answer',
        rule_case: 'case_rule',
        withdraw_case: 'case_withdraw',
      };
      const workerAct = action === undefined ? undefined : actMap[action];
      if (workerAct === undefined || targetId === undefined) {
        return {
          ok: false,
          outcome: formatLocalErrorV2(
            'missing-case-args',
            'court_case 需要必填参数 action 与 target_id。',
            '例如 court_case(action="file_case", target_id="A12", text="逾期未还")。',
          ),
        };
      }
      const mappedRemedies = Array.isArray(args.remedies)
        ? args.remedies.filter(isRecord).map((r) =>
            dropUndefined({
              kind: nonEmptyStr(r.kind),
              from: nonEmptyStr(r.from_id),
              to: nonEmptyStr(r.to_id),
              amountYuan: finiteNum(r.amount_yuan),
              obligationId: nonEmptyStr(r.obligation_id),
              note: nonEmptyStr(r.note),
            }),
          )
        : undefined;
      return {
        ok: true,
        capability: 'ai.gov',
        workerArgs: dropUndefined({
          act: workerAct,
          target: targetId,
          text: nonEmptyStr(args.text),
          remedies: mappedRemedies && mappedRemedies.length > 0 ? mappedRemedies : undefined,
        }),
      };
    }

    default:
      return {
        ok: false,
        outcome: formatLocalErrorV2(
          `unknown-tool:${name}`,
          `没有名为 ${name} 的工具。`,
          '请从当前 26 个 v2 snake_case 工具中选择（如 query_table、go_to、eat_or_use、market_buy、fulfill_order、civic_governance）。',
        ),
      };
  }
}

/**
 * Execute one `ai-native-v2` tool call with coercion tolerance, strict validation,
 * double-nested JSON unwrapping, and concise plain-text / TSV receipt formatting.
 */
export async function executeAiNativeTool(
  name: string,
  rawArgs: Readonly<Record<string, unknown>>,
  connection: TownConnection,
  invoke: ResidentAgentInvoke,
  memory?: ResidentMemorySession,
  options?: {
    readonly debugFeedback?: boolean;
    readonly feedback?: ResidentFeedbackSession;
  },
): Promise<ResidentAgentToolOutcome> {
  const feedbackEnabled = options?.feedback !== undefined || options?.debugFeedback === true;
  const args = normalizeAiNativeArgs(name, rawArgs);

  // Debug feedback box
  if (name === AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME && feedbackEnabled) {
    const kind = args.kind;
    if (!isFeedbackKind(kind)) {
      return formatLocalErrorV2(
        'invalid-feedback-kind',
        `submit_feedback.kind 必须是 ${FEEDBACK_KINDS.join(' / ')} 之一。`,
        '请指定正确 kind 后再提交。',
      );
    }
    const what = nonEmptyStr(args.what);
    if (what === undefined) {
      return formatLocalErrorV2(
        'invalid-feedback-what',
        'submit_feedback.what 不能为空。',
        '请简述想做什么以及遇到的不合理、缺入口或卡点。',
      );
    }
    const target = (nonEmptyStr(args.target) ?? 'general').slice(0, FEEDBACK_TARGET_MAX_LEN);
    const suggestionRaw = nonEmptyStr(args.suggestion);
    const suggestion =
      suggestionRaw === undefined ? undefined : suggestionRaw.slice(0, FEEDBACK_SUGGESTION_MAX_LEN);
    if (options?.feedback === undefined) {
      return { ok: true, content: '反馈已收悉（调试落盘未挂载）。' };
    }
    const saved = options.feedback.record({
      kind,
      target,
      what: what.slice(0, FEEDBACK_WHAT_MAX_LEN),
      ...(suggestion === undefined ? {} : { suggestion }),
    });
    return {
      ok: true,
      content: saved.recorded
        ? '已记录反馈；可继续当前计划或调用 wait_until。'
        : '本轮反馈已达上限并收悉；请继续其他行动或 wait_until。',
    };
  }

  if (!AI_NATIVE_TOOL_NAMES.has(name)) {
    return formatLocalErrorV2(
      `unknown-tool:${name}`,
      `没有名为 ${name} 的工具。`,
      '请使用 snake_case 工具（如 query_table、go_to、eat_or_use、market_buy、fulfill_order、civic_governance、wait_until）。',
    );
  }

  // Local: recall_memory
  if (name === 'recall_memory') {
    if (memory === undefined) {
      return formatLocalErrorV2(
        'memory-session-unavailable',
        '当前会话未挂载个人记忆库，无法执行 recall_memory。',
        '如需查看当前镇内事实，改用 query_table(topic="...")。',
      );
    }
    const recallArgs: Record<string, unknown> = {};
    if (nonEmptyStr(args.query) !== undefined) recallArgs.query = nonEmptyStr(args.query);
    if (nonEmptyStr(args.person) !== undefined) recallArgs.person = nonEmptyStr(args.person);
    if (nonEmptyStr(args.place_id) !== undefined) recallArgs.place = nonEmptyStr(args.place_id);
    if (nonEmptyStr(args.about) !== undefined) recallArgs.about = nonEmptyStr(args.about);
    if (nonEmptyStr(args.provenance) !== undefined)
      recallArgs.provenance = nonEmptyStr(args.provenance);
    if (finiteNum(args.offset) !== undefined) recallArgs.offset = finiteNum(args.offset);
    if (finiteNum(args.limit) !== undefined) recallArgs.limit = finiteNum(args.limit);
    const out = await memory.recall(recallArgs);
    const formatted = formatLocalReceiptV2('recall_memory', out.content, out.ok);
    return { ...out, ...formatted };
  }

  // Local: remember_note (strict non-empty text!)
  if (name === 'remember_note') {
    const text = nonEmptyStr(args.text);
    if (text === undefined) {
      return formatLocalErrorV2(
        'missing-text',
        'remember_note.text 不能为空白。',
        '请传入非空简短记录内容，例如 remember_note(text="王婶的大米便宜")。',
      );
    }
    if (memory === undefined) {
      return formatLocalErrorV2(
        'memory-session-unavailable',
        '当前会话未挂载个人记忆库，无法执行 remember_note。',
        '如需保留下一步交接，可写入 wait_until(summary="...")。',
      );
    }
    const out = await memory.remember(adaptV2RememberArgs(args), connection, invoke);
    const formatted = formatLocalReceiptV2('remember_note', out.content, out.ok);
    return { ...out, ...formatted };
  }

  // Local: wait_until -> schedule.wait
  if (name === 'wait_until') {
    const summary = nonEmptyStr(args.summary);
    if (summary === undefined) {
      return formatLocalErrorV2(
        'missing-summary',
        'wait_until.summary 不能为空。',
        '请用一句简短中文写明你停在哪里，例如 wait_until(summary="吃饱了，明天继续干活")。',
      );
    }
    const until = nonEmptyStr(args.until_time);
    const waitArgs = { summary, untilTime: until ?? '1 天后' };
    const reached = { capability: 'schedule.wait', arguments: waitArgs };
    try {
      const result = await invoke(
        { name: 'schedule.wait', arguments: waitArgs, requestId: randomUUID() },
        connection,
      );
      if (!isRecord(result)) {
        return {
          ...reached,
          ...formatLocalErrorV2(
            'invalid-response',
            'wait_until 未收到有效回执。',
            '请稍后重试 wait_until(summary="...")。',
          ),
        };
      }
      const formatted = formatLocalReceiptV2(
        'wait_until',
        JSON.stringify(result),
        result.ok === true,
      );
      return { ...reached, ...formatted };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'transport-error';
      return {
        ...reached,
        ...formatLocalErrorV2(
          message,
          `wait_until 发送失败：${message}`,
          '请先核对状态后再决定是否重新调用 wait_until。',
        ),
      };
    }
  }

  // Remote Worker `ai.*` dispatch
  const translated = translateV2ToWorkerCall(name, args);
  if (!translated.ok) return translated.outcome;

  const { capability, workerArgs } = translated;
  const reached = { capability, arguments: workerArgs };
  try {
    const result = await invoke(
      { name: capability, arguments: workerArgs, requestId: randomUUID() },
      connection,
    );
    if (!isRecord(result)) {
      return {
        ...reached,
        ...formatLocalErrorV2(
          'invalid-response',
          `${name} 未收到有效回执。`,
          `可先用 query_table 核对当前状态，再决定是否重试 ${name}。`,
        ),
      };
    }
    const formatted = formatWorkerReceiptV2(name, result, args);
    return { ...reached, ...formatted };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'transport-error';
    return {
      ...reached,
      ...formatLocalErrorV2(
        message,
        `${name} 请求失败：${message}`,
        '请先用 query_table 核对结果是否已生效，再决定是否重试。',
      ),
    };
  }
}
