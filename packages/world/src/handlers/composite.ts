/**
 * `composite-invention-v1` at the world boundary (RFC W3 §4 D9, invariant 9).
 *
 * - A parent is a registered artifact: a W2b recipe variant (its family is its root recipe, its
 *   reading the definition's point for the law's output) or an earlier composite (its own family,
 *   its committed reading). Roots themselves are definition recipes, not registered parents.
 * - The runtime re-check (`compositeReview`) is the real binding of the composite executability
 *   port: the combination law (T2 conservation, T12 depth), the bounds (T12) and the no-arbitrage
 *   comparison of hedonic value against external input cost (T11). A failure is a committed
 *   refusal fact and no fee moves.
 * - A production run takes real goods out of the producer's inventory and puts the composite's
 *   output in. A licensed run pays its per-unit royalty in the same commit; an unlicensed run of a
 *   patented composite is still committed (infringement is physically possible) and can be sued.
 * - The founding audit enumerates every combination reachable from the definition's law outputs up
 *   to the depth cap and reports T11/T12 findings.
 */
import {
  auditCompositeReadings,
  compositeHedonicValue,
  firstCompositeAuditFailure,
  roundCents,
  type AttributeDimension,
  type AttributeSpaceTerms,
  type CompositeAuditReading,
  type CompositeAuditReport,
  type CompositePricingTerms,
  type HedonicPricing,
} from '@aivilization/economy';
import {
  artifactLineage,
  decideCompositeRegistration,
  emptyCompositeRegistry,
  emptyPatentLedger,
  holdsComposite,
  patentInForce,
  patentRoyaltyDue,
  type CompositeInventionSpec,
  type CompositeRegistryState,
  type CompositeReview,
  type CompositeParent,
} from '@aivilization/knowledge';
import {
  COMPOSITE_LAW_ID,
  compositeLawConserves,
  evaluateCompositeLaw,
  type CombinationLaw,
  type CompositeLawParent,
} from '@aivilization/materials';
import type { WorldProjection } from '../projection';
import type { CompositeTerms } from '../w3Terms';
import { w3PropertyStateOf } from '../w3PropertyApplierState';
import { registryStateOf } from '../w2bProjection';
import { productHoldsBy } from '../industryProjection';
import {
  balancedTransaction,
  propertyPartyAccount,
  propertyPartyBalance,
  TREASURY_ACCOUNT,
  w3Accepted,
  w3Refused,
  type W3PropertyHandlerResult,
} from './property';

/** The definition data a composite decision reads (all from `w2` and the registry clause). */
export type CompositeContext = {
  readonly terms: CompositeTerms;
  readonly attributeSpace: AttributeSpaceTerms;
  readonly hedonicPricing: HedonicPricing;
  readonly combinationLaws: readonly CombinationLaw[];
  readonly rootArtifactIds: readonly string[];
  /** The goods the town trades; a composite's output must be one of them. */
  readonly goods: readonly string[];
  /** The committed reference price of one unit (the outside pool), for T11. */
  readonly priceOf: (commodity: string) => number;
};

export function compositesOf(projection: WorldProjection): CompositeRegistryState {
  return w3PropertyStateOf(projection).composites ?? emptyCompositeRegistry();
}

export function compositePricingTerms(terms: CompositeTerms): CompositePricingTerms {
  return {
    version: 'composite-invention-v1',
    maximumRecursiveDepth: terms.maximumRecursiveDepth,
    depthReturnFactor: terms.depthReturnFactor,
    auditRules: ['T11', 'T12'],
  };
}

const pointOf = (space: AttributeSpaceTerms, commodity: string) =>
  space.points.find((point) => point.commodity === commodity)?.coordinates;

/**
 * One registered parent as the law reads it, plus the commodity a production run consumes for it.
 * Undefined when the id names no registered artifact.
 */
export function compositeParentOf(
  projection: WorldProjection,
  context: CompositeContext,
  artifactId: string,
):
  | {
      readonly parent: CompositeLawParent;
      readonly inputCommodity: string;
      readonly registrantId: string;
    }
  | undefined {
  const composite = compositesOf(projection).records[artifactId];
  if (composite !== undefined) {
    return {
      parent: {
        artifactId,
        productFamily: artifactId,
        depth: composite.reading.depth,
        quantity: 1,
        coordinates: composite.reading.coordinates,
        unitInputCost: roundCents(
          composite.reading.externalInputCost / composite.reading.outputQuantity,
        ),
      },
      inputCommodity: composite.spec.outputCommodity,
      registrantId: composite.registrantId,
    };
  }
  const registry = registryStateOf(projection)?.registry;
  const record = registry?.records[artifactId];
  if (registry === undefined || record === undefined) return undefined;
  const law = context.combinationLaws.find((entry) => entry.lawId === record.spec.lawId);
  if (law === undefined) return undefined;
  const coordinates = pointOf(context.attributeSpace, law.outputCommodity);
  if (coordinates === undefined) return undefined;
  let family: string;
  try {
    const chain = artifactLineage(
      { records: registry.records, rootArtifactIds: new Set(context.rootArtifactIds) },
      artifactId,
    );
    family = registry.records[chain[chain.length - 1]!]!.spec.parentArtifactId;
  } catch {
    return undefined;
  }
  return {
    parent: {
      artifactId,
      productFamily: family,
      depth: 0,
      quantity: 1,
      coordinates,
      unitInputCost: context.priceOf(law.outputCommodity),
    },
    inputCommodity: law.outputCommodity,
    registrantId: record.registrantId,
  };
}

/** True when a party may use an artifact: registrant, holder, or a live licensee of its patent. */
export function partyHoldsArtifact(
  projection: WorldProjection,
  partyId: string,
  artifactId: string,
  at: number,
): boolean {
  if (productHoldsBy(projection, partyId, artifactId)) return true;
  const composites = compositesOf(projection);
  const composite = composites.records[artifactId];
  if (composite !== undefined) {
    if (composite.registrantId === partyId || holdsComposite(composites, partyId, artifactId))
      return true;
  } else {
    const registry = registryStateOf(projection)?.registry;
    const record = registry?.records[artifactId];
    if (record === undefined) return false;
    if (record.registrantId === partyId || registry?.holdings[`${partyId}/${artifactId}`])
      return true;
  }
  return activeLicenseFor(projection, partyId, artifactId, at) !== undefined;
}

/** The live licence a party holds over an artifact's patent, if any. */
export function activeLicenseFor(
  projection: WorldProjection,
  partyId: string,
  artifactId: string,
  at: number,
) {
  const patents = w3PropertyStateOf(projection).patents ?? emptyPatentLedger();
  const patentId = patents.byArtifact[artifactId];
  if (patentId === undefined) return undefined;
  return Object.values(patents.licenses)
    .filter(
      (license) =>
        license.patentId === patentId &&
        license.licenseeId === partyId &&
        at >= license.grantedAt &&
        at < license.grantedAt + license.termMs,
    )
    .sort((left, right) => (left.licenseId < right.licenseId ? -1 : 1))[0];
}

/**
 * The real composite executability check: law (T2/T12), conservation (T2), bounds (T12) and
 * no-arbitrage (T11), in the order the registry refuses them.
 */
export function compositeReview(
  context: CompositeContext,
  parents: readonly CompositeLawParent[],
  specificationId: string,
): CompositeReview {
  const dimensions: readonly AttributeDimension[] = context.attributeSpace.dimensions;
  const evaluated = evaluateCompositeLaw(parents, {
    dimensions,
    depthReturnFactor: context.terms.depthReturnFactor,
    maximumRecursiveDepth: context.terms.maximumRecursiveDepth,
  });
  if (!evaluated.ok) return { ok: false, ruleId: evaluated.ruleId, reason: evaluated.reason };
  const evaluation = evaluated.evaluation;
  const conserved = compositeLawConserves(parents, evaluation, dimensions);
  if (!conserved.ok) return { ok: false, ruleId: 'T2', reason: conserved.detail };
  const hedonicValue = compositeHedonicValue(
    context.hedonicPricing,
    evaluation.coordinates,
    evaluation.outputQuantity,
  );
  const reading: CompositeAuditReading = {
    specificationId,
    depth: evaluation.depth,
    externalInputCost: evaluation.externalInputCost,
    hedonicValue,
    coordinates: evaluation.coordinates,
  };
  const failure = firstCompositeAuditFailure(
    reading,
    compositePricingTerms(context.terms),
    dimensions,
  );
  if (failure !== undefined) return { ok: false, ruleId: failure.ruleId, reason: failure.detail };
  return {
    ok: true,
    reading: {
      depth: evaluation.depth,
      outputQuantity: evaluation.outputQuantity,
      coordinates: evaluation.coordinates,
      externalInputCost: evaluation.externalInputCost,
      hedonicValue,
    },
  };
}

/** One registration: refusal (nothing committed), review refusal (a fact, no fee) or a record. */
export function handleCompositeRegister(input: {
  readonly projection: WorldProjection;
  readonly context: CompositeContext;
  readonly registrantId: string;
  readonly parentIds: readonly string[];
  readonly quantities: Readonly<Record<string, number>>;
  readonly outputCommodity: string;
  readonly processId: string;
  readonly transactionId: string;
  readonly at: number;
  readonly label?: string;
}): W3PropertyHandlerResult {
  const { projection, context } = input;
  if (!context.goods.includes(input.outputCommodity)) return w3Refused('composite:unknown-output');
  const resolved = new Map<string, NonNullable<ReturnType<typeof compositeParentOf>>>();
  for (const artifactId of input.parentIds) {
    const parent = compositeParentOf(projection, context, artifactId);
    if (parent !== undefined) resolved.set(artifactId, parent);
  }
  const parents: CompositeParent[] = input.parentIds.map((artifactId) => ({
    artifactId,
    productFamily: resolved.get(artifactId)?.parent.productFamily ?? 'unregistered',
  }));
  const fee = context.terms.registrationFee;
  const decision = decideCompositeRegistration({
    state: compositesOf(projection),
    registrantId: input.registrantId,
    content: {
      parents,
      quantities: input.quantities,
      outputCommodity: input.outputCommodity,
      lawId: COMPOSITE_LAW_ID,
    },
    processId: input.processId,
    at: input.at,
    isRegistered: (artifactId) => resolved.has(artifactId),
    holds: (artifactId) => partyHoldsArtifact(projection, input.registrantId, artifactId, input.at),
    review: (spec: CompositeInventionSpec) =>
      compositeReview(
        context,
        spec.parents.map((parent) => ({
          ...resolved.get(parent.artifactId)!.parent,
          quantity: input.quantities[parent.artifactId]!,
        })),
        spec.specificationId,
      ),
    ...(input.label === undefined ? {} : { label: input.label }),
  });
  if (decision.status === 'refused') return w3Refused(decision.reason);
  if (decision.status === 'review-refused')
    return w3Accepted(
      [
        {
          type: 'CompositeInventionRefused',
          payload: {
            specificationId: decision.specificationId,
            ruleId: decision.ruleId,
            reason: decision.reason,
            at: input.at,
            registrantId: input.registrantId,
          },
        },
      ],
      { status: 'refused', ruleId: decision.ruleId, reason: decision.reason },
    );
  const balance = propertyPartyBalance(projection, input.registrantId) ?? 0;
  if (balance + 1e-9 < fee) return w3Refused('composite:fee-unpaid');
  const record = decision.record;
  const transaction =
    fee > 0
      ? balancedTransaction(input.transactionId, 'composite-registration', [
          { account: propertyPartyAccount(projection, input.registrantId), amount: -fee },
          { account: TREASURY_ACCOUNT, amount: fee },
        ])
      : undefined;
  return w3Accepted(
    [
      {
        type: 'CompositeInventionRegistered',
        payload: {
          specification: record.spec,
          process: {
            version: 'composite-invention-v1',
            processId: input.processId,
            inputArtifactIds: record.spec.parents.map((parent) => parent.artifactId),
            inputProductFamilies: record.spec.parents.map((parent) => parent.productFamily),
            outputCommodity: record.spec.outputCommodity,
            outputQuantity: record.reading.outputQuantity,
            lawId: record.spec.lawId,
          },
          ...(transaction === undefined ? {} : { transaction }),
          registrantId: record.registrantId,
          quantities: record.quantities,
          reading: record.reading,
          ...(record.label === undefined ? {} : { label: record.label }),
        },
      },
    ],
    {
      status: 'registered',
      specificationId: record.spec.specificationId,
      reading: record.reading,
    },
  );
}

/**
 * One production run of `batches` times the registered recipe. Real goods leave and arrive; a
 * licensed run pays its royalty in the same commit; nothing here blocks an unlicensed run.
 */
export function handleCompositeProduce(input: {
  readonly projection: WorldProjection;
  readonly context: CompositeContext;
  readonly specificationId: string;
  readonly producerId: string;
  readonly batches: number;
  readonly runId: string;
  readonly at: number;
}): W3PropertyHandlerResult {
  const { projection, context } = input;
  const record = compositesOf(projection).records[input.specificationId];
  if (record === undefined) return w3Refused('composite:unknown-specification');
  if (!Number.isSafeInteger(input.batches) || input.batches <= 0)
    return w3Refused('composite:batches');
  const patents = w3PropertyStateOf(projection).patents ?? emptyPatentLedger();
  const patentId = patents.byArtifact[input.specificationId];
  const patent = patentId === undefined ? undefined : patents.patents[patentId];
  const published = patent !== undefined; // a patent publishes the full specification
  const holds = partyHoldsArtifact(projection, input.producerId, input.specificationId, input.at);
  if (!holds && !published) return w3Refused('composite:specification-not-known');
  const agent = projection.agents[input.producerId];
  if (agent === undefined) return w3Refused('composite:producer-not-a-resident');
  const inputs: Record<string, number> = {};
  for (const parent of record.spec.parents) {
    const resolved = compositeParentOf(projection, context, parent.artifactId);
    if (resolved === undefined) return w3Refused(`composite:parent-gone:${parent.artifactId}`);
    const quantity = (record.quantities[parent.artifactId] ?? 0) * input.batches;
    inputs[resolved.inputCommodity] =
      Math.round(((inputs[resolved.inputCommodity] ?? 0) + quantity) * 1e9) / 1e9;
  }
  for (const [commodity, quantity] of Object.entries(inputs))
    if ((agent.inventory[commodity] ?? 0) + 1e-9 < quantity)
      return w3Refused(`composite:inputs-missing:${commodity}`);
  const quantity = record.reading.outputQuantity * input.batches;
  const outputValue = roundCents(
    quantity * Math.max(0, context.priceOf(record.spec.outputCommodity)),
  );
  const license =
    patent !== undefined &&
    patentInForce(patent, input.at) &&
    patent.grant.holderId !== input.producerId
      ? activeLicenseFor(projection, input.producerId, input.specificationId, input.at)
      : undefined;
  const facts: { type: string; payload: unknown }[] = [
    {
      type: 'CompositeProduced',
      payload: {
        runId: input.runId,
        specificationId: input.specificationId,
        producerId: input.producerId,
        inputs,
        outputCommodity: record.spec.outputCommodity,
        quantity,
        outputValue,
        ...(license === undefined ? {} : { licenseId: license.licenseId }),
        at: input.at,
      },
    },
  ];
  if (license !== undefined) {
    const amount = patentRoyaltyDue(license, quantity);
    if (amount > 0) {
      if ((propertyPartyBalance(projection, input.producerId) ?? 0) + 1e-9 < amount)
        return w3Refused('composite:royalty-unpaid');
      const transaction = balancedTransaction(`${input.runId}:royalty`, 'patent-royalty', [
        { account: propertyPartyAccount(projection, input.producerId), amount: -amount },
        { account: propertyPartyAccount(projection, license.licensorId), amount },
      ]);
      if (transaction !== undefined)
        facts.push({
          type: 'PatentRoyaltyPaid',
          payload: {
            licenseId: license.licenseId,
            patentId: license.patentId,
            units: quantity,
            amount,
            runId: input.runId,
            transaction,
            at: input.at,
          },
        });
    }
  }
  const infringing =
    patent !== undefined &&
    patentInForce(patent, input.at) &&
    patent.grant.holderId !== input.producerId &&
    license === undefined;
  return w3Accepted(facts, { runId: input.runId, quantity, infringing });
}

/**
 * The founding T11/T12 audit: every combination of two or three distinct law outputs at depth 1,
 * and every deeper chain that adds one more output to a reachable composite, up to the depth cap,
 * one unit of each parent. Prices are the definition's reference prices.
 */
export function auditCompositeFounding(input: {
  readonly terms: CompositeTerms;
  readonly attributeSpace: AttributeSpaceTerms;
  readonly hedonicPricing: HedonicPricing;
  readonly combinationLaws: readonly CombinationLaw[];
  readonly prices: Readonly<Record<string, number>>;
}): CompositeAuditReport {
  const outputs = [...new Set(input.combinationLaws.map((law) => law.outputCommodity))]
    .filter((commodity) => pointOf(input.attributeSpace, commodity) !== undefined)
    .sort();
  const base: CompositeLawParent[] = outputs.map((commodity) => ({
    artifactId: commodity,
    productFamily: commodity,
    depth: 0,
    quantity: 1,
    coordinates: pointOf(input.attributeSpace, commodity)!,
    unitInputCost: input.prices[commodity] ?? 0,
  }));
  const context: CompositeContext = {
    terms: input.terms,
    attributeSpace: input.attributeSpace,
    hedonicPricing: input.hedonicPricing,
    combinationLaws: input.combinationLaws,
    rootArtifactIds: [],
    goods: outputs,
    priceOf: (commodity) => input.prices[commodity] ?? 0,
  };
  const readings: CompositeAuditReading[] = [];
  const evaluate = (parents: readonly CompositeLawParent[], id: string) => {
    const evaluated = evaluateCompositeLaw(parents, {
      dimensions: input.attributeSpace.dimensions,
      depthReturnFactor: input.terms.depthReturnFactor,
      maximumRecursiveDepth: input.terms.maximumRecursiveDepth + 1,
    });
    if (!evaluated.ok) return undefined;
    const evaluation = evaluated.evaluation;
    const reading: CompositeAuditReading = {
      specificationId: id,
      depth: evaluation.depth,
      externalInputCost: evaluation.externalInputCost,
      hedonicValue: compositeHedonicValue(
        context.hedonicPricing,
        evaluation.coordinates,
        evaluation.outputQuantity,
      ),
      coordinates: evaluation.coordinates,
    };
    readings.push(reading);
    return { evaluation, reading };
  };
  let frontier: CompositeLawParent[] = [];
  for (let i = 0; i < base.length; i += 1)
    for (let j = i + 1; j < base.length; j += 1) {
      const pair = [base[i]!, base[j]!];
      const id = `${base[i]!.artifactId}+${base[j]!.artifactId}`;
      const result = evaluate(pair, id);
      if (result !== undefined)
        frontier.push({
          artifactId: id,
          productFamily: id,
          depth: result.evaluation.depth,
          quantity: 1,
          coordinates: result.evaluation.coordinates,
          unitInputCost: result.evaluation.externalInputCost / result.evaluation.outputQuantity,
        });
      for (let k = j + 1; k < base.length; k += 1)
        evaluate([base[i]!, base[j]!, base[k]!], `${id}+${base[k]!.artifactId}`);
    }
  // Deeper chains: one reachable composite plus one more output, up to one past the cap so the
  // cap itself is exercised (a reading above the cap is a T12 finding the gate must refuse).
  for (let depth = 2; depth <= input.terms.maximumRecursiveDepth + 1; depth += 1) {
    const next: CompositeLawParent[] = [];
    for (const composite of frontier.slice(0, 64))
      for (const output of base) {
        const id = `${composite.artifactId}+${output.artifactId}`;
        const result = evaluate([composite, output], id);
        if (result !== undefined && depth <= input.terms.maximumRecursiveDepth)
          next.push({
            artifactId: id,
            productFamily: id,
            depth: result.evaluation.depth,
            quantity: 1,
            coordinates: result.evaluation.coordinates,
            unitInputCost: result.evaluation.externalInputCost / result.evaluation.outputQuantity,
          });
      }
    frontier = next;
  }
  // Readings above the cap are the registry's refusals, not founding errors: the audit proves the
  // cap holds by checking that the law refuses them.
  const withinCap = readings.filter(
    (reading) => reading.depth <= input.terms.maximumRecursiveDepth,
  );
  const capRefuses = readings
    .filter((reading) => reading.depth > input.terms.maximumRecursiveDepth)
    .every(
      (reading) =>
        !evaluateCompositeLaw(
          [
            {
              artifactId: 'a',
              productFamily: 'a',
              depth: reading.depth - 1,
              quantity: 1,
              coordinates: {},
              unitInputCost: 0,
            },
            {
              artifactId: 'b',
              productFamily: 'b',
              depth: 0,
              quantity: 1,
              coordinates: {},
              unitInputCost: 0,
            },
          ],
          {
            dimensions: [],
            depthReturnFactor: input.terms.depthReturnFactor,
            maximumRecursiveDepth: input.terms.maximumRecursiveDepth,
          },
        ).ok,
    );
  const report = auditCompositeReadings(
    withinCap,
    compositePricingTerms(input.terms),
    input.attributeSpace.dimensions,
  );
  return capRefuses
    ? report
    : {
        readings: report.readings,
        findings: [
          ...report.findings,
          { ruleId: 'T12', specificationId: 'depth-cap', detail: 'cap-not-enforced' },
        ],
      };
}
