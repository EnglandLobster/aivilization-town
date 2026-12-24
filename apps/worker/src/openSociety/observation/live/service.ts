import type { AtlasStreet } from '@aivilization/observability';
import { ObservationHistory } from './history';
import type { ObservationQuery, TownObserverOptions } from './ports';
import { readObserverManifest } from './source';
import { observationAtlas } from './document';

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

  constructor(options: TownObserverOptions) {
    const manifest = readObserverManifest(options.root);
    this.history = new ObservationHistory(options.root, manifest, options.keyframeEveryCommits);
  }

  /** Reads any commits added since the previous call; returns how many. */
  refresh(): number {
    return this.history.refresh();
  }

  atlas(query: ObservationQuery = {}, residentId?: string, layer?: AtlasStreet['layer']) {
    return observationAtlas(this.history, resolveQuery(this.history, query), residentId, layer);
  }
}

export function createTownObserver(options: TownObserverOptions): TownObserver {
  return new TownObserver(options);
}
