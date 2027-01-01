# Workout Tracker

A phone-first, installable progressive-overload training log. Before and during each exercise it shows what you did last time and suggests a sensible target for today. Logging a set takes a couple of taps.

- **Today**: next scheduled workout, start/resume, unscheduled workouts, last session summary.
- **Workout logging**: one exercise at a time, previous sets, today's target with a "Why?" explanation, big weight/rep steppers, notes, skip/add/reorder exercises, finish summary with personal records.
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

### Demo data for testing

`supabase/seed/demo-data.sql` creates (or resets) a separate **demo** account with ~10 weeks of Push/Pull/Legs history: progressions, warm-ups, an off day, notes and a custom exercise. It only ever touches the demo account's data.

- Log in with username `demo`, password `demo1234`.
- Re-run it any time to reset: paste it into the Supabase SQL editor, or `psql "$DB_URL" -f supabase/seed/demo-data.sql` locally.

### Simulated clients

`supabase/seed/simulated-clients.sql` creates 15 made-up accounts that are clients and friends of martyn, with 7 days of history, and a `pg_cron` job (`simulated-clients`, every 15 seconds) that keeps them training at their own times. While martyn has the app open between 6 am and midnight (Melbourne), two of them are kept mid-workout as far as possible; nobody trains more than once a day, so they are paced to last until the evening. Which accounts are simulated is listed in `sim.people`, in a private schema the API doesn't expose.

- `supabase/seed/simulated-clients-2.sql` adds 30 more (run after the first file)
- `supabase/seed/simulated-clients-3.sql` adds 50 more (a record of what ran on 1 January 2027; its join dates are fixed)
- `supabase/seed/simulated-clients-busy-hours.sql` sets how many train at once over the day for 95 people (run last)
- Pause or resume: `update sim.people set active = false;` / `true`
- Remove the accounts, their data and the job: `select sim.remove_all();`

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

Deterministic and explainable (`src/lib/recommend.ts`, tested in `src/lib/recommend.test.ts`, run `npm test`). Only completed **working** sets count; warm-up, drop, partial and failure sets never trigger the overload rule. History is per exercise, shared across every plan.

**Double progression, sized to the exercise.** Each exercise gets a profile from its movement type and primary muscle:

| Profile | Examples | Max single jump | Notes |
| --- | --- | --- | --- |
| Big lower-body lift | squat, deadlift, leg press | ~5% | up to 3 steps with momentum |
| Upper-body compound | bench, rows, overhead press | ~3.5% | up to 2 steps |
| Isolation (large muscle) | leg extension, leg curl | ~6% | needs +1 rep over the range before a big jump |
| Small isolation | lateral raise, curls, triceps | ~8% | needs +2 reps over the range before a big jump |

1. **Build reps** at the same weight until every prescribed set reaches the top of the rep range (weakest sets first).
2. **Add weight** only when the predicted reps at the heavier weight (Epley: reps = 30·(e1RM/W − 1), with last session's set-to-set drop-off) still land inside the rep range. Targets after a jump are the predicted reps, not just the range minimum.
3. If one increment is a big relative jump for that lift (e.g. 2 kg on 8 kg lateral raises = 25%), keep **pushing reps past the range** first; once reps clearly outgrow the weight, take the step and rebuild.
4. **Fatigue check:** a big rep drop across sets (≥30%) means consolidate reps before adding load.
5. **Momentum:** if estimated 1RM rose two sessions running (or every set beat the top by 2+), "Push me" allows an extra step, capped by the profile.
6. Holds, "felt unusually hard", missed sets and a single bad session mean repeat; a configurable streak of regressions suggests a cautious reduction.

**Progression style** (Settings): *Steady* (+1 rep/session, 2 reps in reserve after a jump), *Standard*, *Push me* (default: +1 rep per set, aims for full predicted reps after a jump, bigger jumps with momentum). Fixed-reps mode only progresses load; manual mode makes no suggestion.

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
