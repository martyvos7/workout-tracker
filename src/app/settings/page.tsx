"use client";
import { displayLogin } from "@/lib/username";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { z } from "zod";
import { AvatarPicker } from "@/components/Avatar";
import { Stepper } from "@/components/Stepper";
import { BrandWord, Button, LinkButton, ConfirmButton, PageHeader, Segmented, Spinner } from "@/components/ui";
import { isAppAdmin } from "@/lib/admin";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/lib/sync";
import { myTrainer, removeLink } from "@/lib/trainer";
import type { Profile, Units } from "@/lib/types";
import { fromDisplay, toDisplay } from "@/lib/units";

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
    show_ratings: z.boolean(),
    logo_load: z.boolean(),
    show_warmups: z.boolean(),
    show_deload: z.boolean(),
    gender: z.enum(["male", "female"]),
    trainer_mode: z.boolean(),
    avatar_url: z.string().startsWith("data:image/").max(400000, "That photo is too big.").nullable(),
  })
  .partial();

export default function SettingsPage() {
  const { profile, updateProfile, user, signOut } = useAuth();
  const router = useRouter();
  const sync = useSyncStatus();
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [signOutBlocked, setSignOutBlocked] = useState(false);
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    if (user) isAppAdmin().then(setAdmin, () => setAdmin(false));
  }, [user]);
  const [trainer, setTrainer] = useState<{ trainer_id: string; username: string } | null>(null);
  useEffect(() => {
    if (user) myTrainer().then(setTrainer, () => setTrainer(null));
  }, [user]);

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

  return (
    <>
      <PageHeader title="Settings" subtitle={saved ? "Saved" : `Signed in as ${displayLogin(user.email)}`} />
      {err && (
        <p role="alert" className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {err}
        </p>
      )}
      <div className="flex flex-col gap-8">
        <Section title="Profile">
          <AvatarPicker src={profile.avatar_url} name={displayLogin(user.email)} onChange={(v) => save({ avatar_url: v })} />
          <Row label="Body model (muscle map on Progress)">
            <Segmented
              label="Body model"
              value={profile.gender ?? "male"}
              onChange={(v) => save({ gender: v })}
              options={[
                { value: "male", label: "Male" },
                { value: "female", label: "Female" },
              ]}
            />
          </Row>
        </Section>

        {profile.is_trainer && (
          <Section title="Mode">
            <Row label="App mode">
              <Segmented
                label="App mode"
                value={profile.trainer_mode ? "trainer" : "personal"}
                onChange={async (v) => {
                  await save({ trainer_mode: v === "trainer" });
                  router.push(v === "trainer" ? "/clients" : "/");
                }}
                options={[
                  { value: "personal", label: "Personal" },
                  { value: "trainer", label: "Trainer" },
                ]}
              />
            </Row>
            <p className="text-xs leading-relaxed text-dim">
              {profile.trainer_mode
                ? "Your clients' accounts: create them, edit their plans, and see their weights, history and progress."
                : "Your own workouts, plan and progress."}{" "}
              Switch any time; nothing is lost.
            </p>
          </Section>
        )}

        {!trainer && !profile.trainer_mode && (
          <Section title="Nutrition">
            <LinkButton href="/nutrition" className="w-full">
              Food log and targets
            </LinkButton>
          </Section>
        )}

        {trainer && (
          <Section title="Your trainer">
            <p className="text-sm text-muted">
              <span className="font-semibold text-ink">{trainer.username}</span> is your trainer and can see and edit your plan, workouts (including weights) and progress.
            </p>
            <LinkButton href="/trainer" className="w-full">
              Message {trainer.username}
            </LinkButton>
            <ConfirmButton
              label="Remove trainer"
              confirmLabel={`Tap again: remove ${trainer.username}`}
              onConfirm={async () => {
                setErr(null);
                try {
                  await removeLink(user.id, trainer.trainer_id);
                  setTrainer(null);
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            />
          </Section>
        )}

        <Section title="Display">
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
          <p className="text-xs leading-relaxed text-dim">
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
          <p className="text-xs leading-relaxed text-dim">
            A regression is a session where working volume dropped 10% or more without a weight increase. One bad day only means &quot;repeat the target&quot;. Set to 0 to never suggest reducing.
          </p>
          <Row label="Warm-up suggestions">
            <Segmented
              label="Warm-up suggestions"
              value={profile.show_warmups === false ? "off" : "on"}
              onChange={(v) => save({ show_warmups: v === "on" })}
              options={[
                { value: "off", label: "Off" },
                { value: "on", label: "On" },
              ]}
            />
          </Row>
          <p className="text-xs leading-relaxed text-dim">Suggests warm-up sets before big compound lifts like squats, bench and pulldowns, ramped to your working weight.</p>
          <Row label="Deload suggestions">
            <Segmented
              label="Deload suggestions"
              value={profile.show_deload === false ? "off" : "on"}
              onChange={(v) => save({ show_deload: v === "on" })}
              options={[
                { value: "off", label: "Off" },
                { value: "on", label: "On" },
              ]}
            />
          </Row>
          <p className="text-xs leading-relaxed text-dim">
            Every 4 to 8 weeks of training, Today offers a deload week, sooner if lifts stall or workouts feel harder. You can accept or decline it. A deload does 1–2 sets per exercise at 75–80% of your weight, stopping 4–5 reps short of failure, and your progress picks up where you left off.
          </p>
        </Section>

        {["martyn", "demo"].includes(displayLogin(user?.email).toLowerCase()) && (
          <Section title="Logo">
            <Row label="Logo text">
              <Segmented
                label="Logo text"
                value={profile.logo_load ? "load" : "scarsplit"}
                onChange={(v) => save({ logo_load: v === "load" })}
                options={[
                  { value: "scarsplit", label: "SCARSPLIT" },
                  { value: "load", label: "LOAD" },
                ]}
              />
            </Row>
            <p className="text-xs text-dim">Only the martyn and demo accounts see this switch, and it only changes the logo on this account.</p>
          </Section>
        )}

        {admin && (
          <Section title="Admin">
            <LinkButton href="/settings/admin" className="w-full">
              Open admin page
            </LinkButton>
            <p className="text-xs text-dim">App-wide usage numbers. Only you see this.</p>
          </Section>
        )}

        <Section title="History">
          <Row label="Workout ratings">
            <Segmented
              label="Workout ratings"
              value={profile.show_ratings ? "on" : "off"}
              onChange={(v) => save({ show_ratings: v === "on" })}
              options={[
                { value: "off", label: "Off" },
                { value: "on", label: "On" },
              ]}
            />
          </Row>
          <p className="text-xs leading-relaxed text-dim">Scores each workout out of 100 in History, strictly, on hitting your targets and beating last time.</p>
        </Section>

        <Section title="Sync">
          <p className="flex items-center gap-2 text-sm text-muted">
            <span aria-hidden className={`size-1.5 rounded-full ${sync.state === "offline" || sync.state === "error" ? "bg-warn" : sync.pending ? "bg-muted" : "bg-dim"}`} />
            Sync: {sync.state === "offline" ? "offline" : sync.state === "error" ? "problem, retrying" : sync.pending ? "saving" : "up to date"}
            {sync.pending > 0 && ` · ${sync.pending} change${sync.pending > 1 ? "s" : ""} waiting`}
          </p>
        </Section>

        <Section title="Account">
          {signOutBlocked ? (
            <div className="flex flex-col gap-2">
              <p className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn">
                {sync.pending} change{sync.pending === 1 ? " hasn't" : "s haven't"} synced yet. Signing out now will delete {sync.pending === 1 ? "it" : "them"} from this device. Reconnect and wait for &quot;Saved&quot; to keep them.
              </p>
              <ConfirmButton label="Sign out anyway" confirmLabel="Tap again: lose unsynced changes" onConfirm={() => doSignOut(true)} />
              <Button onClick={() => setSignOutBlocked(false)}>Cancel</Button>
            </div>
          ) : (
            <Button onClick={() => doSignOut(false)}>Sign out</Button>
          )}
        </Section>

        <p className="num pb-4 text-center text-xs text-dim"><BrandWord /> {displayLogin(user?.email).toLowerCase() === "scar" ? "by martyn & scar" : "by martyn"} v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0"}</p>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="label mb-3 border-b border-line pb-2">{title}</h2>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink">{label}</span>
      {children}
    </div>
  );
}

