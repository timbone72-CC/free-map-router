"""Replacement production-image acceptance: GitHub evidence, not embedded records."""
import importlib.util
import json
import pathlib
import unittest
from unittest.mock import patch
from github_owner_approval import verify_preservation_report
from preservation_approval_gate import allowed

ROOT=pathlib.Path(__file__).resolve().parent
A='a'*40; B='b'*40; C='c'*40; D='d'*40
P='repos/timbone72-CC/free-map-router'
BODY='\n'.join(('FRN-PROTECTED-APPROVAL-V1','PR: 329','HEAD: '+A,'PATH: CONTRACT.md','BEFORE: '+C,'AFTER: '+D))

def fixture():
    return {P+'/pulls/329':{'state':'open','changed_files':1,'head':{'sha':A,'repo':{'full_name':'timbone72-CC/free-map-router'}},'base':{'sha':B,'ref':'main','repo':{'full_name':'timbone72-CC/free-map-router'}}},P+'/pulls/329/files?per_page=100':[{'filename':'CONTRACT.md','status':'modified'}],P+'/contents/CONTRACT.md?ref='+B:{'sha':C},P+'/contents/CONTRACT.md?ref='+A:{'sha':D},P+'/pulls/329/reviews?per_page=100':[{'id':17,'user':{'login':'timbone72-CC'},'state':'COMMENTED','commit_id':A,'body':BODY}]}

def target(): return {'pr':329,'head':A,'base':B,'main':B,'merge':B,'mergeable':True}
def report(): return {'protected_changes':['CONTRACT.md'],'changed_paths':['CONTRACT.md'],'protected_evidence':{'before_blob':C,'after_blob':D}}

def workflow_fixture(path):
    d,r=fixture(),report()
    for suffix in (B,A):
        d[P+'/contents/'+path+'?ref='+suffix]=d.pop(P+'/contents/CONTRACT.md?ref='+suffix)
    d[P+'/pulls/329/files?per_page=100'][0]['filename']=path
    d[P+'/pulls/329/reviews?per_page=100'][0]['body']=BODY.replace('PATH: CONTRACT.md','PATH: '+path)
    r.update({'protected_changes':[path],'changed_paths':[path]})
    return d,r

class ProductionApprovalTests(unittest.TestCase):
    def test_exact(self):
        d=fixture();self.assertTrue(allowed(target(),report(),lambda p:d[p]))
    def test_no_approval(self):
        d=fixture();d[P+'/pulls/329/reviews?per_page=100']=[]
        self.assertFalse(allowed(target(),report(),lambda p:d[p]))
    def test_duplicate_approval(self):
        d=fixture();d[P+'/pulls/329/reviews?per_page=100']*=2
        self.assertFalse(allowed(target(),report(),lambda p:d[p]))
    def test_wrong_owner(self):
        d=fixture();d[P+'/pulls/329/reviews?per_page=100'][0]['user']['login']='other'
        self.assertFalse(allowed(target(),report(),lambda p:d[p]))
    def test_changed_head(self):
        d=fixture();d[P+'/pulls/329']['head']['sha']='f'*40
        self.assertFalse(allowed(target(),report(),lambda p:d[p]))
    def test_changed_blob(self):
        d=fixture();d[P+'/contents/CONTRACT.md?ref='+A]['sha']='f'*40
        self.assertFalse(allowed(target(),report(),lambda p:d[p]))
    def test_untrusted_report_approval(self):
        d=fixture();r=report();r['approval']={'state':'APPROVED'}
        self.assertTrue(allowed(target(),r,lambda p:d[p]))
        d[P+'/pulls/329/reviews?per_page=100']=[]
        self.assertFalse(allowed(target(),r,lambda p:d[p]))
    def test_extra_file(self):
        d=fixture();r=report();r['changed_paths'].append('app.js')
        self.assertFalse(allowed(target(),r,lambda p:d[p]))
    def test_second_protected_file(self):
        d=fixture();r=report();r['protected_changes'].append('AGENTS.md')
        self.assertFalse(allowed(target(),r,lambda p:d[p]))
    def test_stale_review_commit(self):
        d=fixture();d[P+'/pulls/329/reviews?per_page=100'][0]['commit_id']='f'*40
        self.assertFalse(allowed(target(),report(),lambda p:d[p]))
    def test_wrong_base_repo(self):
        d=fixture();d[P+'/pulls/329']['base']['repo']['full_name']='other/repo'
        self.assertFalse(allowed(target(),report(),lambda p:d[p]))
    def test_wrong_report_blob(self):
        d=fixture();r=report();r['protected_evidence']['after_blob']='f'*40
        self.assertFalse(allowed(target(),r,lambda p:d[p]))
    def test_missing_evidence(self):
        d=fixture();r=report();del r['protected_evidence']
        self.assertFalse(allowed(target(),r,lambda p:d[p]))
    def test_multiple_files_in_github(self):
        d=fixture();d[P+'/pulls/329/files?per_page=100'].append({'filename':'app.js','status':'added'})
        self.assertFalse(allowed(target(),report(),lambda p:d[p]))
    def test_no_network_fails_closed(self):
        self.assertFalse(allowed(target(),report(),lambda p:(_ for _ in ()).throw(OSError('offline'))))
    def test_changed_base_during_review(self):
        d=fixture();n=[0]
        def api(path):
            if path==P+'/pulls/329':
                n[0]+=1
                if n[0]>1:
                    import copy
                    pr=copy.deepcopy(d[path]);pr['base']['sha']='e'*40;return pr
            return d[path]
        self.assertFalse(allowed(target(),report(),api))

    def test_publisher_independently_accepts_exact_evidence(self):
        policy_path=ROOT/'publish-policy.py'
        if not policy_path.exists(): self.skipTest('publisher policy not in worker package')
        spec=importlib.util.spec_from_file_location('publisher_policy_acceptance',policy_path)
        policy=importlib.util.module_from_spec(spec);spec.loader.exec_module(policy)
        import inspect
        if 'approval_api' not in inspect.signature(policy.valid_report).parameters:
            self.skipTest('worker package uses legacy policy; independent publisher tested separately')
        states={name:{'state':'pass'} for name in policy.FEATURES}
        r=report()
        r.update({'result':'eligible-for-review','fresh':True,'up_to_date':True,'published':False,
                  'report':{'base':B,'head':B,'pass':True,'issues':[],
                  'base_observations':states,'head_observations':states,'unresolved':[],'restored':[]}})
        d=fixture()
        self.assertTrue(policy.valid_report(r,target(),lambda p:d[p]))
        d[P+'/pulls/329/reviews?per_page=100']=[]
        self.assertFalse(policy.valid_report(r,target(),lambda p:d[p]))
        self.assertFalse(policy.valid_report(r,target()))

    def test_exact_verification_workflow_approval(self):
        d,r=workflow_fixture('.github/workflows/verify.yml')
        self.assertTrue(allowed(target(),r,lambda p:d[p]))
        policy_path=ROOT/'publish-policy.py'
        if policy_path.exists():
            spec=importlib.util.spec_from_file_location('workflow_policy',policy_path)
            policy=importlib.util.module_from_spec(spec);spec.loader.exec_module(policy)
            import inspect
            if 'approval_api' not in inspect.signature(policy.valid_report).parameters:
                return  # Worker uses legacy policy; publisher assertion runs in publisher image.
            states={name:{'state':'pass'} for name in policy.FEATURES}
            r.update({'result':'eligible-for-review','fresh':True,'up_to_date':True,'published':False,
                      'report':{'base':B,'head':B,'pass':True,'issues':[],
                      'base_observations':states,'head_observations':states,'unresolved':[],'restored':[]}})
            self.assertTrue(policy.valid_report(r,target(),lambda p:d[p]))
            d[P+'/pulls/329/reviews?per_page=100']=[]
            self.assertFalse(policy.valid_report(r,target(),lambda p:d[p]))

    def test_verification_workflow_still_requires_exact_owner_review(self):
        for case in ('missing','wrong_owner','stale_head','wrong_blob','extra_file','duplicate'):
            with self.subTest(case=case):
                d,r=workflow_fixture('.github/workflows/verify.yml')
                reviews=d[P+'/pulls/329/reviews?per_page=100']
                if case=='missing': reviews.clear()
                elif case=='wrong_owner': reviews[0]['user']['login']='other'
                elif case=='stale_head': reviews[0]['commit_id']='f'*40
                elif case=='wrong_blob': r['protected_evidence']['after_blob']='f'*40
                elif case=='extra_file':
                    d[P+'/pulls/329/files?per_page=100'].append({'filename':'app.js','status':'modified'})
                elif case=='duplicate': reviews.append(reviews[0])
                self.assertFalse(allowed(target(),r,lambda p:d[p]))

    def test_checklist_uses_same_exact_owner_approval(self):
        self.assert_exact_document_approval('REGRESSION_CHECKLIST.md')

    def test_change_control_uses_same_exact_owner_approval(self):
        self.assert_exact_document_approval('CHANGE_CONTROL_CONTRACT.md')

    def assert_exact_document_approval(self, path):
        d,r=workflow_fixture(path)
        self.assertTrue(allowed(target(),r,lambda p:d[p]))
        policy_path=ROOT/'publish-policy.py'
        policy=None
        if policy_path.exists():
            spec=importlib.util.spec_from_file_location('checklist_policy',policy_path)
            policy=importlib.util.module_from_spec(spec);spec.loader.exec_module(policy)
            import inspect
            if 'approval_api' not in inspect.signature(policy.valid_report).parameters:
                policy=None
        states={name:{'state':'pass'} for name in policy.FEATURES} if policy else {}
        for case in ('exact','missing','wrong_owner','stale_head','wrong_blob','extra_file','duplicate'):
            with self.subTest(case=case):
                d,r=workflow_fixture(path)
                reviews=d[P+'/pulls/329/reviews?per_page=100']
                if case=='missing': reviews.clear()
                elif case=='wrong_owner': reviews[0]['user']['login']='other'
                elif case=='stale_head': reviews[0]['commit_id']='f'*40
                elif case=='wrong_blob': r['protected_evidence']['after_blob']='f'*40
                elif case=='extra_file':
                    d[P+'/pulls/329/files?per_page=100'].append({'filename':'app.js','status':'modified'})
                elif case=='duplicate': reviews.append(reviews[0])
                expected=case=='exact'
                self.assertEqual(allowed(target(),r,lambda p:d[p]),expected)
                if policy:
                    r.update({'result':'eligible-for-review','fresh':True,'up_to_date':True,'published':False,
                              'report':{'base':B,'head':B,'pass':True,'issues':[],
                              'base_observations':states,'head_observations':states,'unresolved':[],'restored':[]}})
                    self.assertEqual(policy.valid_report(r,target(),lambda p:d[p]),expected)

    def test_no_other_workflow_or_dependency_approved(self):
        for path in ('.github/workflows/deploy.yml','package.json','package-lock.json','TESTING_CONTRACT.md'):
            with self.subTest(path=path):
                d,r=workflow_fixture(path)
                self.assertFalse(allowed(target(),r,lambda p:d[p]))

    def test_ordinary_unchanged(self):
        self.assertTrue(allowed(target(),{'protected_changes':[]},lambda p:1/0))

if __name__=='__main__':unittest.main()
