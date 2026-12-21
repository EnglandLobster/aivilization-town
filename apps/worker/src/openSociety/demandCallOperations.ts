/**
 * Industry S4 demand-call operations: publish, offer, accept, decline, withdraw, cancel and read.
 * The pure decisions live in `@aivilization/commerce` and the world facts in
 * `@aivilization/world`; this adapter authenticates the acting resident/enterprise/public
 * office, checks a supplier commitment's batch profile against the use requirement, and on
 * acceptance creates an ordinary `agreements-v1` agreement in the same commit.
 */
import {
  applyAgreementEvents,
  proposeAgreement,
  respondToAgreement,
  type AgreementLeg,
} from '@aivilization/agreements';
import { assertServiceEffect, type ServiceEffect } from '@aivilization/services';
import {
  DEMAND_CALL_VERSION,
  effectiveDemandCallStatus,
  demandCallRemaining,
  type DemandAcceptance,
  type DemandAccount,
  type DemandBudget,
  type DemandCall,
  type DemandOffer,
  type DemandOfferCommitment,
} from '@aivilization/commerce';
import type { Requirement, RequirementConstraint } from '@aivilization/industry';
import { assertRequirement } from '@aivilization/industry';
import { enterpriseMayOperate } from '@aivilization/enterprise';
import {
  demandCallStateOf,
  handleDemandCallCancel,
  handleDemandCallPublish,
  handleDemandOfferAccept,
  handleDemandOfferDecline,
  handleDemandOfferSubmit,
  handleDemandOfferWithdraw,
  type TownDefinition,
} from '@aivilization/world';
import { agreementRulesOf, townRepresentativeOf } from './agreements/agreementPolicy';
import { nextAgreementId } from './agreements/agreementIds';
import { performAgreedAct } from './agreements/actPort';
import { mergeStepEffects, settleLegs } from './agreements/settlement';
import {
  DEMAND_CALL_FEATURE_OPERATION_KEYS,
  type DemandCallFeatureOperation,
} from './demandCallOperationCatalog';
import {
  sequenced,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from './featureOperations';
import type { OpenSocietyEffects } from './types';
import { readQuantity, readTime, timeText, yuanText } from './units/humanUnits';
import { residentIdentity } from './residentIdentity';
import {
  demandCallBriefLine,
  definitionWordsOf,
  demandCallPublisherName,
} from './demandCalls/brief';
import {
  demandCallPublisherParty,
  demandOfferSupplierParty,
  matchDemandCallRecipients,
  profileMeetsRequirement,
} from './demandCalls/matching';
import { enabledIndustryFeaturesOf } from './manifestFeatures';

const refuse = (reason: string): FeatureOperationOutcome => ({ kind: 'refused', reason });
const read = (data: unknown): FeatureOperationOutcome => ({ kind: 'read', data });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

function dayLengthOfManifest(context: FeatureOperationContext): number {
  const calendar = context.manifest.worldPolicies.calendar as
    | { readonly dayLengthMs?: number }
    | undefined;
  return calendar?.dayLengthMs ?? context.manifest.rhythm?.dayLengthMs ?? 86_400_000;
}

function requesterLocation(context: FeatureOperationContext): string | undefined {
  const locationId = context.state.world.agents[context.actorId]?.locationId;
  return typeof locationId === 'string' ? locationId : undefined;
}

/** A menu-friendly purpose text parsed into a use requirement; structured requirement passes through. */
function requirementFromPurpose(
  definition: TownDefinition | undefined,
  text: string,
  quantity: number,
): Requirement | undefined {
  const seedPoints = definition?.industry?.useSpace.points ?? [];
  const matchedPoint = [...seedPoints]
    .filter((point) => text.includes(point.definitionId))
    .sort((left, right) => right.definitionId.length - left.definitionId.length)[0];
  const constraints: RequirementConstraint[] = [];
  const add = (dimensionId: string, min: number) => {
    const existingIndex = constraints.findIndex(
      (constraint) => constraint.dimensionId === dimensionId,
    );
    if (existingIndex < 0) constraints.push({ dimensionId, min });
    else if (min > constraints[existingIndex]!.min)
      constraints[existingIndex] = { dimensionId, min };
  };
  if (matchedPoint !== undefined) {
    const dimensions = definition?.industry?.useSpace.dimensions ?? [];
    for (const dimension of dimensions) {
      if (dimension.category === 'material') continue;
      const value = matchedPoint.coordinates[dimension.id];
      if (value === undefined || value < 0.4) continue;
      add(dimension.id, Math.round(value * 0.8 * 1000) / 1000);
    }
  }
  if (/盖房|建房|建材|砖|水泥|结实/u.test(text)) {
    add('strength', 0.7);
    add('durability', 0.75);
  }
  if (/吃|顶饿|粮食|饱|食物/u.test(text)) add('nutrition', 10);
  if (/暖|穿|衣|鞋/u.test(text)) add('warmth', 0.5);
  if (/好用|日用|家具|家电/u.test(text)) add('utility', 0.2);
  if (/纯净|干净|药|洗/u.test(text)) add('purity', 0.6);
  if (/燃料|能烧|柴油|能源/u.test(text)) add('energy', 1);
  if (/工具|加工|切割/u.test(text)) add('cap.cut', 0.4);
  if (constraints.length === 0) add('utility', 0.1);
  const requirement: Requirement = {
    quantity,
    constraints,
  };
  try {
    assertRequirement(requirement);
  } catch {
    return undefined;
  }
  return requirement;
}

function requirementFromPayload(
  context: FeatureOperationContext,
  p: Readonly<Record<string, unknown>>,
  quantity: number,
): Requirement | undefined {
  if (p['requirement'] !== undefined) {
    if (!isRecord(p['requirement'])) return undefined;
    const raw = { ...p['requirement'], quantity } as unknown;
    try {
      assertRequirement(raw);
    } catch {
      return undefined;
    }
    return raw;
  }
  if (typeof p['purpose'] === 'string' && p['purpose'].trim() !== '')
    return requirementFromPurpose(context.definition, p['purpose'], quantity);
  if (typeof p['requirementText'] === 'string' && p['requirementText'].trim() !== '')
    return requirementFromPurpose(context.definition, p['requirementText'], quantity);
  return undefined;
}

function timeFromPayload(
  context: FeatureOperationContext,
  value: unknown,
  fallback?: number,
): number | undefined {
  if (value === undefined && fallback !== undefined) return fallback;
  return readTime(value, context.state.world.clock.now, dayLengthOfManifest(context));
}

function budgetOf(raw: unknown): DemandBudget | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) return undefined;
  const maxTotalCents = raw['maxTotalCents'];
  const maxUnitCents = raw['maxUnitCents'];
  const paymentTerms = raw['paymentTerms'];
  if (
    maxTotalCents !== undefined &&
    (typeof maxTotalCents !== 'number' || !Number.isSafeInteger(maxTotalCents) || maxTotalCents < 0)
  )
    return undefined;
  if (
    maxUnitCents !== undefined &&
    (typeof maxUnitCents !== 'number' || !Number.isSafeInteger(maxUnitCents) || maxUnitCents < 0)
  )
    return undefined;
  if (paymentTerms !== undefined && !isName(paymentTerms)) return undefined;
  return {
    ...(maxTotalCents === undefined ? {} : { maxTotalCents: maxTotalCents }),
    ...(maxUnitCents === undefined ? {} : { maxUnitCents: maxUnitCents }),
    ...(paymentTerms === undefined ? {} : { paymentTerms: paymentTerms }),
  };
}

function resolvePublishAccount(
  context: FeatureOperationContext,
  p: Readonly<Record<string, unknown>>,
): { readonly publisherId: string; readonly publisherAccount?: DemandAccount } | string {
  if (p['asPublic'] === true) {
    if (townRepresentativeOf(context.state.world) !== context.actorId)
      return 'demand:not-public-representative';
    return {
      publisherId: context.actorId,
      publisherAccount: { kind: 'public', id: 'public' },
    };
  }
  if (p['asEnterpriseId'] !== undefined) {
    if (!isName(p['asEnterpriseId'])) return 'demand:enterprise-id';
    const enterprise = context.state.world.enterprises[p['asEnterpriseId']];
    if (enterprise === undefined || enterprise.status !== 'active')
      return 'demand:unknown-enterprise';
    if (!enterpriseMayOperate(enterprise, context.actorId, 'trade'))
      return 'demand:not-authorized-for-enterprise';
    return {
      publisherId: context.actorId,
      publisherAccount: { kind: 'enterprise', id: enterprise.enterpriseId },
    };
  }
  return { publisherId: context.actorId };
}

function mayActForPublisher(context: FeatureOperationContext, call: DemandCall): boolean {
  if (call.publisherAccount?.kind === 'public')
    return townRepresentativeOf(context.state.world) === context.actorId;
  if (call.publisherAccount?.kind === 'enterprise') {
    const enterprise = context.state.world.enterprises[call.publisherAccount.id];
    return (
      enterprise !== undefined &&
      enterprise.status === 'active' &&
      enterpriseMayOperate(enterprise, context.actorId, 'trade')
    );
  }
  return call.publisherId === context.actorId;
}

function resolveOfferAccount(
  context: FeatureOperationContext,
  p: Readonly<Record<string, unknown>>,
): { readonly supplierId: string; readonly supplierAccount?: DemandAccount } | string {
  if (p['asPublic'] === true) {
    if (townRepresentativeOf(context.state.world) !== context.actorId)
      return 'demand:not-public-representative';
    return { supplierId: context.actorId, supplierAccount: { kind: 'public', id: 'public' } };
  }
  if (p['asEnterpriseId'] !== undefined) {
    if (!isName(p['asEnterpriseId'])) return 'demand:enterprise-id';
    const enterprise = context.state.world.enterprises[p['asEnterpriseId']];
    if (enterprise === undefined || enterprise.status !== 'active')
      return 'demand:unknown-enterprise';
    if (!enterpriseMayOperate(enterprise, context.actorId, 'trade'))
      return 'demand:not-authorized-for-enterprise';
    return {
      supplierId: context.actorId,
      supplierAccount: { kind: 'enterprise', id: enterprise.enterpriseId },
    };
  }
  return { supplierId: context.actorId };
}

function commitmentOf(
  raw: unknown,
  call: DemandCall,
  context: FeatureOperationContext,
):
  | {
      readonly commitment: DemandOfferCommitment;
      readonly coordinates?: Readonly<Record<string, number>>;
    }
  | string {
  if (!isRecord(raw)) return 'demand:commitment';
  if (raw['kind'] === 'service') {
    if (call.serviceEffect === undefined) return 'demand:call-is-not-service';
    const effectRaw = raw['effect'] ?? call.serviceEffect;
    if (!isRecord(effectRaw)) return 'demand:service-effect';
    let effect: ServiceEffect;
    try {
      effect = effectRaw as unknown as ServiceEffect;
      assertServiceEffect(effect);
    } catch (error) {
      return `demand:service-effect:${error instanceof Error ? error.message : 'invalid'}`;
    }
    const effectKind = isName(raw['effectKind']) ? raw['effectKind'] : effect.kind;
    if (effectKind !== call.serviceEffect.kind || effect.kind !== call.serviceEffect.kind)
      return 'demand:effect-kind-mismatch';
    return {
      commitment: {
        kind: 'service',
        effectKind: effect.kind,
        effect: structuredClone(effect),
      },
    };
  }
  if (raw['kind'] !== 'goods') return 'demand:commitment-kind';
  if (call.serviceEffect !== undefined) return 'demand:service-call-needs-service-offer';
  const definitionId = raw['definitionId'];
  if (!isName(definitionId)) return 'demand:goods-definition-required';
  const point = context.definition?.industry?.useSpace.points.find(
    (candidate) => candidate.definitionId === definitionId,
  );
  let coordinates: Readonly<Record<string, number>> | undefined;
  if (raw['coordinates'] !== undefined) {
    if (!isRecord(raw['coordinates'])) return 'demand:commitment-coordinates';
    const parsed: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw['coordinates'])) {
      if (!isName(key) || typeof value !== 'number' || !Number.isFinite(value))
        return 'demand:commitment-coordinates';
      parsed[key] = value;
    }
    coordinates = parsed;
  }
  if (point !== undefined) {
    // A seed good's actual batch profile is the definition's use-space point, never a claim.
    if (
      coordinates !== undefined &&
      Object.entries(point.coordinates).some(
        ([key, value]) => Math.abs((coordinates![key] ?? Number.NaN) - value) > 1e-6,
      )
    )
      return 'demand:commitment-profile-mismatch';
    coordinates = point.coordinates;
  }
  if (coordinates === undefined) return 'demand:goods-profile-unknown';
  if (!profileMeetsRequirement(call.requirement, definitionId, coordinates))
    return 'demand:commitment-not-matching';
  return {
    commitment: {
      kind: 'goods',
      definitionId,
      coordinates: { ...coordinates },
    },
    coordinates,
  };
}

function ensureDemandAgreements(
  context: FeatureOperationContext,
):
  | { readonly enabled: true }
  | { readonly enabled: false; readonly outcome: FeatureOperationOutcome } {
  if (context.definition.gen2?.agreements === undefined)
    return { enabled: false, outcome: refuse('agreements-not-enabled') };
  if (context.state.agreements === undefined)
    return { enabled: false, outcome: refuse('agreements-not-enabled') };
  return { enabled: true };
}

function demandPublish(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  let serviceEffect: ServiceEffect | undefined;
  if (p['serviceEffect'] !== undefined) {
    if (!isRecord(p['serviceEffect'])) return refuse('demand:service-effect');
    const candidate = p['serviceEffect'] as unknown as ServiceEffect;
    try {
      assertServiceEffect(candidate);
    } catch (error) {
      return refuse(`demand:service-effect:${error instanceof Error ? error.message : 'invalid'}`);
    }
    serviceEffect = structuredClone(candidate);
  }
  const quantity = readQuantity(p['quantity']) ?? (serviceEffect === undefined ? undefined : 1);
  if (quantity === undefined) return refuse('demand:quantity');
  const requirement =
    requirementFromPayload(context, p, quantity) ??
    (serviceEffect === undefined
      ? undefined
      : {
          quantity,
          constraints: [{ dimensionId: 'utility', min: 0 }],
        });
  if (requirement === undefined) return refuse('demand:requirement');
  const budget = budgetOf(p['budget']);
  if (budget === undefined) return refuse('demand:budget');
  const now = context.state.world.clock.now;
  const deadline = timeFromPayload(context, p['deadline']);
  if (deadline === undefined) return refuse('demand:deadline');
  const locationId =
    typeof p['locationId'] === 'string' && p['locationId'].trim() !== ''
      ? p['locationId']
      : requesterLocation(context);
  if (locationId === undefined) return refuse('demand:location');
  if (context.state.world.locations[locationId] === undefined)
    return refuse('demand:unknown-location');
  const account = resolvePublishAccount(context, p);
  if (typeof account === 'string') return refuse(account);
  const acceptanceRaw = p['acceptance'];
  const acceptance: DemandAcceptance | undefined =
    acceptanceRaw === undefined
      ? {
          kind:
            serviceEffect === undefined
              ? ('attribute-check' as const)
              : ('service-effect-check' as const),
        }
      : isRecord(acceptanceRaw) &&
          (acceptanceRaw['kind'] === 'attribute-check' ||
            acceptanceRaw['kind'] === 'service-effect-check') &&
          (acceptanceRaw['note'] === undefined || typeof acceptanceRaw['note'] === 'string')
        ? {
            kind: acceptanceRaw['kind'],
            ...(typeof acceptanceRaw['note'] === 'string' && acceptanceRaw['note'].trim() !== ''
              ? { note: acceptanceRaw['note'].trim() }
              : {}),
          }
        : undefined;
  if (acceptance === undefined) return refuse('demand:acceptance');
  const note =
    typeof p['note'] === 'string' && p['note'].trim() !== '' ? p['note'].trim() : undefined;
  const demandCallId =
    typeof p['demandCallId'] === 'string' && p['demandCallId'].trim() !== ''
      ? p['demandCallId'].trim()
      : `dc-${context.requestId}`;
  const call: DemandCall = {
    version: DEMAND_CALL_VERSION,
    demandCallId,
    publisherId: account.publisherId,
    ...(account.publisherAccount === undefined
      ? {}
      : { publisherAccount: account.publisherAccount }),
    requirement,
    quantity,
    filledQuantity: 0,
    locationId,
    publishedAt: now,
    deadline,
    budget,
    acceptance,
    status: 'open',
    revision: 1,
    ...(serviceEffect === undefined ? {} : { serviceEffect }),
    ...(note === undefined ? {} : { note }),
  };
  const recipients = matchDemandCallRecipients({
    state: context.state,
    manifest: context.manifest,
    definition: context.definition,
    call,
  });
  const handled = handleDemandCallPublish({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: now,
      payload: { call },
    },
    projection: context.state.world,
    publicState: demandCallStateOf(context.state.world),
    recipientIds: recipients,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  const brief = demandCallBriefLine(context.state, context.manifest, call, now);
  return {
    kind: 'commit',
    capability: 'feature.demand-publish',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: {
      demandCallId,
      status: 'open',
      brief,
      matchedRecipients: recipients.length,
    },
  };
}

function demandOffer(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['demandCallId'])) return refuse('demand:call-id');
  const call = demandCallStateOf(context.state.world).calls[p['demandCallId']];
  if (call === undefined) return refuse('demand:unknown-call');
  const quantity = readQuantity(p['quantity']);
  if (quantity === undefined) return refuse('demand:quantity');
  const unitPriceRaw = p['unitPriceCents'] ?? p['unitPrice'];
  if (typeof unitPriceRaw !== 'number' || !Number.isSafeInteger(unitPriceRaw) || unitPriceRaw <= 0)
    return refuse('demand:unit-price');
  const deliverBy = timeFromPayload(context, p['deliverBy'], call.deadline);
  if (deliverBy === undefined) return refuse('demand:deliver-by');
  const account = resolveOfferAccount(context, p);
  if (typeof account === 'string') return refuse(account);
  if (
    account.supplierAccount !== undefined &&
    call.publisherAccount !== undefined &&
    account.supplierAccount.kind === call.publisherAccount.kind &&
    account.supplierAccount.id === call.publisherAccount.id
  )
    return refuse('demand-offer:own-demand');
  const commitment = commitmentOf(p['commitment'], call, context);
  if (typeof commitment === 'string') return refuse(commitment);
  const now = context.state.world.clock.now;
  const totalCents = Math.round(unitPriceRaw * quantity);
  const offerId =
    typeof p['offerId'] === 'string' && p['offerId'].trim() !== ''
      ? p['offerId'].trim()
      : `do-${context.requestId}`;
  const offer: DemandOffer = {
    version: DEMAND_CALL_VERSION,
    offerId,
    demandCallId: call.demandCallId,
    supplierId: account.supplierId,
    ...(account.supplierAccount === undefined ? {} : { supplierAccount: account.supplierAccount }),
    quantity,
    unitPriceCents: unitPriceRaw,
    totalCents,
    deliverBy,
    commitment: commitment.commitment,
    createdAt: now,
    status: 'open',
  };
  const handled = handleDemandOfferSubmit({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: now,
      payload: { offer },
    },
    projection: context.state.world,
    publicState: demandCallStateOf(context.state.world),
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return {
    kind: 'commit',
    capability: 'feature.demand-offer',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: {
      offerId,
      demandCallId: call.demandCallId,
      totalCents,
      unitPriceCents: unitPriceRaw,
      quantity,
      deliverBy,
    },
  };
}

function demandAccept(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['offerId'])) return refuse('demand:offer-id');
  const publicState = demandCallStateOf(context.state.world);
  const offer = publicState.offers[p['offerId']];
  if (offer === undefined) return refuse('demand:unknown-offer');
  const call = publicState.calls[offer.demandCallId];
  if (call === undefined) return refuse('demand:unknown-call');
  if (!mayActForPublisher(context, call)) return refuse('demand:not-the-publisher');
  const agreementGate = ensureDemandAgreements(context);
  if (!agreementGate.enabled) return agreementGate.outcome;
  const agreements = context.state.agreements!;
  const now = context.state.world.clock.now;
  const rules = agreementRulesOf(context.definition, {
    calendar: { dayLengthMs: dayLengthOfManifest(context) },
  } as never);
  const commitment = offer.commitment;

  if (commitment.kind === 'service') {
    if (call.serviceEffect === undefined) return refuse('demand:call-is-not-service');
    if (!enabledIndustryFeaturesOf(context.manifest).includes('service-orders-v1'))
      return refuse('service-orders-not-enabled');
    const effect = commitment.effect ?? call.serviceEffect;
    try {
      assertServiceEffect(effect);
    } catch (error) {
      return refuse(error instanceof Error ? error.message : 'demand:service-effect');
    }
    if (effect.kind !== call.serviceEffect.kind || commitment.effectKind !== effect.kind)
      return refuse('demand:effect-kind-mismatch');
    const agreementId = nextAgreementId(agreements);
    const paymentTerms = call.budget.paymentTerms;
    const settlement =
      paymentTerms === 'on-completion' || paymentTerms === 'scheduled'
        ? paymentTerms
        : 'on-acceptance';
    const dueAt = settlement === 'on-acceptance' ? undefined : offer.deliverBy;
    const obligationIds = dueAt === undefined ? [] : [`${agreementId}.2`];
    const handled = handleDemandOfferAccept({
      command: {
        id: context.requestId,
        simulationId: context.manifest.simulationId,
        actorId: context.actorId,
        issuedAt: now,
        payload: { offerId: offer.offerId, agreementId, obligationIds },
      },
      projection: context.state.world,
      publicState,
      nextSequence: context.state.worldSequence + 1,
    });
    if (handled.status !== 'accepted') return refuse(handled.reason);
    const data = handled.data as {
      readonly acceptedQuantity: number;
      readonly acceptedTotalCents: number;
      readonly offerId: string;
      readonly callStatus: string;
    };
    const supplierParty = demandOfferSupplierParty(offer);
    const publisherParty = demandCallPublisherParty(call);
    if (supplierParty === publisherParty) return refuse('demand-offer:own-demand');
    const supplierName = supplierParty.startsWith('enterprise:')
      ? (context.state.world.enterprises[supplierParty.slice('enterprise:'.length)]?.name ??
        supplierParty)
      : supplierParty === 'public'
        ? '镇公共机构'
        : (residentIdentity(context.state, context.manifest, offer.supplierId)?.displayName ??
          offer.supplierId);
    const buyerName = demandCallPublisherName(context.state, context.manifest, call);
    const brief = demandCallBriefLine(context.state, context.manifest, call, now);
    const text = `需求单 ${call.demandCallId}「${brief}」成交：${supplierName} 为 ${buyerName} 提供统一服务订单（${effect.kind}），总价 ${yuanText(data.acceptedTotalCents)}，${timeText(offer.deliverBy, dayLengthOfManifest(context))} 前完成；验收按服务效果事实核对。`;
    const servicePayload: Record<string, unknown> = {
      counterpartyId: publisherParty,
      as: 'provider',
      effect,
      priceCents: data.acceptedTotalCents,
      settlement,
      deadline: offer.deliverBy,
      ...(dueAt === undefined ? {} : { dueAt }),
      note: text,
    };
    const legs: readonly AgreementLeg[] = [
      {
        kind: 'act',
        by: supplierParty,
        operation: 'service.order',
        payload: servicePayload,
        summary: `服务订单：${effect.kind}`,
      },
      {
        kind: 'pay',
        from: publisherParty,
        to: supplierParty,
        amountCents: data.acceptedTotalCents,
        ...(dueAt === undefined ? {} : { due: dueAt }),
      },
    ];
    const proposed = proposeAgreement({
      state: agreements,
      rules,
      id: agreementId,
      at: now,
      proposerId: supplierParty,
      counterpartyId: publisherParty,
      text,
      legs,
    });
    if (!proposed.ok) return refuse(proposed.reason);
    const afterPropose = applyAgreementEvents(agreements, proposed.events);
    const accepted = respondToAgreement({
      state: afterPropose,
      rules,
      agreementId,
      actorId: publisherParty,
      accept: true,
      at: now,
    });
    if (!accepted.ok) return refuse(accepted.reason);
    const settled = settleLegs({
      state: context.state,
      manifest: context.manifest,
      legs: accepted.immediate,
      agreementId,
      proposerId: supplierParty,
      counterpartyId: publisherParty,
      requestId: context.requestId,
      ports: {
        policies: {} as never,
        performAct: (input) =>
          performAgreedAct({
            ...input,
            manifest: context.manifest,
            definition: context.definition,
          }),
      },
      before: { agreementEvents: [...proposed.events, ...accepted.events] },
      agreementLegs: proposed.agreement.legs,
      reason: 'agreement-leg',
    });
    const merged = mergeStepEffects({ worldEvents: handled.events }, settled.effects);
    const effects: OpenSocietyEffects = {
      ...merged,
      worldEvents: sequenced(context, merged.worldEvents ?? []),
    };
    const serviceOrderData = settled.acts[0] as
      | { readonly orderId?: string; readonly status?: string }
      | undefined;
    return {
      kind: 'commit',
      capability: 'feature.demand-accept',
      effects,
      data: {
        offerId: data.offerId,
        demandCallId: call.demandCallId,
        agreementId,
        obligationIds,
        acceptedQuantity: data.acceptedQuantity,
        acceptedTotalCents: data.acceptedTotalCents,
        callStatus: data.callStatus,
        ...(serviceOrderData?.orderId === undefined
          ? {}
          : { serviceOrderId: serviceOrderData.orderId }),
        ...(serviceOrderData?.status === undefined
          ? {}
          : { serviceOrderStatus: serviceOrderData.status }),
        verifiedEffect: effect,
      },
    };
  }

  // Goods demand: acceptance checks the actual batch profile against the requirement, not words.
  if (commitment.kind !== 'goods' || commitment.definitionId === undefined)
    return refuse('demand:commitment');
  if (call.serviceEffect !== undefined) return refuse('demand:call-is-service');
  const point = context.definition?.industry?.useSpace.points.find(
    (candidate) => candidate.definitionId === commitment.definitionId,
  );
  const coordinates = point?.coordinates ?? commitment.coordinates;
  if (coordinates === undefined) return refuse('demand:goods-profile-unknown');
  if (!profileMeetsRequirement(call.requirement, commitment.definitionId, coordinates))
    return refuse('demand:acceptance-profile-mismatch');
  const agreementId = nextAgreementId(agreements);
  const obligationIds = [`${agreementId}.1`, `${agreementId}.2`] as const;
  const handled = handleDemandOfferAccept({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: now,
      payload: { offerId: offer.offerId, agreementId, obligationIds },
    },
    projection: context.state.world,
    publicState,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  const data = handled.data as {
    readonly acceptedQuantity: number;
    readonly acceptedTotalCents: number;
    readonly offerId: string;
    readonly callStatus: string;
  };
  const supplierParty = demandOfferSupplierParty(offer);
  const publisherParty = demandCallPublisherParty(call);
  if (supplierParty === publisherParty) return refuse('demand-offer:own-demand');
  const legs: readonly AgreementLeg[] = [
    {
      kind: 'deliver',
      from: supplierParty,
      to: publisherParty,
      commodity: commitment.definitionId,
      quantity: data.acceptedQuantity,
      due: offer.deliverBy,
    },
    {
      kind: 'pay',
      from: publisherParty,
      to: supplierParty,
      amountCents: data.acceptedTotalCents,
      due: offer.deliverBy,
    },
  ];
  const supplierName = supplierParty.startsWith('enterprise:')
    ? (context.state.world.enterprises[supplierParty.slice('enterprise:'.length)]?.name ??
      supplierParty)
    : supplierParty === 'public'
      ? '镇公共机构'
      : (residentIdentity(context.state, context.manifest, offer.supplierId)?.displayName ??
        offer.supplierId);
  const buyerName = demandCallPublisherName(context.state, context.manifest, call);
  const brief = demandCallBriefLine(context.state, context.manifest, call, now);
  const text = `需求单 ${call.demandCallId}「${brief}」成交：${supplierName} 按约供 ${data.acceptedQuantity} 件 ${commitment.definitionId} 给 ${buyerName}，总价 ${yuanText(data.acceptedTotalCents)}，${timeText(offer.deliverBy, dayLengthOfManifest(context))} 前交货付款；验收按批次画像核对。`;
  const proposed = proposeAgreement({
    state: agreements,
    rules,
    id: agreementId,
    at: now,
    proposerId: supplierParty,
    counterpartyId: publisherParty,
    text,
    legs,
    templateId: 'supply-demand',
  });
  if (!proposed.ok) return refuse(proposed.reason);
  const afterPropose = applyAgreementEvents(agreements, proposed.events);
  const accepted = respondToAgreement({
    state: afterPropose,
    rules,
    agreementId,
    actorId: publisherParty,
    accept: true,
    at: now,
  });
  if (!accepted.ok) return refuse(accepted.reason);
  if (accepted.immediate.length > 0) return refuse('demand:agreement-legs-must-be-obligations');
  const agreementEvents = [...proposed.events, ...accepted.events];
  const effects: OpenSocietyEffects = {
    worldEvents: sequenced(context, handled.events),
    agreementEvents,
  };
  return {
    kind: 'commit',
    capability: 'feature.demand-accept',
    effects,
    data: {
      offerId: data.offerId,
      demandCallId: call.demandCallId,
      agreementId,
      obligationIds,
      acceptedQuantity: data.acceptedQuantity,
      acceptedTotalCents: data.acceptedTotalCents,
      callStatus: data.callStatus,
      verifiedProfile: { definitionId: commitment.definitionId, coordinates },
    },
  };
}

function demandDecline(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['offerId'])) return refuse('demand:offer-id');
  const publicState = demandCallStateOf(context.state.world);
  const offer = publicState.offers[p['offerId']];
  if (offer === undefined) return refuse('demand:unknown-offer');
  const call = publicState.calls[offer.demandCallId];
  if (call === undefined) return refuse('demand:unknown-call');
  if (!mayActForPublisher(context, call)) return refuse('demand:not-the-publisher');
  const handled = handleDemandOfferDecline({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: context.state.world.clock.now,
      payload: { offerId: offer.offerId },
    },
    projection: context.state.world,
    publicState,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return {
    kind: 'commit',
    capability: 'feature.demand-decline',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: { offerId: offer.offerId, status: 'declined' },
  };
}

function demandWithdraw(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['offerId'])) return refuse('demand:offer-id');
  const publicState = demandCallStateOf(context.state.world);
  const offer = publicState.offers[p['offerId']];
  if (offer === undefined) return refuse('demand:unknown-offer');
  const mayWithdraw =
    offer.supplierAccount?.kind === 'public'
      ? townRepresentativeOf(context.state.world) === context.actorId
      : offer.supplierAccount?.kind === 'enterprise'
        ? (() => {
            const enterprise = context.state.world.enterprises[offer.supplierAccount.id];
            return (
              enterprise !== undefined &&
              enterprise.status === 'active' &&
              enterpriseMayOperate(enterprise, context.actorId, 'trade')
            );
          })()
        : offer.supplierId === context.actorId;
  if (!mayWithdraw) return refuse('demand:not-the-supplier');
  const handled = handleDemandOfferWithdraw({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: context.state.world.clock.now,
      payload: { offerId: offer.offerId },
    },
    projection: context.state.world,
    publicState,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return {
    kind: 'commit',
    capability: 'feature.demand-withdraw',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: { offerId: offer.offerId, status: 'withdrawn' },
  };
}

function demandCancel(context: FeatureOperationContext): FeatureOperationOutcome {
  const p = context.payload;
  if (!isName(p['demandCallId'])) return refuse('demand:call-id');
  const publicState = demandCallStateOf(context.state.world);
  const call = publicState.calls[p['demandCallId']];
  if (call === undefined) return refuse('demand:unknown-call');
  if (!mayActForPublisher(context, call)) return refuse('demand:not-the-publisher');
  const handled = handleDemandCallCancel({
    command: {
      id: context.requestId,
      simulationId: context.manifest.simulationId,
      actorId: context.actorId,
      issuedAt: context.state.world.clock.now,
      payload: { demandCallId: call.demandCallId },
    },
    projection: context.state.world,
    publicState,
    nextSequence: context.state.worldSequence + 1,
  });
  if (handled.status !== 'accepted') return refuse(handled.reason);
  return {
    kind: 'commit',
    capability: 'feature.demand-cancel',
    effects: { worldEvents: sequenced(context, handled.events) },
    data: { demandCallId: call.demandCallId, status: 'cancelled' },
  };
}

function demandList(context: FeatureOperationContext): FeatureOperationOutcome {
  const publicState = demandCallStateOf(context.state.world);
  const now = context.state.world.clock.now;
  const p = context.payload;
  const filterId = typeof p['demandCallId'] === 'string' ? p['demandCallId'] : undefined;
  const calls = Object.values(publicState.calls)
    .filter((call) => filterId === undefined || call.demandCallId === filterId)
    .sort(
      (left, right) =>
        left.publishedAt - right.publishedAt ||
        left.demandCallId.localeCompare(right.demandCallId, 'en'),
    )
    .map((call) => {
      const status = effectiveDemandCallStatus(call, now);
      const offers = Object.values(publicState.offers)
        .filter((offer) => offer.demandCallId === call.demandCallId)
        .sort(
          (left, right) =>
            left.createdAt - right.createdAt || left.offerId.localeCompare(right.offerId, 'en'),
        )
        .map((offer) => ({
          offerId: offer.offerId,
          supplierId: offer.supplierId,
          supplierName:
            offer.supplierAccount?.kind === 'enterprise'
              ? (context.state.world.enterprises[offer.supplierAccount.id]?.name ??
                offer.supplierAccount.id)
              : (residentIdentity(context.state, context.manifest, offer.supplierId)?.displayName ??
                offer.supplierId),
          quantity: offer.quantity,
          unitPriceCents: offer.unitPriceCents,
          totalCents: offer.totalCents,
          deliverBy: offer.deliverBy,
          status: offer.status,
          ...(offer.agreementId === undefined ? {} : { agreementId: offer.agreementId }),
          ...(offer.obligationIds === undefined ? {} : { obligationIds: offer.obligationIds }),
        }));
      return {
        demandCallId: call.demandCallId,
        publisherId: call.publisherId,
        publisherName: demandCallPublisherName(context.state, context.manifest, call),
        publisherAccount: call.publisherAccount,
        requirement: call.requirement,
        requirementWords: definitionWordsOf(context.definition, call.requirement),
        quantity: call.quantity,
        filledQuantity: call.filledQuantity,
        remainingQuantity: demandCallRemaining(call),
        locationId: call.locationId,
        publishedAt: call.publishedAt,
        deadline: call.deadline,
        budget: call.budget,
        acceptance: call.acceptance,
        ...(call.serviceEffect === undefined ? {} : { serviceEffect: call.serviceEffect }),
        status,
        revision: call.revision,
        briefLine: demandCallBriefLine(context.state, context.manifest, call, now),
        offers,
      };
    });
  return read({ calls });
}

const OPERATIONS: Readonly<
  Record<DemandCallFeatureOperation, (context: FeatureOperationContext) => FeatureOperationOutcome>
> = {
  'demand.publish': demandPublish,
  'demand.offer': demandOffer,
  'demand.accept': demandAccept,
  'demand.decline': demandDecline,
  'demand.withdraw': demandWithdraw,
  'demand.cancel': demandCancel,
  'demand.list': demandList,
};

export function isDemandCallFeatureOperation(name: string): name is DemandCallFeatureOperation {
  return Object.hasOwn(DEMAND_CALL_FEATURE_OPERATION_KEYS, name);
}

export function runDemandCallFeatureOperation(
  operation: DemandCallFeatureOperation,
  context: FeatureOperationContext,
): FeatureOperationOutcome {
  const enabled = enabledIndustryFeaturesOf(context.manifest);
  if (!enabled.includes(DEMAND_CALL_FEATURE_OPERATION_KEYS[operation]))
    return refuse('feature-not-enabled');
  try {
    return OPERATIONS[operation](context);
  } catch (error) {
    return refuse(error instanceof Error ? error.message : `${operation}:failed`);
  }
}
