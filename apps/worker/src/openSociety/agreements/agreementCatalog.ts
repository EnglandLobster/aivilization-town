/**
 * `agreements-v1` (gen2): the capabilities of the Agreement / Obligation / Case context. Amounts are
 * 元 and times are town times ("第 3 天 18:00", "3 天后"); the human-units port reads them. References
 * are the short ids residents see in their brief: A12 (an agreement), A12.2 (its second leg's
 * obligation), C3 (a case).
 */
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { choice, text, tool } from '../capabilitySchema';

const ref = (what: string) => text(what, 40);
const legItems = {
  type: 'array' as const,
  maxItems: 8,
  items: { type: 'object' as const },
  description:
    'Without a template: each leg {kind: pay|deliver|deed|pledge, from: me|them, amount (元), commodity, quantity, text, property, due (a town time; absent: settles on acceptance)}. A pay or deliver leg without due happens at once when they accept; with due it becomes an obligation. A pledge (commodity + quantity, or a property) secures what the same side owes later: after a default the other side may take it. A habit leg {kind: habit, from: them, habit: {the habits.set fields}, text} becomes their own habit when they accept (a shift you propose to an employee).',
};

export const AGREEMENT_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'agreements.propose',
    'Propose an agreement to one resident: they see it in their brief and can accept, decline or counter. Start from a template of this town (values by its parameter names) or write the legs. Your words in text are kept verbatim. Optional: when it expires, an arbitrator you both accept as judge of disputes, the agreement of theirs this counters.',
    true,
    {
      to: text('The other resident (ID)', 96),
      text: text('The offer in your own words', 2000),
      template: text('A template id of this town (see the templates in agreements.list)', 48),
      values: {
        type: 'object',
        description:
          'Template parameter values, e.g. {"amount": "500 元", "due": "第 33 天 18:00"}',
      },
      side: choice(['provide', 'pay']),
      asEnterprise: text('Your firm that deals, when you run several', 96),
      theirEnterprise: text('Their firm that deals, when they run several', 96),
      legs: legItems,
      expires: text('When the offer lapses (a town time); default one day', 40),
      arbitrator: text('A resident both accept as judge of disputes (ID)', 96),
      counter: ref('The agreement of theirs this answers (A-id)'),
    },
    ['to', 'text'],
  ),
  tool(
    'agreements.respond',
    'Answer an agreement offered to you: accept (what settles now settles at once, the rest becomes obligations) or decline. To counter, propose with counter set.',
    true,
    { ref: ref('The agreement (A-id)'), answer: choice(['accept', 'decline']) },
  ),
  tool('agreements.withdraw', 'Withdraw your own open offer.', true, {
    ref: ref('The agreement (A-id)'),
  }),
  tool(
    'agreements.list',
    "Your agreements, obligations and cases still open, newest first, and this town's templates.",
    false,
    {},
    [],
  ),
  tool(
    'agreements.read',
    'One agreement, obligation or case in full: its words, legs and history.',
    false,
    {
      ref: ref('A-id, obligation id or C-id'),
    },
  ),
  tool(
    'obligations.settle',
    'Meet an obligation you owe now: pay the money (or hand over the goods, both of you at one place). Late is still meeting it; the default stays on record.',
    true,
    { ref: ref('The obligation (A12.2)') },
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
    "Take an agreement or obligation you are party to before a judge (the arbitrator the agreement named, else the town's judge), or a wrong someone did you outside any agreement (against + cite: a patent of yours they used, damage done) before the town's judge. Your claim is your own words; the case links the record.",
    true,
    {
      ref: ref('The agreement or obligation (A12 or A12.2)'),
      against: text('A wrong: who did it (ID)', 96),
      cite: {
        type: 'array',
        maxItems: 20,
        items: { type: 'string' },
        description:
          'A wrong: the right and the committed facts it rests on, e.g. "patent:P1" and the production run ids',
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
    'As the judge of a case, rule with your reasons and remedies from the closed list: transfer {from, to, amount} (paid up to what the payer holds, the rest becomes a debt), fine {from, amount} (to the treasury), judgment-obligation {debtor, creditor, amount, due}, discharge {obligation}, or dismiss. The engine carries them out at once.',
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
