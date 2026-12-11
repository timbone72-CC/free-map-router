import importlib.util
import pathlib
import sys
import unittest
from test_github_owner_approval import fixture, A, B, C

ROOT=pathlib.Path(__file__).parent
SPEC=importlib.util.spec_from_file_location('publisher_policy',ROOT/'verifier-integration/publisher-policy.py')
POLICY=importlib.util.module_from_spec(SPEC);SPEC.loader.exec_module(POLICY)

class IntegrationTests(unittest.TestCase):
    def test_publisher_rejects_untrusted_protected_report(self):
        r={'protected_changes':['CONTRACT.md'],'changed_paths':['CONTRACT.md'],'protected_evidence':{'before_blob':B,'after_blob':C}}
        self.assertFalse(POLICY.valid_report(r,{'pr':329,'head':A}))
    def test_worker_requires_token_for_protected(self):
        s=(ROOT/'verifier-integration/worker-check-pr.py').read_text()
        self.assertIn('read_api()',s)
        self.assertIn('approval_allowed(before,candidate',s)
    def test_publisher_has_separate_authenticated_read(self):
        s=(ROOT/'verifier-integration/github-publisher.py').read_text()
        self.assertIn('policy.valid_report(result, before, read_api())',s)
        self.assertIn('statuses',s)
        self.assertNotIn('approval_token = installation_token()',s)

if __name__=='__main__':unittest.main()
