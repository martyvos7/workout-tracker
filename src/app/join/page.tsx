"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Button, EmptyState, ErrorState, Field, inputCls, LinkButton, Logo, Segmented, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { parseInviteCode } from "@/lib/invites";
import { acceptInvite, inviteInfo } from "@/lib/onboarding-api";
import { sb } from "@/lib/supabase";
import { displayLogin, normalizeUsername, USERNAME_RE, usernameToEmail } from "@/lib/username";
import { useLoad } from "@/lib/useLoad";

const schema = z.object({
  username: z
    .string()
    .transform(normalizeUsername)
    .pipe(z.string().regex(USERNAME_RE, "Username: 3–24 letters, numbers, dot, dash or underscore")),
  password: z.string().min(1, "Enter a password").max(72, "Use at most 72 characters"),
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
  const { data: info, error: infoError, loading, reload } = useLoad(() => (code ? inviteInfo(code) : Promise.resolve({ trainer_username: null, valid: false })), [code]);
  const [mode, setMode] = useState<"signup" | "signin">("signup");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [gender, setGender] = useState<"male" | "female" | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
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
  if (!info?.valid) return <BadLink />;
  const trainer = info.trainer_username ?? "your trainer";

  const accept = async () => {
    await acceptInvite(code);
    // Full load so the shell picks up the new trainer (Trainer tab) straight away.
    window.location.replace("/trainer/intake");
  };

  const joinSignedIn = async () => {
    setErr(null);
    setBusy(true);
    try {
      await accept();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const parsed = schema.safeParse({ username, password });
    if (!parsed.success) return setErr(parsed.error.issues[0].message);
    if (mode === "signup" && !gender) return setErr("Pick male or female for your body model.");
    setBusy(true);
    try {
      if (mode === "signup") {
        const { error } = await sb().rpc("sign_up_with_username", { p_username: parsed.data.username, p_password: parsed.data.password });
        if (error) throw error;
        pendingGender.current = gender;
      }
      const { data, error } = await sb().auth.signInWithPassword({ email: usernameToEmail(parsed.data.username), password: parsed.data.password });
      if (error) throw new Error(/invalid login/i.test(error.message) ? "Wrong username or password." : error.message);
      if (mode === "signup" && gender && data.user) await sb().from("profiles").update({ gender }).eq("id", data.user.id);
      await accept();
    } catch (x) {
      setErr((x as Error).message);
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
        <Logo size="lg" className="mb-6 items-start" />
        <p className="label">Invite</p>
        <h1 className="mt-1 text-[28px] font-bold leading-tight tracking-[-0.02em]">Train with {trainer}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          {trainer} will see your plan, workouts and weights, and can set up your training.
        </p>
      </div>

      {user ? (
        <div className="flex flex-col gap-4">
          <p className="border-y border-line py-3 text-sm text-muted">
            Signed in as <span className="font-semibold text-ink">{displayLogin(user.email)}</span>
          </p>
          {errorBox}
          <Button variant="primary" size="lg" disabled={busy} onClick={() => void joinSignedIn()}>
            {busy ? "Joining…" : `Join ${trainer}`}
          </Button>
          <div className="flex items-center justify-between text-sm">
            <Link href="/" className="text-muted underline underline-offset-2">
              Go to the app
            </Link>
            <button
              type="button"
              className="text-muted underline underline-offset-2"
              onClick={async () => {
                const r = await signOut();
                if (r.blocked) setErr("You have workouts that haven't synced yet. Go online and open the app first.");
              }}
            >
              Not you? Sign out
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <Segmented
            label="Account"
            value={mode}
            onChange={(m) => {
              setMode(m);
              setErr(null);
            }}
            options={[
              { value: "signup", label: "New account" },
              { value: "signin", label: "I have one" },
            ]}
          />
          <Field label="Username">
            <input className={inputCls} type="text" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} maxLength={24} />
          </Field>
          <Field label="Password" hint={mode === "signup" ? "Up to 72 characters." : undefined}>
            <input className={inputCls} type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} />
          </Field>
          {mode === "signup" && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-muted">Body model</span>
              <Segmented
                label="Body model"
                value={gender ?? ""}
                onChange={(v) => setGender(v as "male" | "female")}
                options={[
                  { value: "male", label: "Male" },
                  { value: "female", label: "Female" },
                ]}
              />
            </div>
          )}
          {errorBox}
          <Button type="submit" variant="primary" size="lg" disabled={busy}>
            {busy ? "Please wait…" : mode === "signup" ? `Create account and join` : `Sign in and join`}
          </Button>
        </form>
      )}
    </>
  );
}

function BadLink() {
  return (
    <>
      <Logo size="lg" className="items-start" />
      <EmptyState
        title="This invite link doesn't work"
        body="It may have expired or been used already. Ask your trainer for a new link."
        action={<LinkButton href="/login">Go to sign in</LinkButton>}
      />
    </>
  );
}
