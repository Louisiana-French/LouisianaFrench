# Evidence: the card that asks once about app health reports

Taken from the web build of this branch (Expo on port 8081) in Chromium, at 390 x 844.

- `01-ask-card.png`: Home on a fresh install, right after choosing Louisiana French. The card shows. The orange ring on the first button is the browser's keyboard focus, not a style of the app.
- `02-home-after-no.png`: after a click on "No thanks". The card is closed and `lf_reports_choice` read `no`.
- `03-reopened-no-card.png`: the page loaded again. Home opens with no card.

No sender ships yet, so a yes sends nothing in this build.
- `04-ask-card-short-screen.png`: the same card in a window 420 high, standing in for large system text. The words scroll and both buttons stay in view.

Not checked here, and needs a phone: the card next to the store's age question on an iPhone that updates from 1.0.x.
