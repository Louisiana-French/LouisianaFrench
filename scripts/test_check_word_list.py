"""The word lists follow the rules, and each rule finds the mistake it is for."""
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))

import check_word_list as check

HEADER = "id,unit,english,variant_text,audioKey\n"


class ShippedWordListTests(unittest.TestCase):
    def assert_no_problems(self, problems):
        if problems:
            self.fail(f"{len(problems)} to fix:\n\n" + "\n".join(f"- {problem}" for problem in problems))

    def test_every_row_follows_the_rules(self):
        self.assert_no_problems(check.word_list_problems(check.ROOT))

    def test_the_lessons_match_the_word_lists(self):
        if check.word_list_problems(check.ROOT):
            self.skipTest("Fix the rows of the word list first.")
        self.assert_no_problems(check.lesson_problems(check.ROOT))


class RowRuleTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name in ("one", "two"):
            (self.root / f"{name}.mp3").touch()

    def problems(self, *lines):
        path = self.root / "words.csv"
        path.write_text(HEADER + "\n".join(lines), encoding="utf-8")
        return check.row_problems("kreole", check.read_word_list(path), self.root)

    def assert_one_problem(self, expected, *lines):
        problems = self.problems(*lines)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn(expected, problems[0])

    def test_good_rows_pass(self):
        self.assertEqual(self.problems(
            'u01_w0001,u01,"good, well",bon,one',
            "u01_w0002,u01,to drink,bwa,two",
        ), [])

    def test_missing_cells(self):
        for column, line in {
            "id": ",u01,hello,bonjou,one",
            "english": "u01_w0001,u01,,bonjou,one",
            "variant_text": "u01_w0001,u01,hello,,one",
            "audioKey": "u01_w0001,u01,hello,bonjou,",
        }.items():
            with self.subTest(column):
                self.assert_one_problem(f'"{column}" is empty', line)

    def test_stray_spaces(self):
        for text in ("hello ", " hello", "good  day", "good\u00a0day"):
            with self.subTest(text):
                self.assert_one_problem("stray space", f"u01_w0001,u01,{text},bonjou,one")

    def test_audio_file_that_does_not_exist(self):
        self.assert_one_problem("no Audio file three.mp3", "u01_w0001,u01,hello,bonjou,three")

    def test_ids(self):
        self.assert_one_problem("must look like", "u1_w1,u1,hello,bonjou,one")
        self.assert_one_problem("do not agree", "u01_w0001,u02,hello,bonjou,one")
        self.assert_one_problem(
            "line 2 already uses this id",
            "u01_w0001,u01,hello,bonjou,one",
            "u01_w0001,u01,thanks,mèsi,two",
        )

    def test_comma_without_quotes(self):
        self.assert_one_problem("more cells than there are columns", "u01_w0001,u01,hello,bonjou,one,two")

    def test_repeated_word(self):
        self.assert_one_problem(
            'line 3 (u02_w0001): "Bwa." is already on line 2 (u01_w0001)',
            "u01_w0001,u01,to drink,bwa,one",
            "u02_w0001,u02,To drink,Bwa.,two",
        )

    def test_allowed_repeats_and_shared_english(self):
        self.assertEqual(self.problems(
            "u03_w0012,u03,to drink,bwa,one",
            "u07_w0004,u07,to drink,bwa,two",
            "u08_w0001,u08,who,ki,one",
            "u08_w0002,u08,which,ki,two",
            "u08_w0003,u08,which,kèl,two",
        ), [])


class LessonMatchTests(unittest.TestCase):
    def test_a_word_list_change_without_new_lessons_is_found(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        (root / "src/data").mkdir(parents=True)
        (root / "assets").mkdir()
        os.symlink(check.ROOT / "assets/audio", root / "assets/audio", target_is_directory=True)
        for name in (*check.WORD_LISTS.values(), *check.GENERATED):
            shutil.copy(check.ROOT / name, root / name)
        words = root / "kreole.csv"
        text = words.read_text(encoding="utf-8")
        self.assertIn(",to drink,", text)
        words.write_text(text.replace(",to drink,", ",to sip,"), encoding="utf-8")

        problems = check.lesson_problems(root)

        self.assertEqual(len(problems), 1, problems)
        self.assertIn("src/data/kreoleLessons.json does not match", problems[0])
        self.assertIn("generate_lessons.py", problems[0])


if __name__ == "__main__":
    unittest.main()
