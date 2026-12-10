// Public, read-only exchange market-data adapters.
// No API keys or trading permissions are required for these order-book endpoints.
const timeout = 8000;
const cache = new Map();
const CACHE_TTL_MS = 2500;
async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Exchange returned HTTP ${response.status}`);
  return payload;
}
const normalizeLevels = levels => (Array.isArray(levels) ? levels : []).map(level => ({
  price: Number(level[0]), quantity: Number(level[1])
})).filter(level => Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.quantity) && level.quantity > 0);

export async function fetchPublicOrderBook(venue, instrument, depth = 100) {
  const key = String(venue || '').toLowerCase();
  const symbol = String(instrument || '').toUpperCase().trim();
  const allowedDepth = [5, 10, 20, 50, 100, 500, 1000];
  const limit = allowedDepth.includes(Number(depth)) ? Number(depth) : 100;
  const cacheKey = key + ':' + symbol + ':' + limit;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) return { ...cached.value, cacheHit: true };
  if (!symbol || !/^[A-Z0-9-]{3,24}$/.test(symbol)) throw new Error('Invalid instrument symbol');

  let payload, bids, asks, timestamp = new Date().toISOString(), normalizedSymbol = symbol;
  if (key === 'binance') {
    if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error('Binance symbols must look like BTCUSDT');
    const url = new URL('https://api.binance.com/api/v3/depth');
    url.searchParams.set('symbol', symbol); url.searchParams.set('limit', String(limit));
    payload = await getJson(url);
    bids = normalizeLevels(payload.bids); asks = normalizeLevels(payload.asks);
    normalizedSymbol = symbol;
    if (payload.lastUpdateId != null) timestamp = new Date().toISOString();
  } else if (key === 'coinbase') {
    if (!/^[A-Z0-9]+-[A-Z0-9]+$/.test(symbol)) throw new Error('Coinbase product must look like BTC-USD');
    const url = new URL(`https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}/book`);
    url.searchParams.set('level', '2');
    payload = await getJson(url);
    bids = normalizeLevels(payload.bids); asks = normalizeLevels(payload.asks);
    normalizedSymbol = symbol;
  } else if (key === 'kraken') {
    if (!/^[A-Z0-9]{5,20}$/.test(symbol)) throw new Error('Kraken pair must be an exchange pair code such as XBTUSD');
    const url = new URL('https://api.kraken.com/0/public/Depth');
    url.searchParams.set('pair', symbol); url.searchParams.set('count', String(Math.min(limit, 500)));
    payload = await getJson(url);
    if (Array.isArray(payload?.error) && payload.error.length) throw new Error(payload.error.join('; '));
    const result = payload?.result || {};
    const pairKey = Object.keys(result)[0];
    if (!pairKey) throw new Error('Kraken returned no order book for this pair');
    bids = normalizeLevels(result[pairKey].bids); asks = normalizeLevels(result[pairKey].asks);
    normalizedSymbol = pairKey;
  } else {
    throw new Error('Supported public order-book venues: binance, coinbase, kraken');
  }
  if (!bids.length || !asks.length) throw new Error('Exchange returned an empty or unsupported order book');
  const result = {
    venue: key, instrument: normalizedSymbol, timestamp, fetchedAt: new Date().toISOString(),
    bids: bids.sort((a,b) => b.price-a.price).slice(0, limit),
    asks: asks.sort((a,b) => a.price-b.price).slice(0, limit),
    bestBid: bids.reduce((best, x) => Math.max(best, x.price), 0),
    bestAsk: asks.reduce((best, x) => Math.min(best, x.price), Infinity),
    dataQuality: 'live_public_orderbook',
    executionEnabled: false, cacheHit: false
  };
  cache.set(cacheKey, { cachedAt: Date.now(), value: result });
  return result;
}
