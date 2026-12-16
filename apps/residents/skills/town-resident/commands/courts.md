# courts

## courts file

```text
town courts file [flags]
File a case about an order, deposit or payment request you are a party to, against the other party (name respondentId when a payment request has several payers). You pay the filing fee to the treasury now. Your claim and the remedy you seek are your own words; the case links the real record. One open case per record; refused when the docket is full. Only a town with the public court (town-courts-v1); a generation-2 town refuses this and uses the appeal tool action=file on an agreement/obligation (or against a resident with cite).
--record-kind <order|deposit|payment-request> (required)
--record-id <string> (required) maxLength=96 The order, deposit or payment request ID
--respondent-id <string> (optional) maxLength=96 The other party (only needed for a payment request with several payers)
--claim <string> (required) maxLength=2000 What happened, in your words
--remedy-sought <string> (required) maxLength=500 What you ask the judge to order
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## courts answer

```text
town courts answer [flags]
As the respondent, answer a pending case once, in your own words. A generation-2 town refuses this: use the appeal tool action=answer with ref (C-id) and text.
--id <string> (required) maxLength=40 Case ID (case-N)
--text <string> (required) maxLength=2000 Your answer
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## courts rule

```text
town courts rule [flags]
As the elected judge, rule on a pending case you are not a party to, at its exact revision: dismiss; escrow (of what the order or deposit holds now, toClaimant to the filer and the rest to the other party); or payment (payer pays the other party up to amount, at most the court maximum, from what they have; the rest is recorded as shortfall, not owed). Executed at once as a public office act; residents can reverse it by a direct invalidate-decision naming the act (money moved stays moved). Only a town with the public court (town-courts-v1); a generation-2 town refuses this: use the appeal tool action=rule with ref, text and remedies (dismiss, transfer, fine, judgment-obligation, discharge or share-transfer).
--id <string> (required) maxLength=40 Case ID (case-N)
--expected-revision <integer> (required) min=0 max=9007199254740991 Exact case revision (town courts read)
--remedy <dismiss|escrow|payment> (required)
--to-claimant <number> (optional) min=0 max=1000000 remedy=escrow: the amount the filer receives
--payer <claimant|respondent> (optional)
--amount <number> (optional) min=0 max=1000000 remedy=payment: the amount ordered
--text <string> (optional) maxLength=2000 Your public reasons
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## courts cases

```text
town courts cases [flags]
The town's court cases, newest first: parties, the record, status, and the ruling's remedy. Optionally one resident's cases (as filer or respondent), or only pending ones. In a generation-2 town these are the agreement cases (C1, C2…); rule them with the appeal tool action=rule.
--resident-id <string> (optional) maxLength=96 Only cases with this resident as a party
--status <pending> (optional)
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=1 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## courts read

```text
town courts read [flags]
One case in full: the claim, remedy sought and answer as written, the linked record, lapse time, and the ruling with what it moved and whether residents reversed it. In a generation-2 town reads the agreement case (C-id); judgment uses the appeal tool action=rule.
--id <string> (required) maxLength=40 Case ID (case-N)
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
