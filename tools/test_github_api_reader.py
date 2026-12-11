import io
import json
import unittest
from github_api_reader import read_api

class Response(io.BytesIO):
    def __init__(self, payload, link=''):
        super().__init__(json.dumps(payload).encode());self.headers={'Link':link}
    def __enter__(self):return self
    def __exit__(self,*args):self.close()

class ReaderTests(unittest.TestCase):
    def test_authenticated_read(self):
        def opener(req,timeout):
            self.assertEqual(req.get_header('Authorization'),'Bearer trusted-token')
            self.assertEqual(timeout,20)
            return Response({'state':'open'})
        api=read_api('trusted-token',opener=opener)
        self.assertEqual(api('repos/timbone72-CC/free-map-router/pulls/329'),{'state':'open'})
    def test_missing_token(self):
        with self.assertRaises(ValueError):read_api('')
    def test_public_read(self):
        def opener(req,timeout):
            self.assertIsNone(req.get_header('Authorization'))
            return Response({'state':'open'})
        self.assertEqual(read_api(opener=opener)('repos/timbone72-CC/free-map-router/pulls/329'),{'state':'open'})
    def test_other_repo_rejected(self):
        with self.assertRaises(ValueError):read_api('token')('repos/other/repo/pulls/1')
    def test_pagination_rejected(self):
        api=read_api('token',opener=lambda req,timeout:Response([], '<url>; rel="next"'))
        with self.assertRaises(ValueError):api('repos/timbone72-CC/free-map-router/pulls/329/reviews')

if __name__=='__main__':unittest.main()
