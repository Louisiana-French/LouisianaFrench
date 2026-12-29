"""
Checks the word lists, kreole.csv and cajun.csv, and the Lessons made from them.

    python3 scripts/check_word_list.py

Prints what to fix and where. The English spelling check is separate, because it needs Node:
npm test -- wordListSpelling
"""
import csv
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORD_LISTS = {"kreole": "kreole.csv", "cajun": "cajun.csv"}
GENERATED = (
    "src/data/cajunLessons.json",
    "src/data/kreoleLessons.json",
    "src/data/legacyCardIds.json",
)
REQUIRED = {
    "id": "an id, such as u05_w0013",
    "english": "its English",
    "variant_text": "the word itself",
    "audioKey": "the name of its Audio file",
}

# The same word with the same English, on purpose or waiting for a decision.
ALLOWED_REPEATS = {
    # "you all" as a subject in Unit 2 and as an object in Unit 9.
    ("kreole", "u02_w0004", "u09_w0004"),
    # "bwa, to drink" is taught in Unit 3 and again in Unit 7. Not yet decided if both stay.
    ("kreole", "u03_w0012", "u07_w0004"),
}

STRAY_SPACE = re.compile(r"^\s|\s$|\s{2}|[\t\r\n\u00a0\u200b\u202f\ufeff]")


def read_word_list(path):
    """The rows of a word list, each with the line it starts on."""
    with open(path, encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        rows = []
        line = reader.line_num + 1 if reader.fieldnames else 1
        for row in reader:
            rows.append((line, row))
            line = reader.line_num + 1
        return rows


def letters_only(text):
    return " ".join(re.findall(r"\w+", text.casefold()))


def row_problems(language, rows, audio_dir):
    file_name = WORD_LISTS[language]
    problems = []
    first_line_of_id = {}
    same_word = defaultdict(list)

    for line, row in rows:
        cells = {name: value or "" for name, value in row.items() if name is not None}
        row_id = cells.get("id", "").strip()
        where = f"{file_name} line {line} ({row_id or 'no id'})"

        if row.get(None):
            problems.append(
                f"{where}: this row has more cells than there are columns. "
                'Put quotes around any text that has a comma in it, like "good, well".'
            )

        for column, what in REQUIRED.items():
            if not cells.get(column, "").strip():
                problems.append(f'{where}: "{column}" is empty. Every row needs {what}.')

        for column, value in cells.items():
            if STRAY_SPACE.search(value):
                problems.append(
                    f'{where}: "{column}" has a stray space: "{value}". '
                    "Remove spaces at the start and end, and use one normal space between words."
                )

        if row_id:
            unit = cells.get("unit", "").strip()
            if not re.fullmatch(r"u\d{2}_w\d{4}", row_id):
                problems.append(f"{where}: the id must look like u05_w0013.")
            elif not row_id.startswith(f"{unit}_"):
                problems.append(f'{where}: the id and the unit "{unit}" do not agree.')
            if row_id in first_line_of_id:
                problems.append(
                    f"{where}: line {first_line_of_id[row_id]} already uses this id. "
                    "Give the newer row the next free id."
                )
            first_line_of_id.setdefault(row_id, line)

        audio_key = cells.get("audioKey", "").strip()
        if audio_key and not (audio_dir / f"{audio_key}.mp3").is_file():
            problems.append(
                f"{where}: there is no Audio file {audio_key}.mp3 in assets/audio/{language}, "
                "so the Lessons would leave this row out. Add the file or correct audioKey."
            )

        word, english = letters_only(cells.get("variant_text", "")), letters_only(cells.get("english", ""))
        if word and english:
            same_word[(word, english)].append((line, row_id, cells["variant_text"].strip()))

    for copies in same_word.values():
        first_line, first_id, _ = copies[0]
        for line, row_id, word in copies[1:]:
            if (language, first_id, row_id) in ALLOWED_REPEATS:
                continue
            problems.append(
                f'{file_name} line {line} ({row_id}): "{word}" is already on line {first_line} ({first_id}) '
                "with the same English. Remove or change one of them. If both should stay, add the two ids "
                "to ALLOWED_REPEATS in scripts/check_word_list.py."
            )

    return problems


def lesson_problems(root):
    """
    Makes the Lessons again in a temporary folder and compares them with the saved ones.

    The generator keeps the Card ids it finds in the saved Lessons, so a Card id changed by hand is not found.
    """
    with tempfile.TemporaryDirectory() as folder:
        copy = Path(folder)
        (copy / "src/data").mkdir(parents=True)
        (copy / "assets").mkdir()
        os.symlink(root / "assets/audio", copy / "assets/audio", target_is_directory=True)
        for name in (*WORD_LISTS.values(), *GENERATED):
            shutil.copy(root / name, copy / name)

        run = subprocess.run(
            [sys.executable, str(ROOT / "scripts/generate_lessons.py")],
            cwd=copy,
            capture_output=True,
            text=True,
        )
        if run.returncode != 0:
            return [f"scripts/generate_lessons.py stopped with an error:\n{run.stderr.strip()}"]

        return [
            f"{name} does not match the word list. "
            "Run python3 scripts/generate_lessons.py and commit the files it changes."
            for name in GENERATED
            if (root / name).read_bytes() != (copy / name).read_bytes()
        ]


def word_list_problems(root):
    problems = []
    for language, file_name in WORD_LISTS.items():
        problems += row_problems(language, read_word_list(root / file_name), root / "assets/audio" / language)
    return problems


def main():
    # Lessons made from a broken row would be wrong too, so the rows come first.
    problems = word_list_problems(ROOT) or lesson_problems(ROOT)
    if problems:
        print(f"{len(problems)} to fix:\n")
        print("\n".join(f"- {problem}" for problem in problems))
        return 1
    print("The word lists follow the rules, and the Lessons match them.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
