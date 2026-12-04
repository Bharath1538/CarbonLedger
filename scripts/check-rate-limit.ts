// Self-check for the sliding-window limiter: npx tsx scripts/check-rate-limit.ts
import assert from "node:assert/strict";
import { check } from "../src/lib/rateLimit";

const t0 = 1_000_000;
for (let i = 0; i < 3; i++) assert.equal(check("k", 3, t0 + i * 10_000).ok, true); // hits at 0 s, 10 s, 20 s
const blocked = check("k", 3, t0 + 30_000);
assert.equal(blocked.ok, false);
assert.equal(blocked.retryAfterSec, 30); // oldest hit (0 s) leaves the window at 60 s
assert.equal(check("k", 3, t0 + 60_000).ok, true); // 0 s hit slid out, one slot free
assert.equal(check("k", 3, t0 + 60_001).ok, false); // 10 s, 20 s, 60 s still inside
assert.equal(check("other", 3, t0 + 30_000).ok, true); // clients are counted separately
console.log("rate limit: sliding window OK");
