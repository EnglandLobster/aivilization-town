import { choice, integer, number, page, text, tool } from './capabilitySchema';
import { HISTORY_KINDS } from './townArchive';

const caseId = text('Case ID (case-N)', 40);
/** town-courts-v1: the court. */
export const COURTS_TOOLS = [
  tool(
    'courts.file',
    'File a case about an order, deposit or payment request you are a party to, against the other party (name respondentId when a payment request has several payers). You pay the filing fee to the treasury now. Your claim and the remedy you seek are your own words; the case links the real record. One open case per record; refused when the docket is full. Only a town with the public court (town-courts-v1); a generation-2 town refuses this and uses the appeal tool action=file on an agreement/obligation (or against a resident with cite).',
    true,
    {
      recordKind: choice(['order', 'deposit', 'payment-request']),
      recordId: text('The order, deposit or payment request ID', 96),
      respondentId: text(
        'The other party (only needed for a payment request with several payers)',
        96,
      ),
      claim: text('What happened, in your words', 2000),
      remedySought: text('What you ask the judge to order', 500),
    },
    ['recordKind', 'recordId', 'claim', 'remedySought'],
  ),
  tool(
    'courts.answer',
    'As the respondent, answer a pending case once, in your own words. A generation-2 town refuses this: use the appeal tool action=answer with ref (C-id) and text.',
    true,
    {
      id: caseId,
      text: text('Your answer', 2000),
    },
  ),
  tool(
    'courts.rule',
    'As the elected judge, rule on a pending case you are not a party to, at its exact revision: dismiss; escrow (of what the order or deposit holds now, toClaimant to the filer and the rest to the other party); or payment (payer pays the other party up to amount, at most the court maximum, from what they have; the rest is recorded as shortfall, not owed). Executed at once as a public office act; residents can reverse it by a direct invalidate-decision naming the act (money moved stays moved). Only a town with the public court (town-courts-v1); a generation-2 town refuses this: use the appeal tool action=rule with ref, text and remedies (dismiss, transfer, fine, judgment-obligation, discharge or share-transfer).',
    true,
    {
      id: caseId,
      expectedRevision: integer('Exact case revision (town courts read)'),
      remedy: choice(['dismiss', 'escrow', 'payment']),
      toClaimant: number('remedy=escrow: the amount the filer receives'),
      payer: choice(['claimant', 'respondent']),
      amount: number('remedy=payment: the amount ordered'),
      text: text('Your public reasons', 2000),
    },
    ['id', 'expectedRevision', 'remedy'],
  ),
  tool(
    'courts.cases',
    "The town's court cases, newest first: parties, the record, status, and the ruling's remedy. Optionally one resident's cases (as filer or respondent), or only pending ones. In a generation-2 town these are the agreement cases (C1, C2…); rule them with the appeal tool action=rule.",
    false,
    {
      residentId: text('Only cases with this resident as a party', 96),
      status: choice(['pending']),
      ...page,
    },
    [],
  ),
  tool(
    'courts.read',
    'One case in full: the claim, remedy sought and answer as written, the linked record, lapse time, and the ruling with what it moved and whether residents reversed it. In a generation-2 town reads the agreement case (C-id); judgment uses the appeal tool action=rule.',
    false,
    { id: caseId },
  ),
];
/** town-archive-v1: the town's public history. */
export const HISTORY_TOOLS = [
  tool(
    'history.list',
    "The town's public history (official archive), newest first: elections, office acts, public decisions and reversals, rulings, arrivals and deaths, enterprises founded and closed, associations listed, places of sale opened. Each line is a committed fact with its time, the people and record IDs, and where to read the full record. Optionally one kind and/or one resident.",
    false,
    {
      kind: choice(HISTORY_KINDS),
      residentId: text('Only lines naming this resident', 96),
      ...page,
    },
    [],
  ),
];
