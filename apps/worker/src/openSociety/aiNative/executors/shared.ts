/**
 * Shared types, argument parsers, entity helpers, and dispatch wrappers for AI-Native executors.
 */
import { endTimeText } from '../../units/humanUnits';
import type { OpenToolRequest, OpenToolResult } from '@aivilization/agent-runtime';
import { type BuyFrom, isDelegatedManager, netOpenJobSlots } from '@aivilization/enterprise';
import type { RefusalReason } from '@aivilization/sim-core';
import {
  commoditySatietyRecovery,
  unplacedStartupFallbackPlace,
  type WorldCommandPolicies,
  goodsOnSaleHere,
} from '@aivilization/world';
import { hasActiveEbike } from '../../body/bodyRoute';
import { ownShopGoods, type OwnShopGoods } from '../../enterprise/ownShop';
import { digest } from '../../journal';
import { ageDaysOf, legalCapacityOf } from '../../lifeCourse/legalCapacity';
import type { CustomServicePolicyInput } from '../../marketReputation/commerceFreedomBridge';
import type { OpenSocietyManifest, OpenSocietyState } from '../../types';
import {
  aiErr,
  aiOk,
  type AiToolErr,
  type AiToolResult,
  centsToYuan,
  dayLengthOfState,
  enrichRefusal,
  formatTownTime,
  placeNameOf,
  type TownResult,
} from '../selfHeal';
import type { ToolArgs, TownToolName } from '../toolContract';

export type AiNativeDispatchFn = (request: OpenToolRequest) => OpenToolResult;

export type AiNativeCallFn = (name: string, args: Readonly<Record<string, unknown>>) => TownResult;

/** What `set_shop_policy` changes. An undefined field, and a good not named, is left as it is. */
export type ShopPolicyChange = {
  readonly skus?: readonly {
    readonly commodity: string;
    readonly retailPriceCents?: number | undefined;
    readonly targetShelf?: number | undefined;
    readonly targetStock?: number | undefined;
    readonly maxBuyPriceCents?: number | undefined;
  }[];
  readonly removeSkus?: readonly string[];
  readonly autoRestock?: boolean | undefined;
  readonly buyFrom?: BuyFrom | undefined;
  readonly cashReserveCents?: number | undefined;
  /** The whole list of delegated managers; empty removes them all. */
  readonly managerIds?: readonly string[] | undefined;
  readonly pieceBonusPerBatchCents?: number | undefined;
  readonly service?: CustomServicePolicyInput | undefined;
};

/**
 * What a tool needs of the running town beyond dispatching a capability. The runtime provides all
 * of them; the pre-commit check (`probeResidentTool`) provides none and stops before any is used.
 */
export type AiNativeHooks = {
  /** Move a firm to another place of business, on the terms of that place. */
  readonly onMoveEnterprise: (input: {
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly placeId: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** A free home in an ordinary house, and the town as it is once that is let; nothing is written. */
  readonly onOrdinaryHome: (input: {
    readonly actorId: string;
    readonly requestId: string;
    /** The house it is to be in; absent: the nearest. */
    readonly houseId?: string;
    /** Why what is offered for it will not do. */
    readonly refuse: (home: { readonly monthlyCents: number }) => RefusalReason | undefined;
  }) =>
    | { readonly placeId: string; readonly state: OpenSocietyState }
    | { readonly refused: RefusalReason }
    | undefined;
  /** A firm is out of the shop it rents of the town, and its lease is over. */
  readonly onGiveBackTownShop: (input: {
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly placeId: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** Change a firm's operating policy; what the change leaves out stays as it is. */
  readonly onSetEnterprisePolicy: (input: {
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly change: ShopPolicyChange;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch A3: cooperative spouse mutual-aid transfer (`payments.transfer`, purpose `family`). */
  readonly onHouseholdMutualAid: (input: {
    readonly actorId: string;
    readonly shortfallCents: number;
    readonly purposeNote: string;
    readonly requestId: string;
  }) =>
    | { readonly ok: true; readonly spouseId: string; readonly amountCents: number }
    | { readonly ok: false; readonly reason: RefusalReason };
  /** Batch A3: atomic town-bank mortgage origination (`LoanIssued` + `PropertyLienRegistered`). */
  readonly onMortgageBorrow: (input: {
    readonly actorId: string;
    readonly collateralRef: string;
    readonly principalCents: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch A3: unified active+defaulted town-bank loan repayment with auto lien release. */
  readonly onMortgageRepay: (input: {
    readonly actorId: string;
    readonly loanId?: string;
    readonly amountCents: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Firm bankruptcy: open a case (restructure plan or direct liquidation) or vote on a plan. */
  readonly onFirmBankruptcy: (input: {
    readonly action: 'open' | 'vote';
    readonly firmId: string;
    readonly actorId: string;
    readonly extendDays?: number;
    readonly reducePercent?: number;
    readonly choice?: 'yes' | 'no';
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B3: immediate money-conserving forced enforcement after a court ruling commits. */
  readonly onAfterCaseRule: (input: {
    readonly actorId: string;
    readonly caseId: string;
    readonly requestId: string;
  }) =>
    | {
        readonly totalRecoveredCents: number;
        readonly remainingJudgmentDebtCents: number;
        readonly wageClaimedCents: number;
        readonly enterpriseCashSeizedCents: number;
        readonly inventoryValueSeizedCents: number;
        readonly dishonestRegistered: boolean;
      }
    | undefined;
  /** Batch B4: book a seat at a custom in-person venue with physical bounded recovery. */
  readonly onBookCustomVenue: (input: {
    readonly actorId: string;
    readonly venueId: string;
    readonly stayMinutes?: number;
    readonly mode: 'consume' | 'play' | 'study';
    readonly requestId: string;
  }) => AiToolResult;
  /** Pays for a session ahead. */
  readonly onBuyVenueTicket: (input: VenueCall) => AiToolResult;
  /** Takes a service of one's own down. */
  readonly onCloseCustomVenue: (input: VenueCall) => AiToolResult;
  /** Batch B4: publish a freely composed bundle with optional prepaid card offer. */
  readonly onPublishBundle: (input: {
    readonly actorId: string;
    readonly enterpriseId?: string;
    readonly bundleId?: string;
    readonly items: readonly { readonly commodity: string; readonly quantity: number }[];
    readonly serviceText: string;
    readonly priceCents: number;
    readonly card?: {
      readonly totalUses: number;
      readonly priceCents: number;
      readonly validityDays: number;
    };
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: buy a freely composed goods+service bundle. */
  readonly onBuyBundle: (input: {
    readonly actorId: string;
    readonly bundleId: string;
    readonly quantity: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: purchase a prepaid use-card from a bundle card offer. */
  readonly onBuyPrepaidCard: (input: {
    readonly actorId: string;
    readonly bundleId: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: redeem uses from a held prepaid card. */
  readonly onRedeemPrepaidCard: (input: {
    readonly actorId: string;
    readonly cardId: string;
    readonly uses: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B4: seller refunds remaining uses of a prepaid card (floor-cents conserved). */
  readonly onRefundPrepaidCard: (input: {
    readonly actorId: string;
    readonly cardId: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** Buys the house the court sells over a case, at what it is asked for now. */
  readonly onBuyAtCourtSale: (input: {
    readonly actorId: string;
    readonly caseId: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B1: tax-funded public infrastructure expansion (`civic_governance`, public_spend `infra:<id>`). */
  readonly onPublicInfraUpgrade: (input: {
    readonly actorId: string;
    readonly target: string;
    readonly maxBudgetCents: number;
    readonly projectLoanId?: string;
    readonly note?: string;
    readonly requestId: string;
  }) => AiToolResult;
  /** Batch B2: record a delegated manager operating action in the enterprise audit log. */
  readonly onRecordDelegatedAction: (input: {
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly action: string;
    readonly detail: string;
    readonly requestId: string;
  }) => void;
  /** Mark delivered direct message IDs as read once `query_table` has shown them. */
  readonly onMarkMessagesRead: (input: {
    readonly actorId: string;
    readonly messageIds: readonly string[];
    readonly requestId: string;
  }) => void;
  /** Pays what a firm owes somebody for work out of its owner's own pocket, by its books. */
  readonly onPayWagesOwed: (input: {
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly workerId: string;
    readonly cents: number;
    readonly requestId: string;
  }) => AiToolResult;
  /** Another price for a service or a bundle, or none: taken down. Undefined: no such one of theirs. */
  readonly onChangeOffering: (input: {
    readonly actorId: string;
    readonly id: string;
    readonly unitPrice?: number;
    readonly requestId: string;
  }) => AiToolResult | undefined;
  /** Goods into somebody's hands or out of them, whoever's they are and stay. */
  readonly onMoveGoods: (input: {
    readonly actorId: string;
    readonly requestId: string;
    readonly goods: {
      readonly from: string;
      readonly to: string;
      readonly staysWith?: string;
      readonly commodity: string;
      readonly quantity: number;
    };
    readonly said: string;
  }) => AiToolResult;
  /** Contribute personal inventory from a 100% sole owner into their own active enterprise. */
  readonly onContributeEnterpriseInventory: (input: {
    readonly actorId: string;
    readonly enterpriseId: string;
    readonly commodity: string;
    readonly quantity: number;
    readonly note?: string;
    readonly requestId: string;
  }) => AiToolResult;
};

/** What every executor is given besides its own arguments. */
type VenueCall = {
  readonly actorId: string;
  readonly venueId: string;
  readonly requestId: string;
};
export type ToolContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly requestId: string;
  readonly hooks: AiNativeHooks;
};
/** One call of one tool, its arguments already read against the schema (`toolArguments.ts`). */
/** A tool at work. */
export type ActingContext = ToolContext & {
  /** The town after the calls made so far (`state` is the town before them). */
  readonly current: () => OpenSocietyState;
};
export type ToolInput<N extends TownToolName> = ActingContext & { readonly args: ToolArgs<N> };

const MAX_WORLD_DURATION_SECONDS = 28_800;

/** Clamp simulated duration in seconds to `[min, max]`. */
export function clampDurationSeconds(
  seconds: number,
  min = 60,
  max = MAX_WORLD_DURATION_SECONDS,
): number {
  if (!Number.isFinite(seconds)) return min;
  return Math.min(max, Math.max(min, Math.round(seconds)));
}

export const hoursToSeconds = (hours: number): number => clampDurationSeconds(hours * 3600);

/** Default sleep duration: sleep until next 07:00 if night/early morning, else 7 hours. */
export function defaultSleepSeconds(state: OpenSocietyState, dayMs: number): number {
  const safeDayMs = dayMs > 0 ? dayMs : 86_400_000;
  const now = state.world.clock.now;
  const fractionOfDay = (((now % safeDayMs) + safeDayMs) % safeDayMs) / safeDayMs;
  const hourOfDay = fractionOfDay * 24;
  let hours: number;
  if (hourOfDay < 6.5) {
    hours = 7 - hourOfDay;
  } else if (hourOfDay >= 22) {
    hours = 24 - hourOfDay + 7;
  } else {
    hours = 7;
  }
  return Math.round(hours * 3600);
}

/** Zero-pad `H:MM` or `HH:MM` into canonical `HH:MM` required by `routines.set`. */
export function normalizeClockText(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/u.exec(trimmed);
  if (match === null) return undefined;
  return `${match[1]!.padStart(2, '0')}:${match[2]!}`;
}

export const GENERIC_FOOD_WORDS = new Set([
  '饭',
  '食物',
  '吃的',
  '餐食',
  '简单餐食',
  '便餐',
  '早餐',
  '早饭',
  '午餐',
  '午饭',
  '晚餐',
  '晚饭',
  '夜宵',
]);

/** Valid recipes available for an enterprise's industryTag from world policies. */
export function availableRecipesForFirm(
  policies: WorldCommandPolicies,
  industryTag: string | undefined,
) {
  if (industryTag === undefined || industryTag === '') return [];
  return (policies.firmRecipes ?? [])
    .filter((r) => r.industryTag === industryTag)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

/** How somebody starts a shift at a firm from where they stand. */
export function shiftAt(
  { state, actorId }: ToolContext,
  firm: OpenSocietyState['world']['enterprises'][string],
  more = '',
): string {
  const { world } = state;
  const placeId = firm.placeId ?? unplacedStartupFallbackPlace(world, firm.enterpriseId);
  const there = placeId === undefined || world.agents[actorId]?.locationId === placeId;
  return `${there ? '' : `先 go_to(destination="${placeId}")，到了再 `}work_shift(action="start", firm_id="${firm.enterpriseId}"${more})`;
}

/** Resolve a board/space ID, mapping legacy `'plaza'` or omitted target to a real town space. */
export function resolveBoardSpace(
  state: OpenSocietyState,
  boardId: string | undefined,
):
  | { readonly ok: true; readonly spaceId: string }
  | { readonly ok: false; readonly err: AiToolErr } {
  const spaces = state.information.spaces;
  if (boardId !== undefined && spaces[boardId] !== undefined) return { ok: true, spaceId: boardId };
  if (boardId === undefined) {
    if (spaces['app-community'] !== undefined) return { ok: true, spaceId: 'app-community' };
    const firstPublic = Object.values(spaces)
      .filter((s) => s.visibility === 'public')
      .sort((a, b) => a.id.localeCompare(b.id, 'en'))[0];
    if (firstPublic !== undefined) return { ok: true, spaceId: firstPublic.id };
  }
  const candidates = Object.values(spaces)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
    .map((s) => ({ id: s.id, name: s.title, kind: 'board' }));
  return {
    ok: false,
    err: aiErr(
      'board-not-found',
      `找不到版块「${boardId ?? ''}」。`,
      '从下方 candidates 选一个 ID 作为 board_id 重试。',
      { candidates },
    ),
  };
}

/** Open enterprise job candidates (net open slots > 0, matching `decideJoinEnterprise`). */
export function openEnterpriseJobCandidates(state: OpenSocietyState, actorId?: string) {
  const capacity = actorId === undefined ? 'full' : legalCapacityOf(state, actorId);
  const ageDays = actorId === undefined ? undefined : ageDaysOf(state, actorId);
  const childWork = state.childhood?.work;
  const isLightWorkMinor =
    childWork !== undefined && ageDays !== undefined && ageDays < childWork.lightWorkUntilAgeDays;
  return Object.values(state.world.enterprises)
    .map((e) => ({ enterprise: e, open: netOpenJobSlots(e) }))
    .filter(({ open }) => open > 0)
    .filter(({ enterprise }) => {
      if (actorId === undefined) return true;
      if (capacity === 'none' || capacity === 'everyday') return false;
      if (
        capacity === 'everyday-and-work' &&
        isLightWorkMinor &&
        childWork.heavyOccupations.includes(enterprise.occupationName)
      )
        return false;
      return true;
    })
    .sort((a, b) => a.enterprise.enterpriseId.localeCompare(b.enterprise.enterpriseId, 'en'))
    .slice(0, 6)
    .map(({ enterprise: e, open }) => ({
      id: e.enterpriseId,
      name: e.name,
      kind: 'enterprise',
      detail: `空缺 ${open} · 日薪 ${centsToYuan(e.jobPosting?.wageOffer ?? 0)} 元`,
    }));
}

/** Everything to eat on sale over a counter in town now. */
export function foodOffersInTown(input: ToolContext) {
  return Object.values(input.state.world.residentCommerce?.offers ?? {}).filter((o) => {
    if (
      !o.active ||
      o.placeId === undefined ||
      o.sellerId === input.actorId ||
      liveOfferAvailable(input.state, o) <= 0
    )
      return false;
    const sat = commoditySatietyRecovery(
      input.state.world,
      input.policies.satietyRecoveryByCommodity,
      o.commodity,
      input.policies.useSpace,
    );
    return sat !== undefined && sat > 0;
  });
}

/** In-stock food offers at the actor's current location (what `eat_or_use` offers when the resident carries none). */
export function foodOffersHere(input: ToolContext) {
  const meLoc = input.state.world.agents[input.actorId]?.locationId;
  if (meLoc === undefined) return [];
  return foodOffersInTown(input)
    .filter((o) => o.placeId === meLoc)
    .map((offer) => ({ offer, avail: liveOfferAvailable(input.state, offer) }))
    .sort(
      (a, b) => a.offer.unitPrice - b.offer.unitPrice || a.offer.id.localeCompare(b.offer.id, 'en'),
    )
    .slice(0, 5)
    .map(({ offer: o, avail }) => ({
      id: o.id,
      name: o.commodity,
      priceCents: o.unitPrice,
      kind: o.counter === true ? 'counter' : 'secondhand',
      detail: `${centsToYuan(o.unitPrice)} 元/份 · 剩 ${avail} 份`,
    }));
}

/** Find the first edible item in the resident's own inventory with positive quantity. */
export function firstEdibleInInventory(input: ToolContext): string | undefined {
  const inventory = input.state.world.agents[input.actorId]?.inventory ?? {};
  const entries = Object.entries(inventory)
    .filter(([, qty]) => qty > 0)
    .sort(([a], [b]) => a.localeCompare(b, 'en'));
  for (const [commodity] of entries) {
    const recovery = commoditySatietyRecovery(
      input.state.world,
      input.policies.satietyRecoveryByCommodity,
      commodity,
      input.policies.useSpace,
    );
    if (recovery !== undefined && recovery > 0) return commodity;
  }
  return undefined;
}

/** Derive the actor's real current enterprise (employed or owned). */
export function ownEnterprisesOf(
  state: OpenSocietyState,
  actorId: string,
): readonly {
  readonly enterpriseId: string;
  readonly name: string;
  readonly occupationName: string;
  readonly placeId?: string;
  readonly industryTag?: string;
  readonly productionRecipeId?: string;
  readonly ownerAgentId?: string;
  readonly employeeAgentIds: readonly string[];
  readonly status: string;
}[] {
  return Object.values(state.world.enterprises)
    .filter(
      (e) =>
        e.status === 'active' &&
        (e.ownerAgentId === actorId || e.employeeAgentIds.some((id) => id === actorId)),
    )
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
}

/** Check if an enterprise is managed by a resident (private) vs public post. */
export function isPrivateEnterprise(state: OpenSocietyState, enterpriseId: string): boolean {
  const ent = state.world.enterprises[enterpriseId];
  if (ent === undefined) return false;
  return ent.ownerAgentId !== undefined && ent.ownerAgentId !== '' && ent.ownerAgentId !== 'public';
}

/** How they said they would go, as the body's rule; the most they pay in yuan. */
export const travelRule = (
  how: string,
  maxFareYuan: number | undefined,
): Readonly<Record<string, unknown>> => ({
  mode: how,
  ...(maxFareYuan === undefined ? {} : { maxFare: maxFareYuan }),
});

export const dayLengthOf = (input: ToolContext): number =>
  input.policies.calendar?.dayLengthMs ?? dayLengthOfState(input.state);

/** Convert a free-form string into a safe bounded path slug for `files.create`. */
export function filePathSlug(prefix: string, actorId: string, requestId: string): string {
  return `${prefix}/${digest([actorId, requestId]).slice(0, 12)}.md`;
}

/** A stable enterprise ID for a new firm, from its name when that is ASCII. */
export function enterpriseSlug(name: string, actorId: string, requestId: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 32);
  if (ascii.length >= 2) return ascii;
  return `firm-${digest([actorId, requestId, name]).slice(0, 10)}`;
}

/** Deterministic, `validInformationId`-safe child request ID (<= 96 chars). */
export function childRequestId(parentRequestId: string, index: number): string {
  const suffix = `:a${index}`;
  if (parentRequestId.length + suffix.length <= 96) return `${parentRequestId}${suffix}`;
  return `${parentRequestId.slice(0, 96 - suffix.length)}${suffix}`;
}

export function makeDispatcher(
  parentRequestId: string,
  dispatch: AiNativeDispatchFn,
  dayMs: number,
): AiNativeCallFn {
  let seq = 0;
  return (name, args) => {
    seq += 1;
    const requestId = childRequestId(parentRequestId, seq);
    return { ...dispatch({ requestId, name, arguments: args }), dayMs };
  };
}

export function featureCall(
  call: AiNativeCallFn,
  operation: string,
  payload: Readonly<Record<string, unknown>>,
): TownResult {
  return call('feature.invoke', { operation, payload: JSON.stringify(payload) });
}

/** Return a friendly error explaining an in-progress journey when an at-location action runs mid-transit. */
export function transitRefusalIfMoving(
  state: OpenSocietyState,
  actorId: string,
  dayMs: number,
  actionLabel: string,
): AiToolResult | undefined {
  const now = state.world.clock.now;
  const journey = state.world.transitByAgent?.[actorId];
  if (journey !== undefined && journey.arrivesAt > now) {
    const destName = placeNameOf(state, journey.toLocationId);
    const etaText = endTimeText(journey.arrivesAt, dayMs);
    const minsLeft = Math.max(1, Math.ceil((journey.arrivesAt - now) / 60_000));
    return aiErr(
      `in-transit-to:${journey.toLocationId}`,
      `你正在前往 ${destName}（${journey.toLocationId}）的路上，约需 ${minsLeft} 分钟（预计 ${etaText} 到达），尚未到店，暂时无法执行「${actionLabel}」。`,
      `请先调用 wait_until(summary="去 ${destName} 的路上", until_time="${etaText}") 等待抵达（到达时会自动唤醒），然后再试。`,
      {
        current: {
          toLocationId: journey.toLocationId,
          toLocationName: destName,
          arrivesAt: journey.arrivesAt,
          arrivesAtText: etaText,
          minutesRemaining: minsLeft,
        },
      },
    );
  }
  // Immediately after `go_to` calls `body.plan`, the body intent is active in `leaving` /
  // `walking` / `waiting-transit` / `riding` BEFORE `transitByAgent` is created on the next tick.
  const intent = state.residents[actorId]?.body?.intent;
  if (
    intent !== undefined &&
    intent.status === 'active' &&
    (intent.stage === 'leaving' ||
      intent.stage === 'walking' ||
      intent.stage === 'waiting-transit' ||
      intent.stage === 'riding')
  ) {
    const currentLeg = intent.legs[intent.leg];
    if (currentLeg !== undefined && currentLeg.kind === 'go') {
      const destId = currentLeg.to;
      if (state.world.agents[actorId]?.locationId !== destId) {
        const destName = placeNameOf(state, destId);
        return aiErr(
          `in-transit-to:${destId}`,
          `你正要去 ${destName}（${destId}），一收尾就动身，还没到，办不了「${actionLabel}」。`,
          '用 wait_until 收尾，到了会叫醒你。',
          {
            current: {
              toLocationId: destId,
              toLocationName: destName,
              stage: intent.stage,
            },
          },
        );
      }
    }
  }
  return undefined;
}

/** Compute live sellable quantity of a commerce offer (counter shelf vs seller's actual stock). */
export function liveOfferAvailable(
  state: OpenSocietyState,
  offer: NonNullable<OpenSocietyState['world']['residentCommerce']>['offers'][string],
): number {
  if (!offer.active) return 0;
  if (offer.counter === true) return goodsOnSaleHere(state.world, offer);
  const sellerStock =
    offer.sellerAccount?.kind === 'enterprise'
      ? (state.world.enterprises[offer.sellerAccount.id]?.inventory[offer.commodity] ?? 0)
      : (state.world.agents[offer.sellerId]?.inventory[offer.commodity] ?? 0);
  return Math.max(0, Math.min(offer.maxQuantity, Math.floor(sellerStock)));
}

/** Every shop of the resident's own that has this good, most of it first. */
export const ownShopsWith = (input: ToolContext, commodity: string): readonly OwnShopGoods[] =>
  ownShopGoods(input.state, input.actorId, commodity);
export type { OwnShopGoods };

/** Check whether an actor is the sole 100% owner of an enterprise (no other positive shareholder). */
export function isSoleEnterpriseOwner(
  ent: OpenSocietyState['world']['enterprises'][string],
  actorId: string,
): boolean {
  if (ent.ownerAgentId !== actorId) return false;
  if (ent.ownership === 'state-owned') return false;
  const shares = ent.ownershipShares;
  if (shares === undefined) return true;
  return Object.entries(shares).every(([id, pct]) => id === actorId || !(pct > 0));
}

/**
 * Check whether an actor may contribute personal inventory directly into an enterprise's warehouse:
 * - 100% sole private owners;
 * - the enterprise's current owner/manager, a delegated manager, or any active employee; OR
 * - a co-located supplier standing at the enterprise's location handing over verified personal stock.
 * Strictly bilateral: zero money leaves the firm.
 */
export function canContributeEnterpriseInventory(
  world: OpenSocietyState['world'],
  ent: OpenSocietyState['world']['enterprises'][string],
  actorId: string,
): boolean {
  if (isSoleEnterpriseOwner(ent, actorId)) return true;
  if (
    ent.ownerAgentId === actorId ||
    isDelegatedManager(ent, actorId) ||
    (ent.employeeAgentIds as readonly string[]).includes(actorId)
  ) {
    return true;
  }
  const actor = world.agents[actorId];
  return (
    actor !== undefined &&
    ent.placeId !== undefined &&
    ent.placeId !== null &&
    actor.locationId === ent.placeId
  );
}

/**
 * When `asEnterpriseId` is omitted and personal inventory is insufficient, return the unique
 * active enterprise the actor may trade for that holds `>= quantity` of `item` in warehouse stock.
 */
export function inferSoleStockedEnterpriseId(
  state: OpenSocietyState,
  actorId: string,
  item: string,
  quantity: number,
  mayTrade: (ent: OpenSocietyState['world']['enterprises'][string], actorId: string) => boolean,
): string | undefined {
  const personalStock = state.world.agents[actorId]?.inventory[item] ?? 0;
  if (personalStock >= quantity) return undefined;
  const stockedFirms = Object.values(state.world.enterprises)
    .filter((e) => e.status === 'active' && mayTrade(e, actorId) && (e.inventory[item] ?? 0) > 0)
    .sort((a, b) => a.enterpriseId.localeCompare(b.enterpriseId, 'en'));
  if (stockedFirms.length === 1 && (stockedFirms[0]!.inventory[item] ?? 0) >= quantity) {
    return stockedFirms[0]!.enterpriseId;
  }
  return undefined;
}

/**
 * Something written that, as things stand, has nothing to apply to (what never goes together is in
 * `ARGUMENT_TIES`): nothing is done, and it is said which it is and why.
 */
export function notUsedHere<A extends object>(
  args: A,
  keys: readonly (keyof A & string)[],
  why: string,
): AiToolErr | undefined {
  const unused = keys.filter((key) => args[key] !== undefined && args[key] !== false);
  return unused.length === 0
    ? undefined
    : aiErr(
        'argument-not-used-here',
        `${why}，用不到 ${unused.join('、')}；为免误解，没有执行。`,
        `去掉 ${unused.join('、')} 后重试。`,
      );
}

/** Done, and words that went with it reached nobody: said, so that whoever wrote them can say them. */
export function withUnheard(done: AiToolResult, words: string | undefined): AiToolResult {
  return done.ok && words !== undefined
    ? { ...done, effects: [...(done.effects ?? []), `你写的「${words}」没有传给对方，要说用 talk`] }
    : done;
}

/** The town's answer to a call, with one line saying what was done or a better next step. */
export function wrapResult(
  result: TownResult,
  effectLine?: string,
  nextHint?: string,
): AiToolResult {
  return result.ok
    ? aiOk(result.data ?? null, effectLine === undefined ? [] : [effectLine])
    : enrichRefusal(result, nextHint === undefined ? {} : { nextHint });
}
