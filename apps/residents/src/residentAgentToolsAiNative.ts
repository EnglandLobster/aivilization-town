/**
 * Coding-Agent-Native Resident Tool Harness (`ai-native`).
 *
 * 1. 26 cohesive `snake_case` core tools (27 with debug `submit_feedback`), 100% `snake_case`
 *    parameters, zero bare `type: "object"` black holes, strict `additionalProperties: false`
 *    at EVERY level (enforced both in schema AND at runtime), exact `required` arrays, dedicated
 *    semantic parameter names.
 * 2. Coercion-tolerant argument normalization (numeric/boolean strings, empty/null optional strip)
 *    followed by strict schema validation rejecting unknown keys and invalid enum values.
 * 3. Double-nested JSON unwrapped into crisp plain-text / compact TSV receipts + `<system>` footer.
 * 4. Single-source-of-truth tool & parameter `description` prose (Say Each Fact Once).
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
  type ResidentFeedbackSession,
} from './residentFeedback';
import type { ResidentMemorySession } from './memory/memorySession';
import type { TownConnection } from './townConnection';
import type { ResidentAgentInvoke, ResidentAgentToolOutcome } from './residentAgentTools';
import { formatLocalError, formatLocalReceipt, formatWorkerReceipt } from './residentAgentReceipt';

export { AI_NATIVE_FEEDBACK_TOOL };
export const AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME = 'submit_feedback' as const;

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

const BUNDLE_ITEM_SCHEMA = strictObj(
  {
    commodity: { type: 'string', minLength: 1, maxLength: 64, description: 'Commodity name' },
    quantity: { type: 'number', minimum: 0.01, description: 'Quantity included per bundle' },
  },
  ['commodity', 'quantity'],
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
      'End this wake and choose when to wake next. Omit until_time to wake in 1 day. summary is your brief Chinese handoff to your next wake.',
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
          description: 'Optional wake time, e.g. 明天 07:00 or 第 6 天 08:30 (default: 1 天后)',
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
          description:
            'Post ID or record ID being replied to/reviewed, or group ID for group_invite',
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
        bundle_items: {
          type: 'array',
          maxItems: 8,
          items: BUNDLE_ITEM_SCHEMA,
          description: 'Goods included per bundle/card (optional, list action only)',
        },
        service_text: {
          type: 'string',
          maxLength: 200,
          description: 'Included service description for a bundle/card (list only)',
        },
        card_uses: {
          type: 'integer',
          minimum: 1,
          maximum: 30,
          description: 'Prepaid card total uses (optional, list action only)',
        },
        card_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Prepaid card price in 元 (optional, list action only)',
        },
        card_valid_days: {
          type: 'integer',
          minimum: 1,
          maximum: 180,
          description: 'Prepaid card validity in days (default 30)',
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
    description:
      'Apply for a private enterprise job (firm_id) or public post (role), join an enterprise, leave your current private or public job, or claim unpaid wages.',
    parameters: strictObj(
      {
        action: {
          type: 'string',
          enum: ['apply', 'join', 'leave', 'claim_wage'],
          description: 'Employment action',
        },
        firm_id: {
          type: 'string',
          maxLength: 96,
          description: 'Enterprise ID/name (optional for public-post apply/leave/claim_wage)',
        },
        role: {
          type: 'string',
          maxLength: 64,
          description:
            'Public post occupation name when applying without firm_id (e.g. 公务员/医生/护士/教师/环卫工)',
        },
      },
      ['action'],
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
        occupation_name: {
          type: 'string',
          maxLength: 64,
          description: 'Optional occupation title for staff (found)',
        },
        recipe_id: { type: 'string', maxLength: 120, description: 'Recipe/line ID (set_line)' },
        employee_id: { type: 'string', maxLength: 96, description: 'Employee ID/name (layoff)' },
        open_slots: { type: 'number', minimum: 0, description: 'Open job slots (post_job)' },
        daily_wage_yuan: { type: 'number', minimum: 0, description: 'Daily wage in 元 (post_job)' },
        amount_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Cash amount in 元 (found initial capital / fund / dividend)',
        },
      },
      ['action'],
    ),
  },
  {
    name: 'set_shop_policy',
    description:
      'Incrementally update enterprise auto-restock policy and retail prices. Omitted top-level settings and omitted SKUs keep their current values; use remove_skus to drop SKUs.',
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
          description: 'Multiple SKU policies merged in one call (unmentioned SKUs kept)',
        },
        remove_skus: {
          type: 'array',
          maxItems: 20,
          items: { type: 'string', minLength: 1, maxLength: 64 },
          description: 'Explicit commodity names to remove from shop policy',
        },
      },
      ['firm_id'],
    ),
  },
  {
    name: 'propose_agreement',
    description:
      'Propose a two-party agreement, standing supply contract, or service order using flat typed fields matching the chosen template.',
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
            'supply-demand',
            'supply-contract',
            'hire',
            'shift',
            'employ',
            'apply-job',
            'pay-every',
            'pay-every-times',
            'meet',
            'promise',
            'iou',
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
        amount_yuan: {
          type: 'number',
          minimum: 0,
          description:
            'Principal/installment in 元 (loan/secured-loan/mortgage/pay-every/iou), or price fallback',
        },
        price_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Total sale price in 元 (sale/credit-sale/supply-demand/service-order)',
        },
        unit_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Per-unit price in 元 (supply-contract)',
        },
        repay_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Repayment total in 元 (loan/secured-loan/mortgage)',
        },
        due_time: {
          type: 'string',
          maxLength: 40,
          description: 'Due time, e.g. 第 7 天 18:00 or 3 天后',
        },
        task: {
          type: 'string',
          maxLength: 300,
          description: 'Task description (hire)',
        },
        daily_wage_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Wage in 元 (hire/employ/apply-job)',
        },
        occupation: {
          type: 'string',
          maxLength: 64,
          description: 'Role/occupation name (shift/employ/apply-job)',
        },
        leave_at: {
          type: 'string',
          maxLength: 20,
          description: 'Shift start HH:MM (shift/employ/apply-job)',
        },
        work_until: {
          type: 'string',
          maxLength: 20,
          description: 'Shift end HH:MM (shift/employ/apply-job)',
        },
        pay_every_days: {
          type: 'integer',
          minimum: 1,
          description:
            'Interval in days (employ/apply-job/pay-every/pay-every-times/supply-contract)',
        },
        start_time: {
          type: 'string',
          maxLength: 40,
          description: 'Start time (pay-every/pay-every-times/service-order)',
        },
        until_time: {
          type: 'string',
          maxLength: 40,
          description: 'End time (employ/apply-job/pay-every/service-order)',
        },
        count: {
          type: 'integer',
          minimum: 1,
          description: 'Number of recurring payments (pay-every-times)',
        },
        cycles: {
          type: 'integer',
          minimum: 1,
          description: 'Number of supply cycles (supply-contract)',
        },
        plan: {
          type: 'string',
          maxLength: 300,
          description: 'Meeting location and activity (meet)',
        },
        at_time: {
          type: 'string',
          maxLength: 40,
          description: 'Meeting time (meet)',
        },
        what: {
          type: 'string',
          maxLength: 300,
          description: 'Promised action (promise)',
        },
        commodity: {
          type: 'string',
          maxLength: 64,
          description: 'Commodity name (sale/credit-sale/supply-demand/supply-contract)',
        },
        quantity: { type: 'number', minimum: 0.01, description: 'Commodity quantity' },
        collateral_item: {
          type: 'string',
          maxLength: 64,
          description: 'Pledged commodity name (secured-loan)',
        },
        collateral_quantity: {
          type: 'number',
          minimum: 0.01,
          description: 'Pledged commodity quantity (secured-loan)',
        },
        property_id: {
          type: 'string',
          maxLength: 96,
          description: 'Mortgaged property/parcel ID (mortgage or use-right service-order)',
        },
        place_id: {
          type: 'string',
          maxLength: 96,
          description: 'Place ID/name (shift/employ/apply-job/service-order)',
        },
        service_offer_id: {
          type: 'string',
          maxLength: 96,
          description: 'Existing published service offer ID (service-order)',
        },
        service_effect: {
          type: 'string',
          enum: ['use-right', 'catering'],
          description: 'Direct service order effect kind when no service_offer_id is given',
        },
        seller_enterprise_id: {
          type: 'string',
          maxLength: 96,
          description: 'Seller enterprise ID (supply-contract)',
        },
        buyer_enterprise_id: {
          type: 'string',
          maxLength: 96,
          description: 'Buyer enterprise ID (supply-contract)',
        },
        is_manager: {
          type: 'boolean',
          description: 'Grant delegated store manager role (employ)',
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
          description:
            'Budget cap (build), bid (land_grant), sale price (sell), lien amount (lien), or rent per period (lease_sign) in 元',
        },
        to_person: {
          type: 'string',
          maxLength: 96,
          description: 'Counterparty ID (grantee/buyer/lender/tenant), or lien ID for release',
        },
      },
      ['action'],
    ),
  },

  // L5: Finance, Governance & Court
  {
    name: 'bank_account',
    description:
      'Public bank or commercial bank operations: deposit, withdraw, borrow (pass collateral_id for a mortgage-backed loan), repay, open account, transfer, term deposits, rate posting, loan offers, and escrow deposits.',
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
        collateral_id: {
          type: 'string',
          maxLength: 96,
          description: 'Property or parcel ID pledged as collateral (borrow mortgage only)',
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
      'Public elections, bill proposals/votes, decrees, petitions, taxes, public spending, migration, and naturalization. Use vote_election (office + candidate_id) for elections and vote_bill (bill_or_target_id + explicit choice) for proposals.',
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
          description: 'Public office (stand/withdraw_candidacy/vote_election/decree)',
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
        bill_kind: {
          type: 'string',
          enum: ['remove_officer', 'invalidate_decision', 'pay'],
          description: 'Structured action kind for propose_bill or decree',
        },
        choice: {
          type: 'string',
          enum: ['yes', 'no'],
          description: 'Explicit ballot choice (required for vote_bill)',
        },
        amount_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Tax/spend/subsidy/migration/pay cash in 元',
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
      'File a court dispute (with optional amount_yuan claim), submit an answer, issue a ruling with typed remedies[] or dismiss=true, or withdraw a case.',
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
        amount_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Optional monetary claim amount in 元 (file_case)',
        },
        text: { type: 'string', maxLength: 1000, description: 'Claim, answer, or ruling reason' },
        remedies: {
          type: 'array',
          maxItems: 6,
          items: REMEDY_ITEM_SCHEMA,
          description: 'Typed ruling remedies (rule_case)',
        },
        dismiss: {
          type: 'boolean',
          description: 'Explicitly dismiss the case (rule_case when remedies omitted)',
        },
      },
      ['action', 'target_id'],
    ),
  },
];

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
  readonly enum?: readonly string[];
  readonly properties?: Readonly<Record<string, SchemaLike>>;
  readonly required?: readonly string[];
  readonly items?: SchemaLike;
  readonly additionalProperties?: boolean;
};

const COMMON_WRONG_PARAM_HINTS: Readonly<Record<string, string>> = {
  price: 'max_price_yuan（买入上限）或 unit_price_yuan（卖出单价）',
  price_yuan: 'max_price_yuan / unit_price_yuan（propose_agreement 可用 price_yuan）',
  note: 'collateral_id（按揭抵押）、purpose（转账用途）或 text（说明正文）',
  decision: 'answer（如 respond_agreement(ref_id=..., answer="accept")）',
  values: '扁平参数（例如 amount_yuan、repay_yuan、due_time、task、occupation、property_id）',
  place: 'place_id',
  firmId: 'firm_id',
  amountYuan: 'amount_yuan',
  parcelId: 'parcel_id',
  asEnterpriseId: 'as_enterprise_id',
  targetId: 'target_id',
  offerId: 'offer_id',
  orderId: 'order_id',
};

function validateValueAgainstSchema(
  value: unknown,
  schema: SchemaLike,
  path: string,
): { readonly ok: true } | { readonly ok: false; readonly outcome: ResidentAgentToolOutcome } {
  if (schema.type === 'object' && schema.properties !== undefined) {
    if (!isRecord(value)) {
      return {
        ok: false,
        outcome: formatLocalError(
          'invalid-arguments',
          `${path || '参数'} 必须是对象。`,
          '请按工具 schema 传参。',
        ),
      };
    }
    const allowedKeys = Object.keys(schema.properties);
    const allowedSet = new Set(allowedKeys);
    for (const key of Object.keys(value)) {
      if (!allowedSet.has(key) && schema.additionalProperties === false) {
        const hint = COMMON_WRONG_PARAM_HINTS[key];
        return {
          ok: false,
          outcome: formatLocalError(
            'unknown-parameter',
            `不支持参数「${path ? `${path}.` : ''}${key}」。`,
            `${hint !== undefined ? `请改用 ${hint}。` : ''}可用参数：${allowedKeys.join('、')}。`,
          ),
        };
      }
    }
    for (const reqKey of schema.required ?? []) {
      const v = value[reqKey];
      if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
        return {
          ok: false,
          outcome: formatLocalError(
            'missing-required-parameter',
            `缺少必填参数「${path ? `${path}.` : ''}${reqKey}」。`,
            `请补齐 ${reqKey} 后重试。`,
          ),
        };
      }
    }
    for (const [key, propSchema] of Object.entries(schema.properties)) {
      if (value[key] === undefined) continue;
      const child = validateValueAgainstSchema(
        value[key],
        propSchema,
        path ? `${path}.${key}` : key,
      );
      if (!child.ok) return child;
    }
    return { ok: true };
  }

  if (schema.enum !== undefined) {
    if (typeof value !== 'string' || !schema.enum.includes(value)) {
      return {
        ok: false,
        outcome: formatLocalError(
          'invalid-enum-value',
          `参数「${path}」的值「${String(value)}」不合法。`,
          `允许值：${schema.enum.join(' | ')}。`,
        ),
      };
    }
  }

  if (schema.type === 'string' && typeof value !== 'string') {
    return {
      ok: false,
      outcome: formatLocalError('invalid-parameter-type', `参数「${path}」必须是字符串。`),
    };
  }
  if ((schema.type === 'number' || schema.type === 'integer') && typeof value !== 'number') {
    return {
      ok: false,
      outcome: formatLocalError('invalid-parameter-type', `参数「${path}」必须是数字。`),
    };
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    if (!Number.isFinite(value as number)) {
      return {
        ok: false,
        outcome: formatLocalError('invalid-parameter-type', `参数「${path}」必须是有限数字。`),
      };
    }
  }
  if (schema.type === 'boolean' && typeof value !== 'boolean') {
    return {
      ok: false,
      outcome: formatLocalError('invalid-parameter-type', `参数「${path}」必须是布尔值。`),
    };
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) {
      return {
        ok: false,
        outcome: formatLocalError('invalid-parameter-type', `参数「${path}」必须是数组。`),
      };
    }
    if (schema.items !== undefined) {
      for (let i = 0; i < value.length; i++) {
        const itemRes = validateValueAgainstSchema(value[i], schema.items, `${path}[${i}]`);
        if (!itemRes.ok) return itemRes;
      }
    }
  }
  return { ok: true };
}

export function validateAiNativeArgs(
  toolName: string,
  args: Readonly<Record<string, unknown>>,
): { readonly ok: true } | { readonly ok: false; readonly outcome: ResidentAgentToolOutcome } {
  const schema = TOOL_BY_NAME.get(toolName)?.parameters as SchemaLike | undefined;
  if (schema === undefined) return { ok: true };
  return validateValueAgainstSchema(args, schema, '');
}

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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
            'invalid-action',
            'market_sell.action 必须是 list、reprice、withdraw 或 stall。',
          ),
        };
      }
      const item =
        action === 'reprice' || action === 'withdraw'
          ? (nonEmptyStr(args.offer_id) ?? nonEmptyStr(args.commodity))
          : (nonEmptyStr(args.commodity) ?? nonEmptyStr(args.offer_id));
      const bundleItems = Array.isArray(args.bundle_items)
        ? args.bundle_items
            .filter(isRecord)
            .map((e) => ({
              commodity: nonEmptyStr(e.commodity),
              quantity: finiteNum(e.quantity),
            }))
            .filter(
              (e): e is { commodity: string; quantity: number } =>
                e.commodity !== undefined && e.quantity !== undefined && e.quantity > 0,
            )
        : undefined;
      const cardUses = finiteNum(args.card_uses);
      const cardPriceYuan = finiteNum(args.card_price_yuan);
      const cardValidDays = finiteNum(args.card_valid_days);
      const note =
        bundleItems !== undefined && bundleItems.length > 0
          ? JSON.stringify({
              kind: cardUses !== undefined && cardPriceYuan !== undefined ? 'card' : 'bundle',
              items: bundleItems,
              serviceText: nonEmptyStr(args.service_text) ?? item ?? '套餐服务',
              ...(finiteNum(args.unit_price_yuan) === undefined
                ? {}
                : { priceYuan: finiteNum(args.unit_price_yuan) }),
              ...(cardUses !== undefined && cardPriceYuan !== undefined
                ? {
                    card: {
                      uses: Math.round(cardUses),
                      priceYuan: cardPriceYuan,
                      validDays: cardValidDays === undefined ? 30 : Math.round(cardValidDays),
                    },
                  }
                : {}),
            })
          : undefined;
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
          note,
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
          outcome: formatLocalError(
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
          outcome: formatLocalError(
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
      const role = nonEmptyStr(args.role);
      const actMap: Record<string, string> = {
        apply: 'apply_job',
        join: 'join',
        leave: 'leave',
        claim_wage: 'claim_wage',
      };
      const workerAct = action === undefined ? undefined : actMap[action];
      if (workerAct === undefined) {
        return {
          ok: false,
          outcome: formatLocalError(
            'missing-job-args',
            'job_employment 需要必填参数 action（apply|join|leave|claim_wage）。',
            '例如 job_employment(action="apply", firm_id="firm-1") 或公职 job_employment(action="apply", role="公务员")。',
          ),
        };
      }
      if (action === 'join' && firmId === undefined) {
        return {
          ok: false,
          outcome: formatLocalError(
            'missing-firm-id',
            'job_employment(action="join") 需要 firm_id。',
            '先调用 query_table(topic="jobs") 查看在招企业 ID。',
          ),
        };
      }
      if (action === 'apply' && firmId === undefined && role === undefined) {
        return {
          ok: false,
          outcome: formatLocalError(
            'missing-job-target',
            '应聘私企需传 firm_id，应聘公职需传 role（如 公务员/医生/护士/教师/环卫工）。',
            '先调用 query_table(topic="jobs") 查看在招岗位。',
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.business',
        workerArgs: dropUndefined({ act: workerAct, firmId, note: role }),
      };
    }

    case 'manage_enterprise': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalError('missing-action', 'manage_enterprise 需要必填参数 action。'),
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
      return {
        ok: true,
        capability: 'ai.business',
        workerArgs: dropUndefined({
          act: action,
          firmId,
          target,
          amountYuan,
          quantity: finiteNum(args.open_slots),
          placeId: nonEmptyStr(args.place_id),
          industryTag: nonEmptyStr(args.industry_tag),
          note: nonEmptyStr(args.occupation_name),
        }),
      };
    }

    case 'set_shop_policy': {
      const firmId = nonEmptyStr(args.firm_id);
      if (firmId === undefined) {
        return {
          ok: false,
          outcome: formatLocalError(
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
      if (Array.isArray(args.remove_skus)) {
        const removeSkus = args.remove_skus
          .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
          .map((x) => x.trim());
        if (removeSkus.length > 0) policy.removeSkus = removeSkus;
      }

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
          outcome: formatLocalError(
            'missing-agreement-args',
            'propose_agreement 需要必填参数 to_person、template 与非空 text。',
            '例如 propose_agreement(to_person="r2", template="loan", text="借200元三天后还210元", amount_yuan=200, repay_yuan=210, due_time="3 天后")。',
          ),
        };
      }
      const priceVal = finiteNum(args.price_yuan) ?? finiteNum(args.amount_yuan);
      const payEvery = finiteNum(args.pay_every_days);
      const isSaleLike =
        template === 'sale' || template === 'credit-sale' || template === 'supply-demand';
      const isRecurringPay = template === 'pay-every' || template === 'pay-every-times';
      const values = dropUndefined({
        amount: finiteNum(args.amount_yuan),
        price: isSaleLike ? priceVal : finiteNum(args.price_yuan),
        repay: finiteNum(args.repay_yuan),
        due: nonEmptyStr(args.due_time),
        task: nonEmptyStr(args.task),
        wage: finiteNum(args.daily_wage_yuan),
        occupation: nonEmptyStr(args.occupation),
        leaveAt: nonEmptyStr(args.leave_at),
        workUntil: nonEmptyStr(args.work_until),
        payEvery: isRecurringPay || template === 'supply-contract' ? undefined : payEvery,
        everyDays: isRecurringPay || template === 'supply-contract' ? payEvery : undefined,
        start: nonEmptyStr(args.start_time),
        until: nonEmptyStr(args.until_time),
        count: finiteNum(args.count),
        cycles: finiteNum(args.cycles),
        plan: nonEmptyStr(args.plan),
        at: nonEmptyStr(args.at_time),
        what: nonEmptyStr(args.what),
        collateral: nonEmptyStr(args.collateral_item),
        collateralQuantity: finiteNum(args.collateral_quantity),
        property: nonEmptyStr(args.property_id),
        commodity: nonEmptyStr(args.commodity),
        quantity: finiteNum(args.quantity),
        place: nonEmptyStr(args.place_id),
        offerId: nonEmptyStr(args.service_offer_id),
        serviceEffect: nonEmptyStr(args.service_effect),
        sellerEnterpriseId: nonEmptyStr(args.seller_enterprise_id),
        buyerEnterpriseId: nonEmptyStr(args.buyer_enterprise_id),
        priceYuan:
          template === 'supply-contract'
            ? (finiteNum(args.unit_price_yuan) ?? finiteNum(args.price_yuan))
            : undefined,
        manager: args.is_manager === true ? true : undefined,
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
          outcome: formatLocalError(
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
          outcome: formatLocalError('missing-action', 'manage_property 需要必填参数 action。'),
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
          outcome: formatLocalError('missing-action', 'bank_account 需要必填参数 action。'),
        };
      }
      const termDays = finiteNum(args.term_days);
      const collateralId = nonEmptyStr(args.collateral_id);
      return {
        ok: true,
        capability: 'ai.bank',
        workerArgs: dropUndefined({
          act: action,
          bankId: nonEmptyStr(args.bank_id),
          amountYuan: finiteNum(args.amount_yuan),
          target: nonEmptyStr(args.target_id),
          rateBps: finiteNum(args.rate_bps),
          note:
            collateralId !== undefined
              ? `mortgage:${collateralId}`
              : termDays === undefined
                ? undefined
                : String(Math.round(termDays)),
          ...(collateralId === undefined ? {} : { collateralId }),
        }),
      };
    }

    case 'civic_governance': {
      const action = nonEmptyStr(args.action);
      if (action === undefined) {
        return {
          ok: false,
          outcome: formatLocalError('missing-action', 'civic_governance 需要必填参数 action。'),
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
            outcome: formatLocalError(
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
        const choice = nonEmptyStr(args.choice);
        if (billId === undefined) {
          return {
            ok: false,
            outcome: formatLocalError(
              'missing-bill-id',
              'vote_bill 需要必填参数 bill_or_target_id（提案 ID）。',
              '先调用 query_table(topic="gov") 查看投票中提案 ID。',
            ),
          };
        }
        if (choice !== 'yes' && choice !== 'no') {
          return {
            ok: false,
            outcome: formatLocalError(
              'choice-required',
              'vote_bill 必须明确传入 choice（"yes" 或 "no"），系统不会替你默认投票。',
              `例如 civic_governance(action="vote_bill", bill_or_target_id="${billId}", choice="yes")。`,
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
      const billKind = nonEmptyStr(args.bill_kind);
      return {
        ok: true,
        capability: 'ai.gov',
        workerArgs: dropUndefined({
          act: workerAct,
          target,
          amountYuan: finiteNum(args.amount_yuan),
          value: billKind ?? nonEmptyStr(args.choice),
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
          outcome: formatLocalError(
            'missing-case-args',
            'court_case 需要必填参数 action 与 target_id。',
            '例如 court_case(action="file_case", target_id="A12", text="逾期未还")。',
          ),
        };
      }
      const rawRemedies = Array.isArray(args.remedies)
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
      const mappedRemedies =
        rawRemedies !== undefined && rawRemedies.length > 0
          ? rawRemedies
          : action === 'rule_case' && args.dismiss === true
            ? [{ kind: 'dismiss' }]
            : undefined;
      if (action === 'rule_case' && mappedRemedies === undefined) {
        return {
          ok: false,
          outcome: formatLocalError(
            'remedies-required',
            'rule_case 必须明确提供 remedies[] 或设置 dismiss=true，系统不会默认驳回案件。',
            `例如 court_case(action="rule_case", target_id="${targetId}", text="判决理由", remedies=[{kind:"transfer", from_id="<败诉方>", to_id="<胜诉方>", amount_yuan=100}]) 或 dismiss=true。`,
          ),
        };
      }
      return {
        ok: true,
        capability: 'ai.gov',
        workerArgs: dropUndefined({
          act: workerAct,
          target: targetId,
          amountYuan: finiteNum(args.amount_yuan),
          text: nonEmptyStr(args.text),
          remedies: mappedRemedies,
        }),
      };
    }

    default:
      return {
        ok: false,
        outcome: formatLocalError(
          `unknown-tool:${name}`,
          `没有名为 ${name} 的工具。`,
          '请从当前 26 个 snake_case 工具中选择（如 query_table、go_to、eat_or_use、market_buy、fulfill_order、civic_governance）。',
        ),
      };
  }
}

/**
 * Execute one `ai-native` tool call with coercion tolerance, strict schema validation,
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
  if (
    !AI_NATIVE_TOOL_NAMES.has(name) &&
    !(name === AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME && feedbackEnabled)
  ) {
    return formatLocalError(
      `unknown-tool:${name}`,
      `没有名为 ${name} 的工具。`,
      '请使用 snake_case 工具（如 query_table、go_to、eat_or_use、market_buy、fulfill_order、civic_governance、wait_until）。',
    );
  }
  const args = normalizeAiNativeArgs(name, rawArgs);
  const validation = validateAiNativeArgs(name, args);
  if (!validation.ok) return validation.outcome;

  // Debug feedback box
  if (name === AI_NATIVE_SUBMIT_FEEDBACK_TOOL_NAME && feedbackEnabled) {
    const kind = args.kind;
    if (!isFeedbackKind(kind)) {
      return formatLocalError(
        'invalid-feedback-kind',
        `submit_feedback.kind 必须是 ${FEEDBACK_KINDS.join(' / ')} 之一。`,
        '请指定正确 kind 后再提交。',
      );
    }
    const what = nonEmptyStr(args.what);
    if (what === undefined) {
      return formatLocalError(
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
    return formatLocalError(
      `unknown-tool:${name}`,
      `没有名为 ${name} 的工具。`,
      '请使用 snake_case 工具（如 query_table、go_to、eat_or_use、market_buy、fulfill_order、civic_governance、wait_until）。',
    );
  }

  // Local: recall_memory
  if (name === 'recall_memory') {
    if (memory === undefined) {
      return formatLocalError(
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
    const out = memory.recall(recallArgs);
    const formatted = formatLocalReceipt('recall_memory', out.content, out.ok);
    return { ...out, ...formatted };
  }

  // Local: remember_note (strict non-empty text!)
  if (name === 'remember_note') {
    const text = nonEmptyStr(args.text);
    if (text === undefined) {
      return formatLocalError(
        'missing-text',
        'remember_note.text 不能为空白。',
        '请传入非空简短记录内容，例如 remember_note(text="王婶的大米便宜")。',
      );
    }
    if (memory === undefined) {
      return formatLocalError(
        'memory-session-unavailable',
        '当前会话未挂载个人记忆库，无法执行 remember_note。',
        '如需保留下一步交接，可写入 wait_until(summary="...")。',
      );
    }
    const out = await memory.remember(adaptV2RememberArgs(args), connection, invoke);
    const formatted = formatLocalReceipt('remember_note', out.content, out.ok);
    return { ...out, ...formatted };
  }

  // Local: wait_until -> schedule.wait
  if (name === 'wait_until') {
    const summary = nonEmptyStr(args.summary);
    if (summary === undefined) {
      return formatLocalError(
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
          ...formatLocalError(
            'invalid-response',
            'wait_until 未收到有效回执。',
            '请稍后重试 wait_until(summary="...")。',
          ),
        };
      }
      const formatted = formatLocalReceipt(
        'wait_until',
        JSON.stringify(result),
        result.ok === true,
      );
      return { ...reached, ...formatted };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'transport-error';
      return {
        ...reached,
        ...formatLocalError(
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
        ...formatLocalError(
          'invalid-response',
          `${name} 未收到有效回执。`,
          `可先用 query_table 核对当前状态，再决定是否重试 ${name}。`,
        ),
      };
    }
    const formatted = formatWorkerReceipt(name, result, args);
    return { ...reached, ...formatted };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'transport-error';
    return {
      ...reached,
      ...formatLocalError(
        message,
        `${name} 请求失败：${message}`,
        '请先用 query_table 核对结果是否已生效，再决定是否重试。',
      ),
    };
  }
}
