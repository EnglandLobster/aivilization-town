/**
 * `affordance-menu-v1` (gen2): places, a resident's own situation and the city apps announce a few
 * action handles, each with its current price in 元; `do(handle)` carries one out.
 *
 * A handle is a content-addressed snapshot: four characters for what the action is (the seller's
 * counter for this good, eating this food here) and two for its terms now (price, revision). The
 * engine recomputes the menu when the handle is used: the same snapshot runs; changed terms run only
 * within the tolerance the resident gave (`maxPrice`), otherwise the call is refused with the new
 * line. Mechanical revisions never reach the model. Menus are read models: they write no fact, are
 * listed in physical order (newest counter first, the same rule as what is seen nearby) and never
 * ranked or recommended. Providers are one per domain; a new kind of place or app adds a provider,
 * not a tool.
 */
import { createHash } from 'node:crypto';
import { isAgentOnOutwork, type WorldCommandPolicies } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { digest } from '../jsonCommitments';
import { OPEN_SOCIETY_TOOLS_BY_NAME } from '../catalog';
import { capacityRefusal, legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { residentIdentity } from '../residentIdentity';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { readCents, readQuantity } from '../units/humanUnits';

export type Affordance = {
  /** What the action is, stable across price changes. */
  readonly identity: unknown;
  /** The terms now; a change of these is a change of handle. */
  readonly snapshot: unknown;
  readonly label: string;
  /** The unit price now, cents, for a priced action (the tolerance compares it). */
  readonly unitPriceCents?: number;
  /** What `do` also needs: a quantity (default 1) or an amount in 元. */
  readonly needs?: 'quantity' | 'amount';
  /**
   * What else the line asks for: `to`, the other person of an agreement it starts; `when`, a time
   * or hours ("第 3 天 18:00", "08:00-16:00"). Missing, `do` is refused with the line.
   */
  readonly asks?: readonly ('to' | 'when' | 'text')[];
  /** The capability call it makes, given `do`'s quantity or amount and a fresh record id. */
  readonly call: (input: {
    readonly quantity: number;
    readonly amountCents: number;
    readonly newId: string;
    readonly to?: string;
    readonly when?: string;
    /** The words the line asks for (a notice's text). */
    readonly text?: string;
  }) => { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> };
};

export type AffordanceContext = {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
};

/** One domain's offer of actions to a resident where they are, or in one app. */
export type AffordanceProvider = {
  readonly id: string;
  /** The place menu: what this domain lets the resident do here and now. */
  readonly here?: (context: AffordanceContext) => readonly Affordance[];
  /** The apps this provider serves, and their menus (remote actions only). */
  readonly apps?: Readonly<Record<string, (context: AffordanceContext) => readonly Affordance[]>>;
};

const short = (value: unknown, length: number) =>
  BigInt(`0x${createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12)}`)
    .toString(36)
    .padStart(length, '0')
    .slice(-length);

/** `h` + 4 characters of identity + 2 of terms, e.g. `hk3x97q`. */
export function handleOf(affordance: Pick<Affordance, 'identity' | 'snapshot'>): string {
  return `h${short(affordance.identity, 4)}${short(affordance.snapshot, 2)}`;
}
const identityPart = (handle: string) => handle.slice(1, 5);

export const nameOf = (context: AffordanceContext, id: string) =>
  residentIdentity(context.state, context.manifest, id)?.displayName ?? id;

export type Menu = {
  readonly lines: readonly string[];
  readonly total: number;
};

/** The resident's menu here (or one app's), capped at `maxItems`, with the handles. */
export function menuOf(
  providers: readonly AffordanceProvider[],
  context: AffordanceContext,
  app?: string,
): readonly (Affordance & { readonly handle: string })[] {
  // outwork-v1: while away from town on migrant work, no in-town place or town-app actions are
  // offered; only outwork actions (remit home, early return) appear in 外地.
  const activeProviders = isAgentOnOutwork(context.state.world, context.actorId)
    ? app === '外地'
      ? providers.filter((provider) => provider.id === 'outwork')
      : []
    : providers;
  const all = activeProviders.flatMap((provider) =>
    app === undefined ? (provider.here?.(context) ?? []) : (provider.apps?.[app]?.(context) ?? []),
  );
  // A line the world would refuse this resident for want of capacity (a minor's contracts, posts,
  // counters) is not offered: a menu lists what one can do (round 2: listed posts that were full
  // were asked after again and again).
  const appointed = context.manifest.townDefinition?.gen2?.governance !== undefined;
  return all
    .filter((affordance) => !(appointed && isBallotAffordance(context, affordance)))
    .filter((affordance) => offeredTo(context, affordance))
    .map((affordance) => ({ ...affordance, handle: handleOf(affordance) }));
}

/**
 * town-voice-v1: the town has one voice (an election each term, and a petition of households to
 * remove an official or take back a decision). Other ballot lines (a proposal to pay, an objection,
 * counting or carrying out by hand) are not offered: the lines that belong to the voice are
 * identified by their own identity, and counting and carrying out are done by the town itself.
 */
const BALLOT_CAPABILITIES: ReadonlySet<string> = new Set([
  'governance.propose',
  'governance.close',
  'governance.execute',
  'governance.object',
  'governance.withdraw',
]);
const VOICE_LINES: ReadonlySet<string> = new Set(['propose-remove', 'propose-overturn']);
function isBallotAffordance(context: AffordanceContext, affordance: Affordance): boolean {
  const kind: unknown = Array.isArray(affordance.identity) ? affordance.identity[0] : undefined;
  if (typeof kind === 'string' && VOICE_LINES.has(kind)) return false;
  try {
    return BALLOT_CAPABILITIES.has(
      affordance.call({
        quantity: 1,
        amountCents: 100,
        newId: 'ballot-probe',
        to: context.actorId,
        when: '第 2 天 12:00',
        text: 'probe',
      }).name,
    );
  } catch {
    return false;
  }
}

function offeredTo(context: AffordanceContext, affordance: Affordance): boolean {
  if (legalCapacityOf(context.state, context.actorId) === 'full') return true;
  let name: string;
  try {
    name = affordance.call({
      quantity: 1,
      amountCents: 100,
      newId: 'capacity-probe',
      to: context.actorId,
      when: '第 2 天 12:00',
      text: 'probe',
    }).name;
  } catch {
    return false;
  }
  const definition = OPEN_SOCIETY_TOOLS_BY_NAME.get(name);
  return (
    capacityRefusal(context.state, context.actorId, name, definition?.mutates ?? true) === undefined
  );
}

export function menuLines(
  items: readonly (Affordance & { readonly handle: string })[],
  maxItems: number,
): Menu {
  const shown = items.slice(0, maxItems);
  const lines = shown.map((item) => `[${item.handle}] ${item.label}`);
  if (items.length > maxItems)
    lines.push(`另有 ${items.length - maxItems} 项：look 并带 more=true 查看`);
  return { lines, total: items.length };
}

/**
 * The call `do(handle)` makes, decided on the current state: the same snapshot, or the same action
 * at a changed price within `maxPrice`. Otherwise a refusal naming what changed, with the new line.
 */
export function resolveHandle(input: {
  readonly items: readonly (Affordance & { readonly handle: string })[];
  readonly handle: string;
  readonly quantity?: unknown;
  readonly amount?: unknown;
  readonly maxPrice?: unknown;
  readonly to?: unknown;
  readonly when?: unknown;
  readonly text?: unknown;
  readonly requestId: string;
  readonly actorId: string;
}): {
  readonly call: { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> };
  readonly label: string;
  readonly priceChanged?: { readonly fromCents?: number; readonly toCents: number };
} {
  const handle = input.handle.trim().replace(/^\[|\]$/gu, '');
  let item = input.items.find((candidate) => candidate.handle === handle);
  let priceChanged: { fromCents?: number; toCents: number } | undefined;
  if (item === undefined) {
    const same = input.items.find(
      (candidate) => identityPart(candidate.handle) === identityPart(handle),
    );
    if (same === undefined)
      throw new ToolRefusal('handle-not-here', {
        note: 'That action is on none of your menus now (here or in an app): it sold out, closed, was done already, or you moved away. look shows what you can do now.',
      });
    const maxCents = input.maxPrice === undefined ? undefined : readCents(input.maxPrice);
    if (input.maxPrice !== undefined && maxCents === undefined)
      throw new ToolRefusal('max-price-in-yuan', { example: '15 元' });
    // An action without a price (eating, working, applying for a post) is the same action when
    // only its bookkeeping changed: it runs. A priced one runs only within the given tolerance.
    if (
      same.unitPriceCents !== undefined &&
      (maxCents === undefined || same.unitPriceCents > maxCents)
    )
      throw new ToolRefusal('terms-changed', {
        now: `[${same.handle}] ${same.label}`,
        note: 'The terms changed since you looked. Use the new handle, or give maxPrice to accept a price up to it.',
      });
    item = same;
    if (same.unitPriceCents !== undefined) priceChanged = { toCents: same.unitPriceCents };
  } else if (input.maxPrice !== undefined) {
    const maxCents = readCents(input.maxPrice);
    if (maxCents === undefined) throw new ToolRefusal('max-price-in-yuan', { example: '15 元' });
    if (item.unitPriceCents !== undefined && item.unitPriceCents > maxCents)
      throw new ToolRefusal('price-above-your-limit', { now: `[${item.handle}] ${item.label}` });
  }
  const quantity = input.quantity === undefined ? 1 : readQuantity(input.quantity);
  if (quantity === undefined) throw new ToolRefusal('quantity-unreadable');
  const amountCents = item.needs === 'amount' ? readCents(input.amount) : 0;
  if (amountCents === undefined)
    throw new ToolRefusal('amount-in-yuan-required', {
      example: '500 元',
      line: `[${item.handle}] ${item.label}`,
    });
  const to = typeof input.to === 'string' && input.to.trim() !== '' ? input.to.trim() : undefined;
  const when =
    typeof input.when === 'string' && input.when.trim() !== '' ? input.when.trim() : undefined;
  const text =
    typeof input.text === 'string' && input.text.trim() !== '' ? input.text.trim() : undefined;
  for (const [field, value] of [
    ['to', to],
    ['when', when],
    ['text', text],
  ] as const)
    if (item.asks?.includes(field) && value === undefined)
      throw new ToolRefusal(`${field}-required`, { line: `[${item.handle}] ${item.label}` });
  return {
    call: item.call({
      quantity,
      amountCents,
      ...(to === undefined ? {} : { to }),
      ...(when === undefined ? {} : { when }),
      ...(text === undefined ? {} : { text }),
      // A record the call creates gets a mechanical id derived from this request.
      newId: `do-${digest([input.actorId, input.requestId]).slice(0, 16)}`,
    }),
    label: item.label,
    ...(priceChanged === undefined ? {} : { priceChanged }),
  };
}
