/**
 * `resident-temperament-v1`: the resident's slow revision of their founding tendencies. The
 * founding words come from the town seed through the context; each `temperament` event in the
 * resident's own memory log names one dimension and the resident's replacement sentence. This
 * module only overlays those words for display. It never scores, ranks or decides anything.
 */
import type { TemperamentChange } from './workingMemory';

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function applyTemperamentChanges(
  context: Readonly<Record<string, unknown>>,
  changes: readonly TemperamentChange[] | undefined,
): Readonly<Record<string, unknown>> {
  if (changes === undefined || changes.length === 0) return context;
  const temperament = context.temperament;
  if (
    !isObject(temperament) ||
    temperament.version !== 'resident-temperament-v1' ||
    typeof temperament.risk !== 'string' ||
    typeof temperament.curiosity !== 'string' ||
    typeof temperament.material !== 'string' ||
    typeof temperament.competition !== 'string'
  )
    return context;
  const next = { ...temperament };
  for (const change of changes) next[change.dimension] = change.wording;
  return { ...context, temperament: next };
}
