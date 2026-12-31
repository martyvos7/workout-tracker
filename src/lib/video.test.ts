import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_VIDEO_SECONDS, VIDEO_BITRATE, videoExt, videoSize } from "./video.ts";

test("videos are sent at 720p at most, same shape, even sizes", () => {
  assert.deepEqual(videoSize(3840, 2160), { w: 1280, h: 720, fits: false });
  assert.deepEqual(videoSize(1080, 1920), { w: 720, h: 1280, fits: false });
  assert.deepEqual(videoSize(640, 480), { w: 640, h: 480, fits: true });
  const odd = videoSize(1179, 2556);
  assert.equal(odd.w % 2 + odd.h % 2, 0);
});

test("the longest video stays under the 50 MB limit, sound included", () => {
  assert.ok(((VIDEO_BITRATE * 1.1 + 256_000) * MAX_VIDEO_SECONDS) / 8 < 50 * 1024 * 1024);
});

test("only file types other phones play are sent unconverted", () => {
  assert.equal(videoExt("video/mp4;codecs=avc1"), "mp4");
  assert.equal(videoExt("video/quicktime"), "mov");
  assert.equal(videoExt("video/x-matroska"), null);
  assert.equal(videoExt(""), null);
});
