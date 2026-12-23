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
 *   `loan_id`), never an overloaded `target`. * - A description says what the name does not. A string is at most 120 characters and a number above
 *   0 unless its schema says otherwise (`toolArguments.ts`).
 * - What the town can tell from the other arguments or from its own facts is not asked for.
 * - `TOOL_ACTIONS` says which arguments each action needs and which it can use. A missing one is
 *   refused by name; one the action cannot use is refused too, never dropped silently.
 */

import { createHash } from 'node:crypto';
import { BUY_FROM } from '@aivilization/enterprise';

type StringSchema = {
  readonly type: 'string';
  readonly description?: string;
  readonly enum?: readonly string[];
  readonly minLength?: number;
  readonly maxLength?: number;
};
type NumberSchema = {
  readonly type: 'number' | 'integer';
  readonly description?: string;
  readonly minimum?: number;
  readonly maximum?: number;
};
type BooleanSchema = { readonly type: 'boolean'; readonly description?: string };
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

const PERSON = { type: 'string', description: 'Resident ID or name' } as const;
const FIRM = { type: 'string', description: 'Firm ID or name' } as const;
const PLACE = { type: 'string', description: 'Place ID or name' } as const;
const COMMODITY = { type: 'string' } as const;
const AS_FIRM = {
  type: 'string',
  description: 'Act for this firm you run, with its cash and warehouse',
} as const;
const YUAN = { type: 'number' } as const;
const COUNT = { type: 'integer' } as const;
const UNITS = { type: 'number' } as const;
const HOURS = { type: 'number', maximum: 8 } as const;

const BUY_FROM_ARG = {
  type: 'string',
  enum: BUY_FROM,
  description: 'Whom to buy from: whoever is cheaper, the town first, or the port alone',
} as const;

const SKU_ITEM = {
  type: 'object',
  properties: {
    commodity: COMMODITY,
    retail_price_yuan: { ...YUAN, description: 'Shelf unit price' },
    target_shelf: { type: 'integer', minimum: 0, description: 'Units on the counter' },
    target_stock: {
      type: 'integer',
      minimum: 0,
      description: 'Units kept in all: made or bought up to this, 0 = no more',
    },
    max_buy_price_yuan: { ...YUAN, description: 'Restock price cap' },
  },
  required: ['commodity'],
  additionalProperties: false,
} as const;

/** So many units of one good. */
const GOODS_ITEM = {
  type: 'object',
  properties: { commodity: COMMODITY, quantity: UNITS },
  required: ['commodity', 'quantity'],
  additionalProperties: false,
} as const;

const PAYMENT_ITEM = {
  type: 'object',
  properties: {
    from_person: PERSON,
    to_person: PERSON,
    amount_yuan: YUAN,
    due_time: { type: 'string', description: 'When (of several: the first)' },
    every_days: { ...COUNT, description: 'Again every N days' },
    times: COUNT,
    until_time: { type: 'string', description: 'Instead of times' },
  },
  required: ['from_person', 'to_person', 'amount_yuan', 'due_time'],
  additionalProperties: false,
} as const;

const REMEDY_ITEM = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: ['dismiss', 'transfer', 'fine', 'judgment-obligation', 'discharge'],
      description:
        'transfer: pay amount_yuan now. judgment-obligation: owe it until due_time. fine: pay it to the treasury. discharge: cancel obligation_id. dismiss: reject the claim',
    },
    from_id: { type: 'string', description: 'Payer (default: defendant)' },
    to_id: { type: 'string', description: 'Payee (default: plaintiff)' },
    amount_yuan: YUAN,
    obligation_id: { type: 'string', description: 'e.g. A12.1' },
    due_time: { type: 'string', description: 'e.g. 7 天后' },
  },
  required: ['kind'],
  additionalProperties: false,
} as const;

export const TOWN_TOOLS = [
  {
    name: 'query_table',
    description:
      'Read one complete town table (TSV). Use it when you do not know a price, an ID or who is available.',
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
        },
        scope: {
          type: 'string',
          enum: ['all', 'mine', 'open'],
          description: 'mine = your records; open = what can be acted on now',
        },
        side: { type: 'string', enum: ['all', 'buy', 'sell'], description: 'Market side (market)' },
        place_id: { ...PLACE, description: 'Only rows at this place' },
        filter: { type: 'string', description: 'Only rows matching this commodity, name or ID' },
      },
      required: ['topic'],
      additionalProperties: false,
    },
  },
  {
    name: 'go_to',
    description:
      'Travel to a place, a firm or wherever a resident is now. It takes time; act there after you arrive.',
    parameters: {
      type: 'object',
      properties: {
        destination: { type: 'string', description: 'ID or name of a place, firm or resident' },
        mode: {
          type: 'string',
          enum: ['auto', 'walk', 'ebike', 'transit'],
          description: 'Default auto: ebike if you own one, else walk up to 30 min, else bus',
        },
        max_fare_yuan: { type: 'number', minimum: 0, description: 'Bus fare cap' },
      },
      required: ['destination'],
      additionalProperties: false,
    },
  },
  {
    name: 'eat_or_use',
    description:
      'Eat food, take medicine or use up an item you carry. If you have none, market_buy it first.',
    parameters: {
      type: 'object',
      properties: {
        item: { type: 'string', description: 'Item in your inventory, or a prepaid card ID' },
        quantity: { ...UNITS, description: 'Default 1' },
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
        },
        hours: {
          type: 'number',
          maximum: 12,
          description: 'Hours of sleep (default: until morning), or of play at a paid venue',
        },
        gathering_id: { type: 'string', description: 'Gathering, venue or prepaid card ID' },
        title: { type: 'string', description: 'Name of the gathering you open' },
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
        action: { type: 'string', enum: ['doctor', 'study', 'exam'] },
        hours: { ...HOURS, description: 'Duration (default: doctor 1; study 2, minors 3)' },
        exam_level: {
          ...COUNT,
          maximum: 5,
          description: 'Education level to sit for (default: your next level)',
        },
        venue_id: {
          type: 'string',
          description: 'Paid class venue or prepaid card (study; default: the school you are at)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'work_shift',
    description:
      'Work a paid shift at your job or your own firm, or stop what your body is doing now.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'stop'] },
        firm_id: { ...FIRM, description: 'Which workplace, if you have more than one (start)' },
        recipe_id: {
          type: 'string',
          description: 'What to produce, for the owner of a producing firm (default: its line)',
        },
        hours: { ...HOURS, description: 'Shift length (default 4)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'cook_or_craft',
    description:
      'Cook a dish or make a thing by a recipe of your own, at home (it has stove, knife and power) or at your firm. A firm makes its usual products with work_shift.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['try', 'register', 'make'],
          description:
            'try: something new, once; it may fail and use up the materials. register: keep what you tried with success as your recipe, or rename or open it. make: a registered recipe again',
        },
        recipe_name: { type: 'string', maxLength: 24, description: 'What you call it' },
        materials: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: GOODS_ITEM,
          description: 'What goes in (try). For food, only edible things',
        },
        method: {
          type: 'string',
          enum: ['mix', 'heat', 'cut', 'refine'],
          description:
            'heat = cook or fire; cut = cut or grind; refine = separate out the fine part (try)',
        },
        recipe_id: { type: 'string', description: 'The recipe_id you were told (register/make)' },
        times: { ...COUNT, description: 'How many times over (make; default 1)' },
        is_public: { type: 'boolean', description: 'Everybody may read and make it (register)' },
        firm_id: { ...FIRM, description: 'Your firm, to use its warehouse (default: at home)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'leave_town',
    description:
      'Go to work elsewhere for some days, to live in another town, or away for good. While you work away wages arrive by themselves: just call wait_until.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['work_away', 'home_leave', 'return', 'migrate', 'leave_for_good'],
          description:
            'home_leave: visit home, keeping the job. return: come home early, paid for the days worked, or go back to work from home leave. leave_for_good: from the town gate, with your money and goods',
        },
        destination_id: { type: 'string', description: 'Where to work (work_away; see jobs)' },
        days: { ...COUNT, maximum: 365, description: 'Days to work away (default 30)' },
        move_kind: {
          type: 'string',
          enum: ['settle', 'sojourn', 'return'],
          description: 'For good, for a while, or back where you came from (migrate)',
        },
        to_town_id: { type: 'string', description: 'Town to move to (migrate)' },
        amount_yuan: { ...YUAN, description: 'Cash you take along (migrate)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_habit',
    description:
      'Keep a daily habit your body carries out by itself, so you need not decide it every day.',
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
        habit_id: { type: 'string', description: 'Habit ID' },
        item: { type: 'string', description: 'Food to eat or good to keep buying' },
        place_id: { ...PLACE, description: 'Workplace (commute-work; default: your job)' },
        at_time: { type: 'string', description: 'Start HH:MM (sleep/commute-work)' },
        until_time: { type: 'string', description: 'End HH:MM (sleep/commute-work)' },
        below_threshold: {
          type: 'number',
          minimum: 0,
          description: 'Eat below this satiety (default 40); buy below this stock (default 1)',
        },
        max_price_yuan: { ...YUAN, description: 'Unit price cap (buy)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'wait_until',
    description:
      'End this wake. You wake at until_time, or earlier if something needs you. Put unfinished business in summary: you read it first next time.',
    parameters: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          maxLength: 500,
          description: 'One or two short Chinese sentences: where you stopped, what comes next',
        },
        until_time: {
          type: 'string',
          description: 'e.g. 明天 07:00, 第 6 天 08:30, 3 小时后 (default: 1 天后)',
        },
      },
      required: ['summary'],
      additionalProperties: false,
    },
  },
  {
    name: 'talk',
    description:
      'Say something to people. Whoever is here hears it; somebody elsewhere gets it as a private message if you have their contact, else go to them.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', maxLength: 2000, description: 'What you say' },
        to_person: {
          type: 'string',
          description: 'Resident ID or name, several separated by 、 (default: everyone here)',
        },
        group_id: {
          type: 'string',
          description: 'Say it in this group; to_person is invited into it',
        },
        new_group: {
          type: 'string',

          description: 'Name of a group to open with to_person',
        },
        swap_contacts: {
          type: 'boolean',
          description: 'Also swap contacts with to_person, who must be here',
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'post_public',
    description:
      'Write for everybody to read: a post on a board, a notice where you stand, or a review. To speak to people use talk.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['post', 'reply', 'edit', 'delete', 'notice', 'take_down_notice', 'review'],
        },
        text: { type: 'string', maxLength: 2000, description: 'What you write' },
        title: { type: 'string', description: 'Title (post/edit)' },
        board_id: {
          type: 'string',
          description: 'Board, e.g. app-community (default) or app-shops (post)',
        },
        post_id: { type: 'string', description: 'Post you reply to, edit or delete' },
        notice_id: { type: 'string', description: 'Notice to take down' },
        record_id: {
          type: 'string',
          description: 'Order, job, doctor visit, office act or ruling (review)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'transfer_pay',
    description:
      'Give money, goods or both to someone, one way. Paying the exact sum you owe settles that debt. To buy use market_buy.',
    parameters: {
      type: 'object',
      properties: {
        to_account: {
          type: 'string',
          description: 'Resident ID/name, enterprise:<firm_id>, or public (the town treasury)',
        },
        amount_yuan: { type: 'number', minimum: 0, description: 'Money' },
        commodity: { type: 'string', description: 'Goods to hand over' },
        quantity: { ...UNITS, description: 'How many of them' },
        purpose: { type: 'string', maxLength: 160 },
      },
      required: ['to_account'],
      additionalProperties: false,
    },
  },
  {
    name: 'market_buy',
    description:
      'Buy from a counter, stall or posted offer in town, book a service on offer, or order online. For the outside port or another town use port_or_intertown_trade.',
    parameters: {
      type: 'object',
      properties: {
        item_or_offer_id: {
          type: 'string',
          description: 'Commodity name (cheapest in stock is chosen) or an exact offer ID',
        },
        quantity: { ...COUNT, description: 'Default 1' },
        max_price_yuan: { ...YUAN, description: 'Unit price cap; nothing is bought above it' },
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
      'Put goods, a bundle or a prepaid card up for sale, change its price, take it down, or run a market-day stall. A shop stocks its counter by set_shop_policy.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'reprice', 'withdraw', 'stall'],
          description: 'stall: rent one for the day, and list a commodity on it',
        },
        commodity: { type: 'string', description: 'Goods to list' },
        offer_id: { type: 'string', description: 'Your offer (reprice/withdraw)' },
        quantity: { ...COUNT, description: 'Default 1' },
        unit_price_yuan: { ...YUAN, description: 'For one unit' },
        place_id: { ...PLACE, description: 'Where to sell (default: your shop, else here)' },
        as_enterprise_id: AS_FIRM,
        bundle_items: {
          type: 'array',
          minItems: 1,
          maxItems: 12,
          items: GOODS_ITEM,
          description: 'Goods sold together as one bundle, instead of a commodity',
        },
        service_text: {
          type: 'string',
          maxLength: 200,
          description: 'Service in the bundle, e.g. 到店茶座1小时',
        },
        card_uses: { ...COUNT, minimum: 2, description: 'Also sell it as an N-use card' },
        card_price_yuan: { ...YUAN, description: 'Price of the whole card' },
        card_valid_days: { ...COUNT, maximum: 180, description: 'Days it is valid (default 30)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'port_or_intertown_trade',
    description:
      'Import or export goods at the outside port at its quoted price, or trade with a partner town.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['import', 'export', 'intertown_buy', 'intertown_sell'],
        },
        commodity: COMMODITY,
        quantity: UNITS,
        unit_price_yuan: {
          ...YUAN,
          description: 'Most you pay or least you take for one (default: as quoted)',
        },
        offer_id: { type: 'string', description: 'Offer to buy whole (intertown_buy)' },
        as_enterprise_id: AS_FIRM,
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'fulfill_order',
    description:
      'Hand over or ship what you sold, confirm what you received, collect a parcel, deliver a courier gig, get or give a refund, or use a prepaid card.',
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
        },
        order_id: { type: 'string', description: 'Order, parcel, gig or prepaid card ID' },
        refund_yuan: { ...YUAN, description: 'Part a seller gives back (default: all)' },
        uses: { ...COUNT, description: 'Card uses to spend (default 1)' },
      },
      required: ['action', 'order_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'job_employment',
    description:
      'Get a job, leave it or claim unpaid wages; or, for your firm, advertise jobs, hire somebody, change their hours or lay them off. For one piece of work use propose_agreement.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['apply', 'leave', 'claim_wage', 'post_job', 'hire', 'layoff'],
          description:
            'apply: you are in at once where a job is advertised, else the owner has to agree. hire: they have to agree; for your own staff, new hours',
        },
        firm_id: { ...FIRM, description: 'The firm (default: your job, or the one firm you run)' },
        public_post: {
          type: 'string',
          description: 'Public post, e.g. 公务员, 医生, 护士, 教师, 环卫工 (apply)',
        },
        employee_id: { ...PERSON, description: 'Whom to hire or lay off' },
        occupation_name: { type: 'string', description: "The job (default: the firm's own)" },
        open_slots: { type: 'integer', minimum: 0, description: 'Vacancies; 0 = none (post_job)' },
        daily_wage_yuan: { ...YUAN, description: 'Daily wage' },
        work_from: { type: 'string', description: 'Day starts HH:MM (default 08:00)' },
        work_until: { type: 'string', description: 'Day ends HH:MM (default 16:00)' },
        payday_days: { ...COUNT, description: 'Wages settled every N days (default 30)' },
        until_time: { type: 'string', description: 'End of the contract (default 365 天后)' },
        text: { type: 'string', maxLength: 400, description: 'What you say with it' },
        counter_ref_id: { type: 'string', description: 'Open offer (A12) this one replaces' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_enterprise',
    description:
      'Found or close a firm, move it, choose what it produces, put money in or take profit out. Prices and restocking are in set_shop_policy, staff in job_employment.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['found', 'close', 'move', 'set_line', 'fund', 'dividend'],
        },
        firm_id: { ...FIRM, description: 'Your firm (default: the only one you own)' },
        firm_name: { type: 'string', description: 'Name of the new firm (found)' },
        industry_tag: {
          type: 'string',
          description: 'Industry, e.g. food-processing, catering, retail (found)',
        },
        occupation_name: { type: 'string', description: 'What its staff do (found)' },
        place_id: {
          ...PLACE,
          description:
            'Your own or rented building, or a shop the town lets by the month (found/move; none: sell at the market)',
        },
        recipe_id: { type: 'string', description: 'Recipe of the trade, or your own (set_line)' },
        amount_yuan: {
          ...YUAN,
          description: 'Capital (found), money put in (fund) or taken out (dividend)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_shop_policy',
    description:
      'Set prices, restocking, managers and services of a firm you run. Only what you pass changes.',
    parameters: {
      type: 'object',
      properties: {
        firm_id: { ...FIRM, description: 'Your firm (default: the only one you run)' },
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
          items: COMMODITY,
          description: 'Goods to stop carrying',
        },
        auto_restock: { type: 'boolean', description: 'Restock every 6 hours by itself' },
        buy_from: BUY_FROM_ARG,
        cash_reserve_yuan: { type: 'number', minimum: 0, description: 'Cash restocking leaves' },
        manager_ids: {
          type: 'array',
          maxItems: 8,
          items: { type: 'string', description: 'Employee ID' },
          description: 'Staff who may run it for you; [] removes all',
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
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_agreement',
    description:
      'Offer someone a binding deal; nothing happens until everybody it names accepts. For a steady job use job_employment.',
    parameters: {
      type: 'object',
      properties: {
        template: {
          type: 'string',
          enum: [
            'loan',
            'payment',
            'sale',
            'supply',
            'paid_task',
            'rent',
            'meet',
            'promise',
            'joint',
          ],
          description:
            'loan: you lend now. payment: you pay later, once or regularly. sale: you hand over goods now. supply: goods later, once or regularly, paid as they arrive. paid_task: work, once or several times, paid when the payer confirms it. rent: you rent their place. promise: you do something unpaid. joint: who pays whom among several people',
        },
        to_person: {
          type: 'string',
          maxLength: 400,
          description: 'Resident ID or name (joint: all others who sign, separated by 、)',
        },
        text: {
          type: 'string',
          maxLength: 400,
          description: 'The offer in plain Chinese; it is said or sent to them at once',
        },
        my_side: {
          type: 'string',
          enum: ['provide', 'pay'],
          description: 'supply/paid_task: you deliver or do it, or you pay for it',
        },
        amount_yuan: {
          ...YUAN,
          description: 'loan: lent. payment/paid_task: each time. rent: the whole rent',
        },
        repay_yuan: { ...YUAN, description: 'loan: total to pay back' },
        commodity: { type: 'string', description: 'sale/supply: goods' },
        unit_price_yuan: { ...YUAN, description: 'sale/supply: price of one unit' },
        quantity: {
          ...UNITS,
          description: 'sale/supply: units each time. rent: beds of a home (default: all of it)',
        },
        task: {
          type: 'string',
          maxLength: 300,
          description: 'paid_task/promise: what will be done. meet: where and what for',
        },
        due_time: {
          type: 'string',
          description:
            'When it is paid (back), delivered, done or met, or first so, e.g. 第 7 天 18:00, 3 天后. sale: only if they pay later. rent: when it begins',
        },
        every_days: {
          ...COUNT,
          description: 'payment/supply/paid_task: again every N days',
        },
        times: { ...COUNT, description: 'How many in all' },
        until_time: { type: 'string', description: 'Last time it may fall on. rent: when it ends' },
        place_id: {
          ...PLACE,
          description: "rent: place or property ID. paid_task: where (default: the payer's shop)",
        },
        collateral: { type: 'string', description: 'loan: goods or property ID they pledge' },
        collateral_quantity: { ...UNITS, description: 'loan: units of the pledged goods' },
        payments: {
          type: 'array',
          minItems: 1,
          maxItems: 24,
          items: PAYMENT_ITEM,
          description: 'joint: every payment between the signers',
        },
        as_enterprise_id: { ...FIRM, description: 'supply: your firm, if you run several' },
        their_enterprise_id: { ...FIRM, description: 'supply: their firm, if they run several' },
        expires_time: { type: 'string', description: 'When the offer lapses (default 1 天后)' },
        counter_ref_id: { type: 'string', description: 'Open offer (A12) this one replaces' },
      },
      required: ['template', 'to_person', 'text'],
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
          description: 'A12, A12.2 or a service order ID',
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
            'accept/decline an offer; withdraw your own; pay (or hand over) what you owe; confirm they did it, which pays them; forgive, extend, assign or enforce what they owe you; start, complete or dispute a service order',
        },
        due_time: { type: 'string', description: 'New due time (extend)' },
        to_person: { ...PERSON, description: 'Who takes the claim over (assign)' },
      },
      required: ['ref_id', 'answer'],
      additionalProperties: false,
    },
  },
  {
    name: 'build_on_land',
    description: 'Put up a building: get the land, then the permit, then build.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['land_grant', 'permit_apply', 'permit_decide', 'build', 'build_contract'],
          description:
            'build: open a site with a crew of your own, which buys and works as you set here. build_contract: offer a firm the whole job at a price. Either also goes on with a building left unfinished. permit_decide: for the officer in charge',
        },
        parcel_id: { type: 'string', description: 'Parcel ID' },
        permit_id: { type: 'string', description: 'Permit ID (permit_decide)' },
        building_use: {
          type: 'string',
          enum: ['residential', 'commercial', 'mixed-use', 'industrial', 'civic'],
          description: 'What the building is for (land_grant/permit_apply)',
        },
        area_sqm: {
          type: 'number',
          description: 'Floor area in ㎡ (default: as permitted)',
        },
        building_spec: { type: 'string', description: 'e.g. old-brick, new-frame, workshop-shed' },
        decision: { type: 'string', enum: ['grant', 'refuse'] },
        reason: { type: 'string', maxLength: 300, description: 'Why (permit_decide)' },
        budget_yuan: {
          ...YUAN,
          description: 'For material and wages; the rest comes back (build)',
        },
        daily_wage_yuan: { ...YUAN, description: 'Pay for a day (build)' },
        open_slots: { type: 'integer', minimum: 0, description: 'How many to hire (build)' },
        buy_from: BUY_FROM_ARG,
        firm_id: { ...FIRM, description: 'The firm that is to build it (build_contract)' },
        price_yuan: {
          ...YUAN,
          description:
            'Price of the job (build_contract), or your bid (land_grant; default: as asked)',
        },
        advance_yuan: { ...YUAN, description: 'Part paid in advance (build_contract)' },
        due_time: { type: 'string', description: 'Finished by, e.g. 20 天后 (build_contract)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_property',
    description:
      'Move, leave or upgrade your home, connect utilities, sell or pledge property. To rent a place use propose_agreement(template="rent").',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'home_move',
            'home_leave',
            'home_upgrade',
            'utility_connect',
            'sell',
            'pledge',
            'release_pledge',
          ],
        },
        place_id: { ...PLACE, description: 'New home (home_move)' },
        connection_id: { type: 'string', description: 'Connection ID (utility_connect)' },
        property_id: { type: 'string', description: 'Property ID (sell/pledge)' },
        to_person: { ...PERSON, description: 'Buyer (sell) or lender (pledge)' },
        amount_yuan: { ...YUAN, description: 'Price (sell) or debt secured (pledge)' },
        pledge_id: { type: 'string', description: 'Pledge ID (release_pledge)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'bank_account',
    description:
      'Save, withdraw, borrow and repay at the town bank, or use a commercial bank (bank_id). Also holds escrow between residents.',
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
          description: 'post_rate and offer_loan are for bank officers',
        },
        amount_yuan: YUAN,
        bank_id: { type: 'string', description: 'Commercial bank (default: town bank)' },
        collateral_id: {
          type: 'string',
          description: 'Property or parcel you pledge (borrow)',
        },
        loan_id: { type: 'string', description: 'Loan to repay (default: oldest)' },
        to_account_id: { type: 'string', description: 'Receiving account (transfer)' },
        term_id: { type: 'string', description: 'Term deposit (close_term)' },
        term_days: { ...COUNT, description: 'Length (open_term/offer_loan)' },
        product: {
          type: 'string',
          enum: ['demand-deposit', 'term-deposit'],
          description: 'Which rate (post_rate)',
        },
        rate_percent: { type: 'number', minimum: 0, description: 'Yearly interest rate in %' },
        to_person: { ...PERSON, description: 'Borrower (offer_loan) or beneficiary (escrow_lock)' },
        loan_offer_id: { type: 'string', description: 'Loan offer (accept_loan)' },
        escrow_id: { type: 'string', description: 'Escrow (release/settle)' },
        purpose: { type: 'string', maxLength: 160 },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'vote',
    description:
      'Cast the one vote of your household: for a candidate (candidate_id), or on a bill (bill_id and choice).',
    parameters: {
      type: 'object',
      properties: {
        candidate_id: { ...PERSON, description: 'Whom you vote for' },
        office: {
          type: 'string',
          enum: ['mayor', 'judge'],
          description: 'Only if they stand for both',
        },
        bill_id: { type: 'string', description: 'Bill you vote on' },
        choice: { type: 'string', enum: ['yes', 'no', 'abstain'], description: 'On the bill' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'civic_governance',
    description:
      'Stand in elections, propose bills, petition, pay taxes; office holders act with decree and public_spend. Policies and their keys are in query_table(topic="gov").',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'stand',
            'withdraw_candidacy',
            'propose_bill',
            'object_bill',
            'decree',
            'public_spend',
            'petition_remove',
            'petition_overturn',
            'tax_pay',
          ],
          description:
            'propose_bill asks residents to vote on a policy change; decree makes it at once',
        },
        office: {
          type: 'string',
          enum: ['mayor', 'judge'],
          description: 'withdraw_candidacy: only if you stand for both',
        },
        bill_id: { type: 'string', description: 'Bill (object_bill)' },
        policy_key: {
          type: 'string',
          description: 'Policy key from the gov table, e.g. tax.trade_percent',
        },
        policy_value: {
          type: 'string',
          description: 'New value, in the unit shown there, e.g. 8 or 1,4,7',
        },
        person_id: { ...PERSON, description: 'Officer to remove (petition_remove)' },
        decision_id: {
          type: 'string',
          description: 'Bill or office act to overturn (petition_overturn)',
        },
        to_account: {
          type: 'string',
          description: 'Resident, firm, common account or public project (public_spend)',
        },
        assessment_id: { type: 'string', description: 'Tax bill ID (tax_pay)' },
        amount_yuan: { ...YUAN, description: 'Money paid' },
        text: { type: 'string', maxLength: 1000, description: 'Your reason or statement' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'court_case',
    description: 'Sue someone, answer a case, withdraw yours, or (as judge) rule on one.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['file', 'answer', 'rule', 'withdraw'],
        },
        against: {
          type: 'string',
          description: 'Obligation, agreement, resident or firm you sue (file)',
        },
        amount_yuan: { ...YUAN, description: 'Sum you claim (file)' },
        case_id: { type: 'string', description: 'Case ID (answer/rule/withdraw)' },
        text: { type: 'string', maxLength: 1000, description: 'Your claim, answer or reasoning' },
        remedies: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: REMEDY_ITEM,
          description: 'What you order (rule)',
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

/** Which arguments one action (or template, or answer) needs, and which others it can use. */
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

const OFFER = ['expires_time', 'counter_ref_id'] as const;
const AGAIN = ['every_days', 'times', 'until_time'] as const;
/** What a contract of employment says; what is left out, the town's own terms fill in. */
const JOB_TERMS = [
  'occupation_name',
  'daily_wage_yuan',
  'work_from',
  'work_until',
  'payday_days',
  'until_time',
  'text',
  'counter_ref_id',
] as const;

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
    actions: { start: { optional: ['firm_id', 'recipe_id', 'hours'] }, stop: {} },
  },
  cook_or_craft: {
    by: 'action',
    actions: {
      try: { required: ['recipe_name', 'materials', 'method'], optional: ['firm_id'] },
      register: { required: ['recipe_id'], optional: ['recipe_name', 'is_public'] },
      make: { required: ['recipe_id'], optional: ['times', 'firm_id'] },
    },
  },
  leave_town: {
    by: 'action',
    actions: {
      work_away: { required: ['destination_id'], optional: ['days'] },
      home_leave: {},
      return: {},
      migrate: { required: ['move_kind'], optional: ['to_town_id', 'amount_yuan'] },
      leave_for_good: {},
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
  post_public: {
    by: 'action',
    actions: {
      post: { required: ['text'], optional: ['board_id', 'title'] },
      reply: { required: ['post_id', 'text'] },
      edit: { required: ['post_id', 'text'], optional: ['title'] },
      delete: { required: ['post_id'] },
      notice: { required: ['text'] },
      take_down_notice: { required: ['notice_id'] },
      review: { required: ['record_id', 'text'] },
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
      stall: {
        optional: ['place_id', 'commodity', 'quantity', 'unit_price_yuan', 'as_enterprise_id'],
      },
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
      apply: { optional: ['firm_id', 'public_post', ...JOB_TERMS] },
      leave: { optional: ['firm_id'] },
      claim_wage: { optional: ['firm_id'] },
      post_job: {
        required: ['open_slots'],
        optional: ['firm_id', 'daily_wage_yuan', 'occupation_name'],
      },
      hire: { required: ['employee_id'], optional: ['firm_id', ...JOB_TERMS] },
      layoff: { required: ['employee_id'], optional: ['firm_id'] },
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
      fund: { required: ['amount_yuan'], optional: ['firm_id'] },
      dividend: { required: ['amount_yuan'], optional: ['firm_id'] },
    },
  },
  propose_agreement: {
    by: 'template',
    actions: {
      loan: {
        required: ['amount_yuan', 'repay_yuan', 'due_time'],
        optional: ['collateral', 'collateral_quantity', ...OFFER],
      },
      payment: { required: ['amount_yuan', 'due_time'], optional: [...AGAIN, ...OFFER] },
      sale: {
        required: ['commodity', 'quantity', 'unit_price_yuan'],
        optional: ['due_time', ...OFFER],
      },
      supply: {
        required: ['my_side', 'commodity', 'quantity', 'unit_price_yuan', 'due_time'],
        optional: [...AGAIN, 'as_enterprise_id', 'their_enterprise_id', ...OFFER],
      },
      paid_task: {
        required: ['my_side', 'task', 'amount_yuan', 'due_time'],
        optional: [...AGAIN, 'place_id', ...OFFER],
      },
      rent: {
        required: ['place_id', 'amount_yuan', 'due_time', 'until_time'],
        optional: ['quantity'],
      },
      meet: { required: ['task', 'due_time'], optional: OFFER },
      promise: { required: ['task', 'due_time'], optional: OFFER },
      joint: { required: ['payments'], optional: OFFER },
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
  build_on_land: {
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
        optional: ['area_sqm', 'building_spec', 'advance_yuan'],
      },
    },
  },
  manage_property: {
    by: 'action',
    actions: {
      home_move: { required: ['place_id'] },
      home_leave: {},
      home_upgrade: {},
      utility_connect: { required: ['connection_id'] },
      sell: { required: ['property_id', 'to_person', 'amount_yuan'] },
      pledge: { required: ['property_id', 'to_person', 'amount_yuan'] },
      release_pledge: { required: ['pledge_id'] },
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
      withdraw_candidacy: { optional: ['office'] },
      propose_bill: { required: ['policy_key', 'policy_value'], optional: ['text'] },
      object_bill: { required: ['bill_id', 'text'] },
      decree: { required: ['policy_key', 'policy_value'], optional: ['text'] },
      public_spend: { required: ['to_account', 'amount_yuan'], optional: ['text'] },
      petition_remove: { required: ['person_id', 'text'] },
      petition_overturn: { required: ['decision_id', 'text'] },
      tax_pay: { required: ['assessment_id'], optional: ['amount_yuan'] },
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
