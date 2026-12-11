"""Production-image acceptance for independent GitHub review approval."""
import importlib.util
import pathlib
import unittest
from unittest.mock import patch
from github_api_reader import read_api
from preservation_approval_gate import allowed
from owner_approval import approved

ROOT=pathlib.Path(__file__).resolve().parent

def load(name, file):
    spec=importlib.util.spec_from_file_location(name,ROOT/file)
    mod=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

class DynamicApprovalTests(unittest.TestCase):
    def test_ordinary_changes_unchanged(self):
        self.assertTrue(allowed({'pr':329},{'protected_changes':[]},lambda p:1/0))
    def test_protected_requires_evidence(self):
        self.assertFalse(allowed({'pr':329,'head':'a'*40},{'protected_changes':['CONTRACT.md']},lambda p:{}))
    def test_publisher_rejects_missing_api(self):
        if (ROOT/'publish-policy.py').exists():
            policy=load('policy','publish-policy.py')
            self.assertFalse(policy.valid_report({'result':'eligible-for-review','protected_changes':['CONTRACT.md']},{'pr':329,'head':'a'*40}))
    def test_stale_owner_review_rejected(self):
        target={'pr':329,'head':'a'*40,'path':'CONTRACT.md','before_blob':'b'*40,'after_blob':'c'*40}
        body='FRN-PROTECTED-APPROVAL-V1\nPR: 329\nHEAD: '+('d'*40)+'\nPATH: CONTRACT.md\nBEFORE: '+('b'*40)+'\nAFTER: '+('c'*40)
        self.assertFalse(approved(target,[{'user':{'login':'timbone72-CC'},'state':'COMMENTED','commit_id':'a'*40,'body':body}]))

if __name__=='__main__':unittest.main()
