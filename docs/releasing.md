# Releasing

Run everything through `npm run release -- <flags>`. This first part covers test builds; [Release to everyone](#release-to-everyone) comes after testing. It checks your checkout and the EAS settings, shows a summary, asks for confirmation, then runs `eas`.

## One-time setup

Install the EAS CLI and sign in, then ask for access to the `louisiana-languages` Expo organization:

```bash
npm install -g eas-cli
eas login
```

## Flags

| Flag | Values | Meaning |
|---|---|---|
| `--platform` | `ios`, `android`, `all` (default) | Which apps to build |
| `--build` | `production` (default), `preview` | Production uses the prod database and goes to the stores. Preview uses the dev database and gives install links only |
| `--track` | `internal` (default), `closed`, `open` | Play testing track. Android production builds only; iOS always goes to TestFlight |
| `--no-submit` | | Build only, skip the store upload |
| `--submit-only` | | Submit the latest production build without rebuilding |
| `--dry-run`, `--yes` | | Show the plan only, or skip the confirmation prompt |

## Common commands

| Goal | Command |
|---|---|
| Production build of both apps to TestFlight and Play internal | `npm run release` |
| Android only, Play closed testing | `npm run release -- --platform android --track closed` |
| Build only, no store upload | `npm run release -- --no-submit` |
| Submit the latest production build again | `npm run release -- --submit-only` |
| Install-link build against the dev database | `npm run release -- --build preview --platform android` |
| See the plan without running anything | add `--dry-run` |
| Check your setup only | `npm run release -- preflight` |
| Recent builds and submissions, and where each store stands | `npm run release -- status` |
| Send the tested build to the App Store and Google Play | `npm run release -- promote` ([below](#release-to-everyone)) |

## Rules the tool enforces

- **Production** builds use the prod Supabase project. They must run from a clean `main` that matches `origin/main`.
- **Preview** builds use the dev Supabase project and give install links. They are never uploaded to a store. iOS preview builds need the tester's device registered (`eas device:create`).
- The EAS `production` and `preview` environments must point at the hosts in `scripts/release/config.js`. A swapped or missing value stops the release.
- Neither the EAS environment nor the `eas.json` build profile may set `EXPO_PUBLIC_E2E`. That flag swaps in the fake account client used for emulator walkthroughs, so the release stops if it is set.
- From 1.1.1 on, the EAS `production` and `preview` environments must hold `SENTRY_AUTH_TOKEN` (source map upload to Sentry project `louisiana-languages-app`). Without it Sentry's build step fails and stops the build. `EXPO_PUBLIC_SENTRY_DSN` is what turns sending on; a build without it sends nothing. An agent never asks for, reads or prints either value.
- `--track` (`internal`, `closed`, `open`) only applies to Android production builds. iOS always goes to TestFlight.

## Before you release

1. Merge the changes you want in the release and pull `main`.
2. If testers should see a new version number, change `version` in `app.json` through a pull request. Build numbers go up on their own.
3. After the build: TestFlight processing takes about 10 to 30 minutes. Play testers must accept the opt-in link.
4. If the release changes how Learner Progress is saved, add a saved-progress snapshot for it. See [Testing](testing.md#saved-progress-after-an-update).

Credentials for test builds (Apple signing, App Store Connect API key, Google service account key) live in EAS. Nothing secret is stored in this repo.

## Release to everyone

`npm run release -- promote` takes the build your testers already have and sends it to learners. It never builds or uploads. It submits the TestFlight build to Apple's review, and moves the Google Play build from its test track to production.

1. Write "What's New", one plain text file for each language of the store pages: `release-notes/1.0.5/en-US.txt`. The command names any file that is missing. Google Play takes 500 characters, the App Store 4,000.
2. Run `npm run release -- promote --dry-run`. It shows each store's build number, its commit and the notes, and changes nothing.
3. Run `npm run release -- promote`, and type the version number when it asks. There is no `--yes` here.
4. Follow both reviews with `npm run release -- status`. A Google Play release reaches learners only once its line says it is past Google's review.

| Flag | Values | Meaning |
|---|---|---|
| `--rollout` | `1` to `99`, `all`; default `20` | Percent of learners who get the Google Play update first. Below `all`, Apple also spreads automatic updates over 7 days, on its own fixed steps |
| `--apple-release` | `auto` (default), `manual` | After approval, Apple releases by itself, or waits for you in App Store Connect |
| `--platform` | `ios`, `android`, `all` (default) | Which stores |
| `--version` | default: `version` in `app.json` | The version you tested |
| `--track` | `internal` (default), `closed`, `open` | The Play track you tested on |
| `--ios-build`, `--android-build` | a build number | A build other than the newest one |

- **It stops** when EAS doesn't list the build as a production build of that version, when the stores hold builds of different commits, when notes are missing, or when a store has something unfinished in the way.
- **Google Play stays at 20% until you raise it.** Run it again with `--rollout 50`, then `--rollout all`. If you have uploaded newer test builds since, name the released ones with `--ios-build` and `--android-build`.
- **If something is wrong**, halt the release in Play Console, fix it, and promote the newer build. It replaces the halted one.
- **If a store fails**, the output says what went out and what didn't. Run the same command again: it skips what is done. The App Store goes first, and Google Play waits until that worked.
- **By hand:** answer a rejected version, and pause or finish Apple's 7 days, in App Store Connect. If "Managed publishing" is on in Play Console, you also publish there after Google's review.

### Set up the two keys

You do this once, on your own computer. These keys can reach learners, so keep them apart from the ones EAS holds. Don't put them in EAS, in GitHub or in this repository, and don't give them to an agent.

**Apple** (you need the Account Holder, Admin or App Manager role)

1. In App Store Connect, open your profile and generate an **Individual API Key**. It can do only what you can do. If the button is missing, an Admin has to allow it for you.
2. Download the `.p8` file (Apple offers it once) and note the key ID.

An Admin can make a team key with the **App Manager** role instead. It reaches every app of the team, and it also needs the issuer ID shown on the keys page.

**Google** (inviting the account needs the owner or an Admin of the Play account)

1. In Google Cloud, pick a project, turn on the **Google Play Android Developer API**, and create a service account with no Google Cloud role. Don't reuse the one EAS has.
2. Open the service account, then Keys, and add a JSON key. The file downloads.
3. In Play Console, under Users and permissions, invite the service account's email address. Give it access to this app only, with **View app information (read-only)** and **Release to production, exclude devices, and use Play App Signing**.

The account that EAS uses needs only **Release apps to testing tracks**. Without the production permission, nothing started through EAS can reach learners on Google Play.

**Then** move both files to a folder outside this repository that only you can read (`chmod 700` on the folder), and add this to your shell profile:

```bash
export ASC_KEY_PATH="$HOME/.store-keys/apple.p8"
export ASC_KEY_ID="the key ID"
export ASC_ISSUER_ID="the issuer ID"   # team keys only
export PLAY_KEY_PATH="$HOME/.store-keys/google-play.json"
```

The command reads the files when it runs. It never prints them, and it refuses a file inside this repository.
