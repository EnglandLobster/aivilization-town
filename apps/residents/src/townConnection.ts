import { residentAuthorityUrl } from './authorityEndpoint';
export type TownConnection = { readonly endpoint: string; readonly token: string };
export async function townRequest(
  connection: TownConnection,
  path: string,
  value?: unknown,
): Promise<unknown> {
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
