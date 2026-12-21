"use client";
import { tr, trText } from "@/lib/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Button, Field, inputCls, Logo, Segmented } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { sb } from "@/lib/supabase";
import { normalizeUsername, USERNAME_RE, usernameToEmail } from "@/lib/username";

const schema = z.object({
  username: z
    .string()
    .transform(normalizeUsername)
    .pipe(z.string().regex(USERNAME_RE, tr`Username: 3–24 letters, numbers, dot, dash or underscore`)),
  password: z.string().min(1, tr`Enter a password`).max(72, tr`Use at most 72 characters`),
});

export default function LoginPage() {
  const { user, loading, profile, updateProfile } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gender, setGender] = useState<"male" | "female" | null>(null);
  const pendingGender = useRef<"male" | "female" | null>(null);

  useEffect(() => {
    if (loading || !user) return;
    // New account: save the body type picked on the form once the profile has loaded.
    if (pendingGender.current) {
      if (!profile) return;
      const g = pendingGender.current;
      pendingGender.current = null;
      void updateProfile({ gender: g }).catch(() => {});
    }
    router.replace("/");
  }, [user, loading, profile, updateProfile, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = schema.safeParse({ username, password });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    if (mode === "signup" && !gender) return setError(tr`Pick male or female for your body model.`);
    setBusy(true);
    try {
      if (mode === "signup") {
        const { error } = await sb().rpc("sign_up_with_username", { p_username: parsed.data.username, p_password: parsed.data.password });
        if (error) throw error;
        pendingGender.current = gender;
      }
      const { error } = await sb().auth.signInWithPassword({ email: usernameToEmail(parsed.data.username), password: parsed.data.password });
      if (error) throw new Error(/invalid login/i.test(error.message) ? tr`Wrong username or password.` : error.message);
    } catch (err) {
      setError(trText((err as Error).message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="pt-safe mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-5 py-10">
      <div>
        <Logo size="lg" className="mb-6 items-start" />
        <h1 className="sr-only">SCARSPLIT</h1>
        <p className="mt-1 text-[15px] leading-relaxed text-muted">{tr`Log sets in seconds. Always know your next target.`}</p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Segmented
          label={tr`Account`}
          value={mode}
          onChange={setMode}
          options={[
            { value: "signin", label: tr`Sign in` },
            { value: "signup", label: tr`Create account` },
          ]}
        />
        <Field label={tr`Username`}>
          <input
            className={inputCls}
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
            maxLength={24}
          />
        </Field>
        <Field label={tr`Password`}>
          <input className={inputCls} type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} required />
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
        {error && (
          <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" disabled={busy}>
          {busy ? tr`Please wait…` : mode === "signin" ? tr`Sign in` : tr`Create account`}
        </Button>
      </form>
      <p className="text-center text-xs text-dim">{tr`Your training data is private to your account.`}</p>
    </main>
  );
}
