# governance

## governance housing

```text
town governance housing [flags]
Read current or historical public housing tariffs and upgrade eligibility. Standards are paginated: read all before proposing complete terms. Private rent and physical premises remain separate.
--revision <integer> (optional) min=0 max=9007199254740991 Optional historical policy revision
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance employment

```text
town governance employment [flags]
Read the current or specified public employment revision: exact admission requirements, quotas, ranking and capacities. Occupations are paginated; inspect all pages before proposing complete terms. Use section=applications for your own application status, outcomes and history; do not combine it with revision.
--revision <integer> (optional) min=0 max=9007199254740991 Optional historical policy revision; rules section only
--section <rules|applications> (optional)
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance status

```text
town governance status [flags]
Read the explicit public grant, current procedure, fiscal limits and actual enacted policies. This initial institution is not a claim of unanimous consent.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance list

```text
town governance list [flags]
Browse public proposals. Approval is a procedural fact, not correctness or permission to substitute terms.
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance read

```text
town governance read [flags]
Read original proposal text, exact action and frozen voting procedure. Read votes separately.
--id <string> (required) maxLength=160 Public proposal or objection ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance votes

```text
town governance votes [flags]
Read independently attributed current ballots for a proposal. Earlier changes remain in durable history.
--id <string> (required) maxLength=160 Public proposal or objection ID
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance objections

```text
town governance objections [flags]
Read original objections. An objection alone does not suspend or reverse policy.
--id <string> (required) maxLength=160 Public proposal or objection ID
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance propose

```text
town governance propose [flags]
Propose exact set-tax/set-budget/set-subsidy/set-procedure terms and expectedRevision, invalidate-decision with proposalId/expectedRevision/reason, enabled set-housing with complete terms from town governance housing, enabled set-employment with complete terms from town governance employment, enabled set-relief (axis, below, amount; amount 0 is off) paid from the treasury at each daily boundary, enabled set-transit (fare, headwayMinutes, seats, speedFactor, costPerDeparture within the bounds town transit departures shows), enabled set-services (complete wagesPerHour for every public occupation and care feePerHour, publicShare, capacityPerHour), enabled set-logistics (complete parcel terms: standard and express each baseFee, feePerMinute, feePerUnit, speedFactor, dailyCapacityUnits, plus holdingMs; expectedRevision from enacted.logistics in town governance status), enabled pay: one whole payment of existing public money, or, where offices are enabled, set-bank, set-immigration, remove-officer (officeId, holderId, reason) and invalidate-decision naming an office act (a judge ruling included); where a court is enabled, set-courts (terms: filingFee, maxOrderedPayment, pendingLimitMs, docketCapacity). Read town governance status for scope and public account balances; residents cannot create public jurisdiction.
--id <string> (required) maxLength=160 Public proposal or objection ID
--text <string> (required) maxLength=4000 Your original reason
--action <object> (required) Exact action JSON: kind, expectedRevision, terms; invalidation uses proposalId/reason; pay uses source ({"kind":"treasury"} or {"kind":"budget","service":S}), recipient ({"kind":"resident"|"enterprise"|"common-account","id":ID} or a public account), amount and purpose, without expectedRevision. No actor, authority or formula fields.
--closes-at <integer> (required) min=0 max=9007199254740991 Absolute simulation voting deadline
--expected-procedure-revision <integer> (required) min=0 max=9007199254740991 Current public procedure revision
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance vote

```text
town governance vote [flags]
Personally cast yes/no/abstain on the exact frozen proposal. No implied or delegated votes.
--id <string> (required) maxLength=160 Public proposal or objection ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Exact observed proposal revision
--choice <yes|no|abstain> (required)
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance close

```text
town governance close [flags]
After the deadline, record the mechanical result under the frozen procedure. This does not enact policy.
--id <string> (required) maxLength=160 Public proposal or objection ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Exact observed proposal revision
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance withdraw

```text
town governance withdraw [flags]
The author may abandon a proposal before voting closes; originals and ballots remain recorded.
--id <string> (required) maxLength=160 Public proposal or objection ID
--expected-revision <integer> (optional) min=0 max=9007199254740991 Revision you read; left out: as it now stands, for your own proposal
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance execute

```text
town governance execute [flags]
Execute the exact approved action once under its current scope, revision and time window. Real effects and authorization consumption commit atomically.
--id <string> (required) maxLength=160 Public proposal or objection ID
--expected-revision <integer> (required) min=0 max=9007199254740991 Exact observed proposal revision
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance offices

```text
town governance offices [flags]
Where enabled (public-offices-v1): the elected public offices, each seat with its powers, term, salary, holder and term end, when its election closes, how many stand and your own ballot, and the latest office acts. section=candidates pages each seat's candidates and statements (office: one seat); section=acts pages every office act.
--section <seats|candidates|acts> (optional)
--office <string> (optional) maxLength=160 Office ID (section=candidates; left out: every seat)
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance stand

```text
town governance stand [flags]
Stand for an office in its open election, with a short statement (text only, no effect). Any living resident may; withdraw with town governance withdraw-candidacy.
--office <string> (required) maxLength=160 Office ID
--statement <string> (required) maxLength=500 Your statement
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance withdraw-candidacy

```text
town governance withdraw-candidacy [flags]
Withdraw your candidacy for an office before its election closes; ballots cast for you no longer count.
--office <string> (required) maxLength=160 Office ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance elect

```text
town governance elect [flags]
Cast or change your one ballot for an office: name a standing candidate. Changeable until the election closes; at the close the candidate with the most ballots holds the seat for the term.
--office <string> (required) maxLength=160 Office ID
--candidate <string> (required) maxLength=160 Resident ID of a standing candidate
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance act

```text
town governance act [flags]
As the current holder of an office, issue one action that office holds, alone and at once: same action JSON and checks as town governance propose, executed immediately and recorded as a public act. Residents can reverse it by a direct invalidate-decision naming the act, and remove a holder with remove-officer.
--office <string> (required) maxLength=160 Office ID you hold
--action <object> (required) Exact action JSON as for town governance propose (kind, expectedRevision, terms; pay as documented). Only kinds your office lists.
--text <string> (optional) maxLength=2000 Optional public reason
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## governance object

```text
town governance object [flags]
Record your original objection to a proposal. To invalidate an unused decision, separately propose that exact remedy and obtain approval.
--id <string> (required) maxLength=160 Public proposal or objection ID
--proposal-id <string> (required) maxLength=160 Proposal being challenged
--text <string> (required) maxLength=4000 Your attributed objection
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
