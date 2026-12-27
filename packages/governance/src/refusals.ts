/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    'invalid-town-rule-value': {
      readonly label: string;
      /** What is wrong with it, for the log. */
      readonly detail: string;
      readonly options?: readonly string[];
      readonly min?: number;
      readonly max?: number;
    };
    'public-action-outside-grant-or-invalid': null;
    'public-office-action-not-held': null;
    'public-office-already-standing': null;
    'public-office-ballot-unchanged': null;
    'public-office-candidate-limit': null;
    'public-office-candidate-not-standing': null;
    /** More than an office may pay in a whole day, whenever it were paid. */
    'public-office-daily-pay-limit': { readonly mostCents: number };
    'public-office-election-closing': null;
    'public-office-holder-required': null;
    'public-office-not-standing': null;
    'public-office-parameter-step-too-large': null;
    'public-office-self-payment': null;
    'public-office-term-ended': null;
    'public-payment-recipient-not-available': null;
    'public-payment-source-insufficient': null;
    'public-payment-source-not-found': null;
    'public-procedure-revision-conflict': null;
    'public-proposal-not-found': null;
    'public-proposal-revision-conflict': null;
    'public-vote-change-disabled': null;
    'public-vote-change-limit': null;
    'public-voter-not-eligible': null;
    'public-voting-closed': null;
    'public-voting-deadline-passed': null;
    'public-voting-still-open': null;
    'public-proposer-not-eligible': null;
    'public-proposal-limit': null;
    'public-objection-limit': null;
    'public-withdrawal-deadline-passed': null;
    'public-resident-required': null;
    'public-residency-required': null;
    'public-author-required': null;
    'public-procedure-unchanged': null;
    'invalid-public-vote': null;
    'office-change-pending': { readonly actId: string };
  }
}
