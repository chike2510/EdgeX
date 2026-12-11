# Restricted historical football CSV adapter (research-only)

`scripts/import-football-data.mjs` is retained as a format adapter/test fixture for the Football-Data.co.uk CSV schema. It is **not an approved production source for EdgeX**.

The provider's published fair-use policy says the free CSV/Excel files are intended for private individuals' personal betting and/or academic research, at most light automated download (twice weekly maximum), and are not intended for commercial or AI data-training projects. The provider says commercial users should use its separately recommended commercial provider instead. Review the current provider notice before any use.

**Do not use this source for EdgeX commercial ingestion, product features, model training, or automated bulk backfills.** The CLI requires the explicit `--allow-restricted-source` flag together with `--write` before it will persist any data. That flag is an acknowledgement gate for a permitted research use; it does not grant rights or override the provider's policy.

For the EdgeX fixtures/results warehouse, use the CC0 OpenFootball adapter documented in [OPENFOOTBALL-IMPORTER.md](./OPENFOOTBALL-IMPORTER.md).

## Format coverage

The adapter's normalizer maps:
- Match dates, teams, full-time and half-time scores.
- Team shots, shots on target, corners, fouls and cards where supplied.
- Historical 1X2 odds columns where supplied.

It preserves source URLs and source row metadata. This schema support does not imply that EdgeX has permission to use the underlying data.

## Tests

```bash
node scripts/test-football-importer.mjs
```
