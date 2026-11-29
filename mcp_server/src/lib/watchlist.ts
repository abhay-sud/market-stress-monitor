import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { load, dump } from "js-yaml";
import type { DataPointRow } from "./supabase.js";
import { valuationFor, type ValuationCall, type WatchlistValuation } from "./valuations.js";

export interface WatchlistTicker {
  symbol: string;
  name: string;
  theme: string;
  wave1_target: number;
  wave2_target: number;
  wave3_target: number;
  wave3_only?: boolean;
  max_position_usd: number;
}

export interface WatchlistFile {
  updated_at: string;
  updated_by?: string;
  tickers: WatchlistTicker[];
}

function watchlistPath(): string {
  // WATCHLIST_PATH if set, otherwise watchlist.yaml next to PORTFOLIO_PATH.
  const explicit = process.env.WATCHLIST_PATH;
  if (explicit) return explicit;
  const portfolio = process.env.PORTFOLIO_PATH;
  if (!portfolio) throw new Error("Neither WATCHLIST_PATH nor PORTFOLIO_PATH is set — see mcp_server/.env.example");
  return join(dirname(portfolio), "watchlist.yaml");
}

/**
 * Reads local_state/watchlist.yaml (or wherever WATCHLIST_PATH
 * points). Same trust boundary as portfolio.ts's readPortfolio() — never
 * touches the network, personal position sizing never leaves this machine.
 */
export function readWatchlist(): WatchlistFile {
  let raw: string;
  try {
    raw = readFileSync(watchlistPath(), "utf-8");
  } catch (err) {
    throw new Error(
      `Could not read watchlist file at ${watchlistPath()}. Copy ` +
        `local_state/watchlist.example.yaml to local_state/watchlist.yaml ` +
        `and fill in real values, or fix WATCHLIST_PATH. (${err})`,
    );
  }
  return load(raw) as WatchlistFile;
}

/**
 * Overwrites the watchlist file with a full replacement ticker list. Full
 * replacement (not a merge) keeps this simple and auditable — the caller
 * (write_watchlist tool) is expected to pass the complete updated list, not
 * a partial patch, so nothing silently disappears from a stale merge.
 */
export function writeWatchlist(tickers: WatchlistTicker[], updatedBy: string): WatchlistFile {
  const file: WatchlistFile = {
    updated_at: new Date().toISOString().slice(0, 10),
    updated_by: updatedBy,
    tickers,
  };
  writeFileSync(watchlistPath(), dump(file, { noRefs: true }), "utf-8");
  return file;
}

export type WatchlistStatus = "BUY_ZONE" | "WATCH" | "WAIT" | "NO_PRICE_DATA";

export interface WatchlistStatusEntry extends WatchlistTicker {
  current_price: number | null;
  price_as_of: string | null;
  pct_above_wave1: number | null;
  /** the target the status is measured against: W1, or W3 for a Wave 3-only ticker */
  entry_target: "W1" | "W3";
  pct_above_entry: number | null;
  status: WatchlistStatus;
  /** latest saved valuation from stock-valuation, if any (decision support; never changes status) */
  valuation: WatchlistValuation | null;
}

// Matches the exact bands from local_state/master-prompt-original.md's
// original watchlist design — preserved here as the deterministic
// replacement for Claude eyeballing "is this near its target" via web search.
// A Wave 3-only ticker is measured against W3, its only valid buy level
// (until 2026-11-29 it was measured against W1, so it read BUY_ZONE above
// the one target it can actually be bought at).
function classifyStatus(pctAboveEntry: number): WatchlistStatus {
  if (pctAboveEntry <= 0) return "BUY_ZONE";
  if (pctAboveEntry <= 20) return "WATCH";
  return "WAIT";
}

export function computeWatchlistStatus(
  tickers: WatchlistTicker[],
  prices: (DataPointRow | null)[],
  valuations: Map<string, ValuationCall> = new Map(),
): WatchlistStatusEntry[] {
  return tickers.map((ticker, i) => {
    const price = prices[i];
    const entryTarget = ticker.wave3_only ? "W3" : "W1";
    if (!price) {
      return { ...ticker, current_price: null, price_as_of: null, pct_above_wave1: null, entry_target: entryTarget, pct_above_entry: null, status: "NO_PRICE_DATA", valuation: valuationFor(ticker.symbol, null, valuations) };
    }
    const pctAbove = (target: number) => Math.round(((price.value - target) / target) * 1000) / 10;
    const pctAboveEntry = pctAbove(ticker.wave3_only ? ticker.wave3_target : ticker.wave1_target);
    return {
      ...ticker,
      current_price: price.value,
      price_as_of: price.observation_date,
      pct_above_wave1: pctAbove(ticker.wave1_target),
      entry_target: entryTarget,
      pct_above_entry: pctAboveEntry,
      status: classifyStatus(pctAboveEntry),
      valuation: valuationFor(ticker.symbol, price.value, valuations),
    };
  });
}
