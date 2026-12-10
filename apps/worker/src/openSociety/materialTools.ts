import {
  effectiveController,
  personallyControls,
  personalControlAuthorization,
  type ControlAuthorizationPort,
} from '@aivilization/authority';
import {
  residentMaterialEvent,
  residentProductEvent,
  productionEmployer,
  mayStoreWorldPremises,
  premisesFacilityAvailability,
  settleResidentMaterialEvent,
  regrowResidentMaterialSourcesEvent,
  applyWorldEvent,
  type MaterialAuthorization,
  type WorldEvent,
} from '@aivilization/world';
import type {
  MaterialStock,
  MaterialProduction,
  MaterialCommand,
  MaterialSource,
} from '@aivilization/materials';
import {
  materialProductionWorkWindow,
  materialSourceLaborCapacity,
  materialSourceRecipe,
  residentMaterialExperience,
  residentMaterialPace,
  residentProduct,
  type MaterialRecipe,
} from '@aivilization/materials';
import { enterpriseController, enterpriseControlVersion } from '@aivilization/enterprise';
import type { CollectiveResourceAction } from '@aivilization/collaboration';
import type { OpenSocietyState, OpenSocietyManifest, ResidentExperience } from './types';
import type { ToolExecution } from './informationTools';
import { controllerAvailable, principalVisibleTo } from './resourceControlAccess';
import { parseMaterialCommand } from './materialCommands';
import { ToolRefusal, stringArg, pageItems, numberArg } from './arguments';
import { nearestFirst } from './nearby';
import { digest } from './journal';
import { worldExperiences } from './worldTools';
import { openWorldPolicies } from './manifest';
import { withMoodWorldPolicy } from './mood/moodPolicy';
import { townDefinitionOf } from './townDefinition';
import { ownLaborContext } from './laborContext';
import { applyOpenSocietyEffects } from './state';
import { freshId, withCurrentRevisions } from './mechanicalArguments';
export function materialAuthorization(
  s: OpenSocietyState,
  authorize: ControlAuthorizationPort,
): MaterialAuthorization {
  return {
    authorize,
    controlAvailable: (c) => controllerAvailable(s, c),
    mayStoreAt: (actor, id) =>
      s.world.agents[actor]?.locationId === id &&
      !!s.world.locations[id] &&
      mayStoreWorldPremises(s.world, actor, id),
    // The materials domain also holds the source reservation through settlement.
    hasExternalObligation: (id) =>
      Object.values(s.world.premises?.projects ?? {}).some(
        (p) => p.status === 'open' && p.reservations.some((r) => r.sourceStockId === id),
      ),
  };
}
const controller = (s: OpenSocietyState, v: MaterialStock, a: string) =>
  principalVisibleTo(s, effectiveController(v), a);
const target = (s: OpenSocietyState, v: MaterialStock, a: string) =>
  !!v.control.offer &&
  v.control.offer.expiresAt > s.world.clock.now &&
  principalVisibleTo(s, v.control.offer.target, a);
const readable = (s: OpenSocietyState, v: MaterialStock, a: string) =>
  controller(s, v, a) || target(s, v, a) || v.readers.includes(a);
const discoverable = (s: OpenSocietyState, v: MaterialStock, a: string) =>
  readable(s, v, a) || v.contributors.includes(a);
const jobReadable = (s: OpenSocietyState, j: MaterialProduction, a: string) =>
  j.workers.includes(a) ||
  (!!s.world.materials?.stocks[j.stockId] && readable(s, s.world.materials.stocks[j.stockId]!, a));
const metadata = (v: MaterialStock) => ({
  id: v.id,
  title: v.title,
  locationId: v.locationId,
  revision: v.revision,
  status: v.status,
  controller: effectiveController(v),
  controlVersion: v.control.version,
  ...(v.control.offer ? { offer: v.control.offer } : {}),
});
function execute(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  a: string,
  c: MaterialCommand,
  requestId: string,
  authorize: ControlAuthorizationPort,
  enterpriseId?: string,
): ToolExecution {
  const d = residentMaterialEvent({
    projection: s.world,
    actorId: a,
    command: c,
    authorization: materialAuthorization(s, authorize),
    requestId: `materials-${digest([a, requestId]).slice(0, 32)}`,
    simulationId: m.simulationId,
    nextSequence: s.worldSequence + 1,
    policies: withMoodWorldPolicy(
      m,
      openWorldPolicies(
        m.seed,
        s.world,
        m.rhythm,
        m.canonicalPolicyContinuation,
        townDefinitionOf(m),
      ),
    ),
    ...(enterpriseId ? { enterpriseId } : {}),
  });
  if (!d.accepted) throw new ToolRefusal(d.reason);
  const records = d.events.flatMap((e) =>
    e.type === 'ResidentMaterialsCommitted'
      ? e.payload.events.flatMap((v) => (v.type === 'MaterialReceiptRecorded' ? [v.receipt] : []))
      : [],
  );
  return {
    data: {
      receipts: records,
      ...(s.world.productiveEmployment
        ? { labor: ownLaborContext(d.events.reduce(applyWorldEvent, s.world), a) }
        : {}),
    },
    effects: { worldEvents: d.events, experiences: worldExperiences(s, d.events, a) },
  };
}
export function executeMaterialTool(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  a: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
): ToolExecution {
  if (
    Object.hasOwn(args, 'enterpriseId') &&
    (typeof args.enterpriseId !== 'string' || !args.enterpriseId.trim())
  )
    throw new ToolRefusal('invalid-production-employer-id');
  const state = s.world.materials;
  if (!state) throw new ToolRefusal('materials-not-enabled');
  const id = stringArg(args, 'id'),
    result = (data: unknown) => ({ data, effects: {} });
  // Only the caller's own committed practice; other residents' experience stays private.
  // Under skilled-work-v1 also the caller's own education; nobody else's is shown.
  const paced = !!(state.expertise || state.skilledWork);
  const ownPace = (recipe: MaterialRecipe) => {
    const educationScore = s.world.agents[a]?.educationScore ?? 0;
    const multiplier = residentMaterialPace(state, a, recipe, educationScore);
    return {
      ...(state.expertise ? { experienceMs: residentMaterialExperience(state, a, recipe) } : {}),
      ...(state.skilledWork ? { educationScore } : {}),
      multiplier,
      workMsPerUnit: Math.max(1, Math.round(recipe.workMs * multiplier)),
    };
  };
  if (name === 'sources.list' || name === 'sources.read') {
    if (!state.extraction) throw new ToolRefusal('finite-material-sources-not-enabled');
    const source = state.extraction.sources[id];
    if (name === 'sources.read' && !source) throw new ToolRefusal('material-source-not-found');
    const sourceMetadata = (v: MaterialSource) => ({
      ...v,
      laborSlots: materialSourceLaborCapacity(state, v.id, s.world.clock.now),
      ...(paced ? { yourPace: ownPace(materialSourceRecipe(v)) } : {}),
    });
    return result({
      policy: state.extraction.policy,
      origin: state.extraction.origin ?? null,
      ...(state.regrowth
        ? {
            regrowth: {
              ...state.regrowth.policy,
              meaning:
                'A source below its original quantity regrows this share of that quantity per simulated day, in whole units, never above the original.',
            },
          }
        : {}),
      ...(name === 'sources.list'
        ? pageItems(
            nearestFirst(
              s.world,
              a,
              Object.values(state.extraction.sources).sort((a, b) =>
                a.id.localeCompare(b.id, 'en'),
              ),
              (v) => v.locationId,
            ).map(sourceMetadata),
            args,
          )
        : { source: sourceMetadata(source!) }),
      gatherWith: 'town production gather',
      workWith: 'town production start',
      capacityMeaning:
        'Raw-source labor slots are separate from indoor workstations. Buildings do not increase these slots; counts are current facts, not reservations or a promise of future availability.',
    });
  }
  if (name === 'production.define') {
    const inputs = args.inputs;
    if (
      !inputs ||
      typeof inputs !== 'object' ||
      Array.isArray(inputs) ||
      !Object.values(inputs).every((q) => typeof q === 'number')
    )
      throw new ToolRefusal('invalid-product-inputs: JSON object of good names to whole units');
    const d = residentProductEvent({
      projection: s.world,
      actorId: a,
      command: {
        id,
        name: stringArg(args, 'name'),
        description: typeof args.description === 'string' ? args.description : '',
        inputs: inputs as Record<string, number>,
        outputQuantity: Object.hasOwn(args, 'outputQuantity')
          ? numberArg(args, 'outputQuantity')
          : 1,
        ...(Object.hasOwn(args, 'workMs') ? { workMs: numberArg(args, 'workMs') } : {}),
      },
      authorization: materialAuthorization(s, personalControlAuthorization(a)),
      requestId: `materials-${digest([a, requestId]).slice(0, 32)}`,
      simulationId: m.simulationId,
      nextSequence: s.worldSequence + 1,
    });
    if (!d.accepted) throw new ToolRefusal(d.reason);
    return {
      data: {
        product: residentProduct(d.events.reduce(applyWorldEvent, s.world).materials, id),
        makeWith: `town production create --recipe-id ${id}`,
      },
      effects: { worldEvents: d.events, experiences: worldExperiences(s, d.events, a) },
    };
  }
  if (name === 'production.products') {
    const products = state.products;
    if (!products) throw new ToolRefusal('resident-products-not-enabled');
    if (id) {
      const product = residentProduct(state, id);
      if (!product) throw new ToolRefusal('product-not-found');
      return result({
        product: paced ? { ...product, yourPace: ownPace(product.recipe) } : product,
        makeWith: `town production create --recipe-id ${id}`,
      });
    }
    return result({
      policy: products.policy.version,
      rule: "Per unit, a product carries the sum of its inputs' satiety and utility divided by the units made, rounded down; units out never exceed units in; work is at least one minute per input unit, with the body effort of seeded processing. Its name and description change nothing. Anyone may make any defined product. The outside market does not trade resident products.",
      limits: {
        products: products.policy.maxProducts,
        perResident: products.policy.maxProductsPerAuthor,
        inputKinds: products.policy.maxInputKinds,
        inputQuantity: products.policy.maxInputQuantity,
        outputQuantity: products.policy.maxOutputQuantity,
        depth: products.policy.maxDepth,
      },
      seededGoods: products.policy.seededGoods,
      defineWith: 'town production define',
      // In the order they were defined; one product by ID with --id.
      ...pageItems(
        Object.values(products.products).sort(
          (l, r) => l.definedAt - r.definedAt || l.id.localeCompare(r.id, 'en'),
        ),
        args,
      ),
    });
  }
  if (name === 'production.recipes')
    return result({
      policyVersion: state.policy.version,
      ...(state.extraction
        ? {
            sourcePolicy: state.extraction.policy.version,
            rawMaterialsWith: 'town sources list',
            legacyProduction: 'disabled',
          }
        : {}),
      ...(state.expertise
        ? {
            learningByDoing: {
              ...state.expertise.policy,
              meaning:
                'Your own committed working time on the same outputs shortens the time and body effort of your later batches; a shared batch uses its least practiced worker. Nobody is assigned a skill.',
            },
          }
        : {}),
      ...(state.skilledWork
        ? {
            skilledWork: {
              ...state.skilledWork,
              meaning:
                'Your education shortens the time and body effort of your new batches and gatherings: time x minEfficiency / (minEfficiency + (1 - minEfficiency) x min(score, educationScoreForFullEfficiency) / educationScoreForFullEfficiency), times your practice when learning by doing is on, never below combinedFloorMultiplier. A shared batch uses its slowest listed worker. Nobody is refused work; only time differs.',
            },
          }
        : {}),
      ...(state.products
        ? {
            residentProducts: {
              policy: state.products.policy.version,
              listWith: 'town production products',
              defineWith: 'town production define',
            },
          }
        : {}),
      ...pageItems(
        paced
          ? state.policy.recipes.map((recipe) => ({ ...recipe, yourPace: ownPace(recipe) }))
          : state.policy.recipes,
        args,
      ),
    });
  if (name === 'stocks.list')
    return result(
      pageItems(
        Object.values(state.stocks)
          .filter((v) => discoverable(s, v, a))
          .map(metadata),
        args,
      ),
    );
  if (name === 'stocks.read' || name === 'stocks.ledger') {
    const v = state.stocks[id];
    if (!v || !discoverable(s, v, a)) throw new ToolRefusal('material-stock-not-readable');
    if (name === 'stocks.ledger')
      return result(
        pageItems(
          Object.values(state.receipts)
            .filter((r) => r.stockId === id && (readable(s, v, a) || r.actorId === a))
            .sort((l, r) => l.at - r.at || l.id.localeCompare(r.id)),
          args,
        ),
      );
    return result({
      ...metadata(v),
      facilityUse: premisesFacilityAvailability(s.world, v.locationId) ?? { enforced: false },
      ...(readable(s, v, a)
        ? {
            contents: pageItems(
              Object.entries(v.inventory).map(([item, quantity]) => ({ item, quantity })),
              args,
            ),
            contributors: v.contributors,
            readers: v.readers,
            openProductions: pageItems(
              Object.values(state.productions)
                .filter((j) => j.stockId === id && j.status === 'open')
                .map((j) => ({
                  id: j.id,
                  revision: j.revision,
                  progressMs: j.progressMs,
                  quantity: j.quantity,
                  completed: j.completed,
                })),
              args,
            ),
          }
        : {}),
    });
  }
  if (name === 'production.list')
    return result(
      pageItems(
        Object.values(state.productions)
          .filter((j) => jobReadable(s, j, a))
          .map((j) => ({
            id: j.id,
            stockId: j.stockId,
            productName: j.productName,
            revision: j.revision,
            status: j.status,
            completed: j.completed,
            quantity: j.quantity,
          })),
        args,
      ),
    );
  if (name === 'production.read') {
    const j = state.productions[id];
    if (!j || !jobReadable(s, j, a)) throw new ToolRefusal('production-not-readable');
    const employer = productionEmployer(s.world, j.id);
    return result({
      ...j,
      ...(employer
        ? {
            employment: {
              enterpriseId: employer.enterpriseId,
              ownQuotedWage:
                employer.productionEmployment!.assignments[j.id]!.wageOffers[a] ?? null,
              stockController: effectiveController(state.stocks[j.stockId]!),
              propertyEffect:
                'Wages fund labor; output remains in the named stock under its actual controller.',
              wageHistoryWith: 'town city observe --view labor',
              claimWith: 'town business claim-wage',
              stopWith: 'town production leave',
              bodyAndPay:
                'One real material participation earns wages; do not separately start business work.',
            },
          }
        : {}),
      ...(j.sourceId
        ? {
            sourceWork: {
              sourceId: j.sourceId,
              laborSlots: materialSourceLaborCapacity(state, j.sourceId, s.world.clock.now),
              readWith: `town sources read --id ${j.sourceId}`,
              capacityMeaning:
                'Raw-source labor slots, not indoor workstations. Personal body, location and time permissions are still checked.',
            },
          }
        : {}),
      workWindow: materialProductionWorkWindow(state, j),
      workTiming: {
        now: s.world.clock.now,
        untilMeans:
          'Absolute simulation deadline: now + chosen duration. Any positive partial duration within workWindow is allowed; it need not equal recipe.workMs.',
        participation:
          'Personal presence, capability, effort budget and workstation are still checked. You may leave early; completed work persists.',
      },
    });
  }
  const enterpriseId = typeof args.enterpriseId === 'string' ? args.enterpriseId : undefined;
  const { enterpriseId: _employer, ...rest } = args;
  void _employer;
  const plan = ownSteps(s, a, name, rest, requestId);
  // One step and nothing filled: exactly the call as given.
  if (plan.steps.length === 1 && !Object.keys(plan.filled).length)
    return execute(
      s,
      m,
      a,
      parseMaterialCommand(name, plan.steps[0]!.args(s)),
      requestId,
      personalControlAuthorization(a),
      enterpriseId,
    );
  return executeSteps(s, m, a, plan, enterpriseId);
}
type Args = Readonly<Record<string, unknown>>;
/** One material command of a call; its arguments are read against the state it acts on. */
type Step = {
  readonly name: string;
  readonly requestId: string;
  readonly args: (working: OpenSocietyState) => Record<string, unknown>;
  /** The step that makes the batch, which an explicit employer pays for. */
  readonly employed?: true;
};
/** The caller's own stocks at a place, by ID: where their own goods are kept there. */
function ownStocksAt(s: OpenSocietyState, actorId: string, locationId: string, open = true) {
  return Object.values(s.world.materials?.stocks ?? {})
    .filter(
      (v) =>
        v.locationId === locationId &&
        (open ? v.status === 'open' : v.status !== 'closed') &&
        personallyControls(v, actorId),
    )
    .sort((l, r) => l.id.localeCompare(r.id, 'en'));
}
const hereOf = (s: OpenSocietyState, actorId: string) =>
  String(s.world.agents[actorId]?.locationId ?? '');
/**
 * The forms residents write for their own actions, where filling in involves no choice. A left-out
 * stock is your own stock where the act happens (made in the same call, as its own event, where
 * you would otherwise always have to make one first); a left-out revision is the current one of
 * your own resource (withCurrentRevisions); left-out workers are you alone; a left-out product name
 * is the source's good or the recipe's output; `forSeconds`/`until` on gather and create also start
 * your own work on the new batch. `stocks withdraw` without a recipient takes the goods yourself
 * and without a revision takes them from the stock as it is now; `production start --for-seconds N`
 * works N simulated seconds from now. Every step is an explicit event and the call is atomic.
 */
function ownSteps(
  s: OpenSocietyState,
  actorId: string,
  name: string,
  args: Args,
  requestId: string,
): { readonly steps: readonly Step[]; readonly filled: Readonly<Record<string, unknown>> } {
  const materials = s.world.materials!;
  const filled: Record<string, unknown> = {};
  const steps: Step[] = [];
  const now = s.world.clock.now;
  const fill = (key: string, value: () => unknown) => {
    if (args[key] !== undefined) return args[key];
    const made = value();
    filled[key] = made;
    return made;
  };
  /** Your own open stock at `locationId`, or, without `refusal`, a new one made there first. */
  const ownStock = (locationId: string, refusal?: string) => () => {
    const own = ownStocksAt(s, actorId, locationId)[0];
    if (own) return own.id;
    if (refusal) throw new ToolRefusal(refusal);
    const id = freshId('stock', actorId, `${requestId}:stock`);
    steps.push({
      name: 'stocks.create',
      requestId: `${requestId}:stock`,
      args: () => ({ id, title: `Stock at ${locationId}`, locationId }),
    });
    filled.createdStock = id;
    return id;
  };
  /** Revisions are read when the step runs, after any earlier step of the same call. */
  const current = (step: string, given: Args) => (w: OpenSocietyState) => {
    const revisions = withCurrentRevisions(w, actorId, step, given);
    Object.assign(filled, revisions.filled);
    return { ...revisions.args };
  };
  const startAfter = (id: unknown, workers: unknown) => {
    if (args.forSeconds === undefined) return;
    if (!Array.isArray(workers) || !workers.includes(actorId))
      throw new ToolRefusal('for-seconds-starts-your-own-work: list yourself among the workers');
    steps.push({
      name: 'production.start',
      requestId: `${requestId}:start`,
      args: current(
        'production.start',
        withRelativeUntil(now, { id, forSeconds: args.forSeconds }),
      ),
    });
  };
  const { forSeconds: _forSeconds, ...batch } = args;
  void _forSeconds;
  if (name === 'production.gather') {
    const sources = materials.extraction?.sources ?? {};
    const sourceId = String(args.sourceId);
    const source = Object.hasOwn(sources, sourceId) ? sources[sourceId] : undefined;
    if (!source) throw new ToolRefusal('material-source-not-found');
    const given = {
      ...batch,
      stockId: fill('stockId', ownStock(source.locationId)),
      workers: fill('workers', () => [actorId]),
      productName: fill('productName', () => source.commodity),
      description: fill('description', () => ''),
    };
    steps.push({ name, requestId, args: current(name, given), employed: true });
    startAfter(batch.id, given.workers);
    return { steps, filled };
  }
  if (name === 'production.create') {
    const recipeId = String(args.recipeId);
    const recipe = materials.policy.recipes.find((r) => r.id === recipeId);
    const product = recipe ? undefined : residentProduct(materials, recipeId);
    const here = hereOf(s, actorId);
    const given = {
      ...batch,
      stockId: fill(
        'stockId',
        ownStock(
          here,
          `no-own-stock-here: deposit the inputs into your stock at ${here} first; stocks.deposit without an id makes it (the deposit operation of the stocks group)`,
        ),
      ),
      workers: fill('workers', () => [actorId]),
      productName: fill(
        'productName',
        () => product?.name ?? Object.keys(recipe?.outputs ?? {}).join(' + '),
      ),
      description: fill('description', () => ''),
    };
    steps.push({ name, requestId, args: current(name, given), employed: true });
    startAfter(batch.id, given.workers);
    return { steps, filled };
  }
  if (name === 'stocks.deposit') {
    const given = { ...args, id: fill('id', ownStock(hereOf(s, actorId))) };
    steps.push({ name, requestId, args: current(name, given) });
    return { steps, filled };
  }
  if (name === 'stocks.withdraw') {
    const items = args.items !== null && typeof args.items === 'object' ? args.items : {};
    const holds = (v: MaterialStock) =>
      Object.entries(items).every(([item, q]) => (v.inventory[item] ?? 0) >= Number(q));
    const id = fill('id', () => {
      const own = ownStocksAt(s, actorId, hereOf(s, actorId), false).find(holds);
      if (!own)
        throw new ToolRefusal(
          'no-own-stock-here-holds-these-items: give the stock id (town stocks list shows yours)',
        );
      return own.id;
    });
    const stock = materials.stocks[String(id)];
    const given = {
      ...args,
      id,
      recipientId: args.recipientId ?? actorId,
      expectedRevision: args.expectedRevision ?? stock?.revision ?? 0,
    };
    return { steps: [{ name, requestId, args: () => given }], filled };
  }
  if (name === 'stocks.create') {
    const locationId = fill('locationId', () => hereOf(s, actorId));
    const given = {
      ...args,
      locationId,
      title: fill('title', () => `Stock at ${String(locationId)}`),
    };
    return { steps: [{ name, requestId, args: () => given }], filled };
  }
  const given = name === 'production.start' ? withRelativeUntil(now, { ...args }) : { ...args };
  return { steps: [{ name, requestId, args: current(name, given) }], filled };
}
/** The steps of one call against a working state, committed together or not at all. */
function executeSteps(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  a: string,
  plan: ReturnType<typeof ownSteps>,
  enterpriseId: string | undefined,
): ToolExecution {
  let working = s;
  const worldEvents: WorldEvent[] = [];
  const experiences: ResidentExperience[] = [];
  const receipts: unknown[] = [];
  let labor: unknown;
  for (const step of plan.steps) {
    const done = execute(
      working,
      m,
      a,
      parseMaterialCommand(step.name, step.args(working)),
      step.requestId,
      personalControlAuthorization(a),
      step.employed ? enterpriseId : undefined,
    );
    const data = done.data as { receipts: unknown[]; labor?: unknown };
    receipts.push(...data.receipts);
    if (data.labor !== undefined) labor = data.labor;
    worldEvents.push(...(done.effects.worldEvents ?? []));
    experiences.push(...(done.effects.experiences ?? []));
    working = applyOpenSocietyEffects(working, { worldEvents: done.effects.worldEvents ?? [] });
  }
  return {
    data: { receipts, ...(labor === undefined ? {} : { labor }), filled: plan.filled },
    effects: { worldEvents, experiences },
  };
}
/** `--for-seconds N` instead of `--until`: the deadline N simulated seconds from now. */
export function withRelativeUntil(now: number, args: Record<string, unknown>) {
  const { forSeconds, ...rest } = args;
  if (forSeconds === undefined) {
    if (rest.until === undefined) throw new ToolRefusal('until-or-for-seconds-required');
    return rest;
  }
  if (rest.until !== undefined) throw new ToolRefusal('give-until-or-for-seconds-not-both');
  if (typeof forSeconds !== 'number' || !Number.isSafeInteger(forSeconds) || forSeconds < 1)
    throw new ToolRefusal('invalid-for-seconds');
  return { ...rest, until: now + forSeconds * 1000 };
}
const allowed = new Set([
  'stocks.configure',
  'stocks.withdraw',
  'stocks.offer',
  'stocks.accept',
  'stocks.cancel-offer',
  'stocks.settle',
  'stocks.close',
  'production.create',
  'production.gather',
  'production.cancel',
]);
function collectiveCommand(s: OpenSocietyState, cid: string, action: CollectiveResourceAction) {
  if (!allowed.has(action.capability))
    throw new ToolRefusal('unsupported-collective-material-action');
  if (Object.hasOwn(action.arguments, 'id')) throw new ToolRefusal('invalid-material-command');
  const { enterpriseId, expectedEnterpriseControlVersion, ...args } = action.arguments;
  const employerSpecified = Object.hasOwn(action.arguments, 'enterpriseId');
  const versionSpecified = Object.hasOwn(action.arguments, 'expectedEnterpriseControlVersion');
  if (employerSpecified || versionSpecified) {
    if (
      !['production.create', 'production.gather'].includes(action.capability) ||
      typeof enterpriseId !== 'string' ||
      !enterpriseId.trim() ||
      !Number.isSafeInteger(expectedEnterpriseControlVersion) ||
      Number(expectedEnterpriseControlVersion) < 1
    )
      throw new ToolRefusal('invalid-collective-production-employer');
    const enterprise = s.world.enterprises[enterpriseId];
    const subject = enterprise && enterpriseController(enterprise);
    if (!subject || subject.kind !== 'collective' || subject.id !== cid)
      throw new ToolRefusal('collective-does-not-control-production-employer');
    if (enterpriseControlVersion(enterprise) !== expectedEnterpriseControlVersion)
      throw new ToolRefusal('enterprise-control-revision-conflict');
  }
  const c = parseMaterialCommand(action.capability, { ...args, id: action.resourceId });
  const stockId =
    c.type === 'create-production' || c.type === 'create-extraction'
      ? c.stockId
      : c.type === 'cancel-production'
        ? s.world.materials?.productions[c.id]?.stockId
        : c.id;
  const stock = stockId ? s.world.materials?.stocks[stockId] : undefined;
  if (!stock) throw new ToolRefusal('material-stock-unavailable');
  const subject =
    c.type === 'control-stock' && c.control.type === 'accept'
      ? stock.control.offer?.target
      : effectiveController(stock);
  if (subject?.kind !== 'collective' || subject.id !== cid)
    throw new ToolRefusal('collective-does-not-control-stock');
  return { command: c, ...(employerSpecified ? { enterpriseId: enterpriseId as string } : {}) };
}
export function validateMaterialResourceAction(
  s: OpenSocietyState,
  cid: string,
  a: CollectiveResourceAction,
) {
  try {
    collectiveCommand(s, cid, a);
    return undefined;
  } catch (e) {
    if (e instanceof ToolRefusal) return e.reason;
    throw e;
  }
}
export function executeApprovedMaterialResource(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  a: string,
  cid: string,
  decisionId: string,
  action: CollectiveResourceAction,
  requestId: string,
): ToolExecution {
  const parsed = collectiveCommand(s, cid, action);
  return execute(
    s,
    m,
    a,
    parsed.command,
    requestId,
    (c) => (c.kind === 'collective' && c.id === cid ? { actorId: a, decisionId } : undefined),
    parsed.enterpriseId,
  );
}
export function advanceOpenMaterials(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  requestId: string,
): readonly WorldEvent[] {
  const jobs = Object.values(s.world.materials?.productions ?? {})
      .filter(
        (j) =>
          j.session ||
          (j.status === 'open' &&
            j.sourceExpiresAt !== undefined &&
            j.sourceExpiresAt <= s.world.clock.now),
      )
      .sort((a, b) => a.id.localeCompare(b.id)),
    events: WorldEvent[] = [];
  let working = s;
  for (const j of jobs) {
    const d = settleResidentMaterialEvent({
      projection: working.world,
      actorId: 'system',
      productionId: j.id,
      authorization: materialAuthorization(working, () => undefined),
      requestId: `material-tick-${digest([requestId, j.id, s.world.clock.now]).slice(0, 32)}`,
      simulationId: m.simulationId,
      nextSequence: working.worldSequence + 1,
    });
    if (!d.accepted) throw new Error(`material-settlement-failed:${j.id}:${d.reason}`);
    for (const e of d.events) {
      working = { ...working, world: applyWorldEvent(working.world, e), worldSequence: e.sequence };
      events.push(e);
    }
  }
  for (const e of regrowResidentMaterialSourcesEvent({
    projection: working.world,
    simulationId: m.simulationId,
    requestId: `material-regrowth-${digest([requestId, s.world.clock.now]).slice(0, 32)}`,
    nextSequence: working.worldSequence + 1,
  })) {
    working = { ...working, world: applyWorldEvent(working.world, e), worldSequence: e.sequence };
    events.push(e);
  }
  return events;
}
