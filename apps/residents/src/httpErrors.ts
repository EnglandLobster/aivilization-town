/**
 * The HTTP status of an error a town request ended with. A request the town refuses (a malformed
 * body, an unknown field, a capability refusal, an expired grant) is the caller's: 4xx. A failure
 * of the town itself (its disk, a closed or damaged journal, a program error) is the server's:
 * 5xx, so a client never takes it for a refusal of what it sent and a monitor sees it. Errors in
 * this code base that refuse a request are plain `Error`s named in kebab case; the server's own
 * failures are recognised by kind.
 */
export class HttpRequestError extends Error {
  constructor(
    readonly status: number,
    reason: string,
  ) {
    super(reason);
  }
}

/** Messages of the journal and history store failing, not of a request being refused. */
const SERVER_FAULT_MESSAGES = [
  /^journal-/,
  /^invalid-open-society-journal/,
  /^truncated-open-society-journal/,
  /^unsupported-open-society-schema/,
  /^open-society-not-initialized/,
  /^resident-history-(?:mismatch|unrecoverable)/,
  /^snapshot-value-not-json/,
  /^incomplete-sealed-journal-segment/,
];
/** JavaScript's own errors: a program error, never a refusal of the request. */
const PROGRAM_ERRORS = [TypeError, RangeError, ReferenceError, SyntaxError, EvalError, URIError];

export function httpStatusOf(error: unknown): number {
  if (error instanceof HttpRequestError) return error.status;
  if (!(error instanceof Error)) return 500;
  // A system call failed (ENOSPC, EIO, EACCES, ...): the server's disk or limits.
  const errno = error as NodeJS.ErrnoException;
  if (typeof errno.code === 'string' && (errno.syscall !== undefined || errno.errno !== undefined))
    return 500;
  if (PROGRAM_ERRORS.some((kind) => error instanceof kind)) return 500;
  if (SERVER_FAULT_MESSAGES.some((pattern) => pattern.test(error.message))) return 500;
  return 400;
}

/** What a client is told: a refusal's reason, or only that the server failed and how. */
export function httpErrorBody(error: unknown, status: number): { error: string; code?: string } {
  if (status < 500) return { error: error instanceof Error ? error.message : 'request-failed' };
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return {
    error: 'server-error',
    ...(typeof code === 'string'
      ? { code }
      : error instanceof Error && /^[a-z0-9-]{1,80}$/.test(error.message)
        ? { code: error.message }
        : {}),
  };
}
