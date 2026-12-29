/** A commit (`commit`) or a simulation instant (`at`); never both. */
export type ObservationQuery = {
  readonly commit?: number;
  readonly at?: number;
};

export type TownObserverOptions = {
  readonly root: string;
  /** Its name among the towns of a county, where it is one of them. */
  readonly member?: string;
};
