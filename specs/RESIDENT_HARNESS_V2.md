# Resident harness v2: self, one tool entry, person pages, reply wakes (2026-12-11)

Root-cause rework of the native resident's brain harness (`resident-agent-prompt-v18`,
`open-capabilities-v93`/`v94`), agreed with the owner after the W3 (150 residents, 48 h) and W4
(500 residents, 48 h) free runs. Evidence class of this change: mechanism and scripted tests; no
free run has been made with it yet.

## Invariant

What a resident needs to be themselves is never only behind a pointer
(`resourcePrincipalsWith: "principals_list"`) and never only in a diff. At the same time the
system prompt and the tools array are byte-identical for every resident of a town (the provider
cache), and a sent message is never rewritten.

## Evidence

- W4 metro soak, `agent/mtv4-r00131` and `mtv4-r00133` (the two commercial-bank presidents): first
  user message 50,391 / 49,936 characters, of which about 22,000 were a per-resident English list
  of 142 feature operations; `self` said `"job": null`, `resourcePrincipalsWith:
"principals_list"`, `energy: 92.00000000000045`. Neither learnt they ran a bank; both went to
  apply for an ordinary public job.
- W3 county soak baseline: tool failure 9.7% (`town feature` without the prefix failed 6 of 9);
  queries 50% of requests, decisions 17%; speech 0.8% of tool calls (36 / 4,485); notebook pages
  about a named person 3 / 358; mean input per wake 350k tokens, 90.5% from the cache.

## Module 1: three layers of self

- `resident-standing-v1` (`apps/worker/src/openSociety/standing/residentStanding.ts`): a read
  model of committed facts in every resident's own context (`standing`): time, place, home, body and
  money rounded, job and employer, household and acquaintances by name, and every role (public
  seat, district office, commercial-bank seat, charter grant, enterprise owned) with what it
  governs, since which day and its `town` groups. The same rule answers `town mine` (`city.mine`)
  and names a role's holders in a refusal.
- The adapter (`apps/residents/src/residentAgentBrief.ts`) renders it, without a model: an identity
  brief once per conversation after the shared prefix (system prompt, tools, town reference); a full
  status header leading every wake message (never a diff), at most five role lines and "另有 N 项：
  town mine"; role, job and household changes as lines of their own in "what changed".
- Wake messages have three parts: (1) who you are now, (2) why you woke (with person cards and the
  reply-wake note), (3) what changed (standing changes first, then the context diff).
- The native agent's context drops `features` (the operation list) and floating-point residue;
  the `town` CLI and the OpenCode driver keep their context as before.
- `county-v3` and `metro-v4` founded with `init` already default to `--life --vitality` (readable
  time, nearby) since W4.F; they now also default to `--reply-wake`.

## Module 2: one tool entry

- The town's mechanism operations are groups of the one tree (`apps/worker/src/openSociety/
featureGroups.ts`): banking, credit, justice, enterprise, civic, infrastructure, realty, commons,
  craft, commerce, network, family, welfare, migration. Keys never collide with an area or group.
  `town banking` lists the enabled ones; an operation runs by its exact name (`ledger.statement`),
  its words (`ledger statement`), or group and name; an exact name of this town wins over a static
  `group.operation` alias. `town feature …` keeps working as an alias.
- The town reference lists the groups in force, one line each (`MECHANISMS`), shared by the town.
- Gates are read from each operation's own description ("As the sitting judge, …") and labelled
  ("需要：在任法官"); gated operations are listed, not hidden. A refusal for a missing role adds
  `requires` and the current `holders`. A miss names the three nearest operations, mechanisms
  included.
- `market_compare` (311 calls the long way in W3) and `business_apply-job` (175) are direct tools.

## Module 3: person pages and facts

- `person-cards-v1` (`standing/personCards.ts`): for whoever caused the wake, unread senders, the
  other party of a pending decision, and people here with a page (people here without one only with
  facts), at most five: the resident's own page `person-<id>` (their words, cut at 400 characters
  and marked) and a mechanical list of up to five recent facts between the two plus the encounter
  count. Nothing is generated, summarized or scored. Keys use `person-` (the notebook key grammar
  has no `/`); the scheme reserves `place-`, `enterprise-`, `org-`.
- `nearby.look` and `messages.read` add the caller's own pages about the people they name.
- The conversation records the cards it showed (`deliveredCards`); an unchanged card is counted,
  not repeated; a new conversation starts empty, and the page stays in the notebook.
- Before a conversation closes, one notebook-only step (only `cognition_update` runs) precedes the
  handoff. Nobody reads another resident's pages (tested).

## Module 4: reply wakes

- `reply-wake-v1` (`interrupts/replyWake.ts`, terms `TOWN_REPLY_WAKE`, flag `--reply-wake`, needs
  `--life`): an awake listener spoken to face to face gets a wake of at most 3 calls, appended to
  their conversation, after the words take their time (0.6 s a character, at least a minute,
  aligned to the wake grid), so talk always moves the clock. Not answering is legal.
- Held for the next ordinary wake, never lost, with the speaker told "对方现在没空，稍后会听到":
  speech to more than 2 people, a fifth line from one speaker within an hour, more than 4 reply
  wakes in a simulated hour (fuse), or a spent daily allowance (12 steps, 36 for a role holder). A
  speaker on the listener's interrupt-filter exception list passes the allowance. Public posts
  never wake.
- Brain cost: wake ledger lines carry the reason and tokens; the panel adds wakes by reason and
  reply wakes' mean input tokens; the report adds wake shares, lines per conversation (median, p99),
  reply-wake calls and held lines by reason (`socialWakeReport`).

## Compatibility

- The prompt (v18) and the catalog (`city.mine`) changed: every saved conversation reopens once.
  Contexts now carry `standing` and `personCards` in every town (a harness change, not a feature);
  older towns keep their manifests and rules. Reply wakes are founding-time only.
- The tools array grew by two direct functions; the catalog by one read.

## Limits

- Not run on a provider yet; the numbers above are the baseline to compare against.
- Speech costs the listener's time before answering; the speaker's own body is not blocked.
- Debt in the header counts the public town bank only; commercial-bank loans are read on demand.
- A district office is labelled by district ID; household is the household registry only.
