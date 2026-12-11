import {
  calculateSportsbookArbitrage,
  calculateCryptoArbitrage,
  analyzePriceMovement,
  calculateForexTriangularArbitrage,
  calculateBinaryEventArbitrage
} from './arbitrage-engine.js';
import { fetchPublicOrderBook } from './arbitrage-connectors.js';

const json = (res, status, body) => res.status(status).json(body);
const readBody = req => req.body && typeof req.body === 'object' ? req.body : {};

async function supabaseUpsert(table, rows, conflict) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) return { persisted: false, reason: 'Supabase persistence is not configured' };
  const url = new URL(`/rest/v1/${table}`, base);
  url.searchParams.set('on_conflict', conflict);
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: key, Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation'
    },
    body: JSON.stringify(rows)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.message || `Database write failed (${response.status})`);
  return { persisted: true, count: Array.isArray(payload) ? payload.length : rows.length };
}
const persistSnapshots = rows => supabaseUpsert(
  'price_observations', rows,
  'source,source_event_id,market_key,outcome_key,observed_at'
);
const persistOrderBooks = rows => supabaseUpsert(
  'orderbook_snapshots', rows, 'venue_key,instrument_key,observed_at'
);

function authorized(req) {
  const expected = process.env.EDGEX_INGEST_TOKEN;
  const supplied = req.headers?.authorization?.replace(/^Bearer\s+/i, '') || req.headers?.['x-edgex-ingest-token'];
  if (!expected || !supplied || supplied.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return mismatch === 0;
}

function normalizeSnapshot(row) {
  const source = String(row.source || '').trim();
  const sourceEventId = String(row.sourceEventId || '').trim();
  const marketKey = String(row.marketKey || '').trim();
  const outcomeKey = String(row.outcomeKey || '').trim();
  const price = Number(row.price);
  const observedAt = new Date(row.observedAt || Date.now()).toISOString();
  if (!source || !sourceEventId || !marketKey || !outcomeKey || !Number.isFinite(price) || price <= 0) {
    throw new Error('Each snapshot needs source, sourceEventId, marketKey, outcomeKey and a positive price');
  }
  return {
    domain: String(row.domain || 'sports'), source, source_event_id: sourceEventId,
    market_key: marketKey, outcome_key: outcomeKey, price,
    price_type: String(row.priceType || 'decimal_odds'), currency: row.currency || null,
    observed_at: observedAt,
    event_start_at: row.eventStartAt ? new Date(row.eventStartAt).toISOString() : null,
    metadata: row.metadata && typeof row.metadata === 'object' ? row.metadata : {}
  };
}


function requiredText(value, label) {
  const result = String(value ?? '').trim();
  if (!result) throw new Error(`${label} is required`);
  return result;
}
function optionalDate(value, label) {
  if (value == null || value === '') return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`${label} must be a valid date`);
  return date.toISOString();
}
function requiredNumber(value, label) {
  if (value == null || value === '') throw new Error(`${label} is required`);
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error(`${label} must be numeric`);
  return result;
}
function optionalNumber(value, label) {
  if (value == null || value === '') return null;
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error(`${label} must be numeric or null`);
  return result;
}
const safeMetadata = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

function normalizeHistoricalFixture(row) {
  return {
    sport: String(row.sport || 'football').toLowerCase(),
    source: requiredText(row.source, 'fixture source'),
    source_fixture_id: requiredText(row.sourceFixtureId, 'sourceFixtureId'),
    canonical_fixture_key: row.canonicalFixtureKey || null,
    competition_key: row.competitionKey || null, competition_name: row.competitionName || null,
    country_code: row.countryCode || null, season: row.season == null ? null : String(row.season),
    kickoff_at: optionalDate(row.kickoffAt, 'kickoffAt'),
    home_team_key: row.homeTeamKey || null, home_team_name: row.homeTeamName || null,
    away_team_key: row.awayTeamKey || null, away_team_name: row.awayTeamName || null,
    home_score: optionalNumber(row.homeScore, 'homeScore'), away_score: optionalNumber(row.awayScore, 'awayScore'),
    status: row.status || null, neutral_venue: row.neutralVenue == null ? null : Boolean(row.neutralVenue),
    metadata: safeMetadata(row.metadata)
  };
}
function normalizeHistoricalTeamStat(row) {
  return {
    sport: String(row.sport || 'football').toLowerCase(),
    source: requiredText(row.source, 'stat source'),
    source_fixture_id: requiredText(row.sourceFixtureId, 'sourceFixtureId'),
    team_key: requiredText(row.teamKey, 'teamKey'), team_name: row.teamName || null,
    stat_key: requiredText(row.statKey, 'statKey'),
    stat_value: optionalNumber(row.statValue, 'statValue'), unit: row.unit || null,
    metadata: safeMetadata(row.metadata)
  };
}
function normalizeHistoricalPlayerStat(row) {
  return {
    sport: String(row.sport || 'football').toLowerCase(),
    source: requiredText(row.source, 'stat source'),
    source_fixture_id: requiredText(row.sourceFixtureId, 'sourceFixtureId'),
    player_key: requiredText(row.playerKey, 'playerKey'), player_name: row.playerName || null,
    team_key: row.teamKey || null, team_name: row.teamName || null,
    stat_key: requiredText(row.statKey, 'statKey'),
    stat_value: optionalNumber(row.statValue, 'statValue'), unit: row.unit || null,
    minutes_played: optionalNumber(row.minutesPlayed, 'minutesPlayed'),
    started: row.started == null ? null : Boolean(row.started), metadata: safeMetadata(row.metadata)
  };
}
function normalizeHistoricalLineup(row) {
  return {
    sport: String(row.sport || 'football').toLowerCase(),
    source: requiredText(row.source, 'lineup source'),
    source_fixture_id: requiredText(row.sourceFixtureId, 'sourceFixtureId'),
    team_key: requiredText(row.teamKey, 'teamKey'), player_key: requiredText(row.playerKey, 'playerKey'),
    player_name: row.playerName || null, position: row.position || null,
    started: row.started == null ? null : Boolean(row.started),
    minutes_played: optionalNumber(row.minutesPlayed, 'minutesPlayed'),
    shirt_number: row.shirtNumber == null ? null : String(row.shirtNumber),
    metadata: safeMetadata(row.metadata)
  };
}
async function recordIngestionRun(run) {
  const base = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const response = await fetch(new URL('/rest/v1/ingestion_runs', base), {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(run)
  });
  if (!response.ok) throw new Error('Could not record ingestion run');
}


function normalizePortfolioRecord(kind, row) {
  const metadata = safeMetadata(row.metadata);
  if (kind === 'accounts') return {
    venue_key: requiredText(row.venueKey, 'venueKey'),
    account_label: String(row.accountLabel || 'primary'),
    currency: requiredText(row.currency, 'currency').toUpperCase(),
    available_balance: optionalNumber(row.availableBalance ?? 0, 'availableBalance'),
    reserved_balance: optionalNumber(row.reservedBalance ?? 0, 'reservedBalance'),
    updated_at: optionalDate(row.updatedAt, 'updatedAt') || new Date().toISOString()
  };
  if (kind === 'allocations') return {
    idempotency_key: requiredText(row.idempotencyKey, 'idempotencyKey'),
    account_id: requiredText(row.accountId, 'accountId'),
    opportunity_id: row.opportunityId || null, execution_id: row.executionId || null,
    venue_key: requiredText(row.venueKey, 'venueKey'),
    currency: requiredText(row.currency, 'currency').toUpperCase(),
    amount: requiredNumber(row.amount, 'amount'),
    status: String(row.status || 'reserved'),
    reserved_at: optionalDate(row.reservedAt, 'reservedAt') || new Date().toISOString(),
    released_at: optionalDate(row.releasedAt, 'releasedAt'), metadata
  };
  if (kind === 'ledger') return {
    idempotency_key: requiredText(row.idempotencyKey, 'idempotencyKey'),
    account_id: requiredText(row.accountId, 'accountId'),
    entry_type: requiredText(row.entryType, 'entryType'),
    amount: requiredNumber(row.amount, 'amount'),
    balance_after: optionalNumber(row.balanceAfter, 'balanceAfter'),
    currency: requiredText(row.currency, 'currency').toUpperCase(),
    opportunity_id: row.opportunityId || null, execution_id: row.executionId || null,
    external_ref: row.externalRef || null,
    occurred_at: optionalDate(row.occurredAt, 'occurredAt') || new Date().toISOString(), metadata
  };
  if (kind === 'executions') return {
    idempotency_key: requiredText(row.idempotencyKey, 'idempotencyKey'),
    opportunity_id: row.opportunityId || null,
    venue_key: requiredText(row.venueKey, 'venueKey'),
    external_order_id: row.externalOrderId || null,
    side: requiredText(row.side, 'side'), status: requiredText(row.status, 'status'),
    requested_quantity: optionalNumber(row.requestedQuantity, 'requestedQuantity'),
    filled_quantity: optionalNumber(row.filledQuantity ?? 0, 'filledQuantity'),
    average_price: optionalNumber(row.averagePrice, 'averagePrice'),
    fee_paid: optionalNumber(row.feePaid ?? 0, 'feePaid'),
    currency: row.currency || null,
    executed_at: optionalDate(row.executedAt, 'executedAt'), payload: metadata
  };
  if (kind === 'settlements') return {
    idempotency_key: requiredText(row.idempotencyKey, 'idempotencyKey'),
    execution_id: requiredText(row.executionId, 'executionId'),
    gross_pnl: optionalNumber(row.grossPnl ?? 0, 'grossPnl'),
    fees: optionalNumber(row.fees ?? 0, 'fees'),
    net_pnl: optionalNumber(row.netPnl ?? 0, 'netPnl'),
    currency: row.currency || null, outcome: row.outcome || null,
    settled_at: optionalDate(row.settledAt, 'settledAt') || new Date().toISOString(),
    payload: metadata
  };
  throw new Error('Unknown portfolio record kind');
}

function normalizeOrderBook(row) {
  const venueKey = String(row.venue || '').trim().toLowerCase();
  const instrumentKey = String(row.instrument || '').trim().toUpperCase();
  const observedAt = new Date(row.observedAt || row.fetchedAt || Date.now()).toISOString();
  if (!venueKey || !instrumentKey || !Array.isArray(row.bids) || !Array.isArray(row.asks)) {
    throw new Error('Each order book needs venue, instrument, bids and asks');
  }
  return {
    venue_key: venueKey, instrument_key: instrumentKey, observed_at: observedAt,
    bids: row.bids, asks: row.asks, sequence_number: row.sequenceNumber == null ? null : String(row.sequenceNumber),
    metadata: { dataQuality: row.dataQuality || 'unspecified', ...(row.metadata || {}) }
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-EdgeX-Ingest-Token');
  if (req.method === 'GET') res.setHeader('Cache-Control', 's-maxage=2, stale-while-revalidate=2');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const action = String(req.query?.action || readBody(req).action || 'health').toLowerCase();
  if (req.method === 'GET' && action === 'health') {
    return json(res, 200, {
      service: 'EdgeX Arbitrage Engine', version: '0.2.0', status: 'operational',
      persistenceConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
      ingestConfigured: Boolean(process.env.EDGEX_INGEST_TOKEN),
      executionEnabled: false,
      supportedCalculations: ['sportsbook', 'crypto', 'forex_triangular', 'binary_event', 'movement'],
      publicOrderBookVenues: ['binance', 'coinbase', 'kraken']
    });
  }
  if (req.method === 'GET' && action === 'orderbook') {
    try {
      const book = await fetchPublicOrderBook(req.query?.venue, req.query?.symbol, req.query?.depth);
      return json(res, 200, book);
    } catch (error) {
      return json(res, 502, { error: error.message || 'Public order-book request failed', dataQuality: 'unavailable' });
    }
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Use GET for health/orderbooks or POST for calculations and ingestion' });

  const body = readBody(req);
  try {
    if (action === 'sportsbook') return json(res, 200, calculateSportsbookArbitrage(body));
    if (action === 'crypto') return json(res, 200, calculateCryptoArbitrage(body));
    if (action === 'movement') return json(res, 200, analyzePriceMovement(body));
    if (action === 'forex') return json(res, 200, calculateForexTriangularArbitrage(body));
    if (action === 'events') return json(res, 200, calculateBinaryEventArbitrage(body));


    if (action === 'portfolio') {
      if (!authorized(req)) return json(res, 401, { error: 'Valid ingestion token required' });
      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
        return json(res, 503, { error: 'Supabase persistence is not configured' });
      }
      const kind = String(body.kind || '').toLowerCase();
      const configs = {
        accounts: ['capital_accounts', 'venue_key,account_label,currency'],
        allocations: ['capital_allocations', 'idempotency_key'],
        ledger: ['capital_ledger_entries', 'account_id,idempotency_key'],
        executions: ['executions', 'idempotency_key'],
        settlements: ['settlements', 'idempotency_key']
      };
      if (!configs[kind]) return json(res, 400, { error: 'kind must be accounts, allocations, ledger, executions or settlements' });
      if (!Array.isArray(body.records) || body.records.length < 1 || body.records.length > 500) {
        return json(res, 400, { error: 'Provide between 1 and 500 portfolio records' });
      }
      const rows = body.records.map(row => normalizePortfolioRecord(kind, row));
      const [table, conflict] = configs[kind];
      const result = await supabaseUpsert(table, rows, conflict);
      return json(res, result.persisted ? 201 : 503, { kind, ...result });
    }

    if (action === 'historical') {
      if (!authorized(req)) return json(res, 401, { error: 'Valid ingestion token required' });
      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
        return json(res, 503, { error: 'Supabase persistence is not configured' });
      }
      const fixtures = Array.isArray(body.fixtures) ? body.fixtures : [];
      const teamStats = Array.isArray(body.teamStats) ? body.teamStats : [];
      const playerStats = Array.isArray(body.playerStats) ? body.playerStats : [];
      const lineups = Array.isArray(body.lineups) ? body.lineups : [];
      const total = fixtures.length + teamStats.length + playerStats.length + lineups.length;
      if (!total || total > 1000 || [fixtures, teamStats, playerStats, lineups].some(rows => rows.length > 500)) {
        return json(res, 400, { error: 'Send 1–1000 historical records, with no more than 500 records per collection' });
      }
      const normalizedFixtures = fixtures.map(normalizeHistoricalFixture);
      const normalizedTeamStats = teamStats.map(normalizeHistoricalTeamStat);
      const normalizedPlayerStats = playerStats.map(normalizeHistoricalPlayerStat);
      const normalizedLineups = lineups.map(normalizeHistoricalLineup);
      const results = {};
      if (normalizedFixtures.length) results.fixtures = await supabaseUpsert('historical_fixtures', normalizedFixtures, 'source,source_fixture_id');
      if (normalizedTeamStats.length) results.teamStats = await supabaseUpsert('historical_team_stats', normalizedTeamStats, 'source,source_fixture_id,team_key,stat_key');
      if (normalizedPlayerStats.length) results.playerStats = await supabaseUpsert('historical_player_stats', normalizedPlayerStats, 'source,source_fixture_id,player_key,stat_key');
      if (normalizedLineups.length) results.lineups = await supabaseUpsert('historical_lineups', normalizedLineups, 'source,source_fixture_id,team_key,player_key');
      const written = Object.values(results).reduce((sum, result) => sum + (result.count || 0), 0);
      await recordIngestionRun({
        source: String(body.source || 'mixed').slice(0, 120),
        dataset: String(body.dataset || 'historical_import').slice(0, 120),
        sport: String(body.sport || 'multi-sport').slice(0, 40),
        status: 'completed', finished_at: new Date().toISOString(),
        records_received: total, records_written: written, error_count: 0,
        metadata: { collections: Object.keys(results) }
      });
      return json(res, 201, { persisted: true, received: total, written, collections: results });
    }
    if (action === 'snapshots' || action === 'orderbooks') {
      if (!authorized(req)) return json(res, 401, { error: 'Valid ingestion token required' });
      const field = action === 'snapshots' ? 'snapshots' : 'orderbooks';
      const values = body[field];
      if (!Array.isArray(values) || values.length < 1 || values.length > 500) {
        return json(res, 400, { error: `Provide between 1 and 500 ${field}` });
      }
      const rows = action === 'snapshots' ? values.map(normalizeSnapshot) : values.map(normalizeOrderBook);
      const result = action === 'snapshots' ? await persistSnapshots(rows) : await persistOrderBooks(rows);
      return json(res, result.persisted ? 201 : 503, result);
    }
    return json(res, 400, { error: 'Unknown action', supported: ['sportsbook', 'crypto', 'forex', 'events', 'movement', 'snapshots', 'orderbooks', 'historical', 'portfolio'] });
  } catch (error) {
    return json(res, 400, { error: error.message || 'Invalid request' });
  }
}
