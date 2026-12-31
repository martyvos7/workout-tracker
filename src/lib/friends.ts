import { useEffect, useState } from "react";
import { sb } from "./supabase";

/** Messaging switch (martyn turned it off 2026-12-18): hides the Message button, unread badges and the chat page. Flip to true to bring it back. */
export const MESSAGES_ENABLED = false;

/** Adding friends switch (martyn paused it 2026-12-23): hides the add form and Accept, and stops counting requests in the badge.
 *  Existing friends keep working and pending requests are kept. Flip to true to bring it back. */
export const ADD_FRIENDS_ENABLED: boolean = false;

export interface Friendship {
  id: string;
  friend_id: string;
  username: string | null;
  status: "pending" | "accepted";
  direction: "incoming" | "outgoing";
  created_at: string;
}

/** A friend's completed workout: exercise names and reps per completed working set. No weights.
 *  Cardio exercises have empty reps and total minutes instead. */
export interface FriendWorkout {
  session_id: string;
  name: string;
  started_at: string;
  completed_at: string | null;
  exercises: { name: string; reps: number[]; minutes?: number | null; pr?: boolean }[];
}

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

export async function listFriendships(): Promise<Friendship[]> {
  return must(await sb().rpc("list_friendships")) ?? [];
}

/** Returns "sent" | "accepted" (they had already asked you) | "already_sent" | "already_friends". */
export async function sendFriendRequest(username: string): Promise<string> {
  return must(await sb().rpc("send_friend_request", { p_username: username }));
}

export async function respondFriendRequest(id: string, accept: boolean): Promise<void> {
  must(await sb().rpc("respond_friend_request", { p_id: id, p_accept: accept }));
}

/** Cancel an outgoing request, or unfriend. */
export async function removeFriendship(id: string): Promise<void> {
  must(await sb().rpc("remove_friendship", { p_id: id }));
}

export async function friendWorkouts(friendId: string, limit = 20): Promise<FriendWorkout[]> {
  return must(await sb().rpc("friend_workouts", { p_friend: friendId, p_limit: limit })) ?? [];
}

/** A friend's workout scores (0-100) by session id. Only workouts their app has posted a score for. */
export async function friendWorkoutScores(friendId: string, limit = 30): Promise<Record<string, number>> {
  const rows: { session_id: string; score: number }[] = must(await sb().rpc("friend_workout_scores", { p_friend: friendId, p_limit: limit })) ?? [];
  return Object.fromEntries(rows.map((r) => [r.session_id, r.score]));
}

export interface ChatMessage {
  id: string;
  mine: boolean;
  body: string;
  created_at: string;
  delivered_at: string | null;
  read_at: string | null;
  hearted_by_me: boolean;
  hearted_by_them: boolean;
  /** A referenced workout (trainer <-> client chat). Body can be null when only a workout was shared. */
  ref_session_id?: string | null;
  ref_name?: string | null;
  ref_started_at?: string | null;
  ref_exercise_count?: number | null;
  ref_set_count?: number | null;
  /** A referenced plan day from the client's split. */
  ref_day_id?: string | null;
  ref_day_name?: string | null;
  ref_split_name?: string | null;
  ref_day_exercise_count?: number | null;
  /** A voice message: its recording (see voice-data.ts) and length. Body is null. */
  voice_path?: string | null;
  voice_seconds?: number | null;
  /** A photo (see chat-photos.ts), with the caption as body. View-once photos have no path. */
  photo_path?: string | null;
  photo_once?: boolean;
  photo_w?: number | null;
  photo_h?: number | null;
  /** View-once photos only. Null on a client's photo to their trainer: clients aren't told what their trainer opened. */
  photo_opened?: boolean | null;
  /** A video (see chat-videos.ts); photo_path is its first frame. View-once videos have only the length. */
  video_path?: string | null;
  video_seconds?: number | null;
}

export interface ChatDay {
  day_id: string;
  day_name: string;
  split_name: string;
  exercise_count: number;
}
/** The client's plan days (whichever side of the chat is the client), to reference in a message. */
export async function chatDays(otherId: string): Promise<ChatDay[]> {
  return must(await sb().rpc("chat_days", { p_other: otherId })) ?? [];
}

export interface ChatWorkout {
  session_id: string;
  name: string;
  started_at: string;
  exercise_count: number;
  set_count: number;
}
/** Recent workouts of the client in this chat (whichever side is the client), to reference in a message. */
export async function chatWorkouts(otherId: string): Promise<ChatWorkout[]> {
  return must(await sb().rpc("chat_workouts", { p_other: otherId, p_limit: 30 })) ?? [];
}

/** Toggle my heart on a chat message; returns whether it's now hearted. */
export async function toggleMessageHeart(id: string): Promise<boolean> {
  return must(await sb().rpc("toggle_message_heart", { p_id: id }));
}

export async function sendChatMessage(friendId: string, body: string, ref?: { sessionId?: string | null; dayId?: string | null }): Promise<string> {
  return must(await sb().rpc("send_chat_message_v3", { p_to: friendId, p_body: body, p_session: ref?.sessionId ?? null, p_day: ref?.dayId ?? null }));
}

export async function getChat(friendId: string, limit = 100): Promise<ChatMessage[]> {
  return must(await sb().rpc("get_chat_v7", { p_friend: friendId, p_limit: limit })) ?? [];
}

export async function markChatRead(friendId: string): Promise<void> {
  must(await sb().rpc("mark_chat_read", { p_friend: friendId }));
}

/** Unread message count per friend id. */
export async function unreadMessageCounts(): Promise<Record<string, number>> {
  const rows: { friend_id: string; unread: number }[] = must(await sb().rpc("unread_message_counts")) ?? [];
  return Object.fromEntries(rows.map((r) => [r.friend_id, r.unread]));
}

/** Typing indicator: heartbeat while typing (throttle on the caller), cleared on send. */
export async function setTyping(friendId: string): Promise<void> {
  must(await sb().rpc("set_typing", { p_friend: friendId }));
}
export async function clearTyping(friendId: string): Promise<void> {
  must(await sb().rpc("clear_typing", { p_friend: friendId }));
}
export async function friendTyping(friendId: string): Promise<boolean> {
  return !!must(await sb().rpc("friend_typing", { p_friend: friendId }));
}

/** A friend's workout in progress right now: names, reps and cardio minutes only. Never weights. */
export interface LiveWorkout {
  session_id: string;
  name: string;
  started_at: string;
  exercises: { name: string; reps: number[]; minutes: number | null; target_sets: number; skipped: boolean }[];
}

export async function friendLiveWorkout(friendId: string): Promise<LiveWorkout | null> {
  const rows: LiveWorkout[] = must(await sb().rpc("friend_live_workout", { p_friend: friendId })) ?? [];
  return rows[0] ?? null;
}

/** Friends training right now, keyed by friend id. */
export async function friendsLive(): Promise<Record<string, { name: string; started_at: string }>> {
  const rows: { friend_id: string; name: string; started_at: string }[] = must(await sb().rpc("friends_live")) ?? [];
  return Object.fromEntries(rows.map((r) => [r.friend_id, { name: r.name, started_at: r.started_at }]));
}

// Profile pictures of accepted friends (friend id -> small data URL). Fetched once per page load.
let avatarsP: Promise<Record<string, string>> | null = null;
export function friendAvatars(refresh = false): Promise<Record<string, string>> {
  if (!avatarsP || refresh) {
    const p = (async () => {
      const r = await sb().rpc("friend_avatars");
      if (r.error) throw new Error(r.error.message);
      return Object.fromEntries(((r.data ?? []) as { friend_id: string; avatar_url: string }[]).map((a) => [a.friend_id, a.avatar_url]));
    })();
    p.catch(() => {
      if (avatarsP === p) avatarsP = null;
    });
    avatarsP = p;
  }
  return avatarsP;
}

export function useFriendAvatars(refresh = false): Record<string, string> {
  const [m, setM] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    friendAvatars(refresh)
      .then((x) => alive && setM(x))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [refresh]);
  return m;
}

/** A friend's plans: splits, days and exercises with sets x rep range. Never weights. */
export interface FriendPlan {
  name: string;
  days: { name: string; exercises: { name: string; sets: number; min_reps: number; max_reps: number; cardio: boolean }[] }[];
}

export async function friendPlans(friendId: string): Promise<FriendPlan[]> {
  return must(await sb().rpc("friend_plans", { p_friend: friendId })) ?? [];
}

/** Heartbeat: mark me as active now (server ignores calls within 30s of the last one). */
export async function touchLastSeen(): Promise<void> {
  must(await sb().rpc("touch_last_seen"));
}

/** When each accepted friend last had the app open, keyed by friend id. */
export async function friendsLastSeen(): Promise<Record<string, string>> {
  const rows: { friend_id: string; last_seen_at: string }[] = must(await sb().rpc("friends_last_seen")) ?? [];
  return Object.fromEntries(rows.map((r) => [r.friend_id, r.last_seen_at]));
}
