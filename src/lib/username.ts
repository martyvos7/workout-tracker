/** Usernames map to synthetic, never-emailed addresses so Supabase Auth's password flow can be used. */
export const USERNAME_DOMAIN = "users.workout-tracker.invalid";
export const USERNAME_RE = /^[a-z0-9][a-z0-9_.-]{2,23}$/;

export const normalizeUsername = (u: string) => u.trim().toLowerCase();
export const usernameToEmail = (u: string) => `${normalizeUsername(u)}@${USERNAME_DOMAIN}`;

/** Display name for an auth user: the username for username accounts, else the email. */
export function displayLogin(email: string | null | undefined): string {
  if (!email) return "";
  return email.endsWith(`@${USERNAME_DOMAIN}`) ? email.slice(0, -USERNAME_DOMAIN.length - 1) : email;
}
