/**
 * What passes between towns about people rather than goods. Somebody who lives in another town keeps
 * a record in every town that knows them: a name, and a purse whose money is sent on to where they
 * live. What they have not settled stays where it was agreed, under that town's own clock and court;
 * that town tells the one they live in, which sends the money home in time from the purse they live
 * on. A letter goes the same road. No clock and no state here.
 */

/** Somebody known in a town they do not live in. */
export type KnownPerson = {
  readonly id: string;
  readonly displayName: string;
  /** Where they live, as far as whoever says so knows. */
  readonly townId: string;
  readonly gender?: 'female' | 'male';
  readonly parentIds?: readonly string[];
  /** On the county's clock; before it began for whoever was there when the towns opened. */
  readonly bornAt?: number;
};

/** Something not yet settled in a town somebody has moved away from. */
export type AffairElsewhere =
  | {
      /** Money they owe: an agreement's, a judgment's, a day of a bank loan. */
      readonly kind: 'debt';
      readonly id: string;
      readonly withId?: string;
      readonly withName: string;
      readonly amountCents: number;
      readonly dueAt: number;
      /** Of a bank loan: all that is left of it, not the next day's payment. */
      readonly wholeCents?: number;
      /** A judgment takes what there is; any other debt is paid whole or not at all. */
      readonly anyPart?: true;
      /** Past its grace: a fact by now, paid only when they decide to. */
      readonly defaulted?: true;
    }
  | {
      /** Money owed to them there. */
      readonly kind: 'claim';
      readonly id: string;
      readonly withName: string;
      readonly amountCents: number;
      readonly dueAt: number;
    }
  | {
      readonly kind: 'case';
      readonly id: string;
      readonly withName: string;
      readonly role: 'filer' | 'respondent';
      readonly claim: string;
    }
  | {
      /** An offer that waits for an answer: theirs to give, or to one of their own. */
      readonly kind: 'offer';
      readonly id: string;
      readonly withId?: string;
      readonly withName: string;
      /** What was said, and what the deal comes to, as they read it. */
      readonly text: string;
      readonly terms: string;
      readonly expiresAt: number;
      readonly mine?: true;
      /** What saying yes takes out of their purse at once. */
      readonly paysCents?: number;
      /** A job or a place there: it is signed there. */
      readonly signedThere?: true;
    }
  | {
      /** Goods still to be handed over under a deal made there; the lorry takes them. */
      readonly kind: 'delivery';
      readonly id: string;
      readonly withId?: string;
      readonly withName: string;
      readonly gives: boolean;
      readonly commodity: string;
      readonly quantity: number;
      readonly priceCents: number;
      readonly dueAt: number;
    }
  | {
      /** Something promised in words under a deal made there. */
      readonly kind: 'deed';
      readonly id: string;
      readonly withId?: string;
      readonly withName: string;
      /** Whether it is theirs to do. */
      readonly does: boolean;
      readonly text: string;
      readonly priceCents?: number;
      readonly dueAt: number;
    }
  /** What of theirs lies in that town. */
  | {
      readonly kind: 'left-there';
      readonly id: 'left-there';
      readonly goods: Readonly<Record<string, number>>;
    };
export type DebtElsewhere = Extract<AffairElsewhere, { readonly kind: 'debt' }>;

/** What can be answered from another town: all that needs no more than somebody's word and money. */
export const ANSWERS_ELSEWHERE = [
  'accept',
  'decline',
  'withdraw',
  'confirm',
  'forgive',
  'extend',
] as const;
export type AnswerElsewhere = (typeof ANSWERS_ELSEWHERE)[number];

export type PaidBy = {
  readonly id: string;
  readonly displayName: string;
  readonly amountCents: number;
  readonly note: string;
};

/** One piece of mail about a person, by the kind of its envelope. */
export type TownMailPayload = {
  readonly 'people.money': {
    readonly personId: string;
    readonly amountCents: number;
    /** The debt in the town it goes to that it is meant for. */
    readonly affairId?: string;
    /**
     * They are dead: what they had with them goes to the town they lived in ("public": the town
     * they died in held it), and an heir there pays what they owed elsewhere.
     */
    readonly fromId?: string;
    /** Who gave it to them there. */
    readonly paidBy?: readonly PaidBy[];
  };
  readonly 'people.letter': {
    readonly personId: string;
    readonly messageId: string;
    readonly content: string;
    readonly sender: KnownPerson;
  };
  /** All that is unsettled in the town that writes, in place of what it wrote before. */
  readonly 'people.affairs': {
    readonly personId: string;
    readonly affairs: readonly AffairElsewhere[];
  };
  /** What they say, from where they live, to an offer or a deal of the town it goes to. */
  readonly 'people.answer': {
    readonly personId: string;
    readonly ref: string;
    readonly answer: AnswerElsewhere;
    readonly dueAt?: number;
  };
  /** What came of it. */
  readonly 'people.answered': {
    readonly personId: string;
    readonly ref: string;
    readonly answer: AnswerElsewhere;
    readonly words: string;
    /** It did not go through, and why. */
    readonly refused?: true;
  };
  /** They died, or left the county for good. */
  readonly 'people.gone': {
    readonly personId: string;
    readonly cause: string;
    /** Who comes into what they had; absent: nobody. */
    readonly heirs?: readonly KnownPerson[];
  };
};
export type TownMailKind = keyof TownMailPayload;

/** The debts elsewhere to send money for now, so that it is there when they fall due. */
export function debtsToSend(input: {
  readonly affairs: readonly AffairElsewhere[];
  readonly isSent: (debt: DebtElsewhere) => boolean;
  readonly cashCents: number;
  readonly now: number;
  /** How long before it is due the money sets off. */
  readonly latencyMs: number;
}): readonly { readonly debt: DebtElsewhere; readonly amountCents: number }[] {
  let cash = Math.max(0, Math.floor(input.cashCents));
  return input.affairs
    .filter((one): one is DebtElsewhere => one.kind === 'debt')
    .filter(
      (debt) =>
        debt.defaulted !== true && debt.dueAt <= input.now + input.latencyMs && !input.isSent(debt),
    )
    .sort((a, b) => a.dueAt - b.dueAt || (a.id < b.id ? -1 : 1))
    .flatMap((debt) => {
      const amountCents =
        debt.amountCents <= cash ? debt.amountCents : debt.anyPart === true ? cash : 0;
      cash -= amountCents;
      return amountCents > 0 ? [{ debt, amountCents }] : [];
    });
}
