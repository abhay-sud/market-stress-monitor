import { test } from "node:test";
import assert from "node:assert/strict";
import { computeWatchlistStatus } from "./watchlist.js";

test("watchlist status: a Wave 3-only ticker is measured against W3", () => {
  const t = { symbol: "AAA", name: "A", theme: "t", wave1_target: 175, wave2_target: 145, wave3_target: 125, max_position_usd: 1 };
  const price = (value: number) => ({ value, observation_date: "2026-11-27" }) as never;
  const [w3only] = computeWatchlistStatus([{ ...t, wave3_only: true }], [price(149)]);
  assert.equal(w3only.entry_target, "W3");
  assert.equal(w3only.status, "WATCH"); // 19.2% above W3, though below W1
  assert.equal(w3only.pct_above_wave1, -14.9);
  const [normal] = computeWatchlistStatus([t], [price(149)]);
  assert.equal(normal.entry_target, "W1");
  assert.equal(normal.status, "BUY_ZONE");
  const [none] = computeWatchlistStatus([{ ...t, wave3_only: true }], [null]);
  assert.equal(none.status, "NO_PRICE_DATA");
});
