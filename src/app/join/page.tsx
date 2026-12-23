"use client";
import { tr, trText } from "@/lib/i18n";
import { trx } from "@/lib/i18n-jsx";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { BrandCard } from "@/components/Brand";
import { Button, EmptyState, ErrorState, Field, inputCls, LinkButton, Logo, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { parseInviteCode } from "@/lib/invites";
import { joinInfo, joinTrainer } from "@/lib/onboarding-api";
import { sb } from "@/lib/supabase";
import { displayLogin, normalizeUsername, USERNAME_RE, usernameToEmail } from "@/lib/username";
import { useLoad } from "@/lib/useLoad";

const schema = z.object({
  username: z
    .string()
    .transform(normalizeUsername)
    .pipe(z.string().regex(USERNAME_RE, tr`Username: 3–24 letters, numbers, dot, dash or underscore`)),
  password: z.string().min(1, tr`Enter a password`).max(72, tr`Use at most 72 characters`),
});

/** Public page a client opens from their trainer's invite link: make an account (or sign in), then join. */
export default function JoinPage() {
  return (
    <main className="pt-safe mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-5 py-10">
      <Suspense fallback={<Spinner />}>
        <Join />
      </Suspense>
    </main>
  );
}

function Join() {
  const code = parseInviteCode(useSearchParams().get("code"));
  const { user, loading: authLoading, profile, updateProfile, signOut } = useAuth();
  const { data: info, error: infoError, loading, reload } = useLoad(() => (code ? joinInfo(code) : Promise.resolve(null)), [code]);
  const [mode, setMode] = useState<"signup" | "signin">("signup");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [gender, setGender] = useState<"male" | "female" | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** The trainer who has to say yes, after using a reusable link. */
  const [requested, setRequested] = useState<string | null>(null);
  const pendingGender = useRef<"male" | "female" | null>(null);

  // New account: save the body model once the profile has loaded (same as the login page).
  useEffect(() => {
    if (!profile || !pendingGender.current) return;
    const g = pendingGender.current;
    pendingGender.current = null;
    if (profile.gender !== g) void updateProfile({ gender: g }).catch(() => {});
  }, [profile, updateProfile]);

  if (!code) return <BadLink />;
  if ((loading && !info) || authLoading) return <Spinner />;
  if (infoError && !info) return <ErrorState error={infoError} onRetry={reload} />;
  if (requested) return <Requested trainer={requested} />;
  if (!info) return <BadLink />;
  const trainer = info.brand_name || info.trainer_username;

  const accept = async () => {
    if ((await joinTrainer(code)) === "requested") return setRequested(trainer);
    // Full load so the shell picks up the new trainer (Trainer tab) straight away.
    window.location.replace("/trainer/intake");
  };

  const joinSignedIn = async () => {
    setErr(null);
    setBusy(true);
    try {
      await accept();
    } catch (x) {
      setErr(trText((x as Error).message));
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const parsed = schema.safeParse({ username, password });
    if (!parsed.success) return setErr(parsed.error.issues[0].message);
    if (mode === "signup" && !gender) return setErr(tr`Pick male or female for your body model.`);
    setBusy(true);
    try {
      if (mode === "signup") {
        const { error } = await sb().rpc("sign_up_with_username", { p_username: parsed.data.username, p_password: parsed.data.password });
        if (error) throw error;
        pendingGender.current = gender;
      }
      const { data, error } = await sb().auth.signInWithPassword({ email: usernameToEmail(parsed.data.username), password: parsed.data.password });
      if (error) throw new Error(/invalid login/i.test(error.message) ? tr`Wrong username or password.` : error.message);
      if (mode === "signup" && gender && data.user) await sb().from("profiles").update({ gender }).eq("id", data.user.id);
      await accept();
    } catch (x) {
      setErr(trText((x as Error).message));
      setBusy(false);
    }
  };

  const errorBox = err && (
    <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
      {err}
    </p>
  );

  return (
    <>
      <div>
        {!info.logo && <Logo size="lg" className="mb-6 items-start" />}
        <p className="label">{tr`Invite`}</p>
        <h1 className="mt-1 text-[28px] font-bold leading-tight tracking-[-0.02em]">{tr`Train with ${trainer}`}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          {tr`${trainer} will see your plan, workouts and weights, and can set up your training.`}
        </p>
        <div className="mt-5 rounded-2xl border border-line p-4">
          <BrandCard brand={{ name: info.brand_name, welcome: info.welcome, logo: info.logo }} username={info.trainer_username} photo={info.avatar_url} />
        </div>
      </div>

      {user ? (
        <div className="flex flex-col gap-4">
          <p className="border-y border-line py-3 text-sm text-muted">
            {trx`Signed in as ${<span className="font-semibold text-ink">{displayLogin(user.email)}</span>}`}
          </p>
          {errorBox}
          <Button variant="primary" size="lg" disabled={busy} onClick={() => void joinSignedIn()}>
            {busy ? tr`Joining…` : info.reusable ? tr`Ask to join ${trainer}` : tr`Join ${trainer}`}
          </Button>
          <div className="flex items-center justify-between text-sm">
            <Link href="/" className="text-muted underline underline-offset-2">
              {tr`Go to the app`}
            </Link>
            <button
              type="button"
              className="text-muted underline underline-offset-2"
              onClick={async () => {
                const r = await signOut();
                if (r.blocked) setErr(tr`You have workouts that haven't synced yet. Go online and open the app first.`);
              }}
            >
              {tr`Not you? Sign out`}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Segmented
            label={tr`Account`}
            value={mode}
            onChange={(m) => {
              setMode(m);
              setErr(null);
            }}
            options={[
              { value: "signup", label: tr`New account` },
              { value: "signin", label: tr`I have one` },
            ]}
          />
          <Field label={tr`Username`}>
            <input className={inputCls} type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} maxLength={24} />
          </Field>
          <Field label={tr`Password`} hint={mode === "signup" ? tr`Up to 72 characters.` : undefined}>
            <input className={inputCls} type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} />
          </Field>
          {mode === "signup" && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-muted">{tr`Body model`}</span>
              <Segmented
                label={tr`Body model`}
                value={gender ?? ""}
                onChange={(v) => setGender(v as "male" | "female")}
                options={[
                  { value: "male", label: tr`Male` },
                  { value: "female", label: tr`Female` },
                ]}
              />
            </div>
          )}
          {errorBox}
          <Button type="submit" variant="primary" size="lg" disabled={busy}>
            {busy ? tr`Please wait…` : mode === "signup" ? (info.reusable ? tr`Create account and ask to join` : tr`Create account and join`) : info.reusable ? tr`Sign in and ask to join` : tr`Sign in and join`}
          </Button>
        </form>
      )}
    </>
  );
}

function Requested({ trainer }: { trainer: string }) {
  return (
    <>
      <Logo size="lg" className="items-start" />
      <div role="status">
        <EmptyState
          title={tr`Request sent`}
          body={tr`${trainer} has to accept you first. Until then you can already use the app, and nothing of yours is shared.`}
          action={<LinkButton href="/" variant="primary">{tr`Go to the app`}</LinkButton>}
        />
      </div>
    </>
  );
}

function BadLink() {
  return (
    <>
      <Logo size="lg" className="items-start" />
      <EmptyState
        title={tr`This invite link doesn't work`}
        body={tr`It may have expired or been used already. Ask your trainer for a new link.`}
        action={<LinkButton href="/login">{tr`Go to sign in`}</LinkButton>}
      />
    </>
  );
}
