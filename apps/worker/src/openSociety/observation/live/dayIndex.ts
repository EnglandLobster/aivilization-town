import type { AtlasDay, AtlasEntry, AtlasSubject } from '@aivilization/observability';
import type { OpenSocietyCommit, OpenSocietyManifest, OpenSocietyState } from '../../types';
import type { StreetEvent } from './atlasFacts';
import { observerDayLengthMs } from './source';

type Fact = Omit<AtlasEntry, 'commit' | 'at' | 'ref'>;
type Session = {
  readonly id: string;
  readonly actorId: string;
  readonly locationId: string;
  readonly status: 'active' | 'completed' | 'interrupted';
  readonly elapsedMs: number;
  readonly revision: number;
};

const MILESTONES = new Set<AtlasEntry['kind']>([
  'move',
  'open',
  'naturalize',
  'enterTown',
  'complete',
  'birth',
]);

// A parcel's gateway is not the building on that parcel. Bind an address only on
// completion, never retrospectively from the last snapshot.
export class DayIndex {
  private readonly buckets = new Map<string, AtlasEntry[]>();
  /** Every entry of a parcel in commit order, for the building's whole history. */
  private readonly lots = new Map<string, AtlasEntry[]>();
  /** Milestones of an address: moving in or out, an opening, settling or registering there. */
  private readonly addresses = new Map<string, AtlasEntry[]>();
  private readonly parcels = new Map<string, string>();
  private readonly completed = new Set<string>();
  private readonly length: number;
  private readonly town: string;

  constructor(manifest: OpenSocietyManifest) {
    this.town =
      manifest.townDefinition?.civ?.trade?.federation?.townId ?? manifest.simulationId ?? '未知';
    this.length = observerDayLengthMs(manifest);
  }

  dayAt(at: number) {
    return Math.floor(at / this.length) + 1;
  }

  read(
    subject: Exclude<AtlasSubject, { readonly location: string }>,
    day: number,
    commit: number,
    at: number,
  ): AtlasDay {
    const lookup = (n: number) =>
      this.buckets.get(
        JSON.stringify(
          'resident' in subject ? [n, 'resident', subject.resident] : [n, 'parcel', subject.parcel],
        ),
      ) ?? [];
    const entries = lookup(day).filter((e) => e.commit <= commit && e.at <= at);
    let previousCommit: number | undefined;
    if (day === this.dayAt(at)) {
      previousCommit = entries.filter((e) => e.commit < commit).at(-1)?.commit;
      for (let n = day - 1; n >= 1 && previousCommit === undefined; n--) {
        previousCommit = lookup(n)
          .filter((e) => e.commit < commit && e.at <= at)
          .at(-1)?.commit;
      }
    }
    return {
      schema: 'atlas-day-v1',
      town: this.town,
      day,
      dayLengthMs: this.length,
      subject,
      commit,
      at,
      ...(previousCommit !== undefined ? { previousCommit } : {}),
      entries,
    };
  }

  /** A parcel's recorded entries, or an address's milestones, up to the commit across days. */
  history(
    subject: { readonly parcel: string } | { readonly location: string },
    day: number,
    commit: number,
    at: number,
  ): AtlasDay {
    const list =
      'parcel' in subject ? this.lots.get(subject.parcel) : this.addresses.get(subject.location);
    return {
      schema: 'atlas-day-v1',
      town: this.town,
      day,
      dayLengthMs: this.length,
      subject,
      commit,
      at,
      span: 'history',
      entries: (list ?? []).filter((e) => e.commit <= commit && e.at <= at),
    };
  }

  // Called once per replayed commit, independent of map keyframe frequency.
  record(
    record: Pick<OpenSocietyCommit, 'sequence' | 'inPersonStatements'> & {
      readonly worldEvents?: readonly StreetEvent[];
    },
    state: OpenSocietyState,
    onEntry?: (entry: AtlasEntry) => void,
  ) {
    const at = state.world.clock.now,
      commit = record.sequence;
    let changed = false;
    const add = (ref: string, fact: Fact, time = at) => {
      const day = this.dayAt(time);
      const parcel = fact.parcel ?? (fact.location ? this.parcels.get(fact.location) : undefined);
      // Moving out of a recorded building belongs to that building's history too.
      const left = fact.from ? this.parcels.get(fact.from) : undefined;
      const entry: AtlasEntry = { ...fact, at: time, commit, ref, ...(parcel ? { parcel } : {}) };
      onEntry?.(entry);
      const put = (field: 'resident' | 'parcel', id: string) => {
        const key = JSON.stringify([day, field, id]);
        const bucket = this.buckets.get(key) ?? [];
        bucket.push(entry);
        this.buckets.set(key, bucket);
        if (field === 'parcel') {
          const lot = this.lots.get(id) ?? [];
          lot.push(entry);
          this.lots.set(id, lot);
        }
      };
      if (entry.resident) put('resident', entry.resident);
      if (entry.other && entry.other !== entry.resident) put('resident', entry.other);
      if (parcel) put('parcel', parcel);
      if (left && left !== parcel) put('parcel', left);
      if (MILESTONES.has(entry.kind))
        for (const location of new Set([entry.location, entry.from]))
          if (location) {
            const list = this.addresses.get(location) ?? [];
            list.push(entry);
            this.addresses.set(location, list);
          }
      changed = true;
    };
    for (const [i, e] of (record.worldEvents ?? []).entries()) {
      // Settlement ticks carry cumulative duration. Only the start and the
      // actual end are changes. Never project the scheduled end as hours worked.
      const ref = 'worldEvents/' + i;
      const session = (s: Session, kind: 'work' | 'rest', source = ref) => {
        if (s.status === 'active' && s.revision !== 1) return;
        add(source, {
          kind,
          resident: s.actorId,
          session: s.id,
          location: s.locationId,
          phase: s.status === 'active' ? 'start' : s.status,
          ...(s.status !== 'active' && Number.isFinite(s.elapsedMs)
            ? { durationMs: s.elapsedMs }
            : {}),
        });
      };
      switch (e.type) {
        case 'AgentTravelStarted':
          add(ref, {
            kind: 'depart',
            resident: e.payload.agentId,
            location: e.payload.fromLocationId,
            destination: e.payload.toLocationId,
          });
          break;
        case 'AgentLocationChanged':
          add(ref, {
            kind: 'arrive',
            resident: e.payload.agentId,
            location: e.payload.nextLocationId,
          });
          break;
        case 'ResidentRestSessionChanged':
          session(e.payload.session, 'rest');
          break;
        case 'ResidentLaborCommitted':
          if (e.payload.labor) session(e.payload.labor.session, 'work');
          break;
        case 'PublicLaborCommitted':
          for (const [j, v] of e.payload.events.entries())
            session(v.session, 'work', ref + '/payload/events/' + j);
          break;
        case 'ResidentMaterialsCommitted': {
          const body = e.payload.elapsedBody;
          if (body && body.workedMs > 0) {
            const location = state.world.agents[body.actorId]?.locationId;
            add(ref, {
              kind: 'work',
              resident: body.actorId,
              durationMs: body.workedMs,
              ...(location ? { location } : {}),
            });
          }
          break;
        }
        case 'WagePaid':
          if (e.payload.laborSeconds)
            add(ref, {
              kind: 'work',
              resident: e.payload.agentId,
              durationMs: e.payload.laborSeconds * 1000,
            });
          break;
        case 'ResidentMealRecorded':
          add(ref, {
            kind: 'meal',
            resident: e.payload.agentId,
            item: e.payload.commodityName,
            quantity: e.payload.quantity,
          });
          break;
        case 'ResidentOrdersAutoConfirmed':
        case 'ResidentCommerceCommitted': {
          const auto = e.type === 'ResidentOrdersAutoConfirmed';
          const events = auto ? e.payload.commerce.events : e.payload.events;
          for (const [j, v] of events.entries()) {
            if (
              v.type !== 'OrderChanged' ||
              v.order.status !== 'completed' ||
              this.completed.has(v.order.id)
            )
              continue;
            const o = v.order;
            this.completed.add(o.id);
            const buyer = o.buyerAccount?.kind === 'enterprise' ? undefined : o.buyerId;
            const seller = o.sellerAccount?.kind === 'enterprise' ? undefined : o.sellerId;
            const enterprise =
              o.sellerAccount?.kind === 'enterprise' ? o.sellerAccount.id : undefined;
            add(ref + '/payload/' + (auto ? 'commerce/' : '') + 'events/' + j, {
              kind: buyer ? 'buy' : 'sell',
              ...(buyer || seller ? { resident: (buyer ?? seller)! } : {}),
              ...(buyer && seller ? { other: seller } : {}),
              ...(enterprise ? { enterprise } : {}),
              ...(o.placeId ? { location: o.placeId } : {}),
              item: o.commodity,
              quantity: o.quantity,
              amount: o.total,
            });
          }
          break;
        }
        case 'PortTradeSettledV3': {
          const p = e.payload;
          if (p.actorId && !p.asEnterpriseId)
            add(ref, {
              kind: p.direction === 'import' ? 'buy' : 'sell',
              resident: p.actorId,
              item: p.commodity,
              quantity: p.quantity,
              amount: p.total,
            });
          break;
        }
        case 'ExternalTradeExecuted': {
          const p = e.payload;
          if ('agentId' in p.trader)
            add(ref, {
              kind: p.direction === 'import' ? 'buy' : 'sell',
              resident: p.trader.agentId,
              item: p.commodityName,
              quantity: p.quantity,
              amount: p.totalCurrency,
            });
          break;
        }
        case 'TradeExecuted': {
          const p = e.payload;
          if (!p.enterpriseId)
            add(ref, {
              kind: p.side,
              resident: p.agentId,
              item: p.commodityName,
              quantity: p.commodityQuantity,
              amount: p.currencyQuantity,
            });
          break;
        }
        case 'ResidentArrivedFromTown':
        case 'ResidentDepartedForTown': {
          const j = e.payload.journey;
          const home =
            e.type === 'ResidentArrivedFromTown' ? e.payload.residenceLocationId : undefined;
          add(ref, {
            kind: e.type === 'ResidentArrivedFromTown' ? 'enterTown' : 'leaveTown',
            resident: j.actorId,
            journey: j.journeyId,
            townFrom: j.fromTown,
            townTo: j.toTown,
            stay: j.mode === 'settle' ? 'settle' : 'sojourn',
            ...(home ? { location: home } : {}),
          });
          break;
        }
        case 'MigrantHoused': {
          add(ref, { kind: 'move', resident: e.payload.visitorId, location: e.payload.placeId });
          break;
        }
        case 'ResidentArrived':
          add(ref, {
            kind: 'enterTown',
            resident: e.payload.agentId,
            location: e.payload.initialState.locationId,
          });
          break;
        case 'AgentEmigrated':
          add(ref, { kind: 'leaveTown', resident: e.payload.agentId });
          break;
        case 'AgentDied':
          add(ref, { kind: 'death', resident: e.payload.agentId });
          break;
        case 'ResidentBorn':
          add(ref, { kind: 'birth', resident: e.payload.residentId });
          break;
        case 'NaturalizationRegistered': {
          const location = e.payload.residenceLocationId;
          add(ref, {
            kind: 'naturalize',
            resident: e.payload.residentId,
            ...(location ? { location } : {}),
          });
          break;
        }
        case 'AgentResidenceChanged': {
          const from = e.payload.previousResidenceLocationId;
          add(ref, {
            kind: 'move',
            resident: e.payload.agentId,
            location: e.payload.nextResidenceLocationId,
            ...(from ? { from } : {}),
          });
          break;
        }
        case 'LandGranted': {
          const g = e.payload.grant;
          add(ref, { kind: 'grant', resident: g.granteeId, parcel: g.parcelId, amount: g.price });
          break;
        }
        case 'DevelopmentPermitDecided': {
          const p = e.payload.permit;
          if (p.status === 'granted')
            add(ref, { kind: 'permit', resident: p.applicantId, parcel: p.parcelId });
          break;
        }
        case 'ConstructionStarted':
          add(ref, {
            kind: 'build',
            resident: e.payload.builderId,
            parcel: e.payload.parcelId,
            building: e.payload.buildingId,
          });
          break;
        case 'ConstructionCompleted': {
          const { ledger, createdLocation, builderId } = e.payload;
          const location = createdLocation?.locationId;
          if (location) this.parcels.set(location, ledger.parcelId);
          add(ref, {
            kind: 'complete',
            resident: builderId,
            parcel: ledger.parcelId,
            building: ledger.buildingId,
            ...(location ? { location } : {}),
          });
          break;
        }
        case 'EnterpriseFounded': {
          const p = e.payload;
          add(ref, {
            kind: 'open',
            resident: p.ownerAgentId,
            enterprise: p.enterpriseId,
            ...(p.placeId ? { location: p.placeId } : {}),
          });
          break;
        }
      }
    }
    for (const [i, s] of (record.inPersonStatements ?? []).entries())
      for (const [j, other] of s.recipientIds.entries())
        add(
          'inPersonStatements/' + i + '/recipientIds/' + j,
          { kind: 'talk', resident: s.speakerId, other, location: s.locationId },
          s.at,
        );
    return changed;
  }
}
