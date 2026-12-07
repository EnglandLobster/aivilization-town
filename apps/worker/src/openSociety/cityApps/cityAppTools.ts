import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import type { OpenToolRequest } from '@aivilization/agent-runtime';
import { CITY_APP_IDS } from './cityAppTypes';
import { CITY_APP_ACT_ALIASES } from './cityAppEntries';
import { choice, integer, text, tool } from '../capabilitySchema';

/**
 * Stage 2 city app tools (`city-apps-v2`). One tool per facade action, addressed by the app:
 *
 * - `city.query` reads one app's view (offers, orders, posts, account, decisions, ...);
 * - `city.act` routes to the exact existing capability named by the catalogue entry, so the same
 *   business operation keeps one implementation and one event sequence (RFC D4);
 * - `city.review` writes the unified review through `ReviewWritePort` (Track T3), never a copy.
 *
 * Wave 1 exports the complete `CITY_APP_CAPABILITY_TOOLS_V1` and keeps the shared
 * `CITY_APP_CAPABILITY_TOOLS` empty; Wave 2 merges it into catalogue v91.
 *
 * Evidence level: `脚本`.
 */
export const CITY_APP_TOOLS_V1: readonly OpenToolDefinition[] = [
  tool(
    'city.query',
    'Read one city app by name (market, reviews, work, life, bank, government) and one view it lists. Lists are newest first by time, ties by record ID, with total, start, end and revision. Facts are shown by their §4.4 visibility; nothing is scored, averaged, ranked or recommended.',
    false,
    {
      app: choice(CITY_APP_IDS),
      operation: text(
        'View to read, as listed by the app catalogue (for example offers, orders, posts, account, decisions)',
        64,
      ),
      args: {
        type: 'object',
        description:
          'View filters: residentId, sellerId, commodity, subjectId, factKind, factSourceId, query, offset, limit',
      },
      offset: integer('Pagination offset'),
      limit: { ...integer('Page size', 30), minimum: 1 },
    },
    ['app'],
  ),
  tool(
    'city.act',
    'Do one business operation through a city app. The operation names a catalogue entry; it runs the exact existing capability (same checks, same events) and returns that capability result. No new money, title or permission is created by the facade.',
    true,
    {
      app: choice(CITY_APP_IDS),
      operation: text(
        'Act entry, as listed by the app catalogue (for example publish-offer, create-order, apply-job, deposit, propose)',
        64,
      ),
      args: {
        type: 'object',
        description: 'The exact arguments of the underlying capability',
      },
    },
    ['app', 'operation'],
  ),
  tool(
    'city.review',
    'Attach one review to an existing fact, or reply once as the reviewed party, through the one shared review record. The text is your own words; stars are optional and yours. A duplicate (fact, you) is refused and only per-band counts are shown.',
    true,
    {
      app: choice(CITY_APP_IDS),
      operation: text('Review entry: attach or reply', 64),
      args: {
        type: 'object',
        description: 'attach: {factKind, sourceId, text, stars?}; reply: {reviewId, text}',
      },
    },
    ['app', 'operation'],
  ),
];

/** Wave 1 keeps the shared catalogue slot empty; Wave 2 sets it to `CITY_APP_TOOLS_V1` at v91. */
export const CITY_APP_TOOLS: readonly OpenToolDefinition[] = [];

export const CITY_APP_CAPABILITY_TOOLS_V1 = CITY_APP_TOOLS_V1;

/** Every city facade tool by name; used only for explicit dispatch, never merged into v90. */
export const CITY_APP_TOOLS_BY_NAME_V1: ReadonlyMap<string, OpenToolDefinition> = new Map(
  CITY_APP_TOOLS_V1.map((definition) => [definition.name, definition]),
);

export type CityAppActRoute = { readonly request: OpenToolRequest } | { readonly error: string };

/**
 * Rewrite a `city.act` request to the exact existing capability before dispatch. The request ID and
 * arguments are kept, so the journal entry, world events and resulting state are byte-identical to
 * the old direct path; only a call that names no catalogued entry is refused.
 */
export function routeCityAppAct(request: OpenToolRequest): CityAppActRoute | undefined {
  if (request.name !== 'city.act') return undefined;
  const app = request.arguments.app;
  const operation = request.arguments.operation;
  const args = request.arguments.args;
  if (typeof app !== 'string' || !(CITY_APP_IDS as readonly string[]).includes(app))
    return { error: 'unknown-city-app' };
  if (typeof operation !== 'string' || operation.length === 0)
    return { error: 'unknown-city-app-operation' };
  const alias = CITY_APP_ACT_ALIASES.get(`${app}/${operation}`);
  if (alias === undefined) return { error: 'unknown-city-app-operation' };
  if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args)))
    return { error: 'invalid-city-app-arguments' };
  return {
    request: {
      ...request,
      name: alias,
      arguments: (args ?? {}) as Readonly<Record<string, unknown>>,
    },
  };
}
