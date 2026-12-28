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
import { HOUSE_KINDS } from '@aivilization/premises';
import { PUBLIC_INFRA_TARGET_IDS } from '@aivilization/world';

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
  description: 'For a firm you run, with its cash and warehouse',
} as const;
const YUAN = { type: 'number' } as const;
const COUNT = { type: 'integer' } as const;
const UNITS = { type: 'number' } as const;
const HOURS = { type: 'number', maximum: 8 } as const;

const BUY_FROM_ARG = {
  type: 'string',
  enum: BUY_FROM,
  description: 'Whoever is cheaper, the town first, or the port alone',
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

/** One holder of a firm, from now on. */
const PARTNER_ITEM = {
  type: 'object',
  properties: {
    person: PERSON,
    amount_yuan: { ...YUAN, minimum: 0, description: 'Puts in now' },
    takes_yuan: { ...YUAN, minimum: 0, description: 'Takes out now' },
    share_percent: {
      type: 'number',
      minimum: 0,
      maximum: 100,
      description: 'Share of profit and loss (default: by money put in); 0 = leaves',
    },
  },
  required: ['person'],
  additionalProperties: false,
} as const;

const PAYMENT_ITEM = {
  type: 'object',
  properties: {
    from_person: PERSON,
    to_person: { ...PERSON, description: 'Resident, or public: the town, if the mayor signs' },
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
      enum: ['dismiss', 'transfer', 'fine', 'judgment-obligation', 'discharge', 'foreclose'],
      description:
        'transfer: pay amount_yuan now. judgment-obligation: owe it until due_time. fine: pay it to the treasury. discharge: cancel obligation_id. dismiss: reject the claim. foreclose: the pledged house pays the bank loan',
    },
    from_id: { type: 'string', description: 'Payer (default: defendant)' },
    to_id: { type: 'string', description: 'Payee (default: plaintiff)' },
    amount_yuan: YUAN,
    obligation_id: { type: 'string', description: 'A12.1, or A12 to end it all' },
    due_time: { type: 'string', description: 'e.g. 7 天后' },
  },
  required: ['kind'],
  additionalProperties: false,
} as const;

export const TOWN_TOOLS = [
  {
    name: 'query_table',
    description: 'Read one complete town table (TSV): prices, IDs, who is available.',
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
            'certificates',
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
        side: {
          type: 'string',
          enum: ['all', 'buy', 'sell'],
          description: 'What you want to do (market)',
        },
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
      'Travel to a place, a firm, wherever a resident is now, or another town and back. It takes time; act there after you arrive.',
    parameters: {
      type: 'object',
      properties: {
        destination: {
          type: 'string',
          description: 'ID or name of a place, firm, resident or town',
        },
        mode: {
          type: 'string',
          enum: ['auto', 'walk', 'ebike', 'transit'],
          description: 'Default auto: ebike if you own one, else walk up to 30 min, else bus',
        },
        max_fare_yuan: { type: 'number', minimum: 0, description: 'Bus fare cap' },
        cash_yuan: { ...YUAN, description: 'Cash to take to another town (default: all)' },
      },
      required: ['destination'],
      additionalProperties: false,
    },
  },
  {
    name: 'eat_or_use',
    description:
      'Eat food, take medicine or use up an item you carry. If you have none: market_buy.',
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
    description: 'Sleep, wake up, or play at a paid venue.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['sleep', 'wake', 'play'],
        },
        hours: {
          type: 'number',
          maximum: 12,
          description: 'Hours of sleep (default: until morning) or of play',
        },
        venue_id: { type: 'string', description: 'Paid venue or prepaid card (play)' },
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
        hours: { ...HOURS, description: 'Shift length (default 4 or more)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'cook_or_craft',
    description:
      'Cook or make a recipe at home or your firm. A firm makes its line with work_shift.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['try', 'register', 'make'],
          description:
            'try: new recipe, once; may fail. make: again what worked. register: save your recipe (adults)',
        },
        recipe_name: { type: 'string', maxLength: 24, description: 'What you call it' },
        materials: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: GOODS_ITEM,
          description: 'Ingredients (try)',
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
      'Work elsewhere for some days, move your home to another town, or go away for good. To visit a town: go_to. Wages from away arrive by themselves: just wait_until.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['work_away', 'home_leave', 'return', 'migrate', 'leave_for_good'],
          description:
            'home_leave: visit home, keeping the job. return: come home early, or go back to work from home leave. leave_for_good: from the town gate, with all you have',
        },
        destination_id: { type: 'string', description: 'Where to work (work_away; see jobs)' },
        days: { ...COUNT, maximum: 365, description: 'Days to work away (default 30)' },
        to_town_id: { type: 'string', description: 'Town to move to (migrate)' },
        with_children: { type: 'boolean', description: 'Take wards (migrate)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_habit',
    description:
      'Keep a daily habit your body carries out by itself. Yours are in query_table(topic="calendar").',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['set', 'pause', 'resume', 'cancel'],
          description: 'set creates a habit or changes the one you have',
        },
        kind: {
          type: 'string',
          enum: ['sleep', 'eat', 'commute-work', 'buy'],
          description: 'You have one of each kind; buy: one per item',
        },
        item: { type: 'string', description: 'Food to eat or good to keep buying' },
        place_id: { ...PLACE, description: 'Workplace (commute-work; default: your job)' },
        at_time: { type: 'string', description: 'Start HH:MM (sleep/commute-work)' },
        until_time: { type: 'string', description: 'End HH:MM (sleep/commute-work)' },
        below_threshold: {
          type: 'number',
          minimum: 0,
          description: 'Eat below this satiety (default 40); buy below this stock (default 1)',
        },
        max_price_yuan: { ...YUAN, description: 'Unit price cap (eat/buy)' },
      },
      required: ['action', 'kind'],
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
          description: 'Say it in this group chat; to_person joins it',
        },
        new_group: {
          type: 'string',
          maxLength: 120,
          description: 'Name of a group chat to open with them',
        },
        leave_group: { type: 'boolean', description: 'Then leave group_id' },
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
      'Write for everybody to read: a post on a board, a notice where you stand, or a review. To speak to people: talk.',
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
      'Give someone money or goods, one way. The exact sum you owe settles that debt. To buy: market_buy. To sell: propose_agreement, sale.',
    parameters: {
      type: 'object',
      properties: {
        to_account: {
          type: 'string',
          description: 'Resident ID/name, enterprise:<firm_id>, or public (the town treasury)',
        },
        amount_yuan: { type: 'number', minimum: 0 },
        commodity: COMMODITY,
        quantity: UNITS,
        as_enterprise_id: { ...AS_FIRM, description: 'From this firm of yours' },
        stays_mine: {
          type: 'boolean',
          description:
            'Goods to keep, mend or work on, still yours; to get them back: to_account=yourself',
        },
        purpose: { type: 'string', maxLength: 160 },
      },
      required: ['to_account'],
      additionalProperties: false,
    },
  },
  {
    name: 'market_buy',
    description:
      'Buy from a counter, stall or posted offer in town or from a counter in another town, book a service on offer, or order online. For the port: port_trade.',
    parameters: {
      type: 'object',
      properties: {
        item_or_offer_id: {
          type: 'string',
          description: 'Commodity, offer, certificate series or resale ask ID',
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
      'Put goods, a bundle or a prepaid card up for sale, reprice it, take it down, or run a market-day stall. A shop: set_shop_policy.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'reprice', 'withdraw', 'stall'],
          description: 'stall: rent one for the day, and list a commodity on it',
        },
        commodity: { type: 'string', description: 'Goods to list' },
        offer_id: {
          type: 'string',
          description: 'Your offer/ask ID; list: certificate to resell',
        },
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
    name: 'port_trade',
    description: 'Import or export goods at the outside port at its quoted price.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['import', 'export'],
        },
        commodity: COMMODITY,
        quantity: UNITS,
        unit_price_yuan: {
          ...YUAN,
          description: 'Most you pay or least you take for one (default: as quoted)',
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
      'Get a job, leave it or claim unpaid wages; or, for your firm, advertise jobs, hire somebody, change their terms or lay them off. For one piece of work: propose_agreement.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['apply', 'leave', 'claim_wage', 'post_job', 'hire', 'layoff'],
          description:
            'apply: in at once if posted, else owner agrees. hire: they agree; staff new terms',
        },
        firm_id: { ...FIRM, description: 'The firm (default: your job, or the one firm you run)' },
        public_post: {
          type: 'string',
          description: 'Public post, e.g. 公务员, 医生, 教师 (apply; leave: drop the application)',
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
        ref_id: { type: 'string', description: 'Open offer (A12) this one replaces' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_enterprise',
    description:
      'Found a firm or purse, change partners, close, bankrupt, move, set line, fund or dividend. Firm matters go to all partners.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['found', 'partners', 'close', 'bankrupt', 'move', 'set_line', 'fund', 'dividend'],
          description:
            'partners: who holds/runs. bankrupt: with extend_days/reduce_percent for plan, else liquidate',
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
          description: 'Own/rented building or town shop (found/move)',
        },
        recipe_id: { type: 'string', description: 'Recipe of the trade, or your own (set_line)' },
        amount_yuan: {
          ...YUAN,
          description:
            'Your capital (found), money put in (fund) or taken out by shares (dividend)',
        },
        partners: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: PARTNER_ITEM,
          description: 'Who comes in with you (found), or whose share or money changes (partners)',
        },
        run_by: { ...PERSON, description: 'Partner in charge day to day (default: you)' },
        solo_limit_yuan: {
          ...YUAN,
          minimum: 0,
          description: 'Most paid alone; 0 = all sign',
        },
        extend_days: { ...COUNT, description: 'Plan: extend debt days (bankrupt)' },
        reduce_percent: {
          type: 'number',
          minimum: 0,
          maximum: 100,
          description: 'Plan: cut percent (bankrupt)',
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
        service_name: { type: 'string', maxLength: 60, description: 'On-site service' },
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
    description: 'Offer a binding deal; binds once all named accept. Steady job: job_employment.',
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
            'end',
            'meet',
            'promise',
            'joint',
            'marriage',
            'child',
            'divorce',
            'bond',
            'share',
            'policy',
          ],
          description:
            'loan: lend now. payment: pay later. sale/supply: goods. paid_task: paid work. rent: lease. end: end deal. promise: unpaid. meet: meet. joint: table sums. bond: bond units (repay_yuan back/unit at due_time). share: passive stake (share_percent%/unit). policy: cover (cover_for, payout_yuan/unit). bond/share/policy: public offer now, no to_person (town bond: to_person public).',
        },
        to_person: {
          type: 'string',
          maxLength: 400,
          description: 'Resident ID or name (joint: all others; bond: public = town bond)',
        },
        text: {
          type: 'string',
          maxLength: 400,
          description: 'The offer in plain Chinese (bond: use of funds), said at once',
        },
        my_side: {
          type: 'string',
          enum: ['provide', 'pay'],
          description: 'provide = you deliver/do/let; pay = you pay',
        },
        amount_yuan: {
          ...YUAN,
          description: 'Unit price (bond/share/policy), or yuan',
        },
        repay_yuan: { ...YUAN, description: 'loan: total back; bond: back per unit' },
        deposit_yuan: {
          ...YUAN,
          minimum: 0,
          description: 'rent/end deposit; bond/policy cash collateral/unit',
        },
        commodity: { type: 'string', description: 'sale/supply: goods' },
        unit_price_yuan: { ...YUAN, description: 'sale/supply: price of one unit' },
        stays_mine: {
          type: 'boolean',
          description: "supply: still the giver's, to keep or work on; no price",
        },
        quantity: {
          ...UNITS,
          description: 'sale/supply units; bond/share/policy units offered',
        },
        share_percent: {
          type: 'number',
          minimum: 0,
          maximum: 100,
          description: 'share: firm % per unit',
        },
        payout_yuan: { ...YUAN, description: 'policy: payout per unit on loss' },
        cover_for: {
          type: 'string',
          enum: ['fire', 'injury', 'illness', 'goods'],
          description: 'policy risk: fire/injury/illness/goods',
        },
        task: {
          type: 'string',
          maxLength: 300,
          description: 'paid_task/promise: task (default text); meet: what',
        },
        due_time: {
          type: 'string',
          description:
            'When due, e.g. 第 7 天 18:00, 3 天后 (bond: repay date). Default: now, paid_task 7 days',
        },
        every_days: {
          ...COUNT,
          description: 'Again every N days',
        },
        times: { ...COUNT, description: 'How many' },
        until_time: { type: 'string', description: 'Last repeat; rent/policy end' },
        place_id: {
          ...PLACE,
          description: "rent: place; paid_task: where (default payer's)",
        },
        collateral: { type: 'string', description: 'loan: goods or home they pledge' },
        collateral_quantity: { ...UNITS, description: 'Units of the goods pledged' },
        payments: {
          type: 'array',
          minItems: 1,
          maxItems: 24,
          items: PAYMENT_ITEM,
          description: 'joint: every payment between the signers',
        },
        as_enterprise_id: { ...FIRM, description: 'Firm that deals (share: firm issuing)' },
        their_enterprise_id: { ...FIRM, description: 'supply: their firm, if they run several' },
        expires_time: { type: 'string', description: 'Offer end (default 1 天后)' },
        ref_id: {
          type: 'string',
          description: 'Deal replaced/ended, or town bill ID',
        },
      },
      required: ['template', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'respond_agreement',
    description:
      'Answer an agreement offered to you (A12), or act on one obligation in it (A12.2).',
    parameters: {
      type: 'object',
      properties: {
        ref_id: {
          type: 'string',
          description: 'A12 or A12.2',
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
            'claim',
          ],
          description:
            'accept/decline offer; withdraw yours; pay yours; confirm work; forgive/extend/assign/enforce your claim; claim: policy payout',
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
    description: 'Put up a building: pick a house type, get the land, the permit, then build.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'house_types',
            'land_grant',
            'permit_apply',
            'permit_decide',
            'build',
            'build_contract',
          ],
          description:
            'house_types: options. build: own crew. build_contract: a firm builds (mayor: town land); also continues unfinished work. permit_decide: officer',
        },
        parcel_id: { type: 'string' },
        house_type: { type: 'string', description: 'ID or name' },
        people: { ...COUNT, description: 'To live there (house_types)' },
        building_use: {
          type: 'string',
          enum: HOUSE_KINDS,
          description: 'Default home (house_types)',
        },
        permit_id: { type: 'string', description: 'Permit ID (permit_decide)' },
        decision: { type: 'string', enum: ['grant', 'refuse'] },
        reason: { type: 'string', maxLength: 300, description: 'Why (permit_decide)' },
        budget_yuan: {
          ...YUAN,
          description: 'For material and wages (build); the rest comes back',
        },
        daily_wage_yuan: { ...YUAN, description: 'Pay for a day (build)' },
        open_slots: { type: 'integer', minimum: 0, description: 'How many to hire (build)' },
        buy_from: BUY_FROM_ARG,
        firm_id: { ...FIRM, description: 'The firm that is to build it (build_contract)' },
        price_yuan: {
          ...YUAN,
          description: 'Job price or land bid (default: asked)',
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
      'Move, leave or upgrade your home, connect utilities, sell or pledge property. To rent: propose_agreement, rent.',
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
        property_id: { type: 'string', description: 'Name or ID (sell/pledge)' },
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
      'Save, withdraw, borrow, quote or repay at the town bank (personal or firm). Escrow too.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'deposit',
            'withdraw',
            'borrow',
            'quote',
            'repay',
            'escrow_lock',
            'escrow_release',
            'escrow_settle',
          ],
        },
        amount_yuan: YUAN,
        firm_id: { type: 'string', description: 'Firm borrower (borrow/repay/quote)' },
        collateral_id: {
          type: 'string',
          description: 'Property ID, goods name or equipment mark (borrow/quote)',
        },
        collateral_quantity: {
          type: 'number',
          description: 'Units of goods pledged; default all',
        },
        guarantor_id: { ...PERSON, description: 'Co-signer liable for unpaid loan (borrow)' },
        loan_id: { type: 'string', description: 'Loan to repay (default: oldest)' },
        to_person: { ...PERSON, description: 'Beneficiary (escrow_lock)' },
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
      'Elections, bills, petitions; officers decree or public_spend. Policy keys: query_table(topic="gov").',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'stand',
            'withdraw_candidacy',
            'propose_bill',
            'propose_borrow',
            'object_bill',
            'decree',
            'public_spend',
            'petition_remove',
            'petition_overturn',
          ],
          description:
            'propose_bill: vote policy or pay. propose_borrow: mayor loan for project. decree: mayor policy',
        },
        office: {
          type: 'string',
          enum: ['mayor', 'judge'],
          description: 'withdraw_candidacy: only if you stand for both',
        },
        bill_id: { type: 'string', description: 'Bill (object_bill)' },
        policy_key: {
          type: 'string',
          description: 'Policy key from gov table',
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
          description: 'Who is paid, or public work (public_spend)',
        },
        amount_yuan: { ...YUAN, description: 'Money paid or borrowed' },
        monthly_payment_yuan: { type: 'number', description: 'Monthly repayment (propose_borrow)' },
        project: {
          type: 'string',
          enum: PUBLIC_INFRA_TARGET_IDS,
          description: 'Public work funded (propose_borrow)',
        },
        lender: {
          type: 'string',
          enum: ['town-bank', 'superior'],
          description: 'Lender: town-bank or superior (propose_borrow)',
        },
        text: {
          type: 'string',
          maxLength: 1000,
          description: 'Reason, or repayment source (propose_borrow)',
        },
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

const OFFER = ['expires_time', 'ref_id'] as const;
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
  'ref_id',
] as const;

export const TOOL_ACTIONS: ActionTable = {
  sleep_or_rest: {
    by: 'action',
    actions: {
      sleep: { optional: ['hours'] },
      wake: {},
      play: { required: ['venue_id'], optional: ['hours'] },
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
      migrate: { required: ['to_town_id'], optional: ['with_children'] },
      leave_for_good: {},
    },
  },
  manage_habit: {
    by: 'action',
    actions: {
      set: {
        optional: [
          'item',
          'place_id',
          'at_time',
          'until_time',
          'below_threshold',
          'max_price_yuan',
        ],
      },
      pause: { optional: ['item'] },
      resume: { optional: ['item'] },
      cancel: { optional: ['item'] },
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
          'offer_id',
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
  port_trade: {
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
      leave: { optional: ['firm_id', 'public_post', 'text'] },
      claim_wage: { optional: ['firm_id'] },
      post_job: {
        required: ['open_slots'],
        optional: [
          'firm_id',
          'daily_wage_yuan',
          'occupation_name',
          'work_from',
          'work_until',
          'text',
        ],
      },
      hire: { required: ['employee_id'], optional: ['firm_id', ...JOB_TERMS] },
      layoff: { required: ['employee_id'], optional: ['firm_id', 'text'] },
    },
  },
  manage_enterprise: {
    by: 'action',
    actions: {
      found: {
        required: ['firm_name', 'amount_yuan'],
        optional: [
          'industry_tag',
          'occupation_name',
          'place_id',
          'partners',
          'run_by',
          'solo_limit_yuan',
        ],
      },
      partners: { optional: ['firm_id', 'partners', 'run_by', 'solo_limit_yuan'] },
      close: { optional: ['firm_id'] },
      bankrupt: { optional: ['firm_id', 'extend_days', 'reduce_percent'] },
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
        required: ['to_person', 'amount_yuan', 'repay_yuan', 'due_time'],
        optional: ['collateral', 'collateral_quantity', ...OFFER],
      },
      payment: {
        required: ['to_person', 'amount_yuan'],
        optional: ['due_time', ...AGAIN, ...OFFER],
      },
      sale: {
        required: ['to_person', 'commodity', 'quantity', 'unit_price_yuan'],
        optional: ['due_time', 'amount_yuan', ...OFFER],
      },
      supply: {
        required: ['to_person', 'my_side', 'commodity', 'quantity', 'due_time'],
        optional: [
          'unit_price_yuan',
          'stays_mine',
          'amount_yuan',
          ...AGAIN,
          'as_enterprise_id',
          'their_enterprise_id',
          ...OFFER,
        ],
      },
      paid_task: {
        required: ['to_person', 'my_side', 'amount_yuan'],
        optional: ['task', 'due_time', ...AGAIN, 'place_id', ...OFFER],
      },
      rent: {
        required: ['to_person', 'my_side', 'place_id', 'amount_yuan', 'due_time'],
        optional: ['quantity', 'deposit_yuan', ...AGAIN, 'ref_id'],
      },
      end: { required: ['to_person'], optional: ['ref_id', 'place_id', 'deposit_yuan'] },
      meet: { required: ['to_person', 'task', 'due_time'], optional: OFFER },
      promise: { required: ['to_person', 'task', 'due_time'], optional: OFFER },
      joint: { required: ['to_person', 'payments'], optional: OFFER },
      marriage: { required: ['to_person'] },
      child: { required: ['to_person'] },
      divorce: { required: ['to_person'] },
      bond: {
        required: ['quantity', 'amount_yuan', 'repay_yuan', 'due_time'],
        optional: ['to_person', 'deposit_yuan', 'as_enterprise_id', ...OFFER],
      },
      policy: {
        required: [
          'quantity',
          'amount_yuan',
          'payout_yuan',
          'cover_for',
          'until_time',
          'deposit_yuan',
        ],
        optional: ['as_enterprise_id', 'expires_time'],
      },
      share: {
        required: ['quantity', 'share_percent', 'amount_yuan'],
        optional: ['as_enterprise_id', 'expires_time'],
      },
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
      claim: { required: ['ref_id'] },
    },
  },
  build_on_land: {
    by: 'action',
    actions: {
      house_types: { optional: ['people', 'budget_yuan', 'parcel_id', 'building_use'] },
      land_grant: { required: ['parcel_id'], optional: ['price_yuan'] },
      permit_apply: { required: ['parcel_id', 'house_type'] },
      permit_decide: { required: ['permit_id', 'decision'], optional: ['reason'] },
      build: {
        required: ['parcel_id', 'budget_yuan', 'daily_wage_yuan', 'open_slots', 'buy_from'],
        optional: ['house_type'],
      },
      build_contract: {
        required: ['parcel_id', 'firm_id', 'price_yuan', 'due_time'],
        optional: ['house_type', 'advance_yuan'],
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
      deposit: { required: ['amount_yuan'], optional: ['purpose'] },
      withdraw: { required: ['amount_yuan'] },
      borrow: {
        required: ['amount_yuan'],
        optional: ['collateral_id', 'collateral_quantity', 'firm_id', 'guarantor_id', 'purpose'],
      },
      quote: {
        required: ['amount_yuan'],
        optional: ['collateral_id', 'collateral_quantity', 'firm_id'],
      },
      repay: { required: ['amount_yuan'], optional: ['loan_id', 'firm_id'] },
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
      propose_bill: {
        optional: ['policy_key', 'policy_value', 'to_account', 'amount_yuan', 'text'],
      },
      propose_borrow: {
        required: ['amount_yuan', 'monthly_payment_yuan', 'project', 'text'],
        optional: ['lender'],
      },
      object_bill: { required: ['bill_id', 'text'] },
      decree: { required: ['policy_key', 'policy_value'], optional: ['text'] },
      public_spend: { required: ['to_account', 'amount_yuan'], optional: ['text'] },
      petition_remove: { required: ['person_id', 'text'] },
      petition_overturn: { required: ['decision_id', 'text'] },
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
