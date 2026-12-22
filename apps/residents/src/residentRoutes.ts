/**
 * What a resident's own token can ask of the town, whoever carries the request: the HTTP server for
 * a resident in another process, or an in-process connection (`inProcessConnection`) for one in
 * this process. The caller has already said who asks; nothing here accepts an actor from a request.
 */
import {
  buildAuthorizedFactProjection,
  lookupAuthorizedFactDetail,
  queryNecessaryFacts,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { NECESSARY_DECISION_CATEGORIES, type NecessaryDecisionType } from '@aivilization/memory';
import { HttpRequestError } from './httpErrors';
import type { TownConnection } from './townConnection';

type Body = Readonly<Record<string, unknown>>;

const string = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('expected-string');
  return value;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
function only(value: Body, keys: readonly string[]): void {
  if (Object.keys(value).some((key) => !keys.includes(key)))
    throw new Error('unknown-request-field');
}

/** The answer to a read (`body` undefined) or a posted request; undefined when there is no such route. */
export function answerResident(
  runtime: OpenSocietyRuntime,
  actor: string,
  path: string,
  body: Body | undefined,
): unknown {
  const { state, manifest } = runtime;
  const at = {
    townId: manifest.simulationId,
    simTime: state.world.clock.now,
    revision: state.revision,
  };
  if (body === undefined) {
    if (path === '/context') return runtime.context(actor);
    if (path === '/memory/shadow')
      return {
        version: 'memory-shadow-v1',
        ...at,
        projection: buildAuthorizedFactProjection(state, manifest, actor),
        // The ordinary-wake necessary facts of the same committed state, for the brief's facts
        // column (memory architecture phase 2): one read, one revision.
        necessary: queryNecessaryFacts({
          state,
          manifest,
          viewerId: actor,
          decisionType: '普通醒来',
        }),
      };
    return undefined;
  }
  switch (path) {
    // The same necessary-facts query for one decision (decision type and an optional
    // counterparty by ID), always for the caller; used before a high-risk action commits.
    case '/memory/necessary': {
      only(body, ['decisionType', 'counterpartyId']);
      const { decisionType, counterpartyId } = body;
      if (
        typeof decisionType !== 'string' ||
        !Object.hasOwn(NECESSARY_DECISION_CATEGORIES, decisionType)
      )
        throw new HttpRequestError(400, 'invalid-decision-type');
      if (
        counterpartyId !== undefined &&
        (typeof counterpartyId !== 'string' ||
          counterpartyId.trim() === '' ||
          counterpartyId.length > 200)
      )
        throw new HttpRequestError(400, 'invalid-counterparty-id');
      return {
        version: 'memory-necessary-v1',
        ...at,
        result: queryNecessaryFacts({
          state,
          manifest,
          viewerId: actor,
          decisionType: decisionType as NecessaryDecisionType,
          ...(typeof counterpartyId === 'string' ? { counterpartyId } : {}),
        }),
      };
    }
    case '/memory/shadow-detail': {
      only(body, ['originalRef']);
      const { originalRef } = body;
      if (
        typeof originalRef !== 'string' ||
        originalRef.length > 2_000 ||
        originalRef.trim() === ''
      )
        throw new HttpRequestError(400, 'invalid-original-ref');
      return {
        detail:
          lookupAuthorizedFactDetail({ state, manifest, viewerId: actor, originalRef }) ?? null,
      };
    }
    // The pre-commit check: the caller's own call, resolved read-only, and the necessary facts
    // about whom it binds them to. Nothing is written or run.
    case '/memory/action-check': {
      only(body, ['name', 'arguments', 'dailyIncomeCents']);
      const { arguments: args, dailyIncomeCents: income } = body;
      if (!isRecord(args)) throw new HttpRequestError(400, 'invalid-arguments');
      if (income !== undefined && (typeof income !== 'number' || !Number.isFinite(income)))
        throw new HttpRequestError(400, 'invalid-daily-income');
      return runtime.highRiskActionCheck(
        actor,
        { name: string(body.name), arguments: args, requestId: 'memory-action-check' },
        income === undefined ? {} : { residentDailyIncomeCents: income },
      );
    }
    case '/invoke': {
      only(body, ['name', 'arguments', 'requestId']);
      if (!isRecord(body.arguments)) throw new HttpRequestError(400, 'invalid-arguments');
      return runtime.invoke(actor, {
        name: string(body.name),
        arguments: body.arguments,
        requestId: string(body.requestId),
      });
    }
    default:
      return undefined;
  }
}

/** A resident's connection to a town in this process: the same routes without HTTP. */
export const inProcessConnection = (
  runtime: OpenSocietyRuntime,
  actor: string,
  requestId: () => string,
): TownConnection => ({
  endpoint: 'in-process://town',
  token: actor,
  requestId,
  request: (path, body) =>
    Promise.resolve().then(() => {
      const answer = answerResident(
        runtime,
        actor,
        path,
        body as Readonly<Record<string, unknown>> | undefined,
      );
      if (answer === undefined) throw new Error('town-http-404');
      return JSON.parse(JSON.stringify(answer)) as unknown;
    }),
});
