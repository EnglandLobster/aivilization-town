import { useEffect, useRef, useState } from 'react';
import { Package, Footprints, ChevronRight, HousePlus } from 'lucide-react';
import type { CountyAtlas } from '@aivilization/observability';
import { formatAmount } from '../../logic/format';
import { flowTotals, nameOf, towns } from './model';
import { route } from './routes';
import { countyScene } from './scene';

export function CountyMap({ data, show }: { data: CountyAtlas; show: (id: string) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [goods, freight] = useState(true),
    [people, travel] = useState(true),
    [settlers, move] = useState(true);
  useEffect(() => {
    if (canvas.current?.getContext('webgl2', { antialias: true }))
      return countyScene(canvas.current, data.roads);
  }, [data]);
  const flows = flowTotals(data.arrivals);
  const lines = flows
    .flatMap((f) => [
      {
        kind: 'goods',
        row: f,
        value: f.cents,
        visible: goods,
        max: Math.max(...flows.map((x) => x.cents)),
      },
      {
        kind: 'people',
        row: f,
        value: f.people,
        visible: people,
        max: Math.max(...flows.map((x) => x.people)),
      },
      {
        kind: 'settle',
        row: f,
        value: f.settlers,
        visible: settlers,
        max: Math.max(...flows.map((x) => x.settlers)),
      },
    ])
    .filter((l) => l.value && l.visible);
  return (
    <section className="ct-map">
      <div className="ct-switch">
        <button aria-pressed={goods} onClick={() => freight(!goods)}>
          <Package />
          货流 · 货款
        </button>
        <button aria-pressed={people} onClick={() => travel(!people)}>
          <Footprints />
          暂住往返 · 人次
        </button>
        <button aria-pressed={settlers} onClick={() => move(!settlers)}>
          <HousePlus />
          定居迁移 · 人
        </button>
      </div>
      <div className="ct-plate">
        <canvas ref={canvas} aria-hidden="true" />
        <svg viewBox="0 0 1000 700" aria-label="县域公路和流向图">
          <defs>
            {['goods', 'people', 'settle'].map((kind) => (
              <marker
                id={kind}
                key={kind}
                className={'ct-' + kind}
                markerWidth="20"
                markerHeight="18"
                refX="16"
                refY="9"
                orient="auto"
                markerUnits="userSpaceOnUse"
              >
                <path
                  d="M0 0 L19 9 L0 18 L4 9Z"
                  fill="currentColor"
                  stroke="#122646"
                  strokeWidth="2"
                />
              </marker>
            ))}
          </defs>
          {data.roads.map((r) => {
            const point = route(r.from, r.to);
            const mid = point(0.5, r.from < r.to ? 58 : -58);
            return (
              <g key={r.from + r.to}>
                <title>
                  {nameOf(r.from)}—{nameOf(r.to)} · {r.km} 公里
                </title>
                <polyline
                  points={Array.from({ length: 31 }, (_, i) => {
                    const p = point(0.19 + (0.62 * i) / 30);
                    return p.x + ',' + p.y;
                  }).join(' ')}
                  fill="none"
                  stroke="#fef7cf"
                  strokeDasharray="6 6"
                  strokeWidth="2.4"
                />
                <rect x={mid.x - 39} y={mid.y - 16} width="78" height="32" rx="10" fill="#152a47" />
                <text x={mid.x} y={mid.y + 6} fill="white" fontSize="18" textAnchor="middle">
                  {r.km} km
                </text>
              </g>
            );
          })}
          {lines.map(({ kind, value, row: f, max }) => {
            const point = route(f.from, f.to);
            const lane = kind === 'goods' ? 13 : kind === 'people' ? 32 : 51;
            const points = Array.from({ length: 31 }, (_, i) => {
              const p = point(0.195 + (0.61 * i) / 30, lane);
              return p.x + ',' + p.y;
            }).join(' ');
            const w = 3 + 6 * Math.sqrt(value / max);
            return (
              <g key={f.from + f.to + kind} className={'ct-' + kind} fill="none">
                <polyline points={points} stroke="#122646" strokeWidth={w + 5} />
                <polyline
                  points={points}
                  stroke="currentColor"
                  strokeWidth={w}
                  markerEnd={'url(#' + kind + ')'}
                />
                {kind === 'people' ? (
                  // A stay is drawn broken: the person keeps the home town.
                  <polyline
                    points={points}
                    stroke="#10203e"
                    strokeWidth={w}
                    strokeDasharray="7 9"
                  />
                ) : (
                  <polyline
                    className="ct-pulse"
                    points={points}
                    stroke="#fff"
                    strokeWidth={2}
                    strokeDasharray="8 36"
                  />
                )}
              </g>
            );
          })}
          {[...towns].map(([id, t]) => (
            <foreignObject key={id} x={t.x - 120} y={t.y - 106} width={240} height={210}>
              <button className="ct-pin" onClick={() => show(id)}>
                <span>
                  {t.name}
                  <small>{t.role}</small>
                  <ChevronRight />
                </span>
              </button>
            </foreignObject>
          ))}
        </svg>
      </div>
      <div className="ct-caption">
        <div>
          {flows
            .filter((f) => (goods && f.cents) || (people && f.people) || (settlers && f.settlers))
            .map((f) => (
              <span key={f.from + f.to}>
                {nameOf(f.from)} → {nameOf(f.to)}{' '}
                {goods && f.cents > 0 && <b className="ct-goods">{formatAmount(f.cents)} 元</b>}{' '}
                {people && f.people > 0 && <b className="ct-people">暂住往返 {f.people} 人次</b>}{' '}
                {settlers && f.settlers > 0 && <b className="ct-settle">定居 {f.settlers} 人</b>}
              </span>
            ))}
        </div>
        建镇以来 · 虚线是暂住和返回（户籍不变），实线是落户定居 · 线宽按各类到达量缩放 ·
        镇位与地形示意
      </div>
    </section>
  );
}
