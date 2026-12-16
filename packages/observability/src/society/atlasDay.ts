/** A town-local index. Commit + ref identifies a source array entry even at equal times.
 * Optional details are unknown when absent. Only committed, visible fields belong here. */
export type AtlasEntry = {
  readonly commit: number;
  readonly at: number;
  readonly ref: string;
  readonly kind:
    | 'depart'
    | 'arrive'
    | 'talk'
    | 'work'
    | 'rest'
    | 'buy'
    | 'sell'
    | 'meal'
    | 'move'
    | 'enterTown'
    | 'leaveTown'
    | 'naturalize'
    | 'birth'
    | 'death'
    | 'grant'
    | 'permit'
    | 'build'
    | 'complete'
    | 'open';
  readonly resident?: string;
  readonly other?: string;
  readonly location?: string;
  readonly destination?: string;
  readonly parcel?: string;
  readonly building?: string;
  readonly enterprise?: string;
  readonly journey?: string;
  readonly townFrom?: string;
  readonly townTo?: string;
  readonly item?: string;
  readonly quantity?: number;
  readonly amount?: number;
  readonly session?: string;
  readonly phase?: 'start' | 'completed' | 'interrupted';
  readonly durationMs?: number;
};

export type AtlasSubject = { readonly resident: string } | { readonly parcel: string };
export type AtlasDay = {
  readonly schema: 'atlas-day-v1';
  readonly town: string;
  readonly day: number;
  readonly dayLengthMs: number;
  readonly subject: AtlasSubject;
  readonly commit: number;
  readonly at: number;
  readonly previousCommit?: number;
  readonly entries: readonly AtlasEntry[];
};
