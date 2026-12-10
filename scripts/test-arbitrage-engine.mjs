import assert from 'node:assert/strict';
import {
  calculateSportsbookArbitrage,
  calculateCryptoArbitrage,
  calculateForexTriangularArbitrage,
  calculateBinaryEventArbitrage,
  analyzePriceMovement
} from '../server/api/arbitrage-engine.js';

const sports = calculateSportsbookArbitrage({
  budget: 100000,
  outcomes: [
    { name: 'home', odds: 2.2 },
    { name: 'draw', odds: 3.6 },
    { name: 'away', odds: 4.0 }
  ]
});
assert.equal(sports.status, 'NET_POSITIVE');
assert.ok(sports.totalStake <= 100000);
assert.ok(sports.guaranteedProfit > 0);
assert.ok(Math.max(...sports.stakes.map(x => x.netPayout)) - Math.min(...sports.stakes.map(x => x.netPayout)) < 0.1);

const noSportsArb = calculateSportsbookArbitrage({
  budget: 1000,
  outcomes: [{ name: 'home', odds: 1.8 }, { name: 'draw', odds: 3.2 }, { name: 'away', odds: 4 }]
});
assert.equal(noSportsArb.status, 'NO_ARBITRAGE');

const crypto = calculateCryptoArbitrage({
  quantity: 0.02,
  buy: { venue: 'A', feeRate: 0.001, asks: [[90000, 0.01], [90010, 0.02]] },
  sell: { venue: 'B', feeRate: 0.001, bids: [[90450, 0.01], [90420, 0.02]] }
});
assert.equal(crypto.status, 'NET_POSITIVE');
assert.ok(crypto.netProfit > 0);

const partial = calculateCryptoArbitrage({
  quantity: 2,
  buy: { feeRate: 0, asks: [[100, 1]] },
  sell: { feeRate: 0, bids: [[102, 3]] }
});
assert.equal(partial.status, 'INSUFFICIENT_LIQUIDITY');
assert.equal(partial.netProfit, null);

const fx = calculateForexTriangularArbitrage({
  startCurrency: 'USD', startAmount: 1000,
  legs: [
    { base: 'EUR', quote: 'USD', bid: 1.08, ask: 1.081 },
    { base: 'GBP', quote: 'EUR', bid: 1.15, ask: 1.151 },
    { base: 'GBP', quote: 'USD', bid: 1.26, ask: 1.261 }
  ]
});
assert.equal(fx.closedCycle, true);
assert.equal(fx.status, 'NET_POSITIVE');

const event = calculateBinaryEventArbitrage({
  quantity: 100, yesAsk: 0.43, noAsk: 0.54,
  contractMatchConfirmed: true
});
assert.equal(event.status, 'NET_POSITIVE');
assert.ok(event.netProfit > 0);

const unverifiedEvent = calculateBinaryEventArbitrage({
  quantity: 100, yesAsk: 0.43, noAsk: 0.54,
  contractMatchConfirmed: false
});
assert.equal(unverifiedEvent.status, 'UNVERIFIED_CONTRACTS');
assert.equal(unverifiedEvent.guaranteedPayout, null);

const movement = analyzePriceMovement({
  priceType: 'decimal_odds', thresholdPct: 1,
  observations: [
    { price: 2.0, timestamp: new Date(Date.now() - 5000).toISOString() },
    { price: 1.8, timestamp: new Date().toISOString() }
  ]
});
assert.equal(movement.status, 'MOVEMENT_DETECTED');
assert.equal(movement.direction, 'DOWN');

console.log('EdgeX arbitrage engine checks passed.');
