/**
 * Model-driven light sessions for in-town migrants (RFC W4 §7 debt "外来务工的轻量会话没有模型驱动",
 * §4: a migrant's light session is always tier C).
 *
 * A migrant is not a resident: no turn, no tool table, no conversation. Once a simulated day the
 * runner gives each candidate in today's window one light session on the tier-C model: it reads the
 * migrant's own brief (`migrant.brief`), asks the model for one decision among the migrant's own
 * operations, and makes that one call through `runtime.migrantInvoke` (journalled, fingerprinted,
 * refused by name like any feature call). If an in-town migrant still has no room and any room
 * offer is still open, the session gets one extra housing-only step so housing is not lost behind
 * another daily decision; room offers stay open for three simulated days, across the next wake.
 * The daily consideration cap is the definition's and is enforced by the runtime, not here; a
 * refusal is recorded, never retried in the same day.
 *
 * Without a model the runner makes no session: the code never decides for a migrant (AC4).
 */
import type { ChatCompletionClient, ChatTool } from '@aivilization/llm';
import type { OpenSocietyRuntime } from '@aivilization/worker';
import { readW3CityProjection } from '@aivilization/world';
import { dossierPrefix } from './brainInput/dossierPrompt';
import {
  AI_NATIVE_RESIDENT_TOOLS,
  AI_NATIVE_RESIDENT_TOOLS_DEBUG,
  AI_NATIVE_TOOL_SET,
  residentAgentToolsFor,
  resolveResidentToolSet,
  type ResidentToolSet,
} from './residentAgentTools';
import { resolveDebugFeedbackEnabled } from './residentFeedback';
import type { ResidentPromptPolicy } from './brainInput/dossierDriver';
import type { ResidentMemoryPolicy } from './memory/workingMemory';

const MIGRANT_SESSION_OPERATIONS = [
  'migrant.consider',
  'migrant.hire',
  'migrant.rent',
  'migrant.remit',
  'naturalization.claim',
] as const;

/** Already in town: considering whether to come again is not a valid operation. */
const IN_TOWN_OPERATIONS = MIGRANT_SESSION_OPERATIONS.filter(
  (operation) => operation !== 'migrant.consider',
);

const ROOM_OFFER_OPERATION = 'migrant.rent';

type MigrantSessionOutcome = {
  readonly visitorId: string;
  readonly operation?: string;
  readonly ok: boolean;
  readonly error?: string;
};

const SYSTEM = [
  'You are deciding for one person who might come to work in this town, or who already works here as a migrant.',
  'You see only their own brief. Choose at most one of their own operations and answer with one JSON object as plain text only; do not call any tools:',
  '{"operation": "<one of the listed operations>", "payload": {…}} or {"operation": "none"}.',
  'For migrant.consider the payload is {"decision": "come"} or {"decision": "stay-away"}.',
  'The brief lists every open offer addressed to this person in offers. Any one of them (work or a room) is accepted by its "accept" operation and payload exactly as written; if several room offers are open, choose the one you want.',
  'For a room offer (migrant.rent), check your walletBalance and the brief marketFacts (district rent listings and recent deals; rentsPerM2ByDistrict also lists the same committed rent facts per square metre) and livingCost (what people actually spent recently on food, housing, utilities and transport): accept only if affordable is true and you think the rent is worth paying. If the rent is too high or unaffordable, you may counter-offer by calling migrant.rent with counterOfferWith.payload plus your own monthlyRent (in yuan, within walletBalance), or choose {"operation": "none"}.',
  'If brief.inTown is present, they already live in town: never choose migrant.consider.',
  'When brief.naturalization.eligible is true, you may register as a full resident with {"operation": "naturalization.claim", "payload": {}}.',
  'To send savings home from your wallet, use {"operation": "migrant.remit", "payload": {"amount": <yuan>}}.',
].join('\n');

const HOUSING_SYSTEM = [
  'This is the housing step of the daily session for a migrant worker who is already in town and still has no room.',
  'You see only their own brief. The brief lists every still-open room offer addressed to them in offers; each has from, text, accept.operation, accept.payload, affordable and counterOfferWith.',
  'Choose at most one operation and answer with one JSON object as plain text only; do not call any tools: {"operation": "migrant.rent", "payload": …} or {"operation": "none"}.',
  "To accept a room offer, answer with that offer's accept.operation and accept.payload exactly as written. Accept only an offer whose affordable is true and whose rent you think is worth paying.",
  'To counter one offer, call migrant.rent with its counterOfferWith.payload plus your own monthlyRent in yuan, within walletBalance.',
  'If none is acceptable, answer {"operation": "none"}.',
].join('\n');

/** The JSON object in a model answer, or undefined when there is none. */
export function parseMigrantDecision(
  text: string,
):
  | { readonly operation: string; readonly payload?: Readonly<Record<string, unknown>> }
  | undefined {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    if (typeof value['operation'] !== 'string') return undefined;
    const payload = value['payload'];
    return {
      operation: value['operation'],
      ...(payload !== null && typeof payload === 'object' && !Array.isArray(payload)
        ? { payload: payload as Record<string, unknown> }
        : {}),
    };
  } catch {
    return undefined;
  }
}

/** Today's candidate window: the cohort's ids from 1, as many as the daily cap. */
export function migrantWindow(cohortId: string, cap: number, offset = 0): string[] {
  return Array.from(
    { length: cap },
    (_, index) => `${cohortId}-${String(offset + index + 1).padStart(4, '0')}`,
  );
}

/**
 * One day's light sessions. `day` keys the request ids, so a resumed run never repeats a day's
 * calls (the journal returns the recorded result for an identical retry).
 */
export async function runMigrantLightSessions(input: {
  readonly runtime: OpenSocietyRuntime;
  readonly client: ChatCompletionClient | undefined;
  /** The tier-C model (`--brain-tiers` C, or the run's model). */
  readonly model: string;
  readonly routingId?: string;
  readonly day: number;
  readonly signal?: AbortSignal;
  /**
   * The run's resident memory policy; `null` turns the town's default off, omitted derives it
   * from the manifest. Used only to pick the same tools prefix as the ordinary resident wake.
   */
  readonly memory?: ResidentMemoryPolicy | null;
  /** The run's prompt policy; `dossier-v1` uses the dossier prefix's tools. */
  readonly promptPolicy?: ResidentPromptPolicy;
  /** Resident tool surface override (`ai-native` | `gen2`). Else AIVILIZATION_RESIDENT_TOOL_SET. */
  readonly toolSet?: ResidentToolSet;
}): Promise<readonly MigrantSessionOutcome[]> {
  const { runtime, client } = input;
  const cohort = runtime.townDefinition.w3?.migrantLabor;
  if (cohort === undefined || client === undefined) return [];
  const modelClient = client;
  // Keep the tools block byte-identical to the town's ordinary resident wake so the shared prefix
  // cache still holds. This light session does not execute any tool call: its decision is parsed
  // from the text answer only.
  const features = runtime.manifest.enabledG2Features ?? [];
  const toolSet: ResidentToolSet =
    input.toolSet ??
    (resolveResidentToolSet(undefined) === AI_NATIVE_TOOL_SET
      ? AI_NATIVE_TOOL_SET
      : features.length > 0
        ? 'gen2'
        : undefined);
  const memory =
    input.memory === null
      ? undefined
      : (input.memory ??
        (features.includes('resident-memory-v2') ? ('resident-memory-v2' as const) : undefined));
  const associativeOn =
    toolSet === 'gen2' &&
    memory === 'resident-memory-v2' &&
    features.includes('resident-associative-recall');
  const debugFeedback = toolSet === AI_NATIVE_TOOL_SET && resolveDebugFeedbackEnabled();
  const tools: readonly ChatTool[] =
    toolSet === AI_NATIVE_TOOL_SET
      ? debugFeedback
        ? AI_NATIVE_RESIDENT_TOOLS_DEBUG
        : AI_NATIVE_RESIDENT_TOOLS
      : input.promptPolicy === 'dossier-v1'
        ? dossierPrefix(toolSet, undefined, memory, {
            intentions: features.includes('resident-intentions-v1'),
            temperament: features.includes('resident-temperament-v1'),
            associativeRecall: associativeOn,
          }).tools
        : residentAgentToolsFor(toolSet, memory, associativeOn);
  const outcomes: MigrantSessionOutcome[] = [];
  // Today's candidates, and every migrant already in town (before, a migrant had one session, on
  // the day they were a candidate, so no one in town could ever take an offer of work or a room).
  const world = runtime.state.world;
  const inTown = Object.values(readW3CityProjection(world)?.migrants ?? {})
    .filter((migrant) => migrant.residentId === undefined)
    .map((migrant) => migrant.visitorId);
  const window = migrantWindow(
    cohort.cohortId,
    cohort.dailyConsiderationCap,
    input.day * cohort.dailyConsiderationCap,
  );
  const stillUnhoused = (visitorId: string): boolean => {
    const migrant = readW3CityProjection(runtime.state.world)?.migrants?.[visitorId];
    return (
      migrant !== undefined &&
      migrant.residentId === undefined &&
      (migrant.housing === undefined ||
        migrant.housing.paidThrough <= runtime.state.world.clock.now)
    );
  };
  const hasOpenRoomOffer = (visitorId: string): boolean => {
    const now = runtime.state.world.clock.now;
    return Object.values(runtime.state.agreements?.agreements ?? {}).some(
      (agreement) =>
        agreement.status === 'open' &&
        agreement.counterpartyId === visitorId &&
        agreement.expiresAt > now &&
        agreement.legs.some((leg) => leg.kind === 'act' && leg.operation === ROOM_OFFER_OPERATION),
    );
  };
  const ask = async (input_: {
    readonly visitorId: string;
    readonly system: string;
    readonly operations: readonly string[];
    readonly brief: unknown;
  }) => {
    const answer = await modelClient.complete({
      model: input.model,
      tools,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      messages: [
        { role: 'system', content: input_.system },
        {
          role: 'user',
          content: `Operations: ${input_.operations.join(', ')}\nBrief: ${JSON.stringify(input_.brief)}`,
        },
      ],
    });
    runtime.recordBrainWake({
      residentId: input_.visitorId,
      tier: 'C',
      model: input.model,
      routingId: input.routingId ?? 'uniform',
      ...(answer.usage === undefined
        ? {}
        : {
            promptTokens: answer.usage.promptTokens,
            completionTokens: answer.usage.completionTokens,
          }),
    });
    return parseMigrantDecision(
      typeof answer.message.content === 'string' ? answer.message.content : '',
    );
  };
  for (const visitorId of [...new Set([...window, ...inTown])].sort((a, b) =>
    a.localeCompare(b, 'en'),
  )) {
    if (input.signal?.aborted) break;
    const requestBase = `migrant-${input.day}-${visitorId}`;
    const brief = runtime.migrantInvoke(visitorId, {
      requestId: `${requestBase}-brief`,
      operation: 'migrant.brief',
    });
    if (!brief.ok) {
      outcomes.push({ visitorId, ok: false, ...(brief.error ? { error: brief.error } : {}) });
      continue;
    }
    const briefData = brief.data as { readonly inTown?: unknown } | undefined;
    const operations =
      briefData?.inTown === undefined ? MIGRANT_SESSION_OPERATIONS : IN_TOWN_OPERATIONS;
    const decision = await ask({
      visitorId,
      system: SYSTEM,
      operations,
      brief: brief.data,
    });
    if (
      decision === undefined ||
      decision.operation === 'none' ||
      !(operations as readonly string[]).includes(decision.operation)
    ) {
      outcomes.push({ visitorId, ok: true });
    } else {
      const result = runtime.migrantInvoke(visitorId, {
        requestId: `${requestBase}-act`,
        operation: decision.operation,
        ...(decision.payload === undefined ? {} : { payload: JSON.stringify(decision.payload) }),
      });
      outcomes.push({
        visitorId,
        operation: decision.operation,
        ok: result.ok,
        ...(result.error === undefined ? {} : { error: result.error }),
      });
    }
    if (input.signal?.aborted) break;
    // Housing is the one thing that must not wait a whole day behind another decision (hire,
    // remittance, a refused claim). If they still have no room and any room offer is still open,
    // give the light session one more housing-only chance to choose an offer or say none.
    if (stillUnhoused(visitorId) && hasOpenRoomOffer(visitorId)) {
      const housingBrief = runtime.migrantInvoke(visitorId, {
        requestId: `${requestBase}-housing-brief`,
        operation: 'migrant.brief',
      });
      if (!housingBrief.ok) continue;
      const housingDecision = await ask({
        visitorId,
        system: HOUSING_SYSTEM,
        operations: [ROOM_OFFER_OPERATION],
        brief: housingBrief.data,
      });
      if (housingDecision?.operation !== ROOM_OFFER_OPERATION) continue;
      const result = runtime.migrantInvoke(visitorId, {
        requestId: `${requestBase}-housing-act`,
        operation: ROOM_OFFER_OPERATION,
        ...(housingDecision.payload === undefined
          ? {}
          : { payload: JSON.stringify(housingDecision.payload) }),
      });
      outcomes.push({
        visitorId,
        operation: ROOM_OFFER_OPERATION,
        ok: result.ok,
        ...(result.error === undefined ? {} : { error: result.error }),
      });
    }
  }
  return outcomes;
}
