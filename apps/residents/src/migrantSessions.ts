/**
 * Model-driven light sessions for in-town migrants (RFC W4 §7 debt "外来务工的轻量会话没有模型驱动",
 * §4: a migrant's light session is always tier C).
 *
 * A migrant is not a resident: no turn, no tool table, no conversation. Once a simulated day the
 * runner gives each candidate in today's window one light session on the tier-C model: it reads the
 * migrant's own brief (`migrant.brief`), asks the model for one decision among the migrant's own
 * operations, and makes that one call through `runtime.migrantInvoke` (journalled, fingerprinted,
 * refused by name like any feature call). The daily consideration cap is the definition's and is
 * enforced by the runtime, not here; a refusal is recorded, never retried in the same day.
 *
 * Without a model the runner makes no session: the code never decides for a migrant (AC4).
 */
import type { ChatCompletionClient } from '@aivilization/llm';
import type { OpenSocietyRuntime } from '@aivilization/worker';
import { readW3CityProjection } from '@aivilization/world';

const MIGRANT_SESSION_OPERATIONS = [
  'migrant.consider',
  'migrant.hire',
  'migrant.rent',
  'migrant.remit',
  'naturalization.claim',
] as const;

type MigrantSessionOutcome = {
  readonly visitorId: string;
  readonly operation?: string;
  readonly ok: boolean;
  readonly error?: string;
};

const SYSTEM = [
  'You are deciding for one person who might come to work in this town, or who already works here as a migrant.',
  'You see only their own brief. Choose at most one of their own operations and answer with one JSON object:',
  '{"operation": "<one of the listed operations>", "payload": {…}} or {"operation": "none"}.',
  'For migrant.consider the payload is {"decision": "come"} or {"decision": "stay-away"}.',
  'An offer in the brief (work, a room) is accepted by its "accept" operation and payload exactly as written.',
  'For a room offer (migrant.rent), check your walletBalance and the market rentsPerM2ByDistrict: accept only if affordable is true and you think the rent is worth paying. If the rent is too high or unaffordable, you may counter-offer by calling migrant.rent with counterOfferWith.payload plus your own monthlyRent (in yuan, within your walletBalance), or choose {"operation": "none"}.',
  'When brief.naturalization.eligible is true, you may register as a full resident with {"operation": "naturalization.claim", "payload": {}}.',
  'To send savings home from your wallet, use {"operation": "migrant.remit", "payload": {"amount": <yuan>}}.',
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
}): Promise<readonly MigrantSessionOutcome[]> {
  const { runtime, client } = input;
  const cohort = runtime.townDefinition.w3?.migrantLabor;
  if (cohort === undefined || client === undefined) return [];
  const outcomes: MigrantSessionOutcome[] = [];
  // Today's candidates, and every migrant already in town (before, a migrant had one session, on
  // the day they were a candidate, so no one in town could ever take an offer of work or a room).
  const world = (runtime as Partial<Pick<OpenSocietyRuntime, 'state'>>).state?.world;
  const inTown = Object.values(
    (world === undefined ? undefined : readW3CityProjection(world))?.migrants ?? {},
  )
    .filter((migrant) => migrant.residentId === undefined)
    .map((migrant) => migrant.visitorId);
  const window = migrantWindow(
    cohort.cohortId,
    cohort.dailyConsiderationCap,
    input.day * cohort.dailyConsiderationCap,
  );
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
    const answer = await client.complete({
      model: input.model,
      tools: [],
      toolChoice: 'none',
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      messages: [
        { role: 'system', content: SYSTEM },
        {
          role: 'user',
          content: `Operations: ${MIGRANT_SESSION_OPERATIONS.join(', ')}\nBrief: ${JSON.stringify(brief.data)}`,
        },
      ],
    });
    runtime.recordBrainWake({
      residentId: visitorId,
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
    const decision = parseMigrantDecision(
      typeof answer.message.content === 'string' ? answer.message.content : '',
    );
    if (
      decision === undefined ||
      decision.operation === 'none' ||
      !(MIGRANT_SESSION_OPERATIONS as readonly string[]).includes(decision.operation)
    ) {
      outcomes.push({ visitorId, ok: true });
      continue;
    }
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
  return outcomes;
}
