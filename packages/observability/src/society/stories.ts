/**
 * What the page tells of people and firms: lives, matters that hang together, and who has what money
 * with whom. Two things are told as one matter only where the record itself ties them (the same loan,
 * the same agreement, the same firm's books), or where a party's own words do; never because one came
 * after the other. Nothing here is a score.
 */
export type StoryKind =
  | 'money'
  | 'goods'
  | 'deal'
  | 'firm'
  | 'work'
  | 'home'
  | 'family'
  | 'health'
  | 'office'
  | 'road'
  | 'trouble';

/** Somebody's own words for it, as they were written or said; `who` is their name. */
export type StoryWords = { readonly who: string; readonly how: string; readonly text: string };

export type StoryStep = {
  /** The other town whose records have it, and whose commit it is; absent: the town being looked at. */
  readonly town?: string;
  /** Where the picture of it is. */
  readonly commit: number;
  readonly at: number;
  readonly kind: StoryKind;
  readonly text: string;
  /** Residents it is about. */
  readonly people: readonly string[];
  readonly words?: readonly StoryWords[];
  /** So many of the same after one another, told as the last of them. */
  readonly times?: number;
};

export type TownStory = {
  readonly id: string;
  readonly title: string;
  /** What ties its steps: 同一笔借款, 同一份约定, 同一家店的账. */
  readonly tie: string;
  readonly people: readonly string[];
  readonly firm?: string;
  readonly steps: readonly StoryStep[];
  /** How it stands at this commit, from the books. */
  readonly now?: string;
};

/** One thing of money between a party and somebody else, as the books have it at this commit. */
export type MoneyTie = {
  readonly kind: 'bank' | 'owes' | 'owed' | 'share' | 'bond' | 'policy' | 'surety';
  readonly text: string;
  readonly cents?: number;
  readonly due?: number;
  /** Past its day and still not met. */
  readonly late?: true;
  readonly person?: string;
  readonly firm?: string;
  /** The other town whose books have it. */
  readonly town?: string;
};

export type MoneyBook = {
  readonly cash: number;
  readonly deposit?: number;
  readonly ties: readonly MoneyTie[];
  /** What falls due within seven days, with what is late: said beside the cash, never as a verdict. */
  readonly dueSoon: number;
};

export type FirmBook = MoneyBook & {
  /** The other town it is in. */
  readonly town?: string;
  readonly firm: string;
  readonly name: string;
  readonly owner: string;
  readonly holders: readonly {
    readonly id: string;
    readonly percent: number;
    readonly runs: boolean;
  }[];
};

export type ResidentStory = {
  readonly schema: 'resident-story-v1';
  readonly commit: number;
  readonly at: number;
  readonly resident: string;
  readonly name: string;
  readonly who: readonly string[];
  readonly family: readonly { readonly id: string; readonly name: string; readonly how: string }[];
  /** What they last wrote to themselves on lying down or waiting, and what they carry in mind. */
  readonly mind: {
    readonly said?: { readonly at: number; readonly text: string };
    readonly worries: readonly string[];
    /** When they last set their notebook in order. */
    readonly notedAt?: number;
  };
  readonly next: readonly { readonly at: number; readonly text: string }[];
  readonly money: MoneyBook;
  readonly firms: readonly FirmBook[];
  readonly life: readonly StoryStep[];
  readonly stories: readonly TownStory[];
};

export type FirmStory = {
  readonly schema: 'firm-story-v1';
  readonly commit: number;
  readonly at: number;
  readonly book: FirmBook;
  readonly stories: readonly TownStory[];
};

export type TownStories = {
  readonly schema: 'town-stories-v1';
  readonly commit: number;
  readonly at: number;
  /** Those that went on today. */
  readonly stories: readonly TownStory[];
  /** Firms with less in hand than falls due within seven days. */
  readonly short: readonly FirmBook[];
};
