/**
 * Who a town starts with, as town-definition data: either a seeded generator's parameters
 * (`generated`, the v0 town) or explicit residents and households (`explicit`, a snapshot of a real
 * place). Initial conditions only, never fabricated autobiographical events or personality rules.
 *
 * Founding only: nothing here runs after a town exists except the generator, which immigration
 * reuses for arrivals (the town's own definition, so a later definition never changes them).
 */
import {
  asAgentId,
  asLocationId,
  createSeededRandom,
  type AgentId,
  type LocationId,
} from '@aivilization/sim-core';

/** The generator mechanism; its draws are keyed on this version and the town's seed. */
export const RESIDENT_INITIALIZATION_VERSION = 'resident-initialization-v2';

/** `start + (index % period) × step` for the resident at a 0-based creation index. */
export type IndexCycle = {
  readonly start: number;
  readonly step: number;
  readonly period: number;
};

/**
 * A seeded draw `minimum + floor(u × range / step) × step`: whole steps of `step` (default 1). A
 * money draw names its step (100: whole 元 in cents), so the draw stays what it was in 元.
 */
export type DrawnRange = {
  readonly minimum: number;
  readonly range: number;
  readonly step?: number;
};
const drawIn = (r: DrawnRange, u: number): number => {
  const step = r.step ?? 1;
  return r.minimum + Math.floor((u * r.range) / step) * step;
};

export type GeneratedPopulationTerms = {
  readonly kind: 'generated';
  readonly policyVersion: typeof RESIDENT_INITIALIZATION_VERSION;
  /** IDs `<idPrefix>-<serial>` and names `<displayNamePrefix> <serial>`, serials from 1. */
  readonly series: {
    readonly idPrefix: string;
    readonly displayNamePrefix: string;
    readonly serialDigits: number;
  };
  readonly educationScore: IndexCycle;
  readonly balance: IndexCycle;
  readonly residentialTier: number;
  /** Backgrounds in towns without continuity, by creation index modulo the list. */
  readonly templateBackgrounds: readonly string[];
  /**
   * Generated backgrounds (continuity towns): one draw from each trait list, in order, joined as
   * `prefix + traits.join(separator) + suffix`.
   */
  readonly background: {
    readonly prefix: string;
    readonly traits: readonly (readonly string[])[];
    readonly separator: string;
    readonly suffix: string;
  };
  /** What a settled founding resident starts with (continuity towns founded settled). */
  readonly settled: {
    /** Share of residents drawn into a job. */
    readonly employedShare: number;
    /**
     * The job draw of an employed resident: the entry with the highest minimum education the
     * resident meets applies; one option takes no draw, several are drawn by cumulative share.
     */
    readonly jobsByMinimumEducation: readonly {
      readonly minimumEducation: number;
      readonly options: readonly { readonly occupation: string; readonly share: number }[];
    }[];
    readonly balance: DrawnRange;
    /** Starting goods, drawn in this order. */
    readonly inventory: readonly ({ readonly good: string } & DrawnRange)[];
  };
};

export type ExplicitResident = {
  readonly id: string;
  readonly displayName: string;
  readonly background: string;
  readonly acquaintances?: readonly string[];
  readonly locationId: string;
  readonly residenceLocationId: string | null;
  readonly educationScore: number;
  readonly balance: number;
  readonly residentialTier: number;
  readonly job: string | null;
  readonly inventory: Readonly<Record<string, number>>;
  /**
   * Durables already in use when the town opens (clothes worn, furniture at home), each until it
   * wears out at `expiresAt`; absent: none (every older definition).
   */
  readonly durablesInUse?: readonly DurableInUse[];
};

/** A durable put into use before the town opened: a lot that wears out at `expiresAt`. */
export type DurableInUse = {
  readonly commodity: string;
  readonly quantity: number;
  readonly utilityPoints: number;
  readonly expiresAt: number;
};

export type ExplicitPopulationTerms = {
  readonly kind: 'explicit';
  readonly residents: readonly ExplicitResident[];
  /** Households group residents; no mechanism reads them yet, so founding refuses any. */
  readonly households: readonly {
    readonly householdId: string;
    readonly memberIds: readonly string[];
  }[];
  /** How later arrivals are generated; absent, the town cannot enable immigration. */
  readonly newcomers?: GeneratedPopulationTerms;
};

export type PopulationTerms = GeneratedPopulationTerms | ExplicitPopulationTerms;

export type Physiology = {
  readonly energy: number;
  readonly satiety: number;
  readonly health: number;
};

/** A founding (or arriving) resident: identity plus the world agent's starting state. */
export type FoundingResident = {
  readonly id: AgentId;
  readonly displayName: string;
  readonly background: string;
  /** Present when the town tracks acquaintances (continuity, explicit populations). */
  readonly acquaintances?: readonly string[];
  readonly physiology: Physiology;
  readonly educationScore: number;
  readonly balance: number;
  readonly residentialTier: number;
  readonly job: string | null;
  readonly inventory: Readonly<Record<string, number>>;
  readonly durablesInUse?: readonly DurableInUse[];
  readonly locationId: LocationId | null;
  readonly residenceLocationId: LocationId | null;
};

/** Throws `invalid-population-terms:<detail>`; goods and occupations are checked by the definition. */
export function assertPopulationTerms(terms: PopulationTerms): void {
  const fail = (detail: string): never => {
    throw new Error(`invalid-population-terms:${detail}`);
  };
  if (typeof terms !== 'object' || terms === null) fail('shape');
  if (terms.kind === 'generated') return assertGenerated(terms, fail);
  if (terms.kind !== 'explicit') fail(`kind:${String((terms as PopulationTerms).kind)}`);
  if (!Array.isArray(terms.residents) || terms.residents.length === 0) fail('residents');
  const ids = new Set<string>();
  for (const r of terms.residents) {
    if (typeof r.id !== 'string' || !r.id.trim() || ids.has(r.id)) fail(`resident-id:${r.id}`);
    ids.add(r.id);
    if (typeof r.displayName !== 'string' || !r.displayName.trim()) fail(`display-name:${r.id}`);
    if (typeof r.background !== 'string') fail(`background:${r.id}`);
    if (typeof r.locationId !== 'string' || !r.locationId) fail(`location:${r.id}`);
    if (!(Number.isFinite(r.educationScore) && r.educationScore >= 0)) fail(`education:${r.id}`);
    if (!(Number.isFinite(r.balance) && r.balance >= 0)) fail(`balance:${r.id}`);
    if (!(Number.isSafeInteger(r.residentialTier) && r.residentialTier >= 1))
      fail(`residential-tier:${r.id}`);
    for (const n of Object.values(r.inventory ?? fail(`inventory:${r.id}`)))
      if (!(Number.isFinite(n) && n > 0)) fail(`inventory:${r.id}`);
    for (const lot of r.durablesInUse ?? [])
      if (
        typeof lot.commodity !== 'string' ||
        !lot.commodity ||
        !(Number.isFinite(lot.quantity) && lot.quantity > 0) ||
        !(Number.isFinite(lot.utilityPoints) && lot.utilityPoints >= 0) ||
        !(Number.isSafeInteger(lot.expiresAt) && lot.expiresAt > 0)
      )
        fail(`durable-in-use:${r.id}`);
  }
  for (const r of terms.residents)
    for (const other of r.acquaintances ?? [])
      if (!ids.has(other) || other === r.id) fail(`acquaintance:${r.id}:${other}`);
  const members = new Set<string>();
  for (const h of terms.households ?? fail('households'))
    for (const id of h.memberIds) {
      if (!ids.has(id) || members.has(id)) fail(`household-member:${h.householdId}:${id}`);
      members.add(id);
    }
  if (terms.newcomers === undefined) return;
  assertGenerated(terms.newcomers, fail);
  // Arrivals continue the newcomer series after the founding residents, so no listed resident
  // may hold an ID that a later arrival will be given.
  const { idPrefix, serialDigits } = terms.newcomers.series;
  for (const id of ids) {
    const serial = id.startsWith(`${idPrefix}-`) ? id.slice(idPrefix.length + 1) : '';
    if (
      /^\d+$/.test(serial) &&
      Number(serial) > terms.residents.length &&
      serial === String(Number(serial)).padStart(serialDigits, '0')
    )
      fail(`resident-id-in-newcomer-series:${id}`);
  }
}

/** Every good and occupation the population terms name, for the definition's cross-checks. */
export function populationReferences(terms: PopulationTerms): {
  readonly goods: readonly string[];
  readonly occupations: readonly string[];
} {
  const generated = terms.kind === 'generated' ? terms : terms.newcomers;
  const goods = new Set(generated?.settled.inventory.map((entry) => entry.good) ?? []);
  const occupations = new Set(
    generated?.settled.jobsByMinimumEducation.flatMap((entry) =>
      entry.options.map((option) => option.occupation),
    ) ?? [],
  );
  if (terms.kind === 'explicit')
    for (const r of terms.residents) {
      for (const good of Object.keys(r.inventory)) goods.add(good);
      for (const lot of r.durablesInUse ?? []) goods.add(lot.commodity);
      if (r.job !== null) occupations.add(r.job);
    }
  return { goods: [...goods], occupations: [...occupations] };
}

/**
 * The generated residents at creation positions `first`..`first + count - 1`. The draws are
 * sequential, so this is O(first + count). `initialization` absent is a town without continuity:
 * template backgrounds, the base attributes, no acquaintances. `settled` draws jobs, cash and goods
 * and makes neighbours (residents sharing a residence) acquainted; `newcomers` starts with the base
 * attributes and no acquaintances. `body` is every resident's starting physiology.
 */
export function generatePopulation(
  terms: GeneratedPopulationTerms,
  input: {
    readonly seed: string;
    readonly first: number;
    readonly count: number;
    readonly body: Physiology;
    readonly initialization?: 'settled' | 'newcomers';
    readonly initialLocationIds?: readonly (LocationId | null)[];
    readonly residenceLocationIds?: readonly (LocationId | null)[];
  },
): FoundingResident[] {
  const { first, count, initialization } = input;
  if (!Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(count) || count < 0)
    throw new Error('invalid-population-range');
  if (initialization === 'settled' && first !== 0)
    throw new Error('settled-population-starts-at-the-first-resident');
  const rng =
    initialization === undefined
      ? undefined
      : createSeededRandom(`${terms.policyVersion}:${input.seed}`);
  const draw = () => rng!.nextFloat();
  const pick = (items: readonly string[]) => items[Math.floor(draw() * items.length)]!;
  const cycle = (c: IndexCycle, index: number) => c.start + (index % c.period) * c.step;
  const residents: FoundingResident[] = [];
  for (let index = 0; index < first + count; index += 1) {
    const background =
      initialization === undefined
        ? terms.templateBackgrounds[index % terms.templateBackgrounds.length]!
        : terms.background.prefix +
          terms.background.traits.map(pick).join(terms.background.separator) +
          terms.background.suffix;
    const educationScore = cycle(terms.educationScore, index);
    let job: string | null = null;
    let balance = cycle(terms.balance, index);
    let inventory: Record<string, number> = {};
    if (initialization === 'settled') {
      const s = terms.settled;
      if (draw() < s.employedShare) job = drawJob(s.jobsByMinimumEducation, educationScore, draw);
      balance = drawIn(s.balance, draw());
      inventory = Object.fromEntries(
        s.inventory.map((entry) => [entry.good, drawIn(entry, draw())]),
      );
    }
    if (index < first) continue;
    const serial = String(index + 1).padStart(terms.series.serialDigits, '0');
    residents.push({
      id: asAgentId(`${terms.series.idPrefix}-${serial}`),
      displayName: `${terms.series.displayNamePrefix} ${serial}`,
      background,
      physiology: { ...input.body },
      educationScore,
      balance,
      residentialTier: terms.residentialTier,
      job,
      inventory,
      locationId: input.initialLocationIds?.[index - first] ?? null,
      residenceLocationId: input.residenceLocationIds?.[index - first] ?? null,
    });
  }
  if (initialization === undefined) return residents;
  // Neighbours are people who share a home (in a districted town, a district's residence).
  const rings = new Map<string | null, string[]>();
  const position = new Map<string, number>();
  for (const r of residents) {
    const ring = rings.get(r.residenceLocationId) ?? [];
    rings.set(r.residenceLocationId, ring);
    position.set(r.id, ring.push(r.id) - 1);
  }
  return residents.map((r) => {
    const ring = rings.get(r.residenceLocationId)!;
    const at = position.get(r.id)!;
    return {
      ...r,
      acquaintances:
        initialization === 'settled' && ring.length > 1
          ? [
              ...new Set([
                ring[(at + ring.length - 1) % ring.length]!,
                ring[(at + 1) % ring.length]!,
              ]),
            ]
          : [],
    };
  });
}

/** Explicit residents as founding residents; `body` is their starting physiology. */
export function explicitPopulation(
  terms: ExplicitPopulationTerms,
  body: Physiology,
): FoundingResident[] {
  if (terms.households.length > 0) throw new Error('town-population-households-not-yet-supported');
  return terms.residents.map((r) => ({
    id: asAgentId(r.id),
    displayName: r.displayName,
    background: r.background,
    acquaintances: [...(r.acquaintances ?? [])],
    physiology: { ...body },
    educationScore: r.educationScore,
    balance: r.balance,
    residentialTier: r.residentialTier,
    job: r.job,
    inventory: { ...r.inventory },
    ...(r.durablesInUse === undefined || r.durablesInUse.length === 0
      ? {}
      : { durablesInUse: r.durablesInUse.map((lot) => ({ ...lot })) }),
    locationId: asLocationId(r.locationId),
    residenceLocationId:
      r.residenceLocationId === null ? null : asLocationId(r.residenceLocationId),
  }));
}

/** The generator later arrivals come from, or `undefined` when the town has none. */
export function newcomerGenerator(terms: PopulationTerms): GeneratedPopulationTerms | undefined {
  return terms.kind === 'generated' ? terms : terms.newcomers;
}

function drawJob(
  rules: GeneratedPopulationTerms['settled']['jobsByMinimumEducation'],
  educationScore: number,
  draw: () => number,
): string | null {
  let rule: (typeof rules)[number] | undefined;
  for (const candidate of rules)
    if (
      educationScore >= candidate.minimumEducation &&
      (rule === undefined || candidate.minimumEducation > rule.minimumEducation)
    )
      rule = candidate;
  if (rule === undefined) return null;
  if (rule.options.length === 1) return rule.options[0]!.occupation;
  const u = draw();
  let cumulative = 0;
  for (const option of rule.options) {
    cumulative += option.share;
    if (u <= cumulative) return option.occupation;
  }
  return rule.options[rule.options.length - 1]!.occupation;
}

function assertGenerated(terms: GeneratedPopulationTerms, fail: (detail: string) => never) {
  if (terms.kind !== 'generated') fail('kind');
  if (terms.policyVersion !== RESIDENT_INITIALIZATION_VERSION) fail('policy-version');
  const { idPrefix, displayNamePrefix, serialDigits } = terms.series ?? {};
  if (typeof idPrefix !== 'string' || !/^[a-z][a-z0-9-]*$/.test(idPrefix)) fail('series-id-prefix');
  if (typeof displayNamePrefix !== 'string' || !displayNamePrefix.trim()) fail('series-name');
  if (!(Number.isSafeInteger(serialDigits) && serialDigits >= 1 && serialDigits <= 9))
    fail('series-digits');
  for (const [name, c] of [
    ['education-score', terms.educationScore],
    ['balance', terms.balance],
  ] as const)
    if (
      ![c.start, c.step].every((n) => Number.isFinite(n) && n >= 0) ||
      !(Number.isSafeInteger(c.period) && c.period > 0)
    )
      fail(name);
  if (!(Number.isSafeInteger(terms.residentialTier) && terms.residentialTier >= 1))
    fail('residential-tier');
  if (!terms.templateBackgrounds.length) fail('template-backgrounds');
  const b = terms.background;
  if (![b.prefix, b.separator, b.suffix].every((t) => typeof t === 'string')) fail('background');
  if (b.traits.some((list) => !list.length)) fail('background-traits');
  const s = terms.settled;
  if (!(s.employedShare >= 0 && s.employedShare <= 1)) fail('employed-share');
  for (const rule of s.jobsByMinimumEducation) {
    if (!rule.options.length) fail('job-options');
    const total = rule.options.reduce((sum, o) => sum + o.share, 0);
    if (rule.options.some((o) => !(o.share > 0)) || Math.abs(total - 1) > 1e-9) fail('job-shares');
  }
  const ranges = [s.balance, ...s.inventory];
  if (
    ranges.some(
      (r) =>
        !(Number.isFinite(r.minimum) && r.minimum >= 0 && r.range >= 0) ||
        !(r.step === undefined || (Number.isSafeInteger(r.step) && r.step > 0)),
    )
  )
    fail('settled-ranges');
  if (new Set(s.inventory.map((i) => i.good)).size !== s.inventory.length) fail('settled-goods');
}
