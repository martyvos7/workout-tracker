"use client";
/** Supabase reads/writes for check-ins (tables from 20261222000400_checkins.sql). */
import { tr } from "./i18n.ts";
import { sb } from "./supabase";
import { uid } from "./uid";
import {
  DEFAULT_FORM,
  type Answer,
  type Checkin,
  type CheckinFeedback,
  type CheckinForm,
  type CheckinSchedule,
  type Question,
} from "./checkins";

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

const VOICE_BUCKET = "checkin-voice";

// ----- Forms (trainer) -----

export async function listForms(trainerId: string): Promise<CheckinForm[]> {
  return must<CheckinForm[]>(await sb().from("checkin_forms").select("*").eq("trainer_id", trainerId).order("created_at")) ?? [];
}

/** A trainer with no forms gets the starter one. Concurrent calls share one seed, so it is made once. */
const seeding = new Map<string, Promise<CheckinForm[]>>();
export async function listFormsSeeded(trainerId: string): Promise<CheckinForm[]> {
  const forms = await listForms(trainerId);
  if (forms.length) return forms;
  let p = seeding.get(trainerId);
  if (!p) {
    p = (async () => {
      const again = await listForms(trainerId);
      if (again.length) return again;
      const created = must<CheckinForm>(await sb().from("checkin_forms").insert({ trainer_id: trainerId, name: DEFAULT_FORM.name, questions: DEFAULT_FORM.questions }).select("*").single());
      return [created];
    })().finally(() => seeding.delete(trainerId));
    seeding.set(trainerId, p);
  }
  return p;
}

export async function getForm(id: string): Promise<CheckinForm | null> {
  return must<CheckinForm | null>(await sb().from("checkin_forms").select("*").eq("id", id).maybeSingle());
}

export async function saveForm(trainerId: string, id: string | null, name: string, questions: Question[]): Promise<CheckinForm> {
  if (id) return must<CheckinForm>(await sb().from("checkin_forms").update({ name, questions }).eq("id", id).select("*").single());
  return must<CheckinForm>(await sb().from("checkin_forms").insert({ trainer_id: trainerId, name, questions }).select("*").single());
}

export async function deleteForm(id: string): Promise<void> {
  const r = await sb().from("checkin_forms").delete().eq("id", id);
  if (r.error) {
    if ((r.error as { code?: string }).code === "23503") throw new Error(tr`A client still uses this form. Give them another one first.`);
    throw r.error;
  }
}

/** How many clients use each form. */
export async function formUsage(trainerId: string): Promise<Record<string, number>> {
  const rows = must<{ form_id: string }[]>(await sb().from("checkin_schedules").select("form_id").eq("trainer_id", trainerId)) ?? [];
  const out: Record<string, number> = {};
  for (const r of rows) out[r.form_id] = (out[r.form_id] ?? 0) + 1;
  return out;
}

// ----- Schedules -----

export async function getSchedule(clientId: string): Promise<CheckinSchedule | null> {
  return must<CheckinSchedule | null>(await sb().from("checkin_schedules").select("*").eq("client_id", clientId).maybeSingle());
}

export async function saveSchedule(s: Omit<CheckinSchedule, "created_at" | "updated_at">): Promise<CheckinSchedule> {
  return must<CheckinSchedule>(await sb().from("checkin_schedules").upsert(s, { onConflict: "client_id" }).select("*").single());
}

// ----- Check-ins -----

export async function listCheckins(clientId: string, limit = 60): Promise<Checkin[]> {
  return must<Checkin[]>(await sb().from("checkins").select("*").eq("client_id", clientId).order("due_on", { ascending: false }).limit(limit)) ?? [];
}

export async function getCheckin(id: string): Promise<Checkin | null> {
  return must<Checkin | null>(await sb().from("checkins").select("*").eq("id", id).maybeSingle());
}

/** Client: send (or update before review) the check-in for a due date. */
export async function submitCheckin(p: { existingId: string | null; clientId: string; trainerId: string; formId: string; dueOn: string; answers: Answer[] }): Promise<Checkin> {
  if (p.existingId) return must<Checkin>(await sb().from("checkins").update({ answers: p.answers }).eq("id", p.existingId).select("*").single());
  return must<Checkin>(
    await sb().from("checkins").insert({ client_id: p.clientId, trainer_id: p.trainerId, form_id: p.formId, due_on: p.dueOn, answers: p.answers }).select("*").single(),
  );
}

export async function setReviewed(id: string, reviewed: boolean): Promise<Checkin> {
  return must<Checkin>(await sb().from("checkins").update({ status: reviewed ? "reviewed" : "submitted" }).eq("id", id).select("*").single());
}

/** Client: my trainer's id (link row is readable by the client). */
export async function myTrainerId(clientId: string): Promise<string | null> {
  const r = must<{ trainer_id: string } | null>(await sb().from("trainer_clients").select("trainer_id").eq("client_id", clientId).maybeSingle());
  return r?.trainer_id ?? null;
}

// ----- Feedback -----

export async function listFeedback(checkinIds: string[]): Promise<CheckinFeedback[]> {
  if (!checkinIds.length) return [];
  return must<CheckinFeedback[]>(await sb().from("checkin_feedback").select("*").in("checkin_id", checkinIds).order("created_at")) ?? [];
}

/** Trainer: leave feedback, optionally with a recorded voice note. */
export async function addFeedback(p: { checkinId: string; clientId: string; body: string; voice: { blob: Blob; mime: string; ext: "webm" | "mp4" } | null }): Promise<CheckinFeedback> {
  const id = uid();
  let voice_path: string | null = null;
  if (p.voice) {
    voice_path = `${p.clientId}/${id}.${p.voice.ext}`;
    const up = await sb().storage.from(VOICE_BUCKET).upload(voice_path, p.voice.blob, { contentType: p.voice.mime.split(";")[0], upsert: false });
    if (up.error) throw up.error;
  }
  const r = await sb().from("checkin_feedback").insert({ id, checkin_id: p.checkinId, body: p.body.trim(), voice_path }).select("*").single();
  if (r.error) {
    if (voice_path) await sb().storage.from(VOICE_BUCKET).remove([voice_path]);
    throw r.error;
  }
  return r.data as CheckinFeedback;
}

export async function deleteFeedback(f: CheckinFeedback): Promise<void> {
  must(await sb().from("checkin_feedback").delete().eq("id", f.id));
  if (f.voice_path) await sb().storage.from(VOICE_BUCKET).remove([f.voice_path]);
}

export async function voiceUrl(path: string): Promise<string> {
  const r = await sb().storage.from(VOICE_BUCKET).createSignedUrl(path, 3600);
  if (r.error) throw r.error;
  return r.data.signedUrl;
}
