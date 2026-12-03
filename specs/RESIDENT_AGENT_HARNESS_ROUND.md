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

**A. Driver.**

- The driver is split into `residentConversation.ts` (store and open-or-continue decision),
  `residentAgentWake.ts` (the wake loop) and `residentAgentTrace.ts`; `residentAgent.ts` composes
  them and keeps the existing exports.
- A cut-off wake keeps its opening and completed steps. Each completed step is also saved as it
  happens, so a killed runner keeps them too: one more write of the conversation file per tool
  step (about 4 at the median wake and 9 at p90 in the 2026-12-01 run, whose files were
  120–330 KB at the end). A wake whose `schedule_wait` succeeded counts as completed even if the abort arrives in
  that step. A kept wake at the hard limit opens a new conversation next. Conversations already
  on disk continue: no driver or file version change.
- The largest repetition in wake diffs was not records already in the conversation but a fault in
  the diff: a key added in the middle of an object failed the exactness check, and every changed
  top-level value was then sent whole (84 of 190 later wakes). Key order is no longer read as a
  change, and arrays whose items all begin with the same unique string field (signposts' `place`)
  diff by it. On that run's reconstructed contexts this removes 21% of diff characters.
- Records already in the conversation: exact only for world commands (their result lists the
  events committed; a record is sourced from its event) and sent messages (the result is the
  message). That removes a further 8% (30% with the above). Records of any other call are sourced
  from a digest of the request ID that the context does not carry: telling them apart exactly
  needs the worker to put the producing `requestId` on each experience it derives from a request.
  Of what remains, 12% of the diff is records of own world actions taken while a plan was queued
  (plan steps run after the wake), which must stay.
- `self.physiology` and `vitality.body` carry the same satiety and energy values (about 3% of
  diff characters, both copies together); that duplication is in the worker's context and left
  there.
- Reasoning text of finished wakes: option `AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES=drop`
  (default `keep`). `runtime.env.example` holds no resident driver settings, so it is not added
  there; `cli.ts` help does not list it yet.

**D. Runner** (`apps/residents/src/opportunityRunner.ts`):

- One runner, `runResidentOpportunities`, for `run` free mode, the verification modes and the
  daemon. Verification modes keep stopping at the first provider failure (failure policy `stop`)
  and keep their "advance to a pending arrival after each population round" step as a runner option
  (`advanceToPendingArrival`), marked as test orchestration. After a provider failure in `stop` mode
  the clock is no longer advanced by the cadence (verification used to; the daemon did not). A
  driver that throws in verification mode is now recorded as a provider-error line instead of
  ending the process with a stderr message; the exit code is still 1. `run` now stops cleanly on
  SIGINT/SIGTERM (running wakes are aborted, their turns finished or handed back, the report written).
- The daemon hands back and backs off like `run` (defaults: 60 s first wait, doubling to 15 minutes,
  give up after 180 minutes); `stopOnProviderError` (server flag `--stop-on-provider-error`) keeps
  the old stop; it also takes `--concurrency`. Its `opportunities` and `--max-opportunities` now count
  opportunities in which a resident acted, so handed-back turns do not use up the budget. A stop
  that aborts a wake before any call hands that opportunity back.
- Partition mode keeps its own claim loop (remote claimants, grants, leases), but now shares the
  wake (`runResidentWake`), the classification (`finishResidentWake`: the authority hands back a
  provider failure before any call) and the outage bookkeeping (`ProviderOutage`: `partition-daemon`
  waits and claims again instead of exiting). Its clock barrier is stated through the same planner
  argument (pending turns are in flight).
- Rolling pool only on the wake grid. A town without `resident-wake-grid-v1` keeps rounds: there,
  the cadence charged after each round is the only thing that stops a resident from acting twice at
  one instant, and a rolling pool has no round to charge it after. Every town founded from a
  profile has the grid.
- Within the pool, a handed-back wake pauses new starts until a running wake ends without a hand-back;
  if all running wakes end handed back, the run backs off. With concurrency 1 this is the old "fail,
  wait, retry".
- With concurrency above 1, the journal depends on the order in which wakes finish. That was true of
  rounds as well (calls commit in arrival order); the pool adds that who starts next at an instant,
  and what they see, depends on which wake finished first. Runs from the same start can differ from
  each other and from the round version; with concurrency 1 the order is unchanged (tested against
  the round loop, with and without the grid).
- Not changed: the 180 s wake timeout stays a hard abort, with no notice to the resident.

**E. Driver follow-ups** (`residentAgent*.ts`, `conversationRecords.ts`, `opportunityRunner.ts`):

- Records of other own calls. The worker exports `toolCallRecordSource(actorId, requestId)`, the
  `tool-<digest>` source it already gave the record of a call that is not a world command, a
  message or a read of originals; its records, replay and pins are unchanged. The driver wraps the
  `invoke` it hands to `executeResidentAgentTool`, so it learns the request ID of each call the
  town answered, and notes `{ message, toolCallId, source }` for each such call whose result the
  conversation keeps whole: not cut at the size cap, outcome known (not a transport error), data
  not replaced by the town for size. The notes are saved in the conversation file (`heldCalls`,
  optional; files without it match nothing, so no file or driver version change). A note counts
  only while its index still points at that call's result, so a dropped step or a new
  conversation drops it. The noted sources join A's held sources on both sides of the diff;
  plan steps run under requests the runtime makes and stay.
- Measured on the 2026-12-01 run: contexts reconstructed from the 240 traces (190 later wakes,
  additions placed in front, as the old diffs carried no index). Diff characters: 1,392,129 as
  sent, 978,857 with A's rules (−29.7%), 814,100 with this (a further −16.8%; −41.5% in all).
  The traces hold no request IDs, so a `tool-` record counted as held when an answered, uncut
  call of the same capability was made in an earlier wake of the same conversation at the
  record's simulation time, at most one record per call: 190 of 205 new such records matched;
  the other 15 were production and stock acts (plan steps or cut results).
- Not covered: records sourced from a request-derived ID with a domain prefix
  (`materials-<digest>:materials` and the like), made by the same call. They are a further 2.2%
  of A's diff characters; telling them apart exactly needs the worker to state those derivations.
- Soft deadline. `OpenAgentDriver.run` takes an optional `softDeadlineAt` (wall clock, ms since
  the epoch). `runResidentWake` sets it at 80% of the wake timeout (144 s of 180 s;
  `RESIDENT_WAKE_SOFT_DEADLINE_SHARE`), so `run`, the daemon and partition mode all pass it. In
  that run a completion took 3.7 s at the median and 24 s at p99, a closing completion at most
  12 s. When a completed step ends past the deadline, the native driver adds one message
  (`WAKE ENDED (time-limit)`: the wake has used most of its time, so no more tools can run now;
  reply with the handoff) and asks once without tools. The wake is completed
  (`end: 'time-limit'`, trace field `softDeadlineAt`); the conversation keeps it whole, so the
  next wake continues with no cut-off note. A step in progress runs on; the timeout stays the hard
  abort. The OpenCode driver ignores the field. The driver takes an injectable clock (`now`).
- `pnpm residents --help` lists `AIVILIZATION_RESIDENT_REASONING_ACROSS_WAKES` and `--timeout`
  with the soft deadline. `runtime.env.example` still holds no resident driver settings.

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

**B. Tool index and wording** (`apps/residents/src/residentAgentTools.ts`, `commandForms.ts`,
guide sources; prompt `resident-agent-prompt-v12`, Skill `town-resident-skill-v100`):

- The index is three tools instead of `open_category`: `list_tools {area?, search?}` returns one
  line per tool in catalog order, `name(required, optional?: type) — purpose` (the purpose is the
  description's opening sentences, about 160 characters; a tool in the tools array is named only);
  `area` takes an area or a group, `search` matches name, description and group purpose across
  all areas or within one. `describe_tools {names}` returns the full schema of up to 8 tools.
  `call_tool` is unchanged, and a refused call still returns that tool's schema. An area listing is
  0.9k–5.6k characters (the old one 4.1k–18.9k), so reopening is cheap.
- Measured on the 2026-12-01 traces (46 conversations that used the index: 95 area openings and
  their `call_tool` targets): the old index put 769,206 characters into them as recorded (780,839
  on today's catalog). The new one would have put 299,773: the same 95 listings (222,130) plus one
  `describe_tools` per conversation for each distinct tool then run through `call_tool` that is
  not in the new tools array (127 fetches, 77,643). That is 39% of the recorded figure; reopenings
  are counted at full price.
- Everyday set, by rule (stated in the code): every capability called at least 12 times in that
  run, direct or through `call_tool` under any spelling, not counting calls package C made
  unnecessary (`stocks_create`), plus `cognition_list` and `memory_search`, which the system prompt
  names. Entered: `governance_offices`, `orders_read`, `education_apply-exam`,
  `governance_employment`, `governance_elect`, `history_list`, `orders_accept`,
  `governance_status`. Left: `production_create`, `stocks_create`. At the merge three acts of an
  ordinary day were kept although the run called them fewer than 12 times (`education_study`,
  `market_trade`, `messages_read`): a 12-resident run of under two simulated days undercounts
  them. The threshold is 12 rather than 10 to keep the array under its 25k budget (10 adds
  `orders_create` and `orders_pay`, 1.2k): 31 capabilities and four index tools, 24,866
  characters (v11: 21,199).
- Argument notes are only where that run shows an argument still given wrong: `section` of
  `governance_offices` (an office ID put there), `expectedRevision` of `orders_accept`,
  `orders_confirm` and `parcels_send` (left out; it stays required as consent), `evidenceIds` of
  `cognition_update` (IDs the resident cannot see). The six older notes are gone (their arguments
  became optional or showed no failures). A tool name written with `_` for `-`
  (`education_apply_exam`, 3 failures) now finds its tool.
- Wording. Guide sources mark each command once (`⟦town orders read --id ID⟧`, `⟦--flag⟧`, and
  `⟦cli text‖call⟧` where the CLI has an alias of its own, such as `town apps`); `renderGuide`
  keeps the text as written for the CLI and the committed pages, and gives the call the grammar
  (`parseResidentCommand`, `parseCapabilityFlags`) parses it to for the native agent. A value that
  is not a literal of its type (`--quantity 数量`) stays a bare slot. An unparseable marker throws,
  so it cannot ship. Rewritten at source because they did not parse: `town sites estimate` (no such
  command; now `construction plan`), `--beneficiary-kind resident或collective` (now
  `resident/collective`), and a few CLI-only sentences (running a command, `--request-id`, stdin,
  apps aliases), which now have a native-form sentence beside them. `execution.md`, the apps pages
  and the SKILL entry say per driver how to run, look up and retry.
- Context hints and results are converted for the native driver at `residentCliContext` /
  `residentCliResult` (`functionFormText`): a `town` route and the flags of that capability that
  follow, parsed by the grammar; `/ op` for another operation of the same group; a lone flag as its
  argument name. Only worker navigation keys (`…With`, `expandedBy`, `error` and the like) are
  touched; resident text never is. A string with anything that does not convert exactly is left
  whole. `residentCliContext` takes the form explicitly: the native driver passes `function`, the
  `town` CLI and OpenCode pass `command-line`, and the native context drops the CLI `interface`
  and `contract` (the system prompt says the same).
- Changed in the worker, because they could not be converted exactly at the boundary: catalog
  descriptions that named a route without `town` (`governance housing`, `production leave`, …) now
  write the `town` command line; two result notes that embedded a command (`offers list`,
  `parcels list`) now carry it in `readWith` / `collectWith`; and the town reference, which only the
  native agent reads, names its pointers in function form (`[city_observe {"view":"locations"}]`).
  Its version stays `town-reference-v1` (derived text; the prompt bump already opens new
  conversations). Four worker tests asserting reference headings were updated.
- System prompt 6,673 → 6,364 characters: the translation paragraph is gone; the index paragraph
  describes the new tools, and one line says how a call is written.
- `verify-cli.mjs` called `subscriptions follow`, `notifications list/read` and `feed share`, none
  of which any catalog defines; that part is removed, the rest passes unchanged.
- A test fails if the system prompt, the tools, any guide page as `read_guide` returns it, a
  context of a town with every optional feature, or its reference shows a `town` command line or a
  `--flag`.

**After the packages, found by the first attempt at the comparison run.** The provider's key
had stopped working (HTTP 401), and the replacement gateway refused requests without a session
header (HTTP 400). Both times the runner handed the turns back and waited with backoff, which
cannot help.

- A request the provider refused itself (`ChatCompletionError` that is not retryable) is reported
  by the driver as `rejected` with the provider's answer; the runner hands the turn back, starts
  no new wake and ends the run as `provider-rejected` (exit code 1).
- The chat client sends a request's `sessionId` in a configured header
  (`AIVILIZATION_LLM_SESSION_HEADER`, e.g. `x-opencode-session`); the driver gives each
  conversation one stable ID, distinct between towns.

**F. One command tree instead of the tool index** (`apps/residents/src/townCommandTree.ts`,
`residentAgentTools.ts`; prompt `resident-agent-prompt-v13`, Skill unchanged at
`town-resident-skill-v100` because no committed page changed):

- One tool, `town {command?, args?, search?}`, replaces `list_tools`, `describe_tools` and
  `call_tool`; the 31 direct functions and `read_guide` stay. The tree is area → group →
  operation: the areas and groups of the capability index (`CLI_GUIDE_AREAS`), the operations of
  the catalog in catalog order, each capability at exactly one path (its CLI route). A path that
  stops at an area or group lists it; an operation with `args` runs; without `args` it shows its
  usage when it has required arguments and runs when it has none; explicit help always shows
  usage. Listings and usage are plain text in command-help layout (a usage line, an indented
  list, short notes); a run returns exactly what the direct function returns.
- Two area keys were renamed because they were also group names (`production` → `work`,
  `housing` → `land`), so a word names one node.
- Accepted spellings: `orders review`, `orders_review`, `orders.review`, `trade orders review`,
  `town orders review`, any case, `_` or `-` in an operation name, and a capability name that
  differs from the path (`world.observe`, `world.apply_exam`). Help: no command, `help`,
  `--help`, `-h`, before or after a path (`orders help`, `help orders`, `orders review --help`).
  `command` may also be a list of words, and `arguments` is read as `args`. Words after the path
  are parsed by the CLI grammar (`parseCapabilityFlags`), including a first positional ID
  (`stocks read stock-7`); flags and `args` are merged, and an argument given differently in both
  is refused (`conflicting-argument`). An unknown word answers with what was not found, up to
  three nearest names at that level (edit distance or containment) and the listing of the level
  that matched. A refused run answers `error: <code>`, a blank line and the usage. A direct
  function's refusal still returns its schema, as before. Arguments given to an area or group
  are refused with its listing; empty `args` there is a listing.
- A large area lists its groups, each with its purpose and the names of its operations; an area
  of at most 15 operations (money, information, self) lists every operation as the group
  listings would. A group listing gives `name(arguments) — purpose` per operation and
  `name — direct function group_name` for the 31 direct ones. `search` matches path, function
  name, description and the group's Chinese purpose, across the tree or under a path, and prints
  paths. Group and small-area listings end with `guide: read_guide {"page": …}` for each guide
  page that links that group's command page (the command pages and the capability index, which
  link every group, are left out); no other mapping was added.
- Measured on the 2026-12-01 traces (46 conversations used the index: 95 `open_category`
  calls, 320 `call_tool` calls, one of them to a name that resolves to nothing): the original
  index put 769,206 characters into them as recorded; B's design would have put 299,773. The
  tree, opening the group of each tool then run through the index that is not a direct function
  once per conversation (98 group listings, 174,092) plus the usage of operations that need
  explaining (5 fetches of 3 operations, 2,083): 176,175, 23% of the recorded figure and 59% of
  B's. An operation needs its usage when the signature cannot say what to pass: an object
  argument, a list of tool calls or an enum too long to show (27 of 264). The 10 openings of an
  area from which nothing was then run would add 6,646 if each were an area listing. The largest
  group listing is `governance`, 2,887 characters; the largest area listing is `information`,
  1,825 (the largest that lists only groups is `social`, 726); `town {}` is 976.
- The tools array is 33 tools, 22,847 characters (v12: 35 tools, 23,534 by the same measure,
  JSON of the committed snapshot). The system prompt is 6,633 characters (v12: 6,364): its index
  paragraph describes the tree, and one sentence says that a name that is not a direct function
  runs through `town` with the name as the command. The prompt's last section is the top two
  levels of the tree.
- Guide sources: the native-form sentences that named the index (`SKILL.md`, `execution.md`,
  `life/index.md`, the capability index) now name `town`; `town help`, `town find` and `--help`
  convert to `town {}`, `town {"command": GROUP}`, `town {"search": …}` and
  `town {"command": "GROUP OP"}` (`help GROUP OP` when the operation takes no required
  argument). The wording test now covers the tree's own help as well, and also fails on any name
  of a former index tool; the system prompt's description of `town` uses only the JSON form, so
  it is held to the same rule.
- `conversationRecords.ts` reads the capability a `town` call named (`toolCallCapability`).
  `call_tool` is no longer read there: a new prompt digest opens a new conversation.
  `residentDriver.test.ts` pinned the prompt version string and was updated.
- The fake chat provider sends its message through `town`, and `verify-resident-agent.mjs`
  checks that this reached the town as `messages.send`.

**G. Harness robustness** (`packages/llm/src/chatCompletions.ts`, `residentAgentWake.ts`,
`residentAgent.ts`, `residentConversation.ts`). Four gaps an evaluation of the pi agent packages
showed; pi's rules are re-expressed in this code with the source named (MIT), pi is not a
dependency.

- Context overflow. The client marks a failed answer as `contextOverflow` when it is HTTP 413 or
  its body matches a provider's "too large" message (pi-ai `utils/overflow.js`: OpenAI and
  OpenAI-compatible proxies, DeepSeek, Anthropic, Gemini, xAI, Groq, OpenRouter, Together,
  Mistral, Bedrock, llama.cpp, LM Studio, Ollama, MiniMax, Kimi, z.ai, DashScope/Qwen and generic
  `context_length_exceeded` / `too many tokens` / `token limit exceeded`), except HTTP 429 and
  bodies that speak of a rate limit. It is never retried and the driver does not report it as
  `rejected`, so it no longer ends the run.
  - Before the wake's first completed step, while continuing a conversation: the request that
    failed was the saved conversation plus the wake message, so the wake opens a new
    conversation at once (trace `opened: 'context-overflow'`, `overflowed: {id, error}`) from the
    full context, which carries the last handoff, with a note saying why. The resident loses the
    earlier conversation's text, as at compaction, but writes no compaction handoff for it.
  - After a completed step: the wake keeps its steps, as a cut-off wake does, ends `completed`
    (`end: 'context-overflow'`), and the next wake opens a new conversation. No handoff can be
    asked for (that request would be larger still), so the handoff is the one the wake began
    with followed by the wake's last text; the next wake's note says so. The resident loses the
    conversation's text and anything said after the last completed step.
  - A new conversation's opening that is too large has nothing to shed and is still `rejected`.
  - The cut-off note no longer says "above in this conversation" when the next wake opens a new
    conversation (true before this as well, after a kept cut-off at the hard limit).
- A reply that ends with finish reason `length` (or `max_tokens`) runs none of its tool calls:
  each is answered `not-run-reply-cut-at-output-limit` with a sentence asking to send it again,
  shorter. It counts as a step. The client passes `arguments` on unparsed (a cut string reached
  the tool and ran when it happened to parse); `endedAtOutputLimit` names the reasons.
- Retries. The exponential backoff is drawn from its upper half (`base × 2^n × [0.5, 1)`); a
  delay the provider states (`retry-after-ms`, else `retry-after` in seconds) is the earliest
  retry and is stretched by up to 25%; every wait is at most 60 s. `x-should-retry: true`
  retries any status, `false` none. A 5xx with `false` is not retried by the client, but the
  driver reports only a 4xx as `rejected`: a server error is handed back like any other failure
  and does not end the run. The random source and the sleep are injectable; the tests assert
  exact delays.
- Argument coercion: not implemented. Of the 100 failed calls of the 2026-12-01 run, none was a
  value of the wrong JSON type that an unambiguous coercion would have fixed (numeric string for
  a number 0, `"true"`/`"false"` for a boolean 0, a string for an array of strings 0, a
  JSON-encoded string for an object or array 0). The five type or format refusals were a
  non-numeric string as a revision (1), a number out of range (1) and a string refused by its
  enum or length bound (3).

### Review before publishing (2026-12-03)

A review of the whole round found these, now fixed:

- A wake refused for what was sent (a 4xx other than 401, 402, 403 or 404) used to keep the
  conversation as it was, so a conversation holding what the provider refuses was refused again
  in every later wake. Such a conversation is now closed (`compactNext`), with or without the
  wake's completed steps on file, and the next wake opens a new one. A refusal about access
  keeps the conversation.
- Tool-call arguments that are not a JSON object (cut at the output limit, or malformed) are
  kept in the conversation as `{}`; the call is still answered from what the model wrote.
- Named without `args`, an operation that changes something and takes arguments, all optional
  (today `stocks create`), shows its usage and how to run it with none; it used to run.
- An answer about access, payment, rate, quota or concurrency (HTTP 401, 402, 403, 429, or those
  words in the body) is never read as context overflow, whatever else it says.
- `partition-daemon` ends at once as `provider-rejected` (exit code 1) on a refused request, as
  the single-process run does; it used to wait through the outage backoff.
- Two refusals of the short production forms name their commands with `town`, so the native
  agent reads them in function form.

Left as it was: an exception thrown by a driver that is not the provider's (a full disk) is
still reported and handed back as a provider failure. It was so before this round.

## Real runs after the round (2026-12-02)

Free runs, 12 residents founded exactly as the 2026-12-01 town, DeepSeek V4.1 Flash (the same
build, through a different gateway), concurrency 2 per town. One run per column; the numbers
describe these runs only. "Before" is the 2026-12-01 run (240 wakes, concurrency 8). The old index
columns are packages A to E and B (`list_tools`); the tree columns add F and G.

| Measure                                         | Before | Old index, reasoning kept | Tree, reasoning kept | Old index, reasoning dropped | Tree, reasoning dropped |
| ----------------------------------------------- | ------ | ------------------------- | -------------------- | ---------------------------- | ----------------------- |
| Wakes                                           | 240    | 109                       | 109                  | 143                          | 143                     |
| Capability calls that failed                    | 5.9%   | 3.9%                      | 1.1%                 | 7.2%                         | 3.8%                    |
| of which a wrong form or argument               | 2.2%   | 2.4%                      | 0.4%                 | 2.1%                         | 1.1%                    |
| of which refused by the world                   | 3.7%   | 1.5%                      | 0.8%                 | 5.1%                         | 2.7%                    |
| Calls through the index or tree that failed     | 11.9%  | 2.2% (1 of 45)            | 0% (0 of 62)         | 19.6% (11 of 56)             | 3.8% (2 of 53)          |
| Index characters per wake                       | 3,205  | 1,260                     | 698                  | 715                          | 454                     |
| Wakes per finished conversation (mean)          | 5.7    | 5.2                       | 5.8                  | 9.9                          | 8.1                     |
| Tokens a wake adds to its conversation (median) | 6,742  | 5,933                     | 6,253                | 3,705                        | 3,805                   |
| Prompt tokens served from the cache             | 91.5%  | 90.0%                     | 90.0%                | 90.1%                        | 91.1%                   |

- The tree lowered failures in both pairs, mostly wrong forms and arguments. Of the commands
  residents ran through `town`, 87% were written as a spaced path and 13% as an underscore name.
- Dropping the reasoning text of finished wakes lengthened conversations and, in both pairs, came
  with about three times as many calls refused by the world (acting on a state that no longer
  held). The option stays off.
- Conversation life is set by the compaction threshold more than by anything this round removed.
  The tree town with reasoning kept was continued to 240 wakes with the threshold at 160,000 (hard
  limit 220,000): conversations reached 14 wakes and 140k tokens; wrong forms stayed at 0.7% at
  every size; refusals by the world rose in the later phase of the run for small and large
  conversations alike (4.2% and 4.9% in the last 65 wakes; a source ran out); completions were no
  slower (median 6 to 8 s) and 96 to 98% of the prompt came from the cache above 64k. The
  defaults are now 160,000 and 220,000.

## Compaction compared with pi's (2026-12-03)

pi compacts in its coding agent, not in the core (`pi-coding-agent` 1.7.0, `core/compaction`). Past
`window − 16,384` tokens it keeps the most recent 20,000 tokens verbatim and replaces the rest with
a summary from a separate request without cache writes: the conversation serialized as text, tool
results cut to 2,000 characters, reasoning left out, a fixed format for coding work (goal,
progress, decisions, next steps, files read and modified), the previous summary carried forward. A
summary cut at the output limit is discarded.

What our compaction costs, from the traces of five real towns (the 2026-12-01 town and the four of
2026-12-02; threshold 64,000 except the continuation of one; several prompt versions; these runs
only):

| Measure                                  | Wake that opens after compaction (78) | Continuing wake (723) |
| ---------------------------------------- | ------------------------------------- | --------------------- |
| Tool calls per wake                      | 12.3                                  | 6.3                   |
| of which `city_observe`                  | 4.0                                   | 1.0                   |
| Elapsed, median                          | 66 s                                  | 35 s                  |
| Prompt tokens not from the cache, median | 26k                                   | 10k                   |
| Calls with a wrong form or argument      | 0.7%                                  | 0.9%                  |
| Calls refused by the world               | 3.0%                                  | 4.2%                  |

- A resident does not make more mistakes after compaction; they look around again, which costs
  about six calls and doubles the wake.
- The 90 handoffs written at compaction all ended normally (median 1,241 characters, longest
  2,093, against a cap of 4,000); one request for a handoff failed and the earlier handoff was
  used. A guard against a cut handoff is not needed.
- Not taken: the separate summary request (it reads the conversation without the cache and is not
  the resident's own words), the coding format, a model table for thresholds. Already present: a
  size check after every step (the hard limit), reopening on a provider's overflow answer, the
  earlier handoff in view when the next is written.
- Deferred: keeping the last two or three wakes verbatim when a conversation reopens, cut at a wake
  boundary. It aims at the looking-around cost above, and whether it removes it is untested. At
  160,000 a conversation reopens about once in 22 wakes, so that cost is 1 to 2% of all calls,
  and 20,000 kept tokens would shorten a conversation from about 24 wakes to 20. With a model
  whose window forces a threshold near 64,000 it reopens every five or six wakes and the cost is
  near 15% of calls; do it then.
