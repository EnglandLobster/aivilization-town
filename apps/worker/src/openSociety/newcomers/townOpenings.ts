/**
 * What the town has open for somebody without a job or a home, from committed facts: posts and
 * shops with a free position (who to ask, what they pay) and homes with room (whose, what was last
 * paid there). The town's own tables and somebody outside who thinks about coming read the same.
 */
import { netOpenJobSlots } from '@aivilization/enterprise';
import { publicEmploymentAtCycle } from '@aivilization/society';
import {
  homeTitlesOf,
  publicPostPlaces,
  publicPostVacancies,
  readW3CityProjection,
  resolveAgentResidenceLocationId,
  serviceStateOf,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';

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
  readonly beds: number;
  /** The last rent known to have been paid there, for a month; absent: none was. */
  readonly lastMonthlyRentCents?: number;
};

/**
 * Homes somebody could live in if their holder agrees: the holder lives there with beds to spare,
 * or nobody does. A home let to others is theirs for as long as they live in it.
 */
export function homesWithRoom(
  world: WorldProjection,
  definition: TownDefinition | undefined,
): readonly HomeWithRoom[] {
  const terms = definition?.society.housing.assignment.permit;
  if (terms === undefined) return [];
  const livingAt = new Map<string, string[]>();
  for (const agent of Object.values(world.agents)) {
    const home = resolveAgentResidenceLocationId(world, agent);
    if (home !== null) livingAt.set(home, [...(livingAt.get(home) ?? []), String(agent.agentId)]);
  }
  const holdersAt = new Map<string, string[]>();
  for (const holderId of Object.keys(world.agents).sort())
    for (const { locationId } of homeTitlesOf(world, terms, holderId)) {
      const living = livingAt.get(locationId) ?? [];
      if (living.length > 0 && !living.includes(holderId)) continue;
      const holders = holdersAt.get(locationId) ?? [];
      if (!holders.includes(holderId)) holdersAt.set(locationId, [...holders, holderId]);
    }
  const { useRights, orders } = serviceStateOf(world);
  const now = world.clock.now;
  return [...holdersAt]
    .flatMap(([placeId, holderIds]): HomeWithRoom[] => {
      const beds = (world.locations[placeId]?.capacity ?? 0) - (livingAt.get(placeId) ?? []).length;
      const here = Object.values(useRights).filter((right) => right.locationId === placeId);
      if (beds <= 0 || here.some((right) => right.status === 'active' && right.to > now)) return [];
      const paid = [
        ...Object.values(readW3CityProjection(world)?.rents ?? {})
          .filter((rent) => rent.placeId === placeId)
          .map((rent) => ({ at: rent.at, cents: rent.monthlyRent })),
        ...here.map((right) => ({
          at: right.grantedAt,
          cents: Math.round(
            ((orders[right.orderId]?.priceTerms.priceCents ?? 0) * MONTH_MS) /
              (right.to - right.from),
          ),
        })),
      ].sort((a, b) => b.at - a.at)[0];
      return [
        {
          placeId,
          holderIds,
          beds,
          ...(paid === undefined || paid.cents <= 0 ? {} : { lastMonthlyRentCents: paid.cents }),
        },
      ];
    })
    .sort((a, b) => a.placeId.localeCompare(b.placeId, 'en'));
}
