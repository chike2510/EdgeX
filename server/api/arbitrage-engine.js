// EdgeX Arbitrage Engine — deterministic calculations only.
// Callers must supply executable quotes; this module never invents prices.
const number = (value, label) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${label} must be a finite number`);
  return parsed;
};
const positive = (value, label) => {
  const parsed = number(value, label);
  if (parsed <= 0) throw new Error(`${label} must be greater than zero`);
  return parsed;
};
const clampRate = (value, label = 'feeRate') => {
  const rate = value == null ? 0 : number(value, label);
  if (rate < 0 || rate >= 1) throw new Error(`${label} must be between 0 (inclusive) and 1 (exclusive)`);
  return rate;
};
const roundTo = (value, decimals = 2) => {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

/** Equal-net-payout arb across mutually exclusive, exhaustive outcomes. */
export function calculateSportsbookArbitrage(input = {}) {
  const budget = positive(input.budget, 'budget');
  const raw = input.outcomes;
  if (!Array.isArray(raw) || raw.length < 2) throw new Error('At least two mutually exclusive outcomes are required');
  const seen = new Set();
  const outcomes = raw.map((item, index) => {
    const name = String(item?.name ?? '').trim();
    if (!name) throw new Error(`Outcome ${index + 1} needs a name`);
    if (seen.has(name.toLowerCase())) throw new Error(`Duplicate outcome: ${name}`);
    seen.add(name.toLowerCase());
    const odds = positive(item.odds, `odds for ${name}`);
    if (odds <= 1) throw new Error(`Odds for ${name} must be greater than 1.00`);
    const commissionRate = clampRate(item.commissionRate, `commissionRate for ${name}`);
    const multiplier = 1 + (odds - 1) * (1 - commissionRate);
    return {
      name, bookmaker: String(item.bookmaker ?? '').trim() || null, odds, commissionRate, multiplier,
      minStake: item.minStake == null ? 0 : Math.max(0, number(item.minStake, 'minStake')),
      maxStake: item.maxStake == null ? Infinity : positive(item.maxStake, 'maxStake')
    };
  });
  const inverseSum = outcomes.reduce((sum, item) => sum + 1 / item.multiplier, 0);
  const theoreticalPayout = budget / inverseSum;
  const decimals = Math.min(6, Math.max(0, Math.floor(number(input.stakeDecimals ?? 2, 'stakeDecimals'))));
  const stakes = outcomes.map(item => {
    const exactStake = theoreticalPayout / item.multiplier;
    const stake = roundTo(exactStake, decimals);
    return { ...item, exactStake, stake, netPayout: stake * item.multiplier };
  });
  const totalStake = stakes.reduce((sum, item) => sum + item.stake, 0);
  const minPayout = Math.min(...stakes.map(item => item.netPayout));
  const maxPayout = Math.max(...stakes.map(item => item.netPayout));
  const limitViolations = stakes.filter(item => item.stake < item.minStake - 1e-9 || item.stake > item.maxStake + 1e-9);
  const withinBudget = totalStake <= budget + 1e-9;
  const valid = inverseSum < 1 && limitViolations.length === 0 && withinBudget && minPayout > totalStake;
  return {
    type: 'sportsbook', status: valid ? 'NET_POSITIVE' : 'NO_ARBITRAGE',
    currency: input.currency || null, budget,
    impliedProbabilitySum: outcomes.reduce((sum, item) => sum + 1 / item.odds, 0),
    adjustedInverseSum: inverseSum, theoreticalPayout, totalStake,
    guaranteedNetPayout: minPayout, guaranteedProfit: minPayout - totalStake,
    guaranteedRoi: totalStake > 0 ? (minPayout - totalStake) / totalStake : 0,
    payoutSpread: maxPayout - minPayout,
    stakes: stakes.map(({ name, bookmaker, odds, commissionRate, exactStake, stake, netPayout }) => ({
      outcome: name, bookmaker, odds, commissionRate, exactStake, stake, netPayout
    })),
    constraints: { withinBudget, limitViolations: limitViolations.map(x => x.name), rounded: decimals > 0 },
    warnings: [
      'Valid only if outcomes are mutually exclusive and exhaustive.',
      'Displayed odds must remain available and all stakes must be accepted.',
      'Settlement, void, limit, currency and account restrictions are not verified.'
    ]
  };
}

function parseLevel(item, side, index) {
  const price = positive(Array.isArray(item) ? item[0] : item?.price, `${side} level ${index + 1} price`);
  const quantity = positive(Array.isArray(item) ? item[1] : item?.quantity, `${side} level ${index + 1} quantity`);
  return { price, quantity };
}
function consumeBook(levels, quantity, side) {
  if (!Array.isArray(levels) || !levels.length) throw new Error(`${side} order book is empty`);
  const sorted = levels.map((item, index) => parseLevel(item, side, index))
    .sort((a, b) => side === 'asks' ? a.price - b.price : b.price - a.price);
  let remaining = quantity, notional = 0;
  const fills = [];
  for (const item of sorted) {
    if (remaining <= 1e-12) break;
    const filled = Math.min(remaining, item.quantity);
    fills.push({ price: item.price, quantity: filled, notional: filled * item.price });
    notional += filled * item.price;
    remaining -= filled;
  }
  const filled = quantity - remaining;
  return { filled, remaining, notional, averagePrice: filled > 0 ? notional / filled : null, fills };
}

/** Cross-venue spot arb using executable order-book depth, not ticker mid-prices. */
export function calculateCryptoArbitrage(input = {}) {
  const buyFeeRate = clampRate(input.buy?.feeRate, 'buy feeRate');
  const sellFeeRate = clampRate(input.sell?.feeRate, 'sell feeRate');
  const buyFixedFee = Math.max(0, number(input.buy?.fixedFee ?? 0, 'buy fixedFee'));
  const sellFixedFee = Math.max(0, number(input.sell?.fixedFee ?? 0, 'sell fixedFee'));
  const transferCost = Math.max(0, number(input.transferCost ?? 0, 'transferCost'));
  const sumDepth = (levels, side) => {
    if (!Array.isArray(levels)) return 0;
    return levels.reduce((sum, item, index) => sum + parseLevel(item, side, index).quantity, 0);
  };
  const maxBuy = sumDepth(input.buy?.asks, 'asks');
  const maxSell = sumDepth(input.sell?.bids, 'bids');
  const quantity = input.quantity == null ? Math.min(maxBuy, maxSell) : positive(input.quantity, 'quantity');
  if (quantity <= 0) throw new Error('No overlapping order-book liquidity');
  const buy = consumeBook(input.buy?.asks, quantity, 'asks');
  const sell = consumeBook(input.sell?.bids, quantity, 'bids');
  const fullyFilled = buy.remaining <= 1e-9 && sell.remaining <= 1e-9;
  const buyFee = buy.notional * buyFeeRate + buyFixedFee;
  const sellFee = sell.notional * sellFeeRate + sellFixedFee;
  const netProceeds = sell.notional - sellFee - transferCost;
  const totalCost = buy.notional + buyFee;
  const netProfit = netProceeds - totalCost;
  return {
    type: 'crypto', status: !fullyFilled ? 'INSUFFICIENT_LIQUIDITY' : netProfit > 0 ? 'NET_POSITIVE' : 'NO_ARBITRAGE',
    baseAsset: input.baseAsset || null, quoteAsset: input.quoteAsset || null,
    buyVenue: input.buy?.venue || null, sellVenue: input.sell?.venue || null,
    requestedQuantity: quantity, filledQuantity: Math.min(buy.filled, sell.filled), fullyFilled,
    buy: { notional: buy.notional, averagePrice: buy.averagePrice, fee: buyFee, fills: buy.fills },
    sell: { notional: sell.notional, averagePrice: sell.averagePrice, fee: sellFee, fills: sell.fills },
    transferCost, totalCost: fullyFilled ? totalCost : null, netProceeds: fullyFilled ? netProceeds : null,
    netProfit: fullyFilled ? netProfit : null, netRoi: fullyFilled && totalCost > 0 ? netProfit / totalCost : null,
    warnings: [
      'Assumes both legs can execute independently using pre-funded balances at both venues.',
      'Network, withdrawal, borrowing, funding, latency and failed-leg risks need separate modelling.',
      'Order books can change before execution; this is an estimate, not an execution guarantee.'
    ]
  };
}

export function analyzePriceMovement(input = {}) {
  if (!Array.isArray(input.observations) || input.observations.length < 2) throw new Error('At least two price observations are required');
  const points = input.observations.map((item, index) => ({
    price: positive(item.price, `observation ${index + 1} price`),
    timestamp: new Date(item.timestamp).getTime()
  })).sort((a, b) => a.timestamp - b.timestamp);
  if (points.some(item => !Number.isFinite(item.timestamp))) throw new Error('Every observation needs a valid timestamp');
  const first = points[0], latest = points[points.length - 1];
  const changePct = (latest.price / first.price - 1) * 100;
  const toProbability = price => input.priceType === 'decimal_odds' ? 1 / price : null;
  const firstProbability = toProbability(first.price), latestProbability = toProbability(latest.price);
  const ageMs = Math.max(0, Date.now() - latest.timestamp);
  const staleAfterMs = Math.max(0, number(input.staleAfterMs ?? 120000, 'staleAfterMs'));
  const thresholdPct = Math.max(0, number(input.thresholdPct ?? 1, 'thresholdPct'));
  return {
    status: ageMs > staleAfterMs ? 'STALE' : Math.abs(changePct) >= thresholdPct ? 'MOVEMENT_DETECTED' : 'STABLE',
    priceType: input.priceType || 'generic',
    first: { price: first.price, timestamp: new Date(first.timestamp).toISOString() },
    latest: { price: latest.price, timestamp: new Date(latest.timestamp).toISOString() },
    observations: points.length, changePct,
    impliedProbabilityChange: firstProbability == null ? null : latestProbability - firstProbability,
    ageMs, direction: changePct > 0 ? 'UP' : changePct < 0 ? 'DOWN' : 'UNCHANGED',
    warnings: ['Movement describes the supplied observation window only; it does not predict the next move.']
  };
}

/** Three-leg FX conversion cycle using executable bid/ask quotes. */
export function calculateForexTriangularArbitrage(input = {}) {
  const startCurrency = String(input.startCurrency || '').trim().toUpperCase();
  const startAmount = positive(input.startAmount, 'startAmount');
  if (!/^[A-Z]{3,8}$/.test(startCurrency)) throw new Error('A valid starting currency is required');
  if (!Array.isArray(input.legs) || input.legs.length !== 3) throw new Error('Exactly three FX legs are required');
  let currency = startCurrency, amount = startAmount;
  const legs = [];
  for (let index = 0; index < input.legs.length; index++) {
    const leg = input.legs[index];
    const base = String(leg.base || '').toUpperCase();
    const quote = String(leg.quote || '').toUpperCase();
    const bid = positive(leg.bid, 'FX bid');
    const ask = positive(leg.ask, 'FX ask');
    const feeRate = clampRate(leg.feeRate, 'FX feeRate');
    const fixedFee = Math.max(0, number(leg.fixedFee ?? 0, 'FX fixedFee'));
    if (base === quote) throw new Error('FX base and quote currencies must differ');
    let grossOutput, executableRate, direction;
    if (currency === base) {
      grossOutput = amount * bid;
      executableRate = bid;
      direction = 'SELL_BASE_AT_BID';
      currency = quote;
    } else if (currency === quote) {
      grossOutput = amount / ask;
      executableRate = 1 / ask;
      direction = 'BUY_BASE_AT_ASK';
      currency = base;
    } else {
      throw new Error(`FX leg ${index + 1} does not connect to the previous currency`);
    }
    const fee = grossOutput * feeRate + fixedFee;
    const output = grossOutput - fee;
    if (output <= 0) throw new Error('FX fees exceed the converted amount');
    legs.push({ pair: base + '/' + quote, direction, executableRate, inputAmount: amount, grossOutput, fee, outputAmount: output, outputCurrency: currency });
    amount = output;
  }
  const closedCycle = currency === startCurrency;
  const profit = amount - startAmount;
  return {
    type: 'forex_triangular', status: !closedCycle ? 'INVALID_CYCLE' : profit > 0 ? 'NET_POSITIVE' : 'NO_ARBITRAGE',
    startCurrency, startAmount, endCurrency: currency, finalAmount: closedCycle ? amount : null,
    netProfit: closedCycle ? profit : null, netRoi: closedCycle ? profit / startAmount : null,
    closedCycle, legs,
    warnings: ['Uses supplied executable bid/ask quotes. Reference-rate or mid-price data is not sufficient.', 'Broker latency, quote size, slippage, financing and execution/credit risk are not included.']
  };
}

/** Binary YES/NO complement arb; contract equivalence must be explicitly confirmed. */
export function calculateBinaryEventArbitrage(input = {}) {
  const quantity = positive(input.quantity, 'quantity');
  const yesAsk = positive(input.yesAsk, 'yesAsk');
  const noAsk = positive(input.noAsk, 'noAsk');
  const payoutPerContract = positive(input.payoutPerContract ?? 1, 'payoutPerContract');
  const yesFeeRate = clampRate(input.yesFeeRate, 'yesFeeRate');
  const noFeeRate = clampRate(input.noFeeRate, 'noFeeRate');
  const yesFixedFee = Math.max(0, number(input.yesFixedFee ?? 0, 'yesFixedFee'));
  const noFixedFee = Math.max(0, number(input.noFixedFee ?? 0, 'noFixedFee'));
  const yesCost = quantity * yesAsk * (1 + yesFeeRate) + yesFixedFee;
  const noCost = quantity * noAsk * (1 + noFeeRate) + noFixedFee;
  const totalCost = yesCost + noCost;
  const payout = quantity * payoutPerContract;
  const profit = payout - totalCost;
  const matched = input.contractMatchConfirmed === true;
  return {
    type: 'binary_event', status: !matched ? 'UNVERIFIED_CONTRACTS' : profit > 0 ? 'NET_POSITIVE' : 'NO_ARBITRAGE',
    quantity, yesAsk, noAsk, yesCost, noCost, totalCost,
    guaranteedPayout: matched ? payout : null,
    netProfit: matched ? profit : null,
    netRoi: matched && totalCost > 0 ? profit / totalCost : null,
    contractMatchConfirmed: matched,
    warnings: ['YES and NO contracts must have identical event definitions, resolution source, deadline, and settlement rules.', 'Order-book depth, fees, partial fills and platform/counterparty risk must be verified.']
  };
}
