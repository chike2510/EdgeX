import {
  calculateSportsbookArbitrage,
  calculateCryptoArbitrage,
  analyzePriceMovement
} from './arbitrage-engine.js';

const json = (res, status, body) => res.status(status).json(body);
const readBody = req => req.body && typeof req.body === 'object' ? req.body : {};

async function persistSnapshots(rows) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) return { persisted: false, reason: 'Supabase persistence is not configured' };
  const url = new URL('/rest/v1/price_observations', base);
  url.searchParams.set('on_conflict', 'source,source_event_id,market_key,outcome_key,observed_at');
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

function authorized(req) {
  const expected = process.env.EDGEX_INGEST_TOKEN;
  const supplied = req.headers?.authorization?.replace(/^Bearer\\s+/i, '') || req.headers?.['x-edgex-ingest-token'];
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

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-EdgeX-Ingest-Token');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const action = String(req.query?.action || readBody(req).action || 'health').toLowerCase();
  if (req.method === 'GET' && action === 'health') {
    return json(res, 200, {
      service: 'EdgeX Arbitrage Engine', version: '0.1.0', status: 'operational',
      persistenceConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
      ingestConfigured: Boolean(process.env.EDGEX_INGEST_TOKEN),
      executionEnabled: false,
      supportedCalculations: ['sportsbook', 'crypto', 'movement']
    });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Use GET for health or POST for calculations and ingestion' });

  const body = readBody(req);
  try {
    if (action === 'sportsbook') return json(res, 200, calculateSportsbookArbitrage(body));
    if (action === 'crypto') return json(res, 200, calculateCryptoArbitrage(body));
    if (action === 'movement') return json(res, 200, analyzePriceMovement(body));
    if (action === 'snapshots') {
      if (!authorized(req)) return json(res, 401, { error: 'Valid ingestion token required' });
      if (!Array.isArray(body.snapshots) || body.snapshots.length < 1 || body.snapshots.length > 500) {
        return json(res, 400, { error: 'Provide between 1 and 500 snapshots' });
      }
      const rows = body.snapshots.map(normalizeSnapshot);
      const result = await persistSnapshots(rows);
      return json(res, result.persisted ? 201 : 503, result);
    }
    return json(res, 400, { error: 'Unknown action', supported: ['sportsbook', 'crypto', 'movement', 'snapshots'] });
  } catch (error) {
    return json(res, 400, { error: error.message || 'Invalid request' });
  }
}
