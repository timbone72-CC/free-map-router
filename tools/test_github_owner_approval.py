import copy
import unittest
from github_owner_approval import verify, REPO
from owner_approval import PREFIX

A, B, C = 'a'*40, 'b'*40, 'c'*40
P = f'repos/{REPO}'
BODY = '\n'.join((PREFIX, 'PR: 329', f'HEAD: {A}', 'PATH: CONTRACT.md', f'BEFORE: {B}', f'AFTER: {C}'))

def fixture():
    return {
        f'{P}/pulls/329': {'state':'open', 'changed_files':1, 'head':{'sha':A,'repo':{'full_name':REPO}},'base':{'sha':B,'ref':'main','repo':{'full_name':REPO}}},
        f'{P}/pulls/329/files?per_page=100': [{'filename':'CONTRACT.md','status':'modified'}],
        f'{P}/contents/CONTRACT.md?ref={B}': {'sha':B},
        f'{P}/contents/CONTRACT.md?ref={A}': {'sha':C},
        f'{P}/pulls/329/reviews?per_page=100': [{'id':1,'user':{'login':'timbone72-CC'},'state':'COMMENTED','commit_id':A,'body':BODY}],
    }

class AdapterTests(unittest.TestCase):
    def test_exact(self):
        d=fixture(); self.assertTrue(verify(329, lambda p:d[p]))
    def test_missing_review(self):
        d=fixture();d[f'{P}/pulls/329/reviews?per_page=100']=[];self.assertFalse(verify(329,lambda p:d[p]))
    def test_multiple_files(self):
        d=fixture();d[f'{P}/pulls/329/files?per_page=100'].append({'filename':'app.js','status':'modified'});self.assertFalse(verify(329,lambda p:d[p]))
    def test_wrong_blob(self):
        d=fixture();d[f'{P}/contents/CONTRACT.md?ref={A}']['sha']='d'*40;self.assertFalse(verify(329,lambda p:d[p]))
    def test_wrong_owner(self):
        d=fixture();d[f'{P}/pulls/329/reviews?per_page=100'][0]['user']['login']='other';self.assertFalse(verify(329,lambda p:d[p]))
    def test_stale_head(self):
        d=fixture();n=[0]
        def api(p):
            n[0]+=1
            if p==f'{P}/pulls/329' and n[0]>1:
                v=copy.deepcopy(d[p]);v['head']['sha']='d'*40;return v
            return d[p]
        self.assertFalse(verify(329,api))
    def test_missing_api(self): self.assertFalse(verify(329,lambda p: (_ for _ in ()).throw(RuntimeError('offline'))))
    def test_wrong_base(self):
        d=fixture();d[f'{P}/pulls/329']['base']['ref']='other';self.assertFalse(verify(329,lambda p:d[p]))

if __name__=='__main__': unittest.main()

class IncompleteEvidenceTests(unittest.TestCase):
    def test_file_count_disagreement(self):
        d=fixture();d[f'{P}/pulls/329']['changed_files']=2
        self.assertFalse(verify(329,lambda p:d[p]))
    def test_wrong_base_repo(self):
        d=fixture();d[f'{P}/pulls/329']['base']['repo']['full_name']='other/repo'
        self.assertFalse(verify(329,lambda p:d[p]))
