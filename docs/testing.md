# Testing

Run these commands from the repository root. They are the scripts in `package.json`, the Python tests under `scripts/`, and the commands the workflows run.

## Typecheck

```bash
npm run typecheck
```

`npm run typecheck` runs `tsc --noEmit`. New TypeScript is checked. Existing JavaScript is allowed and is not type-checked. The `typecheck` job in CI runs this command.

## Jest

```bash
npm test
```

`npm test` runs `jest --watchAll=false`. The suite includes the tests under `src/`, `scripts/release/__tests__/plan.test.js`, `scripts/__tests__/wordListSpelling.test.js` (English spelling in the word lists), and `.agents/scripts/__tests__/validateFixtureSep.test.js`.

The tests check Catalog loading, Unit and Lesson ordering, Word handling, Learner Progress storage, Card review scheduling, Unit titles, and the rendered progress header, among other things. Write tests against module interfaces and rendered behavior, not private helpers.

`jest.setup.js` clears every `EXPO_PUBLIC_SUPABASE_*` variable and fails any test that calls `fetch`, `XMLHttpRequest` or `WebSocket` without a mock, even when app code catches the error. The failure shows after the test ends. A call that lands after a test's `afterEach` is blamed on the next test, or on the file if it was the last. A call that lands after the setup file's `afterAll` is not caught. Nothing else is blocked, such as native modules or other transports. Mock the seam that makes the call instead.

`src/__tests__/storageWork.test.js` counts the storage reads, writes and characters behind each action, at three sizes of saved progress. It fails when an action does more or less work than the numbers in the file. If a change needs different work, update the numbers in the same pull request, so a reviewer sees the cost. It gives no times: CI is too noisy for that. Answers are counted at `recordActivityOutcome`, not through the screens, so answers in Mistake Review and finishing a Lesson are not covered.

`jest.globalSetup.js` sets `TZ` to `America/Chicago` before workers start. `src/utils/__tests__/streakDst.test.js` fails when that setup did not run.

## Saved progress after an update

`src/__tests__/savedProgressUpgrade.test.js` loads Learner Progress saved by a released build, starts the app from Loading, and checks that Home shows the same XP, streak, mastery, words, completed Lessons, Mistakes and Review count for both Languages. It also checks that storage still holds the same records, with each Review record and Pending Mistake under the right Card.

Each snapshot in `src/test/fixtures/savedProgress/` comes from replaying one learner through that release's own storage code, not from hand-written data. To add one, pass the release commit and version. The test runs every file in that folder:

```bash
node scripts/build-saved-progress-snapshot.mjs 7fd03b2 1.0.4
```

Release 1.0.4 is commit `7fd03b2` (Android build 6, November 19, 2026).

## Lint

```bash
npm run lint
```

`npm run lint` runs `eslint .` and fails on warnings too. In app code, a promise that nobody awaits needs `.catch(warn(...))` from `src/utils/warn.js`, or `void` when it handles its own errors. ESLint checks this for plain calls, `setTimeout` and typed listeners. It can't see a promise returned to `onPress`, so catch errors inside those handlers. Tests can use `__dirname`; resolve files from it, not from `process.cwd()`.

## Changed files

```bash
npm run test:changed
```

`npm run test:changed` runs `.agents/scripts/test-changed.mjs`. It diffs `HEAD` against `origin/main` and runs the Jest files tied to that diff. When the diff has no related Jest file, it runs `npm test`.

## Python

The Python tests use `unittest`. This is the command in the `python` job:

```bash
python -m unittest discover -s scripts -p 'test_*.py'
```

Discover loads these four files:

- `scripts/test_check_word_list.py`: the [word list rules](catalog.md#check-the-word-lists), and the Lessons made again and compared
- `scripts/test_generate_lessons.py`
- `scripts/test_incremental_generation.py`
- `scripts/test_normalize_audio.py`

Each file also calls `unittest.main()` when you run it directly:

```bash
python scripts/test_check_word_list.py
python scripts/test_generate_lessons.py
python scripts/test_incremental_generation.py
python scripts/test_normalize_audio.py
```

`scripts/release/__tests__/plan.test.js` is a Jest test. `npm test` runs it. The Python pattern is `test_*.py`, so the `python` job leaves that file for Jest.

## Database

```bash
npm run db:test
```

`npm run db:test` runs `tests/db/run-local.sh`. It starts a throwaway `public.ecr.aws/supabase/postgres:17.12.0.002` container, loads `tests/fixtures/db/users_before_migration.sql`, applies every file in `supabase/migrations/` from zero, and runs each pgTAP file in `tests/db/*.sql`. The container is removed when the script exits. The database port is not published, and no hosted project is used.

The script uses podman when it is installed, otherwise docker. Set `DB_TEST_ENGINE=docker` or `DB_TEST_ENGINE=podman` to choose.

The pgTAP files are:

- `tests/db/profiles_username.sql`: username folding, validity, reserved names, the profile created for a new auth user, and the backfill of existing users.
- `tests/db/username_rpcs.sql`: `check_username` and `set_username`, who may call them, and what each signed-in user may read and change.
- `tests/db/reserved_usernames.sql`: names that look like a reserved or rude word are refused, ordinary names that contain one are not, the app's roles cannot run the helper functions, and a username saved under the old rule stays.
- `tests/db/xp_events.sql`: `record_xp` (repeats, time window, caps, bad input, two calls at once), who may read or write `xp_events`, the Central day across the clock changes, and that deleting an auth user removes their XP.
- `tests/db/leaderboard_opt_in.sql`: `set_leaderboard_opt_in`, that a username is needed to join, that the first join date stays, and that no app role can read or write `leaderboard_members`.
- `tests/db/leaderboard_read.sql`: the week functions across the clock changes, and `leaderboard`: who is listed, ties, the rows around the caller, each `me` state, bad input, and that no answer holds an id or an email.
- `tests/db/delete_account_cascade.sql`: deleting an auth user removes their profile, keeps other profiles, and frees the username, and checks the profiles foreign key cascades. The old BIO-68 proof (`docs/evidence/BIO-68/cascade.txt`) moved here. It deletes straight from `auth.users`; the real Supabase delete path through `auth.identities` is not exercised.

A pgTAP file fails when psql exits non-zero, when its output (stdout and stderr) has an indented or plain `not ok` line or a psql `ERROR:` line, or when the plan count is wrong. Pass `--without <migration-file>` to skip one migration, or `--skip-migrations` to skip them all.

## Deno

The `delete-account` Edge Function has Deno tests with fakes for Supabase. This is what the `deno` job runs, with Deno 2.9.8:

```bash
deno check --node-modules-dir=none supabase/functions/delete-account/index.ts
deno test --node-modules-dir=none supabase/functions/
```

## Pull request check

```bash
npm run pr-ready
```

`npm run pr-ready` runs `npm run lint`, then `npm run typecheck`, then `npm test`, then `.agents/scripts/pr-gates.mjs --ai`. The gates check UI evidence, the pull request headings (Why, What changed, Blast Radius, Verification), and the production line count.

Two more check scripts are in `package.json`:

```bash
npm run check:ui-evidence
npm run validate:fixture-sep
```

`npm run check:ui-evidence` runs `.agents/scripts/check-pr-ui-evidence.mjs`. The pull request gates call that script. `npm run validate:fixture-sep` is the advisory fixture check named in `AGENTS.md`. A default run exits 0. Pass `--strict` and it exits 2 when it reports a warning.

The capture script is `.agents/scripts/capture-ui-evidence.mjs` (`capture:ui-evidence` in `package.json`). It takes an issue number and writes under `docs/evidence/<issue>/`. It writes screenshots for a pull request.

## CI

`.github/workflows/ci.yml` runs on a push to `main` or to a version branch such as `1.0.6`, and on a pull request to one of them. In every workflow, an action is pinned to a full commit SHA and a top-level `permissions` block limits the token. A Jest test checks both.

| Job | Command |
| --- | --- |
| `lint` | `npm ci`, then `npm run lint` |
| `test` | `npm ci`, then `npm test` |
| `python` | `python -m unittest discover -s scripts -p 'test_*.py'` |
| `build` | `npm ci`, then `npm run build` |
| `typecheck` | `npm ci`, then `npm run typecheck` |

The lint, test, build, and typecheck jobs use Node 22. The python job uses Python 3.12. No step sets `continue-on-error`. A non-zero Python run fails the `python` job, which fails the workflow. A type error fails the `typecheck` job the same way.

`npm run build` is `npm run build:ios && npm run build:android` in `package.json`. The build job exports the iOS bundle and the Android bundle.

```bash
npm run build
```

`.github/workflows/pr-gates.yml` runs on a pull request to `main` or a version branch for `opened`, `synchronize`, `reopened`, `edited`, `labeled`, and `unlabeled` (lines 5–8). The `pr-gates` job runs `node .agents/scripts/pr-gates.mjs` with the pull request body, branch, and labels, and compares with the branch the pull request goes into. Jest and the Python tests stay in `ci.yml`. The agent rules in that job apply when the pull request is AI-generated.

`.github/workflows/deno.yml` runs on a push to `main` and on a pull request to `main` or a version branch. The `deno` job runs the two Deno commands under [Deno](#deno).

`.github/workflows/db.yml` runs on a push to `main` and on a pull request to `main` or a version branch when the change touches `supabase/migrations/`, `tests/db/`, `tests/fixtures/db/`, `package.json`, or the workflow itself. The `pgtap` job runs `bash tests/db/run-local.sh` with `DB_TEST_ENGINE=docker` on the GitHub runner. It uses no secret and no hosted database. A pull request that changes none of those paths does not run it, so do not make `pgtap` a required check while it is path-filtered: a skipped required check blocks the merge.

### Android smoke

```bash
npm run smoke:android
```

`.github/workflows/android-smoke.yml` takes about 20 minutes, so it does not run on every pull request. It runs nightly on `main`, on each push to `main` that changes more than docs, on demand (Run workflow in GitHub Actions), and on a pull request to `main` or a version branch that changes native configuration Jest can't check: `app.json`, `eas.json`, the package files, the Babel and Metro config, the Maestro flows, the `verify-app` scripts, or the workflow itself. It builds a release APK for x86_64 on the fake account client, checks that the APK's bundle holds the fake and no `supabase.co` host, boots an API 35 emulator with `reactivecircus/android-emulator-runner`, and runs `npm run smoke:android`. The flow is a fresh install: pick Louisiana French, answer two Activities, reopen the app, open Review, and find the Word as `Strong` in the Dictionary. The job uploads the screenshots and the device log as the `android-smoke-evidence` artifact. When a run on `main` fails, the workflow opens a GitHub issue assigned to `logandelafosse`, or comments on the one already open. After each green run on `main` it calls the healthchecks.io address in the `HEALTHCHECKS_SMOKE_URL` secret, which should be set to email when no green run has arrived for 48 hours; without the secret that step only warns. To check the alert, run the workflow by hand with `rehearse_failure` ticked. It calls no Supabase or Google service. Read `.agents/skills/verify-app/SKILL.md` to run it locally.

The same run then plays the [Maestro](https://docs.maestro.dev) flows in `.maestro/`, even if the first smoke failed. The run is red if either fails.

- `smoke.yaml`: the route of `npm run smoke:android`. It will replace that script after 7 nights of matching results.
- `lesson-louisiana-french.yaml` and `lesson-kouri-vini.yaml`: the first Lesson in each Language, from language choice to Lesson Complete, then saved progress after a restart.
- `mistake-review.yaml`: miss a question twice, find it in Mistake Review, fix it, and see it gone after a restart.

The flows hold the shipped Words, so a change to the first Lesson of a Language needs the same change here. Maestro reads text as a regular expression: write `\?` and `\.`, or `Ça va.` also matches `Ça va?`. CI pins the Maestro version by checksum. To run them locally, install that version, put the app on an emulator with `LFV_APK=<apk> $L up` (see `SKILL.md`), and run `npm run smoke:maestro`. Each flow clears the app's data first.

## Manual checks

These checks sit outside `npm test` and outside the workflows.

- Android emulator: `.agents/skills/verify-app`. The driver is `.agents/skills/verify-app/scripts/lfv.mjs`. The iOS notes in that skill are marked not proven.
- Device smoke scripts: `scripts/gate-b/`. Read `scripts/gate-b/README.md`.
- UI evidence for a pull request: `docs/evidence/<issue>/`.

## Not automated yet

iOS device runs and iOS simulator runs are not automated. [ADR 0003](adr/0003-behavior-first-test-surfaces.md) says installed iOS and Android journeys will be covered with Maestro. The only device run in CI is the Android smoke above.

## iOS

<!-- BIO-60: add the iOS section under this heading. Keep the heading. -->

Placeholder for BIO-60. iOS device runs and iOS simulator runs are not automated yet. BIO-60 replaces this placeholder.
