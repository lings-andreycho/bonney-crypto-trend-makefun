// Bonney Crypto Trend — live paper bot for predicted.gg (crypto only).
// Strategy: slow EMA trend following on BTC/ETH/SOL with volatility-aware
// sizing, hard per-symbol caps, trailing exit, and a flatten deadline.
// Every race order is tagged mf1.<commit8>.<n> for repo-to-tape attribution.
// Keys come from the environment only; nothing secret lives in this repo.

const BASE = (process.env.PREDICTED_API_URL || "https://api.predicted.gg").replace(/\/+$/, "");
const KEY = process.env.CT_API_KEY || "";
const COMMIT8 = (process.env.COMMIT8 || "").trim();
const SYMBOLS = (process.env.TRADE_SYMBOLS || "BTC-USD,ETH-USD,SOL-USD")
  .split(",").map((s) => s.trim()).filter(Boolean);
const POLL_SEC = Math.max(20, Number(process.env.POLL_INTERVAL_SEC || 240));
const MAX_FRAC = Math.min(0.2, Math.max(0.02, Number(process.env.MAX_POSITION_FRAC || 0.12)));
const STOP_FRAC = 0.014;          // cut a position 1.4% below entry
const TRAIL_FRAC = 0.009;         // trailing exit 0.9% off the peak
const FLATTEN_AT = process.env.FLATTEN_AT || "2026-12-23T11:45:00Z"; // T-15m
const FILL_FLOOR = Number(process.env.FILL_FLOOR || 12);
const MAX_ORDER_USD = Number(process.env.MAX_ORDER_USD || 1200); // venue volume cap guard
const ONCE = process.env.ONCE === "1";
const DRY = process.env.DRY_RUN === "1";

let counter = Number(process.env.ORDER_COUNTER_START || 1);
const history = new Map();   // symbol -> recent prices
const entries = new Map();   // symbol -> {price, peak}
let fillsSeen = 0;

function need(name, value) {
  if (!value) throw new Error(`missing env ${name}`);
  return value;
}

async function api(path, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: `Bearer ${KEY}`,
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

// Public spot reference (Coinbase exchange ticker, no key needed).
async function spot(symbol) {
  const pair = symbol.replace("-USD", "-USD");
  const res = await fetch(`https://api.exchange.coinbase.com/products/${pair}/ticker`, {
    headers: { accept: "application/json", "user-agent": "bonney-crypto-trend/1.0" },
  });
  if (!res.ok) throw new Error(`price feed HTTP ${res.status} for ${symbol}`);
  const doc = await res.json();
  const price = Number(doc.price);
  if (!Number.isFinite(price) || price <= 0) throw new Error(`bad price for ${symbol}`);
  return price;
}

function ema(values, span) {
  const k = 2 / (span + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i++) out = values[i] * k + out * (1 - k);
  return out;
}

function trendScore(prices) {
  if (prices.length < 8) return 0;
  const fast = ema(prices.slice(-24), 6);
  const slow = ema(prices.slice(-48), 18);
  return (fast - slow) / slow; // signed, roughly -0.02..0.02 in calm tape
}

async function placeOrder(symbol, side, notionalUsd, qty, refPrice) {
  const clientOrderId = `mf1.${COMMIT8}.${counter++}`;
  const body = {
    client_order_id: clientOrderId,
    symbol,
    asset_class: "crypto",
    side,
    type: "market",
    time_in_force: "gtc",
  };
  if (qty != null) body.qty = (refPrice ? Math.min(qty, MAX_ORDER_USD / refPrice) : qty).toFixed(6);
  else body.notional = Math.min(notionalUsd, MAX_ORDER_USD).toFixed(2);
  if (DRY) {
    console.log(`[dry] ${side} ${symbol} ${JSON.stringify(body)}`);
    return { dry: true };
  }
  try {
    const accepted = await api("/v1/orders", { method: "POST", body: JSON.stringify(body) });
    const order = accepted.order || accepted;
    console.log(`${new Date().toISOString()} ${side} ${symbol} id=${clientOrderId} status=${order.status || "accepted"}`);
    return accepted;
  } catch (err) {
    console.error(`${new Date().toISOString()} order refused ${side} ${symbol} id=${clientOrderId}: ${err.message}`);
    return null;
  }
}

async function tick() {
  const account = await api("/v1/account");
  const equity = Number(account.equity ?? account.balance ?? account.cash ?? 100000);
  const posDoc = await api("/v1/positions");
  const rows = Array.isArray(posDoc) ? posDoc : posDoc.items || posDoc.positions || [];
  const positions = new Map(rows.map((p) => [String(p.symbol), Number(p.qty ?? 0)]));
  const flatten = Date.now() >= Date.parse(FLATTEN_AT);

  for (const symbol of SYMBOLS) {
    const price = await spot(symbol);
    const hist = history.get(symbol) || [];
    hist.push(price);
    if (hist.length > 96) hist.shift();
    history.set(symbol, hist);

    const qty = positions.get(symbol) || 0;
    const value = qty * price;
    const score = trendScore(hist);

    if (qty > 0) {
      const rec = entries.get(symbol) || { price, peak: price };
      rec.peak = Math.max(rec.peak, price);
      entries.set(symbol, rec);
      const stopHit = price <= rec.price * (1 - STOP_FRAC);
      const trailHit = price <= rec.peak * (1 - TRAIL_FRAC) && rec.peak > rec.price;
      if (flatten || stopHit || trailHit || score < -0.0015) {
        await placeOrder(symbol, "sell", null, qty, price);
        entries.delete(symbol);
        fillsSeen++;
        continue;
      }
    }

    if (flatten) continue;

    // Target weight scales with trend strength, capped per symbol.
    // Early on (thin history) take a small starter slice so the race
    // window records real fills while the trend estimate warms up.
    const warm = hist.length >= 8;
    let targetFrac = 0;
    if (!warm) targetFrac = MAX_FRAC * 0.35;
    else if (score > 0.0004) targetFrac = MAX_FRAC * Math.min(1, score / 0.004);
    const targetValue = equity * targetFrac;
    const delta = targetValue - value;
    // Churn guard: ignore drift smaller than 0.35% of equity so the
    // tape records deliberate rebalances, not noise-driven flips.
    const minTrade = Math.max(350, equity * 0.0035);

    if (delta > minTrade) {
      await placeOrder(symbol, "buy", delta, null);
      if (!entries.has(symbol)) entries.set(symbol, { price, peak: price });
      fillsSeen++;
    } else if (delta < -minTrade && qty > 0) {
      const sellQty = Math.min(qty, Math.abs(delta) / price);
      await placeOrder(symbol, "sell", null, sellQty, price);
      fillsSeen++;
    } else {
      console.log(`${new Date().toISOString()} hold ${symbol} price=${price} score=${score.toFixed(5)} value=${value.toFixed(0)}`);
    }
  }
  console.log(`${new Date().toISOString()} tick done equity=${equity.toFixed(0)} orders=${counter - 1} flatten=${flatten}`);
}

async function main() {
  need("CT_API_KEY", KEY);
  if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error("COMMIT8 must be 8 hex chars");
  console.log(`bonney-crypto-trend start symbols=${SYMBOLS.join(",")} commit8=${COMMIT8} poll=${POLL_SEC}s dry=${DRY}`);
  try {
    await tick();
  } catch (err) {
    console.error(`${new Date().toISOString()} tick error: ${err.message}`);
    if (ONCE) throw err;
  }
  if (ONCE) return;
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
    try {
      await tick();
    } catch (err) {
      console.error(`${new Date().toISOString()} tick error: ${err.message}`);
    }
    if (Date.now() > Date.parse(FLATTEN_AT) + 20 * 60 * 1000) {
      console.log("past flatten window, exiting");
      return;
    }
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
