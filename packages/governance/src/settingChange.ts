/**
 * What a decision about a standing setting changes: one thing in its terms, named by its path. The
 * rest of the terms is what stood when it was written, for whoever reads it; by the time it takes
 * effect others may have changed that, and it stays as they left it.
 */
import type { PublicAction } from './model';
import { publicEqual } from './validation';

export type SettingPath = readonly (string | number)[];
/** A setting as it stands; `action`: what would set it to that, where the town can say it. */
export type StandingTerms = { readonly revision: number; readonly action?: PublicAction };

const pathOf = (action: PublicAction): SettingPath | undefined =>
  'change' in action ? action.change : undefined;

/** The value a path names, undefined where it leads nowhere. */
export function valueAt(terms: unknown, path: SettingPath): unknown {
  let at = terms;
  for (const step of path) {
    if (at === null || typeof at !== 'object' || !Object.hasOwn(at, step)) return undefined;
    at = (at as Readonly<Record<string | number, unknown>>)[step];
  }
  return at;
}
function withValueAt(terms: unknown, [step, ...rest]: SettingPath, value: unknown): unknown {
  if (step === undefined) return value;
  const next = withValueAt((terms as Record<string | number, unknown>)[step], rest, value);
  return Array.isArray(terms)
    ? terms.map((one: unknown, index) => (index === step ? next : one))
    : { ...(terms as object), [step]: next };
}

/** Whether two decisions are about the same thing, so that one would undo the other. */
export function sameSetting(a: PublicAction, b: PublicAction): boolean {
  // A payment is made and over: another is another.
  if (a.kind !== b.kind || a.kind === 'pay') return false;
  const [one, other] = [pathOf(a), pathOf(b)];
  return one === undefined || other === undefined || publicEqual(one, other);
}

/** Whether a decision still stands as it was made. */
export function stillStands(action: PublicAction, standing: PublicAction): boolean {
  if (!('terms' in action) || !('terms' in standing)) return false;
  const path = pathOf(action) ?? [];
  return publicEqual(valueAt(action.terms, path), valueAt(standing.terms, path));
}

/** The whole decision, on the setting as it stands when it takes effect. */
export function onStandingTerms(action: PublicAction, standing: StandingTerms): PublicAction {
  const path = pathOf(action);
  if (path === undefined || !('terms' in action)) return action;
  const { change: _said, ...whole } = action as typeof action & { readonly change?: SettingPath };
  void _said;
  const from = standing.action;
  return {
    ...whole,
    expectedRevision: standing.revision,
    terms:
      from !== undefined && 'terms' in from
        ? withValueAt(from.terms, path, valueAt(action.terms, path))
        : action.terms,
  } as PublicAction;
}
