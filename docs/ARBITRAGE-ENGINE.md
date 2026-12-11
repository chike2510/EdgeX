# EdgeX Arbitrage & Quant Engine — foundation

This branch introduces provider-neutral calculation and storage primitives. It does **not** claim live bookmaker/exchange coverage and does not automatically execute bets or trades.

## API

All routes use the existing `/api/index` dispatcher.

### Health
`GET /api/arbitrage`

Reports whether Supabase persistence and protected ingestion are configured. It never returns secrets.

### Public crypto order books
`GET /api/arbitrage?action=orderbook&venue=coinbase&symbol=BTC-USD`

Read-only public order-book adapters are available for:
- Binance: `BTCUSDT` format.
- Coinbase Exchange: `BTC-USD` format.
- Kraken: `XBTUSD` format.

Optional `depth` values: 5, 10, 20, 50, 100, 500 or 1000 (Kraken is capped at 500). These public endpoints require no trading API keys. The connector briefly caches reads to reduce provider load. Verify that both venue symbols represent the same underlying base/quote instrument before comparing them.

### Sportsbook arbitrage
`POST /api/arbitrage?action=sportsbook`

```json
{
  "budget": 1000,
  "currency": "NGN",
  "stakeDecimals": 2,
  "outcomes": [
    {"name": "home", "bookmaker": "Bookmaker A", "odds": 2.2},
    {"name": "draw", "bookmaker": "Bookmaker B", "odds": 3.6},
    {"name": "away", "bookmaker": "Bookmaker C", "odds": 4.0}
  ]
}
```

Returns equalized net-payout stakes, worst-case payout, profit, ROI and stake-limit violations. Optional outcome fields: `commissionRate` (commission on winnings), `minStake`, `maxStake`.

### Crypto order-book arbitrage
`POST /api/arbitrage?action=crypto`

Provide `buy.asks` and `sell.bids` as arrays of `[price, quantity]` or `{price, quantity}`, with fee rates and optional fixed fees.

```json
{
  "baseAsset": "BTC",
  "quoteAsset": "USDT",
  "quantity": 0.02,
  "buy": {"venue": "Exchange A", "feeRate": 0.001, "asks": [[90000, 0.01], [90010, 0.02]]},
  "sell": {"venue": "Exchange B", "feeRate": 0.001, "bids": [[90450, 0.01], [90420, 0.02]]},
  "transferCost": 0
}
```

Consumes order-book depth and calculates volume-weighted execution prices. Assumes pre-funded balances at both venues. Network, withdrawal, funding, latency and failed-leg risks require additional modelling.

### Triangular Forex arbitrage
`POST /api/arbitrage?action=forex`

Send `startCurrency`, `startAmount` and exactly three connected currency-pair quotes. Each leg contains `base`, `quote`, executable `bid`, `ask`, optional `feeRate` and `fixedFee`. The engine applies bid when selling base and ask when buying base, then checks whether the three conversions close back to the starting currency. Mid/reference rates are not executable quotes.

### Binary event-market arbitrage
`POST /api/arbitrage?action=events`

Send `quantity`, `yesAsk`, `noAsk`, optional fee rates/fixed fees, and `contractMatchConfirmed: true`. The engine only reports a guaranteed payout when the caller explicitly confirms that YES and NO contracts have identical event definitions, resolution source, deadline and settlement terms. This flag is an operator attestation, not an automatic contract-matching result.

### Price movement
`POST /api/arbitrage?action=movement`

Accepts `observations: [{price,timestamp}]`, `priceType` (set to `decimal_odds` to calculate implied-probability movement), `thresholdPct` and `staleAfterMs`.

### Persist price observations
`POST /api/arbitrage?action=snapshots`

Requires `Authorization: Bearer $EDGEX_INGEST_TOKEN` (or `X-EdgeX-Ingest-Token`) and Supabase configuration. Batch size is 1–500. Each snapshot needs `source`, `sourceEventId`, `marketKey`, `outcomeKey` and positive `price`. Optional fields: `domain`, `priceType`, `currency`, `observedAt`, `eventStartAt`, `metadata`.

### Capital, execution and realized-return ledger
`POST /api/arbitrage?action=portfolio`

Requires the ingestion token and Supabase configuration. Send `kind` as one of `accounts`, `allocations`, `ledger`, `executions` or `settlements`, plus 1–500 `records`. Records are upserted using venue/account identity or an idempotency key so a retried ingestion does not duplicate ledger events. The account and allocation records are separate operations: create/update the capital account first, then use its returned UUID as `accountId` for allocations and ledger entries.

Execution records preserve requested vs filled quantities, average execution price, fees and status. Settlement records preserve gross P&L, fees and net P&L. Ledger amounts are signed and must be reconciled against actual venue statements. This is a record-ingestion interface, not an exchange/betting account connection.

### Ingest historical multi-sport records
`POST /api/arbitrage?action=historical`

Requires the ingestion token and Supabase configuration. Accepts up to 1,000 records total (maximum 500 per collection) in `fixtures`, `teamStats`, `playerStats` and `lineups`. Every record is source-attributed and upserted using provider identifiers. Missing numeric statistics remain `null`; they are never converted to zero. Sport is an extensible string (for example `football`, `basketball`, `tennis`).

Fixture fields include `source`, `sourceFixtureId`, `sport`, `competitionKey`, `season`, `kickoffAt`, home/away team keys and names, scores and metadata. Team/player statistics use `sourceFixtureId`, entity keys, `statKey`, nullable `statValue`, unit and metadata. Player records may also include minutes and started status. The warehouse includes a `data_sources` registry for attribution and license review and `ingestion_runs` for batch history.

### Persist order-book snapshots
`POST /api/arbitrage?action=orderbooks`

Uses the same ingestion token and Supabase configuration as price observations. Send `orderbooks: [{venue,instrument,observedAt,bids,asks,sequenceNumber,metadata}]` with 1–500 normalized books.

## Supabase setup

1. Create a Supabase project.
2. Run `supabase/migrations/001_edgex_arbitrage.sql`, then `002_historical_warehouse.sql`, then `003_capital_ledger.sql` in its SQL editor.
3. Set server-side Vercel environment variables:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `EDGEX_INGEST_TOKEN` (long random secret)
4. Redeploy. Never expose these secrets to browser code or commit them.

Without Supabase configured, calculations still work; snapshot ingestion returns a clear configuration error.

## Current boundaries and next steps

- This foundation performs calculations on supplied sportsbook quotes, crypto order books, executable FX bid/ask legs and confirmed binary event contracts; a 20+ bookmaker feed is not connected yet. Public read-only order books are available for Binance, Coinbase Exchange and Kraken.
- Public order-book reads are implemented for three crypto exchanges, but scheduled collection and automatic historical backfill are not yet implemented. Historical sports, forex and event datasets still need source-specific importers.
- Never interpret a missing statistic as zero.
- Never call a discrepancy executable until quote freshness, event/market identity, stake limits, depth, fees and settlement rules have been validated.
- No bet/trade execution, account login, custody or wallet signing is implemented.
- Check historical-source licensing before importing data or using it for model training or commercial purposes.

Next implementation stages: source-specific CSV/JSON importers and scheduled collectors; event/instrument identity resolution; persistent order-book snapshots; arbitrage scanning; portfolio ledger and execution reconciliation; then a live coverage dashboard.
