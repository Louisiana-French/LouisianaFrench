# Updating the Catalog

The Catalog is generated from the root `cajun.csv` (Louisiana French) and `kreole.csv` (Kouri-Vini) files. Run these scripts from the repository root. They need Python 3.

## Lessons

```bash
python3 scripts/generate_lessons.py
```

This reads `cajun.csv` and `kreole.csv` and replaces the generated JSON files in `src/data/`. Review the generated data before committing it.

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
