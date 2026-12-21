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

// ---------------------------------------------------------------- invites (joining)
export async function inviteInfo(token: string): Promise<{ trainer_username: string | null; valid: boolean }> {
  const rows = must<{ trainer_username: string | null; valid: boolean }[]>(await sb().rpc("invite_info", { p_token: token })) ?? [];
  return rows[0] ?? { trainer_username: null, valid: false };
}

export async function acceptInvite(token: string): Promise<{ trainer_id: string; trainer_username: string }> {
  const rows = must<{ trainer_id: string; trainer_username: string }[]>(await sb().rpc("accept_invite", { p_token: token })) ?? [];
  return rows[0];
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
