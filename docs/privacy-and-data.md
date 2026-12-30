# Privacy and data

What learner data exists, where it lives, and how it leaves the device or is deleted. This page is the one list that the in-app Privacy text, the public policy page and the store forms must match. Words such as Learner Progress, Identity and Guest are defined in [CONTEXT.md](../CONTEXT.md).

Two parts of this page are not in the app yet, and each says so: accounts (built, switched off until BIO-75) and app health reports (planned for 1.1.1; built on branch `1.1.1`, and sent only by a build that has the Sentry key, which no build has yet).

## On the device

| Data | Where | Leaves the device | Removed by |
| --- | --- | --- | --- |
| Learner Progress: Lesson completion, Word mastery, Card review, XP, streaks, Daily Review and practice logs, pending Mistakes with the answer given, last Unit worked on, local username (`Player` by default), local leaderboard | AsyncStorage, keys starting `lf_` (`src/utils/storage.js`) | Never | Uninstalling the app |
| Language choice, notes already read | AsyncStorage | Never | Uninstalling the app |
| The answer to the app health reports question, yes or no (`lf_reports_choice`, `src/reporting/`). The switch on the Privacy page sets it (`src/components/ReportsSwitch.tsx`); a card on Home asks once while no answer is stored (`src/components/ReportsAskCard.tsx`) | AsyncStorage | Never | Uninstalling the app |
| Speech Practice recordings | Files the recorder writes on the device. The app uses only the latest take and does not delete older files itself | Never | Uninstalling the app; the system may clear them earlier |
| Identity session (accounts only) | Ciphertext in app storage, with its key in the platform keystore; `localStorage` on web ([Identity connector](identity-connector.md)) | Only to Supabase Auth | Sign out, or delete account |

The age signal the app asks the store or the system for at launch (California AB 1043) is not stored, sent or used (`App.js`, `src/ageSignal/ageSignal.ts`).

## On Supabase (accounts only)

Account is switched off (`ACCOUNTS_RELEASED` in `src/constants/accounts.js`), so no learner has an Identity today. When it is on, Supabase Auth holds the email, the password hash, the provider identity (email or Google, with what Google shares about the profile), the username asked for at sign-up and the session, and `public.profiles` holds the username. See [Backend](backend.md). Learner Progress is not uploaded.

Supabase keeps its own request logs for a short time. They include the caller's IP address.

### Delete account

A signed-in learner types DELETE in the Account window. The `delete-account` Edge Function deletes the user in Supabase Auth, and the `profiles` row goes with it. Learner Progress stays on the device and the learner continues as a Guest. Revoking Apple tokens on delete is BIO-72 and is not built.

## Bug reports

Report a bug builds a mail draft in the learner's own mail app (`src/utils/bugReport.js`). The learner sends it, or not. It goes to the support address in `app.json` and holds:

- name and reply-to email, as typed
- what happened, as typed, up to 2,000 characters
- app version, platform, system name, version and build id, phone brand and model, phone or tablet, Language, screen name, time

Handling rule: this repository is public. A GitHub issue made from a report must not carry the reporter's name, email address, phone number or street address. Describe the problem in your own words.

## App health reports (planned for 1.1.1, no build has the key yet)

Decided by Logan on Dec 28, 2026. The app will send reports to Sentry so we can see how often its main steps work or fail.

**Consent.** A card on Home asks, on a fresh install right after the Language choice and on an updated install at the first launch. It asks until the learner answers; closing it with the system back button stores nothing, and it asks again at the next launch. Nothing is recorded or sent before a yes. No answer means off. The learner can change the answer on the Privacy page (the pelican on Home, then About Us, then Privacy). The choice belongs to the device. When it is off, the app does not start Sentry.

**How it is sent.** `src/reporting/sentrySender.ts` starts Sentry only after a yes, and only when the build has the key `EXPO_PUBLIC_SENTRY_DSN`. With no key there is no sender. Sentry's native part stays off (`enableNative: false`), so there is no stored install id, no session and no crash report from native code. Only the listed parts of Sentry start (`SENTRY_PARTS`, six on a phone): breadcrumbs, console capture, tracing, device context and Sentry's own tallies of dropped reports are off, and Sentry adds no header to the app's own requests. A no drops what is still queued and closes Sentry; its handler for uncaught errors stays in place until the app restarts, but sends nothing.

**At build time.** The Sentry entry in `app.json` and `metro.config.js` upload the app's source maps to Sentry project `louisiana-languages-app` when a store build is made. That sends code from this public repository and nothing about a learner. The iPhone build's native debug symbols are not uploaded (`SENTRY_DISABLE_XCODE_DEBUG_UPLOAD` in `eas.json`): with Sentry's native part off they have no use. The build needs `SENTRY_AUTH_TOKEN` in its environment.

**Two things Sentry adds after the filters.** Each count and log line gets a trace id; the sender makes a new random one for each report, so it ties no two reports together. Each also gets a counter (`sentry.timestamp.sequence`) that keeps lines made in the same millisecond in order; it starts again at each new millisecond. Neither is stored on the phone.

**What a report may hold.** Code may send only what is on this list. Three filters in `sentrySender.ts` build each report from listed fields only, and `src/reporting/__tests__/sentrySender.test.js` runs the real Sentry package against them and fails when anything else gets out.

| Report | Fields |
| --- | --- |
| Count of a step | Step name, outcome (worked, failed, refused), Language, app version (as `louisiana-languages@1.1.1`), build kind (development or production), Sentry's own package name and version, the kind of number (a counter), the time to the millisecond, the two additions above |
| Error | Error type (a plain name such as `TypeError`), positions in the app's code, app version, build kind, Sentry's own package name and version, the names of its started parts and its setting `infer_ip: never` (it tells Sentry's server not to work out an IP address), the level, whether the app caught the error, the time to the millisecond, a random id for that one report, the platform as the fixed word `javascript`, the id and name of the app's code bundle (the same for everyone on that build; Sentry uses it to turn code positions into source lines). The filter also lets through phone model and system version, but with the native part off Sentry has neither today. Never the error's message |
| Log line | A code from a fixed list, level (warn or error), app version (as `louisiana-languages@1.1.1`), build kind (development or production), Sentry's own package name and version, the time to the millisecond, the two additions above. No free text and no error message |

<!-- steps: open_home, answer_saved, lesson_finished, mistake_review_finished, daily_review, word_audio, speech_practice, progress_read, card_ids_moved -->
<!-- outcomes: worked, failed, refused -->
<!-- languages: cajun, kreole -->
<!-- log codes: account_link_failed, activity_advance_failed, audio_setup_failed, card_id_pass_not_noted, card_ids_not_moved, due_cards_load_failed, first_language_not_saved, home_load_failed, identity_load_failed, identity_reload_failed, language_load_failed, language_not_saved, last_unit_not_saved, leaderboard_load_failed, leaderboard_not_saved, mistakes_load_failed, new_word_not_saved, old_card_not_removed, old_reviews_not_removed, progress_copy_failed, reduce_motion_unread, saved_language_load_failed, unit_note_not_marked, unit_preface_load_failed, word_progress_load_failed -->
<!-- log levels: warn, error -->

The five lines above are read by `src/reporting/__tests__/privacyList.test.js`, which fails when they differ from the lists in `src/reporting/stories.ts` and `src/reporting/logCodes.ts`. The app counts all nine steps. Opening the app: once per launch, as worked when Home has loaded or the Language choice is shown, or as failed when neither happens within 10 seconds; time in the background does not count (`src/reporting/launch.ts`). Reading saved progress: once per launch as worked, the first time a stored value is read, and once as failed for each stored value it cannot read (the value's name is not counted). Moving Card ids at launch: once as worked and once at most as failed (`src/utils/storage.js`). These two run before the stored answer has been read, so their counts wait in memory, 20 at most, and are dropped unless that answer is yes. An answer the learner gives in that moment also drops them. Saving an answer, in a Lesson, Daily Review or Mistake Review; finishing a Lesson; finishing Daily Review; and finishing Mistake Review: each answer once, and each finish once per Session, as worked and once at most as failed (`countedStep` in `src/utils/activityOutcome.js`). A Word's Audio, in a Lesson, a review or the Dictionary: each try, including the plays the app starts itself when a Card opens or an answer is right, as worked when the player took the clip and started it, or as failed when the player threw or a clip the Catalog names is missing (`countWordAudio` in `src/utils/audioPlayer.js`). Worked does not yet prove that sound came out. Speech Practice: each try to record, as worked when a take is kept, as failed when the recorder or the permission request throws, the take never starts or it leaves no file, and as refused when the microphone is not allowed. Each tap on Record while the microphone stays blocked counts as refused again. On the web a missing or busy microphone also reads as refused; the web build is not released. A take that is too short or that the learner leaves counts nothing (`countSpeechPractice` in `src/utils/audioPlayer.js`). The recording itself never leaves the device.

The steps counted: opening Home, saving an answer, finishing a Lesson, finishing Mistake Review, Daily Review, playing a Word's Audio, Speech Practice, reading saved progress, and moving Card ids at launch. With accounts: sign in, create account, pick a username, reset password, delete account.

**Never in a report:** name, email, username, account id, answers, typed text, the text of an error message, recordings, Learner Progress, the age signal, the phone's own name, location, an advertising id, or any number that identifies the install. For that last reason crash-free sessions and reports of crashes in native code are switched off; those crashes show only in the App Store and Play consoles.

**IP address.** Every request to Sentry carries the phone's IP address, as any internet request does. The Sentry project is set not to store it.

**Kept for** 30 days, by Sentry, on its free plan.

The log lines: each `warn()` call in the app, and three places that write to the console directly, now also give one code from the list, such as `home_load_failed` or `language_not_saved`. The audio player's own warnings, which only a development build writes, give none (`warn` in `src/utils/warn.js`, `logCode` in `src/reporting/reporting.ts`). The warning's text and the error stay on the device. A line from before the stored answer has been read waits with the counts, in the same 20 places, and is dropped the same way.

**What "off" does not stop:** the crash reports Apple and Google collect under the phone's own settings, the stores' download records, and a bug report the learner chooses to send.

## What must match this page

- The in-app Privacy text and FAQ (`src/data/aboutContent.js`). On branch `1.1.1` it already has the "App health reports" section and says "No ads, no selling of information, no tracking across other apps", because 1.1.1 is released only with the sender in it. Until then that text is ahead of the code: a yes sends nothing. "We do not create an account" changes in the release that turns accounts on, not before.
- The public privacy policy page.
- The App Store privacy label and the Play Data safety form. With app health reports: diagnostics (errors, performance) and usage data (the step counts), not linked to the learner, not used for tracking, optional. With accounts: email address, name and user id, for app functionality. Tracked in BIO-228.

## Draft wording for app health reports

Not approved yet. English only; the Louisiana French and Kouri-Vini text comes from fluent speakers.

The card:

> **Help us fix problems?**
> If you say yes, the app sends reports to Sentry, a service we use: errors, your phone's model and system version, the app version, and counts of whether steps such as saving an answer or playing Audio worked. Reports don't include your name, email, answers or recordings. You can change this any time: tap the pelican on Home, then About Us, then Privacy.
> [ Share reports ] [ No thanks ]

The Privacy page and the policy:

> **App health reports.** If you turn on the switch on this page, the app sends reports to Sentry, a service we use, to help us find and fix problems: errors, your phone's model and system version, the app version, and counts of whether steps such as saving an answer or playing Audio worked. Reports don't include your name, email, answers or recordings, and they carry no number that identifies you or your phone. Sentry keeps them for 30 days. You can change your answer at any time with the switch on this page.
