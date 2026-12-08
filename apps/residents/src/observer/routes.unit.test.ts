import { expect, test } from 'vitest';
import { ObserverRequestError, serveObserverRequest } from './routes';

const observer = {
  status: { commits: 3, simulationTime: 30 },
  refresh: () => 0,
  timeline: () => ({ commits: 3, from: 0, to: 30, keyframes: [] }),
  document: () => ({ ok: true }),
  overview: () => ({ ok: true }),
  frame: () => ({ ok: true }),
  places: () => [],
  moneyFlow: () => ({ ok: true }),
  brains: () => ({ ok: true }),
  residents: () => [],
  resident: (id: string) => (id === 'r1' ? { residentId: id } : undefined),
} as never;

function request(method: string, path: string) {
  const result = { status: 0 as number, body: undefined as unknown };
  try {
    serveObserverRequest({
      observer,
      method,
      url: new URL(`http://127.0.0.1${path}`),
      respond: (status, body) => {
        result.status = status;
        result.body = body;
      },
    });
  } catch (error) {
    if (error instanceof ObserverRequestError) {
      result.status = error.status;
      result.body = { error: error.message };
    } else throw error;
  }
  return result;
}

test('observer routes reject invalid queries and expose the read aliases', () => {
  expect(request('POST', '/observer/v1/document').status).toBe(405);
  expect(request('GET', '/observer/v1/health').status).toBe(200);
  expect(request('GET', '/observer/v1/timeline').status).toBe(200);
  expect(request('GET', '/observer/v1/document?commit=1&at=2').status).toBe(400);
  expect(request('GET', '/observer/v1/document?commit=abc').status).toBe(400);
  expect(request('GET', '/observer/v1/document?at=abc').status).toBe(400);
  expect(request('GET', '/observer/v1/document?commit=9').status).toBe(400);
  expect(request('GET', '/observer/v1/observation?mode=bad').status).toBe(400);
  expect(request('GET', '/observer/v1/observation?mode=live').status).toBe(200);
  expect(request('GET', '/observer/v1/observation?mode=replay').status).toBe(200);
  expect(request('GET', '/observer/v1/residents/%E0%A4%A').status).toBe(400);
  expect(request('GET', '/observer/v1/resident/nobody').status).toBe(404);
  expect(request('GET', '/observer/v1/unknown').status).toBe(404);
});
