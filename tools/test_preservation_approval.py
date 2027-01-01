import unittest
from github_owner_approval import verify_preservation_report
from test_github_owner_approval import fixture, P, A, B, C

TARGET = {"pr":329,"head":A}
REPORT = {"changed_paths":["CONTRACT.md"],"protected_changes":["CONTRACT.md"],"protected_evidence":{"before_blob":B,"after_blob":C}}

class PreservationBoundaryTests(unittest.TestCase):
    def test_exact_report(self):
        d=fixture();self.assertTrue(verify_preservation_report(TARGET,REPORT,lambda p:d[p]))
    def test_wrong_worker_head(self):
        d=fixture();self.assertFalse(verify_preservation_report(dict(TARGET,head='d'*40),REPORT,lambda p:d[p]))
    def test_extra_change(self):
        d=fixture();r=dict(REPORT,changed_paths=['CONTRACT.md','app.js']);self.assertFalse(verify_preservation_report(TARGET,r,lambda p:d[p]))
    def test_wrong_evidence(self):
        d=fixture();r=dict(REPORT,protected_evidence={'before_blob':B,'after_blob':'d'*40});self.assertFalse(verify_preservation_report(TARGET,r,lambda p:d[p]))
    def test_no_protected_change(self):
        d=fixture();r=dict(REPORT,protected_changes=[]);self.assertFalse(verify_preservation_report(TARGET,r,lambda p:d[p]))

if __name__=='__main__':unittest.main()
