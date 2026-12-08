import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from release_lock import ReleaseLockError, _locked_home


class ReleaseLockTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name)
        self.directory = self.home / '.frn-release-lock'
        self.file = self.directory / 'cloud-run.lock'

    def test_other_process_blocked_then_released(self):
        code = ('import sys; from release_lock import _locked_home; '
                'lock = _locked_home(sys.argv[1]); lock.__enter__(); '
                'lock.__exit__(None, None, None)')
        def attempt():
            return subprocess.run([sys.executable, '-c', code, str(self.home)],
                                  capture_output=True, text=True, timeout=5)
        with _locked_home(self.home):
            inode = self.file.stat().st_ino
            result = attempt()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('Another FRN release is running', result.stderr)
        self.assertEqual(attempt().returncode, 0)
        self.assertEqual(self.file.stat().st_ino, inode)

    def test_failure_releases_lock(self):
        with self.assertRaisesRegex(ValueError, 'transaction failed'):
            with _locked_home(self.home):
                raise ValueError('transaction failed')
        with _locked_home(self.home):
            self.assertTrue(self.file.is_file())

    def test_rejects_insecure_directory(self):
        self.directory.mkdir(mode=0o755)
        self.directory.chmod(0o755)
        with self.assertRaises(ReleaseLockError):
            with _locked_home(self.home):
                self.fail('Unsafe lock acquired')

    def test_rejects_symlink(self):
        self.directory.mkdir(mode=0o700)
        target = self.home / 'unrelated'
        target.write_text('unchanged')
        self.file.symlink_to(target)
        with self.assertRaises(ReleaseLockError):
            with _locked_home(self.home):
                self.fail('Unsafe lock acquired')
        self.assertEqual(target.read_text(), 'unchanged')

    def test_rejects_insecure_file(self):
        with _locked_home(self.home):
            pass
        self.file.chmod(0o644)
        with self.assertRaises(ReleaseLockError):
            with _locked_home(self.home):
                self.fail('Unsafe lock acquired')

    def test_rejects_hard_link(self):
        with _locked_home(self.home):
            pass
        os.link(self.file, self.home / 'alias')
        with self.assertRaises(ReleaseLockError):
            with _locked_home(self.home):
                self.fail('Unsafe lock acquired')
