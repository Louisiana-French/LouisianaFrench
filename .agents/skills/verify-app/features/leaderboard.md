# Weekly leaderboard

The board of one Language for this week, Monday 00:00 to Sunday night in Central Time, and the ways on and off it. It needs an account, so it exists only with accounts on. Walkthroughs run on the fake account client, which has 24 other learners on the board and gives `Ada_E2E` 287 XP.

## Sub-features

- `board-guest` shows the board and a card with Create account and Sign in.
- `board-join` puts a signed-in learner on both boards after the Join sheet.
- `board-your-week` shows the learner's rank, XP and the next step.
- `board-leave` takes the learner off, from Account.
- `complete-rank` shows the move on the board at the end of a Lesson.

## How to get to it (user POV)

- Home: tap Ranks (`id:home-leaderboard-control`).
- Session Complete, signed in: tap the button of the tile (`id:complete-rank-board`).

## Driving it with lfv

Preconditions: as in [Account](account.md), with `ACCOUNTS_RELEASED` set to `true` locally and never committed.

- **Guest.** `$L tap id:home-leaderboard-control`. `id:leaderboard-guest-card` and `id:leaderboard-row-1-0` show, and there is no "Your week".
- **Join.** `$L tap id:leaderboard-sign-in`, sign in as `learner@example.com`, `$L tap id:account-close`. `id:leaderboard-not-joined` shows. `$L tap id:leaderboard-join`: the sheet says "You'll appear as Ada_E2E". `$L key BACK` closes the sheet and stays on the board. Open it again and `$L tap id:leaderboard-join-confirm`. `id:leaderboard-your-week` shows 19th and 287 XP.
- **Around you.** Scroll `id:leaderboard-scroll` to `id:leaderboard-you-row`. It is between 18th and 20th.
- **No username.** Use Continue with Google and Skip for now. The board shows `id:leaderboard-set-username`; its button opens the username step, and saving opens the Join sheet.
- **Leave.** On Home, open Account, `$L tap id:account-leaderboard-leave`, `$L tap id:leaderboard-leave-confirm`. `id:account-leaderboard-state` says "Not on the board".
- **Session Complete.** Joined, finish a Lesson. `id:complete-rank-tile` shows within 3 seconds, or not at all.
- **Report a username.** Scroll to `id:leaderboard-report` and tap Report a bug.
- **Kouri-Vini.** Change the Language with the flag on Home and open Ranks. The board says Kouri-Vini and is green.

## Gotchas

- `$L open` reloads the app. The fake account then forgets who joined.
- The fake board is never empty and never fails. An empty week, a tie at the edge, no network, a lost answer and the change of week are covered by `src/screens/__tests__/leaderboard*.test.js` and `rankTile.test.js`. The server's side is in `tests/db/leaderboard_read.sql`.
