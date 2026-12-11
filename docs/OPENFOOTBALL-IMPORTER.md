# EdgeX OpenFootball importer

## Primary public-domain source

The first production-oriented historical fixtures/results adapter is `scripts/import-openfootball.mjs`, using the OpenFootball `football.json` repository.

The upstream repository dedicates its data and scripts to the public domain under CC0-1.0. Its JSON contains match schedules and results, not bookmaker odds, detailed team/player statistics, lineups or event-level data. Keep source provenance in EdgeX even though CC0 does not require attribution. CC0 does not grant rights to club/league trademarks, logos or third-party imagery.

## Supported competitions

| EdgeX key | Competition | JSON file |
|---|---|---|
| E0 | Premier League | `en.1.json` |
| SP1 | La Liga | `es.1.json` |
| I1 | Serie A | `it.1.json` |
| D1 | Bundesliga | `de.1.json` |
| F1 | Ligue 1 | `fr.1.json` |
| P1 | Primeira Liga | `pt.1.json` |
| N1 | Eredivisie | `nl.1.json` |
| B1 | Belgian Pro League | `be.1.json` |

A league-season file can be missing. The importer skips missing files and reports them; it does not fabricate coverage.

## Usage

Preview all eight leagues for one season:

```bash
node scripts/import-openfootball.mjs --all-leagues --season 2025-26
```

Preview a season range:

```bash
node scripts/import-openfootball.mjs --all-leagues --from 2010 --to 2026
```

Persist after applying Supabase migrations 001–005 and configuring server-side secrets:

```bash
EDGEX_API_URL=https://your-domain.example/api/arbitrage \
EDGEX_INGEST_TOKEN=your-secret \
node scripts/import-openfootball.mjs --all-leagues --season 2025-26 --write
```

Dry-run is the default. Never put the ingestion token in browser code or commit it to Git.

## Normalization

- Fixture source IDs are deterministic hashes of competition, season, date and team names.
- Full-time scores are normalized from either array or object score representations.
- Half-time scores are retained when present.
- Scheduled fixtures retain null scores; zero-zero results remain valid scores.
- Source local kickoff times are converted to UTC using the competition's IANA timezone, including daylight-saving offsets. If no time is supplied, the date is represented at 12:00 UTC and the missing time remains null in metadata.
- Source round, local date/time, timezone, source URL and CC0 provenance are retained in metadata.
- No odds or statistics are invented.

## Current coverage spot-check (11 December 2026)

The upstream `2026-27` season directory was checked directly. Seven of the eight expected files were available:

| Competition | Fixtures in file | File status |
|---|---:|---|
| Premier League | 380 | Available |
| La Liga | 380 | Available |
| Serie A | 380 | Available |
| Bundesliga | 306 | Available |
| Ligue 1 | 306 | Available |
| Primeira Liga | 306 | Available |
| Eredivisie | 306 | Available |
| Belgian Pro League | — | Expected file not found |

These are file row counts, not proof that every fixture is final or every result is complete. Files include future fixtures. The Belgian file must be rechecked later or supplied by another permitted source.

## Limits and next data needs

OpenFootball is a strong CC0 foundation for fixtures and results, but it does not supply the deeper datasets EdgeX needs for player props, shots, corners, lineups, xG, bookmaker prices or event-level analysis. Add those only through separately reviewed sources with explicit reuse rights. Do not infer that a source's code licence automatically licenses its data.
