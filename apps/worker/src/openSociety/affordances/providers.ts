/**
 * The affordance providers of the first generation-2 town, one per domain. Each lists only what
 * the resident can do here and now (or remotely in an app), with today's price; the world still
 * decides every call. Order is physical (newest counter first, then the resident's own things).
 */
import { getSpotPrice, outsideQuote } from '@aivilization/economy';
import {
  calculateRecruitmentCycleNumber,
  publicEmploymentAtCycle,
  publicEmploymentQuota,
  type PublicEmploymentTerms,
} from '@aivilization/society';
import { enterpriseWorkplace, hasPrivateEmployment, readW4BankingState } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { countyOpeningOfDefinition } from '../countyV2Founding';
import { countersIn } from '../nearby/nearbyIndex';
import { yuanText } from '../units/humanUnits';
import {
  nameOf,
  type Affordance,
  type AffordanceContext,
  type AffordanceProvider,
} from './affordances';

const placeOf = (c: AffordanceContext) => c.state.world.agents[c.actorId]?.locationId ?? undefined;
const affinities = (c: AffordanceContext, placeId: string | undefined) =>
  placeId === undefined ? [] : (c.state.world.locations[placeId]?.activityAffinities ?? []);
const HOUR_SECONDS = 3600;

const ACTIVITY_WORDS: Readonly<Record<string, string>> = {
  labor: '上班',
  sleep: '睡觉',
  education: '学习',
  healthcare: '看病',
  production: '生产',
};
/** The resident's own exclusive activity now and until when, or undefined when free. */
export function busyUntil(
  c: AffordanceContext,
): { readonly activity: string; readonly until: number } | undefined {
  const w = c.state.world;
  const a = w.activityTimeByAgent?.[c.actorId];
  if (a === undefined || !(a.availableAt > w.clock.now) || a.activity === 'travel')
    return undefined;
  return { activity: ACTIVITY_WORDS[a.activity] ?? a.activity, until: a.availableAt };
}

/**
 * Whether the world takes `world.work` from this resident here: an employee at a workplace of
 * their employer, or a public job holder at their post. A firm's owner is not on its payroll.
 */
function worksHere(c: AffordanceContext): boolean {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  const place = placeOf(c);
  if (agent === undefined || agent.job === null || place === undefined) return false;
  const employer = Object.values(w.enterprises).find(
    (e) =>
      e.status === 'active' &&
      (e.employeeAgentIds as readonly string[]).includes(c.actorId) &&
      e.occupationName === agent.job,
  );
  if (employer !== undefined)
    return enterpriseWorkplace(w, employer.enterpriseId, place) !== undefined;
  const labor = w.publicLabor?.configuration;
  if (labor === undefined || hasPrivateEmployment(w, c.actorId)) return false;
  if (!Object.hasOwn(labor.occupationWages, agent.job)) return false;
  const post = labor.posts?.find((candidate) => candidate.occupations.includes(agent.job!));
  return (post?.locationIds ?? labor.locationIds).includes(place);
}

/** This recruitment cycle's public-job applications: used, allowed, occupations applied for. */
export function publicApplications(c: AffordanceContext):
  | {
      readonly used: number;
      readonly allowed: number;
      readonly applied: ReadonlySet<string>;
      readonly nextCycleAt: number | undefined;
      readonly cycle: number;
      /** How many this cycle admits to a post (the terms in force this cycle). */
      readonly capacity: (occupation: string) => number;
      /** How many applied to a post this cycle, still waiting for the cycle's end. */
      readonly applicants: (occupation: string) => number;
      readonly occupations: readonly string[];
    }
  | undefined {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  if (w.publicEmployment === undefined || agent === undefined) return undefined;
  const cycleDurationMs = c.policies.jobApplication?.recruitmentCycle?.cycleDurationMs;
  const cycle =
    cycleDurationMs === undefined
      ? 0
      : calculateRecruitmentCycleNumber({ simulationTime: w.clock.now, cycleDurationMs });
  let allowed: number;
  let terms: PublicEmploymentTerms;
  try {
    const inForce = publicEmploymentAtCycle(w.publicEmployment, cycle)?.terms;
    if (inForce === undefined) return undefined;
    terms = inForce;
    allowed = publicEmploymentQuota(terms, agent.residentialTier);
  } catch {
    return undefined;
  }
  const thisCycle = (a: (typeof w.jobApplications)[number]) =>
    cycleDurationMs === undefined || a.cycleNumber === cycle;
  const mine = w.jobApplications.filter((a) => a.agentId === c.actorId && thisCycle(a));
  return {
    used: mine.length,
    allowed,
    applied: new Set(mine.map((a) => a.occupationName)),
    nextCycleAt: cycleDurationMs === undefined ? undefined : (cycle + 1) * cycleDurationMs,
    cycle,
    capacity: (occupation) =>
      terms.occupationCapacityOverrides[occupation] ?? terms.defaultOccupationCapacity,
    applicants: (occupation) =>
      w.jobApplications.filter(
        (a) => thisCycle(a) && a.occupationName === occupation && a.status === 'pending',
      ).length,
    occupations: terms.occupations.map((o) => o.occupationName),
  };
}

/**
 * The resident's own public applications, as lines: this cycle's, waiting for the cycle's end,
 * with each post's room and competition, and those decided in the last cycle with the outcome.
 * Live run 2: 177 tree reads of `governance employment` were residents checking exactly this.
 */
export function applicationLines(c: AffordanceContext, when: (at: number) => string): string[] {
  const applications = publicApplications(c);
  if (applications === undefined) return [];
  const w = c.state.world;
  const mine = w.jobApplications.filter((a) => a.agentId === c.actorId);
  const lines: string[] = [];
  const waiting = mine.filter(
    (a) => a.status === 'pending' && a.cycleNumber === applications.cycle,
  );
  if (waiting.length > 0)
    lines.push(
      `你申请的公岗：${waiting
        .map(
          (a) =>
            `${a.occupationName}（收 ${applications.capacity(a.occupationName)} 人，已有 ${applications.applicants(a.occupationName)} 人申请）`,
        )
        .join(
          '、',
        )}，${applications.nextCycleAt === undefined ? '本轮结束时' : `${when(applications.nextCycleAt)} `}放榜，按学历录取。`,
    );
  const REASONS: Readonly<Record<string, string>> = {
    'capacity-exhausted': '名额满了',
    'agent-matched-elsewhere': '你已被别的岗位录取',
  };
  const decided = mine.filter(
    (a) => a.status !== 'pending' && a.cycleNumber === applications.cycle - 1,
  );
  if (decided.length > 0)
    lines.push(
      `上一轮公岗放榜：${decided
        .map((a) =>
          a.status === 'accepted'
            ? `${a.occupationName} 录取了`
            : `${a.occupationName} 没录上（${REASONS[a.resolutionReason ?? ''] ?? a.resolutionReason ?? '未录取'}）`,
        )
        .join('、')}。`,
    );
  return lines;
}

/** Shelves of goods sold at this place, one step to buy (commerce-counter). */
const counters: AffordanceProvider = {
  id: 'commerce-counters',
  here: (c) => {
    const place = placeOf(c);
    const offers = c.state.world.residentCommerce?.offers;
    if (place === undefined || offers === undefined) return [];
    return (
      [...(countersIn(offers).get(place) ?? [])]
        // A counter with an empty shelf sells nothing: it is not on the menu until restocked.
        .filter(
          (o) =>
            o.active &&
            o.counter === true &&
            (o.shelf ?? 0) > 0 &&
            o.placeId === place &&
            o.sellerId !== c.actorId,
        )
        .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'))
        .map(
          (o): Affordance => ({
            identity: ['counter', o.id],
            snapshot: [o.revision, o.unitPrice],
            unitPriceCents: Math.round(o.unitPrice),
            label: `买 ${o.commodity}，每份 ${yuanText(Math.round(o.unitPrice))}（${nameOf(c, o.sellerId)}${o.shelf === undefined ? '' : `，架上 ${o.shelf}`}）`,
            needs: 'quantity',
            call: ({ quantity, newId }) => ({
              name: 'orders.buy-now',
              arguments: { id: newId, offerId: o.id, offerRevision: o.revision, quantity },
            }),
          }),
        )
    );
  },
};

/** The resident's own body: eat what they hold, sleep at home, work their job, study. */
const body: AffordanceProvider = {
  id: 'body',
  here: (c) => {
    const agent = c.state.world.agents[c.actorId];
    // While the body is busy (working, asleep, studying, at the doctor's) the world refuses every
    // other act of it, so the menu offers none; `busyLine` says until when.
    if (agent === undefined || busyUntil(c) !== undefined) return [];
    const place = placeOf(c);
    const here = affinities(c, place);
    const out: Affordance[] = [];
    const edible = c.policies.satietyRecoveryByCommodity ?? {};
    for (const [commodity, quantity] of Object.entries(agent.inventory).sort(([a], [b]) =>
      a.localeCompare(b, 'zh'),
    )) {
      if (!(quantity > 0) || edible[commodity] === undefined) continue;
      out.push({
        identity: ['eat', commodity],
        snapshot: [],
        label: `吃自己的 ${commodity}（有 ${quantity}）`,
        needs: 'quantity',
        // Eating more than one holds is eating what one holds (the line shows how much).
        call: ({ quantity: eat }) => ({
          name: 'world.eat',
          arguments: { commodityName: commodity, quantity: Math.min(eat, quantity) },
        }),
      });
    }
    if (place !== undefined && place === agent.residenceLocationId)
      out.push({
        identity: ['sleep', place],
        snapshot: [],
        label: '在家睡觉，睡 8 小时（数量写小时数）',
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.sleep',
          arguments: { durationSeconds: Math.min(quantity === 1 ? 8 : quantity, 8) * HOUR_SECONDS },
        }),
      });
    if (worksHere(c))
      out.push({
        identity: ['work', agent.job, place],
        snapshot: [],
        label: `上班做${agent.job}，4 小时（数量写小时数）`,
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.work',
          arguments: {
            occupationName: agent.job,
            laborSeconds: Math.min(quantity === 1 ? 4 : quantity, 8) * HOUR_SECONDS,
          },
        }),
      });
    if (here.includes('study'))
      out.push({
        identity: ['study', place],
        snapshot: [],
        label: '在这里学习，2 小时（数量写小时数）',
        needs: 'quantity',
        call: ({ quantity }) => ({
          name: 'world.study',
          arguments: { durationSeconds: Math.min(quantity === 1 ? 2 : quantity, 8) * HOUR_SECONDS },
        }),
      });
    return out;
  },
};

/** The bank app: the town bank and every commercial bank the resident has an account at. */
const banking: AffordanceProvider = {
  id: 'banking',
  apps: {
    银行: (c) => {
      const out: Affordance[] = [];
      if (c.state.world.bank !== undefined) {
        out.push({
          identity: ['town-bank', 'deposit'],
          snapshot: [],
          label: '存钱到镇银行（写金额）',
          needs: 'amount',
          call: ({ amountCents }) => ({
            name: 'world.deposit',
            arguments: { amount: amountCents / 100 },
          }),
        });
        out.push({
          identity: ['town-bank', 'withdraw'],
          snapshot: [],
          label: '从镇银行取钱（写金额）',
          needs: 'amount',
          call: ({ amountCents }) => ({
            name: 'world.withdraw',
            arguments: { amount: amountCents / 100 },
          }),
        });
      }
      for (const bank of Object.values(readW4BankingState(c.state.world)?.banks ?? {}).sort(
        (a, b) => a.bankId.localeCompare(b.bankId, 'en'),
      )) {
        if (bank.status !== 'active') continue;
        const call =
          (operation: string) =>
          ({ amountCents }: { amountCents: number }) => ({
            name: 'feature.invoke',
            arguments: { operation, payload: JSON.stringify({ bankId: bank.bankId, amountCents }) },
          });
        out.push({
          identity: ['bank', bank.bankId, 'deposit'],
          snapshot: [],
          label: `存钱到${bank.name}（写金额）`,
          needs: 'amount',
          call: call('bank.deposit'),
        });
        out.push({
          identity: ['bank', bank.bankId, 'withdraw'],
          snapshot: [],
          label: `从${bank.name}取钱（写金额）`,
          needs: 'amount',
          call: call('bank.withdraw'),
        });
      }
      return out;
    },
  },
};

/** The market app: orders that wait for the resident's next step, oldest first. */
const market: AffordanceProvider = {
  id: 'commerce-orders',
  apps: {
    市集: (c) => {
      const orders = c.state.world.residentCommerce?.orders ?? {};
      const out: Affordance[] = [];
      // What is on sale on the town's counters elsewhere (newest first): one step takes the
      // resident there, where the place menu buys it. Counters here are on the place menu.
      const here = placeOf(c);
      for (const o of Object.values(c.state.world.residentCommerce?.offers ?? {})
        .filter(
          (o) =>
            o.active &&
            o.counter === true &&
            (o.shelf ?? 0) > 0 &&
            o.sellerId !== c.actorId &&
            o.placeId !== here &&
            o.placeId !== undefined,
        )
        .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id, 'en'))) {
        const place = o.placeId!;
        out.push({
          identity: ['counter-elsewhere', o.id],
          snapshot: [o.revision, o.unitPrice],
          unitPriceCents: Math.round(o.unitPrice),
          label: `${c.state.world.locations[place]?.name ?? place}（${place}）有 ${o.commodity} 卖，每份 ${yuanText(Math.round(o.unitPrice))}（${nameOf(c, o.sellerId)}${o.shelf === undefined ? '' : `，架上 ${o.shelf}`}）：选它就走过去，到了在此处菜单里买`,
          call: () => ({ name: 'world.move', arguments: { targetLocationId: place } }),
        });
      }
      for (const o of Object.values(orders).sort(
        (a, b) => a.at - b.at || a.id.localeCompare(b.id, 'en'),
      )) {
        const step =
          o.buyerId === c.actorId && o.status === 'accepted'
            ? (['orders.pay', `付款 ${yuanText(Math.round(o.total))}`] as const)
            : o.buyerId === c.actorId && o.status === 'delivered'
              ? (['orders.confirm', '确认收货'] as const)
              : o.sellerId === c.actorId && o.status === 'pending'
                ? (['orders.accept', '接单'] as const)
                : undefined;
        if (step === undefined) continue;
        out.push({
          identity: ['order', o.id, step[0]],
          snapshot: [o.revision],
          unitPriceCents: Math.round(o.total),
          label: `订单 ${o.commodity} ${o.quantity}（${nameOf(c, o.buyerId === c.actorId ? o.sellerId : o.buyerId)}）：${step[1]}`,
          call: () => ({ name: step[0], arguments: { id: o.id, expectedRevision: o.revision } }),
        });
      }
      return out;
    },
  },
};

/** Where the resident's own job is, when they are not there: one step to go to work. */
const workplace: AffordanceProvider = {
  id: 'workplace',
  here: (c) => {
    const agent = c.state.world.agents[c.actorId];
    if (agent === undefined || agent.job === null) return [];
    const employer = Object.values(c.state.world.enterprises)
      .filter(
        (e) =>
          e.status === 'active' && (e.employeeAgentIds as readonly string[]).includes(c.actorId),
      )
      .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))[0];
    const placeId = employer === undefined ? undefined : enterprisePlace(c, employer.enterpriseId);
    if (placeId === undefined || placeId === placeOf(c)) return [];
    return [
      {
        identity: ['go-to-work', placeId],
        snapshot: [],
        label: `去 ${c.state.world.locations[placeId]?.name ?? placeId} 上班（${employer!.name}）`,
        call: () => ({ name: 'world.move', arguments: { targetLocationId: placeId } }),
      },
    ];
  },
};

/** A firm's own place: where the town's opening sited it. */
function enterprisePlace(c: AffordanceContext, enterpriseId: string): string | undefined {
  const definition = c.manifest.townDefinition;
  if (definition === undefined) return undefined;
  return countyOpeningOfDefinition(definition)?.enterprises.find((e) => e.id === enterpriseId)
    ?.placeId;
}

/** The jobs app: firms hiring now and the public posts open this cycle. */
const jobs: AffordanceProvider = {
  id: 'jobs',
  apps: {
    职场: (c) => {
      const out: Affordance[] = [];
      for (const e of Object.values(c.state.world.enterprises).sort((a, b) =>
        a.enterpriseId.localeCompare(b.enterpriseId, 'en'),
      )) {
        const posting = e.jobPosting;
        if (e.status !== 'active' || posting === undefined) continue;
        if ((e.employeeAgentIds as readonly string[]).includes(c.actorId)) continue;
        if (posting.openSlots <= e.employeeAgentIds.length) continue;
        out.push({
          identity: ['join', e.enterpriseId],
          snapshot: [posting.wageOffer, posting.openSlots],
          unitPriceCents: Math.round(posting.wageOffer),
          label: `应聘 ${e.name} 的${e.occupationName}，工钱 ${yuanText(Math.round(posting.wageOffer))}（还缺 ${posting.openSlots - e.employeeAgentIds.length} 人）`,
          call: () => ({
            name: 'world.join_enterprise',
            arguments: { enterpriseId: e.enterpriseId },
          }),
        });
      }
      const agent = c.state.world.agents[c.actorId];
      const employment = c.state.world.publicEmployment;
      // Only applications the world can take: none once this cycle's quota is used, and not the
      // same post twice in a cycle (`publicApplicationsLine` says how many are used).
      const applications = publicApplications(c);
      // Only posts this cycle admits anyone to: a post with no room refuses every application at
      // the cycle's end (live run 2: 49 of 52 applications, to 28 posts listed with no room).
      if (
        employment !== undefined &&
        agent !== undefined &&
        agent.job === null &&
        applications !== undefined &&
        applications.used < applications.allowed
      ) {
        const latest = employment.revisions[employment.revisions.length - 1];
        for (const occupation of applications.occupations) {
          if (applications.applied.has(occupation)) continue;
          const room = applications.capacity(occupation);
          if (!(room > 0)) continue;
          out.push({
            identity: ['public-post', occupation],
            snapshot: [latest!.revision],
            label: `申请公岗：${occupation}（本轮收 ${room} 人，已有 ${applications.applicants(occupation)} 人申请；本轮结束放榜，按学历录取）`,
            call: () => ({
              name: 'world.apply_job',
              arguments: { occupationName: occupation },
            }),
          });
        }
      }
      return out;
    },
  },
};

/** The government app: open public votes and elections (in-person acts are on place menus). */
const government: AffordanceProvider = {
  id: 'government',
  apps: {
    政务: (c) => {
      const authority = c.state.world.publicGovernance?.authority;
      if (authority === undefined) return [];
      const now = c.state.world.clock.now;
      const out: Affordance[] = [];
      for (const p of Object.values(authority.proposals).sort(
        (a, b) => a.createdAt - b.createdAt,
      )) {
        if (p.status !== 'voting' || p.closesAt <= now || p.votes[c.actorId] !== undefined)
          continue;
        for (const choice of ['yes', 'no'] as const)
          out.push({
            identity: ['vote', p.id, choice],
            snapshot: [p.revision],
            label: `对提案「${p.text.length > 30 ? `${p.text.slice(0, 29)}…` : p.text}」投${choice === 'yes' ? '赞成' : '反对'}票`,
            call: () => ({
              name: 'governance.vote',
              arguments: { id: p.id, expectedRevision: p.revision, choice },
            }),
          });
      }
      for (const seat of Object.values(authority.offices?.seats ?? {}).sort((a, b) =>
        a.officeId.localeCompare(b.officeId, 'en'),
      )) {
        if (seat.electionClosesAt <= now) continue;
        for (const candidateId of Object.keys(seat.candidates).sort()) {
          if (seat.ballots[c.actorId]?.candidateId === candidateId) continue;
          out.push({
            identity: ['elect', seat.officeId, candidateId],
            snapshot: [seat.revision],
            label: `选 ${nameOf(c, candidateId)} 当${seat.officeId}`,
            call: () => ({
              name: 'governance.elect',
              arguments: { office: seat.officeId, candidate: candidateId },
            }),
          });
        }
      }
      return out;
    },
  },
};

/**
 * The outside market: buy from or sell to the world beyond the town at its price now. A town with
 * the outside trader (bid/ask spread) trades through it within a price bound; otherwise through the
 * town's external market (`world.import`/`world.export` at the spot price, the handle's snapshot).
 */
const outside: AffordanceProvider = {
  id: 'outside-market',
  apps: {
    外地: (c) => {
      const trader = c.state.world.outsideTrader;
      const agent = c.state.world.agents[c.actorId];
      const out: Affordance[] = [];
      const seen = new Set<string>();
      // A shop's owner buys for the shop, on its cash into its stock, the goods it deals in (its
      // stock and its counters): before this the outside menu bought only on the owner's own
      // account, and a shop that sold out its opening stock could not restock (live run 2).
      const offers = Object.values(c.state.world.residentCommerce?.offers ?? {});
      for (const e of ownedFirms(c)) {
        const deals = new Set([
          ...Object.keys(e.inventory ?? {}),
          ...offers
            .filter(
              (o) =>
                o.counter === true &&
                o.sellerAccount?.kind === 'enterprise' &&
                o.sellerAccount.id === e.enterpriseId,
            )
            .map((o) => o.commodity),
        ]);
        for (const commodity of [...deals].sort((x, y) => x.localeCompare(y, 'zh'))) {
          const pool = Object.values(c.state.world.marketPools).find(
            (p) => p.commodity === commodity && getSpotPrice(p) > 0,
          );
          if (pool === undefined) continue;
          const ask = Math.round(
            trader === undefined ? getSpotPrice(pool) : outsideQuote(pool, trader.policy).ask,
          );
          out.push({
            identity: ['outside-buy-for', e.enterpriseId, commodity],
            snapshot: [ask],
            unitPriceCents: ask,
            label: `以${e.name}的名义从外地进 ${commodity}，每份约 ${yuanText(ask)}（店里现金 ${yuanText(Math.round(e.balance))}，库存 ${Math.floor(e.inventory?.[commodity] ?? 0)}）`,
            needs: 'quantity',
            call: ({ quantity }) =>
              trader === undefined
                ? {
                    name: 'world.import',
                    arguments: {
                      commodityName: commodity,
                      quantity,
                      asEnterpriseId: e.enterpriseId,
                    },
                  }
                : {
                    name: 'world.trade',
                    arguments: {
                      commodityName: commodity,
                      quantity,
                      side: 'buy',
                      enterpriseId: e.enterpriseId,
                      maxCurrencyIn: Math.ceil(ask * quantity * 1.02) / 100,
                    },
                  },
          });
        }
      }
      for (const pool of Object.values(c.state.world.marketPools).sort(
        (a, b) =>
          a.commodity.localeCompare(b.commodity, 'zh') ||
          (a.regionId ?? '').localeCompare(b.regionId ?? '', 'en'),
      )) {
        if (seen.has(pool.commodity) || !(getSpotPrice(pool) > 0)) continue;
        seen.add(pool.commodity);
        const spot = getSpotPrice(pool);
        const q =
          trader === undefined ? { ask: spot, bid: spot } : outsideQuote(pool, trader.policy);
        const ask = Math.round(q.ask);
        const bid = Math.round(q.bid);
        out.push({
          identity: ['outside-buy', pool.commodity],
          snapshot: [ask],
          unitPriceCents: ask,
          label: `从外地买 ${pool.commodity}，每份约 ${yuanText(ask)}`,
          needs: 'quantity',
          call: ({ quantity }) =>
            trader === undefined
              ? { name: 'world.import', arguments: { commodityName: pool.commodity, quantity } }
              : {
                  name: 'world.trade',
                  arguments: {
                    commodityName: pool.commodity,
                    quantity,
                    side: 'buy',
                    maxCurrencyIn: Math.ceil(ask * quantity * 1.02) / 100,
                  },
                },
        });
        const have = agent?.inventory[pool.commodity] ?? 0;
        if (have > 0)
          out.push({
            identity: ['outside-sell', pool.commodity],
            snapshot: [bid],
            unitPriceCents: bid,
            label: `卖给外地 ${pool.commodity}（你有 ${have}），每份约 ${yuanText(bid)}`,
            needs: 'quantity',
            call: ({ quantity }) =>
              trader === undefined
                ? { name: 'world.export', arguments: { commodityName: pool.commodity, quantity } }
                : {
                    name: 'world.trade',
                    arguments: {
                      commodityName: pool.commodity,
                      quantity,
                      side: 'sell',
                      minCurrencyOut: Math.floor(bid * quantity * 0.98) / 100,
                    },
                  },
          });
      }
      return out;
    },
  },
};

/** A firm's own place and the industry the town's opening gave it. */
function openingOf(c: AffordanceContext, enterpriseId: string) {
  const definition = c.manifest.townDefinition;
  return definition === undefined
    ? undefined
    : countyOpeningOfDefinition(definition)?.enterprises.find((e) => e.id === enterpriseId);
}

const short = (n: number) => String(Number(n.toPrecision(3)));

/**
 * What a firm of this industry makes, and from what, one line per recipe of the town's production
 * table (`w1.production`): "家具（每件要 板材 0.425、五金件 0.085、…）". Live run 2: residents paged
 * through the whole recipe table 126 times to find their own firm's.
 */
export function recipeLines(c: AffordanceContext, industryTag: string | undefined): string[] {
  if (industryTag === undefined) return [];
  const production = (
    c.manifest.townDefinition as
      | {
          readonly w1?: {
            readonly production?: {
              readonly recipes?: readonly {
                readonly industryTag?: string;
                readonly inputs: Readonly<Record<string, number>>;
                readonly outputs: Readonly<Record<string, number>>;
              }[];
            };
          };
        }
      | undefined
  )?.w1?.production;
  return (production?.recipes ?? [])
    .filter((recipe) => recipe.industryTag === industryTag)
    .map(
      (recipe) =>
        `${Object.entries(recipe.outputs)
          .map(([good, n]) => (n === 1 ? good : `${good} ${short(n)}`))
          .join('、')}（每份要 ${Object.entries(recipe.inputs)
          .map(([good, n]) => `${good} ${short(n)}`)
          .join('、')}）`,
    );
}

/** Where else a good is to be had now: other counters in town with stock, and the outside price. */
function whereToGet(c: AffordanceContext, commodity: string, sellerId: string): string {
  const w = c.state.world;
  const counters = Object.values(w.residentCommerce?.offers ?? {})
    .filter(
      (o) =>
        o.active &&
        o.counter === true &&
        o.commodity === commodity &&
        o.sellerId !== sellerId &&
        (o.shelf ?? 0) > 0 &&
        o.placeId !== undefined,
    )
    .slice(0, 2)
    .map(
      (o) =>
        `${w.locations[o.placeId!]?.name ?? o.placeId}（${o.placeId}）的柜台每份 ${yuanText(Math.round(o.unitPrice))}`,
    );
  const pool = Object.values(w.marketPools).find(
    (p) => p.commodity === commodity && getSpotPrice(p) > 0,
  );
  const ask =
    pool === undefined
      ? undefined
      : Math.round(
          w.outsideTrader === undefined
            ? getSpotPrice(pool)
            : outsideQuote(pool, w.outsideTrader.policy).ask,
        );
  return [
    ...(ask === undefined ? [] : [`外地每份约 ${yuanText(ask)}（外地 里以店的名义进货）`]),
    ...counters,
  ].join('；');
}

/** The firms this resident runs, oldest first. */
const ownedFirms = (c: AffordanceContext) =>
  Object.values(c.state.world.enterprises)
    .filter((e) => e.status === 'active' && e.ownerAgentId === c.actorId)
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));

/**
 * The organisation app's own lines for the firms a resident runs: cash, stock, counters, what sold
 * out and where to get more, and what the firm makes. Read by `statusLines` for 组织.
 */
export function firmLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  const lines: string[] = [];
  for (const e of ownedFirms(c)) {
    const opening = openingOf(c, e.enterpriseId);
    const shop = opening?.placeId;
    const mine = Object.values(w.residentCommerce?.offers ?? {}).filter(
      (o) =>
        o.counter === true &&
        o.sellerId === c.actorId &&
        o.sellerAccount?.kind === 'enterprise' &&
        o.sellerAccount.id === e.enterpriseId,
    );
    const stock = Object.entries(e.inventory ?? {})
      .filter(([, n]) => n >= 1)
      .map(([good, n]) => `${good} ${Math.floor(n)}`);
    const onShelf = mine
      .filter((o) => o.active && (o.shelf ?? 0) > 0)
      .map((o) => `${o.commodity} 每份 ${yuanText(Math.round(o.unitPrice))}，架上 ${o.shelf}`);
    const soldOut = [
      ...new Set(
        mine
          .filter((o) => (o.shelf ?? 0) < 1 && !((e.inventory?.[o.commodity] ?? 0) >= 1))
          .map((o) => o.commodity),
      ),
    ];
    lines.push(
      `${e.name}${shop === undefined ? '' : `（${w.locations[shop]?.name ?? shop}，${shop}）`}：店里现金 ${yuanText(Math.round(e.balance))}；库存 ${stock.length === 0 ? '没有' : stock.join('、')}；柜台 ${onShelf.length === 0 ? '没有在卖的' : onShelf.join('；')}。`,
    );
    for (const commodity of soldOut)
      lines.push(
        `${e.name}的 ${commodity} 卖完了，店里也没有库存。去哪进：${whereToGet(c, commodity, c.actorId) || '眼下镇上和外地都没有'}。`,
      );
    const makes = recipeLines(c, opening?.industryTag);
    if (makes.length > 0) lines.push(`${e.name}能做：${makes.join('；')}。`);
    if (shop !== undefined && placeOf(c) !== shop)
      lines.push(`上架和补货要人在店里（${shop}）；进货、招人、排班在这里就能办。`);
  }
  return lines;
}

/**
 * The organisation app: for each firm the resident runs, its stock onto its counter and the
 * counter restocked (at the shop), a job posting, a hire agreement with anyone, a shift for each
 * employee. Status lines (`firmLines`) say what is on sale, what sold out and where to get more.
 */
const organisation: AffordanceProvider = {
  id: 'organisation',
  apps: {
    组织: (c) => {
      const out: Affordance[] = [];
      const w = c.state.world;
      for (const e of ownedFirms(c)) {
        const slots = Math.max(e.employeeAgentIds.length + 1, e.jobPosting?.openSlots ?? 0);
        const shop = enterprisePlace(c, e.enterpriseId);
        const atShop = shop !== undefined && placeOf(c) === shop;
        const counters = Object.values(w.residentCommerce?.offers ?? {}).filter(
          (o) =>
            o.active &&
            o.counter === true &&
            o.sellerId === c.actorId &&
            o.sellerAccount?.kind === 'enterprise' &&
            o.sellerAccount.id === e.enterpriseId,
        );
        // The firm's own stock: a good not yet on its counter goes on it at a price; a good on
        // it is restocked from the firm's stock. Both only at the shop (the world's rule).
        if (atShop && w.residentCommerce !== undefined)
          for (const [commodity, held] of Object.entries(e.inventory ?? {}).sort(([x], [y]) =>
            x.localeCompare(y, 'zh'),
          )) {
            const units = Math.floor(held);
            if (units < 1) continue;
            const counter = counters.find((o) => o.commodity === commodity);
            if (counter !== undefined) {
              out.push({
                identity: ['restock', counter.id],
                snapshot: [units, counter.shelf ?? 0],
                label: `把${e.name}的 ${commodity} 补上柜台（店里有 ${units}，架上 ${counter.shelf ?? 0}；数量写补几份）`,
                needs: 'quantity',
                call: ({ quantity }) => ({
                  name: 'offers.restock',
                  arguments: { id: counter.id, quantity: Math.min(quantity, units) },
                }),
              });
              continue;
            }
            out.push({
              identity: ['shelve', e.enterpriseId, commodity],
              snapshot: [units],
              label: `把${e.name}的 ${commodity} 摆上柜台卖（库存 ${units}；写每份价格，元）`,
              needs: 'amount',
              call: ({ amountCents, newId }) => ({
                name: 'offers.publish',
                arguments: {
                  id: newId,
                  kind: 'goods',
                  commodity,
                  description: `${e.name}现货 ${commodity}`,
                  unitPrice: amountCents / 100,
                  maxQuantity: units,
                  placeId: shop,
                  asEnterpriseId: e.enterpriseId,
                  counter: true,
                  shelf: units,
                },
              }),
            });
          }
        out.push({
          identity: ['hire', e.enterpriseId],
          snapshot: [e.jobPosting?.wageOffer ?? 0, e.jobPosting?.openSlots ?? 0],
          label: `${e.name} 贴招工启事招一个${e.occupationName}（写工钱，元）`,
          needs: 'amount',
          call: ({ amountCents }) => ({
            name: 'world.post_job',
            arguments: {
              enterpriseId: e.enterpriseId,
              wageOffer: amountCents / 100,
              openSlots: slots,
            },
          }),
        });
        // agreements-v1 from the menu: a hire with one person, and a shift for each employee.
        if (c.state.agreements !== undefined) {
          out.push({
            identity: ['hire-agreement', e.enterpriseId],
            snapshot: [],
            label: `请一个人来${e.name}干活：to=对方 ID，amount=工钱（元），when=干到什么时候（如 第 2 天 18:00）；对方答应就成约，到期镇上自动从你账上付工钱`,
            needs: 'amount',
            asks: ['to', 'when'],
            call: ({ amountCents, to, when }) => ({
              name: 'agreements.propose',
              arguments: {
                to,
                text: `请你来${e.name}做${e.occupationName}，${when} 前干完，工钱 ${amountCents / 100} 元`,
                template: 'hire',
                values: {
                  task: `在${e.name}做${e.occupationName}`,
                  wage: `${amountCents / 100} 元`,
                  due: when,
                },
              },
            }),
          });
          for (const employee of [...e.employeeAgentIds].sort())
            if (shop !== undefined)
              out.push({
                identity: ['shift', e.enterpriseId, employee],
                snapshot: [],
                label: `给 ${nameOf(c, employee)}（${employee}）排班：when=每天几点到几点（如 08:00-16:00），在${e.name}做${e.occupationName}；对方答应后照班上工`,
                asks: ['when'],
                call: ({ when }) => {
                  const [leaveAt, workUntil] = clockSpan(when ?? '');
                  return {
                    name: 'agreements.propose',
                    arguments: {
                      to: employee,
                      text: `请你每天 ${leaveAt} 到 ${workUntil} 来${e.name}做${e.occupationName}`,
                      template: 'shift',
                      values: { occupation: e.occupationName, place: shop, leaveAt, workUntil },
                    },
                  };
                },
              });
        }
      }
      return out;
    },
  },
};

/** "08:00-16:00", "8点到16点", "8:00—16:00" → ["08:00", "16:00"]; a refusal otherwise. */
function clockSpan(text: string): readonly [string, string] {
  const times = [...text.matchAll(/(\d{1,2})(?:[:：点](\d{2})?)?/gu)].map(
    (m) => `${m[1]!.padStart(2, '0')}:${m[2] ?? '00'}`,
  );
  if (times.length < 2) throw new ToolRefusal('when-hours-unreadable', { example: '08:00-16:00' });
  return [times[0]!, times[1]!];
}

/**
 * The resident's own goods onto a counter where they may sell (a firm they run, or home), from
 * 市集; and a counter of their own restocked. Live run 2: goods a resident held could only be sold
 * to the outside; a shop's owner who bought wholesale in town had no way to sell it on.
 */
const ownGoods: AffordanceProvider = {
  id: 'own-goods',
  apps: {
    市集: (c) => {
      const w = c.state.world;
      const agent = w.agents[c.actorId];
      const here = placeOf(c);
      if (agent === undefined || here === undefined || w.residentCommerce === undefined) return [];
      const ownPlace =
        here === agent.residenceLocationId ||
        ownedFirms(c).some((e) => enterprisePlace(c, e.enterpriseId) === here);
      if (!ownPlace) return [];
      const mine = Object.values(w.residentCommerce.offers).filter(
        (o) =>
          o.active &&
          o.counter === true &&
          o.sellerId === c.actorId &&
          o.sellerAccount === undefined &&
          o.placeId === here,
      );
      const out: Affordance[] = [];
      for (const [commodity, held] of Object.entries(agent.inventory).sort(([x], [y]) =>
        x.localeCompare(y, 'zh'),
      )) {
        const units = Math.floor(held);
        if (units < 1) continue;
        const counter = mine.find((o) => o.commodity === commodity);
        out.push(
          counter !== undefined
            ? {
                identity: ['restock-own', counter.id],
                snapshot: [units, counter.shelf ?? 0],
                label: `把你自己的 ${commodity} 补上这里的柜台（你有 ${units}，架上 ${counter.shelf ?? 0}；数量写补几份）`,
                needs: 'quantity',
                call: ({ quantity }) => ({
                  name: 'offers.restock',
                  arguments: { id: counter.id, quantity: Math.min(quantity, units) },
                }),
              }
            : {
                identity: ['shelve-own', here, commodity],
                snapshot: [units],
                label: `在这里摆柜台卖你自己的 ${commodity}（你有 ${units}；写每份价格，元）`,
                needs: 'amount',
                call: ({ amountCents, newId }) => ({
                  name: 'offers.publish',
                  arguments: {
                    id: newId,
                    kind: 'goods',
                    commodity,
                    description: `${nameOf(c, c.actorId)}的 ${commodity}`,
                    unitPrice: amountCents / 100,
                    maxQuantity: units,
                    placeId: here,
                    counter: true,
                    shelf: units,
                  },
                }),
              },
        );
      }
      return out;
    },
  },
};

/**
 * agreements-v1 from the bank app: borrowing from or lending to one person, the money now and the
 * same sum back at a time both agree (a different sum: write the agreement with propose).
 */
const borrowing: AffordanceProvider = {
  id: 'borrowing',
  apps: {
    银行: (c) =>
      c.state.agreements === undefined
        ? []
        : [
            {
              identity: ['borrow-from'],
              snapshot: [],
              label:
                '向一个人借钱：to=对方 ID，amount=借多少（元），when=哪天还（如 7 天后）；对方答应就当场把钱给你，到期镇上自动从你账上还同样的数',
              needs: 'amount',
              asks: ['to', 'when'],
              call: ({ amountCents, to, when }) => ({
                name: 'agreements.propose',
                arguments: {
                  to,
                  text: `想向你借 ${amountCents / 100} 元，${when} 还`,
                  legs: [
                    { kind: 'pay', from: 'them', amount: `${amountCents / 100} 元` },
                    { kind: 'pay', from: 'me', amount: `${amountCents / 100} 元`, due: when },
                  ],
                },
              }),
            },
            {
              identity: ['lend-to'],
              snapshot: [],
              label:
                '借钱给一个人：to=对方 ID，amount=借出多少（元），when=哪天还；对方答应就从你账上付出，到期自动还你同样的数',
              needs: 'amount',
              asks: ['to', 'when'],
              call: ({ amountCents, to, when }) => ({
                name: 'agreements.propose',
                arguments: {
                  to,
                  text: `借给你 ${amountCents / 100} 元，${when} 还`,
                  template: 'loan',
                  values: {
                    amount: `${amountCents / 100} 元`,
                    repay: `${amountCents / 100} 元`,
                    due: when,
                  },
                },
              }),
            },
          ],
  },
};

/** The two answers to each offer waiting for this resident, `answerHandles` shows them. */
export function answerAffordances(c: AffordanceContext): readonly Affordance[] {
  const s = c.state.agreements;
  if (s === undefined) return [];
  return s.openAgreements.flatMap((id) => {
    const a = s.agreements[id]!;
    if (a.counterpartyId !== c.actorId || a.status !== 'open') return [];
    return (['accept', 'decline'] as const).map(
      (answer): Affordance => ({
        identity: ['answer', a.id, answer],
        snapshot: [],
        label: `${answer === 'accept' ? '答应' : '拒绝'} ${a.id}（${nameOf(c, a.proposerId)}：${a.text.length > 30 ? `${a.text.slice(0, 29)}…` : a.text}）`,
        call: () => ({ name: 'agreements.respond', arguments: { ref: a.id, answer } }),
      }),
    );
  });
}

/**
 * The answers to what waits for the resident: `do` runs them from any menu; the waiting lines
 * name their handles. Listed after every place action (the brief shows them with the offer).
 */
const answers: AffordanceProvider = { id: 'answers', here: answerAffordances };

export const GEN2_AFFORDANCE_PROVIDERS: readonly AffordanceProvider[] = [
  counters,
  body,
  workplace,
  banking,
  borrowing,
  market,
  ownGoods,
  jobs,
  government,
  outside,
  organisation,
  answers,
];
/**
 * The apps of a generation-2 town: remote places, one provider each. In-person acts (going,
 * working, studying, seeing a doctor, riding) are on place menus only, never in an app.
 */
export const GEN2_APPS = ['市集', '银行', '职场', '政务', '外地', '组织'] as const;

/** An employee's own firm in the jobs app: where they work and what the firm makes. */
export function workLines(c: AffordanceContext): string[] {
  const w = c.state.world;
  return Object.values(w.enterprises)
    .filter(
      (e) => e.status === 'active' && (e.employeeAgentIds as readonly string[]).includes(c.actorId),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'))
    .map((e) => {
      const opening = openingOf(c, e.enterpriseId);
      const makes = recipeLines(c, opening?.industryTag);
      const place = opening?.placeId;
      return `你受雇于${e.name}${place === undefined ? '' : `（${place}）`}做${e.occupationName}${makes.length === 0 ? '' : `；这家能做：${makes.join('；')}`}。`;
    });
}
