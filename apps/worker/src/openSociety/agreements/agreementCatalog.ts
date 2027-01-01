/**
 * `agreements-v1` (gen2): the capabilities of the Agreement / Obligation / Case context. Amounts are
 * 元 and times are town times ("第 3 天 18:00", "3 天后"); the human-units port reads them. References
 * are the short ids residents see in their brief: A12 (an agreement), A12.2 (its second leg's
 * obligation), C3 (a case).
 */
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { choice, number, strings, text, tool } from '../capabilitySchema';

const ref = (what: string) => text(what, 40);
export const AGREEMENT_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'agreements.propose',
    'Propose an agreement: everybody named in to reads it in their brief and can accept, decline or counter; it binds nobody until all of them have accepted. With one other resident start from a template of this town (values by its parameter names); between several write the payments. Your words in text are kept verbatim. Optional: when it expires, an arbitrator all accept as judge of disputes, the agreement this takes the place of.',
    true,
    {
      to: strings,
      text: text('The offer in your own words', 2000),
      template: text('A template id of this town', 48),
      values: {
        type: 'object',
        description:
          'Template parameter values, e.g. {"amount": "500 元", "due": "第 33 天 18:00"}',
      },
      side: choice(['provide', 'pay']),
      mine: text('Your side as an account, when it is a firm you run (enterprise:<id>)', 96),
      theirs: text('Their side as an account, when it is a firm they run', 96),
      firm: text('employ: the firm', 96),
      payments: {
        type: 'array',
        items: { type: 'object' },
        description:
          'Between several: each {from, to, amount (元), due (a town time), everyDays with count}',
      },
      expires: text('When the offer lapses (a town time); default one day', 40),
      arbitrator: text('A resident both accept as judge of disputes (ID)', 96),
      replaces: ref('The open agreement this takes the place of (A-id)'),
      paid: strings,
    },
    ['to', 'text'],
  ),
  tool(
    'agreements.respond',
    'Answer an agreement offered to you: accept (once everybody has, what settles now settles at once and the rest becomes obligations) or decline, which ends it for everybody. To counter, propose with counter set.',
    true,
    { ref: ref('The agreement (A-id)'), answer: choice(['accept', 'decline']) },
  ),
  tool('agreements.withdraw', 'Withdraw your own open offer.', true, {
    ref: ref('The agreement (A-id)'),
  }),
  tool(
    'obligations.settle',
    'Meet an obligation you owe now: pay the money (or hand over the goods, both of you at one place). Late is still meeting it; the default stays on record. With an amount: that much of a debt you owe, or of the price of goods or work still to come to you.',
    true,
    { ref: ref('The obligation (A12.2)'), amount: number('How much of it now, in 元') },
    ['ref'],
  ),
  tool(
    'obligations.release',
    'As the one owed: confirm a promised deed was done (its agreed price is paid now), forgive the debt, extend it to a later due time, assign the claim to another resident, or (after a default) enforce the pledge that secures it: the pledged goods or property become yours and the secured debt is settled.',
    true,
    {
      ref: ref('The obligation (A12.2)'),
      act: choice(['confirm', 'forgive', 'extend', 'assign', 'enforce']),
      due: text('act=extend: the new due time', 40),
      to: text('act=assign: the new creditor (ID)', 96),
    },
    ['ref', 'act'],
  ),
  tool(
    'cases.file',
    "Take an agreement or obligation you are party to before a judge (the arbitrator the agreement named, else the town's judge), or a wrong someone did you outside any agreement (against + cite: damage done) before the town's judge. Your claim is your own words; the case links the record.",
    true,
    {
      ref: ref('The agreement or obligation (A12 or A12.2)'),
      against: text('A wrong: who did it (ID)', 96),
      cite: {
        type: 'array',
        maxItems: 20,
        items: { type: 'string' },
        description: 'A wrong: the committed facts it rests on',
      },
      claim: text('What happened and what you ask for', 2000),
    },
    ['claim'],
  ),
  tool('cases.answer', 'As the respondent, answer a case in your own words.', true, {
    ref: ref('The case (C-id)'),
    text: text('Your answer', 2000),
  }),
  tool(
    'cases.rule',
    'As the judge of a case, rule with your reasons and remedies from the closed list: transfer {from, to, amount} (paid up to what the payer holds, the rest becomes a debt), fine {from, amount} (to the treasury), judgment-obligation {debtor, creditor, amount, due}, order {from, to, text, due} (something to do), sign (the offer the case is about is in force as if the respondent had signed), discharge {obligation}, foreclose (a bank loan case: the pledged house goes for the loan), or dismiss. The engine carries them out at once.',
    true,
    {
      ref: ref('The case (C-id)'),
      text: text('Your reasons', 2000),
      remedies: {
        type: 'array',
        minItems: 1,
        maxItems: 6,
        items: { type: 'object' },
        description: 'Each {kind, ...}; parties by resident ID, amounts in 元, due as a town time',
      },
    },
  ),
  tool('cases.withdraw', 'Withdraw a case you filed.', true, { ref: ref('The case (C-id)') }),
];

export const AGREEMENT_TOOLS_BY_NAME: ReadonlyMap<string, OpenToolDefinition> = new Map(
  AGREEMENT_TOOLS.map((t) => [t.name, t]),
);
