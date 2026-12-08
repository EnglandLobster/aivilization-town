/**
 * The living map: places, foot-traffic halo, and every resident at their committed location.
 *
 * Pure SVG. No inline styles (the production CSP is `style-src 'self'`), no canvas, no web fonts,
 * no external asset: the map is drawn from the observation document and CSS animations only. The
 * map is a *semantic* layout — a dot drifts inside its recorded place for legibility, and the
 * footer says so; it never implies a route or an unrecorded position.
 */
import type { PersonDot, PlaceNode, SocietyFrame, SocietyPlace } from '../model';
import type { PlaceTraffic } from '../logic/traffic';
import { badgeHeight, badgeTop, badgeWidth, personDots, stageDotClass } from '../logic/layout';
import { stageLabel, stageView } from '../logic/stage';
import { formatNumber } from '../logic/format';

const GLYPHS: Record<PlaceNode['group'], string> = {
  residence: 'M4 12 L12 5 L20 12 M6.5 10.5 V20 H17.5 V10.5',
  commerce: 'M4 9 H20 L18.4 5 H5.6 Z M5.5 9 V20 H18.5 V9 M9.5 13 H14.5 V20 H9.5',
  civic: 'M5 20 V10 M9.5 20 V10 M14.5 20 V10 M19 20 V10 M4 8 L12 4 L20 8 Z',
  health: 'M10 4 H14 V10 H20 V14 H14 V20 H10 V14 H4 V10 H10 Z',
  education: 'M4 6.5 H11 V19.5 H4 Z M13 6.5 H20 V19.5 H13 Z M11 6.5 H13',
  production:
    'M12 4.5 V7 M12 17 V19.5 M4.5 12 H7 M17 12 H19.5 M6.3 6.3 L8.1 8.1 M15.9 15.9 L17.7 17.7 M17.7 6.3 L15.9 8.1 M8.1 15.9 L6.3 17.7 M12 8.5 A3.5 3.5 0 1 0 12 15.5 A3.5 3.5 0 1 0 12 8.5',
  other: 'M6 12 A6 6 0 1 0 18 12 A6 6 0 1 0 6 12',
};

function PlaceGlyph({ node }: { node: PlaceNode }) {
  return (
    <g
      className="soc-place-glyph"
      transform={`translate(${node.rect.x + 16} ${node.rect.y + 16}) scale(0.9)`}
      aria-hidden="true"
    >
      <path d={GLYPHS[node.group]} />
    </g>
  );
}

export type LivingMapProps = {
  readonly places: readonly SocietyPlace[];
  readonly frame: SocietyFrame | null;
  readonly nodes: readonly PlaceNode[];
  readonly traffic: ReadonlyMap<string, PlaceTraffic>;
  readonly at: number;
  readonly selectedResidentId: string | null;
  readonly onSelectResident: (residentId: string) => void;
};

export function LivingMap({
  places,
  frame,
  nodes,
  traffic,
  at,
  selectedResidentId,
  onSelectResident,
}: LivingMapProps) {
  const people = frame ? personDots(frame, nodes, at) : [];
  const crowded = people.length <= 10;
  const selected = people.find((person) => person.residentId === selectedResidentId);
  const ordered = [
    ...people.filter((person) => person.residentId !== selectedResidentId),
    ...(selected ? [selected] : []),
  ];
  return (
    <div className="soc-map-wrap">
      <div className="soc-map-scroll">
        <svg
          className="soc-map"
          viewBox="0 0 1000 470"
          role="img"
          aria-label="活地图：地点、人流热度与居民位置"
        >
          <defs>
            <pattern id="soc-grid" width="26" height="26" patternUnits="userSpaceOnUse">
              <circle className="soc-grid-dot" cx="1.4" cy="1.4" r="1.4" />
            </pattern>
          </defs>
          <rect className="soc-map-ground" x="0" y="0" width="1000" height="470" rx="18" />
          <rect className="soc-map-grid" x="0" y="0" width="1000" height="470" rx="18" />
          <text className="soc-map-caption" x="24" y="28">
            语义布局 · 位置来自已提交关键帧
          </text>
          {nodes.length === 0 ? (
            <text className="soc-map-empty" x="500" y="310" textAnchor="middle">
              该文档没有地点
            </text>
          ) : null}
          {nodes.map((node) => {
            const heat = traffic.get(node.locationId);
            const level = heat?.level ?? 0;
            return (
              <g
                key={node.locationId}
                className={`soc-place soc-kind-${node.group}${node.residential ? ' soc-place-home' : ''}`}
              >
                {level > 0 ? (
                  <circle
                    className={`soc-heat soc-heat-${level}`}
                    cx={node.center.x}
                    cy={node.center.y}
                    r={Math.min(node.rect.width, node.rect.height) * (0.48 + level * 0.055)}
                  />
                ) : null}
                <rect
                  className="soc-place-plot"
                  x={node.rect.x}
                  y={node.rect.y}
                  width={node.rect.width}
                  height={node.rect.height}
                  rx={Math.min(22, node.rect.width * 0.08)}
                />
                <PlaceGlyph node={node} />
                <text className="soc-place-name" x={node.rect.x + 42} y={node.rect.y + 22}>
                  {node.label}
                </text>
                <text className="soc-place-kind" x={node.rect.x + 42} y={node.rect.y + 38}>
                  {node.groupLabel}
                  {node.semantic ? ' · 无坐标' : ''}
                </text>
                <g
                  className="soc-place-count"
                  transform={`translate(${node.rect.x + node.rect.width - 26} ${node.rect.y + 22})`}
                >
                  <circle r="12" />
                  <text textAnchor="middle" y="4">
                    {formatNumber(node.present)}
                  </text>
                </g>
                <text
                  className="soc-place-foot"
                  x={node.rect.x + 12}
                  y={node.rect.y + node.rect.height - 11}
                >
                  {node.residential
                    ? '住宅 · 不计人流集中度'
                    : `近一小时到达 ${formatNumber(heat?.arrivals ?? 0)} 次`}
                </text>
              </g>
            );
          })}
          {ordered.map((person) => (
            <PersonMarker
              key={person.residentId}
              person={person}
              selected={person.residentId === selectedResidentId}
              showName={crowded}
              onSelect={onSelectResident}
            />
          ))}
        </svg>
      </div>
      <div className="soc-map-legend" aria-label="图例">
        <div>
          <span className="soc-legend-title">阶段</span>
          {[...new Set(people.map((person) => person.stage))].map((stage) => (
            <span className={`soc-legend-chip ${stageDotClass(stage)}`} key={stage}>
              <i />
              {stageLabel(stage)}
            </span>
          ))}
          {people.length === 0 ? <span className="soc-legend-muted">该关键帧无人</span> : null}
        </div>
        <div>
          <span className="soc-legend-title">地点</span>
          {[...new Set(nodes.map((node) => node.group))].map((group) => (
            <span className={`soc-legend-chip soc-kind-${group}`} key={group}>
              <i />
              {nodes.find((node) => node.group === group)?.groupLabel ?? group}
            </span>
          ))}
        </div>
        <div className="soc-legend-note">
          圆环 =
          人流热度（近一小时到达次数，归一化；住宅不参与）；点的轻微游走只是让站在一起的居民可读，不代表未记录的位置。
        </div>
      </div>
      <p className="soc-map-source">
        本视图共 {places.length} 个地点，当前关键帧 {formatNumber(people.length)} 人。
        <span className="soc-map-pan">左右滑动查看全图</span>
      </p>
    </div>
  );
}

function PersonMarker({
  person,
  selected,
  showName,
  onSelect,
}: {
  person: PersonDot;
  selected: boolean;
  showName: boolean;
  onSelect: (residentId: string) => void;
}) {
  const view = stageView(person.stage);
  const label = view.label;
  const width = badgeWidth(label);
  return (
    <g
      className={`soc-person soc-person-tone-${person.tone} soc-motion-${view.motion} soc-person-stage-${view.tone}${
        selected ? ' soc-person-selected' : ''
      }`}
      transform={`translate(${person.x.toFixed(1)} ${person.y.toFixed(1)})`}
      role="button"
      tabIndex={0}
      aria-label={`${person.name} · ${label} · ${person.placeLabel}`}
      onClick={() => onSelect(person.residentId)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(person.residentId);
        }
      }}
    >
      <circle className="soc-person-ring" r={selected ? 22 : 17} />
      <circle className="soc-person-dot" r={selected ? 14 : 11} />
      <text className="soc-person-initial" textAnchor="middle" y="4">
        {person.initial}
      </text>
      <g
        className="soc-activity-badge"
        transform={`translate(${-width / 2} ${badgeTop(0) - badgeHeight()})`}
      >
        <rect width={width} height={badgeHeight()} rx={badgeHeight() / 2} />
        <circle className="soc-activity-dot" cx={badgeHeight() / 2} cy={badgeHeight() / 2} r="3" />
        <text x={badgeHeight() + 2} y={badgeHeight() - 6}>
          {label}
        </text>
      </g>
      {showName || selected ? (
        <text className="soc-person-name" textAnchor="middle" y={selected ? 34 : 30}>
          {person.name}
        </text>
      ) : null}
    </g>
  );
}
