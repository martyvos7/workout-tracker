"use client";
import { tr, trText } from "@/lib/i18n";
import { useState } from "react";
import { AvatarPicker } from "@/components/Avatar";
import { BrandCard, LogoPicker } from "@/components/Brand";
import { Button, cx, ErrorState, Field, inputCls, PageHeader, Spinner } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { getBrand, saveBrand, type Brand } from "@/lib/brand";
import { useLoad } from "@/lib/useLoad";
import { displayLogin } from "@/lib/username";

/** Trainer: how clients see me on the invite page and in their Trainer tab. */
export default function BrandPage() {
  const { user, profile } = useAuth();
  const { data, error, loading, reload } = useLoad(() => getBrand(user!.id), [user?.id]);
  if (loading && !data) return <Spinner />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !user || !profile) return <Spinner />;
  return <BrandForm userId={user.id} username={displayLogin(user.email)} saved={data} />;
}

function BrandForm({ userId, username, saved }: { userId: string; username: string; saved: Brand }) {
  const { profile, updateProfile } = useAuth();
  const [brand, setBrand] = useState<Brand>(saved);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const change = (patch: Partial<Brand>) => {
    setMsg(null);
    setBrand((b) => ({ ...b, ...patch }));
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await saveBrand(userId, brand);
      setMsg({ ok: true, text: tr`Saved. Your clients see it from now on.` });
    } catch (x) {
      setMsg({ ok: false, text: trText((x as Error).message) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title={tr`Your brand`} subtitle={tr`What your clients see`} back="/clients" />
      <div className="flex flex-col gap-7 pb-8">
        <AvatarPicker src={profile?.avatar_url} name={username} onChange={(v) => updateProfile({ avatar_url: v })} />
        <form onSubmit={save} className="flex flex-col gap-4">
          <Field label={tr`Name`}>
            <input className={inputCls} value={brand.name ?? ""} maxLength={40} onChange={(e) => change({ name: e.target.value })} placeholder={tr`e.g. Iron House Coaching`} autoComplete="off" />
          </Field>
          <LogoPicker logo={brand.logo} onChange={(logo) => change({ logo })} />
          <Field label={tr`Welcome text`} hint={tr`Shown when someone opens your invite link.`}>
            <textarea className={cx(inputCls, "min-h-24 py-3")} value={brand.welcome ?? ""} maxLength={300} onChange={(e) => change({ welcome: e.target.value })} />
          </Field>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? tr`Saving…` : tr`Save`}
          </Button>
          {msg && (
            <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm text-accent" : "text-sm text-danger"}>
              {msg.text}
            </p>
          )}
        </form>
        <section>
          <h2 className="label mb-3 border-b border-line pb-2">{tr`Preview`}</h2>
          <BrandCard brand={brand} username={username} photo={profile?.avatar_url ?? null} />
        </section>
      </div>
    </>
  );
}
