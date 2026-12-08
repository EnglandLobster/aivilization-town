import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const token = () => randomBytes(32).toString('hex');
const tokenDigest = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * The town's bearer tokens (DIR/credentials.json): one admin token, one per resident and the
 * observer's own read-only token. Residents who arrive while the town runs get theirs from
 * `issue`, written to disk before it is returned. Bearers are looked up by SHA-256 digest, so
 * authentication costs the same at any population.
 *
 * The observer token is additive: a town whose file predates it has none until a live command
 * calls `ensureObserver`. It is never derived from, equal to, or accepted in place of the admin or
 * a resident token.
 */
export class ResidentCredentials {
  private readonly tokens: Record<string, string>;
  private readonly actors = new Map<string, string>();
  private observerToken: string | undefined;
  constructor(
    private readonly path: string,
    readonly admin: string,
    residents: Readonly<Record<string, string>>,
    observer?: string,
  ) {
    this.tokens = { ...residents };
    for (const [id, value] of Object.entries(this.tokens)) this.actors.set(tokenDigest(value), id);
    if (observer !== undefined) {
      if (observer === '' || observer === admin || this.actors.has(tokenDigest(observer)))
        throw new Error('invalid-credentials');
      this.observerToken = observer;
    }
  }
  /** Every resident token by resident ID. */
  get residents(): Readonly<Record<string, string>> {
    return this.tokens;
  }
  /** The read-only observer token, when the town has issued one. */
  get observer(): string | undefined {
    return this.observerToken;
  }
  /** The resident a bearer token belongs to. */
  actor(bearer: string): string | undefined {
    return bearer ? this.actors.get(tokenDigest(bearer)) : undefined;
  }
  /** The resident's token, issued and persisted first if they have none yet (a newcomer). */
  issue(actorId: string): string {
    const existing = Object.hasOwn(this.tokens, actorId) ? this.tokens[actorId] : undefined;
    if (existing !== undefined) return existing;
    let value = token();
    while (
      value === this.admin ||
      this.actors.has(tokenDigest(value)) ||
      value === this.observerToken
    )
      value = token();
    this.tokens[actorId] = value;
    this.actors.set(tokenDigest(value), actorId);
    this.persist();
    return value;
  }
  /** The observer token, generated and persisted first if the town has none yet. */
  ensureObserver(): string {
    if (this.observerToken !== undefined) return this.observerToken;
    let value = token();
    while (value === this.admin || this.actors.has(tokenDigest(value))) value = token();
    this.observerToken = value;
    this.persist();
    return value;
  }
  private persist(): void {
    const next = {
      admin: this.admin,
      residents: { ...this.tokens },
      ...(this.observerToken === undefined ? {} : { observer: this.observerToken }),
    };
    // Replace atomically: a crash leaves either the old or the new file, never a partial one.
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
    const fd = openSync(temporary, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, this.path);
  }
}

export function loadResidentCredentials(
  root: string,
  actorIds: readonly string[],
): ResidentCredentials {
  const path = join(root, 'credentials.json');
  if (existsSync(path)) {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (
      value === null ||
      typeof value !== 'object' ||
      !('admin' in value) ||
      typeof value.admin !== 'string' ||
      !('residents' in value) ||
      value.residents === null ||
      typeof value.residents !== 'object'
    )
      throw new Error('invalid-credentials');
    const residents = value.residents as Record<string, unknown>;
    const observer =
      'observer' in value && value.observer !== undefined
        ? typeof value.observer === 'string'
          ? value.observer
          : undefined
        : undefined;
    if ('observer' in value && value.observer !== undefined && observer === undefined)
      throw new Error('invalid-credentials');
    if (
      Object.values(residents).some((t) => typeof t !== 'string') ||
      new Set([
        value.admin,
        ...(observer === undefined ? [] : [observer]),
        ...Object.values(residents),
      ]).size !==
        Object.values(residents).length + 1 + (observer === undefined ? 0 : 1)
    )
      throw new Error('invalid-credentials');
    const credentials = new ResidentCredentials(
      path,
      value.admin,
      residents as Record<string, string>,
      observer,
    );
    // Residents who arrived since the file was written get their tokens now.
    for (const id of actorIds) credentials.issue(id);
    return credentials;
  }
  const residents = Object.fromEntries(actorIds.map((id) => [id, token()]));
  const admin = token();
  writeFileSync(path, JSON.stringify({ admin, residents }), { flag: 'wx', mode: 0o600 });
  return new ResidentCredentials(path, admin, residents);
}
