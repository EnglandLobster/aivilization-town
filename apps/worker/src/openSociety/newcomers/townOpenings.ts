/**
 * What the town has open for somebody without a job or a home, from committed facts: posts and
 * shops with a free position (who to ask, what they pay) and homes with room (whose, what was last
 * paid there). The town's own tables and somebody outside who thinks about coming read the same.
 */
import { netOpenJobSlots } from '@aivilization/enterprise';
import { publicEmploymentAtCycle } from '@aivilization/society';
import {
  builtPlaces,
  isDayWork,
  publicPostPlaces,
  publicPostVacancies,
  readW3CityProjection,
  serviceStateOf,
  type TownDefinition,
  type WorldProjection,
  parseEnterprisePartyId,
} from '@aivilization/world';
import { personOfParty } from '../agreements/agreementPolicy';
import { homeBedsOf } from '../housing/homeBeds';
import type { OpenSocietyState } from '../types';
import { yuanText } from '../units/humanUnits';

const MONTH_MS = 30 * 86_400_000;

export type OpenPosition = {
  /** The firm that hires, or absent for a public post. */
  readonly enterpriseId?: string;
  readonly name: string;
  readonly open: number;
  /** A shop's day wage; a public post's pay for its reference hours. */
  readonly wageCents: number;
  readonly forHours?: number;
  /** What a public post asks of whoever applies, by the town's rules of today. */
  readonly asks?: string;
  /** Work on the building sites, which comes and goes: nobody moves here for it. */
  readonly byTheDay?: true;
  /** Who decides about a shop's hands. */
  readonly ownerId?: string;
  readonly placeId?: string;
};

/** The rules for public posts in plain words: who may apply and who gets the post. */
function postAsks(world: WorldProjection, post: string): { readonly asks?: string } {
  const rules = world.publicEmployment;
  if (rules === undefined) return {};
  const cycle = Math.floor(world.clock.now / rules.cycleDurationMs);
  const terms = publicEmploymentAtCycle(rules, cycle)?.terms;
  const rule = terms?.occupations.find((one) => one.occupationName === post);
  if (terms === undefined || rule === undefined) return {};
  const words = [
    ...(rule.educationFloor > 0 ? [`教育分至少 ${rule.educationFloor}`] : []),
    ...(rule.eligibilityShare < 1
      ? [`教育分排在全镇前 ${Math.round(rule.eligibilityShare * 100)}%`]
      : []),
    ...(rule.minimumResidentialTier > 1 ? [`住房至少 ${rule.minimumResidentialTier} 级`] : []),
    ...(rule.prerequisiteCommodity === null ? [] : [`申请要交 1 份${rule.prerequisiteCommodity}`]),
  ];
  return {
    asks: [
      ...(words.length === 0 ? ['谁都能申请，不看学历和经历'] : words),
      ...(terms.ranking[0] === 'submitted' ? ['先申请先得'] : []),
    ].join('，'),
  };
}

export function openPositions(world: WorldProjection): readonly OpenPosition[] {
  const labor = world.publicLabor?.configuration;
  const posts = Object.entries(labor?.occupationWages ?? {}).flatMap(([post, wage]) => {
    const open = publicPostVacancies(world, post) ?? 0;
    const placeId = publicPostPlaces(labor!, post)[0];
    return open <= 0
      ? []
      : [
          {
            name: post,
            open,
            wageCents: wage,
            forHours: labor!.pay.referenceSeconds / 3600,
            ...postAsks(world, post),
            ...(isDayWork(world, post) ? { byTheDay: true as const } : {}),
            ...(placeId === undefined ? {} : { placeId }),
          },
        ];
  });
  const shops = Object.values(world.enterprises)
    .filter((firm) => netOpenJobSlots(firm) > 0)
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
    .map((firm) => ({
      enterpriseId: firm.enterpriseId,
      name: firm.name,
      open: netOpenJobSlots(firm),
      wageCents: firm.jobPosting?.wageOffer ?? 0,
      ownerId: String(firm.ownerAgentId),
      ...(firm.placeId === undefined ? {} : { placeId: firm.placeId }),
    }));
  return [...posts, ...shops];
}

export type HomeWithRoom = {
  readonly placeId: string;
  /** Who hold a home there; each can let somebody in. */
  readonly holderIds: readonly string[];
  /** An inn: its beds are there to be let, by the night too. */
  readonly inn?: true;
  /** Beds nobody lives in and nobody has rented. */
  readonly beds: number;
  /** The last rent known to have been paid there, for a month; absent: none was. */
  readonly lastMonthlyRentCents?: number;
  /** What that rent was for: some beds, the whole place, or a household's rooms in it. */
  readonly lastRentFor?: string;
};

/** The last rent paid for a home, in words. */
export const lastRentText = (home: HomeWithRoom): string =>
  home.lastMonthlyRentCents === undefined
    ? '没有房租记录，租金和房主谈'
    : `那里最近一份房租是一个月 ${yuanText(home.lastMonthlyRentCents)}（${home.lastRentFor}）`;

/** Every rent known to have been paid for a home, by the month; one for beds says for how many. */
function homeRents(world: WorldProjection) {
  return [
    ...Object.values(readW3CityProjection(world)?.rents ?? {}).map((rent) => ({
      placeId: rent.placeId,
      at: rent.at,
      cents: rent.monthlyRent,
      beds: undefined,
      what: '一户',
    })),
    ...Object.values(serviceStateOf(world).useRights)
      .filter(
        ({ locationId, customerId }) =>
          world.locations[locationId ?? '']?.kind === 'residence' &&
          parseEnterprisePartyId(customerId) === undefined,
      )
      .map((right) => ({
        placeId: right.locationId!,
        at: right.grantedAt,
        cents: Math.round((right.priceCents * MONTH_MS) / (right.to - right.from)),
        beds: right.capacityUnits,
        what: right.capacityUnits === undefined ? '整处' : `${right.capacityUnits} 张床`,
      })),
  ];
}

const middle = (values: readonly number[]): number | undefined =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/** What a bed and what a household's home bring their holders a month here, the middle of each. */
export function goingRents(world: WorldProjection) {
  const rents = homeRents(world).filter(({ cents }) => cents > 0);
  const beds = rents.flatMap(({ beds: count, cents }) =>
    count === undefined ? [] : [Math.round(cents / count)],
  );
  const homes = rents.flatMap(({ beds: count, cents }) => (count === undefined ? [cents] : []));
  return {
    bedCents: middle(beds),
    bedRents: beds.length,
    homeCents: middle(homes),
    homeRents: homes.length,
  };
}

/**
 * Homes with a bed somebody could rent if its holder agrees: the holder lives there with beds to
 * spare, or nobody does but those who rent a bed. A home where others live is theirs.
 */
export function homesWithRoom(
  state: OpenSocietyState,
  definition: TownDefinition | undefined,
): readonly HomeWithRoom[] {
  const terms = definition?.society.housing.assignment.permit;
  if (terms === undefined) return [];
  const { world } = state;
  const homes = homeBedsOf(state, definition);
  const titled = new Set([
    ...terms.homes.map((home) => home.locationId),
    ...builtPlaces(world).map((place) => place.locationId),
  ]);
  const lettableBy = new Map<string, readonly string[]>();
  for (const placeId of titled) {
    const living = homes.livingAt(placeId);
    const holders = living.every((id) => homes.lodges(id, placeId))
      ? homes.holdersAt(placeId)
      : homes.holdersAt(placeId).filter((id) => living.includes(id));
    if (holders.length > 0) lettableBy.set(placeId, holders);
  }
  const inns = new Set<string>();
  // An inn: a firm in a house nobody holds the title of, and whoever runs it lets its beds.
  for (const firm of Object.values(world.enterprises))
    if (
      firm.status === 'active' &&
      firm.placeId !== undefined &&
      !titled.has(firm.placeId) &&
      world.locations[firm.placeId]?.kind === 'residence'
    ) {
      lettableBy.set(firm.placeId, [String(firm.ownerAgentId)]);
      inns.add(firm.placeId);
    }
  const rents = homeRents(world);
  return [...lettableBy]
    .flatMap(([placeId, holderIds]): HomeWithRoom[] => {
      const beds = homes.free(placeId, { from: world.clock.now, to: Infinity });
      if (beds <= 0) return [];
      const paid = rents.filter((rent) => rent.placeId === placeId).sort((a, b) => b.at - a.at)[0];
      return [
        {
          placeId,
          // The town's own house is let by whoever answers for the town.
          holderIds: holderIds.map((id) => personOfParty(world, id)),
          ...(inns.has(placeId) ? { inn: true as const } : {}),
          beds,
          ...(paid === undefined || paid.cents <= 0
            ? {}
            : { lastMonthlyRentCents: paid.cents, lastRentFor: paid.what }),
        },
      ];
    })
    .sort((a, b) => a.placeId.localeCompare(b.placeId, 'en'));
}
