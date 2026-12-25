import { X } from 'lucide-react';
import type { AtlasSaying } from '@aivilization/observability';
import { simClock } from '../logic/format';

/** Everything somebody said, beside the bubble that had room for its beginning only. */
export function Heard({
  said,
  x,
  y,
  name,
  close,
  visit,
}: {
  said: AtlasSaying;
  x: number;
  y: number;
  name: (id: string) => string;
  close: () => void;
  visit: (id: string) => void;
}) {
  const left = Math.max(190, Math.min(x, window.innerWidth - 190));
  return (
    <aside
      className="at-heard"
      aria-label="说的话"
      style={{ left, ...(y > 380 ? { bottom: window.innerHeight - y + 12 } : { top: y + 12 }) }}
    >
      <header>
        <button onClick={() => visit(said.resident)}>{name(said.resident)}</button>
        <small>
          {said.to.length ? '当面对' + said.to.map(name).join('、') + '说' : '公开发布'} ·{' '}
          {simClock(said.at).label}
        </small>
        <button aria-label="关闭" onClick={close}>
          <X />
        </button>
      </header>
      {said.title && <b>{said.title}</b>}
      <p>{said.text}</p>
      <small>记录原文 · #{said.commit}</small>
    </aside>
  );
}
