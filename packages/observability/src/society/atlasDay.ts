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
  /** The residence a `move` left. */
  readonly from?: string;
  /** A cross-town journey keeps the home town (`sojourn`) or changes it (`settle`). */
  readonly stay?: 'sojourn' | 'settle';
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

export type AtlasSubject =
  | { readonly resident: string }
  | { readonly parcel: string }
  /** Only a `history` span: an address's milestones. */
  | { readonly location: string };
export type AtlasDay = {
  readonly schema: 'atlas-day-v1';
  readonly town: string;
  readonly day: number;
  readonly dayLengthMs: number;
  readonly subject: AtlasSubject;
  readonly commit: number;
  readonly at: number;
  readonly previousCommit?: number;
  /** `history`: a parcel's entries over every day up to the commit, not one day. */
  readonly span?: 'history';
  readonly entries: readonly AtlasEntry[];
};
