"""Operator storage invariants on real temporary files."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from local_files import private_directory, reader, read_file, write_file


class ReleaseFiles(unittest.TestCase):
    def setUp(self):
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.record = self.work / "receipt"
        write_file(self.record, b"record")

    def test_bounded_reads_and_create_only_writes(self):
        with self.assertRaises(FileExistsError):
            write_file(self.record, b"changed")
        self.assertEqual(read_file(self.record, 6, private=True), b"record")
        with self.assertRaisesRegex(ValueError, "bound"):
            read_file(self.record, 5, private=True)
        os.link(self.record, self.work / "alias")
        with self.assertRaisesRegex(ValueError, "ordinary"):
            read_file(self.record, 6, private=True)

    @unittest.skipUnless(os.name == "posix", "Unix ownership and directory handles")
    def test_refuse_wrong_owner_and_detect_replacement_of_an_open_record(self):
        with patch("os.geteuid", return_value=os.geteuid() + 1):
            with self.assertRaisesRegex(ValueError, "private"):
                private_directory(self.work)
            with self.assertRaisesRegex(ValueError, "private"):
                read_file(self.record, 6, private=True)
        replacement = self.work / "replacement"
        write_file(replacement, b"record")
        with reader(self.record, 6, private=True) as (stream, _):
            self.assertEqual(stream.read(), b"record")
        with self.assertRaisesRegex(ValueError, "independent file|changed file"):
            self._replace_during_read(replacement)

    def _replace_during_read(self, replacement):
        with reader(self.record, 6, private=True):
            replacement.replace(self.record)

    @unittest.skipUnless(os.name == "posix", "Unix ownership and directory handles")
    def test_no_follow_and_parent_handle_even_when_a_name_changes_before_open(self):
        directory = self.work / "vault"
        directory.mkdir(mode=0o700)
        other = self.work / "other"
        other.mkdir(mode=0o700)
        actual = os.open

        def swap(name, flags, *args, **kwargs):
            if name == "approval":
                self.assertTrue(flags & os.O_NOFOLLOW)
                self.assertIsNotNone(kwargs.get("dir_fd"))
                directory.rename(self.work / "moved")
                directory.symlink_to(other)
            return actual(name, flags, *args, **kwargs)

        approval = directory / "approval"
        with patch("os.open", side_effect=swap), self.assertRaises(ValueError):
            write_file(approval, b"private")
        self.assertFalse((other / "approval").exists())
        self.assertEqual((self.work / "moved/approval").stat().st_mode & 0o777, 0o600)
