import { homeBedsOf } from './housing/homeBeds';
import { residencePermitPort } from './housing/residencePermit';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import { ownStudyContext } from './studyContext';
import { ownLaborContext } from './laborContext';
import { experiencePeople } from './readingExperiences';
import { ownRestContext } from './restContext';
import { createCommandEnvelope, type CoreCommandType } from '@aivilization/sim-core';
import type { ResidentMoodSocialInputs } from '@aivilization/society';
import {
  commoditySatietyRecovery,
  dispatchWorldCommand,
  isAgentOnOutwork,
  outworkPhaseEtaAt,
  readOutworkByAgent,
  resolveAgentRegion,
  type WorldCommandPolicies,
  type WorldEvent,
  isPassiveResidentTimeEvent,
} from '@aivilization/world';
import { CANONICAL_EDUCATION_RATE_PER_SECOND } from '../educationOpportunityCost';
import { OPEN_WORLD_TOOLS } from './catalog';
import { makingEndText } from './industry/ownRecipes';
import type { OpenSocietyManifest, OpenSocietyState, ResidentExperience } from './types';
import { applyOpenSocietyEffects } from './state';
import { digest } from './journal';
import { ToolRefusal } from './arguments';
import { tradeReceiptFromWorldEvents } from './aiNative/tradeReceipt';
import { medicalReviewFact } from './facts/factIndex';
import { appendEnvironmentalByproducts } from './fiscal/environmentalByproducts';
import { activeExportOverridesForState } from './outsideNode';
import {
  currentPortDepthUsage,
  outsidePortSeedOf,
  outsidePortTermsOf,
} from './outsidePortCommands';

export function dispatchOpenWorldCommand(input: {
  enterpriseAuthorization?: ControlAuthorizationPort;
  state: OpenSocietyState;
  manifest: OpenSocietyManifest;
  policies: WorldCommandPolicies;
  actorId: string;
  requestId: string;
  commandType: CoreCommandType;
  payload: unknown;
  /** resident-mood-v3: the residents' social situation, for a time advance. */
  moodSocialByAgent?: Readonly<Record<string, ResidentMoodSocialInputs>>;
  /** A time advance leaves these bodies alone (dependents in a generation-2 town). */
  bodyDecayExemptAgentIds?: ReadonlySet<string>;
}) {
  const residencePermit =
    input.commandType === 'AgentChooseResidence'
      ? residencePermitPort(input.state, input.policies)
      : undefined;
  const commandId = `open-${digest([input.actorId, input.requestId]).slice(0, 32)}`;
  const portTerms = outsidePortTermsOf(input.manifest);
  const exportOverrides =
    portTerms !== undefined && input.commandType === 'AgentExportCommodity'
      ? activeExportOverridesForState(input.state, input.manifest)
      : undefined;
  const outsidePort =
    portTerms === undefined
      ? undefined
      : {
          terms: portTerms,
          seed: outsidePortSeedOf(input.manifest),
          usage: currentPortDepthUsage(input.state),
          ...(exportOverrides === undefined ? {} : { exportOverrides }),
        };
  const events = dispatchWorldCommand({
    ...(residencePermit === undefined
      ? {}
      : { residencePermit, bedFor: homeBedsOf(input.state, input.manifest.townDefinition).bedFor }),
    ...(outsidePort === undefined ? {} : { outsidePort }),
    ...(input.enterpriseAuthorization
      ? { enterpriseAuthorization: input.enterpriseAuthorization }
      : {}),
    ...(input.moodSocialByAgent === undefined
      ? {}
      : { moodSocialByAgent: input.moodSocialByAgent }),
    ...(input.bodyDecayExemptAgentIds === undefined
      ? {}
      : { bodyDecayExemptAgentIds: input.bodyDecayExemptAgentIds }),
    projection: input.state.world,
    policies: input.policies,
    nextSequence: input.state.worldSequence + 1,
    command: createCommandEnvelope({
      id: commandId,
      simulationId: input.manifest.simulationId,
      actorId: input.actorId,
      type: input.commandType,
      source: input.commandType === 'AdvanceSimulationTime' ? 'system' : 'agent-runtime',
      payload: input.payload,
      issuedAt: input.state.world.clock.now,
    }),
  });
  if (input.manifest.townDefinition?.gen2 === undefined) return events;
  return appendEnvironmentalByproducts({
    world: input.state.world,
    events,
    simulationId: input.manifest.simulationId,
    commandId,
    nextSequence: input.state.worldSequence + 1 + events.length,
  });
}
export function executeOpenWorldTool(input: {
  enterpriseAuthorization?: ControlAuthorizationPort;
  state: OpenSocietyState;
  manifest: OpenSocietyManifest;
  policies: WorldCommandPolicies;
  actorId: string;
  requestId: string;
  name: string;
  args: Readonly<Record<string, unknown>>;
}) {
  const definition = OPEN_WORLD_TOOLS.find((tool) => tool.name === input.name);
  if (definition === undefined) throw new ToolRefusal('unknown-world-capability');
  const payload = {
    ...input.args,
    ...(definition.commandType === 'AgentTrade' && input.policies.regionalMarkets?.enabled
      ? {
          regionId: resolveAgentRegion({
            projection: input.state.world,
            agentLocationId: input.state.world.agents[input.actorId]?.locationId ?? null,
          }),
        }
      : {}),
    ...(definition.commandType === 'AgentStudy'
      ? { educationRatePerSecond: CANONICAL_EDUCATION_RATE_PER_SECOND }
      : {}),
  };
  let events = dispatchOpenWorldCommand({
    ...input,
    commandType: definition.commandType,
    payload,
  });
  const rejected = events.find((event) => event.type === 'ActionRejected');
  let next = applyOpenSocietyEffects(input.state, { worldEvents: events });
  // childhood-v1: handing edible food to a ward without a simulated mind immediately feeds them
  // (up to full satiety; any surplus stays in the ward's inventory). If the hand-over failed while
  // the giver was elsewhere, report the ward's actual location so they know where to go.
  let fedWard:
    | {
        readonly wardId: string;
        readonly commodity: string;
        readonly eaten: number;
        readonly satiety: number;
      }
    | undefined;
  let wardLocationHint:
    | { readonly wardId: string; readonly wardLocationId: string | null; readonly hint: string }
    | undefined;
  if (
    definition.commandType === 'AgentGiveResource' &&
    input.state.childhood !== undefined &&
    typeof input.args.targetAgentId === 'string' &&
    input.state.lifeCourse?.residents[input.args.targetAgentId]?.brain === 'none'
  ) {
    const wardId = input.args.targetAgentId;
    if (rejected === undefined) {
      const transferred = events.find((event) => event.type === 'ResourceTransferred');
      if (transferred?.type === 'ResourceTransferred') {
        const food = transferred.payload.commodityName;
        const recovery = commoditySatietyRecovery(
          next.world,
          input.policies.satietyRecoveryByCommodity,
          food,
          input.policies.useSpace,
        );
        const ward = next.world.agents[wardId];
        if (recovery !== undefined && recovery > 0 && ward !== undefined) {
          const deficit = Math.max(0, 100 - ward.physiology.satiety);
          const want =
            deficit > 0
              ? Math.min(transferred.payload.quantity, Math.max(1, Math.ceil(deficit / recovery)))
              : Math.min(transferred.payload.quantity, 1);
          const eatQty = Math.min(want, ward.inventory[food] ?? 0);
          if (eatQty > 0) {
            const eatEvents = dispatchOpenWorldCommand({
              manifest: input.manifest,
              policies: input.policies,
              state: next,
              actorId: wardId,
              requestId: `${input.requestId}:feed-ward`,
              commandType: 'AgentEat',
              payload: { commodityName: food, quantity: eatQty },
            });
            if (!eatEvents.some((event) => event.type === 'ActionRejected')) {
              events = [...events, ...eatEvents];
              next = applyOpenSocietyEffects(next, { worldEvents: eatEvents });
              fedWard = {
                wardId,
                commodity: food,
                eaten: eatQty,
                satiety: Math.round(next.world.agents[wardId]!.physiology.satiety),
              };
            }
          }
        }
      }
    } else {
      const wardLoc = input.state.world.agents[wardId]?.locationId ?? null;
      const locName =
        wardLoc === null ? '未知地点' : (input.state.world.locations[wardLoc]?.name ?? wardLoc);
      const where =
        wardLoc === null ? '未知地点' : locName === wardLoc ? wardLoc : `${locName}（${wardLoc}）`;
      wardLocationHint = {
        wardId,
        wardLocationId: wardLoc,
        hint: `孩子（${wardId}）现在在 ${where}：需先走到孩子身边、空闲时把食物给孩子才能喂上。`,
      };
    }
  }
  // attested-reviews-v1: a completed consultation points its own patient at the fact they may
  // review. A rejected visit has no charge, so this is absent; a town without the policy never
  // gets the key at all.
  const reviewFact =
    input.state.attestedReviews === undefined || definition.commandType !== 'AgentSeeDoctor'
      ? undefined
      : medicalReviewFact(events, input.actorId);
  const tradeReceipt =
    rejected === undefined
      ? tradeReceiptFromWorldEvents({
          events,
          state: next,
          manifest: input.manifest,
          actorId: input.actorId,
          ...(input.manifest.townDefinition?.currencyUnit === undefined
            ? {}
            : { currency: input.manifest.townDefinition.currencyUnit }),
        })
      : undefined;
  const outworkRecord = readOutworkByAgent(next.world)?.[input.actorId];
  const rawActivity = next.world.activityTimeByAgent[input.actorId] ?? null;
  // When away on outwork, do not echo a stale expired in-town activity (e.g. the walk to the gate).
  const activity =
    outworkRecord !== undefined &&
    isAgentOnOutwork(next.world, input.actorId) &&
    rawActivity !== null &&
    rawActivity.availableAt <= next.world.clock.now
      ? null
      : rawActivity;
  return {
    effects: {
      worldEvents: events,
      experiences: worldExperiences(input.state, events, input.actorId),
    },
    error: rejected?.payload.refusal ?? rejected?.payload.reason,
    data: {
      ...(tradeReceipt === undefined ? {} : { receipt: tradeReceipt }),
      status:
        rejected !== undefined
          ? 'rejected'
          : (next.world.activityTimeByAgent[input.actorId]?.availableAt ?? 0) > next.world.clock.now
            ? 'in-progress'
            : 'completed',
      events: events
        .filter((event) => event.type !== 'ShortTermMemoryRecorded')
        .map((event) => ({ id: event.id, type: event.type })),
      activity,
      travel: next.world.transitByAgent?.[input.actorId] ?? null,
      ...(outworkRecord === undefined
        ? {}
        : {
            outwork: {
              phase: outworkRecord.phase,
              destinationId: outworkRecord.destinationId,
              destinationName: outworkRecord.destinationName,
              settledDays: outworkRecord.settledDays,
              stayDays: outworkRecord.stayDays,
              ...(outworkPhaseEtaAt(outworkRecord) === undefined
                ? {}
                : { etaAt: outworkPhaseEtaAt(outworkRecord) }),
            },
          }),
      ...(next.world.residentRest ? { rest: ownRestContext(next.world, input.actorId) } : {}),
      ...(next.world.residentStudy ? { study: ownStudyContext(next.world, input.actorId) } : {}),
      ...(next.world.residentLabor ? { labor: ownLaborContext(next.world, input.actorId) } : {}),
      ...(reviewFact === undefined ? {} : { reviewFact }),
      ...(fedWard === undefined ? {} : { fedWard }),
      ...(wardLocationHint === undefined ? {} : { wardLocationHint }),
    },
  };
}

/** Only participants receive private outcomes. No global events are injected as omniscient memories. */
export function worldExperiences(
  state: OpenSocietyState,
  events: readonly WorldEvent[],
  actorId?: string,
): ResidentExperience[] {
  const experiences: ResidentExperience[] = [];
  for (const event of events) {
    if (event.type === 'ShortTermMemoryRecorded') continue;
    // Clock-driven bookkeeping is current state in `self` (physiology, balance, upkeepArrears), not
    // a memory per tick. These four used to make up ~95% of a mature town's experiences, drowning
    // real events in memory search and making every commit slower.
    if (
      actorId === undefined &&
      (event.type === 'ResidentialUpkeepCharged' ||
        event.type === 'ResidentialUpkeepArrearsUpdated' ||
        event.type === 'SubsidyPaid' ||
        (event.type === 'PhysiologyChanged' && isPassiveResidentTimeEvent(event)))
    )
      continue;
    // What one is making is told when it is over, in words.
    if (event.type === 'RecipeMakingStarted') continue;
    if (event.type === 'RecipeMakingEnded') {
      const { payload } = event;
      if (state.residents[payload.actorId] !== undefined)
        experiences.push({
          id: `experience-${event.id}-${payload.actorId}`,
          ownerId: payload.actorId,
          at: event.occurredAt,
          kind: actorId === undefined ? 'observation' : 'action',
          summary: makingEndText(payload),
          sourceIds: [event.id],
          people: [payload.actorId],
          provenance: 'firsthand',
        });
      continue;
    }
    // Body/session progress is an own bounded action query, not a per-minute memory broadcast.
    if (event.type === 'ResidentRestSessionChanged') continue;
    // resident-mood-v1: the two private dimensions and the actual meal settle on the body's own
    // cadence; they are current state in the owner's `self`, never a memory broadcast.
    if (event.type === 'MoodChanged' || event.type === 'ResidentMealRecorded') continue;
    if (event.type === 'ResidentStudyCommitted' && event.payload.actorId === 'system') continue;
    // resident-public-labor-v3: work that public money could no longer pay is addressed to the
    // worker (it ended, part of it lapsed); other system progress stays an own query.
    const fundsRanOut =
      event.type === 'PublicLaborCommitted' &&
      event.payload.events.at(-1)?.session.endReason === 'public-funds-exhausted';
    if (
      (event.type === 'ResidentLaborCommitted' || event.type === 'PublicLaborCommitted') &&
      event.payload.actorId === 'system' &&
      !fundsRanOut
    )
      continue;
    const payload: unknown = event.payload;
    const participants = new Set<string>(
      event.type === 'ResidentPremisesCommitted'
        ? event.payload.efforts
            .map((e) => e.actorId)
            .filter((id) => Object.hasOwn(state.residents, id))
        : event.type === 'ResidentMaterialsCommitted'
          ? event.payload.events
              .flatMap((e) =>
                e.type === 'MaterialReceiptRecorded'
                  ? [e.receipt.actorId, ...e.receipt.efforts.map((v) => v.actorId)]
                  : [],
              )
              .filter((id) => Object.hasOwn(state.residents, id))
          : event.type === 'ResidentCommonAccountsCommitted'
            ? event.payload.transactions
                .flatMap((t) =>
                  t.entries
                    .filter((e) => e.account.sector === 'agent')
                    .map((e) => e.account.accountId.slice('agent:'.length)),
                )
                .filter((id) => Object.hasOwn(state.residents, id))
            : event.type === 'ResidentCommerceCommitted'
              ? // market-street-v1: a review is another person's words, not an experience of the
                // seller's; it is pointed to when they wake and read on demand.
                experiencePeople(
                  state,
                  event.payload.events.filter(
                    (e) => e.type !== 'MarketReviewPosted' && e.type !== 'MarketReviewReplied',
                  ),
                )
              : event.type === 'ResidentEstateSettled'
                ? estatePeople(state, event.payload)
                : fundsRanOut && event.type === 'PublicLaborCommitted'
                  ? [event.payload.events.at(-1)!.session.actorId].filter((id) =>
                      Object.hasOwn(state.residents, id),
                    )
                  : event.type === 'ResidentLogisticsCommitted'
                    ? logisticsPeople(state, event.payload)
                    : [],
    );
    if (actorId !== undefined && state.residents[actorId] !== undefined) participants.add(actorId);
    if (payload !== null && typeof payload === 'object') {
      for (const field of [
        'agentId',
        'sourceAgentId',
        'targetAgentId',
        'recipientId',
        'borrowerId',
        'employeeAgentId',
      ]) {
        const id: unknown = (payload as Record<string, unknown>)[field];
        if (typeof id === 'string' && state.residents[id] !== undefined) participants.add(id);
      }
    }
    for (const ownerId of participants)
      experiences.push({
        id: `experience-${event.id}-${ownerId}`,
        ownerId,
        at: event.occurredAt,
        kind: actorId === undefined ? 'observation' : 'action',
        summary: `${event.type}: ${JSON.stringify(personalEventPayload(event, ownerId))}`,
        sourceIds: [event.id],
        people: [...participants],
        locationIds:
          payload !== null && typeof payload === 'object'
            ? Object.entries(payload)
                .filter(
                  ([key, value]) =>
                    ['locationId', 'fromLocationId', 'toLocationId', 'targetLocationId'].includes(
                      key,
                    ) && typeof value === 'string',
                )
                .map(([, value]) => String(value))
            : [],
        provenance: 'firsthand',
      });
  }
  return experiences;
}

/**
 * resident-vitality-v1: the living whose dealings with a dead resident were closed by the
 * settlement of the estate (an order completed or undone, a deposit returned). Not the dead.
 */
function estatePeople(
  state: OpenSocietyState,
  p: Extract<WorldEvent, { type: 'ResidentEstateSettled' }>['payload'],
): string[] {
  const people = new Set<string>();
  for (const m of [...p.cash, ...p.goods]) if (m.to.kind === 'resident') people.add(m.to.id);
  for (const id of experiencePeople(state, p.commerce)) people.add(id);
  return [...people].filter((id) => id !== p.residentId && Object.hasOwn(state.world.agents, id));
}
/** town-logistics-v1: both parties of each parcel sent or collected. */
function logisticsPeople(
  state: OpenSocietyState,
  p: Extract<WorldEvent, { type: 'ResidentLogisticsCommitted' }>['payload'],
): string[] {
  const people = new Set<string>();
  for (const e of p.events) {
    const parcel =
      e.type === 'ParcelSent' ? e.parcel : state.world.residentLogistics?.parcels[e.parcelId];
    if (!parcel) continue;
    people.add(parcel.senderId);
    people.add(parcel.recipientId);
  }
  return [...people].filter((id) => Object.hasOwn(state.residents, id));
}
function personalEventPayload(event: WorldEvent, ownerId: string): unknown {
  if (event.type === 'ResidentLogisticsCommitted')
    return {
      parcels: event.payload.events.map((e) =>
        e.type === 'ParcelSent'
          ? {
              sent: e.parcel.id,
              from: e.parcel.senderId,
              to: e.parcel.recipientId,
              commodity: e.parcel.commodity,
              quantity: e.parcel.quantity,
              destinationId: e.parcel.destinationId,
              arrivesAt: e.parcel.arrivesAt,
              holdUntil: e.parcel.holdUntil,
              ...(e.parcel.senderId === ownerId ? { fee: e.parcel.fee } : {}),
              ...(e.parcel.orderId === undefined ? {} : { orderId: e.parcel.orderId }),
            }
          : { collected: e.parcelId, by: e.by, role: e.role },
      ),
      orders: event.payload.commerce.flatMap((e) =>
        e.type === 'OrderChanged' ? [{ order: e.order.id, status: e.order.status }] : [],
      ),
      lookup: 'town parcels list',
    };
  if (event.type === 'ResidentEstateSettled') {
    const p = event.payload;
    const mine = (h: { kind: string; id?: string }) => h.kind === 'resident' && h.id === ownerId;
    return {
      estateOf: p.residentId,
      cashReceived: p.cash.filter((m) => mine(m.to)).reduce((n, m) => n + m.amount, 0),
      goodsReceived: p.goods
        .filter((m) => mine(m.to))
        .map((m) => ({ commodity: m.commodity, quantity: m.quantity })),
      closed: p.commerce.flatMap((e): Record<string, unknown>[] =>
        e.type === 'OrderChanged'
          ? [{ order: e.order.id, status: e.order.status }]
          : e.type === 'DepositChanged'
            ? [{ deposit: e.deposit.id, status: e.deposit.status }]
            : e.type === 'PaymentRequestChanged'
              ? [{ request: e.request.id, closed: e.request.closed }]
              : [],
      ),
      rule: 'resident-vitality-v1: what was open with the dead closes by a public rule; the rest of the estate passes to the public',
    };
  }
  if (event.type === 'PublicLaborCommitted') {
    const session = event.payload.events.at(-1)?.session;
    return session?.actorId === ownerId
      ? {
          id: session.id,
          status: session.status,
          source: session.terms.sourceKind,
          earned: session.earnedCents,
          paidGross: session.paidCents,
          ...(session.endReason === 'public-funds-exhausted'
            ? {
                endReason: session.endReason,
                lapsed: session.lapsedCents ?? 0,
                rule: 'public money could not pay the elapsed wage: the work ended here; the unpaid part lapsed and is not owed',
              }
            : {}),
          lookup: `town city observe --view labor --section ${session.id}`,
        }
      : {};
  }
  if (event.type === 'ResidentPremisesCommitted')
    return {
      efforts: event.payload.efforts.filter((e) => e.actorId === ownerId),
      projects: event.payload.events.flatMap((e) =>
        e.type === 'ConstructionProjectChanged' &&
        (e.project.createdBy === ownerId ||
          e.project.session?.actorId === ownerId ||
          event.payload.efforts.some((v) => v.projectId === e.project.id && v.actorId === ownerId))
          ? [
              {
                id: e.project.id,
                status: e.project.status,
                revision: e.project.revision,
                progressMs: e.project.progressMs,
                lastStop: e.project.lastStop ?? null,
                settlementBlock: e.project.settlementBlock ?? null,
              },
            ]
          : [],
      ),
      salvage: event.payload.events.filter(
        (e) => e.type === 'PremisesSalvageCollected' && e.actorId === ownerId,
      ),
      buildings: event.payload.events.flatMap((e) =>
        e.type === 'PremisesBuildingChanged' &&
        (e.building.control.policyVersion === 'resource-principals-v2'
          ? e.building.control.authorization.actorId === ownerId
          : e.building.control.changedBy === ownerId)
          ? [
              {
                id: e.building.id,
                revision: e.building.revision,
                status: e.building.status,
                condition: e.building.condition,
              },
            ]
          : [],
      ),
    };
  if (event.type === 'ResidentMaterialsCommitted')
    return {
      receipts: event.payload.events.flatMap((e) =>
        e.type === 'MaterialReceiptRecorded' &&
        (e.receipt.actorId === ownerId || e.receipt.efforts.some((v) => v.actorId === ownerId))
          ? [e.receipt]
          : [],
      ),
    };
  if (event.type === 'ResidentCommonAccountsCommitted')
    return {
      receipts: event.payload.events.flatMap((e) =>
        e.type === 'CommonAccountReceiptRecorded' &&
        (e.receipt.actorId === ownerId ||
          e.receipt.transaction?.entries.some((v) => v.account.accountId === `agent:${ownerId}`))
          ? [e.receipt]
          : [],
      ),
    };
  if (event.type === 'ResidentCommerceCommitted')
    return {
      events: event.payload.events.filter((e) => {
        const states = { residents: { [ownerId]: true } };
        return experiencePeople(states, e).includes(ownerId);
      }),
    };
  const payload: unknown = event.payload;
  if (payload === null || typeof payload !== 'object') return {};
  const record = payload as Record<string, unknown>;
  const personalKeys =
    record.agentId === ownerId
      ? [
          'previousBalance',
          'nextBalance',
          'amount',
          'previous',
          'next',
          'status',
          'commandType',
          'side',
          'commodityQuantity',
          'currencyQuantity',
          'effectivePrice',
          'regionId',
          'fromLocationId',
          'toLocationId',
          'targetLocationId',
          'startedAt',
          'availableAt',
          'durationSeconds',
          'activity',
          'loanId',
          'occupationName',
          'previousJob',
          'nextJob',
          'produced',
          'consumedInputs',
          'energyCost',
          'satietyCost',
          'laborSeconds',
        ]
      : [];
  // outside-market-trader-v1: the trader sees what the outside kept on their trade.
  if (event.type === 'TradeExecuted' && event.payload.outsideSpread && record.agentId === ownerId)
    return {
      ...visibleFields(record, personalKeys),
      outsideKept: event.payload.outsideSpread.amount,
    };
  return visibleFields(record, personalKeys);
}
function visibleFields(record: Record<string, unknown>, personalKeys: readonly string[]) {
  // Shared outcome labels are observable, counterpart balances and global accounting entries are not.
  return Object.fromEntries(
    Object.entries(record).filter(([key]) =>
      [
        ...personalKeys,
        'agentId',
        'sourceAgentId',
        'targetAgentId',
        'commodityName',
        'quantity',
        'enterpriseId',
        'locationId',
        'reason',
      ].includes(key),
    ),
  );
}
