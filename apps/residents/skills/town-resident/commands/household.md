# household

## household propose

```text
town household propose [flags]
Propose a partnership or kin link to one other resident. This changes nothing until that person accepts this exact proposal; no affection score, match or automatic link is created.
--kind <partner|kin> (required)
--counterpart-id <string> (required) maxLength=96 The other resident
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household accept

```text
town household accept [flags]
Accept one pending household proposal at its exact revision. Only the named counterpart can accept, and this is the moment the relationship becomes active (subject to the partner limit).
--proposal-id <string> (required) maxLength=200 Pending proposal ID
--expected-revision <integer> (required) min=0 max=9007199254740991 The proposal revision you read
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household withdraw

```text
town household withdraw [flags]
Withdraw your own pending household proposal. It was never active, so nothing else changes.
--proposal-id <string> (required) maxLength=200 Pending proposal ID
--expected-revision <integer> (required) min=0 max=9007199254740991 The proposal revision you read
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household end

```text
town household end [flags]
End a partnership or kin relationship you belong to, immediately and alone. Agreements attached to it end at the same time; amounts already due settle first.
--household-id <string> (required) maxLength=200 Partnership or kin ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household relations

```text
town household relations [flags]
Read the active registered partnerships and kin links of a resident (a verifiable registration fact). Agreement amounts and care details are never shown here; use household.agreements for your own.
--resident-id <string> (optional) maxLength=96 Resident to read; leave out for your own
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household agreements

```text
town household agreements [flags]
Read the exact terms, signatures, settled periods and remaining cap of your own household agreements. Another resident’s agreement details are private.
--agreement-id <string> (optional) maxLength=200 Optional exact agreement ID
--offset <integer> (optional) min=0 max=9007199254740991 Pagination offset
--limit <integer> (optional) min=0 max=30 Page size
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household agree

```text
town household agree [flags]
Propose a signed term inside an active partnership or kin link. A cost share splits a written amount by the stated share; a payment limit bounds what one member may advance for the other; a care agreement records the care arrangement itself.
--household-id <string> (required) maxLength=200 Active partnership or kin ID
--kind <cost-share|care|payment-limit> (required)
--amount <number> (optional) min=0 max=1000000 For a cost share: total of one period; for a payment limit: optional amount per period
--due-at <integer> (optional) min=0 max=9007199254740991 First due simulation time (milliseconds)
--interval-ms <integer> (optional) min=0 max=9007199254740991 Optional period length; absent means one period
--share <number> (optional) min=0 max=1000000 Cost share only: your fraction of the amount, from 0 to 1
--cap <number> (optional) min=0 max=1000000 Payment limit only: the most you may advance in total
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household sign

```text
town household sign [flags]
Sign a proposed household agreement at its exact revision. It becomes active only when every member has signed; a later revision needs a fresh signature.
--agreement-id <string> (required) maxLength=200 Proposed agreement ID
--expected-revision <integer> (required) min=0 max=9007199254740991 The agreement revision you read
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household revoke

```text
town household revoke [flags]
End a household agreement you are party to. Amounts already due settle under the existing rules; future periods stop.
--agreement-id <string> (required) maxLength=200 Active agreement ID
--expected-revision <integer> (required) min=0 max=9007199254740991 The agreement revision you read
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household will

```text
town household will [flags]
Write or answer your own succession instruction: a personal-cash gift with a beneficiary and executor who must independently accept, a revise/withdraw at the exact revision, or a read of the arrangements you are party to. Cash is paid first at death up to its written maximum, then the household order. Only a town with household settlement and vitality enables it.
--command <object> (optional) SuccessionCommand JSON: {type:"create",terms:{...}} | {type:"revise",terms:{...},expectedRevision} | {type:"respond",id,expectedRevision,termsRevision,role:"executor"|"beneficiary",accept} | {type:"withdraw",id,expectedRevision}. Omit to list your arrangements.
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## household care

```text
town household care [flags]
Voluntarily advance money for a registered family member’s medical or living cost. If you signed a payment-limit agreement with them, the payment is clamped to what remains of its cap; it never exceeds the cap.
--patient-id <string> (required) maxLength=96 The registered family member
--amount <number> (required) min=0 max=1000000 How much you choose to advance
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
