# token-radar-01 build brief

You are building a token launch radar for the make.fun bounty `token-radar-01`. Node 22, standard library only, TypeScript entrypoint `main.ts` at the repository root. The kit starter at `/workspace/makefun/token-radar-01-kit/starter` shows the required contracts; do not copy its logic. Write your own implementation that keeps the same public shapes.

## Contracts (must hold)

- `main.ts --input <snapshot.json|dir> [--output <dir>]`, env `MAKEFUN_OUTPUT_DIR` standing in for `/output`. Reads the snapshot, scores, writes `board.json` (`{rows: [...]}`), `data.js` (`window.RADAR={...};`), copies `dashboard/` (files, no dot-files) and `screenshots/` (>= 3 images) into the output dir, then writes `dossier.json` with the vendored `buildDossier(out, {text_max_bytes: 65536, screenshots: {max: 4, max_bytes: 524288}, dashboard: {max_files: 400, max_bytes: 4194304}})` from `./vendor/makefun-board.ts`. Exit 0, brief stdout summary; exit 1/2 with a one-line stderr reason on bad board/input.
- Snapshot shape and `board.json` row shape are exactly the starter's `SnapshotProtocol`, `Snapshot`, `BoardRow` in `/workspace/makefun/token-radar-01-kit/starter/lib/model.ts` (read it for the field contracts; `parseSnapshot` must refuse malformed input the same way).
- Board gate (`boardIssue`): every watchlist slug present; ranks 1..n contiguous, rows sorted by implied value descending, not all rows equal; 3..12 farm steps per row, each step 20..600 characters; implied value a positive safe integer. Keep these checks in your own code.
- `RadarData` for data.js: as_of, source, floor_usd, model (your constants), model_version, watchlist_size, board_size, early_size, live_size, rows (compact per-row form), live (live-token rows). Dashboard source files together must stay under 60 KB, plain HTML/CSS/JS, no frameworks, no network.

## The model (yours to implement, name it `peer-anchor-v2`)

implied = max(1, round(tvl x peer_mult x growth_mult x maturity_mult x watchlist_mult)), capped at 1e14.

1. **peer_mult** (this is the upgrade over the starter's flat 0.25): for the protocol's category, take live-token protocols (mcap_usd not null) in the same category with tvl_usd >= 50_000_000, compute each one's mcap/tvl ratio, and use the median of the middle cluster (drop the top and bottom 10% of ratios as outliers). Fewer than 3 peers in category: use the global median over all live protocols, then shrink halfway toward 1.0 (i.e. mult = (cat_or_global_median + 1) / 2 when falling back). Clamp the final multiple to [0.15, 6].
2. **growth_mult** = 1 + 0.4 * tanh(change_7d / 50), null change counts as 0; clamp to [0.5, 2.0].
3. **maturity_mult** = 0.7 + 0.5 * min(age_days, 1460) / 1460; unknown age counts as 365 days.
4. **watchlist_mult** = 1.15 when the slug is on the snapshot's watchlist, else 1.0. This is a structural curation signal, applied to every watchlisted protocol alike; state it in the dashboard.

Expose the constants in the `model` block of each board row and in RadarData, and make the dashboard show the full arithmetic per protocol.

## Farm plans (yours to implement, better than the starter's)

3 to 8 steps per protocol, each an action a person can follow with a cost and a time (the starter's `stepText` format is fine: "text Cost: x. Time: y."). Derive everything from the protocol's own record: category, chains, TVL tier, age, 7d change. Concretely: name the chain and the asset, say what qualifies (deposit, borrow, swap, vote, mint, provide), give realistic gas/capital figures, a hold window tied to age, and a last step about claiming/records/safety. Vary sentence structure across categories so plans do not read as one template with a name swapped in.

## Dashboard (yours to build)

`dashboard/index.html`, `app.css`, `app.js` reading `data.js` (window.RADAR). Dark navy theme, blue accent, clean readable typography. Board table: rank, name, category, chains, TVL, 7d change, age, implied value, with sortable columns, a search box, a category dropdown, a chain dropdown, a watchlist-only toggle, and a minimum-TVL slider. Clicking a row opens a detail panel: the model arithmetic shown as an equation with the actual numbers (TVL x peer x growth x maturity x watchlist = implied), the peer set used, a short "why this rank" line, and the numbered farm plan with cost/time as chips. Second tab: the live-token view (market cap, MC/TVL ratio per protocol). Header states the model, its version and constants, the as_of date and the snapshot source. Make it look genuinely designed, not like a default table.

## Test

`mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /workspace/makefun/token-radar-01-kit/input/snapshot.json` must exit 0 and print the summary. Sanity-check out/board.json: ~184 rows (40 watchlist + up to 160 early), top rows plausible, every watchlist slug present.
