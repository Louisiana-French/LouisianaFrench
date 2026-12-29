# Evidence: counting the finish of a Lesson, Daily Review and Mistake Review

This change has nothing new to see. The grabs show a Lesson still saving answers on this branch, in the web build (Expo on port 8081) in Chromium at 390 x 844, with app health reports answered yes.

- `01-lesson-first-card.png`: the first Card of the first Louisiana French Lesson.
- `02-second-activity.png`: after "Continue". XP reads 10 and one Card was saved.
- `03-answer-saved.png`: "Bonjour!" picked and checked: "Correct!".

A whole Lesson, its Mistake Review and a Lesson save that fails once are played by `src/screens/__tests__/sessionCounts.test.js`.
