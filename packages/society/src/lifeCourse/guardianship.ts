/**
 * Statutory guardianship under `life-course-v2` (RFC §3 `society → authority`, §4 D4/D8).
 *
 * A ward is a body without a full brain. Their guardian acts for them under the charter kernel's
 * `statutory` source — never a charter grant, never a court ruling. The operation set is a closed
 * list owned by this context; the kernel treats the IDs as opaque. A minor inheritance is held as
 * custody in the ward's own name and may be operated on (`inherit-cash`) only by the guardian the
 * record names. The register is pure: facts in, facts out.
 */
export const GUARDIANSHIP_VERSION = 'guardianship-v1' as const;
export type GuardianshipVersion = typeof GUARDIANSHIP_VERSION;

/** The four household-inertia acts a ward receives; each maps to one operation below. */
export const WARD_CARE_KINDS = ['eat', 'wear', 'care', 'schooling'] as const;
export type WardCareKind = (typeof WARD_CARE_KINDS)[number];

/** Operations a guardian may perform for a ward. Closed set; unknown IDs are refused. */
export const GUARDIANSHIP_OPERATIONS = [
  'inherit-cash',
  'ward-consumption',
  'ward-schooling',
  'ward-medical',
  'ward-care',
] as const;
export type GuardianshipOperation = (typeof GUARDIANSHIP_OPERATIONS)[number];

export function isGuardianshipOperation(value: unknown): value is GuardianshipOperation {
  return (GUARDIANSHIP_OPERATIONS as readonly unknown[]).includes(value);
}

export type CustodyRecord = {
  readonly amount: number;
  readonly at: number;
  /** The committed estate-settlement fact that put this amount in the ward's name. */
  readonly sourceEventId: string;
  readonly operations: readonly GuardianshipOperation[];
};

export type GuardianshipRecord = {
  readonly version: GuardianshipVersion;
  readonly recordId: string;
  readonly guardianId: string;
  readonly wardId: string;
  readonly source: 'statutory';
  readonly from: number;
  readonly operations: readonly GuardianshipOperation[];
  readonly custody?: CustodyRecord;
  readonly status: 'active';
};

export type GuardianshipRegister = {
  readonly version: GuardianshipVersion;
  readonly records: Readonly<Record<string, GuardianshipRecord>>;
};

export type GuardianshipFact =
  | { readonly type: 'established'; readonly record: GuardianshipRecord }
  | {
      readonly type: 'ended';
      readonly wardId: string;
      readonly at: number;
      readonly reason: 'ward-adult' | 'guardian-died' | 'court-order';
    }
  | {
      readonly type: 'custody-recorded';
      readonly wardId: string;
      readonly amount: number;
      readonly at: number;
      readonly sourceEventId: string;
    };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;
const isTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function emptyGuardianshipRegister(): GuardianshipRegister {
  return { version: GUARDIANSHIP_VERSION, records: {} };
}

/** Throws `invalid-guardianship:*`. */
export function assertGuardianshipRecord(record: GuardianshipRecord): void {
  if (record === null || typeof record !== 'object') throw Error('invalid-guardianship:shape');
  if (record.version !== GUARDIANSHIP_VERSION)
    throw Error(`invalid-guardianship:version:${String(record.version)}`);
  if (!isName(record.recordId) || !isName(record.guardianId) || !isName(record.wardId))
    throw Error('invalid-guardianship:party');
  if (record.guardianId === record.wardId) throw Error('invalid-guardianship:self');
  if (record.source !== 'statutory') throw Error('invalid-guardianship:source');
  if (!isTimestamp(record.from)) throw Error('invalid-guardianship:from');
  if (record.status !== 'active') throw Error('invalid-guardianship:status');
  if (record.operations.length === 0) throw Error('invalid-guardianship:operations');
  if (new Set(record.operations).size !== record.operations.length)
    throw Error('invalid-guardianship:operation-duplicate');
  for (const operation of record.operations)
    if (!isGuardianshipOperation(operation))
      throw Error(`invalid-guardianship:operation:${String(operation)}`);
  if (record.custody !== undefined) {
    const custody = record.custody;
    if (!Number.isFinite(custody.amount) || custody.amount < 0)
      throw Error('invalid-guardianship:custody-amount');
    if (!isTimestamp(custody.at)) throw Error('invalid-guardianship:custody-at');
    if (!isName(custody.sourceEventId)) throw Error('invalid-guardianship:custody-source');
    for (const operation of custody.operations)
      if (!isGuardianshipOperation(operation))
        throw Error(`invalid-guardianship:custody-operation:${String(operation)}`);
  }
}

/** Applies one guardianship fact. A second active guardian for one ward is refused. */
export function applyGuardianshipFact(
  register: GuardianshipRegister,
  fact: GuardianshipFact,
): GuardianshipRegister {
  if (fact.type === 'established') {
    assertGuardianshipRecord(fact.record);
    if (register.records[fact.record.wardId] !== undefined)
      throw Error(`guardianship-already-established:${fact.record.wardId}`);
    return {
      version: GUARDIANSHIP_VERSION,
      records: { ...register.records, [fact.record.wardId]: fact.record },
    };
  }
  const record = register.records[fact.wardId];
  if (record === undefined) throw Error(`guardianship-unknown-ward:${fact.wardId}`);
  if (fact.type === 'ended') {
    if (!isTimestamp(fact.at) || fact.at < record.from)
      throw Error(`guardianship-end-before-start:${fact.wardId}`);
    const records = { ...register.records };
    delete records[fact.wardId];
    return { version: GUARDIANSHIP_VERSION, records };
  }
  if (!Number.isFinite(fact.amount) || fact.amount < 0)
    throw Error(`guardianship-custody-amount:${fact.wardId}`);
  if (!isName(fact.sourceEventId)) throw Error(`guardianship-custody-source:${fact.wardId}`);
  if (!isTimestamp(fact.at) || fact.at < record.from)
    throw Error(`guardianship-custody-at:${fact.wardId}`);
  const previous = record.custody?.amount ?? 0;
  return {
    version: GUARDIANSHIP_VERSION,
    records: {
      ...register.records,
      [fact.wardId]: {
        ...record,
        custody: {
          amount: previous + fact.amount,
          at: fact.at,
          sourceEventId: fact.sourceEventId,
          operations: ['inherit-cash', 'ward-consumption'],
        },
      },
    },
  };
}

export function guardianOf(register: GuardianshipRegister, wardId: string): string | undefined {
  return register.records[wardId]?.guardianId;
}

export function guardianshipOf(
  register: GuardianshipRegister,
  wardId: string,
): GuardianshipRecord | undefined {
  return register.records[wardId];
}

export function isWard(register: GuardianshipRegister, residentId: string): boolean {
  return register.records[residentId] !== undefined;
}

/** True only when this guardian's statutory record covers this operation for this ward. */
export function guardianAuthorizes(
  register: GuardianshipRegister,
  request: {
    readonly guardianId: string;
    readonly wardId: string;
    readonly operationId: string;
  },
): boolean {
  const record = register.records[request.wardId];
  if (record === undefined || record.guardianId !== request.guardianId) return false;
  if (!isGuardianshipOperation(request.operationId)) return false;
  if (request.operationId === 'inherit-cash')
    return record.custody !== undefined && record.custody.operations.includes('inherit-cash');
  return record.operations.includes(request.operationId);
}
