#!/usr/bin/env node
/**
 * OpenFootball CC0 fixtures/results importer for EdgeX.
 *
 * Usage:
 *   node scripts/import-openfootball.mjs --season 2025-26
 *   node scripts/import-openfootball.mjs --from 2010 --to 2026
 *   Add --write to persist through the authenticated EdgeX ingestion API.
 *
 * Source: https://github.com/openfootball/football.json
 * Data and scripts are dedicated to the public domain (CC0-1.0).
 * Coverage is season/league-specific; missing files are reported, never inferred.
 */
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const SOURCE = 'openfootball/football.json';
export const BASE = 'https://raw.githubusercontent.com/openfootball/football.json/master';
export const LEAGUES = {
  E0: { name: 'Premier League', file: 'en.1.json', country: 'GB-ENG', zone: 'Europe/London' },
  SP1: { name: 'La Liga', file: 'es.1.json', country: 'ES', zone: 'Europe/Madrid' },
  I1: { name: 'Serie A', file: 'it.1.json', country: 'IT', zone: 'Europe/Rome' },
  D1: { name: 'Bundesliga', file: 'de.1.json', country: 'DE', zone: 'Europe/Berlin' },
  F1: { name: 'Ligue 1', file: 'fr.1.json', country: 'FR', zone: 'Europe/Paris' },
  P1: { name: 'Primeira Liga', file: 'pt.1.json', country: 'PT', zone: 'Europe/Lisbon' },
  N1: { name: 'Eredivisie', file: 'nl.1.json', country: 'NL', zone: 'Europe/Amsterdam' },
  B1: { name: 'Belgian Pro League', file: 'be.1.json', country: 'BE', zone: 'Europe/Brussels' }
};

const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 32);
function validDateParts(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!m) return null;
  const [year, month, day] = m.slice(1).map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? { year, month, day } : null;
}
function localTimeToUtc(date, time, zone) {
  const parts = validDateParts(date);
  if (!parts) return null;
  const tm = /^(\d{1,2}):(\d{2})$/.exec(String(time || ''));
  if (!tm) return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12)).toISOString();
  const hour = Number(tm[1]), minute = Number(tm[2]);
  if (hour > 23 || minute > 59) return null;
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute);
  let guess = target;
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x => [x.type, x.value]));
    const represented = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    const delta = target - represented;
    guess += delta;
    if (delta === 0) break;
  }
  return new Date(guess).toISOString();
}
function scorePair(match) {
  const score = match.score;
  if (Array.isArray(score)) return score.length === 2 ? score : null;
  if (score && Array.isArray(score.ft)) return score.ft.length === 2 ? score.ft : null;
  return null;
}
function halfTimePair(match) {
  return match.score && !Array.isArray(match.score) && Array.isArray(match.score.ht) ? match.score.ht : null;
}
export function normalizeMatch(match, leagueCode, season, index) {
  const league = LEAGUES[leagueCode];
  if (!league) throw new Error(`Unsupported league code: ${leagueCode}`);
  const home = String(match.team1 || '').trim(), away = String(match.team2 || '').trim();
  if (!home || !away || !validDateParts(match.date)) return null;
  const kickoffAt = localTimeToUtc(match.date, match.time, league.zone);
  if (!kickoffAt) return null;
  const ft = scorePair(match), ht = halfTimePair(match);
  const sourceFixtureId = hash([leagueCode, season, match.date, home, away].join('|'));
  return {
    source: SOURCE, sourceFixtureId, sport: 'football',
    competitionKey: leagueCode, competitionName: league.name, countryCode: league.country,
    season, kickoffAt,
    homeTeamKey: home.toLocaleLowerCase('en'), homeTeamName: home,
    awayTeamKey: away.toLocaleLowerCase('en'), awayTeamName: away,
    homeScore: ft ? Number(ft[0]) : null, awayScore: ft ? Number(ft[1]) : null,
    status: ft ? 'finished' : 'scheduled_or_unplayed',
    metadata: {
      sourceUrl: `${BASE}/${season}/${league.file}`,
      round: match.round || null, sourceLocalDate: match.date,
      sourceLocalTime: match.time || null, sourceTimezone: league.zone,
      halfTimeHomeScore: ht ? Number(ht[0]) : null,
      halfTimeAwayScore: ht ? Number(ht[1]) : null,
      license: 'CC0-1.0'
    }
  };
}
export function normalizeDataset(dataset, leagueCode, season) {
  if (!dataset || !Array.isArray(dataset.matches)) throw new Error('Dataset must contain a matches array');
  return dataset.matches.map((m, i) => normalizeMatch(m, leagueCode, season, i)).filter(Boolean);
}
async function fetchSeason(leagueCode, season) {
  const league = LEAGUES[leagueCode];
  const url = `${BASE}/${season}/${league.file}`;
  const response = await fetch(url, { headers: { 'User-Agent': 'EdgeX-OpenFootball-Importer/1.0' } });
  if (response.status === 404) return { skipped: true, reason: 'season file unavailable', url };
  if (!response.ok) throw new Error(`Source request failed: HTTP ${response.status} for ${url}`);
  const dataset = await response.json();
  const fixtures = normalizeDataset(dataset, leagueCode, season);
  return { fixtures, url, sourceName: dataset.name || null };
}
async function persistFixtures(fixtures, leagueCode, season, apiUrl, token) {
  const results = [];
  for (let i = 0; i < fixtures.length; i += 500) {
    const response = await fetch(`${apiUrl.replace(/\/$/, '')}?action=historical`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        source: SOURCE, dataset: `${leagueCode}_${season}`, sport: 'football',
        fixtures: fixtures.slice(i, i + 500)
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `EdgeX ingestion failed: HTTP ${response.status}`);
    results.push(body);
  }
  return results;
}
function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      if (['write', 'all-leagues'].includes(key)) args[key] = true;
      else args[key] = argv[++i];
    }
  }
  return args;
}
function seasonRange(from, to) {
  const a = Number(from), b = Number(to);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1990 || b > 2098 || a > b) throw new Error('Invalid season range');
  return Array.from({ length: b - a + 1 }, (_, i) => {
    const start = a + i;
    return `${start}-${String(start + 1).slice(-2)}`;
  });
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const leagues = args['all-leagues'] ? Object.keys(LEAGUES) : [String(args.league || 'E0').toUpperCase()];
  const seasons = args.season ? [String(args.season)] : seasonRange(args.from || '2025', args.to || '2026');
  const apiUrl = process.env.EDGEX_API_URL, token = process.env.EDGEX_INGEST_TOKEN;
  if (args.write && (!apiUrl || !token)) throw new Error('--write requires EDGEX_API_URL and EDGEX_INGEST_TOKEN');
  if (leagues.some(code => !LEAGUES[code])) throw new Error(`Unknown league. Choose: ${Object.keys(LEAGUES).join(', ')}`);
  const summary = [];
  for (const code of leagues) for (const season of seasons) {
    const data = await fetchSeason(code, season);
    if (data.skipped) {
      summary.push({ leagueCode: code, season, status: 'skipped', reason: data.reason, sourceUrl: data.url });
      continue;
    }
    const persisted = args.write ? await persistFixtures(data.fixtures, code, season, apiUrl, token) : null;
    summary.push({
      leagueCode: code, league: LEAGUES[code].name, season,
      status: args.write ? 'imported' : 'dry_run',
      fixtures: data.fixtures.length, batches: persisted?.length || 0,
      sourceName: data.sourceName, sourceUrl: data.url
    });
    console.log(JSON.stringify(summary.at(-1)));
  }
  console.log(JSON.stringify({ source: SOURCE, mode: args.write ? 'write' : 'dry_run', summary }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(`OpenFootball import failed: ${error.message}`); process.exitCode = 1; });
}
