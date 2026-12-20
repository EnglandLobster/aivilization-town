/**
 * Commercial-freedom bridge for AI-Native runtime (`custom-venue-v1` + `bundles-v1`).
 *
 * Delegates all domain invariants to `@aivilization/commerce` and `@aivilization/world` handlers:
 * - Zero business-type whitelist: free-text service labels never affect physics.
 * - Real physical premises check (ownership or lease) derives seat capacity from floor area.
 * - General bounded recovery law (`venueSessionRecovery`) determines wellbeing/mood/energy/study
 *   deltas solely from building condition, comfort, and stay duration.
 * - Bundles and prepaid cards move goods and money via balanced `AccountingTransaction` entries
 *   with replay-proof redemptions and floor-cent pro-rata refunds.
 */
import {
  type BundleItem,
  type BundleParty,
  type CustomVenue,
  type CustomVenueTerms,
  type VenuePremisesHolding,
  type VenueRecovery,
} from '@aivilization/commerce';
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import {
  applyWorldEvent,
  builtStockLedgerOf,
  commerceFreedomStateOf,
  handleBookCustomVenue,
  handleBuyBundle,
  handleBuyPrepaidCard,
  handleOpenCustomVenue,
  handlePublishBundle,
  handleRedeemPrepaidCard,
  handleRefundPrepaidCard,
  propertyRegistryOf,
  type BundleCardOffer,
  type BundleTerms,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { parcelRightHolder } from '@aivilization/premises';
import { digest } from '../journal';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { yuanToCents } from '../aiNative/selfHeal';

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Canonical county-town defaults matching `COUNTY_V2B_CUSTOM_VENUE_TERMS`. */
export const DEFAULT_CUSTOM_VENUE_TERMS: CustomVenueTerms = {
  version: 'custom-venue-v1',
  areaPerSeat: 2.5,
  maximumSeats: 40,
  maximumStayMs: 4 * HOUR_MS,
  recoveryRatePerHour: 0.6,
  maximumRecovery: 12,
  comfortWeight: 1,
  conditionWeight: 1,
};

/** Canonical county-town defaults matching `COUNTY_V2B_BUNDLE_TERMS`. */
export const DEFAULT_BUNDLE_TERMS: BundleTerms = {
  version: 'bundles-v1',
  maxItems: 8,
  maxCardUses: 30,
  maxCardValidityMs: 180 * DAY_MS,
};

export function resolveVenueTerms(manifest: OpenSocietyManifest): CustomVenueTerms {
  return manifest.townDefinition?.w2b?.commerce?.customVenue ?? DEFAULT_CUSTOM_VENUE_TERMS;
}

export function resolveBundleTerms(manifest: OpenSocietyManifest): BundleTerms {
  return manifest.townDefinition?.w2b?.commerce?.bundles ?? DEFAULT_BUNDLE_TERMS;
}

export type CustomServicePolicyInput = {
  readonly serviceLabel: string;
  readonly priceCents: number;
  readonly durationMinutes: number;
  readonly premisesId?: string;
  readonly venueId?: string;
};

/** Parse optional `customService` / `customVenue` declaration inside `business.set_policy`. */
export function parseCustomServicePolicy(
  rawPolicy: Readonly<Record<string, unknown>>,
):
  | { readonly ok: true; readonly value: CustomServicePolicyInput | undefined }
  | { readonly ok: false; readonly reason: string } {
  const raw = rawPolicy.customService ?? rawPolicy.customVenue;
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'custom-venue:invalid-policy-shape' };
  }
  const rec = raw as Readonly<Record<string, unknown>>;
  const label =
    typeof rec.serviceLabel === 'string' && rec.serviceLabel.trim() !== ''
      ? rec.serviceLabel.trim()
      : typeof rec.name === 'string' && rec.name.trim() !== ''
        ? rec.name.trim()
        : undefined;
  if (label === undefined) {
    return { ok: false, reason: 'custom-venue:service-label-required' };
  }
  const priceRaw =
    typeof rec.priceYuan === 'number'
      ? rec.priceYuan
      : typeof rec.unitPriceYuan === 'number'
        ? rec.unitPriceYuan
        : undefined;
  const priceCents = yuanToCents(priceRaw, { allowZero: true });
  if (priceCents === undefined) {
    return { ok: false, reason: 'custom-venue:invalid-price' };
  }
  const durationMinutes =
    typeof rec.durationMinutes === 'number' && Number.isFinite(rec.durationMinutes)
      ? Math.max(15, Math.min(240, Math.round(rec.durationMinutes)))
      : 60;
  const premisesId =
    typeof rec.premisesId === 'string' && rec.premisesId.trim() !== ''
      ? rec.premisesId.trim()
      : undefined;
  const venueId =
    typeof rec.venueId === 'string' && rec.venueId.trim() !== '' ? rec.venueId.trim() : undefined;
  return {
    ok: true,
    value: {
      serviceLabel: label,
      priceCents,
      durationMinutes,
      ...(premisesId === undefined ? {} : { premisesId }),
      ...(venueId === undefined ? {} : { venueId }),
    },
  };
}

export type ResolvedBundleSellSpec = {
  readonly kind: 'bundle' | 'card';
  readonly bundleId?: string;
  readonly items: readonly BundleItem[];
  readonly serviceText: string;
  readonly priceCents?: number;
  readonly card?: {
    readonly totalUses: number;
    readonly priceCents: number;
    readonly validityDays: number;
  };
};

/**
 * Parse structured bundle or prepaid-card offer metadata from `trade.sell`'s `note` (JSON) when
 * a seller declares a multi-item bundle or prepaid use-card.
 */
export function parseBundleSellNote(note: string | undefined): ResolvedBundleSellSpec | undefined {
  if (note === undefined) return undefined;
  const trimmed = note.trim();
  if (!trimmed.startsWith('{')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const rec = parsed as Readonly<Record<string, unknown>>;
  if (rec.kind !== 'bundle' && rec.kind !== 'card') return undefined;
  const rawItems = Array.isArray(rec.items) ? rec.items : [];
  const items: BundleItem[] = [];
  for (const entry of rawItems) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Readonly<Record<string, unknown>>;
    const commodity =
      typeof item.commodity === 'string' && item.commodity.trim() !== ''
        ? item.commodity.trim()
        : undefined;
    const qty =
      typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity > 0
        ? item.quantity
        : undefined;
    if (commodity !== undefined && qty !== undefined) {
      items.push({ commodity, quantity: qty });
    }
  }
  const serviceText = typeof rec.serviceText === 'string' ? rec.serviceText.trim() : '';
  const bundleId =
    typeof rec.bundleId === 'string' && rec.bundleId.trim() !== ''
      ? rec.bundleId.trim()
      : undefined;
  const priceCents = typeof rec.priceYuan === 'number' ? yuanToCents(rec.priceYuan) : undefined;
  let card: ResolvedBundleSellSpec['card'];
  const rawCard = rec.card;
  if (rawCard !== null && typeof rawCard === 'object' && !Array.isArray(rawCard)) {
    const c = rawCard as Readonly<Record<string, unknown>>;
    const totalUses =
      typeof c.uses === 'number' && Number.isSafeInteger(c.uses) && c.uses >= 1
        ? c.uses
        : typeof c.totalUses === 'number' && Number.isSafeInteger(c.totalUses) && c.totalUses >= 1
          ? c.totalUses
          : undefined;
    const cardPriceCents = typeof c.priceYuan === 'number' ? yuanToCents(c.priceYuan) : undefined;
    const validityDays =
      typeof c.validDays === 'number' && Number.isFinite(c.validDays) && c.validDays >= 1
        ? Math.round(c.validDays)
        : 30;
    if (totalUses !== undefined && cardPriceCents !== undefined) {
      card = { totalUses, priceCents: cardPriceCents, validityDays };
    }
  }
  return {
    kind: rec.kind,
    ...(bundleId === undefined ? {} : { bundleId }),
    items,
    serviceText,
    ...(priceCents === undefined ? {} : { priceCents }),
    ...(card === undefined ? {} : { card }),
  };
}

function buildingMetricsForParcel(
  world: WorldProjection,
  parcelId: string,
): { readonly floorArea?: number; readonly condition: number; readonly comfort: number } {
  const buildings = Object.values(builtStockLedgerOf(world)?.buildings ?? {});
  const building = buildings.find((candidate) => candidate.parcelId === parcelId) as
    | {
        readonly floorArea?: number;
        readonly floorAreaM2?: number;
        readonly condition?: number;
        readonly comfort?: number;
      }
    | undefined;
  const conditionRaw = building?.condition;
  const condition =
    typeof conditionRaw === 'number' && Number.isFinite(conditionRaw)
      ? Math.min(1, Math.max(0, conditionRaw))
      : 1;
  const comfortRaw = building?.comfort;
  const comfort =
    typeof comfortRaw === 'number' && Number.isFinite(comfortRaw)
      ? Math.min(1, Math.max(0, comfortRaw))
      : 0.5;
  const floorArea = building?.floorArea ?? building?.floorAreaM2;
  return {
    ...(typeof floorArea === 'number' && Number.isFinite(floorArea) && floorArea > 0
      ? { floorArea }
      : {}),
    condition,
    comfort,
  };
}

/**
 * Resolve real premises held (owned or leased) by an actor or their enterprise.
 * Supports `w1.leases`, `propertyRegistry` ownership/use-right, and founded enterprise parcels.
 */
export function resolveEnterprisePremisesHolding(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly enterpriseId: string;
  readonly explicitPremisesId?: string;
}):
  | { readonly ok: true; readonly holding: VenuePremisesHolding; readonly payee: BundleParty }
  | { readonly ok: false; readonly reason: string } {
  const { state, manifest, actorId, enterpriseId, explicitPremisesId } = input;
  const world = state.world;
  const ent = world.enterprises[enterpriseId];
  if (ent === undefined || ent.status === 'closed') {
    return { ok: false, reason: 'custom-venue:unknown-enterprise' };
  }
  if (ent.ownerAgentId !== actorId) {
    return { ok: false, reason: 'custom-venue:not-enterprise-owner' };
  }
  const payee: BundleParty = { kind: 'enterprise', id: enterpriseId };

  // Candidate parcel IDs in strict priority order.
  const defParcels =
    manifest.townDefinition?.w3?.landGrant?.parcels ??
    manifest.townDefinition?.w1?.land.parcels ??
    [];
  const ledger = state.w1?.leases;
  const registry = propertyRegistryOf(world);
  const candidateParcelIds: string[] = [];
  if (explicitPremisesId !== undefined) {
    candidateParcelIds.push(explicitPremisesId);
  } else {
    candidateParcelIds.push(`parcel-e-${enterpriseId}`);
    if (ledger !== undefined) {
      for (const [parcelId, leaseId] of Object.entries(ledger.currentLeaseByParcel)) {
        const lessee = ledger.leases[leaseId]?.lesseeId;
        if (lessee === enterpriseId || lessee === actorId) {
          candidateParcelIds.push(parcelId);
        }
      }
    }
    for (const rec of Object.values(registry.records)) {
      if (rec.holderId === enterpriseId || rec.holderId === actorId) {
        candidateParcelIds.push(rec.parcelId);
      }
    }
  }

  for (const candidateParcelId of [...new Set(candidateParcelIds)]) {
    // 1. W1 lease ledger check.
    const leasedParcel = ledger?.parcels[candidateParcelId];
    if (ledger !== undefined && leasedParcel !== undefined) {
      const leaseId = ledger.currentLeaseByParcel[candidateParcelId];
      const lessee = leaseId === undefined ? undefined : ledger.leases[leaseId]?.lesseeId;
      if (lessee === actorId || lessee === enterpriseId) {
        const metrics = buildingMetricsForParcel(world, candidateParcelId);
        return {
          ok: true,
          holding: {
            premisesId: candidateParcelId,
            ownerId: leasedParcel.owner,
            tenantId: actorId,
            floorArea: metrics.floorArea ?? leasedParcel.areaSqm,
            condition: metrics.condition,
            comfort: metrics.comfort,
          },
          payee,
        };
      }
    }

    // 2. W3 property registry building-title / use-right check.
    const propOwner = parcelRightHolder(registry, candidateParcelId, 'building-title');
    const propUser = parcelRightHolder(registry, candidateParcelId, 'use-right');
    const holdsProperty =
      propOwner === actorId ||
      propOwner === enterpriseId ||
      propUser === actorId ||
      propUser === enterpriseId;
    const defParcel = defParcels.find((p) => p.parcelId === candidateParcelId);
    if (holdsProperty) {
      const metrics = buildingMetricsForParcel(world, candidateParcelId);
      const floorArea = metrics.floorArea ?? defParcel?.areaSqm ?? 0;
      if (floorArea <= 0) {
        return { ok: false, reason: 'custom-venue:premises-too-small' };
      }
      return {
        ok: true,
        holding: {
          premisesId: candidateParcelId,
          ownerId: propOwner ?? actorId,
          tenantId: actorId,
          floorArea,
          condition: metrics.condition,
          comfort: metrics.comfort,
        },
        payee,
      };
    }

    // 3. Enterprise founded on a real definition parcel (e.g., county-g2 opening shops/venues).
    if (defParcel !== undefined && ent.placeId !== undefined) {
      const metrics = buildingMetricsForParcel(world, defParcel.parcelId);
      return {
        ok: true,
        holding: {
          premisesId: defParcel.parcelId,
          ownerId: actorId,
          tenantId: actorId,
          floorArea: metrics.floorArea ?? defParcel.areaSqm,
          condition: metrics.condition,
          comfort: metrics.comfort,
        },
        payee,
      };
    }
  }

  return { ok: false, reason: 'custom-venue:premises-not-held' };
}

/** Deterministic bounded venue ID slug tied to enterprise + service label. */
export function customVenueIdFor(enterpriseId: string, serviceLabel: string): string {
  const hash = digest([enterpriseId, serviceLabel]).slice(0, 8);
  return `venue-${enterpriseId}-${hash}`;
}

export function planOpenCustomVenue(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly workingWorld: WorldProjection;
  readonly actorId: string;
  readonly enterpriseId: string;
  readonly spec: CustomServicePolicyInput;
  readonly requestId: string;
  readonly nextSequence: number;
}):
  | {
      readonly status: 'accepted';
      readonly events: readonly WorldEvent[];
      readonly venue: CustomVenue;
    }
  | { readonly status: 'rejected'; readonly reason: string } {
  const held = resolveEnterprisePremisesHolding({
    state: input.state,
    manifest: input.manifest,
    actorId: input.actorId,
    enterpriseId: input.enterpriseId,
    ...(input.spec.premisesId === undefined ? {} : { explicitPremisesId: input.spec.premisesId }),
  });
  if (!held.ok) return { status: 'rejected', reason: held.reason };
  const terms = resolveVenueTerms(input.manifest);
  const venueId =
    input.spec.venueId ?? customVenueIdFor(input.enterpriseId, input.spec.serviceLabel);
  const existing = commerceFreedomStateOf(input.workingWorld)?.venues.venues[venueId];
  if (existing !== undefined) {
    return { status: 'accepted', events: [], venue: existing };
  }
  const handled = handleOpenCustomVenue({
    command: {
      id: input.requestId,
      simulationId: input.manifest.simulationId,
      issuedAt: input.workingWorld.clock.now,
      actorId: input.actorId,
      payload: {
        venueId,
        premisesId: held.holding.premisesId,
        serviceLabel: input.spec.serviceLabel,
        unitPrice: input.spec.priceCents,
      },
    },
    projection: input.workingWorld,
    terms,
    holding: held.holding,
    payee: held.payee,
    nextSequence: input.nextSequence,
  });
  if (handled.status !== 'accepted') return handled;
  const venue = commerceFreedomStateOf(
    handled.events.reduce((w, ev) => applyWorldEvent(w, ev), input.workingWorld),
  )?.venues.venues[venueId];
  if (venue === undefined) {
    return { status: 'rejected', reason: 'custom-venue:failed-to-apply' };
  }
  return { status: 'accepted', events: handled.events, venue };
}

/**
 * Emit real, replay-safe wellbeing / mood / energy / study events strictly from the physical
 * `VenueRecovery` output (service label never enters the math).
 */
export function buildPhysicalRecoveryEvents(input: {
  readonly world: WorldProjection;
  readonly simulationId: string;
  readonly commandId: string;
  readonly actorId: string;
  readonly recovery: VenueRecovery;
  readonly mode: 'consume' | 'play' | 'study' | 'buy';
  readonly nextSequence: number;
  readonly moodPolicyVersion?: string;
  readonly wellbeingPolicyVersion?: string;
}): readonly WorldEvent[] {
  const { world, simulationId, commandId, actorId, recovery, mode } = input;
  const agent = world.agents[actorId];
  if (agent === undefined) return [];
  const at = world.clock.now;
  const events: WorldEvent[] = [];
  let seq = input.nextSequence;

  // 1. Fatigue relief restores physical energy (clamped to [0, 100]).
  if (recovery.fatigueRelief > 0 && agent.physiology.energy < 100) {
    const nextEnergy = Math.min(100, agent.physiology.energy + recovery.fatigueRelief);
    if (nextEnergy > agent.physiology.energy) {
      events.push(
        createEventEnvelope({
          id: `${commandId}:venue-energy`,
          simulationId,
          commandId,
          type: 'PhysiologyChanged',
          occurredAt: at,
          sequence: seq++,
          payload: {
            agentId: asAgentId(actorId),
            previous: { ...agent.physiology },
            next: { ...agent.physiology, energy: nextEnergy },
            reason: 'custom-venue-session',
          },
        }),
      );
    }
  }

  // 2. Wellbeing delta (when town tracks wellbeing on the agent).
  if (recovery.wellbeingDelta > 0) {
    const previous = agent.wellbeing ?? 50;
    const next = Math.min(100, Math.max(0, previous + recovery.wellbeingDelta));
    if (next > previous) {
      events.push(
        createEventEnvelope({
          id: `${commandId}:venue-wellbeing`,
          simulationId,
          commandId,
          type: 'WellbeingChanged',
          occurredAt: at,
          sequence: seq++,
          payload: {
            agentId: asAgentId(actorId),
            previous,
            next,
            target: next,
            policyVersion: input.wellbeingPolicyVersion ?? 'wellbeing-v1',
            settledAt: at,
            reason: 'time-settlement' as const,
          },
        }),
      );
    }
  }

  // 3. Mood delta (when `moodByAgent` is active on this town/agent).
  const existingMood = world.moodByAgent?.[actorId];
  if (
    recovery.moodDelta > 0 &&
    (existingMood !== undefined || input.moodPolicyVersion !== undefined)
  ) {
    const priorMood = existingMood?.mood ?? 50;
    const priorStress = existingMood?.stress ?? 20;
    const nextMood = Math.min(100, Math.max(0, priorMood + recovery.moodDelta));
    const nextStress = Math.min(100, Math.max(0, priorStress - recovery.moodDelta / 2));
    if (nextMood !== priorMood || nextStress !== priorStress) {
      events.push(
        createEventEnvelope({
          id: `${commandId}:venue-mood`,
          simulationId,
          commandId,
          type: 'MoodChanged',
          occurredAt: at,
          sequence: seq++,
          payload: {
            agentId: asAgentId(actorId),
            previous: { mood: priorMood, stress: priorStress },
            next: { mood: nextMood, stress: nextStress },
            target: { mood: nextMood, stress: nextStress },
            recentLaborMs: existingMood?.recentLaborMs ?? 0,
            laborBuckets: existingMood?.laborBuckets ?? [],
            moodSettledAt: existingMood?.moodSettledAt ?? at,
            policyVersion: input.moodPolicyVersion ?? 'resident-mood-v1',
            settledAt: at,
            reason: 'time-settlement' as const,
          },
        }),
      );
    }
  }

  // 4. Education score gain ONLY when attending with `mode === 'study'`, strictly from physical
  //    recovery (duration × condition × comfort), using reason `'custom-venue-session'` so it
  //    never collides with `residentStudy` elapsed-study guards.
  if (mode === 'study' && recovery.wellbeingDelta > 0) {
    const prevScore = agent.educationScore ?? 0;
    const deltaScore = Math.round(recovery.wellbeingDelta * 10) / 100;
    const nextScore = Math.round((prevScore + deltaScore) * 1000) / 1000;
    if (nextScore > prevScore) {
      events.push(
        createEventEnvelope({
          id: `${commandId}:venue-study`,
          simulationId,
          commandId,
          type: 'EducationChanged',
          occurredAt: at,
          sequence: seq++,
          payload: {
            agentId: asAgentId(actorId),
            previousEducationScore: prevScore,
            nextEducationScore: nextScore,
            reason: 'custom-venue-session',
          },
        }),
      );
    }
  }

  return events;
}

export function planBookCustomVenue(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly venueId: string;
  readonly stayMinutes?: number;
  readonly seat?: number;
  readonly mode: 'consume' | 'play' | 'study' | 'buy';
  readonly requestId: string;
  readonly moodPolicyVersion?: string;
  readonly wellbeingPolicyVersion?: string;
}):
  | {
      readonly status: 'accepted';
      readonly events: readonly WorldEvent[];
      readonly seat: number;
      readonly priceCents: number;
      readonly recovery: VenueRecovery;
      readonly venueLabel: string;
    }
  | { readonly status: 'rejected'; readonly reason: string } {
  const world = input.state.world;
  const freedom = commerceFreedomStateOf(world);
  const venue = freedom?.venues.venues[input.venueId];
  if (freedom === undefined || venue === undefined) {
    return { status: 'rejected', reason: 'custom-venue:unknown-venue' };
  }
  const terms = resolveVenueTerms(input.manifest);
  const minutes = Math.max(1, Math.round(input.stayMinutes ?? 60));
  const stayMs = Math.min(terms.maximumStayMs, minutes * MINUTE_MS);
  const at = world.clock.now;
  const taken = new Set(
    (freedom.venues.bookings[venue.venueId] ?? [])
      .filter((b) => b.slotStart < at + stayMs && at < b.slotStart + b.stayMs)
      .map((b) => b.seat),
  );
  let seat = input.seat;
  if (seat === undefined) {
    for (let candidate = 1; candidate <= venue.capacity; candidate += 1) {
      if (!taken.has(candidate)) {
        seat = candidate;
        break;
      }
    }
  }
  if (seat === undefined) return { status: 'rejected', reason: 'custom-venue:venue-full' };
  const metrics = buildingMetricsForParcel(world, venue.premisesId);
  const bookingId = `vbook-${digest([input.actorId, input.requestId, venue.venueId]).slice(0, 10)}`;
  const handled = handleBookCustomVenue({
    command: {
      id: input.requestId,
      simulationId: input.manifest.simulationId,
      issuedAt: at,
      actorId: input.actorId,
      payload: { bookingId, venueId: venue.venueId, seat, stayMs },
    },
    projection: world,
    terms,
    buildingCondition: metrics.condition,
    comfort: metrics.comfort,
    nextSequence: input.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return handled;
  const bookedEvent = handled.events[0] as Extract<
    WorldEvent,
    { type: 'CustomVenueSessionBooked' }
  >;
  const recovery = bookedEvent.payload.recovery;
  const afterBooking = handled.events.reduce((w, ev) => applyWorldEvent(w, ev), world);
  const recoveryEvents = buildPhysicalRecoveryEvents({
    world: afterBooking,
    simulationId: input.manifest.simulationId,
    commandId: input.requestId,
    actorId: input.actorId,
    recovery,
    mode: input.mode,
    nextSequence: input.state.worldSequence + 1 + handled.events.length,
    ...(input.moodPolicyVersion === undefined
      ? {}
      : { moodPolicyVersion: input.moodPolicyVersion }),
    ...(input.wellbeingPolicyVersion === undefined
      ? {}
      : { wellbeingPolicyVersion: input.wellbeingPolicyVersion }),
  });
  return {
    status: 'accepted',
    events: [...handled.events, ...recoveryEvents],
    seat,
    priceCents: venue.unitPrice,
    recovery,
    venueLabel: venue.serviceLabel,
  };
}

export function planPublishBundle(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly enterpriseId?: string;
  readonly bundleId?: string;
  readonly items: readonly BundleItem[];
  readonly serviceText: string;
  readonly priceCents: number;
  readonly card?: {
    readonly totalUses: number;
    readonly priceCents: number;
    readonly validityDays: number;
  };
  readonly requestId: string;
}):
  | {
      readonly status: 'accepted';
      readonly events: readonly WorldEvent[];
      readonly bundleId: string;
    }
  | { readonly status: 'rejected'; readonly reason: string } {
  const world = input.state.world;
  let seller: BundleParty = { kind: 'agent', id: input.actorId };
  if (input.enterpriseId !== undefined) {
    const ent = world.enterprises[input.enterpriseId];
    if (ent === undefined || ent.status === 'closed') {
      return { status: 'rejected', reason: 'bundle:unknown-enterprise' };
    }
    if (ent.ownerAgentId !== input.actorId) {
      return { status: 'rejected', reason: 'bundle:not-enterprise-owner' };
    }
    seller = { kind: 'enterprise', id: input.enterpriseId };
  }
  const terms = resolveBundleTerms(input.manifest);
  const bundleId =
    input.bundleId ??
    `bundle-${digest([input.actorId, input.requestId, input.serviceText]).slice(0, 10)}`;
  const card: BundleCardOffer | undefined =
    input.card === undefined
      ? undefined
      : {
          totalUses: input.card.totalUses,
          price: input.card.priceCents,
          validityMs: input.card.validityDays * DAY_MS,
        };
  const handled = handlePublishBundle({
    command: {
      id: input.requestId,
      simulationId: input.manifest.simulationId,
      issuedAt: world.clock.now,
      actorId: input.actorId,
      payload: {
        bundleId,
        items: input.items,
        serviceText: input.serviceText,
        price: input.priceCents,
        ...(card === undefined ? {} : { card }),
      },
    },
    projection: world,
    terms,
    seller,
    nextSequence: input.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return handled;
  return { status: 'accepted', events: handled.events, bundleId };
}

export function planBuyBundle(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly bundleId: string;
  readonly quantity: number;
  readonly requestId: string;
}) {
  return handleBuyBundle({
    command: {
      id: input.requestId,
      simulationId: input.manifest.simulationId,
      issuedAt: input.state.world.clock.now,
      actorId: input.actorId,
      payload: {
        bundleId: input.bundleId,
        quantity: Math.max(1, Math.round(input.quantity)),
      },
    },
    projection: input.state.world,
    nextSequence: input.state.worldSequence + 1,
  });
}

export function planBuyPrepaidCard(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly bundleId: string;
  readonly requestId: string;
}):
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[]; readonly cardId: string }
  | { readonly status: 'rejected'; readonly reason: string } {
  const cardId = `card-${digest([input.actorId, input.requestId, input.bundleId]).slice(0, 10)}`;
  const handled = handleBuyPrepaidCard({
    command: {
      id: input.requestId,
      simulationId: input.manifest.simulationId,
      issuedAt: input.state.world.clock.now,
      actorId: input.actorId,
      payload: { cardId, bundleId: input.bundleId },
    },
    projection: input.state.world,
    nextSequence: input.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return handled;
  return { status: 'accepted', events: handled.events, cardId };
}

export function planRedeemPrepaidCard(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly cardId: string;
  readonly uses: number;
  readonly requestId: string;
}) {
  return handleRedeemPrepaidCard({
    command: {
      id: input.requestId,
      simulationId: input.manifest.simulationId,
      issuedAt: input.state.world.clock.now,
      actorId: input.actorId,
      payload: {
        cardId: input.cardId,
        uses: Math.max(1, Math.round(input.uses)),
        redemptionId: `rdm-${digest([input.actorId, input.requestId, input.cardId]).slice(0, 10)}`,
      },
    },
    projection: input.state.world,
    nextSequence: input.state.worldSequence + 1,
  });
}

export function planRefundPrepaidCard(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly actorId: string;
  readonly cardId: string;
  readonly requestId: string;
}) {
  return handleRefundPrepaidCard({
    command: {
      id: input.requestId,
      simulationId: input.manifest.simulationId,
      issuedAt: input.state.world.clock.now,
      actorId: input.actorId,
      payload: { cardId: input.cardId },
    },
    projection: input.state.world,
    nextSequence: input.state.worldSequence + 1,
  });
}
