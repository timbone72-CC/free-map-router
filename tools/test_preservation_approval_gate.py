import unittest
from preservation_approval_gate import allowed
from test_github_owner_approval import fixture, A, B, C

TARGET={'pr':329,'head':A}
REPORT={'changed_paths':['CONTRACT.md'],'protected_changes':['CONTRACT.md'],'protected_evidence':{'before_blob':B,'after_blob':C}}

class GateTests(unittest.TestCase):
    def test_unprotected_unchanged(self):
        self.assertTrue(allowed(TARGET, {'protected_changes':[]}, lambda p: (_ for _ in ()).throw(Exception('should not call API'))))
    def test_protected_exact(self):
        d=fixture();self.assertTrue(allowed(TARGET,REPORT,lambda p:d[p]))
    def test_protected_missing_api(self):
        self.assertFalse(allowed(TARGET,REPORT,lambda p: (_ for _ in ()).throw(RuntimeError('offline'))))
    def test_protected_no_evidence(self):
        self.assertFalse(allowed(TARGET,dict(REPORT,protected_evidence=None),lambda p:{}))
    def test_unknown_protected_path(self):
        self.assertFalse(allowed(TARGET,dict(REPORT,protected_changes=['package.json'],changed_paths=['package.json']),lambda p:{}))
    def test_invalid_report(self):
        self.assertFalse(allowed(TARGET,None,lambda p:{}))

if __name__=='__main__':unittest.main()
