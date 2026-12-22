/** Client invite links (ONB-1): pure helpers. Database calls live in onboarding-api.ts. */
import { tr } from "./i18n.ts";

export interface ClientInvite {
  id: string;
  trainer_id: string;
  token: string;
  note: string | null;
  created_at: string;
  expires_at: string;
  used_by: string | null;
  used_at: string | null;
}

export type InviteStatus = "open" | "used" | "expired";

/** The link a trainer sends: <origin>/join?code=<token>. */
export function inviteUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/join?code=${encodeURIComponent(token)}`;
}

export function inviteStatus(inv: Pick<ClientInvite, "used_by" | "used_at" | "expires_at">, now: Date = new Date()): InviteStatus {
  if (inv.used_by || inv.used_at) return "used";
  return new Date(inv.expires_at).getTime() <= now.getTime() ? "expired" : "open";
}

/** "Expires in 13 days", "Expires today", "Expired", "Used". */
export function inviteStatusText(inv: Pick<ClientInvite, "used_by" | "used_at" | "expires_at">, now: Date = new Date()): string {
  const s = inviteStatus(inv, now);
  if (s === "used") return tr`Used`;
  if (s === "expired") return tr`Expired`;
  const days = Math.floor((new Date(inv.expires_at).getTime() - now.getTime()) / 86400000);
  if (days <= 0) return tr`Expires today`;
  return days === 1 ? tr`Expires in 1 day` : tr`Expires in ${days} days`;
}

/** Open invites first (newest first), then used/expired. */
export function sortInvites<T extends ClientInvite>(list: T[], now: Date = new Date()): T[] {
  const rank = (i: T) => (inviteStatus(i, now) === "open" ? 0 : 1);
  return [...list].sort((a, b) => rank(a) - rank(b) || b.created_at.localeCompare(a.created_at));
}

/** Reads ?code= from a query string, trimmed; null when missing or obviously bad. */
export function parseInviteCode(raw: string | null | undefined): string | null {
  const c = (raw ?? "").trim();
  return /^[A-Za-z0-9_-]{6,64}$/.test(c) ? c : null;
}
