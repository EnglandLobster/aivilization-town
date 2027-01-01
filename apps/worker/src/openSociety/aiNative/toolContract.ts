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
      description: '默认按出资，填 0 退出',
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
    every_days: { ...COUNT, description: 'Again every N days, with times' },
    times: COUNT,
  },
  required: ['from_person', 'to_person', 'amount_yuan', 'due_time'],
  additionalProperties: false,
} as const;

const REMEDY_ITEM = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      enum: [
        'dismiss',
        'transfer',
        'judgment-obligation',
        'order',
        'sign',
        'discharge',
        'fine',
        'foreclose',
      ],
      description:
        'transfer 现付，judgment-obligation 判到期债，order 判去做一件事，sign 让被告没签的那份约生效，discharge 免债或了结约定，fine 罚入镇库，dismiss 驳回，foreclose 拍卖抵押房还银行',
    },
    from_id: { type: 'string', description: 'Who pays or does it (default: defendant)' },
    to_id: { type: 'string', description: 'For whom (default: plaintiff)' },
    amount_yuan: YUAN,
    obligation_id: { type: 'string', description: 'A12.1, or A12 to end it all' },
    text: { type: 'string', maxLength: 400, description: 'order: what is to be done' },
    due_time: { type: 'string', description: 'e.g. 7 天后' },
  },
  required: ['kind'],
  additionalProperties: false,
} as const;

const PAID_ARG = {
  type: 'array',
  description: '以前转的钱里算进这份的，如 ["T12"]；没有写 []',
  items: { type: 'string' },
} as const;

export const TOWN_TOOLS = [
  {
    name: 'query_table',
    description: '查整张表，包括价格、编号、人员。',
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
    description: '去地点、店、某人身边或邻镇。到达后再办事。',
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
          description: '默认骑车，否则半小时内步行，更远坐车',
        },
        max_fare_yuan: { type: 'number', minimum: 0, description: 'Bus fare cap, default none' },
        cash_yuan: { ...YUAN, description: 'Cash to take to another town (default: all)' },
      },
      required: ['destination'],
      additionalProperties: false,
    },
  },
  {
    name: 'eat_or_use',
    description: '吃饭、服药、用随身物品。缺了用 market_buy。',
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
    description: '先 go_to，再看病、上课或参加下次考试。',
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
          description: '付费课堂、次卡或当前学校',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'work_shift',
    description: '在受雇或自营的店上工，或停下当前活动。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'stop'] },
        firm_id: { ...FIRM, description: 'Which workplace, if you have more than one (start)' },
        recipe_id: {
          type: 'string',
          description: '店主选产品，默认按本店产线',
        },
        hours: { ...HOURS, description: 'Shift length (default 4 or more)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'cook_or_craft',
    description: '在家、店里或主人在场的别处做配方，产线用 work_shift。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['try', 'register', 'make'],
          description: 'try 试做可能失败，make 重做，register 成人登记配方',
        },
        recipe_name: {
          type: 'string',
          maxLength: 24,
          description: 'What you call it (register: default as tried)',
        },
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
          description: 'heat 烧煮，cut 切磨，refine 提纯',
        },
        recipe_id: { type: 'string', description: 'The recipe_id you were told (register/make)' },
        times: { ...COUNT, description: 'How many times over (make; default 1)' },
        is_public: { type: 'boolean', description: 'Everybody may read and make it (register)' },
        firm_id: {
          ...FIRM,
          description: 'Your firm, to use its warehouse (default: your own goods)',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'leave_town',
    description: '外出打工、迁居或永久离镇。串门用 go_to。外出工资自动到账。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['work_away', 'home_leave', 'return', 'migrate', 'leave_for_good'],
          description: 'home_leave 保职探亲，return 提前回家或返岗，leave_for_good 到镇口永久离开',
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
    description: '设置每日自动执行的习惯，查 calendar 表。',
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
          description: 'One of each kind; buy: one per item; commute-work: one per place',
        },
        item: {
          type: 'string',
          description: 'Food to eat (default: what you have) or good to keep buying',
        },
        place_id: { ...PLACE, description: 'Workplace (commute-work; default: your job)' },
        at_time: {
          type: 'string',
          description: 'Start HH:MM (sleep: default 23:00; commute-work: 08:00)',
        },
        until_time: {
          type: 'string',
          description: 'End HH:MM (sleep: default 07:00; commute-work: after 8 h)',
        },
        below_threshold: {
          type: 'number',
          minimum: 0,
          description: '低于此值就吃（饱腹度默认40）或买（库存默认1）',
        },
        max_price_yuan: {
          ...YUAN,
          description: 'Unit price cap (eat/buy; buy default: the price now)',
        },
      },
      required: ['action', 'kind'],
      additionalProperties: false,
    },
  },
  {
    name: 'wait_until',
    description: '结束本次行动，到时或有事再醒。summary 留给下次醒来的自己。',
    parameters: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          maxLength: 500,
          description: '一两句中文写进展和后续',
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
    description: '向在场的人说话。远程私信要有联系方式。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', maxLength: 2000, description: 'What you say' },
        to_person: {
          type: 'string',
          description: '人名或编号，多个用、隔开，默认所有在场者',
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
    description: '公开发帖、贴现场通知或评价。对人说话用 talk。',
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
    description: '单向给钱或货。买用 market_buy，卖用 sell 约定。',
    parameters: {
      type: 'object',
      properties: {
        to_account: {
          type: 'string',
          description: '人名、编号、enterprise:<firm_id> 或 public（镇库）',
        },
        amount_yuan: { type: 'number', minimum: 0 },
        commodity: COMMODITY,
        quantity: UNITS,
        as_enterprise_id: { ...AS_FIRM, description: 'From this firm of yours' },
        stays_mine: {
          type: 'boolean',
          description: '保管或加工，所有权不变，取回填自己',
        },
        for_id: {
          type: 'string',
          description: '付的是哪笔：A12.1，没签的 A12，工钱 wages；都不是 none',
        },
        purpose: { type: 'string', maxLength: 160 },
      },
      required: ['to_account'],
      additionalProperties: false,
    },
  },
  {
    name: 'market_buy',
    description: '买柜台货、摊货、凭证，订服务或网购。口岸用 port_trade。',
    parameters: {
      type: 'object',
      properties: {
        item_or_offer_id: {
          type: 'string',
          description: 'Commodity, or an ID from the market table',
        },
        quantity: { ...COUNT, description: 'Default 1' },
        max_price_yuan: { ...YUAN, description: 'Unit price cap; nothing is bought above it' },
        place_id: { ...PLACE, description: 'Only buy at this shop or place (not online)' },
        as_enterprise_id: AS_FIRM,
        online: {
          type: 'boolean',
          description: 'Order the commodity online, delivered in some days',
        },
      },
      required: ['item_or_offer_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'market_sell',
    description: '挂卖商品、凭证、套装或次卡，改价、撤单、摆摊。店面用 set_shop_policy。',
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
          description: 'Service in the bundle, e.g. 到店茶座1小时; default: the goods by name',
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
    description: '按口岸报价进出口。',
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
    description: '交货、发货、确认收货、取件、送件、退款或用次卡。',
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
    description: '求职、离职、讨薪、招聘、雇用、改约或解雇。零活用 propose_agreement。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['apply', 'leave', 'claim_wage', 'post_job', 'hire', 'layoff'],
          description: 'apply 有招工直接上岗，否则等店主同意。hire 需对方同意，也可改约',
        },
        firm_id: { ...FIRM, description: 'The firm (default: your job, or the one firm you run)' },
        public_post: {
          type: 'string',
          description: '公岗，如医生、教师，leave 撤申请',
        },
        employee_id: { ...PERSON, description: 'Whom to hire or lay off' },
        occupation_name: { type: 'string', description: "The job (default: the firm's own)" },
        open_slots: { type: 'integer', minimum: 0, description: 'Vacancies; 0 = none (post_job)' },
        daily_wage_yuan: {
          ...YUAN,
          description: 'Wage for 8 hours; paid by the hour (post_job: default as posted)',
        },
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
    description: '开店、合伙、关店、破产、搬店、改产线、注资、分红。重大决定由管事合伙人签。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['found', 'partners', 'close', 'bankrupt', 'move', 'set_line', 'fund', 'dividend'],
          description: 'bankrupt 清算，填 extend_days 或 reduce_percent 提议重整',
        },
        firm_id: { ...FIRM, description: 'Your firm (default: the only one you own)' },
        firm_name: { type: 'string', description: 'Name of the new firm (found)' },
        industry_tag: {
          type: 'string',
          description: 'Industry, e.g. food-processing, catering, retail; default: by name (found)',
        },
        occupation_name: {
          type: 'string',
          description: 'What its staff do (found; default by its name)',
        },
        place_id: {
          ...PLACE,
          description: 'Own/rented building or town shop (found/move)',
        },
        recipe_id: { type: 'string', description: 'Recipe of the trade, or your own (set_line)' },
        amount_yuan: {
          ...YUAN,
          description: '出资、注资或按份分红金额',
        },
        partners: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: PARTNER_ITEM,
          description: '合伙人或份额、出资发生变化的人',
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
    description: '改本店定价、补货、管理者或服务，只改填的项。',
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
    description:
      '提约，对方签了才生效。镇上只按参数办，text 是说给对方听的话。长期雇用用 job_employment。',
    parameters: {
      type: 'object',
      properties: {
        template: {
          type: 'string',
          enum: [
            'borrow',
            'lend',
            'pay',
            'charge',
            'buy',
            'sell',
            'entrust',
            'pay_for_task',
            'do_task',
            'rent',
            'rent_out',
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
            '说的是你做什么：borrow 你借入，lend 你借出，pay 你付钱，charge 你收钱，buy 你买，sell 你卖（货、房、地），entrust 你把货交人保管加工，pay_for_task 你出钱请人做事，do_task 你做事收钱，rent 你租入，rent_out 你租出，end 解约，joint 多人付款。公开发行 bond 债券、share 入股、policy 保险不填对方。',
        },
        to_person: {
          type: 'string',
          maxLength: 400,
          description: '对方：居民、店（名字或编号）或 public 镇上。joint 填其余各人。rent 可不填',
        },
        text: {
          type: 'string',
          maxLength: 400,
          description: 'What you say to them; for a task, meet or promise: what will be done',
        },
        amount_yuan: {
          ...YUAN,
          description: 'Money each time, for all units together (bond/share/policy: per unit)',
        },
        repay_yuan: { ...YUAN, description: 'borrow/lend: total paid back; bond: per unit' },
        deposit_yuan: {
          ...YUAN,
          minimum: 0,
          description:
            'rent deposit; end: part given back, default all; bond/policy: cash collateral/unit',
        },
        commodity: { type: 'string', description: 'Goods, or a home or parcel by ID' },
        quantity: {
          ...UNITS,
          description: 'Units each time; rent: beds (omit = the whole place)',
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
        due_time: {
          type: 'string',
          description:
            '哪天办（几次的，是第一次），如第 7 天 18:00、3 天后。借款、债券写还款日，保单写保到哪天。不写就是签成当场，请人做事是 7 天内',
        },
        pay_time: {
          type: 'string',
          description: 'buy/sell on credit: paid later than handed over',
        },
        every_days: { ...COUNT, description: 'Again every N days; rent: days in one rent period' },
        times: { ...COUNT, description: 'How many times in all; rent: how many periods' },
        place_id: { ...PLACE, description: 'rent: place; task: where it is done' },
        collateral: { type: 'string', description: 'borrow/lend: goods or home pledged' },
        collateral_quantity: { ...UNITS, description: 'Units of the goods pledged' },
        payments: {
          type: 'array',
          minItems: 1,
          maxItems: 24,
          items: PAYMENT_ITEM,
          description: 'joint: every payment between the signers',
        },
        as_enterprise_id: {
          ...FIRM,
          description: "Your firm, if the deal is the firm's; omit = you yourself",
        },
        already_paid: PAID_ARG,
        expires_time: {
          type: 'string',
          description: 'Offer end (default 1 天后, or by the first due_time)',
        },
        ref_id: {
          type: 'string',
          description: 'Original agreement',
        },
      },
      required: ['template', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'respond_agreement',
    description: '回应约定 A12、处理义务 A12.2、投重整票 BK-… 或申请理赔。',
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
          ],
          description: 'accept/decline 签约或投票，withdraw 撤约，pay 还债，confirm 确认做完',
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
    description: '选房型、拿地、办许可、建房。',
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
            'build 自建，build_contract 委托店建或续建，镇长可用公地，permit_decide 审批',
        },
        parcel_id: { type: 'string' },
        house_type: { type: 'string', description: 'ID or name; default: as permitted' },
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
        already_paid: PAID_ARG,
        due_time: { type: 'string', description: 'Finished by, e.g. 20 天后 (build_contract)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'manage_property',
    description: '迁居、退房、升级、通水电或抵押。租房、买卖房地用 propose_agreement。',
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
            'pledge',
            'release_pledge',
          ],
        },
        place_id: { ...PLACE, description: 'New home (home_move)' },
        connection_id: { type: 'string', description: 'Connection ID (utility_connect)' },
        property_id: { type: 'string', description: 'Name or ID (pledge)' },
        to_person: { ...PERSON, description: 'Lender (pledge)' },
        amount_yuan: { ...YUAN, description: 'Debt secured (pledge)' },
        pledge_id: { type: 'string', description: 'Pledge ID (release_pledge)' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'bank_account',
    description: '个人或店存取、询价、借款、还款，管理托管款。',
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
    description: '每户一票，选人填 candidate_id，表决填 bill_id 和 choice。',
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
    description: '选举、提案、请愿、施政、公款支出。政策名查 gov 表。',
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
          description: 'propose_borrow 镇长提工程借款表决，decree 镇长施政',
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
          enum: ['town-bank', 'superior', 'residents'],
          description: 'default town-bank; residents: one-month bonds',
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
    description: '起诉、应诉、撤诉或判案。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['file', 'answer', 'rule', 'withdraw'],
        },
        against: {
          type: 'string',
          description:
            'What it is over: A12 or A12.2, signed or not. No such thing: the person or firm (file)',
        },
        case_id: { type: 'string', description: 'Case ID (answer/rule/withdraw)' },
        text: {
          type: 'string',
          maxLength: 1000,
          description: 'What you ask for (file), your answer, or the reasons (rule)',
        },
        remedies: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: REMEDY_ITEM,
          description: 'All that is carried out (rule); text orders nothing',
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

/**
 * Which of the town's forms a deal by two is (`gen2.agreements.templates`), and whether whoever
 * proposes it is the one who provides or the one who pays: each template says it from their side, so
 * nobody has to say it apart.
 */
export const DEAL_FORMS = {
  lend: { form: 'loan', side: 'provide' },
  borrow: { form: 'loan', side: 'pay' },
  charge: { form: 'payment', side: 'provide' },
  pay: { form: 'payment', side: 'pay' },
  sell: { form: 'sale', side: 'provide' },
  buy: { form: 'sale', side: 'pay' },
  entrust: { form: 'entrust', side: 'provide' },
  do_task: { form: 'paid_task', side: 'provide' },
  pay_for_task: { form: 'paid_task', side: 'pay' },
} as const satisfies Partial<
  Record<
    ToolArgs<'propose_agreement'>['template'],
    { readonly form: string; readonly side: 'provide' | 'pay' }
  >
>;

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
/** Of an offer with money in it. */
const MONEY_OFFER = ['already_paid', ...OFFER] as const;
const AGAIN = ['every_days', 'times'] as const;
const LOAN = {
  required: ['to_person', 'amount_yuan', 'repay_yuan', 'due_time'],
  optional: ['collateral', 'collateral_quantity', 'as_enterprise_id', ...MONEY_OFFER],
} as const;
const PAYMENT = {
  required: ['to_person', 'amount_yuan'],
  optional: ['due_time', ...AGAIN, 'as_enterprise_id', ...MONEY_OFFER],
} as const;
const SALE = {
  required: ['to_person', 'commodity', 'amount_yuan'],
  optional: ['quantity', 'due_time', 'pay_time', ...AGAIN, 'as_enterprise_id', ...MONEY_OFFER],
} as const;
const TASK = {
  required: ['to_person', 'amount_yuan'],
  optional: ['due_time', ...AGAIN, 'place_id', 'as_enterprise_id', ...MONEY_OFFER],
} as const;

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
      pause: { optional: ['item', 'place_id'] },
      resume: { optional: ['item', 'place_id'] },
      cancel: { optional: ['item', 'place_id'] },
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
      reprice: { required: ['offer_id', 'unit_price_yuan'] },
      withdraw: { required: ['offer_id'] },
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
      borrow: LOAN,
      lend: LOAN,
      pay: PAYMENT,
      charge: PAYMENT,
      buy: SALE,
      sell: SALE,
      entrust: {
        required: ['to_person', 'commodity', 'quantity'],
        optional: ['due_time', ...AGAIN, 'as_enterprise_id', ...OFFER],
      },
      pay_for_task: TASK,
      do_task: TASK,
      rent: {
        required: ['place_id', 'amount_yuan', 'every_days', 'times'],
        optional: [
          'to_person',
          'due_time',
          'quantity',
          'deposit_yuan',
          'as_enterprise_id',
          ...MONEY_OFFER,
        ],
      },
      rent_out: {
        required: ['to_person', 'place_id', 'amount_yuan', 'every_days', 'times'],
        optional: ['due_time', 'quantity', 'deposit_yuan', ...MONEY_OFFER],
      },
      end: {
        required: ['to_person'],
        optional: ['ref_id', 'place_id', 'deposit_yuan', 'already_paid'],
      },
      meet: { required: ['to_person', 'due_time'], optional: OFFER },
      promise: { required: ['to_person', 'due_time'], optional: OFFER },
      joint: { required: ['to_person', 'payments'], optional: MONEY_OFFER },
      marriage: { required: ['to_person'] },
      child: { required: ['to_person'] },
      divorce: { required: ['to_person'] },
      bond: {
        required: ['quantity', 'amount_yuan', 'repay_yuan', 'due_time'],
        optional: ['deposit_yuan', 'as_enterprise_id', 'expires_time'],
      },
      policy: {
        required: [
          'quantity',
          'amount_yuan',
          'payout_yuan',
          'cover_for',
          'due_time',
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
        optional: ['house_type', 'advance_yuan', 'already_paid'],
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
      file: { required: ['against', 'text'] },
      answer: { required: ['case_id', 'text'] },
      rule: { required: ['case_id', 'text', 'remedies'] },
      withdraw: { required: ['case_id'] },
    },
  },
};

/** An argument that is nothing without another one, or that says another thing than that one. */
type Tie<A extends string> = {
  readonly of: readonly A[];
  readonly needs?: readonly A[];
  readonly not?: readonly A[];
};
/**
 * Which arguments go together, whatever the act: where the act alone does not say that one of them
 * has nothing to apply to. Both are refused by name, as what an act cannot use is. What depends on how
 * the town stands is for the executor to say (`notUsedHere`).
 */
export const ARGUMENT_TIES: { readonly [N in TownToolName]?: readonly Tie<ToolParam<N>>[] } = {
  talk: [
    { of: ['leave_group'], needs: ['group_id'] },
    { of: ['swap_contacts'], needs: ['to_person'], not: ['group_id', 'new_group'] },
    { of: ['new_group'], not: ['group_id'] },
  ],
  transfer_pay: [
    { of: ['commodity'], needs: ['quantity'] },
    { of: ['quantity', 'stays_mine'], needs: ['commodity'] },
    { of: ['for_id'], not: ['commodity'] },
  ],
  market_buy: [{ of: ['online'], not: ['place_id'] }],
  market_sell: [
    { of: ['card_price_yuan', 'card_valid_days'], needs: ['card_uses'] },
    { of: ['card_uses'], needs: ['card_price_yuan'] },
    { of: ['service_text', 'card_uses'], needs: ['bundle_items'] },
    { of: ['bundle_items'], not: ['commodity', 'quantity', 'place_id', 'offer_id'] },
  ],
  job_employment: [{ of: ['public_post'], not: ['firm_id', ...JOB_TERMS] }],
  propose_agreement: [
    { of: ['collateral_quantity'], needs: ['collateral'] },
    { of: ['every_days'], needs: ['times'] },
    { of: ['times'], needs: ['every_days'], not: ['pay_time'] },
  ],
  set_shop_policy: [
    { of: ['service_price_yuan', 'service_minutes'], needs: ['service_name'] },
    { of: ['service_name'], needs: ['service_price_yuan'] },
  ],
  // A resident pledges a whole home, and answers for what they borrow themselves.
  bank_account: [
    { of: ['collateral_quantity'], needs: ['collateral_id', 'firm_id'] },
    { of: ['guarantor_id'], needs: ['firm_id'] },
  ],
  vote: [
    { of: ['office'], needs: ['candidate_id'] },
    { of: ['choice'], needs: ['bill_id'] },
    { of: ['bill_id'], needs: ['choice'], not: ['candidate_id'] },
  ],
};

export const TOWN_TOOLS_BY_NAME: ReadonlyMap<string, ResidentToolDefinition> = new Map(
  TOWN_TOOLS.map((tool) => [tool.name, tool]),
);

export function isTownTool(name: string): name is TownToolName {
  return TOWN_TOOLS_BY_NAME.has(name);
}

/** Names the tools a town was founded and run with, in its manifest and in experiment records. */
export const TOWN_TOOL_CONTRACT_SHA256 = createHash('sha256')
  .update(JSON.stringify([TOWN_TOOLS, TOOL_ACTIONS, ARGUMENT_TIES]))
  .digest('hex');
