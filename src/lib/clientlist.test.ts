import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFlags, filterClients, filterCounts, labelCounts, sortClients, trainingFirst, type CheckinFlags } from "./clientlist.ts";

const c = (id: string, username: string, workouts_7d = 1, live_since: string | null = null) => ({ client_id: id, username, workouts_7d, live_since });
const list = [c("a", "Scar"), c("b", "bob", 0), c("d", "dan", 0, "2026-12-21T08:00:00Z")];
const flags: Record<string, CheckinFlags> = { a: { toReview: 2, state: "submitted" }, b: { toReview: 0, state: "overdue" }, d: { toReview: 0, state: "off" } };

test("search matches username, case-insensitive", () => {
  assert.deepEqual(filterClients(list, "sc", "all", flags).map((x) => x.client_id), ["a"]);
  assert.equal(filterClients(list, "  ", "all", flags).length, 3);
});

test("filters: review, overdue, quiet (training now is not quiet)", () => {
  assert.deepEqual(filterClients(list, "", "review", flags).map((x) => x.client_id), ["a"]);
  assert.deepEqual(filterClients(list, "", "overdue", flags).map((x) => x.client_id), ["b"]);
  assert.deepEqual(filterClients(list, "", "quiet", flags).map((x) => x.client_id), ["b"]);
  assert.deepEqual(filterCounts(list, flags), { all: 3, review: 1, overdue: 1, quiet: 1 });
});

test("missing flags never match check-in filters", () => {
  assert.equal(filterClients(list, "", "review", {}).length, 0);
  assert.equal(filterClients(list, "", "overdue", {}).length, 0);
});

test("buildFlags counts unreviewed and reports off without a schedule", () => {
  const f = buildFlags(["a", "b"], [], [
    { client_id: "a", due_on: "2026-12-14", status: "submitted" },
    { client_id: "a", due_on: "2026-12-07", status: "reviewed" },
  ], new Date("2026-12-21T10:00:00Z"));
  assert.equal(f.a.toReview, 1);
  assert.equal(f.a.state, "off");
  assert.equal(f.b.toReview, 0);
});

test("training now comes first, latest start on top, the rest keep their order", () => {
  const all = [c("a", "adrian"), c("b", "ben", 1, "2026-12-21T08:00:00Z"), c("c", "chloe", 0), c("d", "dan", 0, "2026-12-21T08:30:00+00:00")];
  assert.deepEqual(trainingFirst(all).map((x) => x.client_id), ["d", "b", "a", "c"]);
  assert.deepEqual(all.map((x) => x.client_id), ["a", "b", "c", "d"]);
});

test("sorting: by name, by last workout both ways (never trained is longest ago), by newest", () => {
  const s = (username: string, last_workout_at: string | null, linked_at: string) => ({ username, last_workout_at, linked_at });
  const all = [s("zoe", "2026-12-20T08:00:00Z", "2026-01-01T00:00:00Z"), s("adam", null, "2026-03-01T00:00:00Z"), s("mia", "2026-12-22T08:00:00Z", "2026-02-01T00:00:00Z")];
  const names = (by: Parameters<typeof sortClients>[1]) => sortClients(all, by).map((x) => x.username);
  assert.deepEqual(names("name"), ["adam", "mia", "zoe"]);
  assert.deepEqual(names("recent"), ["mia", "zoe", "adam"]);
  assert.deepEqual(names("longest"), ["adam", "zoe", "mia"]);
  assert.deepEqual(names("newest"), ["adam", "mia", "zoe"]);
  assert.equal(all[0].username, "zoe");
});

test("labels filter the list, are searchable and are counted", () => {
  const labels = { a: ["Gym", "Online"], b: ["Online"] };
  assert.deepEqual(filterClients(list, "", "label:Online", flags, labels).map((x) => x.client_id), ["a", "b"]);
  assert.deepEqual(filterClients(list, "gym", "all", flags, labels).map((x) => x.client_id), ["a"]);
  assert.deepEqual(filterClients(list, "", "label:Gone", flags, labels), []);
  assert.deepEqual(labelCounts(labels), [{ label: "Gym", n: 1 }, { label: "Online", n: 2 }]);
});
