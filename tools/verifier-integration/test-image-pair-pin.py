"""Fail-closed local release-pair pin check; no registry or cloud mutations."""
import pathlib
import re
import sys
import unittest

PIN_PATTERN=re.compile(r'us-central1-docker\.pkg\.dev/free-map-router/frn-verifier-images/frn-preservation-worker@sha256:[0-9a-f]{64}\Z')

def check(pin,expected):
    return bool(PIN_PATTERN.fullmatch(pin) and PIN_PATTERN.fullmatch(expected) and pin==expected)

class ImagePairPinTests(unittest.TestCase):
    def test_matching_published_digest(self):
        digest='a'*64
        ref='us-central1-docker.pkg.dev/free-map-router/frn-verifier-images/frn-preservation-worker@sha256:'+digest
        self.assertTrue(check(ref,ref))
    def test_stale_worker_digest_rejected(self):
        base='us-central1-docker.pkg.dev/free-map-router/frn-verifier-images/frn-preservation-worker@sha256:'
        self.assertFalse(check(base+'a'*64,base+'b'*64))
    def test_local_image_id_is_not_registry_digest(self):
        base='us-central1-docker.pkg.dev/free-map-router/frn-verifier-images/frn-preservation-worker@sha256:'
        self.assertFalse(check('sha256:'+'a'*64,base+'a'*64))
    def test_wrong_repository_rejected(self):
        ref='us-central1-docker.pkg.dev/free-map-router/other/frn-preservation-worker@sha256:'+'a'*64
        self.assertFalse(check(ref,ref))

if __name__=='__main__':
    if len(sys.argv)==3:
        pin=pathlib.Path(sys.argv[1]).read_text().strip()
        if not check(pin,sys.argv[2]):
            sys.exit('BLOCKED: publisher pin does not match exact published worker image digest')
        print('MATCHED: publisher pinned to exact published worker image digest')
    elif len(sys.argv)==1:
        unittest.main()
    else:
        sys.exit('Usage: test-image-pair-pin.py [PIN_FILE EXPECTED_WORKER_REGISTRY_REF]')
