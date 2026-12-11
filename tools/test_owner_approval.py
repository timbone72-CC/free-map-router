import copy
import unittest
from owner_approval import approved, PREFIX

S = lambda c: c * 40
TARGET = {"pr": 329, "head": S('a'), "path": "CONTRACT.md", "before_blob": S('b'), "after_blob": S('c')}
BODY = "\n".join((PREFIX, "PR: 329", "HEAD: " + S('a'), "PATH: CONTRACT.md", "BEFORE: " + S('b'), "AFTER: " + S('c')))
REVIEW = {"id": 100, "user": {"login": "timbone72-CC"}, "state": "COMMENTED", "commit_id": S('a'), "body": BODY}

class OwnerApprovalTests(unittest.TestCase):
    def test_exact(self): self.assertTrue(approved(TARGET, [REVIEW]))
    def test_wrong_owner(self):
        r = copy.deepcopy(REVIEW); r['user']['login'] = 'someone-else'; self.assertFalse(approved(TARGET, [r]))
    def test_wrong_head(self):
        t = dict(TARGET, head=S('d')); self.assertFalse(approved(t, [REVIEW]))
    def test_wrong_path(self):
        t = dict(TARGET, path='AGENTS.md'); self.assertFalse(approved(t, [REVIEW]))
    def test_wrong_blob(self):
        t = dict(TARGET, after_blob=S('d')); self.assertFalse(approved(t, [REVIEW]))
    def test_duplicate(self): self.assertFalse(approved(TARGET, [REVIEW, REVIEW]))
    def test_modified_review(self):
        r = dict(REVIEW, body=BODY+'\nextra'); self.assertFalse(approved(TARGET, [r]))
    def test_unprotected_path(self):
        t = dict(TARGET, path='README.md'); self.assertFalse(approved(t, [REVIEW]))

if __name__ == '__main__': unittest.main()
