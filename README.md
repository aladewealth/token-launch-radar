# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/aladewealth/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/aladewealth/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A [make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) "Build the best token launch radar" entry: it reads a sealed snapshot of the DeFi protocol universe (758 protocols from DefiLlama), ranks the protocols most likely to launch a token by implied pre-token value, and renders a dashboard with the full model arithmetic, peer sets and a farm plan for the top of the board.

## The model: peer-anchor-v2

Every watchlisted protocol is anchored to live peers that already have tokens:
live tokens in the same category (and across the board when the category is thin),
trimmed of the 10% outliers, then normalized to a common TVL scale. The implied
value is the peer anchor times a growth factor (1 + 0.4 * tanh(7-day change / 50)),
a maturity discount for protocols older than 4 years, and a uniform 1.15x
watchlist curation signal, floored at $50M TVL and capped at $100M implied per
peer anchor.

## Run it

```sh
node main.ts --input input/snapshot.json
```

The board gate checks ranks, watchlist coverage, farm steps and the dossier's
shape before anything is written.

## Layout

- `main.ts` - CLI entrypoint, pipeline, gate
- `lib/model.ts` - the peer-anchor-v2 scoring model and the board builder
- `vendor/makefun-board.ts` - the kit's dossier library (byte for byte)
- `dashboard/` - the dashboard (vanilla JS, no network)
- `AGENTS.md` - the build brief the coding agent worked from
- `docs/build-transcripts/` - copies of the coding sessions' plan logs

Built with the Antigravity CLI (Gemini 4 Hydrogen High) driving Node 22.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
