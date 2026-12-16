import type {
  AtlasStreet,
  SocietyBrainLayer,
  SocietyMoneyFlowMatrix,
  SocietyObservationDocument,
  SocietyObservationEvidence,
  SocietyObservationFrame,
  SocietyObservationMode,
  SocietyOverview,
  SocietyPlaceObservation,
  SocietyResidentCard,
  SocietyTownStatsLayer,
} from '@aivilization/observability';
import type { OpenSocietyManifest } from '../../types';
import { ObservationHistory } from './history';
import type { ObserverTimeline, ObservationQuery, TownObserverOptions } from './ports';
import { readObserverManifest } from './source';
import {
  buildObservationDocument,
  observationAtlas,
  observationBrains,
  observationFrame,
  observationMoneyFlow,
  observationOverview,
  observationPlaces,
  observationResidentCard,
  observationResidentCards,
  observationTownStats,
} from './document';

const CONTRACT = 'society-observation-v1';

function resolveQuery(history: ObservationHistory, query: ObservationQuery): number {
  if (query.commit !== undefined && query.at !== undefined)
    throw new Error('observer-query-commit-and-at');
  if (query.at !== undefined) return history.commitAt(history.clampTime(query.at));
  return history.clampCommit(query.commit ?? history.revision);
}

/**
 * One read-only observer over a town directory. It can be constructed for a running daemon or a
 * stopped town: the constructor only reads `manifest.json`, and `refresh()` reads complete journal
 * records without the writer lock. Every method is a pure read; there is no write path here.
 */
export class TownObserver {
  readonly history: ObservationHistory;
  private readonly moneyFlowProvider: TownObserverOptions['moneyFlowProvider'];
  private readonly brainLayerProvider: TownObserverOptions['brainLayerProvider'];
  private readonly brainCostProvider: TownObserverOptions['brainCostProvider'];

  constructor(options: TownObserverOptions) {
    const manifest = readObserverManifest(options.root);
    this.history = new ObservationHistory(options.root, manifest, options.keyframeEveryCommits);
    this.moneyFlowProvider = options.moneyFlowProvider;
    this.brainLayerProvider = options.brainLayerProvider;
    this.brainCostProvider = options.brainCostProvider;
  }

  get manifest(): OpenSocietyManifest {
    return this.history.manifest;
  }

  /** Reads any commits added since the previous call; returns how many. */
  refresh(): number {
    return this.history.refresh();
  }

  get status(): {
    readonly contract: string;
    readonly commits: number;
    readonly simulationTime: number;
    readonly foundingTime: number;
    readonly keyframes: ObserverTimeline['keyframes'];
  } {
    return {
      contract: CONTRACT,
      commits: this.history.revision,
      simulationTime: this.history.simulationTime,
      foundingTime: this.history.foundingTime,
      keyframes: this.history.keyframesThrough(this.history.revision).map((keyframe) => ({
        commit: keyframe.commit,
        at: keyframe.at,
      })),
    };
  }

  timeline(): ObserverTimeline {
    return {
      commits: this.history.revision,
      from: this.history.foundingTime,
      to: this.history.simulationTime,
      keyframes: this.history.keyframesThrough(this.history.revision).map((keyframe) => ({
        commit: keyframe.commit,
        at: keyframe.at,
      })),
    };
  }

  document(
    query: ObservationQuery = {},
    options: {
      readonly mode?: SocietyObservationMode;
      readonly evidence?: SocietyObservationEvidence;
      readonly frameIntervalMs?: number;
    } = {},
  ): SocietyObservationDocument {
    const latest = query.commit === undefined && query.at === undefined;
    const mode = options.mode ?? (latest ? 'live' : 'replay');
    return buildObservationDocument({
      history: this.history,
      ...(query.commit === undefined ? {} : { commit: query.commit }),
      ...(query.at === undefined ? {} : { at: query.at }),
      mode,
      evidence: options.evidence ?? 'replay',
      ...(this.moneyFlowProvider === undefined
        ? {}
        : { moneyFlowProvider: this.moneyFlowProvider }),
      ...(this.brainLayerProvider === undefined
        ? {}
        : { brainLayerProvider: this.brainLayerProvider }),
      ...(this.brainCostProvider === undefined
        ? {}
        : { brainCostProvider: this.brainCostProvider }),
      ...(options.frameIntervalMs === undefined
        ? {}
        : { frameIntervalMs: options.frameIntervalMs }),
    });
  }

  atlas(query: ObservationQuery = {}, residentId?: string, layer?: AtlasStreet['layer']) {
    return observationAtlas(this.history, resolveQuery(this.history, query), residentId, layer);
  }

  frame(query: ObservationQuery = {}): SocietyObservationFrame {
    return observationFrame(this.history, resolveQuery(this.history, query));
  }

  overview(query: ObservationQuery = {}): SocietyOverview {
    return observationOverview(this.history, resolveQuery(this.history, query));
  }

  places(query: ObservationQuery = {}): readonly SocietyPlaceObservation[] {
    return observationPlaces(this.history, resolveQuery(this.history, query));
  }

  residents(query: ObservationQuery = {}): readonly SocietyResidentCard[] {
    return observationResidentCards(this.history, resolveQuery(this.history, query));
  }

  resident(residentId: string, query: ObservationQuery = {}): SocietyResidentCard | undefined {
    return observationResidentCard(this.history, resolveQuery(this.history, query), residentId);
  }

  moneyFlow(query: ObservationQuery = {}): SocietyMoneyFlowMatrix {
    return observationMoneyFlow(
      this.history,
      resolveQuery(this.history, query),
      this.moneyFlowProvider,
    );
  }

  brains(query: ObservationQuery = {}): SocietyBrainLayer {
    return observationBrains(
      this.history,
      resolveQuery(this.history, query),
      this.brainLayerProvider,
    );
  }

  townStats(query: ObservationQuery = {}): SocietyTownStatsLayer | undefined {
    return observationTownStats(this.history, resolveQuery(this.history, query));
  }
}

export function createTownObserver(options: TownObserverOptions): TownObserver {
  return new TownObserver(options);
}
