import { readFileSync } from "node:fs";

/**
 * Saved company valuations, read from a local stock-valuation call log
 * (`data/calls.ndjson` in that separate private repo: one JSON line per
 * save_valuation). Optional: with VALUATION_CALLS_PATH unset or the file
 * missing, every ticker simply has no valuation and nothing else changes.
 *
 * Read from disk rather than passed in by Claude, for the same reason drift
 * and watchlist status are recomputed server-side: no hand-copied numbers.
 * The valuation is decision support; it never changes a watchlist status
 * or a wave target.
 */

export type Lens = "favourable" | "mixed" | "unfavourable" | null;

export interface ValuationCall {
  date: string;
  ticker: string;
  /** currency of price, buy_below and base_value: the listing currency when the save has one */
  currency: string;
  price: number;
  buy_below: number;
  base_value: number;
  primary_model: string | null;
  data_as_of: string | null;
  lenses: { intrinsic: Lens; relative: Lens; qualitative: Lens; agreement: string | null };
}

/** Where today's price sits against the saved value range (same cut points as the intrinsic lens). */
export type ValuePosition = "at_or_below_buy_below" | "below_base" | "above_base";

export interface WatchlistValuation extends Omit<ValuationCall, "ticker" | "date" | "price"> {
  saved_on: string;
  price_at_save: number;
  /** current price vs buy-below / base value, in % (null without a current price) */
  price_vs_buy_below_pct: number | null;
  price_vs_base_pct: number | null;
  position: ValuePosition | null;
}

/** Same rule as stock-valuation's normalizeTicker: upper case, "." -> "-". */
export function normalizeTicker(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/\./g, "-");
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const lens = (v: unknown): Lens => (v === "favourable" || v === "mixed" || v === "unfavourable" ? v : null);

/**
 * Latest call per ticker. A later date wins; on the same date the later
 * line wins (a same-day re-save replaces that day's line upstream anyway).
 * Lines without a price, buy-below and base value (fact-sheet-only saves)
 * and unparseable lines are skipped.
 */
export function parseValuationCalls(text: string): Map<string, ValuationCall> {
  const latest = new Map<string, ValuationCall>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const date = typeof raw.date === "string" ? raw.date : null;
    const ticker = typeof raw.ticker === "string" ? normalizeTicker(raw.ticker) : null;
    // A filer that reports in another currency (e.g. CAD filings, USD
    // listing) has its top-level figures in the reporting currency and the
    // listing-currency figures in `quote`. Watchlist prices are listing
    // prices, so `quote` wins whenever it is there.
    const q = (raw.quote ?? null) as Record<string, unknown> | null;
    const src = q && num(q.price) != null ? q : raw;
    const currency = typeof src.currency === "string" ? src.currency : "USD";
    const price = num(src.price);
    const buyBelow = num(src.buy_below);
    const base = num(src.base_value);
    if (!date || !ticker || price == null || buyBelow == null || base == null) continue;
    const l = (raw.lenses ?? {}) as Record<string, unknown>;
    const call: ValuationCall = {
      date,
      ticker,
      currency,
      price,
      buy_below: buyBelow,
      base_value: base,
      primary_model: typeof raw.primary_model === "string" ? raw.primary_model : null,
      data_as_of: typeof raw.data_as_of === "string" ? raw.data_as_of : null,
      lenses: {
        intrinsic: lens(l.intrinsic),
        relative: lens(l.relative),
        qualitative: lens(l.qualitative),
        agreement: typeof l.agreement === "string" ? l.agreement : null,
      },
    };
    const prev = latest.get(ticker);
    if (!prev || call.date >= prev.date) latest.set(ticker, call);
  }
  return latest;
}

/** Reads VALUATION_CALLS_PATH; an empty map when unset or unreadable. */
export function readLatestValuations(): Map<string, ValuationCall> {
  const path = process.env.VALUATION_CALLS_PATH;
  if (!path) return new Map();
  try {
    return parseValuationCalls(readFileSync(path, "utf-8"));
  } catch (err) {
    console.error(`Saved valuations not read from ${path}: ${err}`);
    return new Map();
  }
}

const pct = (price: number, ref: number) => Math.round(((price - ref) / ref) * 1000) / 10;

export function valuationFor(
  symbol: string,
  currentPrice: number | null,
  calls: Map<string, ValuationCall>,
): WatchlistValuation | null {
  const call = calls.get(normalizeTicker(symbol));
  if (!call) return null;
  const { ticker: _t, date, price, ...rest } = call;
  let position: ValuePosition | null = null;
  if (currentPrice != null) {
    position = currentPrice <= call.buy_below ? "at_or_below_buy_below" : currentPrice <= call.base_value ? "below_base" : "above_base";
  }
  return {
    ...rest,
    saved_on: date,
    price_at_save: price,
    price_vs_buy_below_pct: currentPrice != null ? pct(currentPrice, call.buy_below) : null,
    price_vs_base_pct: currentPrice != null ? pct(currentPrice, call.base_value) : null,
    position,
  };
}
