/** A commit (`commit`) or a simulation instant (`at`); never both. */
export type ObservationQuery = {
  readonly commit?: number;
  readonly at?: number;
};

export type TownObserverOptions = {
  readonly root: string;
  /**
   * Store a keyframe every N commits (default 50). Positioning is always "nearest keyframe at or
   * before the target, then a deterministic replay", so this only trades memory for replay work.
   */
  readonly keyframeEveryCommits?: number;
};
