import { tool, text, integer, choice, page } from './capabilitySchema';
const id = text('Public proposal or objection ID', 160),
  expectedRevision = integer('Exact observed proposal revision');
export const PUBLIC_GOVERNANCE_TOOLS = [
  tool(
    'governance.propose',
    'Propose exact set-tax/set-budget/set-subsidy/set-procedure terms and expectedRevision, invalidate-decision with proposalId/expectedRevision/reason, enabled set-housing with complete terms from town governance housing, enabled set-employment with complete terms from town governance employment, enabled set-relief (axis, below, amount; amount 0 is off) paid from the treasury at each daily boundary, enabled set-transit (fare, headwayMinutes, seats, speedFactor, costPerDeparture within the bounds town transit departures shows), enabled set-services (complete wagesPerHour for every public occupation and care feePerHour, publicShare, capacityPerHour), enabled set-logistics (complete parcel terms: standard and express each baseFee, feePerMinute, feePerUnit, speedFactor, dailyCapacityUnits, plus holdingMs; expectedRevision from enacted.logistics in town governance status), enabled pay: one whole payment of existing public money, or, where offices are enabled, set-bank, remove-officer (officeId, holderId, reason) and invalidate-decision naming an office act (a judge ruling included); where a court is enabled, set-courts (terms: filingFee, maxOrderedPayment, pendingLimitMs, docketCapacity). Read town governance status for scope and public account balances; residents cannot create public jurisdiction.',
    true,
    {
      id,
      text: text('Your original reason', 4000),
      action: {
        type: 'object',
        description:
          'Exact action JSON: kind, expectedRevision, terms; invalidation uses proposalId/reason; pay uses source ({"kind":"treasury"} or {"kind":"budget","service":S}), recipient ({"kind":"resident"|"enterprise"|"common-account","id":ID} or a public account), amount and purpose, without expectedRevision. No actor, authority or formula fields.',
      },
      closesAt: integer('Absolute simulation voting deadline'),
      expectedProcedureRevision: integer('Current public procedure revision'),
    },
  ),
  tool(
    'governance.vote',
    'Personally cast yes/no/abstain on the exact frozen proposal. No implied or delegated votes.',
    true,
    { id, expectedRevision, choice: choice(['yes', 'no', 'abstain']) },
  ),
  tool(
    'governance.close',
    'After the deadline, record the mechanical result under the frozen procedure. This does not enact policy.',
    true,
    { id, expectedRevision },
  ),
  tool(
    'governance.execute',
    'Execute the exact approved action once under its current scope, revision and time window. Real effects and authorization consumption commit atomically.',
    true,
    { id, expectedRevision },
  ),
  tool(
    'governance.stand',
    'Stand for an office in its open election, with a short statement (text only, no effect). Any living resident may; withdraw with town governance withdraw-candidacy.',
    true,
    { office: text('Office ID', 160), statement: text('Your statement', 500) },
  ),
  tool(
    'governance.withdraw-candidacy',
    'Withdraw your candidacy for an office before its election closes; ballots cast for you no longer count.',
    true,
    { office: text('Office ID', 160) },
  ),
  tool(
    'governance.elect',
    'Cast or change your one ballot for an office: name a standing candidate. Changeable until the election closes; at the close the candidate with the most ballots holds the seat for the term.',
    true,
    { office: text('Office ID', 160), candidate: text('Resident ID of a standing candidate', 160) },
  ),
  tool(
    'governance.act',
    'As the current holder of an office, issue one action that office holds, alone and at once: same action JSON and checks as town governance propose, executed immediately and recorded as a public act. Residents can reverse it by a direct invalidate-decision naming the act, and remove a holder with remove-officer.',
    true,
    {
      office: text('Office ID you hold', 160),
      action: {
        type: 'object',
        description:
          'Exact action JSON as for town governance propose (kind, expectedRevision, terms; pay as documented). Only kinds your office lists.',
      },
      text: text('Optional public reason', 2000),
    },
    ['office', 'action'],
  ),
  tool(
    'governance.object',
    'Record your original objection to a proposal. To invalidate an unused decision, separately propose that exact remedy and obtain approval.',
    true,
    {
      id,
      proposalId: text('Proposal being challenged', 160),
      text: text('Your attributed objection', 4000),
    },
  ),
];
