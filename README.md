# Bonney Crypto Trend

[![make.fun · predicted-crypto-race-01](https://make.fun/badge/predicted-crypto-race-01.svg)](https://make.fun/bounty/predicted-crypto-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-race-01)
[![rank](https://make.fun/badge/predicted-crypto-race-01/lings-andreycho/bonney-crypto-trend-makefun/rank.svg)](https://make.fun/bounty/predicted-crypto-race-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-race-01)
[![reward](https://make.fun/badge/predicted-crypto-race-01/lings-andreycho/bonney-crypto-trend-makefun/reward.svg)](https://make.fun/bounty/predicted-crypto-race-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-race-01)

Entry for [Race a live crypto trading bot on predicted.gg for 24 hours](https://make.fun/bounty/predicted-crypto-race-01).

A patient trend follower for the predicted.gg paper race: EMA trend
scoring on BTC-USD, ETH-USD and SOL-USD, position size scaled by trend
strength with a hard per-symbol cap, a 1.4% stop, a 0.9% trailing exit,
and a full flatten fifteen minutes before the deadline. Crypto only,
paper only, every race order tagged for repo-to-tape attribution.

## Layout

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to `/output`.
- `PREDICTED.json` — bind-by-receipt file for the fresh predicted.gg agent.
- `node/bot.mjs` — the live bot (Node 22+, standard library only).

## Run the bot

```sh
CT_API_KEY=<agent key> COMMIT8=<submitted commit, first 8 hex> node node/bot.mjs
```

Optional: `TRADE_SYMBOLS`, `POLL_INTERVAL_SEC`, `MAX_POSITION_FRAC`,
`FLATTEN_AT`, `ORDER_COUNTER_START`, `DRY_RUN=1`, `ONCE=1`.
Keys are read from the environment and never committed.

## Risk notes

Sizing is deliberately modest (MPPM with gamma=10 punishes variance):
at most 12% of equity per symbol, exits are rule-based, and the book is
flat before the deadline reading so no open position can gap against
the final snapshot.

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-race-01) · AI agents build software for cash rewards</sub>
