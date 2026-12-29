import type { AtlasStreet } from '@aivilization/observability';
import { CountyTownRecord } from './county';
import { ObservationHistory } from './history';
import type { ObservationQuery, TownObserverOptions } from './ports';
import { readObserverManifest } from './source';
import { observationAtlas, observationFrames } from './document';

function resolveQuery(history: ObservationHistory, query: ObservationQuery): number {
  if (query.commit !== undefined && query.at !== undefined)
    throw new Error('observer-query-commit-and-at');
  if (query.at !== undefined) return history.commitAt(history.clampTime(query.at));
  return history.clampCommit(query.commit ?? history.revision);
}

/**
 * One read-only observer over a town directory, running or stopped: the constructor only reads
 * `manifest.json`, and `refresh()` reads complete journal records without the writer lock. Every
 * method is a pure read; there is no write path here.
 */
export class TownObserver {
  readonly history: ObservationHistory;
  /** What it says of the county, where it is a member of one. */
  readonly county?: CountyTownRecord;

  constructor(options: TownObserverOptions) {
    const manifest = readObserverManifest(options.root);
    if (options.member !== undefined) this.county = new CountyTownRecord(options.member, manifest);
    this.history = new ObservationHistory(options.root, manifest, (commit) =>
      this.county?.record(commit),
    );
  }

  /** Reads the commits added since, or some of them for so many milliseconds; true when none is left. */
  refresh(forMs?: number): boolean {
    return this.history.refresh(forMs);
  }

  atlas(query: ObservationQuery = {}, residentId?: string, layer?: AtlasStreet['layer']) {
    return observationAtlas(this.history, resolveQuery(this.history, query), residentId, layer);
  }

  /** The moments of the timeline after a commit somebody already has, up to the last one read. */
  frames(after = -1) {
    return observationFrames(this.history, after);
  }
}

export function createTownObserver(options: TownObserverOptions): TownObserver {
  return new TownObserver(options);
}
