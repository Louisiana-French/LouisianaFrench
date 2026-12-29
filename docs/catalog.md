# Updating the Catalog

The Catalog is generated from the root `cajun.csv` (Louisiana French) and `kreole.csv` (Kouri-Vini) files. Run these scripts from the repository root. They need Python 3.

## Check the word lists

```bash
python3 scripts/check_word_list.py
npm test -- wordListSpelling
```

The first command needs only Python. It says which line to fix when:

- a row has no id, English, word or Audio name, or its Audio file does not exist;
- an id is used twice, looks wrong, or does not agree with the unit;
- a cell has a stray space, or a comma without quotes adds a cell to the row;
- the same word is there twice with the same English. If both should stay, add their ids to `ALLOWED_REPEATS` in the script;
- the Lessons in `src/data/` do not match the lists, because nobody ran `generate_lessons.py` after a change.

The second command checks the spelling of the `english` and `english_alt_response` columns with [cspell](https://cspell.org). When a name or place is spelled right but not known, add it to `scripts/word-list-spelling.yaml`. The notes in `extra_details` are not checked, because they mix English with French and Kouri-Vini.

Every pull request runs both checks. They cannot tell if a Kouri-Vini or Louisiana French word is spelled right, or if its English is the right meaning. A speaker has to check that.

## Lessons

```bash
python3 scripts/generate_lessons.py
```

This reads `cajun.csv` and `kreole.csv` and replaces the generated JSON files in `src/data/`. Review the generated data before committing it. Run it after every change to a word list: the `python` job in CI fails when the Lessons do not match.

A Lesson stops at 15 Activities, so some Words get no question in their Lesson or in the unit Review. The script adds one question for each of them at the end of the unit Review, which can then pass 15. Without a question a Word can never be mastered. `bundledCatalog.test.js` and `shippedMastery.test.js` check this.

When a Word is a list of forms ("content, contente"), put the forms that are each right alone in the `accepted_answers` column, separated by commas. The typing question then takes any of them, and the build question takes its chips in any order. `bundledCatalog.test.js` fails when such a question has no accepted answers.

## Audio manifest

The Audio manifest script is separate:

```bash
python3 scripts/generate_audio_manifest.py
```

This reads the root `cajun.csv` and `kreole.csv` files and replaces the committed Audio manifest. Review the generated manifest and Audio paths before committing it.

## Normalize Word Audio

Word Audio files are recorded in different sessions, so their loudness can vary. After adding or replacing MP3 files, normalize them with ffmpeg (EBU R128, -16 LUFS):

```bash
python3 scripts/normalize_audio.py
```

Use `--dry-run` to measure first. The script leaves files already within 1 LU of -16 LUFS unchanged. Very short clips can be too brief for LUFS measurement; those are peak-normalized instead. A few peaky recordings cannot reach -16 LUFS without clipping and may stay a little quieter.

The tests for these scripts are in [Testing](testing.md#python).
