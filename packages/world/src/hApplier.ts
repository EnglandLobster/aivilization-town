/**
 * The Track H world-event appliers (the enterprise `remind-only` lifecycle mode).
 *
 * Three optional slices are created only by their own facts, so a town with the features off — and
 * every v0/county-v1 journal — serializes byte-for-byte as before. The applier validates what it
 * records and folds it; it never decides who earns a tier, who may act for a firm or whether a firm
 * should close (AGENTS.md §1, §2).
 *
 * `projection.ts` is not edited: this family registers itself in the central registry through
 * `worldAppliers.ts` (RFC §8).
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { cowSet } from './projectionDraft';

const EPSILON = 1e-9;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Private low-cash reminders and the last instant each firm was reminded. */
export type LowCashReminderProjectionState = {
  readonly reminders: Readonly<
    Record<
      string,
      {
        readonly enterpriseId: string;
        readonly ownerAgentId: string;
        readonly at: number;
        readonly balance: number;
        readonly threshold: number;
      }
    >
  >;
  readonly lastRemindedAt: Readonly<Record<string, number>>;
};

/** The optional Track H slices; absence is the feature-off state. */
export type HProjectionSlice = {
  readonly w2aLowCashReminders?: LowCashReminderProjectionState;
};

export type HProjection = WorldProjection & HProjectionSlice;

const asH = (projection: WorldProjection): HProjection => projection;

const emptyReminders = (): LowCashReminderProjectionState => ({
  reminders: {},
  lastRemindedAt: {},
});

/** The committed reminder slice, or `undefined` while the feature has produced no fact. */
export function lowCashReminderProjectionOf(
  projection: WorldProjection,
): LowCashReminderProjectionState | undefined {
  return asH(projection).w2aLowCashReminders;
}

function applyLowCashReminder(
  projection: WorldProjection,
  event: Extract<WorldEvent, { type: 'LowCashReminded' }>,
): WorldProjection {
  const payload = event.payload;
  if (!isName(payload.enterpriseId)) throw new Error('h-reminder:enterprise');
  if (!isTime(payload.at)) throw new Error('h-reminder:at');
  if (!isFinite(payload.balance) || !isFinite(payload.threshold))
    throw new Error('h-reminder:amounts');
  const enterprise = projection.enterprises[payload.enterpriseId];
  if (enterprise === undefined)
    throw new Error(`h-reminder:unknown-enterprise:${payload.enterpriseId}`);
  const state = lowCashReminderProjectionOf(projection) ?? emptyReminders();
  const next: HProjection = {
    ...projection,
    w2aLowCashReminders: {
      reminders: {
        ...state.reminders,
        [payload.enterpriseId]: {
          enterpriseId: payload.enterpriseId,
          ownerAgentId: enterprise.ownerAgentId,
          at: payload.at,
          balance: payload.balance,
          threshold: payload.threshold,
        },
      },
      lastRemindedAt: {
        ...state.lastRemindedAt,
        [payload.enterpriseId]: payload.at,
      },
    },
  };
  return next;
}

function applyLowCashEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  if (event.type === 'LowCashReminded') return applyLowCashReminder(projection, event);
  return undefined;
}

/** The one Track H applier: returns `undefined` for every event another family owns. */
export function applyHProjectionEvent(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection | undefined {
  return applyLowCashEvent(projection, event);
}
