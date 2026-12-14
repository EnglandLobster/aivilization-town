import {
  stateOwnedRecordOf,
  type ConstructionStartedPayload,
  type ConstructionCompletedPayload,
  type WorldEvent,
} from '@aivilization/world';
import type { AtlasFact } from '@aivilization/observability';
import type { OpenSocietyEffects, OpenSocietyState } from '../../types';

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
  effects: {
    readonly informationEvents?: NonNullable<OpenSocietyEffects['informationEvents']>;
    readonly worldEvents?: readonly StreetEvent[];
  },
  names: ReadonlyMap<string, string>,
): AtlasFact[] {
  const facts: AtlasFact[] = [];
  const bills = new Map<
    string,
    { firm: string; commodity: string; paid: number; count: number; unpaid: number }
  >();
  const prior = before.world.publicGovernance?.authority.offices;
  const offices = after.world.publicGovernance?.authority.offices;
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
  if (effects.informationEvents?.length && offices) {
    const holders = officeHolders(after);
    for (const event of effects.informationEvents) {
      if (event.type !== 'MessageSent') continue;
      const { senderId, recipientId, content } = event.message;
      const match = /^【信访(答复)?·([^】]{1,12})】/u.exec(content);
      if (!match) continue;
      const official = match[1] ? senderId : recipientId;
      const title = holders.get(official);
      if (title)
        facts.push({
          kind: match[1] ? 'answer' : 'petition',
          id: match[1] ? recipientId : senderId,
          official,
          title,
          topic: match[2]!,
        });
    }
  }
  for (const event of effects.worldEvents ?? []) {
    switch (event.type) {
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
            name: names.get(agentId) ?? before.arrivedResidents?.[agentId]?.displayName ?? agentId,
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
          displayName: event.payload.record.displayName,
          change: 'registered',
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
          displayName: event.payload.displayName,
          change: 'relabeled',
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
