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

const digestOf = (value: string) => createHash('sha256').update(value).digest('hex');

/**
 * The bearer token of each resident (DIR/credentials.json). Whoever arrives while the town runs gets
 * theirs from `issue`, on disk before it is returned. Bearers are looked up by SHA-256 digest, so
 * authentication costs the same at any population.
 */
export class ResidentCredentials {
  private readonly actors = new Map<string, string>();
  constructor(
    private readonly path: string,
    /** The file as it is; what else stands in it stays. */
    private readonly file: { readonly residents: Record<string, string> },
  ) {
    for (const [id, value] of Object.entries(file.residents)) this.actors.set(digestOf(value), id);
    if (this.actors.size !== Object.keys(file.residents).length)
      throw new Error('invalid-credentials');
  }
  /** Every resident token by resident ID. */
  get residents(): Readonly<Record<string, string>> {
    return this.file.residents;
  }
  /** The resident a bearer token belongs to. */
  actor(bearer: string): string | undefined {
    return bearer ? this.actors.get(digestOf(bearer)) : undefined;
  }
  /** The resident's token, issued and persisted first if they have none yet (a newcomer). */
  issue(actorId: string): string {
    const { residents } = this.file;
    if (Object.hasOwn(residents, actorId)) return residents[actorId]!;
    const value = randomBytes(32).toString('hex');
    residents[actorId] = value;
    this.actors.set(digestOf(value), actorId);
    // Replace atomically: a crash leaves either the old or the new file, never a partial one.
    const temporary = `${this.path}.tmp`;
    writeFileSync(temporary, JSON.stringify(this.file), { mode: 0o600 });
    const fd = openSync(temporary, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, this.path);
    return value;
  }
}

export function loadResidentCredentials(
  root: string,
  actorIds: readonly string[],
): ResidentCredentials {
  const path = join(root, 'credentials.json');
  const file = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as { residents?: Record<string, string> } | null)
    : { residents: {} };
  const residents = file?.residents;
  if (
    residents === null ||
    typeof residents !== 'object' ||
    Object.values(residents).some((value) => typeof value !== 'string')
  )
    throw new Error('invalid-credentials');
  const credentials = new ResidentCredentials(path, { ...file, residents });
  // Residents who arrived since the file was written get their tokens now.
  for (const id of actorIds) credentials.issue(id);
  return credentials;
}
