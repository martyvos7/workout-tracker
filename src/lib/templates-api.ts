"use client";
/** Program templates: Supabase reads and writes (snapshot logic lives in templates.ts). */
import { nameSchema } from "./plans";
import { toTemplate, type LibraryExercise, type ReadyMadeProgram } from "./ready-made";
import { sb } from "./supabase";
import { parseTemplateData, snapshotSplit, type ProgramTemplate, type SplitInput } from "./templates";

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

const norm = (t: ProgramTemplate): ProgramTemplate => ({ ...t, data: parseTemplateData(t.data) });

export async function listTemplates(trainerId: string): Promise<ProgramTemplate[]> {
  const rows = must<ProgramTemplate[]>(await sb().from("program_templates").select("*").eq("trainer_id", trainerId).order("updated_at", { ascending: false }));
  return rows.map(norm);
}

export async function getTemplate(id: string): Promise<ProgramTemplate | null> {
  const t = must<ProgramTemplate | null>(await sb().from("program_templates").select("*").eq("id", id).maybeSingle());
  return t ? norm(t) : null;
}

/** Save a split (a client's or my own) as a new template. */
export async function saveSplitAsTemplate(trainerId: string, name: string, split: SplitInput, exerciseName: (id: string) => string | undefined): Promise<ProgramTemplate> {
  const data = snapshotSplit(split, exerciseName);
  return norm(must<ProgramTemplate>(await sb().from("program_templates").insert({ trainer_id: trainerId, name: nameSchema.parse(name), data }).select().single()));
}

export async function renameTemplate(id: string, name: string) {
  must(await sb().from("program_templates").update({ name: nameSchema.parse(name) }).eq("id", id).select("id"));
}

export async function deleteTemplate(id: string) {
  must(await sb().from("program_templates").delete().eq("id", id).select("id"));
}

/** Copy a template into a client's account as a new split. Returns the new split id. */
export async function assignTemplate(templateId: string, clientId: string): Promise<string> {
  return must<string>(await sb().rpc("assign_template", { p_template: templateId, p_client: clientId }));
}

/** Add a ready-made program to my templates. */
export async function addReadyMade(trainerId: string, p: ReadyMadeProgram) {
  const names = [...new Set(p.days.flatMap((d) => d.lines.map(([name]) => name)))];
  const library = must<LibraryExercise[]>(await sb().from("exercises").select("id, name, default_increment_kg, default_rest_seconds").is("user_id", null).is("archived_at", null).in("name", names));
  must(await sb().from("program_templates").insert({ trainer_id: trainerId, name: p.name, data: toTemplate(p, library) }).select("id"));
}
