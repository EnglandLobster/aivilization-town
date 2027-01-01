/**
 * What may happen next in a chaos run: anybody may do anything the contract lets a resident do,
 * with arguments taken from what there is in town now, or what their own brief tells them to; and
 * life gets in the way (`TROUBLES`). Nothing here knows what ought to come of it.
 */
import {
  canMessage,
  legalCapacityOf,
  TOWN_TOOLS,
  TOOL_ACTIONS,
  type OpenSocietyRuntime,
  type ToolPropertySchema,
} from '@aivilization/worker';
import {
  affairsElsewhereOf,
  entrustedLots,
  isAgentOnOutwork,
  livesInTown,
  isResidentPresent,
  BUILDERS_PARTY,
  readCivMigration,
  serviceStateOf,
  propertyRegistryOf,
  readInterTownTradeState,
  countersNextDoor,
  PUBLIC_INFRA_TARGET_IDS,
} from '@aivilization/world';
import { BRAIN_ACTS } from '../brains/actionSpace';
import type { BrainRng } from '../brains/random';
import type { Call } from '../rehearsal/follower';
import { holderOf } from '../rehearsal/dealers';
import { busyUntil } from '../rehearsal/truth';
import type { WrittenCall } from '../rehearsal/writtenCalls';

type State = OpenSocietyRuntime['state'];

export type Act = {
  readonly kind: 'act';
  readonly town: string;
  readonly who: string;
  readonly call: Call;
  /** The call as the town had written it out for them just then. */
  readonly told?: WrittenCall;
  /** The answer got lost and the same request is made once more. */
  readonly twice?: boolean;
};
export type Move =
  | Act
  | { readonly kind: 'pass'; readonly hours: number }
  /** The power goes, and everything is read again from what was written down. */
  | { readonly kind: 'cut' };

const MINDS = new Set(['full', 'everyday-and-work', 'everyday']);
/** Whoever can be asked what they do now. */
export const canAct = (state: State, id: string): boolean =>
  state.world.agents[id] !== undefined &&
  state.residents[id] !== undefined &&
  state.residents[id].gone === undefined &&
  isResidentPresent(state.world, id) &&
  MINDS.has(legalCapacityOf(state, id));
/** Here, awake and at nothing that takes their body. */
export const isFree = (state: State, id: string): boolean =>
  canAct(state, id) &&
  !isAgentOnOutwork(state.world, id) &&
  busyUntil(state, id) <= state.world.clock.now;
/** Who is here from another town, for a while. */
export const guestsIn = (state: State): readonly string[] =>
  Object.keys(readCivMigration(state.world)?.sojourners ?? {});
export const isUnderWay = (state: State, id: string): boolean =>
  state.residents[id]?.body?.intent?.status === 'active';
export const adultsIn = (state: State): readonly string[] =>
  Object.keys(state.world.agents)
    .filter((id) => canAct(state, id) && legalCapacityOf(state, id) === 'full')
    .sort();
export const homeOf = (state: State, id: string): string | undefined =>
  state.world.agents[id]?.residenceLocationId ?? undefined;
const firmsOf = (state: State, id: string) =>
  Object.values(state.world.enterprises).filter(
    (firm) =>
      firm.status === 'active' &&
      (String(firm.ownerAgentId) === id || (firm.ownershipShares?.[id] ?? 0) > 0),
  );
const heldBy = (stock: Readonly<Record<string, number>> | undefined): readonly string[] =>
  Object.keys(stock ?? {}).filter((good) => stock![good]! > 0);

/**
 * Whom things happen to: a few who know each other, again and again, so that they have dealings and
 * get in each other's way.
 */
export function castOf(state: State, size: number, rng: BrainRng): readonly string[] {
  const adults = adultsIn(state);
  const cast: string[] = [];
  while (cast.length < Math.min(size, adults.length)) {
    const rest = adults.filter((id) => !cast.includes(id));
    const known = rest.filter((id) => cast.some((one) => canMessage(state, one, id)));
    cast.push(rng.pick(known.length > 0 && rng.chance(0.85) ? known : rest)!);
  }
  return cast;
}
/** Whom somebody can speak to now, face to face or by message. */
export const reaches = (state: State, me: string, other: string): boolean =>
  canMessage(state, me, other) ||
  (canAct(state, other) &&
    state.world.agents[me]?.locationId === state.world.agents[other]?.locationId);

/** Everything any firm or person here has, sells or makes. */
export function goodsKnown({ world }: State): readonly string[] {
  return [
    ...new Set([
      ...[...Object.values(world.enterprises), ...Object.values(world.agents)].flatMap(
        ({ inventory }) => heldBy(inventory),
      ),
      ...Object.values(world.residentCommerce?.offers ?? {}).map(({ commodity }) => commodity),
      ...Object.values(world.marketPools).map(({ commodity }) => commodity),
    ]),
  ].sort();
}

/** Somebody about to do something, and whoever they have it to do with. */
export type Scene = {
  readonly runtime: OpenSocietyRuntime;
  readonly me: string;
  readonly other: string;
  readonly rng: BrainRng;
};

const mine = <T>(table: Readonly<Record<string, T>> | undefined, is: (one: T) => boolean) =>
  Object.entries(table ?? {}).flatMap(([id, one]) => (is(one) ? [id] : []));

/** What an ID argument may name here, by the name of the argument, or of the answer to an offer. */
function idsFor(name: string, { runtime, me, other }: Scene): readonly string[] {
  const { state } = runtime;
  const { world, agreements, information } = state;
  const commerce = world.residentCommerce;
  const firms = new Set(firmsOf(state, me).map((firm) => firm.enterpriseId));
  const both = new Set<string>([me, ...[...firms].map((id) => `enterprise:${id}`)]);
  switch (name) {
    case 'ref_id':
      return [
        ...mine(agreements?.agreements, (one) =>
          [one.proposerId, ...one.counterpartyIds].some((id) => both.has(id)),
        ),
        ...mine(
          agreements?.obligations,
          (one) => both.has(one.debtorId) || both.has(one.creditorId),
        ),
        ...affairsElsewhereOf(world, me).map(({ townId, affair }) => `${townId}/${affair.id}`),
      ];
    case 'accept':
    case 'decline':
      return mine(
        agreements?.agreements,
        (one) => one.status === 'open' && one.counterpartyIds.includes(me),
      );
    case 'withdraw':
      return mine(agreements?.agreements, (one) => one.status === 'open' && one.proposerId === me);
    case 'for_id':
      return [
        'none',
        'wages',
        ...mine(
          agreements?.obligations,
          (one) =>
            one.status === 'open' &&
            [one.debtorId, one.creditorId].some((id) => both.has(id)) &&
            [one.debtorId, one.creditorId].includes(other),
        ),
        ...idsFor('accept', { runtime, me, other } as Scene),
        ...idsFor('withdraw', { runtime, me, other } as Scene),
      ];
    case 'already_paid':
      return Object.values(commerce?.receipts ?? {}).flatMap(({ no, fromId, toId }) =>
        [fromId, toId].some((id) => both.has(id)) && [fromId, toId].includes(other)
          ? [`T${no}`]
          : [],
      );
    case 'case_id':
      return mine(agreements?.cases, (one) => one.status === 'open');
    case 'against':
      return [...idsFor('ref_id', { runtime, me, other } as Scene), other];
    case 'order_id':
      return [
        ...mine(commerce?.orders, (one) => one.buyerId === me || one.sellerId === me),
        ...mine(world.onlineTrade?.orders, (one) => one.buyerId === me),
      ];
    case 'offer_id':
      return mine(commerce?.offers, (one) => one.active && one.sellerId === me);
    case 'escrow_id':
      return mine(commerce?.deposits, (one) => one.payerId === me || one.beneficiaryId === me);
    case 'loan_id':
      return mine(world.bank?.loans, () => true);
    case 'property_id':
    case 'collateral_id':
      return mine(propertyRegistryOf(world)?.records, (one) => one.holderId === me);
    case 'post_id':
      return mine(information.documents, () => true);
    case 'to_town_id':
      return Object.keys(readInterTownTradeState(world)?.federation.townNames ?? {});
    default:
      return [];
  }
}

const PEOPLE = /person|candidate_id|employee_id|manager_ids|from_id|to_id|run_by/u;
const FIRMS = /^firm_id$|enterprise_id$/u;
const PLACES = /^(?:place_id|destination|venue_id)$/u;
const GOODS = /^(?:commodity|item|item_or_offer_id|collateral)$/u;
const WORDS = /^(?:text|task|title|purpose|reason|summary|service_text)$/u;
/** Tools whose goods leave whoever calls them. */
const GIVES = /^(?:eat_or_use|transfer_pay|market_sell|propose_agreement|cook_or_craft)$/u;

function goodFor(tool: string, scene: Scene): string | undefined {
  const { runtime, me, rng } = scene;
  const { state } = runtime;
  const own = heldBy(state.world.agents[me]?.inventory);
  if (GIVES.test(tool) && rng.chance(0.85))
    return (
      rng.pick(own) ?? rng.pick(firmsOf(state, me).flatMap(({ inventory }) => heldBy(inventory)))
    );
  if (tool === 'market_buy') {
    const here = state.world.agents[me]?.locationId;
    const offers = Object.values(state.world.residentCommerce?.offers ?? {}).filter(
      (one) => one.active && one.sellerId !== me,
    );
    const next =
      readInterTownTradeState(state.world) === undefined
        ? []
        : countersNextDoor({ projection: state.world, definition: runtime.townDefinition });
    if (next.length > 0 && rng.chance(0.3)) return rng.pick(next)!.id;
    const near = offers.filter(({ placeId }) => placeId === here);
    const offer = rng.pick(near.length > 0 && rng.chance(0.7) ? near : offers);
    if (offer !== undefined) return rng.chance(0.5) ? offer.id : offer.commodity;
  }
  return rng.pick(goodsKnown(state));
}

function yuanFor({ runtime, me, rng }: Scene): number {
  const cash = (runtime.state.world.agents[me]?.balance ?? 0) / 100;
  const sum = rng.pick([1, 5, 20, 100, cash / 10, cash / 3, cash, cash * 2])!;
  return Math.max(0.01, Math.round(sum * 100) / 100);
}

export function placeFor(scene: Scene): string {
  const { runtime, me, other, rng } = scene;
  const { state } = runtime;
  const likely = [
    homeOf(state, me),
    homeOf(state, other),
    state.world.agents[other]?.locationId,
    ...[me, other].flatMap((id) => firmsOf(state, id).map(({ placeId }) => placeId)),
  ].filter((one): one is NonNullable<typeof one> => one != null);
  return String(
    (rng.chance(0.75) ? rng.pick(likely) : undefined) ??
      rng.pick(Object.keys(state.world.locations).sort()),
  );
}

function valueFor(tool: string, name: string, schema: ToolPropertySchema, scene: Scene): unknown {
  const { runtime, me, other, rng } = scene;
  const { state } = runtime;
  const { world } = state;
  switch (schema.type) {
    case 'boolean':
      return rng.chance(0.5);
    case 'array':
      return Array.from({ length: rng.int(1, 2) }, () =>
        schema.items.type === 'object'
          ? Object.fromEntries(
              Object.entries(schema.items.properties)
                .filter(
                  ([key]) =>
                    (schema.items as { readonly required?: readonly string[] }).required?.includes(
                      key,
                    ) === true || rng.chance(0.4),
                )
                .map(([key, inner]) => [key, valueFor(tool, key, inner, scene)]),
            )
          : valueFor(
              tool,
              name === 'manager_ids' ? 'person' : name === 'already_paid' ? name : 'commodity',
              schema.items,
              scene,
            ),
      );
    case 'number':
    case 'integer': {
      if (name.endsWith('_yuan')) return yuanFor(scene);
      if (/quantity|target_/u.test(name)) {
        const most = Math.max(1, ...Object.values(world.agents[me]?.inventory ?? {}));
        return rng.pick([1, 1, 2, Math.floor(most), Math.floor(most) + 1])!;
      }
      const low = Math.ceil(schema.minimum ?? 1);
      return rng.int(low, Math.max(low, Math.min(schema.maximum ?? low + 9, low + 30)));
    }
    case 'string': {
      if (schema.enum !== undefined) return rng.pick(schema.enum);
      if (schema.description?.includes('HH:MM'))
        return `${String(rng.int(0, 23)).padStart(2, '0')}:00`;
      if (name === 'until_time' || name === 'expires_time')
        return `${rng.pick([2, 5, 10, 30])!} 天后`;
      if (name.endsWith('_time')) return `${rng.pick([1, 2, 6, 24, 48])!} 小时后`;
      if (name === 'to_account')
        return rng.pick([
          other,
          ...firmsOf(state, other).map(({ enterpriseId }) => `enterprise:${enterpriseId}`),
          'public',
        ]);
      const ids = idsFor(name, scene);
      if (ids.length > 0)
        return rng.chance(0.7) ? (ids.slice(-3)[rng.int(0, 2)] ?? ids.at(-1)) : rng.pick(ids);
      if (PEOPLE.test(name)) return other;
      if (FIRMS.test(name)) {
        const theirs = name.startsWith('their') ? other : me;
        return (
          rng.pick(firmsOf(state, theirs))?.enterpriseId ??
          rng.pick(firmsOf(state, other))?.enterpriseId ??
          rng.pick(Object.keys(world.enterprises).sort())
        );
      }
      if (PLACES.test(name)) {
        const towns = Object.values(readInterTownTradeState(world)?.federation.townNames ?? {});
        return tool === 'go_to' && towns.length > 0 && rng.chance(0.25)
          ? rng.pick(towns)
          : placeFor(scene);
      }
      if (GOODS.test(name)) return goodFor(tool, scene);
      if (name === 'public_post')
        return rng.pick(Object.keys(world.publicLabor?.configuration.occupationSeats ?? {}));
      if (name === 'industry_tag' || name === 'occupation_name') {
        const firm = rng.pick(Object.values(world.enterprises));
        return name === 'industry_tag' ? firm?.industryTag : firm?.occupationName;
      }
      if (name === 'recipe_id') {
        const own = rng.pick(firmsOf(state, me))?.productionRecipeId;
        return own ?? rng.pick(Object.keys(world.recipes ?? {}));
      }
      if (WORDS.test(name)) return '照这样办，行不行？';
      return `随便${rng.int(1, 9)}`;
    }
  }
}

const REQUIRED = new Map(
  TOWN_TOOLS.map(({ name, parameters }) => [
    name as string,
    parameters.required as readonly string[],
  ]),
);
const PROPERTIES = new Map(
  TOWN_TOOLS.map(({ name, parameters }) => [
    name as string,
    parameters.properties as Readonly<Record<string, ToolPropertySchema>>,
  ]),
);

/** One call of an act, its arguments from what there is. Undefined: there is nothing to do it to. */
export function callOf(tool: string, action: string | undefined, scene: Scene): Call {
  const table = TOOL_ACTIONS[tool as keyof typeof TOOL_ACTIONS];
  const uses = action === undefined ? undefined : table?.actions[action];
  const properties = PROPERTIES.get(tool)!;
  const required = [...REQUIRED.get(tool)!, ...(uses?.required ?? [])];
  const optional = uses?.optional ?? (table === undefined ? Object.keys(properties) : []);
  const args: Record<string, unknown> = action === undefined ? {} : { [table!.by]: action };
  const { rng } = scene;
  for (const name of new Set<string>([...required, ...optional])) {
    if (name in args || (!required.includes(name) && !rng.chance(0.3))) continue;
    const offers = name === 'ref_id' ? idsFor(String(action), scene) : [];
    const value =
      offers.length > 0 ? rng.pick(offers) : valueFor(tool, name, properties[name]!, scene);
    if (value !== undefined) args[name] = value;
  }
  return { name: tool, args };
}

/** The town's own words with what it left open filled in. */
export function carriedOut(written: WrittenCall, scene: Scene): Call | undefined {
  const properties = PROPERTIES.get(written.name);
  if (properties === undefined) return undefined;
  const args: Record<string, unknown> = { ...written.args };
  for (const hole of written.holes) {
    const schema = properties[hole];
    if (schema === undefined) continue;
    const value = valueFor(written.name, hole, schema, scene);
    if (value === undefined) return undefined;
    args[hole] = value;
  }
  return { name: written.name, args };
}

/** Who has an offer in front of them they have not answered. */
export const askedNow = (state: State): readonly string[] => [
  ...new Set(
    (state.agreements?.openAgreements ?? []).flatMap((id) => {
      const { counterpartyIds, signedIds } = state.agreements!.agreements[id]!;
      return counterpartyIds.filter((one) => signedIds?.includes(one) !== true);
    }),
  ),
];

/** Something somebody waits for an answer to: signatures, dues, cases, orders. */
function pending(scene: Scene): Call | undefined {
  const { runtime, me, rng } = scene;
  const { agreements } = runtime.state;
  const asked = (agreements?.openAgreements ?? []).filter((id) => {
    const one = agreements!.agreements[id]!;
    return one.counterpartyIds.includes(me) && one.signedIds?.includes(me) !== true;
  });
  for (const { townId, affair, answered } of affairsElsewhereOf(runtime.state.world, me))
    if (affair.kind === 'offer' && affair.mine !== true && answered === undefined)
      asked.push(`${townId}/${affair.id}`);
  const offer = rng.pick(asked);
  if (offer !== undefined && rng.chance(0.75))
    return {
      name: 'respond_agreement',
      args: { ref_id: offer, answer: rng.chance(0.85) ? 'accept' : 'decline' },
    };
  const [tool, name] = rng.pick([
    ['respond_agreement', 'ref_id'],
    ['fulfill_order', 'order_id'],
    ['court_case', 'against'],
    ['bank_account', 'escrow_id'],
  ] as const)!;
  if (idsFor(name, scene).length === 0) return undefined;
  const actions = Object.entries(TOOL_ACTIONS[tool]!.actions)
    .filter(([, uses]) =>
      [...(uses.required ?? []), ...(uses.optional ?? [])].includes(name as never),
    )
    .map(([action]) => action);
  return callOf(tool, rng.pick(actions), scene);
}

/** What anybody does of a day, and what else the contract offers. */
export function somethingToDo(scene: Scene): Call {
  const { rng } = scene;
  if (rng.chance(0.35)) {
    const answer = pending(scene);
    if (answer !== undefined) return answer;
  }
  if (rng.chance(0.25)) return { name: 'go_to', args: { destination: placeFor(scene) } };
  // Most of what is worth trying takes two; for the rest, as often one tool as another.
  const tool = rng.chance(0.5)
    ? rng.pick(DEALINGS)!
    : rng.pick([...new Set(BRAIN_ACTS.map((act) => act.tool as string))])!;
  const acts = BRAIN_ACTS.filter((act) => act.tool === tool);
  return callOf(tool, rng.pick(acts)!.action, scene);
}
/** What people have to do with each other through. */
const DEALINGS = [
  ...['propose_agreement', 'propose_agreement', 'propose_agreement', 'job_employment'],
  ...['job_employment', 'talk', 'talk', 'transfer_pay', 'market_buy', 'market_sell'],
];

type Trouble = (scene: Scene, cast: readonly string[]) => readonly (readonly [string, Call])[];
/** Life gets in the way: each happens to whoever it happens to, through what people really do. */
const TROUBLES: Readonly<Record<string, Trouble>> = {
  asleep: ({ me, rng }) => [
    [me, { name: 'sleep_or_rest', args: { action: 'sleep', hours: rng.int(2, 10) } }],
  ],
  crowd: (scene, cast) => {
    const destination = placeFor(scene);
    const { state } = scene.runtime;
    const people = [...cast, ...adultsIn(state).filter((id) => !isUnderWay(state, id))].slice(
      0,
      scene.rng.int(6, 30),
    );
    return [...new Set(people)].map((id) => [id, { name: 'go_to', args: { destination } }]);
  },
  penniless: ({ runtime, me, other }) => [
    [
      me,
      {
        name: 'transfer_pay',
        args: {
          to_account: other,
          amount_yuan: (runtime.state.world.agents[me]?.balance ?? 0) / 100,
          for_id: 'none',
        },
      },
    ],
  ],
  'bought out': (scene) => {
    const { runtime, me, rng } = scene;
    const offer = rng.pick(
      Object.values(runtime.state.world.residentCommerce?.offers ?? {}).filter(
        (one) => one.active && (one.shelf ?? 0) > 0,
      ),
    );
    return offer === undefined
      ? []
      : [[me, { name: 'market_buy', args: { item_or_offer_id: offer.id, quantity: offer.shelf } }]];
  },
  'shop shut': (scene) => [[scene.me, callOf('manage_enterprise', 'close', scene)]],
  'away to work': (scene) => {
    const places = scene.runtime.townDefinition.gen2?.outwork?.destinations ?? [];
    const destination = scene.rng.pick(places)?.id;
    return destination === undefined
      ? []
      : [
          [
            scene.me,
            {
              name: 'leave_town',
              args: { action: 'work_away', destination_id: destination },
            },
          ],
        ];
  },
  'to another town': ({ runtime, me, rng }) => {
    const towns = Object.values(
      readInterTownTradeState(runtime.state.world)?.federation.townNames ?? {},
    );
    const destination = rng.pick(towns);
    return destination === undefined ? [] : [[me, { name: 'go_to', args: { destination } }]];
  },
  'home again': ({ runtime, rng }) => {
    const guest = rng.pick(guestsIn(runtime.state));
    const home = guest && readCivMigration(runtime.state.world)!.sojourners[guest]!.homeTown;
    return guest === undefined ? [] : [[guest, { name: 'go_to', args: { destination: home } }]];
  },
  'missed at home': ({ runtime: { state }, rng }) => {
    const away = rng.pick(
      Object.keys(state.world.agents).filter((id) => !isResidentPresent(state.world, id)),
    );
    const writer = rng.pick(
      adultsIn(state).filter((id) => away !== undefined && canMessage(state, id, away)),
    );
    return writer === undefined
      ? []
      : [[writer, { name: 'talk', args: { to_person: away, text: '你在外面还好吗？' } }]];
  },
  // What is theirs goes into somebody's hands, and back out of whoever's it is in.
  'in other hands': (scene) => {
    const { runtime, me, other, rng } = scene;
    const { state } = runtime;
    const mine = new Set([
      me,
      ...firmsOf(state, me).map((one) => `enterprise:${one.enterpriseId}`),
    ]);
    const lot = rng.pick(
      entrustedLots(state.world).filter(
        ({ ownerId, goods }) => mine.has(ownerId) && goods.held > 0,
      ),
    );
    if (lot !== undefined && rng.chance(0.5))
      return [
        [
          me,
          {
            name: 'transfer_pay',
            args: { to_account: lot.ownerId, commodity: lot.commodity, quantity: lot.goods.held },
          },
        ],
      ];
    const firm = rng.pick(firmsOf(state, me));
    const stock = firm?.inventory ?? state.world.agents[me]?.inventory ?? {};
    const commodity = rng.pick(heldBy(stock));
    const theirs = rng.pick([...firmsOf(state, other), ...firmsOf(state, me)])?.enterpriseId;
    if (commodity === undefined) return [];
    return [
      [
        me,
        {
          name: 'transfer_pay',
          args: {
            to_account: theirs === undefined ? other : `enterprise:${theirs}`,
            commodity,
            quantity: Math.max(0.5, Math.floor(stock[commodity]! / rng.int(1, 4))),
            stays_mine: rng.chance(0.8),
            ...(firm === undefined ? {} : { as_enterprise_id: firm.enterpriseId }),
          },
        },
      ],
    ];
  },
  // A deal with somebody who lives in another town, when they know one.
  'deal elsewhere': ({ runtime, me, rng }) => {
    const { state } = runtime;
    const to = rng.pick(
      Object.keys(state.world.agents).filter(
        (id) => livesInTown(state.world, id) !== undefined && canMessage(state, me, id),
      ),
    );
    const firm = rng.pick(firmsOf(state, me));
    const commodity = rng.pick(heldBy(firm?.inventory ?? state.world.agents[me]?.inventory));
    if (to === undefined || commodity === undefined) return [];
    return [
      [
        me,
        {
          name: 'propose_agreement',
          args: {
            template: rng.chance(0.6) ? 'sell' : 'buy',
            to_person: to,
            text: '货车送，行不行？',
            commodity,
            quantity: rng.int(1, 4),
            amount_yuan: rng.int(1, 120),
            due_time: `${rng.int(3, 20)} 小时后`,
            ...(rng.chance(0.4) ? { every_days: 1, times: 3 } : {}),
            ...(firm === undefined ? {} : { as_enterprise_id: firm.enterpriseId }),
          },
        },
      ],
    ];
  },
  // Gives money for one thing there is between the two, or for none of them.
  'pays by hand': (scene) => {
    const { rng, me, other } = scene;
    const for_id = rng.pick(idsFor('for_id', scene));
    return [
      [
        me,
        {
          name: 'transfer_pay',
          args: { to_account: other, amount_yuan: rng.int(1, 60), purpose: '先给一些', for_id },
        },
      ],
    ];
  },
  // Another word on what was signed: less of it, or no more.
  'second thoughts': ({ runtime: { state }, me, rng }) => {
    const deal = rng.pick(
      Object.values(state.agreements?.agreements ?? {}).filter(
        (one) =>
          one.status === 'accepted' &&
          one.counterpartyIds.length === 1 &&
          [one.proposerId, ...one.counterpartyIds].includes(me),
      ),
    );
    if (deal === undefined) return [];
    const to = deal.proposerId === me ? deal.counterpartyIds[0]! : deal.proposerId;
    const time = rng.pick(
      state.agreements!.openObligations.filter(
        (id) => state.agreements!.obligations[id]!.source.id === deal.id,
      ),
    );
    const args = {
      to_person: to,
      text: '情况变了，改一改。',
      ref_id: time !== undefined && rng.chance(0.4) ? time : deal.id,
    };
    return [
      [
        me,
        {
          name: 'propose_agreement',
          args: rng.chance(0.6)
            ? { template: 'end', ...args }
            : {
                template: 'pay',
                ...args,
                amount_yuan: rng.int(1, 50),
                due_time: `${rng.int(5, 60)} 小时后`,
              },
        },
      ],
    ];
  },
  // Lets a home among ordinary people, for a few days, moves in, or is out of it again.
  'ordinary home': ({ runtime: { state }, me, rng }) => {
    const { world } = state;
    const flat = Object.values(serviceStateOf(world).useRights).find(
      ({ status, customerId, providerId }) =>
        status === 'active' && customerId === me && providerId === BUILDERS_PARTY,
    )?.locationId;
    const over = {
      name: 'propose_agreement',
      args: { template: 'end', to_person: '开发商', text: '不租了' },
    };
    if (flat !== undefined)
      return [
        [
          me,
          rng.pick([
            over,
            { name: 'go_to', args: { destination: flat } },
            { name: 'manage_property', args: { action: 'home_move', place_id: flat } },
          ])!,
        ],
      ];
    const every = rng.int(1, 3);
    return [
      [
        me,
        {
          name: 'propose_agreement',
          args: {
            template: 'rent',
            place_id: '普通楼',
            text: '租一套空房',
            // More than anybody asks for so few days.
            amount_yuan: 400 * every,
            every_days: every,
            times: rng.int(1, 4),
          },
        },
      ],
    ];
  },
  'building site': ({ me }) => [
    [me, { name: 'job_employment', args: { action: 'apply', public_post: '建筑工' } }],
    [me, { name: 'go_to', args: { destination: 'county-gate' } }],
  ],
  // The mayor spends: works that buy here, next door and at the port, or money for everybody.
  'public money': ({ runtime: { state }, rng }) => {
    const mayorId = holderOf(state, 'mayor');
    const decree = (policy_key: string, policy_value: string) => ({
      name: 'civic_governance',
      args: { action: 'decree', policy_key, policy_value },
    });
    const spend = {
      name: 'civic_governance',
      args: {
        action: 'public_spend',
        to_account: `infra:${rng.pick(PUBLIC_INFRA_TARGET_IDS)}`,
        amount_yuan: 20_000,
      },
    };
    if (mayorId === undefined) return [];
    return rng.chance(0.7)
      ? [[mayorId, spend]]
      : [
          [mayorId, decree('relief.below', '100')],
          [mayorId, decree('relief.amount_yuan', '50')],
        ];
  },
  'gone for good': (scene) => [[scene.me, callOf('leave_town', 'migrate', scene)]],
};
const BETWEEN_TOWNS = new Set([
  ...['to another town', 'home again', 'missed at home', 'gone for good', 'public money'],
]);
export const troubleFor = (scene: Scene, cast: readonly string[]) => {
  const several = readInterTownTradeState(scene.runtime.state.world) !== undefined;
  // Several towns are lived in for what goes on between them.
  const between = several && scene.rng.chance(0.7);
  const kinds = Object.keys(TROUBLES).filter((kind) => BETWEEN_TOWNS.has(kind) === between);
  return TROUBLES[scene.rng.pick(kinds)!]!(scene, cast);
};
