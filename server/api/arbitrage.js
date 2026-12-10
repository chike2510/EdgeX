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
    return json(res, 400, { error: 'Unknown action', supported: ['sportsbook', 'crypto', 'forex', 'events', 'movement', 'snapshots', 'orderbooks'] });
  } catch (error) {
    return json(res, 400, { error: error.message || 'Invalid request' });
  }
}
