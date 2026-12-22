import { test } from "node:test";
import assert from "node:assert/strict";
import { inviteStatus, inviteStatusText, inviteUrl, parseInviteCode, sortInvites, type ClientInvite } from "./invites.ts";

const now = new Date("2026-12-22T12:00:00Z");
const inv = (p: Partial<ClientInvite>): ClientInvite => ({
  id: "1", trainer_id: "t", token: "abc", note: null, created_at: "2026-12-22T00:00:00Z",
  expires_at: "2027-01-05T12:00:00Z", used_by: null, used_at: null, ...p,
});

test("inviteUrl builds the join link", () => {
  assert.equal(inviteUrl("https://app.test/", "aB-_9x"), "https://app.test/join?code=aB-_9x");
  assert.equal(inviteUrl("https://app.test", "a+b"), "https://app.test/join?code=a%2Bb");
});

test("inviteStatus", () => {
  assert.equal(inviteStatus(inv({}), now), "open");
  assert.equal(inviteStatus(inv({ expires_at: "2026-12-22T12:00:00Z" }), now), "expired");
  assert.equal(inviteStatus(inv({ used_by: "u", used_at: "2026-12-22T01:00:00Z", expires_at: "2020-01-01T00:00:00Z" }), now), "used");
});

test("inviteStatusText", () => {
  assert.equal(inviteStatusText(inv({}), now), "Expires in 14 days");
  assert.equal(inviteStatusText(inv({ expires_at: "2026-12-23T13:00:00Z" }), now), "Expires in 1 day");
  assert.equal(inviteStatusText(inv({ expires_at: "2026-12-22T18:00:00Z" }), now), "Expires today");
  assert.equal(inviteStatusText(inv({ expires_at: "2026-12-01T00:00:00Z" }), now), "Expired");
  assert.equal(inviteStatusText(inv({ used_by: "u" }), now), "Used");
});

test("sortInvites puts open ones first, newest first", () => {
  const list = [
    inv({ id: "used", used_by: "u", created_at: "2026-12-22T05:00:00Z" }),
    inv({ id: "old", created_at: "2026-12-20T00:00:00Z" }),
    inv({ id: "new", created_at: "2026-12-21T00:00:00Z" }),
  ];
  assert.deepEqual(sortInvites(list, now).map((i) => i.id), ["new", "old", "used"]);
});

test("parseInviteCode", () => {
  assert.equal(parseInviteCode("  abcDEF_-12  "), "abcDEF_-12");
  assert.equal(parseInviteCode(null), null);
  assert.equal(parseInviteCode("abc"), null);
  assert.equal(parseInviteCode("bad code!"), null);
});
