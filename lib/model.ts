// Token Launch Radar scoring model (peer-anchor-v2), snapshot validator, board builder,
// and protocol-aware farm plan generator. Written in erasable TypeScript for Node 22.

/** The snapshot's protocol entry: ten fields describing a tracked protocol. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole input snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Model constants for peer-anchor-v2, exposed in RadarData and each BoardRow.model. */
export interface ModelConstants {
  peer_min_tvl_usd: number;
  peer_min_count: number;
  peer_trim_pct: number;
  peer_floor: number;
  peer_cap: number;
  growth_weight: number;
  growth_scale: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  watchlist_boost: number;
  implied_cap: number;
}

export const MODEL: ModelConstants = {
  peer_min_tvl_usd: 50_000_000,
  peer_min_count: 3,
  peer_trim_pct: 0.1,
  peer_floor: 0.15,
  peer_cap: 6,
  growth_weight: 0.4,
  growth_scale: 50,
  growth_floor: 0.5,
  growth_cap: 2.0,
  maturity_floor: 0.7,
  maturity_range: 0.5,
  maturity_days: 1460,
  unknown_age_days: 365,
  watchlist_boost: 1.15,
  implied_cap: 1e14,
};

/** Model identifier quoted in the dashboard header and row metadata. */
export const MODEL_VERSION = 'peer-anchor-v2';

/** Maximum number of non-watchlist early pre-token protocols below floor_usd included by TVL. */
export const EARLY_ROWS = 160;

/** Maximum number of live-token protocols included in the live comparison view. */
export const LIVE_ROWS = 24;

/** Structured farm action step with explicit cost and time expectations. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** Where a protocol's peer multiplier was derived from. */
export type PeerScope = 'category' | 'global' | 'default';

/** Per-row peer valuation anchor computed from live-token protocols. */
export interface PeerAnchor {
  multiplier: number;
  raw_median: number;
  count: number;
  scope: PeerScope;
  peer_names: string[];
}

/** Full model breakdown attached to each BoardRow, including exposed model constants. */
export interface BoardRowModel extends ModelConstants {
  model_version: string;
  peer_multiplier: number;
  peer_raw_median: number;
  peer_count: number;
  peer_scope: PeerScope;
  peer_names: string[];
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  watchlist_multiplier: number;
  watchlisted: boolean;
  age_days: number | null;
}

/** One ranked row written to board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: BoardRowModel;
  farm_steps: string[];
}

/** Compact row shape serialized into data.js for the dashboard. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  watchlisted: boolean;
  peer_multiplier: number;
  peer_raw_median: number;
  peer_count: number;
  peer_scope: PeerScope;
  peer_names: string[];
  growth_multiplier: number;
  maturity_multiplier: number;
  watchlist_multiplier: number;
  farm_steps: string[];
}

/** Live-token protocol row for market-cap and MC/TVL benchmarking. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Complete payload emitted as window.RADAR in data.js. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Summary counts for CLI output and headers. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** Validation error thrown when an input snapshot cannot be scored. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function round4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

function compareSlugs(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whole elapsed days between listed_at and as_of, clamped at 0, or null if absent/invalid. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const endMs = Date.parse(`${asOf}T00:00:00Z`);
  const startMs = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(endMs) || !Number.isFinite(startMs)) return null;
  return Math.max(0, Math.floor((endMs - startMs) / DAY_MS));
}

/** Whether a protocol carries no live token metadata. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a pre-token protocol is eligible for early-radar ranking. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED_NAME.test(p.name);
}

/** Median of the middle cluster after trimming the top and bottom trimPct tails. */
function trimmedMedian(values: number[], trimPct: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return 1.0;
  const trim = Math.floor(sorted.length * clamp(trimPct, 0, 0.45));
  const middle = sorted.slice(trim, sorted.length - trim);
  const pool = middle.length > 0 ? middle : sorted;
  const mid = Math.floor(pool.length / 2);
  return pool.length % 2 === 1 ? pool[mid]! : (pool[mid - 1]! + pool[mid]!) / 2;
}

/** Builds a reusable peer-anchor lookup across all live-token protocols in a snapshot. */
export function buildPeerLookup(protocols: SnapshotProtocol[], model: ModelConstants = MODEL): (category: string | null) => PeerAnchor {
  const eligible = protocols
    .filter((p) => p.mcap_usd !== null && Number.isFinite(p.mcap_usd) && p.mcap_usd >= 0 && p.tvl_usd >= model.peer_min_tvl_usd)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || compareSlugs(a.slug, b.slug));

  const fallbackPool =
    eligible.length > 0
      ? eligible
      : protocols
          .filter((p) => p.mcap_usd !== null && Number.isFinite(p.mcap_usd) && p.mcap_usd >= 0 && p.tvl_usd > 0)
          .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || compareSlugs(a.slug, b.slug));

  const byCategory = new Map<string, SnapshotProtocol[]>();
  for (const p of eligible) {
    if (p.category === null) continue;
    const list = byCategory.get(p.category);
    if (list !== undefined) list.push(p);
    else byCategory.set(p.category, [p]);
  }

  const globalMedian = fallbackPool.length > 0 ? trimmedMedian(fallbackPool.map((p) => p.mcap_usd! / p.tvl_usd), model.peer_trim_pct) : 1.0;
  const globalAnchor: PeerAnchor =
    fallbackPool.length > 0
      ? {
          multiplier: clamp((globalMedian + 1) / 2, model.peer_floor, model.peer_cap),
          raw_median: globalMedian,
          count: fallbackPool.length,
          scope: 'global',
          peer_names: fallbackPool.slice(0, 6).map((p) => p.name),
        }
      : {
          multiplier: 1.0,
          raw_median: 1.0,
          count: 0,
          scope: 'default',
          peer_names: [],
        };

  const cache = new Map<string, PeerAnchor>();
  return (category: string | null): PeerAnchor => {
    if (category === null) return globalAnchor;
    const hit = cache.get(category);
    if (hit !== undefined) return hit;

    const peers = byCategory.get(category) ?? [];
    let anchor: PeerAnchor;
    if (peers.length >= model.peer_min_count) {
      const rawMedian = trimmedMedian(peers.map((p) => p.mcap_usd! / p.tvl_usd), model.peer_trim_pct);
      anchor = {
        multiplier: clamp(rawMedian, model.peer_floor, model.peer_cap),
        raw_median: rawMedian,
        count: peers.length,
        scope: 'category',
        peer_names: peers.slice(0, 8).map((p) => p.name),
      };
    } else {
      anchor = globalAnchor;
    }
    cache.set(category, anchor);
    return anchor;
  };
}

/** Scores one protocol under peer-anchor-v2 and returns all multiplier components. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants = MODEL,
  peerAnchor?: PeerAnchor,
  watchlisted = false,
): {
  implied: number;
  peerMult: number;
  peerRawMedian: number;
  peerCount: number;
  peerScope: PeerScope;
  peerNames: string[];
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  watchlistMult: number;
  age: number | null;
} {
  const anchor: PeerAnchor = peerAnchor ?? { multiplier: 1.0, raw_median: 1.0, count: 0, scope: 'default', peer_names: [] };
  const age = ageDays(asOf, protocol.listed_at);
  const effectiveAge = Math.max(0, age ?? model.unknown_age_days);
  const growthPct = finiteOr(protocol.change_7d, 0);
  const growthMult = clamp(1 + model.growth_weight * Math.tanh(growthPct / model.growth_scale), model.growth_floor, model.growth_cap);
  const maturityMult = model.maturity_floor + model.maturity_range * (Math.min(effectiveAge, model.maturity_days) / model.maturity_days);
  const watchlistMult = watchlisted ? model.watchlist_boost : 1.0;

  const product = protocol.tvl_usd * anchor.multiplier * growthMult * maturityMult * watchlistMult;
  const rounded = Number.isFinite(product) ? Math.round(product) : 1;
  const implied = Math.min(model.implied_cap, Math.max(1, rounded));

  return {
    implied,
    peerMult: anchor.multiplier,
    peerRawMedian: anchor.raw_median,
    peerCount: anchor.count,
    peerScope: anchor.scope,
    peerNames: anchor.peer_names,
    growthPct,
    growthMult,
    maturityMult,
    watchlistMult,
    age,
  };
}

/** Formats one FarmStep into a 20..600-character instruction string. */
export function stepText(step: FarmStep): string {
  let line = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (line.length > 600) line = `${line.slice(0, 596)}...`;
  if (line.length < 20) line = `${line} Verify the official contract and hold the position.`;
  return line;
}

interface ChainProfile {
  gasAsset: string;
  coreAsset: string;
  gasSetup: string;
  gasTx: string;
}

function chainProfileFor(chain: string): ChainProfile {
  const c = chain.toLowerCase();
  if (c === 'ethereum') {
    return { gasAsset: 'ETH', coreAsset: 'ETH', gasSetup: '$10-$18 in ETH gas', gasTx: '$4-$8 in ETH gas per action' };
  }
  if (c === 'solana') {
    return { gasAsset: 'SOL', coreAsset: 'SOL', gasSetup: 'under $0.25 in SOL gas', gasTx: 'under $0.05 in SOL gas per action' };
  }
  if (c === 'sui') {
    return { gasAsset: 'SUI', coreAsset: 'SUI', gasSetup: 'under $0.30 in SUI gas', gasTx: 'under $0.05 in SUI gas per action' };
  }
  if (c === 'aptos') {
    return { gasAsset: 'APT', coreAsset: 'APT', gasSetup: 'under $0.25 in APT gas', gasTx: 'under $0.05 in APT gas per action' };
  }
  if (c === 'bitcoin' || c === 'babylon' || c === 'rootstock' || c === 'stacks' || c === 'core') {
    return { gasAsset: 'BTC', coreAsset: 'WBTC', gasSetup: '$4-$10 in network fees', gasTx: '$1-$4 in fees per action' };
  }
  if (c === 'bsc' || c === 'binance') {
    return { gasAsset: 'BNB', coreAsset: 'BNB', gasSetup: 'under $1 in BNB gas', gasTx: 'under $0.30 in BNB gas per action' };
  }
  if (c === 'avalanche') {
    return { gasAsset: 'AVAX', coreAsset: 'AVAX', gasSetup: 'under $1 in AVAX gas', gasTx: 'under $0.25 in AVAX gas per action' };
  }
  if (c === 'polygon') {
    return { gasAsset: 'POL', coreAsset: 'POL', gasSetup: 'under $0.25 in POL gas', gasTx: 'under $0.05 in POL gas per action' };
  }
  if (c === 'tron') {
    return { gasAsset: 'TRX', coreAsset: 'TRX', gasSetup: '$1-$3 in TRX bandwidth/energy', gasTx: 'under $1 in TRX energy' };
  }
  if (c === 'bittensor') {
    return { gasAsset: 'TAO', coreAsset: 'TAO', gasSetup: 'under $0.50 in TAO fees', gasTx: 'under $0.15 in TAO fees' };
  }
  if (c === 'ton') {
    return { gasAsset: 'TON', coreAsset: 'TON', gasSetup: 'under $0.30 in TON fees', gasTx: 'under $0.08 in TON fees' };
  }
  if (c === 'algorand') {
    return { gasAsset: 'ALGO', coreAsset: 'ALGO', gasSetup: 'under $0.10 in ALGO fees', gasTx: 'under $0.02 in ALGO fees' };
  }
  if (c === 'berachain') {
    return { gasAsset: 'BERA', coreAsset: 'BERA', gasSetup: 'under $0.50 in BERA gas', gasTx: 'under $0.10 in BERA gas' };
  }
  if (c === 'sonic') {
    return { gasAsset: 'S', coreAsset: 'S', gasSetup: 'under $0.20 in S gas', gasTx: 'under $0.05 in S gas' };
  }
  if (
    c === 'arbitrum' ||
    c === 'base' ||
    c === 'optimism' ||
    c === 'linea' ||
    c === 'scroll' ||
    c === 'mantle' ||
    c === 'ink' ||
    c === 'unichain' ||
    c === 'starknet' ||
    c === 'zksync era'
  ) {
    return { gasAsset: 'ETH', coreAsset: 'ETH', gasSetup: '$0.50-$2 in L2 ETH gas', gasTx: 'under $0.40 in L2 ETH gas' };
  }
  if (c === 'hyperliquid' || c === 'hyperevm') {
    return { gasAsset: 'HYPE', coreAsset: 'HYPE', gasSetup: 'under $0.50 in fees', gasTx: 'under $0.15 per transaction' };
  }
  return { gasAsset: 'gas token', coreAsset: 'USDC', gasSetup: '$1-$3 in network gas', gasTx: 'under $1 in gas per transaction' };
}

function capitalTierFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 300;
  if (tvlUsd >= 250_000_000) return 150;
  if (tvlUsd >= 50_000_000) return 100;
  if (tvlUsd >= 15_000_000) return 75;
  return 50;
}

function tvlTierLabel(tvlUsd: number): string {
  if (tvlUsd >= 1_000_000_000) return 'billion-dollar anchor';
  if (tvlUsd >= 250_000_000) return 'large-cap';
  if (tvlUsd >= 50_000_000) return 'mid-cap';
  return 'early-stage';
}

function holdScheduleFor(age: number | null): { days: number; rationale: string } {
  if (age === null) return { days: 45, rationale: 'listing age is unlisted, so spanning 45 days covers two typical monthly snapshot cycles' };
  if (age < 90) return { days: 60, rationale: `at ${age} days old it is early in its first season, which usually snapshots over 6-8 weeks` };
  if (age < 270) return { days: 45, rationale: `at ${age} days old a 45-day window captures a full epoch and loyalty multiplier step-up` };
  if (age < 730) return { days: 30, rationale: `at ${age} days old it is established enough that a 30-day active window builds meaningful weight` };
  return { days: 21, rationale: `at ${age} days old it is mature, so a focused 21-day residency verifies active participation without excess lockup` };
}

function momentumAdvice(change7d: number | null, capital: number, name: string): { text: string; cost: string; time: string } {
  if (change7d !== null && change7d >= 15) {
    return {
      text: `${name} grew ${change7d.toFixed(1)}% in 7d TVL: split your $${capital} into two weekly tranches so rapid inflows do not dilute early-week points, and track pool caps.`,
      cost: 'one extra gas fee to split entry',
      time: '10 minutes across week 2',
    };
  }
  if (change7d !== null && change7d <= -15) {
    return {
      text: `${name} saw ${change7d.toFixed(1)}% 7d TVL outflow: start with half of the $${capital} allocation, check exit liquidity and recent audit notices, then scale only once TVL stabilizes.`,
      cost: 'lower initial exposure until TVL steadies',
      time: '15 minutes to verify depth',
    };
  }
  return {
    text: `With steady 7d TVL (${change7d === null ? 'no 7d delta reported' : `${change7d >= 0 ? '+' : ''}${change7d.toFixed(1)}%`}), keep your $${capital} balance continuous and add one small qualifying touchpoint each week.`,
    cost: 'minimal weekly gas only',
    time: '5-10 minutes per week',
  };
}

/**
 * Derives a 5-step actionable farm plan strictly from a protocol's own snapshot attributes
 * (category, chains, TVL tier, age, and 7d TVL change), tailored per category family.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const primaryChain = p.chains[0] ?? 'its primary network';
  const secondaryChain = p.chains.length > 1 ? p.chains[1]! : null;
  const profile = chainProfileFor(primaryChain);
  const capital = capitalTierFor(p.tvl_usd);
  const halfCap = Math.max(25, Math.round(capital / 2));
  const borrowCap = Math.max(20, Math.round(capital * 0.4));
  const hold = holdScheduleFor(age);
  const tier = tvlTierLabel(p.tvl_usd);
  const cat = (p.category ?? '').toLowerCase();
  const momentum = momentumAdvice(p.change_7d, capital, p.name);
  const depositAsset = profile.coreAsset === 'USDC' ? 'USDC' : `USDC or ${profile.coreAsset}`;
  const lpPair = profile.coreAsset === 'USDC' ? 'USDC/USDT' : `${profile.coreAsset}/USDC`;

  let setupStep: FarmStep;
  let coreStep: FarmStep;
  let cadenceStep: FarmStep;

  if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral')) {
    setupStep = {
      text: `Create a dedicated wallet on ${primaryChain} funded with $${capital} in ${depositAsset} plus gas before interacting with ${p.name} (${tier}).`,
      cost: `$${capital} capital + ${profile.gasSetup}`,
      time: '10 minutes',
    };
    coreStep = {
      text: `Supply $${capital} of ${depositAsset} on ${p.name} (${primaryChain}), then borrow $${borrowCap} in USDC or stable debt while keeping your health factor above 2.0.`,
      cost: profile.gasTx,
      time: '15 minutes',
    };
    cadenceStep = {
      text: `Repay and re-borrow $10-$20 every two weeks or claim accrued interest so both lender and borrower ledgers record multi-epoch activity. ${momentum.text}`,
      cost: profile.gasTx,
      time: '10 minutes biweekly',
    };
  } else if (cat.includes('dex') || cat.includes('liquidity manager') || cat.includes('leveraged farm') || cat.includes('otc')) {
    setupStep = {
      text: `Fund a clean ${primaryChain} wallet with $${halfCap} in USDC and $${halfCap} in ${profile.coreAsset === 'USDC' ? 'USDT' : profile.coreAsset} so you can enter ${p.name} pools without forced swaps.`,
      cost: `$${capital} paired capital + ${profile.gasSetup}`,
      time: '10 minutes',
    };
    coreStep = {
      text: `Add $${capital} of balanced liquidity to ${p.name}'s deepest ${lpPair} pool on ${primaryChain} and execute two organic swaps across its main router.`,
      cost: `${profile.gasTx} + ~0.05%-0.30% swap fee`,
      time: '15 minutes',
    };
    cadenceStep = {
      text: `Rebalance out-of-range LP ticks once a week and route one routine swap through ${p.name} to stack both fee-volume and LP-duration scores. ${momentum.text}`,
      cost: profile.gasTx,
      time: '10 minutes weekly',
    };
  } else if (cat.includes('staking') || cat.includes('restak') || cat.includes('btc')) {
    const stakeAsset = cat.includes('btc') ? 'WBTC or native BTC' : profile.coreAsset;
    setupStep = {
      text: `Bridge or hold $${capital} of ${stakeAsset} on ${primaryChain} in an isolated farming wallet before staking through ${p.name}.`,
      cost: `$${capital} in ${stakeAsset} + ${profile.gasSetup}`,
      time: '10 minutes',
    };
    coreStep = {
      text: `Stake $${capital} of ${stakeAsset} into ${p.name} on ${primaryChain} to mint its liquid receipt token, keeping the receipt unstaked or in a partnered DeFi pool.`,
      cost: profile.gasTx,
      time: '10 minutes',
    };
    cadenceStep = {
      text: `Verify validator/operator delegation once per epoch and avoid rapid unstake churn so time-weighted restaking points compound uninterrupted. ${momentum.text}`,
      cost: 'zero extra capital if receipt stays staked',
      time: '5 minutes weekly',
    };
  } else if (cat.includes('bridge') || cat === 'chain') {
    const destChain = secondaryChain ?? 'a supported L2';
    setupStep = {
      text: `Hold $${capital} of USDC plus gas on both ${primaryChain} and ${destChain} in a dedicated address to qualify across ${p.name}'s cross-chain routes.`,
      cost: `$${capital} liquid USDC + ${profile.gasSetup}`,
      time: '10 minutes',
    };
    coreStep = {
      text: `Bridge $${capital} from ${primaryChain} to ${destChain} via ${p.name}'s canonical interface, then complete one native swap or deposit on ${destChain} with the bridged funds.`,
      cost: `${profile.gasTx} + ~$0.50-$3 bridge relayer fee`,
      time: '15 minutes',
    };
    cadenceStep = {
      text: `Run a second transfer of $${halfCap} across ${p.name} in a later week (including a return leg or second route) rather than batching all volume in one day. ${momentum.text}`,
      cost: profile.gasTx,
      time: '10 minutes per leg',
    };
  } else if (cat.includes('basis') || cat.includes('derivative') || cat.includes('option') || cat.includes('interest rate')) {
    setupStep = {
      text: `Allocate $${capital} of USDC margin to a dedicated ${primaryChain} wallet and review ${p.name}'s funding/settlement rules before opening exposure.`,
      cost: `$${capital} USDC margin + ${profile.gasSetup}`,
      time: '10 minutes',
    };
    coreStep = {
      text: `Deposit $${capital} USDC into ${p.name} on ${primaryChain} and open a low-leverage (1x-2x) delta-hedged or funding-capture position.`,
      cost: `${profile.gasTx} + ~0.02%-0.06% taker/maker fee`,
      time: '15 minutes',
    };
    cadenceStep = {
      text: `Roll or adjust your hedge weekly to accumulate clean maker/taker volume without paying heavy slippage, keeping margin utilization under 40%. ${momentum.text}`,
      cost: 'under $1 in fees per roll',
      time: '10 minutes weekly',
    };
  } else if (cat.includes('prediction')) {
    setupStep = {
      text: `Fund a dedicated ${primaryChain} address with $${capital} in USDC and gas to participate in ${p.name}'s active prediction markets.`,
      cost: `$${capital} USDC + ${profile.gasSetup}`,
      time: '5 minutes',
    };
    coreStep = {
      text: `Split $${capital} across three liquid ${p.name} markets on ${primaryChain} with staggered resolution dates instead of one single binary bet.`,
      cost: `${profile.gasTx} + standard market spread`,
      time: '15 minutes',
    };
    cadenceStep = {
      text: `Settle resolved shares weekly and redeploy $${halfCap} into fresh mid-duration markets to log steady realized volume and active weeks. ${momentum.text}`,
      cost: profile.gasTx,
      time: '10 minutes weekly',
    };
  } else if (cat.includes('curator') || cat.includes('allocator') || cat.includes('yield') || cat.includes('farm') || cat.includes('index')) {
    setupStep = {
      text: `Prepare $${capital} in ${depositAsset} on ${primaryChain} in a dedicated wallet and inspect the curated strategy cap on ${p.name}.`,
      cost: `$${capital} deposit asset + ${profile.gasSetup}`,
      time: '10 minutes',
    };
    coreStep = {
      text: `Deposit $${capital} into ${p.name}'s flagship audited vault on ${primaryChain}${secondaryChain ? ` (also active on ${secondaryChain})` : ''} and hold the vault share token in-wallet.`,
      cost: profile.gasTx,
      time: '10 minutes',
    };
    cadenceStep = {
      text: `Track vault APY, curator fee changes, and withdrawal queue timing each week; top up $25 if a new reward boost or epoch opens. ${momentum.text}`,
      cost: 'no fee to monitor; small gas only if topping up',
      time: '5-10 minutes weekly',
    };
  } else if (cat.includes('rwa') || cat.includes('cedefi') || cat.includes('stable') || cat.includes('payment') || cat.includes('card')) {
    setupStep = {
      text: `Verify whether ${p.name} on ${primaryChain} requires allowlist/KYC onboarding, then stage $${capital} in USDC on a dedicated address.`,
      cost: `$${capital} USDC + ${profile.gasSetup}`,
      time: '10-15 minutes',
    };
    coreStep = {
      text: `Mint or deposit $${capital} into ${p.name}'s yield-bearing stable or treasury instrument on ${primaryChain}, keeping the minted receipt active.`,
      cost: profile.gasTx,
      time: '10 minutes',
    };
    cadenceStep = {
      text: `Exercise at least one qualifying utility flow (transfer, redemption test, or collateralized LP) across separate weeks so activity is not single-tx. ${momentum.text}`,
      cost: profile.gasTx,
      time: '10 minutes biweekly',
    };
  } else if (cat.includes('governance') || cat.includes('insurance') || cat.includes('privacy')) {
    const verb = cat.includes('insurance') ? 'underwrite or purchase policy cover' : cat.includes('privacy') ? 'shield and transfer' : 'lock or vote on epoch gauges';
    setupStep = {
      text: `Fund a dedicated ${primaryChain} wallet with $${capital} in ${depositAsset} and bookmark ${p.name}'s verified app domain.`,
      cost: `$${capital} capital + ${profile.gasSetup}`,
      time: '5 minutes',
    };
    coreStep = {
      text: `Use $${capital} on ${p.name} (${primaryChain}) to ${verb} during the current epoch, keeping on-chain confirmation receipts.`,
      cost: profile.gasTx,
      time: '15 minutes',
    };
    cadenceStep = {
      text: `Repeat one epoch vote, renewal, or shielded session in a following week so your wallet records multi-interval participation. ${momentum.text}`,
      cost: profile.gasTx,
      time: '10 minutes biweekly',
    };
  } else {
    setupStep = {
      text: `Set aside a dedicated ${primaryChain} farming wallet with $${capital} in ${depositAsset} and gas for ${p.name}.`,
      cost: `$${capital} capital + ${profile.gasSetup}`,
      time: '10 minutes',
    };
    coreStep = {
      text: `Deposit or transact $${capital} through ${p.name}'s core contract on ${primaryChain}${secondaryChain ? ` or ${secondaryChain}` : ''} and hold the resulting position.`,
      cost: profile.gasTx,
      time: '15 minutes',
    };
    cadenceStep = {
      text: `Execute one qualifying protocol action each week so balance-weighted and active-week snapshots both register. ${momentum.text}`,
      cost: profile.gasTx,
      time: '10 minutes weekly',
    };
  }

  const holdStep: FarmStep = {
    text: `Maintain the ${p.name} position for at least ${hold.days} days: ${hold.rationale}.`,
    cost: `$${capital} remains deployed while holding`,
    time: `${hold.days} days`,
  };

  const exitSafetyStep: FarmStep = {
    text: `When claiming rewards or unwinding ${p.name}, use only links from the verified app UI, revoke unneeded token approvals afterward, and log wallet, dates, and tx hashes.`,
    cost: 'under $1 in revoke/claim gas; never pay third-party claim fees',
    time: '10 minutes',
  };

  return [setupStep, coreStep, cadenceStep, holdStep, exitSafetyStep];
}

/** Builds the ranked board: every watchlist slug first, then up to EARLY_ROWS pre-token rankable rows below floor_usd by TVL. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map<string, SnapshotProtocol>(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistSet = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();

  for (const slug of snapshot.watchlist) {
    const protocol = index.get(slug);
    if (protocol !== undefined) chosen.set(slug, protocol);
  }

  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || compareSlugs(a.slug, b.slug))
    .slice(0, EARLY_ROWS);

  for (const protocol of early) chosen.set(protocol.slug, protocol);

  const lookupPeer = buildPeerLookup(snapshot.protocols, model);
  const scored = [...chosen.values()].map((p) => {
    const watchlisted = watchlistSet.has(p.slug);
    const peerAnchor = lookupPeer(p.category);
    const score = impliedValue(p, snapshot.as_of, model, peerAnchor, watchlisted);
    return { p, watchlisted, score };
  });

  scored.sort((a, b) => b.score.implied - a.score.implied || compareSlugs(a.p.slug, b.p.slug));

  return scored.map((entry, idx) => {
    const { p, watchlisted, score } = entry;
    return {
      rank: idx + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      age_days: score.age,
      implied_value_usd: score.implied,
      model: {
        ...model,
        model_version: MODEL_VERSION,
        peer_multiplier: round4(score.peerMult),
        peer_raw_median: round4(score.peerRawMedian),
        peer_count: score.peerCount,
        peer_scope: score.peerScope,
        peer_names: score.peerNames,
        growth_pct: score.growthPct,
        growth_multiplier: round4(score.growthMult),
        maturity_multiplier: round4(score.maturityMult),
        watchlist_multiplier: round4(score.watchlistMult),
        watchlisted,
        age_days: score.age,
      },
      farm_steps: farmSteps(p, score.age).map(stepText),
    };
  });
}

/** Selects the top LIVE_ROWS live-token non-CEX protocols sorted by market cap descending. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || compareSlugs(a.slug, b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Projects a BoardRow into the dashboard's compact RadarRow shape. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    watchlisted: row.model.watchlisted,
    peer_multiplier: row.model.peer_multiplier,
    peer_raw_median: row.model.peer_raw_median,
    peer_count: row.model.peer_count,
    peer_scope: row.model.peer_scope,
    peer_names: row.model.peer_names,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    watchlist_multiplier: row.model.watchlist_multiplier,
    farm_steps: row.farm_steps,
  };
}

/** Builds both board.json rows and the dashboard's RadarData payload. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchlistSet = new Set(snapshot.watchlist);
  const earlySize = board.filter((r) => !watchlistSet.has(r.slug)).length;

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: earlySize,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** Parses and validates snapshot JSON text, throwing SnapshotError if malformed. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.as_of) || !Number.isFinite(Date.parse(`${obj.as_of}T00:00:00Z`))) {
    throw new SnapshotError('snapshot.json has no as_of date');
  }
  if (typeof obj.source !== 'string') {
    throw new SnapshotError('snapshot.json has no source');
  }
  if (typeof obj.floor_usd !== 'number' || !Number.isSafeInteger(obj.floor_usd) || obj.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(obj.protocols)) {
    throw new SnapshotError('snapshot.json has no protocols array');
  }
  if (!Array.isArray(obj.watchlist) || obj.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }

  const protocols: SnapshotProtocol[] = obj.protocols.map((entry, idx) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotError(`snapshot.json's protocol ${idx} is not an object`);
    }
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${idx} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });

  return {
    as_of: obj.as_of,
    source: obj.source,
    floor_usd: obj.floor_usd,
    protocols,
    watchlist: obj.watchlist as string[],
  };
}

/** Validates board invariants (watchlist coverage, contiguous ranks, sort order, non-degenerate values, farm steps). */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const boardSlugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((slug) => !boardSlugs.has(slug));
  if (missing.length > 0) {
    return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  }

  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  }

  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }

  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }

  for (const row of board) {
    const steps = row.farm_steps;
    if (steps.length < 3 || steps.length > 12) {
      return `${row.slug} has ${steps.length} farm steps`;
    }
    for (const step of steps) {
      if (step.length < 20 || step.length > 600) {
        return `${row.slug} has a farm step of ${step.length} characters`;
      }
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `${row.slug} has implied value ${row.implied_value_usd}`;
    }
  }

  return null;
}

/** Serializes RadarData into a standalone window.RADAR assignment script. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
