# Resident agent harness and tools: audit and round of work (2026-12-02)

What the native resident agent (`resident-agent-v2`, `apps/residents/src/residentAgent*.ts`) and
the capability surface look like after two real runs, what is wrong, and the work that follows.
The skeleton is kept: one continuing conversation per resident, append-only, a static tools array,
identity from the token, a diff per wake, a handoff at compaction, a trace per wake.

## Evidence

Two real runs of the current driver, 12 residents, one model. Evidence class: free runs; the
numbers describe these runs only.

| Measure                                          | 2026-12-01 run (240 wakes)        | 2026-11-30 run (125 wakes) |
| ------------------------------------------------ | --------------------------------- | -------------------------- |
| Tool calls / failed                              | 1,789 / 100 (5.6%)                | 618 / 16 (2.6%)            |
| Prompt tokens served from the provider cache     | 91.5%                             | 91.3%                      |
| Steps per wake, median / p90                     | 5 / 10                            | 3 / 8                      |
| Wall-clock seconds per wake, median / p90 / max  | 26 / 64 / 156                     | 17 / 50 / 180              |
| Wakes that ended in a provider error or timeout  | 0                                 | 33 (32 `fetch failed`)     |
| Wakes per conversation before compaction, median | 5                                 | —                          |
| Opening of a conversation, prompt tokens         | 14.5k first, 18k after compaction | —                          |

From the 2026-12-01 run:

- `call_tool` is the second most used tool (320 calls, 18%) and fails 12% of the time; inline tools
  fail about 4%. Most called through it: `governance_offices` 36, `orders_read` 36,
  `governance_elect` 16, `education_apply-exam` 16, `governance_employment` 16, `history_list` 14,
  `orders_accept` 13, `governance_status` 12, `orders_create` 11, `orders_pay` 10.
- `open_category` is 27% of all tool output characters (95 calls, 8,096 characters each on
  average); 11 of 45 conversations opened the same area twice.
- `production_gather` failed 15 of 50 times. It takes nine required arguments (an order ID the
  caller invents, stock ID, stock revision, source ID, source revision, quantity, product name,
  description, workers), after `sources_list`, `stocks_create` and `stocks_read`, and before
  `production_read`, `production_start` and `stocks_withdraw`.
- The catalog has 264 capabilities in 38 groups; 90 require a revision argument.
- 31 of the 100 failures are three known ones: `no-town-price-record-for-section` 13,
  `public-office-not-found` 9, `plan-step-not-plannable:stocks_create` 9.
- A later wake's message is 6,491 characters at the median; 54% of the diff characters are under
  `memories`, mostly records of what the resident did in the previous wake, which the conversation
  already holds.
- Reasoning text is 26% of the characters in the saved conversations.
- A capability has three names: `world.observe`, `town city observe`, `city_observe`. The guide,
  the context and some results use the command-line form, and the system prompt spends a paragraph
  on translating it.

From the code:

- A wake cut off by a timeout or a provider error drops all of its messages, including tool calls
  that took effect; the next wake is told only how many calls reached the town.
- Four loops decide who wakes and run them (`cli.ts` concurrent rounds, `cli.ts` verification,
  `daemon.ts`, `partitionExecution.ts`), with different failure handling: the concurrent CLI loop
  hands a failed turn back and backs off; the daemon runs one resident at a time and exits on the
  first provider error.
- Concurrency is by rounds: a round starts up to N residents and waits for the slowest.
- The driver's `run` is one closure of about 300 lines holding the conversation lifecycle, the tool
  loop, compaction, persistence and the trace.

## Work

Order by return. Packages A, C and D have disjoint files and run in parallel; B follows C.

- **A. Driver** (`residentAgent*.ts`, `contextDiff.ts`). Split `run` into a conversation store, the
  wake loop and the trace writer, with no behaviour change. Then: a cut-off wake keeps its completed
  steps (every assistant message whose tool calls all have results) and drops only the unfinished
  one; a wake's diff does not repeat what the conversation already holds; reasoning text of finished
  wakes can be left out of the saved conversation, as an option that is off until a real run
  compares the two.
- **C. Capabilities** (`apps/worker/src/openSociety`). Everyday acts state an intent in one call:
  arguments the system can fill mechanically (IDs, current revisions of the caller's own resources,
  the caller as the only worker, a name taken from the source) become optional, on the existing
  capabilities rather than as new ones where that works. A revision stays required where it is
  consent to someone else's exact terms. Fix the three known failures.
- **D. Runner** (`cli.ts`, `daemon.ts`, partition files). One opportunity runner for every entry
  point: a rolling pool instead of rounds, one failure policy (hand back, back off, outage limit).
- **B. Tool index and wording** (`residentAgentTools.ts`, prompt, guide sources). The index returns
  names and one-line purposes; a schema is fetched per tool. The everyday set is chosen again from
  the 2026-12-01 calls and C's changes. The guide, context hints and results are rendered in
  function form for the native driver. One prompt version bump for the round.

Then the same 12-resident real run is repeated and three numbers compared: wakes per conversation,
tool failure rate, prompt tokens per wake.

## Revisions at execution

(Each package records here what it changed from this plan and why.)

### C. Capabilities

The three known failures:

- `no-town-price-record-for-section`: residents asked `city observe --view market --section GOOD`
  for goods nobody had sold between residents yet. The fact is an empty record, not an error: the
  view now returns the empty record, the outside's quote for that good, and the goods that have a
  record.
- `public-office-not-found`: all nine were `governance offices --section candidates` without
  `--office`. Without an office the section now lists every seat's candidates. An office the town
  does not have is refused naming the offices it has, here and in stand, withdraw-candidacy, elect
  and act.
- `plan-step-not-plannable:stocks_create` and `:education_apply-exam`: `schedule plan` holds a
  resident's own bodily and personal-resource acts, and both fit that purpose. They stay outside
  the plannable set because the set is fixed per policy version, and moving the founding profile
  to a new version would change the pinned v0 founding manifest (`v0FoundingGolden.test.ts`,
  `TOWN_FEATURES` in `v0TablePins.test.ts`), which needs the owner's agreement. The need for
  `stocks create` in a plan is gone, because `production gather` and `stocks deposit` now make the
  stock. A refused step now names the plannable set in the form it was written, and for
  `stocks create` it says gather and deposit make the stock.

Everyday acts, as planned, on the existing capabilities. No new capability, so no flag. One
optional argument was added: `forSeconds` on `production gather` and `production create` starts
the caller's own work on the new batch in the same call. Each step (create-stock, the batch,
start-production) is still its own event in the same commit, and a refused step refuses the whole
call. Gathering wood was `sources list`, `stocks create`, `stocks read`, `production gather` (nine
arguments), `production read`, `production start`, `stocks withdraw`. It is now
`production gather --source-id S --quantity N --for-seconds T`, then
`stocks withdraw --items '{"Wood":N}'` once the work is done. Results carry `filled`, which names
every argument the system filled and any stock it made. Two existing tests asserted that
`workers` was required (`extraction.test.ts`, `residentCli.test.ts`), and they were changed to the
new contract. Every other existing test passes unchanged.

Revisions: one table (`CURRENT_REVISIONS` in `apps/worker/src/openSociety/mechanicalArguments.ts`)
drives both the schema (`withOptionalRevisions`) and the filling (`withCurrentRevisions`, called
by the runtime for every call and by the production chain for each step). A revision is filled
only when the caller controls the resource in person. A resource someone else controls is refused
with `expectedRevision-required: …`, and a missing resource is left for the capability to report.
`currentRevisions.test.ts` pins the kept list.

Optional, absent meaning the current revision (51 capabilities): `housing lower`,
`housing leave`; `production gather` (stock and source), `create`, `start`, `leave`, `cancel`;
`stocks deposit`, `configure`, `settle`, `close`, `offer`, `cancel-offer` (revision and control
version); `construction start`, `leave`, `cancel`, `finish`; `premises configure`, `close`,
`reopen`, `offer`, `cancel-offer`; `materials reserve`, `withdraw`; `registers configure`,
`nominate`; `programs revise`, `disable`, `cancel`; `mandates revoke`; `resources offer`, `cancel`,
`manage`; `collectives withdraw`, `leave`; `files update`, `delete`; `groups withdraw-request`,
`withdraw-invitation`, `transfer`, `close`, `leave`; `proposals revise`, `withdraw`;
`offers withdraw`; `payments cancel`; `governance withdraw`; `life stop-rest`, `stop-study`,
`stop-work`, `business claim-wage`. A source's revision is filled because a source is nobody's
offer. A batch's revision is filled for a listed worker because its terms are fixed when it is
made.

Kept required (43 arguments on 40 capabilities):

| Capability                                                                                            | Argument                                 | Why it stays                                     |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------ |
| governance propose                                                                                    | expectedProcedureRevision                | the public procedure the proposal is made under  |
| governance vote                                                                                       | expectedRevision                         | a ballot on the exact proposal read              |
| governance close                                                                                      | expectedRevision                         | closes a public proposal others vote on          |
| governance execute                                                                                    | expectedRevision                         | executes the exact approved action               |
| courts rule                                                                                           | expectedRevision                         | rules on the case as read, evidence included     |
| stocks accept                                                                                         | expectedRevision, expectedControlVersion | accepts a handover on its exact terms            |
| construction create                                                                                   | expectedSiteRevision                     | public land under its rule                       |
| premises accept                                                                                       | expectedRevision, expectedControlVersion | accepts a handover on its exact terms            |
| premises collect-salvage                                                                              | expectedRevision                         | remains another controller authorized            |
| registers accept                                                                                      | expectedRevision                         | accepts a nominated ownership                    |
| records put, delete                                                                                   | expectedRevision                         | a shared entry others may have written           |
| programs check, run                                                                                   | expectedRevision                         | the exact version principals authorized          |
| mandates grant                                                                                        | programRevision                          | authorizes an exact program version              |
| programs schedule                                                                                     | programRevision                          | runs an exact program version                    |
| resources accept                                                                                      | expectedRevision, expectedControlVersion | accepts a handover on its exact terms            |
| collectives respond, join                                                                             | expectedRevision                         | consent to the exact charter or amendment        |
| collectives propose                                                                                   | expectedVersion                          | the charter authority the decision is made under |
| collectives vote, decide, execute                                                                     | expectedRevision                         | the exact decision and its ballots               |
| funds contribute                                                                                      | expectedRevision                         | pays into an account others control              |
| groups accept, reject                                                                                 | expectedRevision                         | answers the exact invitation or application      |
| proposals respond                                                                                     | expectedRevision                         | consent to the exact terms                       |
| orders create                                                                                         | offerRevision                            | buys on the exact offer terms                    |
| orders accept, pay, confirm, cancel, deliver, dispute, refund, propose-settlement, respond-settlement | expectedRevision                         | money, goods or consent against the exact order  |
| payments pay                                                                                          | expectedRevision                         | pays the exact request                           |
| deposits release, settle                                                                              | expectedRevision                         | moves held money to someone                      |

Kept where one might expect optional: `groups reject` and `orders cancel`, because each answers
or ends something another person is party to; `records put/delete`, because a register entry can
be written by other editors; `programs check`, because it rehearses the exact version a run
needs; `governance close`, because anyone may close and the ballots belong to others.
