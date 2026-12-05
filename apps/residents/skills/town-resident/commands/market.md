# market

## market compare

```text
town market compare [flags]
Compare what one good costs now: the outside’s buy and sell quotes, then active offers with their unit price, place, delivery and availability, newest first. Ordered by time, never by price or a score; nothing is recommended.
--commodity <string> (required) maxLength=96 Existing tradable good
--quantity <integer> (required) min=1 max=1000000 Units to price
--limit <integer> (optional) min=1 max=50 Offer rows (1-50; left out: 10)
--cursor <string> (optional) maxLength=160 nextCursor of the previous comparison
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## market trade

```text
town market trade [flags]
Buy or sell in your currently accessible market. Prices, slippage, inventory and balance are checked by the world. With amm-execution-v1 a trade may carry a price limit, and a buy may spend an exact budget.
--commodity-name <string> (required) maxLength=100 Commodity name
--quantity <number> (required) min=0.000001 max=1000000 Positive quantity
--side <buy|sell> (required)
--enterprise-id <string> (optional) maxLength=96 Enterprise ID
--max-currency-in <number> (optional) min=0.000001 max=1000000 amm-execution-v1, buy: refuse if the market would charge more than this (the outside spread, when it runs, is on top)
--min-currency-out <number> (optional) min=0.000001 max=1000000 amm-execution-v1, sell: refuse if the market would pay less than this
--currency-budget <number> (optional) min=0.000001 max=1000000 amm-execution-v1, buy: spend exactly this; quantity is then the fewest units you accept
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## market give

```text
town market give [flags]
Give a commodity you own to another resident under world rules.
--commodity-name <string> (required) maxLength=100 Commodity name
--quantity <number> (required) min=0.000001 max=1000000 Positive quantity
--target-agent-id <string> (required) maxLength=96 Recipient ID
--note <string> (optional) maxLength=300 Your note
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## market export

```text
town market export [flags]
Export goods through the external market under world rules.
--commodity-name <string> (required) maxLength=100 Commodity name
--quantity <number> (required) min=0.000001 max=1000000 Positive quantity
--as-enterprise-id <string> (optional) maxLength=96 Enterprise ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

## market import

```text
town market import [flags]
Import goods through the external market under world rules.
--commodity-name <string> (required) maxLength=100 Commodity name
--quantity <number> (required) min=0.000001 max=1000000 Positive quantity
--as-enterprise-id <string> (optional) maxLength=96 Enterprise ID
--request-id <id> Optional idempotency key. Reuse only for an identical retry.
Quote text arguments. Object flags take a single quoted JSON object. Boolean flags take true/false. Results are JSON; check ok. No actor/credential flags.
```

[能力索引](../capabilities.md) · [执行规则](../execution.md)
