# Backend

The app's backend is Supabase. It holds Identity (Supabase Auth), a `profiles` table for usernames, the `xp_events` and `leaderboard_members` tables for the weekly leaderboard, and one Edge Function, `delete-account`. Lessons, the Catalog and Learner Progress do not use it. They stay on the device. Once accounts are released, the app also sends a copy of each XP award to `xp_events` for the leaderboard.

This page answers two questions without opening the dashboard. Which Supabase project does this build talk to? How do I change its auth settings? Words such as Identity, Guest and Learner Progress are defined in [CONTEXT.md](../CONTEXT.md). How the app talks to Supabase is in [Identity connector](identity-connector.md). The decision to use Supabase Auth is [ADR 0005](adr/0005-supabase-auth-for-identity.md).

No key, password, database URL or other secret belongs on this page. A fact marked **(Confirm: Logan or Westley)** comes from the dashboard and is not proven by a file in this repository or a Linear ticket.

## Projects

There are two Supabase projects.

| Project | Used by | Release command |
| --- | --- | --- |
| Prod | EAS `production` builds (TestFlight and Google Play) | `npm run release` |
| Dev | EAS `preview` builds (install links, never uploaded to a store) | `npm run release -- --build preview` |

The public hosts of both projects are in `scripts/release/config.js` (`supabaseHosts`). Use that file as the one source for the project refs.

Logan owns the dashboard (confirmed Dec 2, 2026). Who else has access: **(Confirm: Logan or Westley)**.

### Which project a build talks to

`EXPO_PUBLIC_SUPABASE_URL` picks the project. `EXPO_PUBLIC_SUPABASE_ANON_KEY` is that project's public key. Once accounts are released, `src/identity/connector.js` reads both when the app starts. If either is missing, the app still runs, but sign-in reports that Account is unavailable.

- A release build takes both values from its EAS environment (`production` or `preview`). The release tool reads `EXPO_PUBLIC_SUPABASE_URL` from that environment and stops if the host does not match `scripts/release/config.js`. See [Releasing](releasing.md#rules-the-tool-enforces).
- A local build takes them from your local environment. Use Dev for local work. See [Environment variables](development.md#environment-variables).

To check an EAS environment before you build, run `npm run release -- preflight`. Add `--build preview` to check Dev.

## Auth settings

Auth settings live only in the Supabase dashboard. The repository has no `supabase/config.toml`, so no file records them and no pull request reviews them. When you change a setting, change it on Dev first, check it with a preview build, then change Prod. Update this page in the same week.

In the dashboard, sign-in methods are under Authentication → Sign In / Providers. Redirect URLs and the Site URL are under Authentication → URL Configuration.

### Auth audit logs

Supabase can also write each sign-in, sign-up and deletion to a table in the database, `auth.audit_log_entries`. Deleting an account does not clear that table. The [privacy policy](privacy-and-data.md) says that an account is deleted from the database at once, so before accounts open, turn off **Write audit logs to the database** on Dev and Prod, under Authentication → Audit Logs. **Not done yet.** The same entries stay in the project's own logs for a day on the Free plan and 7 days on Pro.

### Sign-in methods

| Method | Status in the app | Decided in |
| --- | --- | --- |
| Email and password | Built | BIO-61 |
| Google | Built (Supabase OAuth with PKCE) | BIO-61 |
| Apple | Built, iOS only. It works once the Apple provider is on in Supabase | BIO-61, BIO-71, BIO-72, BIO-73 |
| Facebook | Removed | BIO-61 |

Account is still switched off (`ACCOUNTS_RELEASED = false` in `src/constants/accounts.js`): the Home menu has no Account row, and account links do nothing. Turning it on is BIO-75, the release decision for Identity.

On Prod, checked on Nov 30, 2026: email and Google are on, Apple and anonymous sign-in are off, and sign-up is open. Dev is the same: Google and email confirmation are on (Logan, Dec 2, 2026). Which Google OAuth client each project uses: **(Confirm: Logan or Westley)**.

To check a project's providers and email confirmation without the dashboard, call its public settings endpoint with the publishable key:

```bash
curl -s "$EXPO_PUBLIC_SUPABASE_URL/auth/v1/settings" -H "apikey: $EXPO_PUBLIC_SUPABASE_ANON_KEY"
```

`external` lists each provider as on or off. `mailer_autoconfirm: false` means email confirmation is on.

Apple is not enabled yet. When BIO-71 is done, the Apple provider runs native only. Its Client IDs field holds only the bundle ID `com.westleysturhan.louisianafrench`, and its OAuth secret key stays empty. That means there is no six-month secret rotation. BIO-71 has the full setup checklist.

### Email and password rules

These rules were decided in BIO-61 (Nov 21, 2026).

- **Minimum password length is 8.** The app shows "At least 8 characters." under the field and does not send a shorter new password from Create account or Set new password. Supabase must enforce the same minimum, because the app is not the only way to reach it. **Not set yet** (Logan, Dec 2, 2026), so Supabase's default applies. Set it to 8 on Dev and Prod under Authentication → Sign In / Providers → Email.
- **Email confirmation is on.** Create account sends a confirmation email and shows "Check your inbox". The learner stays a Guest until they open the link. It is on in both projects (Prod checked on Nov 30, 2026; Dev confirmed by Logan, Dec 2, 2026).
- Other password rules (required character types, leaked password check): **(Confirm: Logan or Westley)**.
- Email sender: Resend, through custom SMTP (Logan, Dec 31, 2026). **Not set yet**: both projects still use Supabase's default sender, which only sends to the members of the Supabase team. Set it on Dev first, then Prod, under Authentication → Notifications → Email → SMTP Settings:
  - Host `smtp.resend.com`, port `465`, username `resend`. The password is a Resend API key that can only send. Keep the key out of the repo.
  - The sender address is on `louisianalanguages.app`, which must be verified in Resend first. The sender name is `Louisiana Languages`.
  - With custom SMTP, Supabase starts at 30 emails an hour. Change it under Authentication → Rate Limits. Resend's free plan stops at 100 emails a day and 3,000 a month (checked Dec 31, 2026).
  - Leave Resend's open tracking and click tracking off. The privacy policy says that we use no analytics, and click tracking rewrites the links.
  - Resend keeps each sent email for 30 days and its backups for 7 more ([Resend](https://resend.com/security/gdpr), checked Dec 31, 2026). A deleted account does not remove them. The privacy policy says so.
- Email templates: **(Confirm: Logan or Westley)**.

### Redirect URLs

The app's URL scheme is `com.westleysturhan.louisianafrench` (`scheme` in `app.json`). The Google link and the password link return to this URL. The confirm link does so only if the project's Site URL is set to it:

```
com.westleysturhan.louisianafrench://auth/callback
```

`src/account/authLink.ts` builds and reads it. The app uses the PKCE flow, so the link carries a `code` that the app exchanges for a session.

| Link | What the app adds |
| --- | --- |
| Google sign-in return | nothing |
| Confirm email | Create account passes no redirect, so this link goes to the project's Site URL |
| Forgot password | `?type=recovery`. The app then opens Set new password |

A link that is too old or used comes back with an `error`, or its code is refused. The app says so. For a reset link and an old confirm link it offers to send a new email. supabase-js deletes the key that a link needs after any failed exchange, also when only the network failed, so the same link never works on a second tap.

In Expo Go the redirect is `exp://<dev server host>/--/auth/callback` instead.

Each project's Redirect URLs allow-list must accept the native callback. On Dev this was checked on Nov 27, 2026 ([evidence](evidence/BIO-66/c5a-dev-recovery.md)). Prod has the same entry (Logan, Dec 2, 2026). Dev also allows the `exp://` redirect for Expo Go; Prod does not. Site URL on each project: **(Confirm: Logan or Westley)**.

### What the app calls

All calls go through `src/account/accountConnector.ts`. Only the public key is in the app.

- Sign in: `signInWithPassword`.
- Create account: `signUp`. A username the learner typed goes along in the sign-up metadata as `requested_username`, because email confirmation ends the sign-up without a session. At the first sign-in without a username, the app calls `set_username` with it. If the name was taken meanwhile, the app asks again. The metadata is only a note: `profiles` holds the username, and only `set_username` writes it.
- New confirmation email, offered after an old confirm link: `resend` with type `signup`.
- Forgot password: `resetPasswordForEmail` with the recovery redirect. Set new password: `updateUser`.
- Google: `signInWithOAuth`, then `exchangeCodeForSession`.
- Apple: Apple's own sheet on the phone (`expo-apple-authentication`), then `signInWithIdToken` with the raw nonce. The app asks for the email and never for the name.
- Sign out: `signOut({ scope: 'local' })`. It ends the session on this device only.
- Delete account: `functions.invoke('delete-account')`, then a local sign-out. A learner with Apple confirms on Apple's sheet first, and the code from it goes with the call. If the server asks for a code and the app sent none, the app opens the sheet. If the server refuses the code, this phone has another Apple Account than the learner's. The app then says that it cannot confirm, as below. Where the phone cannot show the sheet, the app says so in the call and then tells the learner how to end the link with Apple by hand.

The leaderboard calls go through `src/leaderboard/leaderboardRpc.ts`, which the Identity connector gives out as `leaderboard`: `recordXp`, `setLeaderboardOptIn` and `getLeaderboard`. That file is the one place that reads their answers. The XP log calls `recordXp`. The leaderboard screen, the Account window and Session Complete use the other two.

## The `supabase/` folder

```
supabase/
  migrations/                 SQL migrations, applied in filename order
  functions/delete-account/   Edge Function (Deno)
```

### Migrations

| File | What it adds |
| --- | --- |
| `20261124032500_profiles_username.sql` | `public.profiles` (one row per user, created by a trigger on `auth.users`), the username rules and blocklist, and row level security |
| `20261124120000_username_rpcs.sql` | `check_username` and `set_username`, the only write path for a username |
| `20261226150000_reserved_usernames.sql` | A wider rule for reserved and rude words (`admin_1`, `Support_Team`), and no right for the app's roles to run the three helper functions. Usernames saved before it stay |
| `20261230100000_xp_events.sql` | `public.xp_events` (one row per XP award, never changed after it is stored), its indexes and row level security, `record_xp`, the caps in `xp_caps`, and the board's time zone in `leaderboard_zone` |
| `20261230110000_leaderboard_opt_in.sql` | `public.leaderboard_members` (who joined the public board, and when they first did) and `set_leaderboard_opt_in`, the only write path for it |
| `20261230120000_leaderboard_read.sql` | The week functions (`leaderboard_week_start`, `leaderboard_week_bounds`) and `leaderboard`, the one read of the weekly board |

What the app's roles may do with it. `anon` is a Guest, `authenticated` is a signed-in learner. Everything not listed is refused.

| Object | `anon` | `authenticated` |
| --- | --- | --- |
| `profiles` | nothing | read `id` and `username` of their own row |
| `xp_events` | nothing | read their own rows |
| `leaderboard_members` | nothing | nothing |
| `check_username`, `set_username` | nothing | call |
| `record_xp`, `set_leaderboard_opt_in` | nothing | call |
| `leaderboard` | call | call |

`service_role` can read and write `profiles`. It has no right on `xp_events` or `leaderboard_members`, and cannot call the functions above. The other functions are helpers for these ones and for the tables' checks.

Apply migrations with `scripts/db/migrate.mjs`. Its [README](../scripts/db/README.md) covers setup, the `status`, `plan`, `apply` and `verify` commands, and the extra confirmation Prod needs. Run the migration tests against a local Postgres container with `npm run db:test`. Never run them against a hosted project.

Which migrations are applied on Dev and on Prod today: run `node scripts/db/migrate.mjs status --env dev` (or `--env prod`).

### XP events

`record_xp(events)` takes an array of at most 100 `{ client_event_id, amount, language, earned_at }` and stores them for the caller. `earned_at` is a full ISO time with an offset, such as `2026-12-30T18:04:05.123Z`. It answers:

```json
{ "accepted": ["<id>"], "duplicate": ["<id>"], "rejected": [{ "client_event_id": "<id>", "reason": "stale" }] }
```

- `duplicate`: this learner already stored that id. Sending a batch again is safe.
- `rejected`: not stored. `reason` is `invalid`, `future` (more than 5 minutes ahead), `stale` (more than 7 days old), `over_event_cap` or `over_daily_cap`. An event that would cross the daily cap is refused whole. An id comes back as it was sent, or as `null` when it was not text.
- A refused call stores nothing and answers `{ "error": "invalid_batch" }` (not an array, or more than 100 events) or `{ "error": "not_signed_in" }` (no user, or the account was deleted).

The caps are 250 XP per event, and 10,000 XP and 2,000 events per learner, Language and Central day. The reasons for these numbers are next to them in `xp_caps`. A Lesson that can give more than 250 XP needs a higher cap first. The caps are the only protection against cheating: a changed app can still send up to the daily cap every day.

In the app, `recordXp(events)` returns the same three lists with `ok: true`. A reason that this version of the app does not know becomes `other`. When the call fails, takes more than 15 seconds, or brings back something unreadable, it returns `{ ok: false, reason: 'network' }`, and the same events can be sent again. A refused call returns its error as `reason`. The other two leaderboard calls fail in the same way.

#### The XP log on the device

Every award passes through `recordStudyAndXp` in `src/utils/storage.js`. After it saves the XP, it adds one event to a log on the device (`lf_xp_queue_v1`), in `src/leaderboard/xpQueue.ts`. The Lesson does not wait for the log. If the log cannot be read or stored, the app writes a warning and the XP and streak stay as they are.

- An event holds its id, amount, Language, time, the learner's user id (`null` for a Guest) and a status: `pending`, `sent` or `rejected`. Settled events stay in the log, so the device can count the week.
- The log drops events older than 14 days, and the oldest ones above 2,000.
- The app sends pending events at app start, at sign-in and after each award, at most 100 in one call and one call at a time. It sends only events of the learner who is signed in, and checks before each call that the session belongs to the same learner.
- After a failure the events stay pending. The next triggers are skipped for 30 seconds, then twice as long after each new failure, up to 5 minutes. A sign-in or an app start does not wait.
- The first sign-in on a device takes the Guest XP of this Central week and sends it with that account. `lf_guest_xp_claimed` records that this happened. Guest XP from earlier weeks, and from after that sign-in, is never sent.

The week comes from `centralWeekStart` in `src/leaderboard/centralWeek.ts`. It gives the same Mondays as `leaderboard_week_start` on the server.

While accounts are switched off (`ACCOUNTS_RELEASED`), the log is written but nothing is sent, and no Supabase client starts.

### Joining the leaderboard

Nobody is on the public board until they join. One choice covers both Languages. `set_leaderboard_opt_in(join)` answers `{ "ok": true, "optedIn": true }` or `{ "ok": true, "optedIn": false }`. It answers `{ "ok": false, "reason": ... }` and writes nothing when the learner has no username (`no_username`), `join` is null (`invalid`), or there is no user (`not_signed_in`). Leaving keeps the username, the XP and the first join date.

### Reading the leaderboard

`leaderboard(language, week_start)` returns one Language's board for one week. `week_start` is a Monday, or null for this week. A week runs from Monday 00:00 to the next Monday 00:00 in Central Time.

```json
{
  "weekStart": "2026-12-28", "startsAt": "2026-12-28T06:00:00+00:00", "endsAt": "2027-01-04T06:00:00+00:00",
  "language": "cajun", "rankedCount": 12,
  "top": [{ "rank": 1, "username": "Ada_1", "xp": 900, "tied": false, "podium": 1, "activeWeek": true, "isMe": false }],
  "around": [],
  "me": { "state": "ranked", "rank": 11, "xp": 150, "tied": false, "gapToNext": 11, "nextRank": 10 }
}
```

- Listed learners joined, have a username, and have XP that week. A Guest's answer says nothing about anyone else, and a signed-in learner's `me` is only about them.
- `top` holds ranks 1 to 10, with every learner tied at 10th, up to 50 rows. `around` holds the two rows above and below a caller who is below `top`, without repeating a row of `top`. For a caller in `top` it is empty.
- A learner is on the boards of the week they joined and later ones, never on a week that ended before they first joined. For such a week `me.state` is `not_joined`.
- `podium` is 1, 2, 3 or null. `activeWeek` means 500 XP or more.
- `me.state` is `guest`, `no_username` or `not_joined` (both with `xp`), `no_xp`, or `ranked`. `gapToNext` is the XP needed to pass the learner at `nextRank`, so one more than the difference. Both are null for the first.
- A bad request answers `{ "error": "invalid_language" }`, or `{ "error": "invalid_week" }` when the date is not a Monday or is after this week.

### The `delete-account` function

A signed-in learner calls it to delete their own account.

1. It accepts `POST` only, with `Authorization: Bearer <access token>`.
2. It checks the token with Supabase Auth. The user id, and the Apple account if one is linked, come only from that check.
3. For a learner with Apple, it first revokes the app's access to their Apple account (see below).
4. It deletes the user with the Auth admin API. The `profiles` row, the `xp_events` rows, the `leaderboard_members` row and the identities go with it by cascade.
5. A second call for a user who is already gone returns `{ ok: true }`.

It returns `{ ok: true }` or `{ ok: false, failure: 'notSignedIn' | 'appleReauthRequired' | 'unknown' }`. The app keeps local lessons and Learner Progress, and the learner becomes a Guest.

Apple asks apps to revoke access when an account is deleted. For a learner with Apple, the body and the answer are:

| Body | Result |
| --- | --- |
| Neither field below | 400 `appleReauthRequired`. Nothing is deleted |
| `{ "appleAuthorizationCode": "<code>" }`, from a new Apple sign-in on the phone | Access is revoked, the account is deleted, and the answer adds `appleRevoked: true` |
| The same, but the code belongs to another Apple account | 403 `appleReauthRequired`. Nothing is deleted |
| The same, but Apple does not answer or refuses, or a secret is missing | The account is deleted and the answer adds `appleRevoked: false`. The app then shows how to remove the access by hand |
| `{ "appleReauth": "unavailable" }`, from a phone that cannot show Apple sign-in | The same as the line above, without a call to Apple |

An Apple code works once, so every try needs a new Apple sign-in. Both calls to Apple together get 8 seconds.

When a step at Apple fails, the function logs one reason and nothing about the learner: `apple_config_missing`, `apple_exchange_failed` or `apple_revoke_failed`.

The function reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Supabase injects both into every Edge Function, so you do not set them. The four `APPLE_*` secrets are read only when a learner with Apple deletes their account ([Where secrets live](#where-secrets-live)). Everyone else can delete without them.

CI runs `deno check` and `deno test` on every pull request (`.github/workflows/deno.yml`). To run them locally:

```
deno check --node-modules-dir=none supabase/functions/delete-account/index.ts
deno test --node-modules-dir=none supabase/functions/
```

CI does not deploy. To deploy, sign in to the Supabase CLI with an account that can reach the project, then run from the repository root:

```
npx supabase@3.3.0 functions deploy delete-account --project-ref <project ref>
```

Deploy to Dev first and check delete on a preview build. Deploy to Prod only after that. Without `supabase/config.toml`, the deploy keeps Supabase's default JWT check at the gateway. The function checks the token again itself. Which version is deployed on Dev and on Prod today: **(Confirm: Logan or Westley)**.

## Where secrets live

| Secret | Where it lives |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | EAS environments `production` and `preview`. They are public and end up in the app bundle |
| Service role key | Injected by Supabase into Edge Functions. Never in the app or the repository |
| Database password | The dashboard. Locally only in `.env.db.local`, which git ignores (see [scripts/db/README.md](../scripts/db/README.md#password-reset)) |
| Apple `.p8` key, Key ID, Team ID, Client ID | Edge Function secrets `APPLE_PRIVATE_KEY`, `APPLE_KEY_ID`, `APPLE_TEAM_ID`, `APPLE_CLIENT_ID`. Set with `supabase secrets set` or in the dashboard once BIO-71 is done |
| Google OAuth client secret | The Google provider settings in the dashboard |

Never put a secret value in chat, Linear, GitHub or email.

## Free plan pausing

A Supabase project on the free plan pauses after about 7 days without activity. While a project is paused, its API does not answer. Sign-in, Create account, password reset and delete account then fail for every build that uses it. Lessons and Learner Progress still work, because they stay on the device.

This has happened. GitHub issues #404 and #406 were notices that the Prod project paused. #399 and #403 were the same for Dev. Both projects were active again on Nov 23, 2026 (BIO-69).

A project pauses on its own after a stretch without use. To unpause it, open it in the dashboard and restore it. A restore takes about 10 to 15 minutes (Logan, Dec 2, 2026).

Both projects are on the free plan, which is why they pause (inferred from the automatic pausing; Logan, Dec 2, 2026). BIO-69 is still open. Logan will choose a paid plan or a keepalive job before launch. That decision blocks BIO-75 (turning the Account row on). Record the decision here when it is made.
