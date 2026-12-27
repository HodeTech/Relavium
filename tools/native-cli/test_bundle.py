import io
from pathlib import Path
import tarfile
import tempfile
import unittest
import zipfile

from bundle import check_path, inventory, write_archive


class Bundling(unittest.TestCase):
    def test_windows_aliases_and_unsafe_paths(self):
        for name in ["", ".","a/../b","a//b","c:foo","bad\\file","nUL.js","foo. ",
                     "sub/PRN","COM1.log","Lpt3","file\n","/absolute","a/x.", "a/CONIN$",
                     "a/aux .txt", "a/<", "b/"+"x"*241]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                check_path(name)
        check_path("node_modules/@relavium/example/index.js")

    def test_ordinary_files_only(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            (folder / "bad.map").write_bytes(b"map")
            with self.assertRaises(ValueError):
                inventory(folder)

    def test_stable_modes_and_paths(self):
        for windows in [True,False]:
            entries = [("files.json",b"{}",0o644), ("launcher",b"cli",0o755)]
            first,second = io.BytesIO(),io.BytesIO()
            for stream in (first,second):
                write_archive(stream, entries, windows)
            self.assertEqual(first.getvalue(), second.getvalue())
            first.seek(0)
            if windows:
                with zipfile.ZipFile(first) as z:
                    self.assertEqual(z.read("relavium/launcher"), b"cli")
            else:
                with tarfile.open(fileobj=first) as z:
                    self.assertEqual(z.getmember("relavium/launcher").mode, 0o755)
