"use client";
import { displayLogin } from "@/lib/username";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { z } from "zod";
import { Stepper } from "@/components/Stepper";
import { Button, Card, ConfirmButton, PageHeader, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { sb } from "@/lib/supabase";
import { useSyncStatus } from "@/lib/sync";
import type { Profile, Units } from "@/lib/types";
import { fmtNumber, fromDisplay, toDisplay } from "@/lib/units";

const profileSchema = z
  .object({
    preferred_units: z.enum(["kg", "lb"]),
    default_rest_seconds: z.number().int().min(0).max(1800),
    default_increment_kg: z.number().positive().max(50),
    default_target_sets: z.number().int().min(1).max(20),
    default_min_reps: z.number().int().min(1).max(100),
    default_max_reps: z.number().int().min(1).max(100),
    regressions_before_reduce: z.number().int().min(0).max(10),
    progression_style: z.enum(["conservative", "standard", "push"]),
    theme: z.enum(["dark", "light", "system"]),
  })
  .partial();

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export default function SettingsPage() {
  const { profile, updateProfile, user, signOut } = useAuth();
  const router = useRouter();
  const sync = useSyncStatus();
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [signOutBlocked, setSignOutBlocked] = useState(false);
  const [exporting, setExporting] = useState(false);

  if (!profile || !user) return <Spinner />;
  const units: Units = profile.preferred_units;

  const save = async (patch: Partial<Profile>) => {
    setErr(null);
    const parsed = profileSchema.safeParse(patch);
    if (!parsed.success) return setErr(parsed.error.issues[0].message);
    const merged = { ...profile, ...patch };
    if (merged.default_min_reps > merged.default_max_reps) return setErr("Minimum reps must be less than or equal to maximum reps.");
    try {
      await updateProfile(parsed.data as Partial<Profile>);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const doSignOut = async (force = false) => {
    const r = await signOut(force);
    if (r.blocked) return setSignOutBlocked(true);
    router.replace("/login");
  };

  const exportCsv = async () => {
    setExporting(true);
    setErr(null);
    try {
      const csv = await buildCsv(units);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "workout-history.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setErr(`Export failed: ${(e as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  const deleteAccount = async () => {
    setErr(null);
    const { error } = await sb().rpc("delete_my_account");
    if (error) return setErr(`Could not delete account: ${error.message}`);
    await signOut(true);
    router.replace("/login");
  };

  return (
    <>
      <PageHeader title="Settings" subtitle={saved ? "Saved" : `Signed in as ${displayLogin(user.email)}`} />
      {err && (
        <p role="alert" className="mb-3 rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
          {err}
        </p>
      )}
      <div className="flex flex-col gap-4">
        <Section title="Units & display">
          <Segmented
            label="Weight units"
            value={units}
            onChange={(v) => save({ preferred_units: v })}
            options={[
              { value: "kg", label: "Kilograms (kg)" },
              { value: "lb", label: "Pounds (lb)" },
            ]}
          />
          <p className="text-xs text-muted">Weights are stored precisely; switching units only changes how they are shown.</p>
          <Segmented
            label="Theme"
            value={profile.theme}
            onChange={(v) => save({ theme: v })}
            options={[
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
              { value: "system", label: "System" },
            ]}
          />
        </Section>

        <Section title="Defaults for new exercises">
          <Row label="Rest timer">
            <Stepper label="Default rest seconds" value={profile.default_rest_seconds} step={15} min={0} max={1800} decimals={0} suffix="seconds" onChange={(v) => save({ default_rest_seconds: v })} />
          </Row>
          <Row label={`Weight increment (${units})`}>
            <Stepper
              label={`Default increment in ${units}`}
              value={toDisplay(profile.default_increment_kg, units)}
              step={units === "kg" ? 0.25 : 0.5}
              min={units === "kg" ? 0.25 : 0.5}
              max={units === "kg" ? 50 : 110}
              suffix={units}
              onChange={(v) => save({ default_increment_kg: fromDisplay(v, units) })}
            />
          </Row>
          <Row label="Working sets">
            <Stepper label="Default working sets" value={profile.default_target_sets} step={1} min={1} max={20} decimals={0} suffix="sets" onChange={(v) => save({ default_target_sets: v })} />
          </Row>
          <div className="grid grid-cols-2 gap-2">
            <Row label="Min reps">
              <Stepper label="Default minimum reps" value={profile.default_min_reps} step={1} min={1} max={100} decimals={0} suffix="reps" onChange={(v) => save({ default_min_reps: v })} />
            </Row>
            <Row label="Max reps">
              <Stepper label="Default maximum reps" value={profile.default_max_reps} step={1} min={1} max={100} decimals={0} suffix="reps" onChange={(v) => save({ default_max_reps: v })} />
            </Row>
          </div>
        </Section>

        <Section title="Recommendations">
          <Row label="How hard should suggestions push you?">
            <Segmented
              label="Progression style"
              value={profile.progression_style ?? "push"}
              onChange={(v) => save({ progression_style: v })}
              options={[
                { value: "conservative", label: "Steady" },
                { value: "standard", label: "Standard" },
                { value: "push", label: "Push me" },
              ]}
            />
          </Row>
          <p className="text-xs text-muted">
            {(profile.progression_style ?? "push") === "push"
              ? "Push me: adds a rep to every set when building, aims for more reps after a weight jump, and allows bigger jumps on big lifts when you've improved two sessions in a row."
              : profile.progression_style === "standard"
                ? "Standard: adds a couple of reps per session and leaves a rep in reserve after a weight jump."
                : "Steady: adds one rep per session, one weight step at a time, with extra reps in reserve."}{" "}
            Weight jumps are always sized to the exercise: small lifts like lateral raises progress mostly through reps, big lifts like squats can take bigger jumps.
          </p>
          <Row label="Suggest reducing after this many regressions in a row">
            <Stepper label="Regressions before reduce" value={profile.regressions_before_reduce} step={1} min={0} max={10} decimals={0} suffix={profile.regressions_before_reduce === 0 ? "never" : "sessions"} onChange={(v) => save({ regressions_before_reduce: v })} />
          </Row>
          <p className="text-xs text-muted">
            A regression is a session where working volume dropped 10% or more without a weight increase. One bad day only means &quot;repeat the target&quot;. Set to 0 to never suggest reducing.
          </p>
        </Section>

        <InstallSection />

        <Section title="Your data">
          <Button onClick={exportCsv} disabled={exporting}>
            {exporting ? "Preparing…" : "Export workout history (CSV)"}
          </Button>
          <p className="text-xs text-muted">
            Sync: {sync.state === "offline" ? "offline" : sync.state === "error" ? "problem, retrying" : sync.pending ? "saving" : "up to date"}
            {sync.pending > 0 && ` · ${sync.pending} change${sync.pending > 1 ? "s" : ""} waiting`}
          </p>
        </Section>

        <Section title="Account">
          {signOutBlocked ? (
            <div className="flex flex-col gap-2">
              <p className="rounded-2xl bg-warn/15 px-4 py-3 text-sm text-warn">
                {sync.pending} change{sync.pending === 1 ? " hasn't" : "s haven't"} synced yet. Signing out now will delete {sync.pending === 1 ? "it" : "them"} from this device. Reconnect and wait for &quot;Saved&quot; to keep them.
              </p>
              <ConfirmButton label="Sign out anyway" confirmLabel="Tap again: lose unsynced changes" onConfirm={() => doSignOut(true)} />
              <Button onClick={() => setSignOutBlocked(false)}>Cancel</Button>
            </div>
          ) : (
            <Button onClick={() => doSignOut(false)}>Sign out</Button>
          )}
          <ConfirmButton label="Delete account and all data" confirmLabel="Tap again to permanently delete" onConfirm={deleteAccount} />
          <p className="text-xs text-muted">Deleting your account permanently removes your plans, exercises and workout history. Export first if you want a copy.</p>
        </Section>

        <p className="pb-4 text-center text-xs text-muted">Workout Tracker v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0"}</p>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <h2 className="mb-3 text-lg font-bold">{title}</h2>
      <div className="flex flex-col gap-3">{children}</div>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-muted">{label}</span>
      {children}
    </div>
  );
}

function InstallSection() {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [standalone, setStandalone] = useState(false);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    setStandalone(window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setStandalone(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return (
    <Section title="Install the app">
      {standalone ? (
        <p className="text-sm text-accent">Installed: you&apos;re using the home-screen app.</p>
      ) : (
        <>
          {prompt && (
            <Button
              variant="primary"
              onClick={async () => {
                await prompt.prompt();
                await prompt.userChoice;
                setPrompt(null);
              }}
            >
              Install Workout Tracker
            </Button>
          )}
          <div className={`text-sm ${ios ? "" : "text-muted"}`}>
            <p className="font-semibold">iPhone / iPad (Safari)</p>
            <p>Tap the Share button, then &quot;Add to Home Screen&quot;, then &quot;Add&quot;.</p>
          </div>
          <div className="text-sm text-muted">
            <p className="font-semibold text-ink">Android (Chrome)</p>
            <p>Tap the ⋮ menu, then &quot;Install app&quot; (or &quot;Add to Home screen&quot;).</p>
          </div>
          <p className="text-xs text-muted">Once installed, the app opens full screen and can reopen without a connection. Sets logged offline sync when you&apos;re back online.</p>
        </>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------
function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Neutralise spreadsheet formula injection in free-text cells (numbers like -5 are left alone).
  if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

interface ExportRow {
  set_number: number;
  set_type: string;
  weight_kg: number;
  reps: number;
  notes: string | null;
  completed_at: string | null;
  session_exercises: {
    notes: string | null;
    exercises: { name: string } | { name: string }[] | null;
    workout_sessions: { name: string; started_at: string; status: string } | { name: string; started_at: string; status: string }[] | null;
  } | null;
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

async function buildCsv(units: Units): Promise<string> {
  const rows: ExportRow[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await sb()
      .from("sets")
      .select("set_number, set_type, weight_kg, reps, notes, completed_at, session_exercises!inner(notes, exercises(name), workout_sessions!inner(name, started_at, status))")
      .eq("is_completed", true)
      .order("completed_at", { ascending: true })
      .range(from, from + page - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as ExportRow[]));
    if (!data || data.length < page) break;
  }
  const header = ["date", "session", "exercise", "set_number", "set_type", "weight_kg", `weight_${units}`, "reps", "set_notes", "exercise_notes"];
  const lines = [header.join(",")];
  const flat = rows
    .map((r) => {
      const se = r.session_exercises;
      const ws = one(se?.workout_sessions);
      return { r, se, ws, ex: one(se?.exercises) };
    })
    .filter((x) => x.ws && x.ws.status !== "abandoned")
    .sort((a, b) => a.ws!.started_at.localeCompare(b.ws!.started_at) || a.r.set_number - b.r.set_number);
  for (const { r, se, ws, ex } of flat) {
    const kg = Number(r.weight_kg);
    lines.push(
      [ws!.started_at.slice(0, 10), ws!.name, ex?.name ?? "", r.set_number, r.set_type, fmtNumber(kg), fmtNumber(toDisplay(kg, units)), r.reps, r.notes, se?.notes].map(csvCell).join(","),
    );
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}
