/**
 * Block Ⅱ's invention operations: cross-family composites, patents and licences, formats and
 * franchise (W3 block Ⅱ, RFC W3 §4 D9).
 *
 * Each operation guards its arguments, checks who may act, runs the consent gate for two-party
 * agreements, and calls the world handler, which decides over committed state and returns the
 * facts of one commit. A refusal names its reason and commits nothing.
 */
import {
  activeLicenseFor,
  compositesOf,
  formatsOf,
  handleCompositeProduce,
  handleCompositeRegister,
  handleFormatTemplateRegister,
  handleFranchiseAgree,
  handleFranchiseRoyalty,
  handleFranchiseSignPost,
  handlePatentFile,
  handlePatentLicense,
  handlePatentRuling,
  handlePatentSuitFile,
  patentsOf,
} from '@aivilization/world';
import {
  consentGate,
  consumed,
  type FeatureOperationContext,
  type FeatureOperationOutcome,
} from '../featureOperations';
import {
  actsFor,
  compositeContextOf,
  factsCommit,
  holdsOffice,
  idFrom,
  isAmount,
  isCount,
  isName,
  isPositive,
  isRecord,
  nowOf,
  partyExists,
  read,
  refuse,
} from './context';

const DAY_MS = 86_400_000;

// --- composites ------------------------------------------------------------------------------

export function compositeRegister(context: FeatureOperationContext): FeatureOperationOutcome {
  const compositeContext = compositeContextOf(context);
  if (compositeContext === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const parents = p['parents'];
  if (!Array.isArray(parents) || parents.length < 2) return refuse('composite:parents');
  const parentIds: string[] = [];
  const quantities: Record<string, number> = {};
  for (const entry of parents) {
    if (!isRecord(entry) || !isName(entry['artifactId'])) return refuse('composite:parent');
    const quantity = entry['quantity'] ?? 1;
    if (!isPositive(quantity)) return refuse('composite:quantity');
    parentIds.push(entry['artifactId']);
    quantities[entry['artifactId']] = quantity;
  }
  if (!isName(p['outputCommodity'])) return refuse('composite:outputCommodity');
  const label = p['label'];
  if (label !== undefined && (typeof label !== 'string' || label.length > 200))
    return refuse('composite:label');
  const handled = handleCompositeRegister({
    projection: context.state.world,
    context: compositeContext,
    registrantId: context.actorId,
    parentIds,
    quantities,
    outputCommodity: p['outputCommodity'],
    processId: `composite-process:${context.requestId}`,
    transactionId: `${context.requestId}:composite-fee`,
    at: nowOf(context),
    ...(typeof label === 'string' ? { label } : {}),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.composite-register', handled.facts, handled.data);
}

export function compositeProduce(context: FeatureOperationContext): FeatureOperationOutcome {
  const compositeContext = compositeContextOf(context);
  if (compositeContext === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['specificationId'])) return refuse('composite:specificationId');
  const batches = p['batches'] ?? 1;
  if (!isCount(batches) || batches > 1_000) return refuse('composite:batches');
  const handled = handleCompositeProduce({
    projection: context.state.world,
    context: compositeContext,
    specificationId: p['specificationId'],
    producerId: context.actorId,
    batches,
    runId: `composite-run:${context.requestId}`,
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.composite-produce', handled.facts, handled.data);
}

/** The composites the caller may read: its own, its holdings and every patented (public) one. */
export function compositeRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const registry = compositesOf(context.state.world);
  const patents = patentsOf(context.state.world);
  const visible = Object.values(registry.records)
    .filter(
      (record) =>
        record.registrantId === context.actorId ||
        registry.holdings[`${context.actorId}/${record.spec.specificationId}`] !== undefined ||
        patents.byArtifact[record.spec.specificationId] !== undefined,
    )
    .map((record) => ({
      specificationId: record.spec.specificationId,
      parents: record.spec.parents,
      quantities: record.quantities,
      outputCommodity: record.spec.outputCommodity,
      reading: record.reading,
      registrantId: record.registrantId,
      ...(record.label === undefined ? {} : { label: record.label }),
    }));
  return read({ composites: visible });
}

// --- patents ---------------------------------------------------------------------------------

export function patentFile(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w3?.patents;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['artifactId'])) return refuse('patent:artifactId');
  const termDays = p['termDays'] ?? terms.maximumTermMs / DAY_MS;
  if (!isPositive(termDays)) return refuse('patent:termDays');
  const handled = handlePatentFile({
    projection: context.state.world,
    terms,
    patentId: idFrom(context, 'patentId', 'patent'),
    artifactId: p['artifactId'],
    applicantId: context.actorId,
    termMs: Math.round(termDays * DAY_MS),
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.patent-file', handled.facts, handled.data);
}

/** A licence: the holder and the licensee each call with the same terms; the second performs it. */
export function patentLicense(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.patents === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['patentId'])) return refuse('patent:patentId');
  const patent = patentsOf(context.state.world).patents[p['patentId']];
  if (patent === undefined) return refuse('patent:unknown-patent');
  const counterpartyId = p['counterpartyId'];
  if (!partyExists(context.state.world, counterpartyId))
    return refuse('patent:unknown-counterparty');
  const licensorId = patent.grant.holderId;
  const licenseeId = context.actorId === licensorId ? counterpartyId : context.actorId;
  if (context.actorId !== licensorId && counterpartyId !== licensorId)
    return refuse('patent:licensor-not-a-party');
  const termDays = p['termDays'];
  if (!isPositive(termDays)) return refuse('patent:termDays');
  const rawFeeKind = p['feeKind'] ?? 'per-unit';
  if (rawFeeKind !== 'per-unit' && rawFeeKind !== 'fixed') return refuse('patent:feeKind');
  const feeKind: 'per-unit' | 'fixed' = rawFeeKind;
  const fee = p['fee'] ?? 0;
  if (!isAmount(fee)) return refuse('patent:fee');
  const districtIds = p['districtIds'] ?? [];
  if (!Array.isArray(districtIds) || !districtIds.every(isName))
    return refuse('patent:districtIds');
  const exclusive = p['exclusive'] ?? false;
  const sublicensable = p['sublicensable'] ?? false;
  if (typeof exclusive !== 'boolean' || typeof sublicensable !== 'boolean')
    return refuse('patent:flags');
  const licenseId = isName(p['licenseId'])
    ? p['licenseId']
    : `license:${p['patentId']}:${licenseeId}`;
  const terms = {
    licenseId,
    patentId: p['patentId'],
    licensorId,
    licenseeId,
    exclusive,
    districtIds,
    sublicensable,
    termMs: Math.round(termDays * DAY_MS),
    feeKind,
    fee,
  };
  const gate = consentGate(context, 'patent.license', counterpartyId, terms);
  if (!gate.ready) return gate.outcome;
  const handled = handlePatentLicense({
    projection: context.state.world,
    license: { version: 'patents-v1', ...terms, grantedAt: nowOf(context) },
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.patent-license', handled.facts, handled.data, {
    featureConsents: consumed(gate.own, gate.other, context.state),
  });
}

export function patentSue(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.patents === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['patentId'])) return refuse('patent:patentId');
  if (!partyExists(context.state.world, p['defendantId']))
    return refuse('patent:unknown-defendant');
  const runIds = p['runIds'];
  if (!Array.isArray(runIds) || runIds.length === 0 || !runIds.every(isName))
    return refuse('patent:runIds');
  const handled = handlePatentSuitFile({
    projection: context.state.world,
    suitId: idFrom(context, 'suitId', 'patent-suit'),
    patentId: p['patentId'],
    holderId: context.actorId,
    defendantId: p['defendantId'],
    runIds,
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.patent-sue', handled.facts, handled.data);
}

export function patentRule(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w3?.patents;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['suitId'])) return refuse('patent:suitId');
  if (!isAmount(p['award'])) return refuse('patent:award');
  const handled = handlePatentRuling({
    projection: context.state.world,
    suitId: p['suitId'],
    judgeId: context.actorId,
    judgeSitting: holdsOffice(context.state.world, context.actorId, terms.courtOfficeIds),
    award: p['award'],
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.patent-rule', handled.facts, handled.data);
}

/** Patents and licences are public facts (a patent publishes its full specification). */
export function patentRead(context: FeatureOperationContext): FeatureOperationOutcome {
  const patents = patentsOf(context.state.world);
  const at = nowOf(context);
  return read({
    patents: Object.values(patents.patents).map((record) => ({
      ...record.grant,
      status: record.status,
      specification: compositesOf(context.state.world).records[record.grant.artifactId]?.spec,
    })),
    licenses: Object.values(patents.licenses).map((license) => ({
      ...license,
      live: at >= license.grantedAt && at < license.grantedAt + license.termMs,
    })),
    yourLicenses: Object.values(patents.patents)
      .map((record) =>
        activeLicenseFor(context.state.world, context.actorId, record.grant.artifactId, at),
      )
      .filter((license) => license !== undefined)
      .map((license) => license.licenseId),
  });
}

// --- formats and franchise -------------------------------------------------------------------

export function formatRegister(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.franchise === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  const priceTable = p['priceTable'];
  if (!Array.isArray(priceTable)) return refuse('franchise:priceTable');
  const bundleIds = p['bundleIds'] ?? [];
  if (!Array.isArray(bundleIds)) return refuse('franchise:bundleIds');
  const handled = handleFormatTemplateRegister({
    projection: context.state.world,
    registrantId: context.actorId,
    template: {
      version: 'franchise-v1',
      templateId: idFrom(context, 'templateId', 'format'),
      name: p['name'] as string,
      venueFormat: p['venueFormat'] as string,
      bundleIds: bundleIds as string[],
      priceTable: priceTable as { itemId: string; price: number }[],
      registeredAt: nowOf(context),
    },
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.format-register', handled.facts, handled.data);
}

export function franchiseAgree(context: FeatureOperationContext): FeatureOperationOutcome {
  const terms = context.definition.w3?.franchise;
  if (terms === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['templateId'])) return refuse('franchise:templateId');
  const template = formatsOf(context.state.world).templates[p['templateId']];
  if (template === undefined) return refuse('franchise:unknown-template');
  const counterpartyId = p['counterpartyId'];
  if (!partyExists(context.state.world, counterpartyId))
    return refuse('franchise:unknown-counterparty');
  const franchisorId = template.registrantId;
  if (context.actorId !== franchisorId && counterpartyId !== franchisorId)
    return refuse('franchise:franchisor-not-a-party');
  const franchiseeId = context.actorId === franchisorId ? counterpartyId : context.actorId;
  const termDays = p['termDays'];
  if (!isPositive(termDays)) return refuse('franchise:termDays');
  const franchiseFee = p['franchiseFee'] ?? 0;
  const royaltyBps = p['royaltyBps'] ?? 0;
  if (!isAmount(franchiseFee)) return refuse('franchise:franchiseFee');
  if (typeof royaltyBps !== 'number' || !Number.isSafeInteger(royaltyBps))
    return refuse('franchise:royaltyBps');
  const startsAt = nowOf(context);
  const agreed = {
    agreementId: isName(p['agreementId'])
      ? p['agreementId']
      : `franchise:${template.templateId}:${franchiseeId}`,
    templateId: template.templateId,
    franchisorId,
    franchiseeId,
    franchiseFee,
    royaltyBps,
    termMs: Math.round(termDays * DAY_MS),
  };
  const gate = consentGate(context, 'franchise.agree', counterpartyId, agreed);
  if (!gate.ready) return gate.outcome;
  const handled = handleFranchiseAgree({
    projection: context.state.world,
    ceilings: terms,
    agreement: {
      version: 'franchise-v1',
      agreementId: agreed.agreementId,
      templateId: agreed.templateId,
      franchisorId,
      franchiseeId,
      franchiseFee,
      royaltyBps,
      startsAt,
      endsAt: startsAt + agreed.termMs,
    },
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.franchise-agree', handled.facts, handled.data, {
    featureConsents: consumed(gate.own, gate.other, context.state),
  });
}

export function franchiseSign(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.franchise === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['agreementId'])) return refuse('franchise:agreementId');
  if (!isName(p['outletId'])) return refuse('franchise:outletId');
  const handled = handleFranchiseSignPost({
    projection: context.state.world,
    signId: idFrom(context, 'signId', 'franchise-sign'),
    agreementId: p['agreementId'],
    outletId: p['outletId'],
    posterId: context.actorId,
    at: nowOf(context),
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.franchise-sign', handled.facts, handled.data);
}

export function franchiseRoyalty(context: FeatureOperationContext): FeatureOperationOutcome {
  if (context.definition.w3?.franchise === undefined) return refuse('feature-not-defined');
  const p = context.payload;
  if (!isName(p['agreementId'])) return refuse('franchise:agreementId');
  const agreement = formatsOf(context.state.world).agreements[p['agreementId']];
  if (
    agreement !== undefined &&
    !actsFor(context, agreement.franchiseeId) &&
    !actsFor(context, agreement.franchisorId)
  )
    return refuse('franchise:not-a-party');
  const handled = handleFranchiseRoyalty({
    projection: context.state.world,
    agreementId: p['agreementId'],
    actorId:
      agreement === undefined
        ? context.actorId
        : actsFor(context, agreement.franchiseeId)
          ? agreement.franchiseeId
          : agreement.franchisorId,
    at: nowOf(context),
    transactionId: `${context.requestId}:franchise-royalty`,
  });
  if (!handled.accepted) return refuse(handled.reason);
  return factsCommit(context, 'feature.franchise-royalty', handled.facts, handled.data);
}
