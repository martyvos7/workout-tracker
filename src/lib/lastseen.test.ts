import { test } from "node:test";
import assert from "node:assert/strict";
import { lastSeenText } from "./lastseen.ts";

const now = new Date("2026-12-20T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const M = 60000, H = 60 * M, D = 24 * H;

test("lastSeenText", () => {
  assert.equal(lastSeenText(null, now), null);
  assert.equal(lastSeenText("nope", now), null);
  assert.equal(lastSeenText(ago(30 * 1000), now), "Active now");
  assert.equal(lastSeenText(ago(-5 * M), now), "Active now"); // clock skew
  assert.equal(lastSeenText(ago(5 * M), now), "Active 5m ago");
  assert.equal(lastSeenText(ago(59 * M), now), "Active 59m ago");
  assert.equal(lastSeenText(ago(2 * H + 10 * M), now), "Active 2h ago");
  assert.equal(lastSeenText(ago(30 * H), now), "Active yesterday");
  assert.equal(lastSeenText(ago(3 * D), now), "Active 3d ago");
  assert.equal(lastSeenText(ago(15 * D), now), "Active 2w ago");
  assert.equal(lastSeenText(ago(40 * D), now), "Active over a month ago");
});
