# Workout Tracker

A phone-first, installable progressive-overload training log. Before and during each exercise it shows what you did last time and suggests a sensible target for today. Logging a set takes a couple of taps.

- **Today**: next scheduled workout, start/resume, unscheduled workouts, last session summary.
- **Workout logging**: one exercise at a time, previous sets, today's target with a "Why?" explanation, big weight/rep steppers, rest timer, notes, skip/add/reorder exercises, finish summary with personal records.
- **Plan**: any number of splits → ordered workout days → ordered exercises with rep range, sets, progression mode, increment and rest.
- **Progress**: strength / estimated 1RM / volume charts per exercise, PRs, consistency, weekly sets per muscle group.
- **History**: past sessions, edit logged sets.
- **Settings**: kg/lb, defaults, recommendation tuning, theme, install help, CSV export, sign out, account deletion.

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | Next.js (App Router) + TypeScript, all screens are client components |
| Styling | Tailwind CSS v4 |
| Data / auth | Supabase (Postgres, Auth, Row Level Security) via `@supabase/supabase-js` |
| Charts | Recharts |
| Validation | Zod |
| Offline | Service worker (`public/sw.js`) + IndexedDB outbox (`idb-keyval`) |
| Hosting | Vercel |

## Local setup

Requirements: Node 20+, Docker (for the local Supabase stack).

```bash
npm install
# If Docker isn't running (e.g. in a bare Linux container): sudo dockerd &
npx supabase start            # starts Postgres, Auth and the REST API locally and applies migrations
cp .env.example .env.local    # then paste the API URL and publishable key printed by `supabase start`
npm run dev                   # http://localhost:3000
```

`npx supabase status` prints the local URL and keys again. Accounts use a **username and password only** (no email, no confirmation): sign-up calls the `sign_up_with_username` database function, which creates an already-confirmed Supabase Auth user with a synthetic, never-emailed address `<username>@users.workout-tracker.invalid`, then the app signs in with the normal password flow.

### Environment variables

| Name | Where | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel + `.env.local` | Project URL, e.g. `https://xyz.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Vercel + `.env.local` | Publishable key (or use `NEXT_PUBLIC_SUPABASE_ANON_KEY` for legacy anon keys) |

Only public values are used. **Never** add the service-role/secret key to this app or to Git. Account deletion runs through the `delete_my_account()` Postgres function, so no server secret is needed.

## Database & migrations

- Migrations live in `supabase/migrations/`:
  - `…_init.sql`: tables, indexes, `updated_at` triggers, RLS policies, profile-on-signup trigger, `delete_my_account()`.
  - `…_exercise_library.sql`: seed data for the built-in exercise library (rows with `user_id = null`, readable by every signed-in user, writable by nobody).
- Local: `npx supabase db reset` re-applies everything from scratch.
- Hosted: `npx supabase login`, `npx supabase link --project-ref <ref>`, then `npx supabase db push`.

All weights are stored in kilograms (`numeric`) and converted for display, so switching kg/lb never changes stored values. Sets, session exercises and sessions use client-generated UUIDs so offline writes can be retried safely (idempotent upserts).

### RLS tests

```bash
npx supabase test db
```

`supabase/tests/rls.test.sql` (pgTAP) creates two users and checks that User A cannot read, update, delete or attach rows to User B's splits, days, sessions, session exercises, sets, custom exercises or profile, and cannot write to the shared library.

## Deploying to Vercel

1. Create a Supabase project, then run `npx supabase link --project-ref <ref>` and `npx supabase db push`.
2. No Auth URL configuration is needed for username accounts (nothing is emailed). Leave Supabase's email provider enabled, since the password flow uses it under the hood.
3. Import the Git repository in Vercel (framework preset: Next.js) or run `vercel` from the repo.
4. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the Production and Preview environments.
5. Deploy. Vercel serves over HTTPS, which the service worker and install prompt require.

## PWA testing

- **Lighthouse**: Chrome DevTools → Lighthouse → check "Progressive Web App" (or the Installability panel under Application → Manifest).
- **Service worker**: it only registers in production builds (`npm run build && npm start`). DevTools → Application → Service Workers shows its state.
- **Offline**: open a few screens once while online, then DevTools → Network → "Offline". Reload: the app shell should open. Start or continue a workout and complete sets: the badge shows "Offline · N waiting to sync". Go back online and it changes to "Saved" only after the server confirms.
- **iPhone**: open the production URL in Safari → Share → Add to Home Screen. Launch from the icon: it opens standalone (no Safari UI).
- **Android**: open in Chrome → ⋮ → Install app (or use the Install button in Settings).

## How recommendations work

Deterministic and explainable (`src/lib/recommend.ts`, tested in `src/lib/recommend.test.ts`). It uses only completed **working** sets from the most recent session of that exercise; warm-up, drop, partial and failure sets never trigger the overload rule. History is per exercise, so it's shared across every plan that uses it.

| State | When |
| --- | --- |
| No history yet | No completed working sets for this exercise. |
| Manual mode | Progression set to manual; no suggestion. |
| Ready to increase | All prescribed sets reached the top of the rep range, the exercise wasn't marked "unusually hard", and "hold weight" wasn't chosen. Adds one increment; reps reset toward the bottom of the range. |
| Repeat target | You chose "hold weight", or hit the top but marked it hard, or the last session was a single notable drop (one bad day never triggers a deload). Fixed-reps mode repeats until every set hits the target. |
| Consider reducing | Volume fell ≥10% without a load increase for N sessions in a row (N configurable in Settings, default 2, 0 = never). Phrased as a suggestion. |
| Build reps | Otherwise: keep each set's weight and aim for one more total rep, added to the weakest set. Fewer completed sets than prescribed never increases the weight. |

Every suggestion is pre-filled but never auto-completed, and the user can change any number. The suggestion shown is stored on the session (`session_exercises.recommendation_snapshot`) so history can explain it later.

## Known limitations

- **Bodyweight and assisted exercises**: the weight field means *added* load. Use 0 for pure bodyweight and a negative number for machine assistance (e.g. −20 kg on an assisted pull-up). Body weight itself isn't tracked.
- RIR/RPE targets, fatigue modelling and estimated-1RM-based programming are deliberately left for a later version.
- Plan editing needs a connection. Workout logging (and starting a workout from a cached plan) works offline.

## Backups & recovery

- Supabase takes daily backups on paid plans (Pro and up, with point-in-time recovery as an add-on). The free plan has no automatic backups, so on free, export regularly.
- Users can export their full history as CSV from Settings → Your data.
- Schema can always be rebuilt from `supabase/migrations/`. To restore data, use the Supabase dashboard (Database → Backups) or `pg_restore` from a `supabase db dump`.
- Unsynced workout sets live in the browser's IndexedDB until the server confirms them. Signing out warns before discarding unsynced changes.

## Project structure

```
src/
  app/                 routes (Today, workout, plan, exercises, progress, history, settings, login), manifest
  components/          UI primitives, Stepper, RestTimer, ExercisePicker, AppShell, SyncBadge
  lib/
    recommend.ts       progressive overload engine (pure, unit-tested)
    records.ts         e1RM and personal-record detection
    workout.ts         active-session state (IndexedDB first, then outbox)
    sync.ts            write outbox with idempotent replay and honest save status
    data.ts            Supabase reads with an offline cache
    plans.ts           plan/exercise writes + Zod schemas
    auth.tsx           auth + profile context
public/
  sw.js                service worker (app shell caching only; never caches Supabase responses)
  icons/               PWA icons
supabase/
  migrations/          schema, RLS, seed library
  tests/rls.test.sql   RLS isolation tests (pgTAP)
```
