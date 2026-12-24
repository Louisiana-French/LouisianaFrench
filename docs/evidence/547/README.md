# Evidence for issue 547

Pictures 01 to 04 and the table were captured on Expo web (static export) in a 390 x 844 window, on the fake account client. The iPhone keyboard is checked below.

Path, as a learner: choose Kouri-Vini, open Unit 10, start Part 4, answer the first five Activities, type an answer to "Type: 'mom'" and tap Check.

| Typed | `main` (7112dd3) | This branch |
| --- | --- | --- |
| `maer` | Not quite | Correct! |
| `mær` | not run | Correct! |
| `moman` | not run | Correct! |
| `mar` | not run | Not quite |
| `m r` | Correct! | not run |

- `01-before-maer.png`: `maer` on `main`.
- `02-after-maer.png`: `maer` on this branch.
- `03-after-mar-still-wrong.png`: `mar` on this branch.
- `04-after-maer.mp4`: typing `maer`, Check, then Next Question moves the Lesson to 7 / 15.

## The iPhone keyboard's autocorrect

iPhone 17 simulator, release build on the fake account client, English keyboard. Same path; each word typed key by key, then the keyboard's Done key. Android was not run.

| Typed | Left in the field on `main` (bc97d21) | This branch |
| --- | --- | --- |
| `maer` | `mart` (2 of 3 times) | unchanged |
| `soer` | `sorry` | unchanged |
| `garson` | `Garson` | unchanged |
| `twa` | `yea` | unchanged |
| `kapab` | `Japan` | unchanged |
| `konne` | `Konner` | unchanged |
| `fenm` | `fennel` | unchanged |
| `lir` | `lit` | unchanged |
| `kouri` | `loutish` | unchanged |
| `mar`, `sha`, `vayan`, `gran` | unchanged | unchanged |

- `05-before-autocorrect.png`: `maer` and `kapab` on `main`.
- `06-after-autocorrect.png`: the same words on this branch. `maer` is right, and the Lesson finishes.
