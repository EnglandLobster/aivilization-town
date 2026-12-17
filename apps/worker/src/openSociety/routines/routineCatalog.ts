import type { OpenToolDefinition, OpenToolProperty } from '@aivilization/agent-runtime';
import { choice, integer, number, strings, text, tool } from '../capabilitySchema';

/**
 * Stage 1 routine capabilities (`routines.set`, `routines.confirm`, `routines.pause`,
 * `routines.resume`, `routines.cancel`, `routines.list`, `routines.reflection`).
 *
 * Wave 1 keeps the live catalog at `open-capabilities-v89` and `ROUTINE_TOOLS` empty: the residents
 * CLI and command tree pin their exact size and route every catalogued capability, and both are
 * Wave 2's files. `ROUTINE_TOOLS_V1` is complete and tested through `executeRoutineTool`; Wave 2
 * spreads it into `ROUTINE_TOOLS` together with catalog v90 and the routine capability boundaries.
 *
 * Arguments are flat so the same call reads naturally as a typed tool call or a command line.
 * Kind-specific completeness is enforced by `routineSpec.ts` (all missing fields are listed), not
 * by the schema, because one routine kind and another require different terms.
 */
const flag = (description: string): OpenToolProperty => ({ type: 'boolean', description });

const routineId = text('Exact routine ID; leave it out to create a new one', 96);
const expectedRevision = integer('Exact revision you read and are changing');

const terms: Record<string, OpenToolProperty> = {
  kind: choice(['eat', 'sleep', 'commute-work', 'watch', 'open-shop']),
  whenSatietyBelow: number('Eat when satiety is below this value', 0),
  foods: strings,
  quantityPerMeal: number('Units eaten per meal', 0),
  triggerEnergyBelow: number('Sleep when energy is below this value', 0),
  triggerAt: text('Sleep at this day-clock time, HH:MM', 5),
  until: text('Wake or stop at this day-clock time, HH:MM', 5),
  travelMode: choice(['walk', 'transit', 'auto']),
  maxFare: number('Most money one ride may cost', 0),
  ifUnavailable: choice(['stop', 'walk']),
  walkUpToMinutes: number('Under auto, walk when the walk is at most this many minutes', 0),
  leaveAt: text('Leave for work at this day-clock time, HH:MM', 5),
  workUntil: text('Stop work at this day-clock time, HH:MM', 5),
  occupationName: text('Occupation the work command names', 120),
  enterpriseId: text('Enterprise ID when the work is for a specific enterprise', 96),
  placeId: text('Place to travel to before working', 96),
  returnHome: flag('Travel back to your residence after work'),
  commodity: text('Good whose price is watched', 120),
  side: choice(['buy', 'sell']),
  crosses: choice(['above', 'below']),
  value: number('Price line that produces the signal', 0),
  offerId: text('Offer the reserved open-shop extension would restock', 96),
  restockFromStockId: text('Own stock the reserved open-shop extension would draw from', 96),
  quantity: number('Units for the reserved open-shop extension', 0),
  at: text('Daily minute for reflection or the reserved open-shop extension, HH:MM', 5),
};

export const ROUTINE_TOOLS_V1: readonly OpenToolDefinition[] = [
  tool(
    'routines.set',
    'Write or change one of your own standing routines. A new one is active at once; changing terms needs the exact revision you read. Nothing runs until an occurrence is due, and it only uses the terms you wrote here.',
    true,
    { id: routineId, expectedRevision, ...terms },
    [],
  ),
  tool(
    'routines.confirm',
    'Turn one of your own founding drafts into an active routine, optionally replacing its terms in the same call. Other statuses are refused.',
    true,
    { id: routineId, expectedRevision, ...terms },
    ['id', 'expectedRevision'],
  ),
  tool(
    'routines.pause',
    'Stop future occurrences of one of your own routines. The intent and activity already running are untouched.',
    true,
    { id: routineId, expectedRevision },
    ['id'],
  ),
  tool(
    'routines.resume',
    'Let a paused routine of yours produce occurrences again. Nothing runs until its next due window.',
    true,
    { id: routineId, expectedRevision },
    ['id'],
  ),
  tool(
    'routines.cancel',
    'Cancel one of your own routines for good. The intent and activity already running are untouched.',
    true,
    { id: routineId, expectedRevision },
    ['id'],
  ),
  tool(
    'routines.list',
    'Read your own routines: terms, status, revision and the last occurrence outcome. Nobody else can read them here.',
    false,
    {},
    [],
  ),
  tool(
    'routines.reflection',
    'Set the day-clock minute of your own daily reflection. The interrupt hook delivers it; setting it starts no activity.',
    true,
    { at: text('Daily reflection time, HH:MM', 5) },
    ['at'],
  ),
];

/**
 * Wave 2 (catalog v90): the routine commands are part of the shared capability catalog.
 */
export const ROUTINE_TOOLS: readonly OpenToolDefinition[] = ROUTINE_TOOLS_V1;

/**
 * habit-v2 (gen2): `habits.set` writes a routine like `routines.set`, with the habit kinds and
 * tolerance a generation-2 town allows (`buy`: keep a good in stock within a written unit price,
 * optionally from another counter of it at the same place). Outside the base catalogue, so a
 * generation-1 town's tools are byte for byte as before; list, pause, resume and cancel are the
 * routines' own.
 */
export const HABIT_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'habits.set',
    'Write or change one of your own habits: a routine (eat, sleep, commute-work, watch) or buy: keep a good in stock, buying up to upTo when you hold less than whenBelow, at no more than maxUnitPrice a unit, from the counter offerId names or (orSamePlace) another counter of the same good at that place. Your body runs it until you change it; beyond what you wrote it stops and hands back.',
    true,
    {
      id: routineId,
      expectedRevision,
      ...terms,
      kind: choice(['eat', 'sleep', 'commute-work', 'watch', 'buy']),
      whenBelow: number('buy: when you hold less than this many', 0),
      upTo: number('buy: buy up to this many', 0),
      maxUnitPrice: number('buy: the most you pay for one unit, in yuan', 0),
      orSamePlace: flag('buy: or another counter of the same good at the same place'),
    },
    [],
  ),
];
export const HABIT_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  HABIT_TOOLS.map((t) => [t.name, t]),
);

/**
 * habit-v3 (gen2): the same habit tool, with an optional supplier for buy habits. A buy habit that
 * names a supplier may only buy from that supplier's counter; a missing counter, sold-out shelf,
 * price above the written limit or too little money stops the body and hands the decision back.
 */
export const HABIT_TOOLS_V3: readonly OpenToolDefinition[] = [
  tool(
    'habits.set',
    'Write or change one of your own habits: a routine (eat, sleep, commute-work, watch) or buy: keep a good in stock, buying up to upTo when you hold less than whenBelow, at no more than maxUnitPrice a unit, from the counter offerId names or (orSamePlace) another counter of the same good at that place; name a supplier (resident ID or name) to buy only from that supplier. Your body runs it until you change it; if the supplier is sold out, raises the price above your limit or you lack the money, it stops at once and wakes you to decide.',
    true,
    {
      id: routineId,
      expectedRevision,
      ...terms,
      kind: choice(['eat', 'sleep', 'commute-work', 'watch', 'buy']),
      whenBelow: number('buy: when you hold less than this many', 0),
      upTo: number('buy: buy up to this many', 0),
      maxUnitPrice: number('buy: the most you pay for one unit, in yuan', 0),
      orSamePlace: flag('buy: or another counter of the same good at the same place'),
      supplierId: text('buy: buy only from this supplier (resident ID or name)', 120),
    },
    [],
  ),
];
export const HABIT_TOOLS_V3_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  HABIT_TOOLS_V3.map((t) => [t.name, t]),
);
