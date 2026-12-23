/**
 * The resident tool contract: the one definition of every town tool a resident can call.
 *
 * The model sees these schemas verbatim, the town validates a call against them
 * (`toolArguments.ts`), and the executors read the same argument names with the types derived here
 * (`ToolArgs`), so there is no second vocabulary to translate into and no place to lose an argument.
 *
 * - One tool is one intent; every name is `snake_case`; no bare `object`; `additionalProperties`
 *   is false at every level.
 * - An argument is named like the column or receipt field that carries its value (`permit_id`,
 *   `loan_id`), never an overloaded `target`.
 * - `TOOL_ACTIONS` says which arguments each action needs and which it can use. A missing one is
 *   refused by name; one the action cannot use is refused too, never dropped silently.
 */

import { createHash } from 'node:crypto';
import { BUY_FROM } from '@aivilization/enterprise';

type StringSchema = {
  readonly type: 'string';
  readonly description: string;
  readonly enum?: readonly string[];
  readonly minLength?: number;
  readonly maxLength?: number;
};
type NumberSchema = {
  readonly type: 'number' | 'integer';
  readonly description: string;
  readonly minimum?: number;
  readonly maximum?: number;
};
type BooleanSchema = { readonly type: 'boolean'; readonly description: string };
type ArraySchema = {
  readonly type: 'array';
  readonly description: string;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly items: StringSchema | ToolObjectSchema;
};
export type ToolPropertySchema = StringSchema | NumberSchema | BooleanSchema | ArraySchema;
export type ToolObjectSchema = {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, ToolPropertySchema>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
};
export type ResidentToolDefinition = {
  readonly name: string;
  readonly description: string;
  readonly parameters: ToolObjectSchema;
};

type ValueOf<S> = S extends { readonly enum: readonly (infer E)[] }
  ? E
  : S extends { readonly type: 'string' }
    ? string
    : S extends { readonly type: 'number' | 'integer' }
      ? number
      : S extends { readonly type: 'boolean' }
        ? boolean
        : S extends { readonly type: 'array'; readonly items: infer I }
          ? readonly ValueOf<I>[]
          : S extends { readonly type: 'object' }
            ? ArgsOf<S>
            : never;
type RequiredKey<S> = S extends { readonly required: readonly (infer K)[] } ? K : never;
type ArgsOf<S> = S extends { readonly properties: infer P }
  ? { readonly [K in keyof P as K extends RequiredKey<S> ? K : never]: ValueOf<P[K]> } & {
      readonly [K in keyof P as K extends RequiredKey<S> ? never : K]?: ValueOf<P[K]>;
    }
  : never;

const PERSON = { type: 'string', maxLength: 96, description: 'Resident ID or name' } as const;
const FIRM = { type: 'string', maxLength: 96, description: 'Enterprise ID or name' } as const;
const PLACE = { type: 'string', maxLength: 96, description: 'Place ID or name' } as const;
const AS_FIRM = {
  type: 'string',
  maxLength: 96,
  description: 'Act for this enterprise you run: its cash pays and its warehouse holds the goods',
} as const;

const BUY_FROM_ARG = {
  type: 'string',
  enum: BUY_FROM,
  description:
    'Whom it buys from: whoever is cheaper today; counters in town and the port for the rest; or the port alone',
} as const;

const SKU_ITEM = {
  type: 'object',
  properties: {
    commodity: { type: 'string', maxLength: 64, description: 'Commodity name' },
    retail_price_yuan: { type: 'number', minimum: 0.01, description: 'Shelf unit price in 元' },
    target_shelf: { type: 'integer', minimum: 0, description: 'Units kept on the counter' },
    target_stock: { type: 'integer', minimum: 0, description: 'Units kept in the warehouse' },
    max_buy_price_yuan: { type: 'number', minimum: 0.01, description: 'Restock price cap in 元' },
  },
  required: ['commodity'],
  additionalProperties: false,
} as const;

const BUNDLE_ITEM = {
  type: 'object',
  properties: {
    commodity: { type: 'string', maxLength: 64, description: 'Commodity name' },
    quantity: { type: 'number', minimum: 0.01, description: 'Units per bundle' },
  },
  required: ['commodity', 'quantity'],
  additionalProperties: false,
} as const;

const PAYMENT_ITEM = {
  type: 'object',
  properties: {
    from_person: { ...PERSON, description: 'Who pays: resident ID or name' },
    to_person: { ...PERSON, description: 'Who is paid: resident ID or name' },
    amount_yuan: { type: 'number', minimum: 0.01, description: 'Each payment in 元' },
    due_time: { type: 'string', maxLength: 40, description: 'When, or the first of several' },
    every_days: { type: 'integer', minimum: 1, description: 'Repeats every N days' },
    times: { type: 'integer', minimum: 1, description: 'With every_days: how many in all' },
    until_time: { type: 'string', maxLength: 40, description: 'With every_days: instead of times' },
  },
  required: ['from_person', 'to_person', 'amount_yuan', 'due_time'],
  additionalProperties: false,
} as const;

const MATERIAL_ITEM = {
  type: 'object',
  properties: {
    commodity: { type: 'string', maxLength: 64, description: 'Commodity name' },
    quantity: { type: 'number', minimum: 0.01, description: 'Units' },
  },
  required: ['commodity', 'quantity'],
  additionalProperties: false,
} as const;

const REMEDY_ITEM = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: ['dismiss', 'transfer', 'fine', 'judgment-obligation', 'discharge'],
      description:
        'transfer: pay amount_yuan now, what cannot be covered stays owed. judgment-obligation: owe amount_yuan until due_time. fine: pay amount_yuan to the treasury. discharge: cancel obligation_id. dismiss: reject the claim',
    },
    from_id: { type: 'string', maxLength: 96, description: 'Who pays (default: the defendant)' },
    to_id: { type: 'string', maxLength: 96, description: 'Who is paid (default: the plaintiff)' },
    amount_yuan: { type: 'number', minimum: 0.01, description: 'Amount in 元' },
    obligation_id: { type: 'string', maxLength: 96, description: 'Obligation ID, e.g. A12.1' },
    due_time: { type: 'string', maxLength: 40, description: 'e.g. 7 天后' },
  },
  required: ['kind'],
  additionalProperties: false,
} as const;

export const TOWN_TOOLS = [
  {
    name: 'query_table',
    description:
      'Read one complete town table (TSV, no paging). Use it when you do not know a price, an ID or who is available.',
    parameters: {
      type: 'object',
      properties: {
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
          description: 'Default all; mine = your records; open = what can be acted on now',
        },
        side: {
          type: 'string',
          enum: ['all', 'buy', 'sell'],
          description: 'Market side (topic=market only)',
        },
        place_id: { ...PLACE, description: 'Only rows at this place ID or name' },
        filter: {
          type: 'string',
          maxLength: 120,
          description: 'Only rows matching this commodity, name or ID',
        },
      },
      required: ['topic'],
      additionalProperties: false,
    },
  },
  {
    name: 'go_to',
    description:
      'Travel to a place, a firm or wherever a resident is now. Travel takes time; act there after you arrive.',
    parameters: {
      type: 'object',
      properties: {
        destination: {
          type: 'string',
          maxLength: 96,
          description: 'ID or name of a place, firm or resident',
        },
        mode: {
          type: 'string',
          enum: ['auto', 'walk', 'ebike', 'transit'],
          description: 'Default auto: your ebike if you own one, else walk up to 30 min, else bus',
        },
        max_fare_yuan: { type: 'number', minimum: 0, description: 'Bus fare cap in 元' },
      },
      required: ['destination'],
      additionalProperties: false,
    },
  },
  {
    name: 'eat_or_use',
    description:
      'Eat food, take medicine or use up an item you are carrying. Buy it first with market_buy if you have none.',
    parameters: {
      type: 'object',
      properties: {
        item: {
          type: 'string',
          maxLength: 120,
          description: 'Name of the food, medicine or item in your inventory, or a prepaid card ID',
        },
        quantity: { type: 'number', minimum: 0.01, description: 'Units (default 1)' },
      },
      required: ['item'],
      additionalProperties: false,
    },
  },
  {
    name: 'sleep_or_rest',
    description: 'Sleep, wake up, or join, open or leave a leisure gathering.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['sleep', 'wake', 'join_gathering', 'open_gathering', 'leave_gathering'],
          description: 'What to do',
        },
        hours: {
          type: 'number',
          minimum: 0.1,
          maximum: 8,
          description: 'Hours of sleep, or of play at a paid venue (sleep default: until morning)',
        },
        gathering_id: {
          type: 'string',
          maxLength: 120,
          description: 'Gathering ID, or a venue/prepaid card ID to play at (join/leave)',
        },
        title: { type: 'string', maxLength: 120, description: 'Name of the gathering you open' },
        place_id: { ...PLACE, description: 'Where to open the gathering (default: here)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'health_or_study',
    description:
      'See a doctor at the clinic, study at a school, or sit the next education exam. Go there first with go_to.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['doctor', 'study', 'exam'],
          description: 'What to do',
        },
        hours: {
          type: 'number',
          minimum: 0.1,
          maximum: 8,
          description: 'Duration (default: doctor 1; study 2, minors 3)',
        },
        exam_level: {
          type: 'integer',
          minimum: 1,
          maximum: 5,
          description: 'Education level to sit for (default: your next level)',
        },
        venue_id: {
          type: 'string',
          maxLength: 120,
          description:
            'School, paid class venue or prepaid card (study; default: the school you are at)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'work_shift',
    description:
      'Work a paid shift at your job or your own firm, stop what your body is doing now, or make something by a recipe of your own, at home or at your firm. For jobs outside the town use outwork_trip.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['start', 'stop', 'try_recipe', 'register_recipe', 'make_recipe'],
          description:
            'start/stop a shift. try_recipe: work materials you choose into something new, once; it may fail, and the materials are used either way. What you make is yours when it is done, and stopping before gives the unused materials back. register_recipe: keep what you tried with success as your recipe, or rename it or open it to others. make_recipe: make a registered recipe again',
        },
        firm_id: {
          ...FIRM,
          description:
            'Which workplace, if you have more than one. try_recipe/make_recipe: your firm, whose warehouse gives the materials and gets what is made (default: your own, at home)',
        },
        recipe_id: {
          type: 'string',
          maxLength: 120,
          description:
            'start: what to produce (owners of a producing firm; else the firm decides). register_recipe/make_recipe: the recipe_id you were told',
        },
        recipe_name: {
          type: 'string',
          maxLength: 24,
          description:
            'try_recipe/register_recipe: what you call it; a name changes nothing about it',
        },
        materials: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: MATERIAL_ITEM,
          description:
            'try_recipe: what goes in, at least 1 unit together. To be food, all of it must be edible',
        },
        method: {
          type: 'string',
          enum: ['mix', 'heat', 'cut', 'refine'],
          description:
            'try_recipe: mix = put together as it is; heat = cook or fire, needs fuel and a tool that heats; cut = cut or grind, needs a tool that cuts; refine = separate out the fine part, needs a tool',
        },
        fuel: {
          type: 'string',
          maxLength: 64,
          description: 'try_recipe with method heat: a commodity to burn, e.g. 电',
        },
        times: {
          type: 'integer',
          minimum: 1,
          description: 'make_recipe: how many times over (default 1)',
        },
        is_public: {
          type: 'boolean',
          description:
            'register_recipe: let everybody read how it is made and make it (default false: only what it is made of is seen)',
        },
        hours: {
          type: 'number',
          minimum: 0.1,
          maximum: 8,
          description: 'Shift length (default 4, at most 8)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'outwork_trip',
    description:
      'Go to work outside the town, come home early, or take home leave. While away wages arrive by themselves: just call wait_until. Coming home early pays the days worked.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['depart', 'return', 'leave'],
          description:
            'depart; return = come home for good, or go back to work from home leave; leave = visit home, keeping the job',
        },
        destination_id: {
          type: 'string',
          maxLength: 96,
          description: 'Destination ID from query_table(topic="jobs")',
        },
        days: {
          type: 'integer',
          minimum: 1,
          maximum: 365,
          description: 'Days to stay away (default 30)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_habit',
    description:
      'Keep a daily habit that your body carries out by itself (sleep, eat, commute to work, buy), so you need not decide it every day.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['set', 'pause', 'resume', 'cancel', 'confirm'],
          description: 'set creates or updates a habit; the others need habit_id',
        },
        kind: {
          type: 'string',
          enum: ['sleep', 'eat', 'commute-work', 'buy'],
          description: 'Kind of habit (set)',
        },
        habit_id: { type: 'string', maxLength: 96, description: 'Habit ID' },
        item: { type: 'string', maxLength: 96, description: 'Food to eat or good to keep buying' },
        place_id: { ...PLACE, description: 'Workplace (commute-work; default: your job)' },
        at_time: { type: 'string', maxLength: 5, description: 'Start HH:MM (sleep/commute-work)' },
        until_time: { type: 'string', maxLength: 5, description: 'End HH:MM (sleep/commute-work)' },
        below_threshold: {
          type: 'number',
          minimum: 0,
          description:
            'Eat when satiety is below this (default 40); buy when stock is below (default 1)',
        },
        max_price_yuan: { type: 'number', minimum: 0.01, description: 'Unit price cap (buy)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'wait_until',
    description:
      'End this wake. You wake at until_time, or earlier if something needs you. Put unfinished business in summary: it is what you will read first next time.',
    parameters: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          maxLength: 500,
          description: 'One or two short Chinese sentences: where you stopped and what comes next',
        },
        until_time: {
          type: 'string',
          maxLength: 40,
          description: 'e.g. 明天 07:00, 第 6 天 08:30, 3 小时后 (default: 1 天后)',
        },
      },
      required: ['summary'],
      additionalProperties: false,
    },
  },
  {
    name: 'speak_or_post',
    description:
      'Talk to people here, message a contact or a group, post on a board, put up a notice, review a deal, or exchange contacts.',
    parameters: {
      type: 'object',
      properties: {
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
        text: { type: 'string', maxLength: 2000, description: 'What you say or write' },
        to_person: {
          type: 'string',
          maxLength: 200,
          description:
            'Resident ID or name (several: comma-separated). Omit to speak to everyone here',
        },
        group_id: { type: 'string', maxLength: 96, description: 'Group to talk in or invite to' },
        board_id: {
          type: 'string',
          maxLength: 96,
          description: 'Board to post on, e.g. app-community (default) or app-shops',
        },
        title: { type: 'string', maxLength: 120, description: 'Title of the post or group' },
        post_id: {
          type: 'string',
          maxLength: 200,
          description: 'Post to edit or delete, or the post you are replying to (post)',
        },
        notice_id: { type: 'string', maxLength: 120, description: 'Notice to take down' },
        review_of: {
          type: 'string',
          enum: ['order', 'employment', 'medical', 'office-act', 'ruling'],
          description: 'What you review (default order)',
        },
        record_id: {
          type: 'string',
          maxLength: 120,
          description: 'ID of the order, job, visit, act or ruling you review',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'transfer_pay',
    description:
      'Give money or goods to someone, one way. Paying the exact sum you owe settles that debt. To buy something, use market_buy.',
    parameters: {
      type: 'object',
      properties: {
        to_account: {
          type: 'string',
          maxLength: 96,
          description: 'Resident ID/name, enterprise:<firm_id>, or public (the town treasury)',
        },
        amount_yuan: { type: 'number', minimum: 0.01, description: 'Money in 元' },
        commodity: { type: 'string', maxLength: 64, description: 'Goods to hand over instead' },
        quantity: { type: 'number', minimum: 0.01, description: 'Units of the goods' },
        purpose: { type: 'string', maxLength: 160, description: 'What it is for' },
      },
      required: ['to_account'],
      additionalProperties: false,
    },
  },
  {
    name: 'market_buy',
    description:
      'Buy from a counter, stall or posted offer in town, or order online. Goods from a counter are yours at once; shipped goods arrive later. For the outside port or another town use port_or_intertown_trade.',
    parameters: {
      type: 'object',
      properties: {
        item_or_offer_id: {
          type: 'string',
          maxLength: 120,
          description: 'Commodity name (cheapest in stock is chosen) or an exact offer ID',
        },
        quantity: { type: 'integer', minimum: 1, description: 'Units (default 1)' },
        max_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Unit price cap in 元; nothing is bought above it',
        },
        place_id: { ...PLACE, description: 'Only buy at this shop or place (not online)' },
        as_enterprise_id: AS_FIRM,
        online: { type: 'boolean', description: 'true = order online, delivered in some days' },
      },
      required: ['item_or_offer_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'market_sell',
    description:
      'Put goods, a bundle or a prepaid card up for sale, change its price, take it down, or run a market-day stall. A shop with set_shop_policy stocks its counter by itself.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'reprice', 'withdraw', 'stall'],
          description: 'What to do',
        },
        commodity: { type: 'string', maxLength: 120, description: 'Goods to list' },
        offer_id: { type: 'string', maxLength: 120, description: 'Your offer (reprice/withdraw)' },
        quantity: { type: 'integer', minimum: 1, description: 'Units to list (default 1)' },
        unit_price_yuan: { type: 'number', minimum: 0.01, description: 'Unit price in 元' },
        place_id: { ...PLACE, description: 'Where to sell (default: your shop, else here)' },
        as_enterprise_id: AS_FIRM,
        bundle_items: {
          type: 'array',
          minItems: 1,
          maxItems: 12,
          items: BUNDLE_ITEM,
          description: 'Sell these goods together as one bundle instead of a commodity',
        },
        service_text: {
          type: 'string',
          maxLength: 200,
          description: 'Service that comes with the bundle, e.g. 到店茶座1小时',
        },
        card_uses: { type: 'integer', minimum: 2, description: 'Also sell it as an N-use card' },
        card_price_yuan: { type: 'number', minimum: 0.01, description: 'Price of the whole card' },
        card_valid_days: {
          type: 'integer',
          minimum: 1,
          maximum: 180,
          description: 'Days the card stays valid (default 30)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'port_or_intertown_trade',
    description:
      'Import or export goods at the outside port, or trade with a partner town. Port trades settle at the quoted port price.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['import', 'export', 'intertown_buy', 'intertown_sell'],
          description: 'What to do',
        },
        commodity: { type: 'string', maxLength: 120, description: 'Commodity name' },
        quantity: { type: 'number', minimum: 0.01, description: 'Units' },
        unit_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description:
            'Import/intertown_buy: highest unit price you accept. Export: lowest. intertown_sell: your asking price',
        },
        offer_id: {
          type: 'string',
          maxLength: 120,
          description: 'Offer from another town; it is bought whole (intertown_buy)',
        },
        as_enterprise_id: AS_FIRM,
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'fulfill_order',
    description:
      'Move an order along: hand over or ship what you sold, confirm what you received, collect a parcel, deliver a courier gig, get or give a refund, or use a prepaid card.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'deliver',
            'confirm_receipt',
            'collect_parcel',
            'deliver_gig',
            'refund',
            'return_online',
            'use_card',
          ],
          description: 'What to do',
        },
        order_id: {
          type: 'string',
          maxLength: 120,
          description: 'Exact order, parcel, gig or prepaid card ID',
        },
        refund_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Partial refund a seller gives back (default: everything unrefunded)',
        },
        uses: { type: 'integer', minimum: 1, description: 'Card uses to spend (default 1)' },
      },
      required: ['action', 'order_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'job_employment',
    description:
      'Apply to a firm (firm_id) or for a public post (public_post), leave your job, or claim unpaid wages. To hire someone use manage_enterprise.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['apply', 'leave', 'claim_wage'],
          description: 'What to do',
        },
        firm_id: { ...FIRM, description: 'Firm to join, leave or claim from (default: your job)' },
        public_post: {
          type: 'string',
          maxLength: 64,
          description: 'Public post, e.g. 公务员, 医生, 护士, 教师, 环卫工 (apply)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_enterprise',
    description:
      'Found or close a firm, move it to another place, choose what it produces, post jobs, lay someone off, put money in, or take profit out. Prices and restocking are in set_shop_policy.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['found', 'close', 'move', 'set_line', 'post_job', 'layoff', 'fund', 'dividend'],
          description: 'What to do',
        },
        firm_id: { ...FIRM, description: 'Your firm (may be left out if you own exactly one)' },
        firm_name: { type: 'string', maxLength: 96, description: 'Name of the new firm (found)' },
        industry_tag: {
          type: 'string',
          maxLength: 64,
          description: 'Industry, e.g. food-processing, catering, retail (found)',
        },
        occupation_name: {
          type: 'string',
          maxLength: 64,
          description: 'The job: what its staff do (found), what you hire for (post_job)',
        },
        place_id: {
          ...PLACE,
          description:
            'Place of business (found/move): your own or rented building, or a shop the town lets (rent by the month, first month at once). Left out in found: sell at the market, work at home',
        },
        recipe_id: {
          type: 'string',
          maxLength: 120,
          description: 'Recipe to produce: one of the trade, or your own (set_line)',
        },
        employee_id: { ...PERSON, description: 'Who to lay off' },
        open_slots: {
          type: 'integer',
          minimum: 0,
          description: 'New vacancies; 0 closes hiring (post_job)',
        },
        daily_wage_yuan: { type: 'number', minimum: 0.01, description: 'Daily wage (post_job)' },
        amount_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Starting capital (found), money put in (fund) or taken out (dividend)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_shop_policy',
    description:
      'Set prices and automatic restocking of a firm you run. Only what you pass changes; everything else stays as it is.',
    parameters: {
      type: 'object',
      properties: {
        firm_id: FIRM,
        skus: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: SKU_ITEM,
          description: 'Goods to add or change',
        },
        remove_skus: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: { type: 'string', maxLength: 64, description: 'Commodity name' },
          description: 'Goods to stop carrying',
        },
        auto_restock: { type: 'boolean', description: 'Restock every 6 hours by itself' },
        buy_from: BUY_FROM_ARG,
        cash_reserve_yuan: { type: 'number', minimum: 0, description: 'Cash restocking leaves' },
        manager_ids: {
          type: 'array',
          maxItems: 8,
          items: { type: 'string', maxLength: 96, description: 'Employee ID' },
          description: 'Employees who may run the shop for you; [] removes all',
        },
        piece_bonus_yuan: {
          type: 'number',
          minimum: 0,
          description: 'Extra pay per batch produced; 0 ends it',
        },
        service_name: { type: 'string', maxLength: 60, description: 'On-site service to offer' },
        service_price_yuan: { type: 'number', minimum: 0, description: 'Price per visit' },
        service_minutes: {
          type: 'integer',
          minimum: 15,
          maximum: 240,
          description: 'Length of a visit (default 60)',
        },
      },
      required: ['firm_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_agreement',
    description:
      'Offer someone a binding deal. Fill the fields named after the template you choose. Nothing happens until everybody it names accepts.',
    parameters: {
      type: 'object',
      properties: {
        to_person: {
          type: 'string',
          maxLength: 400,
          description:
            'The other party: resident ID or name. joint: everybody else who signs (at most 7), separated by 、',
        },
        template: {
          type: 'string',
          enum: [
            'loan',
            'secured-loan',
            'mortgage',
            'iou',
            'sale',
            'credit-sale',
            'supply',
            'hire',
            'shift',
            'employ',
            'apply-job',
            'pay-every',
            'meet',
            'promise',
            'rent',
            'service',
            'joint',
          ],
          description:
            'loan: you lend now. iou: you owe. sale: you sell now. credit-sale: you hand over now, they pay later. supply: goods later, once or repeatedly, paid as they arrive. hire: a job for pay, once or repeatedly, paid when the payer confirms it was done. employ: you hire for your firm for good. apply-job: they hire you for good. pay-every: you pay regularly whatever happens. rent: you rent their place. service: order a posted service offer. joint: one agreement among you and several people, who pays whom and when; it binds nobody until all have signed the same version',
        },
        text: {
          type: 'string',
          maxLength: 400,
          description:
            'The offer in plain Chinese; it is said to them, or sent as a message, at once',
        },
        payments: {
          type: 'array',
          minItems: 1,
          maxItems: 24,
          description:
            'joint: every payment between the signers; the town adds up what each pays and receives, and carries out only these',
          items: PAYMENT_ITEM,
        },
        my_side: {
          type: 'string',
          enum: ['provide', 'pay'],
          description:
            'supply/hire: provide = you deliver the goods or do the job; pay = you pay for it',
        },
        amount_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'loan/secured-loan/mortgage: lent. iou: owed. pay-every: each payment',
        },
        repay_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'loan/secured-loan/mortgage: total to pay back',
        },
        price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'hire: pay for doing the job once. rent: the whole rent',
        },
        unit_price_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'sale/credit-sale/supply: price of one unit',
        },
        due_time: {
          type: 'string',
          maxLength: 40,
          description:
            'When it must be paid or done, e.g. 第 7 天 18:00 or 3 天后 (loans, iou, credit-sale, promise; hire: when the job, or the first of several, is over)',
        },
        commodity: {
          type: 'string',
          maxLength: 64,
          description: 'sale/credit-sale/supply: goods',
        },
        quantity: {
          type: 'number',
          minimum: 0.01,
          description:
            'Units handed over each time (goods), or units of the service. rent: how many beds of a home; leave out to rent the whole place, which nobody else can rent meanwhile',
        },
        task: { type: 'string', maxLength: 300, description: 'hire: what they will do' },
        daily_wage_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'employ/apply-job: daily wage',
        },
        occupation: { type: 'string', maxLength: 64, description: 'shift/employ/apply-job: job' },
        leave_at: {
          type: 'string',
          maxLength: 5,
          description: 'shift/employ/apply-job: start HH:MM',
        },
        work_until: {
          type: 'string',
          maxLength: 5,
          description: 'shift/employ/apply-job: end HH:MM',
        },
        every_days: {
          type: 'integer',
          minimum: 1,
          description:
            'employ/apply-job: payday every N days. pay-every: interval. supply/hire: leave out for once',
        },
        start_time: {
          type: 'string',
          maxLength: 40,
          description: 'pay-every/rent: start. supply: first delivery, e.g. 明天 08:00',
        },
        until_time: {
          type: 'string',
          maxLength: 40,
          description: 'employ/apply-job/rent: end. pay-every: end, instead of times',
        },
        times: {
          type: 'integer',
          minimum: 1,
          description:
            'pay-every: how many payments, instead of until_time. supply/hire: how many times in all, with every_days',
        },
        plan: { type: 'string', maxLength: 300, description: 'meet: where and what' },
        at_time: { type: 'string', maxLength: 40, description: 'meet: when' },
        what: { type: 'string', maxLength: 300, description: 'promise: what you will do' },
        collateral_item: {
          type: 'string',
          maxLength: 64,
          description: 'secured-loan: pledged goods',
        },
        collateral_quantity: { type: 'number', minimum: 0.01, description: 'secured-loan: units' },
        property_id: {
          type: 'string',
          maxLength: 96,
          description: 'mortgage: pledged property. rent: property to rent',
        },
        place_id: {
          ...PLACE,
          description:
            'shift/employ/apply-job: workplace. hire: where the job is done (default: the shop of whoever pays). rent: place to rent',
        },
        as_enterprise_id: {
          ...FIRM,
          description: 'supply: your firm, only when you run several',
        },
        their_enterprise_id: {
          ...FIRM,
          description: 'supply: their firm, only when they run several',
        },
        is_manager: { type: 'boolean', description: 'employ: they also run the shop for you' },
        service_offer_id: { type: 'string', maxLength: 96, description: 'service: offer ID' },
        expires_time: {
          type: 'string',
          maxLength: 40,
          description: 'When the offer lapses unanswered (default 1 天后)',
        },
        counter_ref_id: {
          type: 'string',
          maxLength: 40,
          description: 'Open agreement (A12) whose place this one takes; all sign anew',
        },
      },
      required: ['to_person', 'template', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'respond_agreement',
    description:
      'Answer an agreement offered to you (A12), or act on one obligation in it (A12.2) or on a service order.',
    parameters: {
      type: 'object',
      properties: {
        ref_id: {
          type: 'string',
          maxLength: 96,
          description: 'Agreement (A12), obligation (A12.2) or service order ID',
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
          description:
            'accept/decline an offer; withdraw your own; pay (or hand over) what you owe; confirm they did it, which pays them the agreed price; forgive, extend, assign or enforce what they owe you; start, complete or dispute a service order',
        },
        due_time: { type: 'string', maxLength: 40, description: 'New due time (extend)' },
        to_person: { ...PERSON, description: 'Who takes the claim over (assign)' },
      },
      required: ['ref_id', 'answer'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_property',
    description:
      'Get land, a building permit and a building; sell or pledge property; move, leave or upgrade your home; connect utilities. To rent a place use propose_agreement(template="rent").',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'land_grant',
            'permit_apply',
            'permit_decide',
            'build',
            'build_contract',
            'sell',
            'pledge',
            'release_pledge',
            'home_move',
            'home_leave',
            'home_upgrade',
            'utility_connect',
          ],
          description:
            'build: open a site with your own crew; the town buys and works on as you set here, and calls you when something is missing. build_contract: offer a firm the whole job at a price. Either also goes on with a building left standing',
        },
        parcel_id: {
          type: 'string',
          maxLength: 96,
          description: 'Parcel ID (land_grant/permit_apply/build/build_contract)',
        },
        property_id: {
          type: 'string',
          maxLength: 96,
          description: 'Property ID (sell/pledge/release_pledge)',
        },
        permit_id: { type: 'string', maxLength: 96, description: 'Permit ID (permit_decide)' },
        connection_id: {
          type: 'string',
          maxLength: 96,
          description: 'Connection ID (utility_connect)',
        },
        pledge_id: { type: 'string', maxLength: 96, description: 'Pledge ID (release_pledge)' },
        place_id: { ...PLACE, description: 'New home (home_move)' },
        building_use: {
          type: 'string',
          enum: ['residential', 'commercial', 'mixed-use', 'industrial', 'civic'],
          description: 'What the building is for: what can be done in it follows (permit_apply)',
        },
        area_sqm: {
          type: 'number',
          minimum: 1,
          description: 'Floor area in ㎡ (build/build_contract: default as permitted)',
        },
        building_spec: {
          type: 'string',
          maxLength: 48,
          description: 'e.g. old-brick, new-frame, workshop-shed (build/build_contract)',
        },
        decision: { type: 'string', enum: ['grant', 'refuse'], description: 'permit_decide' },
        reason: { type: 'string', maxLength: 300, description: 'Why (permit_decide)' },
        budget_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Cash the crew gets for material and wages; what is left comes back (build)',
        },
        daily_wage_yuan: { type: 'number', minimum: 0.01, description: 'Pay for a day (build)' },
        open_slots: { type: 'integer', minimum: 0, description: 'How many to hire (build)' },
        buy_from: BUY_FROM_ARG,
        firm_id: { ...FIRM, description: 'The firm that is to build it (build_contract)' },
        due_time: {
          type: 'string',
          maxLength: 40,
          description: 'When it must be finished, e.g. 20 天后 (build_contract)',
        },
        price_yuan: {
          type: 'number',
          minimum: 0.01,
          description:
            'Sale price; the whole price of the job (build_contract); or your bid for the land (default: the asking price)',
        },
        amount_yuan: {
          type: 'number',
          minimum: 0.01,
          description:
            'Debt secured (pledge), or paid in advance out of the price (build_contract)',
        },
        to_person: { ...PERSON, description: 'Buyer (sell) or lender (pledge)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'bank_account',
    description:
      'Save, withdraw, borrow and repay at the town bank, or use a commercial bank (bank_id). Also holds deposits in escrow between residents.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'deposit',
            'withdraw',
            'borrow',
            'repay',
            'transfer',
            'open_account',
            'open_term',
            'close_term',
            'post_rate',
            'offer_loan',
            'accept_loan',
            'escrow_lock',
            'escrow_release',
            'escrow_settle',
          ],
          description: 'What to do; post_rate and offer_loan are for bank officers',
        },
        amount_yuan: { type: 'number', minimum: 0.01, description: 'Amount in 元' },
        bank_id: {
          type: 'string',
          maxLength: 96,
          description: 'Commercial bank (omit: town bank)',
        },
        collateral_id: {
          type: 'string',
          maxLength: 96,
          description: 'Property or parcel you pledge; makes it a mortgage (borrow)',
        },
        loan_id: { type: 'string', maxLength: 96, description: 'Loan to repay (default: oldest)' },
        to_account_id: {
          type: 'string',
          maxLength: 96,
          description: 'Receiving account (transfer)',
        },
        term_id: { type: 'string', maxLength: 96, description: 'Term deposit (close_term)' },
        term_days: { type: 'integer', minimum: 1, description: 'Length (open_term/offer_loan)' },
        product: {
          type: 'string',
          enum: ['demand-deposit', 'term-deposit'],
          description: 'Which rate (post_rate)',
        },
        rate_percent: { type: 'number', minimum: 0, description: 'Yearly interest rate in %' },
        to_person: { ...PERSON, description: 'Borrower (offer_loan) or beneficiary (escrow_lock)' },
        loan_offer_id: { type: 'string', maxLength: 96, description: 'Loan offer (accept_loan)' },
        escrow_id: { type: 'string', maxLength: 96, description: 'Escrow (release/settle)' },
        purpose: { type: 'string', maxLength: 160, description: 'What the escrow is for' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'civic_governance',
    description:
      'Take part in public life: stand and vote in elections, propose and vote on bills, pay taxes, move to another town, or leave this one for good (leave_town, at the town gate; you take your money and goods). Office holders act with decree and public_spend. Current policies and their keys are in query_table(topic="gov").',
    parameters: {
      type: 'object',
      properties: {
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
            'public_spend',
            'petition_remove',
            'petition_overturn',
            'tax_pay',
            'migrate',
            'leave_town',
          ],
          description:
            'propose_bill asks residents to vote on a policy change; decree makes it at once if you hold the office',
        },
        office: { type: 'string', enum: ['mayor', 'judge'], description: 'Office' },
        candidate_id: { ...PERSON, description: 'Who you vote for (vote_election)' },
        bill_id: { type: 'string', maxLength: 160, description: 'Bill (vote_bill/object_bill)' },
        choice: {
          type: 'string',
          enum: ['yes', 'no', 'abstain'],
          description: 'Your vote (vote_bill)',
        },
        policy_key: {
          type: 'string',
          maxLength: 120,
          description: 'Policy to change, a key from the gov table, e.g. tax.trade_percent',
        },
        policy_value: {
          type: 'string',
          maxLength: 200,
          description: 'New value in the unit the gov table shows, e.g. 8 or 1,4,7',
        },
        person_id: { ...PERSON, description: 'Officer to remove (petition_remove)' },
        decision_id: {
          type: 'string',
          maxLength: 160,
          description: 'Bill or office act to overturn (petition_overturn)',
        },
        to_account: {
          type: 'string',
          maxLength: 120,
          description: 'Resident, firm, common account or public project ID (public_spend)',
        },
        assessment_id: { type: 'string', maxLength: 120, description: 'Tax bill ID (tax_pay)' },
        amount_yuan: {
          type: 'number',
          minimum: 0.01,
          description: 'Money paid, or cash you take along (migrate)',
        },
        text: { type: 'string', maxLength: 1000, description: 'Your reason or statement' },
        to_town_id: { type: 'string', maxLength: 96, description: 'Town to move to (migrate)' },
        move_kind: {
          type: 'string',
          enum: ['settle', 'sojourn', 'return'],
          description: 'Move for good, stay a while, or go back home (migrate)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'court_case',
    description:
      'Sue someone, answer a case against you, withdraw your case, or (as judge) rule on one.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['file', 'answer', 'rule', 'withdraw'],
          description: 'What to do',
        },
        against: {
          type: 'string',
          maxLength: 120,
          description: 'Obligation or agreement ID, or the resident or firm you sue (file)',
        },
        amount_yuan: { type: 'number', minimum: 0.01, description: 'Sum you claim (file)' },
        case_id: { type: 'string', maxLength: 120, description: 'Case ID (answer/rule/withdraw)' },
        text: { type: 'string', maxLength: 1000, description: 'Your claim, answer or reasoning' },
        remedies: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: REMEDY_ITEM,
          description: 'What you order (rule); [{kind:"dismiss"}] rejects the claim',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
] as const satisfies readonly ResidentToolDefinition[];

export type TownToolName = (typeof TOWN_TOOLS)[number]['name'];
type ToolNamed<N extends TownToolName> = Extract<(typeof TOWN_TOOLS)[number], { readonly name: N }>;
/** The validated arguments of one tool, derived from its schema. */
export type ToolArgs<N extends TownToolName> = ArgsOf<ToolNamed<N>['parameters']>;
export type ToolParam<N extends TownToolName> = Extract<keyof ToolArgs<N>, string>;
export type QueryTopic = ToolArgs<'query_table'>['topic'];
export const QUERY_TOPICS: readonly QueryTopic[] = TOWN_TOOLS[0].parameters.properties.topic.enum;

/** Which arguments one action (or template, or kind) needs, and which others it can use. */
export type ActionArguments = {
  readonly required?: readonly string[];
  readonly optional?: readonly string[];
};
type ActionTable = {
  readonly [N in TownToolName]?: {
    /** The argument that selects the action, and the action meant when it is left out. */
    readonly by: ToolParam<N>;
    readonly default?: string;
    readonly actions: Readonly<
      Record<
        string,
        {
          readonly required?: readonly ToolParam<N>[];
          readonly optional?: readonly ToolParam<N>[];
        }
      >
    >;
  };
};

const JOB_TERMS = [
  'occupation',
  'place_id',
  'leave_at',
  'work_until',
  'daily_wage_yuan',
  'every_days',
  'until_time',
] as const;
const PROPOSAL = ['expires_time', 'counter_ref_id'] as const;

export const TOOL_ACTIONS: ActionTable = {
  sleep_or_rest: {
    by: 'action',
    actions: {
      sleep: { optional: ['hours'] },
      wake: {},
      join_gathering: { required: ['gathering_id'], optional: ['hours'] },
      open_gathering: { required: ['title'], optional: ['place_id'] },
      leave_gathering: { optional: ['gathering_id'] },
    },
  },
  health_or_study: {
    by: 'action',
    actions: {
      doctor: { optional: ['hours'] },
      study: { optional: ['hours', 'venue_id'] },
      exam: { optional: ['exam_level'] },
    },
  },
  work_shift: {
    by: 'action',
    actions: {
      start: { optional: ['firm_id', 'recipe_id', 'hours'] },
      stop: {},
      try_recipe: {
        required: ['recipe_name', 'materials', 'method'],
        optional: ['fuel', 'firm_id'],
      },
      register_recipe: { required: ['recipe_id'], optional: ['recipe_name', 'is_public'] },
      make_recipe: { required: ['recipe_id'], optional: ['times', 'firm_id'] },
    },
  },
  outwork_trip: {
    by: 'action',
    actions: {
      depart: { required: ['destination_id'], optional: ['days'] },
      return: {},
      leave: {},
    },
  },
  manage_habit: {
    by: 'action',
    actions: {
      set: {
        required: ['kind'],
        optional: [
          'habit_id',
          'item',
          'place_id',
          'at_time',
          'until_time',
          'below_threshold',
          'max_price_yuan',
        ],
      },
      pause: { required: ['habit_id'] },
      resume: { required: ['habit_id'] },
      cancel: { required: ['habit_id'] },
      confirm: { required: ['habit_id'] },
    },
  },
  speak_or_post: {
    by: 'kind',
    default: 'talk',
    actions: {
      talk: { required: ['text'], optional: ['to_person', 'group_id'] },
      post: { required: ['text'], optional: ['board_id', 'title', 'post_id'] },
      post_update: { required: ['post_id', 'text'], optional: ['title', 'board_id'] },
      post_delete: { required: ['post_id'], optional: ['board_id'] },
      notice: { required: ['text'] },
      notice_withdraw: { required: ['notice_id'] },
      review: { required: ['record_id', 'text'], optional: ['review_of'] },
      group_create: { required: ['title'], optional: ['text'] },
      group_invite: { required: ['group_id', 'to_person'] },
      contact_exchange: { required: ['to_person'], optional: ['text'] },
    },
  },
  market_sell: {
    by: 'action',
    actions: {
      list: {
        required: ['unit_price_yuan'],
        optional: [
          'commodity',
          'quantity',
          'place_id',
          'as_enterprise_id',
          'bundle_items',
          'service_text',
          'card_uses',
          'card_price_yuan',
          'card_valid_days',
        ],
      },
      reprice: { required: ['offer_id', 'unit_price_yuan'], optional: ['as_enterprise_id'] },
      withdraw: { required: ['offer_id'], optional: ['as_enterprise_id'] },
      stall: { optional: ['place_id'] },
    },
  },
  port_or_intertown_trade: {
    by: 'action',
    actions: {
      import: {
        required: ['commodity', 'quantity'],
        optional: ['unit_price_yuan', 'as_enterprise_id'],
      },
      export: {
        required: ['commodity', 'quantity'],
        optional: ['unit_price_yuan', 'as_enterprise_id'],
      },
      intertown_buy: {
        optional: ['offer_id', 'commodity', 'unit_price_yuan', 'as_enterprise_id'],
      },
      intertown_sell: {
        required: ['commodity', 'quantity', 'unit_price_yuan'],
        optional: ['as_enterprise_id'],
      },
    },
  },
  fulfill_order: {
    by: 'action',
    actions: {
      deliver: { required: ['order_id'] },
      confirm_receipt: { required: ['order_id'] },
      collect_parcel: { required: ['order_id'] },
      deliver_gig: { required: ['order_id'] },
      refund: { required: ['order_id'], optional: ['refund_yuan'] },
      return_online: { required: ['order_id'] },
      use_card: { required: ['order_id'], optional: ['uses'] },
    },
  },
  job_employment: {
    by: 'action',
    actions: {
      apply: { optional: ['firm_id', 'public_post'] },
      leave: { optional: ['firm_id'] },
      claim_wage: { optional: ['firm_id'] },
    },
  },
  manage_enterprise: {
    by: 'action',
    actions: {
      found: {
        required: ['firm_name', 'amount_yuan'],
        optional: ['industry_tag', 'occupation_name', 'place_id'],
      },
      close: { optional: ['firm_id'] },
      move: { required: ['place_id'], optional: ['firm_id'] },
      set_line: { required: ['recipe_id'], optional: ['firm_id'] },
      post_job: {
        required: ['open_slots'],
        optional: ['firm_id', 'daily_wage_yuan', 'occupation_name'],
      },
      layoff: { required: ['employee_id'], optional: ['firm_id'] },
      fund: { required: ['amount_yuan'], optional: ['firm_id'] },
      dividend: { required: ['amount_yuan'], optional: ['firm_id'] },
    },
  },
  propose_agreement: {
    by: 'template',
    actions: {
      loan: { required: ['amount_yuan', 'repay_yuan', 'due_time'], optional: PROPOSAL },
      'secured-loan': {
        required: [
          'amount_yuan',
          'repay_yuan',
          'due_time',
          'collateral_item',
          'collateral_quantity',
        ],
        optional: PROPOSAL,
      },
      mortgage: {
        required: ['amount_yuan', 'repay_yuan', 'due_time', 'property_id'],
        optional: PROPOSAL,
      },
      iou: { required: ['amount_yuan', 'due_time'], optional: PROPOSAL },
      sale: { required: ['commodity', 'quantity', 'unit_price_yuan'], optional: PROPOSAL },
      'credit-sale': {
        required: ['commodity', 'quantity', 'unit_price_yuan', 'due_time'],
        optional: PROPOSAL,
      },
      supply: {
        required: ['my_side', 'commodity', 'quantity', 'unit_price_yuan', 'start_time'],
        optional: ['every_days', 'times', 'as_enterprise_id', 'their_enterprise_id', ...PROPOSAL],
      },
      hire: {
        required: ['my_side', 'task', 'price_yuan', 'due_time'],
        optional: ['place_id', 'every_days', 'times', ...PROPOSAL],
      },
      shift: {
        required: ['occupation', 'place_id', 'leave_at', 'work_until'],
        optional: PROPOSAL,
      },
      employ: { required: JOB_TERMS, optional: ['is_manager', ...PROPOSAL] },
      'apply-job': { required: JOB_TERMS, optional: PROPOSAL },
      'pay-every': {
        required: ['amount_yuan', 'every_days', 'start_time'],
        optional: ['times', 'until_time', ...PROPOSAL],
      },
      joint: { required: ['payments'], optional: PROPOSAL },
      meet: { required: ['plan', 'at_time'], optional: PROPOSAL },
      promise: { required: ['what', 'due_time'], optional: PROPOSAL },
      rent: {
        required: ['price_yuan', 'start_time', 'until_time'],
        optional: ['property_id', 'place_id', 'quantity'],
      },
      service: { required: ['service_offer_id'], optional: ['quantity'] },
    },
  },
  respond_agreement: {
    by: 'answer',
    actions: {
      accept: { required: ['ref_id'] },
      decline: { required: ['ref_id'] },
      withdraw: { required: ['ref_id'] },
      pay: { required: ['ref_id'] },
      confirm: { required: ['ref_id'] },
      forgive: { required: ['ref_id'] },
      extend: { required: ['ref_id', 'due_time'] },
      assign: { required: ['ref_id', 'to_person'] },
      enforce: { required: ['ref_id'] },
      start: { required: ['ref_id'] },
      complete: { required: ['ref_id'] },
      dispute: { required: ['ref_id'] },
    },
  },
  manage_property: {
    by: 'action',
    actions: {
      land_grant: { required: ['parcel_id'], optional: ['price_yuan', 'building_use'] },
      permit_apply: { required: ['parcel_id'], optional: ['building_use', 'area_sqm'] },
      permit_decide: { required: ['permit_id', 'decision'], optional: ['reason'] },
      build: {
        required: ['parcel_id', 'budget_yuan', 'daily_wage_yuan', 'open_slots', 'buy_from'],
        optional: ['area_sqm', 'building_spec'],
      },
      build_contract: {
        required: ['parcel_id', 'firm_id', 'price_yuan', 'due_time'],
        optional: ['area_sqm', 'building_spec', 'amount_yuan'],
      },
      sell: { required: ['property_id', 'to_person', 'price_yuan'] },
      pledge: { required: ['property_id', 'to_person', 'amount_yuan'] },
      release_pledge: { required: ['property_id', 'pledge_id'] },
      home_move: { required: ['place_id'] },
      home_leave: {},
      home_upgrade: {},
      utility_connect: { required: ['connection_id'] },
    },
  },
  bank_account: {
    by: 'action',
    actions: {
      deposit: { required: ['amount_yuan'], optional: ['bank_id'] },
      withdraw: { required: ['amount_yuan'], optional: ['bank_id'] },
      borrow: { required: ['amount_yuan'], optional: ['collateral_id'] },
      repay: { required: ['amount_yuan'], optional: ['loan_id', 'bank_id'] },
      transfer: { required: ['amount_yuan', 'to_account_id'], optional: ['bank_id'] },
      open_account: { optional: ['bank_id'] },
      open_term: { required: ['amount_yuan', 'term_days'], optional: ['bank_id'] },
      close_term: { required: ['term_id'], optional: ['bank_id'] },
      post_rate: { required: ['product', 'rate_percent'], optional: ['bank_id'] },
      offer_loan: {
        required: ['to_person', 'amount_yuan', 'rate_percent', 'term_days'],
        optional: ['bank_id'],
      },
      accept_loan: { required: ['loan_offer_id'], optional: ['bank_id'] },
      escrow_lock: { required: ['amount_yuan', 'to_person'], optional: ['purpose'] },
      escrow_release: { required: ['escrow_id'] },
      escrow_settle: { required: ['escrow_id'] },
    },
  },
  civic_governance: {
    by: 'action',
    actions: {
      stand: { required: ['office'], optional: ['text'] },
      withdraw_candidacy: { required: ['office'] },
      vote_election: { required: ['office', 'candidate_id'] },
      propose_bill: { required: ['policy_key', 'policy_value'], optional: ['text'] },
      vote_bill: { required: ['bill_id', 'choice'] },
      object_bill: { required: ['bill_id', 'text'] },
      decree: { required: ['policy_key', 'policy_value'], optional: ['text'] },
      public_spend: { required: ['to_account', 'amount_yuan'], optional: ['text'] },
      petition_remove: { required: ['person_id', 'text'] },
      petition_overturn: { required: ['decision_id', 'text'] },
      tax_pay: { required: ['assessment_id'], optional: ['amount_yuan'] },
      migrate: { required: ['move_kind'], optional: ['to_town_id', 'amount_yuan'] },
      leave_town: {},
    },
  },
  court_case: {
    by: 'action',
    actions: {
      file: { required: ['against', 'text'], optional: ['amount_yuan'] },
      answer: { required: ['case_id', 'text'] },
      rule: { required: ['case_id', 'text', 'remedies'] },
      withdraw: { required: ['case_id'] },
    },
  },
};

export const TOWN_TOOLS_BY_NAME: ReadonlyMap<string, ResidentToolDefinition> = new Map(
  TOWN_TOOLS.map((tool) => [tool.name, tool]),
);

export function isTownTool(name: string): name is TownToolName {
  return TOWN_TOOLS_BY_NAME.has(name);
}

/** Names the tools a town was founded and run with, in its manifest and in experiment records. */
export const TOWN_TOOL_CONTRACT_SHA256 = createHash('sha256')
  .update(JSON.stringify([TOWN_TOOLS, TOOL_ACTIONS]))
  .digest('hex');
