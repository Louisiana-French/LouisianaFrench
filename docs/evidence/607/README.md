# Evidence: Sentry as the sender

Nothing new to see. The grabs show the app on this branch, in the web build (Expo on port 8081) in Chromium at 390 x 844, built with a made-up key so that the sender starts.

- `01-home-after-yes.png`: Home after "Share reports" on the card.
- `02-lesson-with-sentry-on.png`: the first Lesson after "Continue", with the sender running.

After the yes, Sentry tried to reach the made-up address; this computer blocks it. What a report holds is checked by `src/reporting/__tests__/sentrySender.test.js`, not by these grabs. Not checked here: a build for a phone, which the Android smoke run covers, and iOS.
