import {
  serviceStateOf,
  stateOwnedRecordOf,
  type ConstructionStartedPayload,
  type ConstructionCompletedPayload,
  type WorldEvent,
} from '@aivilization/world';
import {
  observedResidentName,
  repairRecordedNames,
  type AtlasFact,
} from '@aivilization/observability';
import { proposalProgress } from '../../gen2/townVoice';
import type {
  OpenSocietyCommit,
  OpenSocietyEffects,
  OpenSocietyState,
  OpenSocietyManifest,
} from '../../types';

// W3's property port also journals local envelopes outside the core WorldEvent union.
export type StreetEvent =
  | WorldEvent
  | { readonly type: 'ConstructionStarted'; readonly payload: ConstructionStartedPayload }
  | { readonly type: 'ConstructionCompleted'; readonly payload: ConstructionCompletedPayload };

type Offices = NonNullable<
  NonNullable<OpenSocietyState['world']['publicGovernance']>['authority']['offices']
>;
const titleOf = (offices: Offices, key: string) =>
  offices.offices.find((office) => office.id === key)?.title ?? key;

export function officeHolders(state: OpenSocietyState) {
  const offices = state.world.publicGovernance?.authority.offices;
  const holders = new Map<string, string>();
  if (offices)
    for (const seat of Object.values(offices.seats)) {
      if (seat.holder) holders.set(seat.holder.residentId, titleOf(offices, seat.officeId));
    }
  return holders;
}

function policyOf(
  act: Offices['acts'][string],
): Extract<AtlasFact, { kind: 'policy' }>['setting'] | undefined {
  const action = act.action;
  switch (action.kind) {
    case 'set-bank':
      return {
        kind: 'bank',
        depositBps: Math.round(action.terms.depositDailyInterestRate * 365 * 10000),
        loanBps: Math.round(action.terms.loanDailyInterestRate * 365 * 10000),
        reserve: action.terms.reserveRatio,
      };
    case 'set-relief':
      return { kind: 'aid', amount: action.terms.amount };
    case 'set-employment': {
      const old =
        act.replaced?.kind === action.kind ? act.replaced.terms.occupationCapacityOverrides : {};
      return {
        kind: 'jobs',
        quotas: Object.fromEntries(
          Object.entries(action.terms.occupationCapacityOverrides).filter(
            ([job, n]) => n !== old[job],
          ),
        ),
      };
    }
    case 'set-state-owned': {
      const t = action.terms;
      return {
        kind: 'utility',
        firm: t.enterpriseId,
        commodity: t.commodity,
        min: t.minPrice,
        max: t.maxPrice,
      };
    }
    case 'pay':
      if (action.recipient.kind === 'resident')
        return { kind: 'payment', amount: action.amount, recipient: action.recipient.id };
  }
  return undefined;
}

/** Only facts interesting to the street view. A candidacy or a pending notice grants no authority. */
export function atlasFacts(
  before: OpenSocietyState,
  after: OpenSocietyState,
  effects: Partial<Pick<OpenSocietyCommit, 'capability' | 'result' | 'townStatsBulletin'>> & {
    readonly informationEvents?: NonNullable<OpenSocietyEffects['informationEvents']>;
    readonly activityEvents?: NonNullable<OpenSocietyEffects['activityEvents']>;
    readonly worldEvents?: readonly StreetEvent[];
  },
  names: ReadonlyMap<string, string>,
  manifest?: OpenSocietyManifest,
): AtlasFact[] {
  const facts: AtlasFact[] = [];
  const bills = new Map<
    string,
    { firm: string; commodity: string; paid: number; count: number; unpaid: number }
  >();
  const prior = before.world.publicGovernance?.authority.offices;
  const offices = after.world.publicGovernance?.authority.offices;
  if (effects.townStatsBulletin)
    facts.push({ kind: 'bulletin', period: effects.townStatsBulletin.period });
  for (const event of effects.activityEvents ?? []) {
    if (event.type === 'ActivityPlanned') {
      const activity = event.activity;
      if (
        activity.kind === 'wedding' ||
        activity.kind === 'full-month' ||
        activity.kind === 'school' ||
        activity.kind === 'move' ||
        activity.kind === 'birthday' ||
        activity.kind === 'funeral'
      )
        facts.push({
          kind: 'banquet',
          id: activity.id,
          host: activity.hostId,
          ceremonyKind: activity.kind,
          status: 'planned',
          at: activity.startAt,
        });
    } else if (event.type === 'ActivityHeld') {
      const activity = after.activity?.activities[event.activityId];
      if (
        activity !== undefined &&
        (activity.kind === 'wedding' ||
          activity.kind === 'full-month' ||
          activity.kind === 'school' ||
          activity.kind === 'move' ||
          activity.kind === 'birthday' ||
          activity.kind === 'funeral')
      )
        facts.push({
          kind: 'banquet',
          id: activity.id,
          host: activity.hostId,
          ceremonyKind: activity.kind,
          status: 'held',
          at: event.at,
        });
    }
  }
  if (effects.capability === 'household.ward-support' && effects.result?.ok) {
    const d = effects.result.data as Record<string, unknown>;
    if (
      d &&
      typeof d.guardianId === 'string' &&
      typeof d.wardId === 'string' &&
      typeof d.cents === 'number' &&
      (d.outcome === 'paid' || d.outcome === 'owed')
    )
      facts.push({
        kind: 'support',
        id: d.guardianId,
        ward: d.wardId,
        amount: d.cents,
        paid: d.outcome === 'paid',
      });
  }
  const oldProposals = before.world.publicGovernance?.authority.proposals;
  const proposals = after.world.publicGovernance?.authority.proposals;
  if (
    manifest?.townDefinition?.gen2?.governance &&
    offices &&
    proposals &&
    (proposals !== oldProposals ||
      effects.worldEvents?.some((e) => e.type === 'AgentDied' || e.type === 'AgentEmigrated'))
  ) {
    for (const p of Object.values(proposals)) {
      const a = p.action;
      if (a.kind !== 'remove-officer' && a.kind !== 'invalidate-decision') continue;
      const old = oldProposals?.[p.id];
      if (old === p && p.status !== 'voting') continue;
      const { signed, needed, ballotOpen } = proposalProgress(after, manifest, p);
      if (
        old?.status === p.status &&
        proposalProgress(before, manifest, old).ballotOpen === ballotOpen
      )
        continue;
      facts.push({
        kind: 'proposal',
        id: p.authorId,
        proposalId: p.id,
        signed,
        needed,
        ballotOpen,
        status: p.status,
        ...(a.kind === 'remove-officer'
          ? { subject: '罢免' + titleOf(offices, a.officeId), holder: a.holderId }
          : { subject: '撤回决定' }),
      });
    }
  }
  if (offices && prior !== offices) {
    for (const [key, seat] of Object.entries(offices.seats)) {
      const h = seat.holder,
        prev = prior?.seats[key]?.holder;
      if (!h || (prev?.residentId === h.residentId && prev.since === h.since)) continue;
      const appointed =
        effects.worldEvents?.some(
          (e) =>
            e.type === 'PublicOfficeAppointed' &&
            e.payload.officeId === key &&
            e.payload.residentId === h.residentId,
        ) ?? false;
      facts.push({ kind: 'office', id: h.residentId, title: titleOf(offices, key), appointed });
    }
    if (offices.acts !== prior?.acts)
      for (const act of Object.values(offices.acts)) {
        if (
          prior?.acts[act.id]?.status === act.status ||
          (act.status !== 'in-force' && act.status !== 'pending-notice')
        )
          continue;
        const setting = policyOf(act);
        if (setting)
          facts.push({
            kind: 'policy',
            id: act.holderId,
            title: titleOf(offices, act.officeId),
            pending: act.status === 'pending-notice',
            setting,
          });
      }
  }
  // Message bodies (including petition subjects) are private.
  for (const event of effects.worldEvents ?? []) {
    switch (event.type) {
      case 'ResidentPublicGovernanceCommitted':
        if (offices)
          for (const e of event.payload.events)
            if (e.type === 'PublicOfficeCandidacyChanged')
              facts.push({
                kind: 'candidate',
                id: e.actorId,
                title: titleOf(offices, e.officeId),
                withdrawn: e.candidacy === null,
              });
        break;
      case 'PublicOfficesSettled':
        if (offices)
          for (const e of event.payload.settlement.elections)
            facts.push({
              kind: 'election',
              id: e.winnerId,
              title: titleOf(offices, e.officeId),
              valid: e.validBallots,
              votes: e.tally.find((t) => t.candidateId === e.winnerId)?.votes ?? 0,
            });
        break;
      case 'ResidentOrdersAutoConfirmed':
      case 'ResidentCommerceCommitted':
        for (const e of (event.type === 'ResidentOrdersAutoConfirmed'
          ? event.payload.commerce
          : event.payload
        ).events) {
          if (
            e.type !== 'OrderChanged' ||
            e.order.status !== 'completed' ||
            !e.order.commodity.startsWith('pd:')
          )
            continue;
          const o = e.order;
          facts.push({
            kind: 'sale',
            id: o.buyerId,
            definitionId: o.commodity,
            quantity: o.quantity,
            ...(o.buyerAccount?.kind === 'enterprise' ? { firm: o.buyerAccount.id } : {}),
          });
        }
        break;
      case 'DemandCallPublished': {
        const c = event.payload.call;
        const item = c.requirement.preferredDefinitionId;
        facts.push({
          kind: 'demand',
          id: c.publisherId,
          quantity: c.quantity,
          ...(item ? { item } : {}),
          ...(c.budget.maxTotalCents !== undefined ? { total: c.budget.maxTotalCents } : {}),
          ...(c.budget.maxUnitCents !== undefined ? { unit: c.budget.maxUnitCents } : {}),
        });
        break;
      }
      case 'PregnancyStarted': {
        const { carryingPartnerId, pregnancyId, dueAt } = event.payload;
        facts.push({ kind: 'pregnancy', id: carryingPartnerId, pregnancyId, dueAt });
        break;
      }
      case 'ResidentBorn': {
        const { residentId, partnerIds, pregnancyId } = event.payload;
        facts.push({
          kind: 'birth',
          id: residentId,
          parents: partnerIds ?? [],
          ...(pregnancyId ? { pregnancyId } : {}),
        });
        break;
      }
      case 'AgentDied': {
        const { agentId, cause } = event.payload;
        if (before.residents[agentId])
          facts.push({
            kind: 'death',
            id: agentId,
            cause,
            name:
              names.get(agentId) ??
              observedResidentName(before.arrivedResidents?.[agentId]?.displayName, agentId) ??
              '一位居民',
          });
        break;
      }
      case 'MigrantAccessGranted': {
        const { access, occupation } = event.payload;
        facts.push({
          kind: 'migrant',
          id: access.visitorId,
          ...(occupation ? { occupation } : {}),
        });
        break;
      }
      case 'MigrantEmployed': {
        const { visitorId, employerId, wagePerDay } = event.payload;
        facts.push({
          kind: 'hired',
          id: visitorId,
          employer: employerId,
          ...(wagePerDay === undefined ? {} : { wage: wagePerDay }),
        });
        break;
      }
      case 'MigrantHoused': {
        const { visitorId, placeId, monthlyRent } = event.payload;
        facts.push({ kind: 'rented', id: visitorId, location: placeId, rent: monthlyRent });
        break;
      }
      case 'NaturalizationRegistered': {
        const { residentId, claimId } = event.payload;
        const claim = effects.worldEvents?.find(
          (e) => e.type === 'NaturalizationClaimed' && e.payload.claim.claimId === claimId,
        );
        facts.push({
          kind: 'naturalized',
          id: residentId,
          ...(claim?.type === 'NaturalizationClaimed'
            ? { days: claim.payload.claim.residentDays }
            : {}),
        });
        break;
      }
      case 'LandGranted':
        facts.push({
          kind: 'grant',
          id: event.payload.grant.granteeId,
          parcel: event.payload.grant.parcelId,
          price: event.payload.grant.price,
        });
        break;
      case 'DevelopmentPermitDecided': {
        const p = event.payload.permit;
        if (p.status === 'granted')
          facts.push({ kind: 'permit', id: p.applicantId, parcel: p.parcelId });
        break;
      }
      case 'ConstructionStarted':
        facts.push({
          kind: 'construction',
          buildingId: event.payload.buildingId,
          ...(event.payload.principalId ? { principal: event.payload.principalId } : {}),
          id: event.payload.builderId,
          parcel: event.payload.parcelId,
        });
        break;
      case 'PublicReliefSettled': {
        const { payments, source } = event.payload.settlement;
        const paid = payments.filter((p) => p.paid > 0);
        if (paid.length)
          facts.push({
            kind: 'relief',
            id: source.kind === 'public-decision' ? source.actorId : paid[0]!.residentId,
            amount: paid.reduce((sum, p) => sum + p.paid, 0),
            count: paid.length,
          });
        break;
      }
      case 'TransformationTrialCommitted': {
        const evaluation = event.payload.evaluation as
          | {
              readonly outcome?: string;
              readonly output?: { readonly quantity?: number };
            }
          | undefined;
        facts.push({
          kind: 'trial',
          trialId: event.payload.trialId,
          displayName: repairRecordedNames(event.payload.displayName),
          inputs: event.payload.lineage.parentDefinitionIds,
          id: event.payload.actorId,
          definitionId: event.payload.definitionId,
          methodId: event.payload.methodId,
          outcome: evaluation?.outcome ?? 'success',
          quantity: evaluation?.output?.quantity ?? 0,
        });
        break;
      }
      case 'ProductDefinitionRegistered':
        facts.push({
          kind: 'product',
          id: event.payload.record.registrantId,
          definitionId: event.payload.record.definitionId,
          displayName: repairRecordedNames(event.payload.record.displayName),
          change: 'registered',
          ...(event.payload.record.definition.sourceTrialFactId
            ? { trialId: event.payload.record.definition.sourceTrialFactId }
            : {}),
        });
        break;
      case 'ProductDefinitionRegistrationRefused':
        facts.push({
          kind: 'product',
          id: event.payload.registrantId,
          definitionId: event.payload.definitionId,
          displayName: event.payload.definitionId,
          change: 'refused',
          reason: event.payload.reason,
        });
        break;
      case 'ProductDefinitionLabelChanged':
        facts.push({
          kind: 'product',
          id: event.payload.by,
          definitionId: event.payload.definitionId,
          displayName: repairRecordedNames(event.payload.displayName),
          change: 'relabeled',
        });
        break;
      case 'ServiceOfferPublished': {
        const offer = event.payload.offer;
        const effect = offer.effect;
        const asset =
          effect.kind === 'use-right'
            ? effect.asset
            : effect.kind === 'transform-state'
              ? effect.target
              : undefined;
        facts.push({
          kind: 'service',
          id: offer.offerId,
          change: 'offer-published',
          providerId: offer.providerId,
          status: effect.kind,
          ...(effect.kind === 'transform-state' ? { effect: effect.change.kind } : {}),
          amountCents: offer.priceCents,
          ...(asset === undefined ? {} : { assetKind: asset.kind, assetId: asset.id }),
          ...(effect.kind === 'use-right' &&
          (effect.asset.kind === 'room' ||
            effect.asset.kind === 'space' ||
            effect.asset.kind === 'building')
            ? { locationId: effect.asset.id, from: effect.from, to: effect.to }
            : {}),
        });
        break;
      }
      case 'ServiceOrderChanged': {
        const { order, change } = event.payload;
        const effect = order.effect;
        const asset =
          effect.kind === 'use-right'
            ? effect.asset
            : effect.kind === 'transform-state'
              ? effect.target
              : undefined;
        facts.push({
          kind: 'service',
          id: order.orderId,
          change: 'order-changed',
          orderId: order.orderId,
          customerId: order.customerId,
          providerId: order.providerId,
          status: order.status,
          orderChange: change,
          effect: effect.kind === 'transform-state' ? effect.change.kind : effect.kind,
          amountCents: order.priceTerms.priceCents,
          ...(asset === undefined ? {} : { assetKind: asset.kind, assetId: asset.id }),
          ...(effect.kind === 'relocate'
            ? { locationId: effect.toLocationId }
            : asset !== undefined &&
                (asset.kind === 'room' || asset.kind === 'space' || asset.kind === 'building')
              ? { locationId: asset.id }
              : {}),
        });
        break;
      }
      case 'ServiceUseRightGranted': {
        const grant = event.payload.grant;
        facts.push({
          kind: 'service',
          id: grant.grantId,
          change: 'use-right-granted',
          orderId: grant.orderId,
          customerId: grant.customerId,
          providerId: grant.providerId,
          assetKind: grant.asset.kind,
          assetId: grant.asset.id,
          status: grant.status,
          from: grant.from,
          to: grant.to,
          ...(grant.locationId === undefined ? {} : { locationId: grant.locationId }),
        });
        break;
      }
      case 'ServiceUseRightExpired': {
        const grant = serviceStateOf(after.world).useRights[event.payload.grantId];
        facts.push({
          kind: 'service',
          id: event.payload.grantId,
          change: 'use-right-expired',
          status: 'expired',
          ...(grant === undefined
            ? {}
            : {
                orderId: grant.orderId,
                customerId: grant.customerId,
                providerId: grant.providerId,
                assetKind: grant.asset.kind,
                assetId: grant.asset.id,
                ...(grant.locationId === undefined ? {} : { locationId: grant.locationId }),
              }),
        });
        break;
      }
      case 'ServiceUseRecorded': {
        const use = event.payload.use;
        facts.push({
          kind: 'service',
          id: use.useId,
          change: 'used',
          orderId: use.orderId,
          actorId: use.actorId,
          assetKind: use.asset.kind,
          assetId: use.asset.id,
          status: 'used',
        });
        break;
      }
      case 'ServiceOccupancyRecorded': {
        const occupancy = event.payload.occupancy;
        facts.push({
          kind: 'service',
          id: occupancy.occupancyId,
          change: 'occupied',
          orderId: occupancy.orderId,
          actorId: occupancy.providerId,
          providerId: occupancy.providerId,
          locationId: occupancy.venueId,
          status: 'occupied',
          from: occupancy.from,
          to: occupancy.to,
        });
        break;
      }
      case 'ServiceShipmentStarted': {
        const shipment = event.payload.shipment;
        facts.push({
          kind: 'service',
          id: shipment.shipmentId,
          change: 'shipment-started',
          orderId: shipment.orderId,
          customerId: shipment.customerId,
          providerId: shipment.carrierId,
          locationId: shipment.fromLocationId,
          status: shipment.status,
          quantity: shipment.goods.reduce((sum, entry) => sum + entry.quantity, 0),
          from: shipment.departAt,
          to: shipment.arrivalAt,
        });
        break;
      }
      case 'ServiceShipmentDelivered': {
        const shipment = serviceStateOf(after.world).shipments[event.payload.shipmentId];
        facts.push({
          kind: 'service',
          id: event.payload.shipmentId,
          change: 'shipment-delivered',
          status: 'delivered',
          ...(shipment === undefined
            ? {}
            : {
                orderId: shipment.orderId,
                customerId: shipment.customerId,
                providerId: shipment.carrierId,
                locationId: shipment.toLocationId,
              }),
        });
        break;
      }
      case 'ServiceEquipmentRestored':
        facts.push({
          kind: 'service',
          id: event.payload.batchId,
          change: 'equipment-restored',
          status: 'restored',
          quantity: event.payload.restored,
        });
        break;
      case 'ServiceEquipmentWorn':
        facts.push({
          kind: 'service',
          id: event.payload.batchId,
          change: 'equipment-worn',
          status: 'worn',
          quantity: event.payload.wear,
          ...(event.payload.orderId === undefined ? {} : { orderId: event.payload.orderId }),
        });
        break;
      case 'NetworkUsageBilled': {
        const { payeeEnterpriseId: firm, carrier, amount, unpaid } = event.payload;
        if (!firm || !amount) break; // No named payee means the treasury receives it.
        const commodity = carrier ?? stateOwnedRecordOf(after.world, firm)?.commodity ?? '公用事业';
        const key = JSON.stringify([firm, commodity]);
        const batch = bills.get(key) ?? { firm, commodity, paid: 0, count: 0, unpaid: 0 };
        if (unpaid) batch.unpaid += amount;
        else {
          batch.paid += amount;
          batch.count++;
        }
        bills.set(key, batch);
        break;
      }
    }
  }
  for (const batch of bills.values()) facts.push({ kind: 'bills', ...batch });
  return facts;
}
