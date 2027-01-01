"""End-to-end simulated worker/publisher independent API verification."""
import copy
import unittest
from github_api_reader import read_api
from preservation_approval_gate import allowed
from test_github_owner_approval import fixture, P, A, B, C
from test_github_api_reader import Response

TARGET={'pr':329,'head':A}
REPORT={'changed_paths':['CONTRACT.md'],'protected_changes':['CONTRACT.md'],'protected_evidence':{'before_blob':B,'after_blob':C}}

def client(data, token=None):
    def opener(request, timeout):
        path=request.full_url.split('api.github.com/')[1]
        if token:
            assert request.get_header('Authorization') == 'Bearer '+token
        else:
            assert request.get_header('Authorization') is None
        return Response(data[path])
    return read_api(token,opener=opener)

class FullFlowTests(unittest.TestCase):
    def test_both_independently_approve_exact_change(self):
        d=fixture()
        self.assertTrue(allowed(TARGET,REPORT,client(d)))
        self.assertTrue(allowed(TARGET,REPORT,client(d,'publisher-app-token')))
    def test_worker_pass_cannot_override_publisher_rejection(self):
        d=fixture()
        self.assertTrue(allowed(TARGET,REPORT,client(d)))
        publisher=copy.deepcopy(d)
        publisher[f'{P}/pulls/329/reviews?per_page=100'][0]['body']='not an approval'
        self.assertFalse(allowed(TARGET,REPORT,client(publisher,'publisher-app-token')))
    def test_head_change_invalidates_both(self):
        d=fixture();d[f'{P}/pulls/329']['head']['sha']='d'*40
        self.assertFalse(allowed(TARGET,REPORT,client(d)))
        self.assertFalse(allowed(TARGET,REPORT,client(d,'publisher-app-token')))
    def test_unprotected_does_not_require_api(self):
        self.assertTrue(allowed(TARGET,{'protected_changes':[]},lambda p:1/0))

if __name__=='__main__':unittest.main()
