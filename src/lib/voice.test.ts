import { test } from "node:test";
import assert from "node:assert/strict";
import { clock, pickMessageMime } from "./voice.ts";

test("records MP4 where possible so iPhones can play it, WebM otherwise", () => {
  assert.equal(pickMessageMime(() => true)?.ext, "mp4");
  assert.deepEqual(pickMessageMime((t) => t.startsWith("audio/webm")), { mime: "audio/webm;codecs=opus", ext: "webm" });
  assert.equal(pickMessageMime(() => false), null);
});

test("clock", () => {
  assert.equal(clock(0), "0:00");
  assert.equal(clock(7.9), "0:07");
  assert.equal(clock(92), "1:32");
  assert.equal(clock(-1), "0:00");
});
