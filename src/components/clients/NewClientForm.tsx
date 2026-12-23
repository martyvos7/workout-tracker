"use client";
import { tr, trText } from "@/lib/i18n";
import { useState } from "react";
import { Button, Field, inputCls, Segmented } from "@/components/ui";
import { createClient } from "@/lib/trainer";

/** Trainer: make a client's account for them. */
export function NewClientForm({ onDone }: { onDone: (username: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [gender, setGender] = useState<"male" | "female">("male");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = username.trim().toLowerCase();
    if (!u || !password) return;
    setErr(null);
    setBusy(true);
    try {
      await createClient(u, password, gender);
      onDone(u);
    } catch (x) {
      setErr(trText((x as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {err && (
        <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {err}
        </p>
      )}
      <Field label={tr`Username`} hint={tr`3–24 characters: letters, numbers, dot, dash or underscore.`}>
        <input className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      </Field>
      <Field label={tr`Password`} hint={tr`Shown so you can give it to your client.`}>
        <input className={inputCls} type="text" value={password} onChange={(e) => setPassword(e.target.value)} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
      </Field>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-muted">{tr`Body model (muscle map)`}</span>
        <Segmented
          label={tr`Body model`}
          value={gender}
          onChange={setGender}
          options={[
            { value: "male", label: tr`Male` },
            { value: "female", label: tr`Female` },
          ]}
        />
      </div>
      <Button type="submit" variant="primary" disabled={busy || !username.trim() || !password}>
        {busy ? tr`Creating…` : tr`Create account`}
      </Button>
    </form>
  );
}
