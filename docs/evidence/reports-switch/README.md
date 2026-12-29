# Evidence: the Privacy page's switch for app health reports

Taken from the web build of this branch (Expo on port 8081) in Chromium, at 390 x 844.

- `01-privacy-switch-off.png`: Privacy page on a fresh install. The switch is off and the note says nothing is sent.
- `02-privacy-switch-on.png`: after one click on the switch. It is on and the note changes. The stored answer `lf_reports_choice` read `yes`.
- `03-privacy-text.png`: the same page scrolled, with the new "App health reports" section and the changed "What we do not collect" section.

Clicks: choose Louisiana French, About menu, About Us, Privacy, the switch.

No sender ships yet, so a yes sends nothing in this build.
