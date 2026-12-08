/** A compact, horizontally scrollable resident index; it selects the same card as the map. */
import type { ResidentListItem } from '../logic/card';
import { stageView } from '../logic/stage';

export type ResidentIndexProps = {
  readonly residents: readonly ResidentListItem[];
  readonly selectedResidentId: string | null;
  readonly onSelect: (residentId: string) => void;
};

export function ResidentIndex({ residents, selectedResidentId, onSelect }: ResidentIndexProps) {
  if (residents.length === 0) return null;
  return (
    <div className="soc-people" aria-label="居民列表">
      {residents.map((resident) => (
        <button
          key={resident.residentId}
          type="button"
          className={`soc-person-chip${resident.residentId === selectedResidentId ? ' selected' : ''}`}
          aria-pressed={resident.residentId === selectedResidentId}
          onClick={() => onSelect(resident.residentId)}
        >
          <span className={`soc-avatar soc-avatar-small soc-person-tone-${resident.tone}`}>
            {resident.initial}
          </span>
          <span className="soc-person-chip-text">
            <strong>{resident.name}</strong>
            <small>
              <i className={`soc-stage-dot soc-stage-${stageView(resident.stage).tone}`} />
              {resident.stageLabel}
              {resident.present ? ` · ${resident.placeLabel}` : ' · 不在关键帧'}
            </small>
          </span>
        </button>
      ))}
    </div>
  );
}
