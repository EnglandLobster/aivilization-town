import { roundCents } from '@aivilization/economy';
import type { OccupationCatalog } from './occupation-catalog';

/**
 * public-service-provision-v1: a town's public services are supplied by the public posts residents
 * actually staff. This module owns the post catalog (which occupations serve which service at which
 * kind of place), the per-helper throughput, the counters of what a town supplied itself and what it
 * bought outside, and the arithmetic of the tuition a staffed course charges.
 *
 * It decides nothing about money movement, locations existing, labor sessions, or who is on duty:
 * the world adapter reads actual sessions and bodies and applies the transfers. Pure data and pure
 * functions only, so it replays whatever the recorded state says.
 */

/** The optional sub-policy of `PublicServicesState`; it is orthogonal to public-services-v1/v2. */
export const PUBLIC_SERVICE_PROVISION_VERSION = 'public-service-provision-v1' as const;
/** The services a staffed public post can supply; keys match `PUBLIC_SERVICES_POLICY.accounts`. */
export type ProvidedService = 'education' | 'healthcare';
export const PROVIDED_SERVICES: readonly ProvidedService[] = ['education', 'healthcare'];

export type PublicServicePost = {
  readonly service: ProvidedService;
  /** The kind of place the service is supplied at (a `TownLocationKind` value, e.g. 'education'). */
  readonly placeKind: string;
  /** Occupations that can work this post: ascending, unique, at least one. */
  readonly occupations: readonly string[];
  /**
   * education: concurrent staffed courses one helper can run;
   * healthcare: staffed admissions one helper can take in a clock hour. Safe integer 1..10_000.
   */
  readonly perStaff: number;
};

/** The post catalog a town's definition (or a content baseline) supplies. */
export type PublicServiceProvisionTerms = {
  /** Exactly one post per `ProvidedService`, ordered by service. */
  readonly posts: readonly PublicServicePost[];
  /** Whether the treasury pays public wages the service accounts cannot. Baseline false. */
  readonly treasuryBackstop: boolean;
};

export type PublicServiceProvisionPolicy = PublicServiceProvisionTerms & {
  readonly version: typeof PUBLIC_SERVICE_PROVISION_VERSION;
};

export type PublicServiceProvisionState = {
  readonly policy: PublicServiceProvisionPolicy;
  /** Staffed admissions in the care window that starts at `startsAt`, on the same grid as care. */
  readonly careWindow: { readonly startsAt: number; readonly staffedAdmitted: number };
  /** What each service account took in from the town's own staffed service, in whole cents. */
  readonly revenue: Readonly<Record<ProvidedService, number>>;
  /** How often the town supplied a service itself and how often it had to buy it outside. */
  readonly served: Readonly<
    Record<ProvidedService, { readonly staffed: number; readonly external: number }>
  >;
};

const MAX_PER_STAFF = 10_000;
const finite = (n: unknown, min: number, max: number) =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
const exact = (o: unknown, keys: readonly string[]) =>
  !!o &&
  typeof o === 'object' &&
  !Array.isArray(o) &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k));
const safeInteger = (n: unknown, min: number, max: number) =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
const isArray = (v: unknown): boolean => Array.isArray(v);
const toCents = (n: number) => roundCents(n);
const isService = (s: unknown): s is ProvidedService =>
  typeof s === 'string' && (PROVIDED_SERVICES as readonly string[]).includes(s);

/** Throws `invalid-public-service-provision` on shape, exact keys, version or bounds problems. */
export function assertPublicServiceProvisionTerms(t: PublicServiceProvisionTerms): void {
  if (
    !exact(t, ['posts', 'treasuryBackstop']) ||
    typeof t.treasuryBackstop !== 'boolean' ||
    !isArray(t.posts) ||
    t.posts.length !== PROVIDED_SERVICES.length
  )
    throw Error('invalid-public-service-provision');
  const seen = new Set<string>();
  for (const post of t.posts) {
    if (
      !exact(post, ['service', 'placeKind', 'occupations', 'perStaff']) ||
      !isService(post.service) ||
      typeof post.placeKind !== 'string' ||
      post.placeKind.trim().length === 0 ||
      !isArray(post.occupations) ||
      post.occupations.length === 0 ||
      !post.occupations.every((o) => typeof o === 'string' && o.trim().length > 0) ||
      new Set(post.occupations).size !== post.occupations.length ||
      post.occupations.some((o, i) => i > 0 && o < post.occupations[i - 1]!) ||
      !safeInteger(post.perStaff, 1, MAX_PER_STAFF) ||
      seen.has(post.service)
    )
      throw Error('invalid-public-service-provision');
    seen.add(post.service);
  }
  // Exactly one post per service, in service order.
  if (t.posts.some((post, i) => post.service !== PROVIDED_SERVICES[i]))
    throw Error('invalid-public-service-provision');
}
/**
 * Decision time: on top of the shape, every post occupation exists in the town and one occupation
 * belongs to at most one post. Throws `invalid-public-service-provision`.
 */
export function assertPublicServiceProvisionForTown(
  t: PublicServiceProvisionTerms,
  occupations: OccupationCatalog,
): void {
  assertPublicServiceProvisionTerms(t);
  const names = new Set(occupations.occupations.map((o) => o.name)),
    used = new Set<string>();
  for (const post of t.posts)
    for (const occupation of post.occupations) {
      if (!names.has(occupation) || used.has(occupation))
        throw Error('invalid-public-service-provision');
      used.add(occupation);
    }
}

export function publicServiceProvisionPolicy(
  t: PublicServiceProvisionTerms,
): PublicServiceProvisionPolicy {
  assertPublicServiceProvisionTerms(t);
  return { ...structuredClone(t), version: PUBLIC_SERVICE_PROVISION_VERSION };
}

export function createPublicServiceProvisionState(
  policy: PublicServiceProvisionPolicy,
  at: number,
): PublicServiceProvisionState {
  if (!Number.isSafeInteger(at) || at < 0) throw Error('invalid-public-service-provision');
  return {
    policy: structuredClone(policy),
    careWindow: { startsAt: at, staffedAdmitted: 0 },
    revenue: { education: 0, healthcare: 0 },
    served: {
      education: { staffed: 0, external: 0 },
      healthcare: { staffed: 0, external: 0 },
    },
  };
}

export function postForOccupation(
  p: PublicServiceProvisionPolicy,
  occupation: string,
): PublicServicePost | undefined {
  return p.posts.find((post) => post.occupations.includes(occupation));
}

export function postForService(
  p: PublicServiceProvisionPolicy,
  service: ProvidedService,
): PublicServicePost {
  return p.posts.find((post) => post.service === service)!;
}

/**
 * The staffed-admissions window that contains `at`, reset when a new care hour began. Reads the
 * recorded provision window and the public services policy grid; does not decide whether care is
 * available.
 */
export function staffedCareWindowAt(
  s: {
    readonly foundedAt: number;
    readonly policy: { readonly careWindowMs: number };
    readonly provision?: PublicServiceProvisionState;
  },
  at: number,
): { startsAt: number; staffedAdmitted: number } {
  const provision = s.provision;
  if (!provision) throw Error('invalid-public-service-provision');
  const ms = s.policy.careWindowMs,
    startsAt = s.foundedAt + Math.floor((at - s.foundedAt) / ms) * ms;
  return startsAt === provision.careWindow.startsAt
    ? provision.careWindow
    : { startsAt, staffedAdmitted: 0 };
}

/** The tuition a resident pays for a staffed course: nothing while compulsory, otherwise all of it. */
export function staffedTuitionCents(input: {
  readonly tuitionCents: number;
  readonly compulsory: boolean;
}): number {
  if (!safeInteger(input.tuitionCents, 0, Number.MAX_SAFE_INTEGER))
    throw Error('invalid-public-service-provision');
  return input.compulsory ? 0 : input.tuitionCents;
}

/** Adds revenue and a served count to the recorded provision counters; zero amounts are ignored. */
export function recordProvisionService(
  s: PublicServiceProvisionState,
  service: ProvidedService,
  input: { readonly revenue?: number; readonly kind?: 'staffed' | 'external' },
): PublicServiceProvisionState {
  const revenue = input.revenue ?? 0;
  if (!finite(revenue, 0, Number.MAX_SAFE_INTEGER)) throw Error('invalid-public-service-revenue');
  if (revenue === 0 && input.kind === undefined) return s;
  const served = input.kind
    ? {
        ...s.served[service],
        [input.kind]: s.served[service][input.kind] + 1,
      }
    : s.served[service];
  return {
    ...s,
    revenue: { ...s.revenue, [service]: toCents(s.revenue[service] + revenue) },
    served: { ...s.served, [service]: served },
  };
}
