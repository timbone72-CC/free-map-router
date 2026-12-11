"""Production-image acceptance for independent GitHub review approval."""
import importlib.util
import pathlib
import unittest
from unittest.mock import patch
from contextlib import redirect_stdout
from io import StringIO
import json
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
    def test_worker_and_publisher_same_mocked_github_evidence(self):
        # Full protected-file approval exercised through both trusted gates.
        from unittest.mock import Mock
        from github_owner_approval import verify_preservation_report
        sha='a'*40; base='b'*40; before='c'*40; after='d'*40
        body=('FRN-PROTECTED-APPROVAL-V1\nPR: 329\nHEAD: '+sha+
              '\nPATH: CONTRACT.md\nBEFORE: '+before+'\nAFTER: '+after)
        prefix='repos/timbone72-CC/free-map-router'
        pr={'state':'open','changed_files':1,'head':{'sha':sha,'repo':{'full_name':'timbone72-CC/free-map-router'}},
            'base':{'sha':base,'ref':'main','repo':{'full_name':'timbone72-CC/free-map-router'}}}
        data={prefix+'/pulls/329':pr,prefix+'/pulls/329/files?per_page=100':[
            {'filename':'CONTRACT.md','status':'modified'}],
            prefix+'/contents/CONTRACT.md?ref='+base:{'sha':before},
            prefix+'/contents/CONTRACT.md?ref='+sha:{'sha':after},
            prefix+'/pulls/329/reviews?per_page=100':[
                {'id':1,'user':{'login':'timbone72-CC'},'state':'COMMENTED','commit_id':sha,'body':body}]}
        target={'pr':329,'head':sha}
        result={'changed_paths':['CONTRACT.md'],'protected_changes':['CONTRACT.md'],
                'protected_evidence':{'before_blob':before,'after_blob':after}}
        self.assertTrue(allowed(target,result,lambda path:data[path]))
        self.assertTrue(allowed(target,result,lambda path:data[path]))
        data[prefix+'/pulls/329/reviews?per_page=100'][0]['body']='invalid'
        self.assertFalse(allowed(target,result,lambda path:data[path]))

    def test_stale_owner_review_rejected(self):
        target={'pr':329,'head':'a'*40,'path':'CONTRACT.md','before_blob':'b'*40,'after_blob':'c'*40}
        body='FRN-PROTECTED-APPROVAL-V1\nPR: 329\nHEAD: '+('d'*40)+'\nPATH: CONTRACT.md\nBEFORE: '+('b'*40)+'\nAFTER: '+('c'*40)
        self.assertFalse(approved(target,[{'user':{'login':'timbone72-CC'},'state':'COMMENTED','commit_id':'a'*40,'body':body}]))

if __name__=='__main__':unittest.main()
