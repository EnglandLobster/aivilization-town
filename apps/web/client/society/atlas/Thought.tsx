import { useEffect, useState } from 'react';
import { MessageCircleHeart } from 'lucide-react';
import type { ResidentLens } from '@aivilization/observability';
import { simClock } from '../logic/format';
import { readPerspectives } from './source';

/** What somebody last told themselves before this moment, in their own words, and what weighs on them. */
export function thoughtOf(person: ResidentLens) {
  const own = (wake: ResidentLens['wakes'][number], source: string) =>
    wake.lines.filter((l) => l.label === '居民自述' && l.source === source).at(-1);
  const line = person.wakes
    .map((wake) => own(wake, '原话') ?? own(wake, '交接'))
    .find((found) => found !== undefined);
  // The marks point into their own notebook and say nothing here.
  const worry = person.worries[0]?.replace(/\s*\[E\d+\]/gu, '');
  return line && { text: line.text, at: line.at, worry };
}
export function Thought({
  id,
  commit,
  token,
  town,
  open,
}: {
  id: string;
  commit: number;
  token: string;
  town: string;
  open: () => void;
}) {
  const [found, find] = useState<{ id: string; thought: ReturnType<typeof thoughtOf> }>();
  useEffect(() => {
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void readPerspectives(token, commit, [id], abort.signal, town)
        .then((v) => find({ id, thought: thoughtOf(v.residents[0]!) }))
        .catch(() => {
          if (!abort.signal.aborted) find(undefined);
        });
    }, 120);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [id, commit, token, town]);
  const thought = found?.id === id ? found.thought : undefined;
  if (!thought) return null;
  return (
    <button className="ad-thought" onClick={open} title="看完整的内心世界">
      <MessageCircleHeart />
      <span>
        <small>心里话 · {simClock(thought.at).label}</small>
        <q>{thought.text}</q>
        {thought.worry && <em>惦记着：{thought.worry}</em>}
      </span>
    </button>
  );
}
