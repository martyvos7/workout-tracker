"use client";
/** Database calls for invite links (ONB-1) and the intake form (ONB-3). Pure logic: invites.ts, intake.ts. */
import { cleanAnswers, consentChanges, normalizeAnswers, type ConsentRow, type ConsentState, type IntakeAnswers } from "./intake";
import type { ClientInvite } from "./invites";
import { sb } from "./supabase";

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

// ---------------------------------------------------------------- invites (trainer)
export async function listInvites(): Promise<ClientInvite[]> {
  return must<ClientInvite[]>(await sb().from("client_invites").select("*").order("created_at", { ascending: false }).limit(100)) ?? [];
}

export async function createInvite(note: string): Promise<ClientInvite> {
  return must<ClientInvite>(await sb().rpc("create_invite", { p_note: note.trim() || null }));
}

/** Revoking deletes the invite, so the link stops working. */
export async function revokeInvite(id: string) {
  must(await sb().from("client_invites").delete().eq("id", id).select("id"));
}

/** My reusable link's code; made on first use. `fresh` replaces it, so the old link and QR code stop working. */
export async function myJoinLink(fresh = false): Promise<string> {
  return must<string>(await sb().rpc("my_join_link", { p_new: fresh }));
}

export interface JoinRequest {
  client_id: string;
  username: string;
  created_at: string;
}
/** People who used my reusable link and wait for my answer. */
export async function listJoinRequests(): Promise<JoinRequest[]> {
  return must<JoinRequest[]>(await sb().rpc("list_join_requests")) ?? [];
}
export async function answerJoinRequest(clientId: string, accept: boolean) {
  must(await sb().rpc("answer_join_request", { p_client: clientId, p_accept: accept }));
}

// ---------------------------------------------------------------- invites (joining)
export interface JoinInfo {
  /** A link that keeps working: the trainer accepts each person who uses it. */
  reusable: boolean;
  trainer_username: string;
  brand_name: string | null;
  welcome: string | null;
  logo: string | null;
  avatar_url: string | null;
}
/** Who sent this link; null when it doesn't work (any more). */
export async function joinInfo(token: string): Promise<JoinInfo | null> {
  return (must<JoinInfo[]>(await sb().rpc("join_info", { p_token: token })) ?? [])[0] ?? null;
}

export async function joinTrainer(token: string): Promise<"joined" | "requested"> {
  return must<"joined" | "requested">(await sb().rpc("join_trainer", { p_token: token }));
}

/** The trainer I'm waiting for, after using a reusable link. */
export async function myJoinRequest(): Promise<{ trainer_username: string } | null> {
  return (must<{ trainer_username: string }[]>(await sb().rpc("my_join_request")) ?? [])[0] ?? null;
}
export async function cancelJoinRequest(userId: string) {
  must(await sb().from("join_requests").delete().eq("client_id", userId).select("client_id"));
}

// ---------------------------------------------------------------- becoming a trainer
export type TrainerRequest = "none" | "waiting" | "paused" | "trainer";
export async function myTrainerRequest(): Promise<TrainerRequest> {
  return must<TrainerRequest>(await sb().rpc("my_trainer_request"));
}
export async function requestTrainer(on: boolean) {
  must(await sb().rpc("request_trainer", { p_on: on }));
}

// ---------------------------------------------------------------- intake
export interface Intake {
  answers: IntakeAnswers;
  submitted_at: string;
  updated_at: string;
}

export async function getIntake(userId: string): Promise<Intake | null> {
  const row = must<{ answers: unknown; submitted_at: string; updated_at: string } | null>(
    await sb().from("intake_responses").select("answers, submitted_at, updated_at").eq("user_id", userId).maybeSingle(),
  );
  return row ? { ...row, answers: normalizeAnswers(row.answers) } : null;
}

export async function getConsentRows(userId: string): Promise<ConsentRow[]> {
  return must<ConsentRow[]>(await sb().from("consents").select("id, kind, granted, recorded_at").eq("user_id", userId).order("recorded_at", { ascending: true }).limit(500)) ?? [];
}

/** Saves my answers, then appends any consent choices that changed. */
export async function saveIntake(userId: string, answers: IntakeAnswers, consents: ConsentState, history: ConsentRow[]) {
  must(await sb().from("intake_responses").upsert({ user_id: userId, answers: cleanAnswers(answers) }, { onConflict: "user_id" }).select("user_id"));
  const changes = consentChanges(history, consents);
  if (changes.length) must(await sb().from("consents").insert(changes.map((c) => ({ ...c, user_id: userId }))).select("id"));
}
