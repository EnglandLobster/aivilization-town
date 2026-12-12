/**
 * `affordance-menu-v1` (gen2): `affordances.look` reads the menu here (or in one city app) and what
 * waits for the resident's answer; `affordances.do` carries out one handle. `do` is a facade: the
 * runtime rewrites it into the capability call the handle names before the request is fingerprinted
 * or journalled (as `city.act` was), so the call, its events and its state are exactly those of the
 * capability itself.
 */
import type { OpenToolDefinition, OpenToolRequest } from '@aivilization/agent-runtime';
import type { TownDefinition, WorldCommandPolicies } from '@aivilization/world';
import { ToolRefusal } from '../arguments';
import { choice, text, tool } from '../capabilitySchema';
import { pendingRequestsFor } from '../agreements/agreementViews';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { menuLines, menuOf, resolveHandle, type Menu } from './affordances';
import { GEN2_AFFORDANCE_PROVIDERS, GEN2_APPS } from './providers';

export const AFFORDANCE_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'affordances.look',
    'Look around: where you are, the actions on offer here with their prices and handles, and what waits for your answer. With app: one city app instead of this place (市集, 银行, 职场, 政务, 外地, 组织). more lists every action.',
    false,
    { app: choice([...GEN2_APPS]), more: { type: 'boolean' } },
    [],
  ),
  tool(
    'affordances.do',
    'Do one action from your menu by its handle (h…). quantity for goods or hours; amount in 元 where the line asks for one; maxPrice accepts a changed price up to it (otherwise a changed price is refused and the new line shown).',
    true,
    {
      handle: text('The handle, e.g. hk3x97q', 16),
      quantity: text('How many (default 1)', 20),
      amount: text('An amount in 元, where the line asks for one', 20),
      maxPrice: text('The most you accept per unit, in 元, if the price changed', 20),
      app: choice([...GEN2_APPS]),
    },
    ['handle'],
  ),
];
export const AFFORDANCE_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  AFFORDANCE_TOOLS.map((t) => [t.name, t]),
);

const maxItemsOf = (definition: Pick<TownDefinition, 'gen2'>) =>
  definition.gen2?.affordances?.maxItems ?? 7;

/** The brief's `placeMenu` block (`{lines, total}`), or undefined when the menu here is empty. */
export function placeMenuFor(
  state: OpenSocietyState,
  manifest: OpenSocietyManifest,
  definition: Pick<TownDefinition, 'gen2'>,
  policies: WorldCommandPolicies,
  actorId: string,
): Menu | undefined {
  const items = menuOf(GEN2_AFFORDANCE_PROVIDERS, { state, manifest, policies, actorId });
  return items.length === 0 ? undefined : menuLines(items, maxItemsOf(definition));
}

export function lookAround(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly definition: Pick<TownDefinition, 'gen2'>;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly args: Readonly<Record<string, unknown>>;
}) {
  const { state, manifest, definition, policies, actorId, args } = input;
  const app = typeof args.app === 'string' ? args.app : undefined;
  const items = menuOf(GEN2_AFFORDANCE_PROVIDERS, { state, manifest, policies, actorId }, app);
  const place = state.world.agents[actorId]?.locationId;
  const menu = menuLines(items, args.more === true ? items.length : maxItemsOf(definition));
  const pending = pendingRequestsFor(state, manifest, policies, actorId);
  return {
    ...(app === undefined
      ? {
          here:
            place === null || place === undefined
              ? null
              : (state.world.locations[place]?.name ?? place),
        }
      : { app }),
    menu: menu.lines,
    ...(menu.total > menu.lines.length ? { total: menu.total } : {}),
    ...(pending === undefined ? {} : { waitingForYou: pending.lines }),
    apps: [...GEN2_APPS],
    otherwise: '跟人商量用 propose，答复用 respond，说话用 say，给钱给物用 give，起诉用 appeal',
  };
}

/** `affordances.do` rewritten into the call its handle names, decided on the current state. */
export function routeAffordanceDo(input: {
  readonly state: OpenSocietyState;
  readonly manifest: OpenSocietyManifest;
  readonly policies: WorldCommandPolicies;
  readonly actorId: string;
  readonly request: OpenToolRequest;
}): { readonly request: OpenToolRequest; readonly label: string } {
  const args = input.request.arguments;
  if (typeof args.handle !== 'string') throw new ToolRefusal('handle-required');
  const app = typeof args.app === 'string' ? args.app : undefined;
  const items = menuOf(
    GEN2_AFFORDANCE_PROVIDERS,
    {
      state: input.state,
      manifest: input.manifest,
      policies: input.policies,
      actorId: input.actorId,
    },
    app,
  );
  const resolved = resolveHandle({
    items,
    handle: args.handle,
    quantity: args.quantity,
    amount: args.amount,
    maxPrice: args.maxPrice,
    requestId: input.request.requestId,
    actorId: input.actorId,
  });
  return {
    request: {
      requestId: input.request.requestId,
      name: resolved.call.name,
      arguments: resolved.call.arguments,
    },
    label: resolved.label,
  };
}
