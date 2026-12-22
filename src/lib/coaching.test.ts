import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCue, cleanVideoUrl, coachingFor, cuesByExercise, linkSource, pickMedia, videoFileProblem, videoPath, youtubeId, type ExerciseMedia } from "./coaching.ts";

test("cleanVideoUrl", () => {
  assert.equal(cleanVideoUrl(""), null);
  assert.equal(cleanVideoUrl("  "), null);
  assert.equal(cleanVideoUrl("youtu.be/dQw4w9WgXcQ"), "https://youtu.be/dQw4w9WgXcQ");
  assert.throws(() => cleanVideoUrl("http://example.com/v.mp4"), /https/);
  assert.throws(() => cleanVideoUrl("javascript:alert(1)"));
  assert.throws(() => cleanVideoUrl(`https://example.com/${"a".repeat(600)}`), /too long/);
});

test("youtubeId", () => {
  const id = "dQw4w9WgXcQ";
  for (const u of [`https://www.youtube.com/watch?v=${id}&t=10`, `https://youtu.be/${id}?si=x`, `https://m.youtube.com/watch?v=${id}`, `https://www.youtube.com/shorts/${id}`, `https://www.youtube.com/embed/${id}`, `https://www.youtube-nocookie.com/embed/${id}`])
    assert.equal(youtubeId(u), id, u);
  assert.equal(youtubeId("https://vimeo.com/123"), null);
  assert.equal(youtubeId("https://youtube.com/watch?v=short"), null);
  assert.equal(youtubeId("https://evil.com/watch?v=dQw4w9WgXcQ"), null);
});

test("linkSource embeds YouTube without cookies, other links open as links", () => {
  const yt = linkSource("https://youtu.be/dQw4w9WgXcQ");
  assert.equal(yt?.kind, "youtube");
  assert.ok(yt?.kind === "youtube" && yt.embed.startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"));
  assert.deepEqual(linkSource("https://vimeo.com/1"), { kind: "link", href: "https://vimeo.com/1" });
  assert.equal(linkSource("http://vimeo.com/1"), null);
  assert.equal(linkSource(null), null);
});

const media = (trainer: string, ex: string, extra: Partial<ExerciseMedia> = {}): ExerciseMedia => ({ trainer_id: trainer, exercise_id: ex, video_url: null, video_path: null, cue: null, ...extra });

test("pickMedia prefers my trainer's media over my own", () => {
  const m = pickMedia([media("me", "e1", { cue: "mine" }), media("coach", "e1", { cue: "coach" }), media("me", "e2", { cue: "only mine" })], "me");
  assert.equal(m.get("e1")?.cue, "coach");
  assert.equal(m.get("e2")?.cue, "only mine");
  const m2 = pickMedia([media("coach", "e1", { cue: "coach" }), media("me", "e1", { cue: "mine" })], "me");
  assert.equal(m2.get("e1")?.cue, "coach");
});

test("coachingFor priorities", () => {
  assert.deepEqual(coachingFor({}), { cue: null, video: null });
  const m = media("t", "e", { cue: "Trainer cue", video_url: "https://vimeo.com/1" });
  assert.equal(coachingFor({ plannedCue: "Plan cue", media: m }).cue, "Plan cue");
  assert.equal(coachingFor({ plannedCue: "  ", media: m }).cue, "Trainer cue");
  assert.deepEqual(coachingFor({ media: m, exerciseVideoUrl: "https://youtu.be/dQw4w9WgXcQ" }).video, { kind: "link", href: "https://vimeo.com/1" });
  assert.equal(coachingFor({ exerciseVideoUrl: "https://youtu.be/dQw4w9WgXcQ" }).video?.kind, "youtube");
  assert.deepEqual(coachingFor({ media: { ...m, video_path: "t/e.mp4" } }).video, { kind: "upload", path: "t/e.mp4" });
});

test("cuesByExercise", () => {
  assert.deepEqual(
    cuesByExercise([
      { exercise_id: "a", coach_cue: "second", sort_order: 2 },
      { exercise_id: "a", coach_cue: "first", sort_order: 1 },
      { exercise_id: "b", coach_cue: " ", sort_order: 0 },
      { exercise_id: "c", coach_cue: null },
    ]),
    { a: "first" },
  );
});

test("cleanCue", () => {
  assert.equal(cleanCue("  Brace   hard \n"), "Brace hard");
  assert.equal(cleanCue(""), null);
  assert.equal(cleanCue(null), null);
  assert.throws(() => cleanCue("x".repeat(281)));
});

test("video files", () => {
  assert.equal(videoPath("t", "e", { name: "clip.MOV", type: "video/quicktime" }), "t/e.mov");
  assert.equal(videoPath("t", "e", { name: "clip", type: "" }), "t/e.mp4");
  assert.equal(videoFileProblem({ size: 1000, type: "video/mp4" }), null);
  assert.match(videoFileProblem({ size: 60 * 1024 * 1024, type: "video/mp4" })!, /50 MB/);
  assert.match(videoFileProblem({ size: 10, type: "image/png" })!, /MP4/);
});
