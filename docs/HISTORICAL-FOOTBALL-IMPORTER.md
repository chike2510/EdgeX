# EdgeX historical football importer

## First source adapter: football-data.co.uk

The importer in `scripts/import-football-data.mjs` downloads one season CSV at a time and normalizes match results, team match statistics and available 1X2 odds fields into the historical warehouse.

Supported top divisions:

| Country | Competition | Source code |
|---|---|---|
| England | Premier League | `E0` |
| Spain | La Liga | `SP1` |
| Italy | Serie A | `I1` |
| Germany | Bundesliga | `D1` |
| France | Ligue 1 | `F1` |
| Portugal | Primeira Liga | `P1` |
| Netherlands | Eredivisie | `N1` |
| Belgium | Belgian Pro League | `B1` |

### Dry-run examples

Preview one season:

```bash
node scripts/import-football-data.mjs --league E0 --season 2526
```

Preview all eight leagues from 2000/01 through 2025/26:

```bash
node scripts/import-football-data.mjs --all-leagues --from 2000 --to 2025
```

A dry run is the default. It downloads and validates the CSVs and prints per-league/season record counts without writing to Supabase.

### Persisting records

Apply migrations `001` through `004`, then set the following environment variables in the trusted shell running the importer:

- `EDGEX_API_URL`: deployed EdgeX API base URL, ending in `/api/arbitrage`.
- `EDGEX_INGEST_TOKEN`: same secret configured on the server as `EDGEX_INGEST_TOKEN`.

Then add `--write`:

```bash
EDGEX_API_URL=https://your-domain.example/api/arbitrage \
EDGEX_INGEST_TOKEN=your-secret \
node scripts/import-football-data.mjs --all-leagues --from 2020 --to 2025 --write
```

Do not commit secrets or put them in browser code. Start with one league-season, inspect the import, then expand the range. Re-running a source file is idempotent at the warehouse's source/source-fixture and source/stat uniqueness keys. Import batches are sequential and bounded to 500 records per collection.

### Data fields

- Fixtures: competition, season, kickoff, home/away teams, full-time scores, half-time scores, result and raw odds columns in source-attributed metadata.
- Team statistics: shots, shots on target, corners, fouls, yellow cards and red cards when present in the source CSV.
- Missing source values remain null/absent; the importer never converts missing statistics into zero.
- Historical odds remain source values in fixture metadata in this first pass. They are not yet treated as timestamped executable quotes or inserted into the live price-observation stream.

### Source coverage and licensing

The CSV source publishes historical files for these eight divisions, but individual league-season files can be absent, empty or incomplete. The importer reports missing files as skipped and reports row/record counts for files it reads. It does not claim complete coverage until those counts are audited.

**Licensing is unresolved.** The source is not assumed to be open-licensed. Migration `004` registers it with commercial-use and model-training permissions left unknown and a pending review status. Do not redistribute the raw CSVs or use them in a commercial product/model-training pipeline until the current terms have been reviewed and the necessary rights confirmed. Keep source attribution with every imported record.

## Validation

Run:

```bash
node scripts/test-football-importer.mjs
```

The test suite covers CSV quoting, eight-league mapping, fixture normalization, team-stat normalization, odds preservation and invalid dates.
