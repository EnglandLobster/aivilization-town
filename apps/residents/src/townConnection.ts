import { randomUUID } from 'node:crypto';
import { residentAuthorityUrl } from './authorityEndpoint';
export type TownConnection = {
  readonly endpoint: string;
  readonly token: string;
  /** Answers requests in this process instead of over HTTP. */
  readonly request?: (path: string, value?: unknown) => Promise<unknown>;
  /** Names the resident's calls (default random); a run that repeats from its seed names them itself. */
  readonly requestId?: () => string;
};
export const newRequestId = (connection: TownConnection): string =>
  connection.requestId?.() ?? randomUUID();
export async function townRequest(
  connection: TownConnection,
  path: string,
  value?: unknown,
): Promise<unknown> {
  if (connection.request !== undefined) return connection.request(path, value);
  const response = await fetch(residentAuthorityUrl(connection.endpoint, path), {
    method: value === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${connection.token}`, 'content-type': 'application/json' },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    signal: AbortSignal.timeout(15_000),
    redirect: 'error',
  });
  const result: unknown = await response.json();
  if (!response.ok) throw new Error(`town-http-${response.status}`);
  return result;
}
