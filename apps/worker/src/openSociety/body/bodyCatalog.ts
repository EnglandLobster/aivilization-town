import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { tool, text } from '../capabilitySchema';

/**
 * Stage 1 body capabilities (`resident-body-v1`). Wave 1 ships these as `BODY_TOOLS_V1` and
 * `BODY_TOOLS` stays empty on purpose: the capability catalog, the generated command tree and the
 * skill pages are Wave 2 work, and adding tools to the shared catalog here would change the
 * `open-capabilities-v89` snapshot of every running town. `OpenSocietyRuntime.invoke` resolves
 * these definitions when the body policy is on, so a body town can use them already.
 */
const legs: OpenToolDefinition['inputSchema']['properties'][string] = {
  type: 'array',
  items: { type: 'object' },
  minItems: 1,
  maxItems: 100,
  description:
    'Ordered legs: go {to, travel}, fetch/stash {commodity, quantity, stockId?}, sell-outside {commodity, quantity, minCurrencyOut}, buy-outside {commodity, quantity, maxCurrencyIn}, buy-counter {offerId, offerRevision, quantity, maxTotal}, deliver {orderId, orderRevision}, give {to, commodity, quantity}, eat {commodity, quantity}, sleep {until}, work {occupationName, until, enterpriseId?}, study {until}, gather {sourceId, forSeconds, stockId?}, produce {productionId}',
};
const bodyPlanProperties = {
  id: text('Intent ID; left out: one is made', 96),
  note: text('Why you do this, in your own words', 2000),
  validUntil: {
    ...text(
      'When this intent expires: future simulated milliseconds (a number or a quoted string like "3600000"), or a town clock time ("Day N · HH:MM" or "HH:MM") in a readable-time town',
      120,
    ),
    acceptsNumber: true as const,
  },
  legs,
  replace: {
    type: 'boolean' as const,
    description: 'Replace your own active intent instead of being refused while one exists',
  },
};
export const BODY_TOOLS_V1: readonly OpenToolDefinition[] = [
  tool(
    'body.plan',
    'Write one body intent and let your body carry it out as ordinary commands under your own identity. Each leg commits only while its material terms still match what you bound here (counterparty, good, quantity, unit price, place, order state, stop pair) and while your bounds still hold (maxFare, minCurrencyOut, maxCurrencyIn, maxTotal); a change stops the chain before the step and hands the facts back to you. Missing required leg fields are all listed together.',
    true,
    bodyPlanProperties,
    ['note', 'validUntil', 'legs'],
  ),
  tool(
    'body.preview',
    'Compile an intent without submitting it: the route and stops, the bound terms, estimated fare and arrival, and any reason it would be refused. Nothing is committed.',
    false,
    bodyPlanProperties,
    ['note', 'validUntil', 'legs'],
  ),
  tool(
    'body.status',
    'Your current body intent, the pure activity stage and its start, the last stop reason with the facts on the ground, and the next time the chain can act.',
    false,
    {},
    [],
  ),
  tool(
    'body.cancel',
    'Give up the remaining legs. You finish whatever you are already doing (a ride or walk ends at its stop); nothing else is stopped and your routines are untouched.',
    true,
    {},
    [],
  ),
  tool(
    'body.stop',
    'Stop the thing you are doing now through its own existing command (stop rest, work or study; leave a production; cancel a waiting ride). A ride or walk in progress cannot stop between stops: you get off on arrival. Escrow already owed to a counterparty (a paid order) is never withdrawn. Routines stay untouched.',
    true,
    {},
    [],
  ),
];
export const BODY_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  BODY_TOOLS_V1.map((definition) => [definition.name, definition]),
);
/** Wave 2 (catalog v90): the body commands are part of the shared capability catalog. */
export const BODY_TOOLS: readonly OpenToolDefinition[] = BODY_TOOLS_V1;
