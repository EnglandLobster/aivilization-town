import { randomUUID } from 'node:crypto';
/** How a resident's own calls and reads reach their town, which runs in this process. */
export type TownConnection = {
  /** The answer to a read (no value) or to a posted request. */
  readonly request: (path: string, value?: unknown) => Promise<unknown>;
  /** Names the resident's calls (default random); a run that repeats from its seed names them itself. */
  readonly requestId?: () => string;
};
export const newRequestId = (connection: TownConnection): string =>
  connection.requestId?.() ?? randomUUID();
export const townRequest = (
  connection: TownConnection,
  path: string,
  value?: unknown,
): Promise<unknown> => connection.request(path, value);
