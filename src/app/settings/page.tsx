"use client";
import { capitalize, language, type Language, LANGUAGES, switchLanguage, tr, trText } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import { displayLogin } from "@/lib/username";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { z } from "zod";
import { AvatarPicker } from "@/components/Avatar";
import { LanguageWheel } from "@/components/settings/LanguageWheel";
import { ChoiceRow, LinkRow, NumberRow, PickerRow, Row, Section, SwitchRow } from "@/components/settings/rows";
import { BrandWord, Button, ConfirmButton, PageHeader, Segmented, Spinner } from "@/components/ui";
import { isAppAdmin } from "@/lib/admin";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/lib/sync";
import { myTrainer } from "@/lib/trainer";
import { cancelJoinRequest, myJoinRequest, myTrainerRequest, requestTrainer, type TrainerRequest } from "@/lib/onboarding-api";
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
    language: z.enum(["en", "es", "fr", "de", "pt", "it"]),
    avatar_url: z.string().startsWith("data:image/").max(400000, tr`That photo is too big.`).nullable(),
  })
  .partial();

export default function SettingsPage() {
  const { profile, updateProfile, user, signOut } = useAuth();
  const router = useRouter();
  const sync = useSyncStatus();
  const [err, setErr] = useState<string | null>(null);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [languageErr, setLanguageErr] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [saved, setSaved] = useState(false);
  const [signOutBlocked, setSignOutBlocked] = useState(false);
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    if (user) isAppAdmin().then(setAdmin, () => setAdmin(false));
  }, [user]);
  /** The trainer I asked to join, and where my own request for trainer access stands (null = unknown). */
  const [asked, setAsked] = useState<{ trainer_username: string } | null>(null);
  const [access, setAccess] = useState<TrainerRequest | null>(null);
  const [trainer, setTrainer] = useState<{ username: string } | null>(null);
  useEffect(() => {
    if (!user) return;
    myTrainer().then(setTrainer, () => setTrainer(null));
    myJoinRequest().then(setAsked, () => {});
    myTrainerRequest().then(setAccess, () => {});
  }, [user]);

  if (!profile || !user) return <Spinner />;
  const units: Units = profile.preferred_units;

  const save = async (patch: Partial<Profile>) => {
    setErr(null);
    const parsed = profileSchema.safeParse(patch);
    if (!parsed.success) return setErr(parsed.error.issues[0].message);
    const merged = { ...profile, ...patch };
    if (merged.default_min_reps > merged.default_max_reps) return setErr(tr`Minimum reps must be less than or equal to maximum reps.`);
    try {
      await updateProfile(parsed.data as Partial<Profile>);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      setErr(trText((e as Error).message));
    }
  };

  const askForAccess = async (on: boolean) => {
    setErr(null);
    try {
      await requestTrainer(on);
      setAccess(on ? "waiting" : "none");
    } catch (e) {
      setErr(trText((e as Error).message));
    }
  };
  const takeBackRequest = async () => {
    setErr(null);
    try {
      await cancelJoinRequest(user.id);
      setAsked(null);
    } catch (e) {
      setErr(trText((e as Error).message));
    }
  };

  const pickLanguage = async (l: Language) => {
    if (l === language()) return setLanguageOpen(false);
    setLanguageErr(null);
    setSwitching(true);
    try {
      await updateProfile({ language: l });
      await switchLanguage(l);
    } catch (e) {
      // Put the old language back, so the picker and the screen agree.
      await updateProfile({ language: language() }).catch(() => {});
      setLanguageErr(navigator.onLine ? trText((e as Error).message) : tr`You're offline. Connect to change the language.`);
      setSwitching(false);
    }
  };

  const doSignOut = async (force = false) => {
    const r = await signOut(force);
    if (r.blocked) return setSignOutBlocked(true);
    router.replace("/login");
  };
  const login = displayLogin(user.email);
  const syncText = sync.state === "offline" ? tr`offline` : sync.state === "error" ? tr`problem, retrying` : sync.pending ? tr`saving` : tr`up to date`;

  return (
    <>
      <PageHeader title={tr`Settings`} subtitle={saved ? tr`Saved` : tr`Signed in as ${login}`} />
      {err && (
        <p role="alert" className="mb-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {err}
        </p>
      )}
      <div className="flex flex-col gap-9">
        <AvatarPicker src={profile.avatar_url} name={login} onChange={(v) => save({ avatar_url: v })} />

        {profile.is_trainer && (
          <Section title={tr`App mode`}>
            <div className="flex flex-col gap-2.5 py-3">
              <Segmented
                label={tr`App mode`}
                value={profile.trainer_mode ? "trainer" : "personal"}
                onChange={async (v) => {
                  await save({ trainer_mode: v === "trainer" });
                  router.push(v === "trainer" ? "/clients" : "/");
                }}
                options={[
                  { value: "personal", label: tr`Personal` },
                  { value: "trainer", label: tr`Trainer` },
                ]}
              />
              <p className="text-[13px] leading-snug text-muted">
                {profile.trainer_mode
                  ? tr`Your clients' accounts: create them, edit their plans, and see their weights, history and progress.`
                  : tr`Your own workouts, plan and progress.`}
              </p>
            </div>
            {profile.trainer_mode && <LinkRow href="/clients/brand" label={tr`Your brand`} hint={tr`Photo, name, logo and welcome text`} />}
          </Section>
        )}

        {trainer && (
          <Section title={tr`Your trainer`}>
            <p className="py-3 text-sm leading-relaxed text-muted">
              {trx`${<span className="font-semibold text-ink">{trainer.username}</span>} is your trainer and can see and edit your plan, workouts (including weights) and progress.`}
            </p>
            <LinkRow href="/trainer" label={tr`Message ${trainer.username}`} />
          </Section>
        )}

        {!trainer && asked && (
          <Section title={tr`Your trainer`}>
            <Row label={tr`Waiting for ${asked.trainer_username}`} hint={tr`They have to accept you first.`}>
              <Button size="sm" onClick={() => void takeBackRequest()}>{tr`Cancel`}</Button>
            </Row>
          </Section>
        )}

        <Section title={tr`General`}>
          <PickerRow label={tr`Language`} value={LANGUAGES.find((l) => l.value === language())?.label ?? ""} open={languageOpen} onOpenChange={setLanguageOpen}>
            <LanguageWheel busy={switching} error={languageErr} onPick={(l) => void pickLanguage(l)} />
          </PickerRow>
          <ChoiceRow
            label={tr`Theme`}
            value={profile.theme}
            onChange={(v) => save({ theme: v })}
            options={[
              { value: "dark", label: tr`Dark` },
              { value: "light", label: tr`Light` },
              { value: "system", label: tr`System` },
            ]}
          />
          <ChoiceRow
            label={tr`Body model`}
            hint={tr`For the muscle map on Progress`}
            value={profile.gender ?? "male"}
            onChange={(v) => save({ gender: v })}
            options={[
              { value: "male", label: tr`Male` },
              { value: "female", label: tr`Female` },
            ]}
          />
          {["martyn", "demo"].includes(login.toLowerCase()) && (
            <ChoiceRow
              label={tr`Logo text`}
              hint={tr`Only changes the logo on this account`}
              value={profile.logo_load ? "load" : "scarsplit"}
              onChange={(v) => save({ logo_load: v === "load" })}
              options={[
                { value: "scarsplit", label: "SCARSPLIT" },
                { value: "load", label: "LOAD" },
              ]}
            />
          )}
        </Section>

        <Section title={tr`Training`}>
          <ChoiceRow
            label={tr`Progression style`}
            hint={tr`How hard suggestions push you`}
            value={profile.progression_style ?? "push"}
            onChange={(v) => save({ progression_style: v })}
            options={[
              { value: "conservative", label: tr`Steady`, hint: tr`One more rep per session and one weight step at a time, with extra reps in reserve.` },
              { value: "standard", label: tr`Standard`, hint: tr`A couple more reps per session, and a rep in reserve after a weight jump.` },
              { value: "push", label: tr`Push me`, hint: tr`A rep more on every set, and bigger jumps on big lifts when you've improved two sessions in a row.` },
            ]}
            note={tr`Weight jumps are always sized to the exercise: small lifts like lateral raises progress mostly through reps, big lifts like squats can take bigger jumps.`}
          />
          <SwitchRow
            label={tr`Warm-up suggestions`}
            hint={tr`Warm-up sets before big compound lifts`}
            on={profile.show_warmups !== false}
            onChange={(on) => save({ show_warmups: on })}
          />
          <SwitchRow
            label={tr`Deload suggestions`}
            hint={tr`Offers a lighter week every 4 to 8 weeks`}
            on={profile.show_deload !== false}
            onChange={(on) => save({ show_deload: on })}
          />
          <SwitchRow
            label={tr`Workout ratings`}
            hint={tr`Scores each workout out of 100. Friends see your scores too`}
            on={!!profile.show_ratings}
            onChange={(on) => save({ show_ratings: on })}
          />
          <NumberRow
            label={tr`Suggest less weight after`}
            hint={tr`Sessions in a row with 10% less volume. 0 means never.`}
            value={profile.regressions_before_reduce}
            step={1}
            min={0}
            max={10}
            onChange={(v) => save({ regressions_before_reduce: v })}
          />
        </Section>

        <Section title={tr`Defaults for new exercises`}>
          <NumberRow
            label={tr`Weight increment (${units})`}
            value={toDisplay(profile.default_increment_kg, units)}
            step={units === "kg" ? 0.25 : 0.5}
            min={units === "kg" ? 0.25 : 0.5}
            max={units === "kg" ? 50 : 110}
            decimals={2}
            onChange={(v) => save({ default_increment_kg: fromDisplay(v, units) })}
          />
          <NumberRow label={tr`Working sets`} value={profile.default_target_sets} step={1} min={1} max={20} onChange={(v) => save({ default_target_sets: v })} />
          <NumberRow label={tr`Min reps`} value={profile.default_min_reps} step={1} min={1} max={profile.default_max_reps} onChange={(v) => save({ default_min_reps: v })} />
          <NumberRow label={tr`Max reps`} value={profile.default_max_reps} step={1} min={profile.default_min_reps} max={100} onChange={(v) => save({ default_max_reps: v })} />
        </Section>

        {!trainer && !profile.trainer_mode && (
          <Section title={tr`Nutrition`}>
            <LinkRow href="/nutrition" label={tr`Food log and targets`} />
          </Section>
        )}

        <Section title={tr`Account`}>
          <Row label={tr`Sync`}>
            <span className="flex items-center gap-2 text-right text-[15px] text-muted">
              <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${sync.state === "offline" || sync.state === "error" ? "bg-warn" : sync.pending ? "bg-muted" : "bg-dim"}`} />
              <span>
                {capitalize(syncText)}
                {sync.pending > 0 && (sync.pending > 1 ? tr` · ${sync.pending} changes waiting` : tr` · ${sync.pending} change waiting`)}
              </span>
            </span>
          </Row>
          {!trainer && access === "none" && (
            <Row label={tr`Are you a trainer?`} hint={tr`Ask for trainer access to coach clients in the app.`}>
              <Button size="sm" onClick={() => void askForAccess(true)}>{tr`Ask`}</Button>
            </Row>
          )}
          {access === "waiting" && (
            <Row label={tr`Trainer access`} hint={tr`You asked for it. You'll see Trainer mode here once it's approved.`}>
              <Button size="sm" onClick={() => void askForAccess(false)}>{tr`Cancel`}</Button>
            </Row>
          )}
          {access === "paused" && <Row label={tr`Trainer access`} hint={tr`Your trainer account is paused. Your clients and templates are kept.`}>{null}</Row>}
          {admin && <LinkRow href="/settings/admin" label={tr`Open admin page`} hint={tr`App-wide usage numbers. Only you see this.`} />}
          {signOutBlocked ? (
            <div className="flex flex-col gap-2 py-3">
              <p className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-3 text-sm text-warn">
                {sync.pending === 1 ? tr`${sync.pending} change hasn't synced yet. Signing out now will delete it from this device. Reconnect and wait for "Saved" to keep it.` : tr`${sync.pending} changes haven't synced yet. Signing out now will delete them from this device. Reconnect and wait for "Saved" to keep them.`}
              </p>
              <ConfirmButton label={tr`Sign out anyway`} confirmLabel={tr`Tap again: lose unsynced changes`} onConfirm={() => doSignOut(true)} />
              <Button onClick={() => setSignOutBlocked(false)}>{tr`Cancel`}</Button>
            </div>
          ) : (
            <button type="button" onClick={() => doSignOut(false)} className="flex min-h-14 w-full items-center text-left text-[15px] font-medium text-danger active:opacity-70">
              {tr`Sign out`}
            </button>
          )}
        </Section>

        <p className="num pb-4 text-center text-xs text-dim"><BrandWord /> {login.toLowerCase() === "scar" ? "by martyn & scar" : "by martyn"} v{process.env.NEXT_PUBLIC_APP_VERSION ?? "0.1.0"}</p>
      </div>
    </>
  );
}
