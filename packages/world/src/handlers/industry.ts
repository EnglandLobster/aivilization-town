import { isEnterpriseWorkplace } from '../townFacilities';
/**
 * Making something of one's own: trying a recipe out, registering what came of it, and making it
 * again.
 *
 * The town checks where the maker is, what the stock holds, the tools and the time, lets the pure
 * evaluator work out what will come of it, and takes the inputs out of the stock; the maker is busy
 * until it is done, and only then do the goods enter the stock (`making.ts`). Trying out may go wrong (a hidden
 * parameter drawn from the town's seed); a registered recipe comes out as it should every time.
 */
import {
  createEventEnvelope,
  createSeededRandom,
  reasonOfError,
  refusal,
  type RefusalReason,
} from '@aivilization/sim-core';
import {
  auditProductDefinition,
  createProductDefinition,
  decideProductRegistration,
  evaluateTransformation,
  isGoodLabel,
  productDefinitionIdFor,
  type MethodEvaluationBatch,
  type MethodSpec,
  type ProductDefinition,
  type UseSpaceTerms,
} from '@aivilization/industry';
import {
  enterpriseDelegatedAuthority,
  ownsAlone,
  isEnterpriseOperational,
  type EnterpriseState,
} from '@aivilization/enterprise';
import {
  PRODUCT_DEFINITION_EVENT_VERSION,
  RECIPE_MAKING_VERSION,
  type INDUSTRY_EVENT_TYPES,
  type IndustryEventPayloadByType,
} from '../industryEvents';
import { allocateMethodInputs } from '../industryFactory';
import {
  goodCoordinates,
  industryStateOf,
  isTownsOwnGood,
  mayMakeRecipe,
  triedBy,
} from '../industryProjection';
import { homeSupplies, stockProfiles, stockTools } from '../industryStock';
import { makingEndedEvent, makingOf, makingOutcome } from '../making';
import { goodsUsed } from '../partialWork';
import type { HomeKitchen } from '../industryTerms';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';

/** The longest anybody works at one thing in one go. */
const LONGEST_SITTING_MS = 8 * 3_600_000;

export type IndustryCommand<TPayload> = {
  readonly id: string;
  readonly simulationId: string;
  readonly actorId: string;
  readonly issuedAt: number;
  readonly payload: TPayload;
};

export type IndustryHandlerResult =
  | {
      readonly status: 'accepted';
      readonly events: readonly WorldEvent[];
      readonly data: Readonly<Record<string, unknown>>;
    }
  | { readonly status: 'rejected'; readonly reason: RefusalReason };

const rejected = (reason: RefusalReason): IndustryHandlerResult => ({ status: 'rejected', reason });

function industryEvent<TType extends (typeof INDUSTRY_EVENT_TYPES)[number]>(
  command: IndustryCommand<unknown>,
  nextSequence: number,
  type: TType,
  payload: IndustryEventPayloadByType[TType],
): Extract<WorldEvent, { readonly type: TType }> {
  // eslint-disable-next-line no-restricted-syntax -- validated envelope boundary: type and payload are tied by IndustryEventPayloadByType.
  return createEventEnvelope({
    id: `${command.id}:event:0`,
    simulationId: command.simulationId,
    commandId: command.id,
    type,
    payload,
    occurredAt: command.issuedAt,
    sequence: nextSequence,
  }) as unknown as Extract<WorldEvent, { readonly type: TType }>;
}

/** The deterministic hidden parameter of one trial, from the town seed and the trial fact id. */
function hiddenParameterOf(seed: string, trialId: string): number {
  return createSeededRandom(`${seed}:${trialId}:hidden-parameter`).nextFloat() * 2 - 1;
}

/**
 * Why somebody's making cannot be called so. The port, the shops and the trades take the town's own
 * goods by name alone, so no other thing goes by one of those names.
 */
const labelRefusal = (projection: WorldProjection, label: string): RefusalReason | undefined =>
  !isGoodLabel(label)
    ? refusal('recipe:name')
    : isTownsOwnGood(projection, label)
      ? refusal('recipe:name-taken', { label })
      : undefined;

/** Whether somebody belongs to this place: they live there, or work at the firm that has it. */
const belongsAt = (w: WorldProjection, id: string, placeId: string): boolean =>
  w.agents[id]?.residenceLocationId === placeId ||
  Object.values(w.enterprises).some(
    (firm) =>
      isEnterpriseOperational(firm) &&
      isEnterpriseWorkplace(w, firm.enterpriseId, placeId) &&
      [firm.ownerAgentId, ...firm.employeeAgentIds].some((one) => String(one) === id),
  );

/** Whether one may use the stove of a place: with somebody there who belongs to it, oneself or a host. */
const mayUseStove = (w: WorldProjection, placeId: string): boolean =>
  Object.values(w.agents).some(
    ({ agentId, locationId }) =>
      locationId === placeId &&
      w.transitByAgent?.[agentId] === undefined &&
      belongsAt(w, agentId, placeId),
  );

/**
 * Why the maker cannot do it where they are: for the firm at the firm, for themselves at home or
 * where somebody has them in.
 */
function placeRefusal(
  projection: WorldProjection,
  actorId: string,
  firm: EnterpriseState | undefined,
): RefusalReason | undefined {
  const maker = projection.agents[actorId]!;
  const here = maker.locationId;
  const travelling = projection.transitByAgent?.[actorId] !== undefined;
  if (firm === undefined)
    return !travelling && here !== null && mayUseStove(projection, here)
      ? undefined
      : refusal('recipe:place-required', {
          placeId: maker.residenceLocationId ?? null,
          firmName: null,
        });
  return here !== null && !travelling && isEnterpriseWorkplace(projection, firm.enterpriseId, here)
    ? undefined
    : refusal('recipe:place-required', {
        placeId: firm.placeId ?? null,
        firmName: firm.name,
      });
}

export type RecipeMakingInput = {
  readonly command: IndustryCommand<{
    /** The firm it is made for, out of its stock; absent: the maker's own. */
    readonly enterpriseId?: string;
    /** The label, or the registered recipe that is made again. */
    readonly what:
      | {
          readonly label: string;
          readonly method: MethodSpec;
          readonly parameters: Readonly<Record<string, number>>;
        }
      | { readonly recipeId: string };
    /** How many times over. */
    readonly times: number;
  }>;
  readonly projection: WorldProjection;
  readonly space: UseSpaceTerms;
  readonly maxDepth: number;
  readonly seed: string;
  readonly trade?: string;
  /** What a place has for whoever makes something there for themselves. */
  readonly home?: HomeKitchen;
  /** Who else lives there: what one of a family has got right, any of them makes again at home. */
  readonly family?: readonly string[];
  /** The maker's practice in this trade, in [0, 1]. */
  readonly proficiency: number;
  readonly nextSequence: number;
};

export function handleRecipeMaking(input: RecipeMakingInput): IndustryHandlerResult {
  const { command, projection, space } = input;
  const { actorId, issuedAt, payload } = command;
  const maker = projection.agents[actorId];
  if (maker === undefined) return rejected('industry:unknown-actor');
  const busy = projection.activityTimeByAgent[actorId];
  if (busy !== undefined && busy.availableAt > issuedAt)
    return rejected(refusal('agent-busy', { activity: busy.activity, until: busy.availableAt }));
  const firm =
    payload.enterpriseId === undefined ? undefined : projection.enterprises[payload.enterpriseId];
  if (payload.enterpriseId !== undefined) {
    if (firm === undefined) return rejected('enterprise is missing');
    if (!isEnterpriseOperational(firm))
      return rejected(refusal('enterprise is bankrupt or closed'));
    if (
      !ownsAlone(firm, maker.agentId) &&
      !enterpriseDelegatedAuthority(firm, maker.agentId, 'produce')
    )
      return rejected(refusal('enterprise-owner-only'));
  }

  const { what } = payload;
  const repeated = 'recipeId' in what;
  const cooks = [actorId, ...(firm === undefined ? (input.family ?? []) : [])];
  const known = repeated
    ? industryStateOf(projection).products.definitions[what.recipeId]
    : undefined;
  const record =
    known !== undefined && cooks.some((id) => mayMakeRecipe(projection, id, known.definitionId))
      ? { ...known.definition, displayName: known.displayName }
      : repeated && firm === undefined
        ? triedBy(projection, cooks).find((one) => one.definitionId === what.recipeId)
        : undefined;
  if (repeated && record === undefined)
    return rejected(
      known === undefined
        ? refusal('recipe:unknown')
        : refusal('recipe:not-yours', { registrantId: known.registrantId }),
    );
  const { label, method, parameters } =
    record === undefined
      ? (what as Exclude<typeof what, { readonly recipeId: string }>)
      : { label: record.displayName, method: record.method, parameters: record.parameters };
  const misnamed = repeated ? undefined : labelRefusal(projection, label);
  if (misnamed !== undefined) return rejected(misnamed);

  const place = placeRefusal(projection, actorId, firm);
  if (place !== undefined) return rejected(place);

  const holder = {
    projection,
    ownerId: firm?.enterpriseId ?? actorId,
    inventory: (firm ?? maker).inventory,
    space,
  };
  const home =
    firm === undefined && input.home !== undefined && maker.locationId !== null
      ? homeSupplies(holder, input.home, maker.locationId)
      : undefined;
  const stock = [...(home?.stock ?? []), ...stockProfiles(holder)];
  const inputs = allocateMethodInputs(method, stock, payload.times);
  if ('missingSlot' in inputs) {
    const slot = method.inputs.find((one) => one.slotId === inputs.missingSlot)!;
    const commodity = slot.requirement.preferredDefinitionId ?? slot.slotId;
    return rejected(
      refusal('goods-short', {
        commodity,
        required: Math.round(slot.requirement.quantity * payload.times * 1e6) / 1e6,
        available: holder.inventory[commodity] ?? 0,
      }),
    );
  }
  const inputBatches: readonly MethodEvaluationBatch[] = inputs.entries;
  const depth = 1 + Math.max(...inputBatches.map((one) => one.batch.provenanceDepth));
  if (depth > input.maxDepth)
    return rejected(refusal('recipe:too-many-steps', { most: input.maxDepth }));
  const lineage = {
    parentDefinitionIds: [...new Set(inputBatches.map((one) => one.batch.definitionId))].sort(),
  };
  const definitionId = productDefinitionIdFor({
    version: 'product-definition-v1',
    method,
    family: method.family,
    parameters,
    depth,
    lineage,
  });
  const tools = [...(home?.tools ?? []), ...stockTools(holder)].map(
    ({ batchId, capabilities, durability }) => ({
      batchId,
      capabilities,
      durability,
    }),
  );
  const environment = { hiddenParameter: repeated ? 0 : hiddenParameterOf(input.seed, command.id) };
  const evaluation = evaluateTransformation({
    spec: method,
    space: { ...space, points: [] },
    batches: inputBatches,
    parameters,
    workerProficiency: input.proficiency,
    tools,
    batchesToMake: payload.times,
    environment,
  });
  if (!evaluation.ok) {
    const [cause, capability] = evaluation.reason.split(':');
    return rejected(
      (cause === 'tool-required' || cause === 'tool-exhausted') && capability !== undefined
        ? refusal('recipe:tool-needed', { capability })
        : evaluation.reason,
    );
  }
  const durationMs = Math.max(1, Math.round(evaluation.durationMs));
  if (durationMs > LONGEST_SITTING_MS)
    return rejected(
      refusal('recipe:too-long', {
        mostTimes: Math.floor((LONGEST_SITTING_MS * payload.times) / durationMs),
      }),
    );
  return {
    status: 'accepted',
    events: [
      industryEvent(command, input.nextSequence, 'RecipeMakingStarted', {
        version: RECIPE_MAKING_VERSION,
        trialId: command.id,
        actorId,
        ownerId: holder.ownerId,
        ownerKind: firm === undefined ? 'agent' : 'enterprise',
        method,
        methodId: method.methodId,
        family: method.family,
        parameters,
        definitionId,
        displayName: label,
        depth,
        lineage,
        workerProficiency: input.proficiency,
        ...(input.trade === undefined ? {} : { trade: input.trade }),
        batchesToMake: payload.times,
        inputBatches: structuredClone(inputBatches),
        tools,
        environment,
        dimensions: space.dimensions,
        evaluation: { ...evaluation, output: { ...evaluation.output, definitionId } },
        ...(repeated ? { repeated: true as const } : {}),
        at: issuedAt,
      }),
    ],
    data: {
      recipeId: definitionId,
      used: goodsUsed(evaluation),
    },
  };
}

/** Put down what one is making. */
export function handleRecipeMakingStop(input: {
  readonly command: IndustryCommand<unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): IndustryHandlerResult {
  const { command, projection, nextSequence } = input;
  const making = makingOf(projection, command.actorId);
  if (making === undefined) return rejected(refusal('industry:nothing-under-way'));
  const { made, returned } = makingOutcome(making, command.issuedAt);
  return {
    status: 'accepted',
    events: [
      makingEndedEvent(
        {
          at: command.issuedAt,
          simulationId: command.simulationId,
          requestId: command.id,
          nextSequence,
        },
        making,
        'stopped',
      ),
    ],
    data: { name: making.displayName, made, returned },
  };
}

export type RecipeRegistrationInput = {
  readonly command: IndustryCommand<{
    readonly recipeId: string;
    readonly label?: string;
    readonly isPublic?: boolean;
  }>;
  readonly projection: WorldProjection;
  readonly space: UseSpaceTerms;
  readonly maxDepth: number;
  /** Children of theirs: what a child got right, a parent registers. */
  readonly children?: readonly string[];
  readonly nextSequence: number;
};

/** Register what one tried out with success, or change the label or openness of one's own recipe. */
export function handleRecipeRegistration(input: RecipeRegistrationInput): IndustryHandlerResult {
  const { command, projection } = input;
  const { actorId, issuedAt, payload } = command;
  if (projection.agents[actorId] === undefined) return rejected('industry:unknown-actor');
  const misnamed =
    payload.label === undefined ? undefined : labelRefusal(projection, payload.label);
  if (misnamed !== undefined) return rejected(misnamed);
  const state = industryStateOf(projection);
  const existing = state.products.definitions[payload.recipeId];
  const told = (label: string, isPublic: boolean) => ({
    recipeId: payload.recipeId,
    name: label,
    isPublic,
  });
  if (existing !== undefined) {
    if (existing.registrantId !== actorId)
      return rejected(
        refusal('recipe:already-registered', {
          recipeId: payload.recipeId,
          registrantId: existing.registrantId,
        }),
      );
    const label = payload.label ?? existing.displayName;
    const isPublic = payload.isPublic ?? existing.isPublic;
    return {
      status: 'accepted',
      events: [
        industryEvent(command, input.nextSequence, 'ProductDefinitionLabelChanged', {
          version: PRODUCT_DEFINITION_EVENT_VERSION,
          definitionId: payload.recipeId,
          displayName: label,
          isPublic,
          by: actorId,
          at: issuedAt,
        }),
      ],
      data: told(label, isPublic),
    };
  }
  const trial = triedBy(projection, [actorId, ...(input.children ?? [])]).find(
    (one) => one.definitionId === payload.recipeId && one.evaluation.output.quantity > 0,
  );
  if (trial === undefined) return rejected(refusal('recipe:not-tried'));
  let definition: ProductDefinition;
  try {
    definition = createProductDefinition({
      draft: {
        displayName: payload.label ?? trial.displayName,
        description: '',
        method: trial.method,
        family: trial.family,
        parameters: trial.parameters,
        depth: trial.depth,
        lineage: trial.lineage,
      },
      authorId: actorId,
      createdAt: issuedAt,
      sourceTrialFactId: trial.trialId,
      policyVersion: 'transformation-laws-v1',
    });
  } catch (error) {
    return rejected(reasonOfError(error));
  }
  // What it was made of may itself be somebody's making, which the town's own table does not list.
  const known = new Set(input.space.points.map((point) => point.definitionId));
  const madeInputs = trial.lineage.parentDefinitionIds.flatMap((commodity) => {
    const coordinates = known.has(commodity)
      ? undefined
      : goodCoordinates(projection, undefined, commodity);
    return coordinates === undefined ? [] : [{ definitionId: commodity, coordinates }];
  });
  const audit = auditProductDefinition(
    definition,
    { ...input.space, points: [...input.space.points, ...madeInputs] },
    { maxDepth: input.maxDepth },
  );
  const decision = decideProductRegistration(state.products, {
    definition,
    registrantId: actorId,
    registeredAt: issuedAt,
    isPublic: payload.isPublic ?? false,
    audit: audit.ok
      ? { ok: true }
      : { ok: false, reason: audit.findings.map((one) => `${one.code}:${one.detail}`).join(',') },
  });
  if (decision.status !== 'registered')
    return rejected('reason' in decision ? `product:${decision.reason}` : 'product:duplicate');
  return {
    status: 'accepted',
    events: [
      industryEvent(command, input.nextSequence, 'ProductDefinitionRegistered', {
        version: PRODUCT_DEFINITION_EVENT_VERSION,
        record: decision.record,
        at: issuedAt,
      }),
    ],
    data: told(decision.record.displayName, decision.record.isPublic),
  };
}
