import { sb } from "./supabase";

export interface Friendship {
  id: string;
  friend_id: string;
  username: string | null;
  status: "pending" | "accepted";
  direction: "incoming" | "outgoing";
  created_at: string;
}

/** A friend's completed workout: exercise names and reps per completed working set. No weights. */
export interface FriendWorkout {
  session_id: string;
  name: string;
  started_at: string;
  completed_at: string | null;
  exercises: { name: string; reps: number[] }[];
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

export interface Poke {
  id: string;
  from_username: string | null;
  created_at: string;
}

/** Send a "1 more rep!" poke to a friend. */
export async function pokeFriend(friendId: string): Promise<void> {
  must(await sb().rpc("poke_friend", { p_friend: friendId }));
}

export async function myUnseenPokes(): Promise<Poke[]> {
  return must(await sb().rpc("my_unseen_pokes")) ?? [];
}

export async function markPokesSeen(): Promise<void> {
  must(await sb().rpc("mark_pokes_seen"));
}
