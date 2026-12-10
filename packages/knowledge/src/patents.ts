/**
 * `patents-v1`: time-limited, published exclusivity over a registered artifact (RFC W3 §4 D9).
 *
 * A registered artifact may be patented: the applicant pays, the patent is public, the term is at
 * most the definition's ceiling, and on expiry a cadence moves it to the public domain. Infringement
 * is physically possible (a process fact records the artifacts it used); the patent holder sues with
 * facts and a judge awards up to the committed sales of the infringing goods. A licence is a
 * contract with a term, exclusivity, district, sublicensing and a per-unit or fixed fee, and may be
 * assigned under `transferable-claims-v1`.
 *
 * Wave 0 freezes the states, the grant and licence shapes and structural validators only.
 */

export const PATENTS_VERSION = 'patents-v1' as const;
export type PatentsVersion = typeof PATENTS_VERSION;

export const PATENT_STATUSES = ['applied', 'granted', 'expired', 'public-domain'] as const;
export type PatentStatus = (typeof PATENT_STATUSES)[number];

/** A granted patent; it is always published and always expires. */
export type PatentGrant = {
  readonly version: typeof PATENTS_VERSION;
  readonly patentId: string;
  readonly artifactId: string;
  readonly holderId: string;
  readonly filedAt: number;
  readonly expiresAt: number;
  readonly published: true;
  readonly fee: number;
};

/** A patent licence. A per-unit fee reads committed output facts; a fixed fee is one sum. */
export type PatentLicense = {
  readonly version: typeof PATENTS_VERSION;
  readonly licenseId: string;
  readonly patentId: string;
  readonly licensorId: string;
  readonly licenseeId: string;
  readonly exclusive: boolean;
  readonly districtIds: readonly string[];
  readonly sublicensable: boolean;
  readonly termMs: number;
  readonly feeKind: 'per-unit' | 'fixed';
  readonly fee: number;
  readonly grantedAt: number;
};

/** The definition's patent limits. */
export type PatentTerms = {
  readonly version: typeof PATENTS_VERSION;
  readonly maximumTermMs: number;
  readonly filingFee: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-patent-grant:<detail>`. */
export function assertPatentGrant(grant: PatentGrant, terms?: PatentTerms): void {
  if (!isRecord(grant)) throw new Error('invalid-patent-grant:shape');
  if (grant.version !== PATENTS_VERSION) throw new Error('invalid-patent-grant:version');
  if (!isName(grant.patentId) || !isName(grant.artifactId) || !isName(grant.holderId))
    throw new Error('invalid-patent-grant:identity');
  if (!isTime(grant.filedAt) || !isTime(grant.expiresAt))
    throw new Error('invalid-patent-grant:time');
  if (grant.expiresAt <= grant.filedAt) throw new Error('invalid-patent-grant:expiry');
  if (grant.published !== true) throw new Error('invalid-patent-grant:published');
  if (!isAmount(grant.fee)) throw new Error('invalid-patent-grant:fee');
  if (terms !== undefined) {
    if (grant.expiresAt - grant.filedAt > terms.maximumTermMs)
      throw new Error('invalid-patent-grant:term-above-cap');
    if (grant.fee !== terms.filingFee) throw new Error('invalid-patent-grant:fee-mismatch');
  }
}

/** Throws `invalid-patent-license:<detail>`. */
export function assertPatentLicense(license: PatentLicense, patent?: PatentGrant): void {
  if (!isRecord(license)) throw new Error('invalid-patent-license:shape');
  if (license.version !== PATENTS_VERSION) throw new Error('invalid-patent-license:version');
  if (!isName(license.licenseId) || !isName(license.patentId))
    throw new Error('invalid-patent-license:identity');
  if (!isName(license.licensorId) || !isName(license.licenseeId))
    throw new Error('invalid-patent-license:parties');
  if (license.licensorId === license.licenseeId) throw new Error('invalid-patent-license:self');
  if (!isArrayOf<string>(license.districtIds) || !license.districtIds.every(isName))
    throw new Error('invalid-patent-license:districts');
  if (!Number.isSafeInteger(license.termMs) || license.termMs <= 0)
    throw new Error('invalid-patent-license:term');
  if (license.feeKind !== 'per-unit' && license.feeKind !== 'fixed')
    throw new Error('invalid-patent-license:fee-kind');
  if (!isAmount(license.fee)) throw new Error('invalid-patent-license:fee');
  if (!isTime(license.grantedAt)) throw new Error('invalid-patent-license:granted-at');
  if (patent !== undefined) {
    if (license.patentId !== patent.patentId) throw new Error('invalid-patent-license:patent');
    if (license.grantedAt + license.termMs > patent.expiresAt)
      throw new Error('invalid-patent-license:beyond-patent');
  }
}
