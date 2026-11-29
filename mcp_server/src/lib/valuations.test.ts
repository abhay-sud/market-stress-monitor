import { test } from "node:test";
import assert from "node:assert/strict";
import { parseValuationCalls, valuationFor, normalizeTicker } from "./valuations.js";

const line = (o: Record<string, unknown>) => JSON.stringify(o);
const base = {
  ticker: "AAA",
  price: 100,
  buy_below: 60,
  base_value: 80,
  primary_model: "dcf",
  lenses: { intrinsic: "unfavourable", relative: "mixed", qualitative: "mixed", agreement: "mixed" },
  data_as_of: "2026-09-30",
};

test("latest call per ticker wins, by date then line order", () => {
  const calls = parseValuationCalls(
    [
      line({ ...base, date: "2026-11-28", base_value: 70 }),
      line({ ...base, date: "2026-11-29", base_value: 80 }),
      line({ ...base, date: "2026-11-27", base_value: 50 }),
      line({ ...base, date: "2026-11-29", base_value: 90 }),
    ].join("\n"),
  );
  assert.equal(calls.get("AAA")?.base_value, 90);
  assert.equal(calls.get("AAA")?.date, "2026-11-29");
});

test("skips bad lines and saves without values", () => {
  const calls = parseValuationCalls(
    ["not json", line({ ...base, date: "2026-11-29", buy_below: null }), "", line({ ...base, ticker: "BBB", date: "2026-11-29" })].join("\r\n"),
  );
  assert.equal(calls.has("AAA"), false);
  assert.equal(calls.has("BBB"), true);
});

test("unknown lens values become null", () => {
  const calls = parseValuationCalls(line({ ...base, date: "2026-11-29", lenses: { intrinsic: "great" } }));
  assert.equal(calls.get("AAA")?.lenses.intrinsic, null);
  assert.equal(calls.get("AAA")?.lenses.agreement, null);
});

test("ticker normalization matches stock-valuation", () => {
  assert.equal(normalizeTicker(" brk.b "), "BRK-B");
  const calls = parseValuationCalls(line({ ...base, ticker: "BRK-B", date: "2026-11-29" }));
  assert.ok(valuationFor("BRK.B", 70, calls));
});

test("position and percentages against today's price", () => {
  const calls = parseValuationCalls(line({ ...base, date: "2026-11-29" }));
  const at = (p: number | null) => valuationFor("AAA", p, calls);
  assert.equal(at(60)?.position, "at_or_below_buy_below");
  assert.equal(at(80)?.position, "below_base");
  assert.equal(at(100)?.position, "above_base");
  assert.equal(at(100)?.price_vs_base_pct, 25);
  assert.equal(at(100)?.price_vs_buy_below_pct, 66.7);
  assert.equal(at(null)?.position, null);
  assert.equal(at(null)?.saved_on, "2026-11-29");
  assert.equal(at(null)?.price_at_save, 100);
  assert.equal(valuationFor("ZZZ", 10, calls), null);
});

test("a foreign filer's listing-currency quote wins over reporting-currency figures", () => {
  const calls = parseValuationCalls(
    line({ ...base, ticker: "FGN", date: "2026-11-29", currency: "CAD", price: 91.14, buy_below: 24.1, base_value: 32.14,
      quote: { currency: "USD", price: 63.97, buy_below: 16.91, base_value: 22.56, fx_rate: 1.4247, fx_date: "2026-11-27" } }),
  );
  const v = valuationFor("FGN", 63.97, calls);
  assert.equal(v?.currency, "USD");
  assert.equal(v?.base_value, 22.56);
  assert.equal(v?.price_at_save, 63.97);
  assert.equal(v?.position, "above_base");
  const usd = parseValuationCalls(line({ ...base, date: "2026-11-29" }));
  assert.equal(usd.get("AAA")?.currency, "USD");
});
