/**
 * Activity spans read off replay keyframes.
 *
 * The body records when a stage started (`activity.since`); the keyframes sample it. A span is
 * therefore "what the keyframes show between two samples", not a log of every transition, and the
 * UI labels it as approximate. A resident who appears in no keyframe has no spans — the viewer does
 * not guess.
 */
import type { SocietyFrame } from '../model';
import { orderedFrames } from './timeline';

export type ActivitySpan = {
  readonly stage: string;
  readonly from: number;
  readonly to: number;
  readonly detail?: string;
  readonly locationId?: string;
  readonly approximate: true;
};

export function activitySpans(frames: readonly SocietyFrame[], residentId: string): ActivitySpan[] {
  const ordered = orderedFrames(frames);
  const spans: ActivitySpan[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const frame = ordered[index];
    if (!frame) continue;
    const person = frame.people.find((entry) => entry.residentId === residentId);
    if (!person) continue;
    const next = ordered[index + 1];
    const end = next ? next.at : frame.at;
    const since = Number.isFinite(person.activity.since) ? person.activity.since : frame.at;
    const previousEnd = spans.length > 0 ? spans[spans.length - 1]!.to : 0;
    const start = Math.max(previousEnd, Math.min(since, frame.at));
    if (end <= start) continue;
    const previous = spans[spans.length - 1];
    if (
      previous &&
      previous.stage === person.activity.stage &&
      previous.locationId === person.locationId &&
      previous.to === start
    ) {
      spans[spans.length - 1] = { ...previous, to: end };
      continue;
    }
    const span: ActivitySpan = {
      stage: person.activity.stage,
      from: start,
      to: end,
      approximate: true,
      ...(person.activity.detail === undefined ? {} : { detail: person.activity.detail }),
      locationId: person.locationId,
    };
    spans.push(span);
  }
  return spans;
}
