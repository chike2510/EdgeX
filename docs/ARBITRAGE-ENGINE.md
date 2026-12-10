# EdgeX Arbitrage & Quant Engine — foundation

This branch introduces provider-neutral calculation and storage primitives. It does **not** claim live bookmaker/exchange coverage and does not automatically execute bets or trades.

## API

All routes use the existing `/api/index` dispatcher.

### Health
`GET /api/arbitrage`

Reports whether Supabase persistence and protected ingestion are configured. It never returns secrets.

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

### Price movement
`POST /api/arbitrage?action=movement`

Accepts `observations: [{price,timestamp}]`, `priceType` (set to `decimal_odds` to calculate implied-probability movement), `thresholdPct` and `staleAfterMs`.

### Persist price observations
`POST /api/arbitrage?action=snapshots`

Requires `Authorization: Bearer $EDGEX_INGEST_TOKEN` (or `X-EdgeX-Ingest-Token`) and Supabase configuration. Batch size is 1–500. Each snapshot needs `source`, `sourceEventId`, `marketKey`, `outcomeKey` and positive `price`. Optional fields: `domain`, `priceType`, `currency`, `observedAt`, `eventStartAt`, `metadata`.

## Supabase setup

1. Create a Supabase project.
2. Run `supabase/migrations/001_edgex_arbitrage.sql` in its SQL editor.
3. Set server-side Vercel environment variables:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `EDGEX_INGEST_TOKEN` (long random secret)
4. Redeploy. Never expose these secrets to browser code or commit them.

Without Supabase configured, calculations still work; snapshot ingestion returns a clear configuration error.

## Current boundaries and next steps

- This foundation performs calculations on supplied quotes; it does not connect to 20+ bookmakers yet.
- It does not yet poll exchange order books or ingest historical sports/forex/event datasets automatically.
- Never interpret a missing statistic as zero.
- Never call a discrepancy executable until quote freshness, event/market identity, stake limits, depth, fees and settlement rules have been validated.
- No bet/trade execution, account login, custody or wallet signing is implemented.
- Check historical-source licensing before importing data or using it for model training or commercial purposes.

Next implementation stages: provider adapters and scheduled collectors; event/instrument identity resolution; persistent order-book snapshots; arbitrage scanning; portfolio ledger and execution reconciliation; then a live coverage dashboard.
