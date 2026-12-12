/**
 * The generation-2 part of a town definition (`gen2`), owner decision 2026-12-12.
 *
 * Generation 1 (every definition up to `civilization-2024-v5`) is frozen at git tag `society-gen1`
 * and replays and continues there; the main line carries generation-2 contracts only. A definition
 * that carries `gen2` founds a generation-2 town: each clause below switches on one versioned
 * contract, read from the definition (data, never code). Every clause is optional, and a definition
 * without `gen2` serializes byte for byte as before.
 *
 * - `agreements` (`agreements-v1`): one Agreement / Obligation / Case context behind one addressed
 *   request port; two-party acts, loans, appointments and proposals are agreements.
 * - `affordances` (`affordance-menu-v1`): places, offices and the city apps announce a few priced
 *   action handles; `do(handle)` carries one out.
 * - `habits` (`habit-v2`): the body, routines and standing orders as one habit with the
 *   resident's own written tolerance.
 * - `units` (`human-units-v1`): one boundary port where residents read and write 元, %, durations
 *   and "Day N HH:MM"; inside, amounts keep their domain units.
 * - `overhearing` (`overhearing-v1`, track ②): words said face to face are heard by the others
 *   awake at the place; a whisper only by the named. Inert in a town without face-to-face talk.
 * - `stakesFeed` (`stakes-feed-v1`, track ②): the public facts about one's stake parties since one's
 *   last wake reach one's context, newest first and capped; parties by objective relation only.
 * - `scheduling` (track ①: wake-window-v1), `circumstances`, `stakes` and `mood` (track ④: the
 *   opening circumstances, stakes-v1, resident-mood-v2): owned by those tracks and kept opaque
 *   records here until each lands its typed clause in this file.
 */
export const GEN2_TERMS_VERSION = 'gen2-v1';

/** Who is on each side of a template's legs, relative to the proposal. */
export type AgreementSide = 'proposer' | 'counterparty';

/**
 * A leg pattern: what one side owes the other. `amount`, `quantity` and `due` name a template
 * parameter (`$name`) or give a literal. A leg with `due` is an obligation that falls due later;
 * one without settles on acceptance, atomically with every other immediate leg.
 */
export type AgreementTemplateLeg =
  | {
      readonly kind: 'pay';
      readonly from: AgreementSide;
      readonly amount: string;
      readonly due?: string;
    }
  | {
      readonly kind: 'deliver';
      readonly from: AgreementSide;
      readonly commodity: string;
      readonly quantity: string;
      readonly due?: string;
    }
  | {
      /** A promised act in words (show up, work a shift, teach); breach is for a judge to find. */
      readonly kind: 'deed';
      readonly from: AgreementSide;
      readonly text: string;
      readonly due: string;
    };

/** A template parameter the proposer fills in: its unit decides how it is read and shown. */
export type AgreementTemplateParameter = {
  readonly name: string;
  readonly label: string;
  readonly unit: 'yuan' | 'quantity' | 'time' | 'text' | 'commodity';
};

/** A starting form in the definition's data: a label, an example and leg patterns. */
export type AgreementTemplate = {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly example: string;
  readonly parameters: readonly AgreementTemplateParameter[];
  readonly legs: readonly AgreementTemplateLeg[];
};

/** The closed set of remedies a resident judge may order. */
export const CASE_REMEDY_KINDS = [
  'transfer',
  'fine',
  'judgment-obligation',
  'discharge',
  'dismiss',
] as const;
export type CaseRemedyKind = (typeof CASE_REMEDY_KINDS)[number];

export type AgreementTerms = {
  readonly version: 'agreements-v1';
  /** Open proposals one resident may have outstanding at once. */
  readonly maxOpenProposals: number;
  /** How long a proposal stays open when the proposer names no expiry, and the longest allowed. */
  readonly defaultProposalHours: number;
  readonly maxProposalHours: number;
  /** After an obligation falls due, how long until it is recorded as defaulted. */
  readonly defaultGraceHours: number;
  /** Paid by whoever files a case, into the public treasury when there is one (0: free). */
  readonly filingFee: number;
  /** The remedies judges may order; a subset of `CASE_REMEDY_KINDS`. */
  readonly remedies: readonly CaseRemedyKind[];
  readonly templates: readonly AgreementTemplate[];
};

export type AffordanceTerms = {
  readonly version: 'affordance-menu-v1';
  /** Most handles one menu shows before folding the rest into "more". */
  readonly maxItems: number;
};

export type HabitTerms = {
  readonly version: 'habit-v2';
  /** Habits one resident may keep at once. */
  readonly maxHabits: number;
  /** The highest price rise a habit's tolerance may accept, in percent. */
  readonly maxPriceRisePercent: number;
  /** The farthest "or nearby of the same kind" may reach, in walking minutes. */
  readonly maxNearbyWalkMinutes: number;
};

/** The money name residents read is the definition's `currencyUnit`; this clause adds the port. */
export type HumanUnitsTerms = {
  readonly version: 'human-units-v1';
};

export type OverhearingTerms = {
  readonly version: 'overhearing-v1';
  /** Bystanders who hear one statement, in arrival order. */
  readonly maxOverhearers: number;
  /** Overheard statements one wake's context shows, newest first. */
  readonly maxShown: number;
};

export type StakesFeedTerms = {
  readonly version: 'stakes-feed-v1';
  /** Lines of the stakes ledger one context shows. */
  readonly maxLines: number;
  /** Feed items one context shows, newest first. */
  readonly maxItems: number;
};

export type Gen2Terms = {
  readonly version: typeof GEN2_TERMS_VERSION;
  readonly agreements?: AgreementTerms;
  readonly affordances?: AffordanceTerms;
  readonly habits?: HabitTerms;
  readonly units?: HumanUnitsTerms;
  readonly overhearing?: OverhearingTerms;
  readonly stakesFeed?: StakesFeedTerms;
  /** Track ① (wake-window-v1); typed and validated when it lands. */
  readonly scheduling?: Readonly<Record<string, unknown>>;
  /** Track ④ (opening circumstances, stakes-v1, resident-mood-v2); typed when each lands. */
  readonly circumstances?: Readonly<Record<string, unknown>>;
  readonly stakes?: Readonly<Record<string, unknown>>;
  readonly mood?: Readonly<Record<string, unknown>>;
};

export const GEN2_TERM_CLAUSES = [
  'version',
  'agreements',
  'affordances',
  'habits',
  'units',
  'overhearing',
  'stakesFeed',
  'scheduling',
  'circumstances',
  'stakes',
  'mood',
] as const satisfies readonly (keyof Gen2Terms)[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const positiveInteger = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const nonNegative = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const name = (value: unknown) =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;

function assertTemplate(template: AgreementTemplate): void {
  if (!isRecord(template) || !/^[a-z][a-z0-9-]{0,47}$/u.test(String(template.id)))
    throw new Error('template-id');
  const at = (detail: string) => new Error(`template:${template.id}:${detail}`);
  for (const key of ['label', 'description', 'example'] as const)
    if (!name(template[key])) throw at(key);
  const parameters = new Set<string>();
  for (const parameter of template.parameters) {
    if (!/^[a-z][a-zA-Z0-9]{0,31}$/u.test(parameter.name) || parameters.has(parameter.name))
      throw at(`parameter:${parameter.name}`);
    if (!['yuan', 'quantity', 'time', 'text', 'commodity'].includes(parameter.unit))
      throw at(`parameter-unit:${parameter.name}`);
    if (!name(parameter.label)) throw at(`parameter-label:${parameter.name}`);
    parameters.add(parameter.name);
  }
  const reference = (value: string | undefined, field: string) => {
    if (value === undefined) return;
    if (value.startsWith('$')) {
      if (!parameters.has(value.slice(1))) throw at(`unknown-parameter:${field}:${value}`);
    } else if (!name(value)) throw at(`literal:${field}`);
  };
  if (template.legs.length === 0) throw at('no-legs');
  for (const leg of template.legs) {
    if (leg.from !== 'proposer' && leg.from !== 'counterparty') throw at('leg-side');
    if (leg.kind === 'pay') {
      reference(leg.amount, 'amount');
      reference(leg.due, 'due');
    } else if (leg.kind === 'deliver') {
      reference(leg.commodity, 'commodity');
      reference(leg.quantity, 'quantity');
      reference(leg.due, 'due');
    } else if (leg.kind === 'deed') {
      reference(leg.text, 'text');
      reference(leg.due, 'due');
    } else throw at('leg-kind');
  }
}

/** Throws `<clause>:<detail>` (the definition adds `invalid-town-definition:gen2:`). */
export function assertGen2Terms(terms: Gen2Terms): void {
  if (!isRecord(terms)) throw new Error('shape');
  for (const key of Object.keys(terms))
    if (!(GEN2_TERM_CLAUSES as readonly string[]).includes(key))
      throw new Error(`unknown-clause:${key}`);
  if (terms.version !== GEN2_TERMS_VERSION) throw new Error('version');
  const a = terms.agreements;
  if (a !== undefined) {
    if (a.version !== 'agreements-v1') throw new Error('agreements:version');
    if (!positiveInteger(a.maxOpenProposals)) throw new Error('agreements:max-open-proposals');
    if (!positiveInteger(a.defaultProposalHours) || !positiveInteger(a.maxProposalHours))
      throw new Error('agreements:proposal-hours');
    if (a.defaultProposalHours > a.maxProposalHours)
      throw new Error('agreements:default-exceeds-max');
    if (!nonNegative(a.defaultGraceHours)) throw new Error('agreements:grace-hours');
    if (!nonNegative(a.filingFee)) throw new Error('agreements:filing-fee');
    if (
      a.remedies.length === 0 ||
      a.remedies.some((r) => !(CASE_REMEDY_KINDS as readonly string[]).includes(r)) ||
      new Set(a.remedies).size !== a.remedies.length
    )
      throw new Error('agreements:remedies');
    const ids = new Set<string>();
    for (const template of a.templates) {
      try {
        assertTemplate(template);
      } catch (error) {
        throw new Error(`agreements:${error instanceof Error ? error.message : String(error)}`);
      }
      if (ids.has(template.id)) throw new Error(`agreements:duplicate-template:${template.id}`);
      ids.add(template.id);
    }
  }
  const f = terms.affordances;
  if (f !== undefined) {
    if (f.version !== 'affordance-menu-v1') throw new Error('affordances:version');
    if (!positiveInteger(f.maxItems) || f.maxItems < 3 || f.maxItems > 12)
      throw new Error('affordances:max-items');
  }
  const h = terms.habits;
  if (h !== undefined) {
    if (h.version !== 'habit-v2') throw new Error('habits:version');
    if (!positiveInteger(h.maxHabits)) throw new Error('habits:max-habits');
    if (!nonNegative(h.maxPriceRisePercent) || h.maxPriceRisePercent > 100)
      throw new Error('habits:max-price-rise');
    if (!nonNegative(h.maxNearbyWalkMinutes)) throw new Error('habits:nearby-walk');
  }
  const u = terms.units;
  if (u !== undefined) {
    if (u.version !== 'human-units-v1') throw new Error('units:version');
  }
  const smallCount = (value: unknown) => positiveInteger(value) && (value as number) <= 100;
  const o = terms.overhearing;
  if (o !== undefined) {
    if (o.version !== 'overhearing-v1') throw new Error('overhearing:version');
    if (!smallCount(o.maxOverhearers) || !smallCount(o.maxShown))
      throw new Error('overhearing:counts');
  }
  const s = terms.stakesFeed;
  if (s !== undefined) {
    if (s.version !== 'stakes-feed-v1') throw new Error('stakes-feed:version');
    if (!smallCount(s.maxLines) || !smallCount(s.maxItems)) throw new Error('stakes-feed:counts');
  }
  for (const opaque of ['scheduling', 'circumstances', 'stakes', 'mood'] as const)
    if (terms[opaque] !== undefined && !isRecord(terms[opaque])) throw new Error(`${opaque}:shape`);
  if (terms.habits !== undefined && terms.units === undefined)
    throw new Error('habits:needs-units');
  if (terms.affordances !== undefined && terms.units === undefined)
    throw new Error('affordances:needs-units');
}
