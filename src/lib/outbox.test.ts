import assert from "node:assert/strict";
import { test } from "node:test";
import { addOp, nextBatch, type OutboxOp, removeSent, type Table } from "./outbox.ts";

let at = 0;
const op = (table: Table, id: string, row: Record<string, unknown> | null = {}): OutboxOp => ({ key: `${table}:${id}`, table, id, kind: row ? "upsert" : "delete", row: row ? { id, ...row } : undefined, queuedAt: ++at });
const ids = (ops: OutboxOp[]) => ops.map((o) => o.id);
const none = new Set<string>();

test("rows of one table go together, parents before children", () => {
  const q = [op("workout_sessions", "w"), op("session_exercises", "a"), op("session_exercises", "b"), op("sets", "1")];
  assert.deepEqual(ids(nextBatch(q, none)), ["w"]);
  assert.deepEqual(ids(nextBatch(q.slice(1), none)), ["a", "b"]);
  assert.deepEqual(ids(nextBatch(q.slice(1), none, true)), ["a"]);
});

test("different columns and deletes are never mixed into one request", () => {
  assert.deepEqual(ids(nextBatch([op("sets", "1", { reps: 5 }), op("sets", "2", { reps: 5, level: 3 })], none)), ["1"]);
  assert.deepEqual(ids(nextBatch([op("sets", "1"), op("sets", "2", null)], none)), ["1"]);
  assert.deepEqual(ids(nextBatch([op("sets", "2", null), op("sets", "1")], none)), ["2"]);
});

test("a refused op doesn't hold up the rest", () => {
  const q = [op("sets", "bad"), op("sets", "good")];
  assert.deepEqual(ids(nextBatch(q, new Set(["sets:bad"]))), ["good"]);
  assert.deepEqual(nextBatch(q, new Set(["sets:bad", "sets:good"])), []);
});

test("a newer change to a queued row keeps its place and merges", () => {
  const q = addOp([op("sets", "1", { reps: 5, weight_kg: 60 }), op("sets", "2")], op("sets", "1", { reps: 6 }));
  assert.deepEqual(ids(q), ["1", "2"]);
  assert.deepEqual(q[0].row, { id: "1", reps: 6, weight_kg: 60 });
});

test("a row that changed while it was being sent stays queued", () => {
  const sent = [op("sets", "1"), op("sets", "2")];
  const q = addOp(sent, op("sets", "2", { reps: 9 }));
  assert.deepEqual(ids(removeSent(q, sent)), ["2"]);
});
