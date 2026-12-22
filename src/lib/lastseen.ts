/** Subtle "last seen" text for a friend, from when they last had the app open. */
import { tr } from "./i18n.ts";
export function lastSeenText(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const min = Math.max(0, Math.floor((now.getTime() - t) / 60000));
  if (min < 3) return tr`Active now`;
  if (min < 60) return tr`Active ${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return tr`Active ${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return tr`Active yesterday`;
  if (d < 7) return tr`Active ${d}d ago`;
  if (d < 30) return tr`Active ${Math.floor(d / 7)}w ago`;
  return tr`Active over a month ago`;
}
