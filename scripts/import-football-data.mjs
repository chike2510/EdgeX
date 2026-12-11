#!/usr/bin/env node
/**
 * Import historical match results, match statistics and closing 1X2 odds
 * from football-data.co.uk into EdgeX's normalized historical warehouse.
 *
 * Usage:
 *   node scripts/import-football-data.mjs --league E0 --season 2526
 *   node scripts/import-football-data.mjs --all-leagues --from 2000 --to 2025
 *   This source is restricted to the provider's stated private/academic purposes. Do not use for commercial EdgeX ingestion or AI training. Add --write --allow-restricted-source only for a use independently confirmed to be permitted. Without --write, the importer is a dry run.
 *
 * The upstream CSVs are not treated as openly licensed. Review the provider's
 * current terms before commercial use, redistribution or model-training use.
 */
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const LEAGUES = {
  E0: { name: 'Premier League', country: 'GB-ENG' },
  SP1: { name: 'La Liga', country: 'ES' },
  I1: { name: 'Serie A', country: 'IT' },
  D1: { name: 'Bundesliga', country: 'DE' },
  F1: { name: 'Ligue 1', country: 'FR' },
  P1: { name: 'Primeira Liga', country: 'PT' },
  N1: { name: 'Eredivisie', country: 'NL' },
  B1: { name: 'Belgian Pro League', country: 'BE' }
};
const SOURCE = 'football-data.co.uk';
const BASE = 'https://www.football-data.co.uk/mmz4281';
const TEAM_STATS = [
  ['HS', 'shots'], ['AS', 'shots'], ['HST', 'shots_on_target'],
  ['AST', 'shots_on_target'], ['HC', 'corners'], ['AC', 'corners'],
  ['HF', 'fouls'], ['AF', 'fouls'], ['HY', 'yellow_cards'],
  ['AY', 'yellow_cards'], ['HR', 'red_cards'], ['AR', 'red_cards']
];
const ODDS_PREFIXES = ['B365', 'BW', 'IW', 'PS', 'WH', 'VC', 'GB', 'BS',
  '実', 'SJ', 'SO', 'SB', 'LB', 'BF', 'Bb'];

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const input = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field.length === 0) quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(cell => cell.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    if (row.some(cell => cell.trim() !== '')) rows.push(row);
  }
  if (rows.length < 2) return [];
  const headers = rows.shift().map(h => h.trim().replace(/^"|"$/g, ''));
  return rows.map(cells => Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()])));
}

function numeric(value) {
  if (value == null || String(value).trim() === '') return null;
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
function parseMatchDate(dateValue, timeValue) {
  const match = String(dateValue || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]), month = Number(match[2]);
  let year = Number(match[3]);
  if (year < 100) year += year >= 80 ? 1900 : 2000;
  const time = /^(\d{1,2}):(\d{2})$/.exec(String(timeValue || ''));
  const date = new Date(Date.UTC(year, month - 1, day, time ? Number(time[1]) : 12, time ? Number(time[2]) : 0));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString();
}
function stableId(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}
function seasonLabel(code) {
  return `20${code.slice(0, 2)}/${code.slice(2)}`;
}
function collectOdds(row) {
  const odds = {};
  for (const [key, value] of Object.entries(row)) {
    if (!/(H|D|A)$/.test(key)) continue;
    const prefix = key.slice(0, -1);
    if (!ODDS_PREFIXES.includes(prefix) && !['Max', 'Avg'].includes(prefix)) continue;
    const price = numeric(value);
    if (price && price > 1) odds[key] = price;
  }
  return odds;
}

export function normalizeFootballDataRow(row, leagueCode, seasonCode, rowIndex) {
  const league = LEAGUES[leagueCode];
  if (!league) throw new Error(`Unsupported league code: ${leagueCode}`);
  const home = String(row.HomeTeam || '').trim();
  const away = String(row.AwayTeam || '').trim();
  const kickoffAt = parseMatchDate(row.Date, row.Time);
  if (!home || !away || !kickoffAt) return null;
  const sourceFixtureId = stableId([leagueCode, seasonCode, row.Date, home, away, rowIndex].join('|'));
  const homeScore = numeric(row.FTHG), awayScore = numeric(row.FTAG);
  const fixture = {
    source: SOURCE, sourceFixtureId, sport: 'football',
    competitionKey: leagueCode, competitionName: league.name,
    countryCode: league.country, season: seasonLabel(seasonCode),
    kickoffAt, homeTeamKey: home.toLowerCase(), homeTeamName: home,
    awayTeamKey: away.toLowerCase(), awayTeamName: away,
    homeScore, awayScore,
    status: homeScore == null || awayScore == null ? 'scheduled_or_unplayed' : 'finished',
    metadata: {
      sourceUrl: `${BASE}/${seasonCode}/${leagueCode}.csv`,
      sourceRow: rowIndex + 2,
      result: row.FTR || null,
      halfTimeHomeScore: numeric(row.HTHG),
      halfTimeAwayScore: numeric(row.HTAG),
      odds: collectOdds(row),
      oddsFieldsAreHistoricalSourceValues: true
    }
  };
  const stats = [];
  for (const [column, statKey] of TEAM_STATS) {
    const value = numeric(row[column]);
    if (value == null) continue;
    const isHome = ['HS', 'HST', 'HC', 'HF', 'HY', 'HR'].includes(column);
    stats.push({
      source: SOURCE, sourceFixtureId, sport: 'football',
      teamKey: (isHome ? home : away).toLowerCase(),
      teamName: isHome ? home : away, statKey, statValue: value,
      metadata: { sourceColumn: column, season: seasonLabel(seasonCode), competitionKey: leagueCode }
    });
  }
  return { fixture, teamStats: stats };
}

async function fetchSeason(leagueCode, seasonCode) {
  const url = `${BASE}/${seasonCode}/${leagueCode}.csv`;
  const response = await fetch(url, { headers: { 'User-Agent': 'EdgeX-Historical-Importer/1.0' } });
  if (response.status === 404) return { skipped: true, reason: 'source file not found', url };
  if (!response.ok) throw new Error(`Source request failed: HTTP ${response.status} for ${url}`);
  const csv = await response.text();
  const rows = parseCsv(csv);
  if (!rows.length) return { skipped: true, reason: 'empty or unrecognized CSV', url };
  const fixtures = [], teamStats = [];
  rows.forEach((row, index) => {
    const normalized = normalizeFootballDataRow(row, leagueCode, seasonCode, index);
    if (!normalized) return;
    fixtures.push(normalized.fixture);
    teamStats.push(...normalized.teamStats);
  });
  return { fixtures, teamStats, url, rowsRead: rows.length };
}

async function postBatch(apiUrl, token, payload) {
  const response = await fetch(`${apiUrl.replace(/\/$/, '')}?action=historical`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload)
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `EdgeX ingestion failed: HTTP ${response.status}`);
  return body;
}
async function persistSeason(data, leagueCode, seasonCode, apiUrl, token) {
  const fixtures = data.fixtures;
  const teamStats = data.teamStats;
  const batches = [];
  // Keep each collection <=500 and total request size <=1,000.
  for (let i = 0; i < fixtures.length || i < teamStats.length; i += 500) {
    const f = fixtures.slice(i, i + 500);
    const t = teamStats.slice(i, i + 500);
    if (f.length || t.length) batches.push({ source: SOURCE, dataset: `${leagueCode}_${seasonCode}`, sport: 'football', fixtures: f, teamStats: t });
  }
  const results = [];
  for (const batch of batches) results.push(await postBatch(apiUrl, token, batch));
  return results;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      if (['write', 'all-leagues', 'allow-restricted-source'].includes(key)) args[key] = true;
      else args[key] = argv[++i];
    }
  }
  return args;
}
function seasonCodes(from, to) {
  const start = Number(from), end = Number(to);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1993 || end > 2098 || start > end) {
    throw new Error('Use valid --from and --to start years (1993–2098), with from <= to');
  }
  return Array.from({ length: end - start + 1 }, (_, i) => {
    const year = start + i;
    return `${String(year % 100).padStart(2, '0')}${String((year + 1) % 100).padStart(2, '0')}`;
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const leagues = args['all-leagues'] ? Object.keys(LEAGUES) : [String(args.league || 'E0').toUpperCase()];
  const seasons = args.season ? [String(args.season)] : seasonCodes(args.from || '2020', args.to || '2025');
  const apiUrl = process.env.EDGEX_API_URL;
  const token = process.env.EDGEX_INGEST_TOKEN;
  if (args.write && !args['allow-restricted-source']) throw new Error('Restricted source: pass --allow-restricted-source only for a use permitted by the provider policy. This source is not approved for EdgeX commercial use or AI training.');
  if (args.write && (!apiUrl || !token)) throw new Error('--write requires EDGEX_API_URL and EDGEX_INGEST_TOKEN');
  if (leagues.some(code => !LEAGUES[code])) throw new Error(`Unknown league. Choose: ${Object.keys(LEAGUES).join(', ')}`);
  const summary = [];
  for (const leagueCode of leagues) for (const seasonCode of seasons) {
    const data = await fetchSeason(leagueCode, seasonCode);
    if (data.skipped) {
      summary.push({ leagueCode, seasonCode, status: 'skipped', reason: data.reason });
      continue;
    }
    let persisted = null;
    if (args.write) persisted = await persistSeason(data, leagueCode, seasonCode, apiUrl, token);
    summary.push({
      leagueCode, league: LEAGUES[leagueCode].name, season: seasonLabel(seasonCode),
      status: args.write ? 'imported' : 'dry_run',
      fixtures: data.fixtures.length, teamStats: data.teamStats.length,
      batches: persisted?.length || 0, sourceUrl: data.url
    });
    console.log(JSON.stringify(summary.at(-1)));
  }
  console.log(JSON.stringify({ mode: args.write ? 'write' : 'dry_run', source: SOURCE, summary }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(`EdgeX import failed: ${error.message}`); process.exitCode = 1; });
}
