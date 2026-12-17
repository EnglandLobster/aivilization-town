# CIVILIZATION_V1 — federation, envelopes and inter-town trade (W5 block Ⅰ)

Evidence class of everything below: **scripted fixture** (`apps/worker/src/civilization/federation.test.ts`,
`apps/worker/src/openSociety/banking/capitalDistribution.test.ts`). Nothing here has run in a real
town or with a model; no scale claim.

Frozen at Wave 0 (read the code, not this page): the 7 W5 keys (all default-off), the 13 operation
names, the 16 event types, the 9 envelope kinds and the founding checks CF1–CF6
(`apps/worker/src/openSociety/w5Seams.test.ts` pins them).

## 1. What block Ⅰ implements

| Key                            | Where                                                                                                                                              | What it does                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `civilization-federation-v1`   | `apps/worker/src/civilization/`                                                                                                                    | The coordinator: 1 h conservative epochs, the hash-chained ledger, recovery, `civ status` / `civ verify` |
| `inter-town-trade-v1`          | `commerce/interTown/contract.ts`, `world/handlers/{federation,interTownTrade}.ts`, `world/interTownTradeApplier.ts`, `worker/openSociety/trade/**` | 7 operations, 7 envelope kinds, 11 event types, the ship-by cadence                                      |
| `bank-capital-distribution-v1` | `credit/commercialBank/distribution.ts`, `world/handlers/banking.ts`                                                                               | A dividend only out of retained earnings, still meeting BC3                                              |

## 2. The coordinator (D1–D4)

Per epoch `(T, T+E]` (E = `epochMs`, 1 h in civ-v5), every town at once (CF1 makes them independent within an epoch; since 2026-12-12, before that one after another), readings and the ledger in ascending town id:

0. **Opening sweep**: read every town's committed outbox after its cursor. An act committed at
   exactly `T` before the epoch opens is due no earlier than `T+E`, so it is delivered this epoch.
   A free-mode wake due at `T` can commit at `T` after this sweep, while the clock is still `T`; its
   minimum-latency send is due at the closing boundary `T+E` and handled there.
1. **Deliveries**: for each envelope with `deliverAt ∈ (T, T+E)`, in `(deliverAt, fromTown,
channelSeq)` order: `runUntil(deliverAt)`, then `receive` (one `system` commit). Then
   `runUntil(T+E)`. Envelopes due at exactly `T+E` — already in the ledger or committed late at `T`
   during the epoch — are delivered after every town reaches `T+E`, in delivery order, before the
   barrier sweep.
2. **Barrier**: sweep the outboxes again; every envelope must be due after `T+E`
   (`civ:delivery-overrun`, CV5b), except the closing-boundary `T+E` envelopes just delivered.
   Append to the ledger in `(sentAt, fromTown, channelSeq)` order, idempotently by envelope id.
   Boundary receipts' replies committed at `T+E` are swept with them, as in the ordinary path.
3. **Checkpoint**: CV1–CV3 over the towns' readings and the ledger's custody; a failure throws
   `civ:conservation:<invariant>:<detail>` and no checkpoint is written. Otherwise one `epoch`
   record: each town's world sequence, chain head, outbox cursor, present population; the custody.

The coordinator holds no town state and has no resident identity (CA4): it only calls `runUntil`,
`receive`, `committedOutbox` and `reading`. **Recovery** (`recoverCivCoordinator`) starts at the
last checkpoint's epoch + 1 with its cursors; outboxes are rescanned (the ledger appends by id) and a
town refuses an envelope it already received by name (`civ-envelope-duplicate`), which the loop
counts as delivered. The fixture crashes a town inside an epoch, reopens the file-backed ledger and
ends byte-identical to the uninterrupted run.

**Ledger** (`civilization-ledger-v1`): JSONL, each record `hash = digest(record without hash)`,
linked from `genesis:<civilization definition digest>`; opening a broken file is refused
(`civ-ledger-corrupt:…`). `civ verify` also checks each envelope's latency (≥ one epoch), each
checkpoint's custody against the fold of the records before it, and the ledger against each town's
own journal (CV5a: the ledger is rebuildable from the towns).

**Custody fold** (`economy/interTown/custody.ts`, read as of the view's last checkpoint): an
acceptance puts its escrow in custody when sent; a settlement, refusal or default takes it out when
delivered. A shipment is in transit from dispatch to delivery.

## 3. Envelopes (`civ-envelope-v1`)

Id `<civ>:<from>><to>:<channelSeq>`. **`channelSeq` is the world sequence of the fact that carries
the envelope** (block Ⅰ/Ⅱ convention): strictly increasing in the sending town, so unique per
channel without a shared counter; a fact sending to several towns uses the same seq on each
channel. Receivers keep a low watermark plus a sparse set per sending town in their own state
(CA3), in addition to the runtime's request-id check.

| Kind                    | Sent by                                        | Payload                                                                                              | Latency                                   |
| ----------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `trade.offer`           | seller town, `trade.offer`                     | `{ offer }`                                                                                          | `messageLatencyMs`                        |
| `trade.offer-withdrawn` | seller town, `trade.withdraw`                  | `{ offerId, sellerId }`                                                                              | message                                   |
| `trade.accept`          | buyer town, `trade.accept`                     | `{ contract, escrowCents }`                                                                          | message                                   |
| `trade.refused`         | seller town, on an acceptance it cannot honour | `{ contractId, offerId, buyerId, amountCents, reason }`                                              | message                                   |
| `trade.shipment`        | seller town, `trade.ship`                      | `{ contractId, shipmentId, sellerId, buyerId, commodity, quantity, weightKg, departsAt, arrivesAt }` | next freight departure + distance / speed |
| `trade.settlement`      | buyer town, on arrival                         | `{ contractId, sellerId, amountCents }`                                                              | message                                   |
| `trade.default`         | seller town, ship-by cadence                   | `{ contractId, buyerId, amountCents, shipBy }`                                                       | message                                   |

## 4. Inter-town trade (D7, D8)

- **Offer**: whole units, integer unit price, `shipWithinHours`, to every neighbour (or the listed
  ones, each needing a line). A good must have a unit weight (port table first, else the trade
  clause's optional `unitWeightsKg`) or it is `trade:commodity-unweighable`. No matching, pricing or
  whitelist.
- **Accept** (buyer town): the whole escrow `quantity × unitPriceCents` leaves the buyer's cash and
  the town's money supply (CA1). `shipBy = acceptance delivered at seller + shipWithin`. One offer is
  taken whole by one buyer (v1); a second buyer in the same town is `trade:offer-taken`.
- **Seller town receives the acceptance**: an open, matching offer becomes a contract; a withdrawn,
  taken, expired or mismatched one is refused and a `trade.refused` returns the escrow.
- **Ship**: the seller, standing at the town's freight station, with the goods and the freight
  cash, before `shipBy`, within the line's daily capacity **in this direction** (a town cannot see
  its neighbour's dispatches). Freight = weight × km × yuan/kg·km, paid to the outside carrier
  (BoP v5 services, `world`).
- **Arrival** (buyer town): goods to the buyer at the buyer town's freight station; the same fact
  sends the settlement. **Settlement** (seller town): escrow to the seller.
- **Default**: at each midnight the seller town defaults every contract still unshipped past
  `shipBy`; the `trade.default` envelope refunds the buyer.

Named refusals (append-only `INTER_TOWN_TRADE_REFUSAL_REASONS`): `trade:offer-unknown`,
`trade:offer-withdrawn`, `trade:offer-taken`, `trade:offer-expired`, `trade:not-the-seller`,
`trade:not-the-buyer`, `trade:escrow-insufficient`, `trade:over-capacity`,
`trade:already-dispatched`, `trade:not-at-freight-station`, `trade:stock-short`,
`trade:deadline-passed`, `trade:route-unknown`, `trade:commodity-unweighable`,
`trade:freight-unaffordable`, `trade:payload`.

**State**: one `interTownTrade` sidecar per trading town (founded empty, carrying a copy of the
town's federation clause so receipts and cadences read only their own state): own offers, the board,
contracts by side, refused acceptances, receipt watermarks, freight used by `<route>:<service day>`,
cumulative flows by neighbour (its side of CV3), freight paid.

## 5. Conservation (CV1–CV3), BoP v5 and v7

- **CV1** `Σ M0 + escrow + travel = Σ opening M0 + Σ world` to the cent; the world term comes from
  BoP v5 (`interTownTradeBopV5Flows`: prices, refunds and settlements are `goods` with
  `town:<id>`, freight is `services` with `world`).
- **CV2** per commodity `Σ stock + transit = Σ opening + Σ local net` (no loss on the line in v1).
- **CV3** per ordered pair: seller's dispatches = buyer's arrivals + transit; buyer's escrow paid −
  refunds = seller's settlements + escrow. At a quiet ledger A's net export is B's net import.
- **v7**: every trade fact translates to `federation` / `inter-town-*` facts naming the counterpart
  town; a malformed payload stays counted as untranslated.

## 6. `bank-capital-distribution-v1` (RFC W5 §7.2)

`decideBankDistribution`: (a) dividend ≤ retained earnings = equity − paid-in capital, else
`bank:distribution-exceeds-retained-earnings`; (b) the ledger after still meets both BC3 floors;
(c) not in resolution, no uncleared recorded reserve shortfall. With the key on, an officer's
`bank.statement` / `bank.sheet` carry `distributableCents`. Key off: W4 unchanged (`w4BankingReplay`
passes byte for byte); the fixture also reproduces the old hole (a loan-free bank pays out its whole
2,000,000-yuan capital) with the key off.

## 7. W5.F: the `civ` commands over real towns

- `civ init --root CIV_DIR --preset civilization-2024-v5 [--count 150|300] [--seed S]` founds the
  three members under `towns/<townId>/` through `init`'s own founding path (member definition, the
  county commerce bundle, the county-v3 defaults: life, vitality, reply wake, appointments, social
  need) with all seven W5 keys, then writes `civilization.json`. CF1–CF6 failures and an existing
  civilization are refused by name.
- `civ run --root CIV_DIR --hours H --mode clock|free` resumes from the ledger's last checkpoint
  and runs whole epochs. Each town is an `openSocietyTownHandle` (`civilization/townHandle.ts`):
  clock, mail, committed outbox (read from the journal index, not the whole file) and the barrier
  reading. `--mode clock` advances with no resident wakes; `--mode free` runs every wake due before
  each epoch's end through the `run` driver (continuous free mode), all towns at once, sharing the
  process's model gateway (one slot pool).
- The barrier reading of a real town reports its inter-town boundary: M0 now and at founding, with
  `world` = the M0 change no town counterparty explains (ports, the authority, freight and fares);
  per traded commodity the net inter-town movement. CV1 and CV2 therefore check exactly the
  inter-town part (money and goods leaving towns equal the ledger's escrow, travel and transit);
  each town's own production, consumption and port trade stay in its own identities. CV3 reads the
  trade sidecar's per-counterparty flows.
- `verify:civ` runs the moats, then the compiled CLI: init, a refused second init, 24 + 2 epochs
  with resume, status and verify, each member `verify-journal`, and a tampered ledger refused.
- Evidence: scripted and the compiled CLI in clock mode. No model has run a civilization yet.

Still open: pickup stock at the freight station (goods go to the buyer's inventory at arrival);
trade in an enterprise's name; per-key R1–R5 removal drills (R2/R3 are pinned by `w5Seams`).
