import type { TownWeatherKind } from '@aivilization/world';

export type PerceptionAttentionItem = {
  readonly kind:
    | 'body'
    | 'weather'
    | 'here'
    | 'message'
    | 'appointment'
    | 'family'
    | 'business'
    | 'other';
  readonly text: string;
  /** Life-or-death own/ward fact, kept ahead of the budget cut. */
  readonly critical?: true;
};

export type ResidentPerception = {
  readonly version: 'resident-perception-v1';
  readonly body: {
    readonly satiety: number;
    readonly energy: number;
    readonly health: number;
    readonly ill: boolean;
    readonly activityStage: string;
    readonly detail?: string;
    readonly mood?: number;
    readonly stress?: number;
    readonly illness?: string;
  };
  readonly weather?: {
    readonly kind: TownWeatherKind;
    readonly label: string;
    readonly since: number;
  };
  readonly here: {
    readonly place?: { readonly id: string; readonly name: string };
    readonly people: readonly {
      readonly id: string;
      readonly name: string;
      readonly activityStage?: string;
      readonly speakingWith?: readonly string[];
      readonly hungry?: true;
    }[];
    readonly totalPeople: number;
    readonly counters: readonly string[];
    readonly totalCounters: number;
    readonly publicPosts: readonly string[];
    readonly totalPublicPosts: number;
  };
  readonly unread: {
    readonly items: readonly {
      readonly id: string;
      readonly senderId: string;
      readonly senderName: string;
      readonly sentAt: number;
      readonly preview: string;
    }[];
    readonly total: number;
  };
  readonly appointments: {
    readonly items: readonly {
      readonly id: string;
      readonly kind: string;
      readonly startAt: number;
      readonly start: string;
      readonly placeId: string;
      readonly placeName: string;
      readonly organizer: string;
      readonly note?: string;
      readonly yourReply?: string;
    }[];
    readonly total: number;
  };
  readonly household?: {
    readonly partners: readonly { readonly id: string; readonly name: string }[];
    readonly kin: readonly {
      readonly id: string;
      readonly members: readonly { readonly id: string; readonly name: string }[];
    }[];
    readonly pendingProposals: number;
    readonly activeAgreements: number;
  };
  readonly stakes: {
    readonly lines: readonly string[];
    readonly total: number;
  };
  readonly attention: {
    readonly items: readonly PerceptionAttentionItem[];
    readonly total: number;
  };
};
