/** The write queue's rules, without storage or network (see sync.ts). */
export type Table = "workout_sessions" | "session_exercises" | "sets";

export interface OutboxOp {
  key: string; // table:id, later ops for the same row replace earlier ones
  table: Table;
  kind: "upsert" | "delete";
  id: string;
  row?: Record<string, unknown>;
  queuedAt: number;
  error?: string;
}

const MAX_BATCH = 100;
const columns = (op: OutboxOp) => Object.keys(op.row ?? {}).sort().join();

/** Adds an op. A row that is already queued keeps its place (so parents stay before children) with the newest values. */
export function addOp(ops: OutboxOp[], op: OutboxOp): OutboxOp[] {
  const i = ops.findIndex((o) => o.key === op.key);
  if (i < 0) return [...ops, op];
  const old = ops[i];
  const next = op.kind === "upsert" && old.kind === "upsert" ? { ...op, row: { ...old.row, ...op.row } } : op;
  return ops.map((o, j) => (j === i ? next : o));
}

/**
 * What to send next: the first op that wasn't refused this round, plus the ones right behind it that
 * fit in the same request (same table, same columns). Order between tables never changes.
 */
export function nextBatch(ops: OutboxOp[], refused: ReadonlySet<string>, single = false): OutboxOp[] {
  const start = ops.findIndex((o) => !refused.has(o.key));
  if (start < 0) return [];
  const first = ops[start];
  if (single || first.kind === "delete") return [first];
  const batch = [first];
  for (const o of ops.slice(start + 1)) {
    if (batch.length >= MAX_BATCH || refused.has(o.key) || o.kind !== "upsert" || o.table !== first.table || columns(o) !== columns(first)) break;
    batch.push(o);
  }
  return batch;
}

/** Drops what the server confirmed, except rows that changed while the request was under way. */
export function removeSent(ops: OutboxOp[], sent: OutboxOp[]): OutboxOp[] {
  const at = new Map(sent.map((o) => [o.key, o.queuedAt]));
  return ops.filter((o) => at.get(o.key) !== o.queuedAt);
}
