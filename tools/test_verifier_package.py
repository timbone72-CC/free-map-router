"""Validate the staged modules as they will be packaged into trusted images."""
import pathlib
import subprocess
import sys
import tempfile
import unittest

ROOT=pathlib.Path(__file__).resolve().parent
MODULES=('github_owner_approval.py','owner_approval.py','github_api_reader.py','preservation_approval_gate.py')

class PackageTests(unittest.TestCase):
    def test_worker_imports_from_flat_image_directory(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)
            for name in MODULES:
                (p/name).write_bytes((ROOT/name).read_bytes())
            (p/'check-pr.py').write_bytes((ROOT/'verifier-integration/worker-check-pr.py').read_bytes())
            # Legacy module remains for backward compatibility with existing tests.
            (p/'protected_approval.py').write_bytes((ROOT/'verifier-integration/legacy-protected-approval.py').read_bytes())
            run=subprocess.run([sys.executable,'-B','-c','import runpy; runpy.run_path("check-pr.py",run_name="package_import_test")'],cwd=p,capture_output=True,text=True)
            self.assertEqual(run.returncode,0,run.stderr)
    def test_production_dynamic_acceptance(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)
            for name in MODULES:
                (p/name).write_bytes((ROOT/name).read_bytes())
            (p/'publish-policy.py').write_bytes((ROOT/'verifier-integration/publisher-policy.py').read_bytes())
            (p/'test-dynamic-approval.py').write_bytes((ROOT/'verifier-integration/test-dynamic-approval.py').read_bytes())
            (p/'test-production-approval.py').write_bytes((ROOT/'verifier-integration/test-production-approval.py').read_bytes())
            run=subprocess.run([sys.executable,'-B','test-dynamic-approval.py'],cwd=p,capture_output=True,text=True)
            self.assertEqual(run.returncode,0,run.stderr)
            run2=subprocess.run([sys.executable,'-B','test-production-approval.py'],cwd=p,capture_output=True,text=True)
            self.assertEqual(run2.returncode,0,run2.stderr)

    def test_publisher_imports_from_flat_image_directory(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)
            for name in MODULES:
                (p/name).write_bytes((ROOT/name).read_bytes())
            (p/'publish-policy.py').write_bytes((ROOT/'verifier-integration/publisher-policy.py').read_bytes())
            (p/'github-publisher.py').write_bytes((ROOT/'verifier-integration/github-publisher.py').read_bytes())
            run=subprocess.run([sys.executable,'-B','-c','import importlib.util; spec=importlib.util.spec_from_file_location("policy","publish-policy.py"); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)'],cwd=p,capture_output=True,text=True)
            self.assertEqual(run.returncode,0,run.stderr)

if __name__=='__main__':unittest.main()
