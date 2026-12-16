"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { z } from "zod";
import { Button, Field, inputCls, Segmented } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { sb } from "@/lib/supabase";
import { normalizeUsername, USERNAME_RE, usernameToEmail } from "@/lib/username";

const schema = z.object({
  username: z
    .string()
    .transform(normalizeUsername)
    .pipe(z.string().regex(USERNAME_RE, "Username: 3–24 letters, numbers, dot, dash or underscore")),
  password: z.string().min(8, "Use at least 8 characters").max(72, "Use at most 72 characters"),
});

export default function LoginPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && user) router.replace("/");
  }, [user, loading, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = schema.safeParse({ username, password });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setBusy(true);
    try {
      if (mode === "signup") {
        const { error } = await sb().rpc("sign_up_with_username", { p_username: parsed.data.username, p_password: parsed.data.password });
        if (error) throw error;
      }
      const { error } = await sb().auth.signInWithPassword({ email: usernameToEmail(parsed.data.username), password: parsed.data.password });
      if (error) throw new Error(/invalid login/i.test(error.message) ? "Wrong username or password." : error.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="pt-safe mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-5 py-10">
      <div>
        <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-accent text-2xl font-black text-accent-ink" aria-hidden>
          W
        </div>
        <h1 className="text-3xl font-bold tracking-tight">Workout Tracker</h1>
        <p className="mt-1 text-muted">Log sets in seconds. Always know your next target.</p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Segmented
          label="Account"
          value={mode}
          onChange={setMode}
          options={[
            { value: "signin", label: "Sign in" },
            { value: "signup", label: "Create account" },
          ]}
        />
        <Field label="Username">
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
        <Field label="Password">
          <input className={inputCls} type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
        </Field>
        {error && (
          <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" disabled={busy}>
          {busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
        </Button>
      </form>
      <p className="text-center text-xs text-muted">Your training data is private to your account.</p>
    </main>
  );
}
